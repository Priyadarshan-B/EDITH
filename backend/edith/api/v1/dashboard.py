"""
Aggregated Dashboard Overview & Live Reasoning Trace Endpoints for EDITH.
Provides fast single-roundtrip telemetry, usage time-series, agent/subsystem health,
reasoning timeline, and memory snapshot for the React Native Desktop/Mobile UI.
"""

from __future__ import annotations
import time
from datetime import timedelta
from typing import Any, Dict, List
from fastapi import APIRouter, Depends, Query
from sqlalchemy import select, func, case, desc
from sqlalchemy.ext.asyncio import AsyncSession

from edith.core.timeutils import utc_now_naive
from edith.memory.database import get_db_session
from edith.memory.models import (
    Message,
    Task,
    UserFact,
    SecurityAuditLog,
    SystemLog,
)
from edith.core.trace_hub import trace_hub
from edith.core.boot_log import is_voice_ready
from edith.providers.manager import model_manager
from edith.mcp.manager import mcp_manager
from edith.productivity.scheduler import edith_scheduler

router = APIRouter(prefix="/dashboard", tags=["Dashboard"])


@router.get("/trace")
async def get_reasoning_trace(
    limit: int = Query(default=20, ge=1, le=60),
) -> List[Dict[str, Any]]:
    """Returns the latest live reasoning trace steps."""
    return trace_hub.recent(limit=limit)


@router.get("/overview")
async def get_dashboard_overview(
    time_range: str = Query(default="today", alias="range", pattern="^(today|7d|30d)$"),
    db: AsyncSession = Depends(get_db_session),
) -> Dict[str, Any]:
    """
    Single aggregated query returning active core status, subsystem health cards,
    usage time-series, subsystem metrics table, reasoning trace, and memory snapshot.
    """
    t0 = time.perf_counter()
    now = utc_now_naive()

    if time_range == "today":
        since = now - timedelta(hours=24)
        bucket_count = 12
        bucket_delta = timedelta(hours=2)
    elif time_range == "7d":
        since = now - timedelta(days=7)
        bucket_count = 7
        bucket_delta = timedelta(days=1)
    else:
        since = now - timedelta(days=30)
        bucket_count = 10
        bucket_delta = timedelta(days=3)

    # 1. Message & Token aggregates
    msg_stats_q = select(
        func.count(Message.id).label("msg_count"),
        func.coalesce(func.sum(Message.tokens_used), 0).label("tokens_total"),
    ).where(Message.created_at >= since)
    msg_row = (await db.execute(msg_stats_q)).one()
    tokens_total = int(msg_row.tokens_total or 0)
    msg_count = int(msg_row.msg_count or 0)

    # 2. Task aggregates
    task_stats_q = select(
        func.count(Task.id).label("total_tasks"),
        func.sum(case((Task.status == "completed", 1), else_=0)).label("completed_tasks"),
        func.sum(case((Task.status == "pending", 1), else_=0)).label("pending_tasks"),
    )
    task_row = (await db.execute(task_stats_q)).one()
    total_tasks = int(task_row.total_tasks or 0)
    completed_tasks = int(task_row.completed_tasks or 0)

    # 3. Audit & Error aggregates
    audit_q = select(
        func.count(SecurityAuditLog.id).label("total_actions"),
        func.sum(case((SecurityAuditLog.status == "success", 1), else_=0)).label("success_actions"),
        func.sum(case((SecurityAuditLog.status == "failed", 1), else_=0)).label("failed_actions"),
    ).where(SecurityAuditLog.executed_at >= since)
    audit_row = (await db.execute(audit_q)).one()
    total_actions = int(audit_row.total_actions or 0)
    success_actions = int(audit_row.success_actions or 0)
    failed_actions = int(audit_row.failed_actions or 0)

    err_logs_q = select(func.count(SystemLog.id)).where(
        SystemLog.created_at >= since,
        SystemLog.level.in_(["ERROR", "CRITICAL"]),
    )
    error_logs_count = int((await db.execute(err_logs_q)).scalar() or 0)

    total_ops = max(1, msg_count + total_actions + error_logs_count)
    error_rate = min(100.0, round(((failed_actions + error_logs_count) / total_ops) * 100, 1))
    success_rate = max(0, min(100, round(100 - error_rate, 1)))

    # 4. Usage stepped series (fetch timestamps + tokens since window)
    recent_msgs_q = select(Message.created_at, Message.tokens_used, Message.model_used).where(
        Message.created_at >= since
    )
    recent_msgs = (await db.execute(recent_msgs_q)).all()

    today_cutoff = now - timedelta(hours=24)
    today_msgs_q = select(
        func.count(Message.id).label("cnt"),
        func.coalesce(func.sum(Message.tokens_used), 0).label("tok"),
    ).where(Message.created_at >= today_cutoff)
    today_row = (await db.execute(today_msgs_q)).one()
    tokens_today = int(today_row.tok or 0)
    messages_today = int(today_row.cnt or 0)

    local_messages = 0
    cloud_messages = 0
    tokens_local = 0
    tokens_cloud = 0
    for m in recent_msgs:
        model_l = (m.model_used or "").lower()
        tok = int(m.tokens_used or 0)
        if any(k in model_l for k in ("gemini", "groq", "gpt", "claude", "openai/")):
            cloud_messages += 1
            tokens_cloud += tok
        else:
            local_messages += 1
            tokens_local += tok
    avg_tokens_per_msg = round(tokens_total / msg_count) if msg_count else 0

    buckets: List[Dict[str, Any]] = []
    for i in range(bucket_count):
        b_start = since + bucket_delta * i
        b_end = b_start + bucket_delta
        b_tokens = sum(
            int(m.tokens_used or 0)
            for m in recent_msgs
            if b_start <= m.created_at < b_end
        )
        label = (
            b_start.strftime("%H")
            if time_range == "today"
            else b_start.strftime("%d")
        )
        buckets.append(
            {
                "label": label,
                "value": b_tokens,
            }
        )

    # 5. Memory Snapshot
    facts_q = (
        select(UserFact)
        .order_by(desc(UserFact.created_at))
        .limit(3)
    )
    top_facts = (await db.execute(facts_q)).scalars().all()
    facts_count = int((await db.execute(select(func.count(UserFact.id)))).scalar() or 0)

    snapshot_summary = (
        top_facts[0].fact_content
        if top_facts
        else "Semantic memory active and indexing operator context."
    )

    # 6. Subsystem states & Health table
    mcp_servers = mcp_manager.list_servers() if hasattr(mcp_manager, "list_servers") else []
    mcp_connected = sum(1 for s in mcp_servers if s.get("status") == "connected")
    mcp_failed = sum(1 for s in mcp_servers if s.get("status") == "error")
    voice_ok = is_voice_ready()
    scheduler_ok = bool(getattr(edith_scheduler, "scheduler", None) and edith_scheduler.scheduler.running)

    active_model = (
        model_manager.active_model_name
        if model_manager._manual_override
        else (await model_manager.resolve_local_model() or model_manager.active_model_name)
    )
    provider_name = type(getattr(model_manager, "active_provider", None)).__name__

    # Build Reasoning Trace from live hub + fallback to latest DB logs if hub empty
    traces = trace_hub.recent(limit=12)
    if not traces:
        syslog_q = (
            select(SystemLog)
            .where(~SystemLog.message.like("API %"))
            .where(~SystemLog.message.like("WebSocket client%"))
            .order_by(desc(SystemLog.created_at))
            .limit(6)
        )
        syslogs = (await db.execute(syslog_q)).scalars().all()
        traces = [
            {
                "id": log.id[:12],
                "timestamp": log.created_at.isoformat(),
                "time_label": log.created_at.strftime("%H:%M"),
                "stage": log.category,
                "status": "error" if log.level in ("ERROR", "CRITICAL") else "completed",
                "title": log.message[:68],
                "detail": log.source,
            }
            for log in syslogs
        ]

    elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)
    from edith.core import metrics
    chat_perf = metrics.summary("chat")
    tracker_perf = metrics.summary("tracker")

    return {
        "range": time_range,
        "query_ms": elapsed_ms,
        "active_core": {
            "name": "EDITH Neural Orchestrator",
            "model": active_model,
            "provider": provider_name,
            "status": "RUNNING",
            "success_rate": chat_perf["success_rate"] if chat_perf["success_rate"] is not None else success_rate,
            "success_delta": None,
            "avg_response_sec": chat_perf["avg_sec"],
            "requests": msg_count + total_actions,
            "description": f"Local-first routing via {active_model} with vector memory & tool execution.",
            "is_live": True,
        },
        "subsystems": [
            {
                "id": "voice",
                "name": "Voice Engine Worker",
                "status": "RUNNING" if voice_ok else "IDLED",
                "description": "Wake-word, Silero VAD, Whisper STT & neural TTS pipeline",
            },
            {
                "id": "mcp",
                "name": "MCP Tool Bridge",
                "status": "FAILED" if mcp_failed > 0 and mcp_connected == 0 else ("RUNNING" if mcp_connected > 0 else "IDLED"),
                "description": f"{mcp_connected} connected / {len(mcp_servers)} configured MCP servers",
            },
        ],
        "usage": {
            "series": buckets,
            "tokens_total": tokens_total,
            "tokens_today": tokens_today,
            "messages_today": messages_today,
            "tokens_local": tokens_local,
            "tokens_cloud": tokens_cloud,
            "local_messages": local_messages,
            "cloud_messages": cloud_messages,
            "avg_tokens_per_msg": avg_tokens_per_msg,
            "tokens_delta": f"+{min(99, max(0, msg_count))}",
            "tasks_total": total_tasks,
            "tasks_completed": completed_tasks,
            "error_rate": error_rate,
        },
        "agent_health": [
            {
                "id": "llm-core",
                "agent": f"LLM Core ({active_model})",
                "status": "RUNNING",
                "success_rate": success_rate,
                "requests": msg_count,
                "response_sec": chat_perf["avg_sec"],
                "cost": 0.0,
            },
            {
                "id": "tool-orch",
                "agent": "Tool Orchestrator",
                "status": "RUNNING",
                "success_rate": round((success_actions / max(1, total_actions)) * 100, 1) if total_actions else 100.0,
                "requests": total_actions,
                "response_sec": tracker_perf["avg_sec"],
                "cost": 0.0,
            },
            {
                "id": "voice-worker",
                "agent": "Voice Pipeline",
                "status": "RUNNING" if voice_ok else "IDLED",
                "success_rate": None,
                "requests": 0,
                "response_sec": None,
                "cost": 0.0,
            },
            {
                "id": "scheduler",
                "agent": "Task Scheduler",
                "status": "RUNNING" if scheduler_ok else "IDLED",
                "success_rate": 100.0 if scheduler_ok else 0.0,
                "requests": total_tasks,
                "response_sec": None,
                "cost": 0.0,
            },
        ],
        "reasoning_trace": traces,
        "memory_snapshot": {
            "title": "SEMANTIC CONTEXT",
            "total_facts": facts_count,
            "summary": snapshot_summary[:140],
            "top_facts": [
                {
                    "id": f.id,
                    "category": f.category,
                    "content": f.fact_content,
                    "confidence": f.confidence_score,
                }
                for f in top_facts
            ],
        },
    }

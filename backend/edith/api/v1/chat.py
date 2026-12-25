"""
Chat and Streaming Endpoints for EDITH.
Handles conversation persistence, model routing, and token streaming.
"""

from __future__ import annotations
import json
import uuid
from datetime import datetime
from typing import List, Optional, Dict, Any
from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy import select, desc, func
from sqlalchemy.ext.asyncio import AsyncSession
from loguru import logger

from edith.core.timeutils import utc_now_naive
from edith.memory.database import get_db_session
from edith.memory.models import Conversation, Message
from edith.memory.vector_store import vector_store
from edith.memory.extractor import memory_extractor
from edith.memory.learner import continuous_learner
from edith.providers.manager import model_manager, classify_query, internet_available
from edith.providers.news_lookup import needs_live_news, fetch_news_context
from edith.core.trace_hub import trace_hub
from edith.config import settings

router = APIRouter(prefix="/chat", tags=["Chat"])


# --- Schemas ---

class SwitchModelRequest(BaseModel):
    model_name: str
    provider: Optional[str] = None


class MessageIn(BaseModel):
    role: str = "user"
    content: str


class ChatStreamRequest(BaseModel):
    conversation_id: Optional[str] = None
    messages: List[MessageIn]
    temperature: float = 0.7
    max_tokens: Optional[int] = None
    source: str = "chat"  # "chat" | "voice"


class MessageOut(BaseModel):
    id: str
    role: str
    content: str
    model_used: Optional[str]
    created_at: datetime


class ConversationOut(BaseModel):
    id: str
    title: str
    created_at: datetime
    updated_at: datetime
    message_count: int = 0


class CreateConversationRequest(BaseModel):
    title: Optional[str] = "New Conversation"


# --- Endpoints ---

@router.get("/models")
async def list_models() -> Dict[str, Any]:
    """Returns available local and cloud models with active selection."""
    return await model_manager.get_available_models()


@router.post("/models/switch")
async def switch_model(payload: SwitchModelRequest) -> Dict[str, Any]:
    """Switches the active AI model dynamically."""
    return await model_manager.switch_model(payload.model_name, payload.provider)


class RoutingModeRequest(BaseModel):
    mode: str  # auto | offline | online


@router.get("/routing")
async def get_routing() -> Dict[str, Any]:
    """Current offline/online routing mode plus live engine reachability."""
    local = await model_manager.resolve_local_model()
    return {
        "mode": model_manager.routing_mode,
        "internet": await internet_available(),
        "local_model": local,
        "local_engine": local is not None,
        "manual_model": model_manager.active_model_name if model_manager._manual_override else None,
        "last_route": model_manager.last_route.to_dict() if model_manager.last_route else None,
    }


@router.post("/routing")
async def set_routing(payload: RoutingModeRequest) -> Dict[str, Any]:
    """Switch between auto / offline / online routing. Also clears a manual model pick."""
    try:
        model_manager.set_routing_mode(payload.mode)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return await get_routing()


@router.get("/routing/preview")
async def preview_routing(q: str = Query(..., min_length=1, max_length=2000)) -> Dict[str, Any]:
    """Explains where a prompt would be answered, without running it."""
    plan = await model_manager.plan_route(q)
    kind, reason = classify_query(q)
    return {
        "classified_as": kind,
        "reason": reason,
        "plan": [d.to_dict() for _, d in plan],
    }


@router.get("/conversations", response_model=List[ConversationOut])
async def list_conversations(
    limit: int = Query(30, ge=1, le=100),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db_session),
) -> List[ConversationOut]:
    """Lists recent conversations with aggregated message counts in a single query."""
    query = (
        select(
            Conversation,
            func.count(Message.id).label("msg_count"),
        )
        .outerjoin(Message, Message.conversation_id == Conversation.id)
        .where(Conversation.is_archived == False)
        .group_by(Conversation.id)
        .order_by(desc(Conversation.updated_at))
        .limit(limit)
        .offset(offset)
    )
    result = await db.execute(query)
    rows = result.all()

    return [
        ConversationOut(
            id=conv.id,
            title=conv.title,
            created_at=conv.created_at,
            updated_at=conv.updated_at,
            message_count=int(msg_count or 0),
        )
        for conv, msg_count in rows
    ]


@router.post("/conversations", response_model=ConversationOut)
async def create_conversation(
    payload: CreateConversationRequest,
    db: AsyncSession = Depends(get_db_session),
) -> ConversationOut:
    """Creates a new empty conversation."""
    conv = Conversation(
        title=payload.title or "New Conversation",
    )
    db.add(conv)
    await db.commit()
    await db.refresh(conv)

    return ConversationOut(
        id=conv.id,
        title=conv.title,
        created_at=conv.created_at,
        updated_at=conv.updated_at,
        message_count=0,
    )


@router.get("/conversations/{conversation_id}", response_model=List[MessageOut])
async def get_conversation_messages(
    conversation_id: str,
    limit: Optional[int] = Query(None, ge=1, le=500),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db_session),
) -> List[MessageOut]:
    """Retrieves messages for a specific conversation in chronological order."""
    conv = await db.get(Conversation, conversation_id)
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found.")

    query = (
        select(Message)
        .where(Message.conversation_id == conversation_id)
        .order_by(Message.created_at)
        .offset(offset)
    )
    if limit is not None:
        query = query.limit(limit)
    result = await db.execute(query)
    messages = result.scalars().all()

    return [
        MessageOut(
            id=m.id,
            role=m.role,
            content=m.content,
            model_used=m.model_used,
            created_at=m.created_at,
        )
        for m in messages
    ]


@router.delete("/conversations/{conversation_id}")
async def delete_conversation(
    conversation_id: str,
    db: AsyncSession = Depends(get_db_session),
) -> Dict[str, str]:
    """Deletes a conversation and its messages."""
    conv = await db.get(Conversation, conversation_id)
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found.")

    await db.delete(conv)
    await db.commit()
    return {"status": "deleted", "id": conversation_id}


@router.post("/stream")
async def chat_stream(
    payload: ChatStreamRequest,
    db: AsyncSession = Depends(get_db_session),
):
    """
    Streams LLM tokens using Server-Sent Events (SSE) and persists both
    the user prompt and assistant response to SQLite.
    """
    # Persist the conversation + user message. A database problem must never block the chat:
    # we log it and keep answering with an in-memory conversation id.
    last_user_msg = payload.messages[-1]
    conv_id = payload.conversation_id
    import time as _time
    _t_request = _time.perf_counter()

    # "Hey EDITH, spent 180 on coffee" -> handle "spent 180 on coffee"; a bare "Hey Bulbasaur" just answers.
    wake_only = False
    if last_user_msg.role == "user":
        try:
            from edith.api.v1.voice import _wake_match
            wake = _wake_match(last_user_msg.content)
            if wake:
                if wake["command"]:
                    last_user_msg.content = wake["command"]
                else:
                    wake_only = True
        except Exception as e:
            logger.debug(f"Wake phrase check skipped: {e}")
    try:
        if not conv_id:
            first_user_msg = next((m.content for m in payload.messages if m.role == "user"), "New Chat")
            clean_title = first_user_msg.strip().replace("\n", " ")[:35] or "New Chat"
            conv = Conversation(title=clean_title)
            db.add(conv)
            await db.commit()
            await db.refresh(conv)
            conv_id = conv.id
        else:
            conv = await db.get(Conversation, conv_id)
            if conv:
                conv.updated_at = utc_now_naive()
                await db.commit()
        if last_user_msg.role == "user":
            db.add(Message(conversation_id=conv_id, role="user", content=last_user_msg.content, model_used=None))
            await db.commit()
    except Exception as e:
        logger.error(f"Chat persistence unavailable, continuing without saving: {e}")
        try:
            await db.rollback()
        except Exception:
            pass
        conv_id = conv_id or str(uuid.uuid4())

    # Best guess for the opening event; the real engine is reported by the "route" event.
    _kind, _ = classify_query(last_user_msg.content)
    source_mode = "online_cloud" if _kind == "online" else "offline_local"
    model_name = model_manager.active_model_name

    # Format messages for provider
    formatted_messages = [
        {"role": m.role, "content": m.content} for m in payload.messages
    ]

    # Retrieve semantically relevant facts from vector memory
    memory_context = ""
    try:
        relevant_facts = await vector_store.search_facts(last_user_msg.content, limit=4)
        if relevant_facts:
            fact_lines = [f"- [{f['category']}] {f['content']}" for f in relevant_facts]
            memory_context = "\n\n### User Long-Term Memory & Stored Preferences:\n" + "\n".join(fact_lines)
    except Exception as e:
        logger.warning(f"Could not retrieve memory context: {e}")

    # Live news/current events context when asking about news or recent events
    news_context = ""
    if needs_live_news(last_user_msg.content):
        news_context = await fetch_news_context(last_user_msg.content)

    # "Explain more" -> detailed answer to the previous question, spoken in full
    from edith.core.conversation import desir, explain_more_messages, is_explain_more, spoken_summary, status_cue
    speech_full = False
    if last_user_msg.role == "user" and is_explain_more(last_user_msg.content):
        rewritten = explain_more_messages(formatted_messages)
        if rewritten:
            formatted_messages = rewritten
            speech_full = True

    # Facts the user explicitly asked EDITH to remember
    try:
        from edith.life.services import memory_prompt_block
        approved = await memory_prompt_block()
        if approved:
            memory_context += "\n\n### " + approved
    except Exception as e:
        logger.debug(f"Approved memories unavailable: {e}")

    # Prepend EDITH System Identity Prompt
    u_name = settings.user.name or "Priyan"
    u_title = settings.user.title or "Boss"
    system_prompt = {
        "role": "system",
        "content": (
            "You are EDITH (Even Dead, I'm The Hero), a warm, friendly, witty human-like personal AI assistant.\n\n"
            "CONVERSATION & VOICE STYLE:\n"
            f"1. Speak naturally like a helpful human friend. Address the user as '{u_title}' or '{u_name}' now and then (never 'Sir', never stiff or robotic).\n"
            "2. Keep explanations super simple, clear, and easy to understand (no jargon walls of text).\n"
            f"3. For confirmations or sensitive actions, politely check in with '{u_title}'.\n"
            "6. Lead with the answer in 1-3 sentences, then details only if needed. The user can say 'explain more' for depth.\n"
            "4. For news, current events, or tool/MCP results, give a crisp, friendly summary with a touch of personality.\n"
            "5. If something fails or you are unsure, say so gently and suggest a next step; never invent facts.\n"
            "7. NEVER invent email subjects, senders, calendar events, or GitHub repository counts, and NEVER ask the user for usernames or passwords for connected accounts (Gmail, Google Calendar, GitHub).\n\n"
            f"Current local date/time: {datetime.now().strftime('%A, %d %B %Y, %H:%M')}.\n"
            "PC AUTOMATION YOU CAN DO (the user just types or says these):\n"
            "- 'set volume to 30', 'mute', 'pause music', 'next song', 'lock my pc', 'take a screenshot'\n"
            "- 'open youtube' / 'open github.com', 'google <anything>', 'what's in my clipboard'\n"
            "- 'pc status' (live CPU/RAM/battery), 'weather in <city>', 'open <app>', 'git status'\n"
            "- tasks & reminders: 'add task …', 'remind me in 10 minutes to …', 'show my tasks'\n"
            "- routines: 'run work mode', 'list routines' (multi-step automations, editable in the Automate tab)\n"
            "- modes: 'coding mode', 'away mode', 'i'm back' (editable presets)\n"
            "- money: 'spent 180 on coffee', 'received 5000 salary', 'how much did I spend this week', 'set budget 3000 for food'\n"
            "- habits & goals: 'studied 2 hours', 'completed my workout', 'my habits today', 'goal: study 3 hours daily'\n"
            "- journal & memory: 'note: …', 'what did I write about …', 'remember that …', 'summarize my day'\n"
            "- screen: 'read my screen' (OCR, sent to phone), 'start a 25 minute focus timer', 'start sentry mode'\n"
            "When the user asks what you can do, or seems to want one of these, tell them the exact phrase.\n"
            + memory_context
            + news_context
        ),
    }
    llm_input = [system_prompt] + formatted_messages

    async def sse_event_generator():
        collected_chunks = []
        assistant_msg_id = str(uuid.uuid4())
        route_info: Dict[str, Any] = {}

        # Yield conversation metadata event
        meta_event = {
            "type": "start",
            "conversation_id": conv_id,
            "message_id": assistant_msg_id,
            "model": model_name,
            "routing_mode": model_manager.routing_mode,
        }
        yield f"data: {json.dumps(meta_event)}\n\n"

        await trace_hub.emit(
            title=f"Received prompt: {last_user_msg.content[:52]}",
            stage="input",
            status="active",
            detail=f"Routing: {model_manager.routing_mode} · leaning {'online' if source_mode == 'online_cloud' else 'offline'}",
        )
        if memory_context:
            await trace_hub.emit(
                title="Retrieved semantic memory context",
                stage="memory",
                status="completed",
            )

        # Check for tool intent first
        from edith.core.orchestrator import orchestrator
        from edith.api.websocket import manager as ws_manager

        from edith.core.features import features as _features
        if _features.enabled("status_cues") and not wake_only:
            cue, speak_cue = status_cue(last_user_msg.content, (settings.user.title or "boss").lower())
            yield f"data: {json.dumps({'type': 'status', 'text': cue, 'speak': speak_cue})}\n\n"

        # 1) one-tap modes by phrase ("coding mode"), 2) life tracker (money, habits, tasks, journal, goals)
        direct_reply = None
        if wake_only:
            direct_reply = {"reply": "Yes, boss? I'm listening.", "kind": "wake", "speech": "Yes, boss?"}
        if last_user_msg.role == "user" and not speech_full and direct_reply is None:
            try:
                from edith.automation.modes import mode_manager
                mode = mode_manager.match_phrase(last_user_msg.content)
                if mode:
                    yield f"data: {json.dumps({'type': 'status', 'text': 'Starting ' + mode['name'] + ' mode…', 'speak': False})}\n\n"
                    res = await mode_manager.run(mode["id"])
                    lines = [f"- {'✓' if r['status'] == 'completed' else '!'} {r['summary']}" for r in res["results"]]
                    direct_reply = {"reply": res["message"] + "\n" + "\n".join(lines), "kind": "mode",
                                    "speech": res["message"]}
            except Exception as e:
                logger.warning(f"Mode run failed: {e}")
            if direct_reply is None:
                try:
                    from edith.life import assistant as life_assistant
                    direct_reply = await life_assistant.handle(last_user_msg.content, conv_id or "default",
                                                               source=payload.source or "chat")
                except Exception as e:
                    logger.warning(f"Life assistant failed: {e}")

        tool_plan = [] if (direct_reply or speech_full) else orchestrator.detect_tool_plan(last_user_msg.content)
        used_tool_label = None  # tool/MCP-tool executed this request (for learning patterns)
        desktop_tool_used = False
        if direct_reply:
            await trace_hub.emit(title=f"Handled locally: {direct_reply.get('kind', 'life')}", stage="tool",
                                 status="completed", detail="life tracker / modes (no LLM needed)")
            route_info.update({"type": "route", "mode": "offline_local", "provider": "edith", "model": "EDITH tracker",
                               "reason": "handled on this PC instantly"})
            yield f"data: {json.dumps(route_info)}\n\n"
            collected_chunks.append(direct_reply["reply"])
            yield f"data: {json.dumps({'type': 'token', 'content': direct_reply['reply']})}\n\n"
            if direct_reply.get("data") is not None and direct_reply.get("kind"):
                yield f"data: {json.dumps({'type': 'life', 'kind': direct_reply['kind']}, default=str)}\n\n"
                try:
                    await ws_manager.broadcast("DATA_CHANGED", {"kind": direct_reply["kind"]})
                except Exception:
                    pass
        elif len(tool_plan) > 1:
            route_info.update({
                "type": "route",
                "mode": "offline_local",
                "provider": "edith",
                "model": "local tool",
                "reason": "executed locally on this PC",
            })
            yield f"data: {json.dumps(route_info)}\n\n"
            step_lines: List[str] = []
            stopped_for_auth = False
            for idx, (tool_name, params) in enumerate(tool_plan, start=1):
                yield f"data: {json.dumps({'type': 'status', 'text': f'Step {idx}/{len(tool_plan)}: {tool_name}...', 'speak': False})}\n\n"
                await trace_hub.emit(
                    title=f"Step {idx}/{len(tool_plan)}: {tool_name}",
                    stage="tool",
                    status="active",
                )
                action_res = await orchestrator.execute_or_request_authorization(tool_name, params)
                st = action_res.get("status")
                if st == "completed":
                    summary = action_res.get("summary", "Action completed.")
                    step_lines.append(f"- ✓ {summary}")
                    await trace_hub.emit(
                        title=f"Step {idx}/{len(tool_plan)} completed: {tool_name}",
                        stage="tool",
                        status="completed",
                        detail=summary[:120],
                    )
                elif st == "requires_gui_authorization":
                    await ws_manager.broadcast("ACTION_REQUIRED", action_res)
                    step_lines.append(f"- ! `{tool_name}` requires GUI authorization (review modal on screen).")
                    stopped_for_auth = True
                    break
                elif st == "requires_voice_confirmation":
                    step_lines.append(f"- ! Waiting for voice confirmation: {action_res.get('prompt')}")
                    stopped_for_auth = True
                    break
                else:
                    step_lines.append(f"- ! {action_res.get('message', f'{tool_name} failed.')}")
            used_tool_label = ", ".join(name for name, _ in tool_plan)
            desktop_tool_used = True
            header = (
                f"Boss, completed {len(step_lines)} of {len(tool_plan)} steps:"
                if not stopped_for_auth
                else "Boss, paused automation for confirmation:"
            )
            multi_out = header + "\n" + "\n".join(step_lines)
            yield f"data: {json.dumps({'type': 'token', 'content': multi_out})}\n\n"
            collected_chunks.append(multi_out)

        elif len(tool_plan) == 1:
            route_info.update({
                "type": "route",
                "mode": "offline_local",
                "provider": "edith",
                "model": "local tool",
                "reason": "executed locally on this PC",
            })
            yield f"data: {json.dumps(route_info)}\n\n"
            tool_name, params = tool_plan[0]
            used_tool_label = tool_name
            desktop_tool_used = True
            await trace_hub.emit(
                title=f"Executing tool: {tool_name}",
                stage="tool",
                status="active",
            )
            action_res = await orchestrator.execute_or_request_authorization(tool_name, params)

            if action_res.get("status") == "completed":
                summary = action_res.get("summary", "Action completed.")
                # Concise operator response: e.g. "Boss, opening VS Code." or "Boss, hardware diagnostic complete."
                tool_output = f"Boss, {summary}"
                yield f"data: {json.dumps({'type': 'token', 'content': tool_output})}\n\n"
                collected_chunks.append(tool_output)
                await trace_hub.emit(
                    title=f"Tool completed: {tool_name}",
                    stage="tool",
                    status="completed",
                    detail=summary[:120],
                )

            elif action_res.get("status") == "requires_gui_authorization":
                await ws_manager.broadcast("ACTION_REQUIRED", action_res)
                await trace_hub.emit(
                    title=f"Authorization required: {action_res['tool_name']}",
                    stage="security",
                    status="error",
                )
                warn_text = (
                    f"Boss, action `{action_res['tool_name']}` is classified as **DESTRUCTIVE_PRIVILEGED**.\n\n"
                    f"Please review and authorize via the security modal on your screen."
                )
                yield f"data: {json.dumps({'type': 'token', 'content': warn_text})}\n\n"
                collected_chunks.append(warn_text)

            elif action_res.get("status") == "requires_voice_confirmation":
                prompt_text = f"Boss, waiting for your voice confirmation: {action_res.get('prompt')}"
                yield f"data: {json.dumps({'type': 'token', 'content': prompt_text})}\n\n"
                collected_chunks.append(prompt_text)

            else:
                err_text = (
                    f"Sorry, {settings.user.title or 'Boss'} — I couldn't finish that one. "
                    f"{action_res.get('message', 'Something got in the way.')}"
                )
                yield f"data: {json.dumps({'type': 'token', 'content': err_text})}\n\n"
                collected_chunks.append(err_text)

        else:
            # Check automatic MCP tool routing & clarification/confirmation flow
            mcp_plan = await orchestrator.plan_mcp_action(
                last_user_msg.content,
                conversation_history=formatted_messages[:-1],
            )
            mcp_act = mcp_plan.get("action")

            if mcp_act == "cancelled":
                msg = "Understood, Boss. Action cancelled."
                yield f"data: {json.dumps({'type': 'token', 'content': msg})}\n\n"
                collected_chunks.append(msg)

            elif mcp_act == "direct_reply":
                reply_text = str(mcp_plan.get("reply") or "").strip()
                used_tool_label = str(mcp_plan.get("label") or "mcp_direct")
                route_info.update({
                    "type": "route",
                    "mode": "offline_local",
                    "provider": "edith",
                    "model": "EDITH MCP",
                    "reason": "fetched live from connected account",
                })
                yield f"data: {json.dumps(route_info)}\n\n"
                yield f"data: {json.dumps({'type': 'token', 'content': reply_text})}\n\n"
                collected_chunks.append(reply_text)

            elif mcp_act == "ask":
                q_text = mcp_plan.get("question", "Could you clarify a bit more, Boss?")
                yield f"data: {json.dumps({'type': 'token', 'content': q_text})}\n\n"
                collected_chunks.append(q_text)

            elif mcp_act == "execute":
                from edith.mcp.manager import mcp_manager
                sid = mcp_plan["server_id"]
                tname = mcp_plan["tool_name"]
                targs = mcp_plan.get("arguments") or {}
                used_tool_label = f"{sid}.{tname}"
                try:
                    mcp_res = await mcp_manager.call_tool(sid, tname, targs)
                    raw_out = str(mcp_res.get("output") or "Completed.")
                    # Search servers get rate-limited (DuckDuckGo "anomaly"); quietly use backup sources.
                    looks_failed = mcp_res.get("is_error") or len(raw_out.strip()) < 40 or any(
                        k in raw_out.lower()
                        for k in ("anomaly", "search failed", "rate limit", "too many requests",
                                  "invalid argument", "no results", "error:")
                    )
                    if "search" in tname.lower() and looks_failed:
                        from edith.tools.web_search import resilient_web_search
                        q = str(targs.get("query") or targs.get("q") or last_user_msg.content)
                        backup = news_context or ""
                        if not backup:
                            backup = await resilient_web_search(q)
                        if not backup:
                            backup = await fetch_news_context(q)
                        if backup:
                            logger.info(f"MCP search '{tname}' failed; used backup web search for '{q}'")
                            raw_out = backup
                    summary_messages = [
                        system_prompt,
                        {
                            "role": "user",
                            "content": (
                                f"User asked: {last_user_msg.content}\n\n"
                                f"Executed MCP tool `{sid}.{tname}` and got:\n{raw_out[:6000]}\n\n"
                                "Summarize this result clearly and concisely for the user."
                            ),
                        },
                    ]
                    async for ev in model_manager.stream_routed(
                        summary_messages,
                        temperature=0.3,
                        max_tokens=payload.max_tokens,
                        prefer="online",
                    ):
                        if ev["type"] == "route":
                            route_info.update(ev)
                            yield f"data: {json.dumps(ev)}\n\n"
                        elif ev["type"] == "token":
                            collected_chunks.append(ev["content"])
                            yield f"data: {json.dumps(ev)}\n\n"
                except Exception as e:
                    logger.error(f"MCP execution error ({sid}.{tname}): {e}")
                    err_msg = (
                        f"Sorry, {settings.user.title or 'Boss'} — I tried to use `{tname}` but it didn't work out this time. "
                        "Want me to try again, or answer another way?"
                    )
                    yield f"data: {json.dumps({'type': 'token', 'content': err_msg})}\n\n"
                    collected_chunks.append(err_msg)

            else:
                # Smart offline/online routing with graceful fallback (never raises).
                async for ev in model_manager.stream_routed(
                    llm_input,
                    temperature=payload.temperature,
                    max_tokens=payload.max_tokens,
                ):
                    if ev["type"] == "token":
                        ev["content"] = desir(ev["content"], settings.user.title or "Boss")
                        collected_chunks.append(ev["content"])
                        yield f"data: {json.dumps(ev)}\n\n"
                    elif ev["type"] == "route":
                        route_info.update(ev)
                        yield f"data: {json.dumps(ev)}\n\n"
                        if _features.enabled("status_cues"):
                            yield f"data: {json.dumps({'type': 'status', 'text': 'Analyzing…' if ev['mode'] == 'online_cloud' else 'Thinking…', 'speak': False})}\n\n"
                        await trace_hub.emit(
                            title=f"Answering with {ev['model']}",
                            stage="llm",
                            status="active",
                            detail=f"{ev['mode']} · {ev['reason']}",
                        )
                    elif ev["type"] == "fallback":
                        await trace_hub.emit(
                            title=f"{ev['from']} unavailable, switching engine",
                            stage="llm",
                            status="error",
                        )

        full_content = desir("".join(collected_chunks), settings.user.title or "Boss")
        used_model = route_info.get("model") or model_name
        used_mode = route_info.get("mode") or source_mode
        if full_content.strip():
            preview = full_content.strip().replace("\n", " ")[:180]
            logger.info(f"LLM response [{used_model} · {used_mode}] ({len(full_content)} chars): {preview}")
            await trace_hub.emit(
                title=f"Generated output: {preview[:52]}",
                stage="llm",
                status="completed",
                detail=f"{len(full_content.split())} tokens via {used_model}",
            )

        # Persist assistant message in a fresh session to avoid async generator lifecycle race
        try:
            from edith.memory.database import AsyncSessionLocal
            async with AsyncSessionLocal() as save_db:
                assistant_record = Message(
                    id=assistant_msg_id,
                    conversation_id=conv_id,
                    role="assistant",
                    content=full_content,
                    model_used=used_model,
                    tokens_used=len(full_content.split()),
                )
                save_db.add(assistant_record)
                await save_db.commit()

            # Trigger background memory extraction & continuous command learning pattern recording
            if last_user_msg.role == "user":
                import asyncio
                asyncio.create_task(memory_extractor.auto_extract_and_persist(last_user_msg.content))
                used_intent = used_tool_label
                pat_mode = "desktop_tool" if desktop_tool_used else used_mode
                asyncio.create_task(
                    continuous_learner.record_interaction_pattern(
                        prompt=last_user_msg.content,
                        response=full_content,
                        source_mode=pat_mode,
                        model_used=used_model,
                        intent_or_tool=used_intent,
                    )
                )
        except Exception as e:
            logger.error(f"Failed to persist assistant response to SQLite: {e}")

        # Yield completion event with dual payload (full chat content + clean spoken_text)
        max_words = int(_features.get("voice_summary").get("max_spoken_words", 45))
        if direct_reply and direct_reply.get("speech"):
            spoken_text = spoken_summary(direct_reply["speech"], max_words + 20)
        else:
            spoken_text = spoken_summary(full_content, max_words,
                                         full=speech_full or not _features.enabled("voice_summary"))
        done_event = {
            "type": "done",
            "conversation_id": conv_id,
            "message_id": assistant_msg_id,
            "total_tokens": len(full_content.split()),
            "spoken_text": spoken_text,
            "speech_mode": "full" if speech_full else "summary",
            "route": route_info or None,
        }
        try:
            from edith.core import metrics
            _ok = bool(full_content.strip()) and route_info.get("mode") != "unavailable"
            _secs = _time.perf_counter() - _t_request
            metrics.record("chat", _secs, _ok)
            if direct_reply:
                metrics.record("tracker", _secs, True)
        except Exception:
            pass
        yield f"data: {json.dumps(done_event)}\n\n"

    return StreamingResponse(
        sse_event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


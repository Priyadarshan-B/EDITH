"""
Real-time Reasoning Trace Hub for EDITH.
Maintains a fast bounded ring buffer of orchestration, tool, memory, and LLM steps
and broadcasts incremental trace events to connected WebSocket clients.
"""

from __future__ import annotations
import uuid
from collections import deque
from typing import Deque, Dict, Any, List, Optional

from edith.core.timeutils import utc_now_naive


class ReasoningTraceHub:
    """In-memory ring buffer and broadcaster for live agent reasoning trace steps."""

    def __init__(self, maxlen: int = 100):
        self._events: Deque[Dict[str, Any]] = deque(maxlen=maxlen)

    def record(
        self,
        title: str,
        stage: str = "orchestrator",
        status: str = "completed",
        detail: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Records a trace event synchronously into the bounded ring buffer."""
        now = utc_now_naive()
        entry = {
            "id": str(uuid.uuid4())[:12],
            "timestamp": now.isoformat(),
            "time_label": now.strftime("%H:%M"),
            "stage": stage,
            "status": status,  # active | completed | error | info
            "title": title,
            "detail": detail,
        }
        self._events.appendleft(entry)
        return entry

    async def emit(
        self,
        title: str,
        stage: str = "orchestrator",
        status: str = "completed",
        detail: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Records a trace event and broadcasts it over WebSocket."""
        entry = self.record(title=title, stage=stage, status=status, detail=detail)
        try:
            from edith.api.websocket import manager as ws_manager
            await ws_manager.broadcast("REASONING_TRACE", entry)
        except Exception:
            pass
        return entry

    def recent(self, limit: int = 20) -> List[Dict[str, Any]]:
        """Returns the most recent reasoning trace entries."""
        return list(self._events)[: max(1, min(limit, len(self._events) or 1))]


trace_hub = ReasoningTraceHub()

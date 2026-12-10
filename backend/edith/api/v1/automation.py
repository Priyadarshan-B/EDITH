"""
Automation API: routines (multi-step automations) and one-tap quick commands.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from edith.automation.routines import routine_manager

router = APIRouter(prefix="/automation", tags=["Automation"])


class RoutineIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=60)
    description: str = ""
    steps: List[str] = Field(..., min_length=1)
    schedule_time: Optional[str] = None  # "HH:MM"
    schedule_days: Optional[List[str]] = None  # ["mon", ...]


class RoutinePatch(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    steps: Optional[List[str]] = None
    enabled: Optional[bool] = None
    schedule_time: Optional[str] = None
    schedule_days: Optional[List[str]] = None


class QuickCommand(BaseModel):
    command: str = Field(..., min_length=1, max_length=300)


@router.get("/routines")
async def list_routines() -> List[Dict[str, Any]]:
    return routine_manager.list()


@router.post("/routines")
async def create_routine(payload: RoutineIn) -> Dict[str, Any]:
    try:
        return routine_manager.create(**payload.model_dump())
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.patch("/routines/{routine_id}")
async def update_routine(routine_id: str, payload: RoutinePatch) -> Dict[str, Any]:
    changes = payload.model_dump(exclude_unset=True)
    try:
        return routine_manager.update(routine_id, **changes)
    except KeyError:
        raise HTTPException(status_code=404, detail="Routine not found.")
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.delete("/routines/{routine_id}")
async def delete_routine(routine_id: str) -> Dict[str, Any]:
    if not routine_manager.delete(routine_id):
        raise HTTPException(status_code=404, detail="Routine not found.")
    return {"status": "deleted", "id": routine_id}


@router.post("/routines/{routine_id}/run")
async def run_routine(routine_id: str) -> Dict[str, Any]:
    return await routine_manager.run(routine_id)


@router.post("/quick")
async def quick_command(payload: QuickCommand) -> Dict[str, Any]:
    """Runs one plain-English automation command (e.g. 'set volume to 30') through the normal safety tiers."""
    from edith.core.orchestrator import orchestrator

    intent = orchestrator.detect_tool_intent(payload.command)
    if not intent:
        return {"status": "not_understood", "message": "I didn't recognise that as a PC command. Try asking in Chat."}
    tool_name, params = intent
    res = await orchestrator.execute_or_request_authorization(tool_name, params)
    if res.get("status") == "requires_gui_authorization":
        from edith.api.websocket import manager as ws_manager

        await ws_manager.broadcast("ACTION_REQUIRED", res)
    res.setdefault("tool_name", tool_name)
    return res

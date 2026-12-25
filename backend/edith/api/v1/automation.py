"""
Automation API: routines (multi-step automations) and one-tap quick commands.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from edith.automation.routines import routine_manager
from edith.automation.triggers import trigger_manager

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


class TriggerCondition(BaseModel):
    type: str = Field(..., description="battery_below | battery_above | disk_free_below | ram_usage_above")
    percent: int = Field(..., ge=0, le=100)
    only_unplugged: Optional[bool] = None


class TriggerAction(BaseModel):
    type: str = Field(..., description="notify | run_routine | run_mode | command")
    title: Optional[str] = None
    body: Optional[str] = None
    name: Optional[str] = None
    id: Optional[str] = None
    text: Optional[str] = None


class TriggerIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=60)
    description: str = ""
    condition: TriggerCondition
    action: TriggerAction
    cooldown_seconds: Optional[int] = None
    enabled: bool = True


class TriggerPatch(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    condition: Optional[TriggerCondition] = None
    action: Optional[TriggerAction] = None
    cooldown_seconds: Optional[int] = None
    enabled: Optional[bool] = None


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


# ------------------------------------------------------------------ smart triggers

@router.get("/triggers")
async def list_triggers() -> Dict[str, Any]:
    return {"triggers": trigger_manager.list()}


@router.get("/triggers/metrics")
async def trigger_metrics() -> Dict[str, Any]:
    """Live machine snapshot the trigger engine reacts to (for the UI)."""
    return trigger_manager.read_metrics()


@router.post("/triggers")
async def create_trigger(payload: TriggerIn) -> Dict[str, Any]:
    try:
        return trigger_manager.create(
            name=payload.name,
            condition=payload.condition.model_dump(exclude_none=True),
            action=payload.action.model_dump(exclude_none=True),
            description=payload.description,
            cooldown_seconds=(
                payload.cooldown_seconds if payload.cooldown_seconds is not None else 900
            ),
            enabled=payload.enabled,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.patch("/triggers/{trigger_id}")
async def update_trigger(trigger_id: str, payload: TriggerPatch) -> Dict[str, Any]:
    changes = payload.model_dump(exclude_unset=True)
    if changes.get("condition") is not None:
        changes["condition"] = payload.condition.model_dump(exclude_none=True)
    if changes.get("action") is not None:
        changes["action"] = payload.action.model_dump(exclude_none=True)
    try:
        return trigger_manager.update(trigger_id, **changes)
    except KeyError:
        raise HTTPException(status_code=404, detail="Trigger not found.")
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.delete("/triggers/{trigger_id}")
async def delete_trigger(trigger_id: str) -> Dict[str, Any]:
    if not trigger_manager.delete(trigger_id):
        raise HTTPException(status_code=404, detail="Trigger not found.")
    return {"status": "deleted", "id": trigger_id}


@router.post("/triggers/{trigger_id}/test")
async def test_trigger(trigger_id: str) -> Dict[str, Any]:
    """Fires the trigger's action right now (ignores cooldown) so the user can verify it."""
    return await trigger_manager.test_fire(trigger_id)

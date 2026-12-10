"""
REST API for desktop features: screen OCR, sentry mode, focus timer & app usage, smart clipboard,
universal search, file intelligence, PC health and one-tap modes.
"""

from __future__ import annotations

import asyncio
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from edith.automation.modes import ACTIONS, ModeError, mode_manager
from edith.core.features import features
from edith.desktop import knowledge as K
from edith.desktop.focus import focus_timer, usage_summary
from edith.desktop.ocr import OCR_DIR, screen_to_text
from edith.desktop.sentry import SENTRY_DIR, sentry

router = APIRouter(tags=["Desktop"])


# ----------------------------------------------------------------- screen OCR

class OcrIn(BaseModel):
    target: str = Field("screen", pattern="^(screen|window)$")
    send_to_phone: Optional[bool] = None


@router.post("/desktop/ocr")
async def ocr(body: OcrIn):
    return await screen_to_text(body.target, body.send_to_phone)


@router.get("/desktop/ocr/image/{name}")
async def ocr_image(name: str):
    p = (OCR_DIR / name).resolve()
    if p.parent != OCR_DIR.resolve() or not p.exists() or not name.startswith("capture-"):
        raise HTTPException(404, "Image not found")
    return FileResponse(p, media_type="image/png")


# ----------------------------------------------------------------- sentry

@router.get("/desktop/sentry")
async def sentry_status():
    return sentry.status()


@router.post("/desktop/sentry/{action}")
async def sentry_action(action: str):
    if action == "start":
        return sentry.start()
    if action == "stop":
        return await asyncio.get_running_loop().run_in_executor(None, sentry.stop)
    raise HTTPException(400, "action must be start or stop")


@router.get("/desktop/sentry/snapshot/{name}")
async def sentry_snapshot(name: str):
    if not features.get("sentry").get("send_snapshot_to_phone"):
        raise HTTPException(403, "Snapshot sharing is turned off in sentry privacy settings.")
    p = (SENTRY_DIR / name).resolve()
    if p.parent != SENTRY_DIR.resolve() or not p.exists() or not name.startswith("motion-"):
        raise HTTPException(404, "Snapshot not found")
    return FileResponse(p, media_type="image/jpeg")


# ----------------------------------------------------------------- focus & usage

class FocusIn(BaseModel):
    minutes: int = Field(25, ge=1, le=240)
    label: str = "Focus"


@router.get("/desktop/focus")
async def focus_status():
    return {"current": await focus_timer.current(), "stats_7d": await focus_timer.stats(7)}


@router.post("/desktop/focus/start")
async def focus_start(body: FocusIn):
    return await focus_timer.start(body.minutes, body.label)


@router.post("/desktop/focus/stop")
async def focus_stop():
    return {"stopped": await focus_timer.stop()}


@router.get("/desktop/usage")
async def usage(day: Optional[str] = None):
    return {**(await usage_summary(day)), "tracking": features.enabled("focus_tracking")}


# ----------------------------------------------------------------- clipboard

class ClipIn(BaseModel):
    content: str = Field(..., min_length=1, max_length=50_000)
    copy_to_pc: bool = True


class ClipPatch(BaseModel):
    pinned: Optional[bool] = None


@router.get("/desktop/clipboard")
async def clipboard(q: Optional[str] = None, kind: Optional[str] = None, limit: int = Query(50, le=200)):
    return {"enabled": features.enabled("clipboard"), "items": await K.list_clips(q, kind, limit)}


@router.post("/desktop/clipboard")
async def clipboard_push(body: ClipIn):
    """From the phone: store the text and put it on the PC clipboard."""
    item = await K.save_clip(body.content, origin="phone", force=True)
    if body.copy_to_pc:
        import pyperclip
        await asyncio.get_running_loop().run_in_executor(None, pyperclip.copy, body.content)
        from edith.desktop.knowledge import clipboard_watcher
        clipboard_watcher._last = body.content  # don't re-capture our own copy
    return {"status": "ok", "item": item}


@router.patch("/desktop/clipboard/{clip_id}")
async def clipboard_patch(clip_id: str, body: ClipPatch):
    c = await K.update_clip(clip_id, pinned=body.pinned)
    if not c:
        raise HTTPException(404, "Item not found")
    return c


@router.delete("/desktop/clipboard/{clip_id}")
async def clipboard_delete(clip_id: str):
    if not await K.delete_clip(clip_id):
        raise HTTPException(404, "Item not found")
    return {"status": "deleted"}


@router.post("/desktop/clipboard/{clip_id}/summarize")
async def clipboard_summarize(clip_id: str):
    items = [c for c in await K.list_clips(limit=200) if c["id"] == clip_id]
    if not items:
        raise HTTPException(404, "Item not found")
    c = items[0]
    from edith.providers.manager import model_manager
    instr = {"code": "Explain what this code does in 2-3 sentences and point out any obvious bug.",
             "link": "Say in one sentence what this link probably points to, based on the URL only."}.get(
        c["kind"], "Summarise this in 2-3 short sentences.")
    summary = await model_manager.generate_with_fallback(
        [{"role": "user", "content": f"{instr}\n---\n{c['content'][:8000]}"}], temperature=0.2, max_tokens=250, soft_fallback=True)
    return await K.update_clip(clip_id, summary=summary.strip())


# ----------------------------------------------------------------- search, files, health

@router.get("/desktop/search")
async def search(q: str = Query(..., min_length=2, max_length=200)):
    return await K.universal_search(q)


class FileAskIn(BaseModel):
    path: str = Field(..., min_length=2)
    question: Optional[str] = None


@router.post("/desktop/files/ask")
async def file_ask(body: FileAskIn):
    try:
        return await K.ask_document(body.path, body.question)
    except PermissionError as e:
        raise HTTPException(403, str(e))
    except FileNotFoundError as e:
        raise HTTPException(404, str(e))
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.get("/desktop/health")
async def health():
    return await asyncio.get_running_loop().run_in_executor(None, K.pc_health)


# ----------------------------------------------------------------- modes

class ModeIn(BaseModel):
    id: Optional[str] = None
    name: str
    icon: Optional[str] = "zap"
    description: Optional[str] = ""
    trigger_phrases: List[str] = []
    steps: List[Dict[str, Any]]


class RawIn(BaseModel):
    yaml: str


@router.get("/automation/modes")
async def modes():
    return {"modes": mode_manager.list(), "actions": ACTIONS}


@router.get("/automation/modes/raw")
async def modes_raw():
    return {"yaml": mode_manager.raw()}


@router.put("/automation/modes/raw")
async def modes_set_raw(body: RawIn):
    try:
        return {"modes": mode_manager.set_raw(body.yaml)}
    except ModeError as e:
        raise HTTPException(400, str(e))


@router.post("/automation/modes")
async def mode_upsert(body: ModeIn):
    try:
        return mode_manager.upsert(body.model_dump())
    except (ModeError, ValueError) as e:
        raise HTTPException(400, str(e))


@router.delete("/automation/modes/{mode_id}")
async def mode_delete(mode_id: str):
    if not mode_manager.delete(mode_id):
        raise HTTPException(404, "Mode not found")
    return {"status": "deleted"}


@router.post("/automation/modes/{mode_id}/run")
async def mode_run(mode_id: str, dry_run: bool = False):
    res = await mode_manager.run(mode_id, dry_run=dry_run)
    if res["status"] == "error":
        raise HTTPException(404, res["message"])
    return res

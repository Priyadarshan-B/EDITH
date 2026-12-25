"""
Focus timer (Pomodoro-style sessions stored in SQLite) and optional app-usage tracking
(which app is in front, every few seconds; only app names are stored, never window contents).
"""

from __future__ import annotations

import asyncio
import sys
from datetime import datetime, timedelta
from typing import Any, Dict, Optional

from loguru import logger
from sqlalchemy import select

from edith.life.models import AppUsage, FocusSession
from edith.memory.database import get_async_session


def _now() -> datetime:
    return datetime.now().replace(microsecond=0)


def _fs(f: FocusSession) -> Dict[str, Any]:
    end_planned = f.started_at + timedelta(minutes=f.planned_minutes)
    remaining = max(0, int((end_planned - _now()).total_seconds())) if f.status == "running" else 0
    return {"id": f.id, "label": f.label, "planned_minutes": f.planned_minutes, "started_at": f.started_at.isoformat(),
            "ends_at": end_planned.isoformat(), "ended_at": f.ended_at.isoformat() if f.ended_at else None,
            "status": f.status, "remaining_seconds": remaining, "distractions": f.distractions}


class FocusTimer:
    def __init__(self) -> None:
        self._task: Optional[asyncio.Task] = None

    async def current(self) -> Optional[Dict[str, Any]]:
        async with get_async_session() as s:
            f = (await s.execute(select(FocusSession).where(FocusSession.status == "running")
                                 .order_by(FocusSession.started_at.desc()).limit(1))).scalar_one_or_none()
            return _fs(f) if f else None

    async def start(self, minutes: int = 25, label: str = "Focus") -> Dict[str, Any]:
        minutes = max(1, min(int(minutes), 240))
        await self.stop(reason="replaced")
        async with get_async_session() as s:
            f = FocusSession(label=label[:80] or "Focus", planned_minutes=minutes)
            s.add(f)
            await s.commit()
            await s.refresh(f)
            data = _fs(f)
        self._schedule(data["id"], minutes * 60)
        from edith.api.websocket import manager as ws
        await ws.broadcast("FOCUS_STATE", data)
        return data

    def _schedule(self, session_id: str, seconds: float) -> None:
        if self._task and not self._task.done():
            self._task.cancel()
        self._task = asyncio.create_task(self._finish_later(session_id, seconds))

    async def _finish_later(self, session_id: str, seconds: float) -> None:
        try:
            await asyncio.sleep(max(0, seconds))
            await self._finish(session_id, "done")
        except asyncio.CancelledError:
            pass

    async def _finish(self, session_id: str, status: str) -> Optional[Dict[str, Any]]:
        async with get_async_session() as s:
            f = await s.get(FocusSession, session_id)
            if not f or f.status != "running":
                return None
            f.status = status
            f.ended_at = _now()
            await s.commit()
            await s.refresh(f)
            data = _fs(f)
        from edith.api.websocket import manager as ws
        await ws.broadcast("FOCUS_STATE", data)
        if status == "done":
            from edith.life.notify import notify
            await notify("focus", "Focus session complete 🎯",
                         f"{data['label']}: {data['planned_minutes']} minutes done. Take a 5-minute break.", data)
        return data

    async def stop(self, reason: str = "stopped") -> Optional[Dict[str, Any]]:
        cur = await self.current()
        if not cur:
            return None
        if self._task and not self._task.done():
            self._task.cancel()
        return await self._finish(cur["id"], "stopped" if reason != "replaced" else "stopped")

    async def resume_after_restart(self) -> None:
        """Re-arms the timer (or closes it) if the backend restarted mid-session."""
        cur = await self.current()
        if not cur:
            return
        if cur["remaining_seconds"] <= 0:
            await self._finish(cur["id"], "done")
        else:
            self._schedule(cur["id"], cur["remaining_seconds"])

    async def add_distraction(self) -> None:
        cur = await self.current()
        if not cur:
            return
        async with get_async_session() as s:
            f = await s.get(FocusSession, cur["id"])
            if f:
                f.distractions += 1
                await s.commit()

    async def stats(self, days: int = 7) -> Dict[str, Any]:
        since = _now() - timedelta(days=days)
        async with get_async_session() as s:
            rows = (await s.execute(select(FocusSession).where(FocusSession.started_at >= since))).scalars().all()
        done = [r for r in rows if r.status == "done"]
        minutes = sum(((r.ended_at or _now()) - r.started_at).total_seconds() / 60 for r in rows)
        return {"sessions": len(rows), "completed": len(done), "minutes": round(minutes),
                "distractions": sum(r.distractions for r in rows)}


focus_timer = FocusTimer()


# --------------------------------------------------------------------------- app usage

def foreground_app() -> Optional[str]:
    try:
        if sys.platform == "win32":
            import psutil
            import win32gui
            import win32process
            hwnd = win32gui.GetForegroundWindow()
            if not hwnd:
                return None
            _, pid = win32process.GetWindowThreadProcessId(hwnd)
            name = psutil.Process(pid).name().lower().replace(".exe", "")
            title = (win32gui.GetWindowText(hwnd) or "").lower()
        elif sys.platform == "darwin":
            import subprocess
            name = subprocess.check_output(
                ["osascript", "-e", 'tell application "System Events" to get name of first application process whose frontmost is true'],
                text=True, timeout=2,
            ).strip().lower()
            title = ""
        else:
            import subprocess
            title = subprocess.check_output(["xdotool", "getactivewindow", "getwindowname"], text=True, timeout=2).strip().lower()
            name = title.split(" - ")[-1].strip() if title else ""
        if not name:
            return None
        # browsers: classify by well-known site names in the tab title, store only the site word
        if name in ("chrome", "google chrome", "msedge", "firefox", "brave", "opera", "safari"):
            for site in ("youtube", "instagram", "netflix", "reddit", "twitter", "x.com", "facebook", "github",
                         "stack overflow", "chatgpt", "claude", "gmail", "linkedin", "whatsapp"):
                if site in title:
                    return f"{name}:{site}"
        return name
    except Exception:
        return None


def classify_app(app: str, cfg: Dict[str, Any]) -> str:
    a = app.lower()
    if any(d in a for d in cfg.get("distracting_apps", [])):
        return "distracting"
    if any(p in a for p in cfg.get("productive_apps", [])):
        return "productive"
    return "neutral"


class AppUsageTracker:
    INTERVAL = 5

    def __init__(self) -> None:
        self._task: Optional[asyncio.Task] = None
        self._last_distract_alert: Optional[datetime] = None

    @property
    def running(self) -> bool:
        return bool(self._task and not self._task.done())

    def start(self) -> None:
        if not self.running:
            self._task = asyncio.create_task(self._loop())
            logger.info("App usage tracking started.")

    def stop(self) -> None:
        if self.running:
            self._task.cancel()
            logger.info("App usage tracking stopped.")

    async def _loop(self) -> None:
        from edith.core.features import features
        pending: Dict[str, int] = {}
        ticks = 0
        while True:
            try:
                await asyncio.sleep(self.INTERVAL)
                app = await asyncio.get_running_loop().run_in_executor(None, foreground_app)
                if app:
                    pending[app] = pending.get(app, 0) + self.INTERVAL
                    cfg = features.get("focus_tracking")
                    if classify_app(app, cfg) == "distracting" and await focus_timer.current():
                        if not self._last_distract_alert or _now() - self._last_distract_alert > timedelta(minutes=5):
                            self._last_distract_alert = _now()
                            await focus_timer.add_distraction()
                            from edith.life.notify import notify
                            await notify("focus", "Stay focused 🎯", f"{app.split(':')[-1].title()} during a focus session. Back to it!",
                                         toast=True, store=False)
                ticks += 1
                if ticks % 6 == 0 and pending:  # flush every ~30 s
                    await self.flush(pending, features.get("focus_tracking"))
                    pending = {}
            except asyncio.CancelledError:
                if pending:
                    await self.flush(pending, features.get("focus_tracking"))
                raise
            except Exception as e:
                logger.debug(f"App usage tick failed: {e}")

    @staticmethod
    async def flush(pending: Dict[str, int], cfg: Dict[str, Any]) -> None:
        day = _now().date().isoformat()
        async with get_async_session() as s:
            for app, secs in pending.items():
                row = (await s.execute(select(AppUsage).where(AppUsage.day == day, AppUsage.app == app))).scalar_one_or_none()
                if row:
                    row.seconds += secs
                else:
                    s.add(AppUsage(day=day, app=app[:80], seconds=secs, category=classify_app(app, cfg)))
            await s.commit()


app_tracker = AppUsageTracker()


async def usage_summary(day: Optional[str] = None) -> Dict[str, Any]:
    day = day or _now().date().isoformat()
    async with get_async_session() as s:
        rows = (await s.execute(select(AppUsage).where(AppUsage.day == day).order_by(AppUsage.seconds.desc()))).scalars().all()
    by_cat: Dict[str, float] = {"productive": 0, "distracting": 0, "neutral": 0}
    for r in rows:
        by_cat[r.category] = by_cat.get(r.category, 0) + r.seconds / 3600
    return {"day": day, "apps": [{"app": r.app, "minutes": round(r.seconds / 60, 1), "category": r.category} for r in rows[:20]],
            "hours": {k: round(v, 2) for k, v in by_cat.items()}}

"""
Background jobs for EDITH's life & desktop features. Started once from the server lifespan.

- every minute : habit reminders at their set time, due recurring transactions
- every 10 min : PC health warnings (memory/disk/battery/GPU heat), at most once an hour each
- 09:00 daily  : overdue-task digest
- 03:00 daily  : database backup, notification + sentry snapshot clean-up
- optional     : clipboard watcher, app-usage tracker (follow the feature switches)
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta
from typing import Dict, Optional

from loguru import logger

_task: Optional[asyncio.Task] = None
_warned: Dict[str, datetime] = {}
_habit_reminded: Dict[str, str] = {}


async def apply_feature_change(key: str) -> None:
    from edith.core.features import features
    from edith.desktop.focus import app_tracker
    from edith.desktop.knowledge import clipboard_watcher
    from edith.desktop.sentry import sentry

    if key in ("clipboard", "*"):
        clipboard_watcher.start() if features.enabled("clipboard") else clipboard_watcher.stop()
    if key in ("focus_tracking", "*"):
        app_tracker.start() if features.enabled("focus_tracking") else app_tracker.stop()
    if key in ("sentry",) and not features.enabled("sentry") and sentry.running:
        sentry.stop()


async def start() -> None:
    global _task
    from edith.desktop.focus import focus_timer
    await apply_feature_change("*")
    try:
        await focus_timer.resume_after_restart()
    except Exception as e:
        logger.debug(f"Focus resume skipped: {e}")
    if not _task or _task.done():
        _task = asyncio.create_task(_loop())
    asyncio.create_task(_startup_backup())


async def stop() -> None:
    from edith.desktop.focus import app_tracker
    from edith.desktop.knowledge import clipboard_watcher
    from edith.desktop.sentry import sentry
    clipboard_watcher.stop()
    app_tracker.stop()
    if sentry.running:
        await asyncio.get_running_loop().run_in_executor(None, sentry.stop)
    if _task and not _task.done():
        _task.cancel()


async def _startup_backup() -> None:
    from edith.core.features import features
    from edith.life.maintenance import backup_database, list_backups
    from edith.memory.database import db_full_path
    await asyncio.sleep(20)
    if not features.enabled("backups"):
        return
    today = datetime.now().strftime("%Y%m%d")
    if not any(today in b["name"] for b in list_backups(db_full_path)):
        try:
            await asyncio.get_running_loop().run_in_executor(
                None, backup_database, db_full_path, int(features.get("backups").get("keep", 7)))
        except Exception as e:
            logger.warning(f"Startup backup failed: {e}")


async def _loop() -> None:
    minute = 0
    last_daily = ""
    last_digest = ""
    while True:
        try:
            await asyncio.sleep(60 - datetime.now().second)
            now = datetime.now()
            minute += 1
            await _habit_reminders(now)
            from edith.life.services import process_due_recurring
            await process_due_recurring(now)
            if minute % 10 == 0:
                await _health_watch()
            day = now.strftime("%Y-%m-%d")
            if now.hour == 9 and last_digest != day:
                last_digest = day
                await _overdue_digest()
            if now.hour == 3 and last_daily != day:
                last_daily = day
                await _daily_maintenance()
        except asyncio.CancelledError:
            raise
        except Exception as e:
            logger.warning(f"Background tick failed: {e}")


async def _habit_reminders(now: datetime) -> None:
    from edith.life.notify import notify
    from edith.life.services import habits_today
    hhmm = now.strftime("%H:%M")
    day = now.strftime("%Y-%m-%d")
    for h in await habits_today(now):
        if h.get("reminder_time") == hhmm and h["status"] != "completed" and _habit_reminded.get(h["id"]) != day:
            _habit_reminded[h["id"]] = day
            left = h["daily_target"] - h["today"]
            streak = f" Keep your {h['streak']}-day streak alive!" if h["streak"] else ""
            await notify("habit", f"Time for {h['name']}", f"{left:g} {h['unit']} to go today.{streak}", {"habit_id": h["id"]})


async def _health_watch() -> None:
    from edith.desktop.knowledge import pc_health
    from edith.life.notify import notify
    info = await asyncio.get_running_loop().run_in_executor(None, pc_health)
    for w in info["warnings"]:
        key = w.split(" is ")[0] if " is " in w else w[:20]
        last = _warned.get(key)
        if not last or datetime.now() - last > timedelta(hours=1):
            _warned[key] = datetime.now()
            await notify("system", "PC health", w, {"health": {"ram": info["ram"], "gpu": info["gpu"]}}, level="warn")


async def _overdue_digest() -> None:
    from edith.life.notify import notify
    from edith.life.services import list_tasks
    overdue = await list_tasks("overdue", 20)
    pending = await list_tasks("pending", 50)
    if overdue or pending:
        body = (f"{len(overdue)} overdue: " + ", ".join(t["title"] for t in overdue[:3]) + ". ") if overdue else ""
        body += f"{len(pending)} pending in total."
        await notify("reminder", "Today's tasks", body, {"overdue": [t["id"] for t in overdue]}, level="warn" if overdue else "info")


async def _daily_maintenance() -> None:
    from edith.core.features import features
    from edith.desktop.sentry import cleanup_snapshots
    from edith.life.maintenance import backup_database, list_backups
    from edith.life.notify import prune
    from edith.memory.database import db_full_path
    loop = asyncio.get_running_loop()
    today = datetime.now().strftime("%Y%m%d")
    already = any(today in b["name"] for b in list_backups(db_full_path))
    if features.enabled("backups") and not already:
        try:
            await loop.run_in_executor(None, backup_database, db_full_path, int(features.get("backups").get("keep", 7)))
        except Exception as e:
            logger.warning(f"Daily backup failed: {e}")
    await prune(30)
    cleanup_snapshots(int(features.get("sentry").get("keep_snapshots_days", 3)))

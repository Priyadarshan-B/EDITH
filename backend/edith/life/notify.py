"""
Notification hub: one place that stores an alert, pushes it to every connected app
(phone + desktop) over the WebSocket and, optionally, shows a Windows toast.
"""

from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from loguru import logger
from sqlalchemy import select, update

from edith.life.models import Notification
from edith.memory.database import get_async_session


def local_to_utc(dt: datetime) -> datetime:
    """Naive local wall-clock -> naive UTC."""
    if dt.tzinfo is None:
        dt = dt.astimezone()  # assumes local
    return dt.astimezone(timezone.utc).replace(tzinfo=None)


def utc_to_local(dt: datetime) -> datetime:
    """Naive UTC -> naive local wall-clock."""
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone().replace(tzinfo=None)


def notif_dict(n: Notification) -> Dict[str, Any]:
    payload = None
    if n.payload:
        try:
            payload = json.loads(n.payload)
        except Exception:
            payload = None
    return {"id": n.id, "kind": n.kind, "title": n.title, "body": n.body, "payload": payload, "level": n.level,
            "read": n.read, "created_at": n.created_at.isoformat()}


async def notify(kind: str, title: str, body: Optional[str] = None, payload: Optional[Dict[str, Any]] = None,
                 level: str = "info", toast: bool = True, store: bool = True) -> Dict[str, Any]:
    from edith.core.features import features

    if not features.enabled("notifications") and level != "alert":
        toast = False
    data: Dict[str, Any] = {"id": None, "kind": kind, "title": title, "body": body, "payload": payload,
                            "level": level, "read": False, "created_at": datetime.now().replace(microsecond=0).isoformat()}
    if store:
        try:
            async with get_async_session() as s:
                n = Notification(kind=kind, title=title[:160], body=body,
                                 payload=json.dumps(payload, default=str) if payload else None, level=level)
                s.add(n)
                await s.commit()
                await s.refresh(n)
                data = notif_dict(n)
        except Exception as e:
            logger.warning(f"Could not store notification: {e}")
    try:
        from edith.api.websocket import manager as ws_manager
        await ws_manager.broadcast("NOTIFICATION", data)
    except Exception as e:
        logger.debug(f"Notification broadcast skipped: {e}")
    if toast:
        try:
            from edith.productivity.notifications import toast_notifier
            await toast_notifier.send_toast(title, (body or "")[:200])
        except Exception as e:
            logger.debug(f"Toast skipped: {e}")
    return data


async def list_notifications(unread_only: bool = False, kind: Optional[str] = None, limit: int = 50,
                             since: Optional[datetime] = None) -> List[Dict[str, Any]]:
    async with get_async_session() as s:
        stmt = select(Notification)
        if unread_only:
            stmt = stmt.where(Notification.read == False)  # noqa: E712
        if kind:
            stmt = stmt.where(Notification.kind == kind)
        if since:
            stmt = stmt.where(Notification.updated_at > since)
        stmt = stmt.order_by(Notification.created_at.desc()).limit(limit)
        return [notif_dict(n) for n in (await s.execute(stmt)).scalars().all()]


async def mark_read(ids: Optional[List[str]] = None) -> int:
    async with get_async_session() as s:
        stmt = update(Notification).where(Notification.read == False)  # noqa: E712
        if ids:
            stmt = stmt.where(Notification.id.in_(ids))
        res = await s.execute(stmt.values(read=True, updated_at=datetime.now().replace(microsecond=0)))
        await s.commit()
        return res.rowcount or 0


async def delete_notification(nid: str) -> bool:
    async with get_async_session() as s:
        n = await s.get(Notification, nid)
        if not n:
            return False
        await s.delete(n)
        await s.commit()
        return True


async def prune(days: int = 30) -> int:
    cutoff = datetime.now() - timedelta(days=days)
    async with get_async_session() as s:
        rows = (await s.execute(select(Notification).where(Notification.created_at < cutoff,
                                                           Notification.read == True))).scalars().all()  # noqa: E712
        for n in rows:
            await s.delete(n)
        await s.commit()
        return len(rows)

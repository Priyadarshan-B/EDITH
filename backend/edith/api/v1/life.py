"""
REST API for EDITH's personal life system: dashboard, money, habits, journal, goals,
notifications, feature settings, cross-device sync and backups.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from edith.core.features import features
from edith.life import assistant as A
from edith.life import notify as N
from edith.life import parser as P
from edith.life import services as S

router = APIRouter(prefix="/life", tags=["Life"])


def _dt(v: Optional[str]) -> Optional[datetime]:
    if not v:
        return None
    try:
        return datetime.fromisoformat(v.replace("Z", ""))
    except ValueError:
        raise HTTPException(400, f"Bad date: {v}")


# ----------------------------------------------------------------- natural language

class CommandIn(BaseModel):
    text: str = Field(..., min_length=1, max_length=600)
    context: str = "app"


@router.post("/command")
async def command(body: CommandIn):
    """Same brain the chat uses: 'spent 180 on coffee', 'how much did I spend this week' ..."""
    res = await A.handle(body.text, body.context, source="app")
    if res is None:
        return {"handled": False, "reply": "I didn't recognise that as something to track. Try \"spent 180 on coffee\" or \"studied 2 hours\"."}
    return {"handled": True, **res}


@router.get("/dashboard")
async def dashboard():
    snap = await S.dashboard_snapshot()
    snap["notifications_unread"] = len(await N.list_notifications(unread_only=True, limit=99))
    snap["app_usage"] = await S.app_usage_today()
    return snap


@router.get("/summary")
async def summary(period: str = Query("today", pattern="^(today|week|month|last_week|last_month)$")):
    return await S.build_summary(period)


@router.get("/timeline")
async def timeline(day: Optional[str] = None):
    return await S.activity_timeline(_dt(day))


# ----------------------------------------------------------------- money

class TxIn(BaseModel):
    kind: str = Field("expense", pattern="^(expense|income|transfer)$")
    amount: float = Field(..., gt=0)
    category: Optional[str] = None
    description: Optional[str] = None
    method: Optional[str] = None
    occurred_at: Optional[str] = None


class TxPatch(BaseModel):
    kind: Optional[str] = Field(None, pattern="^(expense|income|transfer)$")
    amount: Optional[float] = Field(None, gt=0)
    category: Optional[str] = None
    description: Optional[str] = None
    method: Optional[str] = None
    occurred_at: Optional[str] = None


@router.get("/transactions")
async def transactions(period: Optional[str] = None, kind: Optional[str] = None, category: Optional[str] = None,
                       q: Optional[str] = None, limit: int = Query(100, le=500)):
    start = end = None
    if period:
        start, end, _ = P.period_range(period, datetime.now())
    return await S.list_transactions(start, end, kind, category, q, limit)


@router.post("/transactions")
async def add_tx(body: TxIn):
    cat = body.category or P.guess_category(body.description or "", "income" if body.kind == "income" else "expense")
    tx = await S.add_transaction(body.kind, body.amount, cat, body.description, body.method,
                                 occurred_at=_dt(body.occurred_at), source="app")
    return {"transaction": tx, "warnings": await S.spending_warnings(tx)}


@router.patch("/transactions/{tx_id}")
async def patch_tx(tx_id: str, body: TxPatch):
    tx = await S.update_transaction(tx_id, **body.model_dump(exclude_none=True))
    if not tx:
        raise HTTPException(404, "Transaction not found")
    return tx


@router.delete("/transactions/{tx_id}")
async def delete_tx(tx_id: str):
    if not await S.delete_transaction(tx_id):
        raise HTTPException(404, "Transaction not found")
    return {"status": "deleted"}


@router.get("/money/report")
async def money_report(period: str = "month"):
    tot = await S.totals(period)
    days = 7 if period in ("week", "last_week", "today") else 31
    return {**tot, "trend": await S.spending_trend(days), "budgets": await S.budget_status()}


class BudgetIn(BaseModel):
    category: str = "total"
    monthly_limit: float = Field(..., gt=0)


@router.get("/budgets")
async def budgets():
    return await S.budget_status()


@router.post("/budgets")
async def set_budget(body: BudgetIn):
    return await S.set_budget(body.category, body.monthly_limit)


@router.delete("/budgets/{category}")
async def delete_budget(category: str):
    if not await S.delete_budget(category):
        raise HTTPException(404, "Budget not found")
    return {"status": "deleted"}


@router.get("/recurring")
async def recurring():
    return await S.list_recurring()


@router.post("/recurring/{rid}/{state}")
async def recurring_state(rid: str, state: str):
    if state not in ("pause", "resume"):
        raise HTTPException(400, "state must be pause or resume")
    if not await S.set_recurring_active(rid, state == "resume"):
        raise HTTPException(404, "Recurring rule not found")
    return {"status": state}


# ----------------------------------------------------------------- habits

class HabitIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=60)
    unit: str = "times"
    daily_target: float = Field(1.0, gt=0)
    reminder_time: Optional[str] = Field(None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    keywords: Optional[str] = None
    productive: Optional[bool] = None


class HabitPatch(BaseModel):
    name: Optional[str] = None
    unit: Optional[str] = None
    daily_target: Optional[float] = Field(None, gt=0)
    reminder_time: Optional[str] = Field(None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    keywords: Optional[str] = None
    active: Optional[bool] = None
    productive: Optional[bool] = None


class HabitLogIn(BaseModel):
    amount: float = Field(1.0, gt=0)
    note: Optional[str] = None


@router.get("/habits")
async def habits():
    return await S.habits_today()


@router.post("/habits")
async def create_habit(body: HabitIn):
    try:
        return await S.create_habit(body.name, body.unit, body.daily_target, body.reminder_time, body.keywords, body.productive)
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.patch("/habits/{habit_id}")
async def patch_habit(habit_id: str, body: HabitPatch):
    h = await S.update_habit(habit_id, **body.model_dump(exclude_none=True))
    if not h:
        raise HTTPException(404, "Habit not found")
    return h


@router.delete("/habits/{habit_id}")
async def delete_habit(habit_id: str):
    if not await S.delete_habit(habit_id):
        raise HTTPException(404, "Habit not found")
    return {"status": "deleted"}


@router.post("/habits/{habit_id}/log")
async def log_habit(habit_id: str, body: HabitLogIn):
    h = [x for x in await S.list_habits(False) if x["id"] == habit_id]
    if not h:
        raise HTTPException(404, "Habit not found")
    return await S.log_habit(h[0]["name"], body.amount, h[0]["unit"], note=body.note, source="app")


@router.get("/habits/report")
async def habit_report(period: str = "week"):
    return await S.habit_consistency(period)


# ----------------------------------------------------------------- journal

class JournalIn(BaseModel):
    text: str = Field(..., min_length=1, max_length=5000)
    category: Optional[str] = None


@router.get("/journal")
async def journal(period: Optional[str] = None, category: Optional[str] = None, q: Optional[str] = None):
    if q:
        return await S.search_journal(q, 30)
    start = end = None
    if period:
        start, end, _ = P.period_range(period, datetime.now())
    return await S.list_journal(start, end, category, 100)


@router.post("/journal")
async def add_journal(body: JournalIn):
    parsed = P.parse_journal("note: " + body.text) or {}
    return await S.add_journal(body.text, body.category or parsed.get("category", "note"), parsed.get("topics"),
                               parsed.get("mood"), source="app")


@router.patch("/journal/{entry_id}")
async def patch_journal(entry_id: str, body: JournalIn):
    e = await S.update_journal(entry_id, body.text, body.category)
    if not e:
        raise HTTPException(404, "Entry not found")
    return e


@router.delete("/journal/{entry_id}")
async def delete_journal(entry_id: str):
    if not await S.delete_journal(entry_id):
        raise HTTPException(404, "Entry not found")
    return {"status": "deleted"}


# ----------------------------------------------------------------- goals

class GoalIn(BaseModel):
    title: str = Field(..., min_length=1, max_length=120)
    kind: str = Field("milestones", pattern="^(savings|habit_daily|habit_total|milestones)$")
    target: Optional[float] = None
    unit: Optional[str] = None
    habit: Optional[str] = None
    deadline: Optional[str] = None
    milestones: List[str] = []


class GoalPatch(BaseModel):
    title: Optional[str] = None
    target: Optional[float] = None
    deadline: Optional[str] = None
    status: Optional[str] = Field(None, pattern="^(active|done|archived)$")


class MilestonesIn(BaseModel):
    titles: List[str] = Field(..., min_length=1)


@router.get("/goals")
async def goals(include_archived: bool = False):
    return await S.list_goals(include_archived)


@router.post("/goals")
async def create_goal(body: GoalIn):
    return await S.create_goal(body.title, body.kind, body.target, body.unit, body.habit, _dt(body.deadline),
                               body.milestones)


@router.patch("/goals/{goal_id}")
async def patch_goal(goal_id: str, body: GoalPatch):
    g = await S.update_goal(goal_id, **body.model_dump(exclude_none=True))
    if not g:
        raise HTTPException(404, "Goal not found")
    return g


@router.delete("/goals/{goal_id}")
async def delete_goal(goal_id: str):
    if not await S.delete_goal(goal_id):
        raise HTTPException(404, "Goal not found")
    return {"status": "deleted"}


@router.post("/goals/{goal_id}/milestones")
async def add_milestones(goal_id: str, body: MilestonesIn):
    g = await S.add_milestones(goal_id, body.titles)
    if not g:
        raise HTTPException(404, "Goal not found")
    return g


@router.post("/milestones/{milestone_id}/{state}")
async def milestone_state(milestone_id: str, state: str):
    if state not in ("done", "undo"):
        raise HTTPException(400, "state must be done or undo")
    g = await S.set_milestone(milestone_id, state == "done")
    if not g:
        raise HTTPException(404, "Milestone not found")
    return g


# ----------------------------------------------------------------- tasks (life view)

@router.get("/tasks")
async def tasks(status: str = Query("pending", pattern="^(pending|completed|overdue|all)$")):
    return {"tasks": await S.list_tasks(status, 100), "reminders": await S.upcoming_reminders(20)}


@router.post("/tasks/{task_id}/complete")
async def complete_task(task_id: str):
    t = await S.complete_task(task_id)
    if not t:
        raise HTTPException(404, "Task not found")
    return t


class TaskUpdateIn(BaseModel):
    title: Optional[str] = Field(None, min_length=1, max_length=240)
    priority: Optional[str] = Field(None, pattern="^(low|medium|high|critical)$")
    status: Optional[str] = Field(None, pattern="^(pending|in_progress|completed|cancelled)$")
    due_date: Optional[str] = None


@router.patch("/tasks/{task_id}")
async def update_task(task_id: str, body: TaskUpdateIn):
    due_dt = None
    clear_due = False
    if body.due_date == "":
        clear_due = True
    elif body.due_date:
        try:
            due_dt = datetime.fromisoformat(body.due_date)
        except Exception:
            raise HTTPException(400, "Invalid due_date ISO format")
    t = await S.update_task(
        task_id,
        title=body.title,
        priority=body.priority,
        status=body.status,
        due_date=due_dt,
        clear_due=clear_due,
    )
    if not t:
        raise HTTPException(404, "Task not found")
    return t


# ----------------------------------------------------------------- memory

class MemoryIn(BaseModel):
    text: str = Field(..., min_length=2, max_length=500)
    category: str = "preference"


@router.get("/memories")
async def memories():
    return await S.list_memories(200)


@router.post("/memories")
async def add_memory(body: MemoryIn):
    return await S.remember(body.text, body.category)


@router.delete("/memories/{memory_id}")
async def delete_memory(memory_id: str):
    if not await S.forget(memory_id):
        raise HTTPException(404, "Memory not found")
    return {"status": "deleted"}


# ----------------------------------------------------------------- notifications

class ReadIn(BaseModel):
    ids: Optional[List[str]] = None


class NotifyIn(BaseModel):
    title: str = Field(..., min_length=1, max_length=160)
    body: Optional[str] = None
    kind: str = "system"


@router.get("/notifications")
async def notifications(unread_only: bool = False, kind: Optional[str] = None, limit: int = Query(50, le=200)):
    return await N.list_notifications(unread_only, kind, limit)


@router.post("/notifications/read")
async def notifications_read(body: ReadIn):
    return {"updated": await N.mark_read(body.ids)}


@router.delete("/notifications/{nid}")
async def notification_delete(nid: str):
    if not await N.delete_notification(nid):
        raise HTTPException(404, "Notification not found")
    return {"status": "deleted"}


@router.post("/notifications/test")
async def notification_test(body: NotifyIn):
    """Send a notification to every connected device (used by 'Send to phone' and tests)."""
    return await N.notify(body.kind, body.title, body.body, toast=False)


# ----------------------------------------------------------------- features / settings

class FeaturePatch(BaseModel):
    changes: Dict[str, Any]


@router.get("/features")
async def get_features():
    return features.all()


@router.patch("/features/{key}")
async def patch_feature(key: str, body: FeaturePatch):
    try:
        updated = features.update(key, body.changes)
    except KeyError:
        raise HTTPException(404, f"Unknown feature '{key}'")
    from edith.desktop.background import apply_feature_change
    await apply_feature_change(key)
    if key == "lan_token":
        updated = {k: v for k, v in updated.items() if k != "token"} | {"token_set": bool(features.get(key).get("token"))}
    return updated


# ----------------------------------------------------------------- sync & backups

@router.get("/sync")
async def sync(since: Optional[str] = None):
    """Everything that changed since a timestamp, so a phone can catch up after being offline."""
    from sqlalchemy import select
    from edith.life.models import Goal, Habit, JournalEntry, Notification, Transaction
    from edith.memory.database import get_async_session

    since_dt = _dt(since) or datetime(2000, 1, 1)
    out: Dict[str, Any] = {"server_time": datetime.now().replace(microsecond=0).isoformat()}
    async with get_async_session() as s:
        txs = (await s.execute(select(Transaction).where(Transaction.updated_at > since_dt).limit(1000))).scalars().all()
        out["transactions"] = [{**S.tx_dict(t), "deleted": t.deleted} for t in txs]
        out["habits"] = [S.habit_dict(h) for h in (await s.execute(select(Habit).where(Habit.updated_at > since_dt))).scalars().all()]
        out["journal"] = [S.journal_dict(j) for j in (await s.execute(select(JournalEntry).where(JournalEntry.updated_at > since_dt).limit(500))).scalars().all()]
        out["goal_ids"] = [g.id for g in (await s.execute(select(Goal).where(Goal.updated_at > since_dt))).scalars().all()]
        out["notifications"] = [N.notif_dict(n) for n in (await s.execute(select(Notification).where(Notification.updated_at > since_dt).limit(200))).scalars().all()]
    out["tasks"] = await S.list_tasks("all", 200)
    return out


@router.post("/backup")
async def backup_now():
    from edith.life.maintenance import backup_database
    from edith.memory.database import db_full_path
    p = backup_database(db_full_path, keep=int(features.get("backups").get("keep", 7)))
    return {"status": "ok", "file": p.name}


@router.get("/backups")
async def backups():
    from edith.life.maintenance import list_backups
    from edith.memory.database import db_full_path
    return list_backups(db_full_path)

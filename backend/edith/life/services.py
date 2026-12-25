"""
Database operations for EDITH's life tracker (money, habits, journal, goals, tasks, summaries).
Each function opens its own short session so it can be called from chat, REST or the scheduler.
"""

from __future__ import annotations

import re
import statistics
from collections import defaultdict
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional, Tuple

from loguru import logger
from sqlalchemy import and_, func, or_, select

from edith.core.timeutils import utc_now_naive
from edith.life import parser as P
from edith.life.models import (
    AppUsage,
    Budget,
    FocusSession,
    Goal,
    Habit,
    HabitLog,
    JournalEntry,
    Memory,
    Milestone,
    RecurringTransaction,
    Transaction,
)
from edith.memory.database import get_async_session
from edith.memory.models import Reminder, Task


def _now() -> datetime:
    return datetime.now().replace(microsecond=0)


def tx_dict(t: Transaction) -> Dict[str, Any]:
    return {
        "id": t.id, "kind": t.kind, "amount": t.amount, "category": t.category, "description": t.description,
        "method": t.method, "counterparty": t.counterparty, "occurred_at": t.occurred_at.isoformat(),
        "recurring_id": t.recurring_id, "source": t.source, "updated_at": t.updated_at.isoformat(),
    }


def tx_label(t: Dict[str, Any]) -> str:
    what = t.get("description") or t.get("category") or "something"
    when = datetime.fromisoformat(t["occurred_at"]) if isinstance(t["occurred_at"], str) else t["occurred_at"]
    day = "today" if when.date() == datetime.now().date() else when.strftime("%d %b")
    verb = {"expense": "on", "income": "from", "transfer": "to"}.get(t["kind"], "for")
    if t["kind"] == "transfer" and what.startswith("to "):
        return f"{P.fmt_money(t['amount'])} {what} ({day})"
    return f"{P.fmt_money(t['amount'])} {verb} {what} ({day})"


# =========================================================================== money

async def add_transaction(kind: str, amount: float, category: str = "other", description: Optional[str] = None,
                          method: Optional[str] = None, counterparty: Optional[str] = None,
                          occurred_at: Optional[datetime] = None, source: str = "chat",
                          recurring_id: Optional[str] = None) -> Dict[str, Any]:
    if kind not in ("expense", "income", "transfer"):
        raise ValueError("kind must be expense, income or transfer")
    if amount is None or amount <= 0:
        raise ValueError("amount must be positive")
    async with get_async_session() as s:
        t = Transaction(kind=kind, amount=round(float(amount), 2), category=(category or "other").lower()[:40],
                        description=(description or None) and description[:255], method=method,
                        counterparty=counterparty, occurred_at=occurred_at or _now(), source=source,
                        recurring_id=recurring_id)
        s.add(t)
        await s.commit()
        await s.refresh(t)
        return tx_dict(t)


async def get_transaction(tx_id: str) -> Optional[Dict[str, Any]]:
    async with get_async_session() as s:
        t = await s.get(Transaction, tx_id)
        return tx_dict(t) if t and not t.deleted else None


async def update_transaction(tx_id: str, **changes: Any) -> Optional[Dict[str, Any]]:
    allowed = {"kind", "amount", "category", "description", "method", "counterparty", "occurred_at"}
    async with get_async_session() as s:
        t = await s.get(Transaction, tx_id)
        if not t or t.deleted:
            return None
        for k, v in changes.items():
            if k in allowed and v is not None:
                if k == "amount" and float(v) <= 0:
                    raise ValueError("amount must be positive")
                if k == "occurred_at" and isinstance(v, str):
                    v = datetime.fromisoformat(v)
                setattr(t, k, v)
        t.updated_at = _now()
        await s.commit()
        await s.refresh(t)
        return tx_dict(t)


async def delete_transaction(tx_id: str) -> bool:
    async with get_async_session() as s:
        t = await s.get(Transaction, tx_id)
        if not t or t.deleted:
            return False
        t.deleted = True
        t.updated_at = _now()
        await s.commit()
        return True


async def list_transactions(start: Optional[datetime] = None, end: Optional[datetime] = None,
                            kind: Optional[str] = None, category: Optional[str] = None,
                            query: Optional[str] = None, limit: int = 100) -> List[Dict[str, Any]]:
    async with get_async_session() as s:
        stmt = select(Transaction).where(Transaction.deleted == False)  # noqa: E712
        if start:
            stmt = stmt.where(Transaction.occurred_at >= start)
        if end:
            stmt = stmt.where(Transaction.occurred_at < end)
        if kind:
            stmt = stmt.where(Transaction.kind == kind)
        if category:
            stmt = stmt.where(Transaction.category == category.lower())
        if query:
            like = f"%{query.lower()}%"
            stmt = stmt.where(or_(func.lower(Transaction.description).like(like),
                                  func.lower(Transaction.category).like(like),
                                  func.lower(Transaction.counterparty).like(like),
                                  func.lower(Transaction.method).like(like)))
        stmt = stmt.order_by(Transaction.occurred_at.desc(), Transaction.created_at.desc()).limit(limit)
        return [tx_dict(t) for t in (await s.execute(stmt)).scalars().all()]


async def last_transaction(match: Optional[str] = None, kind: Optional[str] = None) -> Optional[Dict[str, Any]]:
    rows = await list_transactions(kind=kind, query=match, limit=1)
    if not rows and match:
        rows = await list_transactions(kind=kind, category=P.guess_category(match), limit=1)
    return rows[0] if rows else None


async def totals(period: str = "today", now: Optional[datetime] = None) -> Dict[str, Any]:
    now = now or _now()
    start, end, label = P.period_range(period, now)
    async with get_async_session() as s:
        rows = (await s.execute(
            select(Transaction.kind, Transaction.category, func.sum(Transaction.amount), func.count())
            .where(Transaction.deleted == False, Transaction.occurred_at >= start, Transaction.occurred_at < end)  # noqa: E712
            .group_by(Transaction.kind, Transaction.category)
        )).all()
    out = {"period": period, "label": label, "start": start.isoformat(), "end": end.isoformat(),
           "expense": 0.0, "income": 0.0, "transfer": 0.0, "count": 0, "by_category": []}
    cats: Dict[str, float] = defaultdict(float)
    for kind, cat, total, count in rows:
        out[kind] = round(out.get(kind, 0.0) + float(total or 0), 2)
        out["count"] += count
        if kind == "expense":
            cats[cat] += float(total or 0)
    out["by_category"] = [{"category": c, "amount": round(a, 2)} for c, a in sorted(cats.items(), key=lambda x: -x[1])]
    out["net"] = round(out["income"] - out["expense"], 2)
    return out


async def spending_trend(days: int = 7, now: Optional[datetime] = None) -> List[Dict[str, Any]]:
    now = now or _now()
    day0 = now.replace(hour=0, minute=0, second=0, microsecond=0)
    start = day0 - timedelta(days=days - 1)
    async with get_async_session() as s:
        rows = (await s.execute(
            select(Transaction.kind, Transaction.amount, Transaction.occurred_at)
            .where(Transaction.deleted == False, Transaction.occurred_at >= start,  # noqa: E712
                   Transaction.kind.in_(("expense", "income")))
        )).all()
    buckets = {(start + timedelta(days=i)).date(): {"expense": 0.0, "income": 0.0} for i in range(days)}
    for kind, amount, at in rows:
        d = at.date()
        if d in buckets:
            buckets[d][kind] += amount
    return [{"date": d.isoformat(), "label": d.strftime("%a" if days <= 7 else "%d"),
             "expense": round(v["expense"], 2), "income": round(v["income"], 2)} for d, v in buckets.items()]


async def set_budget(category: str, monthly_limit: float) -> Dict[str, Any]:
    category = (category or "total").lower()
    if monthly_limit <= 0:
        raise ValueError("budget must be positive")
    async with get_async_session() as s:
        b = (await s.execute(select(Budget).where(Budget.category == category))).scalar_one_or_none()
        if b:
            b.monthly_limit = monthly_limit
            b.updated_at = _now()
        else:
            b = Budget(category=category, monthly_limit=monthly_limit)
            s.add(b)
        await s.commit()
        return {"category": category, "monthly_limit": monthly_limit}


async def delete_budget(category: str) -> bool:
    async with get_async_session() as s:
        b = (await s.execute(select(Budget).where(Budget.category == category.lower()))).scalar_one_or_none()
        if not b:
            return False
        await s.delete(b)
        await s.commit()
        return True


async def budget_status(now: Optional[datetime] = None) -> List[Dict[str, Any]]:
    now = now or _now()
    month = await totals("month", now)
    spent = {c["category"]: c["amount"] for c in month["by_category"]}
    async with get_async_session() as s:
        budgets = (await s.execute(select(Budget))).scalars().all()
    out = []
    for b in budgets:
        used = month["expense"] if b.category == "total" else spent.get(b.category, 0.0)
        out.append({"category": b.category, "limit": b.monthly_limit, "spent": round(used, 2),
                    "remaining": round(b.monthly_limit - used, 2),
                    "percent": round(100 * used / b.monthly_limit, 1) if b.monthly_limit else 0})
    return sorted(out, key=lambda x: -x["percent"])


async def spending_warnings(tx: Dict[str, Any]) -> List[str]:
    """Budget limit warnings and unusual-amount detection for a new expense."""
    if tx["kind"] != "expense":
        return []
    warnings: List[str] = []
    for b in await budget_status():
        if b["category"] in ("total", tx["category"]):
            name = "your monthly budget" if b["category"] == "total" else f"the {b['category']} budget"
            if b["percent"] >= 100:
                warnings.append(f"That puts you over {name} ({P.fmt_money(b['spent'])} of {P.fmt_money(b['limit'])}).")
            elif b["percent"] >= 80:
                warnings.append(f"Heads up: {b['percent']:.0f}% of {name} is used ({P.fmt_money(b['remaining'])} left).")
    # unusual: much bigger than this category's typical expense over the last 60 days
    since = _now() - timedelta(days=60)
    async with get_async_session() as s:
        amounts = [a for (a,) in (await s.execute(
            select(Transaction.amount).where(Transaction.deleted == False, Transaction.kind == "expense",  # noqa: E712
                                             Transaction.category == tx["category"], Transaction.id != tx["id"],
                                             Transaction.occurred_at >= since))).all()]
    if len(amounts) >= 4:
        typical = statistics.median(amounts)
        if tx["amount"] >= max(3 * typical, typical + 300):
            warnings.append(f"That's unusually high for {tx['category']} (you usually spend about {P.fmt_money(typical)}).")
    return warnings


async def add_recurring(kind: str, amount: float, category: str, description: Optional[str], method: Optional[str],
                        frequency: str, first_run: Optional[datetime] = None, log_now: bool = True) -> Dict[str, Any]:
    now = _now()
    first_run = first_run or now
    nxt = _advance(first_run, frequency) if log_now else first_run
    async with get_async_session() as s:
        r = RecurringTransaction(kind=kind, amount=amount, category=category, description=description, method=method,
                                 frequency=frequency, day_of_month=first_run.day, weekday=first_run.weekday(),
                                 next_run=nxt)
        s.add(r)
        await s.commit()
        await s.refresh(r)
        rid = r.id
    tx = None
    if log_now:
        tx = await add_transaction(kind, amount, category, description, method, occurred_at=first_run,
                                   source="recurring", recurring_id=rid)
    return {"id": rid, "frequency": frequency, "next_run": nxt.isoformat(), "first_transaction": tx}


def _advance(when: datetime, frequency: str) -> datetime:
    if frequency == "daily":
        return when + timedelta(days=1)
    if frequency == "weekly":
        return when + timedelta(days=7)
    month = when.month % 12 + 1
    year = when.year + (1 if month == 1 else 0)
    for day in (when.day, 30, 29, 28):
        try:
            return when.replace(year=year, month=month, day=day)
        except ValueError:
            continue
    return when + timedelta(days=30)


async def list_recurring() -> List[Dict[str, Any]]:
    async with get_async_session() as s:
        rows = (await s.execute(select(RecurringTransaction).order_by(RecurringTransaction.next_run))).scalars().all()
        return [{"id": r.id, "kind": r.kind, "amount": r.amount, "category": r.category, "description": r.description,
                 "frequency": r.frequency, "next_run": r.next_run.isoformat(), "active": r.active} for r in rows]


async def set_recurring_active(rid: str, active: bool) -> bool:
    async with get_async_session() as s:
        r = await s.get(RecurringTransaction, rid)
        if not r:
            return False
        r.active = active
        await s.commit()
        return True


async def process_due_recurring(now: Optional[datetime] = None) -> int:
    """Logs every recurring transaction whose time has come (catches up missed runs)."""
    now = now or _now()
    created = 0
    async with get_async_session() as s:
        due = (await s.execute(select(RecurringTransaction).where(
            RecurringTransaction.active == True, RecurringTransaction.next_run <= now))).scalars().all()  # noqa: E712
        for r in due:
            guard = 0
            while r.next_run <= now and guard < 60:
                s.add(Transaction(kind=r.kind, amount=r.amount, category=r.category, description=r.description,
                                  method=r.method, occurred_at=r.next_run, source="recurring", recurring_id=r.id))
                r.next_run = _advance(r.next_run, r.frequency)
                created += 1
                guard += 1
        await s.commit()
    if created:
        logger.info(f"Logged {created} recurring transaction(s).")
    return created


# =========================================================================== habits

DEFAULT_HABIT_KEYWORDS = {
    "Study": "studied,study,revision,learned", "Coding": "coded,coding,programming",
    "Workout": "workout,gym,exercise", "Reading": "read,reading,pages", "Meditation": "meditated,meditation",
    "Running": "ran,run,jog", "Walking": "walk,walked", "Water": "water,glasses", "Sleep": "slept,sleep",
}
UNPRODUCTIVE_HABITS = {"Sleep", "Water", "Walking"}


def habit_dict(h: Habit) -> Dict[str, Any]:
    return {"id": h.id, "name": h.name, "unit": h.unit, "daily_target": h.daily_target,
            "reminder_time": h.reminder_time, "keywords": h.keywords, "active": h.active, "productive": h.productive}


async def list_habits(active_only: bool = True) -> List[Dict[str, Any]]:
    async with get_async_session() as s:
        stmt = select(Habit).order_by(Habit.created_at)
        if active_only:
            stmt = stmt.where(Habit.active == True)  # noqa: E712
        return [habit_dict(h) for h in (await s.execute(stmt)).scalars().all()]


async def find_habit(name: str) -> Optional[Dict[str, Any]]:
    n = (name or "").strip().lower()
    if not n:
        return None
    habits = await list_habits(active_only=False)
    for h in habits:
        if h["name"].lower() == n:
            return h
    for h in habits:
        kws = [k.strip() for k in (h["keywords"] or "").split(",") if k.strip()]
        if n in h["name"].lower() or h["name"].lower() in n or n in kws:
            return h
    return None


async def create_habit(name: str, unit: str = "times", daily_target: float = 1.0, reminder_time: Optional[str] = None,
                       keywords: Optional[str] = None, productive: Optional[bool] = None) -> Dict[str, Any]:
    name = name.strip()[:60]
    if not name:
        raise ValueError("habit needs a name")
    if reminder_time and not re.match(r"^([01]\d|2[0-3]):[0-5]\d$", reminder_time):
        raise ValueError("reminder time must look like 07:30")
    existing = await find_habit(name)
    if existing and existing["name"].lower() == name.lower():
        return existing
    async with get_async_session() as s:
        h = Habit(name=name, unit=unit or "times", daily_target=float(daily_target or 1), reminder_time=reminder_time,
                  keywords=keywords or DEFAULT_HABIT_KEYWORDS.get(name),
                  productive=(name not in UNPRODUCTIVE_HABITS) if productive is None else productive)
        s.add(h)
        await s.commit()
        await s.refresh(h)
        return habit_dict(h)


async def update_habit(habit_id: str, **changes: Any) -> Optional[Dict[str, Any]]:
    async with get_async_session() as s:
        h = await s.get(Habit, habit_id)
        if not h:
            return None
        for k in ("name", "unit", "daily_target", "reminder_time", "keywords", "active", "productive"):
            if k in changes and changes[k] is not None:
                setattr(h, k, changes[k])
        await s.commit()
        await s.refresh(h)
        return habit_dict(h)


async def delete_habit(habit_id: str) -> bool:
    async with get_async_session() as s:
        h = await s.get(Habit, habit_id)
        if not h:
            return False
        await s.delete(h)
        await s.commit()
        return True


async def log_habit(habit_name: str, amount: float, unit: Optional[str] = None, default_target: float = 1.0,
                    note: Optional[str] = None, when: Optional[datetime] = None, source: str = "chat") -> Dict[str, Any]:
    h = await find_habit(habit_name)
    if not h:
        h = await create_habit(habit_name, unit or "times", default_target)
    async with get_async_session() as s:
        log = HabitLog(habit_id=h["id"], amount=float(amount), note=note, logged_at=when or _now(), source=source)
        s.add(log)
        await s.commit()
        await s.refresh(log)
        log_id = log.id
    today = await habit_day_total(h["id"])
    return {"log_id": log_id, "habit": h, "amount": amount, "today_total": today,
            "target_met": today >= h["daily_target"], "streak": await habit_streak(h["id"])}


async def delete_habit_log(log_id: str) -> bool:
    async with get_async_session() as s:
        log = await s.get(HabitLog, log_id)
        if not log:
            return False
        await s.delete(log)
        await s.commit()
        return True


async def habit_day_total(habit_id: str, day: Optional[datetime] = None) -> float:
    day = (day or _now()).replace(hour=0, minute=0, second=0, microsecond=0)
    async with get_async_session() as s:
        v = (await s.execute(select(func.sum(HabitLog.amount)).where(
            HabitLog.habit_id == habit_id, HabitLog.logged_at >= day, HabitLog.logged_at < day + timedelta(days=1)))).scalar()
    return round(float(v or 0), 2)


async def _daily_totals(habit_id: str, start: datetime, end: datetime) -> Dict[str, float]:
    async with get_async_session() as s:
        rows = (await s.execute(select(HabitLog.logged_at, HabitLog.amount).where(
            HabitLog.habit_id == habit_id, HabitLog.logged_at >= start, HabitLog.logged_at < end))).all()
    out: Dict[str, float] = defaultdict(float)
    for at, amount in rows:
        out[at.date().isoformat()] += amount
    return out


async def habit_streak(habit_id: str, now: Optional[datetime] = None) -> int:
    """Consecutive days (ending today, or yesterday if today isn't done yet) where the target was met."""
    now = now or _now()
    async with get_async_session() as s:
        h = await s.get(Habit, habit_id)
        if not h:
            return 0
        target = h.daily_target
    day0 = now.replace(hour=0, minute=0, second=0, microsecond=0)
    totals_ = await _daily_totals(habit_id, day0 - timedelta(days=400), day0 + timedelta(days=1))
    streak = 0
    day = day0
    if totals_.get(day.date().isoformat(), 0) < target:
        day -= timedelta(days=1)
    while totals_.get(day.date().isoformat(), 0) >= target:
        streak += 1
        day -= timedelta(days=1)
    return streak


async def habits_today(now: Optional[datetime] = None) -> List[Dict[str, Any]]:
    now = now or _now()
    out = []
    yesterday = now - timedelta(days=1)
    for h in await list_habits():
        done = await habit_day_total(h["id"], now)
        y = await habit_day_total(h["id"], yesterday)
        status = "completed" if done >= h["daily_target"] else ("in_progress" if done > 0 else "pending")
        out.append({**h, "today": done, "percent": min(100, round(100 * done / h["daily_target"])) if h["daily_target"] else 0,
                    "status": status, "missed_yesterday": y < h["daily_target"],
                    "streak": await habit_streak(h["id"], now)})
    return out


async def habit_consistency(period: str = "week", now: Optional[datetime] = None) -> Dict[str, Any]:
    now = now or _now()
    start, end, label = P.period_range(period, now)
    end = min(end, now.replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(days=1))
    days = max(1, (end - start).days)
    habits = []
    for h in await list_habits():
        h_start = max(start, h_created := await _habit_created(h["id"]))
        span = max(1, (end - h_start.replace(hour=0, minute=0, second=0)).days)
        dt = await _daily_totals(h["id"], start, end)
        met = sum(1 for v in dt.values() if v >= h["daily_target"])
        habits.append({"id": h["id"], "name": h["name"], "unit": h["unit"], "days_met": met, "days": min(days, span),
                       "consistency": round(100 * met / min(days, span)), "total": round(sum(dt.values()), 2),
                       "daily": [{"date": (start + timedelta(days=i)).date().isoformat(),
                                  "amount": round(dt.get((start + timedelta(days=i)).date().isoformat(), 0), 2)}
                                 for i in range(days)]})
        _ = h_created
    overall = round(sum(h["consistency"] for h in habits) / len(habits)) if habits else 0
    return {"period": period, "label": label, "overall": overall, "habits": habits}


async def _habit_created(habit_id: str) -> datetime:
    async with get_async_session() as s:
        h = await s.get(Habit, habit_id)
        first = (await s.execute(select(func.min(HabitLog.logged_at)).where(HabitLog.habit_id == habit_id))).scalar()
    candidates = [d for d in (h.created_at if h else None, first) if d]
    return min(candidates) if candidates else _now()


async def habit_total(habit_name: str, period: str = "week") -> Optional[Dict[str, Any]]:
    h = await find_habit(habit_name)
    if not h:
        return None
    start, end, label = P.period_range(period, _now())
    dt = await _daily_totals(h["id"], start, end)
    return {"habit": h, "total": round(sum(dt.values()), 2), "label": label, "days_logged": len(dt)}


async def productive_hours(period: str = "today", now: Optional[datetime] = None) -> Dict[str, Any]:
    """Hours from productive time-based habits + finished focus sessions."""
    now = now or _now()
    start, end, label = P.period_range(period, now)
    hours = 0.0
    by_habit: Dict[str, float] = {}
    async with get_async_session() as s:
        rows = (await s.execute(select(Habit.name, Habit.unit, func.sum(HabitLog.amount)).join(HabitLog).where(
            Habit.productive == True, Habit.unit.in_(("hours", "minutes")),  # noqa: E712
            HabitLog.logged_at >= start, HabitLog.logged_at < end).group_by(Habit.name, Habit.unit))).all()
        for name, unit, total in rows:
            h = float(total or 0) / (60 if unit == "minutes" else 1)
            by_habit[name] = round(h, 2)
            hours += h
        focus_rows = (await s.execute(select(FocusSession.started_at, FocusSession.ended_at, FocusSession.status).where(
            FocusSession.started_at >= start, FocusSession.started_at < end))).all()
    focus_hours = 0.0
    for st, en, status in focus_rows:
        if en:
            focus_hours += (en - st).total_seconds() / 3600
        elif status == "running":
            focus_hours += (now - st).total_seconds() / 3600
    return {"label": label, "habit_hours": round(hours, 2), "focus_hours": round(focus_hours, 2),
            "total": round(hours + focus_hours, 2), "by_habit": by_habit}


# =========================================================================== journal

def journal_dict(j: JournalEntry) -> Dict[str, Any]:
    return {"id": j.id, "text": j.text, "category": j.category, "topics": j.topics, "mood": j.mood,
            "entry_date": j.entry_date.isoformat(), "updated_at": j.updated_at.isoformat()}


async def add_journal(text: str, category: str = "note", topics: Optional[str] = None, mood: Optional[str] = None,
                      when: Optional[datetime] = None, source: str = "chat") -> Dict[str, Any]:
    if not text or not text.strip():
        raise ValueError("journal entry is empty")
    if category == "note" and topics is None:
        parsed = P.parse_journal("note: " + text)
        if parsed:
            category, topics, mood = parsed["category"], parsed["topics"], mood or parsed["mood"]
    async with get_async_session() as s:
        j = JournalEntry(text=text.strip(), category=category, topics=topics, mood=mood, entry_date=when or _now(),
                         source=source)
        s.add(j)
        await s.commit()
        await s.refresh(j)
        return journal_dict(j)


async def update_journal(entry_id: str, text: Optional[str] = None, category: Optional[str] = None) -> Optional[Dict[str, Any]]:
    async with get_async_session() as s:
        j = await s.get(JournalEntry, entry_id)
        if not j:
            return None
        if text:
            j.text = text
        if category:
            j.category = category
        await s.commit()
        await s.refresh(j)
        return journal_dict(j)


async def delete_journal(entry_id: str) -> bool:
    async with get_async_session() as s:
        j = await s.get(JournalEntry, entry_id)
        if not j:
            return False
        await s.delete(j)
        await s.commit()
        return True


async def list_journal(start: Optional[datetime] = None, end: Optional[datetime] = None, category: Optional[str] = None,
                       limit: int = 50) -> List[Dict[str, Any]]:
    async with get_async_session() as s:
        stmt = select(JournalEntry)
        if start:
            stmt = stmt.where(JournalEntry.entry_date >= start)
        if end:
            stmt = stmt.where(JournalEntry.entry_date < end)
        if category:
            stmt = stmt.where(JournalEntry.category == category)
        stmt = stmt.order_by(JournalEntry.entry_date.desc()).limit(limit)
        return [journal_dict(j) for j in (await s.execute(stmt)).scalars().all()]


async def search_journal(query: str, limit: int = 10) -> List[Dict[str, Any]]:
    """Keyword search with simple relevance (word hits in text/topics), plus date words in the query."""
    period = P.detect_period(query)
    start = end = None
    if period:
        start, end, _ = P.period_range(period, _now())
    words = [w for w in re.findall(r"[a-z0-9+#]{3,}", query.lower())
             if w not in P._STOP and w not in ("journal", "notes", "note", "entries", "wrote", "write", "search",
                                               "find", "about", "mention", "mentioned", "week", "month", "last", "this")]
    entries = await list_journal(start, end, limit=500)
    scored = []
    for e in entries:
        hay = (e["text"] + " " + (e["topics"] or "") + " " + e["category"]).lower()
        score = sum(hay.count(w) for w in words) if words else 1
        if score:
            scored.append((score, e))
    scored.sort(key=lambda x: (-x[0], x[1]["entry_date"]), reverse=False)
    return [e for _, e in scored[:limit]]


# =========================================================================== goals

async def _goal_progress(g: Goal, s) -> Dict[str, Any]:
    now = _now()
    pct = 0.0
    current = None
    if g.kind == "savings":
        rows = (await s.execute(select(Transaction.kind, func.sum(Transaction.amount)).where(
            Transaction.deleted == False, Transaction.occurred_at >= g.start_date).group_by(Transaction.kind))).all()  # noqa: E712
        sums = {k: float(v or 0) for k, v in rows}
        current = round(sums.get("income", 0) - sums.get("expense", 0), 2)
        transfers = (await s.execute(select(func.sum(Transaction.amount)).where(
            Transaction.deleted == False, Transaction.kind == "transfer", Transaction.occurred_at >= g.start_date,  # noqa: E712
            func.lower(Transaction.description).like("%sav%")))).scalar()
        current = max(current, float(transfers or 0))
        pct = 100 * max(0.0, current) / g.target if g.target else 0
    elif g.kind in ("habit_daily", "habit_total") and g.habit_id:
        if g.kind == "habit_daily":
            day0 = now.replace(hour=0, minute=0, second=0, microsecond=0)
            v = (await s.execute(select(func.sum(HabitLog.amount)).where(
                HabitLog.habit_id == g.habit_id, HabitLog.logged_at >= day0))).scalar()
            current = round(float(v or 0), 2)
            pct = 100 * current / g.target if g.target else 0
        else:
            v = (await s.execute(select(func.sum(HabitLog.amount)).where(
                HabitLog.habit_id == g.habit_id, HabitLog.logged_at >= g.start_date))).scalar()
            current = round(float(v or 0), 2)
            pct = 100 * current / g.target if g.target else 0
    ms = list(g.milestones)
    if ms:
        ms_pct = 100 * sum(1 for m in ms if m.done) / len(ms)
        pct = ms_pct if g.kind == "milestones" else (pct + ms_pct) / 2
    return {"current": current, "percent": round(min(100.0, pct), 1)}


async def goal_dict(g: Goal, s) -> Dict[str, Any]:
    prog = await _goal_progress(g, s)
    return {"id": g.id, "title": g.title, "kind": g.kind, "target": g.target, "unit": g.unit, "habit_id": g.habit_id,
            "start_date": g.start_date.isoformat(), "deadline": g.deadline.isoformat() if g.deadline else None,
            "status": g.status, **prog,
            "milestones": [{"id": m.id, "title": m.title, "done": m.done, "position": m.position,
                            "done_at": m.done_at.isoformat() if m.done_at else None} for m in g.milestones]}


async def create_goal(title: str, kind: str = "milestones", target: Optional[float] = None, unit: Optional[str] = None,
                      habit: Optional[str] = None, deadline: Optional[datetime] = None,
                      milestones: Optional[List[str]] = None) -> Dict[str, Any]:
    habit_id = None
    if kind in ("habit_daily", "habit_total") and habit:
        h = await find_habit(habit) or await create_habit(habit, unit or "hours", target if kind == "habit_daily" else 1)
        habit_id = h["id"]
        if kind == "habit_daily" and target:
            await update_habit(habit_id, daily_target=target)
    async with get_async_session() as s:
        g = Goal(title=title[:120], kind=kind, target=target, unit=unit, habit_id=habit_id, deadline=deadline)
        for i, m in enumerate(milestones or []):
            g.milestones.append(Milestone(title=m[:160], position=i))
        s.add(g)
        await s.commit()
        g = (await s.execute(select(Goal).where(Goal.id == g.id))).scalar_one()
        await s.refresh(g, ["milestones"])
        return await goal_dict(g, s)


async def list_goals(include_archived: bool = False) -> List[Dict[str, Any]]:
    from sqlalchemy.orm import selectinload
    async with get_async_session() as s:
        stmt = select(Goal).options(selectinload(Goal.milestones)).order_by(Goal.created_at)
        if not include_archived:
            stmt = stmt.where(Goal.status != "archived")
        return [await goal_dict(g, s) for g in (await s.execute(stmt)).scalars().all()]


async def find_goal(name: str) -> Optional[Dict[str, Any]]:
    n = (name or "").lower().strip()
    goals = await list_goals()
    for g in goals:
        if g["title"].lower() == n or g["id"] == name:
            return g
    for g in goals:
        if n and (n in g["title"].lower() or g["title"].lower() in n):
            return g
    words = set(re.findall(r"[a-z0-9]{3,}", n))
    best = max(goals, key=lambda g: len(words & set(re.findall(r"[a-z0-9]{3,}", g["title"].lower()))), default=None)
    if best and words & set(re.findall(r"[a-z0-9]{3,}", best["title"].lower())):
        return best
    return None


async def add_milestones(goal_id: str, titles: List[str]) -> Optional[Dict[str, Any]]:
    from sqlalchemy.orm import selectinload
    async with get_async_session() as s:
        g = (await s.execute(select(Goal).options(selectinload(Goal.milestones)).where(Goal.id == goal_id))).scalar_one_or_none()
        if not g:
            return None
        base = len(g.milestones)
        for i, t in enumerate(titles):
            s.add(Milestone(goal_id=g.id, title=t[:160], position=base + i))
        await s.commit()
        s.expire(g)
        g = (await s.execute(select(Goal).options(selectinload(Goal.milestones)).where(Goal.id == goal_id))).scalar_one()
        return await goal_dict(g, s)


async def set_milestone(milestone_id: str, done: bool = True) -> Optional[Dict[str, Any]]:
    async with get_async_session() as s:
        m = await s.get(Milestone, milestone_id)
        if not m:
            return None
        m.done = done
        m.done_at = _now() if done else None
        goal_id = m.goal_id
        await s.commit()
    goals = [g for g in await list_goals(True) if g["id"] == goal_id]
    if goals and goals[0]["percent"] >= 100 and goals[0]["status"] == "active":
        await update_goal(goal_id, status="done")
        goals[0]["status"] = "done"
    return goals[0] if goals else None


async def find_milestone(text: str) -> Optional[Tuple[Dict[str, Any], Dict[str, Any]]]:
    n = text.lower().strip()
    for g in await list_goals():
        for m in g["milestones"]:
            if m["title"].lower() == n or (n and (n in m["title"].lower() or m["title"].lower() in n)):
                return g, m
    return None


async def update_goal(goal_id: str, **changes: Any) -> Optional[Dict[str, Any]]:
    async with get_async_session() as s:
        g = await s.get(Goal, goal_id)
        if not g:
            return None
        for k in ("title", "target", "deadline", "status"):
            if k in changes and changes[k] is not None:
                v = changes[k]
                if k == "deadline" and isinstance(v, str):
                    v = datetime.fromisoformat(v)
                setattr(g, k, v)
        await s.commit()
    found = [g for g in await list_goals(True) if g["id"] == goal_id]
    return found[0] if found else None


async def delete_goal(goal_id: str) -> bool:
    async with get_async_session() as s:
        g = await s.get(Goal, goal_id)
        if not g:
            return False
        await s.delete(g)
        await s.commit()
        return True


# =========================================================================== tasks & reminders

def _loc(dt: Optional[datetime]) -> Optional[str]:
    """Tasks/reminders are stored in UTC (existing API); the life API speaks local time."""
    from edith.life.notify import utc_to_local
    return utc_to_local(dt).replace(microsecond=0).isoformat() if dt else None


def task_dict(t: Task) -> Dict[str, Any]:
    return {"id": t.id, "title": t.title, "status": t.status, "priority": t.priority,
            "due_date": _loc(t.due_date), "completed_at": _loc(t.completed_at), "created_at": _loc(t.created_at)}


async def create_task_with_reminder(title: str, when: Optional[datetime], priority: str = "medium",
                                    recurrence: Optional[str] = None) -> Dict[str, Any]:
    """Creates a task (due = when) and, if a time is given, a scheduled reminder. Times are local."""
    from edith.life.notify import local_to_utc
    from edith.productivity.scheduler import edith_scheduler

    when_utc = local_to_utc(when) if when else None
    async with get_async_session() as s:
        task = Task(title=title[:255], priority=priority, due_date=when_utc)
        s.add(task)
        await s.flush()
        rem = None
        if when_utc:
            rem = Reminder(task_id=task.id, message=title, trigger_at=when_utc, recurrence_rule=recurrence)
            s.add(rem)
        await s.commit()
        out = task_dict(task)
        rem_id = rem.id if rem else None
    if rem_id and when:
        try:
            edith_scheduler.schedule_reminder(reminder_id=rem_id, message=title, trigger_at=when_utc, task_title=title)
        except Exception as e:  # scheduler not running (tests)
            logger.debug(f"Reminder not scheduled: {e}")
    out["reminder_id"] = rem_id
    out["recurrence"] = recurrence
    return out


async def list_tasks(status: str = "pending", limit: int = 50) -> List[Dict[str, Any]]:
    now = utc_now_naive()
    async with get_async_session() as s:
        stmt = select(Task)
        if status == "pending":
            stmt = stmt.where(Task.status.in_(("pending", "in_progress")))
        elif status == "completed":
            stmt = stmt.where(Task.status == "completed")
        elif status == "overdue":
            stmt = stmt.where(Task.status.in_(("pending", "in_progress")), Task.due_date != None, Task.due_date < now)  # noqa: E711
        stmt = stmt.order_by(Task.due_date.is_(None), Task.due_date, Task.created_at.desc()).limit(limit)
        return [task_dict(t) for t in (await s.execute(stmt)).scalars().all()]


async def find_task(text: str) -> Optional[Dict[str, Any]]:
    n = text.lower().strip()
    tasks = await list_tasks("pending", 200)
    for t in tasks:
        if t["title"].lower() == n:
            return t
    words = set(re.findall(r"[a-z0-9]{3,}", n)) - P._STOP
    scored = sorted(((len(words & set(re.findall(r"[a-z0-9]{3,}", t["title"].lower()))), t) for t in tasks),
                    key=lambda x: -x[0])
    return scored[0][1] if scored and scored[0][0] > 0 else None


async def complete_task(task_id: str) -> Optional[Dict[str, Any]]:
    async with get_async_session() as s:
        t = await s.get(Task, task_id)
        if not t:
            return None
        t.status = "completed"
        t.completed_at = utc_now_naive()
        rems = (await s.execute(select(Reminder).where(Reminder.task_id == task_id, Reminder.is_acknowledged == False))).scalars().all()  # noqa: E712
        for r in rems:
            r.is_acknowledged = True
        await s.commit()
        await s.refresh(t)
        return task_dict(t)


async def update_task(
    task_id: str,
    title: Optional[str] = None,
    priority: Optional[str] = None,
    status: Optional[str] = None,
    due_date: Optional[datetime] = None,
    clear_due: bool = False,
) -> Optional[Dict[str, Any]]:
    """Update a task's title, priority, status, or due date."""
    from edith.life.task_polish import polish_task_title

    async with get_async_session() as s:
        t = await s.get(Task, task_id)
        if not t:
            return None
        if title is not None:
            cleaned = polish_task_title(title)
            if cleaned:
                t.title = cleaned
        if priority is not None and priority.lower() in ("low", "medium", "high", "critical"):
            t.priority = priority.lower()
        if status is not None and status.lower() in ("pending", "in_progress", "completed", "cancelled"):
            t.status = status.lower()
            t.completed_at = utc_now_naive() if t.status == "completed" else None
        if clear_due:
            t.due_date = None
        elif due_date is not None:
            t.due_date = local_to_utc(due_date)
        await s.commit()
        await s.refresh(t)
        return task_dict(t)


async def upcoming_reminders(limit: int = 10) -> List[Dict[str, Any]]:
    async with get_async_session() as s:
        rows = (await s.execute(select(Reminder).where(Reminder.is_acknowledged == False)  # noqa: E712
                                .order_by(Reminder.trigger_at).limit(limit))).scalars().all()
        return [{"id": r.id, "message": r.message, "trigger_at": _loc(r.trigger_at),
                 "recurrence": r.recurrence_rule, "task_id": r.task_id} for r in rows]


def next_recurrence(when: datetime, rule: Optional[str]) -> Optional[datetime]:
    if not rule:
        return None
    if rule == "daily":
        return when + timedelta(days=1)
    if rule == "weekdays":
        nxt = when + timedelta(days=1)
        while nxt.weekday() >= 5:
            nxt += timedelta(days=1)
        return nxt
    if rule == "weekly":
        return when + timedelta(days=7)
    if rule == "monthly":
        return _advance(when, "monthly")
    return None


# =========================================================================== memory (user-approved facts)

async def remember(text: str, category: str = "preference") -> Dict[str, Any]:
    async with get_async_session() as s:
        m = Memory(text=text.strip()[:500], category=category)
        s.add(m)
        await s.commit()
        await s.refresh(m)
        return {"id": m.id, "text": m.text, "category": m.category}


async def list_memories(limit: int = 50) -> List[Dict[str, Any]]:
    async with get_async_session() as s:
        rows = (await s.execute(select(Memory).order_by(Memory.created_at.desc()).limit(limit))).scalars().all()
        return [{"id": m.id, "text": m.text, "category": m.category, "created_at": m.created_at.isoformat()} for m in rows]


async def forget(memory_id: str) -> bool:
    async with get_async_session() as s:
        m = await s.get(Memory, memory_id)
        if not m:
            return False
        await s.delete(m)
        await s.commit()
        return True


async def find_memory(text: str) -> Optional[Dict[str, Any]]:
    words = set(re.findall(r"[a-z0-9]{3,}", text.lower())) - P._STOP
    best, score = None, 0
    for m in await list_memories(200):
        sc = len(words & set(re.findall(r"[a-z0-9]{3,}", m["text"].lower())))
        if sc > score:
            best, score = m, sc
    return best


async def memory_prompt_block() -> str:
    mems = await list_memories(25)
    if not mems:
        return ""
    return "Things the user asked you to remember:\n" + "\n".join(f"- {m['text']}" for m in mems)


# =========================================================================== timeline & summaries

async def activity_timeline(day: Optional[datetime] = None, limit: int = 60) -> List[Dict[str, Any]]:
    day = (day or _now()).replace(hour=0, minute=0, second=0, microsecond=0)
    end = day + timedelta(days=1)
    items: List[Dict[str, Any]] = []
    for t in await list_transactions(day, end, limit=100):
        items.append({"at": t["occurred_at"], "type": "money", "kind": t["kind"],
                      "title": ("Spent " if t["kind"] == "expense" else "Received " if t["kind"] == "income" else "Moved ")
                      + tx_label(t).rsplit(" (", 1)[0], "id": t["id"]})
    async with get_async_session() as s:
        logs = (await s.execute(select(HabitLog, Habit).join(Habit).where(
            HabitLog.logged_at >= day, HabitLog.logged_at < end))).all()
        for log, h in logs:
            items.append({"at": log.logged_at.isoformat(), "type": "habit", "kind": h.name,
                          "title": f"{h.name}: {log.amount:g} {h.unit}", "id": log.id})
        focus = (await s.execute(select(FocusSession).where(FocusSession.started_at >= day,
                                                            FocusSession.started_at < end))).scalars().all()
        for f in focus:
            items.append({"at": f.started_at.isoformat(), "type": "focus", "kind": f.status,
                          "title": f"Focus: {f.label} ({f.planned_minutes} min, {f.status})", "id": f.id})
        utc_offset = datetime.now() - utc_now_naive()
        done = (await s.execute(select(Task).where(Task.completed_at != None,  # noqa: E711
                                                   Task.completed_at >= day - utc_offset,
                                                   Task.completed_at < end - utc_offset))).scalars().all()
        for t in done:
            items.append({"at": (t.completed_at + utc_offset).replace(microsecond=0).isoformat(), "type": "task",
                          "kind": "completed", "title": f"Completed: {t.title}", "id": t.id})
    for j in await list_journal(day, end, limit=50):
        items.append({"at": j["entry_date"], "type": "journal", "kind": j["category"],
                      "title": j["text"][:120], "id": j["id"]})
    items.sort(key=lambda x: x["at"], reverse=True)
    return items[:limit]


async def build_summary(period: str = "today") -> Dict[str, Any]:
    now = _now()
    start, end, label = P.period_range(period, now)
    money = await totals(period, now)
    cons = await habit_consistency("week" if period in ("week", "last_week") else period if period != "today" else "week", now)
    prod = await productive_hours(period, now)
    journal = await list_journal(start, end, limit=100)
    async with get_async_session() as s:
        utc_offset = datetime.now() - utc_now_naive()
        done = (await s.execute(select(func.count()).select_from(Task).where(
            Task.completed_at >= start - utc_offset, Task.completed_at < end - utc_offset))).scalar()
    achievements = [j["text"] for j in journal if j["category"] == "achievement"]
    lines = [f"Here's {label}:"]
    if money["expense"] or money["income"]:
        top = money["by_category"][0] if money["by_category"] else None
        lines.append(f"- Money: spent {P.fmt_money(money['expense'])}, received {P.fmt_money(money['income'])}"
                     + (f"; most on {top['category']} ({P.fmt_money(top['amount'])})" if top else "") + ".")
    if prod["total"]:
        lines.append(f"- Productive time: {prod['total']:.1f} h" + (
            " (" + ", ".join(f"{k} {v:g} h" for k, v in prod["by_habit"].items()) + ")" if prod["by_habit"] else "") + ".")
    if period == "today":
        ht = await habits_today(now)
        if ht:
            done_h = [h["name"] for h in ht if h["status"] == "completed"]
            pend = [h["name"] for h in ht if h["status"] != "completed"]
            lines.append(f"- Habits: {len(done_h)}/{len(ht)} done" + (f"; still to do: {', '.join(pend)}" if pend else " 🎉") + ".")
    elif cons["habits"]:
        lines.append(f"- Habit consistency: {cons['overall']}% this week.")
    if done:
        lines.append(f"- Tasks completed: {done}.")
    if achievements:
        lines.append("- Wins: " + "; ".join(a[:80] for a in achievements[:3]) + ".")
    if journal:
        lines.append(f"- Journal: {len(journal)} entr{'y' if len(journal) == 1 else 'ies'}.")
    if len(lines) == 1:
        lines.append("- Nothing logged yet. Tell me what you spend, study or finish and I'll keep track.")
    return {"label": label, "text": "\n".join(lines), "money": money, "productive": prod,
            "tasks_completed": done, "journal_count": len(journal), "achievements": achievements}


async def dashboard_snapshot() -> Dict[str, Any]:
    """Everything the dashboard cards need, in one call."""
    now = _now()
    today, week, month = await totals("today", now), await totals("week", now), await totals("month", now)
    return {
        "generated_at": now.isoformat(),
        "money": {"today": today, "week": week, "month": month,
                  "trend_7": await spending_trend(7, now), "trend_30": await spending_trend(30, now),
                  "budgets": await budget_status(now), "balance_month": month["net"]},
        "habits": {"today": await habits_today(now), "week": await habit_consistency("week", now)},
        "productivity": {"today": await productive_hours("today", now), "week": await productive_hours("week", now)},
        "tasks": {"pending": await list_tasks("pending", 8), "overdue": await list_tasks("overdue", 8),
                  "reminders": await upcoming_reminders(6)},
        "goals": await list_goals(),
        "timeline": await activity_timeline(now, 25),
    }


async def app_usage_today(limit: int = 8) -> List[Dict[str, Any]]:
    day = _now().date().isoformat()
    async with get_async_session() as s:
        rows = (await s.execute(select(AppUsage).where(AppUsage.day == day).order_by(AppUsage.seconds.desc()).limit(limit))).scalars().all()
        return [{"app": r.app, "minutes": round(r.seconds / 60, 1), "category": r.category} for r in rows]

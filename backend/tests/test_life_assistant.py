"""
End-to-end tests for the life tracker: natural language -> SQLite -> answers,
including follow-ups, clarifications, confirmations, budgets, habits, goals,
reminders, journal, memory and the dashboard snapshot.

Each test runs against its own temporary SQLite database.
"""

import asyncio
from datetime import datetime, timedelta

import pytest
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

import edith.life.models  # noqa: F401
import edith.memory.models  # noqa: F401
from edith.life import assistant as A
from edith.life import parser as P
from edith.life import services as S
from edith.life.maintenance import backup_database, run_migrations
from edith.memory import database as dbmod


def run_with_db(tmp_path, monkeypatch, coro_fn):
    db_file = tmp_path / "life.db"

    async def main():
        engine = create_async_engine(f"sqlite+aiosqlite:///{db_file.as_posix()}")
        async with engine.begin() as conn:
            await conn.run_sync(dbmod.Base.metadata.create_all)
            await conn.run_sync(run_migrations)
        monkeypatch.setattr(dbmod, "AsyncSessionLocal",
                            async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False))
        A.reset_context()
        try:
            return await coro_fn()
        finally:
            await engine.dispose()

    # reminders must not touch the real scheduler
    from edith.productivity import scheduler as sched
    monkeypatch.setattr(sched.edith_scheduler, "schedule_reminder", lambda **kw: True)
    return asyncio.run(main()), db_file


async def say(text, ctx="t"):
    res = await A.handle(text, ctx)
    assert res is not None, f"not handled: {text}"
    return res["reply"]


def test_expenses_income_and_follow_ups(tmp_path, monkeypatch):
    async def flow():
        r = await say("Spent ₹180 on coffee")
        assert "₹180" in r and "coffee" in r
        r = await say("Paid ₹500 for petrol via upi")
        assert "₹500" in r and "upi" in r
        r = await say("Received ₹5,000 salary")
        assert "₹5,000" in r
        await S.add_transaction("expense", 1200, "shopping", "shoes", occurred_at=datetime.now() - timedelta(days=1))

        today = await say("How much did I spend today?")
        assert "₹680" in today
        week = await say("What about this week?")
        assert ("₹1,880" in week) or ("₹680" in week)  # week may not include yesterday on Mondays
        top = await say("Where did I spend the most?")
        assert "shopping" in top.lower() or "transport" in top.lower()
        food = await say("how much did I spend on food this month")
        assert "₹180" in food
        bal = await say("what's my balance this month")
        assert "received ₹5,000" in bal
        lst = await say("show my transactions for petrol")
        assert "petrol" in lst
        return True

    ok, _ = run_with_db(tmp_path, monkeypatch, flow)
    assert ok


def test_clarification_and_confirmation(tmp_path, monkeypatch):
    async def flow():
        r = await say("spent on coffee")
        assert "how much" in r.lower()
        r = await say("120")
        assert "₹120" in r
        r = await say("spent 300")
        assert "what was the ₹300 for" in r.lower()
        r = await say("lunch with team")
        assert "₹300" in r and "food" in r
        # edit needs confirmation
        r = await say("change last expense to 350")
        assert "yes" in r.lower()
        r = await say("yes")
        assert "₹350" in r
        # delete needs confirmation, 'no' keeps it
        r = await say("delete the coffee expense")
        assert "delete" in r.lower() and "₹120" in r
        r = await say("no")
        assert "left it" in r
        assert len(await S.list_transactions()) == 2
        await say("delete last expense")
        r = await say("yes")
        assert "deleted" in r.lower()
        assert len(await S.list_transactions()) == 1
        return True

    ok, _ = run_with_db(tmp_path, monkeypatch, flow)
    assert ok


def test_budget_warnings_and_recurring(tmp_path, monkeypatch):
    async def flow():
        r = await say("set budget 1000 for food")
        assert "₹1,000" in r and "food" in r
        r = await say("spent 900 on dinner")
        assert "90%" in r or "heads up" in r.lower()
        r = await say("spent 200 on snacks")
        assert "over" in r.lower()
        r = await say("paid 499 for netflix every month")
        assert "monthly" in r
        rec = await S.list_recurring()
        assert rec and rec[0]["frequency"] == "monthly"
        # pretend a month passed -> the next payment is logged automatically
        created = await S.process_due_recurring(datetime.now() + timedelta(days=32))
        assert created == 1
        return True

    ok, _ = run_with_db(tmp_path, monkeypatch, flow)
    assert ok


def test_habits_streaks_and_reports(tmp_path, monkeypatch):
    async def flow():
        r = await say("Studied for 2 hours")
        assert "Study: 2 hours" in r and "target hit" in r.lower()
        r = await say("Completed my workout")
        assert "Workout" in r
        r = await say("Read 20 pages")
        assert "Reading: 20 pages" in r
        r = await say("studied 30 minutes")
        assert "0.5" in r
        h = await S.find_habit("Study")
        for d in (1, 2):
            await S.log_habit("Study", 2, "hours", when=datetime.now() - timedelta(days=d))
        assert await S.habit_streak(h["id"]) == 3
        r = await say("my study streak")
        assert "3 days" in r
        r = await say("how many hours did I study this week")
        assert "Study" in r
        r = await say("my habits today")
        assert "3/3" in r
        r = await say("habit consistency this month")
        assert "%" in r
        r = await say("create habit meditate 10 minutes daily at 7am")
        assert "Meditate" in r and "07:00" in r
        ph = await S.productive_hours("today")
        assert ph["habit_hours"] >= 2.5
        return True

    ok, _ = run_with_db(tmp_path, monkeypatch, flow)
    assert ok


def test_tasks_reminders_and_completion(tmp_path, monkeypatch):
    async def flow():
        r = await say("Remind me to submit my assignment tomorrow at 9 AM")
        assert "Submit my assignment" in r and "tomorrow at 9:00 AM" in r
        rems = await S.upcoming_reminders()
        assert rems and datetime.fromisoformat(rems[0]["trigger_at"]).hour == 9
        r = await say("remind me to call mom")
        assert "when should i remind you" in r.lower()
        r = await say("in 30 minutes")
        assert "Call mom" in r
        r = await say("remind me every day at 8am to take vitamins")
        assert "daily" in r
        r = await say("add task finish report by friday high priority")
        assert "Finish report" in r and "high" in r
        r = await say("my pending tasks")
        assert "Finish report" in r and "Submit my assignment" in r
        r = await say("mark finish report as done")
        assert "done" in r.lower()
        r = await say("I finished the assignment")
        assert "Submit my assignment" in r
        assert S.next_recurrence(datetime(2026, 12, 11, 8), "weekdays").weekday() == 0  # Fri -> Mon
        return True

    ok, _ = run_with_db(tmp_path, monkeypatch, flow)
    assert ok


def test_journal_goals_memory_summary_dashboard(tmp_path, monkeypatch):
    async def flow():
        r = await say("note: met the client, the demo went really well")
        assert "journal" in r.lower()
        await say("journal: learned React hooks today, feeling productive")
        r = await say("what did I write about react")
        assert "React" in r
        r = await say("set a goal to save ₹10,000 by march")
        assert "Save ₹10,000" in r
        r = await say("new goal learn React")
        r = await say("break learn react into: basics, hooks, router and a project")
        assert "4 milestones" in r
        r = await say("complete milestone hooks")
        assert "25%" in r
        r = await say("goal: study 3 hours daily")
        assert "Study 3 hours daily" in r
        await say("studied 1.5 hours")
        goals = await S.list_goals()
        study = [g for g in goals if g["kind"] == "habit_daily"][0]
        assert study["percent"] == 50.0
        await say("received 4000 salary")
        await say("spent 1000 on groceries")
        save = [g for g in await S.list_goals() if g["kind"] == "savings"][0]
        assert save["current"] == 3000 and save["percent"] == 30.0
        r = await say("my goals")
        assert "Learn React" in r
        r = await say("remember that my favourite editor is VS Code")
        assert "remember" in r.lower()
        assert "VS Code" in await S.memory_prompt_block()
        r = await say("summarize my day")
        assert "Money" in r and "Wins" in r
        snap = await S.dashboard_snapshot()
        assert snap["money"]["today"]["income"] == 4000
        assert snap["timeline"] and snap["goals"]
        return True

    ok, _ = run_with_db(tmp_path, monkeypatch, flow)
    assert ok


def test_not_handled_messages_fall_through(tmp_path, monkeypatch):
    async def flow():
        for text in ["hi edith", "explain how rainbows form", "open youtube", "what's the weather in Chennai",
                     "read my clipboard", "set volume to 30"]:
            assert await A.handle(text, "x") is None, text
        return True

    ok, _ = run_with_db(tmp_path, monkeypatch, flow)
    assert ok


def test_backup_and_migrations(tmp_path, monkeypatch):
    async def flow():
        await S.add_transaction("expense", 10, "food", "tea")
        return True

    _, db_file = run_with_db(tmp_path, monkeypatch, flow)
    for _ in range(3):
        backup_database(db_file, keep=2)
    backups = list((db_file.parent / "backups").glob("life-*.db"))
    assert 1 <= len(backups) <= 2


def test_money_formatting():
    assert P.fmt_money(1234567) == "₹12,34,567"
    assert P.fmt_money(5000) == "₹5,000"


def test_voice_task_polish_confirm_and_update(tmp_path, monkeypatch):
    from edith.life.task_polish import polish_task_title

    assert polish_task_title("uh i need to submitt the the asignment please") == "Submit the assignment"
    assert polish_task_title("um finsh repot and send emial") == "Finish report and send email"

    async def flow():
        # 1. Voice add -> polished + asks confirmation before creating
        r1 = await A.handle("add task uh submitt the asignment high priority", "vt1", source="voice")
        assert r1 and r1["kind"] == "confirm"
        assert "Submit the assignment" in r1["reply"]
        assert await S.list_tasks("pending", 10) == []

        # 2. Voice correction before confirm -> re-polished + asks again
        r2 = await A.handle("change it to submitt final proect repot", "vt1", source="voice")
        assert r2 and r2["kind"] == "confirm"
        assert "Submit final project report" in r2["reply"]
        assert await S.list_tasks("pending", 10) == []

        # 3. Confirm yes -> task saved
        r3 = await A.handle("yes", "vt1", source="voice")
        assert r3 and r3["kind"] == "task"
        tasks = await S.list_tasks("pending", 10)
        assert len(tasks) == 1
        assert tasks[0]["title"] == "Submit final project report"
        assert tasks[0]["priority"] == "high"

        # 4. Update the same task via voice (rename + priority)
        r4 = await A.handle("update last task to review final proect", "vt1", source="voice")
        assert r4 and "Review final project" in r4["reply"]
        r5 = await A.handle("set priority of review final project to critical", "vt1", source="voice")
        assert r5 and "critical" in r5["reply"].lower()

        # 5. Update the same task manually via services.update_task (used by PATCH /life/tasks/{id})
        upd = await S.update_task(tasks[0]["id"], title="Upload final project", priority="medium")
        assert upd and upd["title"] == "Upload final project" and upd["priority"] == "medium"
        return True

    ok, _ = run_with_db(tmp_path, monkeypatch, flow)
    assert ok


# --------------------------------------------------------------------------- #
# Habit parser: email-operation phrases must never become habit logs.
# Regression for 2026-12-25: "mark emails from 23, 24 and 25th December as
# read" matched the Reading habit (keyword "read") and logged "Reading: 23
# pages" from the date number, so the Gmail tool was never invoked.
# --------------------------------------------------------------------------- #

READING_HABIT = [{"name": "Reading", "unit": "pages", "keywords": "read,reading,pages"}]


@pytest.mark.parametrize(
    "phrase",
    [
        "Make us mark them read, mark as read for date 23, 24 and 25th December.",
        "Make the emails mark as read for 23, 24 and 25th December of emails.",
        "read my emails",
        "read my messages",
        "mark the inbox as unread",
        "mark notifications as read",
    ],
)
def test_email_operations_are_not_habit_logs(phrase):
    # Both the custom-habit loop (known Reading habit present, as after the
    # original misroute auto-created it) and the built-in patterns must refuse.
    assert P.parse_habit_log(phrase, READING_HABIT) is None
    assert P.parse_habit_log(phrase) is None


def test_legit_reading_log_still_parses():
    hp = P.parse_habit_log("read 23 pages today", READING_HABIT)
    assert hp and hp["habit"] == "Reading" and hp["amount"] == 23.0


def test_other_habits_unaffected_by_email_guard():
    # "reading emails" in passing must not block the Water habit from logging.
    hp = P.parse_habit_log("drank 8 glasses of water while reading emails")
    assert hp and hp["habit"] == "Water" and hp["amount"] == 8.0

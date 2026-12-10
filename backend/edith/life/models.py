"""
SQLite models for EDITH's personal life system: money, habits, journal, goals,
notifications, focus, clipboard and sentry events.

All timestamps here are LOCAL wall-clock time (naive), because "today" and
"this week" are personal, local concepts.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import Boolean, Column, DateTime, Float, ForeignKey, Index, Integer, String, Text
from sqlalchemy.orm import relationship

from edith.memory.database import Base


def _id() -> str:
    return uuid.uuid4().hex


def _now() -> datetime:
    return datetime.now().replace(microsecond=0)


class TimestampMixin:
    created_at = Column(DateTime, default=_now, nullable=False)
    updated_at = Column(DateTime, default=_now, onupdate=_now, nullable=False, index=True)


# --------------------------------------------------------------------------- money

class Transaction(TimestampMixin, Base):
    __tablename__ = "life_transactions"

    id = Column(String(32), primary_key=True, default=_id)
    kind = Column(String(12), nullable=False)  # expense | income | transfer
    amount = Column(Float, nullable=False)
    category = Column(String(40), nullable=False, default="other")
    description = Column(String(255), nullable=True)
    method = Column(String(30), nullable=True)  # cash, upi, card, bank ...
    counterparty = Column(String(80), nullable=True)
    occurred_at = Column(DateTime, default=_now, nullable=False)
    recurring_id = Column(String(32), ForeignKey("life_recurring.id", ondelete="SET NULL"), nullable=True)
    source = Column(String(20), default="chat", nullable=False)  # chat, voice, app, recurring
    deleted = Column(Boolean, default=False, nullable=False)

    recurring = relationship("RecurringTransaction", back_populates="transactions")

    __table_args__ = (
        Index("idx_life_tx_kind_time", "kind", "occurred_at"),
        Index("idx_life_tx_category_time", "category", "occurred_at"),
    )


class RecurringTransaction(TimestampMixin, Base):
    __tablename__ = "life_recurring"

    id = Column(String(32), primary_key=True, default=_id)
    kind = Column(String(12), nullable=False)
    amount = Column(Float, nullable=False)
    category = Column(String(40), nullable=False, default="other")
    description = Column(String(255), nullable=True)
    method = Column(String(30), nullable=True)
    frequency = Column(String(12), nullable=False)  # daily | weekly | monthly
    day_of_month = Column(Integer, nullable=True)
    weekday = Column(Integer, nullable=True)  # 0 = Monday
    next_run = Column(DateTime, nullable=False)
    active = Column(Boolean, default=True, nullable=False)

    transactions = relationship("Transaction", back_populates="recurring")


class Budget(TimestampMixin, Base):
    __tablename__ = "life_budgets"

    id = Column(String(32), primary_key=True, default=_id)
    category = Column(String(40), nullable=False, unique=True)  # "total" = overall monthly budget
    monthly_limit = Column(Float, nullable=False)


# --------------------------------------------------------------------------- habits

class Habit(TimestampMixin, Base):
    __tablename__ = "life_habits"

    id = Column(String(32), primary_key=True, default=_id)
    name = Column(String(60), nullable=False, unique=True)
    unit = Column(String(20), nullable=False, default="times")  # hours, minutes, pages, times, km ...
    daily_target = Column(Float, nullable=False, default=1.0)
    reminder_time = Column(String(5), nullable=True)  # HH:MM
    keywords = Column(String(255), nullable=True)  # comma separated words that map to this habit
    active = Column(Boolean, default=True, nullable=False)
    productive = Column(Boolean, default=True, nullable=False)  # counts towards productive hours

    logs = relationship("HabitLog", back_populates="habit", cascade="all, delete-orphan")


class HabitLog(TimestampMixin, Base):
    __tablename__ = "life_habit_logs"

    id = Column(String(32), primary_key=True, default=_id)
    habit_id = Column(String(32), ForeignKey("life_habits.id", ondelete="CASCADE"), nullable=False)
    amount = Column(Float, nullable=False, default=1.0)
    note = Column(String(255), nullable=True)
    logged_at = Column(DateTime, default=_now, nullable=False)
    source = Column(String(20), default="chat", nullable=False)

    habit = relationship("Habit", back_populates="logs")

    __table_args__ = (Index("idx_life_habit_logs_habit_time", "habit_id", "logged_at"),)


# --------------------------------------------------------------------------- journal

class JournalEntry(TimestampMixin, Base):
    __tablename__ = "life_journal"

    id = Column(String(32), primary_key=True, default=_id)
    text = Column(Text, nullable=False)
    category = Column(String(30), nullable=False, default="note")  # note, achievement, mood, idea, work, health ...
    topics = Column(String(255), nullable=True)  # comma separated keywords
    mood = Column(String(20), nullable=True)
    entry_date = Column(DateTime, default=_now, nullable=False, index=True)
    source = Column(String(20), default="chat", nullable=False)


# --------------------------------------------------------------------------- goals

class Goal(TimestampMixin, Base):
    __tablename__ = "life_goals"

    id = Column(String(32), primary_key=True, default=_id)
    title = Column(String(120), nullable=False)
    kind = Column(String(20), nullable=False, default="milestones")  # savings | habit_daily | habit_total | milestones
    target = Column(Float, nullable=True)
    unit = Column(String(20), nullable=True)
    habit_id = Column(String(32), ForeignKey("life_habits.id", ondelete="SET NULL"), nullable=True)
    start_date = Column(DateTime, default=_now, nullable=False)
    deadline = Column(DateTime, nullable=True)
    status = Column(String(12), default="active", nullable=False)  # active | done | archived

    milestones = relationship("Milestone", back_populates="goal", cascade="all, delete-orphan",
                              order_by="Milestone.position")


class Milestone(TimestampMixin, Base):
    __tablename__ = "life_milestones"

    id = Column(String(32), primary_key=True, default=_id)
    goal_id = Column(String(32), ForeignKey("life_goals.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String(160), nullable=False)
    position = Column(Integer, default=0, nullable=False)
    done = Column(Boolean, default=False, nullable=False)
    done_at = Column(DateTime, nullable=True)

    goal = relationship("Goal", back_populates="milestones")


# --------------------------------------------------------------------------- notifications & devices

class Notification(TimestampMixin, Base):
    __tablename__ = "life_notifications"

    id = Column(String(32), primary_key=True, default=_id)
    kind = Column(String(20), nullable=False)  # reminder, focus, sentry, ocr, clipboard, budget, habit, system
    title = Column(String(160), nullable=False)
    body = Column(Text, nullable=True)
    payload = Column(Text, nullable=True)  # JSON
    level = Column(String(10), default="info", nullable=False)  # info | warn | alert
    read = Column(Boolean, default=False, nullable=False)

    __table_args__ = (Index("idx_life_notif_read_time", "read", "created_at"),)


class FocusSession(TimestampMixin, Base):
    __tablename__ = "life_focus_sessions"

    id = Column(String(32), primary_key=True, default=_id)
    label = Column(String(80), nullable=False, default="Focus")
    planned_minutes = Column(Integer, nullable=False, default=25)
    started_at = Column(DateTime, default=_now, nullable=False, index=True)
    ended_at = Column(DateTime, nullable=True)
    status = Column(String(12), default="running", nullable=False)  # running | done | stopped
    distractions = Column(Integer, default=0, nullable=False)


class AppUsage(TimestampMixin, Base):
    __tablename__ = "life_app_usage"

    id = Column(String(32), primary_key=True, default=_id)
    day = Column(String(10), nullable=False)  # YYYY-MM-DD
    app = Column(String(80), nullable=False)
    seconds = Column(Integer, default=0, nullable=False)
    category = Column(String(15), default="neutral", nullable=False)  # productive | distracting | neutral

    __table_args__ = (Index("idx_life_app_usage_day_app", "day", "app", unique=True),)


class ClipboardItem(TimestampMixin, Base):
    __tablename__ = "life_clipboard"

    id = Column(String(32), primary_key=True, default=_id)
    content = Column(Text, nullable=False)
    kind = Column(String(10), nullable=False, default="text")  # text | code | link
    origin = Column(String(10), nullable=False, default="pc")  # pc | phone
    pinned = Column(Boolean, default=False, nullable=False)
    summary = Column(Text, nullable=True)


class SentryEvent(TimestampMixin, Base):
    __tablename__ = "life_sentry_events"

    id = Column(String(32), primary_key=True, default=_id)
    score = Column(Float, nullable=False)
    snapshot_path = Column(String(255), nullable=True)


class Memory(TimestampMixin, Base):
    """User-approved long-term facts ("remember that ...")."""

    __tablename__ = "life_memories"

    id = Column(String(32), primary_key=True, default=_id)
    text = Column(Text, nullable=False)
    category = Column(String(20), default="preference", nullable=False)

"""
SQLAlchemy 2.0 ORM Models for EDITH Relational Storage.
"""

from __future__ import annotations
import uuid
from sqlalchemy import (
    Column,
    String,
    Text,
    Integer,
    Float,
    Boolean,
    DateTime,
    ForeignKey,
    Index,
)
from sqlalchemy.orm import relationship

from edith.memory.database import Base
from edith.core.timeutils import utc_now_naive


def generate_uuid() -> str:
    return str(uuid.uuid4())


class Conversation(Base):
    __tablename__ = "conversations"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    title = Column(String(255), nullable=False, default="New Conversation")
    created_at = Column(DateTime, default=utc_now_naive, nullable=False)

    __table_args__ = (
        Index("idx_syslogs_created_level", "created_at", "level"),
        Index("idx_syslogs_category", "category"),
    )
    updated_at = Column(DateTime, default=utc_now_naive, onupdate=utc_now_naive, nullable=False)
    is_archived = Column(Boolean, default=False, nullable=False)

    messages = relationship("Message", back_populates="conversation", cascade="all, delete-orphan")

    __table_args__ = (
        Index("idx_conversations_archived_updated", "is_archived", "updated_at"),
    )


class Message(Base):
    __tablename__ = "messages"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    conversation_id = Column(String(36), ForeignKey("conversations.id", ondelete="CASCADE"), nullable=False)
    role = Column(String(20), nullable=False)  # 'user', 'assistant', 'system', 'tool'
    content = Column(Text, nullable=False)
    model_used = Column(String(100), nullable=True)
    tokens_used = Column(Integer, default=0, nullable=False)
    created_at = Column(DateTime, default=utc_now_naive, nullable=False)

    __table_args__ = (
        Index("idx_syslogs_created_level", "created_at", "level"),
        Index("idx_syslogs_category", "category"),
    )

    conversation = relationship("Conversation", back_populates="messages")

    __table_args__ = (
        Index("idx_messages_conversation_created", "conversation_id", "created_at"),
    )


class Task(Base):
    __tablename__ = "tasks"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    title = Column(String(255), nullable=False)
    description = Column(Text, nullable=True)
    status = Column(String(30), default="pending", nullable=False)  # pending, in_progress, completed, cancelled
    priority = Column(String(20), default="medium", nullable=False)  # low, medium, high, critical
    due_date = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=utc_now_naive, nullable=False)

    __table_args__ = (
        Index("idx_syslogs_created_level", "created_at", "level"),
        Index("idx_syslogs_category", "category"),
    )
    completed_at = Column(DateTime, nullable=True)

    reminders = relationship("Reminder", back_populates="task", cascade="all, delete-orphan")

    __table_args__ = (
        Index("idx_tasks_status_priority_due", "status", "priority", "due_date"),
    )


class Reminder(Base):
    __tablename__ = "reminders"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    task_id = Column(String(36), ForeignKey("tasks.id", ondelete="CASCADE"), nullable=True)
    message = Column(Text, nullable=False)
    trigger_at = Column(DateTime, nullable=False)
    recurrence_rule = Column(String(100), nullable=True)  # cron string or interval
    is_acknowledged = Column(Boolean, default=False, nullable=False)
    created_at = Column(DateTime, default=utc_now_naive, nullable=False)

    __table_args__ = (
        Index("idx_syslogs_created_level", "created_at", "level"),
        Index("idx_syslogs_category", "category"),
    )

    task = relationship("Task", back_populates="reminders")

    __table_args__ = (
        Index("idx_reminders_ack_trigger", "is_acknowledged", "trigger_at"),
    )


class UserFact(Base):
    __tablename__ = "user_facts"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    category = Column(String(50), nullable=False)  # preference, environment, personal, project
    fact_content = Column(Text, nullable=False)
    confidence_score = Column(Float, default=1.0, nullable=False)
    created_at = Column(DateTime, default=utc_now_naive, nullable=False)

    __table_args__ = (
        Index("idx_syslogs_created_level", "created_at", "level"),
        Index("idx_syslogs_category", "category"),
    )
    last_verified = Column(DateTime, default=utc_now_naive, nullable=False)

    __table_args__ = (
        Index("idx_user_facts_category_created", "category", "created_at"),
    )


class SecurityAuditLog(Base):
    __tablename__ = "security_audit_logs"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    action_name = Column(String(100), nullable=False)
    risk_tier = Column(String(50), nullable=False)
    authorization_mode = Column(String(50), nullable=False)  # auto, voice_confirmed, gui_modal_confirmed, denied
    parameters_json = Column(Text, nullable=True)
    status = Column(String(30), nullable=False)  # success, failed, rejected
    executed_at = Column(DateTime, default=utc_now_naive, nullable=False)

    __table_args__ = (
        Index("idx_audit_executed_at", "executed_at"),
        Index("idx_audit_status_tier", "status", "risk_tier"),
    )


class SystemLog(Base):
    __tablename__ = "system_logs"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    level = Column(String(20), nullable=False)       # INFO, WARNING, ERROR, CRITICAL, DEBUG
    category = Column(String(40), nullable=False)    # api, llm, system, error, voice, mcp
    source = Column(String(120), nullable=False)     # module:line or endpoint
    message = Column(Text, nullable=False)
    details = Column(Text, nullable=True)
    created_at = Column(DateTime, default=utc_now_naive, nullable=False)

    __table_args__ = (
        Index("idx_syslogs_created_level", "created_at", "level"),
        Index("idx_syslogs_category", "category"),
    )

    __table_args__ = (
        Index("idx_system_logs_level_created", "level", "created_at"),
    )


class TrainingLog(Base):
    __tablename__ = "training_logs"

    id = Column(String(64), primary_key=True, default=generate_uuid)
    kind = Column(String(30), nullable=False)        # human_log, command_pattern
    title = Column(String(240), nullable=True)
    details = Column(Text, nullable=True)
    category = Column(String(40), nullable=True)     # learned, synced, system, optimized
    prompt = Column(Text, nullable=True)
    intent_or_tool = Column(String(120), nullable=True)
    source_mode = Column(String(40), nullable=True)  # offline_local, online_cloud, desktop_tool
    model_used = Column(String(120), nullable=True)
    learned_summary = Column(Text, nullable=True)
    confidence = Column(Float, default=0.9, nullable=True)
    trained = Column(Boolean, default=False, nullable=False)
    timestamp_label = Column(String(60), nullable=True)
    created_at = Column(DateTime, default=utc_now_naive, nullable=False)

    __table_args__ = (
        Index("idx_training_logs_kind_created", "kind", "created_at"),
        Index("idx_training_logs_trained", "trained"),
    )



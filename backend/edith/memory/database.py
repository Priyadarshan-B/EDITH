"""
Database connection and session factory for SQLite via SQLAlchemy 2.0.
"""

from __future__ import annotations
import os
from pathlib import Path
from sqlalchemy import event, text
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker, AsyncSession
from sqlalchemy.orm import declarative_base

from edith.config import settings, find_project_root

Base = declarative_base()

# Resolve database location relative to project root
db_rel_path = Path(settings.database.sqlite_path)
if not db_rel_path.is_absolute():
    db_full_path = find_project_root() / db_rel_path
else:
    db_full_path = db_rel_path

# Ensure data directory exists
db_full_path.parent.mkdir(parents=True, exist_ok=True)

SQLITE_URL = f"sqlite+aiosqlite:///{db_full_path.as_posix()}"

engine = create_async_engine(
    SQLITE_URL,
    echo=False,
    pool_pre_ping=True,
    connect_args={"check_same_thread": False, "timeout": 15},
)


@event.listens_for(engine.sync_engine, "connect")
def _configure_sqlite_pragmas(dbapi_connection, _connection_record):
    """Apply high-throughput SQLite PRAGMAs on every new connection."""
    cursor = dbapi_connection.cursor()
    cursor.execute("PRAGMA journal_mode=WAL;")
    cursor.execute("PRAGMA synchronous=NORMAL;")
    cursor.execute("PRAGMA cache_size=-64000;")
    cursor.execute("PRAGMA temp_store=MEMORY;")
    cursor.execute("PRAGMA mmap_size=268435456;")
    cursor.execute("PRAGMA foreign_keys=ON;")
    cursor.execute("PRAGMA busy_timeout=5000;")
    cursor.close()


AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autocommit=False,
    autoflush=False,
)


_EXTRA_INDEX_DDL = [
    "CREATE INDEX IF NOT EXISTS idx_conversations_archived_updated ON conversations (is_archived, updated_at);",
    "CREATE INDEX IF NOT EXISTS idx_messages_conversation_created ON messages (conversation_id, created_at);",
    "CREATE INDEX IF NOT EXISTS idx_tasks_status_priority_due ON tasks (status, priority, due_date);",
    "CREATE INDEX IF NOT EXISTS idx_reminders_ack_trigger ON reminders (is_acknowledged, trigger_at);",
    "CREATE INDEX IF NOT EXISTS idx_user_facts_category_created ON user_facts (category, created_at);",
    "CREATE INDEX IF NOT EXISTS idx_audit_executed_at ON security_audit_logs (executed_at);",
    "CREATE INDEX IF NOT EXISTS idx_audit_status_tier ON security_audit_logs (status, risk_tier);",
    "CREATE INDEX IF NOT EXISTS idx_syslogs_created_level ON system_logs (created_at, level);",
    "CREATE INDEX IF NOT EXISTS idx_syslogs_category ON system_logs (category);",
]


async def init_db() -> None:
    """Creates all database tables and ensures performance indexes on application initialization."""
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        for ddl in _EXTRA_INDEX_DDL:
            await conn.execute(text(ddl))


def get_async_session() -> AsyncSession:
    """Returns an async session context manager for background/standalone operations."""
    return AsyncSessionLocal()


async def get_db_session():
    """Dependency injector for FastAPI route handlers."""
    async with AsyncSessionLocal() as session:
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise
        finally:
            await session.close()


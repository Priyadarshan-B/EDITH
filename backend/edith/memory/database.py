"""
Database connection and session factory for SQLite via SQLAlchemy 2.0.
"""

from __future__ import annotations
import os
import shutil
import sqlite3
from datetime import datetime
from pathlib import Path
from loguru import logger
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


def _heal_corrupt_database(path: Path) -> None:
    """
    Runs before the async engine touches the file. If SQLite reports corruption, the damaged
    files are moved to data/corrupt-backup-<timestamp>/ (never deleted) and a fresh database is
    built from the old schema, copying every row that can still be read.
    """
    if not path.exists():
        return
    try:
        con = sqlite3.connect(str(path), timeout=5)
        try:
            result = con.execute("PRAGMA quick_check").fetchone()
        finally:
            con.close()
        if result and result[0] == "ok":
            return
        problem = str(result[0])[:200] if result else "unknown"
    except sqlite3.DatabaseError as e:
        problem = str(e)
    except Exception as e:  # locked / permission problems: leave the file alone
        logger.warning(f"SQLite health check skipped: {e}")
        return

    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    backup_dir = path.parent / f"corrupt-backup-{stamp}"
    backup_dir.mkdir(parents=True, exist_ok=True)
    logger.error(f"SQLite database is corrupted ({problem}). Backing up to {backup_dir} and rebuilding.")

    moved = []
    for suffix in ("", "-wal", "-shm"):
        src = Path(str(path) + suffix)
        if src.exists():
            try:
                shutil.move(str(src), str(backup_dir / src.name))
                moved.append(src.name)
            except Exception as e:
                logger.error(f"Could not move {src.name} into backup (is another process using it?): {e}")
                return

    old_db = backup_dir / path.name
    if not old_db.exists():
        return
    try:
        old = sqlite3.connect(f"file:{old_db.as_posix()}?mode=ro", uri=True)
        new = sqlite3.connect(str(path))
        tables = []
        try:
            tables = old.execute(
                "SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
            ).fetchall()
        except sqlite3.DatabaseError as e:
            logger.error(f"Schema unreadable, starting with an empty database: {e}")
        for name, ddl in tables:
            if not ddl:
                continue
            new.execute(ddl)
            saved = 0
            try:
                cur = old.execute(f'SELECT * FROM "{name}"')
                while True:
                    try:
                        row = cur.fetchone()
                    except sqlite3.DatabaseError:
                        break  # stop at the first damaged page, keep what we have
                    if row is None:
                        break
                    placeholders = ",".join("?" * len(row))
                    new.execute(f'INSERT OR IGNORE INTO "{name}" VALUES ({placeholders})', row)
                    saved += 1
            except sqlite3.DatabaseError:
                pass
            logger.info(f"  recovered {saved} rows from '{name}'")
        new.commit()
        new.close()
        old.close()
        logger.info(f"SQLite database rebuilt. Damaged originals kept in {backup_dir} ({', '.join(moved)}).")
    except Exception as e:
        logger.error(f"Salvage failed, a clean database will be created instead: {e}")
        try:
            if path.exists():
                path.unlink()
        except Exception:
            pass


_heal_corrupt_database(db_full_path)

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
    import edith.life.models  # noqa: F401  (registers the life-tracker tables)
    from edith.life.maintenance import run_migrations

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        for ddl in _EXTRA_INDEX_DDL:
            await conn.execute(text(ddl))
        await conn.run_sync(run_migrations)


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


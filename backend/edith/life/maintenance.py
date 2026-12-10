"""
Schema migrations and backups for EDITH's SQLite database.

- Migrations are numbered, idempotent and recorded in `schema_migrations`.
  New tables come from SQLAlchemy create_all; migrations handle columns/indexes
  that create_all cannot add to an existing table.
- Backups use SQLite's online backup API (safe while the app is running) and
  keep the newest N copies in data/backups/.
"""

from __future__ import annotations

import sqlite3
from datetime import datetime
from pathlib import Path
from typing import Callable, List, Tuple

from loguru import logger
from sqlalchemy import text


def _columns(conn, table: str) -> List[str]:
    return [r[1] for r in conn.exec_driver_sql(f'PRAGMA table_info("{table}")').fetchall()]


def _add_column(conn, table: str, column: str, ddl: str) -> None:
    if column not in _columns(conn, table):
        conn.exec_driver_sql(f'ALTER TABLE "{table}" ADD COLUMN {ddl}')


def _m1_life_indexes(conn) -> None:
    for ddl in (
        "CREATE INDEX IF NOT EXISTS idx_life_tx_kind_time ON life_transactions (kind, occurred_at)",
        "CREATE INDEX IF NOT EXISTS idx_life_tx_category_time ON life_transactions (category, occurred_at)",
        "CREATE INDEX IF NOT EXISTS idx_life_habit_logs_habit_time ON life_habit_logs (habit_id, logged_at)",
        "CREATE INDEX IF NOT EXISTS idx_life_notif_read_time ON life_notifications (read, created_at)",
    ):
        conn.exec_driver_sql(ddl)


def _m2_tx_soft_delete(conn) -> None:
    _add_column(conn, "life_transactions", "deleted", "deleted BOOLEAN NOT NULL DEFAULT 0")


def _m3_habit_productive(conn) -> None:
    _add_column(conn, "life_habits", "productive", "productive BOOLEAN NOT NULL DEFAULT 1")


MIGRATIONS: List[Tuple[int, str, Callable]] = [
    (1, "life tracker indexes", _m1_life_indexes),
    (2, "soft delete for transactions", _m2_tx_soft_delete),
    (3, "productive flag on habits", _m3_habit_productive),
]


def run_migrations(conn) -> List[int]:
    """Runs inside init_db's sync connection. Returns the versions applied now."""
    conn.exec_driver_sql(
        "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT, applied_at TEXT)")
    done = {r[0] for r in conn.exec_driver_sql("SELECT version FROM schema_migrations").fetchall()}
    applied = []
    for version, name, fn in MIGRATIONS:
        if version in done:
            continue
        fn(conn)
        conn.execute(text("INSERT INTO schema_migrations (version, name, applied_at) VALUES (:v, :n, :a)"),
                     {"v": version, "n": name, "a": datetime.now().isoformat(timespec="seconds")})
        applied.append(version)
    if applied:
        logger.info(f"Database migrations applied: {applied}")
    return applied


def backup_database(db_path: Path, keep: int = 7) -> Path:
    """Copies the live database to data/backups/edith-YYYYmmdd-HHMMSS.db and prunes old copies."""
    backup_dir = db_path.parent / "backups"
    backup_dir.mkdir(parents=True, exist_ok=True)
    target = backup_dir / f"{db_path.stem}-{datetime.now().strftime('%Y%m%d-%H%M%S')}.db"
    src = sqlite3.connect(str(db_path), timeout=10)
    dst = sqlite3.connect(str(target))
    try:
        src.backup(dst)
    finally:
        dst.close()
        src.close()
    copies = sorted(backup_dir.glob(f"{db_path.stem}-*.db"))
    for old in copies[:-keep] if keep > 0 else []:
        try:
            old.unlink()
        except Exception:
            pass
    logger.info(f"Database backed up to {target.name} (keeping {keep}).")
    return target


def list_backups(db_path: Path) -> List[dict]:
    backup_dir = db_path.parent / "backups"
    return [{"name": p.name, "size_kb": round(p.stat().st_size / 1024, 1),
             "created": datetime.fromtimestamp(p.stat().st_mtime).isoformat(timespec="seconds")}
            for p in sorted(backup_dir.glob(f"{db_path.stem}-*.db"), reverse=True)] if backup_dir.exists() else []

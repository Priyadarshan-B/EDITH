"""
Database Introspection & Table Explorer Endpoints for EDITH.
Uses non-blocking worker threads and SQLite read-only/WAL PRAGMAs for fast queries.
"""

from __future__ import annotations
import asyncio
import sqlite3
from pathlib import Path
from typing import Dict, Any, List, Optional
from fastapi import APIRouter, HTTPException, Query

from edith.config import settings, find_project_root

router = APIRouter(prefix="/database", tags=["Database Explorer"])


def _resolve_db_path() -> Path:
    db_rel = Path(settings.database.sqlite_path)
    return db_rel if db_rel.is_absolute() else (find_project_root() / db_rel).resolve()


DB_PATH = _resolve_db_path()


def _open_readonly_conn(db_path: Path) -> sqlite3.Connection:
    if not db_path.exists():
        raise HTTPException(status_code=404, detail=f"Database file not found at {db_path}")
    con = sqlite3.connect(str(db_path), timeout=5.0)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA busy_timeout=5000;")
    con.execute("PRAGMA query_only=ON;")
    return con


def _fetch_database_info_sync(db_path: Path) -> Dict[str, Any]:
    if not db_path.exists():
        return {
            "path": str(db_path),
            "exists": False,
            "size_bytes": 0,
            "size_kb": 0,
            "tables": [],
        }

    size_bytes = db_path.stat().st_size
    con = _open_readonly_conn(db_path)
    try:
        cur = con.cursor()
        tables_info = []
        table_rows = cur.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%';"
        ).fetchall()

        for row in table_rows:
            tname = row["name"]
            cnt = cur.execute(f"SELECT COUNT(1) FROM {tname}").fetchone()[0]
            col_rows = cur.execute(f"PRAGMA table_info({tname});").fetchall()
            columns = [
                {"cid": c["cid"], "name": c["name"], "type": c["type"], "pk": bool(c["pk"])}
                for c in col_rows
            ]
            tables_info.append({
                "name": tname,
                "row_count": cnt,
                "columns": columns,
            })

        return {
            "path": str(db_path),
            "exists": True,
            "size_bytes": size_bytes,
            "size_kb": round(size_bytes / 1024, 2),
            "tables": tables_info,
        }
    finally:
        con.close()


def _fetch_table_data_sync(
    db_path: Path,
    table_name: str,
    limit: int,
    offset: int,
    search: Optional[str],
    filter_col: Optional[str],
    filter_val: Optional[str],
    sort_col: Optional[str],
    sort_dir: str,
) -> Dict[str, Any]:
    con = _open_readonly_conn(db_path)
    try:
        cur = con.cursor()
        valid_tables = [
            r["name"]
            for r in cur.execute(
                "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%';"
            ).fetchall()
        ]

        if table_name not in valid_tables:
            raise HTTPException(status_code=400, detail=f"Invalid table: '{table_name}'.")

        col_rows = cur.execute(f"PRAGMA table_info({table_name});").fetchall()
        columns = [
            {"cid": c["cid"], "name": c["name"], "type": c["type"], "pk": bool(c["pk"])}
            for c in col_rows
        ]
        col_names = [c["name"] for c in col_rows]

        where_parts = []
        params: List[Any] = []

        if search and search.strip():
            search_term = f"%{search.strip()}%"
            or_clauses = [f"CAST({col} AS TEXT) LIKE ?" for col in col_names]
            where_parts.append(f"({' OR '.join(or_clauses)})")
            params.extend([search_term] * len(or_clauses))

        if filter_col and filter_col in col_names and filter_val and filter_val.strip():
            where_parts.append(f"CAST({filter_col} AS TEXT) LIKE ?")
            params.append(f"%{filter_val.strip()}%")

        where_sql = f"WHERE {' AND '.join(where_parts)}" if where_parts else ""
        total_count = cur.execute(
            f"SELECT COUNT(1) FROM {table_name} {where_sql}", params
        ).fetchone()[0]

        order_col = (
            sort_col
            if (sort_col and sort_col in col_names)
            else ("created_at" if "created_at" in col_names else col_names[0])
        )
        direction = "ASC" if sort_dir.lower() == "asc" else "DESC"

        query = f"SELECT * FROM {table_name} {where_sql} ORDER BY {order_col} {direction} LIMIT ? OFFSET ?"
        rows = cur.execute(query, params + [limit, offset]).fetchall()
        row_dicts = [dict(r) for r in rows]

        return {
            "table": table_name,
            "total_rows": total_count,
            "limit": limit,
            "offset": offset,
            "columns": columns,
            "rows": row_dicts,
        }
    finally:
        con.close()


@router.get("/info")
async def get_database_info() -> Dict[str, Any]:
    """Returns database file path, file size on disk, and table summaries."""
    return await asyncio.to_thread(_fetch_database_info_sync, DB_PATH)


@router.get("/table/{table_name}")
async def get_table_data(
    table_name: str,
    limit: int = Query(default=25, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    search: Optional[str] = None,
    filter_col: Optional[str] = None,
    filter_val: Optional[str] = None,
    sort_col: Optional[str] = None,
    sort_dir: str = Query(default="desc"),
) -> Dict[str, Any]:
    """Returns paginated, filtered, and sorted data rows and column schema for a given table."""
    return await asyncio.to_thread(
        _fetch_table_data_sync,
        DB_PATH,
        table_name,
        limit,
        offset,
        search,
        filter_col,
        filter_val,
        sort_col,
        sort_dir,
    )

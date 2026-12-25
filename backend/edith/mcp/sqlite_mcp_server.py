"""
Built-in Cross-Platform SQLite MCP Server for EDITH (Python MCP 2.x stdio).
Replaces native-addon Node sqlite3 with Python's built-in sqlite3 module.
"""

from __future__ import annotations

import json
import sqlite3
import sys
from pathlib import Path
from mcp.server.mcpserver import MCPServer

mcp = MCPServer("sqlite-db")

DB_PATH = Path(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].strip() else Path("data/edith.db")


def _connect() -> sqlite3.Connection:
    con = sqlite3.connect(str(DB_PATH), timeout=10)
    con.row_factory = sqlite3.Row
    return con


@mcp.tool()
def list_tables() -> str:
    """List all tables in the configured SQLite database."""
    with _connect() as con:
        rows = con.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
        ).fetchall()
    return json.dumps([r["name"] for r in rows])


@mcp.tool()
def describe_table(table_name: str) -> str:
    """Return column definitions for a SQLite table."""
    safe = "".join(c for c in table_name if c.isalnum() or c == "_")
    with _connect() as con:
        rows = con.execute(f"PRAGMA table_info([{safe}])").fetchall()
    return json.dumps([dict(r) for r in rows], indent=2)


@mcp.tool()
def read_query(query: str) -> str:
    """Execute a read-only SELECT/PRAGMA/EXPLAIN query on the SQLite database."""
    q = (query or "").strip()
    if not q.lower().startswith(("select", "pragma", "explain", "with")):
        return json.dumps({"error": "Only read-only SELECT/PRAGMA/EXPLAIN/WITH queries are allowed."})
    with _connect() as con:
        rows = con.execute(q).fetchmany(100)
    return json.dumps([dict(r) for r in rows], default=str, indent=2)


if __name__ == "__main__":
    mcp.run()

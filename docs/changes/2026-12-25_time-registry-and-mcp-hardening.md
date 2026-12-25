# Code Health Pass: Time Handling, Tool Registry Auto-Discovery & MCP Path Hardening

- **When**: 2026-12-25 — Full-project analysis, testing, and hardening pass (no new user-facing feature; internal code-quality & robustness work so the automation stack stays fast, clean and maintainable).
- **Why**:
  1. The backend emitted **159 `DeprecationWarning`s** because `datetime.utcnow()` was called in 12 different files. Python 3.12 deprecated it and this project runs on **Python 3.14**, where it is on the removal path. Left alone, a future Python upgrade would break every timestamp at once.
  2. The tool registry **hardcoded 29 imports + instantiations**. Adding a tool meant editing a central list — exactly the "hard code" the project wants to avoid, and easy to forget.
  3. `desktop.py` contained an **exact duplicate** of `ToggleVirtualMouseParams` + `ToggleVirtualMouseTool` (the second copy silently shadowed the first) with scrambled section numbering — dead code.
  4. The MCP manager resolved its config and `.env` paths **relative to the current working directory**, unlike every other module which uses `find_project_root()`. Launching the backend from another folder (service install, alternate launcher) would silently fail to load MCP servers.
- **How it happened**: The codebase grew quickly across many contributors/sessions. Time handling was copied file-by-file instead of centralised; the tool list predated the auto-discovery pattern; and the duplicate + relative paths slipped in during earlier feature work and were never caught because tests didn't assert on them.

## Solution

### 1. Centralised, deprecation-free time handling
- **New** `backend/edith/core/timeutils.py` — the single source of truth for "now":
  - `utc_now()` → timezone-**aware** UTC (for serialization / new code).
  - `utc_now_naive()` → **naive** UTC, a byte-for-byte drop-in for the deprecated `datetime.utcnow()` that matches how SQLite stores timestamps, so existing rows and comparisons are unaffected.
  - `local_offset()` and `naive_utc_from_aware()` helpers for the local↔UTC math the life tracker needs.
- Replaced **all 32** `datetime.utcnow` references across 12 files with the helpers and removed now-unused `datetime` imports:
  `core/trace_hub.py`, `core/db_logger.py`, `memory/models.py`, `memory/extractor.py`, `memory/learner.py`, `security/audit.py`, `api/v1/dashboard.py`, `api/v1/productivity.py`, `api/v1/chat.py`, `productivity/scheduler.py`, `tools/productivity.py`, `life/services.py`.
- **Verified** with `pytest -W error::DeprecationWarning` (warnings are now hard errors): the whole suite passes with **zero** deprecation warnings.

### 2. Tool registry auto-discovery (no hardcoded list)
- Rewrote `backend/edith/tools/registry.py`: tools are now **discovered automatically** by scanning the `edith.tools` package for concrete `BaseTool` subclasses.
  - Only classes *defined* in each module are registered (re-imports never double-count).
  - Each module is imported inside its own `try/except`, so one optional/broken tool module can never brick the whole registry (more resilient than the old top-level imports).
  - Registration order is deterministic (sorted modules, alphabetical members) so the LLM function-calling schema list is stable across restarts.
  - Fails fast with a clear `RuntimeError` if discovery ever yields zero tools.
- **New tests** `backend/tests/test_tool_registry.py` (8 tests) guarantee no tool was lost: every core tool is present, names are unique, every schema is valid, discovery is deterministic and returns only concrete classes.
- Result: same **29 tools**, zero hardcoded imports.

### 3. Removed duplicate tool class
- `backend/edith/tools/desktop.py` rewritten with a single `ToggleVirtualMouseTool` / `ToggleVirtualMouseParams` (the dead second copy deleted) and correct `# 1..# 4` section ordering. Behaviour is unchanged (the two copies were identical).

### 4. MCP paths are now working-directory independent
- `backend/edith/mcp/manager.py` now resolves `config/mcp_servers.json` and `.env` against `find_project_root()` (the project-wide standard) instead of the CWD. The MCP hub loads correctly no matter what folder the backend is launched from.
- **New tests** `backend/tests/test_mcp_manager.py` (5 tests) lock this in: the singleton config/`.env` paths are project-root based, the shipped catalog exists and loads, and an explicit path override is still honoured.

### Verification
- Backend: `compileall` clean, **108 tests pass** (was 88; +7 `test_timeutils.py`, +8 `test_tool_registry.py`, +5 `test_mcp_manager.py`) under `-W error::DeprecationWarning`.
- App import + registry smoke check: 29 tools discovered, all schemas valid; MCP manager loads 14 servers from the project root.
- Frontend: `tsc --noEmit` clean, Jest suite passes (4/4, unchanged by this pass).
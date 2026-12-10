# PC Automation: Quick Actions, System Control and Routines

## 1. When
December 11, 2026. The request was to turn EDITH into a "super automation" assistant.

## 2. Why
EDITH could chat, manage tasks and use MCP tools, but common PC jobs (volume, media, lock, screenshot, opening sites, PC health) needed several steps or did not work. There was also no way to chain steps ("Work mode") or run them on a schedule.

## 3. How it happened
New feature work. Quick commands are recognised **before** the LLM is asked, so they are instant and work even when every model is offline.

## 4. Solution
- **New tool `system_control`** (`backend/edith/tools/system_control.py`, low-risk and reversible):
  - Volume: set, up, down, mute, unmute, read (pycaw, with keyboard keys as backup).
  - Lock the PC, take a screenshot (saved to `data/screenshots`).
  - Open a web link (http/https only), Google search in the browser.
  - Read or set the clipboard.
  - PC status: CPU, RAM, disk, uptime, battery and the top memory users.
- **Fast intent detection** (`backend/edith/core/orchestrator.py`, `_detect_quick_automation`): phrases like "set volume to 30", "mute", "next song", "lock my pc", "take a screenshot", "open youtube", "open github.com", "google best laptops", "pc status" and "weather in Chennai" go straight to the right tool. Tool errors now come back as a gentle message instead of crashing.
- **Routines** (`backend/edith/automation/routines.py`, `backend/edith/tools/routines_tool.py`):
  - A routine is a named list of commands (max 25), saved in `data/routines.json`.
  - Ready-made routines: Work mode, Focus mode, Status check, Break time.
  - Each step goes through the **same safety tiers** as chat, so anything risky still asks for approval. "wait N seconds" steps are allowed. A routine cannot start another routine.
  - An optional daily time (HH:MM, chosen weekdays) is scheduled with APScheduler when the server starts.
  - In chat: "list routines", "run work mode", or just "focus mode".
- **API** (`backend/edith/api/v1/automation.py`): `GET/POST /api/v1/automation/routines`, `PATCH/DELETE /api/v1/automation/routines/{id}`, `POST /api/v1/automation/routines/{id}/run`, `POST /api/v1/automation/quick` (`{"command": "..."}`).
- **App: Automate → Routines tab** (`frontend/src/components/builders/RoutinesPanel.tsx`, now the first tab):
  - One-tap quick actions.
  - A command box for any instruction, with the result shown as formatted text.
  - Routine cards with steps, schedule, last result and Run/Delete buttons.
  - A form to create a routine (one step per line, optional daily time).
  - The grid has fixed columns (2 on phone, 3 on tablet, 4 on desktop), so no item stretches oddly.
- **Path guard fix** (`backend/edith/security/path_jail.py`): EDITH's own project folder is always an allowed workspace, so "git status" inside a routine works. Windows system folders stay blocked.
- **Voice worker shutdown fix** (`voice_worker/ipc_client.py`): `stop()` no longer crashes when no event loop is running.
- **Dependencies:** `pycaw` and `pyperclip` added to `backend/requirements.txt`.
- **Tests:** `backend/tests/test_routing_and_automation.py` covers the intent phrases, routine create/update/delete, saving to disk, and rejecting bad input (empty steps, nested routines, bad time, too many steps). The full suite: **62 passed**.
- **Checked live:** "pc status" sent from the phone returned real CPU/RAM/battery numbers. The "Status check" routine finished both steps. Volume read returned the real level.
- **Files changed:** `backend/edith/tools/{system_control,routines_tool,registry,web_search}.py`, `backend/edith/automation/{__init__,routines}.py`, `backend/edith/api/v1/automation.py`, `backend/edith/core/orchestrator.py`, `backend/edith/server.py`, `backend/edith/security/path_jail.py`, `backend/requirements.txt`, `voice_worker/ipc_client.py`, `frontend/src/components/builders/RoutinesPanel.tsx`, `frontend/src/screens/BuilderScreen.tsx`, `frontend/src/api/client.ts`, `frontend/src/types/index.ts`, `frontend/src/App.tsx`, `backend/tests/*`.

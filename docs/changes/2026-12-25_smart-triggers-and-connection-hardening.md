# Smart Triggers + Connection Status Hardening

## When

25 December 2026, during the "feature completion + browser testing" phase of the
EDITH hardening project (after the time/registry/MCP hardening of the same day).

## Why

Two things were needed:

1. **A new feature.** EDITH could automate things *on demand* (Routines, Modes,
   quick commands) and *on a clock* (APScheduler, daily-scheduled routines), but
   it could not react to what the machine is doing. There was no
   "when the battery drops below 20%, notify me" / "when disk free space drops
   below 10%, run a routine" capability. This is the reactive automation layer
   that completes the automation story.

2. **A bug found while testing in the browser.** The engine status pill kept
   flipping to "Server offline" even though the backend was healthy, and every
   panel that loads data only while "connected" (Dashboard, Routines, Tasks,
   MCP, and the new Triggers panel) froze on stale data whenever that happened.

## How it happened

- **Feature gap:** comparing the backend's capabilities with what the UI renders
  showed every desktop capability was already surfaced except reactive
  conditions. Triggers were the missing piece.

- **The "Server offline" bug** had two causes, both found by instrumenting the
  running app in the browser and reading the real event sequence:

  1. *Over-eager health probe.* The frontend probes `GET /health` with a 1.8 s
     timeout every 10 s and marks the app offline when the probe fails. Some
     backend endpoints are slow (`dashboard/overview` and `chat/routing` take a
     steady ~2 s, text-to-speech up to ~9 s). When a probe landed inside one of
     those busy windows it timed out, the app declared itself offline, and all
     connection-gated queries stopped refreshing — even though the WebSocket was
     still open and delivering events (a notification toast arrived while the
     pill said "offline").
  2. *Fragile WebSocket client.* `refreshUrl()` could close a dead socket and
     never dial again, and a stale socket's `onclose` could schedule a reconnect
     that killed the newer, healthy connection (reconnect churn). Neither was
     the direct cause of the flicker, but both could strand the app "offline"
     with a live server.

## Solution

### New feature: Smart Triggers

- `backend/edith/automation/triggers.py` — `TriggerManager`:
  - conditions: `battery_below` (optionally only when unplugged),
    `battery_above`, `disk_free_below`, `ram_usage_above`;
  - actions: `notify`, `run_routine`, `run_mode`, `command` — all routed through
    the existing safety tiers, so destructive actions still ask for approval;
  - strict validation (percent 0–100, required fields per action type, duplicate
    names rejected), per-trigger cooldown so a lingering condition cannot spam,
    JSON persistence in `data/triggers.json` (atomic write via temp file),
    a pure `evaluate()` function that is unit-testable without a machine, and a
    polling loop (30 s) started/stopped from the server lifespan.
- `backend/edith/api/v1/automation.py` — REST surface:
  `GET/POST /api/v1/automation/triggers`, `GET .../triggers/metrics` (live
  battery/disk/RAM snapshot), `PATCH/DELETE .../triggers/{id}`,
  `POST .../triggers/{id}/test` (fires the action now, ignoring cooldown).
- `backend/tests/test_triggers.py` — 23 new tests (evaluator, CRUD, validation,
  cooldown, firing loop, REST API). Backend suite: **131 passed**.
- `frontend/src/components/builders/TriggersPanel.tsx` — "Live machine state"
  card, a WHEN/DO builder form with chips, enable switch, "Test now" and delete
  per trigger, fire-count/last-fired info.
- Wired in: `Triggers` tab in `frontend/src/screens/BuilderScreen.tsx`,
  `'triggers'` added to `BuilderSubTab` in `frontend/src/types/index.ts`,
  typed API client + types (`triggersApi`) in `frontend/src/api/life.ts`.

### Hardening: connection status

- `frontend/src/api/ws.ts` — rewritten client:
  every handler is bound to its socket instance so a stale socket can never
  fire "disconnected" or kill a newer connection; `connect()` cancels pending
  reconnect timers; `refreshUrl()` reconnects when the socket is not OPEN
  instead of leaving it dead; a watchdog pings every 20 s and force-reconnects
  after 50 s of silence (catches half-open TCP connections that never fire
  `onclose`).
- `frontend/src/App.tsx` — `probeBackend` now uses a consensus rule: a single
  failed health probe no longer flips the app offline while the WebSocket is
  still open and ticking.
- `frontend/src/api/config.ts` — health-probe timeout raised 1800 ms → 3500 ms
  so brief backend busy windows are not misread as outages.

### Verification

- Backend: `pytest backend/tests -q -W error::DeprecationWarning` → 131 passed.
- Frontend: `npx tsc --noEmit` clean, `npx jest` 4 passed, web bundle rebuilt
  with `npx expo export --platform web`.
- Full browser end-to-end on the served web app: created a trigger, pressed
  "Test now" (in-app toast **and** Windows toast notification arrived over the
  WebSocket), toggled it off/on (switch updated live, state persisted), deleted
  it (card removed, empty state shown). Connection pill stayed connected for
  60+ s of continuous polling; zero console errors. Test server stopped
  afterwards; `data/triggers.json` left as an empty list.

### Follow-up noted (not done here)

`GET /api/v1/dashboard/overview` and `GET /api/v1/chat/routing` consistently
take ~2 s on this machine (and `voice/synthesize` up to ~9 s). The frontend fix
makes the UI honest around them, but speeding those endpoints up (likely
synchronous psutil/DB work on the event loop) is worthwhile next.

All changes are left unstaged for review, per the usual workflow.
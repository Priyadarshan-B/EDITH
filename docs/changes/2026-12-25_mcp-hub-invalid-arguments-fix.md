# MCP Hub "Invalid arguments" fix and full server recovery

## When

2026-12-25 (evening), right after the Smart Triggers and connection-hardening work.
The report was that the Calendar MCP and the Gmail MCP returned "invalid arguments"
errors, and tool calls in general were unreliable.

## Why

Two MCP servers (Gmail, Google Calendar) were failing outright, and other tools were
being called with wrong arguments. The error messages shown in the UI were useless
("unhandled errors in a TaskGroup"), which hid the real causes. The goal was to get
every enabled MCP server connected, make tool calls reliable, and show clear,
actionable errors when something is genuinely wrong.

## How it happened

Four separate problems were found:

1. **Tool parameter info was thrown away (the root cause of "invalid arguments").**
   `backend/edith/mcp/manager.py` read each tool's parameter schema from an attribute
   named `inputSchema`. The installed MCP Python SDK names that attribute
   `input_schema` instead, so every discovered tool was stored with an *empty* schema.
   The chat MCP router hands the tool list (including schemas) to the LLM so it can
   build correct arguments — with empty schemas the LLM guessed argument names, and
   the servers rejected the guesses with "Invalid arguments". The MCP Hub's
   per-tool test buttons were equally blind because the schemas were empty.

2. **Two broken npx package caches.**
   Under `E:\DevTools\.npm-cache\_npx`, one cache (the Gmail server package) was
   missing the `uuid` module, so Gmail crashed at startup with
   `Cannot find module 'uuid'`. Another cache was orphaned and half-installed,
   missing `ajv`, which produced `Cannot find module 'ajv'` errors. Fixed by
   deleting both caches and letting npx reinstall the packages cleanly.

3. **Handshake timeout too short for a cold install.**
   After deleting the caches, the first Gmail discovery had to reinstall `googleapis`
   and its dependency tree, which takes longer than the 30-second discovery timeout.
   Gmail therefore showed "Timed out during MCP handshake" even though it would have
   connected seconds later.

4. **Errors were reported as raw wrapper text.**
   Any crash inside a server subprocess surfaced as
   "unhandled errors in a TaskGroup (1 sub-exception)", hiding the real message
   (such as the module errors above).

## Solution

All code changes are in `backend/edith/mcp/manager.py`, with tests in
`backend/tests/test_mcp_manager.py`:

- **Schema fix** — new `_tool_to_dict()` helper reads the parameter schema from
  `input_schema`, falling back to `inputSchema`, so every tool is published with its
  real parameters.
- **Argument hygiene** — new `_sanitize_arguments()` + `_coerce_value()`. Before a
  tool is called, the arguments are aligned with the discovered schema:
  - numbers/booleans sent as strings (`"20"`, `"true"`) are coerced to the right type;
  - JSON strings for array/object parameters are parsed;
  - unknown keys are dropped (schema-strict servers reject them);
  - a missing required parameter now fails with a clear message
    ("missing required argument(s): query, libraryName") instead of the server's
    opaque "Invalid arguments";
  - schema defaults fill in automatically.
- **Readable errors** — new `_describe_exception()` unwraps ExceptionGroup/TaskGroup
  wrappers and cause chains, so the MCP Hub and chat show the real failure reason.
- **Timeout** — the discovery handshake limit was raised from 30s to 60s so a cold
  npx install cannot fail spuriously.
- **Machine fix** — the two broken npx caches were purged; npx reinstalled the Gmail
  and Calendar packages cleanly.

No frontend code changed in this phase.

## Verification

- Backend suite: **140 passed** (9 new tests cover the schema mapper, argument
  coercion, unknown-key dropping, missing-required detection, and error unwrapping).
- Frontend gates re-run and green: `tsc --noEmit` clean, jest 4/4.
- Live check: all **9 enabled servers connected** (edith-core-mcp,
  sequential-thinking, knowledge-memory, duckduckgo-search, context7-docs, sqlite-db,
  gmail, google-calendar, github) with **79 tools** discovered and real schemas.
- Read-only sweep of representative tools on every server through the API;
  string-typed numbers (`"perPage": "3"`) now pass validation. Destructive tools
  (send_email, delete_*, etc.) were deliberately not invoked.
- Desktop web UI (MCP Hub tab): clicking `list_tables` runs the tool and shows the
  real table list; clicking `resolve-library-id` (which has required arguments) now
  shows the friendly missing-arguments message instead of "invalid arguments".

## Remaining (needs the user — not code bugs)

> **Update (same evening):** all three items below were resolved — the user
> completed both Google sign-ins, enabled the Calendar API, and replaced the
> GitHub token. Gmail, Google Calendar and GitHub tools were all verified live
> afterwards (real email fetched, real calendar listed, real GitHub search
> returned). Only the transient DuckDuckGo rate limit remained.

- **GitHub**: the personal access token in `.env` was expired/revoked — GitHub's API
  answers "Bad credentials" (401). A new token must be issued and set as
  `GITHUB_PERSONAL_ACCESS_TOKEN`.
- **Gmail**: the saved refresh token is no longer accepted by Google. A re-auth
  browser window was opened (`npx @gongrzhe/server-gmail-autoauth-mcp auth`,
  callback on localhost:3000); after signing in once, the token is stored in
  `~/.gmail-mcp` and the server works.
- **Google Calendar**: was never authenticated (no token file existed). An auth
  window was opened as well (`npx @cocal/google-calendar-mcp auth`, callback on
  localhost:3500); after signing in, the calendar tools work.
- **DuckDuckGo**: intermittently answers "DDG detected an anomaly" (their rate limit
  for this machine/IP). Transient; no code change needed.
- The disabled servers (whatsapp, notion, postgres-db, playwright-browser,
  filesystem-projects) stay off until their env placeholders are filled in.
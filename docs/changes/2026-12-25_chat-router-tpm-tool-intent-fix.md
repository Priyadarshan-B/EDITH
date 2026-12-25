# EDITH could not read mail — chat router token blowup + `tool_intent` NameError + log encoding fixes

## When

2026-12-25 (night), while the user was testing voice + chat with the newly
connected Gmail MCP server. The user asked EDITH to read email and got back
"I'm afraid I can't read or pull messages from your email account", followed by
a run of provider errors in the backend log.

## Why

Three separate defects combined so that asking EDITH to read email always
failed, and every assistant reply failed to record its learning pattern:

1. **MCP router prompt exceeded the model's token limit.** The router
   (the component that decides *which* MCP tool to call) embedded the entire
   tool catalog as raw JSON. Since the MCP schema fix, all 79 tools carry
   their full input schemas, so the router prompt grew to ~8,400 tokens.
   Groq's on-demand free tier allows 8,000 tokens per minute → every router
   request was rejected with HTTP 413, every fallback model failed the same
   way, and the router gave up ("No LLM provider is currently available").
   With no router decision, the Gmail tool was never called and the assistant
   answered from general knowledge — claiming it could not read email.
2. **`NameError: name 'tool_intent' is not defined`** in the chat stream
   handler — a dangling variable left over from a refactor. The assistant's
   reply itself was fine, but persisting the response into the learning
   patterns crashed (and the error message misleadingly blamed SQLite).
3. **Log records with Unicode were dropped.** Email subjects containing
   non-breaking spaces / narrow no-break spaces (U+2011, U+202F) made loguru
   throw `UnicodeEncodeError` against the Windows cp1252 console, producing
   `--- End of logging error ---` tracebacks and losing the log lines.

## How it happened

- Defect 1 was introduced gradually: the router always embedded `json.dumps(catalog)`,
  but before the schema fix the catalog had no schemas (small). The schema fix
  (`_tool_to_dict`) made the catalog correct — and 10x larger — which only
  surfaced once free-tier Groq limits were hit in real use.
- Defect 2: an earlier refactor renamed/removed the `tool_intent` local
  variable but left two references in `backend/edith/api/v1/chat.py`
  (learning-pattern recording block). Any chat turn that reached that block
  raised `NameError`.
- Defect 3: the loguru sinks were added without an encoding; Windows consoles
  and `open()` default to the legacy code page, so any non-cp1252 character in
  a log message (very common once email content flows through the chat) broke
  the sink.

## Solution

- **`backend/edith/core/orchestrator.py`**
  - New `NativeOrchestrator._compact_catalog()`: renders the MCP catalog as
    one compact line per tool — `server.tool(param:type, ...) [req: ...]:
    short description` (descriptions truncated to 70 chars, max 8 params
    listed). Keeps everything the router needs to pick a tool and build
    arguments, at roughly 1/5 of the tokens.
  - Router system prompt now uses the compact catalog, plus guidance to
    **prefer `call` over `ask` when a sensible default exists** (e.g.
    "check my emails" → mail search with a broad recent query instead of
    interrogating the user).
  - Recent conversation history in the router request is tail-truncated to
    600 chars per message, so long voice transcripts cannot push the router
    request over small models' limits either.
- **`backend/edith/api/v1/chat.py`**
  - Replaced the dangling `tool_intent` references with properly tracked
    `used_tool_label` / `desktop_tool_used`, set in every branch that
    executes a tool (multi-step plan, single desktop tool, MCP plan).
    Learning-pattern recording no longer raises `NameError`.
- **`backend/edith/server.py`**
  - `sys.stdout` / `sys.stderr` are reconfigured to UTF-8 with
    `errors="replace"` at startup (guarded for non-reconfigurable streams,
    e.g. pytest capture), so log records are never dropped.
  - The boot-log file sink now opens with `encoding="utf-8"`.
- **Tests**: `backend/tests/test_routing_and_automation.py` gained
  `test_compact_catalog_is_small_and_informative` and
  `test_compact_catalog_caps_parameters`.

## Verification

Live end-to-end through `POST /api/v1/chat/stream` (real Groq, real Gmail MCP):

- "search my emails from github" → router called the Gmail tool and the reply
  listed the user's **actual** GitHub emails (today's fine-grained PAT notice,
  the vite security advisory, an invitation, …).
- "check my recent emails" → called the tool directly (no back-and-forth) and
  listed the actual recent inbox.
- No `NameError`, no HTTP 413, no "No LLM provider" in the backend log;
  9/9 MCP servers connected (79 tools).
- Backend suite: 142 passed. Frontend: `tsc --noEmit` clean, jest 4/4.

## Remaining (user action)

- **Gemini fallback key is invalid.** `GEMINI_API_KEY` in `.env`
  (`AQ.Ab8...`, 53 chars) is rejected by Google with
  `API_KEY_INVALID` — real Gemini API keys start with `AIza`. Get a fresh key
  from https://aistudio.google.com/apikey and replace it. Not urgent: Groq is
  the primary provider and now works for the router; Gemini is only a fallback.
# "Mark emails as read" misrouted to the Reading habit — fixed + two-step Gmail triage workflow

## When

2026-12-25 (night), after the Gmail MCP server went live. The user tried by
voice, twice:

> "Make us mark them read, mark as read for date 23, 24 and 25th December."
> "Make the emails mark as read for 23, 24 and 25th December of emails."

Both times EDITH answered **"Logged Reading: 23 pages (today: 46/20)"** — and
the Gmail tools were never invoked.

## Why

Three defects stacked:

1. **Habit-parser hijack.** `life/parser.py` matches the Reading habit on any
   `\b(read|reading)\b`. The existing guard only blocked
   `read my/the emails|messages|...` — not "mark as read", "mark them read" or
   "mark the emails ... as read".
2. **Date number as quantity.** With no unit word, `_qty_unit` falls back to
   the first bare number in the sentence — it grabbed **23** from "23, 24 and
   25th December" and logged it as pages read. The misroute fired twice and
   auto-created a `Reading` habit in the life DB.
3. **No single-tool path for mark-as-read.** Even past the hijack, the Gmail
   MCP has no query-based modify tool: marking requires
   `search_emails` → `batch_modify_emails`, but the MCP router is one-shot
   (it picks a single tool + arguments), so it could only ask or search.

## How it happened

The life tracker runs before the MCP router in the chat pipeline and
short-circuits on a habit match. The Reading keyword list
(`read,reading,pages` — also persisted onto the auto-created habit row) made
"mark as **read**" indistinguishable from a reading log. The one-shot router
design predates the Gmail integration and cannot chain tools.

## Solution

### 1. Parser guards (`backend/edith/life/parser.py`)

- New `_EMAIL_CONTEXT_RE`: email/inbox/mail/message/notification/label/unread
  nouns, `mark ... read`, `read ... receipts`, plus the original
  clipboard/screen protections.
- Applied in **both** matching paths: the custom-habit loop (which runs first
  and would otherwise catch the auto-created Reading habit) and the built-in
  `HABIT_PATTERNS` loop (changed `return None` → `continue` so other habits
  can still match, e.g. "drank water while reading emails" still logs Water).

### 2. Email triage workflow (`backend/edith/core/orchestrator.py`)

- `_plan_email_triage()` runs inside `plan_mcp_action` before the one-shot
  router. Intent gate: `mark ... read|unread` (excluding "read later") plus
  email nouns **or** anaphora ("mark them read" after an email request).
- Flow: small focused LLM call converts the command to a Gmail search query
  (date ranges → `after:/before:` operators, today's date injected) →
  `gmail.search_emails` runs immediately → a ready-to-execute
  `batch_modify_emails` decision (`removeLabelIds: [UNREAD]` for read,
  `addLabelIds: [UNREAD]` for unread) is returned. `chat.py` executes and
  summarizes it like any MCP call — **no chat.py changes needed**.
- Empty search result → the search decision is returned so the user sees the
  (empty) result summary instead of silence.
- `_extract_gmail_message_ids()` parses the search output defensively
  (dict/list/malformed/None safe, capped at 200 ids).

### 3. Data cleanup

Removed the two bogus `life_habit_logs` (23 pages each, 21:16/21:17, created
by the misroute) and the auto-created `Reading` habit row from `data/edith.db`.

### 4. Tests (`backend/tests/`)

- `test_life_assistant.py`: 6 email-operation phrases must not parse as habit
  logs (with and without the Reading habit present); legit "read 23 pages
  today" still parses; Water habit unaffected by the guard.
- `test_routing_and_automation.py`: id-extraction defensiveness, intent
  regex positive/negative cases (incl. "read later" exclusion), full workflow
  with mocked LLM + MCP (read → removeLabelIds, unread → addLabelIds, empty
  search fallback, no-gmail skip).

## Verification

- Full backend suite: **167 passed** (`-W error::DeprecationWarning`).
- Live E2E through `/api/v1/chat/stream` with the user's exact phrase: the
  triage workflow matched the real Dec 23–25 emails, marked them read via
  `batch_modify_emails`, and the reply summarized the affected messages
  (Netflix, CIBIL, LinkedIn, GitHub PAT notice, …). No "Logged Reading"
  anywhere; no habit row created.

## Known limitation (not changed)

`_qty_unit`'s bare-number fallback can still pick a date number for other
habits (e.g. "walked on 23rd December" → 23 km). Tightening it safely needs
its own design (date-vs-quantity disambiguation) and was left out of this
fix to avoid regressing legitimate quantity-less logs.
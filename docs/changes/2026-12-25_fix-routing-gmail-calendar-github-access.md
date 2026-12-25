# Fix Online/Offline Routing, Tool Punctuation, and Gmail/Calendar/GitHub Access

## When
2026-12-25 — After reviewing live chat logs (`data/edith.db` + `data/boot.log`) showing messages routed to the local 3B model (`edith:latest`) when they needed cloud/MCP access, fake hallucinated email replies, missed `"Open VS Code."`, and GitHub asking for a username/password.

## Why
Live logs (`21:55`–`22:02`) showed:
- `"Open VS Code."` failed to trigger the desktop app launcher and went to `edith:latest`, which only replied `"Opening VS Code"` without launching it.
- `"Give me today's news in Coimbatore."` fetched search results, then summarized them on the tiny local `edith:latest` model instead of Groq.
- `"Summary is unread emails in my account."`, `"Tell me about my recent emails."`, and `"how many repositories I have in my github account"` ALL routed to `edith:latest` (3B), which asked endless clarifying questions, hallucinated fake emails (`Subject of Email 1`), echoed questions back, and asked for a GitHub username/password even though Gmail, Google Calendar, and GitHub MCPs were all connected and working.
- `"Mark the emails mark as read for 23, 24 and 25th December"` previously logged `Reading: 23 pages` (already guarded in `life/parser.py`), and Gmail triage couldn't extract IDs from Gmail MCP's plain-text `ID: <hex>` output.

## How it happened
1. **Substring routing bugs (`backend/edith/providers/manager.py`)**: `_PRIVATE_OR_DESKTOP` used raw substring matching (`"file"` matched `"profile"`, `"ram"` matched `"diagram"`, `"open "`/`"start "`/`"command"` inside raw tool outputs forced offline mode), ran before `_ONLINE_HINTS`, and had no hints for Gmail, email, calendar, meeting, or GitHub.
2. **No routing override for MCP router/summaries**: `plan_mcp_action`, `_plan_email_triage`, and `chat.py`'s MCP summary call passed raw tool output / catalogs into `generate_with_fallback` / `stream_routed`, which re-classified the prompt as offline and ran on 3B `edith:latest`.
3. **Trailing punctuation broke tool matching (`backend/edith/core/orchestrator.py`)**: Groq Whisper adds `.` / `?` / `!` to transcripts (e.g., `"Open VS Code."`), causing regexes ending in `$` to miss.
4. **Gmail MCP output format mismatch**: `_extract_gmail_message_ids()` only parsed JSON, while `@gongrzhe/server-gmail-autoauth-mcp` returns plain text blocks starting with `ID: <hex>`.
5. **Oversized MCP catalog & missing GitHub account tool**: Sending all 79 tools (~3.2k tokens) confused the router, and the GitHub MCP server has no `get_me` / `list_my_repos` tool, so it couldn't answer `"how many repositories I have"`.
6. **Stale pending state**: Ignoring an earlier email clarification question and switching to GitHub kept the stale Gmail `pending_mcp_action` attached.
7. **Invalid Gemini fallback key**: Live check showed `GEMINI_API_KEY` in `.env` returns HTTP 400 (`API key not valid`); Groq (`GROQ_API_KEY`) is valid and working.

## Solution
- **`backend/edith/providers/manager.py`**:
  - Switched `_PRIVATE_OR_DESKTOP`, `_ONLINE_HINTS`, and `_HEAVY_HINTS` to word-boundary regexes.
  - Added Gmail/email/calendar/meeting/GitHub keywords to `_ONLINE_HINTS_RE` and evaluated it before desktop keywords.
  - Added `prefer: Optional[str] = None` (`"online"` / `"offline"`) to `plan_route()`, `stream_routed()`, `generate_stream_with_fallback()`, and `generate_with_fallback()`.
- **`backend/edith/core/orchestrator.py`**:
  - Stripped trailing `.!?` punctuation in `detect_tool_intent()` so `"Open VS Code."` launches VS Code reliably.
  - Updated `_extract_gmail_message_ids()` to parse both JSON and plain-text `ID: <hex>` output.
  - Added `_filter_catalog_for_prompt()` to pass only the relevant domain's MCP server(s) to the router (~400–900 tokens instead of ~3.2k).
  - Passed `prefer="online"` in `plan_mcp_action()` and `_plan_email_triage()`, added current local date/time + timezone and strong read-only defaults (`gmail.search_emails` / `google-calendar.list-events`) so the router calls tools immediately instead of asking unnecessary questions.
  - Added live `_detect_access_question()` reply (lists connected MCP servers honestly) and `_fetch_github_account_summary()` for personal GitHub repo count/list queries using the configured GitHub token.
  - Cleared stale `pending_mcp_action` when the user switches to another domain (e.g. Gmail → GitHub).
- **`backend/edith/api/v1/chat.py`**:
  - Added `prefer="online"` on MCP result summarization.
  - Handled `mcp_act == "direct_reply"` with an `EDITH MCP` route event.
  - Added an explicit anti-hallucination rule to the system prompt forbidding invented emails/events/repo counts or asking for usernames/passwords of connected accounts.
- **Tests**: Added `backend/tests/test_routing_and_mcp_fixes.py`.

## Changed Files
- `backend/edith/providers/manager.py`
- `backend/edith/core/orchestrator.py`
- `backend/edith/api/v1/chat.py`
- `backend/tests/test_routing_and_mcp_fixes.py`
- `docs/changes/2026-12-25_fix-routing-gmail-calendar-github-access.md`

# Show Date and Time on Every Chat Message and Response

## When
2026-12-25 — After updating the chat UI and asking for date and time on every chat message and reply.

## Why
Chat bubbles only showed the sender (`YOU` / `EDITH`), model badge, and speaker button — there was no visible date or time to tell when a message or reply was sent.

## How it happened
Every `ChatMessage` already stored a `timestamp` (from `Date.now()` for live messages and `new Date(m.created_at).getTime()` for loaded history), but `ChatAgentsScreen.tsx` never rendered it.

## Solution
- Added a `formatMessageDateTime(ts)` helper in `frontend/src/screens/ChatAgentsScreen.tsx` that formats timestamps consistently on both Android and Web (e.g., `25 Dec 2026 · 9:44 PM`).
- Rendered the formatted date and time in a subtle footer inside every user and assistant chat bubble (`msgTimestamp`, right-aligned on user bubbles and left-aligned on assistant bubbles).

## Changed Files
- `frontend/src/screens/ChatAgentsScreen.tsx`
- `docs/changes/2026-12-25_chat-message-timestamps.md`

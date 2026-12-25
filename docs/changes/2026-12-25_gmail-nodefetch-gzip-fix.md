# Gmail/Google MCP "Premature close" fix (node-fetch + Node keep-alive defect)

## When

2026-12-25 (night), during the MCP Hub repair session — right after the Calendar
OAuth tokens were created and the Gmail re-authentication was started.

## Why

The Gmail MCP server failed every Google call with:

```
Error: Invalid response body while trying to fetch
https://gmail.googleapis.com/...: Premature close
```

and the interactive Gmail re-authentication died at the exact same place (the
authorization-code exchange), even though the Google consent screen completed.
Until this is fixed, Gmail can neither obtain nor refresh tokens, so no Gmail
tool can work. The same defect would break Google Calendar token refreshes.

## How it happened

Diagnosis was done with a client-by-client matrix on this machine, same network
path, against both `oauth2.googleapis.com` and `gmail.googleapis.com`:

| Client | Result |
|---|---|
| PowerShell / WinHTTP (curl.exe) | OK |
| Python urllib | OK |
| Node global fetch (undici) | OK |
| Node raw `https` module (even gzip) | OK |
| **node-fetch v2 (used by gaxios → googleapis/google-auth-library)** | **fails** |

The first clue was misleading: node-fetch succeeded against the token endpoint
when `Accept-Encoding: identity` was forced, so gzip truncation looked like the
cause. Deeper testing disproved that — node-fetch failed against
`gmail.googleapis.com` **even with identity encoding**, while the raw `https`
module completed the very same response fine.

The decisive experiment isolated the real culprit:

| node-fetch agent | Result vs gmail.googleapis.com |
|---|---|
| default (Node ≥19 global agent, `keepAlive: true`) | fails — `ERR_STREAM_PREMATURE_CLOSE` |
| `new https.Agent({ keepAlive: true })` | fails — 100% of the time |
| `new https.Agent({ keepAlive: false })` | **succeeds** |

Node 19+ enabled keep-alive on the global HTTP agent. node-fetch v2 — which
`gaxios` (and therefore `googleapis` / `google-auth-library`, i.e. every Google
MCP server) uses — does not cope with reused connections on this machine's
network path (Windows + a local TLS-inspecting middlebox): the response stream
is cut off mid-body. curl, Python and undici manage keep-alive correctly, which
is why only the gaxios-based Google servers broke while the rest of the hub
worked.

Separately, the stored Gmail refresh token had expired (Nov 26, 2026 — the OAuth
app is in "Testing" mode, so refresh tokens carry an expiry), which is why a
fresh consent was required regardless.

## Solution

- **New preload**: `backend/edith/mcp/mcp_node_network_fixes.cjs` — a Node
  `--require` preload that wraps `http.request`/`https.request` and applies two
  fixes for gaxios-based servers:
  1. forces a dedicated **keep-alive-disabled agent** on any request that does
     not bring its own agent (the actual fix);
  2. rewrites any `accept-encoding` header to `identity` so responses are never
     gzip-compressed (secondary hardening against the observed gzip truncation).
- **Config wiring**: `config/mcp_servers.json` — the `gmail` and
  `google-calendar` entries set `"NODE_OPTIONS": "${EDITH_MCP_NODE_OPTIONS}"`.
- **`.env`**: added
  `EDITH_MCP_NODE_OPTIONS=--require=E:/Projects_Personal/EDITH/backend/edith/mcp/mcp_node_network_fixes.cjs`
  (machine-specific absolute path, consistent with the other path entries there).
- **Re-auth**: the Gmail auth flow was re-run with the preload active; the token
  exchange completed and the fresh token is stored in `~/.gmail-mcp`.

## Verification

- Standalone node-fetch repro: default agent fails without the preload,
  succeeds with it (`gmail.googleapis.com` → full 830-byte response).
- Gmail + Google Calendar MCP servers start with the preload in their env.
- Backend suite green (`test_mcp_manager.py`: 13 passed).
- Calendar: token file created and recognized ("Valid tokens found for account:
  normal"); remaining blocker is external — the **Google Calendar API must be
  enabled** for project `731291928334` in the Google Cloud Console (one click;
  the user was given the direct link). The Gmail API is already enabled.

## Remaining (user action)

1. Enable the Google Calendar API:
   https://console.cloud.google.com/apis/library/calendar-json.googleapis.com?project=731291928334
2. Replace the expired GitHub personal access token in `.env`
   (`GITHUB_PERSONAL_ACCESS_TOKEN`) — GitHub answers 401 "Bad credentials".

## Update (same evening — both resolved and verified)

- The user enabled the Google Calendar API. Verified live: `list-calendars`
  returns the account's calendar (owner access, Asia/Kolkata) and `list-events`
  returns a valid (empty) result for today.
- The user replaced `GITHUB_PERSONAL_ACCESS_TOKEN` with a fresh token and the
  backend was restarted to pick it up. Verified live: `search_repositories`
  returns real GitHub search results.
- All 9 enabled MCP servers connected with 79 tools.
# Wake-Word Auto-Listening, Dashboard Token Telemetry, DB Training Logs & MCP Fixes

- **When**: 2026-12-25 — After launching EDITH on Android (`RZCX715N0DE`), four improvements were requested: auto-listening for the wake word on app open, today's token usage details on the Dashboard, storing training logs in SQLite and clearing JSON files after training, and checking/fixing enabled MCP servers.
- **Why**:
  1. Wake-word standby did not start automatically when the app opened on Android (and `voice_worker` wasn't running on PC).
  2. The Dashboard did not show today's token count, average tokens per message, or local-vs-cloud routing split.
  3. `human_logs.json` and `command_patterns.json` grew to hundreds of lines without moving trained records into SQLite or clearing after training.
  4. `sqlite-db` and `gmail` MCP servers failed to start due to corrupt `npx` cache directories (`Cannot find module 'ajv'` / `'uuid'`), and `google-calendar` had no OAuth token yet.
- **How it happened**: Wake-word logic lived only inside manual mic handling in `ChatAgentsScreen.tsx`, `ContinuousLearner` wrote only to JSON files, and `npx` had partial packages cached under `E:\DevTools\.npm-cache\_npx`.
- **Solution**:
  1. **Wake-word auto-listening**: Added `manualMicActive` coordination in `frontend/src/stores/voiceStore.ts` and `frontend/src/screens/ChatAgentsScreen.tsx`, and added a global Android wake-word standby loop in `frontend/src/App.tsx` using `ensureMicPermission()` + `startPhoneListening('device')` + `startsWithWakePhrase()`.
  2. **Dashboard token telemetry**: Added `tokens_today`, `messages_today`, `tokens_local`, `tokens_cloud`, `local_messages`, `cloud_messages`, and `avg_tokens_per_msg` to `backend/edith/api/v1/dashboard.py`, `frontend/src/types/index.ts`, and `frontend/src/screens/DashboardScreen.tsx`.
  3. **DB-backed training logs**: Added `TrainingLog` (`training_logs` table) in `backend/edith/memory/models.py` and updated `backend/edith/memory/learner.py` to migrate legacy JSON entries, store new logs/patterns in SQLite, mark them `trained = 1` on cycle completion, and clear `human_logs.json`, `command_patterns.json`, and `personal_dataset.jsonl`.
  4. **MCP repair**: Cleared corrupt `npx` caches for `@gongrzhe/server-gmail-autoauth-mcp`, and replaced the native-addon Node `mcp-server-sqlite-npx` with a built-in Python stdlib SQLite MCP server (`backend/edith/mcp/sqlite_mcp_server.py`) in `config/mcp_servers.json`.

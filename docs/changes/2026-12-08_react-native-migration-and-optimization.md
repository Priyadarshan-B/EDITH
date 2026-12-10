# React Native Desktop & Mobile Migration + Full-Stack Query Optimization

## 1. When
December 8, 2026 — Major platform upgrade converting EDITH's frontend from Vite/React Web + Tauri + Capacitor into a unified React Native CLI application (`react-native-windows`, Android, and iOS), paired with full-stack query and database optimizations.

## 2. Why
- The previous UI used separate web, Tauri desktop, and Capacitor wrappers, lacked a unified real-time agent observability dashboard, and relied on uncached plain `fetch` calls.
- The backend SQLite database had no WAL tuning, missed composite indexes on high-traffic tables, ran synchronous `sqlite3` calls in the database explorer, and had an N+1 query when listing conversations.
- A unified React Native codebase with the Obsidian & Electric Teal/Cyan dashboard theme, Reanimated + SVG animations, TanStack Query caching, and optimized backend queries delivers responsive industrial-grade performance on both Windows Desktop and Mobile.

## 3. How it happened
- During architectural review, all existing endpoints, stores, and native features (Voice Worker, Virtual Mouse, Security Modals, Workspaces, MCP Hub, SQLite Explorer, Semantic Memory) were mapped into a 4-section React Native layout (`Dashboard`, `Chat & Agents`, `Builder`, `Consumption`) plus a live `RightInspectorPanel` (`Usage`, `Reasoning Trace`, `Memory Snapshot`).
- Because React Native does not have a browser DOM for MediaPipe JS `<video>`/`<canvas>`, Virtual Mouse camera tracking was moved into the Python backend while adding relative touch trackpad events for mobile control, and SSE streaming was implemented with `XMLHttpRequest` incremental progress parsing for cross-platform Hermes compatibility.

## 4. Solution
### Backend Optimizations (`backend/edith/`)
- **`backend/edith/memory/database.py`**: Enabled SQLite `WAL` mode, `PRAGMA synchronous=NORMAL`, 64MB page cache (`cache_size=-64000`), `temp_store=MEMORY`, 256MB `mmap_size`, `foreign_keys=ON`, `busy_timeout=5000`, and automatic startup index creation.
- **`backend/edith/memory/models.py`**: Added composite indexes across `Conversation`, `Task`, `Reminder`, `UserFact`, `SecurityAuditLog`, and `SystemLog`.
- **`backend/edith/api/v1/chat.py`**: Replaced the N+1 conversation message count loop with a single `LEFT OUTER JOIN` + `GROUP BY` `COUNT` query, added pagination offsets, and emitted live `REASONING_TRACE` events.
- **`backend/edith/api/v1/database.py`**: Offloaded SQLite table explorer queries to worker threads via `asyncio.to_thread` with `PRAGMA query_only=ON`.
- **`backend/edith/core/trace_hub.py` & `backend/edith/api/v1/dashboard.py`**: Added an in-memory bounded reasoning trace ring buffer and a single-roundtrip aggregated `/api/v1/dashboard/overview` endpoint.
- **`backend/edith/vision/virtual_mouse.py`**: Added `move_delta` for mobile remote trackpad control and an optional Python OpenCV/MediaPipe camera tracker worker.
- **`backend/edith/server.py` & `backend/edith/core/boot_log.py`**: Added `GZipMiddleware`, mounted `dashboard_router`, and exported `is_voice_ready()`.

### React Native Frontend (`frontend/`) & Cleanup
- Removed `src-tauri/` and replaced the legacy Vite/Capacitor `frontend/` with React Native `0.76.6` + `react-native-windows@0.76.12` + Android/iOS targets.
- Implemented the Obsidian & Electric Teal/Cyan theme (`src/theme/`), Reanimated + SVG visual components (`ParticleOrb`, `SegmentedMeter`, `RadialGauge`, `SteppedUsageChart`, `LiveWaveform`), TanStack Query + hydrated KV cache (`src/api/`, `src/storage/`), FlashList virtualized lists, and all 4 screens + `RightInspectorPanel` + `ServerConnectionModal` + `ActionConfirmationModal`.
- Updated `run_edith.ps1`, `README.md`, and `backend/tests/test_server_and_system.py`.

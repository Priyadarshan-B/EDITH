# Fix No Module Named voice_worker in Backend Transcribe Endpoint

## 1. When
December 9, 2026 — When testing `POST /api/v1/voice/transcribe` via `backend/run_backend.py`.

## 2. Why
Running `backend/run_backend.py` only added `backend/` to `sys.path` (not the project root), so `from voice_worker.stt import ...` inside `backend/edith/api/v1/voice.py` threw `No module named 'voice_worker'` (HTTP 500) during uvicorn execution.

## 3. How it happened
`uvicorn` reloader child processes spawned from `backend/run_backend.py` did not have the repository root (`c:\Projects\EDITH`) on `sys.path`.

## 4. Solution
- Updated `backend/run_backend.py` to include both the repository root and `backend/` in `sys.path`.
- Added `_ensure_project_root_on_path()` in `backend/edith/api/v1/voice.py` before importing `voice_worker` so `/api/v1/voice/transcribe` always resolves `voice_worker` even inside uvicorn reloader workers.
- Added `test_voice_transcribe_endpoint_import_and_wav_handling` in `backend/tests/test_server_and_system.py`.

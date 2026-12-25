# Ollama Auto-Start, Groq Whisper STT (Dynamic Switching), and Instant Device TTS

## When
2026-12-25 — After reporting that saying "open VS Code" on mobile routed to the cloud model, that voice STT/TTS felt slow, and sharing a Metro "Unable to load script" red screen on the phone.

## Why
1. **Local routing**: Simple PC commands like "open VS Code" were meant to stay local, but when Ollama wasn't running the router fell back to Groq/Gemini cloud models, and direct desktop tools didn't report a local route badge to the UI.
2. **Slow Speech-to-Text (STT)**: Every voice clip ran `faster-whisper` `small.en` on CPU.
3. **Slow Text-to-Speech (TTS)**: Every reply waited on the backend to download and buffer an Edge-TTS MP3 before playback started.
4. **Dynamic flexibility**: You asked to use Groq Whisper now while being able to switch STT/TTS engines and local models later just like chat models.
5. **Phone red screen**: React Native showed `Unable to load script` on the debug build when the app had loaded before Metro/USB forwarding was ready; force-stopping and relaunching after verifying `adb reverse` cleared it immediately.

## How it happened
- `OllamaProvider.is_available()` returned `False` because the Ollama daemon wasn't started automatically on backend launch, so `local_engine` stayed `false` and routing fell back to cloud.
- `chat.py` emitted a `route` event for `direct_reply` (life tracker/modes), but skipped emitting an `offline_local` `route` event for 1-step and multi-step desktop tool executions.
- `voice.py` always used local `faster-whisper` (`small.en` in `config/default_config.yaml`) and had no Groq Whisper path or TTS phrase cache.
- `voiceBridge.ts` always streamed Edge-TTS MP3 audio instead of using the already-available instant on-device TTS (`EdithVoice.speakText` / browser `speechSynthesis`).

## Solution
- **Ollama auto-start & local route badge**:
  - Added `find_ollama_executable()` and `ensure_ollama_running()` in `backend/edith/providers/ollama.py` (starts `ollama serve` silently in the background if stopped, sets `OLLAMA_MODELS=E:\DevTools\Ollama\models` if unset and present, and waits up to `25s` for cold-start readiness so it doesn't log a false timeout while MCP servers boot).
  - Wired `_boot_local_engine()` into FastAPI lifespan in `backend/edith/server.py` before `model_manager.auto_select_local_model()`.
  - Emitted `offline_local` / `local tool` `route` events in both single-step and multi-step tool branches in `backend/edith/api/v1/chat.py`.
- **Dynamic Groq Whisper STT + Local Fallback + Cached Neural TTS**:
  - Updated `config/default_config.yaml` default `stt.model_size` from `small.en` to `base.en` (already cached locally).
  - Updated `backend/edith/api/v1/voice.py` to persist and expose `stt_provider` (`auto` | `groq` | `local`, default `auto`), `local_stt_model` (`tiny.en` | `base.en` | `small.en`, default `base.en`), and `tts_engine` (`device` | `neural`, default `device`) in `data/voice_settings.json`, `GET /api/v1/voice/packs`, and `POST /api/v1/voice/settings`.
  - Added `_transcribe_groq_whisper_sync()` using Groq `whisper-large-v3-turbo` with automatic fallback to local `faster-whisper` if `stt_provider == "local"`, no API key is set, or Groq errors.
  - Added a 40-entry in-memory LRU cache in `_synthesize_edge_mp3()` for short phrases (<= 180 chars) when Neural TTS is selected.
- **Instant On-Device TTS Default + UI Toggles**:
  - Updated `frontend/src/types/index.ts`, `frontend/src/api/client.ts`, `frontend/src/stores/voiceStore.ts`, `frontend/src/utils/voiceBridge.ts`, `frontend/src/App.tsx`, and `frontend/src/screens/ChatAgentsScreen.tsx`.
  - Default `ttsEngine` is now `'device'` (instant on-device speech on Android & Web).
  - Added compact selector chips in the voice settings bar of `ChatAgentsScreen.tsx` to switch `TTS: Fast Device` / `TTS: Neural`, `STT: Auto (Groq)` / `STT: Local`, and local model size (`tiny.en` / `base.en` / `small.en`).
- **Tests**:
  - Added `backend/tests/test_voice_and_ollama.py`.

## Changed Files
- `backend/edith/providers/ollama.py`
- `backend/edith/server.py`
- `backend/edith/api/v1/chat.py`
- `backend/edith/api/v1/voice.py`
- `config/default_config.yaml`
- `frontend/src/types/index.ts`
- `frontend/src/api/client.ts`
- `frontend/src/stores/voiceStore.ts`
- `frontend/src/utils/voiceBridge.ts`
- `frontend/src/App.tsx`
- `frontend/src/screens/ChatAgentsScreen.tsx`
- `backend/tests/test_voice_and_ollama.py`
- `docs/changes/2026-12-25_ollama-autostart-groq-stt-and-fast-tts.md`

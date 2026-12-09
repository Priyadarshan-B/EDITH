# Full Mobile/Desktop Feature Parity, Whisper STT Upgrade & Startup Greeting

## 1. When
December 9, 2026 — Comprehensive rework after physical phone testing.

## 2. Why
- Top bar showed lowercase `edith` instead of `EDITH`.
- Android device STT misrecognized `"Hey EDITH"` as `"Hey Idiot"`.
- Mobile screens needed full parity with Desktop (Tasks, Projects/Git/Tree, DB pagination/row inspection, interactive buttons) without clipping or overlapping on small screens, plus an automatic startup greeting & daily briefing speech on open.

## 3. How it happened
- Android `SpeechRecognizer` had no custom vocabulary biasing and lacked a Whisper server transcription path.
- Desktop `voice_worker` listened for `SET_WAKE_WORD_ENABLED` and `SYNTHESIZE_AND_PLAY`, while mobile WS messages used different event names.

## 4. Solution
- **STT Upgrade (`voice_worker/stt.py`, `voice_worker/config.py`, `config/default_config.yaml`, `backend/edith/api/v1/voice.py`, `EdithVoiceModule.kt`, `voiceBridge.ts`)**: Upgraded Whisper STT to `small.en` with EDITH `initial_prompt` + `hotwords`, added `POST /api/v1/voice/transcribe` WAV transcription, built native Android 16kHz PCM WAV recording with auto-silence VAD, and added `normalizeEdithTranscript` (`"Hey idiot"` → `"Hey EDITH"`).
- **UI & Full Feature Parity (`TopNavBar.tsx`, `DashboardScreen.tsx`, `BuilderScreen.tsx`, `ConsumptionScreen.tsx`, `ChatAgentsScreen.tsx`, `RightInspectorPanel.tsx`)**: Updated header to `EDITH`, added Dashboard quick access for Tasks/Projects/DB + interactive Detail modals + functional Pause/Resume/Subsystem controls, Git Status & Directory Tree inspection in Projects, Task priorities & Daily Briefing, DB sorting/pagination/row inspector modal, and per-message TTS playback.
- **Startup Greeting (`App.tsx`)**: Added automatic Daily Briefing greeting message + spoken TTS greeting on app startup and aligned WebSocket commands (`SET_WAKE_WORD_ENABLED`, `SYNTHESIZE_AND_PLAY`).

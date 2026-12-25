# Silent Continuous Wake-Word Mic & Global Mic On/Off Toggle

- **When**: 2026-12-25 — Replacing Android `SpeechRecognizer` cycling (which played system start/stop chime sounds) with silent continuous `AudioRecord` listening and a global Mic On/Off toggle.
- **Why**:
  1. Android's `SpeechRecognizer` emits audible start/stop chimes every time it restarts in a loop.
  2. A global Mic On/Off button was needed across every screen, remembering user choice across restarts.
  3. Background/non-speech sounds needed to be filtered out, triggering only on `"Hey EDITH"` / `"Hey Bulbasaur"` or within a 10s follow-up window after EDITH replies.
- **How it happened**: The previous Android wake-word standby called `startPhoneListening('device')` in a timer loop, repeatedly tearing down and restarting `SpeechRecognizer`.
- **Solution**:
  1. Added `startContinuousWakeListening` / `stopContinuousWakeListening` in `frontend/android/app/src/main/java/com/edith/voice/EdithVoiceModule.kt` using a single silent `AudioRecord` stream with an adaptive ambient noise floor (`max(14.0, ambientFloor * 1.9)`), a ~380ms pre-roll buffer, minimum speech duration gate (`>= 420ms`), automatic pause during TTS playback, and Whisper STT transcription (`onWakeTranscript`).
  2. Exposed `startContinuousWakeListening` / `stopContinuousWakeListening` in `frontend/src/utils/voiceBridge.ts` and persisted `wakeWordEnabled` in `frontend/src/stores/voiceStore.ts`.
  3. Added the global **Mic ON / OFF** pill button in `frontend/src/components/layout/TopNavBar.tsx` (visible on every screen).
  4. Wired the continuous listener + wake-phrase gate + 10-second follow-up window in `frontend/src/App.tsx`.

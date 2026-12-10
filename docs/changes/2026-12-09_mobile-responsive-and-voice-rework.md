# Mobile Responsive Rework, Native Voice Pipeline & Auto-Discovery

## 1. When
December 9, 2026 — Following initial physical Android phone testing.

## 2. Why
- On narrow phone screens, the 4 horizontal top tabs in `TopNavBar` were squeezed next to the right-side action buttons, making tabs hard to see or tap, and `SafeAreaView` from `react-native` did not respect Android status bar / gesture bar insets.
- Physical USB phones defaulted to `10.0.2.2:18425` (emulator-only IP), causing `Network error during chat stream`.
- Voice input (STT) and spoken output (TTS) were not wired to native mobile audio APIs or dual chat/spoken backend responses.

## 3. How it happened
- The initial React Native navigation bar used a single horizontal desktop layout for all screen widths.
- Mobile voice controls only toggled PC `voice_worker` flags over WebSocket without phone microphone recognition or native audio playback.

## 4. Solution
### Backend (`backend/edith/`)
- **`backend/edith/api/v1/chat.py`**: Included `spoken_text` in the `done` SSE event so every response delivers both full markdown chat text and clean spoken text.
- **`backend/edith/api/v1/voice.py`**: Added `GET /api/v1/voice/synthesize` alongside `POST /api/v1/voice/synthesize` so native Android `MediaPlayer` can stream Edge-TTS audio directly.

### Native Android Voice & Responsive UI (`frontend/`)
- **`frontend/android/app/src/main/java/com/edith/voice/EdithVoiceModule.kt` & `EdithVoicePackage.kt`**: Built a native Android `SpeechRecognizer` (STT with partial results and RMS audio levels) + `MediaPlayer` (Edge-TTS MP3 playback with automatic `TextToSpeech` fallback) module registered in `MainApplication.kt`.
- **`frontend/src/utils/voiceBridge.ts`**: Cross-platform voice bridge for Push-to-Talk, Hands-Free mode, and Edge-TTS playback.
- **`frontend/src/components/layout/BottomTabBar.tsx` & `TopNavBar.tsx`**: Added a dedicated safe-area Bottom Tab Bar on phones (`Dashboard`, `Chat`, `Builder`, `Console`) and kept horizontal top tabs on Desktop/Tablet.
- **`frontend/src/screens/ChatAgentsScreen.tsx` & `frontend/src/App.tsx`**: Added `SafeAreaView` from `react-native-safe-area-context`, `KeyboardAvoidingView`, Push-to-Talk Mic, Hands-Free Voice Mode, Voice Pack selector, and `autoProbeApiBase()` in `frontend/src/api/config.ts`.
- **`run_edith.ps1`**: Added automatic `adb reverse tcp:18425 tcp:18425` and `adb reverse tcp:8081 tcp:8081` when a USB Android device is connected.

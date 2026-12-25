# EDITH App Icon, Native Notifications, and Voice Task Polish/Confirm/Update

- **When**: 2026-12-25 — Adding a custom EDITH app icon, native Android/Web short notification system, and grammar-corrected voice task creation with confirmation plus voice/manual editing.
- **Why**:
  1. The app used the default React Native launcher icon instead of an EDITH-branded icon.
  2. Task timers, reminders, and alerts only showed in-app toasts without native OS notifications.
  3. Voice-added tasks needed automatic spelling/grammar polishing, a short confirmation step before saving, and easy updates via both voice and manual UI edits.
- **How it happened**: Launcher icons were never customized, `Notification` events only updated `useNotifyStore`, and `life/assistant.py` saved voice tasks directly without spelling/grammar cleanup or a confirmation step.
- **Solution**:
  1. **App Icon**: Generated a Midnight Violet neural-orb icon (`frontend/assets/icon.png`, `frontend/assets/favicon.png`, and all 10 Android `mipmap-*/ic_launcher*.png` icons) and wired it into `frontend/app.json`.
  2. **Native Notifications**: Added `POST_NOTIFICATIONS` / `VIBRATE` permissions in `AndroidManifest.xml`, created `EdithNotifyModule.kt` (registered in `EdithVoicePackage.kt`) with `edith_alerts` and `edith_updates` channels, added `frontend/src/utils/nativeNotify.ts` (Android + Web fallback, short 48/120-char limits), and wired it into `frontend/src/App.tsx`.
  3. **Voice Task Polish, Confirmation & Voice/Manual Update**:
     - Created `backend/edith/life/task_polish.py` (`polish_task_title`) to strip voice fillers, collapse duplicate words, and correct common spelling/grammar mistakes.
     - Updated `backend/edith/life/assistant.py` to polish titles, ask for confirmation before saving when `source="voice"` (allowing voice edits before confirming), and support voice updates (`update/rename last task to ...`, `set priority of ... to ...`, rescheduling).
     - Added `update_task` in `backend/edith/life/services.py` and `PATCH /api/v1/life/tasks/{task_id}` in `backend/edith/api/v1/life.py`.
     - Added `source` (`'chat' | 'voice'`) propagation through `chat.py`, `client.ts`, `App.tsx`, and `ChatAgentsScreen.tsx`.
     - Added inline **Edit** (pencil button, title & priority editor) in `frontend/src/screens/LifeScreen.tsx` and `lifeApi.updateTask` in `frontend/src/api/life.ts`.
     - Added `test_voice_task_polish_confirm_and_update` in `backend/tests/test_life_assistant.py`.

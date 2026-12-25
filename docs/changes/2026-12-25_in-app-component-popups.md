# Replace Native Popups With In-App Component Popups

- **When**: 2026-12-25 — Switching permission rationales and active-app alerts from native popups to in-app Midnight Violet component popups.
- **Why**: Native Android `PermissionsAndroid` rationale dialogs and foreground heads-up notifications appeared as OS popups instead of matching EDITH's UI components.
- **How it happened**: `nativeNotify.ts` and `voiceBridge.ts` passed `{title, message, ...}` rationale objects to `PermissionsAndroid.request`, and `showNativeNotification` fired even when `AppState.currentState === 'active'`.
- **Solution**:
  1. Created `frontend/src/components/modals/PermissionPromptModal.tsx` (themed Midnight Violet `GlassCard` modal).
  2. Removed native rationale objects from `PermissionsAndroid.request` in `frontend/src/utils/nativeNotify.ts` and `frontend/src/utils/voiceBridge.ts`.
  3. Updated `showNativeNotification` in `frontend/src/utils/nativeNotify.ts` to skip OS popups while the app is active (letting `NotificationToasts` render the in-app component popup) and deliver native shade alerts only when backgrounded.
  4. Wired `PermissionPromptModal` into `frontend/src/App.tsx` (persisted via `edith_notif_prompted`).

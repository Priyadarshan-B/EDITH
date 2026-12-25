# Cross-Platform Support, Multi-Step Automation, and Test/Lint Fixes

- **When**: 2026-12-25 — Full-project analysis, testing, cross-platform compatibility, and automation upgrade.
- **Why**:
  1. Several backend modules (`virtual_mouse.py`, `system_control.py`, `modes.py`, `workspace/manager.py`, `desktop/focus.py`) relied on Windows-only APIs (`ctypes.windll`, `os.startfile`, `win32gui`) and there was no macOS/Linux launcher (`run_edith.sh`).
  2. `orchestrator.detect_tool_intent` only executed single-step commands, so compound instructions like `"mute volume and open vs code"` or `"check pc status, then take a screenshot"` fell back to plain chat instead of executing sequentially.
  3. Frontend `npm test` had a stale theme assertion (`#080B0F` vs Midnight Violet `#08080E`), `npm run lint` scanned compiled `frontend/dist/` bundles, and `useResponsiveLayout` lacked `Platform.OS === 'macos'`.
- **How it happened**: As the project evolved (`Midnight Violet` tokens, `expo export` `dist/` output, and Windows-first automation modules), cross-platform fallbacks, multi-step planning, and test/lint configs had not been updated together.
- **Solution**:
  1. **Cross-platform backend & launcher**:
     - Created `backend/edith/core/platform_utils.py` (`open_native`, `open_app_command`) and reused it in `backend/edith/automation/modes.py` and `backend/edith/workspace/manager.py`.
     - Added `CrossPlatformMouseDriver` (`pyautogui` fallback) in `backend/edith/vision/virtual_mouse.py`.
     - Added macOS (`osascript` / `pmset`) and Linux (`pactl` / `loginctl` / `xdg-screensaver`) support in `backend/edith/tools/system_control.py` and `backend/edith/desktop/focus.py`.
     - Created `run_edith.sh` for macOS & Linux (`--desktop`, `--android`, `--ios`, `--metro-only`, `--no-reload`).
  2. **Multi-step autonomous execution**:
     - Added `NativeOrchestrator.detect_tool_plan()` in `backend/edith/core/orchestrator.py` and sequential multi-step execution with live `status` and `trace_hub` updates in `backend/edith/api/v1/chat.py`.
     - Added unit tests in `backend/tests/test_routing_and_automation.py`.
  3. **Frontend fixes**:
     - Updated `frontend/__tests__/App.test.tsx` to match Midnight Violet tokens (`#08080E`, `#8B7BFF`, `#B8AEFF`).
     - Added `frontend/.eslintignore` to exclude `dist/`, `android/`, `ios/`, `windows/`, `.expo/`, `node_modules/`.
     - Added `Platform.OS === 'macos'` to `frontend/src/theme/styles.ts` and updated quick prompts in `frontend/src/screens/ChatAgentsScreen.tsx`.

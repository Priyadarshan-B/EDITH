# Fix Virtual Mouse Driver, MediaPipe Tasks Tracker & Mobile UI Overlap

## 1. When
December 9, 2026 — Following screenshot review of Builder/MCP Hub and Virtual Mouse testing.

## 2. Why
- In the mobile Builder/Consumption screens, horizontal sub-tab bars clipped off-screen and closed `<Modal>` components needed conditional mounting to prevent collapsed Android dialog overlap artifacts.
- `Win32MouseDriver.move_delta()` threw an `AttributeError` (`self._sensitivity` missing), `virtual_mouse.py` used the removed `mp.solutions.hands` API instead of MediaPipe `1.2.3` `HandLandmarker` (`models/vision/hand_landmarker.task`), and the parent `ScrollView` intercepted vertical trackpad drags in `VirtualMousePad.tsx`.

## 3. How it happened
- `mediapipe==1.2.3` removed legacy `mp.solutions`, so camera tracking silently exited.
- `VirtualMousePad` relied exclusively on WebSocket delivery and shared touch events with `BuilderScreen`'s parent `ScrollView`.

## 4. Solution
- **`backend/edith/vision/virtual_mouse.py`**: Fixed `Win32MouseDriver.move_delta()` sensitivity parameter and rewrote the camera worker to use `mediapipe.tasks.python.vision.HandLandmarker` with `models/vision/hand_landmarker.task`.
- **`frontend/src/components/builders/VirtualMousePad.tsx`, `ws.ts`, `BuilderScreen.tsx`**: Locked parent `ScrollView` scrolling while dragging on the trackpad, added tap-to-click, double-click, sensitivity chips, and REST fallback (`api.sendVirtualMouseEvent`) when WS isn't open.
- **`BuilderScreen.tsx`, `ConsumptionScreen.tsx`, `App.tsx`**: Converted sub-tabs to equal-width 4-tab bars, wrapped MCP tool chips cleanly, and mounted `<Modal>` dialogs only when open.
- **`backend/tests/test_server_and_system.py`**: Added `test_virtual_mouse_move_delta_and_status`.

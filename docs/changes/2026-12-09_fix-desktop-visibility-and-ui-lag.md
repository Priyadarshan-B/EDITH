# Fix Desktop Card Visibility, Layout Split, Error Rate, and Mobile/Desktop UI Lag

## 1. When
December 9, 2026 — After launching the unified React Native + Expo Web desktop app (`http://localhost:1420`) and running on Android mobile devices.

## 2. Why
Four visual and performance bugs made the Desktop UI broken and caused noticeable frame drops on both Mobile and Desktop:
1. **Blank left/center dashboard pane on Desktop**: Cards inside the main workspace were invisible on Expo Web even though their headers rendered cleanly.
2. **Stretched right rail & bright white scrollbar**: The Right Inspector Panel stretched to roughly 50% of the window width on Desktop instead of staying at its 320px rail width, and a default white browser scrollbar appeared down the middle.
3. **Invalid `ERRORS 157.1%` telemetry**: The right rail occasionally showed an error percentage over 100%.
4. **Heavy UI lag across screens**: Continuous JavaScript animation loops, 3 simultaneous Lottie orbs on the Dashboard, and top-level store subscriptions to live microphone `audioLevel` forced full-tree re-renders on every audio frame.

## 3. How It Happened
- **`GlassCard` stuck at `opacity: 0` on Web**: `GlassCard` used `MotiView` with `from={{ opacity: 0, translateY: 8 }}` and `animate={{ opacity: 1, translateY: 0 }}`. Under `react-native-web` + Reanimated's JS fallback, those entrance animations could remain stuck at `opacity: 0`, hiding every card on screen.
- **Unconstrained `ScrollView` in a row layout**: `RightInspectorPanel` passed `{ width: panelWidth }` directly on a `<ScrollView>` inside a horizontal `flexDirection: 'row'` container. In `react-native-web`, a `ScrollView` defaults to `flexGrow: 1`, causing it to claim half the horizontal space. No dark CSS `color-scheme` or scrollbar styling existed in `webPolyfills.ts`.
- **Error rate denominator mismatch**: `backend/edith/api/v1/dashboard.py` computed `error_rate` by dividing `failed_actions + error_logs_count` by `msg_count + total_actions`. Whenever logged `ERROR`/`CRITICAL` entries exceeded `msg_count + total_actions`, the ratio exceeded 100%.
- **Over-subscribed `audioLevel` & animation overload**:
  - `App.tsx`, `DashboardScreen.tsx`, and `ChatAgentsScreen.tsx` called `useVoiceStore()` without selectors, re-rendering the entire app and screen trees whenever `AUDIO_LEVEL` WebSocket frames arrived.
  - `LiveWaveform`, `StatusBadge`, `SegmentedMeter`, and `ParticleOrb` spawned dozens of `MotiView` timers (`loop: true`), while `DashboardScreen` ran 3 simultaneous `LottieView` instances and `RadialGauge` / `SteppedUsageChart` animated charts inside lists.

## 4. Solution
- **Immediate visibility & 60fps UI primitives**:
  - Updated `frontend/src/components/ui/GlassCard.tsx` to render a standard `View` so cards display immediately at full opacity on both Mobile and Web.
  - Replaced `MotiView` loops with lightweight `React Native` `Animated` drivers (`useNativeDriver: Platform.OS !== 'web'`) or pure `View` styling in `frontend/src/components/ui/StatusBadge.tsx`, `frontend/src/components/ui/SegmentedMeter.tsx`, `frontend/src/components/ui/LiveWaveform.tsx`, and `frontend/src/components/ui/ParticleOrb.tsx`.
  - Set `isAnimated={false}` on `RadialGauge` (`frontend/src/components/ui/RadialGauge.tsx`) and `SteppedUsageChart` (`frontend/src/components/ui/SteppedUsageChart.tsx`) for instant list/chart rendering.
- **Leaf-level audio reactivity & WebSocket throttling**:
  - Isolated `audioLevel` subscriptions inside `LiveWaveform` and `ParticleOrb` behind an opt-in `reactiveAudio` prop.
  - Converted `frontend/src/App.tsx`, `frontend/src/screens/DashboardScreen.tsx`, and `frontend/src/screens/ChatAgentsScreen.tsx` to granular Zustand selectors (`useVoiceStore(s => ...)`, `useSystemStore(s => ...)`), throttled `AUDIO_LEVEL` updates in `App.tsx` to at most once every 100ms, and replaced the two secondary subsystem `ParticleOrb` instances on the Dashboard with crisp `Mic` and `Plug` glass medallions.
- **Fixed Desktop 75/25 split & dark scrollbars**:
  - Wrapped `RightInspectorPanel` (`frontend/src/components/layout/RightInspectorPanel.tsx`) inside a `<View style={[styles.container, { width: panelWidth, flexGrow: 0, flexShrink: 0 }]}>`, set `panelWidth={320}` and `minWidth: 0` on `mainPane` in `frontend/src/App.tsx`, and added dark `#080B0F` background, `color-scheme: dark`, and dark teal custom scrollbars in `frontend/src/utils/webPolyfills.ts`.
- **Bounded dashboard error percentage**:
  - Included `error_logs_count` in `total_ops` and clamped `error_rate` to `100.0` in `backend/edith/api/v1/dashboard.py`.

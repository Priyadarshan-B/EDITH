# Fix Reanimated _WORKLET ReferenceError on Expo Web Desktop

## 1. When
December 9, 2026 — During Expo Web Desktop startup (`http://localhost:1420`).

## 2. Why
Launching the Expo Web Desktop bundle threw `Uncaught ReferenceError: _WORKLET is not defined` inside `react-native-reanimated/lib/module/animation/util.js`, `StatusBadge.tsx`, and `SegmentedMeter.tsx`.

## 3. How it happened
`react-native-reanimated` checks `_WORKLET || SHOULD_BE_USE_WEB` at runtime when running on Web (`react-native-web`), and `globalThis._WORKLET` was undefined before Reanimated initialized.

## 4. Solution
- Added `frontend/src/utils/webPolyfills.ts` defining `globalThis._WORKLET = false` and imported it as the first ES module in `frontend/index.js` so it executes before Reanimated and Moti evaluate (preventing ES `import` hoisting from bypassing it).
- Migrated `StatusBadge.tsx` and `SegmentedMeter.tsx` from raw `useSharedValue`/`useAnimatedStyle` worklets to `moti` (`MotiView`).

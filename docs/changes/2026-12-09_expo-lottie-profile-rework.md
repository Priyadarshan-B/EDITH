# Profile Card, Topbar Cleanup, Lottie/Moti/Gifted-Charts & Expo Desktop Support

## 1. When
December 9, 2026 — UI component upgrade and Expo Desktop/Web unification.

## 2. Why
- Clicking the profile avatar in the topbar had no interactive profile card, and the 3rd icon from the right (`PanelRight` inspector button) cluttered the mobile topbar.
- Hand-drawn SVG animations (`ParticleOrb`, `SteppedUsageChart`, `RadialGauge`, `LiveWaveform`) needed to be replaced with dedicated external React Native libraries (`lottie-react-native`, `moti`, `react-native-gifted-charts`, `expo-linear-gradient`).
- Desktop execution needed Expo Web support so the exact same React Native UI & functionality run directly on Windows Desktop without requiring Visual Studio C++ compilation.

## 3. How it happened
- Replaced custom SVG rendering in the orb, gauges, stepped chart, and waveform with external libraries and added Expo SDK 52 (`expo`, `react-native-web`, `expo-linear-gradient`) alongside the existing Android native project.

## 4. Solution
- **`frontend/src/components/modals/ProfileCardModal.tsx` & `TopNavBar.tsx`**: Removed the 3rd right-side icon (`PanelRight`), made the profile icon clickable with a live status indicator, and added `ProfileCardModal` with operator details, hardware/model status, TTS toggle, Live Inspector trigger, and Server Pairing trigger.
- **`frontend/src/components/ui/` & `src/assets/neural-orb.json`**: Replaced SVG `ParticleOrb` with `LottieView` (`lottie-react-native` / `@lottiefiles/dotlottie-react`) + `MotiView`; replaced SVG `SteppedUsageChart` and `RadialGauge` with `react-native-gifted-charts` (`LineChart` & `PieChart`); updated `LiveWaveform` and `GlassCard` to `moti`.
- **`frontend/app.json`, `index.js`, `metro.config.js`, `package.json`, `voiceBridge.ts`, `run_edith.ps1`**: Configured Expo Web Desktop (`.\run_edith.ps1 -Desktop` / `npm run web`) and Web Speech / Audio playback so the exact same React Native UI and voice features run on Desktop and Mobile.

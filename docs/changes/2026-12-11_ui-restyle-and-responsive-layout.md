# UI Restyle: One Colour Palette, Responsive on Phone, Tablet and Desktop

## 1. When
December 11, 2026. The request was to restyle the whole UI, make it work on mobile and desktop, and remove overlaps, colour mismatches and overlays.

## 2. Why
- Many screens used their own hard-coded colours, so cards, badges and charts did not match.
- On a phone some rows were too wide (sideways scrolling), the quick-action strip was cut off, and the chat drawer had no backdrop.
- On Android the bottom tab bar sat on top of the keyboard and squeezed the chat, and the active tab pill showed square corners.
- The greeting said "Good morning" at 2 AM.

## 3. How it happened
The app grew screen by screen without shared design tokens or a size check. Android (New Architecture) drops rounded corners when a background colour appears on a view later, which is what happened to the active tab pill.

## 4. Solution
- **One palette** in `frontend/src/theme/tokens.ts`: deep navy backgrounds, teal for local/offline, sky blue for online/cloud, emerald, amber and red for states, plus `textOnAccent`, `borderStrong` and a `loadColor(percent)` helper (teal, then amber at 80%, then red at 92%). Hard-coded colours were replaced across the bottom bar, top bar, inspector, profile modal, cards, orb, badges, charts, Chat and Dashboard.
- **Navigation** (`src/navigation.ts`): one list of sections (Dashboard, Chat, Automate, System), shared by the top bar (desktop) and the bottom tab bar (phone).
- **Top bar:** shows the engine status pill (Auto routing / Offline / Online / Server offline) and a clear "New chat" button.
- **Chat:** markdown replies (`components/ui/MarkdownText.tsx`), a route badge on each reply, a full-width mode switch on phones, a backdrop behind the mobile drawer, and accessibility labels on the mic, send and stop buttons.
- **Dashboard:** quick actions now wrap instead of being cut off, and row spacing was fixed.
- **Bottom tab bar:** hides while the keyboard is open (Android/iOS), and the active pill keeps its rounded corners (fixed radius plus an always-present background).
- **Automate sub-tabs** stack icon over label on phones, and the content is centred with a max width on large screens.
- **Greeting:** before 5 AM, both the app and the backend say "Burning the midnight oil, Boss" (`App.tsx`, `backend/edith/api/v1/productivity.py`).
- **Checked:** headless Edge at 390×844 (phone), 820×1180 (tablet) and 1440×900 (desktop) on all four sections showed no sideways overflow, overlapping controls or off-screen buttons. Also checked by screenshots on the real Samsung S24. `tsc --noEmit` is clean.
- **Files changed:** `frontend/src/theme/tokens.ts`, `frontend/src/navigation.ts`, `frontend/src/components/layout/{BottomTabBar,TopNavBar,RightInspectorPanel}.tsx`, `frontend/src/components/ui/{GlassCard,ParticleOrb,StatusBadge,SteppedUsageChart,MarkdownText,EnginesCard}.tsx`, `frontend/src/components/modals/ProfileCardModal.tsx`, `frontend/src/screens/{ChatAgentsScreen,DashboardScreen,ConsumptionScreen,BuilderScreen}.tsx`, `frontend/src/App.tsx`, `backend/edith/api/v1/productivity.py`.

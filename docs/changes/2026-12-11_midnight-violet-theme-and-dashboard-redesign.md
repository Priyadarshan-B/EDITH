# Midnight Violet Theme and Dashboard Redesign

## 1. When
December 11, 2026, as part of the upgrade request.

## 2. Why
The request said to "remove all green-tinted colors" and to give the app a modern, premium dark look. It also asked for a dashboard that shows your real day: money, habits, tasks, goals and PC health.

## 3. How it happened
The old palette was built on teal, lime and green, which were used everywhere: buttons, charts, the animated orb, and the switches on the web. The dashboard only showed AI-core numbers, and some of those were made up.

## 4. Solution

### New palette: "Midnight Violet"
- **Colours** (`frontend/src/theme/tokens.ts`):
  - Violet (#8B7BFF) is the main colour.
  - Lavender is the soft accent.
  - Rose shows "online".
  - Azure shows "success".
  - Amber and red are used for warnings and errors.
  - Backgrounds are near-black ink.
- **Charts:** a new `ChartPalette` for charts.

### Green removed everywhere
- The usage chart: `frontend/src/components/ui/SteppedUsageChart.tsx`.
- Web helpers: `frontend/src/utils/webPolyfills.ts`.
- The animated orb: `frontend/assets/neural-orb.json`, 6 colours changed.
- The switches, which showed a default teal on the web. They now use the theme colours (`frontend/src/components/ui/Kit.tsx`).

### New dashboard
- **Layout** (`frontend/src/screens/DashboardScreen.tsx`): a greeting and the date, then a new **Life overview** (`frontend/src/components/dashboard/LifeOverview.tsx`):
  - six tiles: spent today, this week, habits, productive time, tasks, inbox;
  - a 7- or 30-day spending chart with budget lines;
  - today's habits;
  - tasks and reminders;
  - goals;
  - today's timeline;
  - compact PC health.
- **The old AI section** is now called "AI core & agents" and shows only real measurements.

### New screens and tabs
- Life.
- Automate → Modes and Desktop.
- System → Settings.

The sub-tab bars scroll on phones instead of cutting off text.

### Tests
- **TypeScript check** (`npx tsc --noEmit`): clean.
- **Layout probe** at 1440×1000 and 390×844 (phone size) on Dashboard, Life, Modes, Desktop, Settings and Chat: no overlaps, no sideways scrolling, no clipped text.
- **Final screenshots** taken after removing all test data, so the empty states were checked as well.

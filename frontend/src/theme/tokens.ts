/**
 * EDITH design tokens: "Midnight Violet" — deep ink surfaces with a violet brand accent.
 * There are no green tints anywhere in the palette.
 *
 * The key names are kept from the first theme so every screen picks the new colours up,
 * but their roles are:
 *  - teal   : BRAND violet — primary actions, active/selected state, "offline / local" engine
 *  - cyan   : lavender — AI activity and live data
 *  - sky    : rose — "online / cloud" engine
 *  - lime   : azure — success / healthy / completed
 *  - amber  : warning / waiting for confirmation
 *  - red    : error / destructive
 */

export const Colors = {
  // Surfaces (darkest -> lightest), slightly blue-violet ink
  bgBase: '#08080E',
  bgElevated: '#0D0D16',
  bgCard: '#12121D',
  bgCardHover: '#191927',
  bgInput: '#0B0B13',
  bgOverlay: 'rgba(5, 5, 10, 0.80)',

  // Borders & dividers
  borderSubtle: '#1F1F30',
  borderStrong: '#2C2B42',
  borderActive: 'rgba(139, 123, 255, 0.50)',
  borderGlow: 'rgba(184, 174, 255, 0.50)',
  borderDanger: 'rgba(248, 113, 113, 0.45)',

  // Brand & semantic accents
  teal: '#8B7BFF',
  tealGlow: 'rgba(139, 123, 255, 0.16)',
  cyan: '#B8AEFF',
  cyanDim: 'rgba(184, 174, 255, 0.13)',
  sky: '#F38BB8',
  skyDim: 'rgba(243, 139, 184, 0.14)',
  lime: '#5AA9FF',
  limeGlow: 'rgba(90, 169, 255, 0.16)',
  amber: '#FBBF24',
  amberDim: 'rgba(251, 191, 36, 0.14)',
  red: '#F87171',
  redDim: 'rgba(248, 113, 113, 0.14)',

  // Typography
  textPrimary: '#ECEBFA',
  textSecondary: '#A3A1BE',
  textMuted: '#74728F',
  textDim: '#4D4B66',
  textOnAccent: '#0B0820',
} as const;

/** Distinct, non-green colours for chart series (categories, habits...). */
export const ChartPalette = [
  '#8B7BFF', // violet
  '#F38BB8', // rose
  '#5AA9FF', // azure
  '#FBBF24', // amber
  '#C084FC', // orchid
  '#FB923C', // tangerine
  '#93A4FF', // periwinkle
  '#F87171', // coral
] as const;

export const Spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
} as const;

export const Radii = {
  sm: 6,
  md: 10,
  lg: 14,
  xl: 18,
  full: 999,
} as const;

export const Layout = {
  topBarHeight: 56,
  sidebarWidth: 260,
  inspectorWidth: 320,
  /** Content never stretches wider than this on huge monitors. */
  maxContentWidth: 1280,
  /** Minimum touch target (Material / Apple HIG). */
  touch: 40,
} as const;

export const Typography = {
  monoFamily: 'monospace',
  h1: {fontSize: 22, fontWeight: '700' as const, letterSpacing: -0.3, color: Colors.textPrimary},
  h2: {fontSize: 16, fontWeight: '600' as const, letterSpacing: -0.2, color: Colors.textPrimary},
  h3: {fontSize: 13, fontWeight: '600' as const, letterSpacing: 0.2, color: Colors.textPrimary},
  kpiLarge: {fontSize: 34, fontWeight: '300' as const, letterSpacing: -1, color: Colors.cyan},
  kpiNeutral: {fontSize: 34, fontWeight: '300' as const, letterSpacing: -1, color: Colors.textPrimary},
  label: {fontSize: 10, fontWeight: '700' as const, letterSpacing: 0.9, color: Colors.textMuted},
  body: {fontSize: 13, fontWeight: '400' as const, lineHeight: 19, color: Colors.textSecondary},
  caption: {fontSize: 11, fontWeight: '400' as const, color: Colors.textMuted},
} as const;

/** Semantic colour for a utilisation percentage: calm violet, amber when high, red when critical. */
export function loadColor(percent: number): string {
  if (percent >= 92) return Colors.red;
  if (percent >= 80) return Colors.amber;
  return Colors.teal;
}

/**
 * Design Tokens locked to the Obsidian & Electric Teal/Cyan UI specification.
 */

export const Colors = {
  // Core Backgrounds
  bgBase: '#080B0F',
  bgElevated: '#0C1117',
  bgCard: '#10161E',
  bgCardHover: '#151D28',
  bgInput: '#0A0E14',
  bgOverlay: 'rgba(6, 9, 13, 0.86)',

  // Borders & Dividers
  borderSubtle: '#1B2531',
  borderActive: 'rgba(45, 212, 191, 0.42)',
  borderGlow: 'rgba(0, 240, 255, 0.55)',
  borderDanger: 'rgba(239, 68, 68, 0.45)',

  // Brand & Accents
  teal: '#2DD4BF',
  cyan: '#00F0FF',
  cyanDim: 'rgba(0, 240, 255, 0.14)',
  tealGlow: 'rgba(45, 212, 191, 0.16)',
  lime: '#BEF264',
  limeGlow: 'rgba(190, 242, 100, 0.22)',
  amber: '#F59E0B',
  red: '#EF4444',
  redDim: 'rgba(239, 68, 68, 0.14)',

  // Typography
  textPrimary: '#F1F5F9',
  textSecondary: '#94A3B8',
  textMuted: '#64748B',
  textDim: '#475569',
} as const;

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

export const Typography = {
  monoFamily: 'monospace',
  h1: {fontSize: 22, fontWeight: '600' as const, letterSpacing: -0.3, color: Colors.textPrimary},
  h2: {fontSize: 16, fontWeight: '600' as const, letterSpacing: -0.2, color: Colors.textPrimary},
  h3: {fontSize: 13, fontWeight: '600' as const, letterSpacing: 0.2, color: Colors.textPrimary},
  kpiLarge: {fontSize: 34, fontWeight: '300' as const, letterSpacing: -1, color: Colors.cyan},
  kpiNeutral: {fontSize: 34, fontWeight: '300' as const, letterSpacing: -1, color: Colors.textPrimary},
  label: {fontSize: 10, fontWeight: '600' as const, letterSpacing: 0.9, color: Colors.textMuted},
  body: {fontSize: 13, fontWeight: '400' as const, lineHeight: 19, color: Colors.textSecondary},
  caption: {fontSize: 11, fontWeight: '400' as const, color: Colors.textMuted},
} as const;

/**
 * Runtime Surface Theme Bridge (`surfaceTheme.ts`).
 *
 * Reads resolved CSS custom properties from `document.documentElement` so
 * canvas, xterm, CodeEditorSurface, and World overlay badges stay synchronized
 * with Obsidian (`dusk`) and Daylight (`meadow`) themes without duplicating
 * hex literals.
 */

import type { ResolvedTheme } from './theme';

export interface SurfaceThemeTokens {
  theme: ResolvedTheme;
  surfaceCanvas: string;
  surfacePanel: string;
  surfaceRaised: string;
  surfaceSunken: string;
  surfaceTerminal: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  textTerminal: string;
  borderSubtle: string;
  borderDefault: string;
  accentAmber: string;
  accentCyan: string;
  statusOk: string;
  statusWarn: string;
  statusErr: string;
  diffAddedBg: string;
  diffAddedWord: string;
  diffRemovedBg: string;
  diffRemovedWord: string;
  fontSans: string;
  fontMono: string;
  fontFigures: string;
  worldPlaqueBg: string;
  worldPlaqueFg: string;
  worldPlaqueBorder: string;
}

const DEFAULT_TOKENS: SurfaceThemeTokens = {
  theme: 'dusk',
  surfaceCanvas: '#0d101d',
  surfacePanel: '#14192b',
  surfaceRaised: '#1c233b',
  surfaceSunken: '#080a14',
  surfaceTerminal: '#080a14',
  textPrimary: '#f4efe6',
  textSecondary: '#c2bbd0',
  textMuted: '#9791aa',
  textTerminal: '#f4efe6',
  borderSubtle: 'rgba(235, 224, 200, 0.08)',
  borderDefault: 'rgba(235, 224, 200, 0.14)',
  accentAmber: '#f5a623',
  accentCyan: '#38bdf8',
  statusOk: '#34d399',
  statusWarn: '#f5a623',
  statusErr: '#fb7185',
  diffAddedBg: '#0e2219',
  diffAddedWord: 'rgba(52, 211, 153, 0.28)',
  diffRemovedBg: '#291116',
  diffRemovedWord: 'rgba(251, 113, 133, 0.30)',
  fontSans: "'Inter Variable', 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  fontMono: "'JetBrains Mono Variable', 'JetBrains Mono', ui-monospace, 'SFMono-Regular', Menlo, monospace",
  fontFigures: "'JetBrains Mono Variable', 'JetBrains Mono', ui-monospace, 'SFMono-Regular', Menlo, monospace",
  worldPlaqueBg: 'rgba(13, 16, 29, 0.92)',
  worldPlaqueFg: '#f4efe6',
  worldPlaqueBorder: 'rgba(245, 166, 35, 0.34)',
};

function readCssVar(style: CSSStyleDeclaration | null, name: string, fallback: string): string {
  if (!style) return fallback;
  const val = style.getPropertyValue(name).trim();
  return val.length > 0 ? val : fallback;
}

export function readSurfaceTokens(): SurfaceThemeTokens {
  if (typeof document === 'undefined' || typeof window === 'undefined' || typeof getComputedStyle !== 'function') {
    return DEFAULT_TOKENS;
  }
  const root = document.documentElement;
  const style = getComputedStyle(root);
  const rawTheme = root.dataset.theme;
  const theme: ResolvedTheme =
    rawTheme === 'meadow' ||
    rawTheme === 'dusk' ||
    rawTheme === 'grove' ||
    rawTheme === 'ember' ||
    rawTheme === 'iris' ||
    rawTheme === 'hornero-signal' ||
    rawTheme === 'hornero-signal-day'
      ? rawTheme
      : 'dusk';

  return {
    theme,
    surfaceCanvas: readCssVar(style, '--surface-canvas', DEFAULT_TOKENS.surfaceCanvas),
    surfacePanel: readCssVar(style, '--surface-panel', DEFAULT_TOKENS.surfacePanel),
    surfaceRaised: readCssVar(style, '--surface-raised', DEFAULT_TOKENS.surfaceRaised),
    surfaceSunken: readCssVar(style, '--surface-sunken', DEFAULT_TOKENS.surfaceSunken),
    surfaceTerminal: readCssVar(style, '--surface-terminal', DEFAULT_TOKENS.surfaceTerminal),
    textPrimary: readCssVar(style, '--text-primary', DEFAULT_TOKENS.textPrimary),
    textSecondary: readCssVar(style, '--text-secondary', DEFAULT_TOKENS.textSecondary),
    textMuted: readCssVar(style, '--text-muted', DEFAULT_TOKENS.textMuted),
    textTerminal: readCssVar(style, '--text-terminal', DEFAULT_TOKENS.textTerminal),
    borderSubtle: readCssVar(style, '--border-subtle', DEFAULT_TOKENS.borderSubtle),
    borderDefault: readCssVar(style, '--border-default', DEFAULT_TOKENS.borderDefault),
    accentAmber: readCssVar(style, '--accent-amber', DEFAULT_TOKENS.accentAmber),
    accentCyan: readCssVar(style, '--accent-cyan', DEFAULT_TOKENS.accentCyan),
    statusOk: readCssVar(style, '--status-ok-fg', DEFAULT_TOKENS.statusOk),
    statusWarn: readCssVar(style, '--status-warn-fg', DEFAULT_TOKENS.statusWarn),
    statusErr: readCssVar(style, '--status-err-fg', DEFAULT_TOKENS.statusErr),
    diffAddedBg: readCssVar(style, '--diff-added-bg', DEFAULT_TOKENS.diffAddedBg),
    diffAddedWord: readCssVar(style, '--diff-added-word', DEFAULT_TOKENS.diffAddedWord),
    diffRemovedBg: readCssVar(style, '--diff-removed-bg', DEFAULT_TOKENS.diffRemovedBg),
    diffRemovedWord: readCssVar(style, '--diff-removed-word', DEFAULT_TOKENS.diffRemovedWord),
    fontSans: readCssVar(style, '--font-sans', DEFAULT_TOKENS.fontSans),
    fontMono: readCssVar(style, '--font-mono', DEFAULT_TOKENS.fontMono),
    fontFigures: readCssVar(style, '--font-figures', DEFAULT_TOKENS.fontFigures),
    worldPlaqueBg: readCssVar(style, '--world-plaque-bg', DEFAULT_TOKENS.worldPlaqueBg),
    worldPlaqueFg: readCssVar(style, '--world-plaque-fg', DEFAULT_TOKENS.worldPlaqueFg),
    worldPlaqueBorder: readCssVar(style, '--world-plaque-border', DEFAULT_TOKENS.worldPlaqueBorder),
  };
}

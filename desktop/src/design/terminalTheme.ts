import type { ITerminalOptions } from '@xterm/xterm';
import { readSurfaceTokens } from './surfaceTheme';

/**
 * xterm takes literal colours, not CSS variables. TERMINAL_OPTIONS preserves
 * the canonical Cozy World terminal palette as a static fallback, while
 * getTerminalOptions() bridges live CSS surface tokens via surfaceTheme.ts.
 */
export const TERMINAL_OPTIONS: ITerminalOptions = {
  theme: {
    background: '#161510',
    foreground: '#e9e1cf',
    cursor: '#39ff9b',
    cursorAccent: '#161510',
    selectionBackground: 'rgba(212, 169, 75, 0.35)',
    black: '#161510',
    red: '#e07a62',
    green: '#39ff9b',
    yellow: '#d4a94b',
    blue: '#7fa8c4',
    magenta: '#b894b8',
    cyan: '#7fb8ad',
    white: '#e9e1cf',
    brightBlack: '#6a6252',
    brightRed: '#ec9a84',
    brightGreen: '#39ff9b',
    brightYellow: '#e6c070',
    brightBlue: '#9cc0d8',
    brightMagenta: '#d0add0',
    brightCyan: '#9cd0c6',
    brightWhite: '#fcf7ec',
  },
  fontFamily: "'JetBrains Mono Variable', 'JetBrains Mono', ui-monospace, 'SFMono-Regular', Menlo, monospace",
  fontSize: 13,
  lineHeight: 1.25,
  cursorBlink: false,
  allowProposedApi: true,
  scrollback: 5000,
  minimumContrastRatio: 4.5,
};

export function getTerminalOptions(): ITerminalOptions {
  const tokens = readSurfaceTokens();
  const hasCustomTerminalSurface =
    typeof document !== 'undefined' &&
    typeof getComputedStyle === 'function' &&
    getComputedStyle(document.documentElement).getPropertyValue('--surface-terminal').trim() !== '';

  if (!hasCustomTerminalSurface) {
    return TERMINAL_OPTIONS;
  }

  return {
    ...TERMINAL_OPTIONS,
    fontFamily: tokens.fontMono,
    theme: {
      ...TERMINAL_OPTIONS.theme,
      background: tokens.surfaceTerminal,
      foreground: tokens.textTerminal,
      cursor: tokens.accentAmber,
      cursorAccent: tokens.surfaceTerminal,
      selectionBackground: 'rgba(245, 158, 11, 0.28)',
      red: tokens.statusErr,
      green: tokens.statusOk,
      yellow: tokens.accentAmber,
      cyan: tokens.accentCyan,
      brightYellow: tokens.accentAmber,
      brightCyan: tokens.accentCyan,
    },
  };
}

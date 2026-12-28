import { beforeEach, describe, expect, it } from 'vitest';
import { readSurfaceTokens } from './surfaceTheme';
import {
  applyServerVisualRegisterDefault,
  clearCustomThemeOverrides,
  getChatWidth,
  getContrastMode,
  getCustomCss,
  getDensity,
  getDiffColorScheme,
  getNotificationSound,
  getVisualRegister,
  importCustomThemeJson,
  initAppearance,
  isDarkTheme,
  nextChatWidth,
  nextDensity,
  nextVisualRegister,
  parseChatWidth,
  parseContrastMode,
  parseDensityMode,
  parseDiffColorScheme,
  parseMotionPreference,
  parseNotificationSound,
  parseThemePreference,
  parseVisualRegister,
  resolveTheme,
  setChatWidth,
  setContrastMode,
  setCustomCss,
  setDensity,
  setDiffColorScheme,
  setNotificationSound,
  setThemePreference,
  setVisualRegister,
  validateAndParseCustomCss,
} from './theme';

describe('appearance preferences', () => {
  beforeEach(() => {
    window.localStorage.clear();
    delete document.documentElement.dataset.theme;
    delete document.documentElement.dataset.themePreference;
    delete document.documentElement.dataset.motion;
    delete document.documentElement.dataset.contrast;
    delete document.documentElement.dataset.diffColorScheme;
    delete document.documentElement.dataset.chatWidth;
    delete document.documentElement.dataset.density;
    delete document.documentElement.dataset.visualRegister;
    applyServerVisualRegisterDefault(null);
  });

  it('falls back to safe defaults for unknown stored values', () => {
    expect(parseThemePreference(null)).toBe('system');
    expect(parseThemePreference('neon')).toBe('system');
    expect(parseThemePreference('dusk')).toBe('dusk');
    expect(parseMotionPreference('reduced')).toBe('reduced');
    expect(parseMotionPreference('fast')).toBe('system');
    expect(parseContrastMode(null)).toBe('standard');
    expect(parseContrastMode('ultra')).toBe('standard');
    expect(parseContrastMode('high')).toBe('high');
    expect(parseDiffColorScheme(null)).toBe('default');
    expect(parseDiffColorScheme('neon')).toBe('default');
    expect(parseDiffColorScheme('blue-orange')).toBe('blue-orange');
    expect(parseChatWidth(null)).toBe('standard');
    expect(parseChatWidth('narrow')).toBe('standard');
    expect(parseChatWidth('wide')).toBe('wide');
    expect(parseChatWidth('full')).toBe('full');
    expect(parseNotificationSound(null)).toBe('off');
    expect(parseNotificationSound('loud')).toBe('off');
    expect(parseNotificationSound('on')).toBe('on');
    expect(parseVisualRegister(null)).toBe('workshop');
    expect(parseVisualRegister('unknown')).toBe('workshop');
    expect(parseVisualRegister('executive')).toBe('executive');
    expect(parseVisualRegister('minimal')).toBe('executive');
    expect(parseVisualRegister('enterprise')).toBe('executive');
  });

  it('supports Workshop and Executive visual registers with server preset defaults and local overrides', () => {
    initAppearance();
    expect(getVisualRegister()).toBe('workshop');
    expect(document.documentElement.dataset.visualRegister).toBe('workshop');

    applyServerVisualRegisterDefault('executive');
    expect(getVisualRegister()).toBe('executive');
    expect(document.documentElement.dataset.visualRegister).toBe('executive');
    expect(nextVisualRegister('executive')).toBe('workshop');

    setVisualRegister('workshop');
    expect(getVisualRegister()).toBe('workshop');
    expect(document.documentElement.dataset.visualRegister).toBe('workshop');
    // Server default does not clobber explicit local preference
    applyServerVisualRegisterDefault('executive');
    expect(getVisualRegister()).toBe('workshop');
  });

  it('resolves system from the OS scheme, defaults unset storage to twilight dusk, and honours explicit choices', () => {
    expect(resolveTheme('system', true)).toBe('dusk');
    expect(resolveTheme('system', false)).toBe('meadow');
    expect(resolveTheme('meadow', true)).toBe('meadow');

    initAppearance();
    expect(document.documentElement.dataset.theme).toBe('dusk');

    setThemePreference('system');
    expect(document.documentElement.dataset.theme).toBe('meadow');
  });

  it('persists and applies contrast, diff color scheme, chat width, and notification sound', () => {
    initAppearance();
    expect(document.documentElement.dataset.chatWidth).toBe('standard');
    expect(document.documentElement.dataset.contrast).toBeUndefined();
    expect(document.documentElement.dataset.diffColorScheme).toBeUndefined();
    expect(getNotificationSound()).toBe('off');

    setContrastMode('high');
    expect(getContrastMode()).toBe('high');
    expect(document.documentElement.dataset.contrast).toBe('high');

    setDiffColorScheme('blue-orange');
    expect(getDiffColorScheme()).toBe('blue-orange');
    expect(document.documentElement.dataset.diffColorScheme).toBe('blue-orange');

    setChatWidth('wide');
    expect(getChatWidth()).toBe('wide');
    expect(document.documentElement.dataset.chatWidth).toBe('wide');
    expect(nextChatWidth('standard')).toBe('wide');
    expect(nextChatWidth('wide')).toBe('full');
    expect(nextChatWidth('full')).toBe('standard');

    setNotificationSound('on');
    expect(getNotificationSound()).toBe('on');
    expect(window.localStorage.getItem('atk.appearance.sound')).toBe('on');

    setContrastMode('standard');
    setDiffColorScheme('default');
    expect(document.documentElement.dataset.contrast).toBeUndefined();
    expect(document.documentElement.dataset.diffColorScheme).toBeUndefined();

    expect(parseDensityMode(null)).toBe('comfortable');
    expect(parseDensityMode('compact')).toBe('compact');
    expect(getDensity()).toBe('comfortable');
    expect(nextDensity('comfortable')).toBe('compact');
    expect(nextDensity('compact')).toBe('comfortable');
    setDensity('compact');
    expect(getDensity()).toBe('compact');
    expect(document.documentElement.dataset.density).toBe('compact');
    expect(window.localStorage.getItem('atk.appearance.density')).toBe('compact');

    const surface = readSurfaceTokens();
    expect(surface.accentAmber).toBeTruthy();
    expect(surface.fontMono).toContain('JetBrains Mono');
  });

  it('supports all 5 canonical themes, legacy aliases, custom JSON import, and validated CSS tokens', () => {
    expect(parseThemePreference('daylight')).toBe('meadow');
    expect(parseThemePreference('obsidian')).toBe('dusk');
    expect(parseThemePreference('grove')).toBe('grove');
    expect(parseThemePreference('ember')).toBe('ember');
    expect(parseThemePreference('iris')).toBe('iris');
    expect(parseThemePreference('hornero-signal')).toBe('hornero-signal');
    expect(parseThemePreference('hornero-signal-day')).toBe('hornero-signal-day');
    expect(isDarkTheme('grove')).toBe(true);
    expect(isDarkTheme('ember')).toBe(true);
    expect(isDarkTheme('iris')).toBe(false);
    expect(isDarkTheme('hornero-signal')).toBe(true);
    expect(isDarkTheme('hornero-signal-day')).toBe(false);

    setThemePreference('hornero-signal');
    expect(document.documentElement.dataset.theme).toBe('hornero-signal');
    expect(readSurfaceTokens().theme).toBe('hornero-signal');

    setThemePreference('hornero-signal-day');
    expect(document.documentElement.dataset.theme).toBe('hornero-signal-day');
    expect(readSurfaceTokens().theme).toBe('hornero-signal-day');

    setThemePreference('grove');
    expect(document.documentElement.dataset.theme).toBe('grove');
    expect(readSurfaceTokens().theme).toBe('grove');

    const blockedImport = validateAndParseCustomCss('@import url("https://evil.test/x.css"); --accent-amber: red;');
    expect(blockedImport.valid).toBe(false);
    expect(blockedImport.tokens).toEqual({});

    const badProp = setCustomCss('--font-sans: Comic Sans;');
    expect(badProp.valid).toBe(false);

    const okCss = setCustomCss('--surface-canvas: #102018; --accent-amber: #22c55e;');
    expect(okCss.valid).toBe(true);
    expect(getCustomCss()).toContain('--surface-canvas');
    expect(document.documentElement.style.getPropertyValue('--surface-canvas')).toBe('#102018');
    expect(document.documentElement.style.getPropertyValue('--accent-amber')).toBe('#22c55e');

    const imported = importCustomThemeJson(
      JSON.stringify({
        name: 'Custom Sage',
        base: 'ember',
        tokens: { '--surface-panel': '#221410' },
      }),
    );
    expect(imported.valid).toBe(true);
    expect(imported.base).toBe('ember');
    expect(document.documentElement.dataset.theme).toBe('ember');
    expect(document.documentElement.style.getPropertyValue('--surface-panel')).toBe('#221410');

    clearCustomThemeOverrides();
    expect(document.documentElement.style.getPropertyValue('--surface-canvas')).toBe('');
  });
});

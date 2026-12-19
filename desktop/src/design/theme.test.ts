import { beforeEach, describe, expect, it } from 'vitest';
import { readSurfaceTokens } from './surfaceTheme';
import {
  getChatWidth,
  getContrastMode,
  getDensity,
  getDiffColorScheme,
  getNotificationSound,
  initAppearance,
  nextChatWidth,
  nextDensity,
  parseChatWidth,
  parseContrastMode,
  parseDensityMode,
  parseDiffColorScheme,
  parseMotionPreference,
  parseNotificationSound,
  parseThemePreference,
  resolveTheme,
  setChatWidth,
  setContrastMode,
  setDensity,
  setDiffColorScheme,
  setNotificationSound,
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
  });

  it('resolves system from the OS scheme and honours explicit choices', () => {
    expect(resolveTheme('system', true)).toBe('dusk');
    expect(resolveTheme('system', false)).toBe('meadow');
    expect(resolveTheme('meadow', true)).toBe('meadow');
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
});

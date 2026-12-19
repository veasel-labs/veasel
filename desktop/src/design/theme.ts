import { useSyncExternalStore } from 'react';

/**
 * Appearance preferences (renderer-local UI state).
 *
 * Theme, motion, contrast, diff palette, reading width, density, and notification
 * sound are durable per-user preferences persisted in localStorage.
 */

export type ThemePreference = 'system' | 'meadow' | 'dusk';
export type ResolvedTheme = 'meadow' | 'dusk';
export type MotionPreference = 'system' | 'reduced';
export type ContrastMode = 'standard' | 'high';
export type DiffColorScheme = 'default' | 'blue-orange';
export type ChatWidth = 'standard' | 'wide' | 'full';
export type DensityMode = 'comfortable' | 'compact';
export type NotificationSound = 'off' | 'on';

export interface Appearance {
  theme: ThemePreference;
  resolvedTheme: ResolvedTheme;
  motion: MotionPreference;
  contrast: ContrastMode;
  diffColorScheme: DiffColorScheme;
  chatWidth: ChatWidth;
  density: DensityMode;
  notificationSound: NotificationSound;
}

const THEME_KEY = 'atk.appearance.theme';
const MOTION_KEY = 'atk.appearance.motion';
const CONTRAST_KEY = 'atk.appearance.contrast';
const DIFF_COLOR_SCHEME_KEY = 'atk.appearance.diffColorScheme';
const CHAT_WIDTH_KEY = 'atk.appearance.chatWidth';
const DENSITY_KEY = 'atk.appearance.density';
const SOUND_KEY = 'atk.appearance.sound';

const CHAT_WIDTH_ORDER: readonly ChatWidth[] = ['standard', 'wide', 'full'];

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage unavailable (private mode, quota): the preference stays session-only.
  }
}

export function parseThemePreference(raw: string | null): ThemePreference {
  return raw === 'meadow' || raw === 'dusk' || raw === 'system' ? raw : 'system';
}

export function parseMotionPreference(raw: string | null): MotionPreference {
  return raw === 'reduced' ? 'reduced' : 'system';
}

export function parseContrastMode(raw: string | null): ContrastMode {
  return raw === 'high' ? 'high' : 'standard';
}

export function parseDiffColorScheme(raw: string | null): DiffColorScheme {
  return raw === 'blue-orange' ? 'blue-orange' : 'default';
}

export function parseChatWidth(raw: string | null): ChatWidth {
  return raw === 'wide' || raw === 'full' ? raw : 'standard';
}

export function parseDensityMode(raw: string | null): DensityMode {
  return raw === 'compact' ? 'compact' : 'comfortable';
}

export function parseNotificationSound(raw: string | null): NotificationSound {
  return raw === 'on' ? 'on' : 'off';
}

export function resolveTheme(preference: ThemePreference, prefersDark: boolean): ResolvedTheme {
  if (preference === 'system') return prefersDark ? 'dusk' : 'meadow';
  return preference;
}

export function nextChatWidth(current: ChatWidth): ChatWidth {
  const index = CHAT_WIDTH_ORDER.indexOf(current);
  return CHAT_WIDTH_ORDER[(index + 1) % CHAT_WIDTH_ORDER.length] ?? 'standard';
}

export function nextDensity(current: DensityMode): DensityMode {
  return current === 'compact' ? 'comfortable' : 'compact';
}

function prefersDarkQuery(): MediaQueryList | null {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null;
}

const listeners = new Set<() => void>();

function computeAppearance(): Appearance {
  const theme = parseThemePreference(readStorage(THEME_KEY));
  const motion = parseMotionPreference(readStorage(MOTION_KEY));
  const contrast = parseContrastMode(readStorage(CONTRAST_KEY));
  const diffColorScheme = parseDiffColorScheme(readStorage(DIFF_COLOR_SCHEME_KEY));
  const chatWidth = parseChatWidth(readStorage(CHAT_WIDTH_KEY));
  const density = parseDensityMode(readStorage(DENSITY_KEY));
  const notificationSound = parseNotificationSound(readStorage(SOUND_KEY));
  return {
    theme,
    motion,
    contrast,
    diffColorScheme,
    chatWidth,
    density,
    notificationSound,
    resolvedTheme: resolveTheme(theme, prefersDarkQuery()?.matches ?? false),
  };
}

let snapshot: Appearance = computeAppearance();
let visibilityWired = false;

function syncPageVisibility(): void {
  if (typeof document === 'undefined') return;
  if (document.hidden) {
    document.documentElement.dataset.pageHidden = 'true';
  } else {
    delete document.documentElement.dataset.pageHidden;
  }
}

function applyToDocument(appearance: Appearance): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.theme = appearance.resolvedTheme;
  root.dataset.themePreference = appearance.theme;
  if (appearance.motion === 'reduced') root.dataset.motion = 'reduced';
  else delete root.dataset.motion;

  if (appearance.contrast === 'high') root.dataset.contrast = 'high';
  else delete root.dataset.contrast;

  if (appearance.diffColorScheme === 'blue-orange') root.dataset.diffColorScheme = 'blue-orange';
  else delete root.dataset.diffColorScheme;

  root.dataset.chatWidth = appearance.chatWidth;
  root.dataset.density = appearance.density;
  syncPageVisibility();
}

function refresh(): void {
  snapshot = computeAppearance();
  applyToDocument(snapshot);
  for (const listener of listeners) listener();
}

/** Apply the stored appearance before first paint and follow OS changes. */
export function initAppearance(): void {
  snapshot = computeAppearance();
  applyToDocument(snapshot);
  prefersDarkQuery()?.addEventListener('change', refresh);
  if (!visibilityWired && typeof document !== 'undefined') {
    visibilityWired = true;
    document.addEventListener('visibilitychange', syncPageVisibility);
  }
}

export function setThemePreference(theme: ThemePreference): void {
  writeStorage(THEME_KEY, theme);
  refresh();
}

export function setMotionPreference(motion: MotionPreference): void {
  writeStorage(MOTION_KEY, motion);
  refresh();
}

export function getContrastMode(): ContrastMode {
  return parseContrastMode(readStorage(CONTRAST_KEY));
}

export function setContrastMode(mode: ContrastMode): void {
  writeStorage(CONTRAST_KEY, mode);
  refresh();
}

export function getDiffColorScheme(): DiffColorScheme {
  return parseDiffColorScheme(readStorage(DIFF_COLOR_SCHEME_KEY));
}

export function setDiffColorScheme(scheme: DiffColorScheme): void {
  writeStorage(DIFF_COLOR_SCHEME_KEY, scheme);
  refresh();
}

export function getChatWidth(): ChatWidth {
  return parseChatWidth(readStorage(CHAT_WIDTH_KEY));
}

export function setChatWidth(width: ChatWidth): void {
  writeStorage(CHAT_WIDTH_KEY, width);
  refresh();
}

export function getDensity(): DensityMode {
  return parseDensityMode(readStorage(DENSITY_KEY));
}

export function setDensity(density: DensityMode): void {
  writeStorage(DENSITY_KEY, density);
  refresh();
}

export function getNotificationSound(): NotificationSound {
  return parseNotificationSound(readStorage(SOUND_KEY));
}

export function setNotificationSound(sound: NotificationSound): void {
  writeStorage(SOUND_KEY, sound);
  refresh();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useAppearance(): Appearance {
  return useSyncExternalStore(subscribe, () => snapshot);
}

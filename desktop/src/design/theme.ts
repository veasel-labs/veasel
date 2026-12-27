import { useSyncExternalStore } from 'react';

/**
 * Appearance preferences (renderer-local UI state).
 *
 * Theme, motion, contrast, diff palette, reading width, density, and notification
 * sound are durable per-user preferences persisted in localStorage.
 */

export type ThemePreference =
  'system' | 'meadow' | 'dusk' | 'grove' | 'ember' | 'iris' | 'hornero-signal' | 'hornero-signal-day';
export type ResolvedTheme = 'meadow' | 'dusk' | 'grove' | 'ember' | 'iris' | 'hornero-signal' | 'hornero-signal-day';
export type MotionPreference = 'system' | 'reduced';
export type ContrastMode = 'standard' | 'high';
export type DiffColorScheme = 'default' | 'blue-orange';
export type ChatWidth = 'standard' | 'wide' | 'full';
export type DensityMode = 'comfortable' | 'compact';
export type NotificationSound = 'off' | 'on';
export type VisualRegister = 'workshop' | 'executive';

export interface VisualRegisterMeta {
  id: VisualRegister;
  label: string;
  description: string;
}

export const VISUAL_REGISTER_OPTIONS: readonly VisualRegisterMeta[] = [
  {
    id: 'workshop',
    label: 'Workshop',
    description: 'Atelier portraits, Veasel World in rail, warm editorial craft',
  },
  {
    id: 'executive',
    label: 'Executive',
    description: 'Geometric role emblems, hides World from rail (boardroom & team preset)',
  },
];

export interface ThemeMeta {
  id: ResolvedTheme;
  label: string;
  isDark: boolean;
  description: string;
}

export const THEME_OPTIONS: readonly ThemeMeta[] = [
  { id: 'meadow', label: 'Meadow (Daylight)', isDark: false, description: 'Warm vellum daylight workshop light theme' },
  {
    id: 'dusk',
    label: 'Twilight Workshop (Dusk)',
    isDark: true,
    description: 'Cozy twilight indigo workshop with lantern amber',
  },
  { id: 'grove', label: 'Grove', isDark: true, description: 'Forest moss and emerald accents' },
  { id: 'ember', label: 'Ember', isDark: true, description: 'Terracotta forge with warm amber' },
  { id: 'iris', label: 'Iris', isDark: false, description: 'Cool violet slate light palette' },
  {
    id: 'hornero-signal',
    label: 'Hornero Signal',
    isDark: true,
    description: 'Signal Night slate with Hornero Amber and phosphor cyan',
  },
  {
    id: 'hornero-signal-day',
    label: 'Hornero Signal Day',
    isDark: false,
    description: 'Signal Day paper with Hornero Amber and deep teal',
  },
];

export function isDarkTheme(theme: ResolvedTheme): boolean {
  return theme === 'dusk' || theme === 'grove' || theme === 'ember' || theme === 'hornero-signal';
}

export interface CustomCssValidationResult {
  valid: boolean;
  tokens: Record<string, string>;
  errors: string[];
}

export interface CustomThemeImportResult {
  valid: boolean;
  name?: string;
  base?: ResolvedTheme;
  appliedCount: number;
  error?: string;
}

export interface Appearance {
  theme: ThemePreference;
  resolvedTheme: ResolvedTheme;
  motion: MotionPreference;
  contrast: ContrastMode;
  diffColorScheme: DiffColorScheme;
  chatWidth: ChatWidth;
  density: DensityMode;
  notificationSound: NotificationSound;
  visualRegister: VisualRegister;
}

const THEME_KEY = 'atk.appearance.theme';
const MOTION_KEY = 'atk.appearance.motion';
const CONTRAST_KEY = 'atk.appearance.contrast';
const DIFF_COLOR_SCHEME_KEY = 'atk.appearance.diffColorScheme';
const CHAT_WIDTH_KEY = 'atk.appearance.chatWidth';
const DENSITY_KEY = 'atk.appearance.density';
const SOUND_KEY = 'atk.appearance.sound';
const VISUAL_REGISTER_KEY = 'atk.appearance.visualRegister';
const CUSTOM_CSS_KEY = 'atk.appearance.customCss';
const CUSTOM_THEME_JSON_KEY = 'atk.appearance.customThemeTokens';

let serverVisualRegisterDefault: VisualRegister | null = null;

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
  if (raw === 'daylight') return 'meadow';
  if (raw === 'obsidian') return 'dusk';
  return raw === 'meadow' ||
    raw === 'dusk' ||
    raw === 'grove' ||
    raw === 'ember' ||
    raw === 'iris' ||
    raw === 'hornero-signal' ||
    raw === 'hornero-signal-day' ||
    raw === 'system'
    ? raw
    : 'system';
}

const ALLOWED_TOKEN_NAME_RE = /^--(surface|accent)-[a-z0-9-]+$/i;
const FORBIDDEN_CSS_CONSTRUCT_RE = /(@import|@charset|@namespace|url\s*\(|expression\s*\(|javascript:|<\s*script)/i;
const SAFE_VALUE_RE = /^[#a-zA-Z0-9(),.%+\s/_-]+$/;

export function validateAndParseCustomCss(css: string): CustomCssValidationResult {
  const trimmed = css.trim();
  if (!trimmed) {
    return { valid: true, tokens: {}, errors: [] };
  }
  if (FORBIDDEN_CSS_CONSTRUCT_RE.test(trimmed)) {
    return {
      valid: false,
      tokens: {},
      errors: ['Blocked unsafe CSS construct (@import, url(), expression(), or script).'],
    };
  }
  const withoutComments = trimmed.replace(/\/\*[\s\S]*?\*\//g, '');
  let body = withoutComments;
  const rootMatch = withoutComments.match(/^:root\s*\{([\s\S]*)\}\s*$/);
  if (rootMatch) {
    body = rootMatch[1] ?? '';
  } else if (withoutComments.includes('{') || withoutComments.includes('}')) {
    return {
      valid: false,
      tokens: {},
      errors: ['Only flat --surface-* / --accent-* declarations or a single :root { ... } block are allowed.'],
    };
  }

  const tokens: Record<string, string> = {};
  const errors: string[] = [];
  for (const rawLine of body.split(';')) {
    const line = rawLine.trim();
    if (!line) continue;
    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) {
      errors.push(`Invalid declaration: "${line}"`);
      continue;
    }
    const name = line.slice(0, colonIdx).trim();
    const value = line.slice(colonIdx + 1).trim();
    if (!ALLOWED_TOKEN_NAME_RE.test(name)) {
      errors.push(`Unsupported property "${name}". Only --surface-* and --accent-* tokens are allowed.`);
      continue;
    }
    if (!value || FORBIDDEN_CSS_CONSTRUCT_RE.test(value) || !SAFE_VALUE_RE.test(value)) {
      errors.push(`Invalid token value for "${name}".`);
      continue;
    }
    tokens[name.toLowerCase()] = value;
  }

  return { valid: errors.length === 0, tokens, errors };
}

function readStoredCustomThemeTokens(): Record<string, string> {
  const raw = readStorage(CUSTOM_THEME_JSON_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v !== 'string') continue;
      const key = k.startsWith('--') ? k.toLowerCase() : `--${k.toLowerCase()}`;
      if (ALLOWED_TOKEN_NAME_RE.test(key) && !FORBIDDEN_CSS_CONSTRUCT_RE.test(v) && SAFE_VALUE_RE.test(v)) {
        out[key] = v.trim();
      }
    }
    return out;
  } catch {
    return {};
  }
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

export function parseVisualRegister(raw: string | null | undefined): VisualRegister {
  const normalized = (raw ?? '').trim().toLowerCase();
  if (normalized === 'executive' || normalized === 'minimal' || normalized === 'enterprise') {
    return 'executive';
  }
  return 'workshop';
}

export function nextVisualRegister(current: VisualRegister): VisualRegister {
  return current === 'executive' ? 'workshop' : 'executive';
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
  const storedTheme = readStorage(THEME_KEY);
  const theme = parseThemePreference(storedTheme);
  const motion = parseMotionPreference(readStorage(MOTION_KEY));
  const contrast = parseContrastMode(readStorage(CONTRAST_KEY));
  const diffColorScheme = parseDiffColorScheme(readStorage(DIFF_COLOR_SCHEME_KEY));
  const chatWidth = parseChatWidth(readStorage(CHAT_WIDTH_KEY));
  const density = parseDensityMode(readStorage(DENSITY_KEY));
  const notificationSound = parseNotificationSound(readStorage(SOUND_KEY));
  const storedRegister = readStorage(VISUAL_REGISTER_KEY);
  const visualRegister: VisualRegister =
    storedRegister !== null ? parseVisualRegister(storedRegister) : (serverVisualRegisterDefault ?? 'workshop');
  const resolvedTheme = storedTheme === null ? 'dusk' : resolveTheme(theme, prefersDarkQuery()?.matches ?? false);
  return {
    theme,
    motion,
    contrast,
    diffColorScheme,
    chatWidth,
    density,
    notificationSound,
    visualRegister,
    resolvedTheme,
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

const appliedCustomTokenNames = new Set<string>();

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
  root.dataset.visualRegister = appearance.visualRegister;

  for (const prevKey of appliedCustomTokenNames) {
    root.style.removeProperty(prevKey);
  }
  appliedCustomTokenNames.clear();

  const mergedTokens: Record<string, string> = {
    ...readStoredCustomThemeTokens(),
    ...validateAndParseCustomCss(readStorage(CUSTOM_CSS_KEY) ?? '').tokens,
  };
  for (const [key, value] of Object.entries(mergedTokens)) {
    root.style.setProperty(key, value);
    appliedCustomTokenNames.add(key);
  }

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

export function getVisualRegister(): VisualRegister {
  return snapshot.visualRegister;
}

export function setVisualRegister(register: VisualRegister): void {
  writeStorage(VISUAL_REGISTER_KEY, register);
  refresh();
}

export function applyServerVisualRegisterDefault(preset: string | null | undefined): void {
  const normalized = (preset ?? '').trim().toLowerCase();
  const next: VisualRegister | null =
    normalized === 'executive' || normalized === 'minimal' || normalized === 'enterprise'
      ? 'executive'
      : normalized === 'workshop'
        ? 'workshop'
        : null;
  if (next === serverVisualRegisterDefault) return;
  serverVisualRegisterDefault = next;
  refresh();
}

export function getCustomCss(): string {
  return readStorage(CUSTOM_CSS_KEY) ?? '';
}

export function setCustomCss(css: string): CustomCssValidationResult {
  const result = validateAndParseCustomCss(css);
  if (!result.valid) return result;
  writeStorage(CUSTOM_CSS_KEY, css);
  refresh();
  return result;
}

export function getCustomThemeTokens(): Record<string, string> {
  return readStoredCustomThemeTokens();
}

export function importCustomThemeJson(rawJson: string): CustomThemeImportResult {
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { valid: false, appliedCount: 0, error: 'Theme JSON must be an object.' };
    }
    const obj = parsed as Record<string, unknown>;
    const rawTokens =
      obj.tokens && typeof obj.tokens === 'object' && !Array.isArray(obj.tokens)
        ? (obj.tokens as Record<string, unknown>)
        : obj;
    const validTokens: Record<string, string> = {};
    for (const [rawKey, rawVal] of Object.entries(rawTokens)) {
      if (rawKey === 'name' || rawKey === 'base' || rawKey === 'tokens') continue;
      if (typeof rawVal !== 'string') {
        return { valid: false, appliedCount: 0, error: `Token "${rawKey}" must be a string value.` };
      }
      const key = rawKey.startsWith('--') ? rawKey.toLowerCase() : `--${rawKey.toLowerCase()}`;
      if (!ALLOWED_TOKEN_NAME_RE.test(key)) {
        return {
          valid: false,
          appliedCount: 0,
          error: `Unsupported token "${rawKey}". Only --surface-* and --accent-* tokens are allowed.`,
        };
      }
      if (FORBIDDEN_CSS_CONSTRUCT_RE.test(rawVal) || !SAFE_VALUE_RE.test(rawVal.trim())) {
        return { valid: false, appliedCount: 0, error: `Unsafe or invalid value for "${rawKey}".` };
      }
      validTokens[key] = rawVal.trim();
    }
    let base: ResolvedTheme | undefined;
    if (typeof obj.base === 'string') {
      const parsedBase = parseThemePreference(obj.base);
      if (parsedBase !== 'system') {
        base = parsedBase;
        writeStorage(THEME_KEY, parsedBase);
      }
    }
    writeStorage(CUSTOM_THEME_JSON_KEY, JSON.stringify(validTokens));
    refresh();
    return {
      valid: true,
      name: typeof obj.name === 'string' ? obj.name : undefined,
      base,
      appliedCount: Object.keys(validTokens).length,
    };
  } catch (err) {
    return {
      valid: false,
      appliedCount: 0,
      error: err instanceof Error ? err.message : 'Invalid JSON.',
    };
  }
}

export function clearCustomThemeOverrides(): void {
  try {
    window.localStorage.removeItem(CUSTOM_CSS_KEY);
    window.localStorage.removeItem(CUSTOM_THEME_JSON_KEY);
  } catch {
    // ignore storage failures
  }
  refresh();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useAppearance(): Appearance {
  return useSyncExternalStore(subscribe, () => snapshot);
}

import { useCallback, useSyncExternalStore } from 'react';

export const DRAFT_STORAGE_KEY = 'veasel:focus-drafts:v1';
export const PROMPT_STASH_STORAGE_KEY = 'veasel:focus-prompt-stash:v1';
export const MAX_STASH_ENTRIES = 50;
const MAX_STORED_DRAFTS = 200;

export interface PromptStashEntry {
  readonly id: string;
  readonly threadId: string;
  readonly prompt: string;
  readonly createdAt: string;
}

interface StashStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function createMemoryStorage(): StashStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

function resolveStorage(): { storage: StashStorage; durable: boolean } {
  try {
    if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
      return { storage: window.localStorage, durable: true };
    }
  } catch {
    // Fall back to in-memory storage when localStorage is blocked (e.g. SecurityError).
  }
  return { storage: createMemoryStorage(), durable: false };
}

const { storage: baseStorage, durable: storageIsDurable } = resolveStorage();
const listeners = new Set<() => void>();
const NO_ENTRIES: readonly PromptStashEntry[] = [];

function notifyListeners(): void {
  for (const listener of listeners) listener();
}

function readDraftMap(): Record<string, string> {
  try {
    const raw = baseStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof key === 'string' && key.length > 0 && typeof value === 'string' && value.length > 0) {
        out[key] = value;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeDraftMap(drafts: Record<string, string>): boolean {
  try {
    const keys = Object.keys(drafts);
    if (keys.length === 0) {
      baseStorage.removeItem(DRAFT_STORAGE_KEY);
      return true;
    }
    const trimmed =
      keys.length > MAX_STORED_DRAFTS
        ? Object.fromEntries(keys.slice(-MAX_STORED_DRAFTS).map((key) => [key, drafts[key]!]))
        : drafts;
    baseStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(trimmed));
    return true;
  } catch {
    return false;
  }
}

export function readPersistedThreadDraft(threadId: string): string {
  if (!threadId) return '';
  return readDraftMap()[threadId] ?? '';
}

export function writePersistedThreadDraft(threadId: string, text: string): boolean {
  if (!threadId) return false;
  const current = readDraftMap();
  if (text.length > 0) {
    if (current[threadId] === text) return true;
    current[threadId] = text;
  } else {
    if (!(threadId in current)) return true;
    delete current[threadId];
  }
  return writeDraftMap(current);
}

function isValidStashEntry(value: unknown): value is PromptStashEntry {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === 'string' &&
    record.id.length > 0 &&
    typeof record.threadId === 'string' &&
    record.threadId.length > 0 &&
    typeof record.prompt === 'string' &&
    record.prompt.trim().length > 0 &&
    typeof record.createdAt === 'string'
  );
}

function readAllStashEntries(): readonly PromptStashEntry[] {
  try {
    const raw = baseStorage.getItem(PROMPT_STASH_STORAGE_KEY);
    if (!raw) return NO_ENTRIES;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return NO_ENTRIES;
    const valid = parsed.filter(isValidStashEntry);
    return valid.length > 0 ? valid : NO_ENTRIES;
  } catch {
    return NO_ENTRIES;
  }
}

function writeAllStashEntries(entries: readonly PromptStashEntry[]): { written: boolean; durable: boolean } {
  try {
    if (entries.length === 0) {
      baseStorage.removeItem(PROMPT_STASH_STORAGE_KEY);
    } else {
      baseStorage.setItem(PROMPT_STASH_STORAGE_KEY, JSON.stringify(entries));
    }
    return { written: true, durable: storageIsDurable };
  } catch {
    return { written: false, durable: false };
  }
}

let cachedAllEntries: readonly PromptStashEntry[] = readAllStashEntries();
const cachedThreadSlices = new Map<string, readonly PromptStashEntry[]>();

function refreshStashCache(): void {
  cachedAllEntries = readAllStashEntries();
  cachedThreadSlices.clear();
  notifyListeners();
}

function getEntriesForThread(threadId: string): readonly PromptStashEntry[] {
  if (!threadId) return NO_ENTRIES;
  const existing = cachedThreadSlices.get(threadId);
  if (existing) return existing;
  const filtered = cachedAllEntries.filter((entry) => entry.threadId === threadId);
  const slice = filtered.length > 0 ? filtered : NO_ENTRIES;
  cachedThreadSlices.set(threadId, slice);
  return slice;
}

if (storageIsDurable && typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === PROMPT_STASH_STORAGE_KEY || event.key === null) {
      refreshStashCache();
    }
  });
}

function createStashId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `stash_${crypto.randomUUID()}`;
  }
  return `stash_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function stashThreadPrompt(
  threadId: string,
  prompt: string,
): {
  full: boolean;
  written: boolean;
  durable: boolean;
  entry: PromptStashEntry | null;
} {
  const trimmed = prompt.trim();
  if (!threadId || !trimmed) {
    return { full: false, written: false, durable: false, entry: null };
  }
  const current = readAllStashEntries();
  const threadEntries = current.filter((entry) => entry.threadId === threadId);
  if (threadEntries.length >= MAX_STASH_ENTRIES) {
    return { full: true, written: false, durable: false, entry: null };
  }
  const entry: PromptStashEntry = {
    id: createStashId(),
    threadId,
    prompt,
    createdAt: new Date().toISOString(),
  };
  const next = [entry, ...current];
  const { written, durable } = writeAllStashEntries(next);
  if (!written) {
    return { full: false, written: false, durable: false, entry: null };
  }
  cachedAllEntries = next;
  cachedThreadSlices.clear();
  notifyListeners();
  return { full: false, written: true, durable, entry };
}

export function takeStashedThreadPrompt(
  threadId: string,
  entryId: string,
): { entry: PromptStashEntry | null; durable: boolean } {
  const current = readAllStashEntries();
  const target = current.find((entry) => entry.threadId === threadId && entry.id === entryId) ?? null;
  if (!target) return { entry: null, durable: true };
  const next = current.filter((entry) => entry.id !== entryId);
  const { written, durable } = writeAllStashEntries(next);
  if (written) {
    cachedAllEntries = next;
    cachedThreadSlices.clear();
    notifyListeners();
  }
  return { entry: target, durable };
}

export function removeStashedThreadPrompt(threadId: string, entryId: string): boolean {
  const current = readAllStashEntries();
  const next = current.filter((entry) => !(entry.threadId === threadId && entry.id === entryId));
  if (next.length === current.length) return false;
  const { written } = writeAllStashEntries(next);
  if (written) {
    cachedAllEntries = next;
    cachedThreadSlices.clear();
    notifyListeners();
  }
  return written;
}

export function clearThreadStash(threadId: string): void {
  if (!threadId) return;
  writePersistedThreadDraft(threadId, '');
  const current = readAllStashEntries();
  const next = current.filter((entry) => entry.threadId !== threadId);
  if (next.length !== current.length) {
    writeAllStashEntries(next);
    cachedAllEntries = next;
    cachedThreadSlices.clear();
    notifyListeners();
  }
}

export function usePromptStash(threadId: string) {
  const subscribe = useCallback((listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, []);

  const getSnapshot = useCallback(() => getEntriesForThread(threadId), [threadId]);
  const entries = useSyncExternalStore(subscribe, getSnapshot, () => NO_ENTRIES);

  const stash = useCallback((prompt: string) => stashThreadPrompt(threadId, prompt), [threadId]);
  const take = useCallback((entryId: string) => takeStashedThreadPrompt(threadId, entryId), [threadId]);
  const remove = useCallback((entryId: string) => removeStashedThreadPrompt(threadId, entryId), [threadId]);

  return { entries, stash, take, remove };
}

export function resetPromptStashForTest(): void {
  try {
    baseStorage.removeItem(DRAFT_STORAGE_KEY);
    baseStorage.removeItem(PROMPT_STASH_STORAGE_KEY);
  } catch {
    // Ignore storage errors in tests.
  }
  cachedAllEntries = NO_ENTRIES;
  cachedThreadSlices.clear();
  notifyListeners();
}

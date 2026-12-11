import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  clearThreadStash,
  DRAFT_STORAGE_KEY,
  MAX_STASH_ENTRIES,
  PROMPT_STASH_STORAGE_KEY,
  readPersistedThreadDraft,
  removeStashedThreadPrompt,
  resetPromptStashForTest,
  stashThreadPrompt,
  takeStashedThreadPrompt,
  writePersistedThreadDraft,
} from './promptStashStore';

describe('promptStashStore', () => {
  beforeEach(() => {
    resetPromptStashForTest();
  });

  afterEach(() => {
    resetPromptStashForTest();
  });

  it('persists and clears per-thread drafts in localStorage', () => {
    expect(readPersistedThreadDraft('th_1')).toBe('');
    expect(writePersistedThreadDraft('th_1', 'half written prompt')).toBe(true);
    expect(writePersistedThreadDraft('th_2', 'other session draft')).toBe(true);

    expect(readPersistedThreadDraft('th_1')).toBe('half written prompt');
    expect(readPersistedThreadDraft('th_2')).toBe('other session draft');
    expect(window.localStorage.getItem(DRAFT_STORAGE_KEY)).toContain('half written prompt');

    writePersistedThreadDraft('th_1', '');
    expect(readPersistedThreadDraft('th_1')).toBe('');
    expect(readPersistedThreadDraft('th_2')).toBe('other session draft');
  });

  it('stashes, restores (takes), and removes named prompts per thread', () => {
    const first = stashThreadPrompt('th_1', 'Refactor auth middleware');
    expect(first.written).toBe(true);
    expect(first.full).toBe(false);
    expect(first.entry?.prompt).toBe('Refactor auth middleware');

    const second = stashThreadPrompt('th_1', 'Add unit tests');
    expect(second.written).toBe(true);
    expect(window.localStorage.getItem(PROMPT_STASH_STORAGE_KEY)).toContain('Refactor auth middleware');

    const taken = takeStashedThreadPrompt('th_1', first.entry!.id);
    expect(taken.entry?.prompt).toBe('Refactor auth middleware');
    expect(takeStashedThreadPrompt('th_1', first.entry!.id).entry).toBeNull();

    expect(removeStashedThreadPrompt('th_1', second.entry!.id)).toBe(true);
    expect(removeStashedThreadPrompt('th_1', second.entry!.id)).toBe(false);
  });

  it('enforces MAX_STASH_ENTRIES per thread without discarding older entries', () => {
    for (let i = 0; i < MAX_STASH_ENTRIES; i += 1) {
      const res = stashThreadPrompt('th_cap', `Prompt ${i}`);
      expect(res.written).toBe(true);
    }
    const overflow = stashThreadPrompt('th_cap', 'Overflow prompt');
    expect(overflow.full).toBe(true);
    expect(overflow.written).toBe(false);

    // Independent thread still has room.
    expect(stashThreadPrompt('th_other', 'Allowed').written).toBe(true);

    clearThreadStash('th_cap');
    expect(stashThreadPrompt('th_cap', 'Fresh after clear').written).toBe(true);
  });
});

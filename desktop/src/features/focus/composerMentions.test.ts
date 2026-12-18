import { describe, expect, it } from 'vitest';
import {
  applyComposerCompletion,
  detectComposerTrigger,
  filterComposerSuggestions,
  SLASH_COMMAND_SUGGESTIONS,
  type ComposerSuggestionItem,
} from './composerMentions';

describe('composerMentions', () => {
  it('detects @, /, and $ triggers at the caret without mistaking file paths for slash commands', () => {
    expect(detectComposerTrigger('@src/ma', 7)).toEqual({
      trigger: '@',
      query: 'src/ma',
      startIndex: 0,
      endIndex: 7,
    });
    expect(detectComposerTrigger('Check @app/api', 14)).toEqual({
      trigger: '@',
      query: 'app/api',
      startIndex: 6,
      endIndex: 14,
    });
    expect(detectComposerTrigger('/team', 5)).toEqual({
      trigger: '/',
      query: 'team',
      startIndex: 0,
      endIndex: 5,
    });
    expect(detectComposerTrigger('line one\n/fo', 12)).toEqual({
      trigger: '/',
      query: 'fo',
      startIndex: 9,
      endIndex: 12,
    });
    // Mid-sentence slash inside a path should not open slash command popover
    expect(detectComposerTrigger('inspect src/api', 15)).toBeNull();
    expect(detectComposerTrigger('use $code', 9)).toEqual({
      trigger: '$',
      query: 'code',
      startIndex: 4,
      endIndex: 9,
    });
    expect(detectComposerTrigger('save $', 6)).toEqual({
      trigger: '$',
      query: '',
      startIndex: 5,
      endIndex: 6,
    });
    // Currency and numeric strings must not open the $ skill menu
    expect(detectComposerTrigger('cost is $100', 12)).toBeNull();
    expect(detectComposerTrigger('budget $20.50 max', 13)).toBeNull();
    expect(detectComposerTrigger('price $$', 8)).toBeNull();
  });

  it('applies completions cleanly and returns updated cursor offset', () => {
    const match = detectComposerTrigger('Fix @math', 9)!;
    const applied = applyComposerCompletion('Fix @math please', match, {
      insertText: '@src/math.ts',
      appendSpace: true,
    });
    expect(applied.nextText).toBe('Fix @src/math.ts please');
    expect(applied.nextCursor).toBe('Fix @src/math.ts '.length);

    const slashMatch = detectComposerTrigger('/fo', 3)!;
    const slashApplied = applyComposerCompletion('/fo', slashMatch, {
      insertText: '/fork',
      appendSpace: false,
    });
    expect(slashApplied.nextText).toBe('/fork');
    expect(slashApplied.nextCursor).toBe(5);
  });

  it('ranks prefix matches ahead of substring and detail matches', () => {
    const items: ComposerSuggestionItem[] = [
      { id: '1', trigger: '@', category: 'file', label: 'utils/steerHelper.ts', insertText: '@utils/steerHelper.ts' },
      { id: '2', trigger: '@', category: 'file', label: 'steer.ts', insertText: '@steer.ts' },
      {
        id: '3',
        trigger: '@',
        category: 'project',
        label: 'backend',
        insertText: '@backend',
        detail: 'Handles steering API',
      },
    ];
    const results = filterComposerSuggestions(items, '@', 'steer');
    expect(results.map((r) => r.id)).toEqual(['2', '1', '3']);
    expect(filterComposerSuggestions(SLASH_COMMAND_SUGGESTIONS, '/', 'team').length).toBeGreaterThanOrEqual(2);
  });
});

import { describe, expect, it } from 'vitest';
import { computeWordDiffPair } from './diffWord';

describe('computeWordDiffPair', () => {
  it('highlights changed identifiers between adjacent removed and added lines', () => {
    const pair = computeWordDiffPair('const limit = 100;', 'const limit = 250;');
    expect(pair.removed).toEqual([
      { text: 'const limit = ', emphasized: false },
      { text: '100', emphasized: true },
      { text: ';', emphasized: false },
    ]);
    expect(pair.added).toEqual([
      { text: 'const limit = ', emphasized: false },
      { text: '250', emphasized: true },
      { text: ';', emphasized: false },
    ]);
  });

  it('suppresses noisy full-line emphasis when lines share no prefix or suffix', () => {
    const pair = computeWordDiffPair('alpha', 'omega');
    expect(pair.removed).toEqual([{ text: 'alpha', emphasized: false }]);
    expect(pair.added).toEqual([{ text: 'omega', emphasized: false }]);
  });

  it('handles empty counterpart lines cleanly', () => {
    expect(computeWordDiffPair('', 'newLine()')).toEqual({
      removed: [],
      added: [{ text: 'newLine()', emphasized: true }],
    });
    expect(computeWordDiffPair('oldLine()', '')).toEqual({
      removed: [{ text: 'oldLine()', emphasized: true }],
      added: [],
    });
  });
});

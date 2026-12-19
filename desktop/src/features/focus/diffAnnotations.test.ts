import { describe, expect, it } from 'vitest';
import {
  formatDiffAnnotationsPrompt,
  matchesDiffAnnotationLine,
  upsertDiffAnnotation,
  type DiffAnnotation,
} from './diffAnnotations';

describe('diffAnnotations', () => {
  it('returns empty string when no annotations or only blank comments are given', () => {
    expect(formatDiffAnnotationsPrompt([])).toBe('');
    expect(
      formatDiffAnnotationsPrompt([
        {
          id: 'a1',
          filePath: 'src/foo.v',
          lineNumber: 12,
          lineContent: '+x := 1',
          comment: '   ',
          createdAt: '2026-12-19T00:00:00Z',
        },
      ]),
    ).toBe('');
  });

  it('groups annotations by file, sorts lines ascending, and emits line-anchored prompt', () => {
    const annotations: DiffAnnotation[] = [
      {
        id: '1',
        filePath: 'src/foo.v',
        lineNumber: 42,
        lineContent: '+return err',
        comment: 'Handle nil error cleanly',
        createdAt: '2026-12-19T00:00:00Z',
      },
      {
        id: '2',
        filePath: 'src/bar.ts',
        lineNumber: 7,
        lineContent: '+const x = 1;',
        comment: 'Use const assertion here',
        createdAt: '2026-12-19T00:00:01Z',
      },
      {
        id: '3',
        filePath: 'src/foo.v',
        lineNumber: 10,
        lineContent: '-old()',
        comment: 'Check edge case on line 10',
        createdAt: '2026-12-19T00:00:02Z',
      },
    ];

    expect(formatDiffAnnotationsPrompt(annotations)).toBe(
      [
        'Review notes from diff:',
        '',
        'File: src/foo.v',
        '- Line 10: Check edge case on line 10',
        '- Line 42: Handle nil error cleanly',
        '',
        'File: src/bar.ts',
        '- Line 7: Use const assertion here',
      ].join('\n'),
    );
  });

  it('supports adding, updating, and removing annotations by target line', () => {
    const target = { filePath: 'src/math.ts', lineNumber: 2, lineContent: '+  return a + b;' };
    let list = upsertDiffAnnotation([], target, 'Verify overflow', '2026-12-19T00:00:00Z');
    expect(list).toHaveLength(1);
    expect(list[0]?.comment).toBe('Verify overflow');
    expect(matchesDiffAnnotationLine(list[0]!, target)).toBe(true);

    list = upsertDiffAnnotation(list, target, 'Handle NaN inputs too', '2026-12-19T00:01:00Z');
    expect(list).toHaveLength(1);
    expect(list[0]?.comment).toBe('Handle NaN inputs too');

    // Removed line at same line number has distinct lineContent
    const removedTarget = { filePath: 'src/math.ts', lineNumber: 2, lineContent: '-  return a - b;' };
    list = upsertDiffAnnotation(list, removedTarget, 'Why was subtraction here?', '2026-12-19T00:02:00Z');
    expect(list).toHaveLength(2);

    // Empty comment removes matching target only
    list = upsertDiffAnnotation(list, target, '   ');
    expect(list).toHaveLength(1);
    expect(list[0]?.lineContent).toBe('-  return a - b;');
  });
});

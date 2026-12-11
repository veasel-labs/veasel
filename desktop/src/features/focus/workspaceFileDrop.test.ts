import { describe, expect, it, vi } from 'vitest';
import {
  appendDroppedFilesToDraft,
  extractDroppedFileReference,
  makeWorkspaceFileDropHandlers,
  splitTransferredFiles,
} from './workspaceFileDrop';

describe('workspaceFileDrop', () => {
  it('resolves workspace-relative paths and quotes paths containing spaces', () => {
    const f1 = Object.assign(new File(['a'], 'Button.tsx'), { path: '/ws/demo/src/ui/Button.tsx' });
    const f2 = Object.assign(new File(['b'], 'my notes.md'), { path: '/ws/demo/docs/my notes.md' });
    const f3 = Object.assign(new File(['c'], 'external.txt'), { path: '/other/external.txt' });

    expect(extractDroppedFileReference(f1, '/ws/demo')).toBe('src/ui/Button.tsx');
    expect(extractDroppedFileReference(f3, '/ws/demo')).toBe('/other/external.txt');

    const { nextDraft, attached } = appendDroppedFilesToDraft('Review these:', [f1, f2, f1], '/ws/demo');
    expect(attached).toEqual(['@src/ui/Button.tsx', '@"docs/my notes.md"']);
    expect(nextDraft).toBe('Review these:\n@src/ui/Button.tsx @"docs/my notes.md" ');
  });

  it('splits files and directories from dataTransfer items and drives drop handlers', () => {
    const file = new File(['hello'], 'index.ts');
    const dirFile = new File([], 'src');
    const split = splitTransferredFiles({
      files: [file, dirFile],
      items: [
        { kind: 'file', getAsFile: () => file, webkitGetAsEntry: () => ({ isDirectory: false }) },
        { kind: 'file', getAsFile: () => dirFile, webkitGetAsEntry: () => ({ isDirectory: true }) },
      ],
    });
    expect(split.files).toEqual([file]);
    expect(split.folders).toEqual([dirFile]);

    const setDragActive = vi.fn();
    const addFiles = vi.fn();
    const handlers = makeWorkspaceFileDropHandlers({ setDragActive, addFiles });
    const container = { contains: () => false };

    handlers.onDragEnter({
      dataTransfer: { types: ['Files'], files: [file], dropEffect: 'none' },
      relatedTarget: null,
      currentTarget: container,
      preventDefault: vi.fn(),
    });
    expect(setDragActive).toHaveBeenCalledWith(true);

    handlers.onDrop({
      dataTransfer: { types: ['Files'], files: [file], dropEffect: 'copy' },
      relatedTarget: null,
      currentTarget: container,
      preventDefault: vi.fn(),
    });
    expect(setDragActive).toHaveBeenLastCalledWith(false);
    expect(addFiles).toHaveBeenCalledWith([file]);
  });
});

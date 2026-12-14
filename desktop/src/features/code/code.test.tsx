import { describe, expect, it, vi } from 'vitest';
import { probeEditorCapabilities, saveSessionWorkspaceFile, type GitChangeEntry } from './codeApi';
import { buildFileTree, detectLanguage, filterQuickOpenFiles } from './fileTree';
import { parseUnifiedDiff, tokenizeLine } from './syntaxHighlight';

vi.mock('../../data/veasel-focus', () => ({
  resolveVeaselBackendUrl: async () => 'http://127.0.0.1:4097',
}));

describe('Code Workbench fileTree & quick-open helpers', () => {
  it('builds a sorted folder-first tree and propagates Git dirty indicators', () => {
    const changes = new Map<string, GitChangeEntry>([
      ['src/main.v', { path: 'src/main.v', status: ' M', staged: false, unstaged: true }],
      ['README.md', { path: 'README.md', status: '??', staged: false, unstaged: true }],
    ]);
    const tree = buildFileTree(['README.md', 'src/util.v', 'src/main.v'], changes);

    expect(tree.map((n) => `${n.kind}:${n.name}`)).toEqual(['dir:src', 'file:README.md']);
    expect(tree[0]?.hasDirtyChild).toBe(true);
    expect(tree[0]?.children.map((n) => `${n.name}:${n.gitStatus ?? ''}`)).toEqual(['main.v:M', 'util.v:']);
    expect(tree[1]?.gitStatus).toBe('?');
  });

  it('scores basename prefix matches above path substring matches in Ctrl+P quick open', () => {
    const matches = filterQuickOpenFiles(
      ['desktop/src/features/code/CodeView.tsx', 'docs/code-guide.md', 'src/main.v'],
      'codev',
    );
    expect(matches[0]?.path).toBe('desktop/src/features/code/CodeView.tsx');
  });

  it('detects languages cleanly for V and TypeScript files', () => {
    expect(detectLanguage('api.v')).toBe('V');
    expect(detectLanguage('Shell.tsx')).toBe('TSX');
    expect(detectLanguage('package.json')).toBe('JSON');
  });
});

describe('Code Workbench syntax highlighting & diff parser', () => {
  it('tokenizes V keywords, strings, numbers, and comments without raw HTML', () => {
    const tokens = tokenizeLine("pub fn count() int { return 42 // answer 'ok' }", 'V');
    expect(tokens.some((t) => t.kind === 'keyword' && t.text === 'pub')).toBe(true);
    expect(tokens.some((t) => t.kind === 'keyword' && t.text === 'fn')).toBe(true);
    expect(tokens.some((t) => t.kind === 'number' && t.text === '42')).toBe(true);
    expect(tokens.some((t) => t.kind === 'comment' && t.text.startsWith('//'))).toBe(true);
  });

  it('parses unified git diff hunks with old/new line numbers', () => {
    const diff = ['diff --git a/api.v b/api.v', '@@ -10,2 +10,2 @@', ' unchanged', '-old_line()', '+new_line()'].join(
      '\n',
    );
    const rows = parseUnifiedDiff(diff);
    expect(rows.find((r) => r.kind === 'del')).toMatchObject({ oldLine: 11, newLine: null, text: '-old_line()' });
    expect(rows.find((r) => r.kind === 'add')).toMatchObject({ oldLine: null, newLine: 11, text: '+new_line()' });
  });
});

describe('Code Workbench backend API adapter', () => {
  it('detects optional /v1/editor and /v1/lsp capabilities from /v1/capabilities', async () => {
    const fetcher = vi.fn(
      async () => new Response(JSON.stringify({ features: { editor: true, lsp: true } }), { status: 200 }),
    );
    const caps = await probeEditorCapabilities(fetcher as unknown as typeof fetch);
    expect(caps).toEqual({ editor: true, lsp: true, checked: true });
  });

  it('saves via canonical propose -> review -> approve workspace edit flow when /v1/editor is absent', async () => {
    const calls: Array<{ url: string; method: string }> = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ url, method });
      if (url.endsWith('/workspace/edits') && method === 'POST') {
        return new Response(JSON.stringify({ id: 'edit-123' }), { status: 201 });
      }
      return new Response(JSON.stringify({ id: 'edit-123', status: 'applied' }), { status: 200 });
    });

    const res = await saveSessionWorkspaceFile(
      'sess-1',
      'main.v',
      'fn main() {}',
      { editor: false, lsp: false, checked: true },
      fetcher as unknown as typeof fetch,
    );

    expect(res).toEqual({ path: 'main.v', mode: 'workspace-edit', editId: 'edit-123' });
    expect(calls).toEqual([
      { url: 'http://127.0.0.1:4097/v1/sessions/sess-1/workspace/edits', method: 'POST' },
      { url: 'http://127.0.0.1:4097/v1/sessions/sess-1/workspace/edits/edit-123', method: 'GET' },
      { url: 'http://127.0.0.1:4097/v1/sessions/sess-1/workspace/edits/edit-123/approve', method: 'POST' },
    ]);
  });
});

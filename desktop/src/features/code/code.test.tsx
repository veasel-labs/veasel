import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReceiptsProvider } from '../../ui';
import CodeView from './CodeView';
import {
  activateExtensionHost,
  createWorkspaceEntry,
  deleteWorkspaceEntry,
  executeExtensionCommand,
  fetchExtensionHostStatus,
  fetchLspDiagnostics,
  fetchSessionGitChanges,
  probeEditorCapabilities,
  readSessionWorkspaceFile,
  renameWorkspaceEntry,
  saveSessionWorkspaceFile,
  searchSessionWorkspaceFiles,
  type GitChangeEntry,
} from './codeApi';
import {
  formatByteSize,
  ImagePreview,
  isImageFilePath,
  parseSafeBackendOrigin,
  sanitizeInlineSvg,
  sanitizeSafeDataImageUrl,
} from './ImagePreview';
import { buildFileTree, detectLanguage, filterQuickOpenFiles, gitStatusBadge } from './fileTree';
import { parseUnifiedDiff, tokenizeLine } from './syntaxHighlight';

vi.mock('../../data/veasel-focus', () => ({
  resolveVeaselBackendUrl: async () => 'http://127.0.0.1:4097',
}));

vi.mock('../../data/backend', () => ({
  useBackend: () => ({ client: null }),
}));

vi.mock('../../data/focus', () => ({
  useFocusThreads: () => ({
    threads: [
      {
        id: 'th-raster',
        title: 'Raster session',
        workspace: '/ws',
        projectName: 'demo',
        cwd: '/ws/demo',
        provider: 'claude',
        model: null,
        resolvedModel: null,
        permissionMode: 'ask',
        providerSessionId: null,
        status: 'idle',
        createdAt: '2026-12-17T00:00:00.000Z',
        updatedAt: '2026-12-17T00:00:00.000Z',
        turns: 0,
        lastError: null,
        usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, costUsd: null },
      },
    ],
    loaded: true,
  }),
}));

vi.mock('../../data/terminal', () => ({
  useTerminalSessions: () => ({
    available: false,
    loading: false,
    sessions: [],
    extras: {},
    metadata: {},
    activeId: null,
    creating: false,
    setCreating: vi.fn(),
    focusSession: vi.fn(),
  }),
}));

vi.mock('../../shell/useSessionContext', () => ({
  useSessionContext: () => ({
    context: { workspace: '/ws' },
    href: (p: string) => p,
  }),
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

  it('derives gitStatusBadge cleanly for both status-present and index/worktree/untracked-only payloads', async () => {
    expect(gitStatusBadge({ path: 'a.ts', status: ' D', staged: false, unstaged: true })).toBe('D');
    expect(gitStatusBadge({ path: 'b.ts', index: ' ', worktree: 'M', untracked: false })).toBe('M');
    expect(gitStatusBadge({ path: 'c.ts', index: 'A', worktree: ' ', untracked: false })).toBe('A');
    expect(gitStatusBadge({ path: 'd.ts', index: ' ', worktree: ' ', untracked: true })).toBe('?');

    const rawChanges = new Map<string, GitChangeEntry>([
      ['src/unstaged.ts', { path: 'src/unstaged.ts', index: ' ', worktree: 'M', untracked: false }],
      ['src/added.ts', { path: 'src/added.ts', index: 'A', worktree: ' ', untracked: false }],
      ['src/untracked.ts', { path: 'src/untracked.ts', index: '?', worktree: '?', untracked: true }],
    ]);
    const tree = buildFileTree(['src/unstaged.ts', 'src/added.ts', 'src/untracked.ts'], rawChanges);
    expect(tree[0]?.hasDirtyChild).toBe(true);
    expect(tree[0]?.children.map((n) => `${n.name}:${n.gitStatus ?? ''}`)).toEqual([
      'added.ts:A',
      'unstaged.ts:M',
      'untracked.ts:?',
    ]);

    const fetcher = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            branch: 'main',
            truncated: false,
            changes: [
              { path: 'src/unstaged.ts', index: ' ', worktree: 'M', untracked: false },
              { path: 'README.new', index: '?', worktree: '?', untracked: true },
            ],
          }),
          { status: 200 },
        ),
    );
    const res = await fetchSessionGitChanges('sess-1', fetcher as unknown as typeof fetch);
    expect(res.changes).toEqual([
      expect.objectContaining({ path: 'src/unstaged.ts', status: 'M', staged: false, unstaged: true }),
      expect.objectContaining({ path: 'README.new', status: '??', staged: false, unstaged: true }),
    ]);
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
  it('detects editor and lsp flags from backend string[] features in /v1/capabilities', async () => {
    const fetcher = vi.fn(
      async () => new Response(JSON.stringify({ features: ['sessions', 'editor', 'lsp'] }), { status: 200 }),
    );
    const caps = await probeEditorCapabilities(fetcher as unknown as typeof fetch);
    expect(caps).toEqual({ editor: true, lsp: true, checked: true });
  });

  it('reads and saves via /v1/editor/open, /v1/editor/buffer, /v1/editor/edit, /v1/editor/save when editor is enabled', async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? init.body : undefined;
      calls.push({ url, method, body });
      if (url.endsWith('/v1/editor/open')) {
        return new Response(
          JSON.stringify({ buffer_id: 'buf-1', path: 'main.v', version: 1, line_count: 2, byte_len: 14 }),
          { status: 200 },
        );
      }
      if (url.includes('/v1/editor/buffer?')) {
        return new Response(
          JSON.stringify({ buffer_id: 'buf-1', path: 'main.v', version: 1, byte_len: 14, lines: ['fn main() {', '}'] }),
          { status: 200 },
        );
      }
      if (url.endsWith('/v1/editor/edit')) {
        return new Response(JSON.stringify({ buffer_id: 'buf-1', version: 2, byte_len: 12 }), { status: 200 });
      }
      if (url.endsWith('/v1/editor/save')) {
        return new Response(JSON.stringify({ buffer_id: 'buf-1', saved: true }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    });

    const caps = { editor: true, lsp: false, checked: true };
    const opened = await readSessionWorkspaceFile('sess-1', 'main.v', caps, fetcher as unknown as typeof fetch);
    expect(opened).toEqual({
      path: 'main.v',
      content: 'fn main() {\n}',
      bufferId: 'buf-1',
      byteLen: 14,
      version: 1,
    });

    const saved = await saveSessionWorkspaceFile(
      'sess-1',
      'main.v',
      'fn main() {}',
      caps,
      fetcher as unknown as typeof fetch,
      { bufferId: opened.bufferId, byteLen: opened.byteLen, version: opened.version },
    );
    expect(saved).toEqual({
      path: 'main.v',
      mode: 'editor',
      bufferId: 'buf-1',
      byteLen: 12,
      version: 2,
    });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'POST http://127.0.0.1:4097/v1/editor/open',
      'GET http://127.0.0.1:4097/v1/editor/buffer?buffer_id=buf-1&start_line=0&end_line=2',
      'POST http://127.0.0.1:4097/v1/editor/edit',
      'POST http://127.0.0.1:4097/v1/editor/save',
    ]);
  });

  it('maps /v1/lsp/diagnostics col and information severity cleanly', async () => {
    const fetcher = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            available: true,
            diagnostics: [
              {
                path: 'api.v',
                line: 12,
                col: 4,
                severity: 'information',
                message: 'Unused import',
                source: 'v-analyzer',
              },
              { path: 'api.v', line: 20, col: 9, severity: 'error', message: 'Undefined symbol' },
            ],
          }),
          { status: 200 },
        ),
    );
    const res = await fetchLspDiagnostics(
      'sess-1',
      'api.v',
      { editor: false, lsp: true, checked: true },
      fetcher as unknown as typeof fetch,
    );
    expect(res.available).toBe(true);
    expect(res.items).toEqual([
      expect.objectContaining({ path: 'api.v', line: 12, col: 4, severity: 'info', message: 'Unused import' }),
      expect.objectContaining({ path: 'api.v', line: 20, col: 9, severity: 'error', message: 'Undefined symbol' }),
    ]);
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

  it('probes extensions.host capability, fetches host status, activates, and executes commands', async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? init.body : undefined;
      calls.push({ url, method, body });
      if (url.endsWith('/v1/capabilities')) {
        return new Response(JSON.stringify({ features: ['editor', 'lsp', 'extensions.host'] }), { status: 200 });
      }
      if (url.endsWith('/v1/extensions/host')) {
        return new Response(
          JSON.stringify({
            available: true,
            runtime: 'bun',
            runtime_mode: 'auto',
            state: 'running',
            pid: 4242,
            loaded_count: 1,
            activated: [],
            activated_ids: ['veasel.veasel-smoke-ext'],
            commands: [{ command: 'veasel.smoke.ping', registered: true }],
            diagnostics_count: 0,
            notices: [],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/v1/extensions/activate')) {
        return new Response(
          JSON.stringify({
            event: 'onLanguage:typescript',
            activated: ['veasel.veasel-smoke-ext'],
            activated_ids: ['veasel.veasel-smoke-ext'],
            deduplicated: false,
            runtime: 'bun',
            state: 'running',
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/v1/extensions/commands/execute')) {
        return new Response(
          JSON.stringify({
            command: 'veasel.smoke.ping',
            executed: true,
            result_json: '{"pong":true}',
            runtime: 'bun',
          }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 200 });
    });

    const caps = await probeEditorCapabilities(fetcher as unknown as typeof fetch);
    expect(caps).toEqual({ editor: true, lsp: true, extensionsHost: true, checked: true });

    const status = await fetchExtensionHostStatus(caps, fetcher as unknown as typeof fetch);
    expect(status?.runtime).toBe('bun');
    expect(status?.activated_ids).toEqual(['veasel.veasel-smoke-ext']);

    const act = await activateExtensionHost(
      { event: 'onLanguage:typescript', sessionId: 'sess-1' },
      fetcher as unknown as typeof fetch,
    );
    expect(act.activated_ids).toEqual(['veasel.veasel-smoke-ext']);

    const cmd = await executeExtensionCommand(
      'veasel.smoke.ping',
      ['arg1'],
      'sess-1',
      fetcher as unknown as typeof fetch,
    );
    expect(cmd.executed).toBe(true);
    expect(cmd.result_json).toBe('{"pong":true}');
  });

  it('calls full-repo workspace search and explorer CRUD endpoints plus image helpers', async () => {
    const fetcher = vi.fn(async (input: string) => {
      const url = String(input);
      if (url.endsWith('/workspace/search')) {
        return new Response(
          JSON.stringify({ matches: [{ path: 'src/app.ts', line: 12, preview: 'const needle = 1;' }] }),
          { status: 200 },
        );
      }
      if (url.endsWith('/workspace/fs/create')) {
        return new Response(JSON.stringify({ ok: true, path: 'src/new.ts' }), { status: 200 });
      }
      if (url.endsWith('/workspace/fs/rename')) {
        return new Response(JSON.stringify({ ok: true, from: 'src/new.ts', to: 'src/renamed.ts' }), { status: 200 });
      }
      if (url.endsWith('/workspace/fs/delete')) {
        return new Response(JSON.stringify({ ok: true, path: 'src/renamed.ts' }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    const search = await searchSessionWorkspaceFiles(
      'sess-1',
      'needle',
      { caseSensitive: true, wholeWord: true, regex: false },
      fetcher as unknown as typeof fetch,
    );
    expect(search.matches).toEqual([{ path: 'src/app.ts', line: 12, col: 1, preview: 'const needle = 1;' }]);

    expect(await createWorkspaceEntry('sess-1', 'src/new.ts', 'file', '', fetcher as unknown as typeof fetch)).toEqual({
      ok: true,
      path: 'src/new.ts',
    });
    expect(
      await renameWorkspaceEntry('sess-1', 'src/new.ts', 'src/renamed.ts', fetcher as unknown as typeof fetch),
    ).toEqual({ ok: true, from: 'src/new.ts', to: 'src/renamed.ts' });
    expect(await deleteWorkspaceEntry('sess-1', 'src/renamed.ts', fetcher as unknown as typeof fetch)).toEqual({
      ok: true,
      path: 'src/renamed.ts',
    });

    expect(isImageFilePath('assets/logo.svg')).toBe(true);
    expect(isImageFilePath('src/main.ts')).toBe(false);
    expect(formatByteSize(2048)).toBe('2.0 KiB');

    expect(sanitizeSafeDataImageUrl('data:image/png;base64,iVBORw0KGgo=')).toBe('data:image/png;base64,iVBORw0KGgo=');
    expect(sanitizeSafeDataImageUrl('data:image/svg+xml;utf8,<svg onload=alert(1)>')).toBe('');
    expect(sanitizeSafeDataImageUrl('javascript:alert(1)')).toBe('');
    expect(parseSafeBackendOrigin('http://127.0.0.1:4097/')).toBe('http://127.0.0.1:4097');
    expect(parseSafeBackendOrigin('javascript:alert(1)')).toBe('');
    expect(sanitizeInlineSvg('<svg onclick="alert(1)"><script>evil()</script><rect/></svg>')).toBe(
      '<svg><rect/></svg>',
    );

    render(<ImagePreview path="assets/logo.png" content="" byteLen={2048} sessionId="sess-1" />);
    const img = screen.getByRole('img', { name: 'assets/logo.png' });
    await waitFor(() => {
      expect(img).toHaveAttribute(
        'src',
        'http://127.0.0.1:4097/v1/sessions/sess-1/workspace/fs/raw?path=assets%2Flogo.png',
      );
    });
  });
});

describe('CodeView raster image opening', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('opens a raster .png file via ImagePreview without calling readSessionWorkspaceFile', async () => {
    const user = userEvent.setup();
    let workspaceFileCalled = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/v1/capabilities')) {
        return new Response(JSON.stringify({ features: [] }), { status: 200 });
      }
      if (url.endsWith('/v1/sessions/th-raster/workspace/files')) {
        return new Response(JSON.stringify({ files: ['assets/hero.png', 'src/main.v'], truncated: false }), {
          status: 200,
        });
      }
      if (url.endsWith('/v1/sessions/th-raster/workspace/git/changes')) {
        return new Response(JSON.stringify({ branch: 'main', changes: [], truncated: false }), { status: 200 });
      }
      if (url.endsWith('/v1/sessions/th-raster/workspace/file')) {
        workspaceFileCalled = true;
        return new Response(JSON.stringify({ error: 'binary file rejected' }), { status: 400 });
      }
      return new Response('{}', { status: 404 });
    });

    render(
      <MemoryRouter>
        <ReceiptsProvider>
          <CodeView />
        </ReceiptsProvider>
      </MemoryRouter>,
    );

    const assetsDir = await screen.findByRole('treeitem', { name: /assets/ });
    if (assetsDir.getAttribute('aria-expanded') !== 'true') {
      await user.click(assetsDir);
    }
    const pngItem = await screen.findByRole('treeitem', { name: /hero\.png/ });
    await user.click(pngItem);

    expect(await screen.findByLabelText('Image preview for assets/hero.png')).toBeInTheDocument();
    expect(screen.queryByText(/Unable to open file/i)).toBeNull();
    expect(workspaceFileCalled).toBe(false);
    const previewImg = screen.getByRole('img', { name: 'assets/hero.png' });
    await waitFor(() => {
      expect(previewImg).toHaveAttribute(
        'src',
        'http://127.0.0.1:4097/v1/sessions/th-raster/workspace/fs/raw?path=assets%2Fhero.png',
      );
    });
  });
});

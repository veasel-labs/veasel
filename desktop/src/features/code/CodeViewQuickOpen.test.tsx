import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { consumePendingOpenCodeQuickOpen, openCodeQuickOpen } from '../../shell/events';
import { ReceiptsProvider } from '../../ui';
import CodeView from './CodeView';

vi.mock('../../data/backend', () => ({
  useBackend: () => ({ client: null }),
}));

vi.mock('../../data/focus', () => ({
  useFocusThreads: () => ({
    threads: [
      {
        id: 'th-quick-open',
        title: 'Demo session',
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

vi.mock('./codeApi', async () => {
  const actual = await vi.importActual<typeof import('./codeApi')>('./codeApi');
  return {
    ...actual,
    probeEditorCapabilities: vi.fn(async () => ({ editor: false, lsp: false, extensionsHost: false, checked: true })),
    listSessionWorkspaceFiles: vi.fn(async () => ({
      files: ['README.md', 'assets/logo.svg', 'src/main.v'],
      truncated: false,
    })),
    readSessionWorkspaceFile: vi.fn(async (_sid: string, filePath: string) => ({
      path: filePath,
      content:
        filePath === 'README.md'
          ? '# Hello Docs'
          : filePath === 'assets/logo.svg'
            ? '<svg viewBox="0 0 10 10"></svg>'
            : 'fn main() {}',
      mode: 'fallback' as const,
      byteLen: 24,
    })),
    searchSessionWorkspaceFiles: vi.fn(async () => ({
      matches: [{ path: 'src/main.v', line: 1, col: 1, preview: 'fn main() {}' }],
    })),
    createWorkspaceEntry: vi.fn(async (_sid: string, path: string) => ({ ok: true, path })),
    fetchSessionGitChanges: vi.fn(async () => ({ branch: 'main', changes: [], truncated: false })),
  };
});

describe('CodeView Quick-Open handoff', () => {
  afterEach(() => {
    consumePendingOpenCodeQuickOpen();
  });

  it('opens Quick-Open on mount when openCodeQuickOpen() fired before lazy mount', async () => {
    openCodeQuickOpen();

    render(
      <MemoryRouter>
        <ReceiptsProvider>
          <CodeView />
        </ReceiptsProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByRole('dialog', { name: 'Go to file' })).toBeInTheDocument();
    expect(consumePendingOpenCodeQuickOpen()).toBe(false);
  });

  it('opens Quick-Open on live event when already mounted and clears pending flag', async () => {
    render(
      <MemoryRouter>
        <ReceiptsProvider>
          <CodeView />
        </ReceiptsProvider>
      </MemoryRouter>,
    );

    expect(screen.queryByRole('dialog', { name: 'Go to file' })).toBeNull();

    openCodeQuickOpen();

    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: 'Go to file' })).toBeInTheDocument();
    });
    expect(consumePendingOpenCodeQuickOpen()).toBe(false);
  });

  it('defaults markdown files to rendered Preview, renders SVG ImagePreview with View Source, and supports Explorer search + create', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <ReceiptsProvider>
          <CodeView />
        </ReceiptsProvider>
      </MemoryRouter>,
    );

    const readmeItem = await screen.findByRole('treeitem', { name: /README\.md/ });
    await user.click(readmeItem);
    expect(await screen.findByRole('heading', { name: 'Hello Docs' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Split' })).toBeInTheDocument();

    const assetsDir = screen.getByRole('treeitem', { name: /assets/ });
    if (assetsDir.getAttribute('aria-expanded') !== 'true') {
      await user.click(assetsDir);
    }
    const svgItem = await screen.findByRole('treeitem', { name: /logo\.svg/ });
    await user.click(svgItem);
    expect(await screen.findByLabelText('Image preview for assets/logo.svg')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'View Source' }));
    expect(await screen.findByLabelText('SVG source for assets/logo.svg')).toHaveTextContent('<svg');

    await user.click(screen.getByRole('button', { name: 'Search' }));
    await user.click(screen.getByRole('button', { name: 'Aa' }));
    await user.type(screen.getByLabelText('Search workspace text'), 'main');
    expect(await screen.findByText('src/main.v:1')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '+ File' }));
    await user.type(screen.getByLabelText('Target workspace path'), 'src/added.ts');
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    expect(await screen.findByText(/Created/i)).toBeInTheDocument();
  });

  it('auto-expands collapsed ancestor folders when filtering Explorer and jumps editor cursor on search hit', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <ReceiptsProvider>
          <CodeView />
        </ReceiptsProvider>
      </MemoryRouter>,
    );

    const assetsDir = await screen.findByRole('treeitem', { name: /assets/ });
    if (assetsDir.getAttribute('aria-expanded') === 'true') {
      await user.click(assetsDir);
    }
    expect(screen.queryByRole('treeitem', { name: /logo\.svg/ })).toBeNull();

    await user.type(screen.getByLabelText('Filter workspace files'), 'logo.svg');
    expect(await screen.findByRole('treeitem', { name: /logo\.svg/ })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Search' }));
    const searchInput = screen.getByLabelText('Search workspace text');
    await user.clear(searchInput);
    await user.type(searchInput, 'main');
    const hitBtn = await screen.findByRole('button', { name: /src\/main\.v:1/ });
    await user.click(hitBtn);
    const editor = await screen.findByLabelText('Code editor for src/main.v');
    expect(editor).toHaveFocus();
  });
});

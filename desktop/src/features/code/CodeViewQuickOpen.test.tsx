import { render, screen, waitFor } from '@testing-library/react';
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
    listSessionWorkspaceFiles: vi.fn(async () => ({ files: ['src/main.v'], truncated: false })),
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
});

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FocusProvider, FocusStore } from '../../data/focus';
import { TerminalProvider } from '../../data/terminal';
import type { FocusBridge, FocusThread } from '../../types/focus';
import { resetPromptStashForTest } from './promptStashStore';
import FocusView from './FocusView';

const THREAD: FocusThread = {
  id: 'th_pty_toggle_1',
  title: 'PTY Toggle Session',
  workspace: '/ws',
  projectName: 'demo',
  cwd: '/ws/demo',
  provider: 'claude',
  model: null,
  resolvedModel: 'claude-sonnet',
  permissionMode: 'ask',
  providerSessionId: 's1',
  status: 'idle',
  createdAt: '2026-12-15T00:00:00.000Z',
  updatedAt: '2026-12-15T00:00:00.000Z',
  turns: 1,
  lastError: null,
  usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, costUsd: null },
};

function makeBridge(): FocusBridge {
  return {
    providers: async () => [],
    listThreads: async () => [THREAD],
    listOperations: async () => [],
    createThread: async () => ({ ok: false, error: 'unused' }),
    readThread: async () => ({ thread: THREAD, events: [] }),
    updateThread: async () => ({ ok: false, error: 'unused' }),
    deleteThread: async () => ({ ok: true, value: true }),
    send: async () => ({ ok: true, value: true }),
    respondApproval: async () => ({ ok: true, value: true }),
    respondUserInput: async () => ({ ok: true, value: true }),
    interrupt: async () => ({ ok: true, value: true }),
    gitChanges: async () => ({ ok: true, value: { branch: 'main', changes: [], truncated: false } }),
    gitDiff: async (_id, path, staged) => ({ ok: true, value: { path, staged, diff: '', truncated: false } }),
    onUpdate: () => () => undefined,
  };
}

describe('FocusView Chat-to-PTY quick toggle and Split Preview', () => {
  beforeEach(() => {
    resetPromptStashForTest();
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () => new Response(JSON.stringify({ session_id: THREAD.id, active: null, runs: [] }), { status: 200 }),
      ),
    );
  });

  afterEach(() => {
    resetPromptStashForTest();
    vi.restoreAllMocks();
  });

  it('toggles between Agent Chat and PTY via Ctrl+Shift+T and toolbar button without losing draft context', async () => {
    const user = userEvent.setup();
    const store = new FocusStore(makeBridge());
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[`/focus?thread=${THREAD.id}`]}>
          <TerminalProvider>
            <FocusProvider store={store}>
              <FocusView />
            </FocusProvider>
          </TerminalProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const composer = await screen.findByLabelText('Message');
    await user.type(composer, 'Keep this draft across PTY toggle');
    expect(composer).toHaveValue('Keep this draft across PTY toggle');

    // Toggle to PTY via toolbar button
    const ptyToggleBtn = screen.getByRole('button', { name: 'PTY' });
    await user.click(ptyToggleBtn);
    expect(await screen.findByRole('region', { name: 'Integrated terminal' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Chat' })).toHaveAttribute('aria-pressed', 'true');

    // Toggle back to Chat via Ctrl+Shift+T
    await user.keyboard('{Control>}{Shift>}T{/Shift}{/Control}');
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Integrated terminal' })).toBeNull());
    expect(screen.getByLabelText('Message')).toHaveValue('Keep this draft across PTY toggle');

    // Toggle to PTY via Ctrl+Shift+T
    await user.keyboard('{Control>}{Shift>}T{/Shift}{/Control}');
    expect(await screen.findByRole('region', { name: 'Integrated terminal' })).toBeInTheDocument();

    // Open Split Browser Preview alongside Focus
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    expect(await screen.findByRole('complementary', { name: 'Split browser preview' })).toBeInTheDocument();
  });
});

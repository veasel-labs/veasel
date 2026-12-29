import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { FocusProvider, FocusStore } from '../../data/focus';
import type { FocusBridge, FocusSubagentRun } from '../../types/focus';
import { SubagentsPanel } from './SubagentsPanel';

function makeBridge(overrides: Partial<FocusBridge> = {}): FocusBridge {
  return {
    providers: async () => [],
    listThreads: async () => [],
    listOperations: async () => [],
    createThread: async () => ({ ok: false, error: 'unused' }),
    readThread: async () => null,
    updateThread: async () => ({ ok: false, error: 'unused' }),
    deleteThread: async () => ({ ok: true, value: true }),
    send: async () => ({ ok: true, value: true }),
    respondApproval: async () => ({ ok: true, value: true }),
    respondUserInput: async () => ({ ok: true, value: true }),
    interrupt: async () => ({ ok: true, value: true }),
    gitChanges: async () => ({ ok: true, value: { branch: 'main', changes: [], truncated: false } }),
    gitDiff: async () => ({ ok: true, value: { path: '', staged: false, diff: '', truncated: false } }),
    onUpdate: () => () => undefined,
    ...overrides,
  };
}

function makeSubagent(overrides: Partial<FocusSubagentRun> = {}): FocusSubagentRun {
  return {
    id: 'run-1',
    request_id: 'req-1',
    parent_session_id: 'sess-1',
    parent_operation_id: 'op-1',
    child_session_id: 'child-sess-1',
    child_operation_id: 'child-op-1',
    agent_id: 'implementer',
    requested_title: 'Fix auth bug',
    task: 'Patch token refresh race condition',
    target_provider: 'claude',
    target_model: 'claude-sonnet-4-5',
    provider: 'claude',
    model: 'claude-sonnet-4-5',
    depth: 1,
    status: 'running',
    result: '',
    error: '',
    cancel_requested: false,
    outcome_claimed: false,
    workspace_ready: true,
    workspace_started: true,
    workspace_base_commit: 'abc123',
    input_tokens: 120,
    output_tokens: 80,
    usage_reported: true,
    ...overrides,
  };
}

function renderPanel(bridge: FocusBridge, onIntegrated = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <FocusProvider store={new FocusStore(bridge)}>
          <SubagentsPanel threadId="sess-1" onIntegrated={onIntegrated} />
        </FocusProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('SubagentsPanel', () => {
  it('renders subagent runs and supports Cancel and Integrate actions', async () => {
    const cancelSubagent = vi.fn(async () => ({ ok: true as const, value: makeSubagent({ status: 'cancelling' }) }));
    const integrateSubagent = vi.fn(async () => ({ ok: true as const, value: { proposals: 1 } }));
    const onIntegrated = vi.fn();

    const bridge = makeBridge({
      listSubagents: vi.fn(async () => ({
        ok: true as const,
        value: [
          makeSubagent({ id: 'run-active', agent_id: 'explorer', status: 'running', task: 'Scan repo' }),
          makeSubagent({
            id: 'run-done',
            agent_id: 'implementer',
            status: 'completed',
            task: 'Implement fix',
            result: 'Updated auth.ts',
          }),
        ],
      })),
      cancelSubagent,
      integrateSubagent,
    });

    const user = userEvent.setup();
    renderPanel(bridge, onIntegrated);

    expect(await screen.findByText('Subagents (2)')).toBeInTheDocument();
    expect(screen.getByText('Scan repo')).toBeInTheDocument();
    expect(screen.getByText('Updated auth.ts')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(cancelSubagent).toHaveBeenCalledWith('sess-1', 'run-active'));

    await user.click(screen.getByRole('button', { name: 'Integrate' }));
    await waitFor(() => expect(integrateSubagent).toHaveBeenCalledWith('sess-1', 'run-done'));
    expect(onIntegrated).toHaveBeenCalledTimes(1);
  });

  it('fails silently to empty state when backend returns 404 or unsupported error', async () => {
    const bridge = makeBridge({
      listSubagents: vi.fn(async () => ({ ok: false as const, error: 'HTTP 404', status: 404 })),
    });
    renderPanel(bridge);
    expect(await screen.findByText('No delegated subagents yet')).toBeInTheDocument();
  });

  it('allows delegating a new subagent task with role and optional provider/model', async () => {
    const delegateSubagent = vi.fn(async () => ({
      ok: true as const,
      value: makeSubagent({ id: 'run-new', agent_id: 'reviewer', task: 'Audit auth module', status: 'queued' }),
    }));
    const bridge = makeBridge({
      providers: async () => [
        {
          id: 'claude',
          label: 'Claude',
          installed: true,
          binary: 'claude',
          version: '1.0',
          auth: 'ready',
          authDetail: 'ok',
          signInHint: null,
          models: [{ id: 'sonnet-4', label: 'Sonnet 4' }],
          capabilities: { sessions: true, approvals: true, interrupt: true, resume: true, modelSwitch: true },
          checkedAt: '2026-12-22T00:00:00Z',
        },
      ],
      listSubagents: vi.fn(async () => ({ ok: true as const, value: [] })),
      delegateSubagent,
    });

    const user = userEvent.setup();
    renderPanel(bridge);

    await user.click(await screen.findByRole('button', { name: 'Delegate Subagent' }));
    await user.type(screen.getByLabelText('Subagent task'), 'Audit auth module');
    await user.selectOptions(screen.getByLabelText('Subagent role'), 'reviewer');
    await user.selectOptions(await screen.findByLabelText('Subagent provider'), 'claude');
    await user.selectOptions(await screen.findByLabelText('Subagent model'), 'sonnet-4');
    await user.click(screen.getByRole('button', { name: 'Launch Subagent' }));

    await waitFor(() =>
      expect(delegateSubagent).toHaveBeenCalledWith('sess-1', {
        task: 'Audit auth module',
        agent_id: 'reviewer',
        target: { provider: 'claude', model: 'sonnet-4' },
      }),
    );
  });

  it('filters subagents by status pills and collapses long results behind Show more/Show less', async () => {
    const longResult = 'A'.repeat(210);
    const bridge = makeBridge({
      listSubagents: vi.fn(async () => ({
        ok: true as const,
        value: [
          makeSubagent({ id: 'run-a', agent_id: 'explorer', status: 'running', task: 'Active scan' }),
          makeSubagent({
            id: 'run-b',
            agent_id: 'implementer',
            status: 'completed',
            task: 'Done work',
            result: longResult,
          }),
          makeSubagent({ id: 'run-c', agent_id: 'reviewer', status: 'failed', task: 'Failed check', error: 'Boom' }),
        ],
      })),
    });

    const user = userEvent.setup();
    renderPanel(bridge);

    expect(await screen.findByText('Subagents (3)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show more' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show more' }));
    expect(screen.getByRole('button', { name: 'Show less' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Failed (1)' }));
    expect(screen.getByText('Failed check')).toBeInTheDocument();
    expect(screen.queryByText('Active scan')).not.toBeInTheDocument();
  });
});

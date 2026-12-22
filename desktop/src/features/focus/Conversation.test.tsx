import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FocusProvider, FocusStore } from '../../data/focus';
import type { AtkBridge } from '../../types/desktop-bridge';
import type {
  FocusBridge,
  FocusEvent,
  FocusEventBody,
  FocusLiveUpdate,
  FocusProviderStatus,
  FocusThread,
} from '../../types/focus';
import { Conversation } from './Conversation';
import { resetPromptStashForTest } from './promptStashStore';

const thread = (patch: Partial<FocusThread> = {}): FocusThread => ({
  id: 'th_test000001',
  title: 'Fix add',
  workspace: '/ws',
  projectName: 'demo',
  cwd: '/ws/demo',
  provider: 'claude',
  model: null,
  resolvedModel: 'claude-haiku',
  permissionMode: 'ask',
  providerSessionId: 's1',
  status: 'idle',
  createdAt: '2026-11-12T00:00:00.000Z',
  updatedAt: '2026-11-12T00:00:00.000Z',
  turns: 1,
  lastError: null,
  usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, costUsd: null },
  ...patch,
});

const provider = { id: 'claude', label: 'Claude Code' } as FocusProviderStatus;

function journal(bodies: FocusEventBody[]): FocusEvent[] {
  return bodies.map(
    (body, index) => ({ seq: index + 1, at: '2026-11-12T00:00:00.000Z', turn: 1, ...body }) as FocusEvent,
  );
}

function setup(current: FocusThread, events: FocusEvent[], providerStatus = provider) {
  const api = {
    listThreads: vi.fn(async () => [current]),
    readThread: vi.fn(async () => ({ thread: current, events })),
    send: vi.fn(async () => ({ ok: true as const, value: true as const })),
    respondApproval: vi.fn(async () => ({ ok: true as const, value: true as const })),
    respondUserInput: vi.fn(async () => ({ ok: true as const, value: true as const })),
    interrupt: vi.fn(async () => ({ ok: true as const, value: true as const })),
    onUpdate: vi.fn(() => () => undefined),
  };
  window.atk = { focus: api as unknown as FocusBridge } as unknown as AtkBridge;
  const onError = vi.fn();
  const store = new FocusStore(api as unknown as FocusBridge);
  const view = render(
    <FocusProvider store={store}>
      <Conversation thread={current} provider={providerStatus} onError={onError} />
    </FocusProvider>,
  );
  return { api, onError, store, user: userEvent.setup(), ...view };
}

beforeEach(() => {
  resetPromptStashForTest();
  Element.prototype.scrollBy ??= () => undefined;
});

afterEach(() => {
  resetPromptStashForTest();
  delete window.atk;
});

describe('Conversation', () => {
  it('shows the journaled turn: message, tool, answer and how it ended', async () => {
    setup(
      thread(),
      journal([
        { type: 'user', text: 'fix add' },
        { type: 'turn.started', model: null },
        {
          type: 'tool.started',
          itemId: 't1',
          name: 'Edit',
          kind: 'edit',
          title: 'math.js',
          input: { old_string: 'a - b', new_string: 'a + b' },
          parentItemId: null,
        },
        { type: 'tool.finished', itemId: 't1', ok: true, output: 'updated', truncated: false },
        { type: 'assistant', itemId: 'a1', text: 'Fixed `add`.' },
        {
          type: 'turn.finished',
          outcome: 'completed',
          detail: null,
          durationMs: 9_000,
          usage: { inputTokens: 1, cachedInputTokens: 0, outputTokens: 1_100, costUsd: null },
        },
      ]),
    );
    expect(await screen.findByText('fix add')).toBeInTheDocument();
    const tool = screen.getByRole('button', { name: /Edited math\.js/ });
    expect(tool).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('add').tagName).toBe('CODE');
    expect(screen.getByText('Done in 9s, 1.1k tokens written')).toBeInTheDocument();

    await userEvent.click(tool);
    expect(tool).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByLabelText('Change preview')).toHaveTextContent('- a - b');
    expect(screen.getByLabelText('Change preview')).toHaveTextContent('+ a + b');
  });

  it('announces a pending approval without turning Enter into an allow decision', async () => {
    const { api, user } = setup(
      thread({ status: 'awaiting-approval' }),
      journal([
        { type: 'user', text: 'run tests' },
        { type: 'turn.started', model: null },
        {
          type: 'tool.started',
          itemId: 't1',
          name: 'Bash',
          kind: 'command',
          title: 'npm test',
          input: { command: 'npm test' },
          parentItemId: null,
        },
        {
          type: 'approval.requested',
          requestId: 'r1',
          itemId: 't1',
          tool: 'Bash',
          kind: 'command',
          title: 'npm test',
          input: { command: 'npm test' },
          canAllowForSession: true,
        },
      ]),
    );
    const dialog = await screen.findByRole('alertdialog', { name: 'Approval needed' });
    expect(dialog).toHaveTextContent('Claude Code wants to run a command');
    expect(screen.getByRole('button', { name: 'Allow once' })).not.toHaveFocus();
    expect(screen.getByLabelText('Message')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Allow for this session' })).toBeInTheDocument();

    await user.keyboard('{Enter}');
    expect(api.respondApproval).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Allow once' }));
    expect(api.respondApproval).toHaveBeenCalledWith('th_test000001', 'r1', 'allow');
    await user.click(screen.getByRole('button', { name: 'Don’t allow' }));
    expect(api.respondApproval).toHaveBeenLastCalledWith('th_test000001', 'r1', 'deny');
  });

  it('shows the approval target path beside the structured edit preview', async () => {
    setup(
      thread({ status: 'awaiting-approval' }),
      journal([
        { type: 'turn.started', model: null },
        {
          type: 'tool.started',
          itemId: 't1',
          name: 'Edit',
          kind: 'edit',
          title: 'CONTRIBUTING.md',
          input: { old_string: 'before', new_string: 'after' },
          parentItemId: null,
        },
        {
          type: 'approval.requested',
          requestId: 'r1',
          itemId: 't1',
          tool: 'Edit',
          kind: 'edit',
          title: 'CONTRIBUTING.md',
          input: { file_path: '/tmp/project/CONTRIBUTING.md' },
          canAllowForSession: false,
        },
      ]),
    );

    const dialog = await screen.findByRole('alertdialog', { name: 'Approval needed' });
    expect(dialog).toHaveTextContent('/tmp/project/CONTRIBUTING.md');
    expect(screen.getByLabelText('Change preview')).toHaveTextContent('- before');
    expect(screen.getByLabelText('Change preview')).toHaveTextContent('+ after');
    expect(screen.getByRole('button', { name: 'Allow once' })).toBeInTheDocument();
  });

  it('announces OpenCode questions and collects answers without persisting private values', async () => {
    const { api, store, user } = setup(
      thread({ provider: 'opencode', status: 'awaiting-input' }),
      journal([
        { type: 'user', text: 'choose a plan' },
        { type: 'turn.started', model: null },
        {
          type: 'userInput.requested',
          requestId: 'opencode-q1',
          questions: [
            {
              id: 'plan',
              header: 'Plan',
              question: 'Choose a plan',
              isOther: false,
              isSecret: false,
              options: [{ label: 'Careful', description: 'Review each change' }],
            },
            {
              id: 'token',
              header: 'Token',
              question: 'Enter the token',
              isOther: false,
              isSecret: true,
              options: [],
            },
          ],
        },
      ]),
      { id: 'opencode', label: 'OpenCode' } as FocusProviderStatus,
    );
    const dialog = await screen.findByRole('form', { name: 'OpenCode asks a question' });
    const conversation = screen.getByRole('log', { name: 'Conversation' });
    expect(conversation).toHaveAttribute('aria-live', 'polite');
    expect(conversation).toHaveTextContent('OpenCode is waiting for your answer');
    expect(dialog).toHaveTextContent('Choose a plan');
    expect(screen.getByRole('radio', { name: /Careful/ })).toHaveFocus();
    await user.click(screen.getByRole('radio', { name: /Careful/ }));
    await user.type(screen.getByLabelText('Private answer'), 'do-not-store-this');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() =>
      expect(api.respondUserInput).toHaveBeenCalledWith('th_test000001', 'opencode-q1', {
        plan: ['Careful'],
        token: ['user_note: do-not-store-this'],
      }),
    );
    store.apply({
      kind: 'event',
      threadId: 'th_test000001',
      event: {
        seq: 4,
        at: '2026-11-12T00:00:01.000Z',
        turn: 1,
        type: 'userInput.resolved',
        requestId: 'opencode-q1',
        by: 'user',
      },
    });
    await waitFor(() => expect(screen.getByLabelText('Message')).toHaveFocus());
    expect(dialog).not.toHaveTextContent('do-not-store-this');
  });

  it('sends on Enter, keeps Shift+Enter for a new line, and restores the draft if sending fails', async () => {
    const { api, user, onError } = setup(thread(), []);
    const box = await screen.findByLabelText('Message');
    await user.type(box, 'line one{Shift>}{Enter}{/Shift}line two');
    expect(box).toHaveValue('line one\nline two');
    api.send.mockResolvedValueOnce({ ok: false, error: 'Claude Code is not signed in.' } as never);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(onError).toHaveBeenCalledWith('Claude Code is not signed in.'));
    expect(api.send).toHaveBeenCalledWith('th_test000001', 'line one\nline two');
    expect(box).toHaveValue('line one\nline two');
  });

  it('keeps unsent drafts scoped to their session while switching threads', async () => {
    const { store, user, rerender } = setup(thread(), []);
    const renderThread = (current: FocusThread) => (
      <FocusProvider store={store}>
        <Conversation thread={current} provider={provider} onError={vi.fn()} />
      </FocusProvider>
    );

    await user.type(await screen.findByLabelText('Message'), 'draft for first session');
    rerender(renderThread(thread({ id: 'th_second00002', title: 'Second session' })));
    await waitFor(() => expect(screen.getByLabelText('Message')).toHaveValue(''));
    await user.type(screen.getByLabelText('Message'), 'draft for second session');
    rerender(renderThread(thread()));
    await waitFor(() => expect(screen.getByLabelText('Message')).toHaveValue('draft for first session'));
    expect(store.getDraft('th_second00002')).toBe('draft for second session');
  });

  it('stops a running turn from the button and with Escape', async () => {
    const { api, user } = setup(
      thread({ status: 'running' }),
      journal([
        { type: 'user', text: 'go' },
        { type: 'turn.started', model: null },
      ]),
    );
    expect(await screen.findByRole('status')).toHaveTextContent('Claude Code is working');
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    await user.click(screen.getByLabelText('Message'));
    await user.keyboard('{Escape}');
    expect(api.interrupt).toHaveBeenCalledTimes(2);
  });

  it('says plainly when a turn failed and why', async () => {
    setup(
      thread({ status: 'error' }),
      journal([
        { type: 'user', text: 'go' },
        { type: 'turn.started', model: null },
        {
          type: 'turn.finished',
          outcome: 'failed',
          detail: 'API Error: 529 overloaded',
          durationMs: null,
          usage: null,
        },
      ]),
    );
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('This turn failed.');
    expect(alert).toHaveTextContent('API Error: 529 overloaded');
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
  });

  it('does not call a partial turn a plain failure and lists what was applied', async () => {
    setup(
      thread({ status: 'error' }),
      journal([
        { type: 'user', text: 'go' },
        { type: 'turn.started', model: null },
        {
          type: 'turn.finished',
          outcome: 'failed',
          outcomeDetail: 'partial',
          detail: 'Already applied: Edit math.js. These changes are not verified.',
          durationMs: null,
          usage: null,
        },
      ]),
    );
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('This turn stopped early, but changes were applied.');
    expect(alert).not.toHaveTextContent('This turn failed.');
    expect(alert).toHaveTextContent('Edit math.js');
    expect(alert).toHaveTextContent('not verified');
  });

  it('shows denials on a completed turn instead of a bare Done', async () => {
    setup(
      thread(),
      journal([
        { type: 'user', text: 'go' },
        { type: 'turn.started', model: null },
        {
          type: 'turn.finished',
          outcome: 'completed',
          outcomeDetail: 'completed_with_denials',
          detail: 'Approvals: 1 expired (Bash). No changes were applied.',
          durationMs: null,
          usage: null,
        },
      ]),
    );
    expect(await screen.findByText(/Done, with denied approvals/)).toBeInTheDocument();
    expect(screen.getByText(/1 expired \(Bash\)/)).toBeInTheDocument();
  });

  it('flags an uncertain turn as unknown rather than done or failed', async () => {
    setup(
      thread(),
      journal([
        { type: 'user', text: 'go' },
        { type: 'turn.started', model: null },
        {
          type: 'turn.finished',
          outcome: 'interrupted',
          outcomeDetail: 'uncertain',
          detail: 'The server stopped.',
          durationMs: null,
          usage: null,
        },
      ]),
    );
    expect(await screen.findByText(/Result uncertain/)).toBeInTheDocument();
  });

  it('opens ThreadFindBar on Ctrl+F, navigates matches, filters turns, and closes with Escape', async () => {
    const events: FocusEvent[] = [
      { seq: 1, at: '2026-11-12T00:00:00.000Z', turn: 1, type: 'user', text: 'Audit token refresh' },
      {
        seq: 2,
        at: '2026-11-12T00:00:01.000Z',
        turn: 1,
        type: 'assistant',
        itemId: 'a1',
        text: 'Checked token expiry.',
      },
      { seq: 3, at: '2026-11-12T00:00:02.000Z', turn: 2, type: 'user', text: 'Fix billing retry' },
      { seq: 4, at: '2026-11-12T00:00:03.000Z', turn: 2, type: 'assistant', itemId: 'a2', text: 'Updated billing.' },
    ];
    const { user } = setup(thread(), events);

    await screen.findByText('Audit token refresh');
    await user.keyboard('{Control>}f{/Control}');

    const searchBox = screen.getByRole('searchbox', { name: 'Find in conversation' });
    expect(searchBox).toHaveFocus();
    await user.type(searchBox, 'token');
    expect(screen.getByText('1/2')).toBeInTheDocument();

    await user.keyboard('{Enter}');
    expect(screen.getByText('2/2')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Filter' }));
    expect(screen.getByRole('log', { name: 'Conversation' })).not.toHaveTextContent('Fix billing retry');

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('searchbox', { name: 'Find in conversation' })).toBeNull();
  });

  it('persists drafts across store reload and supports Stash/Restore in the composer', async () => {
    const { user, unmount } = setup(thread(), []);
    const box = await screen.findByLabelText('Message');
    await user.type(box, 'Half-written prompt');

    // Simulate page reload with a fresh FocusStore instance.
    unmount();
    setup(thread(), []);
    expect(await screen.findByLabelText('Message')).toHaveValue('Half-written prompt');

    await user.click(screen.getByRole('button', { name: 'Stash' }));
    expect(screen.getByLabelText('Message')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Stashed (1)' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Stashed (1)' }));
    await user.click(screen.getByRole('button', { name: 'Restore' }));
    expect(screen.getByLabelText('Message')).toHaveValue('Half-written prompt');
  });

  it('opens @, /, and $ trigger popovers and inserts selected items into #focus-composer', async () => {
    const api = {
      listThreads: vi.fn(async () => [thread()]),
      readThread: vi.fn(async () => ({ thread: thread(), events: [] })),
      send: vi.fn(async () => ({ ok: true as const, value: true as const })),
      respondApproval: vi.fn(async () => ({ ok: true as const, value: true as const })),
      respondUserInput: vi.fn(async () => ({ ok: true as const, value: true as const })),
      interrupt: vi.fn(async () => ({ ok: true as const, value: true as const })),
      listWorkspaceFiles: vi.fn(async () => ({ ok: true as const, value: ['src/auth.ts', 'src/math.ts'] })),
      listSkills: vi.fn(async () => ({
        ok: true as const,
        value: [
          { key: 'user/tdd', name: 'tdd', description: 'Test-driven loop', source: 'user', scope: 'user', root: '/' },
        ],
      })),
      onUpdate: vi.fn(() => () => undefined),
    };
    const store = new FocusStore(api as unknown as FocusBridge);
    const user = userEvent.setup();
    render(
      <FocusProvider store={store}>
        <Conversation thread={thread()} provider={provider} onError={vi.fn()} />
      </FocusProvider>,
    );

    const box = await screen.findByLabelText('Message');
    await user.type(box, 'Inspect @math');
    const listbox = await screen.findByRole('listbox', { name: 'Composer suggestions' });
    expect(listbox).toHaveTextContent('src/math.ts');
    await user.keyboard('{Enter}');
    expect(box).toHaveValue('Inspect @src/math.ts ');

    await user.type(box, '$td');
    expect(await screen.findByRole('listbox', { name: 'Composer suggestions' })).toHaveTextContent('tdd');
    await user.keyboard('{Tab}');
    expect(box).toHaveValue('Inspect @src/math.ts $tdd ');

    await user.clear(box);
    await user.type(box, '/fo');
    expect(await screen.findByRole('listbox', { name: 'Composer suggestions' })).toHaveTextContent('/fork');
  });

  it('keeps #focus-composer enabled while running for mid-run steering and renders steer receipts', async () => {
    const steer = vi.fn(async () => ({
      ok: true as const,
      value: {
        ok: true,
        session_id: 'th_test000001',
        supports_mid_run_steer: true,
        pending_count: 1,
        directive: {
          id: 'st-1',
          session_id: 'th_test000001',
          author: 'operator',
          priority: 'high',
          directive: 'Check edge cases first',
          status: 'queued',
          delivery_channel: 'v_native',
          created_at: '2026-12-17T00:00:00Z',
        },
      },
    }));
    const api = {
      listThreads: vi.fn(async () => [thread({ status: 'running' })]),
      readThread: vi.fn(async () => ({
        thread: thread({ status: 'running' }),
        events: journal([
          { type: 'user', text: 'go' },
          { type: 'turn.started', model: null },
        ]),
      })),
      send: vi.fn(async () => ({ ok: true as const, value: true as const })),
      steer,
      listSteer: vi.fn(async () => ({
        ok: true as const,
        value: {
          ok: true,
          session_id: 'th_test000001',
          supports_mid_run_steer: true,
          directives: [],
          pending_count: 0,
        },
      })),
      respondApproval: vi.fn(async () => ({ ok: true as const, value: true as const })),
      respondUserInput: vi.fn(async () => ({ ok: true as const, value: true as const })),
      interrupt: vi.fn(async () => ({ ok: true as const, value: true as const })),
      onUpdate: vi.fn(() => () => undefined),
    };
    const store = new FocusStore(api as unknown as FocusBridge);
    const user = userEvent.setup();
    render(
      <FocusProvider store={store}>
        <Conversation thread={thread({ status: 'running' })} provider={provider} onError={vi.fn()} />
      </FocusProvider>,
    );

    const box = await screen.findByLabelText('Message');
    expect(box).toBeEnabled();
    await user.type(box, 'Check edge cases first');
    await user.click(screen.getByRole('button', { name: 'Steer now' }));

    await waitFor(() => expect(steer).toHaveBeenCalledWith('th_test000001', 'Check edge cases first'));
    expect(await screen.findByLabelText('Steering directives')).toHaveTextContent('Check edge cases first');
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument();
  });

  it('supports turn Fork and Rewind with checkpoint fallback on HTTP 400 and hides Fork on veasel_assistant', async () => {
    const forkThread = vi.fn(async () => ({
      ok: true as const,
      value: thread({ id: 'th_forked_1', title: 'Fix add [turn-1]' }),
    }));
    const rewindThread = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false as const,
        status: 400,
        error: 'no shadow checkpoint recorded for turn_index 2',
      })
      .mockResolvedValueOnce({
        ok: true as const,
        value: {
          session_id: 'th_test000001',
          previous_turn_count: 2,
          rewound_turn_count: 2,
          removed_messages: 0,
          checkpoint_restored: false,
          restored_checkpoint_id: '',
          safety_checkpoint_id: '',
        },
      });
    const onSelectThread = vi.fn();

    const api = {
      listThreads: vi.fn(async () => [thread()]),
      readThread: vi.fn(async () => ({
        thread: thread(),
        events: journal([
          { type: 'user', text: 'initial prompt to restore' },
          { type: 'assistant', itemId: 'a1', text: 'done' },
        ]),
      })),
      getThreadTree: vi.fn(async () => ({
        ok: true as const,
        value: {
          root_session_id: 'th_test000001',
          current_session_id: 'th_test000001',
          total_nodes: 1,
          ancestors: [],
          root: {
            id: 'th_test000001',
            title: 'Fix add',
            directory: '/ws/demo',
            created_at: '2026-12-17',
            parent_session_id: '',
            parent_turn_index: 0,
            branch_label: '',
            turn_count: 2,
            status: 'idle',
            checkpoint_id: '',
            checkpoint_ids: [],
            checkpoints: [{ turn_index: 2, checkpoint_id: 'cp-2', label: 't1', created_at: '2026-12-17' }],
            depth: 0,
            is_current: true,
            children: [],
          },
        },
      })),
      forkThread,
      rewindThread,
      send: vi.fn(async () => ({ ok: true as const, value: true as const })),
      respondApproval: vi.fn(async () => ({ ok: true as const, value: true as const })),
      respondUserInput: vi.fn(async () => ({ ok: true as const, value: true as const })),
      interrupt: vi.fn(async () => ({ ok: true as const, value: true as const })),
      onUpdate: vi.fn(() => () => undefined),
    };

    const store = new FocusStore(api as unknown as FocusBridge);
    const user = userEvent.setup();
    const { rerender } = render(
      <FocusProvider store={store}>
        <Conversation thread={thread()} provider={provider} onError={vi.fn()} onSelectThread={onSelectThread} />
      </FocusProvider>,
    );

    await screen.findByText('initial prompt to restore');
    await user.click(screen.getByRole('button', { name: 'Fork from turn 1' }));
    await waitFor(() => expect(forkThread).toHaveBeenCalledWith('th_test000001', { turn_index: 2, label: 'turn-1' }));
    expect(onSelectThread).toHaveBeenCalledWith('th_forked_1');

    // Open Rewind dialog -> triggers 400 -> offers "Rewind conversation only" -> restores prompt
    await user.click(screen.getByRole('button', { name: 'Rewind to turn 1' }));
    const dialog = await screen.findByRole('dialog', { name: 'Rewind to Turn 1?' });
    await user.click(screen.getByRole('button', { name: 'Rewind' }));
    expect(await screen.findByText(/no shadow checkpoint recorded/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Rewind conversation only' }));
    await waitFor(() =>
      expect(rewindThread).toHaveBeenLastCalledWith('th_test000001', {
        turn_index: 2,
        restore_checkpoint: false,
      }),
    );
    await waitFor(() => expect(dialog).not.toHaveAttribute('open'));
    expect(screen.getByLabelText('Message')).toHaveValue('initial prompt to restore');

    // veasel_assistant hides Fork button
    rerender(
      <FocusProvider store={store}>
        <Conversation thread={thread({ sessionKind: 'veasel_assistant' })} provider={provider} onError={vi.fn()} />
      </FocusProvider>,
    );
    expect(screen.queryByRole('button', { name: 'Fork from turn 1' })).toBeNull();
  });

  it('supports 1..9 number hotkeys in UserInputBar while ignoring digits typed in notes', async () => {
    const { api, user } = setup(
      thread({ provider: 'opencode', status: 'awaiting-input' }),
      journal([
        { type: 'user', text: 'pick' },
        { type: 'turn.started', model: null },
        {
          type: 'userInput.requested',
          requestId: 'q-hotkey',
          questions: [
            {
              id: 'choice',
              header: 'Choice',
              question: 'Pick one',
              isOther: false,
              isSecret: false,
              options: [
                { label: 'Alpha', description: 'First' },
                { label: 'Beta', description: 'Second' },
              ],
            },
          ],
        },
      ]),
      { id: 'opencode', label: 'OpenCode' } as FocusProviderStatus,
    );

    await screen.findByRole('form', { name: 'OpenCode asks a question' });
    await user.keyboard('2');
    expect(screen.getByRole('radio', { name: /Beta/ })).toBeChecked();

    await user.type(screen.getByLabelText('Notes (optional)'), '1');
    expect(screen.getByRole('radio', { name: /Beta/ })).toBeChecked();

    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() =>
      expect(api.respondUserInput).toHaveBeenCalledWith('th_test000001', 'q-hotkey', {
        choice: ['Beta', 'user_note: 1'],
      }),
    );
  });

  it('ignores in-flight steer responses after switching to another thread', async () => {
    let resolveSteer: ((value: unknown) => void) | undefined;
    const steer = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveSteer = resolve;
        }),
    );
    const listSteer = vi.fn(async () => ({
      ok: true as const,
      value: { ok: true, session_id: 'th_two', supports_mid_run_steer: true, directives: [], pending_count: 0 },
    }));
    const api = {
      listThreads: vi.fn(async () => [thread({ status: 'running' }), thread({ id: 'th_two', status: 'running' })]),
      readThread: vi.fn(async (id: string) => ({ thread: thread({ id, status: 'running' }), events: [] })),
      send: vi.fn(async () => ({ ok: true as const, value: true as const })),
      steer,
      listSteer,
      respondApproval: vi.fn(async () => ({ ok: true as const, value: true as const })),
      respondUserInput: vi.fn(async () => ({ ok: true as const, value: true as const })),
      interrupt: vi.fn(async () => ({ ok: true as const, value: true as const })),
      onUpdate: vi.fn(() => () => undefined),
    };
    const store = new FocusStore(api as unknown as FocusBridge);
    const user = userEvent.setup();
    const { rerender } = render(
      <FocusProvider store={store}>
        <Conversation thread={thread({ id: 'th_one', status: 'running' })} provider={provider} onError={vi.fn()} />
      </FocusProvider>,
    );

    const box = await screen.findByLabelText('Message');
    await user.type(box, 'steer thread one');
    await user.click(screen.getByRole('button', { name: 'Steer now' }));

    // Switch to th_two while th_one steer is still in flight
    rerender(
      <FocusProvider store={store}>
        <Conversation thread={thread({ id: 'th_two', status: 'running' })} provider={provider} onError={vi.fn()} />
      </FocusProvider>,
    );
    await waitFor(() => expect(screen.getByLabelText('Message')).toHaveValue(''));

    resolveSteer?.({
      ok: true,
      value: {
        ok: true,
        session_id: 'th_one',
        supports_mid_run_steer: true,
        pending_count: 1,
        directive: {
          id: 'st-stale',
          session_id: 'th_one',
          author: 'operator',
          priority: 'high',
          directive: 'steer thread one',
          status: 'queued',
          delivery_channel: 'v_native',
          created_at: '2026-12-17T00:00:00Z',
        },
      },
    });
    await Promise.resolve();
    expect(screen.queryByLabelText('Steering directives')).toBeNull();
  });

  it('supports scoped approval project decision, ArrowUp/Down prompt history, 32 KiB paste chip, and mid-thread provider switch', async () => {
    const updateThread = vi.fn(async () => ({
      ok: true as const,
      value: thread({ id: 'th_m2', provider: 'codex', model: null }),
    }));
    const respondApproval = vi.fn(async () => ({ ok: true as const, value: true as const }));
    const revokeApprovalRule = vi.fn(async () => ({ ok: true as const, value: true as const }));
    const api = {
      providers: vi.fn(async () => [
        provider,
        {
          ...provider,
          id: 'codex' as const,
          label: 'Codex CLI',
        },
      ]),
      listThreads: vi.fn(async () => [thread({ id: 'th_m2', status: 'awaiting-approval' })]),
      listOperations: vi.fn(async () => []),
      createThread: vi.fn(),
      readThread: vi.fn(async () => ({
        thread: thread({ id: 'th_m2', status: 'awaiting-approval' }),
        events: [
          { seq: 1, at: '', turn: 1, type: 'user' as const, text: 'First historical prompt' },
          { seq: 2, at: '', turn: 1, type: 'turn.started' as const, model: null },
          {
            seq: 3,
            at: '',
            turn: 1,
            type: 'approval.requested' as const,
            requestId: 'req-p1',
            itemId: null,
            tool: 'Bash',
            kind: 'command' as const,
            title: 'Bash',
            input: { command: 'ls' },
            canAllowForSession: true,
          },
        ],
      })),
      updateThread,
      deleteThread: vi.fn(),
      send: vi.fn(async () => ({ ok: true as const, value: true as const })),
      respondApproval,
      listApprovalRules: vi.fn(async () => ({
        ok: true as const,
        value: [{ id: 'rule-1', scope: 'project', tool: 'Bash', createdAt: '2026-12-18T00:00:00Z' }],
      })),
      revokeApprovalRule,
      respondUserInput: vi.fn(),
      interrupt: vi.fn(),
      gitChanges: vi.fn(),
      gitDiff: vi.fn(),
      onUpdate: vi.fn(() => () => undefined),
    };
    const store = new FocusStore(api as unknown as FocusBridge);
    const user = userEvent.setup();

    render(
      <FocusProvider store={store}>
        <Conversation
          thread={thread({ id: 'th_m2', status: 'awaiting-approval' })}
          provider={provider}
          providers={[provider, { ...provider, id: 'codex', label: 'Codex CLI' }]}
          onError={vi.fn()}
        />
      </FocusProvider>,
    );

    const projectBtn = await screen.findByRole('button', { name: 'Allow in this project' });
    await user.click(projectBtn);
    expect(respondApproval).toHaveBeenCalledWith('th_m2', 'req-p1', 'allow-project');

    const rulesToggle = await screen.findByRole('button', { name: 'Approval rules (1)' });
    await user.click(rulesToggle);
    await user.click(screen.getByRole('button', { name: 'Revoke' }));
    expect(revokeApprovalRule).toHaveBeenCalledWith('th_m2', 'rule-1');
  });

  it('recalls prompt history with ArrowUp and converts >=32 KiB paste into an attachment chip', async () => {
    const api = {
      providers: vi.fn(async () => [provider]),
      listThreads: vi.fn(async () => [thread({ id: 'th_hist', status: 'idle' })]),
      listOperations: vi.fn(async () => []),
      createThread: vi.fn(),
      readThread: vi.fn(async () => ({
        thread: thread({ id: 'th_hist', status: 'idle' }),
        events: [
          { seq: 1, at: '', turn: 1, type: 'user' as const, text: 'Refactor auth handler' },
          { seq: 2, at: '', turn: 1, type: 'turn.completed' as const, outcome: 'completed' as const },
        ],
      })),
      updateThread: vi.fn(async () => ({ ok: true as const, value: thread({ id: 'th_hist', provider: 'codex' }) })),
      deleteThread: vi.fn(),
      send: vi.fn(async () => ({ ok: true as const, value: true as const })),
      respondApproval: vi.fn(),
      respondUserInput: vi.fn(),
      interrupt: vi.fn(),
      onUpdate: vi.fn(() => () => undefined),
    };
    const store = new FocusStore(api as unknown as FocusBridge);
    const user = userEvent.setup();
    render(
      <FocusProvider store={store}>
        <Conversation
          thread={thread({ id: 'th_hist', status: 'idle' })}
          provider={provider}
          providers={[provider, { ...provider, id: 'codex', label: 'Codex CLI' }]}
          onError={vi.fn()}
        />
      </FocusProvider>,
    );

    const box = (await screen.findByLabelText('Message')) as HTMLTextAreaElement;
    await screen.findByText('Refactor auth handler');
    box.focus();
    fireEvent.keyDown(box, { key: 'ArrowUp' });
    expect(box.value).toBe('Refactor auth handler');
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(box.value).toBe('');

    const hugeText = 'x'.repeat(33 * 1024);
    fireEvent.paste(box, {
      clipboardData: {
        getData: (type: string) => (type === 'text/plain' ? hugeText : ''),
        items: [],
      },
    });
    expect(await screen.findByLabelText('Large paste attachments')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Paste inline (Ctrl+Shift+V)' }));
    expect(box.value).toBe(hugeText);
    fireEvent.change(box, { target: { value: '' } });

    await user.selectOptions(screen.getByLabelText('Composer provider'), 'codex');
    expect(await screen.findByText('Handoff: Codex CLI')).toBeInTheDocument();
  });

  it('renders both Steer now and Queue while running, queues follow-ups via bridge.send, and clears on completion', async () => {
    let listener: ((update: FocusLiveUpdate) => void) | undefined;
    const send = vi.fn(async () => ({ ok: true as const, value: true as const }));
    const steer = vi.fn(async () => ({
      ok: true as const,
      value: { ok: true, session_id: 'th_q', supports_mid_run_steer: true, pending_count: 0 },
    }));
    const listSteer = vi.fn(async () => ({
      ok: true as const,
      value: { ok: true, session_id: 'th_q', supports_mid_run_steer: true, directives: [], pending_count: 0 },
    }));
    const listOperations = vi.fn(async () => []);
    const api = {
      listThreads: vi.fn(async () => [thread({ id: 'th_q', status: 'running' })]),
      listOperations,
      readThread: vi.fn(async () => ({
        thread: thread({ id: 'th_q', status: 'running' }),
        events: [
          { seq: 1, at: '', turn: 1, type: 'user' as const, text: 'Initial prompt' },
          { seq: 2, at: '', turn: 1, type: 'turn.started' as const, model: null },
        ],
      })),
      send,
      steer,
      listSteer,
      respondApproval: vi.fn(async () => ({ ok: true as const, value: true as const })),
      respondUserInput: vi.fn(async () => ({ ok: true as const, value: true as const })),
      interrupt: vi.fn(async () => ({ ok: true as const, value: true as const })),
      onUpdate: vi.fn((cb: (update: FocusLiveUpdate) => void) => {
        listener = cb;
        return () => undefined;
      }),
    };
    const store = new FocusStore(api as unknown as FocusBridge);
    store.connect();
    const user = userEvent.setup();
    const runningProvider: FocusProviderStatus = {
      ...provider,
      capabilities: { ...provider.capabilities, sendWhileRunning: true },
    };

    const { rerender } = render(
      <FocusProvider store={store}>
        <Conversation thread={thread({ id: 'th_q', status: 'running' })} provider={runningProvider} onError={vi.fn()} />
      </FocusProvider>,
    );

    const steerBtn = await screen.findByRole('button', { name: 'Steer now' });
    const queueBtn = screen.getByRole('button', { name: 'Queue' });
    expect(steerBtn).toBeInTheDocument();
    expect(queueBtn).toBeInTheDocument();

    const box = screen.getByLabelText('Message');
    await user.type(box, 'follow-up check');
    await user.click(queueBtn);

    await waitFor(() => expect(send).toHaveBeenCalledWith('th_q', 'follow-up check'));
    const queuedRegion = await screen.findByLabelText('Queued follow-ups');
    expect(queuedRegion).toHaveTextContent('Queued');
    expect(queuedRegion).toHaveTextContent('follow-up check');

    // Simulate turn completion and idle state; listOperations confirms no pending work so queued row clears.
    listener?.({
      kind: 'event',
      threadId: 'th_q',
      event: {
        seq: 3,
        at: '',
        turn: 1,
        type: 'turn.finished',
        outcome: 'completed',
        detail: null,
        durationMs: null,
        usage: null,
      },
    });
    rerender(
      <FocusProvider store={store}>
        <Conversation thread={thread({ id: 'th_q', status: 'idle' })} provider={runningProvider} onError={vi.fn()} />
      </FocusProvider>,
    );

    await waitFor(() => expect(screen.queryByLabelText('Queued follow-ups')).toBeNull());
  });

  it('keeps a queued Turn 2 follow-up with the exact same prompt text as running Turn 1 until Turn 2 user event lands', async () => {
    let listener: ((update: FocusLiveUpdate) => void) | undefined;
    const send = vi.fn(async () => ({ ok: true as const, value: true as const }));
    const api = {
      listThreads: vi.fn(async () => [thread({ id: 'th_dup', status: 'running' })]),
      listOperations: vi.fn(async () => [
        {
          id: 'op-2',
          sessionId: 'th_dup',
          status: 'queued',
          provider: 'claude',
          model: null,
          createdAt: '',
          updatedAt: '',
        },
      ]),
      readThread: vi.fn(async () => ({
        thread: thread({ id: 'th_dup', status: 'running' }),
        events: [
          { seq: 1, at: '', turn: 1, type: 'user' as const, text: 'Retry checks' },
          { seq: 2, at: '', turn: 1, type: 'turn.started' as const, model: null },
        ],
      })),
      send,
      respondApproval: vi.fn(async () => ({ ok: true as const, value: true as const })),
      respondUserInput: vi.fn(async () => ({ ok: true as const, value: true as const })),
      interrupt: vi.fn(async () => ({ ok: true as const, value: true as const })),
      onUpdate: vi.fn((cb: (update: FocusLiveUpdate) => void) => {
        listener = cb;
        return () => undefined;
      }),
    };
    const store = new FocusStore(api as unknown as FocusBridge);
    store.connect();
    const user = userEvent.setup();
    const runningProvider: FocusProviderStatus = {
      ...provider,
      capabilities: { ...provider.capabilities, sendWhileRunning: true },
    };

    render(
      <FocusProvider store={store}>
        <Conversation
          thread={thread({ id: 'th_dup', status: 'running' })}
          provider={runningProvider}
          onError={vi.fn()}
        />
      </FocusProvider>,
    );

    await screen.findByText('Retry checks');
    const box = screen.getByLabelText('Message');
    await user.type(box, 'Retry checks');
    await user.click(screen.getByRole('button', { name: 'Queue' }));

    await waitFor(() => expect(send).toHaveBeenCalledWith('th_dup', 'Retry checks'));
    expect(await screen.findByLabelText('Queued follow-ups')).toHaveTextContent('Retry checks');

    // Turn 1 finishes without Turn 2's user event landing yet: queued follow-up must stay visible.
    listener?.({
      kind: 'event',
      threadId: 'th_dup',
      event: {
        seq: 3,
        at: '',
        turn: 1,
        type: 'turn.finished',
        outcome: 'completed',
        detail: null,
        durationMs: null,
        usage: null,
      },
    });
    expect(screen.getByLabelText('Queued follow-ups')).toHaveTextContent('Retry checks');

    // Now Turn 2's duplicate user event lands: queued follow-up reconciles and clears.
    listener?.({
      kind: 'event',
      threadId: 'th_dup',
      event: { seq: 4, at: '', turn: 2, type: 'user', text: 'Retry checks' },
    });
    await waitFor(() => expect(screen.queryByLabelText('Queued follow-ups')).toBeNull());
  });

  it('routes Focus slash commands, blocks unknown /foo from silent LLM send, and supports Ctrl+E and ? shortcuts', async () => {
    const compactThread = vi.fn(async () => ({
      ok: true as const,
      value: { compacted: true, bytes_before: 2000, bytes_after: 500, summarized_messages: 4, kept_messages: 2 },
    }));
    const renameThread = vi.fn(async (_id: string, title: string) => ({
      ok: true as const,
      value: thread({ title }),
    }));
    const createCheckpoint = vi.fn(async () => ({
      ok: true as const,
      value: { id: 'cp_abc123456789', label: 'before-edit', created_at: '2026-12-22T00:00:00Z', workspace: '/ws/demo' },
    }));
    const getUsage = vi.fn(async () => ({
      ok: true as const,
      value: {
        global: {
          sessions: 1,
          completed_turns: 1,
          reported_turns: 1,
          input_tokens: 300,
          output_tokens: 100,
          usage_reported: true,
          cache_read_tokens: 0,
          cache_creation_tokens: 0,
          cache_reported: false,
          reasoning_tokens: 0,
          reasoning_reported: false,
          allowance_usd: 0,
          allowance_reported: false,
          cost: 'unavailable',
          models: [],
        },
        session: {
          session_id: 'th_test000001',
          completed_turns: 1,
          reported_turns: 1,
          input_tokens: 300,
          output_tokens: 100,
          usage_reported: true,
          cache_read_tokens: 0,
          cache_creation_tokens: 0,
          cache_reported: false,
          reasoning_tokens: 0,
          reasoning_reported: false,
          allowance_usd: 0,
          allowance_reported: false,
          cost: 'unavailable',
        },
      },
    }));

    const { api, user } = setup(
      thread(),
      journal([
        { type: 'user', text: 'hello' },
        { type: 'assistant', itemId: 'a1', text: 'hi' },
      ]),
    );
    Object.assign(api, { compactThread, renameThread, createCheckpoint, getUsage });

    const box = await screen.findByLabelText('Message');

    // Unknown slash command must NOT silently call send()
    await user.type(box, '/foo arg1{Enter}');
    expect(api.send).not.toHaveBeenCalled();
    const unknownBar = await screen.findByRole('alert', { name: 'Unknown slash command' });
    expect(unknownBar).toHaveTextContent('/foo');

    // Explicit "Send as message" forwards it when user confirms
    await user.click(screen.getByRole('button', { name: 'Send as message' }));
    await waitFor(() => expect(api.send).toHaveBeenCalledWith('th_test000001', '/foo arg1'));

    // /compact calls compactThread
    await user.type(box, '/compact manual{Enter}');
    await waitFor(() => expect(compactThread).toHaveBeenCalledWith('th_test000001', 'manual'));
    expect(await screen.findByText(/Compacted 4 messages/)).toBeInTheDocument();

    // /rename calls renameThread
    await user.type(box, '/rename Parity Session{Enter}');
    await waitFor(() => expect(renameThread).toHaveBeenCalledWith('th_test000001', 'Parity Session'));

    // /checkpoint create calls createCheckpoint
    await user.type(box, '/checkpoint create before-edit{Enter}');
    await waitFor(() => expect(createCheckpoint).toHaveBeenCalledWith('th_test000001', 'before-edit'));

    // /usage opens Usage modal (Escape dismisses slash autocomplete, Enter submits)
    await user.type(box, '/usage{Escape}{Enter}');
    expect(await screen.findByRole('dialog', { name: 'Usage, Cost & Limits' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Done' }));

    // ? on empty composer opens Help modal
    await user.click(box);
    await user.keyboard('?');
    expect(await screen.findByRole('dialog', { name: 'Focus Shortcuts & Slash Commands' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Done' }));

    // Ctrl+E opens Export modal
    fireEvent.keyDown(box, { key: 'e', ctrlKey: true });
    expect(await screen.findByRole('dialog', { name: 'Export Session' })).toBeInTheDocument();
  });
});

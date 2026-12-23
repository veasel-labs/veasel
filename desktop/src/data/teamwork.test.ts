import { describe, expect, it, vi } from 'vitest';
import {
  approveWorkspaceEdit,
  cancelTeamworkRun,
  createTeamworkRun,
  getTeamworkRun,
  getWorkspaceEdit,
  holdTeamworkTask,
  integrateTeamworkRun,
  listTeamworkRuns,
  listWorkspaceEdits,
  mapPermissionModeToExecutionPolicy,
  parseTeamworkCommand,
  rejectWorkspaceEdit,
  releaseTeamworkTask,
  submitTeamworkInterview,
  subscribeTeamworkEvents,
  TEAMWORK_SSE_EVENT_TYPES,
} from './teamwork';

describe('parseTeamworkCommand', () => {
  it('returns null for non-teamwork inputs', () => {
    expect(parseTeamworkCommand('')).toBeNull();
    expect(parseTeamworkCommand('build a feature')).toBeNull();
    expect(parseTeamworkCommand('/teamworker hello')).toBeNull();
    expect(parseTeamworkCommand('please run /teamwork')).toBeNull();
  });

  it('parses bare /teamwork and empty prompt with skip flags', () => {
    expect(parseTeamworkCommand('/teamwork')).toEqual({
      kind: 'launch',
      prompt: '',
      skipInterview: false,
    });
    expect(parseTeamworkCommand('  /teamwork   ')).toEqual({
      kind: 'launch',
      prompt: '',
      skipInterview: false,
    });
    expect(parseTeamworkCommand('/teamwork --skip-interview')).toEqual({
      kind: 'launch',
      prompt: '',
      skipInterview: true,
    });
    expect(parseTeamworkCommand('/teamwork --fast --no-interview')).toEqual({
      kind: 'launch',
      prompt: '',
      skipInterview: true,
    });
  });

  it('parses status, cancel, and stop subcommands', () => {
    expect(parseTeamworkCommand('/teamwork status')).toEqual({ kind: 'status' });
    expect(parseTeamworkCommand('  /teamwork   status  ')).toEqual({ kind: 'status' });
    expect(parseTeamworkCommand('/teamwork cancel')).toEqual({ kind: 'cancel' });
    expect(parseTeamworkCommand('/teamwork stop')).toEqual({ kind: 'cancel' });
  });

  it('parses prompts and strips leading skip flags in any order', () => {
    expect(parseTeamworkCommand('/teamwork Add auth tests')).toEqual({
      kind: 'launch',
      prompt: 'Add auth tests',
      skipInterview: false,
    });
    expect(parseTeamworkCommand('/teamwork --skip-interview Add auth tests')).toEqual({
      kind: 'launch',
      prompt: 'Add auth tests',
      skipInterview: true,
    });
    expect(parseTeamworkCommand('/teamwork --fast --no-interview Add auth\nwith tests')).toEqual({
      kind: 'launch',
      prompt: 'Add auth\nwith tests',
      skipInterview: true,
    });
    expect(parseTeamworkCommand('/teamwork --runner colibri Triage all PRs')).toEqual({
      kind: 'launch',
      prompt: 'Triage all PRs',
      skipInterview: false,
      runnerTarget: 'colibri',
    });
    expect(parseTeamworkCommand('/teamwork --fast --node=pelicano Render trailer')).toEqual({
      kind: 'launch',
      prompt: 'Render trailer',
      skipInterview: true,
      runnerTarget: 'pelicano',
    });
  });
});

describe('mapPermissionModeToExecutionPolicy', () => {
  it('maps Focus permission modes onto valid teamwork execution policies', () => {
    expect(mapPermissionModeToExecutionPolicy('ask')).toBe('ask');
    expect(mapPermissionModeToExecutionPolicy('accept-edits')).toBe('auto-edit');
    expect(mapPermissionModeToExecutionPolicy('plan')).toBe('ask');
    expect(mapPermissionModeToExecutionPolicy('bypass')).toBe('auto-edit');
    expect(mapPermissionModeToExecutionPolicy('bypass', { allowAutonomous: true })).toBe('sandbox-auto');
  });
});

describe('teamwork and workspace edits HTTP helpers', () => {
  it('calls the teamwork endpoints with expected methods and payloads', async () => {
    const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) => ({
      ok: true,
      status: 200,
      json: async () => ({ session_id: 'sess-1', active: null, runs: [] }),
    }));
    const opts = { baseUrl: 'http://127.0.0.1:4097/', fetch: fetchMock };

    await listTeamworkRuns('sess-1', opts);
    expect(fetchMock).toHaveBeenLastCalledWith(
      'http://127.0.0.1:4097/v1/sessions/sess-1/teamwork',
      expect.objectContaining({ headers: expect.objectContaining({ Accept: 'application/json' }) }),
    );

    await getTeamworkRun('sess-1', 'team-1', opts);
    expect(fetchMock).toHaveBeenLastCalledWith(
      'http://127.0.0.1:4097/v1/sessions/sess-1/teamwork/team-1',
      expect.anything(),
    );

    await createTeamworkRun('sess-1', { prompt: 'Ship it', skip_interview: false, runner_target: 'colibri' }, opts);
    expect(fetchMock).toHaveBeenLastCalledWith(
      'http://127.0.0.1:4097/v1/sessions/sess-1/teamwork',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ prompt: 'Ship it', skip_interview: false, runner_target: 'colibri' }),
      }),
    );

    await submitTeamworkInterview(
      'sess-1',
      'team-1',
      { action: 'answer', answers: [{ question_id: 'q1', answer: 'Yes' }] },
      opts,
    );
    expect(fetchMock).toHaveBeenLastCalledWith(
      'http://127.0.0.1:4097/v1/sessions/sess-1/teamwork/team-1/interview',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ action: 'answer', answers: [{ question_id: 'q1', answer: 'Yes' }] }),
      }),
    );

    await cancelTeamworkRun('sess-1', 'team-1', opts);
    expect(fetchMock).toHaveBeenLastCalledWith(
      'http://127.0.0.1:4097/v1/sessions/sess-1/teamwork/team-1/cancel',
      expect.objectContaining({ method: 'POST' }),
    );

    await integrateTeamworkRun('sess-1', 'team-1', opts);
    expect(fetchMock).toHaveBeenLastCalledWith(
      'http://127.0.0.1:4097/v1/sessions/sess-1/teamwork/team-1/integrate',
      expect.objectContaining({ method: 'POST' }),
    );

    await holdTeamworkTask('sess-1', 'team-1', 'task-7', 'Wait for schema review', opts);
    expect(fetchMock).toHaveBeenLastCalledWith(
      'http://127.0.0.1:4097/v1/sessions/sess-1/teamwork/team-1/tasks/task-7/hold',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ reason: 'Wait for schema review' }),
      }),
    );

    await releaseTeamworkTask('sess-1', 'team-1', 'task-7', opts);
    expect(fetchMock).toHaveBeenLastCalledWith(
      'http://127.0.0.1:4097/v1/sessions/sess-1/teamwork/team-1/tasks/task-7/release',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('calls workspace edits endpoints and surfaces server error messages', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [{ id: 'ed-1', path: 'src/a.ts', status: 'pending', created_at: '', updated_at: '' }],
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'ed-1', session_id: 'sess-1', path: 'src/a.ts', diff: '+ok', status: 'pending' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'ed-1', status: 'applied' }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 409,
        json: async () => ({ error: 'Workspace edit is missing or no longer awaiting approval' }),
      });

    const opts = { baseUrl: 'http://127.0.0.1:4097', fetch: fetchMock };
    const edits = await listWorkspaceEdits('sess-1', opts);
    expect(edits).toHaveLength(1);
    expect(edits[0]?.id).toBe('ed-1');

    const proposal = await getWorkspaceEdit('sess-1', 'ed-1', opts);
    expect(proposal.diff).toBe('+ok');

    const approved = await approveWorkspaceEdit('sess-1', 'ed-1', opts);
    expect(approved.status).toBe('applied');

    await expect(rejectWorkspaceEdit('sess-1', 'ed-1', opts)).rejects.toThrow(
      'Workspace edit is missing or no longer awaiting approval',
    );
  });
});

describe('subscribeTeamworkEvents', () => {
  it('subscribes explicitly via addEventListener to all teamwork.* SSE events and filters by session_id', () => {
    const listeners = new Map<string, Set<(e: Event) => void>>();
    const close = vi.fn();
    class FakeEventSource {
      constructor(public readonly url: string) {}
      addEventListener(type: string, cb: (e: Event) => void) {
        const set = listeners.get(type) ?? new Set();
        set.add(cb);
        listeners.set(type, set);
      }
      removeEventListener(type: string, cb: (e: Event) => void) {
        listeners.get(type)?.delete(cb);
      }
      close() {
        close();
      }
    }

    const onEvent = vi.fn();
    const unsub = subscribeTeamworkEvents(
      'http://127.0.0.1:4097',
      'sess-target',
      onEvent,
      FakeEventSource as unknown as typeof EventSource,
    );

    expect([...listeners.keys()].sort()).toEqual([...TEAMWORK_SSE_EVENT_TYPES].sort());

    const emit = (type: string, payload: unknown) => {
      for (const cb of listeners.get(type) ?? []) {
        cb({ data: JSON.stringify(payload) } as unknown as Event);
      }
    };

    emit('teamwork.started', { session_id: 'sess-other', data: { teamwork_id: 't1' } });
    emit('teamwork.started', { data: { teamwork_id: 't1' } });
    emit('teamwork.started', { session_id: '', data: { teamwork_id: 't1' } });
    expect(onEvent).not.toHaveBeenCalled();

    expect(TEAMWORK_SSE_EVENT_TYPES).toContain('teamwork.ready_to_merge');
    expect(TEAMWORK_SSE_EVENT_TYPES).toContain('teamwork.recovered');
    expect(parseTeamworkCommand('/Teamwork Status')).toEqual({ kind: 'status' });
    expect(parseTeamworkCommand('/teamwork --Skip-Interview Fix Auth')).toEqual({
      kind: 'launch',
      skipInterview: true,
      prompt: 'Fix Auth',
    });

    for (const type of TEAMWORK_SSE_EVENT_TYPES) {
      emit(type, { session_id: 'sess-target', data: { teamwork_id: 't1' } });
    }
    expect(onEvent).toHaveBeenCalledTimes(TEAMWORK_SSE_EVENT_TYPES.length);

    unsub();
    expect(close).toHaveBeenCalledTimes(1);
    for (const type of TEAMWORK_SSE_EVENT_TYPES) {
      expect(listeners.get(type)?.size ?? 0).toBe(0);
    }
  });
});

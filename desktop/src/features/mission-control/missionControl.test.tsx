import { describe, expect, it, vi } from 'vitest';
import type { FocusThread } from '../../types/focus';
import { decideMissionApproval, fetchMissionControlSnapshot } from './missionControlApi';

vi.mock('../../data/veasel-focus', () => ({
  resolveVeaselBackendUrl: async () => 'http://127.0.0.1:4097',
}));

function makeThread(id: string, cwd: string): FocusThread {
  return {
    id,
    title: `Session ${id}`,
    workspace: cwd,
    projectName: 'veasel',
    cwd,
    provider: 'claude',
    model: 'claude-sonnet',
    resolvedModel: 'claude-sonnet',
    permissionMode: 'ask',
    providerSessionId: null,
    status: 'awaiting-approval',
    createdAt: '2026-12-14T15:00:00Z',
    updatedAt: '2026-12-14T16:00:00Z',
    turns: 1,
    lastError: null,
    usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, costUsd: null },
  };
}

describe('Mission Control live API aggregation', () => {
  it('collects live health, goals, approvals, teamwork, worktrees, and providers without inventing metrics', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/v1/health')) {
        return new Response(JSON.stringify({ status: 'ok', version: '0.129.2' }), { status: 200 });
      }
      if (url.endsWith('/v1/goals')) {
        return new Response(JSON.stringify([{ id: 'goal-1', title: 'Ship IDE', status: 'active' }]), { status: 200 });
      }
      if (url.endsWith('/v1/goals/goal-1/tasks')) {
        return new Response(
          JSON.stringify({
            tasks: [
              { id: 't1', status: 'completed' },
              { id: 't2', status: 'running' },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/v1/providers/cli')) {
        return new Response(
          JSON.stringify([
            {
              id: 'claude-code',
              name: 'Claude Code',
              exec: 'claude',
              protocol: 'stream-json',
              installed: true,
              version: '2.0.0',
              auth_probe_present: true,
              auth_state: 'verified',
              auth_method: 'oauth',
              account_mode: 'user',
              auth_error: '',
              permission_modes: ['ask'],
              session_resume_verified: true,
              usage_reporting: 'reported',
              launchable: true,
            },
          ]),
          { status: 200 },
        );
      }
      if (url.endsWith('/v1/config/models')) {
        return new Response(
          JSON.stringify({
            default_provider: 'anthropic',
            providers: [{ id: 'anthropic', default_model: 'claude-sonnet', configured: true }],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/v1/usage')) {
        return new Response(JSON.stringify({ reported: false, input_tokens: 0, output_tokens: 0 }), { status: 200 });
      }
      if (url.endsWith('/cli-approvals')) {
        return new Response(
          JSON.stringify([{ id: 'req-1', tool_name: 'bash', command: 'v test .', status: 'pending' }]),
          { status: 200 },
        );
      }
      if (url.endsWith('/workspace/edits')) {
        return new Response(
          JSON.stringify([
            { id: 'ed-1', path: 'api.v', status: 'pending' },
            { id: 'ed-done', path: 'old.v', status: 'applied' },
          ]),
          { status: 200 },
        );
      }
      if (url.endsWith('/workspace/git/worktrees')) {
        return new Response(
          JSON.stringify({
            worktrees: [
              { path: '/repo/main', branch: 'main', head: 'a9047eab', locked: false, missing: false, is_main: true },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    const snapshot = await fetchMissionControlSnapshot(
      [makeThread('s1', '/repo/main')],
      fetcher as unknown as typeof fetch,
    );

    expect(snapshot.health).toEqual({ online: true, version: '0.129.2', status: 'ok' });
    expect(snapshot.goals).toEqual([
      expect.objectContaining({ id: 'goal-1', title: 'Ship IDE', taskCount: 2, completedTaskCount: 1 }),
    ]);
    expect(snapshot.approvals).toHaveLength(2);
    expect(snapshot.approvals.map((a) => `${a.kind}:${a.id}`)).toEqual(['cli:req-1', 'edit:ed-1']);
    expect(snapshot.worktrees).toHaveLength(1);
    expect(snapshot.cliProviders).toHaveLength(1);
    expect(snapshot.directProviders).toEqual([
      { provider: 'anthropic', model: 'claude-sonnet', configured: true, isDefault: true },
    ]);
    expect(snapshot.usage.reported).toBe(false);
  });

  it('routes workspace edit approval through review then approve endpoints', async () => {
    const calls: string[] = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${String(input)}`);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    await decideMissionApproval(
      {
        id: 'ed-1',
        sessionId: 's1',
        sessionTitle: 'Session s1',
        kind: 'edit',
        title: 'Edit api.v',
        detail: 'Pending',
      },
      'approve',
      fetcher as unknown as typeof fetch,
    );

    expect(calls).toEqual([
      'GET http://127.0.0.1:4097/v1/sessions/s1/workspace/edits/ed-1',
      'POST http://127.0.0.1:4097/v1/sessions/s1/workspace/edits/ed-1/approve',
    ]);
  });
});

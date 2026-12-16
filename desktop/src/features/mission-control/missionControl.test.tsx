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
      if (url.includes('/v1/attention')) {
        return new Response(
          JSON.stringify({
            ok: true,
            items: [
              {
                id: 'cli:s1:req-1',
                kind: 'cli',
                scope_id: 's1',
                item_id: 'req-1',
                title: 'bash',
                summary: 'v test .',
                status: 'pending',
                priority: 1,
                revision_hash: 'rev123',
                source_route: '/v1/sessions/s1/cli-approvals/req-1',
                created_at: '2026-12-15T00:00:00Z',
              },
              {
                id: 'edit:s1:ed-1',
                kind: 'edit',
                scope_id: 's1',
                item_id: 'ed-1',
                title: 'Edit api.v',
                summary: 'Pending workspace edit',
                status: 'pending',
                priority: 2,
                revision_hash: 'reved1',
                source_route: '/v1/sessions/s1/workspace/edits/ed-1',
                created_at: '2026-12-15T00:00:01Z',
              },
            ],
          }),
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
    expect(snapshot.approvals[0]?.revisionHash).toBe('rev123');
    expect(snapshot.worktrees).toHaveLength(1);
    expect(snapshot.cliProviders).toHaveLength(1);
    expect(snapshot.directProviders).toEqual([
      { provider: 'anthropic', model: 'claude-sonnet', configured: true, isDefault: true },
    ]);
    expect(snapshot.usage.reported).toBe(false);
  });

  it('submits expected_revision_hash to /v1/attention/:id/decide when attentionId is present', async () => {
    const calls: Array<{ url: string; body?: string }> = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: `${init?.method ?? 'GET'} ${String(input)}`,
        body: init?.body ? String(init.body) : undefined,
      });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    await decideMissionApproval(
      {
        id: 'camp-1',
        attentionId: 'social_publish:ulises:camp-1',
        sessionId: 'ulises',
        sessionTitle: 'Launch',
        kind: 'social_publish',
        title: 'Publish thread',
        detail: 'Ready',
        revisionHash: 'hash_abc',
      },
      'approve',
      fetcher as unknown as typeof fetch,
      '/ws',
    );

    expect(calls[0]?.url).toBe('POST http://127.0.0.1:4097/v1/attention/social_publish%3Aulises%3Acamp-1/decide');
    expect(calls[0]?.body).toBe('{"decision":"approve","expected_revision_hash":"hash_abc","workspace":"/ws"}');
  });

  it('routes legacy workspace edit approval through review then approve endpoints', async () => {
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

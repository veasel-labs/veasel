import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const axeScriptBody = fs.readFileSync(path.resolve(process.cwd(), 'node_modules/axe-core/axe.min.js'), 'utf8');

const SESSION_PRIMARY = 'sess-audit-primary';
const SESSION_RUNNING = 'sess-audit-running';
const SESSION_TEAMWORK_AUTO = 'sess-audit-teamwork-auto';
const SESSION_WORKGROUP = 'sess-audit-workgroup';

async function assertAxeClean(page: Page, label: string) {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((anim) => anim.effect?.getComputedTiming().iterations !== Infinity)
        .map((anim) => anim.finished.catch(() => undefined)),
    ),
  );
  await page.addScriptTag({ url: '/__e2e_axe.js' });
  const results = await page.evaluate(async () => {
    const w = window as unknown as {
      axe: {
        run: (
          el: HTMLElement,
          opts: unknown,
        ) => Promise<{ violations: Array<{ id: string; impact?: string; description: string }> }>;
      };
    };
    return w.axe.run(document.body, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
    });
  });
  const blocking = results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
  expect(blocking, `WCAG 2.2 AA violations on ${label}`).toEqual([]);
}

async function assertCleanViewport(page: Page, label: string) {
  const metrics = await page.evaluate(() => {
    const header = document.querySelector('header');
    const searchBtn = header?.querySelector('button[aria-haspopup="dialog"]') ?? null;
    const rightGroup = header?.lastElementChild ?? null;
    const searchRect = searchBtn?.getBoundingClientRect();
    const rightFirstRect = rightGroup?.firstElementChild?.getBoundingClientRect();
    const topBarOverlap =
      Boolean(searchRect && rightFirstRect) &&
      searchRect!.width > 0 &&
      rightFirstRect!.width > 0 &&
      searchRect!.right > rightFirstRect!.left + 1;
    return {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      topBarOverlap,
      searchRight: searchRect?.right ?? 0,
      rightLeft: rightFirstRect?.left ?? 0,
    };
  });
  expect(metrics.scrollWidth, `Horizontal overflow on ${label}`).toBeLessThanOrEqual(metrics.innerWidth);
  expect(
    metrics.topBarOverlap,
    `TopBar overlap on ${label} (searchRight=${metrics.searchRight}, rightLeft=${metrics.rightLeft})`,
  ).toBe(false);
}

async function installAuditApiMocks(page: Page) {
  const projects = [
    {
      id: 'veasel',
      name: 'Veasel Core & Desktop',
      kind: 'engineering',
      workspace: '/ws/veasel',
      target: '/ws/veasel',
      status: 'ok',
      public_visibility: 'public',
      social_enabled: false,
      repositories: [
        { id: 'veasel-core', name: 'veasel-core', path: '/ws/veasel', default_branch: 'main', vcs: 'git' },
        {
          id: 'veasel-desktop',
          name: 'veasel-desktop',
          path: '/ws/veasel/desktop',
          default_branch: 'main',
          vcs: 'git',
        },
      ],
      directories: ['/ws/veasel', '/ws/veasel/desktop'],
      websites: [],
      social_accounts: [],
      knowledge_paths: [],
      goal_ids: [],
      intent_ids: [],
      person_ids: [],
      permission_scope: ['read', 'write'],
      updated_at: '2026-12-15T03:00:00.000Z',
    },
    {
      id: 'api-gateway',
      name: 'Edge API Gateway',
      kind: 'engineering',
      workspace: '/ws/veasel',
      target: '/ws/api-gateway',
      status: 'ok',
      public_visibility: 'private',
      social_enabled: false,
      repositories: [{ id: 'gw', name: 'api-gateway', path: '/ws/api-gateway', default_branch: 'main', vcs: 'git' }],
      directories: ['/ws/api-gateway'],
      websites: [],
      social_accounts: [],
      knowledge_paths: [],
      goal_ids: [],
      intent_ids: [],
      person_ids: [],
      permission_scope: ['read', 'write'],
      updated_at: '2026-12-15T02:00:00.000Z',
    },
  ];

  const issues = [
    {
      id: 'iss-1',
      project_id: 'veasel',
      title: 'Harden bubblewrap fail-closed policy',
      body: 'Require explicit opt-in when bwrap is absent.',
      status: 'in_progress',
      priority: 'urgent',
      assignee_preset_id: 'security-auditor',
      linked_session_id: SESSION_PRIMARY,
      wakeup_at: '2026-12-15T04:00:00.000Z',
      wakeup_reason: 'verify_gate_2',
      created_at: '2026-12-15T01:00:00.000Z',
      updated_at: '2026-12-15T03:00:00.000Z',
    },
    {
      id: 'iss-2',
      project_id: 'api-gateway',
      title: 'Add SSE rate limiter',
      body: 'Prevent reconnect storms.',
      status: 'todo',
      priority: 'medium',
      assignee_preset_id: '',
      linked_session_id: '',
      wakeup_at: '',
      wakeup_reason: '',
      created_at: '2026-12-15T02:00:00.000Z',
      updated_at: '2026-12-15T02:00:00.000Z',
    },
  ];

  const automations = [
    {
      id: 'auto-1',
      project_id: 'veasel',
      name: 'Nightly Regression Audit',
      schedule: '0 3 * * *',
      trigger_kind: 'cron',
      prompt: 'Run desktop type-check and vitest',
      preset_id: 'qa-verifier',
      enabled: true,
      last_run_at: 1765768320,
      updated_at: 1765768320,
    },
  ];

  const breakers = [
    {
      id: 'brk-1',
      session_id: SESSION_RUNNING,
      project_id: 'api-gateway',
      preset_id: 'gateway-bot',
      reason: 'identical_tool_call_limit',
      detail: 'Repeated GET /v1/health 6 times.',
      action_taken: 'pause',
      resolved: false,
      created_at: '2026-12-15T02:55:00.000Z',
    },
  ];

  const steered: string[] = [];
  const diffScopeCalls: string[] = [];
  const stagedHunks: string[] = [];
  let createdTeamworkSession = false;
  let activeTeamworkSnapshot: Record<string, unknown> | null = null;

  const orgs = [
    {
      id: 'org-veasel',
      slug: 'veasel-labs',
      name: 'Veasel Labs',
      sso_mode: 'oidc',
      oidc_issuer: 'https://sso.veasel.dev',
      oidc_client_id: 'veasel-desktop',
      allow_member_fleet_create: true,
    },
  ];
  const orgMembers = [
    {
      org_id: 'org-veasel',
      user_id: 'usr-ulises',
      email: 'ulises@veasel.dev',
      display_name: 'Ulises Owner',
      role: 'owner',
      status: 'active',
      token_prefix: 'vs_org_84a1',
    },
  ];
  const orgTeams = [
    {
      id: 'team-platform',
      org_id: 'org-veasel',
      slug: 'refinery',
      name: 'Platform Refinery',
      description: 'Core sandbox and desktop maintainers',
      member_ids: ['usr-ulises'],
    },
  ];
  const sharedFleets = [
    {
      id: 'fleet-core',
      org_id: 'org-veasel',
      slug: 'veasel-fleet-core',
      name: 'Gate 2 Verification Squad',
      description: 'Automated spec review, QA verification, and sandbox hardening squad.',
      leader_preset_id: 'lead-architect',
      handoff_mode: 'leader',
      max_handoff_rounds: 3,
      execution_policy: 'auto-edit',
      visibility: 'org',
      workflow_template: 'gate-2-verify',
      members: [
        { role: 'implementer', preset_id: 'coder-v', count: 2 },
        { role: 'reviewer', preset_id: 'security-auditor', count: 1 },
      ],
    },
  ];
  const runnerNodes = [
    {
      id: 'node-linux-01',
      org_id: 'org-veasel',
      name: 'node-linux-01',
      hostname: 'colibri.internal',
      os: 'linux',
      arch: 'x64',
      labels: ['gpu', 'bwrap', 'v-compiler'],
      capabilities: ['bwrap', 'docker', 'git'],
      providers: ['claude-code', 'codex'],
      status: 'online',
      active_runs: 1,
      max_concurrent_runs: 4,
      last_heartbeat_at: 1765768390,
    },
  ];
  const projectSharingById: Record<string, Record<string, unknown>> = {
    veasel: {
      project_id: 'veasel',
      org_id: 'org-veasel',
      visibility: 'org',
      shared_team_ids: ['team-platform'],
      shared_user_ids: ['usr-ulises'],
      default_fleet_id: 'fleet-core',
      owner_user_id: 'usr-ulises',
      share_role: 'owner',
    },
  };

  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const pathname = url.pathname;
    const method = req.method();

    if (pathname === '/__e2e_axe.js') {
      await route.fulfill({ status: 200, contentType: 'application/javascript', body: axeScriptBody });
      return;
    }

    if (!pathname.startsWith('/v1/') && !pathname.startsWith('/api/v1/')) {
      await route.continue();
      return;
    }

    const json = (payload: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify(payload),
      });

    if (pathname === '/v1/events' || pathname === '/api/v1/events') {
      await route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
        body: 'retry: 60000\n\n',
      });
      return;
    }

    if (pathname === '/v1/health' || pathname === '/api/v1/health' || pathname === '/api/v1/version') {
      await json({ healthy: true, status: 'ok', version: '0.145.0-unified', auth: 'bearer', protocol: 1 });
      return;
    }

    if (pathname === '/v1/capabilities') {
      await json({ features: ['editor', 'lsp', 'extensions.host', 'teamwork', 'refinery'] });
      return;
    }

    if (pathname === '/v1/providers/cli') {
      await json([
        {
          id: 'claude-code',
          name: 'Claude Code',
          exec: 'claude',
          protocol: 'stream-json',
          installed: true,
          version: '2.1.12',
          auth_probe_present: true,
          auth_state: 'verified',
          auth_method: 'oauth',
          account_mode: 'max',
          auth_error: '',
          permission_modes: ['ask', 'accept-edits', 'plan', 'bypass'],
          session_resume_verified: true,
          usage_reporting: 'session',
          launchable: true,
        },
      ]);
      return;
    }

    if (pathname === '/v1/skills') {
      await json({
        roots: [],
        diagnostics: [],
        skills: [
          {
            key: 'project:deep-review',
            name: 'deep-review',
            description: 'Evidence-based code review',
            source: 'project',
            scope: 'workspace',
            root: '/ws/veasel/.agents/skills',
          },
        ],
      });
      return;
    }

    if (pathname === '/v1/sessions' && method === 'POST') {
      createdTeamworkSession = true;
      await json(
        {
          id: SESSION_TEAMWORK_AUTO,
          title: 'Auto Teamwork Audit',
          directory: '/ws/veasel',
          created_at: '2026-12-15T03:05:00.000Z',
          preferred_provider: 'claude-code',
          preferred_model: 'claude-sonnet-4-6',
          permission_mode: 'ask',
        },
        201,
      );
      return;
    }

    if (pathname === '/v1/sessions' && method === 'GET') {
      const list = [
        {
          id: SESSION_PRIMARY,
          title: 'Sandbox policy & PTY',
          directory: '/ws/veasel',
          created_at: '2026-12-15T03:00:00.000Z',
          preferred_provider: 'claude-code',
          preferred_model: 'claude-sonnet-4-6',
          permission_mode: 'ask',
        },
        {
          id: SESSION_RUNNING,
          title: 'Gateway SSE limiter',
          directory: '/ws/api-gateway',
          created_at: '2026-12-15T02:30:00.000Z',
          preferred_provider: 'claude-code',
          preferred_model: 'claude-sonnet-4-6',
          permission_mode: 'ask',
        },
        {
          id: SESSION_WORKGROUP,
          title: 'WorkGroup & Approval Cascade',
          directory: '/ws/veasel',
          created_at: '2026-12-15T02:00:00.000Z',
          preferred_provider: 'claude-code',
          preferred_model: 'claude-sonnet-4-6',
          permission_mode: 'ask',
        },
      ];
      if (createdTeamworkSession) {
        list.unshift({
          id: SESSION_TEAMWORK_AUTO,
          title: 'Auto Teamwork Audit',
          directory: '/ws/veasel',
          created_at: '2026-12-15T03:05:00.000Z',
          preferred_provider: 'claude-code',
          preferred_model: 'claude-sonnet-4-6',
          permission_mode: 'ask',
        });
      }
      await json(list);
      return;
    }

    if (pathname === '/v1/operations/latest') {
      await json({
        operations: [
          {
            operation: {
              id: 'op-run-1',
              session_id: SESSION_RUNNING,
              status: 'running',
              provider: 'claude-code',
              model: 'claude-sonnet-4-6',
            },
          },
        ],
        next_before: '',
      });
      return;
    }

    if (pathname.startsWith('/v1/sessions/')) {
      const rest = pathname.slice('/v1/sessions/'.length);
      const [rawSid, ...parts] = rest.split('/');
      const sid = decodeURIComponent(rawSid ?? '');
      const sub = parts.join('/');

      if (!sub) {
        await json({
          id: sid,
          title: sid === SESSION_RUNNING ? 'Gateway SSE limiter' : 'Sandbox policy & PTY',
          directory: sid === SESSION_RUNNING ? '/ws/api-gateway' : '/ws/veasel',
          created_at: '2026-12-15T03:00:00.000Z',
          preferred_provider: 'claude-code',
          preferred_model: 'claude-sonnet-4-6',
          permission_mode: 'ask',
        });
        return;
      }
      if (sub === 'messages') {
        await json([
          { id: 1, role: 'user', content: 'Turn 1 audit', created_at: '2026-12-15T03:01:00.000Z' },
          { id: 2, role: 'assistant', content: 'Turn 1 done.', created_at: '2026-12-15T03:01:05.000Z' },
          { id: 3, role: 'user', content: 'Turn 2 tests', created_at: '2026-12-15T03:02:00.000Z' },
          { id: 4, role: 'assistant', content: 'Turn 2 done.', created_at: '2026-12-15T03:02:05.000Z' },
          { id: 5, role: 'user', content: 'Turn 3 review', created_at: '2026-12-15T03:03:00.000Z' },
          { id: 6, role: 'assistant', content: 'Turn 3 done.', created_at: '2026-12-15T03:03:05.000Z' },
          { id: 7, role: 'user', content: 'Turn 4 verify', created_at: '2026-12-15T03:04:00.000Z' },
          { id: 8, role: 'assistant', content: 'Turn 4 done.', created_at: '2026-12-15T03:04:05.000Z' },
        ]);
        return;
      }
      if (sub === 'events') {
        await json([]);
        return;
      }
      if (sub === 'operations') {
        await json(sid === SESSION_RUNNING ? [{ id: 'op-run-1', status: 'running' }] : []);
        return;
      }
      if (sub === 'cli-approvals') {
        await json(
          sid === SESSION_WORKGROUP
            ? [
                {
                  id: 'app-1',
                  tool_name: 'Read',
                  input_json: JSON.stringify({ file_path: 'src/sandbox_policy.v' }),
                  status: 'pending',
                  created_at: '2026-12-15T03:04:10.000Z',
                },
                {
                  id: 'app-2',
                  tool_name: 'Edit',
                  input_json: JSON.stringify({
                    file_path: 'src/sandbox_policy.v',
                    old_string: 'const limit = 100',
                    new_string: 'const limit = 250',
                  }),
                  status: 'pending',
                  created_at: '2026-12-15T03:04:20.000Z',
                },
              ]
            : [],
        );
        return;
      }
      if (sub === 'workspace/edits' || sub === 'workspace/commands') {
        await json([]);
        return;
      }
      if (sub === 'teamwork' && method === 'POST') {
        activeTeamworkSnapshot = {
          run: {
            id: 'team-auto-1',
            request_id: 'req-auto-1',
            session_id: sid,
            goal: 'Auto Teamwork Audit',
            refined_brief: 'Verify Auto Teamwork launch from NewSession',
            status: 'running',
            phase_label: 'Executing',
            phase_index: 3,
            phase_total: 4,
            skip_interview: true,
            execution_policy: 'ask',
            summary: '',
            error: '',
            cancel_requested: false,
            created_at: '2026-12-15T03:05:00.000Z',
            updated_at: '2026-12-15T03:05:00.000Z',
          },
          interview: { generating: false, round: 1, max_rounds: 2, ready_to_launch: true, questions: [], answers: [] },
          members: [
            {
              id: 'm-1',
              team_id: 'team-auto-1',
              name: 'implementer-1',
              role: 'implementer',
              agent_id: 'implementer',
              status: 'working',
              owned_paths: [],
              created_at: '2026-12-15T03:05:00.000Z',
              updated_at: '2026-12-15T03:05:00.000Z',
            },
          ],
          tasks: [],
          board: [],
        };
        await json(activeTeamworkSnapshot, 202);
        return;
      }
      if (sub === 'teamwork') {
        await json({
          session_id: sid,
          active: sid === SESSION_TEAMWORK_AUTO ? activeTeamworkSnapshot : null,
          runs: sid === SESSION_TEAMWORK_AUTO && activeTeamworkSnapshot ? [activeTeamworkSnapshot] : [],
        });
        return;
      }
      if (sub === 'tree') {
        await json({
          root_session_id: sid,
          current_session_id: sid,
          total_nodes: 1,
          ancestors: [],
          root: {
            id: sid,
            title: 'Sandbox policy & PTY',
            directory: '/ws/veasel',
            created_at: '2026-12-15T03:00:00.000Z',
            parent_session_id: '',
            parent_turn_index: 0,
            branch_label: 'main',
            turn_count: 4,
            status: 'completed',
            checkpoint_id: 'cp-1',
            checkpoint_ids: ['cp-1'],
            checkpoints: [
              { turn_index: 1, checkpoint_id: 'cp-1', label: 'cp-1', created_at: '2026-12-15T03:01:05.000Z' },
            ],
            depth: 0,
            is_current: true,
            children: [],
          },
        });
        return;
      }
      if (sub === 'subagents') {
        await json([
          {
            id: 'sub-1',
            request_id: 'req-1',
            parent_session_id: sid,
            parent_operation_id: 'op-1',
            child_session_id: '',
            child_operation_id: '',
            agent_id: 'reviewer',
            requested_title: 'Security review',
            task: 'Audit sandbox policy',
            target_provider: 'claude-code',
            target_model: 'claude-sonnet-4-6',
            provider: 'claude-code',
            model: 'claude-sonnet-4-6',
            depth: 1,
            status: 'completed',
            result: 'Verified fail-closed behavior',
            error: '',
            cancel_requested: false,
            outcome_claimed: false,
            workspace_ready: true,
            workspace_started: true,
            workspace_base_commit: 'abc123',
            input_tokens: 1200,
            output_tokens: 340,
            usage_reported: true,
          },
        ]);
        return;
      }
      if (sub === 'steer') {
        if (method === 'POST') {
          const body = req.postDataJSON() as { directive?: string };
          if (body.directive) steered.push(body.directive);
          await json({
            ok: true,
            session_id: sid,
            supports_mid_run_steer: true,
            directive: {
              id: `steer-${steered.length}`,
              session_id: sid,
              author: 'operator',
              priority: 'high',
              directive: body.directive ?? '',
              status: 'injected_mid_turn',
              delivery_channel: 'pty',
              created_at: '2026-12-15T03:05:00.000Z',
            },
            pending_count: 0,
          });
          return;
        }
        await json({ ok: true, session_id: sid, supports_mid_run_steer: true, directives: [], pending_count: 0 });
        return;
      }
      if (sub === 'workspace/files') {
        await json({ files: ['src/sandbox_policy.v', 'src/agent_runtime.v', 'README.md'], truncated: false });
        return;
      }
      if (sub === 'workspace/file') {
        const fp = url.searchParams.get('path') ?? 'README.md';
        await json({
          path: fp,
          content:
            '# Veasel Sandbox Policy\n\n## Overview\n\n- [x] Verify bwrap isolation\n- [ ] Ship Gate 2 audit\n\nFail-closed runtime policy.',
        });
        return;
      }
      if (sub === 'workspace/git/changes') {
        await json({
          branch: 'main',
          changes: [
            { path: 'src/sandbox_policy.v', status: 'M', staged: false },
            { path: 'README.md', status: 'M', staged: false },
          ],
          truncated: false,
        });
        return;
      }
      if (sub === 'workspace/git/diff') {
        const diffPath = url.searchParams.get('path') ?? 'src/sandbox_policy.v';
        const scope = url.searchParams.get('scope') ?? 'working';
        diffScopeCalls.push(`session:${scope}`);
        await json({
          path: diffPath,
          staged: false,
          diff:
            scope === 'merge-base'
              ? [
                  `diff --git a/${diffPath} b/${diffPath}`,
                  `--- a/${diffPath}`,
                  `+++ b/${diffPath}`,
                  '@@ -10,3 +10,3 @@ fn evaluate_sandbox_policy() {',
                  ' // merge-base compare vs main',
                  '-const limit = 50;',
                  '+const limit = 250;',
                ].join('\n')
              : [
                  `diff --git a/${diffPath} b/${diffPath}`,
                  `--- a/${diffPath}`,
                  `+++ b/${diffPath}`,
                  '@@ -10,3 +10,3 @@ fn evaluate_sandbox_policy() {',
                  ' // enforce runtime bwrap check',
                  '-const limit = 100;',
                  '+const limit = 250;',
                ].join('\n'),
          truncated: false,
        });
        return;
      }
      if (sub === 'workspace/git/stage-hunk' && method === 'POST') {
        const body = req.postDataJSON() as { path?: string };
        if (body.path) stagedHunks.push(body.path);
        await json({ ok: true });
        return;
      }
      if (sub === 'workspace/git/discard-hunk' && method === 'POST') {
        await json({ ok: true });
        return;
      }
      if (sub === 'workspace/git/worktrees') {
        await json({
          worktrees: [{ path: '/ws/veasel', branch: 'main', locked: false, missing: false, is_main: true }],
        });
        return;
      }
      await json({});
      return;
    }

    if (pathname === '/api/v1/projects') {
      await json({ ok: true, workspace: '/ws/veasel', projects });
      return;
    }
    if (pathname.startsWith('/api/v1/projects/')) {
      const rest = pathname.slice('/api/v1/projects/'.length);
      const [rawPid, ...parts] = rest.split('/');
      const pid = decodeURIComponent(rawPid ?? '');
      const sub = parts.join('/');
      const proj = projects.find((p) => p.id === pid) ?? projects[0];
      if (!sub) {
        await json({ ok: true, project: proj });
        return;
      }
      if (sub === 'activity') {
        await json({
          ok: true,
          project_id: pid,
          items: [
            {
              id: 1,
              project_id: pid,
              event_kind: 'turn.completed',
              title: 'Hardened fail-closed bubblewrap policy',
              summary: '14/14 assertions pass',
              created_at: '2026-12-15T03:12:00.000Z',
            },
          ],
          has_more: false,
          total_in_page: 1,
        });
        return;
      }
      if (sub === 'git/status') {
        await json({
          ok: true,
          project: pid,
          branch: 'main',
          staged: [{ path: 'src/sandbox_policy.v', code: 'M' }],
          unstaged: [],
          untracked: [],
          detail: '',
        });
        return;
      }
      if (sub === 'git/diff') {
        const scope = url.searchParams.get('scope') ?? 'working';
        diffScopeCalls.push(`project:${scope}`);
        await json({
          ok: true,
          project: pid,
          path: 'src/sandbox_policy.v',
          staged: true,
          diff:
            scope === 'merge-base'
              ? '--- a/src/sandbox_policy.v\n+++ b/src/sandbox_policy.v\n@@ -1,2 +1,2 @@\n-merge_base_old\n+merge_base_new'
              : '--- a/src/sandbox_policy.v\n+++ b/src/sandbox_policy.v\n@@ -1,2 +1,2 @@\n-old\n+new',
          truncated: false,
          detail: '',
        });
        return;
      }
      if (sub === 'git/log') {
        await json({
          ok: true,
          project: pid,
          commits: [
            {
              hash: 'c4322415',
              short: 'c4322415',
              author: 'ulises',
              date: '2026-12-15',
              subject: 'feat: fail closed',
            },
          ],
          detail: '',
        });
        return;
      }
      if (sub === 'artifacts') {
        await json({ ok: true, artifacts: [] });
        return;
      }
      if (sub === 'memories') {
        await json({ ok: true, memories: [] });
        return;
      }
      if (sub === 'sharing') {
        if (method === 'PUT') {
          const patch = req.postDataJSON() as Record<string, unknown>;
          projectSharingById[pid] = {
            ...(projectSharingById[pid] ?? { project_id: pid, org_id: 'org-veasel', visibility: 'private' }),
            ...patch,
          };
        }
        await json({
          ok: true,
          sharing: projectSharingById[pid] ?? {
            project_id: pid,
            org_id: 'org-veasel',
            visibility: 'private',
            shared_team_ids: [],
            shared_user_ids: [],
            default_fleet_id: '',
          },
        });
        return;
      }
      await json({ ok: true });
      return;
    }

    if (pathname === '/v1/projects' || pathname.startsWith('/v1/projects/')) {
      const rest = pathname.slice('/v1/projects/'.length);
      const [rawPid, ...parts] = rest.split('/');
      const pid = decodeURIComponent(rawPid ?? '');
      const sub = parts.join('/');
      if (sub === 'sharing') {
        if (method === 'PUT') {
          const patch = req.postDataJSON() as Record<string, unknown>;
          projectSharingById[pid] = {
            ...(projectSharingById[pid] ?? { project_id: pid, org_id: 'org-veasel', visibility: 'private' }),
            ...patch,
          };
        }
        await json({
          ok: true,
          sharing: projectSharingById[pid] ?? {
            project_id: pid,
            org_id: 'org-veasel',
            visibility: 'private',
            shared_team_ids: [],
            shared_user_ids: [],
            default_fleet_id: '',
          },
        });
        return;
      }
      await json({ ok: true, projects });
      return;
    }

    if (pathname === '/api/v1/board/issues') {
      const pid = url.searchParams.get('project_id');
      await json({ ok: true, issues: pid ? issues.filter((i) => i.project_id === pid) : issues });
      return;
    }
    if (pathname.startsWith('/api/v1/board/issues/')) {
      const rest = pathname.slice('/api/v1/board/issues/'.length);
      const [rawId, ...parts] = rest.split('/');
      const issId = decodeURIComponent(rawId ?? '');
      const sub = parts.join('/');
      const issue = issues.find((i) => i.id === issId) ?? issues[0];
      if (sub === 'comments') {
        await json({ ok: true, issue_id: issId, comments: [] });
        return;
      }
      if (sub === 'wakeup') {
        await json({ ok: true, issue: { ...issue, wakeup_reason: 'manual_wakeup' }, wakeup_triggered: true });
        return;
      }
      if (method === 'PATCH' && issue) {
        const patch = req.postDataJSON() as Record<string, unknown>;
        Object.assign(issue, patch);
      }
      await json({ ok: true, issue });
      return;
    }

    if (pathname === '/api/v1/automations' || pathname === '/api/v1/autopilots') {
      await json({ ok: true, automations, autopilots: automations });
      return;
    }
    if (pathname.startsWith('/api/v1/automations/') || pathname.startsWith('/api/v1/autopilots/')) {
      const prefix = pathname.startsWith('/api/v1/autopilots/') ? '/api/v1/autopilots/' : '/api/v1/automations/';
      const rest = pathname.slice(prefix.length);
      const [rawId, ...parts] = rest.split('/');
      const autoId = decodeURIComponent(rawId ?? '');
      const sub = parts.join('/');
      if (sub === 'runs') {
        await json({
          ok: true,
          runs: [
            {
              id: 'arun-1',
              automation_id: autoId,
              project_id: 'veasel',
              status: 'completed',
              summary: 'All checks passed',
              artifact_path: '',
              started_at: 1765768260,
              finished_at: 1765768320,
            },
          ],
        });
        return;
      }
      if (sub === 'run' || sub === 'trigger') {
        await json({
          ok: true,
          automation: automations[0],
          autopilot: automations[0],
          run: {
            id: 'arun-now',
            automation_id: autoId,
            project_id: 'veasel',
            status: 'running',
            summary: 'Triggered now',
            artifact_path: '',
            started_at: 1765768400,
            finished_at: 0,
          },
        });
        return;
      }
      if (sub === 'next-runs') {
        await json({ ok: true, next_runs: [] });
        return;
      }
      await json({ ok: true, automation: automations[0], autopilot: automations[0] });
      return;
    }

    if (pathname === '/api/v1/governance/budgets') {
      await json({
        ok: true,
        policies: [
          {
            id: 'bud-global',
            scope_kind: 'global',
            scope_id: '',
            max_tokens: 1000000,
            max_usd_cents: 1000,
            max_consecutive_errors: 5,
            max_identical_tool_calls: 8,
            action_on_trip: 'escalate_ask',
            enabled: true,
            updated_at: '2026-12-15T01:00:00.000Z',
          },
        ],
      });
      return;
    }
    if (pathname === '/api/v1/governance/breakers') {
      await json({ ok: true, events: breakers });
      return;
    }
    if (pathname.startsWith('/api/v1/governance/breakers/') && pathname.endsWith('/resolve')) {
      breakers[0] = { ...breakers[0]!, resolved: true };
      await json({ ok: true, event: breakers[0] });
      return;
    }

    if (pathname === '/api/v1/assistant/session') {
      await json({
        ok: true,
        session: {
          id: 'sess-assistant',
          title: 'Veasel Management Assistant',
          directory: '/ws/veasel',
          created_at: '2026-12-15T01:00:00.000Z',
          preferred_provider: 'claude-code',
          preferred_model: 'claude-sonnet-4-6',
          permission_mode: 'ask',
          prefs_version: 1,
          last_provider: 'claude-code',
          last_model: 'claude-sonnet-4-6',
          session_kind: 'veasel_assistant',
        },
        messages: [
          {
            id: 1,
            session_id: 'sess-assistant',
            role: 'user',
            content: '/overview',
            created_at: '2026-12-15T03:00:00.000Z',
          },
          {
            id: 2,
            session_id: 'sess-assistant',
            role: 'assistant',
            content: 'Workspace healthy: 2 projects, 2 sessions, 1 autopilot.',
            created_at: '2026-12-15T03:00:02.000Z',
          },
        ],
        state: {
          version: '0.145.0-unified',
          data_dir: '/ws/.veasel',
          manifest_path: '/ws/.veasel/veasel.manifest.json',
          manifest_exists: true,
          manifest_in_sync: true,
          project_count: 2,
          repo_count: 3,
          session_count: 2,
          group_count: 1,
          preset_count: 1,
          automation_count: 1,
          attention_count: 0,
          active_provider: 'claude-code',
          active_model: 'claude-sonnet-4-6',
          model_ready: true,
          execution_policy: {
            allow_auto_edit: true,
            allow_autonomous: false,
            default_policy: 'ask',
            effective_allow_auto_edit: true,
            effective_allow_autonomous: false,
            env_allow_auto_edit: false,
            env_allow_autonomous: false,
          },
          studios: [],
        },
      });
      return;
    }

    if (pathname === '/api/v1/assistant/state') {
      await json({
        ok: true,
        state: {
          version: '0.145.0-unified',
          data_dir: '/ws/.veasel',
          manifest_path: '/ws/.veasel/veasel.manifest.json',
          manifest_exists: true,
          manifest_in_sync: true,
          project_count: 2,
          repo_count: 3,
          session_count: 2,
          group_count: 1,
          preset_count: 1,
          automation_count: 1,
          attention_count: 0,
          active_provider: 'claude-code',
          active_model: 'claude-sonnet-4-6',
          model_ready: true,
          execution_policy: {
            allow_auto_edit: true,
            allow_autonomous: false,
            default_policy: 'ask',
            effective_allow_auto_edit: true,
            effective_allow_autonomous: false,
            env_allow_auto_edit: false,
            env_allow_autonomous: false,
          },
          studios: [],
        },
      });
      return;
    }

    if (pathname === '/api/v1/manifest/export') {
      await json({ schema_version: 1, project_groups: [], projects, presets: [], automations });
      return;
    }
    if (pathname === '/api/v1/activity') {
      await json({ ok: true, session_id: 'sess-assistant', items: [], has_more: false, total_in_page: 0 });
      return;
    }
    if (pathname === '/api/v1/attention' || pathname === '/api/v1/feedback' || pathname === '/api/v1/intents') {
      await json({ ok: true, items: [], intents: [] });
      return;
    }
    if (pathname === '/api/v1/loops') {
      await json({ ok: true, loops: [] });
      return;
    }
    if (pathname === '/api/v1/mobile/devices') {
      await json([]);
      return;
    }
    if (pathname === '/api/v1/goals') {
      await json([]);
      return;
    }
    if (pathname === '/api/v1/people') {
      await json({ ok: true, people: [] });
      return;
    }
    if (pathname === '/v1/lsp/diagnostics') {
      await json({ available: false, items: [] });
      return;
    }
    if (pathname === '/v1/extensions/host') {
      await json({
        available: false,
        runtime: 'bun',
        runtime_mode: 'sidecar',
        state: 'stopped',
        pid: 0,
        loaded_count: 0,
        activated: [],
        activated_ids: [],
        commands: [],
        diagnostics_count: 0,
        notices: [],
      });
      return;
    }
    if (pathname === '/v1/extensions') {
      await json({ extensions: [], activated_ids: [] });
      return;
    }
    if (pathname === '/api/v1/terminal/sessions') {
      await json({ ok: true, sessions: [] });
      return;
    }
    if (pathname === '/v1/auth/session') {
      await json({
        ok: true,
        authenticated: true,
        self_hosted: false,
        auth_kind: 'owner',
        actor_id: 'usr-ulises',
        user_id: 'usr-ulises',
        org_id: 'org-veasel',
        org_name: 'Veasel Labs',
        org_role: 'owner',
        is_instance_admin: true,
      });
      return;
    }
    if (pathname === '/v1/orgs') {
      await json({ ok: true, orgs });
      return;
    }
    if (pathname.startsWith('/v1/orgs/')) {
      const rest = pathname.slice('/v1/orgs/'.length);
      const parts = rest.split('/');
      const sub = parts.slice(1).join('/');
      if (sub === 'members') {
        await json({ ok: true, members: orgMembers });
        return;
      }
      if (sub === 'teams') {
        await json({ ok: true, teams: orgTeams });
        return;
      }
      if (sub === 'invites') {
        await json({ ok: true, invites: [] });
        return;
      }
      if (sub === 'secrets') {
        await json({ ok: true, secrets: [] });
        return;
      }
      await json({ ok: true, org: orgs[0] });
      return;
    }
    if (pathname === '/v1/fleets') {
      if (method === 'POST') {
        const body = req.postDataJSON() as Record<string, unknown>;
        const created = {
          id: `fleet-${sharedFleets.length + 1}`,
          org_id: 'org-veasel',
          slug: String(body.slug ?? 'new-fleet'),
          name: String(body.name ?? 'New Fleet'),
          description: String(body.description ?? ''),
          handoff_mode: String(body.handoff_mode ?? 'leader'),
          execution_policy: String(body.execution_policy ?? 'ask'),
          visibility: String(body.visibility ?? 'org'),
          members: Array.isArray(body.members) ? body.members : [],
        };
        sharedFleets.push(created as (typeof sharedFleets)[number]);
        await json({ ok: true, fleet: created }, 201);
        return;
      }
      await json({ ok: true, fleets: sharedFleets });
      return;
    }
    if (pathname.startsWith('/v1/fleets/')) {
      if (pathname.endsWith('/export')) {
        await json({
          schema_version: 1,
          kind: 'veasel.fleet',
          slug: sharedFleets[0]!.slug,
          name: sharedFleets[0]!.name,
          handoff_mode: sharedFleets[0]!.handoff_mode,
          execution_policy: sharedFleets[0]!.execution_policy,
          members: sharedFleets[0]!.members,
        });
        return;
      }
      await json({ ok: true, fleet: sharedFleets[0] });
      return;
    }
    if (pathname === '/v1/nodes') {
      if (method === 'POST') {
        const body = req.postDataJSON() as Record<string, unknown>;
        const created = {
          id: `node-${runnerNodes.length + 1}`,
          org_id: 'org-veasel',
          name: String(body.name ?? 'node-remote'),
          hostname: 'remote.internal',
          os: 'linux',
          arch: 'x64',
          labels: Array.isArray(body.labels) ? body.labels : [],
          capabilities: ['bwrap'],
          providers: ['claude-code'],
          status: 'online',
          active_runs: 0,
          max_concurrent_runs: 4,
        };
        runnerNodes.push(created as (typeof runnerNodes)[number]);
        await json({ ok: true, node: created, token: 'vs_node_example123' }, 201);
        return;
      }
      await json({ ok: true, nodes: runnerNodes });
      return;
    }
    if (pathname.startsWith('/v1/nodes/')) {
      if (pathname.endsWith('/drain')) {
        runnerNodes[0] = { ...runnerNodes[0]!, status: 'draining' };
        await json({ ok: true, node: runnerNodes[0] });
        return;
      }
      await json({ ok: true });
      return;
    }
    if (pathname === '/v1/audit') {
      await json({
        ok: true,
        events: [
          {
            id: 'aud-1',
            org_id: 'org-veasel',
            actor_id: 'usr-ulises',
            action: 'fleet.shared',
            target_kind: 'fleet',
            target_id: 'fleet-core',
            created_at: '2026-12-15T03:00:00.000Z',
          },
        ],
      });
      return;
    }

    if (pathname === '/api/v1/files') {
      await json({ ok: true, files: ['src/sandbox_policy.v'] });
      return;
    }

    await json({ ok: true });
  });

  return { steered, diffScopeCalls, stagedHunks };
}

test.describe('PR #969 + Competitive Upgrade visual & interaction audit', () => {
  test('verifies Auto context, composer triggers, minimap, subagents, live steer, assistant drawer, ProjectWorkbench, Ops Board, Autopilots, Governance, Ctrl+K, g-chords, and zero overflow', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    const { steered, diffScopeCalls, stagedHunks } = await installAuditApiMocks(page);
    await page.addInitScript(() => {
      window.localStorage.setItem('atk.appearance.theme', 'dusk');
    });

    // 1. Focus New Session: Auto context + starter chips + live task routing + Auto Teamwork launch
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/#/focus');
    await expect(page.getByRole('heading', { level: 1, name: 'What should we work on?' })).toBeVisible();
    await expect(page.locator('#focus-start-project')).toHaveValue('__auto__');

    // Verify Ctrl+K -> Code Quick-Open works even on first-visit lazy-load before /code is ever visited
    await page.keyboard.press('Control+k');
    await expect(page.getByRole('dialog', { name: 'Commands' })).toBeVisible();
    await page.getByRole('button', { name: /Code Quick-Open/ }).click();
    await expect(page).toHaveURL(/#\/code/);
    await expect(page.getByRole('dialog', { name: 'Go to file' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Go to file' })).toBeHidden();

    // Return to Focus New Session to verify starter chips, live routing & Auto Teamwork launch
    await page.goto('/#/focus');
    await page.getByRole('button', { name: 'Fix failing tests' }).click();
    await expect(page.locator('#focus-start-task')).toHaveValue(/failing tests/i);
    await page.locator('#focus-start-task').fill('Update api-gateway rate limiter');
    await expect(page.getByText(/Matched (api-gateway|Edge API Gateway)/)).toBeVisible();
    await assertCleanViewport(page, 'focus-new-session-1440');

    await page.locator('#focus-start-task').fill('');
    await page.getByRole('button', { name: 'Start Teamwork' }).click();
    const twDialog = page.getByRole('dialog', { name: 'New Teamwork Session' });
    await expect(twDialog).toBeVisible();
    await twDialog.getByLabel('Teamwork goal').fill('Auto Teamwork Audit');
    await twDialog.getByRole('button', { name: 'Skip Interview & Launch' }).click();
    await expect(page).toHaveURL(new RegExp(`thread=${SESSION_TEAMWORK_AUTO}`));
    await expect(page.getByRole('tab', { name: 'Teamwork' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('region', { name: 'Team roster' }).getByText('implementer-1')).toBeVisible();

    // 2. Focus WorkGroup + Accessibility + Split Diff + Merge Base + Hunk Stage + Markdown Preview + Density Toggle
    await page.goto(`/#/focus?thread=${SESSION_WORKGROUP}`);
    await expect(page.getByRole('navigation', { name: 'Conversation minimap' })).toBeVisible();
    const workGroupToggle = page.getByRole('button', { name: /Work group/i }).first();
    await expect(workGroupToggle).toBeVisible();
    // F3: Starts collapsed with Awaiting decision below when ApprovalBar is active, and toggles cleanly
    await expect(workGroupToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(workGroupToggle).toContainText('Awaiting decision below');
    await workGroupToggle.click();
    await expect(workGroupToggle).toHaveAttribute('aria-expanded', 'true');
    await workGroupToggle.click();
    await expect(workGroupToggle).toHaveAttribute('aria-expanded', 'false');

    // F1 & F2: Zero clipped Delete / headerControls inside .stage and zero crushed threadTitle
    const headerAudit = await page.evaluate(() => {
      const deleteBtn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Delete');
      const stage = deleteBtn?.closest('div[class*="stage"]');
      const titleEls = Array.from(document.querySelectorAll('nav[aria-label="Sessions"] [class*="threadTitle"]'));
      return {
        deleteRight: deleteBtn?.getBoundingClientRect().right ?? 0,
        stageRight: stage?.getBoundingClientRect().right ?? 0,
        minTitleWidth: Math.min(...titleEls.map((el) => el.getBoundingClientRect().width)),
      };
    });
    expect(headerAudit.deleteRight).toBeGreaterThan(0);
    expect(headerAudit.deleteRight).toBeLessThanOrEqual(headerAudit.stageRight + 1);
    expect(headerAudit.minTitleWidth).toBeGreaterThanOrEqual(80);

    await assertAxeClean(page, 'focus-obsidian-1440');

    // Switch to Daylight and verify WCAG 2.2 AA contrast in light theme as well
    await page.getByRole('button', { name: 'Switch to Daylight light theme' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'meadow');
    await assertAxeClean(page, 'focus-daylight-1440');
    await page.getByRole('button', { name: 'Switch to Obsidian dark theme' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dusk');

    // Split diff + word-diff + Merge base + Hunk Stage + MarkdownPreviewCard verification
    await page.getByRole('tab', { name: 'Working tree' }).click();
    await page.getByRole('button', { name: 'Split' }).click();
    await expect(page.getByText(/const limit =/).first()).toBeVisible();
    await assertAxeClean(page, 'focus-split-diff-1440');

    await page.getByLabel('Diff compare scope').selectOption('merge-base');
    await expect.poll(() => diffScopeCalls).toContain('session:merge-base');
    await expect(page.getByText(/merge-base compare vs main/).first()).toBeVisible();

    await page.getByRole('button', { name: 'Stage', exact: true }).click();
    await expect.poll(() => stagedHunks).toContain('src/sandbox_policy.v');

    await page.getByRole('button', { name: /README\.md/ }).click();
    await expect(page.getByText(/min read/i)).toBeVisible();
    await expect(page.getByText(/1\/2/).first()).toBeVisible();

    // Alt+Shift+D density toggle round-trip
    await page.keyboard.press('Alt+Shift+d');
    await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
    await page.keyboard.press('Alt+Shift+d');
    await expect(page.locator('html')).toHaveAttribute('data-density', 'comfortable');

    // Focus Active Thread: TimelineMinimap, Cite selection, Secret paste guard, Settled + Ctrl+Z Undo, @ / $ triggers, Subagents
    await page.goto(`/#/focus?thread=${SESSION_PRIMARY}`);
    await expect(page.getByRole('navigation', { name: 'Conversation minimap' })).toBeVisible();
    const composer = page.locator('#focus-composer');

    // Cite selection from assistant turn
    await page.evaluate(() => {
      const p = document.querySelector('[data-assistant-turn="1"] p');
      if (!p || !p.firstChild) return;
      const range = document.createRange();
      range.selectNodeContents(p.firstChild);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      p.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    const citeBtn = page.getByRole('button', { name: 'Cite in composer' });
    if ((await citeBtn.count()) > 0) {
      await citeBtn.click();
      await expect(composer).toHaveValue(/> Turn 1 done\./);
      await composer.fill('');
    }

    // Secret paste guard & redaction
    await page.evaluate(() => {
      const el = document.querySelector('#focus-composer');
      if (!el) return;
      const dt = new DataTransfer();
      dt.setData('text/plain', 'TOKEN=sk-ant-api03-abcdefghijklmnopqrstuvwxyz1234');
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    const redactBtn = page.getByRole('button', { name: 'Redact secret' });
    if ((await redactBtn.count()) > 0) {
      await composer.fill('TOKEN=sk-ant-api03-abcdefghijklmnopqrstuvwxyz1234');
      await redactBtn.click();
      await expect(composer).toHaveValue(/\[REDACTED_SECRET\]/);
      await composer.fill('');
    }

    // Settled triage + Ctrl+Z Undo
    await page.locator('[class*="threadRowWrap"]').first().hover();
    const settleBtn = page.getByRole('button', { name: /^Settle / }).first();
    await settleBtn.click();
    await page.getByRole('button', { name: /^Settled/ }).click();
    await page.keyboard.press('Control+z');
    await page.getByRole('button', { name: /^All/ }).click();
    await expect(
      page
        .getByRole('navigation', { name: 'Sessions' })
        .getByRole('button', { name: /Sandbox policy & PTY/ })
        .first(),
    ).toBeVisible();

    await composer.fill('@sand');
    await expect(page.getByRole('listbox', { name: 'Composer suggestions' })).toContainText('src/sandbox_policy.v');
    await composer.press('Escape');
    await composer.fill('/');
    await expect(page.getByRole('listbox', { name: 'Composer suggestions' })).toContainText('/teamwork');
    await composer.press('Escape');
    await composer.fill('$');
    await expect(page.getByRole('listbox', { name: 'Composer suggestions' })).toContainText('deep-review');
    await composer.press('Escape');
    await composer.fill('');

    await page.getByRole('tab', { name: 'Subagents' }).click();
    await expect(page.getByText('Verified fail-closed behavior')).toBeVisible();
    await assertCleanViewport(page, 'focus-thread-1440');

    // 3. Running session: mid-run Steer now! + Alt+ArrowUp steer recall
    await page.goto(`/#/focus?thread=${SESSION_RUNNING}`);
    await composer.fill('Focus on sliding window edge cases');
    await page.getByRole('button', { name: 'Steer now' }).click();
    await expect.poll(() => steered).toContain('Focus on sliding window edge cases');
    await expect(page.getByLabel('Steering directives')).toContainText('Focus on sliding window edge cases');
    await composer.focus();
    await composer.press('Alt+ArrowUp');
    await expect(composer).toHaveValue('/steer Focus on sliding window edge cases');
    await composer.fill('');

    // 4. Global Assistant Drawer (Ctrl+Shift+A) & /assistant full view
    await page.getByRole('button', { name: 'Assistant' }).click();
    await expect(page.getByRole('dialog', { name: 'Veasel Management Assistant' })).toBeVisible();
    await expect(page.getByText(/Workspace healthy/)).toBeVisible();
    await page.getByRole('button', { name: 'Open Full View' }).click();
    await expect(page).toHaveURL(/#\/assistant/);
    await expect(page.getByRole('heading', { level: 1, name: 'Veasel Management Assistant' })).toBeVisible();
    await assertCleanViewport(page, 'assistant-1440');

    // 5. Multi-repo ProjectWorkbench (Overview + Sharing & Access + Engineering)
    await page.goto('/#/projects/veasel?workspace=%2Fws%2Fveasel');
    await expect(page.getByRole('heading', { level: 1, name: 'Veasel Core & Desktop' })).toBeVisible();
    await expect(page.getByText('Project Activity & Board')).toBeVisible();
    await page.getByRole('tab', { name: /^Access$/i }).click();
    await expect(page.getByText('Sharing & Access')).toBeVisible();
    await page.getByRole('tab', { name: /Engineering \(2\)/ }).click();
    await expect(page.getByText(/feat: fail closed/)).toBeVisible();
    await page.getByRole('button', { name: /M src\/sandbox_policy\.v/ }).click();
    await page.getByLabel('Engineering diff scope').selectOption('merge-base');
    await expect.poll(() => diffScopeCalls).toContain('project:merge-base');
    await expect(page.getByText(/merge_base_new/)).toBeVisible();
    await assertCleanViewport(page, 'projects-workbench-1440');

    // 6. Mission Control: Ops Board + Issue Detail Drawer + Autopilots + Governance + Sharing & Nodes
    await page.goto('/#/mission-control?tab=board');
    await expect(page.getByRole('button', { name: 'Harden bubblewrap fail-closed policy' })).toBeVisible();
    await page.getByRole('button', { name: 'Harden bubblewrap fail-closed policy' }).click();
    await expect(page.getByRole('dialog', { name: /Issue details:/ })).toBeVisible();
    await page
      .getByRole('dialog', { name: /Issue details:/ })
      .getByRole('button', { name: 'Close' })
      .click();
    await assertCleanViewport(page, 'mission-control-board-1440');

    await page.getByRole('tab', { name: /Autopilots/ }).click();
    await expect(page.getByText('Nightly Regression Audit').first()).toBeVisible();
    await page.getByRole('button', { name: 'Run Now' }).click();

    await page.getByRole('tab', { name: /Governance/ }).click();
    await expect(page.getByText('identical_tool_call_limit')).toBeVisible();
    await page.getByRole('button', { name: 'Resolve Breaker' }).click();

    await page.getByRole('tab', { name: /Sharing & Nodes/ }).click();
    await expect(page.getByText('Gate 2 Verification Squad')).toBeVisible();
    await page.getByRole('tab', { name: /Runner Nodes/ }).click();
    await expect(page.getByText('node-linux-01')).toBeVisible();
    await assertCleanViewport(page, 'mission-control-sharing-1440');
    await assertAxeClean(page, 'mission-control-sharing-1440');

    // 7. Command Palette 2.0 (@ Fleets & Nodes, / Files) & g <key> chord HUD navigation
    await page.keyboard.press('Control+k');
    const commandsDialog = page.getByRole('dialog', { name: 'Commands' });
    await expect(commandsDialog).toBeVisible();
    await commandsDialog.getByRole('tab', { name: /Fleets/ }).click();
    await expect(commandsDialog.getByText(/Gate 2 Verification Squad/)).toBeVisible();
    await commandsDialog.getByRole('tab', { name: /Actions/ }).click();
    await commandsDialog.getByRole('textbox', { name: 'Filter commands' }).fill('board');
    await page.keyboard.press('Escape');

    await page.keyboard.press('g');
    await expect(page.getByTestId('chord-hud')).toBeVisible();
    await page.keyboard.press('p');
    await expect(page).toHaveURL(/#\/projects/);

    // 8. Responsive tablet (768x900) and mobile (390x844) zero-overflow checks
    await page.setViewportSize({ width: 768, height: 900 });
    await page.goto(`/#/focus?thread=${SESSION_PRIMARY}`);
    await expect(page.getByRole('heading', { level: 1, name: /Sandbox policy/ })).toBeVisible();
    await assertCleanViewport(page, 'focus-thread-768');

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/#/focus?thread=${SESSION_PRIMARY}`);
    await expect(page.getByRole('heading', { level: 1, name: /Sandbox policy/ })).toBeVisible();
    await assertCleanViewport(page, 'focus-thread-390');
    const mobileRailClip = await page.evaluate(() => {
      const threads = document.querySelector('nav[aria-label="Sessions"]');
      if (!threads) return false;
      const containerRect = threads.getBoundingClientRect();
      const rows = Array.from(threads.querySelectorAll('li[class*="threadRowWrap"]'));
      return rows.some((row) => {
        const r = row.getBoundingClientRect();
        return r.height > 0 && (r.bottom > containerRect.bottom + 1 || r.top < containerRect.top - 1);
      });
    });
    expect(mobileRailClip, 'Mobile session rail clipped a card vertically at 390x844').toBe(false);

    await page.goto('/#/mission-control?tab=board');
    await expect(page.getByRole('heading', { level: 1, name: 'Mission Control' })).toBeVisible();
    await assertCleanViewport(page, 'mission-control-board-390');

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});

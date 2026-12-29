import { expect, test, type Page } from '@playwright/test';

const SESSION_ID = 'sess-parity-1';

interface ParityMockState {
  mcpServers: Array<{
    name: string;
    scope: 'user' | 'project' | 'project-import';
    transport: 'stdio' | 'streamable-http';
    enabled: boolean;
    command?: string;
    url_origin?: string;
    env_keys: string[];
    header_names: string[];
  }>;
  presets: Array<{
    id: string;
    name: string;
    role: string;
    goal: string;
    harness: string;
    preferred_provider: string;
    preferred_model: string;
    execution_policy: string;
    system_prompt: string;
  }>;
  goals: Array<{
    id: string;
    title: string;
    status: string;
    created_at: string;
    delivery_mode: string;
    deadline: string;
  }>;
  tasks: Array<{
    id: string;
    title: string;
    description?: string;
    status: 'open' | 'claimed' | 'blocked' | 'done';
    goal_id?: string;
    owned_paths: string[];
    depends_on: string[];
    created_at: string;
    updated_at: string;
  }>;
  gateways: Array<{
    id: string;
    provider: 'slack' | 'discord' | 'telegram';
    name: string;
    enabled: boolean;
    permission_mode: string;
    allowed_sender_ids: string[];
    allowed_channel_ids: string[];
    local_dev_allow_all: boolean;
    has_bot_token: boolean;
    has_signing_secret: boolean;
    created_at: string;
    updated_at: string;
  }>;
  compactedCount: number;
  handoffCount: number;
}

function createInitialState(): ParityMockState {
  return {
    mcpServers: [
      {
        name: 'context7',
        scope: 'user',
        transport: 'stdio',
        enabled: true,
        command: 'npx',
        env_keys: [],
        header_names: [],
      },
    ],
    presets: [],
    goals: [
      {
        id: 'goal-parity-1',
        title: 'Verify Desktop Parity',
        status: 'admitted',
        created_at: '2026-12-20T00:00:00Z',
        delivery_mode: 'pull_request',
        deadline: '2026-12-31T23:59:59Z',
      },
    ],
    tasks: [
      {
        id: 'task-ledger-1',
        title: 'Audit slash command router',
        status: 'open',
        owned_paths: ['desktop/src/features/focus/slashCommands.ts'],
        depends_on: [],
        created_at: '2026-12-20T00:00:00Z',
        updated_at: '2026-12-20T00:00:00Z',
      },
    ],
    gateways: [],
    compactedCount: 0,
    handoffCount: 0,
  };
}

function buildTriageReport() {
  return {
    version: '0.160.0',
    os: 'linux',
    redaction_guard: 'redacted',
    audiences: [
      {
        id: 'individual',
        label: 'Individual Workstation',
        status: 'ready',
        ready: true,
        summary: 'OS sandbox and SQLite WAL healthy',
        next_steps: [],
      },
    ],
    sandbox: {
      status: 'ok',
      selected_provider: 'os',
      os_native_available: true,
      os_native_provider: 'bubblewrap',
      os_native_executable: '/usr/bin/bwrap',
      shell_network_policy: 'deny',
      mcp_sandbox_mode: 'auto',
      fail_closed: true,
      container_providers: [],
      detail: 'Bubblewrap sandbox ready',
    },
    sqlite: {
      status: 'ok',
      integrity_ok: true,
      journal_mode: 'wal',
      schema_version: 22,
      expected_schema: 22,
      sessions_count: 1,
      db_bytes: 65536,
      wal_bytes: 4096,
      db_path: '/ws/.veasel/state.db',
      detail: 'WAL healthy',
    },
    harnesses: {
      ready_count: 1,
      total_registered: 1,
      installed_count: 1,
      verified_count: 1,
      experimental_count: 0,
      blocked_count: 0,
      api_keys_configured: { ANTHROPIC_API_KEY: true },
    },
    self_hosted: {
      self_hosted_enabled: false,
      api_token_configured: false,
      master_key_configured: false,
      magic_code_enabled: false,
      oidc_configured: false,
      tls_enabled: false,
      warnings: [],
    },
  };
}

async function installParityMocks(page: Page, state: ParityMockState) {
  await page.addInitScript(() => {
    const backendState = {
      status: 'ready',
      url: 'http://127.0.0.1:3847',
      version: '0.160.0',
      detail: null,
      restarts: 0,
      harness: {
        path: '/ws',
        source: 'default',
        defaultPath: '/ws',
        overrideVar: null,
        notice: null,
      },
      binary: null,
      rejected: [],
      problem: null,
    };
    const noopUnsub = () => () => {};
    (window as { atk?: unknown }).atk = {
      openPath: async () => true,
      backendStatus: async () => backendState,
      backendRestart: async () => true,
      onBackendState: noopUnsub,
      mcpSecretStatus: async () => ({ available: true, storage: 'memory', names: [], error: null }),
      mcpSecretSet: async () => ({ ok: true }),
      mcpSecretRemove: async () => ({ ok: true }),
      harnessStatus: async () => ({
        resolution: backendState.harness,
        recent: [],
        switching: false,
        lockedBy: null,
      }),
      harnessRecent: async () => [],
      harnessSet: async () => ({ ok: true, restarted: false, harness: backendState.harness, backend: backendState }),
      harnessChoose: async () => ({ ok: true, restarted: false, harness: backendState.harness, backend: backendState }),
      harnessReset: async () => ({ ok: true, restarted: false, harness: backendState.harness, backend: backendState }),
      projectChooseDirectory: async () => null,
      ptyList: async () => [],
      ptyTail: async () => '',
      ptyCreate: async () => null,
      ptyWrite: async () => false,
      ptyResize: async () => false,
      ptySignal: async () => false,
      ptyClose: async () => false,
      onPtyData: noopUnsub,
      onPtyExit: noopUnsub,
    };
  });

  await page.route('**/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = url.pathname.replace(/^\/api/, '');
    const method = request.method();
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

    if (pathname === '/v1/events') {
      await route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
        body: 'retry: 60000\n\n',
      });
      return;
    }

    if (pathname === '/v1/health') return json({ ok: true, status: 'ok', version: '0.160.0' });
    if (pathname === '/v1/version') return json({ ok: true, version: '0.160.0' });
    if (pathname === '/v1/selfcheck') return json({ ok: true, status: 'ok', checks: [] });
    if (pathname === '/v1/capabilities') {
      return json({
        version: '0.160.0',
        providers: [],
        features: { self_hosted: false },
      });
    }

    if (pathname === '/v1/providers/cli') {
      return json([
        {
          id: 'claude-code',
          name: 'Claude Code',
          exec: 'claude',
          protocol: 'stream-json',
          installed: true,
          version: '1.0.0',
          auth_probe_present: true,
          auth_state: 'verified',
          auth_method: 'oauth',
          account_mode: 'pro',
          auth_error: '',
          permission_modes: ['ask', 'accept-edits', 'plan', 'bypass'],
          session_resume_verified: true,
          usage_reporting: 'session',
          launchable: true,
        },
      ]);
    }
    if (pathname === '/v1/providers/cli/quotas') return json([]);

    if (pathname === '/v1/config/execution-policy') {
      return json({
        allow_auto_edit: false,
        allow_autonomous: false,
        default_policy: 'ask',
        effective_allow_auto_edit: false,
        effective_allow_autonomous: false,
        env_allow_auto_edit: false,
        env_allow_autonomous: false,
      });
    }
    if (pathname === '/v1/config/runtime-settings') {
      return json({
        shell_sandbox_network: 'deny',
        sandbox_provider: 'os',
        mcp_stdio_sandbox: 'auto',
        architect_model: '',
        editor_model: '',
        prompt_caching: true,
        session_compaction_summarizer: true,
        parent_token_budget: 0,
        child_token_budget: 0,
        parent_cost_budget_usd: 0,
        child_cost_budget_usd: 0,
        allow_unpriced_models: true,
        mcp_lazy_discovery: true,
        mcp_lazy_threshold: 0,
        exthost_runtime: 'auto',
        effective_shell_sandbox_network: 'deny',
        effective_sandbox_provider: 'os',
        effective_mcp_stdio_sandbox: 'auto',
        effective_architect_model: '',
        effective_editor_model: '',
        effective_prompt_caching: true,
        effective_session_compaction_summarizer: true,
        effective_parent_token_budget: 0,
        effective_child_token_budget: 0,
        effective_parent_cost_budget_usd: 0,
        effective_child_cost_budget_usd: 0,
        effective_allow_unpriced_models: true,
        effective_mcp_lazy_discovery: true,
        effective_mcp_lazy_threshold: 0,
        effective_exthost_runtime: 'auto',
        env_overrides: {},
      });
    }
    if (pathname === '/v1/config/models') {
      return json({
        active_provider: 'anthropic',
        profiles: {},
        providers: [],
        secret_store: 'keychain',
        configured_providers: ['anthropic'],
      });
    }

    // Sessions & Focus
    if (pathname === '/v1/sessions' && method === 'GET') {
      const baseSessions = [
        {
          id: SESSION_ID,
          title: 'Parity Verification Thread',
          directory: '/ws',
          created_at: '2026-12-20T00:00:00.000Z',
          preferred_provider: 'claude-code',
          permission_mode: 'ask',
        },
      ];
      if (state.handoffCount > 0) {
        baseSessions.push({
          id: `sess-handoff-${state.handoffCount}`,
          title: 'Handoff Continuation',
          directory: '/ws',
          created_at: '2026-12-20T00:05:00.000Z',
          preferred_provider: 'claude-code',
          permission_mode: 'ask',
        });
      }
      return json(baseSessions);
    }
    const sessionMatch = pathname.match(/^\/v1\/sessions\/([^/]+)(?:\/(.*))?$/);
    if (sessionMatch) {
      const sid = sessionMatch[1]!;
      const sub = sessionMatch[2] ?? '';
      if (!sub && method === 'GET') {
        return json({
          id: sid,
          title: sid === SESSION_ID ? 'Parity Verification Thread' : 'Handoff Continuation',
          directory: '/ws',
          created_at: '2026-12-20T00:00:00.000Z',
          preferred_provider: 'claude-code',
          permission_mode: 'ask',
        });
      }
      if (sub === 'messages' && method === 'GET') {
        return json([
          { id: 1, role: 'user', content: 'Review parity status', created_at: '2026-12-20T00:00:01.000Z' },
          {
            id: 2,
            role: 'assistant',
            content: 'Verified slash router and parity endpoints.',
            created_at: '2026-12-20T00:00:02.000Z',
          },
        ]);
      }
      if (sub === 'compact' && method === 'POST') {
        state.compactedCount += 1;
        return json({
          compacted: true,
          bytes_before: 4096,
          bytes_after: 1024,
          summarized_messages: 4,
          kept_messages: 2,
        });
      }
      if (sub === 'context-handoffs' && method === 'GET') {
        return json({ handoffs: [] });
      }
      if (sub === 'handoff' && method === 'POST') {
        state.handoffCount += 1;
        return json({
          target_session: {
            id: `sess-handoff-${state.handoffCount}`,
            title: 'Handoff Continuation',
            directory: '/ws',
            created_at: '2026-12-20T00:05:00.000Z',
          },
        });
      }
      if (sub === 'events' || sub === 'cli-approvals' || sub === 'operations' || sub === 'workspace/edits') {
        return json([]);
      }
      if (sub === 'teamwork') {
        return json({ session_id: sid, active: null, runs: [] });
      }
      if (sub === 'workspace/git/changes') {
        return json({ branch: 'main', changes: [], truncated: false });
      }
      if (sub === 'workspace/git/worktrees') {
        return json({ worktrees: [{ path: '/ws', branch: 'main', locked: false, missing: false, is_main: true }] });
      }
    }

    // Triage
    if (pathname === '/v1/triage' && method === 'GET') {
      return json(buildTriageReport());
    }

    // MCP Manager
    if (pathname === '/v1/mcp-servers' && method === 'GET') {
      return json({ scope: 'user', servers: state.mcpServers, import_paths: [] });
    }
    if (pathname === '/v1/mcp-servers' && method === 'POST') {
      const body = request.postDataJSON() as {
        name: string;
        scope: 'user' | 'project';
        transport: 'stdio' | 'streamable-http';
        command?: string;
        url?: string;
      };
      const created = {
        name: body.name,
        scope: body.scope ?? 'user',
        transport: body.transport ?? 'stdio',
        enabled: true,
        ...(body.command ? { command: body.command } : {}),
        ...(body.url ? { url_origin: body.url } : {}),
        env_keys: [],
        header_names: [],
      };
      state.mcpServers = [...state.mcpServers.filter((s) => s.name !== created.name), created];
      return json(created, 201);
    }
    if (pathname === '/v1/mcp-credentials' && method === 'GET') {
      return json({ credentials: [] });
    }

    // Skills
    if (pathname === '/v1/skills' && method === 'GET') {
      return json({ skills: [], diagnostics: [], roots: [] });
    }
    if (pathname === '/v1/skills/import-url' && method === 'POST') {
      const body = request.postDataJSON() as { url: string; ref?: string };
      return json({
        skill: {
          id: 'imp-skill-1',
          skill_name: 'parity-checker',
          source_url: body.url,
          git_ref: body.ref || 'main',
          resolved_sha: 'abcdef123456',
          content_sha256: '1234567890abcdef1234567890abcdef',
          script_execution: 'denied',
        },
      });
    }

    // Presets
    if (pathname === '/v1/presets' && method === 'GET') {
      return json({ presets: state.presets });
    }
    if (pathname === '/v1/presets/seed-defaults' && method === 'POST') {
      state.presets = [
        {
          id: 'preset-reviewer',
          name: 'Code Reviewer',
          role: 'reviewer',
          goal: 'Audit diffs for correctness and security',
          harness: 'veasel',
          preferred_provider: 'anthropic',
          preferred_model: 'claude-sonnet-4-5',
          execution_policy: 'ask',
          system_prompt: 'Focus on regressions and edge cases.',
        },
      ];
      return json({ seeded: 1 });
    }

    // Mission Control common queries
    if (pathname === '/v1/attention') return json({ items: [] });
    if (pathname === '/v1/mobile/devices') return json([]);
    if (pathname === '/v1/worktrees/admin') return json({ ok: true, worktrees: [] });
    if (pathname === '/v1/board/issues') return json({ issues: [] });
    if (pathname === '/v1/automations') return json({ automations: [] });
    if (pathname === '/v1/governance/breakers') return json({ breakers: [] });
    if (pathname === '/v1/runners/nodes') return json({ nodes: [] });
    if (pathname === '/v1/studios/loops') return json({ loops: [] });
    if (pathname === '/v1/usage') {
      return json({ sessions: 1, input_tokens: 120, output_tokens: 80, cache_read_tokens: 0, cost: '$0.00' });
    }

    // Goals
    if (pathname === '/v1/goals' && method === 'GET') {
      return json(state.goals);
    }
    if (pathname === '/v1/goals' && method === 'POST') {
      const body = request.postDataJSON() as { id?: string; title?: string; delivery_mode?: string; deadline?: string };
      const nextGoal = {
        id: body.id || `goal-${state.goals.length + 1}`,
        title: body.title || 'Admitted Goal',
        status: 'admitted',
        created_at: '2026-12-20T01:00:00Z',
        delivery_mode: body.delivery_mode || 'pull_request',
        deadline: body.deadline || '2026-12-31T23:59:59Z',
      };
      state.goals = [nextGoal, ...state.goals];
      return json(nextGoal, 201);
    }
    if (pathname.startsWith('/v1/goals/') && pathname.endsWith('/preflight')) {
      return json({ goal_id: state.goals[0]?.id ?? 'goal-parity-1', ready: true, checks: [] });
    }
    if (pathname.startsWith('/v1/goals/') && pathname.endsWith('/tasks')) {
      return json({
        goal_id: state.goals[0]?.id ?? 'goal-parity-1',
        tasks: [
          {
            id: 'task-1',
            title: 'Run verification suite',
            status: 'pending',
            attempt_count: 0,
            attempts: [],
          },
        ],
      });
    }

    // Task Ledger
    if (pathname === '/v1/tasks' && method === 'GET') {
      return json(state.tasks);
    }
    if (pathname === '/v1/tasks/graph' && method === 'GET') {
      return json({
        nodes: state.tasks,
        edges: [],
        ready_ids: state.tasks.filter((t) => t.status === 'open').map((t) => t.id),
      });
    }
    if (pathname === '/v1/tasks' && method === 'POST') {
      const body = request.postDataJSON() as { title: string; description?: string };
      const created = {
        id: `task-ledger-${state.tasks.length + 1}`,
        title: body.title,
        description: body.description,
        status: 'open' as const,
        owned_paths: [],
        depends_on: [],
        created_at: '2026-12-20T01:00:00Z',
        updated_at: '2026-12-20T01:00:00Z',
      };
      state.tasks = [created, ...state.tasks];
      return json(created, 201);
    }

    // Bot Gateways
    if (pathname === '/v1/bots/gateways' && method === 'GET') {
      return json({ gateways: state.gateways });
    }
    if (pathname === '/v1/bots/gateways' && method === 'POST') {
      const body = request.postDataJSON() as {
        provider: 'slack' | 'discord' | 'telegram';
        name: string;
        permission_mode?: string;
      };
      const gw = {
        id: `gw-${state.gateways.length + 1}`,
        provider: body.provider,
        name: body.name,
        enabled: true,
        permission_mode: body.permission_mode ?? 'ask',
        allowed_sender_ids: [],
        allowed_channel_ids: [],
        local_dev_allow_all: false,
        has_bot_token: false,
        has_signing_secret: false,
        created_at: '2026-12-20T01:00:00Z',
        updated_at: '2026-12-20T01:00:00Z',
      };
      state.gateways = [gw, ...state.gateways];
      return json({ gateway: gw }, 201);
    }
    if (pathname.startsWith('/v1/bots/gateways/') && method === 'GET') {
      const id = pathname.split('/').at(-1);
      const gw = state.gateways.find((g) => g.id === id) ?? state.gateways[0];
      return json({ gateway: gw });
    }

    // ATIF Evals
    if (pathname === '/v1/evals/inspect' && method === 'POST') {
      return json({
        schema_version: 'ATIF-v1.8',
        session_id: 's1',
        agent_name: 'veasel',
        model_name: 'claude-sonnet-4-5',
        step_count: 2,
        tool_call_count: 1,
        outcome: 'completed',
        total_input_tokens: 150,
        total_output_tokens: 90,
        total_cost_usd: 0.002,
      });
    }

    // People, Org Chart & Company Blueprints
    if (pathname === '/v1/people' && method === 'GET') {
      return json({
        ok: true,
        people: [
          {
            spec: 'agent-toolkit/person@1',
            id: 'lead-arch',
            name: 'Lead Architect',
            role: 'architect',
            goal: 'Own system boundaries',
            archived: false,
            harness: 'veasel',
            preferred_provider: 'anthropic',
          },
          {
            spec: 'agent-toolkit/person@1',
            id: 'qa-engineer',
            name: 'QA Engineer',
            role: 'reviewer',
            goal: 'Verify parity end-to-end',
            archived: false,
            harness: 'veasel',
            preferred_provider: 'anthropic',
          },
        ],
      });
    }
    if (pathname === '/v1/people/bindings') {
      return json({
        ok: true,
        roles: [{ role: 'architect', person_id: 'lead-arch', preferred_people: ['lead-arch'] }],
      });
    }
    if (pathname === '/v1/people/sessions') {
      return json({ ok: true, sessions: [] });
    }
    if (pathname === '/v1/people/org-chart' && method === 'GET') {
      return json({
        total: 2,
        nodes: [
          {
            person: { id: 'lead-arch', name: 'Lead Architect', role: 'architect' },
            title: 'Principal Architect',
            department: 'Engineering',
            reports_to: '',
            depth: 0,
            direct_reports_count: 1,
            manager_missing: false,
          },
          {
            person: { id: 'qa-engineer', name: 'QA Engineer', role: 'reviewer' },
            title: 'Staff QA',
            department: 'Quality',
            reports_to: 'lead-arch',
            depth: 1,
            direct_reports_count: 0,
            manager_missing: false,
          },
        ],
        escalation_chain: [
          { id: 'qa-engineer', name: 'QA Engineer' },
          { id: 'lead-arch', name: 'Lead Architect' },
        ],
      });
    }
    if (pathname === '/v1/company/blueprint/templates' && method === 'GET') {
      return json({
        templates: [
          {
            template_id: 'startup-eng',
            org: {
              name: 'Starter Engineering Org',
              slug: 'starter-eng',
              description: 'Balanced architecture, build, and QA team',
            },
            people: [{ id: 'lead-arch', name: 'Lead Architect', role: 'architect' }],
            teams: [{ id: 'core', name: 'Core Team' }],
            fleets: [{ id: 'default', name: 'Default Fleet' }],
          },
        ],
      });
    }
    if (pathname === '/v1/company/blueprint/import' && method === 'POST') {
      return json({
        dry_run: true,
        org_slug: 'starter-eng',
        created_count: 2,
        updated_count: 0,
        unchanged_count: 0,
      });
    }
    if (pathname === '/v1/company/blueprint/export' && method === 'GET') {
      return json({
        schema_version: '1.0',
        kind: 'veasel.company.json',
        org: { name: 'Workspace Org', slug: 'workspace-org' },
        people: [],
      });
    }
    if (pathname === '/v1/agents') return json({ ok: true, agents: [] });
    if (pathname === '/v1/plugins/library') return json({ name: 'veasel', entries: [] });
    if (pathname === '/v1/studios') return json({ ok: true, studios: [] });
    if (pathname === '/v1/projects') return json({ ok: true, projects: [] });
    if (pathname === '/v1/universal/projects') return json({ projects: [] });

    return json({});
  });
}

test.describe('Desktop feature parity E2E', () => {
  test('Focus slash commands (/help, /status, /export, /compact, /triage) work cleanly', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const state = createInitialState();
    await installParityMocks(page, state);

    await page.goto(`/#/focus?thread=${SESSION_ID}`);
    const composer = page.getByLabel('Message');
    await expect(composer).toBeVisible();

    // 1. /help opens shortcut and slash command modal
    const sendBtn = page.getByRole('button', { name: 'Send' });
    await composer.fill('/help');
    await sendBtn.click();
    const helpDialog = page.getByRole('dialog', { name: 'Focus Shortcuts & Slash Commands' });
    await expect(helpDialog).toBeVisible();
    await helpDialog.getByRole('searchbox', { name: 'Filter slash commands' }).fill('/compact');
    await expect(helpDialog).toContainText('Compact session context into a summary anchor');
    await helpDialog.getByRole('button', { name: 'Done' }).click();
    await expect(helpDialog).toBeHidden();

    // 2. /status opens Session Status & Context Handoffs and creates a handoff
    await composer.fill('/status');
    await sendBtn.click();
    const statusDialog = page.getByRole('dialog', { name: 'Session Status & Context Handoffs' });
    await expect(statusDialog).toBeVisible();
    await expect(statusDialog).toContainText(SESSION_ID);
    await statusDialog.getByRole('button', { name: 'Create Context Handoff' }).click();
    await expect.poll(() => state.handoffCount).toBe(1);
    await expect(statusDialog).toBeHidden();
    await expect(page).toHaveURL(/thread=sess-handoff-1/);

    // 3. /export opens Export Session modal and switches between Markdown and JSON
    await composer.fill('/export');
    await sendBtn.click();
    const exportDialog = page.getByRole('dialog', { name: 'Export Session' });
    await expect(exportDialog).toBeVisible();
    await expect(exportDialog.getByLabel('Session export preview')).toContainText('# Handoff Continuation');
    await exportDialog.getByRole('button', { name: 'JSON (.json)' }).click();
    await expect(exportDialog.getByLabel('Session export preview')).toContainText('"id": "sess-handoff-1"');
    await exportDialog.getByRole('button', { name: 'Close' }).click();
    await expect(exportDialog).toBeHidden();

    // 4. /compact triggers POST /v1/sessions/:id/compact and shows summary notice
    await composer.fill('/compact');
    await sendBtn.click();
    await expect.poll(() => state.compactedCount).toBe(1);
    await expect(page.getByText(/Compacted 4 messages, kept 2\./)).toBeVisible();

    // 5. /triage navigates directly to /providers?panel=triage
    await composer.fill('/triage');
    await sendBtn.click();
    await expect(page).toHaveURL(/#\/providers\?.*panel=triage/);
    const triagePanel = page.getByTestId('system-triage-panel');
    await expect(triagePanel).toBeVisible();
    await expect(triagePanel).toContainText('bubblewrap');

    expect(pageErrors).toEqual([]);
  });

  test('Providers exposes MCP Manager, Skills URL import, System Triage, and Agent Presets', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const state = createInitialState();
    await installParityMocks(page, state);

    await page.goto('/#/providers');
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();

    // MCP Manager: open Add MCP server modal and add a stdio server
    await page.getByRole('link', { name: /MCP Manager/i }).click();
    await page.getByRole('button', { name: 'Add MCP server' }).click();
    const addMcpDialog = page.getByRole('dialog', { name: /Add MCP server/i });
    await addMcpDialog.getByPlaceholder('docs-mcp').fill('github-mcp');
    await addMcpDialog.getByLabel('Command', { exact: true }).fill('npx');
    await addMcpDialog.getByRole('button', { name: 'Add / Save MCP Server' }).click();
    await expect(page.getByText('Saved MCP server "github-mcp".')).toBeVisible();
    await expect(page.getByRole('rowheader', { name: 'github-mcp' })).toBeVisible();

    // Skills: open Import Skill from Git URL modal with security acknowledgment
    await page.getByRole('link', { name: /Skills/i }).click();
    await page.getByRole('button', { name: 'Import Skill from Git URL' }).click();
    const importSkillDialog = page.getByRole('dialog', { name: /Import Skill from Git URL/i });
    await importSkillDialog
      .getByLabel('Git source URL')
      .fill('https://github.com/veasel-labs/skills/tree/main/parity-checker');
    await importSkillDialog.getByLabel(/Accept unreviewed remote skill/).check();
    await importSkillDialog.getByRole('button', { name: 'Import Skill' }).click();
    await expect(page.getByText(/Imported "parity-checker"/)).toBeVisible();

    // System Triage panel
    await page.getByRole('link', { name: /System Triage/i }).click();
    const triagePanel = page.getByTestId('system-triage-panel');
    await expect(triagePanel).toBeVisible();
    await expect(triagePanel).toContainText('WAL healthy');

    // Agent Presets: Seed Defaults
    await page.getByRole('link', { name: /Agent Presets/i }).click();
    await page.getByRole('button', { name: 'Seed Defaults' }).click();
    await expect(page.getByText('Seeded 1 default preset(s).')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Code Reviewer' })).toBeVisible();

    expect(pageErrors).toEqual([]);
  });

  test('Mission Control exposes Goals, Task Ledger, Bot Gateways, and ATIF Evals', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const state = createInitialState();
    await installParityMocks(page, state);

    await page.goto('/#/mission-control');

    // Goals tab
    await page.getByRole('tab', { name: 'Goals' }).click();
    await expect(page.getByText('Verify Desktop Parity')).toBeVisible();
    await page.getByRole('button', { name: '+ Admit Goal' }).click();
    const admitDialog = page.getByRole('dialog', { name: /Admit Goal/i });
    await expect(admitDialog).toBeVisible();
    await admitDialog.getByRole('button', { name: 'Admit Goal' }).click();
    await expect(admitDialog).toBeHidden();
    expect(state.goals.length).toBe(2);

    // Task Ledger tab
    await page.getByRole('tab', { name: 'Task Ledger' }).click();
    await expect(page.getByText('Audit slash command router')).toBeVisible();
    await page.getByRole('button', { name: '+ Add Task' }).click();
    const addTaskDialog = page.getByRole('dialog', { name: /Add Persistent Task/i });
    await expect(addTaskDialog).toBeVisible();
    await addTaskDialog.getByLabel('Task title').fill('Verify Mission Control Ledger');
    await addTaskDialog.getByRole('button', { name: 'Add Task' }).click();
    await expect(addTaskDialog).toBeHidden();
    await expect(page.getByText('Verify Mission Control Ledger', { exact: true })).toBeVisible();

    // Bot Gateways tab
    await page.getByRole('tab', { name: 'Bot Gateways' }).click();
    await page.getByRole('button', { name: '+ New Bot Gateway' }).first().click();
    const gwDialog = page.getByRole('dialog', { name: /New Bot Gateway/i });
    await expect(gwDialog).toBeVisible();
    await gwDialog.getByLabel('Gateway name').fill('eng-alerts');
    await gwDialog.getByRole('button', { name: 'Create Gateway' }).click();
    await expect(gwDialog).toBeHidden();
    await expect(page.getByRole('button', { name: 'eng-alerts', exact: true })).toBeVisible();
    await expect(page.getByText(/\/api\/v1\/bots\/inbound\/slack\?gateway_id=/)).toBeVisible();

    // ATIF Evals tab
    await page.getByRole('tab', { name: 'ATIF Evals' }).click();
    const evalPanel = page.getByTestId('eval-inspector-panel');
    await expect(evalPanel).toBeVisible();
    await evalPanel.getByRole('button', { name: /Inline JSON/i }).click();
    const inlineJsonDialog = page.getByRole('dialog', { name: /Inline ATIF Trace & Suite JSON/i });
    await inlineJsonDialog
      .getByLabel('Inline ATIF trace JSON (optional alternative to trace path)')
      .fill('{"schema_version":"ATIF-v1.8","session_id":"s1","steps":[]}');
    await inlineJsonDialog.getByRole('button', { name: 'Done' }).click();
    await expect(inlineJsonDialog).toBeHidden();
    await evalPanel.getByRole('button', { name: 'Inspect Trace' }).click();
    await expect(evalPanel).toContainText('claude-sonnet-4-5');

    expect(pageErrors).toEqual([]);
  });

  test('People exposes Org Chart hierarchy and Company Blueprints templates/export', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const state = createInitialState();
    await installParityMocks(page, state);

    await page.goto('/#/people?workspace=/ws');
    await expect(page.getByRole('heading', { level: 1, name: 'People' })).toBeVisible();

    // Org Chart sub-view
    await page.getByRole('button', { name: 'Org Chart' }).click();
    const hierarchy = page.getByRole('list', { name: 'Organization hierarchy' });
    await expect(hierarchy).toBeVisible();
    await expect(hierarchy).toContainText('Lead Architect (Principal Architect)');
    await expect(hierarchy).toContainText('QA Engineer (Staff QA)');
    await expect(page.getByText('Escalation chain: QA Engineer -> Lead Architect')).toBeVisible();

    // Company Blueprints dialog
    await page.getByRole('button', { name: 'Company Blueprints' }).click();
    const bpDialog = page.getByRole('dialog', { name: 'Company Blueprints (Templates, Export & Import)' });
    await expect(bpDialog).toBeVisible();
    await expect(bpDialog).toContainText('Starter Engineering Org');
    await bpDialog.getByRole('button', { name: 'Dry-Run Preview' }).click();
    await expect(bpDialog).toContainText('Dry-run preview (starter-eng): 2 created');

    await bpDialog.getByRole('tab', { name: 'Export JSON' }).click();
    await bpDialog.getByRole('button', { name: 'Export Current Workspace Blueprint' }).click();
    await expect(bpDialog).toContainText('"kind": "veasel.company.json"');

    expect(pageErrors).toEqual([]);
  });
});

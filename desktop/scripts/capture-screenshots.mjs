#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP_DIR = path.resolve(SCRIPT_DIR, '..');
const REPO_ROOT = path.resolve(DESKTOP_DIR, '..');

const VIEWPORT = { width: 1440, height: 900 };
const DEVICE_SCALE_FACTOR = 2;

const SESSION_PRIMARY = 'sess-obsidian-auth';
const SESSION_REFINERY = 'sess-refinery-queue';
const SESSION_GATEWAY = 'sess-gateway-ratelimit';
const SESSION_DOCS = 'sess-docs-openapi';

const SAMPLE_SANDBOX_POLICY_V = `module main

import os

pub struct SandboxPolicy {
pub:
\trequire_isolation  bool = true
\tallow_unsandboxed  bool
\tnetwork_isolated   bool = true
}

pub enum SandboxDecision {
\tisolated
\trefused_missing_runtime
\tunsandboxed_override
}

pub fn evaluate_sandbox_policy(policy SandboxPolicy, has_bwrap bool) SandboxDecision {
\tif !policy.require_isolation {
\t\treturn .unsandboxed_override
\t}
\tif has_bwrap {
\t\treturn .isolated
\t}
\tif policy.allow_unsandboxed {
\t\treturn .unsandboxed_override
\t}
\treturn .refused_missing_runtime
}

pub fn resolve_bwrap_binary() ?string {
\treturn os.find_abs_path_of_executable('bwrap') or { return none }
}
`;

const SAMPLE_AGENT_RUNTIME_V = `module main

pub struct TurnDispatch {
pub:
\tsession_id string
\tprovider   string
\tmodel      string
\tpolicy     SandboxDecision
}

pub fn dispatch_turn(session_id string, provider string, model string) !TurnDispatch {
\tpolicy := evaluate_sandbox_policy(SandboxPolicy{}, resolve_bwrap_binary() != none)
\tif policy == .refused_missing_runtime {
\t\treturn error('sandbox runtime unavailable: install bubblewrap or opt in explicitly')
\t}
\treturn TurnDispatch{
\t\tsession_id: session_id
\t\tprovider: provider
\t\tmodel: model
\t\tpolicy: policy
\t}
}
`;

const SAMPLE_SANDBOX_DIFF = `diff --git a/src/sandbox_policy.v b/src/sandbox_policy.v
index 4a91f0c..8e21b7d 100644
--- a/src/sandbox_policy.v
+++ b/src/sandbox_policy.v
@@ -14,9 +14,13 @@ pub enum SandboxDecision {
 }
 
 pub fn evaluate_sandbox_policy(policy SandboxPolicy, has_bwrap bool) SandboxDecision {
-\tif has_bwrap {
+\tif !policy.require_isolation {
+\t\treturn .unsandboxed_override
+\t}
+\tif has_bwrap {
 \t\treturn .isolated
 \t}
-\treturn .unsandboxed_override
+\tif policy.allow_unsandboxed {
+\t\treturn .unsandboxed_override
+\t}
+\treturn .refused_missing_runtime
 }
`;

function parseArgs(argv) {
  let outDir = path.resolve(REPO_ROOT, 'dist', 'screenshots');
  let baseUrl = process.env.VEASEL_SCREENSHOTS_BASE_URL ?? '';
  let skipBuild = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--out-dir' && argv[i + 1]) {
      outDir = path.resolve(argv[i + 1]);
      i += 1;
    } else if (arg === '--base-url' && argv[i + 1]) {
      baseUrl = argv[i + 1];
      i += 1;
    } else if (arg === '--skip-build') {
      skipBuild = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node desktop/scripts/capture-screenshots.mjs [--out-dir <dir>] [--base-url <url>] [--skip-build]');
      process.exit(0);
    }
  }
  return { outDir, baseUrl, skipBuild };
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        server.close(() => reject(new Error('Failed to allocate loopback port')));
        return;
      }
      const { port } = addr;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function waitForHttpReady(url, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Server still starting.
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Preview server did not respond at ${url} within ${timeoutMs}ms`);
}

function ensureDesktopBuilt() {
  const distIndex = path.join(DESKTOP_DIR, 'dist', 'index.html');
  if (fs.existsSync(distIndex)) return;
  console.log('Building Veasel Desktop renderer bundle (pnpm build)...');
  const res = spawnSync('pnpm', ['build'], {
    cwd: DESKTOP_DIR,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (res.status !== 0) {
    throw new Error(`pnpm build exited with status ${res.status}`);
  }
}

async function startPreviewServer() {
  const port = await findFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const viteBin = path.join(DESKTOP_DIR, 'node_modules', '.bin', 'vite');
  const child = spawn(viteBin, ['preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: DESKTOP_DIR,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString('utf8');
  });
  try {
    await waitForHttpReady(baseUrl);
  } catch (err) {
    child.kill('SIGTERM');
    throw new Error(`${err instanceof Error ? err.message : String(err)}\n${stderr}`);
  }
  return {
    baseUrl,
    stop: () =>
      new Promise((resolve) => {
        if (child.killed || child.exitCode !== null) {
          resolve();
          return;
        }
        child.once('exit', () => resolve());
        child.kill('SIGTERM');
        setTimeout(() => {
          if (child.exitCode === null) child.kill('SIGKILL');
          resolve();
        }, 3000);
      }),
  };
}

function buildFixtures() {
  const sessions = [
    {
      id: SESSION_PRIMARY,
      title: 'Sandbox policy & PTY',
      directory: '/ws/veasel',
      created_at: '2026-12-15T03:12:00.000Z',
      preferred_provider: 'claude-code',
      preferred_model: 'claude-sonnet-4-6',
      last_provider: 'claude-code',
      last_model: 'claude-sonnet-4-6',
      permission_mode: 'ask',
      prefs_version: 3,
    },
    {
      id: SESSION_REFINERY,
      title: 'Refinery Gate 2',
      directory: '/ws/veasel',
      created_at: '2026-12-15T02:40:00.000Z',
      preferred_provider: 'codex',
      preferred_model: 'gpt-5.4',
      last_provider: 'codex',
      last_model: 'gpt-5.4',
      permission_mode: 'accept-edits',
      prefs_version: 2,
    },
    {
      id: SESSION_GATEWAY,
      title: 'SSE rate limiter',
      directory: '/ws/api-gateway',
      created_at: '2026-12-15T01:55:00.000Z',
      preferred_provider: 'muse',
      preferred_model: 'muse-wonder-1.0',
      last_provider: 'muse',
      last_model: 'muse-wonder-1.0',
      permission_mode: 'ask',
      prefs_version: 1,
    },
    {
      id: SESSION_DOCS,
      title: 'Sync OpenAPI schema',
      directory: '/ws/docs-portal',
      created_at: '2026-12-14T22:10:00.000Z',
      preferred_provider: 'opencode',
      preferred_model: 'gpt-5.4',
      last_provider: 'opencode',
      last_model: 'gpt-5.4',
      permission_mode: 'plan',
      prefs_version: 1,
    },
  ];

  const cliProviders = [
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
    {
      id: 'codex',
      name: 'OpenAI Codex',
      exec: 'codex',
      protocol: 'app-server',
      installed: true,
      version: '0.38.0',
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
    {
      id: 'opencode',
      name: 'OpenCode',
      exec: 'opencode',
      protocol: 'acp',
      installed: true,
      version: '1.2.4',
      auth_probe_present: true,
      auth_state: 'verified',
      auth_method: 'oauth',
      account_mode: 'go',
      auth_error: '',
      permission_modes: ['ask', 'accept-edits', 'plan'],
      session_resume_verified: true,
      usage_reporting: 'session',
      launchable: true,
    },
    {
      id: 'muse',
      name: 'Muse Code',
      exec: 'muse',
      protocol: 'acp',
      installed: true,
      version: '1.0.4',
      auth_probe_present: true,
      auth_state: 'verified',
      auth_method: 'api-key',
      account_mode: 'wonder',
      auth_error: '',
      permission_modes: ['ask', 'accept-edits', 'plan'],
      session_resume_verified: true,
      usage_reporting: 'session',
      launchable: true,
    },
    {
      id: 'cursor-agent',
      name: 'Cursor Agent',
      exec: 'cursor-agent',
      protocol: 'acp',
      installed: true,
      version: '2026.12.1',
      auth_probe_present: true,
      auth_state: 'probe-present',
      auth_method: 'cursor-cli',
      account_mode: 'pro',
      auth_error: '',
      permission_modes: ['ask', 'plan'],
      session_resume_verified: false,
      usage_reporting: 'none',
      launchable: false,
      launch_reason: 'ACP permission handshake pending verification',
    },
  ];

  const primaryMessages = [
    {
      id: 1,
      role: 'user',
      content:
        'Harden `src/sandbox_policy.v` so stdio MCP servers fail closed when `bwrap` is missing on Linux.',
      created_at: '2026-12-15T03:12:04.000Z',
    },
    {
      id: 2,
      role: 'assistant',
      content: [
        'Audited `src/sandbox_policy.v`. Updated `evaluate_sandbox_policy()` to return `.refused_missing_runtime` unless `allow_unsandboxed` is opted in:',
        '',
        '```v',
        'if !policy.allow_unsandboxed {',
        '\treturn .refused_missing_runtime',
        '}',
        '```',
        '',
        'Verified 14/14 assertions in `src/sandbox_policy_test.v`. Ready for your approval under **ask** policy.',
      ].join('\n'),
      created_at: '2026-12-15T03:12:18.000Z',
    },
  ];

  const primaryJournal = [
    { id: 101, type: 'message.created', session_id: SESSION_PRIMARY, created_at: '2026-12-15T03:12:04.000Z', data: {} },
    { id: 102, type: 'message.created', session_id: SESSION_PRIMARY, created_at: '2026-12-15T03:12:18.000Z', data: {} },
    {
      id: 103,
      type: 'session.turn_completed',
      session_id: SESSION_PRIMARY,
      created_at: '2026-12-15T03:12:18.000Z',
      data: {
        operation_id: 'op-sandbox-1',
        status: 'completed',
        usage_reported: true,
        input_tokens: 6420,
        output_tokens: 1840,
        cache_read_tokens: 4100,
      },
    },
  ];

  const teamworkSnapshot = {
    run: {
      id: 'team-refinery-1',
      request_id: 'req-refinery-1',
      session_id: SESSION_REFINERY,
      goal: 'Verify Gate 2 M1/M2 & merge Refinery queue',
      refined_brief: 'Run two-stage spec + quality gates and merge verified worktrees onto main.',
      status: 'running',
      phase_label: 'Gate 2 Verification',
      phase_index: 3,
      phase_total: 4,
      skip_interview: true,
      execution_policy: 'accept-edits',
      spec_review_status: 'passed',
      quality_review_status: 'pending',
      summary: 'Spec review passed; quality reviewer verifying diff coverage.',
      error: '',
      cancel_requested: false,
      created_at: '2026-12-15T02:41:00.000Z',
      updated_at: '2026-12-15T03:10:00.000Z',
    },
    interview: { generating: false, round: 1, max_rounds: 2, ready_to_launch: true, questions: [], answers: [] },
    members: [
      {
        id: 'm-coord',
        team_id: 'team-refinery-1',
        name: 'coordinator',
        role: 'coordinator',
        agent_id: 'coordinator',
        status: 'working',
        activity: 'Monitoring Refinery queue & CI checks',
        owned_paths: [],
        created_at: '2026-12-15T02:41:00.000Z',
        updated_at: '2026-12-15T03:10:00.000Z',
      },
      {
        id: 'm-impl',
        team_id: 'team-refinery-1',
        name: 'implementer-1',
        role: 'implementer',
        agent_id: 'implementer',
        status: 'completed',
        owned_paths: ['src/sandbox_policy.v', 'src/sandbox_policy_test.v'],
        model: 'claude-sonnet-4-6',
        result_summary: 'Hardened fail-closed policy and added 14 unit tests',
        created_at: '2026-12-15T02:41:00.000Z',
        updated_at: '2026-12-15T03:05:00.000Z',
      },
      {
        id: 'm-rev',
        team_id: 'team-refinery-1',
        name: 'reviewer-1',
        role: 'reviewer',
        agent_id: 'reviewer',
        status: 'working',
        activity: 'Auditing PTY FD inheritance & Windows ConPTY path',
        owned_paths: ['src/agent_runtime.v'],
        model: 'gpt-5.4',
        created_at: '2026-12-15T03:05:30.000Z',
        updated_at: '2026-12-15T03:10:00.000Z',
      },
    ],
    tasks: [
      {
        id: 't1',
        team_id: 'team-refinery-1',
        seq: 1,
        title: 'Harden bubblewrap fail-closed policy',
        description: 'Require explicit opt-in before running unsandboxed stdio MCP',
        role: 'implementer',
        assigned_member: 'implementer-1',
        owned_paths: ['src/sandbox_policy.v'],
        depends_on: [],
        status: 'completed',
        note: '14/14 assertions pass',
        created_at: '2026-12-15T02:41:00.000Z',
        updated_at: '2026-12-15T03:05:00.000Z',
      },
      {
        id: 't2',
        team_id: 'team-refinery-1',
        seq: 2,
        title: 'Verify Gate 2 security invariants',
        description: 'Confirm O_CLOEXEC on lock files and zero token leakage',
        role: 'reviewer',
        assigned_member: 'reviewer-1',
        owned_paths: ['src/agent_runtime.v'],
        depends_on: ['t1'],
        status: 'in_progress',
        created_at: '2026-12-15T03:05:30.000Z',
        updated_at: '2026-12-15T03:10:00.000Z',
      },
    ],
    board: [
      {
        id: 1,
        team_id: 'team-refinery-1',
        seq: 1,
        author: 'implementer-1',
        kind: 'done',
        body: '[done] Hardened src/sandbox_policy.v with fail-closed bwrap guard',
        created_at: '2026-12-15T03:05:00.000Z',
      },
    ],
    merge_queue: [
      {
        id: 'rq-1',
        team_id: 'team-refinery-1',
        position: 1,
        branch: 'feat/sandbox-fail-closed',
        status: 'queued',
        commit_sha: 'c4322415',
      },
      {
        id: 'rq-2',
        team_id: 'team-refinery-1',
        position: 2,
        branch: 'feat/refinery-gate2',
        status: 'merged',
        commit_sha: '50fabc54',
      },
    ],
    ci_remediations: [
      {
        id: 'ci-rem-1',
        attempt: 1,
        max_attempts: 3,
        status: 'passed',
      },
    ],
  };

  return {
    sessions,
    cliProviders,
    primaryMessages,
    primaryJournal,
    teamworkSnapshot,
  };
}

async function installMockVeaselApi(page) {
  const fx = buildFixtures();

  const fulfillJson = (route, payload, status = 200) =>
    route.fulfill({
      status,
      contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify(payload),
    });

  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = url.pathname;
    const method = request.method();

    if (!pathname.startsWith('/v1/') && !pathname.startsWith('/api/v1/')) {
      await route.continue();
      return;
    }

    if (method === 'OPTIONS') {
      await route.fulfill({
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
          'Access-Control-Allow-Headers': '*',
        },
      });
      return;
    }

    if (pathname === '/v1/events' || pathname === '/api/v1/events') {
      await route.fulfill({
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          'Access-Control-Allow-Origin': '*',
        },
        body: 'retry: 60000\n\n',
      });
      return;
    }

    if (pathname === '/v1/health') {
      await fulfillJson(route, { healthy: true, status: 'ok', version: '0.135.0', auth: 'bearer', protocol: 1 });
      return;
    }
    if (pathname === '/api/v1/health' || pathname === '/api/v1/version') {
      await fulfillJson(route, { version: '0.135.0', status: 'ok' });
      return;
    }
    if (pathname === '/v1/capabilities') {
      await fulfillJson(route, { features: ['editor', 'lsp', 'extensions.host', 'teamwork', 'refinery'] });
      return;
    }
    if (pathname === '/v1/providers/cli') {
      await fulfillJson(route, fx.cliProviders);
      return;
    }
    if (pathname === '/v1/config/models') {
      await fulfillJson(route, {
        default_provider: 'anthropic',
        providers: [
          { id: 'anthropic', default_model: 'claude-sonnet-4-6', configured: true },
          { id: 'openai', default_model: 'gpt-5.4', configured: true },
          { id: 'google', default_model: 'gemini-3.5-pro', configured: true },
          { id: 'openrouter', default_model: 'deepseek-r1', configured: false },
        ],
      });
      return;
    }
    if (pathname === '/v1/usage') {
      await fulfillJson(route, {
        reported: true,
        input_tokens: 184320,
        output_tokens: 42190,
        cost_usd: 1.482,
      });
      return;
    }
    if (pathname === '/v1/skills') {
      await fulfillJson(route, {
        roots: [
          { path: '/ws/veasel/.agents/skills', source: 'project', scope: 'workspace', label: 'Project skills' },
          { path: '~/.agents/skills', source: 'user', scope: 'user', label: 'Personal skills' },
        ],
        diagnostics: [],
        skills: [
          {
            key: 'project:deep-review',
            name: 'deep-review',
            description: 'Evidence-based code review across security, correctness, and maintainability.',
            source: 'project',
            scope: 'workspace',
            root: '/ws/veasel/.agents/skills',
            allowed_tools_declared: true,
            allowed_tools: ['read_file', 'grep', 'git_diff'],
          },
          {
            key: 'project:threat-modeling',
            name: 'threat-modeling',
            description: 'STRIDE and agentic trust-boundary review with risk-ranked mitigations.',
            source: 'project',
            scope: 'workspace',
            root: '/ws/veasel/.agents/skills',
            allowed_tools_declared: true,
            allowed_tools: ['read_file', 'search_files'],
          },
          {
            key: 'user:fix-merge-conflicts',
            name: 'fix-merge-conflicts',
            description: 'Non-interactive conflict resolution with full test validation.',
            source: 'user',
            scope: 'user',
            root: '~/.agents/skills',
            allowed_tools_declared: false,
            allowed_tools: [],
          },
        ],
      });
      return;
    }
    if (pathname === '/v1/mcp-servers') {
      await fulfillJson(route, {
        scope: 'mixed',
        path: '~/.local/share/veasel/mcp-servers.json',
        project_path: '/ws/veasel/.mcp.json',
        import_paths: ['/ws/veasel/.mcp.json'],
        servers: [
          {
            name: 'github',
            scope: 'user',
            enabled: true,
            transport: 'stdio',
            command: 'gh-mcp-server',
            env_keys: ['GITHUB_TOKEN'],
          },
          {
            name: 'veasel-memory',
            scope: 'project',
            enabled: true,
            transport: 'stdio',
            command: 'veasel-memory-mcp',
            env_keys: ['VEASEL_DATA_DIR'],
          },
          {
            name: 'docs-index',
            scope: 'project-import',
            enabled: true,
            transport: 'streamable-http',
            url_origin: 'https://docs-mcp.veasel.internal',
            header_names: ['Authorization'],
            config_file: '.mcp.json',
          },
        ],
      });
      return;
    }
    if (pathname === '/v1/goals') {
      await fulfillJson(route, [
        {
          id: 'goal-obsidian',
          title: 'Ship Veasel Obsidian v0.135.0',
          status: 'in_progress',
          delivery_mode: 'teamwork',
          deadline: '2026-12-20',
          created_at: '2026-12-10T00:00:00.000Z',
        },
        {
          id: 'goal-sandbox',
          title: 'Harden Linux bubblewrap & macOS sandbox-exec',
          status: 'completed',
          delivery_mode: 'verify',
          created_at: '2026-12-08T00:00:00.000Z',
        },
        {
          id: 'goal-screenshots',
          title: 'Continuous Retina Screenshot Pipeline',
          status: 'in_progress',
          delivery_mode: 'ci',
          created_at: '2026-12-15T00:00:00.000Z',
        },
      ]);
      return;
    }
    if (pathname.startsWith('/v1/goals/') && pathname.endsWith('/tasks')) {
      const goalId = pathname.split('/')[3];
      const tasksByGoal = {
        'goal-obsidian': [
          { id: 'gt-1', status: 'completed' },
          { id: 'gt-2', status: 'completed' },
          { id: 'gt-3', status: 'completed' },
          { id: 'gt-4', status: 'completed' },
          { id: 'gt-5', status: 'in_progress' },
          { id: 'gt-6', status: 'pending' },
        ],
        'goal-sandbox': [
          { id: 'gs-1', status: 'completed' },
          { id: 'gs-2', status: 'completed' },
          { id: 'gs-3', status: 'completed' },
          { id: 'gs-4', status: 'completed' },
        ],
        'goal-screenshots': [
          { id: 'gc-1', status: 'completed' },
          { id: 'gc-2', status: 'completed' },
          { id: 'gc-3', status: 'in_progress' },
        ],
      };
      await fulfillJson(route, { tasks: tasksByGoal[goalId] ?? [] });
      return;
    }
    if (pathname === '/v1/operations/latest') {
      await fulfillJson(route, {
        operations: [
          {
            operation: {
              id: 'op-refinery-1',
              session_id: SESSION_REFINERY,
              status: 'running',
              provider: 'codex',
              model: 'gpt-5.4',
              created_at: '2026-12-15T03:08:00.000Z',
              updated_at: '2026-12-15T03:11:00.000Z',
            },
          },
          {
            operation: {
              id: 'op-sandbox-1',
              session_id: SESSION_PRIMARY,
              status: 'completed',
              provider: 'claude-code',
              model: 'claude-sonnet-4-6',
              created_at: '2026-12-15T03:12:04.000Z',
              updated_at: '2026-12-15T03:12:18.000Z',
            },
          },
        ],
        next_before: '',
      });
      return;
    }
    if (pathname === '/v1/sessions') {
      await fulfillJson(route, fx.sessions);
      return;
    }
    if (pathname.startsWith('/v1/sessions/')) {
      const rest = pathname.slice('/v1/sessions/'.length);
      const [rawSid, ...parts] = rest.split('/');
      const sid = decodeURIComponent(rawSid ?? '');
      const sub = parts.join('/');

      if (!sub) {
        const found = fx.sessions.find((s) => s.id === sid) ?? fx.sessions[0];
        await fulfillJson(route, found);
        return;
      }
      if (sub === 'messages') {
        await fulfillJson(route, sid === SESSION_PRIMARY ? fx.primaryMessages : []);
        return;
      }
      if (sub === 'events') {
        await fulfillJson(route, sid === SESSION_PRIMARY ? fx.primaryJournal : []);
        return;
      }
      if (sub === 'operations') {
        await fulfillJson(
          route,
          sid === SESSION_REFINERY
            ? [{ id: 'op-refinery-1', status: 'running' }]
            : [{ id: 'op-sandbox-1', status: 'completed' }],
        );
        return;
      }
      if (sub === 'cli-approvals') {
        await fulfillJson(
          route,
          sid === SESSION_PRIMARY
            ? [
                {
                  id: 'app-sandbox-1',
                  tool_name: 'edit_file',
                  input_json: JSON.stringify({
                    path: 'src/sandbox_policy.v',
                    summary: 'Enforce fail-closed bubblewrap check when runtime is missing',
                  }),
                  status: 'pending',
                  created_at: '2026-12-15T03:12:19.000Z',
                },
              ]
            : [],
        );
        return;
      }
      if (sub === 'workspace/edits') {
        await fulfillJson(
          route,
          sid === SESSION_PRIMARY
            ? [
                {
                  id: 'edit-sandbox-1',
                  path: 'src/sandbox_policy.v',
                  status: 'pending',
                  summary: 'Enforce fail-closed bubblewrap check on Linux',
                  created_at: '2026-12-15T03:12:19.000Z',
                },
              ]
            : [],
        );
        return;
      }
      if (sub === 'workspace/commands') {
        await fulfillJson(
          route,
          sid === SESSION_REFINERY
            ? [
                {
                  id: 'cmd-gate2-1',
                  command: 'v -cc clang test sandbox_policy_test.v',
                  status: 'pending',
                  created_at: '2026-12-15T03:09:00.000Z',
                },
              ]
            : [],
        );
        return;
      }
      if (sub === 'mcp-tool-calls') {
        await fulfillJson(
          route,
          sid === SESSION_GATEWAY
            ? [
                {
                  id: 'mcp-gh-1',
                  server_name: 'github',
                  tool_name: 'get_pull_request_checks',
                  arguments_json: '{"owner":"veasel-labs","repo":"veasel","pr":932}',
                  status: 'pending',
                  created_at: '2026-12-15T03:07:00.000Z',
                },
              ]
            : [],
        );
        return;
      }
      if (sub === 'teamwork') {
        await fulfillJson(
          route,
          sid === SESSION_REFINERY
            ? { session_id: sid, active: fx.teamworkSnapshot, runs: [fx.teamworkSnapshot] }
            : { session_id: sid, active: null, runs: [] },
        );
        return;
      }
      if (sub.includes('/refinery/queue')) {
        await fulfillJson(route, { entries: fx.teamworkSnapshot.merge_queue });
        return;
      }
      if (sub.includes('/remediate-ci')) {
        await fulfillJson(route, { runs: fx.teamworkSnapshot.ci_remediations });
        return;
      }
      if (sub === 'workspace/files') {
        await fulfillJson(route, {
          files: [
            'src/sandbox_policy.v',
            'src/sandbox_policy_test.v',
            'src/agent_runtime.v',
            'src/api.v',
            'desktop/src/features/code/CodeView.tsx',
            'tui/src/solid/live-app.tsx',
            'v.mod',
            'README.md',
          ],
          truncated: false,
        });
        return;
      }
      if (sub === 'workspace/file' && method === 'POST') {
        const body = request.postDataJSON() ?? {};
        const filePath = body.path ?? 'src/sandbox_policy.v';
        const content =
          filePath === 'src/agent_runtime.v' ? SAMPLE_AGENT_RUNTIME_V : SAMPLE_SANDBOX_POLICY_V;
        await fulfillJson(route, { path: filePath, content });
        return;
      }
      if (sub === 'workspace/git/changes') {
        await fulfillJson(route, {
          branch: 'feat/sandbox-fail-closed',
          changes: [
            { index: 'M', worktree: ' ', path: 'src/sandbox_policy.v', status: 'M', staged: true, unstaged: false, untracked: false },
            { index: 'A', worktree: ' ', path: 'src/sandbox_policy_test.v', status: 'A', staged: true, unstaged: false, untracked: false },
            { index: ' ', worktree: 'M', path: 'src/agent_runtime.v', status: 'M', staged: false, unstaged: true, untracked: false },
          ],
          truncated: false,
        });
        return;
      }
      if (sub === 'workspace/git/diff') {
        const diffPath = url.searchParams.get('path') ?? 'src/sandbox_policy.v';
        await fulfillJson(route, {
          path: diffPath,
          staged: url.searchParams.get('staged') === 'true',
          diff: SAMPLE_SANDBOX_DIFF,
          truncated: false,
        });
        return;
      }
      if (sub === 'workspace/git/worktrees') {
        await fulfillJson(route, {
          worktrees: [
            { path: '/ws/veasel', branch: 'main', head: 'c4322415a8b0', locked: false, missing: false, is_main: true },
            { path: '/ws/wt-sandbox', branch: 'feat/sandbox-fail-closed', head: '97f9be87e120', locked: false, missing: false, is_main: false },
            { path: '/ws/wt-refinery', branch: 'feat/refinery-gate2', head: '50fabc54f019', locked: false, missing: false, is_main: false },
          ],
        });
        return;
      }
      if (sub === 'workspace/git/diff-comments') {
        await fulfillJson(route, []);
        return;
      }
      await fulfillJson(route, {});
      return;
    }

    if (pathname === '/v1/editor/open' && method === 'POST') {
      const body = request.postDataJSON() ?? {};
      const filePath = body.path ?? 'src/sandbox_policy.v';
      const content = filePath === 'src/agent_runtime.v' ? SAMPLE_AGENT_RUNTIME_V : SAMPLE_SANDBOX_POLICY_V;
      await fulfillJson(route, {
        buffer_id: `buf:${filePath}`,
        path: filePath,
        version: 1,
        line_count: content.split('\n').length,
        byte_len: Buffer.byteLength(content, 'utf8'),
      });
      return;
    }
    if (pathname === '/v1/editor/buffer') {
      const bufferId = url.searchParams.get('buffer_id') ?? 'buf:src/sandbox_policy.v';
      const filePath = bufferId.replace(/^buf:/, '');
      const content = filePath === 'src/agent_runtime.v' ? SAMPLE_AGENT_RUNTIME_V : SAMPLE_SANDBOX_POLICY_V;
      await fulfillJson(route, {
        buffer_id: bufferId,
        path: filePath,
        version: 1,
        line_count: content.split('\n').length,
        byte_len: Buffer.byteLength(content, 'utf8'),
        lines: content.split('\n'),
      });
      return;
    }
    if (pathname === '/v1/lsp/diagnostics') {
      await fulfillJson(route, {
        available: true,
        items: [
          {
            path: 'src/sandbox_policy.v',
            line: 29,
            col: 2,
            severity: 'info',
            code: 'VEASEL012',
            source: 'v-analyzer',
            message: 'Consider memoizing resolve_bwrap_binary() per worker turn',
          },
        ],
      });
      return;
    }
    if (pathname === '/v1/extensions/host') {
      await fulfillJson(route, {
        available: true,
        runtime: 'bun',
        runtime_mode: 'sidecar',
        state: 'running',
        pid: 48210,
        loaded_count: 2,
        activated: [
          { id: 'veasel.v-analyzer', version: '0.4.2', code_loading_ms: 14, activate_ms: 9, failed: false },
          { id: 'veasel.git-lens', version: '1.2.0', code_loading_ms: 11, activate_ms: 6, failed: false },
        ],
        activated_ids: ['veasel.v-analyzer', 'veasel.git-lens'],
        commands: [],
        diagnostics_count: 1,
        notices: [],
      });
      return;
    }
    if (pathname === '/v1/extensions') {
      await fulfillJson(route, {
        extensions: [
          {
            id: 'veasel.v-analyzer',
            name: 'v-analyzer',
            publisher: 'veasel',
            display_name: 'V Analyzer',
            description: 'LSP diagnostics & go-to-definition for V modules',
            version: '0.4.2',
            compatibility: 'vscode',
            activation_events: ['onLanguage:v'],
            source: 'bundled',
          },
        ],
        activated_ids: ['veasel.v-analyzer', 'veasel.git-lens'],
      });
      return;
    }
    if (pathname === '/api/v1/memory') {
      await fulfillJson(route, {
        ok: true,
        entries: [
          {
            id: 'learn-bwrap',
            type: 'learning',
            title: 'Linux stdio MCP requires bubblewrap isolation',
            provenance: { file: 'knowledge/learnings/sandbox.md', project: 'veasel' },
          },
        ],
      });
      return;
    }
    if (pathname === '/api/v1/tools') {
      await fulfillJson(route, { tools: [] });
      return;
    }

    await fulfillJson(route, {});
  });
}

async function waitForPageSettled(page) {
  await page.evaluate(() => globalThis.document.fonts.ready);
  await page.waitForTimeout(350);
}

async function captureShots(baseUrl, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch({ headless: true });

  try {
    const context = await browser.newContext({
      viewport: VIEWPORT,
      deviceScaleFactor: DEVICE_SCALE_FACTOR,
      reducedMotion: 'reduce',
    });

    const page = await context.newPage();
    await page.addInitScript(() => {
      globalThis.localStorage.setItem('atk.appearance.theme', 'dusk');
      globalThis.localStorage.setItem('at-world-pack', 'cozy-valley');
    });

    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await installMockVeaselApi(page);

    // 1. Focus (Obsidian dark)
    await page.goto(`${baseUrl}/#/focus?thread=${SESSION_PRIMARY}`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { level: 1, name: /Sandbox policy/ }).waitFor({ timeout: 20_000 });
    await page.getByText('Audited').waitFor({ timeout: 10_000 });
    await page.getByText('src/sandbox_policy.v').first().waitFor({ timeout: 10_000 });
    await waitForPageSettled(page);
    await page.screenshot({ path: path.join(outDir, 'desktop-focus-obsidian.png'), type: 'png' });
    console.log('Captured desktop-focus-obsidian.png');

    // 2. Focus (Daylight light)
    await page.getByRole('button', { name: 'Switch to Daylight light theme' }).click();
    await page.waitForFunction(() => globalThis.document.documentElement.dataset.theme === 'meadow');
    await waitForPageSettled(page);
    await page.screenshot({ path: path.join(outDir, 'desktop-focus-daylight.png'), type: 'png' });
    console.log('Captured desktop-focus-daylight.png');

    // Switch back to Obsidian dark for remaining Obsidian surfaces
    await page.getByRole('button', { name: 'Switch to Obsidian dark theme' }).click();
    await page.waitForFunction(() => globalThis.document.documentElement.dataset.theme === 'dusk');

    // 3. Code Workbench (/code)
    await page.goto(`${baseUrl}/#/code?session=${SESSION_PRIMARY}`, { waitUntil: 'networkidle' });
    await page.getByRole('tree', { name: 'Files' }).waitFor({ timeout: 20_000 });
    await page.getByRole('button', { name: /agent_runtime\.v/ }).click();
    await page.getByRole('button', { name: /sandbox_policy\.v/ }).first().click();
    await page.getByText('evaluate_sandbox_policy').first().waitFor({ timeout: 10_000 });
    await page.getByRole('button', { name: 'Terminal / Diagnostics' }).click();
    await waitForPageSettled(page);
    await page.screenshot({ path: path.join(outDir, 'desktop-code-obsidian.png'), type: 'png' });
    console.log('Captured desktop-code-obsidian.png');

    // 4. Mission Control (/mission-control)
    await page.goto(`${baseUrl}/#/mission-control`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { level: 1, name: 'Mission Control' }).waitFor({ timeout: 20_000 });
    await page.getByText('Backend online').waitFor({ timeout: 15_000 });
    await page.getByText('Verify Gate 2 M1/M2 & merge Refinery queue').waitFor({ timeout: 10_000 });
    await waitForPageSettled(page);
    await page.screenshot({ path: path.join(outDir, 'desktop-mission-control-obsidian.png'), type: 'png' });
    console.log('Captured desktop-mission-control-obsidian.png');

    // 5. World (/world)
    await page.goto(`${baseUrl}/#/world`, { waitUntil: 'networkidle' });
    await page.getByRole('application', { name: 'Semantic workspace world' }).waitFor({ timeout: 20_000 });
    await page.waitForFunction(() => {
      const canvas = globalThis.document.querySelector('canvas');
      const entities = globalThis.document.querySelectorAll('[data-entity-id]');
      return Boolean(canvas && canvas.width > 0 && canvas.height > 0 && entities.length > 0);
    });
    await waitForPageSettled(page);
    await page.screenshot({ path: path.join(outDir, 'desktop-world-obsidian.png'), type: 'png' });
    console.log('Captured desktop-world-obsidian.png');

    // 6. Providers (/providers)
    await page.goto(`${baseUrl}/#/providers`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { level: 1, name: 'What Veasel can use' }).waitFor({ timeout: 20_000 });
    await page.getByRole('heading', { level: 3, name: 'Claude Code' }).waitFor({ timeout: 10_000 });
    await page.getByText('deep-review').waitFor({ timeout: 10_000 });
    await waitForPageSettled(page);
    await page.screenshot({ path: path.join(outDir, 'desktop-providers-obsidian.png'), type: 'png' });
    console.log('Captured desktop-providers-obsidian.png');

    if (pageErrors.length > 0) {
      throw new Error(`Desktop renderer emitted page errors:\n${pageErrors.join('\n')}`);
    }
  } finally {
    await browser.close();
  }
}

async function main() {
  const { outDir, baseUrl: providedBaseUrl, skipBuild } = parseArgs(process.argv.slice(2));
  if (!providedBaseUrl && !skipBuild) {
    ensureDesktopBuilt();
  }
  const server = providedBaseUrl ? null : await startPreviewServer();
  const targetUrl = providedBaseUrl || server.baseUrl;
  try {
    await captureShots(targetUrl, outDir);
  } finally {
    if (server) await server.stop();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

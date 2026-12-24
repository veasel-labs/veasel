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
    {
      id: 3,
      role: 'user',
      content: 'Also check `src/agent_runtime.v` so turn dispatch surfaces a clear error when isolation is missing.',
      created_at: '2026-12-15T03:13:00.000Z',
    },
    {
      id: 4,
      role: 'assistant',
      content: 'Updated `dispatch_turn()` in `src/agent_runtime.v` to fail closed with an explicit actionable hint.',
      created_at: '2026-12-15T03:13:14.000Z',
    },
    {
      id: 5,
      role: 'user',
      content: 'Add checkpoint metadata and verify `desktop/src/features/focus/` tests pass cleanly.',
      created_at: '2026-12-15T03:14:00.000Z',
    },
    {
      id: 6,
      role: 'assistant',
      content: 'Recorded turn checkpoints and confirmed all Focus ergonomics Vitest specs pass.',
      created_at: '2026-12-15T03:14:19.000Z',
    },
    {
      id: 7,
      role: 'user',
      content: 'Summarize remaining diff hunks for Gate 1 review.',
      created_at: '2026-12-15T03:15:00.000Z',
    },
    {
      id: 8,
      role: 'assistant',
      content: 'All 3 modified files (`src/sandbox_policy.v`, `src/sandbox_policy_test.v`, `src/agent_runtime.v`) are ready in Working tree.',
      created_at: '2026-12-15T03:15:12.000Z',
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
    { id: 104, type: 'message.created', session_id: SESSION_PRIMARY, created_at: '2026-12-15T03:13:00.000Z', data: {} },
    { id: 105, type: 'message.created', session_id: SESSION_PRIMARY, created_at: '2026-12-15T03:13:14.000Z', data: {} },
    {
      id: 106,
      type: 'session.turn_completed',
      session_id: SESSION_PRIMARY,
      created_at: '2026-12-15T03:13:14.000Z',
      data: { operation_id: 'op-sandbox-2', status: 'completed', usage_reported: true, input_tokens: 2100, output_tokens: 640 },
    },
    { id: 107, type: 'message.created', session_id: SESSION_PRIMARY, created_at: '2026-12-15T03:14:00.000Z', data: {} },
    { id: 108, type: 'message.created', session_id: SESSION_PRIMARY, created_at: '2026-12-15T03:14:19.000Z', data: {} },
    {
      id: 109,
      type: 'session.turn_completed',
      session_id: SESSION_PRIMARY,
      created_at: '2026-12-15T03:14:19.000Z',
      data: { operation_id: 'op-sandbox-3', status: 'completed', usage_reported: true, input_tokens: 1850, output_tokens: 520 },
    },
    { id: 110, type: 'message.created', session_id: SESSION_PRIMARY, created_at: '2026-12-15T03:15:00.000Z', data: {} },
    { id: 111, type: 'message.created', session_id: SESSION_PRIMARY, created_at: '2026-12-15T03:15:12.000Z', data: {} },
    {
      id: 112,
      type: 'session.turn_completed',
      session_id: SESSION_PRIMARY,
      created_at: '2026-12-15T03:15:12.000Z',
      data: { operation_id: 'op-sandbox-4', status: 'completed', usage_reported: true, input_tokens: 1200, output_tokens: 390 },
    },
  ];

  const gatewayMessages = [
    {
      id: 21,
      role: 'user',
      content: 'Audit `src/sandbox_policy.v` and run the V test suite to confirm fail-closed runtime refusal.',
      created_at: '2026-12-15T03:06:00.000Z',
    },
    {
      id: 22,
      role: 'assistant',
      content:
        'Inspected `evaluate_sandbox_policy()`. Preparing the fail-closed patch on `src/sandbox_policy.v` and verification command in `src/sandbox_policy_test.v`.',
      created_at: '2026-12-15T03:06:22.000Z',
    },
  ];

  const gatewayJournal = [
    { id: 201, type: 'message.created', session_id: SESSION_GATEWAY, created_at: '2026-12-15T03:06:00.000Z', data: {} },
    { id: 202, type: 'message.created', session_id: SESSION_GATEWAY, created_at: '2026-12-15T03:06:22.000Z', data: {} },
    {
      id: 203,
      type: 'session.turn_completed',
      session_id: SESSION_GATEWAY,
      created_at: '2026-12-15T03:06:22.000Z',
      data: { operation_id: 'op-gateway-1', status: 'completed', usage_reported: true, input_tokens: 3180, output_tokens: 740 },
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
      brand_id: 'veasel-labs',
      repositories: [
        { id: 'veasel-core', name: 'veasel-core', path: '/ws/veasel', default_branch: 'main', vcs: 'git' },
        { id: 'veasel-desktop', name: 'veasel-desktop', path: '/ws/veasel/desktop', default_branch: 'main', vcs: 'git' },
      ],
      directories: ['/ws/veasel', '/ws/veasel/desktop', '/ws/veasel/tui'],
      websites: [],
      social_accounts: [],
      knowledge_paths: ['/ws/veasel/docs'],
      goal_ids: ['goal-obsidian'],
      intent_ids: ['intent-1'],
      person_ids: ['reviewer', 'tester'],
      permission_scope: ['read', 'write'],
      updated_at: '2026-12-15T03:12:00.000Z',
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
      repositories: [{ id: 'gateway', name: 'api-gateway', path: '/ws/api-gateway', default_branch: 'main', vcs: 'git' }],
      directories: ['/ws/api-gateway'],
      websites: [],
      social_accounts: [],
      knowledge_paths: [],
      goal_ids: [],
      intent_ids: [],
      person_ids: [],
      permission_scope: ['read', 'write'],
      updated_at: '2026-12-15T01:55:00.000Z',
    },
    {
      id: 'obsidian-launch',
      name: 'Obsidian Launch Film',
      kind: 'creative',
      workspace: '/ws/veasel',
      target: '/ws/obsidian-launch',
      status: 'ok',
      public_visibility: 'public',
      social_enabled: true,
      brand_id: 'veasel-labs',
      repositories: [],
      directories: ['/ws/obsidian-launch'],
      websites: [],
      social_accounts: [],
      knowledge_paths: [],
      goal_ids: [],
      intent_ids: [],
      person_ids: [],
      permission_scope: ['read', 'write'],
      updated_at: '2026-12-14T22:10:00.000Z',
    },
  ];

  const boardIssues = [
    {
      id: 'iss-101',
      project_id: 'veasel',
      title: 'Harden bubblewrap fail-closed policy on Linux stdio MCP',
      body: 'Require explicit allow_unsandboxed opt-in whenever bwrap is unavailable.',
      status: 'in_progress',
      priority: 'urgent',
      assignee_preset_id: 'security-auditor',
      linked_session_id: SESSION_PRIMARY,
      wakeup_at: '2026-12-15T04:00:00.000Z',
      wakeup_reason: 'verify_gate_2',
      created_at: '2026-12-15T01:00:00.000Z',
      updated_at: '2026-12-15T03:12:00.000Z',
    },
    {
      id: 'iss-102',
      project_id: 'veasel',
      title: 'Ship Ops Kanban Board & Governance Breakers in Mission Control',
      body: 'Wire /api/v1/board/issues* and /api/v1/governance/* into Mission Control tabs.',
      status: 'in_review',
      priority: 'high',
      assignee_preset_id: 'desktop-lead',
      linked_session_id: SESSION_REFINERY,
      wakeup_at: '',
      wakeup_reason: '',
      created_at: '2026-12-15T01:20:00.000Z',
      updated_at: '2026-12-15T03:10:00.000Z',
    },
    {
      id: 'iss-103',
      project_id: 'api-gateway',
      title: 'Add sliding-window SSE rate limiter for /v1/events',
      body: 'Prevent burst reconnect storms from saturating worker threads.',
      status: 'todo',
      priority: 'medium',
      assignee_preset_id: 'gateway-bot',
      linked_session_id: SESSION_GATEWAY,
      wakeup_at: '',
      wakeup_reason: '',
      created_at: '2026-12-15T02:00:00.000Z',
      updated_at: '2026-12-15T02:00:00.000Z',
    },
    {
      id: 'iss-104',
      project_id: 'veasel',
      title: 'Document /steer and /board TUI slash commands',
      body: 'Add usage examples to the onboarding guide.',
      status: 'backlog',
      priority: 'low',
      assignee_preset_id: '',
      linked_session_id: '',
      wakeup_at: '',
      wakeup_reason: '',
      created_at: '2026-12-14T20:00:00.000Z',
      updated_at: '2026-12-14T20:00:00.000Z',
    },
    {
      id: 'iss-105',
      project_id: 'veasel',
      title: 'Default Focus & Teamwork to Auto working context',
      body: 'Live-route task descriptions across multi-repo projects.',
      status: 'done',
      priority: 'high',
      assignee_preset_id: 'desktop-lead',
      linked_session_id: SESSION_PRIMARY,
      wakeup_at: '',
      wakeup_reason: '',
      created_at: '2026-12-14T18:00:00.000Z',
      updated_at: '2026-12-15T00:30:00.000Z',
    },
  ];

  const boardComments = {
    'iss-101': [
      {
        id: 'cmt-1',
        issue_id: 'iss-101',
        author_kind: 'agent',
        author_id: 'security-auditor',
        body: 'Confirmed `resolve_bwrap_binary()` returns `.refused_missing_runtime` when bwrap is absent. @desktop-lead ready for Gate 2 verification.',
        mentions: ['desktop-lead'],
        created_at: '2026-12-15T03:11:00.000Z',
      },
    ],
  };

  const automations = [
    {
      id: 'auto-ci-triage',
      project_id: 'veasel',
      name: 'Nightly Regression & Screenshot Audit',
      schedule: '0 3 * * *',
      trigger_kind: 'cron',
      prompt: 'Run desktop type-check, vitest, and Playwright visual audit.',
      preset_id: 'qa-verifier',
      enabled: true,
      last_run_at: 1765768320,
      updated_at: 1765768320,
    },
    {
      id: 'auto-pr-gate',
      project_id: 'veasel',
      name: 'PR Gate 2 Security Sweep',
      schedule: 'on:pull_request',
      trigger_kind: 'ci',
      prompt: 'Audit sandbox policy, PTY FD flags, and bearer token isolation.',
      preset_id: 'security-auditor',
      enabled: true,
      last_run_at: 1765764000,
      updated_at: 1765764000,
    },
    {
      id: 'auto-webhook-release',
      project_id: 'api-gateway',
      name: 'Release Tag Verification Hook',
      schedule: 'hmac-sha256:/hooks/release',
      trigger_kind: 'webhook',
      prompt: 'Verify checksums and publish immutable release manifest.',
      preset_id: 'release-bot',
      enabled: false,
      last_run_at: 0,
      updated_at: 1765750000,
    },
  ];

  const automationRuns = {
    'auto-ci-triage': [
      {
        id: 'arun-1',
        automation_id: 'auto-ci-triage',
        project_id: 'veasel',
        status: 'completed',
        summary: '624/624 unit tests passed; 15/15 Retina screenshots verified with 0 console errors.',
        artifact_path: 'dist/screenshots/screenshots-manifest.json',
        started_at: 1765768260,
        finished_at: 1765768320,
      },
    ],
  };

  const budgetPolicies = [
    {
      id: 'bud-global',
      scope_kind: 'global',
      scope_id: '',
      max_tokens: 2000000,
      max_usd_cents: 2500,
      max_consecutive_errors: 5,
      max_identical_tool_calls: 8,
      action_on_trip: 'escalate_ask',
      enabled: true,
      updated_at: '2026-12-15T01:00:00.000Z',
    },
    {
      id: 'bud-veasel',
      scope_kind: 'project',
      scope_id: 'veasel',
      max_tokens: 500000,
      max_usd_cents: 800,
      max_consecutive_errors: 3,
      max_identical_tool_calls: 5,
      action_on_trip: 'pause',
      enabled: true,
      updated_at: '2026-12-15T02:00:00.000Z',
    },
  ];

  const breakerEvents = [
    {
      id: 'brk-1',
      session_id: SESSION_GATEWAY,
      project_id: 'api-gateway',
      preset_id: 'gateway-bot',
      reason: 'identical_tool_call_limit',
      detail: 'Repeated GET /v1/health check 6 consecutive times without state change.',
      action_taken: 'pause',
      resolved: false,
      created_at: '2026-12-15T02:55:00.000Z',
    },
  ];

  const assistantState = {
    version: '0.145.0-unified',
    data_dir: '/ws/.veasel',
    manifest_path: '/ws/.veasel/veasel.manifest.json',
    manifest_exists: true,
    manifest_in_sync: true,
    project_count: projects.length,
    repo_count: 3,
    session_count: sessions.length,
    group_count: 1,
    preset_count: 3,
    automation_count: automations.length,
    attention_count: 2,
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
  };

  const assistantSession = {
    id: 'sess-veasel-assistant',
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
  };

  const assistantMessages = [
    {
      id: 1,
      session_id: 'sess-veasel-assistant',
      role: 'user',
      content: '/overview',
      created_at: '2026-12-15T03:00:00.000Z',
    },
    {
      id: 2,
      session_id: 'sess-veasel-assistant',
      role: 'assistant',
      content: [
        '### Workspace Overview',
        '- **Projects**: `Veasel Core & Desktop` (2 repos), `Edge API Gateway` (1 repo), `Obsidian Launch Film` (0 repos · creative)',
        '- **Sessions**: 4 active workspace sessions · 2 pending approvals',
        '- **Autopilots & Governance**: 2/3 autopilots enabled · 1 active circuit breaker on `api-gateway`',
        '',
        '```json',
        '{"manifest_in_sync": true, "projects": 3, "automations": 3}',
        '```',
      ].join('\n'),
      created_at: '2026-12-15T03:00:02.000Z',
    },
  ];

  return {
    sessions,
    cliProviders,
    primaryMessages,
    primaryJournal,
    gatewayMessages,
    gatewayJournal,
    teamworkSnapshot,
    projects,
    boardIssues,
    boardComments,
    automations,
    automationRuns,
    budgetPolicies,
    breakerEvents,
    assistantState,
    assistantSession,
    assistantMessages,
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
        await fulfillJson(
          route,
          sid === SESSION_PRIMARY ? fx.primaryMessages : sid === SESSION_GATEWAY ? fx.gatewayMessages : [],
        );
        return;
      }
      if (sub === 'events') {
        await fulfillJson(
          route,
          sid === SESSION_PRIMARY ? fx.primaryJournal : sid === SESSION_GATEWAY ? fx.gatewayJournal : [],
        );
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
          sid === SESSION_GATEWAY
            ? [
                {
                  id: 'app-sandbox-1',
                  tool_name: 'Edit',
                  input_json: JSON.stringify({
                    file_path: 'src/sandbox_policy.v',
                    old_string: 'return .unsandboxed_override',
                    new_string: 'if policy.allow_unsandboxed {\n\treturn .unsandboxed_override\n}\nreturn .refused_missing_runtime',
                  }),
                  status: 'pending',
                  created_at: '2026-12-15T03:12:19.000Z',
                },
                {
                  id: 'app-sandbox-2',
                  tool_name: 'Bash',
                  input_json: JSON.stringify({
                    command: 'v -cc clang test src/sandbox_policy_test.v',
                    reason: 'Verify fail-closed sandbox policy assertions',
                  }),
                  status: 'pending',
                  created_at: '2026-12-15T03:12:25.000Z',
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
      if (sub === 'tree') {
        await fulfillJson(route, {
          root_session_id: sid,
          current_session_id: sid,
          total_nodes: 2,
          ancestors: [],
          root: {
            id: sid,
            title: 'Sandbox policy & PTY',
            directory: '/ws/veasel',
            created_at: '2026-12-15T03:12:00.000Z',
            parent_session_id: '',
            parent_turn_index: 0,
            branch_label: 'main',
            turn_count: 4,
            status: 'completed',
            checkpoint_id: 'cp-4',
            checkpoint_ids: ['cp-1', 'cp-2', 'cp-3', 'cp-4'],
            checkpoints: [
              { turn_index: 1, checkpoint_id: 'cp-1', label: 'Initial audit', created_at: '2026-12-15T03:12:18.000Z' },
              { turn_index: 2, checkpoint_id: 'cp-2', label: 'Agent runtime guard', created_at: '2026-12-15T03:13:14.000Z' },
              { turn_index: 3, checkpoint_id: 'cp-3', label: 'Focus tests pass', created_at: '2026-12-15T03:14:19.000Z' },
            ],
            depth: 0,
            is_current: true,
            children: [],
          },
        });
        return;
      }
      if (sub === 'subagents') {
        await fulfillJson(
          route,
          sid === SESSION_PRIMARY
            ? [
                {
                  id: 'sub-audit-1',
                  request_id: 'req-sub-1',
                  parent_session_id: SESSION_PRIMARY,
                  parent_operation_id: 'op-sandbox-1',
                  child_session_id: SESSION_REFINERY,
                  child_operation_id: 'op-refinery-1',
                  agent_id: 'reviewer',
                  requested_title: 'Audit PTY FD inheritance',
                  task: 'Verify O_CLOEXEC on lock files and Windows ConPTY path',
                  target_provider: 'codex',
                  target_model: 'gpt-5.4',
                  provider: 'codex',
                  model: 'gpt-5.4',
                  depth: 1,
                  status: 'completed',
                  result: 'Verified zero leaked file descriptors across child spawns.',
                  error: '',
                  cancel_requested: false,
                  outcome_claimed: false,
                  workspace_ready: true,
                  workspace_started: true,
                  workspace_base_commit: 'c4322415',
                  input_tokens: 2400,
                  output_tokens: 820,
                  usage_reported: true,
                },
                {
                  id: 'sub-test-2',
                  request_id: 'req-sub-2',
                  parent_session_id: SESSION_PRIMARY,
                  parent_operation_id: 'op-sandbox-2',
                  child_session_id: '',
                  child_operation_id: '',
                  agent_id: 'tester',
                  requested_title: 'Bubblewrap refusal check',
                  task: 'Confirm stdio MCP refuses startup when bwrap binary is absent',
                  target_provider: 'claude-code',
                  target_model: 'claude-sonnet-4-6',
                  provider: 'claude-code',
                  model: 'claude-sonnet-4-6',
                  depth: 1,
                  status: 'running',
                  result: '',
                  error: '',
                  cancel_requested: false,
                  outcome_claimed: false,
                  workspace_ready: true,
                  workspace_started: true,
                  workspace_base_commit: 'c4322415',
                  input_tokens: 900,
                  output_tokens: 210,
                  usage_reported: true,
                },
              ]
            : [],
        );
        return;
      }
      if (sub === 'steer') {
        await fulfillJson(route, {
          ok: true,
          session_id: sid,
          supports_mid_run_steer: true,
          directives: [],
          pending_count: 0,
        });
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
        const scope = url.searchParams.get('scope') ?? 'working';
        await fulfillJson(route, {
          path: diffPath,
          staged: url.searchParams.get('staged') === 'true',
          diff:
            scope === 'merge-base'
              ? `diff --git a/${diffPath} b/${diffPath}\n--- a/${diffPath}\n+++ b/${diffPath}\n@@ -1,3 +1,4 @@\n // merge-base compare vs main\n-const limit = 100;\n+const limit = 250;\n+return .refused_missing_runtime`
              : SAMPLE_SANDBOX_DIFF,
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
    if (pathname === '/api/v1/projects') {
      await fulfillJson(route, { ok: true, workspace: '/ws/veasel', projects: fx.projects });
      return;
    }
    if (pathname.startsWith('/api/v1/projects/')) {
      const rest = pathname.slice('/api/v1/projects/'.length);
      const [rawPid, ...parts] = rest.split('/');
      const pid = decodeURIComponent(rawPid ?? '');
      const sub = parts.join('/');
      const project = fx.projects.find((p) => p.id === pid) ?? fx.projects[0];

      if (!sub) {
        await fulfillJson(route, { ok: true, project });
        return;
      }
      if (sub === 'activity') {
        await fulfillJson(route, {
          ok: true,
          project_id: pid,
          items: [
            {
              id: 1,
              project_id: pid,
              session_id: SESSION_PRIMARY,
              event_kind: 'turn.completed',
              title: 'Hardened fail-closed bubblewrap policy',
              summary: '14/14 assertions pass in src/sandbox_policy_test.v',
              created_at: '2026-12-15T03:12:18.000Z',
            },
            {
              id: 2,
              project_id: pid,
              issue_id: 'iss-102',
              event_kind: 'board.transition',
              title: 'Moved Ops Board issue iss-102 to In Review',
              summary: 'Kanban + Governance tabs verified in Mission Control',
              created_at: '2026-12-15T03:10:00.000Z',
            },
          ],
          has_more: false,
          total_in_page: 2,
        });
        return;
      }
      if (sub === 'git/status') {
        await fulfillJson(route, {
          ok: true,
          project: pid,
          branch: 'feat/sandbox-fail-closed',
          staged: [{ path: 'src/sandbox_policy.v', code: 'M' }],
          unstaged: [{ path: 'src/agent_runtime.v', code: 'M' }],
          untracked: [{ path: 'src/sandbox_policy_test.v', code: '?' }],
          detail: '',
        });
        return;
      }
      if (sub === 'git/diff') {
        const diffPath = url.searchParams.get('path') ?? 'src/sandbox_policy.v';
        const scope = url.searchParams.get('scope') ?? 'working';
        await fulfillJson(route, {
          ok: true,
          project: pid,
          path: diffPath,
          staged: url.searchParams.get('staged') === '1',
          diff:
            scope === 'merge-base'
              ? `diff --git a/${diffPath} b/${diffPath}\n--- a/${diffPath}\n+++ b/${diffPath}\n@@ -1,3 +1,4 @@\n // merge-base compare vs main\n-const limit = 100;\n+const limit = 250;\n+return .refused_missing_runtime`
              : SAMPLE_SANDBOX_DIFF,
          truncated: false,
          detail: '',
        });
        return;
      }
      if (sub === 'git/log') {
        await fulfillJson(route, {
          ok: true,
          project: pid,
          commits: [
            {
              hash: 'c4322415a8b01234',
              short: 'c4322415',
              author: 'ulises-jeremias',
              date: '2026-12-15T03:12:00Z',
              subject: 'feat(sandbox): fail closed when bubblewrap binary is missing',
            },
            {
              hash: '50fabc54f0195678',
              short: '50fabc54',
              author: 'ulises-jeremias',
              date: '2026-12-15T02:40:00Z',
              subject: 'feat(desktop): wire Ops Board, Autopilots & Governance tabs',
            },
          ],
          detail: '',
        });
        return;
      }
      if (sub === 'git/show') {
        await fulfillJson(route, { ok: true, hash: 'c4322415', diff: SAMPLE_SANDBOX_DIFF });
        return;
      }
      if (sub === 'artifacts') {
        await fulfillJson(route, { ok: true, artifacts: [] });
        return;
      }
      if (sub === 'memories') {
        await fulfillJson(route, { ok: true, memories: [] });
        return;
      }
      await fulfillJson(route, { ok: true });
      return;
    }

    if (pathname === '/api/v1/board/issues' || pathname === '/v1/board/issues') {
      const pid = url.searchParams.get('project_id');
      const issues = pid ? fx.boardIssues.filter((i) => i.project_id === pid) : fx.boardIssues;
      await fulfillJson(route, { ok: true, issues });
      return;
    }
    if (pathname === '/api/v1/board/wakeups/due' || pathname === '/v1/board/wakeups/due') {
      await fulfillJson(route, { ok: true, wakeups: fx.boardIssues.filter((i) => Boolean(i.wakeup_at)) });
      return;
    }
    if (pathname.startsWith('/api/v1/board/issues/') || pathname.startsWith('/v1/board/issues/')) {
      const prefix = pathname.startsWith('/api/v1/') ? '/api/v1/board/issues/' : '/v1/board/issues/';
      const rest = pathname.slice(prefix.length);
      const [rawId, ...parts] = rest.split('/');
      const issId = decodeURIComponent(rawId ?? '');
      const sub = parts.join('/');
      const issue = fx.boardIssues.find((i) => i.id === issId) ?? fx.boardIssues[0];
      if (sub === 'comments') {
        if (method === 'POST') {
          const body = request.postDataJSON() ?? {};
          const created = {
            id: `cmt-${Date.now()}`,
            issue_id: issId,
            author_kind: 'human',
            author_id: 'operator',
            body: body.body ?? '',
            mentions: [],
            created_at: '2026-12-15T03:16:00.000Z',
          };
          await fulfillJson(route, { ok: true, comment: created, wakeup_triggered: false });
          return;
        }
        await fulfillJson(route, { ok: true, issue_id: issId, comments: fx.boardComments[issId] ?? [] });
        return;
      }
      if (sub === 'wakeup') {
        await fulfillJson(route, { ok: true, issue, wakeup_triggered: true });
        return;
      }
      await fulfillJson(route, { ok: true, issue });
      return;
    }

    if (
      pathname === '/api/v1/automations' ||
      pathname === '/v1/automations' ||
      pathname === '/api/v1/autopilots' ||
      pathname === '/v1/autopilots'
    ) {
      await fulfillJson(route, { ok: true, automations: fx.automations, autopilots: fx.automations });
      return;
    }
    if (
      pathname.startsWith('/api/v1/automations/') ||
      pathname.startsWith('/v1/automations/') ||
      pathname.startsWith('/api/v1/autopilots/') ||
      pathname.startsWith('/v1/autopilots/')
    ) {
      const prefix = pathname.startsWith('/api/v1/autopilots/')
        ? '/api/v1/autopilots/'
        : pathname.startsWith('/v1/autopilots/')
          ? '/v1/autopilots/'
          : pathname.startsWith('/api/v1/')
            ? '/api/v1/automations/'
            : '/v1/automations/';
      const rest = pathname.slice(prefix.length);
      const [rawId, ...parts] = rest.split('/');
      const autoId = decodeURIComponent(rawId ?? '');
      const sub = parts.join('/');
      const automation = fx.automations.find((a) => a.id === autoId) ?? fx.automations[0];
      if (sub === 'runs') {
        await fulfillJson(route, { ok: true, runs: fx.automationRuns[autoId] ?? [] });
        return;
      }
      if (sub === 'run') {
        await fulfillJson(route, {
          ok: true,
          automation,
          autopilot: automation,
          run: fx.automationRuns[autoId]?.[0] ?? {
            id: 'arun-now',
            automation_id: autoId,
            project_id: automation.project_id,
            status: 'running',
            summary: 'Triggered manually from Mission Control',
            artifact_path: '',
            started_at: 1765768400,
            finished_at: 0,
          },
        });
        return;
      }
      await fulfillJson(route, { ok: true, automation, autopilot: automation });
      return;
    }

    if (pathname === '/api/v1/governance/budgets' || pathname === '/v1/governance/budgets') {
      await fulfillJson(route, { ok: true, policies: fx.budgetPolicies });
      return;
    }
    if (pathname === '/api/v1/governance/breakers' || pathname === '/v1/governance/breakers') {
      await fulfillJson(route, { ok: true, events: fx.breakerEvents });
      return;
    }
    if (pathname.startsWith('/api/v1/governance/breakers/') || pathname.startsWith('/v1/governance/breakers/')) {
      await fulfillJson(route, { ok: true, event: { ...fx.breakerEvents[0], resolved: true } });
      return;
    }

    if (pathname === '/api/v1/assistant/session') {
      await fulfillJson(route, {
        ok: true,
        session: fx.assistantSession,
        messages: fx.assistantMessages,
        state: fx.assistantState,
      });
      return;
    }
    if (pathname === '/api/v1/assistant/state') {
      await fulfillJson(route, { ok: true, state: fx.assistantState });
      return;
    }
    if (pathname === '/api/v1/assistant/manifest/sync') {
      await fulfillJson(route, {
        ok: true,
        path: fx.assistantState.manifest_path,
        project_groups: 1,
        projects: fx.projects.length,
        presets: 3,
        automations: fx.automations.length,
      });
      return;
    }
    if (pathname === '/api/v1/manifest/export') {
      await fulfillJson(route, {
        schema_version: 1,
        project_groups: [{ id: 'grp-veasel', name: 'Veasel Labs', description: 'Core repositories & productions' }],
        projects: fx.projects,
        presets: [],
        automations: fx.automations,
      });
      return;
    }
    if (pathname === '/api/v1/activity') {
      await fulfillJson(route, {
        ok: true,
        session_id: fx.assistantSession.id,
        items: [
          {
            id: 1,
            session_id: fx.assistantSession.id,
            event_kind: 'tool.call',
            title: 'Tool call: veasel_overview',
            summary: 'Inspected 3 projects, 4 sessions, and 3 autopilots',
            created_at: '2026-12-15T03:00:01.000Z',
          },
        ],
        has_more: false,
        total_in_page: 1,
      });
      return;
    }

    if (pathname === '/api/v1/files') {
      await fulfillJson(route, {
        ok: true,
        files: [
          'src/sandbox_policy.v',
          'src/sandbox_policy_test.v',
          'src/agent_runtime.v',
          'desktop/src/features/focus/NewSession.tsx',
          'desktop/src/features/mission-control/OpsBoardTab.tsx',
        ],
      });
      return;
    }
    if (pathname === '/api/v1/attention' || pathname === '/v1/attention') {
      await fulfillJson(route, {
        ok: true,
        items: [
          {
            id: 'att-sandbox-1',
            item_id: 'app-sandbox-1',
            scope_id: SESSION_GATEWAY,
            project_id: 'veasel',
            kind: 'cli',
            title: 'Edit src/sandbox_policy.v',
            summary: 'Enforce fail-closed bubblewrap check on Linux',
            created_at: '2026-12-15T03:12:19.000Z',
          },
        ],
      });
      return;
    }
    if (pathname === '/api/v1/loops') {
      await fulfillJson(route, { ok: true, loops: [] });
      return;
    }
    if (pathname === '/api/v1/mobile/devices') {
      await fulfillJson(route, []);
      return;
    }
    if (pathname === '/api/v1/feedback') {
      await fulfillJson(route, { ok: true, items: [] });
      return;
    }
    if (pathname === '/api/v1/intents') {
      await fulfillJson(route, { ok: true, intents: [] });
      return;
    }
    if (pathname === '/api/v1/studios') {
      await fulfillJson(route, {
        ok: true,
        studios: [
          {
            id: 'engineering-village',
            name: 'Engineering Village',
            enabled: true,
            surfaces: ['/world', '/mission-control'],
          },
          {
            id: 'guild-studio',
            name: 'Guild Studio',
            enabled: true,
            surfaces: ['/focus', '/code'],
          },
          {
            id: 'refinery-forge',
            name: 'Refinery Forge',
            enabled: true,
            surfaces: ['/mission-control'],
          },
          {
            id: 'creative-studio',
            name: 'Creative & Social Studio',
            enabled: true,
            surfaces: ['/creative', '/world'],
          },
          {
            id: 'social-studio',
            name: 'Social Studio',
            enabled: true,
            surfaces: ['/social'],
          },
        ],
      });
      return;
    }
    if (pathname === '/api/v1/people') {
      await fulfillJson(route, {
        ok: true,
        people: [
          {
            spec: 'agent-toolkit/person@1',
            id: 'architect',
            name: 'Lyra Vance',
            role: 'Systems Architect',
            goal: 'Design sandbox boundaries, astrolabe topologies, and spec contracts.',
            archived: false,
            harness: 'veasel',
            preferred_provider: 'claude-code',
            preferred_model: 'claude-sonnet-4-6',
            permission_mode: 'ask',
            studio_bindings: ['engineering-village', 'guild-studio'],
            avatar: { character: 'scholar', accent: '#38BDF8', sprite: 'architect', outfit: 'hearth-robe', hat: 'hood', accessory: 'crystal' },
          },
          {
            spec: 'agent-toolkit/person@1',
            id: 'implementer',
            name: 'Rowan Hale',
            role: 'Workshop Artificer',
            goal: 'Build core V runtime modules, PTY isolation, and desktop features.',
            archived: false,
            harness: 'veasel',
            preferred_provider: 'codex',
            preferred_model: 'gpt-5.4',
            permission_mode: 'accept-edits',
            studio_bindings: ['guild-studio', 'refinery-forge'],
            avatar: { character: 'maker', accent: '#F5A623', sprite: 'implementer', outfit: 'tinker-apron', hat: 'goggles', accessory: 'wrench' },
          },
          {
            spec: 'agent-toolkit/person@1',
            id: 'reviewer',
            name: 'Sora Lind',
            role: 'Verification Alchemist',
            goal: 'Audit diffs, WCAG AA contrast, and Gate 2 verification suites.',
            archived: false,
            harness: 'veasel',
            preferred_provider: 'claude-code',
            preferred_model: 'claude-sonnet-4-6',
            permission_mode: 'plan',
            studio_bindings: ['refinery-forge'],
            avatar: { character: 'scout', accent: '#34D399', sprite: 'reviewer', outfit: 'hearth-robe', hat: 'none', accessory: 'lantern' },
          },
          {
            spec: 'agent-toolkit/person@1',
            id: 'security',
            name: 'Kael Mercer',
            role: 'Lantern Sentinel',
            goal: 'Enforce fail-closed sandboxing, secret redaction, and threat checks.',
            archived: false,
            harness: 'veasel',
            preferred_provider: 'codex',
            preferred_model: 'gpt-5.4',
            permission_mode: 'ask',
            studio_bindings: ['refinery-forge'],
            avatar: { character: 'keeper', accent: '#FB7185', sprite: 'security', outfit: 'sentinel-plate', hat: 'helm', accessory: 'none' },
          },
          {
            spec: 'agent-toolkit/person@1',
            id: 'director',
            name: 'Mina Solis',
            role: 'Creative Atelier Director',
            goal: 'Direct storyboards, pixel-art workshop scenes, and release films.',
            archived: false,
            harness: 'veasel',
            preferred_provider: 'claude-code',
            preferred_model: 'claude-sonnet-4-6',
            permission_mode: 'accept-edits',
            studio_bindings: ['creative-studio'],
            avatar: { character: 'scout', accent: '#38BDF8', sprite: 'director', outfit: 'studio-jacket', hat: 'beret', accessory: 'mic' },
          },
          {
            spec: 'agent-toolkit/person@1',
            id: 'curator',
            name: 'Theo Park',
            role: 'Guild Chronicler',
            goal: 'Curate release notes, community showcases, and docs parity.',
            archived: false,
            harness: 'veasel',
            preferred_provider: 'opencode',
            preferred_model: 'gpt-5.4',
            permission_mode: 'ask',
            studio_bindings: ['creative-studio', 'engineering-village'],
            avatar: { character: 'scholar', accent: '#F5A623', sprite: 'director', outfit: 'studio-jacket', hat: 'none', accessory: 'quill' },
          },
        ],
      });
      return;
    }
    if (pathname === '/api/v1/people/bindings') {
      await fulfillJson(route, {
        ok: true,
        roles: [
          { role: 'architect', person_id: 'architect', preferred_people: ['architect'] },
          { role: 'implementer', person_id: 'implementer', preferred_people: ['implementer'] },
          { role: 'reviewer', person_id: 'reviewer', preferred_people: ['reviewer'] },
          { role: 'creative-director', person_id: 'director', preferred_people: ['director'] },
        ],
      });
      return;
    }
    if (pathname === '/api/v1/people/sessions') {
      await fulfillJson(route, {
        ok: true,
        sessions: [
          {
            id: 'ps-director-1',
            workspace: '/ws/veasel',
            person_id: 'director',
            person: 'Mina Solis',
            role: 'creative-director',
            project_id: 'obsidian-launch',
            cwd: '/ws/obsidian-launch',
            provider: 'claude-code',
            model: 'claude-sonnet-4-6',
            status: 'running',
            started_at: '2026-12-15T03:00:00.000Z',
            ended_at: '',
            exit_code: -1,
            session_id: SESSION_DOCS,
          },
          {
            id: 'ps-curator-1',
            workspace: '/ws/veasel',
            person_id: 'curator',
            person: 'Theo Park',
            role: 'community-curator',
            project_id: 'obsidian-launch',
            cwd: '/ws/obsidian-launch',
            provider: 'opencode',
            model: 'gpt-5.4',
            status: 'running',
            started_at: '2026-12-15T03:04:00.000Z',
            ended_at: '',
            exit_code: -1,
            session_id: SESSION_DOCS,
          },
        ],
      });
      return;
    }
    if (pathname === '/api/v1/people/org-chart') {
      await fulfillJson(route, { ok: true, total: 0, positions: [] });
      return;
    }
    if (pathname === '/api/v1/terminal/sessions') {
      await fulfillJson(route, { ok: true, sessions: [] });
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
    if (pathname === '/v1/auth/session') {
      await fulfillJson(route, {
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
      await fulfillJson(route, {
        ok: true,
        orgs: [
          {
            id: 'org-veasel',
            slug: 'veasel-labs',
            name: 'Veasel Labs',
            sso_mode: 'oidc',
            oidc_issuer: 'https://sso.veasel.dev',
            oidc_client_id: 'veasel-desktop',
            allow_member_fleet_create: true,
          },
        ],
      });
      return;
    }
    if (pathname.startsWith('/v1/orgs/')) {
      const parts = pathname.slice('/v1/orgs/'.length).split('/');
      const sub = parts.slice(1).join('/');
      if (sub === 'members') {
        await fulfillJson(route, {
          ok: true,
          members: [
            {
              org_id: 'org-veasel',
              user_id: 'usr-ulises',
              email: 'ulises@veasel.dev',
              display_name: 'Ulises Owner',
              role: 'owner',
              status: 'active',
              token_prefix: 'vs_org_84a1',
            },
          ],
        });
        return;
      }
      if (sub === 'teams') {
        await fulfillJson(route, {
          ok: true,
          teams: [
            {
              id: 'team-platform',
              org_id: 'org-veasel',
              slug: 'refinery',
              name: 'Platform Refinery',
              description: 'Core sandbox and desktop maintainers',
              member_ids: ['usr-ulises'],
            },
          ],
        });
        return;
      }
      if (sub === 'invites' || sub === 'secrets') {
        await fulfillJson(route, { ok: true, invites: [], secrets: [] });
        return;
      }
      await fulfillJson(route, { ok: true });
      return;
    }
    if (pathname === '/v1/fleets') {
      await fulfillJson(route, {
        ok: true,
        fleets: [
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
        ],
      });
      return;
    }
    if (pathname.startsWith('/v1/fleets/')) {
      await fulfillJson(route, { ok: true });
      return;
    }
    if (pathname === '/v1/nodes') {
      await fulfillJson(route, {
        ok: true,
        nodes: [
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
        ],
      });
      return;
    }
    if (pathname.startsWith('/v1/nodes/')) {
      await fulfillJson(route, { ok: true });
      return;
    }
    if (pathname === '/v1/audit') {
      await fulfillJson(route, {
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
    if (pathname.startsWith('/v1/projects/') && pathname.endsWith('/sharing')) {
      await fulfillJson(route, {
        ok: true,
        sharing: {
          project_id: 'veasel',
          org_id: 'org-veasel',
          visibility: 'org',
          shared_team_ids: ['team-platform'],
          shared_user_ids: ['usr-ulises'],
          default_fleet_id: 'fleet-core',
          owner_user_id: 'usr-ulises',
          share_role: 'owner',
        },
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

async function verifyNoOverflow(page, label) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: globalThis.document.documentElement.scrollWidth,
    innerWidth: globalThis.window.innerWidth,
  }));
  if (metrics.scrollWidth > metrics.innerWidth) {
    throw new Error(
      `Horizontal overflow detected in ${label}: scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`,
    );
  }
}

async function snap(page, outDir, filename, label) {
  await waitForPageSettled(page);
  await verifyNoOverflow(page, label ?? filename);
  await page.screenshot({ path: path.join(outDir, filename), type: 'png' });
  console.log(`Captured ${filename}`);
}

async function setTheme(page, targetTheme) {
  const label = targetTheme === 'meadow' ? 'Switch to Daylight light theme' : 'Switch to Obsidian dark theme';
  const current = await page.evaluate(() => globalThis.document.documentElement.dataset.theme);
  if (current === targetTheme) return;
  await page.getByRole('button', { name: label }).click();
  await page.waitForFunction((expected) => globalThis.document.documentElement.dataset.theme === expected, targetTheme);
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
    const consoleErrors = [];
    const failedResponses = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('response', (res) => {
      if (res.status() >= 400) {
        failedResponses.push(`${res.status()} ${res.url()}`);
      }
    });

    await installMockVeaselApi(page);

    // 01 & 02. Focus New Session (Dark & Light) showing Auto context, starter chips, segmented permissions
    await page.goto(`${baseUrl}/#/focus`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { level: 1, name: 'What should we work on?' }).waitFor({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Fix failing tests' }).waitFor({ timeout: 10_000 });
    await snap(page, outDir, '01-focus-new-session-dark.png', '01-focus-new-session-dark');

    await setTheme(page, 'meadow');
    await snap(page, outDir, '02-focus-new-session-light.png', '02-focus-new-session-light');
    await setTheme(page, 'dusk');

    // 03 & 04. Focus Active Thread (Dark & Light) with @ trigger popover, TimelineMinimap, BranchToolbar, Subagents
    await page.goto(`${baseUrl}/#/focus?thread=${SESSION_PRIMARY}`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { level: 1, name: /Sandbox policy/ }).waitFor({ timeout: 20_000 });
    await page.getByText('Audited').waitFor({ timeout: 10_000 });
    await page.getByText('src/sandbox_policy.v').first().waitFor({ timeout: 10_000 });
    await page.getByRole('navigation', { name: 'Conversation minimap' }).waitFor({ timeout: 10_000 });
    await page.getByRole('tab', { name: 'Subagents' }).click();
    await page.getByText('reviewer').first().waitFor({ timeout: 10_000 });
    const composer = page.locator('#focus-composer');
    await composer.click();
    await composer.fill('@sand');
    await page.getByRole('listbox', { name: 'Composer suggestions' }).waitFor({ timeout: 10_000 });
    await snap(page, outDir, '03-focus-thread-dark.png', '03-focus-thread-dark');
    await snap(page, outDir, 'desktop-focus-obsidian.png', 'desktop-focus-obsidian');
    await snap(page, outDir, 'focus-obsidian.png', 'focus-obsidian');

    // Dismiss popover and switch to tool-call turn thread so WorkGroupRow + Split word-diff are inspected in Dark & Light
    await composer.press('Escape');
    await composer.fill('');
    await page.goto(`${baseUrl}/#/focus?thread=${SESSION_GATEWAY}`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { level: 1, name: /SSE rate limiter/ }).waitFor({ timeout: 20_000 });
    const wgToggle = page.getByRole('button', { name: /Work group/i }).first();
    await wgToggle.waitFor({ timeout: 10_000 });
    if ((await wgToggle.getAttribute('aria-expanded')) !== 'true') {
      await wgToggle.click();
    }
    const editToolBtn = page.getByRole('button', { name: /Editing\s+Edit/i }).first();
    await editToolBtn.waitFor({ timeout: 10_000 });
    await editToolBtn.click();
    await page.getByLabel('Change preview').first().waitFor({ timeout: 10_000 });
    await snap(page, outDir, 'focus-work-group.png', 'focus-work-group');

    await page.getByRole('tab', { name: 'Working tree' }).click();
    await snap(page, outDir, '03b-focus-thread-tool-dark.png', '03b-focus-thread-tool-dark');

    const splitBtn = page.getByRole('button', { name: 'Split' });
    if ((await splitBtn.count()) > 0) {
      await splitBtn.first().click();
      await snap(page, outDir, 'focus-split-diff.png', 'focus-split-diff');
      await page.getByRole('button', { name: 'Unified' }).first().click();
    }

    await setTheme(page, 'meadow');
    await snap(page, outDir, '04-focus-thread-light.png', '04-focus-thread-light');
    await snap(page, outDir, 'desktop-focus-daylight.png', 'desktop-focus-daylight');
    await snap(page, outDir, 'focus-daylight.png', 'focus-daylight');
    await setTheme(page, 'dusk');

    // 05. Focus Thread Tablet (768x900)
    await page.goto(`${baseUrl}/#/focus?thread=${SESSION_PRIMARY}`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { level: 1, name: /Sandbox policy/ }).waitFor({ timeout: 20_000 });
    await page.setViewportSize({ width: 768, height: 900 });
    await snap(page, outDir, '05-focus-thread-tablet.png', '05-focus-thread-tablet');
    await page.setViewportSize(VIEWPORT);

    // 06. Global Assistant Drawer over Focus
    await page.getByRole('button', { name: /Assistant/i }).first().click();
    await page.getByRole('dialog', { name: 'Veasel Management Assistant' }).waitFor({ timeout: 10_000 });
    await page.getByText('Workspace Overview').waitFor({ timeout: 10_000 });
    await snap(page, outDir, '06-assistant-drawer-dark.png', '06-assistant-drawer-dark');
    await snap(page, outDir, 'assistant-drawer.png', 'assistant-drawer');
    await page.getByRole('button', { name: 'Close assistant' }).click();

    // 07. Full /assistant View
    await page.goto(`${baseUrl}/#/assistant`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { level: 1, name: 'Veasel Management Assistant' }).waitFor({ timeout: 20_000 });
    await page.getByText('Workspace Overview').waitFor({ timeout: 10_000 });
    await snap(page, outDir, '07-assistant-view-dark.png', '07-assistant-view-dark');

    // 08 & 09. Multi-Repo Project Workbench (/projects/veasel)
    await page.goto(`${baseUrl}/#/projects/veasel?workspace=%2Fws%2Fveasel`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { level: 1, name: 'Veasel Core & Desktop' }).waitFor({ timeout: 20_000 });
    await page.getByRole('tab', { name: /Engineering \(2\)/ }).click();
    await page.getByText(/feat\(sandbox\): fail closed/).waitFor({ timeout: 10_000 });
    await page.getByRole('button', { name: /M src\/sandbox_policy\.v/ }).click();
    await snap(page, outDir, '08-projects-workbench-dark.png', '08-projects-workbench-dark');
    await snap(page, outDir, 'project-workbench.png', 'project-workbench');

    await page.getByRole('tab', { name: 'Overview' }).click();
    await page.getByText('Project Activity & Board').waitFor({ timeout: 10_000 });
    await setTheme(page, 'meadow');
    await snap(page, outDir, '09-projects-workbench-light.png', '09-projects-workbench-light');
    await setTheme(page, 'dusk');

    // 10, 11, 12 & Legacy Mission Control
    await page.goto(`${baseUrl}/#/mission-control`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { level: 1, name: 'Mission Control' }).waitFor({ timeout: 20_000 });
    await page.getByText('Backend online').waitFor({ timeout: 15_000 });
    await page.getByText('Verify Gate 2 M1/M2 & merge Refinery queue').waitFor({ timeout: 10_000 });
    await snap(page, outDir, 'desktop-mission-control-obsidian.png', 'desktop-mission-control-obsidian');
    await snap(page, outDir, 'desktop-mission-control.png', 'desktop-mission-control');
    await snap(page, outDir, 'mission-control-fleet.png', 'mission-control-fleet');

    // Ops Board: 10 unobstructed Dark Kanban, 10b Dark + Issue Detail Drawer, 11 Light + Drawer
    await page.getByRole('tab', { name: /Ops Board/ }).click();
    await page.getByRole('button', { name: /Harden bubblewrap fail-closed policy/ }).waitFor({ timeout: 10_000 });
    await snap(page, outDir, '10-mission-control-board-dark.png', '10-mission-control-board-dark');
    await snap(page, outDir, 'mission-control-board.png', 'mission-control-board');

    await page.getByRole('button', { name: /Harden bubblewrap fail-closed policy/ }).click();
    await page.getByRole('dialog', { name: /Issue details:/ }).waitFor({ timeout: 10_000 });
    await snap(page, outDir, '10b-mission-control-board-drawer-dark.png', '10b-mission-control-board-drawer-dark');

    await setTheme(page, 'meadow');
    await snap(page, outDir, '11-mission-control-board-light.png', '11-mission-control-board-light');
    await setTheme(page, 'dusk');
    await page.getByRole('dialog', { name: /Issue details:/ }).getByRole('button', { name: 'Close' }).click();

    // Autopilots + Governance + Sharing & Nodes verification
    await page.getByRole('tab', { name: /Autopilots/ }).click();
    await page.getByText('Nightly Regression & Screenshot Audit').first().waitFor({ timeout: 10_000 });
    await snap(page, outDir, '12-mission-control-autopilots-dark.png', '12-mission-control-autopilots-dark');
    await snap(page, outDir, 'mission-control-autopilots.png', 'mission-control-autopilots');

    await page.getByRole('tab', { name: /Governance/ }).click();
    await page.getByText('identical_tool_call_limit').waitFor({ timeout: 10_000 });
    await snap(page, outDir, 'mission-control-governance.png', 'mission-control-governance');

    await page.getByRole('tab', { name: /Sharing & Nodes/ }).click();
    await page.getByText('Gate 2 Verification Squad').waitFor({ timeout: 10_000 });
    await page.getByText('node-linux-01').waitFor({ timeout: 10_000 });
    await snap(page, outDir, 'mission-control-sharing.png', 'mission-control-sharing');

    // 13 & Legacy Code Workbench (/code + Ctrl+K Command Palette)
    await page.goto(`${baseUrl}/#/code?session=${SESSION_PRIMARY}`, { waitUntil: 'networkidle' });
    await page.getByRole('tree', { name: 'Files' }).waitFor({ timeout: 20_000 });
    const srcDirItem = page.getByRole('treeitem', { name: /^src$/ }).first();
    if ((await srcDirItem.count()) > 0 && (await srcDirItem.getAttribute('aria-expanded')) === 'false') {
      await srcDirItem.click();
    }
    await page.getByRole('treeitem', { name: /agent_runtime\.v/ }).click();
    await page.getByRole('treeitem', { name: /sandbox_policy\.v/ }).first().click();
    await page.getByText('evaluate_sandbox_policy').first().waitFor({ timeout: 10_000 });
    await page.getByRole('button', { name: 'Terminal / Diagnostics' }).click();
    await snap(page, outDir, 'desktop-code-obsidian.png', 'desktop-code-obsidian');
    await snap(page, outDir, 'desktop-code.png', 'desktop-code');
    await snap(page, outDir, 'code-workbench.png', 'code-workbench');

    await page.keyboard.press('Control+k');
    await page.getByRole('dialog', { name: 'Commands' }).waitFor({ timeout: 10_000 });
    await page.getByRole('tab', { name: /Fleets/ }).click();
    await snap(page, outDir, 'command-palette.png', 'command-palette');
    await page.getByRole('tab', { name: /Actions/ }).click();
    await page.getByRole('textbox', { name: 'Filter commands' }).fill('board');
    await snap(page, outDir, '13-code-palette-dark.png', '13-code-palette-dark');
    await page.keyboard.press('Escape');

    // People (/people), World (/world & creative-studio), and Providers (/providers)
    await page.goto(`${baseUrl}/#/people`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { level: 1, name: 'People' }).waitFor({ timeout: 20_000 });
    await page.getByText('Lyra Vance').first().waitFor({ timeout: 10_000 });
    await snap(page, outDir, 'desktop-people.png', 'desktop-people');

    await page.goto(`${baseUrl}/#/world`, { waitUntil: 'networkidle' });
    await page.getByTestId('diorama-scene-open-world').waitFor({ timeout: 20_000 });
    await snap(page, outDir, 'desktop-world-obsidian.png', 'desktop-world-obsidian');

    await page.goto(`${baseUrl}/#/world?scene=creative-studio`, { waitUntil: 'networkidle' });
    await page.getByTestId('diorama-scene-creative-studio').waitFor({ timeout: 20_000 });
    await snap(page, outDir, 'desktop-world-creative.png', 'desktop-world-creative');

    await page.goto(`${baseUrl}/#/providers`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { level: 1, name: 'What Veasel can use' }).waitFor({ timeout: 20_000 });
    await page.getByRole('heading', { level: 3, name: 'Claude Code' }).waitFor({ timeout: 10_000 });
    await page.getByText('deep-review').waitFor({ timeout: 10_000 });
    await snap(page, outDir, 'desktop-providers-obsidian.png', 'desktop-providers-obsidian');

    // 14 & 15. Mobile Responsive Viewports (390x844)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${baseUrl}/#/focus?thread=${SESSION_PRIMARY}`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { level: 1, name: /Sandbox policy/ }).waitFor({ timeout: 20_000 });
    await snap(page, outDir, '14-mobile-focus-dark.png', '14-mobile-focus-dark');

    await page.goto(`${baseUrl}/#/mission-control?tab=board`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { level: 1, name: 'Mission Control' }).waitFor({ timeout: 20_000 });
    await snap(page, outDir, '15-mobile-board-dark.png', '15-mobile-board-dark');

    if (pageErrors.length > 0) {
      throw new Error(`Desktop renderer emitted page errors:\n${pageErrors.join('\n')}`);
    }
    if (consoleErrors.length > 0) {
      throw new Error(`Desktop renderer emitted console errors:\n${consoleErrors.join('\n')}`);
    }
    if (failedResponses.length > 0) {
      throw new Error(`Desktop renderer had failed HTTP responses:\n${failedResponses.join('\n')}`);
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

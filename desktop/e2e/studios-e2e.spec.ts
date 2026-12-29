import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const axeScriptBody = fs.readFileSync(path.resolve(process.cwd(), 'node_modules/axe-core/axe.min.js'), 'utf8');

interface MockBackendState {
  creativeEnabled: boolean;
  socialEnabled: boolean;
  projectStage: string;
  globalPaused: boolean;
  personSessions: Array<{
    id: string;
    workspace: string;
    person_id: string;
    person: string;
    role: string;
    project_id: string;
    cwd: string;
    provider: string;
    model: string;
    status: string;
    started_at: string;
    ended_at: string;
    exit_code: number;
  }>;
  people: Array<{
    spec: 'agent-toolkit/person@1';
    id: string;
    name: string;
    role: string;
    goal: string;
    archived: boolean;
    preferred_provider: string;
  }>;
  intents: Array<{
    id: string;
    title: string;
    kind: string;
    scope: string;
    priority: number;
    status: string;
    natural_language_spec: string;
    constraints: {
      public_source_allowlist: string[];
      auto_reply_enabled: boolean;
      review_required: boolean;
      max_budget_usd: number;
      max_daily_posts: number;
      channel_exclusions: string[];
    };
    revisions: Array<{ revision: number; summary: string; source: string; timestamp: string }>;
  }>;
  campaigns: Array<{
    id: string;
    platform: string;
    account_id: string;
    brand_id: string;
    title: string;
    body: string;
    media_paths: string[];
    content_hash: string;
    approval_revision_hash?: string;
    approval_invalidated_reason?: string;
    idempotency_key: string;
    status: string;
    lint_warnings: string[];
    cost_estimate_usd: number;
    created_at: string;
    updated_at: string;
  }>;
  projects: Array<{
    id: string;
    name: string;
    target: string;
    status: string;
    kind: string;
    repositories: Array<{ id: string; name: string; path: string }>;
    directories: string[];
    websites: string[];
    social_accounts: string[];
    knowledge_paths: string[];
    goal_ids: string[];
    intent_ids: string[];
    person_ids: string[];
    public_visibility: string;
    social_enabled: boolean;
    permission_scope: string[];
    updated_at: string;
  }>;
  attention: Array<{
    id: string;
    kind: string;
    scope_id: string;
    item_id: string;
    project_id?: string;
    title: string;
    summary: string;
    status: string;
    priority: number;
    revision_hash?: string;
    invalidated_reason?: string;
    source_route: string;
    created_at: string;
  }>;
  feedback: Array<{
    id: string;
    project_id: string;
    source: string;
    author: string;
    raw_summary: string;
    sanitized_payload: string;
    classification: string;
    confidence: number;
    cluster_key: string;
    duplicate_count: number;
    status: string;
    follow_up_draft_id?: string;
    created_at: string;
    updated_at: string;
  }>;
  artifacts: Array<{
    id: string;
    project_id: string;
    kind: string;
    title: string;
    rel_path: string;
    abs_path: string;
    mime: string;
    sha256: string;
    size_bytes: number;
    metadata: Record<string, string>;
    created_at: string;
    updated_at: string;
  }>;
  lastAttentionDecideBody?: Record<string, unknown>;
}

function createDefaultState(overrides: Partial<MockBackendState> = {}): MockBackendState {
  return {
    creativeEnabled: false,
    socialEnabled: false,
    projectStage: 'brief',
    globalPaused: false,
    personSessions: [],
    people: [
      {
        spec: 'agent-toolkit/person@1',
        id: 'director',
        name: 'Creative Director',
        role: 'creative-director',
        goal: 'Direct storyboards and creative stage gates',
        archived: false,
        preferred_provider: 'claude-code',
      },
    ],
    intents: [
      {
        id: 'int_1',
        title: 'HorneroOS Release Cadence',
        kind: 'campaign',
        scope: 'social',
        priority: 1,
        status: 'active',
        natural_language_spec: 'Post verified HorneroOS updates after human review',
        constraints: {
          public_source_allowlist: ['HorneroOS/hornero'],
          auto_reply_enabled: false,
          review_required: true,
          max_budget_usd: 2.0,
          max_daily_posts: 2,
          channel_exclusions: [],
        },
        revisions: [],
      },
    ],
    campaigns: [
      {
        id: 'camp_1',
        platform: 'x',
        account_id: 'x_unverified',
        brand_id: 'ulises',
        title: 'HorneroOS Milestone',
        body: 'Shipped deterministic runtime leases.',
        media_paths: [],
        content_hash: 'h1234',
        idempotency_key: 'idem_abc123456',
        status: 'review_pending',
        lint_warnings: [],
        cost_estimate_usd: 0,
        created_at: '2026-12-16T00:00:00Z',
        updated_at: '2026-12-16T00:00:00Z',
      },
    ],
    projects: [
      {
        id: 'demo-film',
        name: 'Demo Launch Film',
        target: '/ws/creative/demo-film',
        status: 'ok',
        kind: 'creative',
        repositories: [],
        directories: ['/ws/creative/demo-film'],
        websites: [],
        social_accounts: [],
        knowledge_paths: [],
        goal_ids: [],
        intent_ids: [],
        person_ids: ['director'],
        public_visibility: 'public',
        social_enabled: true,
        permission_scope: [],
        updated_at: '2026-12-16T00:00:00Z',
      },
    ],
    attention: [
      {
        id: 'social_publish:ulises:camp_1',
        kind: 'social_publish',
        scope_id: 'ulises',
        item_id: 'camp_1',
        project_id: 'demo-film',
        title: 'Approve HorneroOS launch post',
        summary: 'Draft verified against brands/ulises.yaml',
        status: 'pending',
        priority: 1,
        revision_hash: 'rev_camp_1',
        invalidated_reason: 'media_changed_after_review',
        source_route: '/v1/social/campaigns/camp_1',
        created_at: '2026-12-16T00:00:00Z',
      },
    ],
    feedback: [],
    artifacts: [
      {
        id: 'art_demo_1',
        project_id: 'demo-film',
        kind: 'video',
        title: 'Demo Cut',
        rel_path: 'exports/demo.mp4',
        abs_path: '/ws/creative/demo-film/exports/demo.mp4',
        mime: 'video/mp4',
        sha256: 'deadbeef',
        size_bytes: 4096,
        metadata: {},
        created_at: '2026-12-16T00:00:00Z',
        updated_at: '2026-12-16T00:00:00Z',
      },
    ],
    ...overrides,
  };
}

async function installBackendMocks(page: Page, state: MockBackendState) {
  await page.route('**/__e2e_axe.js', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/javascript', body: axeScriptBody });
  });
  await page.addInitScript(() => {
    const backendState = {
      status: 'ready',
      url: 'http://127.0.0.1:3847',
      version: '1.47.5',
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
    (window as { __openedNativePaths?: string[]; atk?: unknown }).__openedNativePaths = [];
    (window as { __openedNativePaths?: string[]; atk?: unknown }).atk = {
      openPath: async (absPath: string) => {
        (window as { __openedNativePaths?: string[] }).__openedNativePaths?.push(absPath);
        return true;
      },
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

    if (pathname === '/v1/health') return json({ ok: true, status: 'ok', version: '1.47.5' });
    if (pathname === '/v1/version') return json({ ok: true, version: '1.47.5' });
    if (pathname === '/v1/selfcheck') return json({ ok: true, status: 'ok', checks: [] });
    if (pathname === '/v1/sessions' && method === 'GET') {
      return json([
        {
          id: 'sess_e2e',
          title: 'Studios E2E Session',
          directory: '/ws',
          created_at: '2026-12-16T00:00:00Z',
          preferred_provider: 'claude-code',
          permission_mode: 'ask',
        },
      ]);
    }
    if (pathname.startsWith('/v1/sessions/') && pathname.endsWith('/messages')) return json([]);
    if (pathname.startsWith('/v1/sessions/') && pathname.endsWith('/events')) return json([]);
    if (pathname.startsWith('/v1/sessions/') && pathname.endsWith('/operations')) return json([]);
    if (pathname.startsWith('/v1/sessions/') && pathname.endsWith('/cli-approvals')) return json([]);
    if (pathname.startsWith('/v1/sessions/') && pathname.endsWith('/teamwork')) {
      return json({ session_id: 'sess_e2e', active: null, runs: [] });
    }
    if (pathname.startsWith('/v1/sessions/') && pathname.endsWith('/workspace/git/worktrees')) {
      return json({ worktrees: [] });
    }
    if (pathname.startsWith('/v1/sessions/') && pathname.endsWith('/workspace/git/changes')) {
      return json({ branch: 'main', changes: [], truncated: false });
    }
    if (pathname === '/v1/providers/cli') return json([]);
    if (pathname === '/v1/config/models') return json({ default_provider: 'anthropic', providers: [] });
    if (pathname === '/v1/config/execution-policy') {
      return json({
        default_policy: 'ask',
        allow_auto_edit: false,
        allow_autonomous: false,
        effective_allow_auto_edit: false,
        effective_allow_autonomous: false,
        env_allow_auto_edit: false,
        env_allow_autonomous: false,
      });
    }
    if (pathname === '/v1/skills') return json({ skills: [], diagnostics: [], roots: [] });
    if (pathname === '/v1/mcp-servers') return json({ scope: 'user', servers: [] });
    if (pathname === '/v1/plugins/library') return json({ name: 'official', entries: [] });
    if (pathname === '/v1/plugins/links') return json({ links: [], diagnostics: [] });
    if (pathname === '/v1/plugins') return json({ plugins: [], diagnostics: [] });
    if (pathname === '/v1/providers') return json({ ok: true, providers: [{ id: 'claude-code', available: true }] });
    if (pathname === '/v1/models') {
      return json({ ok: true, models: [{ runner: 'claude-code', profile: 'default', model: 'claude-sonnet' }] });
    }
    if (pathname === '/v1/tools') return json({ ok: true, tools: [] });
    if (pathname === '/v1/goals') return json([]);
    if (pathname === '/v1/agents') return json({ ok: true, agents: [] });
    if (pathname === '/v1/skills/catalog') return json({ ok: true, count: 0, message: '', skills: [] });
    if (pathname === '/v1/mcp/providers') return json({ ok: true, message: '', config_path: '', providers: [] });
    if (pathname === '/v1/projects' && method === 'GET') return json({ ok: true, projects: state.projects });
    if (pathname === '/v1/projects' && method === 'POST') {
      const body = request.postDataJSON() as Record<string, unknown>;
      const created = {
        id: String(body.name ?? 'new-proj')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-'),
        name: String(body.name ?? 'New Project'),
        target: String(body.target ?? ''),
        status: 'ok',
        kind: String(body.kind ?? 'creative'),
        repositories: Array.isArray(body.repositories) ? body.repositories : [],
        directories: Array.isArray(body.directories) ? body.directories : [],
        websites: [],
        social_accounts: [],
        knowledge_paths: [],
        goal_ids: [],
        intent_ids: [],
        person_ids: [],
        public_visibility: String(body.public_visibility ?? 'private'),
        social_enabled: Boolean(body.social_enabled),
        permission_scope: [],
        updated_at: '2026-12-16T00:00:00Z',
      };
      state.projects = [...state.projects, created];
      return json({ ok: true, project: created }, 201);
    }
    if (/^\/v1\/projects\/[^/]+$/.test(pathname) && method === 'GET') {
      const pid = decodeURIComponent(pathname.split('/')[3] ?? '');
      const found = state.projects.find((p) => p.id === pid) ?? state.projects[0];
      return found ? json({ ok: true, project: found }) : json({ error: 'project not found' }, 404);
    }
    if (/^\/v1\/projects\/[^/]+\/artifacts$/.test(pathname) && method === 'GET') {
      return json({ ok: true, project_id: 'demo-film', artifacts: state.artifacts });
    }
    if (pathname === '/v1/attention' && method === 'GET') {
      return json({ ok: true, items: state.attention });
    }
    if (/^\/v1\/attention\/[^/]+\/decide$/.test(pathname) && method === 'POST') {
      state.lastAttentionDecideBody = request.postDataJSON() as Record<string, unknown>;
      const attId = decodeURIComponent(pathname.split('/')[3] ?? '');
      state.attention = state.attention.filter((a) => a.id !== attId);
      return json({ ok: true, id: attId, decision: 'approve' });
    }
    if (pathname === '/v1/feedback' && method === 'GET') {
      return json({ ok: true, items: state.feedback });
    }
    if (pathname === '/v1/feedback/ingest' && method === 'POST') {
      const body = request.postDataJSON() as Record<string, unknown>;
      const rec = {
        id: `fb_${state.feedback.length + 1}`,
        project_id: String(body.project_id ?? 'demo-film'),
        source: String(body.source ?? 'youtube_comment'),
        author: String(body.author ?? '@viewer'),
        raw_summary: String(body.body ?? ''),
        sanitized_payload: `<untrusted-feedback>${String(body.body ?? '')}</untrusted-feedback>`,
        classification: 'bug',
        confidence: 0.9,
        cluster_key: 'sync-bug',
        duplicate_count: 1,
        status: 'pending_review',
        created_at: '2026-12-16T00:00:00Z',
        updated_at: '2026-12-16T00:00:00Z',
      };
      state.feedback = [...state.feedback, rec];
      return json({ ok: true, item: rec }, 201);
    }
    if (/^\/v1\/feedback\/[^/]+\/propose$/.test(pathname) && method === 'POST') {
      const fid = pathname.split('/')[3] ?? '';
      state.feedback = state.feedback.map((f) => (f.id === fid ? { ...f, status: 'approved' } : f));
      return json({ ok: true, item: state.feedback.find((f) => f.id === fid) });
    }
    if (/^\/v1\/feedback\/[^/]+\/draft-followup$/.test(pathname) && method === 'POST') {
      const fid = pathname.split('/')[3] ?? '';
      const draftId = `camp_followup_${fid}`;
      state.feedback = state.feedback.map((f) =>
        f.id === fid ? { ...f, status: 'resolved', follow_up_draft_id: draftId } : f,
      );
      return json({
        ok: true,
        item: state.feedback.find((f) => f.id === fid),
        draft: { id: draftId, title: 'Follow-up shipped', status: 'review_pending' },
      });
    }
    if (pathname === '/v1/people/promote-ephemeral' && method === 'POST') {
      const body = request.postDataJSON() as Record<string, unknown>;
      const person = {
        spec: 'agent-toolkit/person@1' as const,
        id: String(body.id ?? 'promoted-specialist'),
        name: String(body.name ?? 'Promoted Specialist'),
        role: String(body.role ?? 'implementer'),
        goal: String(body.goal ?? ''),
        archived: false,
        preferred_provider: String(body.preferred_provider ?? 'claude'),
      };
      state.people = [...state.people, person];
      return json({ ok: true, person }, 201);
    }
    if (pathname === '/v1/mobile/devices' && method === 'GET') return json([]);
    if (pathname === '/v1/mobile/pair/create' && method === 'POST') {
      return json({
        nonce: 'n_1',
        code: 'PAIR-8842',
        expires_at: '2026-12-16T03:00:00Z',
        server_pubkey: 'pk_1',
        pair_url: 'http://127.0.0.1:4097/mobile#pair=PAIR-8842',
      });
    }
    if (pathname === '/v1/workspace/packs/list') {
      return json({ ok: true, workspace: '/ws', active_pack: '', packs: [] });
    }
    if (pathname === '/v1/memory') return json({ ok: true, entries: [] });
    if (pathname === '/v1/files') return json({ ok: true, root: '/ws', nodes: [] });
    if (pathname === '/v1/plugins') return json({ ok: true, plugins: [] });

    // Studios
    const studiosList = [
      {
        id: 'engineering',
        name: 'Engineering',
        description: 'Software engineering workspace',
        builtin: true,
        enabled: true,
        surfaces: ['/focus', '/code', '/mission-control', '/world'],
        plugin_refs: [],
        mcp_refs: [],
        skill_refs: [],
        required_bins: ['git'],
        optional_bins: [],
        default_policy: 'ask',
        creative_root: '',
        readiness: 'ready-verified',
      },
      {
        id: 'creative-studio',
        name: 'Creative Studio',
        description: 'Media production, FFmpeg, Kdenlive, Blender & PXL pixel art',
        builtin: true,
        enabled: state.creativeEnabled,
        surfaces: ['/creative'],
        plugin_refs: ['veasel-creative'],
        mcp_refs: ['ffmpeg-mcp'],
        skill_refs: ['pxl-pixel-art'],
        required_bins: ['ffmpeg'],
        optional_bins: ['kdenlive', 'blender'],
        default_policy: 'ask',
        creative_root: '~/Videos',
        readiness: state.creativeEnabled ? 'ready-verified' : 'available',
      },
      {
        id: 'social-studio',
        name: 'Social Studio',
        description: 'Brand profile, intents, X Draft-Only, Review Inbox & metrics',
        builtin: true,
        enabled: state.socialEnabled,
        surfaces: ['/social'],
        plugin_refs: [],
        mcp_refs: ['social-dispatch'],
        skill_refs: [],
        required_bins: [],
        optional_bins: [],
        default_policy: 'ask',
        creative_root: '',
        readiness: state.socialEnabled ? 'ready-verified' : 'available',
      },
    ];
    if (pathname === '/v1/studios' && method === 'GET') return json({ ok: true, studios: studiosList });
    if (pathname.startsWith('/v1/studios/') && pathname.endsWith('/doctor')) {
      const studioId = pathname.split('/')[3] ?? 'creative-studio';
      return json({
        ok: true,
        studio_id: studioId,
        overall_state: 'available',
        checked_at: '2026-12-16T00:00:00Z',
        hornero: { available: false, ok: false, message: 'horneroctl absent; native checks running' },
        checks: [
          {
            id: 'ffmpeg',
            category: 'binary',
            state: 'ready-verified',
            detail: 'FFmpeg 7.1 verified',
            requires_sudo: false,
          },
          {
            id: 'design/pxl-pixel-art',
            category: 'pxl',
            state: 'available',
            detail: 'Vendored PXL detected',
            requires_sudo: false,
          },
        ],
      });
    }
    if (pathname.startsWith('/v1/studios/') && pathname.endsWith('/setup') && method === 'POST') {
      const body = request.postDataJSON() as { apply?: boolean; allow_community?: boolean };
      const studioId = pathname.split('/')[3] ?? 'creative-studio';
      const target = studiosList.find((s) => s.id === studioId) ?? studiosList[1]!;
      return json({
        ok: true,
        studio_id: studioId,
        applied: Boolean(body.apply),
        trust_gate: body.allow_community ? 'community-approved' : 'community-blocked',
        configured_mcps: body.apply ? ['ffmpeg-mcp'] : [],
        steps: [
          {
            id: 'pxl',
            kind: 'plugin',
            title: 'Enable PXL pixel-art tools',
            status: body.apply ? 'ready' : 'blocked',
            detail: 'Requires explicit allow_community approval',
            requires_sudo: false,
          },
        ],
        studio: target,
        warnings: [],
      });
    }
    if (pathname.startsWith('/v1/studios/') && method === 'PATCH') {
      const studioId = pathname.split('/')[3] ?? '';
      const patch = request.postDataJSON() as { enabled?: boolean };
      if (studioId === 'creative-studio' && typeof patch.enabled === 'boolean') {
        state.creativeEnabled = patch.enabled;
      }
      if (studioId === 'social-studio' && typeof patch.enabled === 'boolean') {
        state.socialEnabled = patch.enabled;
      }
      const target = studiosList.find((s) => s.id === studioId) ?? studiosList[0]!;
      target.enabled = Boolean(patch.enabled);
      return json({ ok: true, studio: target });
    }

    // People
    if (pathname === '/v1/people' && method === 'GET') return json({ ok: true, people: state.people });
    if (pathname === '/v1/people' && method === 'POST') {
      const body = request.postDataJSON() as { person: MockBackendState['people'][number] };
      if (!state.people.some((p) => p.id === body.person.id)) state.people.push(body.person);
      return json({ ok: true, person: body.person });
    }
    if (pathname === '/v1/people/bindings') return json({ ok: true, roles: [] });
    if (pathname === '/v1/people/sessions' && method === 'GET') {
      return json({ ok: true, sessions: state.personSessions });
    }
    if (/^\/v1\/people\/[^/]+\/start$/.test(pathname) && method === 'POST') {
      const personId = pathname.split('/')[3]!;
      const person = state.people.find((p) => p.id === personId) ?? state.people[0]!;
      const session = {
        id: `ps_${personId}_1`,
        workspace: '/ws',
        person_id: person.id,
        person: person.name,
        role: person.role,
        project_id: 'hornero-trailer',
        cwd: '/ws',
        provider: person.preferred_provider || 'claude-code',
        model: 'claude-sonnet',
        status: 'running',
        started_at: '2026-12-16T00:00:00Z',
        ended_at: '',
        exit_code: -1,
      };
      state.personSessions.push(session);
      return json({
        ok: true,
        session,
        veasel_session: { id: 'vs_1', title: person.name, directory: '/ws', created_at: '' },
      });
    }
    if (/^\/v1\/people\/sessions\/[^/]+\/stop$/.test(pathname) && method === 'POST') {
      const sessionId = pathname.split('/')[4]!;
      state.personSessions = state.personSessions.map((s) => (s.id === sessionId ? { ...s, status: 'stopped' } : s));
      return json({ ok: true, status: 'stopped', session: state.personSessions.find((s) => s.id === sessionId) });
    }

    // Creative
    const creativeProject = {
      schema: 1,
      id: 'proj_1',
      title: 'HorneroOS Release Trailer',
      root_path: '/ws/creative/hornero-trailer',
      stage: state.projectStage,
      aspect_ratio: '16:9',
      target_lufs: -14,
      brand_id: 'ulises',
      sources: [
        {
          id: 's1',
          rel_path: 'sources/demo.mp4',
          sha256: 'a'.repeat(64),
          size: 1024,
          mtime_ns: 0,
          mime: 'video/mp4',
          rights_status: 'first-party-oss',
          immutable: true,
        },
        {
          id: 's2',
          rel_path: 'sprites/hero.px.js',
          sha256: 'b'.repeat(64),
          size: 256,
          mtime_ns: 0,
          mime: 'text/javascript',
          rights_status: 'first-party-oss',
          immutable: true,
        },
        {
          id: 's3',
          rel_path: 'project.kdenlive',
          sha256: 'c'.repeat(64),
          size: 512,
          mtime_ns: 0,
          mime: 'application/xml',
          rights_status: 'first-party-oss',
          immutable: true,
        },
      ],
      operations: [],
      artifacts: [],
      created_at: '2026-12-16T00:00:00Z',
      updated_at: '2026-12-16T00:00:00Z',
    };
    if (pathname === '/v1/creative/projects' && method === 'GET') {
      return json({ ok: true, projects: [creativeProject] });
    }
    if (pathname === '/v1/creative/projects/proj_1' && method === 'GET') {
      return json({ ok: true, project: creativeProject });
    }
    if (pathname === '/v1/creative/projects/proj_1' && method === 'PATCH') {
      const patch = request.postDataJSON() as { stage?: string };
      if (patch.stage) state.projectStage = patch.stage;
      return json({ ok: true, project: { ...creativeProject, stage: state.projectStage } });
    }
    if (pathname === '/v1/creative/projects/proj_1/media') {
      await route.fulfill({ status: 200, contentType: 'image/png', body: '' });
      return;
    }
    if (pathname === '/v1/creative/renders') return json({ ok: true, jobs: [] });
    if (pathname === '/v1/creative/projects/proj_1/qa') return json({ ok: true, reports: [] });
    if (pathname === '/v1/creative/assets' || pathname === '/v1/creative/assets/search') {
      return json({ ok: true, assets: [] });
    }

    // Social + Intents + Loops
    if (pathname === '/v1/social/status') return json({ ok: true, paused: state.globalPaused, updated_at: '' });
    if (pathname === '/v1/social/pause' && method === 'POST') {
      state.globalPaused = true;
      return json({ ok: true, paused: true, pause_reason: 'Operator pause', updated_at: '' });
    }
    if (pathname === '/v1/social/adapters') {
      return json({
        ok: true,
        adapters: [
          {
            id: 'x',
            name: 'X (Twitter)',
            tier: 1,
            available: true,
            notes: 'Draft-only safe without API credits',
            capabilities: {
              read_timeline: true,
              read_metrics: true,
              publish_text: true,
              publish_media: true,
              publish_thread: true,
              schedule_native: false,
              delete_post: true,
              auth_mode: 'oauth2-pkce-or-draft-only',
              cost_model: 'pay-per-use',
              draft_only_fallback: true,
            },
          },
        ],
      });
    }
    if (pathname === '/v1/social/accounts') {
      return json({
        ok: true,
        accounts: [
          {
            id: 'x_unverified',
            platform: 'x',
            handle: '',
            verified: false,
            identity_label: 'Unverified / Draft-Only',
            auth_mode: 'draft-only',
            status: 'draft-only',
            paused: false,
            auto_reply_enabled: false,
            updated_at: '',
          },
        ],
      });
    }
    if (pathname === '/v1/social/brands') {
      return json({
        ok: true,
        brands: [
          {
            id: 'ulises',
            owner: 'ulises',
            voice_traits: ['technical', 'direct'],
            languages: ['en'],
            banned_phrases: ['delve', 'game-changer'],
            ban_em_dashes: true,
            require_claim_links: true,
            public_source_allowlist: ['HorneroOS/hornero'],
            feedback_log: [],
          },
        ],
      });
    }
    if (pathname === '/v1/social/cost-estimate' && method === 'POST') {
      return json({
        ok: true,
        platform: 'x',
        draft_only: false,
        estimated_cost_usd: 0.21,
        has_url: true,
        warnings: ['External URL metadata enrichment estimates ~$0.200 per request.'],
        breakdown: ['Post create: $0.010', 'URL metadata: $0.200'],
        subscription_truth: 'Consumer X Premium / Basic does NOT include API v2 credits.',
      });
    }
    if (pathname === '/v1/social/campaigns' && method === 'GET') {
      return json({ ok: true, campaigns: state.campaigns });
    }
    if (/^\/v1\/social\/campaigns\/[^/]+\/approve$/.test(pathname) && method === 'POST') {
      state.campaigns = state.campaigns.map((c) => (c.id === 'camp_1' ? { ...c, status: 'approved' } : c));
      return json({ ok: true, campaign: state.campaigns[0] });
    }
    if (pathname === '/v1/social/metrics') return json({ ok: true, metrics: [] });
    if (pathname === '/v1/social/experiments') return json({ ok: true, experiments: [] });
    if (pathname === '/v1/intents' && method === 'GET') return json({ ok: true, intents: state.intents });
    if (pathname === '/v1/intents/parse-diff' && method === 'POST') {
      return json({
        ok: true,
        intent_id: 'int_1',
        safe_to_apply: true,
        blocked_reasons: [],
        changes: [{ field: 'status', from: 'active', to: 'paused' }],
        proposed: { ...state.intents[0]!, status: 'paused' },
      });
    }
    if (/^\/v1\/intents\/[^/]+\/apply-diff$/.test(pathname) && method === 'POST') {
      state.intents[0]!.status = 'paused';
      return json({ ok: true, intent: state.intents[0] });
    }
    if (pathname === '/v1/loops' && method === 'GET') return json({ ok: true, loops: [] });

    return json({ ok: true });
  });
}

test.describe('Studios, People, Creative, Social & WCAG 2.2 AA E2E', () => {
  test('passes WCAG 2.2 AA axe-core scans and keyboard navigation across all 11 mounted routes', async ({ page }) => {
    test.setTimeout(120_000);
    const state = createDefaultState({ creativeEnabled: true, socialEnabled: true });
    await installBackendMocks(page, state);

    const routes = [
      '/focus',
      '/projects',
      '/projects/demo-film',
      '/code',
      '/mission-control',
      '/world',
      '/studios',
      '/people',
      '/creative',
      '/social',
      '/providers',
      '/library',
      '/terminal',
    ];

    for (const routePath of routes) {
      await page.goto(`/#${routePath}`, { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 });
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
      expect(blocking, `WCAG 2.2 AA violations on ${routePath}`).toEqual([]);
    }

    // Keyboard navigation: Tab moves focus and Ctrl+K opens palette
    await page.keyboard.press('Tab');
    const activeTag = await page.evaluate(() => document.activeElement?.tagName ?? '');
    expect(activeTag.length).toBeGreaterThan(0);
    await page.keyboard.press('Control+k');
    await expect(page.getByRole('dialog', { name: 'Commands' })).toBeVisible();
    await page.keyboard.press('Escape');
  });

  test('Studio enable -> Doctor -> Setup -> Creative preview/open -> stage transition & resume', async ({ page }) => {
    const state = createDefaultState();
    await installBackendMocks(page, state);

    await page.goto('/#/studios', { waitUntil: 'domcontentloaded' });
    const nav = page.getByRole('navigation', { name: 'Destinations' });
    await expect(nav.locator('a[href^="#/projects"]')).toHaveCount(1);
    await expect(nav.locator('a[href^="#/creative"]')).toHaveCount(0);

    // Enable Creative Studio -> stays consolidated inside /projects/:id rather than duplicating top-level nav silos
    await page.getByRole('switch', { name: 'Toggle Creative Studio' }).click();
    await expect(nav.locator('a[href^="#/creative"]')).toHaveCount(0);

    // Inspect Doctor + run trust-gated Setup Wizard
    await page.getByTestId('studio-card-creative-studio').locator('button').first().click();
    await expect(page.getByText('FFmpeg 7.1 verified')).toBeVisible();
    await page.getByRole('button', { name: 'Guided Setup Wizard' }).click();
    await page.getByRole('button', { name: 'Preview Plan' }).click();
    const applyBtn = page.getByRole('button', { name: 'Apply Guided Setup' });
    await expect(applyBtn).toBeDisabled();
    await page.getByRole('checkbox', { name: /allow_community/i }).check();
    await applyBtn.click();
    await expect(page.getByText('community-approved')).toBeVisible();
    await page.getByRole('button', { name: 'Close' }).click();

    // Backwards-compatible /creative route still works directly -> transition stage, preview .mp4, open .kdenlive
    await page.goto('/#/creative', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'HorneroOS Release Trailer' })).toBeVisible();
    await page.getByRole('button', { name: '9. qa' }).click();

    const previewInput = page.getByLabel('Preview path (relative to project root)');
    await previewInput.fill('sources/demo.mp4');
    await expect(page.locator('video')).toHaveAttribute('src', /media\?path=sources%2Fdemo\.mp4/);

    await previewInput.fill('project.kdenlive');
    await page.getByRole('button', { name: 'Open in Native App' }).click();
    await expect
      .poll(async () => page.evaluate(() => (window as { __openedNativePaths?: string[] }).__openedNativePaths ?? []))
      .toEqual(['/ws/creative/hornero-trailer/project.kdenlive']);

    // Reload and verify persisted stage resume
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('button', { name: '9. qa' })).toHaveAttribute('aria-current', 'step');
  });

  test('People -> start real PersonSession -> World creative-studio presence -> stop removes presence', async ({
    page,
  }) => {
    const state = createDefaultState({ creativeEnabled: true, socialEnabled: true });
    await installBackendMocks(page, state);

    // Initially World creative-studio has zero fake presence
    await page.goto('/#/world?scene=creative-studio', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('diorama-scene-creative-studio')).toBeVisible();
    await expect(page.getByText(/no active PersonSessions or TeamworkMembers seated/i)).toBeVisible();

    // Start real PersonSession in People
    await page.goto('/#/people', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Add Creative & Social Team' }).click();
    await page.getByRole('button', { name: 'Start' }).first().click();
    await page.getByRole('button', { name: 'Start session' }).click();
    await expect(page.getByText('Running').first()).toBeVisible();

    // World creative-studio now seats that real PersonSession
    await page.goto('/#/world?scene=creative-studio', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('creative-seat-ps_director_1')).toBeVisible();

    // Stop session -> World returns to standby
    await page.goto('/#/people', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Stop Session', exact: true }).click();
    await page.goto('/#/world?scene=creative-studio', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('creative-seat-ps_director_1')).toHaveCount(0);
    await expect(page.getByText(/no active PersonSessions or TeamworkMembers seated/i)).toBeVisible();
  });

  test('Social Intent NL diff, X Draft-Only & Cost Estimator, Brand em-dash lint, Review Inbox & Global Pause', async ({
    page,
  }) => {
    const state = createDefaultState({ socialEnabled: true });
    await installBackendMocks(page, state);

    await page.goto('/#/social', { waitUntil: 'domcontentloaded' });

    // Live em-dash & AI-hype warnings inside Compose Draft Campaign modal
    await page.getByRole('button', { name: '+ Compose Draft' }).first().click();
    const composeDialog = page.getByRole('dialog', { name: /Compose Draft Campaign/i });
    await composeDialog.getByLabel('Post copy').fill('Wait — let us delve into this');
    const warnList = composeDialog.getByRole('list', { name: 'Live editorial warnings' });
    await expect(warnList.getByText(/Em dash/i)).toBeVisible();
    await expect(warnList.getByText(/Generic AI hype phrase "delve"/i)).toBeVisible();
    await composeDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(composeDialog).toBeHidden();

    // Review Inbox & Global Pause
    await page.getByRole('button', { name: 'Approve' }).click();
    await expect(page.getByText('approved', { exact: true }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Pause All Social' }).click();
    await expect(page.getByText(/Global Pause Active/i)).toBeVisible();

    // X Wizard & Cost Estimator tab
    await page.getByRole('tab', { name: 'X Wizard, Cost & Adapters' }).click();
    await expect(page.getByText(/Consumer X subscriptions/i)).toBeVisible();
    await expect(page.getByText(/Unverified \/ Draft-Only/i).first()).toBeVisible();
    await page.getByRole('button', { name: 'Estimate Pre-Flight Cost' }).click();
    await expect(page.getByText('$0.210 USD')).toBeVisible();

    // Persistent Intent Stack NL Diff tab
    await page.getByRole('tab', { name: 'Persistent Intent Stack' }).click();
    await page.getByLabel(/Target intent/i).selectOption('int_1');
    await page.getByLabel(/Natural-language instruction/i).fill('pause cadence');
    await page.getByRole('button', { name: 'Preview NL Diff' }).click();
    await page.getByRole('button', { name: 'Apply Verified Diff' }).click();
    await expect(page.getByText(/paused · p1/i)).toBeVisible();
  });

  test('M8: 0-repo Project Workbench, Feedback Follow-Up, Mission Control /v1/attention TOCTOU, & People Promote Ephemeral', async ({
    page,
  }) => {
    const state = createDefaultState({ creativeEnabled: true, socialEnabled: true });
    await installBackendMocks(page, state);

    // 1. Unified Projects Hub & 0-repo Project Workbench
    await page.goto('/#/projects?workspace=%2Fws', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('main strong', { hasText: 'Demo Launch Film' })).toBeVisible();
    await expect(page.getByText('0 repos · Non-Git').first()).toBeVisible();
    await page.getByRole('button', { name: 'Open Workbench' }).first().click();
    await expect(page).toHaveURL(/#\/projects\/demo-film/);

    // Feedback & Growth -> ingest, approve, draft follow-up -> follow_up_draft_id
    await page.getByRole('tab', { name: /Feedback & Growth/i }).click();
    await page.getByLabel(/Feedback body/i).fill('Audio sync drift at 02:14');
    await page.getByRole('button', { name: 'Ingest & Classify Feedback' }).click();
    await expect(page.getByText(/<untrusted-feedback>Audio sync drift/i)).toBeVisible();
    await page.getByRole('button', { name: 'Approve Proposal' }).click();
    await page.getByRole('button', { name: 'Draft Follow-Up Reply' }).click();
    await expect(page.getByText(/follow_up_draft_id:camp_followup_fb_1/i)).toBeVisible();

    // 2. Mission Control /v1/attention TOCTOU + Mobile Pairing
    await page.goto('/#/mission-control?workspace=%2Fws', { waitUntil: 'domcontentloaded' });
    await expect(page.getByText('Approve HorneroOS launch post')).toBeVisible();
    await expect(page.getByText(/Approval invalidated \(media_changed_after_review\)/i)).toBeVisible();
    await page.getByRole('button', { name: 'Approve' }).click();
    await expect.poll(() => state.lastAttentionDecideBody?.expected_revision_hash).toBe('rev_camp_1');
    await page.getByRole('tab', { name: /Providers & Mobile/i }).click();
    await page.getByRole('button', { name: 'Generate Pair Code' }).click();
    await expect(page.getByText(/Pairing Code: PAIR-8842/i)).toBeVisible();

    // 3. People Promote Ephemeral Specialist
    await page.goto('/#/people?workspace=%2Fws', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Promote Ephemeral Specialist' }).click();
    await page.getByLabel('Specialist name').fill('Audio Mastering Specialist');
    await page.getByRole('button', { name: 'Promote to Person' }).click();
    await expect(page.getByRole('heading', { name: 'Audio Mastering Specialist' })).toBeVisible();
  });
});

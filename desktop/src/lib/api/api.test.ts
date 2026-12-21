import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeLoopback } from '../query/client';
import {
  ApiClient,
  ApiError,
  envelopeText,
  namedJobStreamEvent,
  parseJobStreamEvent,
  recoveryHint,
  requireOk,
  toEnvelope,
} from './index';

describe('toEnvelope', () => {
  it('recovers data spread at the top level (V result_to_http shape)', () => {
    expect(toEnvelope({ ok: true, message: 'done', tools: '7', missing: '2' })).toEqual({
      ok: true,
      message: 'done',
      data: { tools: '7', missing: '2' },
    });
  });

  it('stringifies non-string fields instead of dropping them', () => {
    expect(toEnvelope({ ok: false, message: 'nope', count: 3 }).data).toEqual({ count: '3' });
  });

  it('rejects non-object bodies', () => {
    expect(() => toEnvelope(null)).toThrow(ApiError);
    expect(() => toEnvelope('oops')).toThrow(ApiError);
  });

  it('merges the nested CmdResp data map instead of stringifying it', () => {
    const envelope = toEnvelope({ ok: true, message: 'm', data: { tool: 'matrix', days: 7 } });
    expect(envelope.data).toEqual({ tool: 'matrix', days: '7' });
  });
});

describe('requireOk', () => {
  it('passes successful envelopes through', () => {
    const envelope = toEnvelope({ ok: true, message: 'fine' });
    expect(requireOk(envelope)).toBe(envelope);
  });

  it('turns ok:false into a command error carrying the server message', () => {
    expect(() => requireOk(toEnvelope({ ok: false, message: 'workspace not found' }))).toThrow(
      expect.objectContaining({ kind: 'command', message: 'workspace not found' }),
    );
  });
});

describe('envelopeText', () => {
  it('unwraps a JSON payload whose text lives under report', () => {
    const envelope = toEnvelope({ ok: true, message: JSON.stringify({ tool: 'all', report: 'Total: 3 sessions' }) });
    expect(envelopeText(envelope)).toBe('Total: 3 sessions');
  });

  it('returns plain messages unchanged', () => {
    expect(envelopeText(toEnvelope({ ok: true, message: '{not json' }))).toBe('{not json');
  });
});

describe('recoveryHint', () => {
  it('explains the pre-gate backend 403 instead of echoing it', () => {
    expect(recoveryHint(new ApiError('denied', 403, 'cross-site request forbidden'))).toMatch(/older than the Desktop/);
  });

  it('points a missing workspace at a real action', () => {
    expect(recoveryHint(new ApiError('command', 200, 'workspace not found. Set AGENT_TOOLKIT_WORKSPACE'))).toMatch(
      /workspace folder/,
    );
  });

  it('gives an actionable hint for 404 workspace, directory, project, and session errors', () => {
    const wsHint = recoveryHint(new ApiError('not-found', 404, 'workspace directory does not exist'));
    expect(wsHint).toBe('Select an existing project or workspace folder to load this view.');
    expect(wsHint).not.toMatch(/older than this Desktop/i);

    const projectHint = recoveryHint(new ApiError('not-found', 404, 'project not found'));
    expect(projectHint).toBe('Select an existing project or workspace folder to load this view.');

    const sessionHint = recoveryHint(new ApiError('not-found', 404, 'session not found'));
    expect(sessionHint).toMatch(/session no longer exists/i);
    expect(sessionHint).not.toMatch(/older than this Desktop/i);
  });

  it('keeps the older-backend hint only for generic route-not-found 404s', () => {
    expect(recoveryHint(new ApiError('not-found', 404, 'request failed with HTTP 404'))).toMatch(
      /older than this Desktop build/i,
    );
    expect(recoveryHint(new ApiError('not-found', 404, 'Unknown subcommand: info'))).toMatch(
      /older than this Desktop build/i,
    );
  });
});

describe('normalizeLoopback', () => {
  it('rewrites localhost to the CSP-allowlisted 127.0.0.1', () => {
    expect(normalizeLoopback('http://localhost:3847')).toBe('http://127.0.0.1:3847');
    expect(normalizeLoopback('http://127.0.0.1:3847')).toBe('http://127.0.0.1:3847');
    expect(normalizeLoopback('not a url')).toBe('not a url');
  });
});

describe('job stream decoding', () => {
  it('maps V named SSE events', () => {
    expect(namedJobStreamEvent('status', 'running')).toEqual({ type: 'status', status: 'running' });
    expect(namedJobStreamEvent('log', 'agent-toolkit 1.35.0')).toEqual({ type: 'log', line: 'agent-toolkit 1.35.0' });
    expect(namedJobStreamEvent('done', 'failed\n')).toEqual({ type: 'done', status: 'failed' });
  });

  it('decodes unnamed frames defensively', () => {
    expect(parseJobStreamEvent('{"status":"running"}')).toEqual({ type: 'status', status: 'running' });
    expect(parseJobStreamEvent('{"line":"hello"}')).toEqual({ type: 'log', line: 'hello' });
    expect(parseJobStreamEvent('plain output')).toEqual({ type: 'log', line: 'plain output' });
    expect(parseJobStreamEvent('{oops').type).toBe('unknown');
  });
});

describe('ApiClient', () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const client = (body: unknown, status = 200) =>
    new ApiClient('http://127.0.0.1:9', async (input, init) => {
      calls.push({ url: String(input), init });
      return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
    });

  afterEach(() => {
    calls.length = 0;
    vi.restoreAllMocks();
  });

  it('sends every request with the first-party desktop header', async () => {
    await client({ id: 'job_x', status: 'canceled' }).cancelJob('job_x');
    const [first] = calls;
    expect(first?.url).toBe('http://127.0.0.1:9/api/v1/jobs/job_x/cancel');
    expect(first?.init?.method).toBe('POST');
    expect((first?.init?.headers as Record<string, string>)['x-atk-desktop']).toBe('1');
  });

  it('uses the typed read-only installer preview endpoint', async () => {
    const envelope = await client({ ok: true, message: 'DRY RUN', data: { dry_run: 'true' } }).installPreview();
    expect(envelope.data).toEqual({ dry_run: 'true' });
    expect(calls[0]?.url).toBe('http://127.0.0.1:9/api/v1/install/preview');
    expect(calls[0]?.init?.method).toBe('GET');
    expect(calls[0]?.init?.body).toBeUndefined();
  });

  it('sends the selected project when previewing and starting a swarm', async () => {
    const api = client({ ok: true, message: 'preview ready' });
    await api.sub('swarms', 'start', {
      workspace: '/workspace',
      project_id: 'agent-toolkit',
      task: 'review the selected project',
      dry_run: true,
    });
    expect(calls[0]?.url).toBe('http://127.0.0.1:9/api/v1/swarms/start');
    expect(calls[0]?.init?.body).toBe(
      '{"workspace":"/workspace","project_id":"agent-toolkit","task":"review the selected project","dry_run":true}',
    );
  });

  it('reads project rows from the typed workspace roster endpoint', async () => {
    const response = await client({
      ok: true,
      projects: [{ name: 'demo', target: '../repos/demo', status: 'ok' }],
    }).projects('/workspace with spaces');
    expect(response.projects).toEqual([{ name: 'demo', target: '../repos/demo', status: 'ok' }]);
    expect(calls[0]?.url).toBe('http://127.0.0.1:9/api/v1/projects?workspace=%2Fworkspace+with+spaces');
    expect(calls[0]?.init?.method).toBe('GET');
  });

  it('reviews explicit installation targets and applies only that selection', async () => {
    const api = client({ ok: true, message: 'reviewed', data: { targets: 'cursor,opencode' } });
    await api.installPreview(['cursor', 'opencode']);
    expect(calls[0]?.url).toBe('http://127.0.0.1:9/api/v1/install/preview?tools=cursor%2Copencode');
    await api.installReviewed(['cursor', 'opencode']);
    expect(calls[1]?.url).toBe('http://127.0.0.1:9/api/v1/install/reviewed');
    expect(calls[1]?.init?.method).toBe('POST');
    expect(calls[1]?.init?.body).toBe('{"tools":["cursor","opencode"]}');
  });

  it('reviews and installs Copilot instructions only for a linked project', async () => {
    const payload = {
      ok: true,
      message: 'reviewed',
      project: 'demo',
      path: '.github/copilot-instructions.md',
      status: 'ready',
      review_token: 'snapshot',
      files_written: 0,
    };
    const api = client(payload);
    await api.copilotProjectInstallPreview('/workspace', 'demo', 'remove');
    expect(calls[0]?.url).toBe(
      'http://127.0.0.1:9/api/v1/install/copilot-project/preview?workspace=%2Fworkspace&project=demo&action=remove',
    );
    expect(calls[0]?.init?.method).toBe('GET');
    await api.copilotProjectInstallReviewed('/workspace', 'demo', 'remove', 'snapshot');
    expect(calls[1]?.url).toBe('http://127.0.0.1:9/api/v1/install/copilot-project/reviewed');
    expect(calls[1]?.init?.method).toBe('POST');
    expect(calls[1]?.init?.body).toBe(
      '{"workspace":"/workspace","project":"demo","action":"remove","review_token":"snapshot"}',
    );
  });

  it('reads installation evidence from the receipt endpoint', async () => {
    const response = await client({ ok: true, receipts: [] }).installReceipts();
    expect(response.receipts).toEqual([]);
    expect(calls[0]?.url).toBe('http://127.0.0.1:9/api/v1/install/receipts');
    expect(calls[0]?.init?.method).toBe('GET');
  });

  it('uses typed Person session history and lifecycle routes', async () => {
    const session = {
      id: 'session_1',
      person_id: 'lina',
      person: 'Lina',
      role: 'reviewer',
      project_id: 'agent-toolkit',
      cwd: '/workspace/projects/agent-toolkit',
      provider: 'opencode',
      model: '',
      status: 'launching',
      started_at: '2026-10-06T00:00:00Z',
      ended_at: '',
      exit_code: -1,
    };
    const api = client({ ok: true, sessions: [session], session });
    await api.personSessions('/workspace with space');
    await api.createPersonSession({
      workspace: '/workspace',
      person_id: 'lina',
      project_id: 'agent-toolkit',
      provider: 'opencode',
      model: '',
    });
    await api.updatePersonSession('/workspace', 'session_1', 'running');
    expect(calls.map((call) => [call.init?.method, call.url])).toEqual([
      ['GET', 'http://127.0.0.1:9/api/v1/people/sessions?workspace=%2Fworkspace+with+space'],
      ['POST', 'http://127.0.0.1:9/api/v1/people/sessions'],
      ['POST', 'http://127.0.0.1:9/api/v1/people/sessions/session_1/status'],
    ]);
    expect(calls[1]?.init?.body).toBe(
      '{"workspace":"/workspace","person_id":"lina","project_id":"agent-toolkit","provider":"opencode","model":""}',
    );
    expect(calls[2]?.init?.body).toBe('{"workspace":"/workspace","status":"running","exit_code":-1}');
  });

  it('loads configured MCP server catalog from its real typed endpoint', async () => {
    const response = await client({
      ok: true,
      message: '',
      config_path: '/home/test/.config/veasel/mcp-servers.json',
      scope: 'user',
      path: '/home/test/.config/veasel/mcp-servers.json',
      servers: [{ name: 'filesystem', scope: 'user', enabled: true, transport: 'stdio' }],
    }).mcpProviders('/workspace');
    expect(response.config_path).toContain('mcp-servers.json');
    expect(response.providers[0]?.id).toBe('filesystem');
    expect(calls[0]?.url).toBe('http://127.0.0.1:9/api/v1/mcp-servers?directory=%2Fworkspace');
    expect(calls[0]?.init?.method).toBe('GET');
  });

  it('lists and explicitly selects workspace context packs through typed operations', async () => {
    const api = client({ ok: true, workspace: '/workspace', active_pack: '', packs: [] });
    await api.workspacePacks('/workspace');
    await api.activateWorkspacePack('/workspace', 'packs/team.yaml');
    expect(calls.map((call) => `${call.init?.method} ${call.url}`)).toEqual([
      'GET http://127.0.0.1:9/api/v1/workspace/packs/list?workspace=%2Fworkspace',
      'POST http://127.0.0.1:9/api/v1/workspace/packs/activate',
    ]);
    expect(calls[1]?.init?.body).toBe('{"workspace":"/workspace","pack_path":"packs/team.yaml"}');
  });

  it('saves a workspace context pack through the typed review operation', async () => {
    const api = client({ ok: true, pack: { path: 'packs/team.yaml', name: 'Team' }, message: 'saved' });
    await api.saveWorkspacePack({
      workspace: '/workspace',
      pack_path: 'packs/team.yaml',
      revision: 'a'.repeat(64),
      name: 'Team',
      description: 'Shared team context',
      projects: ['agent-toolkit'],
      notes: 'Keep the work reviewed.',
    });
    expect(calls[0]?.url).toBe('http://127.0.0.1:9/api/v1/workspace/packs/save');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.body).toBe(
      '{"workspace":"/workspace","pack_path":"packs/team.yaml","revision":"' +
        'a'.repeat(64) +
        '","name":"Team","description":"Shared team context","projects":["agent-toolkit"],"notes":"Keep the work reviewed."}',
    );
  });

  it('deletes with ?force=true only when forced', async () => {
    const api = client({ ok: true, message: 'deleted' });
    await api.deleteJob('job_x');
    await api.deleteJob('job_y', true);
    expect(calls.map((call) => call.url)).toEqual([
      'http://127.0.0.1:9/api/v1/jobs/job_x',
      'http://127.0.0.1:9/api/v1/jobs/job_y?force=true',
    ]);
    expect(calls.every((call) => call.init?.method === 'DELETE')).toBe(true);
  });

  it('routes a typed subcommand to /api/v1/<family>/<sub> with a JSON body', async () => {
    const envelope = await client({ ok: true, message: 'ctx' }).sub('workspace', 'context');
    expect(envelope.message).toBe('ctx');
    expect(calls[0]?.url).toBe('http://127.0.0.1:9/api/v1/workspace/context');
    expect(calls[0]?.init?.body).toBe('{}');
  });

  it('maps HTTP failures to typed errors with the server message', async () => {
    await expect(client({ ok: false, error: 'job already completed' }, 409).cancelJob('job_x')).rejects.toMatchObject({
      kind: 'conflict',
      status: 409,
      message: 'job already completed',
    });
    await expect(
      client({ ok: false, error: 'Unknown subcommand: info' }, 404).sub('plugin', 'check'),
    ).rejects.toMatchObject({ kind: 'not-found' });
  });

  it('reports an unreachable backend as a network error', async () => {
    const api = new ApiClient('http://127.0.0.1:9', async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(api.health()).rejects.toMatchObject({ kind: 'network', status: 0 });
  });

  it('builds the job events URL on the same origin', () => {
    expect(client({}).jobEventsUrl('job_1')).toBe('http://127.0.0.1:9/api/v1/jobs/job_1/events');
  });

  it('lists jobs with GET and retries with POST', async () => {
    const api = client({ id: 'job_y', status: 'queued', retry_of: 'job_x' });
    await api.jobs();
    await api.job('job_x');
    await api.retryJob('job_x');
    expect(calls.map((call) => `${call.init?.method} ${call.url}`)).toEqual([
      'GET http://127.0.0.1:9/api/v1/jobs',
      'GET http://127.0.0.1:9/api/v1/jobs/job_x',
      'POST http://127.0.0.1:9/api/v1/jobs/job_x/retry',
    ]);
  });

  it('builds the global events URL with a type filter', () => {
    const url = new URL(client({}).eventsUrl({ types: 'job.,loop.' }));
    expect(url.pathname).toBe('/api/v1/events');
    expect(url.searchParams.get('types')).toBe('job.,loop.');
  });

  it('reads scoped plugin agents and tools catalogs from real backend routes', async () => {
    const api = client({
      ok: true,
      directory: '/ws/client',
      agents: [
        {
          id: 'nanlabs-agents/nanlabs-architect',
          plugin_name: 'nanlabs-agents',
          name: 'nanlabs-architect',
          description: 'Architecture reviewer',
          kind: 'specialist',
          scope: { scope: 'group', group_ids: ['client-engineering'] },
          enabled: true,
        },
      ],
      tools: [],
    });
    const res = await api.agents('/ws/client');
    await api.tools();
    expect(res.agents).toEqual([
      expect.objectContaining({
        id: 'nanlabs-agents/nanlabs-architect',
        name: 'nanlabs-architect',
        plugin_name: 'nanlabs-agents',
      }),
    ]);
    expect(calls.map((call) => call.url)).toEqual([
      'http://127.0.0.1:9/api/v1/plugins/agents?directory=%2Fws%2Fclient',
      'http://127.0.0.1:9/api/v1/tools',
    ]);
  });

  it('reads typed loop definitions, status, history, audit, and cost by encoded name', async () => {
    const api = client({ ok: true, loops: [] });
    await api.loops();
    await api.loopStatusTyped('qa check');
    await api.loopHistory('qa check');
    await api.loopAudit('qa check');
    await api.loopCost('qa check');
    expect(calls.map((call) => `${call.init?.method} ${new URL(call.url).pathname}`)).toEqual([
      'GET /api/v1/loops',
      'GET /api/v1/loops/qa%20check/status',
      'GET /api/v1/loops/qa%20check/history',
      'GET /api/v1/loops/qa%20check/audit',
      'GET /api/v1/loops/qa%20check/cost',
    ]);
  });

  it('reads typed catalog GETs without wrapping them as envelopes', async () => {
    const api = client({ ok: true, tools: [{ id: 'cursor', enabled: 'unknown', detected: true }] });
    const tools = await api.tools();
    expect(tools.tools[0]?.enabled).toBe('unknown');
    expect(calls[0]?.url).toBe('http://127.0.0.1:9/api/v1/tools');
    expect(calls[0]?.init?.method).toBe('GET');
  });

  it('reads discovered skills from /api/v1/skills', async () => {
    const api = client({
      skills: [
        {
          key: 'agents/review',
          name: 'review',
          description: 'Review',
          source: 'agents',
          scope: 'user',
          root: '/ws',
          allowed_tools_declared: false,
          allowed_tools: [],
        },
      ],
      diagnostics: [],
      roots: [],
    });
    const catalog = await api.librarySkills('/ws');
    expect(catalog.count).toBe(1);
    expect(catalog.skills[0]?.id).toBe('agents/review');
    expect(calls[0]?.url).toBe('http://127.0.0.1:9/api/v1/skills?directory=%2Fws');
    expect(calls[0]?.init?.method).toBe('GET');
  });

  it('calls real model catalog, CLI provider, and confirm_bypass Person routes', async () => {
    const api = client({
      ok: true,
      active_provider: 'anthropic',
      profiles: {},
      providers: [],
      secret_store: 'keychain',
      provider: 'anthropic',
      models: [],
      person: {
        spec: 'agent-toolkit/person@1',
        id: 'ada',
        name: 'Ada',
        role: 'architect',
        goal: 'Plan',
        archived: false,
      },
      session: { id: 'ps_1' },
      veasel_session: { id: 'vs_1', title: 'Ada', directory: '/ws', created_at: '' },
    });
    await api.modelSettings();
    await api.providerModels('anthropic');
    await api.cliProviders();
    await api.createPerson('/ws', {
      spec: 'agent-toolkit/person@1',
      id: 'ada',
      name: 'Ada',
      role: 'architect',
      goal: 'Plan',
      archived: false,
      harness: 'agy',
      permission_mode: 'bypass',
    });
    await api.updatePerson('/ws', {
      spec: 'agent-toolkit/person@1',
      id: 'ada',
      name: 'Ada',
      role: 'architect',
      goal: 'Plan',
      archived: false,
      harness: 'agy',
      permission_mode: 'bypass',
    });
    await api.startPersonSession('ada', {
      workspace: '/ws',
      harness: 'agy',
      permission_mode: 'bypass',
    });
    expect(calls.map((call) => `${call.init?.method} ${call.url}`)).toEqual([
      'GET http://127.0.0.1:9/api/v1/config/model',
      'GET http://127.0.0.1:9/api/v1/config/models?provider=anthropic',
      'GET http://127.0.0.1:9/api/v1/providers/cli',
      'POST http://127.0.0.1:9/api/v1/people',
      'PUT http://127.0.0.1:9/api/v1/people/ada',
      'POST http://127.0.0.1:9/api/v1/people/ada/start',
    ]);
    expect(JSON.parse(String(calls[3]?.init?.body))).toMatchObject({ confirm_bypass: true });
    expect(JSON.parse(String(calls[4]?.init?.body))).toMatchObject({ confirm_bypass: true });
    expect(JSON.parse(String(calls[5]?.init?.body))).toMatchObject({ confirm_bypass: true, harness: 'agy' });
  });

  it('lists swarm runs and posts typed run actions', async () => {
    const api = client({ ok: true, runs: [], message: 'ok', run_id: 'run_1', status: 'stopped' });
    await api.swarms();
    await api.swarmRun('run_1');
    await api.approveSwarm('run_1');
    await api.rejectSwarm('run_1');
    await api.stopSwarm('run_1');
    expect(calls.map((call) => `${call.init?.method} ${call.url}`)).toEqual([
      'GET http://127.0.0.1:9/api/v1/swarms',
      'GET http://127.0.0.1:9/api/v1/swarms/runs/run_1',
      'POST http://127.0.0.1:9/api/v1/swarms/runs/run_1/approve',
      'POST http://127.0.0.1:9/api/v1/swarms/runs/run_1/reject',
      'POST http://127.0.0.1:9/api/v1/swarms/runs/run_1/stop',
    ]);
  });

  it('reads canonical swarm recipe topology through the typed catalog route', async () => {
    const api = client({ ok: true, recipes: [], backends: [] });
    await api.swarmRecipes();
    expect(calls.map((call) => `${call.init?.method} ${new URL(call.url).pathname}`)).toEqual([
      'GET /api/v1/swarms/recipes',
    ]);
  });

  it('calls canonical People session lifecycle routes without colliding with /api/v1/sessions', async () => {
    const api = client({ ok: true, session: { id: 'ps_1' }, sessions: [], status: 'stopped' });
    await api.startPersonSession('director', { workspace: '/workspace', provider: 'claude', project_id: 'reel-1' });
    await api.stopPersonSession('ps_1');
    expect(calls.map((call) => `${call.init?.method} ${call.url}`)).toEqual([
      'POST http://127.0.0.1:9/api/v1/people/director/start',
      'POST http://127.0.0.1:9/api/v1/people/sessions/ps_1/stop',
    ]);
  });

  it('calls typed Studio, Intent, Creative, Social, and Continuous Loop routes', async () => {
    const api = client({ ok: true, studios: [], intents: [], projects: [], loops: [] });
    await api.listStudios('/workspace');
    await api.patchStudio('creative-studio', { enabled: true, workspace: '/workspace' });
    await api.studioDoctor('creative-studio', '/workspace');
    await api.parseIntentDiff('pause social');
    await api.listCreativeProjects('/workspace');
    expect(api.creativeMediaUrl('proj_1', 'renders/out.mp4')).toBe(
      'http://127.0.0.1:9/api/v1/creative/projects/proj_1/media?path=renders%2Fout.mp4',
    );
    await api.estimateSocialCost({ platform: 'x', has_external_url: true });
    await api.pauseSocialGlobal('manual freeze');
    await api.listContinuousLoops();
    expect(calls.map((call) => `${call.init?.method} ${new URL(call.url).pathname}`)).toEqual([
      'GET /api/v1/studios',
      'PATCH /api/v1/studios/creative-studio',
      'GET /api/v1/studios/creative-studio/doctor',
      'POST /api/v1/intents/parse-diff',
      'GET /api/v1/creative/projects',
      'POST /api/v1/social/cost-estimate',
      'POST /api/v1/social/pause',
      'GET /api/v1/loops',
    ]);
  });

  it('calls Clean-Slate SQLite Presets, Project Memories, Automations, Manifest, and GC routes', async () => {
    const api = client({ ok: true, presets: [], memories: [], automations: [], runs: [] });
    await api.listPresets();
    await api.seedDefaultPresets();
    await api.listProjectMemories('veasel');
    await api.searchProjectMemories('veasel', 'sqlite', 10);
    await api.createProjectMemory('veasel', { title: 'Rule', body_md: 'Use SQLite', kind: 'decision' });
    await api.updateProjectMemorySettings('veasel', { memory_enabled: true, memory_file_sync: true });
    await api.listAutomations();
    await api.runAutomation('auto-1');
    await api.exportManifest();
    await api.applyManifest({
      schema_version: 1,
      project_groups: [],
      projects: [],
      presets: [],
      automations: [],
    });
    await api.runArtifactGc({ days: 7 });
    expect(calls.map((call) => `${call.init?.method} ${new URL(call.url).pathname}`)).toEqual([
      'GET /api/v1/presets',
      'POST /api/v1/presets/seed-defaults',
      'GET /api/v1/projects/veasel/memories',
      'GET /api/v1/projects/veasel/memories/search',
      'POST /api/v1/projects/veasel/memories',
      'PATCH /api/v1/projects/veasel/memory-settings',
      'GET /api/v1/automations',
      'POST /api/v1/automations/auto-1/run',
      'GET /api/v1/manifest/export',
      'POST /api/v1/manifest/apply',
      'POST /api/v1/gc',
    ]);
  });

  it('calls typed Ops Board, Governance Budgets/Breakers, and Project Activity routes', async () => {
    const api = client({ ok: true, issues: [], comments: [], policies: [], events: [], items: [] });
    await api.listBoardIssues({ project_id: 'veasel', status: 'todo' });
    await api.getBoardIssue('iss-1');
    await api.createBoardIssue({ project_id: 'veasel', title: 'Wire Ops Board', priority: 'high' });
    await api.updateBoardIssue('iss-1', { status: 'in_progress' });
    await api.deleteBoardIssue('iss-1');
    await api.listBoardIssueComments('iss-1');
    await api.addBoardIssueComment('iss-1', { body: 'Ping @reviewer' });
    await api.scheduleBoardIssueWakeup('iss-1', { wakeup_reason: 'follow_up' });
    await api.listDueBoardWakeups({ project_id: 'veasel' });
    await api.listGovernanceBudgets({ scope_kind: 'project', scope_id: 'veasel' });
    await api.createGovernanceBudget({
      scope_kind: 'project',
      scope_id: 'veasel',
      max_tokens: 100000,
      max_usd_cents: 500,
      action_on_trip: 'pause',
    });
    await api.updateGovernanceBudget({ id: 'pol-1', scope_kind: 'project', scope_id: 'veasel', enabled: false });
    await api.deleteGovernanceBudget('pol-1');
    await api.listGovernanceBreakers({ include_resolved: true });
    await api.resolveGovernanceBreaker('brk-1');
    await api.listProjectActivity('veasel', { event_kind: 'steer', limit: 25 });

    expect(
      calls.map((call) => `${call.init?.method} ${new URL(call.url).pathname}${new URL(call.url).search}`),
    ).toEqual([
      'GET /api/v1/board/issues?project_id=veasel&status=todo',
      'GET /api/v1/board/issues/iss-1',
      'POST /api/v1/board/issues',
      'PATCH /api/v1/board/issues/iss-1',
      'DELETE /api/v1/board/issues/iss-1',
      'GET /api/v1/board/issues/iss-1/comments',
      'POST /api/v1/board/issues/iss-1/comments',
      'POST /api/v1/board/issues/iss-1/wakeup',
      'GET /api/v1/board/wakeups/due?project_id=veasel',
      'GET /api/v1/governance/budgets?scope_kind=project&scope_id=veasel',
      'POST /api/v1/governance/budgets',
      'PUT /api/v1/governance/budgets',
      'DELETE /api/v1/governance/budgets?id=pol-1',
      'GET /api/v1/governance/breakers?include_resolved=true',
      'POST /api/v1/governance/breakers/brk-1/resolve',
      'GET /api/v1/projects/veasel/activity?event_kind=steer&limit=25',
    ]);
  });

  it('rejects null, primitive, and invalid JSON payloads in ApiClient.json()', async () => {
    await expect(client(null, 200).listStudios()).rejects.toMatchObject({
      kind: 'server',
      status: 200,
    });
    await expect(client('not-json', 200).listStudios()).rejects.toMatchObject({
      kind: 'server',
      status: 200,
    });
    await expect(client('"plain-string"', 200).listStudios()).rejects.toMatchObject({
      kind: 'server',
      status: 200,
    });
  });

  it('guards non-array cliProviders payloads (HTTP 204 or object) in ApiClient.providers()', async () => {
    const res204 = await client(null, 204).providers();
    expect(res204).toEqual({ ok: true, providers: [] });

    const resObj = await client({}, 200).providers();
    expect(resObj).toEqual({ ok: true, providers: [] });
  });
});

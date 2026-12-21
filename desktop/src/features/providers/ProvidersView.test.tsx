import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ProvidersView from './ProvidersView';

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('ProvidersView Execution Policy & Autonomy panel', () => {
  it('renders live policy controls at the top and persists updates via POST /v1/config/execution-policy', async () => {
    let policyState = {
      allow_auto_edit: false,
      allow_autonomous: false,
      default_policy: 'ask' as 'ask' | 'auto-edit' | 'sandbox-auto',
      effective_allow_auto_edit: false,
      effective_allow_autonomous: false,
      env_allow_auto_edit: false,
      env_allow_autonomous: false,
    };
    const postedPayloads: Array<Record<string, unknown>> = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/v1/config/execution-policy') && method === 'GET') {
        return new Response(JSON.stringify(policyState), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/v1/config/execution-policy') && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        postedPayloads.push(body);
        policyState = {
          ...policyState,
          ...(typeof body.allow_auto_edit === 'boolean' ? { allow_auto_edit: body.allow_auto_edit } : {}),
          ...(typeof body.allow_autonomous === 'boolean' ? { allow_autonomous: body.allow_autonomous } : {}),
          ...(typeof body.default_policy === 'string'
            ? { default_policy: body.default_policy as 'ask' | 'auto-edit' | 'sandbox-auto' }
            : {}),
        };
        policyState.effective_allow_auto_edit = policyState.allow_auto_edit || policyState.allow_autonomous;
        policyState.effective_allow_autonomous = policyState.allow_autonomous;
        return new Response(JSON.stringify(policyState), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/v1/providers/cli')) {
        return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/v1/skills')) {
        return new Response(JSON.stringify({ skills: [], diagnostics: [], roots: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/v1/mcp-servers')) {
        return new Response(JSON.stringify({ scope: 'user', servers: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchMock);

    const user = userEvent.setup();
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter initialEntries={['/providers']}>
          <ProvidersView />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const panel = await screen.findByRole('region', { name: 'Execution Policy & Autonomy' });
    const defaultSelect = await within(panel).findByLabelText('Default execution policy');
    expect(defaultSelect).toHaveValue('ask');
    expect(within(panel).getAllByText('Disabled')).toHaveLength(2);

    // Toggle Allow Auto-Edit ON.
    const autoEditSwitch = within(panel).getByRole('switch', {
      name: 'Allow Auto-Edit (Teamwork & workspace edits)',
    });
    expect(autoEditSwitch).toHaveAttribute('aria-checked', 'false');
    await user.click(autoEditSwitch);

    await waitFor(() =>
      expect(
        within(panel).getByRole('switch', { name: 'Allow Auto-Edit (Teamwork & workspace edits)' }),
      ).toHaveAttribute('aria-checked', 'true'),
    );
    expect(within(panel).getByText('Enabled')).toBeInTheDocument();

    // Change Default execution policy to auto-edit.
    await user.selectOptions(defaultSelect, 'auto-edit');
    await waitFor(() => expect(defaultSelect).toHaveValue('auto-edit'));

    // Toggle Allow Autonomous Execution ON.
    const autonomousSwitch = within(panel).getByRole('switch', {
      name: 'Allow Autonomous Execution (OS-sandboxed shell + edits)',
    });
    await user.click(autonomousSwitch);
    await waitFor(() =>
      expect(
        within(panel).getByRole('switch', { name: 'Allow Autonomous Execution (OS-sandboxed shell + edits)' }),
      ).toHaveAttribute('aria-checked', 'true'),
    );

    expect(postedPayloads).toEqual([
      { allow_auto_edit: true },
      { default_policy: 'auto-edit' },
      { allow_autonomous: true },
    ]);
  });

  it('shows Enabled by env badge and locks toggle when set by environment variables', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/v1/config/execution-policy')) {
        return new Response(
          JSON.stringify({
            allow_auto_edit: false,
            allow_autonomous: false,
            default_policy: 'ask',
            effective_allow_auto_edit: true,
            effective_allow_autonomous: false,
            env_allow_auto_edit: true,
            env_allow_autonomous: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/v1/providers/cli')) {
        return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/v1/skills')) {
        return new Response(JSON.stringify({ skills: [], diagnostics: [], roots: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/v1/mcp-servers')) {
        return new Response(JSON.stringify({ scope: 'user', servers: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter initialEntries={['/providers']}>
          <ProvidersView />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const panel = await screen.findByRole('region', { name: 'Execution Policy & Autonomy' });
    expect(await within(panel).findByText('Enabled by env')).toBeInTheDocument();
    expect(within(panel).getByRole('switch', { name: 'Allow Auto-Edit (Teamwork & workspace edits)' })).toBeDisabled();
  });
});

describe('ProvidersView Runtime & Workspace Controls panel', () => {
  function defaultRuntimeState() {
    return {
      shell_sandbox_network: 'deny' as 'deny' | 'allow',
      sandbox_provider: 'os' as 'os' | 'docker' | 'podman' | 'apple-container',
      mcp_stdio_sandbox: 'auto' as 'auto' | 'off',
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
      exthost_runtime: 'auto' as 'auto' | 'bun' | 'node' | 'disabled',
      effective_shell_sandbox_network: 'deny' as 'deny' | 'allow',
      effective_sandbox_provider: 'os' as 'os' | 'docker' | 'podman' | 'apple-container',
      effective_mcp_stdio_sandbox: 'auto' as 'auto' | 'off',
      effective_architect_model: '',
      effective_editor_model: '',
      effective_prompt_caching: true,
      effective_session_compaction_summarizer: true,
      effective_parent_token_budget: 1048576,
      effective_child_token_budget: 262144,
      effective_parent_cost_budget_usd: 0,
      effective_child_cost_budget_usd: 0,
      effective_allow_unpriced_models: true,
      effective_mcp_lazy_discovery: true,
      effective_mcp_lazy_threshold: 24,
      effective_exthost_runtime: 'auto' as 'auto' | 'bun' | 'node' | 'disabled',
      env_overrides: [] as string[],
    };
  }

  it('renders all 4 runtime groups, saves live updates, and shows Saved badge', async () => {
    let runtimeState = defaultRuntimeState();
    const postedPayloads: Array<Record<string, unknown>> = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/v1/config/execution-policy')) {
        return new Response(
          JSON.stringify({
            allow_auto_edit: false,
            allow_autonomous: false,
            default_policy: 'ask',
            effective_allow_auto_edit: false,
            effective_allow_autonomous: false,
            env_allow_auto_edit: false,
            env_allow_autonomous: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/v1/config/runtime') && method === 'GET') {
        return new Response(JSON.stringify(runtimeState), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/v1/config/runtime') && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        postedPayloads.push(body);
        runtimeState = {
          ...runtimeState,
          ...body,
          effective_shell_sandbox_network:
            (body.shell_sandbox_network as 'deny' | 'allow' | undefined) ??
            runtimeState.effective_shell_sandbox_network,
          effective_sandbox_provider:
            (body.sandbox_provider as 'os' | 'docker' | 'podman' | 'apple-container' | undefined) ??
            runtimeState.effective_sandbox_provider,
          effective_prompt_caching:
            typeof body.prompt_caching === 'boolean' ? body.prompt_caching : runtimeState.effective_prompt_caching,
          effective_exthost_runtime:
            (body.exthost_runtime as 'auto' | 'bun' | 'node' | 'disabled' | undefined) ??
            runtimeState.effective_exthost_runtime,
          effective_architect_model:
            typeof body.architect_model === 'string' ? body.architect_model : runtimeState.effective_architect_model,
        };
        return new Response(JSON.stringify(runtimeState), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/v1/providers/cli')) {
        return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/v1/skills')) {
        return new Response(JSON.stringify({ skills: [], diagnostics: [], roots: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/v1/mcp-servers')) {
        return new Response(JSON.stringify({ scope: 'user', servers: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchMock);

    const user = userEvent.setup();
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter initialEntries={['/providers']}>
          <ProvidersView />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const panel = await screen.findByRole('region', { name: 'Runtime & Workspace Controls' });
    expect(await within(panel).findByRole('region', { name: 'Sandbox & Network' })).toBeInTheDocument();
    expect(within(panel).getByRole('region', { name: 'Models & Context' })).toBeInTheDocument();
    expect(within(panel).getByRole('region', { name: 'Budgets & Guardrails' })).toBeInTheDocument();
    expect(within(panel).getByRole('region', { name: 'MCP & Extensions' })).toBeInTheDocument();

    const networkSelect = await within(panel).findByLabelText('Shell sandbox network');
    await user.selectOptions(networkSelect, 'allow');
    await waitFor(() => expect(within(panel).getByText('Saved')).toBeInTheDocument());

    const promptCachingSwitch = within(panel).getByRole('switch', { name: 'Prompt caching' });
    expect(promptCachingSwitch).toHaveAttribute('aria-checked', 'true');
    await user.click(promptCachingSwitch);
    await waitFor(() => expect(promptCachingSwitch).toHaveAttribute('aria-checked', 'false'));

    const architectInput = within(panel).getByLabelText('Architect model override');
    await user.clear(architectInput);
    await user.type(architectInput, 'claude-opus-4-5');
    const modelsGroup = within(panel).getByRole('region', { name: 'Models & Context' });
    const [architectApply] = within(modelsGroup).getAllByRole('button', { name: 'Apply' });
    if (!architectApply) throw new Error('Expected Apply button for architect model');
    await user.click(architectApply);

    const exthostSelect = within(panel).getByLabelText('Extension host runtime');
    await user.selectOptions(exthostSelect, 'disabled');

    await waitFor(() =>
      expect(postedPayloads).toEqual([
        { shell_sandbox_network: 'allow' },
        { prompt_caching: false },
        { architect_model: 'claude-opus-4-5' },
        { exthost_runtime: 'disabled' },
      ]),
    );
  });

  it('shows Pinned by environment pill and locks controls overridden by env vars', async () => {
    const state = {
      ...defaultRuntimeState(),
      effective_shell_sandbox_network: 'allow' as const,
      effective_prompt_caching: false,
      env_overrides: ['shell_sandbox_network', 'prompt_caching'],
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/v1/config/execution-policy')) {
        return new Response(
          JSON.stringify({
            allow_auto_edit: false,
            allow_autonomous: false,
            default_policy: 'ask',
            effective_allow_auto_edit: false,
            effective_allow_autonomous: false,
            env_allow_auto_edit: false,
            env_allow_autonomous: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/v1/config/runtime')) {
        return new Response(JSON.stringify(state), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/v1/providers/cli')) {
        return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/v1/skills')) {
        return new Response(JSON.stringify({ skills: [], diagnostics: [], roots: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/v1/mcp-servers')) {
        return new Response(JSON.stringify({ scope: 'user', servers: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter initialEntries={['/providers']}>
          <ProvidersView />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const panel = await screen.findByRole('region', { name: 'Runtime & Workspace Controls' });
    expect(await within(panel).findAllByText('Pinned by environment')).toHaveLength(2);
    expect(within(panel).getByLabelText('Shell sandbox network')).toBeDisabled();
    expect(within(panel).getByRole('switch', { name: 'Prompt caching' })).toBeDisabled();
    expect(within(panel).getByLabelText('Extension host runtime')).not.toBeDisabled();
  });
});

describe('ProvidersView AI Providers & Models (/connect parity)', () => {
  it('merges HTTP providers and agy CLI harness, fetches live models, and persists API key/model updates', async () => {
    const postedModels: Array<Record<string, unknown>> = [];
    let modelState = {
      active_provider: 'anthropic',
      active_model: 'claude-sonnet-4-5',
      secret_store: 'keychain',
      configured_providers: ['anthropic'],
      model_ready: true,
      profiles: {
        anthropic: {
          model: 'claude-sonnet-4-5',
          base_url: 'https://api.anthropic.com',
          api_key_saved: true,
          max_output_tokens: 0,
        },
      },
      providers: [
        {
          id: 'anthropic',
          name: 'Anthropic',
          description: 'Claude Messages API',
          protocol: 'anthropic',
          base_url: 'https://api.anthropic.com',
          environment_key: 'ANTHROPIC_API_KEY',
          requires_api_key: true,
        },
        {
          id: 'openrouter',
          name: 'OpenRouter',
          description: 'Multi-model gateway',
          protocol: 'openai-compatible',
          base_url: 'https://openrouter.ai/api/v1',
          environment_key: 'OPENROUTER_API_KEY',
          requires_api_key: true,
        },
      ],
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/v1/config/execution-policy')) {
        return new Response(
          JSON.stringify({
            allow_auto_edit: false,
            allow_autonomous: false,
            default_policy: 'ask',
            effective_allow_auto_edit: false,
            effective_allow_autonomous: false,
            env_allow_auto_edit: false,
            env_allow_autonomous: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/v1/providers/cli')) {
        return new Response(
          JSON.stringify([
            {
              id: 'agy',
              name: 'Antigravity CLI',
              exec: 'agy',
              protocol: 'acp',
              installed: true,
              version: '1.5.30',
              auth_probe_present: true,
              auth_state: 'probe-present',
              auth_method: '',
              account_mode: '',
              auth_error: '',
              permission_modes: ['ask', 'accept-edits', 'plan', 'bypass'],
              session_resume_verified: true,
              usage_reporting: 'adapter-reported',
              launchable: true,
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/v1/config/model') && method === 'GET') {
        return new Response(JSON.stringify(modelState), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/v1/config/model') && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        postedModels.push(body);
        modelState = {
          ...modelState,
          active_provider: String(body.provider),
          active_model: String(body.model),
          configured_providers: ['anthropic', String(body.provider)],
        };
        return new Response(JSON.stringify(modelState), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/v1/config/models')) {
        return new Response(
          JSON.stringify({
            provider: 'openrouter',
            models: [
              {
                id: 'openai/gpt-5',
                name: 'GPT-5 via OpenRouter',
                context_tokens: 128000,
                input_per_mtok: 2.5,
                output_per_mtok: 10,
                cost_unit: 'usd_per_million_tokens',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/v1/skills')) {
        return new Response(JSON.stringify({ skills: [], diagnostics: [], roots: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/v1/mcp-servers')) {
        return new Response(JSON.stringify({ scope: 'user', servers: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchMock);

    const user = userEvent.setup();
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter initialEntries={['/providers']}>
          <ProvidersView />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const panel = await screen.findByRole('region', { name: 'AI Providers & Models' });
    expect(await within(panel).findByRole('option', { name: /Antigravity CLI/ })).toBeInTheDocument();

    const search = within(panel).getByLabelText('Search AI providers and CLI harnesses');
    await user.type(search, 'openrouter');
    const orOption = within(panel).getByRole('option', { name: /OpenRouter/ });
    await user.click(orOption);

    await user.type(within(panel).getByLabelText('API Key'), 'sk-or-test');
    await user.click(within(panel).getByRole('button', { name: 'Fetch models' }));
    const discoveredSelect = await within(panel).findByLabelText('Discovered models');
    await user.selectOptions(discoveredSelect, 'openai/gpt-5');
    await user.click(within(panel).getByRole('button', { name: 'Connect & Activate' }));

    await waitFor(() =>
      expect(postedModels).toContainEqual(
        expect.objectContaining({
          provider: 'openrouter',
          model: 'openai/gpt-5',
          api_key: 'sk-or-test',
        }),
      ),
    );
  });

  it('shows live CLI quota percentages and No live quota signal when unavailable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/v1/config/execution-policy')) {
          return new Response(
            JSON.stringify({
              allow_auto_edit: false,
              allow_autonomous: false,
              default_policy: 'ask',
              effective_allow_auto_edit: false,
              effective_allow_autonomous: false,
              env_allow_auto_edit: false,
              env_allow_autonomous: false,
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/v1/providers/cli')) {
          return new Response(
            JSON.stringify([
              {
                id: 'claude',
                name: 'Claude CLI',
                exec: 'claude',
                protocol: 'stream-json',
                installed: true,
                version: '2.0',
                auth_probe_present: true,
                auth_state: 'verified',
                permission_modes: ['ask'],
                session_resume_verified: true,
                usage_reporting: 'tokens',
              },
              {
                id: 'codex',
                name: 'Codex CLI',
                exec: 'codex',
                protocol: 'jsonl',
                installed: true,
                version: '1.0',
                auth_probe_present: true,
                auth_state: 'verified',
                permission_modes: ['ask'],
                session_resume_verified: true,
                usage_reporting: 'tokens',
              },
            ]),
            { status: 200 },
          );
        }
        if (url.endsWith('/v1/providers/cli/quotas')) {
          return new Response(
            JSON.stringify({
              ok: true,
              quotas: [
                { provider_id: 'claude', status: 'live', window_5h_pct: 33, window_weekly_pct: 50 },
                { provider_id: 'codex', status: 'unavailable' },
              ],
            }),
            { status: 200 },
          );
        }
        if (url.includes('/v1/skills')) {
          return new Response(JSON.stringify({ skills: [], diagnostics: [], roots: [] }), { status: 200 });
        }
        if (url.includes('/v1/mcp-servers')) {
          return new Response(JSON.stringify({ scope: 'user', servers: [] }), { status: 200 });
        }
        return new Response('{}', { status: 200 });
      }),
    );

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter initialEntries={['/providers']}>
          <ProvidersView />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('5h: 33%, Weekly: 50%')).toBeInTheDocument();
    expect(await screen.findByText('No live quota signal')).toBeInTheDocument();
  });

  it('renders cleanly when cli providers, skills, mcp, and model endpoints return null or partial payloads', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/v1/providers/cli')) {
          return new Response(
            JSON.stringify([{ id: 'claude-code', name: 'Claude Code', installed: true, auth_state: 'verified' }]),
            { status: 200 },
          );
        }
        if (url.includes('/v1/skills') || url.includes('/v1/mcp-servers') || url.endsWith('/v1/config/models')) {
          return new Response('null', { status: 200 });
        }
        if (url.endsWith('/v1/config/model')) {
          return new Response(
            JSON.stringify({
              active_provider: 'openai',
              providers: [
                {
                  id: 'openai',
                  name: 'OpenAI',
                  description: 'OpenAI API',
                  protocol: 'openai',
                  base_url: 'https://api.openai.com/v1',
                  environment_key: 'OPENAI_API_KEY',
                  requires_api_key: true,
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response('null', { status: 200 });
      }),
    );

    const user = userEvent.setup();
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter initialEntries={['/providers']}>
          <ProvidersView />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByRole('heading', { level: 3, name: 'Claude Code' })).toBeInTheDocument();
    expect(await screen.findByText('No skills discovered for this workspace.')).toBeInTheDocument();
    expect(await screen.findByText('No MCP servers were discovered.')).toBeInTheDocument();

    const catalogPanel = await screen.findByRole('region', { name: 'AI Providers & Models' });
    await user.click(within(catalogPanel).getByRole('button', { name: 'Fetch models' }));
    expect(await within(catalogPanel).findByText(/No models returned by endpoint/i)).toBeInTheDocument();
  });

  it('renders cleanly when /v1/providers/cli/quotas or /v1/config/model providers contain null entries', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/v1/providers/cli')) {
          return new Response(
            JSON.stringify([{ id: 'claude-code', name: 'Claude Code', installed: true, auth_state: 'verified' }]),
            { status: 200 },
          );
        }
        if (url.endsWith('/v1/providers/cli/quotas')) {
          return new Response(JSON.stringify([null]), { status: 200 });
        }
        if (url.endsWith('/v1/config/model')) {
          return new Response(JSON.stringify({ providers: [null] }), { status: 200 });
        }
        return new Response('{}', { status: 200 });
      }),
    );

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter initialEntries={['/providers']}>
          <ProvidersView />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const headings = await screen.findAllByRole('heading', { level: 3, name: 'Claude Code' });
    expect(headings.length).toBeGreaterThanOrEqual(1);
  });
});

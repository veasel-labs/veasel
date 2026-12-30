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
        <MemoryRouter initialEntries={['/providers?panel=all']}>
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
        <MemoryRouter initialEntries={['/providers?panel=all']}>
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
        <MemoryRouter initialEntries={['/providers?panel=all']}>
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
        <MemoryRouter initialEntries={['/providers?panel=all']}>
          <ProvidersView />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const headings = await screen.findAllByRole('heading', { level: 3, name: 'Claude Code' });
    expect(headings.length).toBeGreaterThanOrEqual(1);
  });
});

describe('ProvidersView M3 parity: Triage, MCP Manager, Skills Import, Token Rotation & Presets', () => {
  it('opens System Triage via ?panel=triage and handles 403 cleanly in non-admin self-hosted mode', async () => {
    let return403 = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/v1/triage')) {
          if (return403) {
            return new Response(JSON.stringify({ error: 'owner or admin role required to run system triage' }), {
              status: 403,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return new Response(
            JSON.stringify({
              ok: true,
              version: '0.160.0',
              os: 'linux',
              checked_at: '2026-12-22T00:00:00Z',
              sandbox: {
                platform: 'linux',
                default_provider: 'os',
                selected_provider: 'os',
                os_native_available: true,
                os_native_provider: 'bubblewrap',
                os_native_executable: '/usr/bin/bwrap',
                shell_sandbox_mode: 'os',
                mcp_sandbox_mode: 'auto',
                shell_network_policy: 'deny',
                fail_closed: true,
                container_providers: ['docker'],
                status: 'ok',
                detail: 'Bubblewrap sandbox ready.',
              },
              harnesses: {
                total_registered: 2,
                verified_count: 1,
                experimental_count: 0,
                blocked_count: 0,
                installed_count: 1,
                ready_count: 1,
                probes_skipped: false,
                api_keys_configured: { ANTHROPIC_API_KEY: true },
                harnesses: [],
              },
              sqlite: {
                db_path: '/tmp/veasel.db',
                exists: true,
                db_bytes: 65536,
                wal_bytes: 4096,
                shm_bytes: 32768,
                journal_mode: 'wal',
                integrity_ok: true,
                schema_version: 57,
                expected_schema: 57,
                sessions_count: 4,
                status: 'ok',
                detail: 'WAL healthy',
              },
              self_hosted: {
                self_hosted_enabled: false,
                data_dir: '/tmp',
                data_dir_exists: true,
                api_token_configured: true,
                api_token_file_private: true,
                master_key_configured: false,
                allow_hosts_configured: false,
                allow_origins_configured: false,
                magic_code_enabled: false,
                smtp_configured: false,
                oidc_configured: false,
                trusted_proxies_configured: false,
                web_dir_ready: true,
                issues: [],
              },
              audiences: [
                {
                  id: 'individual',
                  label: 'Individual Workstation',
                  ready: true,
                  status: 'ready',
                  summary: 'Bubblewrap + SQLite WAL ready.',
                  next_steps: [],
                },
              ],
              redaction_guard: 'secrets-redacted',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('{}', { status: 200 });
      }),
    );

    const { unmount } = render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter initialEntries={['/providers?panel=triage']}>
          <ProvidersView />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const panel = await screen.findByTestId('system-triage-panel');
    expect(await within(panel).findByText('Bubblewrap sandbox ready.')).toBeInTheDocument();
    expect(within(panel).getByText('Individual Workstation')).toBeInTheDocument();
    expect(within(panel).getByText('57 / 57')).toBeInTheDocument();
    unmount();

    return403 = true;
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter initialEntries={['/providers?panel=triage']}>
          <ProvidersView />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText(/System triage is restricted in self-hosted mode/i)).toBeInTheDocument();
  });

  it('supports full MCP server add/remove, credentials CRUD, OAuth PKCE, registry parse, and skills URL import/refresh', async () => {
    const calls: Array<{ method: string; url: string; body?: string }> = [];
    const servers = [
      {
        name: 'existing-mcp',
        scope: 'user',
        enabled: true,
        transport: 'stdio',
        command: 'npx',
      },
    ];
    const credentials = [{ name: 'github-cred', header_names: ['Authorization'], oauth_refresh: true }];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        calls.push({ method, url, body: init?.body ? String(init.body) : undefined });

        if (url.includes('/v1/mcp-servers') && method === 'GET') {
          return new Response(JSON.stringify({ scope: 'user', servers: [...servers] }), { status: 200 });
        }
        if (url.endsWith('/v1/mcp-servers') && method === 'POST') {
          const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          servers.push({
            name: String(body.name),
            scope: 'user',
            enabled: true,
            transport: String(body.transport),
            command: String(body.command ?? ''),
          });
          return new Response(
            JSON.stringify({ name: body.name, scope: 'user', enabled: true, transport: body.transport }),
            {
              status: 200,
            },
          );
        }
        if (url.includes('/v1/mcp-servers/') && method === 'DELETE') {
          return new Response(JSON.stringify({ removed: 'existing-mcp' }), { status: 200 });
        }
        if (url.endsWith('/v1/mcp-credentials') && method === 'GET') {
          return new Response(JSON.stringify({ credentials: [...credentials] }), { status: 200 });
        }
        if (url.endsWith('/v1/mcp-credentials') && method === 'POST') {
          const body = JSON.parse(String(init?.body ?? '{}')) as { name: string };
          return new Response(JSON.stringify({ name: body.name, header_names: ['Authorization'] }), { status: 200 });
        }
        if (url.endsWith('/v1/mcp-oauth/authorize')) {
          return new Response(
            JSON.stringify({
              credential: 'oauth-cred',
              state: 'st_123',
              authorize_url: 'https://auth.example.com/authorize?state=st_123',
              redirect_uri: 'http://127.0.0.1:4097/oauth/callback',
              code_challenge_method: 'S256',
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/v1/mcp-oauth/complete')) {
          return new Response(
            JSON.stringify({ name: 'oauth-cred', header_names: ['Authorization'], oauth_refresh: true }),
            {
              status: 200,
            },
          );
        }
        if (url.endsWith('/v1/mcp-oauth/refresh') && method === 'POST') {
          return new Response(
            JSON.stringify({ name: 'github-cred', header_names: ['Authorization'], oauth_refresh: true }),
            {
              status: 200,
            },
          );
        }
        if (url.endsWith('/v1/skills/import-url')) {
          return new Response(
            JSON.stringify({
              ok: true,
              skill: {
                id: 'sk-url-1',
                schema_version: 1,
                source_url: 'https://github.com/org/skills',
                ref: 'main',
                resolved_sha: 'abcdef123456',
                skill_name: 'remote-lint',
                description: 'Lint rules',
                content_sha256: 'deadbeef00112233',
                permissions: { shell: false, network: false },
                script_execution: 'denied',
                local_path: '/tmp/skills/remote-lint',
                provenance: {
                  imported_at: '2026-12-22T00:00:00Z',
                  review_status: 'unreviewed',
                  unreviewed_accepted: true,
                },
              },
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/v1/skills/sk-url-1/refresh')) {
          return new Response(
            JSON.stringify({
              ok: true,
              skill: {
                id: 'sk-url-1',
                schema_version: 1,
                source_url: 'https://github.com/org/skills',
                ref: 'main',
                resolved_sha: 'fedcba654321',
                skill_name: 'remote-lint',
                description: 'Lint rules',
                content_sha256: 'deadbeef00112233',
                permissions: { shell: false, network: false },
                script_execution: 'denied',
                local_path: '/tmp/skills/remote-lint',
                provenance: {
                  imported_at: '2026-12-22T00:00:00Z',
                  review_status: 'unreviewed',
                  unreviewed_accepted: true,
                },
              },
            }),
            { status: 200 },
          );
        }
        if (url.includes('/v1/skills')) {
          return new Response(JSON.stringify({ skills: [], diagnostics: [], roots: [] }), { status: 200 });
        }
        return new Response('{}', { status: 200 });
      }),
    );

    const user = userEvent.setup();
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter initialEntries={['/providers?panel=all']}>
          <ProvidersView />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // Add stdio MCP server (via Dialog modal)
    await user.click(await screen.findByRole('button', { name: 'Add MCP server' }));
    await user.type(screen.getByLabelText('Server name'), 'new-stdio');
    await user.type(screen.getByLabelText('Command'), 'npx');
    await user.click(screen.getByRole('button', { name: 'Add / Save MCP Server' }));
    await waitFor(() => {
      expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/v1/mcp-servers'))).toBe(true);
    });

    // OAuth PKCE & Credentials (via Dialog modal)
    await user.click(await screen.findByRole('button', { name: /Credentials & OAuth/i }));
    await user.click(await screen.findByRole('button', { name: 'Refresh OAuth' }));
    await waitFor(() => {
      expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/v1/mcp-oauth/refresh'))).toBe(true);
    });

    await user.type(screen.getByLabelText('OAuth credential name'), 'oauth-cred');
    await user.type(screen.getByLabelText('Authorization endpoint'), 'https://auth.example.com/authorize');
    await user.type(screen.getByLabelText('Token endpoint'), 'https://auth.example.com/token');
    await user.type(screen.getByLabelText('Client ID'), 'cid_1');
    await user.click(screen.getByRole('button', { name: 'Start OAuth PKCE' }));
    expect(await screen.findByText(/Authorize URL \(S256\)/i)).toBeInTheDocument();

    await user.type(screen.getByLabelText('Authorization code'), 'code_xyz');
    await user.click(screen.getByRole('button', { name: 'Complete OAuth PKCE' }));
    await waitFor(() => {
      expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/v1/mcp-oauth/complete'))).toBe(true);
    });
    await user.click(screen.getByRole('button', { name: 'Close' }));

    // Skills URL Import & Refresh (via Dialog modal)
    await user.click(screen.getByRole('button', { name: 'Import Skill from Git URL' }));
    const importBtn = screen.getByRole('button', { name: 'Import Skill' });
    expect(importBtn).toBeDisabled();
    await user.type(screen.getByLabelText('Git source URL'), 'https://github.com/org/skills');
    await user.click(screen.getByRole('checkbox', { name: /Accept unreviewed remote skill/i }));
    expect(importBtn).toBeEnabled();
    await user.click(importBtn);
    expect(await screen.findByText('remote-lint')).toBeInTheDocument();
    expect(screen.getByText('script_execution: denied')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Refresh Skill' }));
    await waitFor(() => {
      expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/v1/skills/sk-url-1/refresh'))).toBe(true);
    });
  });

  it('rotates API auth token and manages Agent Presets CRUD', async () => {
    const calls: Array<{ method: string; url: string }> = [];
    const presets = [
      {
        id: 'reviewer',
        name: 'Reviewer',
        role: 'reviewer',
        goal: 'Review PRs',
        system_prompt: '',
        harness: 'veasel',
        preferred_provider: 'anthropic',
        preferred_model: 'claude-sonnet-4-5',
        cli_flags: [],
        skills: [],
        mcp_servers: [],
        execution_policy: 'ask',
        avatar_sprite: '',
        avatar_accent: '',
        archived: false,
        updated_at: 1,
      },
    ];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        calls.push({ method, url });
        if (url.endsWith('/v1/auth/rotate') && method === 'POST') {
          return new Response(JSON.stringify({ rotated: true }), { status: 200 });
        }
        if (url.endsWith('/v1/presets') && method === 'GET') {
          return new Response(JSON.stringify({ ok: true, presets: [...presets] }), { status: 200 });
        }
        if (url.endsWith('/v1/presets/seed-defaults') && method === 'POST') {
          return new Response(JSON.stringify({ ok: true, seeded: 4, presets: [...presets] }), { status: 200 });
        }
        if (url.endsWith('/v1/presets') && method === 'POST') {
          const body = JSON.parse(String(init?.body ?? '{}')) as { name: string; role: string };
          const created = { ...presets[0]!, id: 'security-auditor', name: body.name, role: body.role };
          presets.push(created);
          return new Response(JSON.stringify({ ok: true, preset: created }), { status: 200 });
        }
        return new Response('{}', { status: 200 });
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

    const tokenCard = await screen.findByTestId('auth-token-rotation-card');
    await user.click(within(tokenCard).getByRole('button', { name: 'Rotate API Token' }));
    const confirmDialog = await screen.findByRole('dialog', { name: 'Rotate active Veasel API token?' });
    await user.click(within(confirmDialog).getByRole('button', { name: 'Rotate API Token' }));
    expect(await screen.findByText(/API token rotated in \$VEASEL_DATA_DIR\/api-token/i)).toBeInTheDocument();

    expect(screen.queryByRole('region', { name: 'Agent Presets' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Agent Presets' }));
    const presetsPanel = await screen.findByRole('region', { name: 'Agent Presets' });
    expect(await within(presetsPanel).findByText('Reviewer')).toBeInTheDocument();
    await user.click(within(presetsPanel).getByRole('button', { name: 'Seed Defaults' }));
    await waitFor(() => {
      expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/v1/presets/seed-defaults'))).toBe(true);
    });

    await user.click(within(presetsPanel).getByRole('button', { name: 'New Preset' }));
    const presetDialog = screen.getByRole('dialog', { name: 'New Agent Preset' });
    await user.type(within(presetDialog).getByLabelText('New preset name'), 'Security Auditor');
    const harnessSelect = within(presetDialog).getByLabelText('Harness');
    expect(harnessSelect.tagName).toBe('SELECT');
    await user.selectOptions(harnessSelect, 'codex');
    const providerSelect = within(presetDialog).getByLabelText('Preferred provider (optional)');
    expect(providerSelect.tagName).toBe('SELECT');
    const modelSelect = within(presetDialog).getByLabelText('Preferred model (optional)');
    expect(modelSelect.tagName).toBe('SELECT');
    await user.selectOptions(modelSelect, 'gpt-5.3-codex');
    const effortSelect = within(presetDialog).getByLabelText('Reasoning effort');
    expect(effortSelect.tagName).toBe('SELECT');
    await user.selectOptions(effortSelect, 'xhigh');
    await user.click(within(presetDialog).getByRole('button', { name: 'Create Preset' }));
    await waitFor(() => {
      expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/v1/presets'))).toBe(true);
    });
  });

  it('persists default reasoning_effort in ModelCatalogPanel and provides model select for CLI harnesses', async () => {
    const postedModels: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.endsWith('/v1/providers/cli')) {
          return new Response(
            JSON.stringify([
              {
                id: 'codex',
                name: 'OpenAI Codex',
                exec: 'codex',
                protocol: 'app-server',
                installed: true,
                version: '0.180.0',
                auth_probe_present: true,
                auth_state: 'verified',
                permission_modes: ['ask'],
                session_resume_verified: true,
                usage_reporting: 'adapter-reported',
                launchable: true,
                supported_efforts: ['minimal', 'low', 'medium', 'high', 'xhigh'],
              },
            ]),
            { status: 200 },
          );
        }
        if (url.endsWith('/v1/config/model') && method === 'GET') {
          return new Response(
            JSON.stringify({
              active_provider: 'codex',
              active_model: 'gpt-5.3-codex',
              secret_store: 'keychain',
              configured_providers: ['codex'],
              model_ready: true,
              profiles: {
                codex: {
                  model: 'gpt-5.3-codex',
                  base_url: '',
                  api_key_saved: false,
                  max_output_tokens: 0,
                  reasoning_effort: 'high',
                },
              },
              providers: [],
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/v1/config/model') && method === 'POST') {
          const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          postedModels.push(body);
          return new Response(
            JSON.stringify({
              active_provider: 'codex',
              active_model: String(body.model ?? 'default'),
              secret_store: 'keychain',
              configured_providers: ['codex'],
              model_ready: true,
              profiles: {
                codex: {
                  model: String(body.model ?? 'default'),
                  base_url: '',
                  api_key_saved: false,
                  max_output_tokens: 0,
                  reasoning_effort: String(body.reasoning_effort ?? ''),
                },
              },
              providers: [],
            }),
            { status: 200 },
          );
        }
        return new Response('{}', { status: 200 });
      }),
    );

    const user = userEvent.setup();
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter initialEntries={['/providers?panel=all']}>
          <ProvidersView />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const panel = await screen.findByRole('region', { name: 'AI Providers & Models' });
    const modelSelect = await within(panel).findByLabelText('Discovered models');
    expect(modelSelect.tagName).toBe('SELECT');
    await user.selectOptions(modelSelect, 'gpt-5.2-codex');

    const effortSelect = within(panel).getByLabelText('Default reasoning effort');
    expect(effortSelect).toHaveValue('high');
    await user.selectOptions(effortSelect, 'xhigh');
    await user.click(within(panel).getByRole('button', { name: 'Connect & Activate' }));

    await waitFor(() =>
      expect(postedModels).toContainEqual(
        expect.objectContaining({
          provider: 'codex',
          model: 'gpt-5.2-codex',
          reasoning_effort: 'xhigh',
        }),
      ),
    );
  });
});

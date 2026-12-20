import { resolveVeaselBackendUrl } from './veasel-focus';
import type {
  ModelCatalogEntry,
  ModelCatalogInput,
  ModelCatalogView,
  ModelProviderPreset,
  ModelSettingsCliStatus,
  ModelSettingsInput,
  ModelSettingsView,
  PersonHarnessId,
} from '../lib/api/contracts';

export type {
  ModelCatalogEntry,
  ModelCatalogInput,
  ModelCatalogView,
  ModelProfileState,
  ModelProviderPreset,
  ModelSettingsCliStatus,
  ModelSettingsInput,
  ModelSettingsView,
} from '../lib/api/contracts';

export interface CliProviderStatus {
  id: string;
  name: string;
  exec: string;
  protocol: string;
  installed: boolean;
  version: string;
  auth_probe_present: boolean;
  auth_state: 'verified' | 'signed-out' | 'probe-present' | 'probe-missing' | 'unknown';
  auth_method: string;
  account_mode: string;
  auth_error: string;
  permission_modes: string[];
  session_resume_verified: boolean;
  usage_reporting: string;
  status?: 'verified' | 'experimental' | 'blocked' | string;
  launchable?: boolean;
  launch_reason?: string;
}

export interface DiscoveredSkill {
  key: string;
  name: string;
  description: string;
  source: string;
  scope: string;
  root: string;
  allowed_tools_declared: boolean;
  allowed_tools: string[];
}

export interface SkillRoot {
  path: string;
  source: string;
  scope: string;
  label: string;
}

export interface SkillCatalog {
  skills: DiscoveredSkill[];
  diagnostics: Array<{ code?: string; message?: string; severity?: string }>;
  roots: SkillRoot[];
}

export interface ConfiguredMcpServer {
  name: string;
  scope: 'user' | 'project' | 'project-import';
  config_file?: string;
  enabled: boolean;
  transport: 'stdio' | 'streamable-http';
  command?: string;
  args?: string[];
  cwd?: string;
  env_keys?: string[];
  url_origin?: string;
  header_names?: string[];
  credential?: string;
}

export interface McpCatalog {
  scope: 'user' | 'mixed';
  path?: string;
  project_path?: string;
  import_paths?: string[];
  servers: ConfiguredMcpServer[];
}

export type DefaultExecutionPolicy = 'ask' | 'auto-edit' | 'sandbox-auto';

export interface ExecutionPolicySettingsView {
  allow_auto_edit: boolean;
  allow_autonomous: boolean;
  default_policy: DefaultExecutionPolicy;
  effective_allow_auto_edit: boolean;
  effective_allow_autonomous: boolean;
  env_allow_auto_edit: boolean;
  env_allow_autonomous: boolean;
}

export interface ExecutionPolicySettingsInput {
  allow_auto_edit?: boolean;
  allow_autonomous?: boolean;
  default_policy?: DefaultExecutionPolicy;
}

export async function getExecutionPolicy(options?: {
  baseUrl?: string | null;
  fetcher?: typeof fetch;
}): Promise<ExecutionPolicySettingsView> {
  const fetcher = options?.fetcher ?? fetch;
  const base = options?.baseUrl ?? (await resolveVeaselBackendUrl());
  if (!base) throw new Error('Veasel backend is not connected.');
  const response = await fetcher(`${base.replace(/\/$/, '')}/v1/config/execution-policy`, {
    headers: { Accept: 'application/json' },
  });
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  if (!response.ok) {
    const detail = typeof body?.error === 'string' ? body.error : `HTTP ${response.status}`;
    throw new Error(`Veasel API request failed: ${detail}`);
  }
  return body as ExecutionPolicySettingsView;
}

export async function updateExecutionPolicy(
  input: ExecutionPolicySettingsInput,
  options?: { baseUrl?: string | null; fetcher?: typeof fetch },
): Promise<ExecutionPolicySettingsView> {
  const fetcher = options?.fetcher ?? fetch;
  const base = options?.baseUrl ?? (await resolveVeaselBackendUrl());
  if (!base) throw new Error('Veasel backend is not connected.');
  const response = await fetcher(`${base.replace(/\/$/, '')}/v1/config/execution-policy`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  if (!response.ok) {
    const detail = typeof body?.error === 'string' ? body.error : `HTTP ${response.status}`;
    throw new Error(`Execution policy was not updated: ${detail}`);
  }
  return body as ExecutionPolicySettingsView;
}

export type ShellSandboxNetwork = 'deny' | 'allow';
export type SandboxProviderChoice = 'os' | 'docker' | 'podman' | 'apple-container';
export type McpStdioSandboxChoice = 'auto' | 'off';
export type ExthostRuntimeChoice = 'auto' | 'bun' | 'node' | 'disabled';

export type RuntimeSettingKey =
  | 'shell_sandbox_network'
  | 'sandbox_provider'
  | 'mcp_stdio_sandbox'
  | 'architect_model'
  | 'editor_model'
  | 'prompt_caching'
  | 'session_compaction_summarizer'
  | 'parent_token_budget'
  | 'child_token_budget'
  | 'parent_cost_budget_usd'
  | 'child_cost_budget_usd'
  | 'allow_unpriced_models'
  | 'mcp_lazy_discovery'
  | 'mcp_lazy_threshold'
  | 'exthost_runtime'
  | 'include_legacy_user_skill_roots'
  | 'legacy_skill_sources';

export interface RuntimeSettingsView {
  shell_sandbox_network: ShellSandboxNetwork;
  sandbox_provider: SandboxProviderChoice;
  mcp_stdio_sandbox: McpStdioSandboxChoice;
  architect_model: string;
  editor_model: string;
  prompt_caching: boolean;
  session_compaction_summarizer: boolean;
  parent_token_budget: number;
  child_token_budget: number;
  parent_cost_budget_usd: number;
  child_cost_budget_usd: number;
  allow_unpriced_models: boolean;
  mcp_lazy_discovery: boolean;
  mcp_lazy_threshold: number;
  exthost_runtime: ExthostRuntimeChoice;
  include_legacy_user_skill_roots?: boolean;
  legacy_skill_sources?: string[];
  effective_shell_sandbox_network: ShellSandboxNetwork;
  effective_sandbox_provider: SandboxProviderChoice;
  effective_mcp_stdio_sandbox: McpStdioSandboxChoice;
  effective_architect_model: string;
  effective_editor_model: string;
  effective_prompt_caching: boolean;
  effective_session_compaction_summarizer: boolean;
  effective_parent_token_budget: number;
  effective_child_token_budget: number;
  effective_parent_cost_budget_usd: number;
  effective_child_cost_budget_usd: number;
  effective_allow_unpriced_models: boolean;
  effective_mcp_lazy_discovery: boolean;
  effective_mcp_lazy_threshold: number;
  effective_exthost_runtime: ExthostRuntimeChoice;
  effective_include_legacy_user_skill_roots?: boolean;
  effective_legacy_skill_sources?: string[];
  env_overrides: string[];
}

export interface RuntimeSettingsInput {
  shell_sandbox_network?: ShellSandboxNetwork;
  sandbox_provider?: SandboxProviderChoice;
  mcp_stdio_sandbox?: McpStdioSandboxChoice;
  architect_model?: string;
  editor_model?: string;
  prompt_caching?: boolean;
  session_compaction_summarizer?: boolean;
  parent_token_budget?: number;
  child_token_budget?: number;
  parent_cost_budget_usd?: number;
  child_cost_budget_usd?: number;
  allow_unpriced_models?: boolean;
  mcp_lazy_discovery?: boolean;
  mcp_lazy_threshold?: number;
  exthost_runtime?: ExthostRuntimeChoice;
  include_legacy_user_skill_roots?: boolean;
  legacy_skill_sources?: string[];
}

export async function getRuntimeSettings(options?: {
  baseUrl?: string | null;
  fetcher?: typeof fetch;
}): Promise<RuntimeSettingsView> {
  const fetcher = options?.fetcher ?? fetch;
  const base = options?.baseUrl ?? (await resolveVeaselBackendUrl());
  if (!base) throw new Error('Veasel backend is not connected.');
  const response = await fetcher(`${base.replace(/\/$/, '')}/v1/config/runtime`, {
    headers: { Accept: 'application/json' },
  });
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  if (!response.ok) {
    const detail = typeof body?.error === 'string' ? body.error : `HTTP ${response.status}`;
    throw new Error(`Veasel API request failed: ${detail}`);
  }
  return body as RuntimeSettingsView;
}

export async function updateRuntimeSettings(
  input: RuntimeSettingKey extends never ? never : RuntimeSettingsInput,
  options?: { baseUrl?: string | null; fetcher?: typeof fetch },
): Promise<RuntimeSettingsView> {
  const fetcher = options?.fetcher ?? fetch;
  const base = options?.baseUrl ?? (await resolveVeaselBackendUrl());
  if (!base) throw new Error('Veasel backend is not connected.');
  const response = await fetcher(`${base.replace(/\/$/, '')}/v1/config/runtime`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  if (!response.ok) {
    const detail = typeof body?.error === 'string' ? body.error : `HTTP ${response.status}`;
    throw new Error(`Runtime settings were not updated: ${detail}`);
  }
  return body as RuntimeSettingsView;
}

export async function veaselGet<T>(path: string, fetcher: typeof fetch = fetch): Promise<T> {
  const base = await resolveVeaselBackendUrl();
  if (!base) throw new Error('Veasel backend is not connected.');
  const response = await fetcher(`${base.replace(/\/$/, '')}${path}`, {
    headers: { Accept: 'application/json' },
  });
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  if (!response.ok) {
    const detail = typeof body?.error === 'string' ? body.error : `HTTP ${response.status}`;
    throw new Error(`Veasel API request failed: ${detail}`);
  }
  return body as T;
}

export async function setMcpServerEnabled(
  server: ConfiguredMcpServer,
  workspace: string,
  enabled: boolean,
  fetcher: typeof fetch = fetch,
): Promise<ConfiguredMcpServer> {
  if (server.scope === 'project-import') throw new Error('Imported MCP configuration is read-only.');
  if (server.scope === 'project' && !workspace)
    throw new Error('Select a workspace before changing project MCP settings.');
  const query = new URLSearchParams({ scope: server.scope });
  if (server.scope === 'project') query.set('directory', workspace);
  const base = await resolveVeaselBackendUrl();
  if (!base) throw new Error('Veasel backend is not connected.');
  const response = await fetcher(
    `${base.replace(/\/$/, '')}/v1/mcp-servers/${encodeURIComponent(server.name)}?${query.toString()}`,
    {
      method: 'PATCH',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled }),
    },
  );
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  if (!response.ok) {
    const detail = body && typeof body.error === 'string' ? body.error : `HTTP ${response.status}`;
    throw new Error(`MCP setting was not changed: ${detail}`);
  }
  return body as ConfiguredMcpServer;
}

export function authStatusLabel(state: CliProviderStatus['auth_state']): string {
  switch (state) {
    case 'verified':
      return 'Sign-in verified';
    case 'signed-out':
      return 'Signed out';
    case 'probe-present':
      return 'Probe available; sign-in not verified';
    case 'probe-missing':
      return 'No native sign-in probe';
    default:
      return 'Sign-in unknown';
  }
}

export function providerAuthTone(state: CliProviderStatus['auth_state']): 'ok' | 'warn' | 'err' | 'idle' {
  if (state === 'verified') return 'ok';
  if (state === 'signed-out') return 'warn';
  if (state === 'probe-present') return 'warn';
  if (state === 'probe-missing') return 'idle';
  return 'idle';
}

export function skillsPath(path: string): string {
  const query = new URLSearchParams();
  if (path) query.set('directory', path);
  return `/v1/skills${query.size > 0 ? `?${query.toString()}` : ''}`;
}

export function mcpPath(path: string): string {
  const query = new URLSearchParams();
  if (path) query.set('directory', path);
  return `/v1/mcp-servers${query.size > 0 ? `?${query.toString()}` : ''}`;
}

// --- 1:1 TUI /connect & Person Harness Catalog Parity ---

export interface PersonHarnessMeta {
  id: PersonHarnessId;
  name: string;
  binary: string;
  protocol: string;
  description: string;
  experimental?: boolean;
}

export const PERSON_HARNESS_CATALOG: readonly PersonHarnessMeta[] = [
  {
    id: 'veasel',
    name: 'Veasel Built-in Runtime',
    binary: 'veasel',
    protocol: 'http',
    description: 'Built-in V agent loop with 200+ HTTP AI providers',
  },
  {
    id: 'claude-code',
    name: 'Claude Code',
    binary: 'claude',
    protocol: 'stream-json',
    description: 'Claude Code CLI (claude · stream-json)',
  },
  {
    id: 'codex',
    name: 'OpenAI Codex',
    binary: 'codex',
    protocol: 'app-server',
    description: 'OpenAI Codex CLI (codex · app-server)',
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    binary: 'opencode',
    protocol: 'acp',
    description: 'OpenCode CLI (opencode acp)',
  },
  {
    id: 'agy',
    name: 'Antigravity CLI (agy)',
    binary: 'agy',
    protocol: 'acp',
    description: 'Antigravity CLI (agy acp · agy login)',
  },
  {
    id: 'copilot-cli',
    name: 'GitHub Copilot CLI',
    binary: 'copilot',
    protocol: 'acp',
    description: 'GitHub Copilot CLI (copilot --acp)',
  },
  {
    id: 'cursor-agent',
    name: 'Cursor Agent',
    binary: 'cursor-agent',
    protocol: 'cursor-stream-json',
    description: 'Cursor Agent CLI (cursor-agent · cursor-stream-json)',
  },
  {
    id: 'muse',
    name: 'Muse Code',
    binary: 'muse',
    protocol: 'acp',
    description: 'Muse Code CLI (muse acp)',
  },
  {
    id: 'pi',
    name: 'Pi',
    binary: 'pi',
    protocol: 'pi-json',
    description: 'Pi CLI (pi --mode json)',
    experimental: true,
  },
  {
    id: 'goose',
    name: 'Goose',
    binary: 'goose',
    protocol: 'goose-headless',
    description: 'Goose CLI (goose run)',
    experimental: true,
  },
  {
    id: 'aider',
    name: 'Aider',
    binary: 'aider',
    protocol: 'aider-headless',
    description: 'Aider CLI (aider --message)',
    experimental: true,
  },
  {
    id: 'qwen-code',
    name: 'Qwen Code',
    binary: 'qwen',
    protocol: 'qwen-stream-json',
    description: 'Qwen Code CLI (qwen · qwen-stream-json)',
    experimental: true,
  },
  {
    id: 'custom',
    name: 'Custom Harness Command',
    binary: 'custom',
    protocol: 'custom-argv',
    description: 'User-specified custom_command and argv-safe cli_flags',
  },
];

export interface CatalogModelProvider extends ModelProviderPreset {
  cli_status?: ModelSettingsCliStatus;
}

export type ProviderPickerScope = 'all' | 'configured' | 'local' | 'specialized' | 'compatible';

export const PROVIDER_PICKER_SCOPES: readonly ProviderPickerScope[] = [
  'all',
  'configured',
  'local',
  'specialized',
  'compatible',
];

export function providerPickerScopeLabel(scope: ProviderPickerScope): string {
  switch (scope) {
    case 'all':
      return 'All';
    case 'configured':
      return 'Configured';
    case 'local':
      return 'Local';
    case 'specialized':
      return 'Specialized APIs';
    case 'compatible':
      return 'OpenAI-compatible';
  }
}

export function safeModelCatalogText(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').slice(0, 200);
}

export function isReadyLocalCli(
  provider: Pick<ModelSettingsCliStatus, 'id' | 'installed' | 'launchable' | 'auth_state'>,
): boolean {
  const launchable = provider.id === 'cursor-agent' ? provider.launchable === true : provider.launchable !== false;
  return (
    provider.installed && launchable && (provider.auth_state === 'verified' || provider.auth_state === 'probe-present')
  );
}

export function formatLocalCliBadge(provider: ModelSettingsCliStatus): string {
  const launchable = provider.id === 'cursor-agent' ? provider.launchable === true : provider.launchable !== false;
  if (!launchable) return 'CLI · blocked';
  if (provider.auth_state === 'verified') {
    if (provider.account_mode) return `CLI · ${provider.account_mode.toUpperCase()}`;
    if (provider.auth_method === 'chatgpt') return 'CLI · ChatGPT';
    if (provider.auth_method === 'claude.ai') return 'CLI · Claude.ai';
    if (provider.auth_method === 'meta-oauth') return 'CLI · Meta';
    return 'CLI · verified';
  }
  if (provider.auth_state === 'probe-present') return 'CLI · ready';
  if (provider.auth_state === 'signed-out') return 'CLI · signed out';
  return 'CLI · installed';
}

export function cliProviderToModelProvider(provider: ModelSettingsCliStatus): CatalogModelProvider {
  const badge = formatLocalCliBadge(provider);
  const detail = provider.version ? `${safeModelCatalogText(provider.version)} · ${badge}` : badge;
  return {
    id: provider.id,
    name: provider.id === 'opencode' ? `${provider.name} (Local CLI)` : provider.name,
    description: `Installed local CLI harness (${provider.protocol}) · ${detail}`,
    protocol: 'installed-cli',
    base_url: '',
    environment_key: '',
    requires_api_key: false,
    cli_status: provider,
  };
}

export function prioritizeModelProviders(
  providers: readonly CatalogModelProvider[],
  activeProvider: string,
  configuredProviders: ReadonlySet<string>,
): CatalogModelProvider[] {
  return [...providers].sort((left, right) => {
    const priority = (provider: CatalogModelProvider) =>
      provider.id === activeProvider ? 0 : configuredProviders.has(provider.id) ? 1 : 2;
    return priority(left) - priority(right);
  });
}

export function mergeProvidersWithLocalCli(
  providers: readonly CatalogModelProvider[],
  cliProviders: readonly ModelSettingsCliStatus[] | undefined,
  activeProvider = '',
  configuredProviders: readonly string[] = [],
): { providers: CatalogModelProvider[]; configuredProviders: string[] } {
  const installedCli = Array.isArray(cliProviders)
    ? cliProviders.filter((item) => Boolean(item && item.installed))
    : [];
  const configured = new Set(configuredProviders);
  if (installedCli.length === 0) {
    return {
      providers: prioritizeModelProviders(providers, activeProvider, configured),
      configuredProviders: [...configured],
    };
  }
  const installedCliIds = new Set(installedCli.map((item) => item.id));
  for (const cli of installedCli) {
    if (isReadyLocalCli(cli)) configured.add(cli.id);
  }
  const cliEntries = installedCli.map(cliProviderToModelProvider);
  const apiEntries = providers.filter((item) => !installedCliIds.has(item.id));
  return {
    providers: prioritizeModelProviders([...cliEntries, ...apiEntries], activeProvider, configured),
    configuredProviders: [...configured],
  };
}

export function providerConnectionGuidance(provider: CatalogModelProvider): string | undefined {
  if (provider.protocol === 'installed-cli' && provider.cli_status) {
    const cli = provider.cli_status;
    const launchable = cli.id === 'cursor-agent' ? cli.launchable === true : cli.launchable !== false;
    if (!launchable) {
      return safeModelCatalogText(cli.launch_reason || `${cli.name} is discovered locally but not launchable yet.`);
    }
    if (cli.auth_state === 'verified') {
      const via = cli.auth_method ? ` via ${cli.auth_method}` : '';
      const plan =
        cli.account_mode === 'subscription'
          ? ' (active subscription)'
          : cli.account_mode
            ? ` (${cli.account_mode.toUpperCase()} plan)`
            : '';
      return `Local ${cli.name} subscription verified${via}${plan}. Save to use directly; no API key needed.`;
    }
    if (cli.auth_state === 'probe-present') {
      const viaProto =
        cli.id === 'agy'
          ? 'agy acp'
          : cli.id === 'copilot-cli'
            ? 'copilot --acp'
            : cli.id === 'muse'
              ? 'muse acp'
              : cli.exec;
      return `Local ${cli.name} credentials detected. Connect directly via ${viaProto}; no API key needed.`;
    }
    const authHint = cli.id === 'agy' ? 'agy login' : cli.id === 'muse' ? 'muse login' : cli.exec;
    return `Local ${cli.name} CLI detected (${cli.auth_state}). Sign in with \`${authHint}\` if turns fail.`;
  }
  if (provider.id === 'opencode-go') {
    return 'Use a fresh OpenCode Console API key (OPENCODE_API_KEY). Veasel cannot reuse the OpenCode CLI login.';
  }
  return undefined;
}

export function formatModelCatalogContextBadge(model: ModelCatalogEntry): string {
  const tokens = model.context_tokens;
  if (typeof tokens !== 'number' || !Number.isFinite(tokens) || tokens <= 0) return '';
  const label =
    tokens >= 1_000_000
      ? `${Number.isInteger(tokens / 1_000_000) ? tokens / 1_000_000 : (tokens / 1_000_000).toFixed(2).replace(/0$/, '')}M`
      : tokens >= 1_000
        ? `${Math.round(tokens / 1_000)}k`
        : String(Math.round(tokens));
  return `${label} ctx`;
}

export function formatModelCatalogCostBadge(model: ModelCatalogEntry): string {
  if (
    typeof model.input_per_mtok !== 'number' ||
    typeof model.output_per_mtok !== 'number' ||
    !Number.isFinite(model.input_per_mtok) ||
    !Number.isFinite(model.output_per_mtok) ||
    model.input_per_mtok < 0 ||
    model.output_per_mtok < 0
  ) {
    return '';
  }
  const unit = model.cost_unit === 'usd_per_million_tokens' || !model.cost_unit ? '$/MTok' : model.cost_unit;
  const formatRate = (value: number) => {
    if (value >= 100) return String(Math.round(value));
    if (value >= 10) return value.toFixed(1).replace(/\.0$/, '');
    return String(value);
  };
  return `${formatRate(model.input_per_mtok)}/${formatRate(model.output_per_mtok)} ${unit}`;
}

function isLoopbackEndpoint(value: string): boolean {
  try {
    const hostname = new URL(value).hostname.toLocaleLowerCase();
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname === '::1';
  } catch {
    return false;
  }
}

export function filterModelProviders(
  providers: readonly CatalogModelProvider[],
  query: string,
  scope: ProviderPickerScope = 'all',
  configuredProviders: ReadonlySet<string> = new Set(),
  profiles: Record<string, { base_url?: string }> = {},
): CatalogModelProvider[] {
  const needle = query.trim().toLocaleLowerCase();
  const terms = needle ? needle.split(/\s+/).filter(Boolean) : [];
  return providers.filter((provider) => {
    const inScope =
      scope === 'all' ||
      (scope === 'configured' && configuredProviders.has(provider.id)) ||
      (scope === 'local' &&
        (provider.protocol === 'installed-cli' ||
          isLoopbackEndpoint(profiles[provider.id]?.base_url || provider.base_url))) ||
      (scope === 'specialized' && provider.protocol !== 'openai-compatible' && provider.protocol !== 'installed-cli') ||
      (scope === 'compatible' && provider.protocol === 'openai-compatible');
    if (!inScope) return false;
    if (terms.length === 0) return true;
    const haystack =
      `${provider.id} ${provider.name} ${provider.description} ${provider.protocol} ${provider.environment_key}`.toLocaleLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

export async function getModelSettings(options?: {
  baseUrl?: string | null;
  fetcher?: typeof fetch;
}): Promise<ModelSettingsView> {
  const fetcher = options?.fetcher ?? fetch;
  const base = options?.baseUrl ?? (await resolveVeaselBackendUrl());
  if (!base) throw new Error('Veasel backend is not connected.');
  const response = await fetcher(`${base.replace(/\/$/, '')}/v1/config/model`, {
    headers: { Accept: 'application/json' },
  });
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  if (!response.ok) {
    const detail = typeof body?.error === 'string' ? body.error : `HTTP ${response.status}`;
    throw new Error(`Veasel API request failed: ${detail}`);
  }
  return body as ModelSettingsView;
}

export async function updateModelSettings(
  input: ModelSettingsInput,
  options?: { baseUrl?: string | null; fetcher?: typeof fetch },
): Promise<ModelSettingsView> {
  const fetcher = options?.fetcher ?? fetch;
  const base = options?.baseUrl ?? (await resolveVeaselBackendUrl());
  if (!base) throw new Error('Veasel backend is not connected.');
  const response = await fetcher(`${base.replace(/\/$/, '')}/v1/config/model`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  if (!response.ok) {
    const detail = typeof body?.error === 'string' ? body.error : `HTTP ${response.status}`;
    throw new Error(`Model settings were not updated: ${detail}`);
  }
  return body as ModelSettingsView;
}

export async function listProviderModels(
  provider: string,
  options?: { baseUrl?: string | null; fetcher?: typeof fetch },
): Promise<ModelCatalogView> {
  const fetcher = options?.fetcher ?? fetch;
  const base = options?.baseUrl ?? (await resolveVeaselBackendUrl());
  if (!base) throw new Error('Veasel backend is not connected.');
  const response = await fetcher(
    `${base.replace(/\/$/, '')}/v1/config/models?provider=${encodeURIComponent(provider)}`,
    {
      headers: { Accept: 'application/json' },
    },
  );
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  if (!response.ok) {
    const detail = typeof body?.error === 'string' ? body.error : `HTTP ${response.status}`;
    throw new Error(`Model catalog could not be loaded: ${detail}`);
  }
  return body as ModelCatalogView;
}

export async function discoverProviderModels(
  input: ModelCatalogInput,
  options?: { baseUrl?: string | null; fetcher?: typeof fetch },
): Promise<ModelCatalogView> {
  const fetcher = options?.fetcher ?? fetch;
  const base = options?.baseUrl ?? (await resolveVeaselBackendUrl());
  if (!base) throw new Error('Veasel backend is not connected.');
  const response = await fetcher(`${base.replace(/\/$/, '')}/v1/config/models`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  if (!response.ok) {
    const detail = typeof body?.error === 'string' ? body.error : `HTTP ${response.status}`;
    throw new Error(`Model discovery failed: ${detail}`);
  }
  return body as ModelCatalogView;
}

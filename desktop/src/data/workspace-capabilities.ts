import { resolveVeaselBackendUrl } from './veasel-focus';
import type {
  AuthRotationResponse,
  ConfiguredMcpRemoval,
  ConfiguredMcpServerInput,
  ConfiguredMcpServerView,
  ImportedUrlSkillResponse,
  McpCredentialCatalog,
  McpCredentialInput,
  McpCredentialRemoval,
  McpCredentialView,
  McpOAuthAuthorizeInput,
  McpOAuthAuthorizeView,
  McpOAuthCompleteInput,
  McpOAuthRefreshClearResult,
  McpRegistryParseResult,
  McpRegistryValidationResult,
  ModelCatalogEntry,
  ModelCatalogInput,
  ModelCatalogView,
  ModelProviderPreset,
  ModelSettingsCliStatus,
  ModelSettingsInput,
  ModelSettingsView,
  PersonHarnessId,
  PresetInput,
  PresetListResponse,
  PresetResponse,
  PresetSeedResponse,
  SkillUrlImportInput,
  TriageReport,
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
  supported_efforts?: string[];
  default_models?: Array<{ id: string; name?: string; supported_efforts?: string[] }>;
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

function asCapabilityRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function normalizeCliProviders(raw: unknown): CliProviderStatus[] {
  const list = Array.isArray(raw)
    ? raw
    : Array.isArray(asCapabilityRecord(raw)?.providers)
      ? (asCapabilityRecord(raw)!.providers as unknown[])
      : [];
  return list
    .map((item) => asCapabilityRecord(item))
    .filter((rec): rec is Record<string, unknown> => rec !== null)
    .map((rec) => ({
      ...(rec as unknown as CliProviderStatus),
      id: typeof rec.id === 'string' ? rec.id : '',
      name: typeof rec.name === 'string' ? rec.name : '',
      exec: typeof rec.exec === 'string' ? rec.exec : '',
      protocol: typeof rec.protocol === 'string' ? rec.protocol : '',
      installed: Boolean(rec.installed),
      version: typeof rec.version === 'string' ? rec.version : '',
      auth_probe_present: Boolean(rec.auth_probe_present),
      auth_state: (typeof rec.auth_state === 'string' ? rec.auth_state : 'unknown') as CliProviderStatus['auth_state'],
      auth_method: typeof rec.auth_method === 'string' ? rec.auth_method : '',
      account_mode: typeof rec.account_mode === 'string' ? rec.account_mode : '',
      auth_error: typeof rec.auth_error === 'string' ? rec.auth_error : '',
      permission_modes: Array.isArray(rec.permission_modes)
        ? rec.permission_modes.filter((mode): mode is string => typeof mode === 'string')
        : [],
      session_resume_verified: Boolean(rec.session_resume_verified),
      usage_reporting: typeof rec.usage_reporting === 'string' ? rec.usage_reporting : '',
      ...(Array.isArray(rec.supported_efforts)
        ? {
            supported_efforts: rec.supported_efforts.filter((item): item is string => typeof item === 'string'),
          }
        : {}),
      ...(Array.isArray(rec.default_models)
        ? {
            default_models: rec.default_models
              .map((entry) => asCapabilityRecord(entry))
              .filter((entry): entry is Record<string, unknown> => entry !== null && typeof entry.id === 'string')
              .map((entry) => ({
                id: entry.id as string,
                ...(typeof entry.name === 'string' ? { name: entry.name } : {}),
                ...(Array.isArray(entry.supported_efforts)
                  ? {
                      supported_efforts: entry.supported_efforts.filter((e): e is string => typeof e === 'string'),
                    }
                  : {}),
              })),
          }
        : {}),
    }));
}

export function normalizeSkillCatalog(raw: unknown): SkillCatalog {
  const rec = asCapabilityRecord(raw);
  const rawSkills = Array.isArray(rec?.skills) ? rec.skills : [];
  const rawDiagnostics = Array.isArray(rec?.diagnostics) ? rec.diagnostics : [];
  const rawRoots = Array.isArray(rec?.roots) ? rec.roots : [];
  return {
    skills: rawSkills
      .map((item) => asCapabilityRecord(item))
      .filter((item): item is Record<string, unknown> => item !== null)
      .map((skill) => ({
        key: typeof skill.key === 'string' ? skill.key : '',
        name: typeof skill.name === 'string' ? skill.name : '',
        description: typeof skill.description === 'string' ? skill.description : '',
        source: typeof skill.source === 'string' ? skill.source : '',
        scope: typeof skill.scope === 'string' ? skill.scope : '',
        root: typeof skill.root === 'string' ? skill.root : '',
        allowed_tools_declared: Boolean(skill.allowed_tools_declared),
        allowed_tools: Array.isArray(skill.allowed_tools)
          ? skill.allowed_tools.filter((tool): tool is string => typeof tool === 'string')
          : [],
      })),
    diagnostics: rawDiagnostics
      .map((item) => asCapabilityRecord(item))
      .filter((item): item is Record<string, unknown> => item !== null)
      .map((diag) => ({
        ...(typeof diag.code === 'string' ? { code: diag.code } : {}),
        ...(typeof diag.message === 'string' ? { message: diag.message } : {}),
        ...(typeof diag.severity === 'string' ? { severity: diag.severity } : {}),
      })),
    roots: rawRoots
      .map((item) => asCapabilityRecord(item))
      .filter((item): item is Record<string, unknown> => item !== null)
      .map((root) => ({
        path: typeof root.path === 'string' ? root.path : '',
        source: typeof root.source === 'string' ? root.source : '',
        scope: typeof root.scope === 'string' ? root.scope : '',
        label: typeof root.label === 'string' ? root.label : '',
      })),
  };
}

export function normalizeMcpCatalog(raw: unknown): McpCatalog {
  const rec = asCapabilityRecord(raw);
  const rawServers = Array.isArray(rec?.servers) ? rec.servers : [];
  const rawImportPaths = Array.isArray(rec?.import_paths)
    ? rec.import_paths.filter((item): item is string => typeof item === 'string')
    : undefined;
  return {
    scope: rec?.scope === 'mixed' ? 'mixed' : 'user',
    ...(typeof rec?.path === 'string' ? { path: rec.path } : {}),
    ...(typeof rec?.project_path === 'string' ? { project_path: rec.project_path } : {}),
    ...(rawImportPaths ? { import_paths: rawImportPaths } : {}),
    servers: rawServers
      .map((item) => asCapabilityRecord(item))
      .filter((item): item is Record<string, unknown> => item !== null)
      .map((server) => ({
        ...(server as unknown as ConfiguredMcpServer),
        name: typeof server.name === 'string' ? server.name : '',
        scope:
          server.scope === 'project' || server.scope === 'project-import' || server.scope === 'user'
            ? server.scope
            : 'user',
        enabled: Boolean(server.enabled),
        transport: server.transport === 'streamable-http' ? 'streamable-http' : 'stdio',
        ...(Array.isArray(server.args)
          ? { args: server.args.filter((arg): arg is string => typeof arg === 'string') }
          : {}),
        ...(Array.isArray(server.env_keys)
          ? { env_keys: server.env_keys.filter((key): key is string => typeof key === 'string') }
          : {}),
        ...(Array.isArray(server.header_names)
          ? { header_names: server.header_names.filter((name): name is string => typeof name === 'string') }
          : {}),
      })),
  };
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
  return (asCapabilityRecord(body) ?? {}) as unknown as ExecutionPolicySettingsView;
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
  return (asCapabilityRecord(body) ?? {}) as unknown as ExecutionPolicySettingsView;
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
  return (asCapabilityRecord(body) ?? {}) as unknown as RuntimeSettingsView;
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
  return (asCapabilityRecord(body) ?? {}) as unknown as RuntimeSettingsView;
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
  if (!body || typeof body !== 'object') {
    return {} as T;
  }
  return body as T;
}

export async function fetchCliProviders(fetcher: typeof fetch = fetch): Promise<CliProviderStatus[]> {
  return normalizeCliProviders(await veaselGet<unknown>('/v1/providers/cli', fetcher));
}

export async function fetchSkillsCatalog(workspace: string, fetcher: typeof fetch = fetch): Promise<SkillCatalog> {
  return normalizeSkillCatalog(await veaselGet<unknown>(skillsPath(workspace), fetcher));
}

export async function fetchMcpCatalog(workspace: string, fetcher: typeof fetch = fetch): Promise<McpCatalog> {
  return normalizeMcpCatalog(await veaselGet<unknown>(mcpPath(workspace), fetcher));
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
  return (asCapabilityRecord(body) ?? {}) as unknown as ConfiguredMcpServer;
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
  const safeProviders = Array.isArray(providers)
    ? providers.filter((provider): provider is CatalogModelProvider =>
        Boolean(provider && typeof provider === 'object' && typeof provider.id === 'string'),
      )
    : [];
  return [...safeProviders].sort((left, right) => {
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
  const safeProviders = Array.isArray(providers)
    ? providers.filter((item): item is CatalogModelProvider =>
        Boolean(item && typeof item === 'object' && typeof item.id === 'string'),
      )
    : [];
  const installedCli = Array.isArray(cliProviders)
    ? cliProviders.filter((item): item is ModelSettingsCliStatus =>
        Boolean(item && typeof item === 'object' && typeof item.id === 'string' && item.installed),
      )
    : [];
  const configured = new Set(Array.isArray(configuredProviders) ? configuredProviders : []);
  if (installedCli.length === 0) {
    return {
      providers: prioritizeModelProviders(safeProviders, activeProvider, configured),
      configuredProviders: [...configured],
    };
  }
  const installedCliIds = new Set(installedCli.map((item) => item.id));
  for (const cli of installedCli) {
    if (isReadyLocalCli(cli)) configured.add(cli.id);
  }
  const cliEntries = installedCli.map(cliProviderToModelProvider);
  const apiEntries = safeProviders.filter((item) => !installedCliIds.has(item.id));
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
    if (!provider || typeof provider !== 'object' || typeof provider.id !== 'string') return false;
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
  return (asCapabilityRecord(body) ?? {}) as unknown as ModelSettingsView;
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
  return (asCapabilityRecord(body) ?? {}) as unknown as ModelSettingsView;
}

function normalizeModelCatalogView(body: unknown, fallbackProvider: string): ModelCatalogView {
  const rec = asCapabilityRecord(body);
  return {
    ...(rec as unknown as ModelCatalogView),
    provider: typeof rec?.provider === 'string' ? rec.provider : fallbackProvider,
    models: Array.isArray(rec?.models) ? (rec.models as ModelCatalogEntry[]) : [],
  };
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
  return normalizeModelCatalogView(body, provider);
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
  return normalizeModelCatalogView(body, input.provider);
}

// --- M3 Providers Parity Helpers (MCP CRUD/Credentials/OAuth/Registry, Skills Import/Refresh, Triage, Auth Rotate, Presets) ---

export class CapabilityHttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'CapabilityHttpError';
  }
}

async function veaselRequestJson<T>(
  path: string,
  init: RequestInit = {},
  options?: { baseUrl?: string | null; fetcher?: typeof fetch },
): Promise<T> {
  const fetcher = options?.fetcher ?? fetch;
  const base = options?.baseUrl ?? (await resolveVeaselBackendUrl());
  if (!base) throw new Error('Veasel backend is not connected.');
  const headers = new Headers(init.headers);
  if (!headers.has('Accept')) headers.set('Accept', 'application/json');
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const response = await fetcher(`${base.replace(/\/$/, '')}${path}`, {
    credentials: init.credentials ?? 'same-origin',
    ...init,
    headers,
  });
  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok) {
    const detail = body && typeof body.error === 'string' ? body.error : `HTTP ${response.status}`;
    throw new CapabilityHttpError(detail, response.status);
  }
  return (body ?? {}) as T;
}

export function upsertMcpServer(
  input: ConfiguredMcpServerInput,
  fetcher: typeof fetch = fetch,
): Promise<ConfiguredMcpServerView> {
  return veaselRequestJson<ConfiguredMcpServerView>(
    '/v1/mcp-servers',
    { method: 'POST', body: JSON.stringify(input) },
    { fetcher },
  );
}

export function removeMcpServer(
  name: string,
  options: { scope?: string; directory?: string } = {},
  fetcher: typeof fetch = fetch,
): Promise<ConfiguredMcpRemoval> {
  const query = new URLSearchParams();
  if (options.scope) query.set('scope', options.scope);
  if (options.directory && options.scope === 'project') query.set('directory', options.directory);
  const qs = query.toString();
  return veaselRequestJson<ConfiguredMcpRemoval>(
    `/v1/mcp-servers/${encodeURIComponent(name)}${qs ? `?${qs}` : ''}`,
    { method: 'DELETE' },
    { fetcher },
  );
}

export function fetchMcpCredentials(fetcher: typeof fetch = fetch): Promise<McpCredentialCatalog> {
  return veaselRequestJson<McpCredentialCatalog>('/v1/mcp-credentials', {}, { fetcher });
}

export function upsertMcpCredential(
  input: McpCredentialInput,
  fetcher: typeof fetch = fetch,
): Promise<McpCredentialView> {
  return veaselRequestJson<McpCredentialView>(
    '/v1/mcp-credentials',
    { method: 'POST', body: JSON.stringify(input) },
    { fetcher },
  );
}

export function removeMcpCredential(name: string, fetcher: typeof fetch = fetch): Promise<McpCredentialRemoval> {
  return veaselRequestJson<McpCredentialRemoval>(
    `/v1/mcp-credentials/${encodeURIComponent(name)}`,
    { method: 'DELETE' },
    { fetcher },
  );
}

export function authorizeMcpOAuth(
  input: McpOAuthAuthorizeInput,
  fetcher: typeof fetch = fetch,
): Promise<McpOAuthAuthorizeView> {
  return veaselRequestJson<McpOAuthAuthorizeView>(
    '/v1/mcp-oauth/authorize',
    { method: 'POST', body: JSON.stringify(input) },
    { fetcher },
  );
}

export function completeMcpOAuth(
  input: McpOAuthCompleteInput,
  fetcher: typeof fetch = fetch,
): Promise<McpCredentialView> {
  return veaselRequestJson<McpCredentialView>(
    '/v1/mcp-oauth/complete',
    { method: 'POST', body: JSON.stringify(input) },
    { fetcher },
  );
}

export function refreshMcpOAuth(credential: string, fetcher: typeof fetch = fetch): Promise<McpCredentialView> {
  return veaselRequestJson<McpCredentialView>(
    '/v1/mcp-oauth/refresh',
    { method: 'POST', body: JSON.stringify({ credential }) },
    { fetcher },
  );
}

export function revokeMcpOAuthRefresh(
  credential: string,
  fetcher: typeof fetch = fetch,
): Promise<McpOAuthRefreshClearResult> {
  return veaselRequestJson<McpOAuthRefreshClearResult>(
    '/v1/mcp-oauth/refresh',
    { method: 'DELETE', body: JSON.stringify({ credential }) },
    { fetcher },
  );
}

export function validateMcpRegistry(
  params: { url?: string; name?: string; version?: string; expected_sha256?: string },
  fetcher: typeof fetch = fetch,
): Promise<McpRegistryValidationResult> {
  const query = new URLSearchParams();
  if (params.url) query.set('url', params.url);
  if (params.name) query.set('name', params.name);
  if (params.version) query.set('version', params.version);
  if (params.expected_sha256) query.set('expected_sha256', params.expected_sha256);
  const qs = query.toString();
  return veaselRequestJson<McpRegistryValidationResult>(
    `/v1/mcp/registry/validate${qs ? `?${qs}` : ''}`,
    {},
    { fetcher },
  );
}

export function parseMcpRegistry(
  document: string | Record<string, unknown>,
  expectedSha256?: string,
  fetcher: typeof fetch = fetch,
): Promise<McpRegistryParseResult> {
  const qs = expectedSha256 ? `?expected_sha256=${encodeURIComponent(expectedSha256)}` : '';
  return veaselRequestJson<McpRegistryParseResult>(
    `/v1/mcp/registry/parse${qs}`,
    {
      method: 'POST',
      body: JSON.stringify(typeof document === 'string' ? { server_json: document } : document),
    },
    { fetcher },
  );
}

export function importSkillFromUrl(
  input: SkillUrlImportInput,
  fetcher: typeof fetch = fetch,
): Promise<ImportedUrlSkillResponse> {
  return veaselRequestJson<ImportedUrlSkillResponse>(
    '/v1/skills/import-url',
    { method: 'POST', body: JSON.stringify(input) },
    { fetcher },
  );
}

export function refreshImportedSkill(id: string, fetcher: typeof fetch = fetch): Promise<ImportedUrlSkillResponse> {
  return veaselRequestJson<ImportedUrlSkillResponse>(
    `/v1/skills/${encodeURIComponent(id)}/refresh`,
    { method: 'POST', body: '{}' },
    { fetcher },
  );
}

export function fetchTriageReport(
  params: { audience?: 'all' | 'individual' | 'team' | 'homelab'; skip_cli_probes?: boolean } = {},
  fetcher: typeof fetch = fetch,
): Promise<TriageReport> {
  const query = new URLSearchParams();
  if (params.audience) query.set('audience', params.audience);
  if (params.skip_cli_probes !== undefined) query.set('skip_cli_probes', params.skip_cli_probes ? 'true' : 'false');
  const qs = query.toString();
  return veaselRequestJson<TriageReport>(`/v1/triage${qs ? `?${qs}` : ''}`, {}, { fetcher });
}

export function rotateApiAuthToken(fetcher: typeof fetch = fetch): Promise<AuthRotationResponse> {
  return veaselRequestJson<AuthRotationResponse>('/v1/auth/rotate', { method: 'POST', body: '{}' }, { fetcher });
}

export function listAgentPresets(fetcher: typeof fetch = fetch): Promise<PresetListResponse> {
  return veaselRequestJson<PresetListResponse>('/v1/presets', {}, { fetcher });
}

export function seedDefaultAgentPresets(fetcher: typeof fetch = fetch): Promise<PresetSeedResponse> {
  return veaselRequestJson<PresetSeedResponse>(
    '/v1/presets/seed-defaults',
    { method: 'POST', body: '{}' },
    { fetcher },
  );
}

export function createAgentPreset(input: PresetInput, fetcher: typeof fetch = fetch): Promise<PresetResponse> {
  return veaselRequestJson<PresetResponse>('/v1/presets', { method: 'POST', body: JSON.stringify(input) }, { fetcher });
}

export function updateAgentPreset(
  id: string,
  input: PresetInput,
  fetcher: typeof fetch = fetch,
): Promise<PresetResponse> {
  return veaselRequestJson<PresetResponse>(
    `/v1/presets/${encodeURIComponent(id)}`,
    { method: 'PUT', body: JSON.stringify(input) },
    { fetcher },
  );
}

export function deleteAgentPreset(
  id: string,
  fetcher: typeof fetch = fetch,
): Promise<{ ok: boolean; deleted?: string }> {
  return veaselRequestJson<{ ok: boolean; deleted?: string }>(
    `/v1/presets/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
    { fetcher },
  );
}

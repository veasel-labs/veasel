import type { ApiCliProvider, PersonHarnessId } from "./api-client"

export type PersonHarnessMeta = {
  id: PersonHarnessId
  name: string
  binary: string
  protocol: string
  description: string
  experimental?: boolean
}

export const PERSON_HARNESS_CATALOG: PersonHarnessMeta[] = [
  {
    id: "veasel",
    name: "Veasel Built-in Runtime",
    binary: "veasel",
    protocol: "http",
    description: "Built-in V agent loop with 200+ HTTP AI providers",
  },
  {
    id: "claude-code",
    name: "Claude Code",
    binary: "claude",
    protocol: "stream-json",
    description: "Claude Code CLI (`claude` · `stream-json`)",
  },
  {
    id: "codex",
    name: "OpenAI Codex",
    binary: "codex",
    protocol: "app-server",
    description: "OpenAI Codex CLI (`codex` · `app-server`)",
  },
  {
    id: "opencode",
    name: "OpenCode",
    binary: "opencode",
    protocol: "acp",
    description: "OpenCode CLI (`opencode acp`)",
  },
  {
    id: "agy",
    name: "Antigravity CLI (agy)",
    binary: "agy",
    protocol: "acp",
    description: "Antigravity CLI (`agy acp` · `agy login`)",
  },
  {
    id: "copilot-cli",
    name: "GitHub Copilot CLI",
    binary: "copilot",
    protocol: "acp",
    description: "GitHub Copilot CLI (`copilot --acp`)",
  },
  {
    id: "cursor-agent",
    name: "Cursor Agent",
    binary: "cursor-agent",
    protocol: "cursor-stream-json",
    description: "Cursor Agent CLI (`cursor-agent` · `cursor-stream-json`)",
  },
  {
    id: "muse",
    name: "Muse Code",
    binary: "muse",
    protocol: "acp",
    description: "Muse Code CLI (`muse acp`)",
  },
  {
    id: "pi",
    name: "Pi",
    binary: "pi",
    protocol: "pi-json",
    description: "Pi CLI (`pi --mode json`)",
    experimental: true,
  },
  {
    id: "goose",
    name: "Goose",
    binary: "goose",
    protocol: "goose-headless",
    description: "Goose CLI (`goose run`)",
    experimental: true,
  },
  {
    id: "aider",
    name: "Aider",
    binary: "aider",
    protocol: "aider-headless",
    description: "Aider CLI (`aider --message`)",
    experimental: true,
  },
  {
    id: "qwen-code",
    name: "Qwen Code",
    binary: "qwen",
    protocol: "qwen-stream-json",
    description: "Qwen Code CLI (`qwen` · `qwen-stream-json`)",
    experimental: true,
  },
  {
    id: "custom",
    name: "Custom Harness Command",
    binary: "custom",
    protocol: "custom-argv",
    description: "User-specified `custom_command` and argv-safe `cli_flags`",
  },
]

export type ModelProvider = {
  id: string
  name: string
  description: string
  protocol: "openai-compatible" | "openai-responses" | "anthropic" | "gemini" | "installed-cli"
  base_url: string
  environment_key: string
  documentation_url?: string
  requires_api_key: boolean
  cli_status?: ApiCliProvider
}

export const CANONICAL_REASONING_EFFORTS = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const

export type CanonicalReasoningEffort = (typeof CANONICAL_REASONING_EFFORTS)[number]
export type ReasoningEffort = "" | CanonicalReasoningEffort

const EFFORT_ALIASES: Record<string, ReasoningEffort> = {
  "": "",
  default: "",
  inherit: "",
  auto: "",
  clear: "",
  reset: "",
  none: "none",
  off: "none",
  minimal: "minimal",
  min: "minimal",
  low: "low",
  medium: "medium",
  med: "medium",
  high: "high",
  xhigh: "xhigh",
  "extra-high": "xhigh",
  extra_high: "xhigh",
  "very-high": "xhigh",
  very_high: "xhigh",
  max: "max",
  maximum: "max",
}

/** Normalize user or API input into a canonical ReasoningEffort, or undefined if unrecognized. */
export function normalizeReasoningEffort(raw?: string): ReasoningEffort | undefined {
  if (raw === undefined) return ""
  const key = raw.trim().toLowerCase()
  return key in EFFORT_ALIASES ? EFFORT_ALIASES[key] : undefined
}

export function formatReasoningEffortLabel(effort?: string): string {
  const normalized = normalizeReasoningEffort(effort)
  if (!normalized) return "Default"
  switch (normalized) {
    case "none": return "None"
    case "minimal": return "Minimal"
    case "low": return "Low"
    case "medium": return "Medium"
    case "high": return "High"
    case "xhigh": return "Extra High (xhigh)"
    case "max": return "Max"
  }
}

/** Compact badge shown in header / status strip when a non-default effort is active. */
export function formatEffortBadge(effort?: string): string {
  const normalized = normalizeReasoningEffort(effort)
  return normalized ? `effort: ${normalized}` : ""
}

export type ModelCatalogEntry = {
  id: string
  name: string
  /** Pinned USD per million input tokens when the model is on Veasel's schedule. */
  input_per_mtok?: number
  /** Pinned USD per million output tokens when the model is on Veasel's schedule. */
  output_per_mtok?: number
  cost_unit?: string
  /** Curated context window in tokens when the model is on Veasel's schedule. */
  context_tokens?: number
  /** Curated provider disclosure shown before model selection. */
  data_use_notice?: string
  /** Canonical reasoning effort values supported by this model. */
  supported_efforts?: string[]
}

const CLI_HARNESS_ID_SET = new Set<string>(
  PERSON_HARNESS_CATALOG.map((item) => item.id).filter((id) => id !== "veasel" && id !== "custom"),
)

export function isCliHarnessId(providerId?: string): boolean {
  const clean = providerId?.trim().toLowerCase() ?? ""
  return clean !== "" && CLI_HARNESS_ID_SET.has(clean)
}

export const FALLBACK_HARNESS_EFFORTS: Record<string, CanonicalReasoningEffort[]> = {
  "claude-code": ["low", "medium", "high", "max"],
  codex: ["none", "minimal", "low", "medium", "high", "xhigh"],
  opencode: ["low", "medium", "high", "max"],
  agy: ["low", "medium", "high", "xhigh"],
  "copilot-cli": ["low", "medium", "high"],
  "cursor-agent": ["low", "medium", "high"],
  muse: ["low", "medium", "high"],
  pi: ["low", "medium", "high"],
  goose: ["low", "medium", "high"],
  aider: ["low", "medium", "high"],
  "qwen-code": ["low", "medium", "high"],
  openai: ["none", "minimal", "low", "medium", "high", "xhigh"],
  anthropic: ["low", "medium", "high", "max"],
  google: ["none", "low", "medium", "high"],
  gemini: ["none", "low", "medium", "high"],
  veasel: ["low", "medium", "high"],
}

export const FALLBACK_HARNESS_MODELS: Record<string, ModelCatalogEntry[]> = {
  "claude-code": [
    { id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", supported_efforts: ["low", "medium", "high", "max"] },
    { id: "claude-opus-4-6", name: "Claude Opus 4.6", supported_efforts: ["low", "medium", "high", "max"] },
    { id: "claude-haiku-4-5", name: "Claude Haiku 4.5", supported_efforts: ["low", "medium", "high"] },
  ],
  codex: [
    { id: "gpt-5.4", name: "GPT-5.4", supported_efforts: ["none", "low", "medium", "high", "xhigh"] },
    { id: "gpt-5.3-codex", name: "GPT-5.3 Codex", supported_efforts: ["low", "medium", "high", "xhigh"] },
    { id: "gpt-5.4-mini", name: "GPT-5.4 Mini", supported_efforts: ["none", "minimal", "low", "medium", "high"] },
    { id: "o3", name: "o3", supported_efforts: ["low", "medium", "high"] },
  ],
  opencode: [
    { id: "anthropic/claude-sonnet-4-6", name: "Claude Sonnet 4.6 (Anthropic)", supported_efforts: ["low", "medium", "high", "max"] },
    { id: "openai/gpt-5.4", name: "GPT-5.4 (OpenAI)", supported_efforts: ["none", "low", "medium", "high", "xhigh"] },
    { id: "google/gemini-2.5-pro", name: "Gemini 2.5 Pro (Google)", supported_efforts: ["low", "medium", "high"] },
  ],
  agy: [
    { id: "gemini-2.5-pro", name: "Gemini 2.5 Pro", supported_efforts: ["low", "medium", "high"] },
    { id: "gemini-2.5-flash", name: "Gemini 2.5 Flash", supported_efforts: ["none", "low", "medium", "high"] },
    { id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", supported_efforts: ["low", "medium", "high", "max"] },
  ],
  "copilot-cli": [
    { id: "claude-sonnet-4.6", name: "Claude Sonnet 4.6", supported_efforts: ["low", "medium", "high"] },
    { id: "gpt-5.4", name: "GPT-5.4", supported_efforts: ["low", "medium", "high"] },
    { id: "gpt-4.1", name: "GPT-4.1", supported_efforts: ["low", "medium", "high"] },
  ],
  "cursor-agent": [
    { id: "sonnet-4.6", name: "Claude Sonnet 4.6", supported_efforts: ["low", "medium", "high"] },
    { id: "gpt-5.4", name: "GPT-5.4", supported_efforts: ["low", "medium", "high"] },
    { id: "auto", name: "Auto", supported_efforts: ["low", "medium", "high"] },
  ],
  muse: [
    { id: "muse-wonder", name: "Muse Wonder", supported_efforts: ["low", "medium", "high"] },
    { id: "llama-4-maverick", name: "Llama 4 Maverick", supported_efforts: ["low", "medium", "high"] },
  ],
  pi: [
    { id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", supported_efforts: ["low", "medium", "high"] },
    { id: "gpt-5.4", name: "GPT-5.4", supported_efforts: ["low", "medium", "high"] },
  ],
  goose: [
    { id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", supported_efforts: ["low", "medium", "high"] },
    { id: "gpt-5.4", name: "GPT-5.4", supported_efforts: ["low", "medium", "high"] },
  ],
  aider: [
    { id: "sonnet", name: "Claude Sonnet", supported_efforts: ["low", "medium", "high"] },
    { id: "gpt-5", name: "GPT-5", supported_efforts: ["low", "medium", "high"] },
    { id: "deepseek", name: "DeepSeek", supported_efforts: ["low", "medium", "high"] },
  ],
  "qwen-code": [
    { id: "qwen3-coder-plus", name: "Qwen3 Coder Plus", supported_efforts: ["low", "medium", "high"] },
    { id: "qwen3-coder-flash", name: "Qwen3 Coder Flash", supported_efforts: ["low", "medium", "high"] },
  ],
}

function sanitizeEffortList(values?: string[]): CanonicalReasoningEffort[] {
  if (!Array.isArray(values) || values.length === 0) return []
  const seen = new Set<CanonicalReasoningEffort>()
  for (const raw of values) {
    const normalized = normalizeReasoningEffort(raw)
    if (normalized) seen.add(normalized)
  }
  return CANONICAL_REASONING_EFFORTS.filter((effort) => seen.has(effort))
}

/** Curated/discovered fallback models for a CLI harness when live discovery is unavailable or empty. */
export function resolveFallbackModelsForHarness(
  providerId: string,
  cliProvider?: ApiCliProvider,
): ModelCatalogEntry[] {
  const fromCli = Array.isArray(cliProvider?.default_models)
    ? cliProvider.default_models
        .filter((item) => Boolean(item && item.id?.trim()))
        .map((item) => ({
          id: item.id.trim(),
          name: item.name?.trim() || item.id.trim(),
          supported_efforts: item.supported_efforts,
        }))
    : []
  if (fromCli.length > 0) return fromCli
  const key = providerId.trim().toLowerCase()
  return (FALLBACK_HARNESS_MODELS[key] ?? []).map((item) => ({ ...item }))
}

/** Resolve supported reasoning efforts for an active harness/provider and optional model. */
export function resolveSupportedEfforts(options: {
  providerId?: string
  modelId?: string
  cliProviders?: ApiCliProvider[]
  models?: ModelCatalogEntry[]
}): CanonicalReasoningEffort[] {
  const providerKey = options.providerId?.trim().toLowerCase() ?? ""
  const modelKey = options.modelId?.trim() ?? ""

  if (modelKey && Array.isArray(options.models)) {
    const matched = options.models.find((m) => m.id === modelKey)
    const fromModel = sanitizeEffortList(matched?.supported_efforts)
    if (fromModel.length > 0) return fromModel
  }

  const cli = providerKey && Array.isArray(options.cliProviders)
    ? options.cliProviders.find((item) => item.id.toLowerCase() === providerKey)
    : undefined

  if (modelKey && Array.isArray(cli?.default_models)) {
    const matched = cli.default_models.find((m) => m.id === modelKey)
    const fromCliModel = sanitizeEffortList(matched?.supported_efforts)
    if (fromCliModel.length > 0) return fromCliModel
  }

  const fromCli = sanitizeEffortList(cli?.supported_efforts)
  if (fromCli.length > 0) return fromCli

  if (providerKey && modelKey) {
    const fallbackModel = (FALLBACK_HARNESS_MODELS[providerKey] ?? []).find((m) => m.id === modelKey)
    const fromFallbackModel = sanitizeEffortList(fallbackModel?.supported_efforts)
    if (fromFallbackModel.length > 0) return fromFallbackModel
  }

  if (providerKey && FALLBACK_HARNESS_EFFORTS[providerKey]) {
    return [...FALLBACK_HARNESS_EFFORTS[providerKey]!]
  }

  return ["low", "medium", "high"]
}

export function isReadyLocalCli(provider: ApiCliProvider): boolean {
  const launchable = provider.id === "cursor-agent"
    ? provider.launchable === true
    : provider.launchable !== false
  return provider.installed && launchable && (provider.auth_state === "verified" || provider.auth_state === "probe-present")
}

export function formatLocalCliBadge(provider: ApiCliProvider): string {
  const launchable = provider.id === "cursor-agent"
    ? provider.launchable === true
    : provider.launchable !== false
  if (!launchable) return "CLI · blocked"
  if (provider.auth_state === "verified") {
    if (provider.account_mode) return `CLI · ${provider.account_mode.toUpperCase()}`
    if (provider.auth_method === "chatgpt") return "CLI · ChatGPT"
    if (provider.auth_method === "claude.ai") return "CLI · Claude.ai"
    if (provider.auth_method === "meta-oauth") return "CLI · Meta"
    return "CLI · verified"
  }
  if (provider.auth_state === "probe-present") return "CLI · ready"
  if (provider.auth_state === "signed-out") return "CLI · signed out"
  return "CLI · installed"
}

export function cliProviderToModelProvider(provider: ApiCliProvider): ModelProvider {
  const badge = formatLocalCliBadge(provider)
  const detail = provider.version ? `${safeModelCatalogText(provider.version)} · ${badge}` : badge
  return {
    id: provider.id,
    name: provider.id === "opencode" ? `${provider.name} (Local CLI)` : provider.name,
    description: `Installed local CLI harness (${provider.protocol}) · ${detail}`,
    protocol: "installed-cli",
    base_url: "",
    environment_key: "",
    requires_api_key: false,
    cli_status: provider,
  }
}

export function mergeProvidersWithLocalCli(
  providers: ModelProvider[],
  cliProviders: ApiCliProvider[] | undefined,
  activeProvider?: string,
  configuredProviders?: string[],
): { providers: ModelProvider[]; configuredProviders: string[] } {
  const installedCli = Array.isArray(cliProviders)
    ? cliProviders.filter((item) => Boolean(item && item.installed))
    : []
  if (installedCli.length === 0) {
    return {
      providers: prioritizeModelProviders(
        providers,
        activeProvider ?? "",
        new Set(configuredProviders ?? []),
      ),
      configuredProviders: configuredProviders ?? [],
    }
  }
  const installedCliIds = new Set(installedCli.map((item) => item.id))
  const configured = new Set(configuredProviders ?? [])
  for (const cli of installedCli) {
    if (isReadyLocalCli(cli)) configured.add(cli.id)
  }
  const cliEntries = installedCli.map(cliProviderToModelProvider)
  // Avoid duplicating an HTTP entry when the local CLI shares the same ID (e.g. `opencode`),
  // since the backend resolves installed CLI IDs through the CLI runner plane.
  const apiEntries = providers.filter((item) => !installedCliIds.has(item.id))
  const merged = prioritizeModelProviders(
    [...cliEntries, ...apiEntries],
    activeProvider ?? "",
    configured,
  )
  return {
    providers: merged,
    configuredProviders: [...configured],
  }
}

/** Provider-specific setup note shown before a user starts entering credentials. */
export function providerConnectionGuidance(provider: ModelProvider): string | undefined {
  if (provider.protocol === "installed-cli" && provider.cli_status) {
    const cli = provider.cli_status
    const launchable = cli.id === "cursor-agent" ? cli.launchable === true : cli.launchable !== false
    if (!launchable) {
      return safeModelCatalogText(cli.launch_reason || `${cli.name} is discovered locally but not launchable yet.`)
    }
    if (cli.auth_state === "verified") {
      const via = cli.auth_method ? ` via ${cli.auth_method}` : ""
      const plan = cli.account_mode === "subscription"
        ? " (active subscription)"
        : cli.account_mode
          ? ` (${cli.account_mode.toUpperCase()} plan)`
          : ""
      return `Local ${cli.name} subscription verified${via}${plan}. Press Enter to use it directly; no API key needed.`
    }
    if (cli.auth_state === "probe-present") {
      const viaProto = cli.id === "agy"
        ? "agy acp"
        : cli.id === "copilot-cli"
          ? "copilot --acp"
          : cli.id === "muse"
            ? "muse acp"
            : cli.exec
      return `Local ${cli.name} credentials detected. Press Enter to connect directly via ${viaProto}; no API key needed.`
    }
    const authHint = cli.id === "agy" ? "agy login" : cli.id === "muse" ? "muse login" : cli.exec
    return `Local ${cli.name} CLI detected (${cli.auth_state}). Sign in with \`${authHint}\` if turns fail, or press Enter to select it.`
  }
  if (provider.id !== "opencode-go") return undefined
  return "Use a fresh OpenCode Console API key (OPENCODE_API_KEY). Veasel cannot reuse the OpenCode CLI login; replace expired keys in Console."
}

/** Compact context-window badge for the model picker. Empty when unknown. */
export function formatModelCatalogContextBadge(model: ModelCatalogEntry): string {
  const tokens = model.context_tokens
  if (typeof tokens !== "number" || !Number.isFinite(tokens) || tokens <= 0) return ""
  const label = tokens >= 1_000_000
    ? `${Number.isInteger(tokens / 1_000_000) ? tokens / 1_000_000 : (tokens / 1_000_000).toFixed(2).replace(/0$/, "")}M`
    : tokens >= 1_000
      ? `${Math.round(tokens / 1_000)}k`
      : String(Math.round(tokens))
  return `${label} ctx (pinned)`
}

/** Compact schedule badge for the model picker. Empty when rates are absent. */
export function formatModelCatalogCostBadge(model: ModelCatalogEntry): string {
  if (
    typeof model.input_per_mtok !== "number"
    || typeof model.output_per_mtok !== "number"
    || !Number.isFinite(model.input_per_mtok)
    || !Number.isFinite(model.output_per_mtok)
    || model.input_per_mtok < 0
    || model.output_per_mtok < 0
  ) {
    return ""
  }
  const unit = model.cost_unit === "usd_per_million_tokens" || !model.cost_unit
    ? "$/MTok"
    : model.cost_unit
  const formatRate = (value: number) => {
    if (value >= 100) return String(Math.round(value))
    if (value >= 10) return value.toFixed(1).replace(/\.0$/, "")
    return String(value)
  }
  return `${formatRate(model.input_per_mtok)}/${formatRate(model.output_per_mtok)} ${unit} in/out (pinned)`
}
export type ProviderEndpoints = Record<string, { base_url: string }>
export type ProviderPickerScope = "all" | "configured" | "local" | "specialized" | "compatible"
type SearchField = { values: string[]; weight: number }

export const providerPickerScopes: ProviderPickerScope[] = ["all", "configured", "local", "specialized", "compatible"]

export function providerPickerScopeLabel(scope: ProviderPickerScope) {
  switch (scope) {
    case "all": return "All"
    case "configured": return "Configured"
    case "local": return "Local"
    case "specialized": return "Specialized APIs"
    case "compatible": return "OpenAI-compatible"
  }
}

export function moveProviderPickerScope(scope: ProviderPickerScope, direction: 1 | -1): ProviderPickerScope {
  const index = providerPickerScopes.indexOf(scope)
  return providerPickerScopes[(index + direction + providerPickerScopes.length) % providerPickerScopes.length]
}

function isLoopbackEndpoint(value: string) {
  try {
    const hostname = new URL(value).hostname.toLocaleLowerCase()
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]" || hostname === "::1"
  } catch {
    return false
  }
}

// Provider model IDs and display names are remote input. Keep terminal control
// characters and bidirectional overrides out of OpenTUI labels, while retaining
// the original model ID as the option value sent to the server.
export function safeModelCatalogText(value: string) {
  return value.replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").slice(0, 200)
}

export function filterModelProviders(
  providers: ModelProvider[],
  query: string,
  scope: ProviderPickerScope = "all",
  configuredProviders: Set<string> = new Set(),
  profiles: ProviderEndpoints = {},
) {
  const needle = normalizeQuery(query)
  const matches = providers.flatMap((provider, index) => {
    const inScope = scope === "all"
      || (scope === "configured" && configuredProviders.has(provider.id))
      || (scope === "local" && (provider.protocol === "installed-cli" || isLoopbackEndpoint(profiles[provider.id]?.base_url || provider.base_url)))
      || (scope === "specialized" && provider.protocol !== "openai-compatible" && provider.protocol !== "installed-cli")
      || (scope === "compatible" && provider.protocol === "openai-compatible")
    if (!inScope) return []
    if (!needle) return [{ provider, index, score: 0 }]
    const score = searchScore(needle, [
      { values: [provider.id, provider.name], weight: 120 },
      { values: [provider.description, provider.protocol], weight: 40 },
      { values: [provider.environment_key], weight: 0 },
    ])
    return score === undefined ? [] : [{ provider, index, score }]
  })
  if (needle) {
    matches.sort((left, right) => right.score - left.score || left.index - right.index)
  }
  return matches.map(({ provider }) => provider)
}

function normalizeQuery(query: string) {
  return tokenize([query.trim()])
}

function tokenize(values: string[]) {
  const tokens = values.flatMap((value) => value.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
  return [...new Set(tokens)]
}

function searchScore(query: string[], fields: SearchField[]): number | undefined {
  let bestFieldScore: number | undefined
  for (const field of fields) {
    // Keep each search group's terms together: "model api key" must match the
    // credential-variable field, not unrelated words from a provider summary.
    const candidates = tokenize(field.values)
    let total = field.weight
    let matchedAll = true
    for (const queryToken of query) {
      let bestTokenScore: number | undefined
      for (const candidate of candidates) {
        const score = tokenMatchScore(queryToken, candidate)
        if (score !== undefined) bestTokenScore = Math.max(bestTokenScore ?? 0, score)
      }
      if (bestTokenScore === undefined) {
        matchedAll = false
        break
      }
      total += bestTokenScore
    }
    if (matchedAll) bestFieldScore = Math.max(bestFieldScore ?? 0, total)
  }
  return bestFieldScore
}

function tokenMatchScore(query: string, candidate: string): number | undefined {
  if (candidate === query) return 1_000
  const position = candidate.indexOf(query)
  if (position === 0) return 800 - (candidate.length - query.length)
  if (position > 0) return 700 - position * 4 - (candidate.length - query.length)

  // Short fragments are common across unrelated provider names. Require exact
  // prefix/substring matches for them and allow one typo per four characters
  // for longer queries, including transposed characters.
  if (query.length < 4) return undefined
  const maximumDistance = query.length < 8 ? 1 : Math.floor(query.length / 4)
  if (Math.abs(query.length - candidate.length) > maximumDistance) return undefined
  const distance = optimalStringAlignmentDistance(query, candidate)
  if (distance > maximumDistance) return undefined
  return 500 - distance * 32 - Math.abs(candidate.length - query.length) * 2
}

function optimalStringAlignmentDistance(left: string, right: string) {
  const rows = left.length + 1
  const columns = right.length + 1
  const distance = Array.from({ length: rows }, () => Array<number>(columns).fill(0))
  for (let row = 0; row < rows; row++) distance[row][0] = row
  for (let column = 0; column < columns; column++) distance[0][column] = column

  for (let row = 1; row < rows; row++) {
    for (let column = 1; column < columns; column++) {
      const substitution = left[row - 1] === right[column - 1] ? 0 : 1
      distance[row][column] = Math.min(
        distance[row - 1][column] + 1,
        distance[row][column - 1] + 1,
        distance[row - 1][column - 1] + substitution,
      )
      if (row > 1 && column > 1 && left[row - 1] === right[column - 2] && left[row - 2] === right[column - 1]) {
        distance[row][column] = Math.min(distance[row][column], distance[row - 2][column - 2] + substitution)
      }
    }
  }
  return distance[left.length][right.length]
}

export function prioritizeModelProviders(
  providers: ModelProvider[],
  activeProvider: string,
  configuredProviders: Set<string>,
) {
  return [...providers].sort((left, right) => {
    const priority = (provider: ModelProvider) =>
      provider.id === activeProvider ? 0 : configuredProviders.has(provider.id) ? 1 : 2
    return priority(left) - priority(right)
  })
}

export function filterModelCatalog(models: ModelCatalogEntry[], query: string) {
  const needle = normalizeQuery(query)
  if (!needle.length) return models
  return models.flatMap((model, index) => {
    const score = searchScore(needle, [{ values: [model.id, model.name], weight: 0 }])
    return score === undefined ? [] : [{ model, index, score }]
  }).sort((left, right) => right.score - left.score || left.index - right.index).map(({ model }) => model)
}

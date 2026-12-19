import type {
  ExecutionPolicySettingsInput,
  ExecutionPolicySettingsView,
  RuntimeSettingsInput,
  RuntimeSettingsView,
} from "../api-client"

export type SettingsCommandAction =
  | { kind: "show" }
  | { kind: "reset" }
  | { kind: "update-policy"; label: string; input: ExecutionPolicySettingsInput }
  | { kind: "update-runtime"; key: keyof RuntimeSettingsInput; label: string; input: RuntimeSettingsInput }
  | { kind: "error"; message: string }

function parseBooleanToggle(raw: string): boolean | undefined {
  const value = raw.trim().toLowerCase()
  if (["on", "true", "1", "yes", "enable", "enabled"].includes(value)) return true
  if (["off", "false", "0", "no", "disable", "disabled"].includes(value)) return false
  return undefined
}

function parseNonNegativeInt(raw: string, max: number): number | undefined {
  const trimmed = raw.trim()
  if (!/^\d+$/.test(trimmed)) return undefined
  const parsed = Number.parseInt(trimmed, 10)
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > max) return undefined
  return parsed
}

function parseNonNegativeNumber(raw: string, max: number): number | undefined {
  const trimmed = raw.trim()
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) return undefined
  const parsed = Number.parseFloat(trimmed)
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > max) return undefined
  return parsed
}

export const DEFAULT_EXECUTION_POLICY_RESET: ExecutionPolicySettingsInput = {
  allow_auto_edit: false,
  allow_autonomous: false,
  default_policy: "ask",
}

export const DEFAULT_RUNTIME_SETTINGS_RESET: RuntimeSettingsInput = {
  shell_sandbox_network: "deny",
  sandbox_provider: "os",
  mcp_stdio_sandbox: "auto",
  architect_model: "",
  editor_model: "",
  prompt_caching: true,
  session_compaction_summarizer: true,
  parent_token_budget: 0,
  child_token_budget: 0,
  parent_cost_budget_usd: 0,
  child_cost_budget_usd: 0,
  allow_unpriced_models: true,
  mcp_lazy_discovery: true,
  mcp_lazy_threshold: 0,
  exthost_runtime: "auto",
  include_legacy_user_skill_roots: true,
  legacy_skill_sources: [],
}

export function parseSettingsCommand(args: string): SettingsCommandAction {
  const trimmed = args.trim()
  if (!trimmed) return { kind: "show" }
  const parts = trimmed.split(/\s+/)
  const key = (parts[0] ?? "").toLowerCase()
  if (key === "reset" && parts.length === 1) {
    return { kind: "reset" }
  }
  const value = parts.slice(1).join(" ").trim()
  if (!value) {
    return {
      kind: "error",
      message: `Missing value for "${key}". Run /settings to inspect available keys and values.`,
    }
  }

  switch (key) {
    case "auto-edit": {
      const parsed = parseBooleanToggle(value)
      if (parsed === undefined) return { kind: "error", message: "auto-edit expects on or off." }
      return { kind: "update-policy", label: `Auto-edit ${parsed ? "on" : "off"}`, input: { allow_auto_edit: parsed } }
    }
    case "autonomous": {
      const parsed = parseBooleanToggle(value)
      if (parsed === undefined) return { kind: "error", message: "autonomous expects on or off." }
      return { kind: "update-policy", label: `Autonomous ${parsed ? "on" : "off"}`, input: { allow_autonomous: parsed } }
    }
    case "default-policy": {
      const lower = value.toLowerCase()
      if (lower !== "ask" && lower !== "auto-edit" && lower !== "sandbox-auto") {
        return { kind: "error", message: "default-policy expects ask, auto-edit, or sandbox-auto." }
      }
      return { kind: "update-policy", label: `Default policy ${lower}`, input: { default_policy: lower } }
    }
    case "sandbox-network": {
      const lower = value.toLowerCase()
      if (lower !== "deny" && lower !== "allow") {
        return { kind: "error", message: "sandbox-network expects deny or allow." }
      }
      return {
        kind: "update-runtime",
        key: "shell_sandbox_network",
        label: `Sandbox network ${lower}`,
        input: { shell_sandbox_network: lower },
      }
    }
    case "sandbox-provider": {
      const lower = value.toLowerCase()
      if (lower !== "os" && lower !== "docker" && lower !== "podman" && lower !== "apple-container") {
        return { kind: "error", message: "sandbox-provider expects os, docker, podman, or apple-container." }
      }
      return {
        kind: "update-runtime",
        key: "sandbox_provider",
        label: `Sandbox provider ${lower}`,
        input: { sandbox_provider: lower },
      }
    }
    case "mcp-sandbox": {
      const lower = value.toLowerCase()
      if (lower !== "auto" && lower !== "off") {
        return { kind: "error", message: "mcp-sandbox expects auto or off." }
      }
      return {
        kind: "update-runtime",
        key: "mcp_stdio_sandbox",
        label: `MCP stdio sandbox ${lower}`,
        input: { mcp_stdio_sandbox: lower },
      }
    }
    case "architect-model": {
      const next = ["clear", "none", "off", "default"].includes(value.toLowerCase()) ? "" : value
      return {
        kind: "update-runtime",
        key: "architect_model",
        label: next ? `Architect model ${next}` : "Architect model cleared",
        input: { architect_model: next },
      }
    }
    case "editor-model": {
      const next = ["clear", "none", "off", "default"].includes(value.toLowerCase()) ? "" : value
      return {
        kind: "update-runtime",
        key: "editor_model",
        label: next ? `Editor model ${next}` : "Editor model cleared",
        input: { editor_model: next },
      }
    }
    case "prompt-caching": {
      const parsed = parseBooleanToggle(value)
      if (parsed === undefined) return { kind: "error", message: "prompt-caching expects on or off." }
      return {
        kind: "update-runtime",
        key: "prompt_caching",
        label: `Prompt caching ${parsed ? "on" : "off"}`,
        input: { prompt_caching: parsed },
      }
    }
    case "compaction-summarizer": {
      const parsed = parseBooleanToggle(value)
      if (parsed === undefined) return { kind: "error", message: "compaction-summarizer expects on or off." }
      return {
        kind: "update-runtime",
        key: "session_compaction_summarizer",
        label: `Compaction summarizer ${parsed ? "on" : "off"}`,
        input: { session_compaction_summarizer: parsed },
      }
    }
    case "parent-tokens": {
      const parsed = parseNonNegativeInt(value, 10_000_000)
      if (parsed === undefined) return { kind: "error", message: "parent-tokens expects an integer from 0 to 10000000." }
      return {
        kind: "update-runtime",
        key: "parent_token_budget",
        label: `Parent token budget ${parsed === 0 ? "default" : parsed}`,
        input: { parent_token_budget: parsed },
      }
    }
    case "child-tokens": {
      const parsed = parseNonNegativeInt(value, 10_000_000)
      if (parsed === undefined) return { kind: "error", message: "child-tokens expects an integer from 0 to 10000000." }
      return {
        kind: "update-runtime",
        key: "child_token_budget",
        label: `Child token budget ${parsed === 0 ? "default" : parsed}`,
        input: { child_token_budget: parsed },
      }
    }
    case "parent-usd": {
      const parsed = parseNonNegativeNumber(value, 1000)
      if (parsed === undefined) return { kind: "error", message: "parent-usd expects a number from 0 to 1000." }
      return {
        kind: "update-runtime",
        key: "parent_cost_budget_usd",
        label: `Parent USD budget ${parsed === 0 ? "unlimited" : `$${parsed}`}`,
        input: { parent_cost_budget_usd: parsed },
      }
    }
    case "child-usd": {
      const parsed = parseNonNegativeNumber(value, 1000)
      if (parsed === undefined) return { kind: "error", message: "child-usd expects a number from 0 to 1000." }
      return {
        kind: "update-runtime",
        key: "child_cost_budget_usd",
        label: `Child USD budget ${parsed === 0 ? "unlimited" : `$${parsed}`}`,
        input: { child_cost_budget_usd: parsed },
      }
    }
    case "allow-unpriced": {
      const parsed = parseBooleanToggle(value)
      if (parsed === undefined) return { kind: "error", message: "allow-unpriced expects on or off." }
      return {
        kind: "update-runtime",
        key: "allow_unpriced_models",
        label: `Allow unpriced models ${parsed ? "on" : "off"}`,
        input: { allow_unpriced_models: parsed },
      }
    }
    case "lazy-mcp": {
      const parsed = parseBooleanToggle(value)
      if (parsed === undefined) return { kind: "error", message: "lazy-mcp expects on or off." }
      return {
        kind: "update-runtime",
        key: "mcp_lazy_discovery",
        label: `Lazy MCP discovery ${parsed ? "on" : "off"}`,
        input: { mcp_lazy_discovery: parsed },
      }
    }
    case "lazy-threshold": {
      const parsed = parseNonNegativeInt(value, 500)
      if (parsed === undefined) return { kind: "error", message: "lazy-threshold expects an integer from 0 to 500." }
      return {
        kind: "update-runtime",
        key: "mcp_lazy_threshold",
        label: `Lazy MCP threshold ${parsed === 0 ? "default (24)" : parsed}`,
        input: { mcp_lazy_threshold: parsed },
      }
    }
    case "exthost": {
      const lower = value.toLowerCase()
      if (lower !== "auto" && lower !== "bun" && lower !== "node" && lower !== "disabled") {
        return { kind: "error", message: "exthost expects auto, bun, node, or disabled." }
      }
      return {
        kind: "update-runtime",
        key: "exthost_runtime",
        label: `Extension host runtime ${lower}`,
        input: { exthost_runtime: lower },
      }
    }
    case "legacy-skills":
    case "include-legacy-user-skill-roots": {
      const parsed = parseBooleanToggle(value)
      if (parsed === undefined) return { kind: "error", message: "legacy-skills expects on or off." }
      return {
        kind: "update-runtime",
        key: "include_legacy_user_skill_roots",
        label: `Legacy user skill roots ${parsed ? "on" : "off"}`,
        input: { include_legacy_user_skill_roots: parsed },
      }
    }
    case "legacy-skill-sources": {
      const lower = value.toLowerCase()
      const sources = ["all", "clear", "none", "default"].includes(lower)
        ? []
        : value
            .split(",")
            .map((item) => item.trim().toLowerCase())
            .filter(Boolean)
      return {
        kind: "update-runtime",
        key: "legacy_skill_sources",
        label: sources.length > 0 ? `Legacy skill sources ${sources.join(", ")}` : "Legacy skill sources cleared (all)",
        input: { legacy_skill_sources: sources },
      }
    }
    default:
      return {
        kind: "error",
        message: `Unknown setting "${key}". Run /settings to inspect supported keys.`,
      }
  }
}

export function formatRuntimeSettingsSummary(
  policy: ExecutionPolicySettingsView,
  runtime: RuntimeSettingsView,
): string {
  const overrides = new Set(runtime.env_overrides ?? [])
  const pin = (key: string) => (overrides.has(key) ? " [pinned by environment]" : "")
  const policyPin = (pinned: boolean) => (pinned ? " [pinned by environment]" : "")
  const legacyRootsEnabled =
    runtime.effective_include_legacy_user_skill_roots
    ?? runtime.include_legacy_user_skill_roots
    ?? true
  const legacySources =
    runtime.effective_legacy_skill_sources
    ?? runtime.legacy_skill_sources
    ?? []

  return [
    "LIVE SETTINGS (applied immediately, no restart needed)",
    "",
    "Execution Policy:",
    `  default-policy        ${policy.default_policy}`,
    `  auto-edit             ${policy.effective_allow_auto_edit ? "on" : "off"}${policyPin(policy.env_allow_auto_edit)}`,
    `  autonomous            ${policy.effective_allow_autonomous ? "on" : "off"}${policyPin(policy.env_allow_autonomous)}`,
    "",
    "Sandbox & Isolation:",
    `  sandbox-network       ${runtime.effective_shell_sandbox_network}${pin("shell_sandbox_network")}`,
    `  sandbox-provider      ${runtime.effective_sandbox_provider}${pin("sandbox_provider")}`,
    `  mcp-sandbox           ${runtime.effective_mcp_stdio_sandbox}${pin("mcp_stdio_sandbox")}`,
    "",
    "Models & Context:",
    `  architect-model       ${runtime.effective_architect_model || "(primary session model)"}${pin("architect_model")}`,
    `  editor-model          ${runtime.effective_editor_model || "(primary session model)"}${pin("editor_model")}`,
    `  prompt-caching        ${runtime.effective_prompt_caching ? "on" : "off"}${pin("prompt_caching")}`,
    `  compaction-summarizer ${runtime.effective_session_compaction_summarizer ? "on" : "off"}${pin("session_compaction_summarizer")}`,
    "",
    "Budgets & Guardrails:",
    `  parent-tokens         ${runtime.effective_parent_token_budget.toLocaleString()}${runtime.parent_token_budget === 0 ? " (default)" : ""}${pin("parent_token_budget")}`,
    `  child-tokens          ${runtime.effective_child_token_budget.toLocaleString()}${runtime.child_token_budget === 0 ? " (default)" : ""}${pin("child_token_budget")}`,
    `  parent-usd            ${runtime.effective_parent_cost_budget_usd > 0 ? `$${runtime.effective_parent_cost_budget_usd}` : "unlimited"}${pin("parent_cost_budget_usd")}`,
    `  child-usd             ${runtime.effective_child_cost_budget_usd > 0 ? `$${runtime.effective_child_cost_budget_usd}` : "unlimited"}${pin("child_cost_budget_usd")}`,
    `  allow-unpriced        ${runtime.effective_allow_unpriced_models ? "on" : "off"}${pin("allow_unpriced_models")}`,
    "",
    "MCP & Extensions:",
    `  lazy-mcp              ${runtime.effective_mcp_lazy_discovery ? "on" : "off"}${pin("mcp_lazy_discovery")}`,
    `  lazy-threshold        ${runtime.effective_mcp_lazy_threshold}${runtime.mcp_lazy_threshold === 0 ? " (default)" : ""}${pin("mcp_lazy_threshold")}`,
    `  exthost               ${runtime.effective_exthost_runtime}${pin("exthost_runtime")}`,
    "",
    "Skills Discovery:",
    `  legacy-skills         ${legacyRootsEnabled ? "on" : "off"}${pin("include_legacy_user_skill_roots")}`,
    `  legacy-skill-sources  ${legacySources.length > 0 ? legacySources.join(", ") : "all"}${pin("legacy_skill_sources")}`,
    "",
    "Examples:",
    "  /settings auto-edit on · /settings legacy-skills off · /settings lazy-mcp on · /settings reset",
  ].join("\n")
}

import { describe, expect, test } from "bun:test"
import { filterModelCatalog, filterModelProviders, formatLocalCliBadge, formatModelCatalogCostBadge, formatModelCatalogContextBadge, mergeProvidersWithLocalCli, moveProviderPickerScope, PERSON_HARNESS_CATALOG, prioritizeModelProviders, providerConnectionGuidance, providerPickerScopeLabel, providerPickerScopes, safeModelCatalogText, type ModelCatalogEntry, type ModelProvider } from "./model-providers"

const providers: ModelProvider[] = [
  { id: "meta", name: "Meta Model API", description: "Muse Wonder and Muse Spark · OpenAI Responses API", protocol: "openai-responses", base_url: "https://api.meta.ai/v1", environment_key: "MODEL_API_KEY", documentation_url: "https://dev.meta.ai/docs/coding-agents", requires_api_key: true },
  { id: "anthropic", name: "Anthropic", description: "Claude models", protocol: "anthropic", base_url: "https://api.anthropic.com/v1", environment_key: "ANTHROPIC_API_KEY", requires_api_key: true },
  { id: "deepseek", name: "DeepSeek", description: "OpenAI-compatible Chat Completions", protocol: "openai-compatible", base_url: "https://api.deepseek.com/v1", environment_key: "DEEPSEEK_API_KEY", requires_api_key: true },
  { id: "ollama", name: "Ollama", description: "Local models", protocol: "openai-compatible", base_url: "http://127.0.0.1:11434/v1", environment_key: "", requires_api_key: false },
]

describe("model provider picker", () => {
  test("explains OpenCode Go credential requirements without adding noise for other providers", () => {
    const go: ModelProvider = {
      id: "opencode-go",
      name: "OpenCode Go",
      description: "OpenCode Go",
      protocol: "openai-compatible",
      base_url: "https://opencode.ai/inference/go/openai/v1",
      environment_key: "OPENCODE_API_KEY",
      documentation_url: "https://opencode.ai/v2/docs/console/go/",
      requires_api_key: true,
    }
    expect(providerConnectionGuidance(go)).toContain("fresh OpenCode Console API key")
    expect(providerConnectionGuidance(go)).toContain("cannot reuse the OpenCode CLI login")
    expect(providerConnectionGuidance(providers[0])).toBeUndefined()
  })

  test("shows all options when the query is empty", () => {
    expect(filterModelProviders(providers, " ")).toEqual(providers)
  })

  test("matches provider names and IDs without case sensitivity", () => {
    expect(filterModelProviders(providers, "DEEP").map(({ id }) => id)).toEqual(["deepseek"])
  })

  test("tolerates short typos and ranks exact names ahead of fuzzy matches", () => {
    expect(filterModelProviders(providers, "anthorpic").map(({ id }) => id)).toEqual(["anthropic"])
    expect(filterModelProviders(providers, "muse wonder").map(({ id }) => id)).toEqual(["meta"])
    expect(filterModelProviders(providers, "deepseak").map(({ id }) => id)).toEqual(["deepseek"])
    const closeMatch: ModelProvider = {
      ...providers[0],
      id: "museai",
      name: "MuseAI",
      description: "Compatible model API",
    }
    expect(filterModelProviders([closeMatch, providers[0]], "muse").map(({ id }) => id)).toEqual(["meta", "museai"])
  })

  test("rejects oversized fragments without computing edit distance", () => {
    expect(filterModelProviders(providers, "x".repeat(4_096))).toEqual([])
  })

  test("matches protocol, environment variable, and description", () => {
    expect(filterModelProviders(providers, "muse").map(({ id }) => id)).toEqual(["meta"])
    expect(filterModelProviders(providers, "MODEL_API_KEY").map(({ id }) => id)).toEqual(["meta"])
    expect(filterModelProviders(providers, "anthropic_api_key").map(({ id }) => id)).toEqual(["anthropic"])
    expect(filterModelProviders(providers, "local models").map(({ id }) => id)).toEqual(["ollama"])
    expect(filterModelProviders(providers, "chat completions").map(({ id }) => id)).toEqual(["deepseek"])
  })

  test("puts the active and configured providers before the rest without mutating the catalog", () => {
    const ordered = prioritizeModelProviders(providers, "deepseek", new Set(["meta"]))
    expect(ordered.map(({ id }) => id)).toEqual(["deepseek", "meta", "anthropic", "ollama"])
    expect(providers.map(({ id }) => id)).toEqual(["meta", "anthropic", "deepseek", "ollama"])
  })

  test("groups compatible, specialized, local, and connected providers without losing search", () => {
    expect(filterModelProviders(providers, "", "specialized").map(({ id }) => id)).toEqual(["meta", "anthropic"])
    expect(filterModelProviders(providers, "", "compatible").map(({ id }) => id)).toEqual(["deepseek", "ollama"])
    expect(filterModelProviders(providers, "", "local").map(({ id }) => id)).toEqual(["ollama"])
    expect(filterModelProviders(providers, "", "local", new Set(), { deepseek: { base_url: "http://localhost:8000/v1" } }).map(({ id }) => id)).toEqual(["deepseek", "ollama"])
    expect(filterModelProviders(providers, "deep", "compatible").map(({ id }) => id)).toEqual(["deepseek"])
    expect(filterModelProviders(providers, "", "configured", new Set(["meta", "ollama"])).map(({ id }) => id)).toEqual(["meta", "ollama"])
  })

  test("exposes stable labels and keyboard cycling order for provider groups", () => {
    expect(providerPickerScopes).toEqual(["all", "configured", "local", "specialized", "compatible"])
    expect(providerPickerScopeLabel("configured")).toBe("Configured")
    expect(providerPickerScopeLabel("specialized")).toBe("Specialized APIs")
    expect(moveProviderPickerScope("all", 1)).toBe("configured")
    expect(moveProviderPickerScope("compatible", 1)).toBe("all")
    expect(moveProviderPickerScope("all", -1)).toBe("compatible")
  })
})

describe("provider model picker", () => {
  const models: ModelCatalogEntry[] = [
    { id: "muse-wonder-1.0", name: "muse-wonder-1.0" },
    { id: "muse-spark-1.3", name: "muse-spark-1.3" },
    { id: "claude-sonnet-4", name: "Claude Sonnet 4" },
    { id: "gpt-5-codex", name: "GPT-5 Codex" },
  ]

  test("filters by model ID and display name", () => {
    expect(filterModelCatalog(models, "WONDER").map(({ id }) => id)).toEqual(["muse-wonder-1.0"])
    expect(filterModelCatalog(models, "CODEX").map(({ id }) => id)).toEqual(["gpt-5-codex"])
    expect(filterModelCatalog(models, "sonnet").map(({ id }) => id)).toEqual(["claude-sonnet-4"])
  })

  test("matches transposed characters and ranks exact model prefixes first", () => {
    const candidates = [
      ...models,
      { id: "muse-wonder-1-preview", name: "Muse Wonder Preview" },
      { id: "musa-wonder-1-preview", name: "Musa Wonder Preview" },
      { id: "claude-sonnet-4-5", name: "Claude Sonnet 4.5" },
    ]
    expect(filterModelCatalog(candidates, "muse wonder").map(({ id }) => id)).toEqual([
      "muse-wonder-1.0",
      "muse-wonder-1-preview",
      "musa-wonder-1-preview",
    ])
    expect(filterModelCatalog(candidates, "claud sonnet").map(({ id }) => id)).toEqual([
      "claude-sonnet-4",
      "claude-sonnet-4-5",
    ])
    expect(filterModelCatalog(candidates, "muse-wodner").map(({ id }) => id)).toEqual([
      "muse-wonder-1.0",
      "muse-wonder-1-preview",
      "musa-wonder-1-preview",
    ])
  })

  test("keeps all models for an empty query", () => {
    expect(filterModelCatalog(models, " ")).toEqual(models)
  })

  test("removes terminal control and bidirectional formatting characters from labels", () => {
    expect(safeModelCatalogText("safe\u001b[2J\u202Ename\u009b")).toBe("safe[2Jname")
  })

  test("formats pinned schedule rates as a model picker badge", () => {
    expect(formatModelCatalogCostBadge({ id: "x", name: "x" })).toBe("")
    expect(formatModelCatalogCostBadge({
      id: "claude-haiku-4-5",
      name: "Haiku",
      input_per_mtok: 1,
      output_per_mtok: 5,
      cost_unit: "usd_per_million_tokens",
    })).toBe("1/5 $/MTok in/out (pinned)")
  })

  test("formats curated context windows as a model picker badge", () => {
    expect(formatModelCatalogContextBadge({ id: "x", name: "x" })).toBe("")
    expect(formatModelCatalogContextBadge({ id: "x", name: "x", context_tokens: 0 })).toBe("")
    expect(formatModelCatalogContextBadge({ id: "x", name: "x", context_tokens: 200_000 })).toBe("200k ctx (pinned)")
    expect(formatModelCatalogContextBadge({ id: "x", name: "x", context_tokens: 1_000_000 })).toBe("1M ctx (pinned)")
    expect(formatModelCatalogContextBadge({ id: "x", name: "x", context_tokens: 1_048_576 })).toBe("1.05M ctx (pinned)")
  })

  test("merges installed local CLI harnesses into /connect and Local/Configured scopes", () => {
    const apiProviders: ModelProvider[] = [
      {
        id: "anthropic",
        name: "Anthropic",
        description: "Anthropic Messages API",
        protocol: "anthropic",
        base_url: "https://api.anthropic.com",
        environment_key: "ANTHROPIC_API_KEY",
        requires_api_key: true,
      },
      {
        id: "gemini",
        name: "Google Gemini",
        description: "Google Gemini HTTP API",
        protocol: "gemini",
        base_url: "https://generativelanguage.googleapis.com/v1beta",
        environment_key: "GEMINI_API_KEY",
        requires_api_key: true,
      },
      {
        id: "opencode",
        name: "OpenCode",
        description: "OpenAI-compatible Chat Completions API",
        protocol: "openai-compatible",
        base_url: "https://opencode.ai/inference/v1",
        environment_key: "OPENCODE_API_KEY",
        requires_api_key: true,
      },
    ]
    const cliProviders = [
      {
        id: "claude-code",
        name: "Claude Code",
        exec: "claude",
        protocol: "stream-json",
        installed: true,
        version: "2.1.322",
        auth_probe_present: true,
        auth_state: "verified" as const,
        auth_method: "claude.ai",
        account_mode: "max",
        permission_modes: ["ask", "accept-edits", "plan", "bypass"],
        session_resume_verified: true,
        usage_reporting: "adapter-reported",
        launchable: true,
      },
      {
        id: "opencode",
        name: "OpenCode",
        exec: "opencode",
        protocol: "acp",
        installed: true,
        version: "2.4.1",
        auth_probe_present: true,
        auth_state: "probe-present" as const,
        permission_modes: ["ask"],
        session_resume_verified: true,
        usage_reporting: "adapter-reported",
        launchable: true,
      },
      {
        id: "agy",
        name: "Antigravity CLI",
        exec: "agy",
        protocol: "acp",
        installed: true,
        version: "1.5.30",
        auth_probe_present: true,
        auth_state: "probe-present" as const,
        permission_modes: ["ask", "accept-edits", "plan", "bypass"],
        session_resume_verified: true,
        usage_reporting: "adapter-reported",
        launchable: true,
      },
      {
        id: "cursor-agent",
        name: "Cursor Agent",
        exec: "cursor-agent",
        protocol: "cursor-stream-json",
        installed: true,
        version: "2026.09",
        auth_probe_present: true,
        auth_state: "verified" as const,
        permission_modes: ["ask", "plan", "bypass"],
        session_resume_verified: false,
        usage_reporting: "unknown",
        launchable: true,
      },
    ]
    const merged = mergeProvidersWithLocalCli(apiProviders, cliProviders, "claude-code", [])
    expect(merged.providers[0]?.id).toBe("claude-code")
    expect(merged.providers[0]?.protocol).toBe("installed-cli")
    expect(merged.providers.filter((item) => item.id === "opencode").length).toBe(1)
    expect(merged.providers.some((item) => item.id === "gemini" && item.protocol === "gemini")).toBe(true)
    expect(merged.configuredProviders).toContain("claude-code")
    expect(merged.configuredProviders).toContain("opencode")
    expect(merged.configuredProviders).toContain("agy")
    expect(merged.configuredProviders).toContain("cursor-agent")

    const localOnly = filterModelProviders(merged.providers, "", "local", new Set(merged.configuredProviders))
    expect(localOnly.map((item) => item.id)).toEqual(["claude-code", "opencode", "agy", "cursor-agent"])

    expect(formatLocalCliBadge(cliProviders[0]!)).toBe("CLI · MAX")
    expect(formatLocalCliBadge(cliProviders[1]!)).toBe("CLI · ready")
    expect(formatLocalCliBadge(cliProviders[2]!)).toBe("CLI · ready")
    expect(formatLocalCliBadge(cliProviders[3]!)).toBe("CLI · verified")
    expect(providerConnectionGuidance(merged.providers[0]!)).toContain("no API key needed")
    const agyEntry = merged.providers.find((item) => item.id === "agy")!
    expect(providerConnectionGuidance(agyEntry)).toContain("agy acp")
    expect(
      providerConnectionGuidance({
        ...agyEntry,
        cli_status: { ...cliProviders[2]!, auth_state: "signed-out" },
      }),
    ).toContain("agy login")
  })

  test("exposes agy, copilot-cli, cursor-agent, muse, and custom in PERSON_HARNESS_CATALOG without gemini-cli", () => {
    const ids = PERSON_HARNESS_CATALOG.map((item) => item.id)
    expect(ids).toContain("agy")
    expect(ids).toContain("copilot-cli")
    expect(ids).toContain("cursor-agent")
    expect(ids).toContain("muse")
    expect(ids).toContain("custom")
    expect(ids).not.toContain("gemini-cli" as never)
  })

  test("formats verified Muse Code subscription badge and connection guidance", () => {
    const museStatus = {
      id: "muse",
      name: "Muse Code",
      exec: "muse",
      protocol: "acp",
      installed: true,
      version: "Muse Code 1.5.1",
      auth_probe_present: true,
      auth_state: "verified" as const,
      auth_method: "meta-oauth",
      account_mode: "subscription",
      permission_modes: ["ask", "plan", "bypass"],
      session_resume_verified: true,
      usage_reporting: "unknown",
      launchable: true,
    }
    expect(formatLocalCliBadge(museStatus)).toBe("CLI · SUBSCRIPTION")
    expect(formatLocalCliBadge({ ...museStatus, account_mode: "" })).toBe("CLI · Meta")
    const merged = mergeProvidersWithLocalCli([], [museStatus], "muse", [])
    expect(merged.configuredProviders).toContain("muse")
    expect(providerConnectionGuidance(merged.providers[0]!)).toContain("active subscription")
    expect(
      providerConnectionGuidance({
        ...merged.providers[0]!,
        cli_status: { ...museStatus, auth_state: "signed-out" },
      }),
    ).toContain("muse login")
  })
})

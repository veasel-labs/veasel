import { describe, expect, test } from "bun:test"
import {
  DEFAULT_EXECUTION_POLICY_RESET,
  DEFAULT_RUNTIME_SETTINGS_RESET,
  formatRuntimeSettingsSummary,
  parseSettingsCommand,
} from "./live-settings"

describe("parseSettingsCommand", () => {
  test("parses empty and reset commands", () => {
    expect(parseSettingsCommand("")).toEqual({ kind: "show" })
    expect(parseSettingsCommand("   ")).toEqual({ kind: "show" })
    expect(parseSettingsCommand("reset")).toEqual({ kind: "reset" })
  })

  test("parses execution policy toggles and default policy", () => {
    expect(parseSettingsCommand("auto-edit on")).toEqual({
      kind: "update-policy",
      label: "Auto-edit on",
      input: { allow_auto_edit: true },
    })
    expect(parseSettingsCommand("autonomous off")).toEqual({
      kind: "update-policy",
      label: "Autonomous off",
      input: { allow_autonomous: false },
    })
    expect(parseSettingsCommand("default-policy sandbox-auto")).toEqual({
      kind: "update-policy",
      label: "Default policy sandbox-auto",
      input: { default_policy: "sandbox-auto" },
    })
  })

  test("parses runtime settings toggles, numbers, and models", () => {
    expect(parseSettingsCommand("sandbox-network allow")).toEqual({
      kind: "update-runtime",
      key: "shell_sandbox_network",
      label: "Sandbox network allow",
      input: { shell_sandbox_network: "allow" },
    })
    expect(parseSettingsCommand("lazy-mcp off")).toEqual({
      kind: "update-runtime",
      key: "mcp_lazy_discovery",
      label: "Lazy MCP discovery off",
      input: { mcp_lazy_discovery: false },
    })
    expect(parseSettingsCommand("lazy-threshold 32")).toEqual({
      kind: "update-runtime",
      key: "mcp_lazy_threshold",
      label: "Lazy MCP threshold 32",
      input: { mcp_lazy_threshold: 32 },
    })
    expect(parseSettingsCommand("architect-model claude-opus-4-5")).toEqual({
      kind: "update-runtime",
      key: "architect_model",
      label: "Architect model claude-opus-4-5",
      input: { architect_model: "claude-opus-4-5" },
    })
    expect(parseSettingsCommand("architect-model clear")).toEqual({
      kind: "update-runtime",
      key: "architect_model",
      label: "Architect model cleared",
      input: { architect_model: "" },
    })
    expect(parseSettingsCommand("parent-usd 12.5")).toEqual({
      kind: "update-runtime",
      key: "parent_cost_budget_usd",
      label: "Parent USD budget $12.5",
      input: { parent_cost_budget_usd: 12.5 },
    })
    expect(parseSettingsCommand("exthost disabled")).toEqual({
      kind: "update-runtime",
      key: "exthost_runtime",
      label: "Extension host runtime disabled",
      input: { exthost_runtime: "disabled" },
    })
  })

  test("returns actionable errors for invalid keys or values", () => {
    expect(parseSettingsCommand("sandbox-network open").kind).toBe("error")
    expect(parseSettingsCommand("lazy-threshold 999").kind).toBe("error")
    expect(parseSettingsCommand("unknown-key on").kind).toBe("error")
    expect(parseSettingsCommand("auto-edit").kind).toBe("error")
    expect(DEFAULT_EXECUTION_POLICY_RESET.default_policy).toBe("ask")
    expect(DEFAULT_RUNTIME_SETTINGS_RESET.shell_sandbox_network).toBe("deny")
  })
})

describe("formatRuntimeSettingsSummary", () => {
  test("renders current settings and environment pins without env-var instructions", () => {
    const output = formatRuntimeSettingsSummary(
      {
        allow_auto_edit: true,
        allow_autonomous: false,
        default_policy: "auto-edit",
        effective_allow_auto_edit: true,
        effective_allow_autonomous: false,
        env_allow_auto_edit: false,
        env_allow_autonomous: false,
      },
      {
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
        effective_shell_sandbox_network: "allow",
        effective_sandbox_provider: "os",
        effective_mcp_stdio_sandbox: "auto",
        effective_architect_model: "",
        effective_editor_model: "",
        effective_prompt_caching: true,
        effective_session_compaction_summarizer: true,
        effective_parent_token_budget: 1048576,
        effective_child_token_budget: 262144,
        effective_parent_cost_budget_usd: 0,
        effective_child_cost_budget_usd: 0,
        effective_allow_unpriced_models: true,
        effective_mcp_lazy_discovery: true,
        effective_mcp_lazy_threshold: 24,
        effective_exthost_runtime: "auto",
        env_overrides: ["shell_sandbox_network"],
      },
    )
    expect(output).toContain("LIVE SETTINGS")
    expect(output).toContain("auto-edit             on")
    expect(output).toContain("sandbox-network       allow [pinned by environment]")
    expect(output).toContain("/settings reset")
    expect(output).not.toContain("VEASEL_")
  })
})

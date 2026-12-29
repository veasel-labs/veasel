/** @jsxImportSource @opentui/solid */
import type { useDialog } from "../ui/dialog"
import type { ApiCliProvider } from "../../api-client"
import { safeModelCatalogText } from "../../model-providers"
import { openDialogSelect } from "../ui/dialog-select"

function authSummary(provider: ApiCliProvider): string {
  if (provider.auth_state === "verified") {
    if (provider.auth_method === "claude.ai") {
      const plan = provider.account_mode ? ` · ${provider.account_mode.toUpperCase()} plan` : ""
      return `signed in with Claude.ai${plan}; quota unknown`
    }
    if (provider.auth_method === "chatgpt") return "signed in with ChatGPT; plan and quota unknown"
    if (provider.auth_method === "meta-oauth") {
      const plan = provider.account_mode === "subscription"
        ? " · subscription"
        : provider.account_mode
          ? ` · ${provider.account_mode.toUpperCase()}`
          : ""
      return `signed in with Meta account${plan}; quota unknown`
    }
    if (provider.auth_method === "api-key") return "CLI reports API-key auth; billing and quota unknown"
    if (provider.auth_method === "console") return "signed in with Claude Console; quota unknown"
    return "sign-in verified by native CLI; plan and quota unknown"
  }
  if (provider.auth_state === "signed-out") {
    if (provider.id === "agy") return "native CLI reports signed out (run `agy login`)"
    if (provider.id === "muse") return "native CLI reports signed out (run `muse login`)"
    return "native CLI reports signed out"
  }
  if (provider.auth_error === "status-command-timeout") return "sign-in check timed out; state unknown"
  if (provider.auth_error) return "native sign-in check failed; state unknown"
  if (provider.auth_state === "probe-present") {
    if (provider.id === "agy") return "credentials detected (`agy acp` ready); sign-in unverified"
    if (provider.id === "muse") return "credentials detected (`muse acp` ready); sign-in unverified"
    return "credentials detected; sign-in unverified"
  }
  if (provider.auth_state === "probe-missing") {
    if (provider.id === "agy") return "no credential file detected; sign in with `agy login`"
    if (provider.id === "muse") return "no credential file detected; sign in with `muse login`"
    return "no credential file detected; sign-in may still use another method"
  }
  return "sign-in state unknown"
}

export type CliProviderOptionsConfig = {
  includeCustom?: boolean
  customCommand?: string
  cliFlags?: string[]
}

export function cliProviderOptions(
  providers: ApiCliProvider[],
  permissionMode = "ask",
  config?: CliProviderOptionsConfig,
) {
  const installed = providers.filter((provider) => provider.installed)
  const defaultOption = {
    title: "Default model provider",
    value: "",
    description: "Use the configured Veasel model provider for this session.",
    searchText: "default model HTTP provider",
  }
  const customOption = config?.includeCustom
    ? [
        {
          title: "Custom Harness Command",
          value: "custom",
          description: config.customCommand
            ? `command: ${safeModelCatalogText(config.customCommand)}${config.cliFlags?.length ? ` · flags: ${safeModelCatalogText(config.cliFlags.join(" "))}` : ""}`
            : "Configure a custom argv-safe CLI binary and flags (e.g. via /people)",
          searchText: `custom harness command flags ${config.customCommand ?? ""}`,
          disabled: false,
        },
      ]
    : []
  if (installed.length === 0) {
    return [
      defaultOption,
      ...customOption,
      {
        title: "No installed CLI providers detected",
        value: "__none__",
        description: "Install Claude Code, Codex, OpenCode, Antigravity CLI (agy), Copilot, Cursor Agent, or Muse and reopen this picker.",
        disabled: true,
      },
    ]
  }
  return [
    defaultOption,
    ...installed.map((provider) => {
      const mode = permissionMode
      const supportsMode = provider.permission_modes.includes(mode)
      // Cursor remains unavailable unless the backend explicitly reports the
      // newer launch contract; older servers omit these optional fields.
      const launchable = provider.id === "cursor-agent"
        ? provider.launchable === true
        : provider.launchable !== false
      const protocolHint =
        provider.id === "agy"
          ? "agy acp / agy login"
          : provider.id === "copilot-cli"
            ? "copilot --acp"
            : provider.id === "muse"
              ? "muse acp / muse login"
              : provider.protocol
      return {
        title: provider.name,
        value: provider.id,
        description: [
          safeModelCatalogText(provider.version) || "version unavailable",
          authSummary(provider),
          `permissions: ${provider.permission_modes.join(", ") || "none"}`,
          ...(provider.launch_reason
            ? [safeModelCatalogText(provider.launch_reason)]
            : provider.id === "cursor-agent" && !launchable
              ? ["Veasel has not verified Cursor ACP authentication and permission handling."]
              : []),
          ...(!supportsMode && launchable ? [`unavailable in ${mode} mode`] : []),
        ].join(" · "),
        searchText: `${provider.id} ${provider.name} ${provider.exec} ${provider.protocol} ${protocolHint}`,
        disabled: !supportsMode || !launchable,
      }
    }),
    ...customOption,
  ]
}

export function openCliProviderDialog(
  dialog: ReturnType<typeof useDialog>,
  props: {
    providers: ApiCliProvider[]
    current?: string
    permissionMode?: string
    includeCustom?: boolean
    customCommand?: string
    cliFlags?: string[]
    onSelect: (provider: string) => void
    onCancel?: () => void
  },
) {
  openDialogSelect(dialog, {
    title: "Choose session runner",
    placeholder: "Filter installed CLI providers…",
    size: "large",
    current: props.current ?? "",
    options: cliProviderOptions(props.providers, props.permissionMode, {
      includeCustom: props.includeCustom,
      customCommand: props.customCommand,
      cliFlags: props.cliFlags,
    }),
    onSelect: (option) => {
      if (option.value !== "__none__") props.onSelect(option.value)
    },
    onCancel: props.onCancel,
  })
}

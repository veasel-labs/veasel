// Compact provider/model cue for the idle session status line so the operator
// always knows which profile will answer the next prompt.

export type ActiveModelView = {
  active_provider?: string
  active_model?: string
  active_provider_source?: string
  profiles?: Record<string, { model?: string }>
  cli_providers?: Array<{
    id: string
    name: string
    installed: boolean
    launchable?: boolean
    auth_state: string
    account_mode?: string
  }>
}

export function formatActiveModelLabel(view: ActiveModelView): string | undefined {
  const provider = view.active_provider?.trim()
  if (!provider) return undefined
  const model = view.profiles?.[provider]?.model?.trim() || view.active_model?.trim()
  if (!model) return provider
  return `${provider}/${model}`
}

export function formatAutoDetectedCliStatus(view: ActiveModelView): string | undefined {
  if (view.active_provider_source !== "auto-cli") return undefined
  const activeId = view.active_provider?.trim()
  if (!activeId) return undefined
  const cliList = view.cli_providers ?? []
  const activeCli = cliList.find((item) => item.id === activeId)
  const name = activeCli?.name || activeId
  const plan = activeCli?.account_mode ? ` · ${activeCli.account_mode.toUpperCase()}` : ""
  const readyCount = cliList.filter(
    (item) =>
      item.installed
      && item.launchable !== false
      && (item.auth_state === "verified" || item.auth_state === "probe-present"),
  ).length
  const extra = readyCount > 1 ? ` · ${readyCount} local harnesses (/connect to switch)` : " · /connect to switch"
  return `${name} (local CLI${plan})${extra}`
}

export function formatListeningStatus(modelLabel?: string): string {
  if (!modelLabel) return "● connected  ·  listening for activity"
  return `● connected  ·  ${modelLabel}  ·  listening for activity`
}

export type ModelReadinessView = {
  model_ready?: boolean
}

// Only an explicit false from the backend counts: its resolution already
// accounts for saved profiles and environment configuration, while older
// backends omit the field and must not trigger a false setup warning.
export function needsModelSetup(view: ModelReadinessView): boolean {
  return view.model_ready === false
}

export const NO_MODEL_SETUP_GUIDANCE =
  "No model is configured yet; type /connect to add a provider key and pick a model. Prompts will fail until then."

// Server-persisted per-session choices (epic #689). The TUI never keeps its
// own copy: it renders what the session API returns, so the TUI and Desktop
// always show, and resume, the same provider/model/permission.
export type SessionSettingsView = {
  preferred_provider?: string
  preferred_model?: string
  permission_mode?: string
  reasoning_effort?: string
  last_provider?: string
  last_model?: string
}

function targetLabel(provider?: string, model?: string): string {
  const p = provider?.trim() ?? ""
  const m = model?.trim() ?? ""
  if (!p) return ""
  return m ? `${p}/${m}` : p
}

// One compact line: the chosen target and non-default permission mode, plus
// what actually ran last when that differs from the choice (never implied).
export function formatSessionSettings(view: SessionSettingsView): string {
  const parts: string[] = []
  const chosen = targetLabel(view.preferred_provider, view.preferred_model)
  parts.push(chosen || "default model")
  const mode = view.permission_mode?.trim()
  if (mode === "bypass") parts.push("bypass permissions!")
  else if (mode && mode !== "ask") parts.push(mode)
  const effort = view.reasoning_effort?.trim().toLowerCase()
  if (effort && effort !== "default") parts.push(`effort: ${effort}`)
  const last = targetLabel(view.last_provider, view.last_model)
  if (last && last !== chosen) parts.push(`last ran ${last}`)
  return parts.join(" · ")
}

import { isConnectCommand, isModelSettingsCommand } from "../help"
import type { ActiveReviewKind } from "../active-review"
import type { PluginLinkScope, SessionKind } from "../api-client"
import { slashCommands } from "../slash-commands"
import { normalizeThemeAlias } from "../themes"
import { parseTeamworkCommand } from "./teamwork"

/**
 * LiveApp composer slash routing - maps typed `/commands` onto Solid dialogs
 * instead of sending them as chat turns (classic-main parity for the hot path).
 */

export type LiveSlashAction =
  | { kind: "passthrough" }
  | { kind: "connect" }
  | { kind: "models" }
  | { kind: "effort"; value?: string }
  | { kind: "settings"; args: string }
  | { kind: "skills"; filter: string }
  | { kind: "skill-action"; action: "on" | "off" | "run"; key?: string }
  | { kind: "mcp"; filter: string }
  | { kind: "mcp-trust"; trusted: boolean; key?: string }
  | { kind: "mcp-add-wizard" }
  | { kind: "mcp-add"; scope: "user" | "project"; name: string; transport: "stdio" | "streamable-http"; command?: string; args?: string[]; url?: string }
  | { kind: "mcp-configure"; action: "remove" | "enable" | "disable"; scope: "user" | "project"; name: string }
  | { kind: "help"; advanced: boolean }
  | { kind: "theme"; mode: "list" | "cycle" | "id"; id?: string }
  | { kind: "status" }
  | { kind: "usage" }
  | { kind: "reviews"; target?: { kind: ActiveReviewKind; id: string } }
  | { kind: "export" }
  | { kind: "session-list" }
  | { kind: "fork" }
  | { kind: "steer"; directive: string }
  | { kind: "board"; projectId?: string }
  | { kind: "fleet"; subcommand: "list" | "launch"; id?: string }
  | { kind: "node"; subcommand: "list" }
  | { kind: "org" }
  | { kind: "plugins"; filter: string }
  | { kind: "plugin-add"; path?: string; replace: boolean; scope?: PluginLinkScope }
  | { kind: "plugin-scope"; name?: string; scope?: PluginLinkScope }
  | { kind: "plugin-remove"; name: string }
  | { kind: "library"; filter: string }
  | {
      kind: "library-install"
      id?: string
      allowCommunity: boolean
      acceptDangerous: boolean
      update: boolean
    }
  | { kind: "library-remove"; id?: string }
  | { kind: "map"; hint: string }
  | { kind: "history-older" }
  | { kind: "history-hint" }
  | { kind: "runs" }
  | { kind: "agents" }
  | { kind: "delegate"; task: string }
  | { kind: "teamwork-launch"; skipInterview: boolean; prompt: string }
  | { kind: "teamwork-status" }
  | { kind: "teamwork-cancel" }
  | { kind: "studios" }
  | { kind: "people" }
  | { kind: "doctor"; studioId?: string }
  | { kind: "intents"; filter: string }
  | { kind: "projects"; filter: string }
  | { kind: "attention"; filter: string }
  | { kind: "assistant" }
  | { kind: "assistant-message"; content: string }
  | { kind: "assistant-reset" }
  | { kind: "unsupported"; command: string }
  | { kind: "unknown"; command: string }

export type LiveSlashContext = {
  sessionKind?: SessionKind
}

const mcpManageRest =
  /^(add|remove|enable|disable|credential|credentials|oauth|trust|untrust)\b/i

export function splitMcpArgs(raw: string): string[] {
  const args: string[] = []
  const matcher = /"([^"\\]*(?:\\.[^"\\]*)*)"|'([^'\\]*(?:\\.[^'\\]*)*)'|(\S+)/g
  for (const match of raw.matchAll(matcher)) {
    args.push((match[1] ?? match[2] ?? match[3] ?? "").replace(/\\(["'\\])/g, "$1"))
  }
  return args
}

function parseLibraryInstallArgs(raw: string):
  | { ok: true; id?: string; allowCommunity: boolean; acceptDangerous: boolean; update: boolean }
  | { ok: false } {
  const tokens = splitMcpArgs(raw)
  let id: string | undefined
  let allowCommunity = false
  let acceptDangerous = false
  let update = false
  for (const token of tokens) {
    if (token === "--allow-community") {
      allowCommunity = true
      continue
    }
    if (token === "--accept-dangerous") {
      acceptDangerous = true
      continue
    }
    if (token === "--update") {
      update = true
      continue
    }
    if (token.startsWith("-")) return { ok: false }
    if (id !== undefined) return { ok: false }
    id = token
  }
  return { ok: true, id, allowCommunity, acceptDangerous, update }
}

function parsePluginScopeTokens(
  raw: string,
  options: { allowReplace: boolean },
):
  | { ok: true; target?: string; replace: boolean; scope?: PluginLinkScope }
  | { ok: false } {
  const tokens = splitMcpArgs(raw)
  let target: string | undefined
  let replace = false
  let explicitScope: string | undefined
  let requireSocialEnabled = false
  const groupIds: string[] = []
  const projectIds: string[] = []

  const appendCsv = (dest: string[], rawValue: string): boolean => {
    const trimmedRaw = rawValue.trim()
    if (!trimmedRaw) return false
    for (const part of trimmedRaw.split(",")) {
      const normalized = part.trim().toLowerCase()
      if (!normalized) return false
      if (!dest.includes(normalized)) {
        dest.push(normalized)
      }
    }
    return true
  }

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!
    if (options.allowReplace && token === "--replace") {
      replace = true
      continue
    }
    if (token === "--social-only") {
      requireSocialEnabled = true
      continue
    }
    if (token === "--scope" || token.startsWith("--scope=")) {
      const val = token === "--scope" ? tokens[++i] : token.slice("--scope=".length)
      const normalized = val?.trim().toLowerCase()
      if (!normalized || normalized.startsWith("-")) return { ok: false }
      explicitScope = normalized
      continue
    }
    if (token === "--group" || token.startsWith("--group=")) {
      const val = token === "--group" ? tokens[++i] : token.slice("--group=".length)
      if (!val || val.startsWith("-") || !appendCsv(groupIds, val)) return { ok: false }
      continue
    }
    if (token === "--project" || token.startsWith("--project=")) {
      const val = token === "--project" ? tokens[++i] : token.slice("--project=".length)
      if (!val || val.startsWith("-") || !appendCsv(projectIds, val)) return { ok: false }
      continue
    }
    if (token.startsWith("-")) return { ok: false }
    if (target !== undefined) return { ok: false }
    target = token
  }

  const hasScopeFlags =
    explicitScope !== undefined
    || requireSocialEnabled
    || groupIds.length > 0
    || projectIds.length > 0

  let scope: PluginLinkScope | undefined
  if (hasScopeFlags) {
    const resolvedScope =
      explicitScope
      ?? (projectIds.length > 0
        ? "project"
        : groupIds.length > 0
          ? "group"
          : requireSocialEnabled
            ? "social"
            : "global")
    scope = { scope: resolvedScope }
    if (groupIds.length > 0) scope.group_ids = groupIds
    if (projectIds.length > 0) scope.project_ids = projectIds
    if (requireSocialEnabled || resolvedScope === "social") {
      scope.require_social_enabled = true
    }
  }

  return { ok: true, target, replace, scope }
}

function knownSlashName(name: string): boolean {
  return slashCommands.some(
    (command) => command.name === name || name.startsWith(`${command.name} `),
  )
}

/** Resolve a submitted composer line into a LiveApp slash action. */
export function resolveLiveSlash(input: string, context?: LiveSlashContext): LiveSlashAction {
  const content = input.trim()
  if (!content.startsWith("/")) return { kind: "passthrough" }

  const lower = content.toLowerCase()
  if (lower === "/assistant" || lower === "/veasel") {
    return { kind: "assistant" }
  }

  if (context?.sessionKind === "veasel_assistant") {
    if (lower === "/reset") {
      return { kind: "assistant-reset" }
    }
    if (
      lower === "/overview"
      || lower === "/projects" || lower.startsWith("/projects ")
      || lower === "/project" || lower.startsWith("/project ")
      || lower === "/sessions" || lower === "/session"
      || lower === "/config"
      || lower === "/sync-manifest"
      || lower === "/help" || lower.startsWith("/help ") || lower === "/?"
    ) {
      return {
        kind: "assistant-message",
        content: lower === "/?" ? "/help" : content,
      }
    }
  }

  if (content === "/help" || content === "/?") {
    return { kind: "help", advanced: false }
  }
  if (content === "/help advanced") {
    return { kind: "help", advanced: true }
  }
  if (isConnectCommand(content)) return { kind: "connect" }
  if (isModelSettingsCommand(content)) return { kind: "models" }
  if (content === "/effort" || content.startsWith("/effort ")) {
    const value = content === "/effort" ? undefined : content.slice("/effort ".length).trim() || undefined
    return { kind: "effort", ...(value !== undefined ? { value } : {}) }
  }
  if (content === "/settings" || content.startsWith("/settings ")) {
    return { kind: "settings", args: content === "/settings" ? "" : content.slice("/settings ".length).trim() }
  }

  if (content === "/runs" || content === "/history runs") return { kind: "runs" }
  if (content === "/agents") return { kind: "agents" }
  if (content === "/delegate" || content.startsWith("/delegate ")) {
    return { kind: "delegate", task: content === "/delegate" ? "" : content.slice("/delegate ".length).trim() }
  }
  const teamwork = parseTeamworkCommand(content)
  if (teamwork) {
    if (teamwork.action === "status") return { kind: "teamwork-status" }
    if (teamwork.action === "cancel") return { kind: "teamwork-cancel" }
    return {
      kind: "teamwork-launch",
      skipInterview: teamwork.skipInterview,
      prompt: teamwork.prompt,
    }
  }
  if (content === "/history older") return { kind: "history-older" }
  if (/^\/history(?:\s|$)/.test(content)) return { kind: "history-hint" }

  if (content === "/map" || content.startsWith("/map ")) {
    const hint = content === "/map" ? "" : content.slice("/map ".length).trim()
    return { kind: "map", hint }
  }

  if (content === "/skills" || content.startsWith("/skills ")) {
    const filter = content === "/skills" ? "" : content.slice("/skills ".length).trim()
    return { kind: "skills", filter }
  }
  if (content === "/skill") {
    return { kind: "skills", filter: "" }
  }
  if (content.startsWith("/skill ")) {
    const match = /^\/skill\s+(on|off|run)(?:\s+(.+))?$/i.exec(content)
    if (!match) return { kind: "unsupported", command: content }
    const key = match[2]?.trim()
    return { kind: "skill-action", action: match[1]!.toLowerCase() as "on" | "off" | "run", key }
  }

  if (content === "/plugins" || content.startsWith("/plugins ")) {
    const filter = content === "/plugins" ? "" : content.slice("/plugins ".length).trim()
    return { kind: "plugins", filter }
  }
  const pluginAdd = /^\/plugin\s+add(?:\s+([\s\S]*))?$/i.exec(content)
  if (pluginAdd) {
    const parsed = parsePluginScopeTokens(pluginAdd[1]?.trim() ?? "", { allowReplace: true })
    if (!parsed.ok) return { kind: "unsupported", command: content }
    return {
      kind: "plugin-add",
      path: parsed.target,
      replace: parsed.replace,
      ...(parsed.scope ? { scope: parsed.scope } : {}),
    }
  }
  const pluginScope = /^\/plugin\s+scope(?:\s+([\s\S]*))?$/i.exec(content)
  if (pluginScope) {
    const parsed = parsePluginScopeTokens(pluginScope[1]?.trim() ?? "", { allowReplace: false })
    if (!parsed.ok) return { kind: "unsupported", command: content }
    return {
      kind: "plugin-scope",
      name: parsed.target,
      ...(parsed.scope ? { scope: parsed.scope } : {}),
    }
  }
  const pluginRemove = /^\/plugin\s+remove\s+(\S+)$/i.exec(content)
  if (pluginRemove) return { kind: "plugin-remove", name: pluginRemove[1]! }
  if (content === "/plugin" || content.startsWith("/plugin ")) {
    // Bare /plugin opens the managed links dialog; add and removal are explicit.
    return { kind: "plugins", filter: "" }
  }

  if (content === "/library" || content.startsWith("/library ")) {
    const rest = content === "/library" ? "" : content.slice("/library ".length).trim()
    if (!rest) return { kind: "library", filter: "" }
    const listMatch = /^list(?:\s+([\s\S]*))?$/i.exec(rest)
    if (listMatch) return { kind: "library", filter: listMatch[1]?.trim() ?? "" }
    const installMatch = /^install(?:\s+([\s\S]*))?$/i.exec(rest)
    if (installMatch) {
      const parsed = parseLibraryInstallArgs(installMatch[1]?.trim() ?? "")
      if (!parsed.ok) return { kind: "unsupported", command: content }
      return {
        kind: "library-install",
        id: parsed.id,
        allowCommunity: parsed.allowCommunity,
        acceptDangerous: parsed.acceptDangerous,
        update: parsed.update,
      }
    }
    const removeMatch = /^remove(?:\s+([\s\S]*))?$/i.exec(rest)
    if (removeMatch) {
      const arg = removeMatch[1]?.trim() ?? ""
      if (!arg) return { kind: "library-remove", id: undefined }
      const tokens = splitMcpArgs(arg)
      if (tokens.length !== 1 || tokens[0]!.startsWith("-")) {
        return { kind: "unsupported", command: content }
      }
      return { kind: "library-remove", id: tokens[0] }
    }
    return { kind: "library", filter: rest }
  }

  // Approvals: MCP tool calls, patches, shell commands → unified review panel.
  const patchTarget = /^\/patch\s+(?:show|approve|reject)\s+(\S+)$/i.exec(content)
  if (patchTarget) {
    return { kind: "reviews", target: { kind: "patch", id: patchTarget[1]! } }
  }
  const commandTarget = /^\/command\s+(?:show|approve|reject)\s+(\S+)$/i.exec(content)
  if (commandTarget) {
    return { kind: "reviews", target: { kind: "command", id: commandTarget[1]! } }
  }
  const mcpCallTarget = /^\/mcp\s+call\s+(?:show|approve|reject)\s+(\S+)$/i.exec(content)
  if (mcpCallTarget) {
    return { kind: "reviews", target: { kind: "mcp", id: mcpCallTarget[1]! } }
  }
  if (
    content === "/mcp calls"
    || /^\/mcp call\b/i.test(content)
    || content === "/patches"
    || content.startsWith("/patches ")
    || content.startsWith("/patch ")
    || content === "/commands"
    || content.startsWith("/commands ")
    || content.startsWith("/command ")
  ) {
    return { kind: "reviews" }
  }

  if (content === "/mcp" || content.startsWith("/mcp ")) {
    const rest = content === "/mcp" ? "" : content.slice("/mcp ".length).trim()
    if (rest.toLowerCase() === "add") return { kind: "mcp-add-wizard" }
    const addStdio = /^add(?:\s+(user|project))?\s+stdio\s+([a-z0-9][a-z0-9.-]*[a-z0-9]|[a-z0-9])\s+(\S+)(?:\s+([\s\S]+))?$/i.exec(rest)
    if (addStdio) return {
      kind: "mcp-add", scope: addStdio[1]?.toLowerCase() === "project" ? "project" : "user",
      transport: "stdio", name: addStdio[2]!, command: addStdio[3]!, args: addStdio[4] ? splitMcpArgs(addStdio[4]) : [],
    }
    const addHttp = /^add(?:\s+(user|project))?\s+http\s+([a-z0-9][a-z0-9.-]*[a-z0-9]|[a-z0-9])\s+(\S+)$/i.exec(rest)
    if (addHttp) return {
      kind: "mcp-add", scope: addHttp[1]?.toLowerCase() === "project" ? "project" : "user",
      transport: "streamable-http", name: addHttp[2]!, url: addHttp[3]!,
    }
    const configure = /^(remove|enable|disable)(?:\s+(user|project))?\s+([a-z0-9][a-z0-9.-]*[a-z0-9]|[a-z0-9])$/i.exec(rest)
    if (configure) return {
      kind: "mcp-configure", action: configure[1]!.toLowerCase() as "remove" | "enable" | "disable",
      scope: configure[2]?.toLowerCase() === "project" ? "project" : "user", name: configure[3]!,
    }
    const trustMatch = /^\/(?:mcp)\s+(trust|untrust)(?:\s+(.+))?$/i.exec(content)
    if (trustMatch) {
      return {
        kind: "mcp-trust",
        trusted: trustMatch[1]!.toLowerCase() === "trust",
        key: trustMatch[2]?.trim(),
      }
    }
    if (!rest || !mcpManageRest.test(rest)) {
      return { kind: "mcp", filter: rest }
    }
    return { kind: "unsupported", command: content }
  }

  if (content === "/theme") return { kind: "theme", mode: "list" }
  const themeMatch = /^\/theme\s+([a-z][a-z0-9-]*)$/i.exec(content)
  if (themeMatch) {
    const id = themeMatch[1]!.toLowerCase()
    if (id === "reload" || id === "open") {
      return { kind: "unsupported", command: content }
    }
    return { kind: "theme", mode: "id", id: normalizeThemeAlias(id) }
  }

  if (content === "/usage" || content === "/limits") return { kind: "usage" }
  if (content === "/status") return { kind: "status" }
  if (content === "/studios" || content.startsWith("/studios ")) return { kind: "studios" }
  if (content === "/people" || content.startsWith("/people ")) return { kind: "people" }
  if (content === "/doctor" || content.startsWith("/doctor ")) {
    const studioId = content === "/doctor" ? undefined : content.slice("/doctor ".length).trim() || undefined
    return { kind: "doctor", studioId }
  }
  if (content === "/intents" || content.startsWith("/intents ")) {
    const filter = content === "/intents" ? "" : content.slice("/intents ".length).trim()
    return { kind: "intents", filter }
  }
  if (content === "/projects" || content.startsWith("/projects ")) {
    const filter = content === "/projects" ? "" : content.slice("/projects ".length).trim()
    return { kind: "projects", filter }
  }
  if (content === "/attention" || content.startsWith("/attention ")) {
    const filter = content === "/attention" ? "" : content.slice("/attention ".length).trim()
    return { kind: "attention", filter }
  }
  if (content === "/export" || content.startsWith("/export ")) return { kind: "export" }
  if (content === "/sessions" || content === "/session") return { kind: "session-list" }
  if (content === "/fork") return { kind: "fork" }
  if (content === "/steer" || content.startsWith("/steer ")) {
    const directive = content === "/steer" ? "" : content.slice("/steer ".length).trim()
    return { kind: "steer", directive }
  }
  if (content === "/board" || content.startsWith("/board ")) {
    const projectId = content === "/board" ? undefined : content.slice("/board ".length).trim() || undefined
    return { kind: "board", projectId }
  }
  if (content === "/fleet" || content.startsWith("/fleet ")) {
    const rest = content === "/fleet" ? "" : content.slice("/fleet ".length).trim()
    if (!rest || rest.toLowerCase() === "list") {
      return { kind: "fleet", subcommand: "list" }
    }
    const launchMatch = /^launch(?:\s+(\S+))?$/i.exec(rest)
    if (launchMatch) {
      return { kind: "fleet", subcommand: "launch", id: launchMatch[1] }
    }
    return { kind: "fleet", subcommand: "list" }
  }
  if (content === "/node" || content.startsWith("/node ")) {
    return { kind: "node", subcommand: "list" }
  }
  if (content === "/org" || content.startsWith("/org ")) {
    return { kind: "org" }
  }

  if (knownSlashName(content)) {
    return { kind: "unsupported", command: content }
  }
  return { kind: "unknown", command: content }
}

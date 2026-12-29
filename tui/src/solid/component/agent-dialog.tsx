/** @jsxImportSource @opentui/solid */
import type { PluginLinkScope } from "../../api-client"
import type { useDialog } from "../ui/dialog"
import { openDialogSelect } from "../ui/dialog-select"

export type SolidAgent = {
  id: string
  description: string
  name?: string
  kind?: "policy" | "plugin-agent" | "preset"
  plugin_name?: string
  scope?: PluginLinkScope
  system_prompt?: string
  skills?: string[]
  category?: string
}

export type AgentDialogProps = {
  agents: SolidAgent[]
  current?: string
  onSelect: (agent: SolidAgent) => void
  onCancel?: () => void
}

export function formatPluginScopeBadge(scope?: PluginLinkScope): string {
  if (!scope) return "global"
  const kind = scope.scope?.trim().toLowerCase() || ""
  const groups = scope.group_ids?.filter((item) => item.trim().length > 0) ?? []
  const projects = scope.project_ids?.filter((item) => item.trim().length > 0) ?? []
  const parts: string[] = []
  if (kind === "social" || scope.require_social_enabled) {
    parts.push("social-only")
  }
  if (groups.length > 0) {
    parts.push(`group:${groups.join(",")}`)
  } else if (kind === "group") {
    parts.push("group")
  }
  if (projects.length > 0) {
    parts.push(`project:${projects.join(",")}`)
  } else if (kind === "project") {
    parts.push("project")
  }
  if (parts.length > 0) return parts.join(" · ")
  if (kind && kind !== "global") return kind
  return "global"
}

/** Demo agents for Solid shell / tests (Veasel-owned labels). */
export function demoAgents(): SolidAgent[] {
  return [
    { id: "build", description: "Default coding agent for implementation work" },
    { id: "plan", description: "Read-only planning and design exploration" },
    { id: "review", description: "Focused review of diffs and risk" },
  ]
}

export function formatSolidAgentTitle(agent: SolidAgent): string {
  if (agent.kind === "plugin-agent") {
    const label = agent.name?.trim() || agent.id
    const scopeBadge = formatPluginScopeBadge(agent.scope)
    const pluginPart = agent.plugin_name?.trim()
      ? `plugin:${agent.plugin_name.trim()} · ${scopeBadge}`
      : scopeBadge
    return `${label} [${pluginPart}]`
  }
  if (agent.kind === "preset") {
    const label = agent.name?.trim() || agent.id
    return `${label} [preset]`
  }
  return agent.id
}

export function openAgentDialog(
  dialog: ReturnType<typeof useDialog>,
  props: AgentDialogProps,
) {
  openDialogSelect(dialog, {
    title: "Select agent",
    placeholder: "Filter agents…",
    size: "large",
    current: props.current,
    options: props.agents.map((agent) => {
      const title = formatSolidAgentTitle(agent)
      return {
        title,
        value: agent.id,
        description: agent.description,
        category: agent.category,
        searchText: `${agent.id} ${title} ${agent.plugin_name ?? ""} ${agent.description} ${(agent.skills ?? []).join(" ")}`,
      }
    }),
    onSelect: (option) => {
      const agent = props.agents.find((item) => item.id === option.value)
      if (agent) props.onSelect(agent)
    },
    onCancel: props.onCancel,
  })
}

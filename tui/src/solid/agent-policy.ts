import type { ApiPluginAgentView, ApiPreset, PluginLinkScope } from "../api-client"
import type { SolidAgent } from "./component/agent-dialog"

/**
 * LiveApp "agents" map to Veasel per-turn `execution_policy` values
 * (`ask` | `auto-edit` | `sandbox-auto`). OpenCode build/plan/review labels
 * stay on the fixture shell demos.
 */
export const EXECUTION_POLICY_AGENTS: SolidAgent[] = [
  {
    id: "ask",
    description: "Ask before file edits, shell, and MCP (default)",
  },
  {
    id: "auto-edit",
    description: "Auto-apply file edits; still ask for shell and MCP",
  },
  {
    id: "sandbox-auto",
    description: "Auto edits + sandboxed shell when the OS sandbox wraps",
  },
]

export type ExecutionPolicyId = "ask" | "auto-edit" | "sandbox-auto"

export function isExecutionPolicyId(value: string): value is ExecutionPolicyId {
  return value === "ask" || value === "auto-edit" || value === "sandbox-auto"
}

/** Body field for POST /v1/sessions/:id/messages (`execution_policy`). */
export function executionPolicyForAgent(agentId: string): ExecutionPolicyId {
  return isExecutionPolicyId(agentId) ? agentId : "ask"
}

export function agentPolicyLabel(agentId: string): string {
  const agent = EXECUTION_POLICY_AGENTS.find((item) => item.id === agentId)
  return agent ? `${agent.id} · ${agent.description}` : agentId
}

function isValidScopeShape(scope: PluginLinkScope | undefined, directory: string): boolean {
  if (!scope) return true
  const kind = scope.scope?.trim().toLowerCase() ?? ""
  if (kind !== "" && kind !== "global" && kind !== "group" && kind !== "project" && kind !== "social") {
    return false
  }
  const hasDir = directory.trim().length > 0
  const groups = scope.group_ids?.filter((id) => id.trim().length > 0) ?? []
  const projects = scope.project_ids?.filter((id) => id.trim().length > 0) ?? []
  if (kind === "group" && groups.length === 0) return false
  if (kind === "project" && projects.length === 0) return false
  if (!hasDir) {
    if (scope.require_social_enabled || kind === "social" || kind === "group" || kind === "project") {
      return false
    }
    if (groups.length > 0 || projects.length > 0) return false
  }
  return true
}

export function isPluginAgentVisibleForDirectory(
  agent: ApiPluginAgentView,
  directory: string,
): boolean {
  if (agent.enabled === false) return false
  if (!agent.id?.trim() || !agent.plugin_name?.trim()) return false
  return isValidScopeShape(agent.scope, directory)
}

export function buildLiveAgentChoices(options: {
  directory: string
  pluginAgents?: ApiPluginAgentView[]
  presets?: ApiPreset[]
}): SolidAgent[] {
  const pluginEntries: SolidAgent[] = (options.pluginAgents ?? [])
    .filter((agent) => isPluginAgentVisibleForDirectory(agent, options.directory))
    .map((agent) => ({
      id: agent.id,
      name: agent.name,
      description: agent.description || `Specialist from ${agent.plugin_name}`,
      kind: "plugin-agent" as const,
      plugin_name: agent.plugin_name,
      scope: agent.scope,
      skills: agent.skills,
    }))

  const presetEntries: SolidAgent[] = (options.presets ?? [])
    .filter((preset) => !preset.archived && Boolean(preset.id?.trim()) && Boolean(preset.name?.trim()))
    .map((preset) => ({
      id: `preset:${preset.id}`,
      name: preset.name,
      description: preset.goal?.trim() || preset.role?.trim() || "Saved specialist preset",
      kind: "preset" as const,
      system_prompt: preset.system_prompt,
      skills: preset.skills,
    }))

  const hasSpecialists = pluginEntries.length > 0 || presetEntries.length > 0
  const policyEntries: SolidAgent[] = EXECUTION_POLICY_AGENTS.map((agent) => ({
    ...agent,
    kind: "policy" as const,
    ...(hasSpecialists ? { category: "Execution policy" } : {}),
  }))

  return [
    ...policyEntries,
    ...pluginEntries.map((entry) => ({ ...entry, category: "Plugin agents" })),
    ...presetEntries.map((entry) => ({ ...entry, category: "Presets" })),
  ]
}

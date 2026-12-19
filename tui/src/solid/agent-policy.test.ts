import { describe, expect, test } from "bun:test"
import {
  EXECUTION_POLICY_AGENTS,
  agentPolicyLabel,
  buildLiveAgentChoices,
  executionPolicyForAgent,
  isExecutionPolicyId,
} from "./agent-policy"
import { formatPluginScopeBadge, formatSolidAgentTitle } from "./component/agent-dialog"

describe("agent-policy", () => {
  test("exposes ask / auto-edit / sandbox-auto agents", () => {
    expect(EXECUTION_POLICY_AGENTS.map((agent) => agent.id)).toEqual([
      "ask",
      "auto-edit",
      "sandbox-auto",
    ])
  })

  test("maps agent ids to execution_policy body values", () => {
    expect(executionPolicyForAgent("ask")).toBe("ask")
    expect(executionPolicyForAgent("auto-edit")).toBe("auto-edit")
    expect(executionPolicyForAgent("sandbox-auto")).toBe("sandbox-auto")
    expect(executionPolicyForAgent("unknown")).toBe("ask")
    expect(isExecutionPolicyId("auto-edit")).toBe(true)
    expect(isExecutionPolicyId("build")).toBe(false)
  })

  test("formats picker labels", () => {
    expect(agentPolicyLabel("ask")).toContain("Ask before")
  })

  test("formats plugin scope badges and specialist agent titles", () => {
    expect(formatPluginScopeBadge(undefined)).toBe("global")
    expect(formatPluginScopeBadge({ scope: "global" })).toBe("global")
    expect(formatPluginScopeBadge({ scope: "group", group_ids: ["client-engineering"] })).toBe(
      "group:client-engineering",
    )
    expect(formatPluginScopeBadge({ scope: "project", project_ids: ["veasel"] })).toBe(
      "project:veasel",
    )
    expect(formatPluginScopeBadge({ scope: "social", require_social_enabled: true })).toBe(
      "social-only",
    )
    expect(
      formatSolidAgentTitle({
        id: "nanlabs-agents/nanlabs-architect",
        name: "nanlabs-architect",
        description: "Architecture specialist",
        kind: "plugin-agent",
        plugin_name: "nanlabs-agents",
        scope: { scope: "group", group_ids: ["client-engineering"] },
      }),
    ).toBe("nanlabs-architect [plugin:nanlabs-agents · group:client-engineering]")
    expect(
      formatSolidAgentTitle({
        id: "preset:auditor",
        name: "Auditor",
        description: "Code audit",
        kind: "preset",
      }),
    ).toBe("Auditor [preset]")
  })

  test("buildLiveAgentChoices filters disabled or out-of-scope plugin agents and archived presets", () => {
    const choices = buildLiveAgentChoices({
      directory: "",
      pluginAgents: [
        {
          id: "agent-toolkit-agents/architect",
          plugin_name: "agent-toolkit-agents",
          name: "architect",
          description: "Global architect",
          scope: { scope: "global" },
          enabled: true,
        },
        {
          id: "nanlabs-agents/nanlabs-architect",
          plugin_name: "nanlabs-agents",
          name: "nanlabs-architect",
          description: "Out of scope when directory empty",
          scope: { scope: "group", group_ids: ["client-engineering"] },
          enabled: true,
        },
        {
          id: "agent-toolkit-social-studio/community-manager",
          plugin_name: "agent-toolkit-social-studio",
          name: "community-manager",
          description: "Social only",
          scope: { scope: "social", require_social_enabled: true },
          enabled: true,
        },
        {
          id: "agent-toolkit-agents/disabled-agent",
          plugin_name: "agent-toolkit-agents",
          name: "disabled-agent",
          description: "Disabled",
          scope: { scope: "global" },
          enabled: false,
        },
      ],
      presets: [
        {
          id: "reviewer",
          name: "Reviewer",
          goal: "Review diffs",
          system_prompt: "Review carefully",
          skills: ["core/review"],
          archived: false,
        },
        {
          id: "old",
          name: "Old",
          archived: true,
        },
      ],
    })

    expect(choices.map((item) => item.id)).toEqual([
      "ask",
      "auto-edit",
      "sandbox-auto",
      "agent-toolkit-agents/architect",
      "preset:reviewer",
    ])
  })
})

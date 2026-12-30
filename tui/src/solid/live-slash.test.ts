import { describe, expect, test } from "bun:test"
import { resolveLiveSlash } from "./live-slash"
import { slashSuggestions } from "../slash-commands"

describe("resolveLiveSlash", () => {
  test("passes through normal prompts", () => {
    expect(resolveLiveSlash("fix the flaky test")).toEqual({ kind: "passthrough" })
    expect(resolveLiveSlash("")).toEqual({ kind: "passthrough" })
  })

  test("routes connect, models, skills, mcp, help", () => {
    expect(resolveLiveSlash("/connect")).toEqual({ kind: "connect" })
    expect(resolveLiveSlash("  /connect  ")).toEqual({ kind: "connect" })
    expect(resolveLiveSlash("/models")).toEqual({ kind: "models" })
    expect(resolveLiveSlash("/settings")).toEqual({ kind: "settings", args: "" })
    expect(resolveLiveSlash("/settings auto-edit on")).toEqual({ kind: "settings", args: "auto-edit on" })
    expect(resolveLiveSlash("/settings reset")).toEqual({ kind: "settings", args: "reset" })
    expect(resolveLiveSlash("/skills")).toEqual({ kind: "skills", filter: "" })
    expect(resolveLiveSlash("/skills auth oauth")).toEqual({
      kind: "skills",
      filter: "auth oauth",
    })
    expect(resolveLiveSlash("/skill on user/demo")).toEqual({ kind: "skill-action", action: "on", key: "user/demo" })
    expect(resolveLiveSlash("/skill off user/demo")).toEqual({ kind: "skill-action", action: "off", key: "user/demo" })
    expect(resolveLiveSlash("/skill run user/demo")).toEqual({ kind: "skill-action", action: "run", key: "user/demo" })
    expect(resolveLiveSlash("/mcp")).toEqual({ kind: "mcp", filter: "" })
    expect(resolveLiveSlash("/mcp add")).toEqual({ kind: "mcp-add-wizard" })
    expect(resolveLiveSlash("/mcp http")).toEqual({ kind: "mcp", filter: "http" })
    expect(resolveLiveSlash("/mcp trust configured/echo-tools")).toEqual({
      kind: "mcp-trust",
      trusted: true,
      key: "configured/echo-tools",
    })
    expect(resolveLiveSlash("/mcp untrust local-kit/calendar")).toEqual({
      kind: "mcp-trust",
      trusted: false,
      key: "local-kit/calendar",
    })
    expect(resolveLiveSlash('/mcp add project stdio demo-server npx -y "demo package"')).toEqual({
      kind: "mcp-add", scope: "project", name: "demo-server", transport: "stdio", command: "npx", args: ["-y", "demo package"],
    })
    expect(resolveLiveSlash("/mcp add http docs https://example.test/mcp")).toEqual({
      kind: "mcp-add", scope: "user", name: "docs", transport: "streamable-http", url: "https://example.test/mcp",
    })
    expect(resolveLiveSlash("/mcp disable project docs")).toEqual({
      kind: "mcp-configure", action: "disable", scope: "project", name: "docs",
    })
    expect(resolveLiveSlash("/mcp remove docs")).toEqual({
      kind: "mcp-configure", action: "remove", scope: "user", name: "docs",
    })
    expect(resolveLiveSlash("/help")).toEqual({ kind: "help", advanced: false })
    expect(resolveLiveSlash("/help advanced")).toEqual({ kind: "help", advanced: true })
    expect(resolveLiveSlash("/?")).toEqual({ kind: "help", advanced: false })
  })

  test("routes theme, status, reviews, export, sessions", () => {
    expect(resolveLiveSlash("/theme")).toEqual({ kind: "theme", mode: "list" })
    expect(resolveLiveSlash("/theme ember")).toEqual({ kind: "theme", mode: "id", id: "ember" })
    expect(resolveLiveSlash("/usage")).toEqual({ kind: "usage" })
    expect(resolveLiveSlash("/status")).toEqual({ kind: "status" })
    expect(resolveLiveSlash("/patches")).toEqual({ kind: "reviews" })
    expect(resolveLiveSlash("/commands pending")).toEqual({ kind: "reviews" })
    expect(resolveLiveSlash("/export")).toEqual({ kind: "export" })
    expect(resolveLiveSlash("/sessions")).toEqual({ kind: "session-list" })
    expect(resolveLiveSlash("/fork")).toEqual({ kind: "fork" })
    expect(resolveLiveSlash("/studios")).toEqual({ kind: "studios" })
    expect(resolveLiveSlash("/people")).toEqual({ kind: "people" })
    expect(resolveLiveSlash("/doctor")).toEqual({ kind: "doctor", studioId: undefined })
    expect(resolveLiveSlash("/doctor social-studio")).toEqual({ kind: "doctor", studioId: "social-studio" })
    expect(resolveLiveSlash("/intents")).toEqual({ kind: "intents", filter: "" })
    expect(resolveLiveSlash("/intents pause social")).toEqual({ kind: "intents", filter: "pause social" })
    expect(resolveLiveSlash("/fleet")).toEqual({ kind: "fleet", subcommand: "list" })
    expect(resolveLiveSlash("/fleet list")).toEqual({ kind: "fleet", subcommand: "list" })
    expect(resolveLiveSlash("/fleet launch flt-1")).toEqual({ kind: "fleet", subcommand: "launch", id: "flt-1" })
    expect(resolveLiveSlash("/node")).toEqual({ kind: "node", subcommand: "list" })
    expect(resolveLiveSlash("/node list")).toEqual({ kind: "node", subcommand: "list" })
    expect(resolveLiveSlash("/org")).toEqual({ kind: "org" })
  })

  test("routes mcp calls, patch, and command into reviews", () => {
    expect(resolveLiveSlash("/mcp calls")).toEqual({ kind: "reviews" })
    expect(resolveLiveSlash("/mcp call show deadbeef-dead-4ead-8ead-deadbeefdead")).toEqual({
      kind: "reviews",
      target: { kind: "mcp", id: "deadbeef-dead-4ead-8ead-deadbeefdead" },
    })
    expect(resolveLiveSlash("/patch approve deadbeef-dead-4ead-8ead-deadbeefdead")).toEqual({
      kind: "reviews",
      target: { kind: "patch", id: "deadbeef-dead-4ead-8ead-deadbeefdead" },
    })
    expect(resolveLiveSlash("/command show deadbeef-dead-4ead-8ead-deadbeefdead")).toEqual({
      kind: "reviews",
      target: { kind: "command", id: "deadbeef-dead-4ead-8ead-deadbeefdead" },
    })
  })

  test("routes plugins, map, and history", () => {
    expect(resolveLiveSlash("/plugins")).toEqual({ kind: "plugins", filter: "" })
    expect(resolveLiveSlash("/plugins auth")).toEqual({ kind: "plugins", filter: "auth" })
    expect(resolveLiveSlash("/plugin")).toEqual({ kind: "plugins", filter: "" })
    expect(resolveLiveSlash("/plugin add")).toEqual({ kind: "plugin-add", replace: false })
    expect(resolveLiveSlash('/plugin add --replace "/tmp/plugin package"')).toEqual({
      kind: "plugin-add",
      path: "/tmp/plugin package",
      replace: true,
    })
    expect(resolveLiveSlash("/plugin add /tmp/plugin")).toEqual({
      kind: "plugin-add",
      path: "/tmp/plugin",
      replace: false,
    })
    expect(
      resolveLiveSlash("/plugin add --replace --group client-engineering /tmp/nanlabs-forge"),
    ).toEqual({
      kind: "plugin-add",
      path: "/tmp/nanlabs-forge",
      replace: true,
      scope: { scope: "group", group_ids: ["client-engineering"] },
    })
    expect(
      resolveLiveSlash("/plugin add --scope project --project veasel,tui --project docs /tmp/proj-plugin"),
    ).toEqual({
      kind: "plugin-add",
      path: "/tmp/proj-plugin",
      replace: false,
      scope: { scope: "project", project_ids: ["veasel", "tui", "docs"] },
    })
    expect(
      resolveLiveSlash("/plugin add --social-only /tmp/agent-toolkit-social-studio"),
    ).toEqual({
      kind: "plugin-add",
      path: "/tmp/agent-toolkit-social-studio",
      replace: false,
      scope: { scope: "social", require_social_enabled: true },
    })
    expect(
      resolveLiveSlash("/plugin scope nanlabs-forge --group client-engineering"),
    ).toEqual({
      kind: "plugin-scope",
      name: "nanlabs-forge",
      scope: { scope: "group", group_ids: ["client-engineering"] },
    })
    expect(resolveLiveSlash("/plugin add --bogus /tmp/plugin")).toEqual({
      kind: "unsupported",
      command: "/plugin add --bogus /tmp/plugin",
    })
    expect(resolveLiveSlash('/plugin add --group " , " /tmp/p')).toEqual({
      kind: "unsupported",
      command: '/plugin add --group " , " /tmp/p',
    })
    expect(resolveLiveSlash("/plugin add --group , /tmp/p")).toEqual({
      kind: "unsupported",
      command: "/plugin add --group , /tmp/p",
    })
    expect(resolveLiveSlash("/plugin add --group valid, /tmp/p")).toEqual({
      kind: "unsupported",
      command: "/plugin add --group valid, /tmp/p",
    })
    expect(resolveLiveSlash('/plugin scope nanlabs-forge --project " , "')).toEqual({
      kind: "unsupported",
      command: '/plugin scope nanlabs-forge --project " , "',
    })
    expect(resolveLiveSlash('/plugin add --scope "   " /tmp/p')).toEqual({
      kind: "unsupported",
      command: '/plugin add --scope "   " /tmp/p',
    })
    expect(resolveLiveSlash("/plugin remove review-tools")).toEqual({
      kind: "plugin-remove",
      name: "review-tools",
    })
    expect(resolveLiveSlash("/library")).toEqual({ kind: "library", filter: "" })
    expect(resolveLiveSlash("/library list")).toEqual({ kind: "library", filter: "" })
    expect(resolveLiveSlash("/library list security review")).toEqual({
      kind: "library",
      filter: "security review",
    })
    expect(resolveLiveSlash("/library security")).toEqual({
      kind: "library",
      filter: "security",
    })
    expect(resolveLiveSlash("/library install review-tools")).toEqual({
      kind: "library-install",
      id: "review-tools",
      allowCommunity: false,
      acceptDangerous: false,
      update: false,
    })
    expect(
      resolveLiveSlash("/library install community-kit --allow-community --accept-dangerous --update"),
    ).toEqual({
      kind: "library-install",
      id: "community-kit",
      allowCommunity: true,
      acceptDangerous: true,
      update: true,
    })
    expect(resolveLiveSlash("/library install --update community-kit")).toEqual({
      kind: "library-install",
      id: "community-kit",
      allowCommunity: false,
      acceptDangerous: false,
      update: true,
    })
    expect(resolveLiveSlash("/library install")).toEqual({
      kind: "library-install",
      id: undefined,
      allowCommunity: false,
      acceptDangerous: false,
      update: false,
    })
    expect(resolveLiveSlash("/library remove review-tools")).toEqual({
      kind: "library-remove",
      id: "review-tools",
    })
    expect(resolveLiveSlash("/library remove")).toEqual({
      kind: "library-remove",
      id: undefined,
    })
    expect(resolveLiveSlash("/library install review-tools --bogus")).toEqual({
      kind: "unsupported",
      command: "/library install review-tools --bogus",
    })
    expect(resolveLiveSlash("/map")).toEqual({ kind: "map", hint: "" })
    expect(resolveLiveSlash("/map boot")).toEqual({ kind: "map", hint: "boot" })
    expect(resolveLiveSlash("/history older")).toEqual({ kind: "history-older" })
    expect(resolveLiveSlash("/runs")).toEqual({ kind: "runs" })
    expect(resolveLiveSlash("/history runs")).toEqual({ kind: "runs" })
    expect(resolveLiveSlash("/history")).toEqual({ kind: "history-hint" })
  })

  test("marks unsupported known slashes and unknown typos", () => {
    expect(resolveLiveSlash("/mcp add user stdio demo echo hi")).toEqual({
      kind: "mcp-add", scope: "user", name: "demo", transport: "stdio", command: "echo", args: ["hi"],
    })
    expect(resolveLiveSlash("/theme reload")).toEqual({
      kind: "unsupported",
      command: "/theme reload",
    })
    expect(resolveLiveSlash("/skill whatever user/demo")).toEqual({
      kind: "unsupported",
      command: "/skill whatever user/demo",
    })
    expect(resolveLiveSlash("/not-a-real-command")).toEqual({
      kind: "unknown",
      command: "/not-a-real-command",
    })
  })

  test("routes /teamwork commands and completes /teamwork arguments", () => {
    expect(resolveLiveSlash("/teamwork")).toEqual({
      kind: "teamwork-launch",
      skipInterview: false,
      prompt: "",
    })
    expect(resolveLiveSlash("/teamwork build auth")).toEqual({
      kind: "teamwork-launch",
      skipInterview: false,
      prompt: "build auth",
    })
    expect(resolveLiveSlash("/teamwork --skip-interview")).toEqual({
      kind: "teamwork-launch",
      skipInterview: true,
      prompt: "",
    })
    expect(resolveLiveSlash("/teamwork --fast --no-interview ship tests")).toEqual({
      kind: "teamwork-launch",
      skipInterview: true,
      prompt: "ship tests",
    })
    expect(resolveLiveSlash("/teamwork status")).toEqual({ kind: "teamwork-status" })
    expect(resolveLiveSlash("/teamwork cancel")).toEqual({ kind: "teamwork-cancel" })
    expect(resolveLiveSlash("/teamwork stop")).toEqual({ kind: "teamwork-cancel" })
    expect(resolveLiveSlash("/teamworker")).toEqual({ kind: "unknown", command: "/teamworker" })

    expect(slashSuggestions("/team").map((item) => item.name)).toEqual(["/teamwork"])
    expect(slashSuggestions("/teamwork ").map((item) => item.name)).toEqual([
      "/teamwork status",
      "/teamwork cancel",
      "/teamwork stop",
      "/teamwork --skip-interview",
      "/teamwork --fast",
      "/teamwork --no-interview",
    ])
  })

  test("routes /steer and /board commands and exposes slash suggestions", () => {
    expect(resolveLiveSlash("/steer")).toEqual({ kind: "steer", directive: "" })
    expect(resolveLiveSlash("/steer   focus on unit tests  ")).toEqual({
      kind: "steer",
      directive: "focus on unit tests",
    })
    expect(resolveLiveSlash("/steerer")).toEqual({ kind: "unknown", command: "/steerer" })

    expect(resolveLiveSlash("/board")).toEqual({ kind: "board", projectId: undefined })
    expect(resolveLiveSlash("/board   ")).toEqual({ kind: "board", projectId: undefined })
    expect(resolveLiveSlash("/board veasel-core")).toEqual({ kind: "board", projectId: "veasel-core" })
    expect(resolveLiveSlash("/boards")).toEqual({ kind: "unknown", command: "/boards" })

    expect(slashSuggestions("/steer").map((item) => item.name)).toEqual(["/steer"])
    expect(slashSuggestions("/board").map((item) => item.name)).toEqual(["/board"])
  })

  test("routes /effort with and without arguments and exposes argument completions", () => {
    expect(resolveLiveSlash("/effort")).toEqual({ kind: "effort" })
    expect(resolveLiveSlash("/effort   ")).toEqual({ kind: "effort" })
    expect(resolveLiveSlash("/effort high")).toEqual({ kind: "effort", value: "high" })
    expect(resolveLiveSlash("/effort default")).toEqual({ kind: "effort", value: "default" })
    expect(resolveLiveSlash("/effort xhigh")).toEqual({ kind: "effort", value: "xhigh" })
    expect(resolveLiveSlash("/efforts")).toEqual({ kind: "unknown", command: "/efforts" })

    expect(slashSuggestions("/eff").map((item) => item.name)).toEqual(["/effort"])
    expect(slashSuggestions("/effort ").map((item) => item.name)).toEqual([
      "/effort default",
      "/effort none",
      "/effort minimal",
      "/effort low",
      "/effort medium",
      "/effort high",
      "/effort xhigh",
      "/effort max",
    ])
  })
})

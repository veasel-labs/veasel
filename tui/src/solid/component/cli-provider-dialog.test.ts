import { expect, test } from "bun:test"
import { cliProviderOptions } from "./cli-provider-dialog"
import type { ApiCliProvider } from "../../api-client"

const provider = (overrides: Partial<ApiCliProvider> = {}): ApiCliProvider => ({
  id: "opencode",
  name: "OpenCode",
  exec: "opencode",
  protocol: "acp",
  installed: true,
  version: "2.3.2",
  auth_probe_present: true,
  auth_state: "probe-present",
  permission_modes: ["ask"],
  session_resume_verified: true,
  usage_reporting: "adapter-reported",
  ...overrides,
})

test("CLI runner picker offers the default and installed providers with honest auth wording", () => {
  const options = cliProviderOptions([
    provider(),
    provider({ id: "codex", name: "Codex", installed: false }),
  ])
  expect(options.map((option) => option.value)).toEqual(["", "opencode"])
  expect(options[1]?.description).toContain("credentials detected; sign-in unverified")
})

test("CLI runner picker identifies verified native subscription login without claiming quota", () => {
  const options = cliProviderOptions([
    provider({
      id: "claude-code",
      name: "Claude Code",
      auth_state: "verified",
      auth_method: "claude.ai",
      account_mode: "max",
    }),
  ])
  expect(options[1]?.description).toContain("signed in with Claude.ai · MAX plan; quota unknown")
})

test("CLI runner picker keeps file presence distinct from a reported sign-out", () => {
  const present = cliProviderOptions([provider({ auth_state: "probe-present" })])
  const signedOut = cliProviderOptions([provider({ auth_state: "signed-out" })])
  expect(present[1]?.description).toContain("credentials detected; sign-in unverified")
  expect(signedOut[1]?.description).toContain("native CLI reports signed out")
})

test("CLI runner picker fails closed when no CLI is installed", () => {
  const options = cliProviderOptions([provider({ installed: false })])
  expect(options.map((option) => option.value)).toEqual(["", "__none__"])
  expect(options[1]).toMatchObject({ disabled: true, value: "__none__" })
})

test("CLI runner picker disables providers that cannot honor the session permission mode", () => {
  const options = cliProviderOptions([provider()], "plan")
  expect(options[1]).toMatchObject({
    disabled: true,
    description: expect.stringContaining("unavailable in plan mode"),
  })
})

test("Cursor discovery remains disabled with an actionable ACP readiness reason", () => {
  const reason = "Cursor Agent is discovered but not launchable: Veasel has not implemented the required ACP authenticate(cursor_login) step or verified Cursor permission responses."
  const options = cliProviderOptions([
    provider({
      id: "cursor-agent",
      name: "Cursor Agent",
      exec: "cursor-agent",
      version: "2026.09.15-d2fe57e",
      auth_state: "verified",
      permission_modes: [],
      launchable: false,
      launch_reason: reason,
    }),
  ])
  expect(options[1]).toMatchObject({
    value: "cursor-agent",
    disabled: true,
    description: expect.stringContaining(reason),
  })
})

test("Cursor remains disabled when an older backend omits launch readiness", () => {
  const options = cliProviderOptions([
    provider({ id: "cursor-agent", name: "Cursor Agent", exec: "cursor-agent", permission_modes: [] }),
  ])
  expect(options[1]).toMatchObject({
    value: "cursor-agent",
    disabled: true,
    description: expect.stringContaining("Veasel has not verified Cursor ACP"),
  })
})

test("CLI runner picker enables launchable Cursor Agent, Antigravity CLI (agy), Copilot CLI, and custom harnesses", () => {
  const options = cliProviderOptions(
    [
      provider({
        id: "agy",
        name: "Antigravity CLI",
        exec: "agy",
        protocol: "acp",
        version: "1.5.30",
        auth_state: "probe-present",
        permission_modes: ["ask", "accept-edits", "plan", "bypass"],
        launchable: true,
      }),
      provider({
        id: "copilot-cli",
        name: "GitHub Copilot CLI",
        exec: "copilot",
        protocol: "acp",
        version: "1.0.0",
        auth_state: "probe-present",
        permission_modes: ["ask", "bypass"],
        launchable: true,
      }),
      provider({
        id: "cursor-agent",
        name: "Cursor Agent",
        exec: "cursor-agent",
        protocol: "cursor-stream-json",
        version: "2026.09.15-d2fe57e",
        auth_state: "verified",
        permission_modes: ["ask", "plan", "bypass"],
        launchable: true,
      }),
    ],
    "ask",
    { includeCustom: true, customCommand: "/usr/local/bin/my-agent", cliFlags: ["--fast"] },
  )
  expect(options.map((option) => option.value)).toEqual([
    "",
    "agy",
    "copilot-cli",
    "cursor-agent",
    "custom",
  ])
  expect(options[1]).toMatchObject({
    value: "agy",
    disabled: false,
    description: expect.stringContaining("agy acp"),
    searchText: expect.stringContaining("agy login"),
  })
  expect(options[2]).toMatchObject({
    value: "copilot-cli",
    disabled: false,
    searchText: expect.stringContaining("copilot --acp"),
  })
  expect(options[3]).toMatchObject({
    value: "cursor-agent",
    disabled: false,
  })
  expect(options[4]).toMatchObject({
    value: "custom",
    disabled: false,
    description: expect.stringContaining("/usr/local/bin/my-agent"),
  })
})

test("Empty CLI state mentions Antigravity CLI (agy) rather than Gemini CLI", () => {
  const options = cliProviderOptions([])
  expect(options[1]?.description).toContain("Antigravity CLI (agy)")
  expect(options[1]?.description).not.toContain("Gemini CLI")
})

test("CLI version output cannot inject terminal controls into the picker", () => {
  const options = cliProviderOptions([provider({ version: "2.3.2\u001b[31m" })])
  expect(options[1]?.description).not.toContain("\u001b")
})

test("Muse Code reports Meta account auth, supported modes, and muse login guidance", () => {
  const options = cliProviderOptions(
    [
      provider({
        id: "muse",
        name: "Muse Code",
        exec: "muse",
        protocol: "acp",
        version: "Muse Code 1.5.1",
        auth_state: "verified",
        auth_method: "meta-oauth",
        account_mode: "subscription",
        permission_modes: ["ask", "plan", "bypass"],
        session_resume_verified: true,
        launchable: true,
      }),
      provider({
        id: "muse",
        name: "Muse Code Signed Out",
        exec: "muse",
        protocol: "acp",
        version: "Muse Code 1.5.1",
        auth_state: "signed-out",
        permission_modes: ["ask", "plan", "bypass"],
        launchable: true,
      }),
    ],
    "plan",
  )
  expect(options[1]).toMatchObject({
    value: "muse",
    disabled: false,
    description: expect.stringContaining("signed in with Meta account · subscription"),
    searchText: expect.stringContaining("muse acp / muse login"),
  })
  expect(options[2]?.description).toContain("run `muse login`")
})

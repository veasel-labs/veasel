import { expect, test } from "bun:test"
import {
  formatActiveModelLabel,
  formatAutoDetectedCliStatus,
  formatListeningStatus,
  formatSessionSettings,
  needsModelSetup,
  NO_MODEL_SETUP_GUIDANCE,
} from "./session-model"

test("formats provider/model for the listening status", () => {
  expect(formatActiveModelLabel({})).toBeUndefined()
  expect(formatActiveModelLabel({ active_provider: "openai" })).toBe("openai")
  expect(
    formatActiveModelLabel({
      active_provider: "openai",
      profiles: { openai: { model: "gpt-5" } },
    }),
  ).toBe("openai/gpt-5")
  expect(formatListeningStatus()).toBe("● connected  ·  listening for activity")
  expect(formatListeningStatus("openai/gpt-5")).toBe(
    "● connected  ·  openai/gpt-5  ·  listening for activity",
  )
})

test("flags only an explicit backend not-ready verdict for setup guidance", () => {
  expect(needsModelSetup({ model_ready: false })).toBe(true)
  expect(needsModelSetup({ model_ready: true })).toBe(false)
  // Older backends omit the field; never warn on absence of evidence.
  expect(needsModelSetup({})).toBe(false)
  expect(NO_MODEL_SETUP_GUIDANCE).toContain("/connect")
})

test("session settings render the server-persisted choice, not a client guess", () => {
  expect(formatSessionSettings({})).toBe("default model")
  expect(
    formatSessionSettings({ preferred_provider: "codex", permission_mode: "ask" }),
  ).toBe("codex")
  expect(
    formatSessionSettings({
      preferred_provider: "claude-code",
      preferred_model: "claude-sonnet-5",
      permission_mode: "plan",
    }),
  ).toBe("claude-code/claude-sonnet-5 · plan")
  expect(
    formatSessionSettings({
      preferred_provider: "claude-code",
      preferred_model: "claude-opus-4-6",
      reasoning_effort: "high",
    }),
  ).toBe("claude-code/claude-opus-4-6 · effort: high")
})

test("session settings flag bypass and any divergence from what last ran", () => {
  expect(
    formatSessionSettings({ preferred_provider: "codex", permission_mode: "bypass" }),
  ).toBe("codex · bypass permissions!")
  expect(
    formatSessionSettings({
      preferred_provider: "codex",
      last_provider: "claude-code",
      last_model: "sonnet",
    }),
  ).toBe("codex · last ran claude-code/sonnet")
  expect(
    formatSessionSettings({
      preferred_provider: "codex",
      last_provider: "codex",
    }),
  ).toBe("codex")
})

test("formats auto-detected local CLI harness status and active_model fallback", () => {
  expect(
    formatActiveModelLabel({
      active_provider: "claude-code",
      active_model: "default",
    }),
  ).toBe("claude-code/default")

  expect(
    formatAutoDetectedCliStatus({
      active_provider: "claude-code",
      active_provider_source: "auto-cli",
      cli_providers: [
        {
          id: "claude-code",
          name: "Claude Code",
          installed: true,
          launchable: true,
          auth_state: "verified",
          account_mode: "max",
        },
        {
          id: "codex",
          name: "OpenAI Codex",
          installed: true,
          launchable: true,
          auth_state: "verified",
        },
        {
          id: "cursor-agent",
          name: "Cursor Agent",
          installed: true,
          launchable: false,
          auth_state: "verified",
        },
      ],
    }),
  ).toBe("Claude Code (local CLI · MAX) · 2 local harnesses (/connect to switch)")

  expect(
    formatAutoDetectedCliStatus({
      active_provider: "openai",
      active_provider_source: "saved",
    }),
  ).toBeUndefined()
})

import { describe, expect, test } from "bun:test"
import type { ApiSession } from "../api-client"
import { buildLivePaletteCommands, filterPaletteCommands, type LivePaletteHandlers } from "./commands"
import { mergeListedSessionsWithAssistant } from "./live-app"
import { resolveLiveSlash } from "./live-slash"

function stubLiveHandlers(overrides: Partial<LivePaletteHandlers> = {}): LivePaletteHandlers {
  const noop = () => {}
  return {
    cancelTurn: noop,
    showHelp: noop,
    openSettings: noop,
    showModelPicker: noop,
    showCliProviderPicker: noop,
    showVariant: noop,
    showAgent: noop,
    showSessions: noop,
    showUpdate: noop,
    showHighlights: noop,
    showPair: noop,
    createSession: noop,
    openRecent: noop,
    openWorkspaces: noop,
    stashDraft: noop,
    showStash: noop,
    cycleTheme: noop,
    showThemeList: noop,
    renameSession: noop,
    attachFile: noop,
    showSessionDiffs: noop,
    showReviews: noop,
    showShellOutput: noop,
    showSessionTimeline: noop,
    showStatus: noop,
    showRuns: noop,
    showExport: noop,
    showMcp: noop,
    showPlugins: noop,
    showLibrary: noop,
    showSkills: noop,
    showErrorDetails: noop,
    previousUserMessage: noop,
    nextUserMessage: noop,
    lastUserMessage: noop,
    cycleVerbosity: () => "default",
    toggleThinking: noop,
    nextSessionTab: noop,
    prevSessionTab: noop,
    widenSidebar: noop,
    narrowSidebar: noop,
    resetSidebar: noop,
    quit: noop,
    ...overrides,
  }
}

describe("TUI Global Veasel Management Assistant", () => {
  test("resolves /assistant and /veasel to { kind: 'assistant' } regardless of active session kind", () => {
    for (const input of ["/assistant", "  /assistant  ", "/ASSISTANT", "/veasel", "  /Veasel "]) {
      expect(resolveLiveSlash(input)).toEqual({ kind: "assistant" })
      expect(resolveLiveSlash(input, { sessionKind: "workspace" })).toEqual({ kind: "assistant" })
      expect(resolveLiveSlash(input, { sessionKind: "veasel_assistant" })).toEqual({ kind: "assistant" })
    }
  })

  test("keeps workspace dialogs isolated outside assistant mode", () => {
    for (const context of [undefined, { sessionKind: "workspace" as const }]) {
      expect(resolveLiveSlash("/projects", context)).toEqual({ kind: "projects", filter: "" })
      expect(resolveLiveSlash("/projects hornero", context)).toEqual({ kind: "projects", filter: "hornero" })
      expect(resolveLiveSlash("/sessions", context)).toEqual({ kind: "session-list" })
      expect(resolveLiveSlash("/session", context)).toEqual({ kind: "session-list" })
      expect(resolveLiveSlash("/help", context)).toEqual({ kind: "help", advanced: false })

      expect(resolveLiveSlash("/overview", context)).toEqual({ kind: "unsupported", command: "/overview" })
      expect(resolveLiveSlash("/config", context)).toEqual({ kind: "unsupported", command: "/config" })
      expect(resolveLiveSlash("/sync-manifest", context)).toEqual({ kind: "unsupported", command: "/sync-manifest" })
      expect(resolveLiveSlash("/reset", context)).toEqual({ kind: "unsupported", command: "/reset" })
    }
  })

  test("routes assistant slash commands to assistant-message / assistant-reset when sessionKind === 'veasel_assistant'", () => {
    const ctx = { sessionKind: "veasel_assistant" as const }

    const messageCases: Array<[string, string]> = [
      ["/overview", "/overview"],
      ["/projects", "/projects"],
      ["/project hornero-os", "/project hornero-os"],
      ["/sessions", "/sessions"],
      ["/config", "/config"],
      ["/sync-manifest", "/sync-manifest"],
      ["/help", "/help"],
      ["/?", "/help"],
    ]

    for (const [input, expectedContent] of messageCases) {
      expect(resolveLiveSlash(input, ctx)).toEqual({
        kind: "assistant-message",
        content: expectedContent,
      })
    }

    expect(resolveLiveSlash("/reset", ctx)).toEqual({ kind: "assistant-reset" })
    expect(resolveLiveSlash("Show all 10 consolidated projects", ctx)).toEqual({ kind: "passthrough" })
  })

  test("buildLivePaletteCommands includes 'Open Veasel Management Assistant' and invokes openAssistant", () => {
    let opened = 0
    const commands = buildLivePaletteCommands(
      stubLiveHandlers({
        openAssistant: () => {
          opened += 1
        },
      }),
    )

    const assistantCmd = commands.find((command) => command.title === "Open Veasel Management Assistant")
    expect(assistantCmd).toBeDefined()
    expect(assistantCmd?.id).toBe("veasel.assistant.open")
    expect(filterPaletteCommands(commands, "veasel").map((c) => c.id)).toContain("veasel.assistant.open")
    expect(filterPaletteCommands(commands, "assistant").map((c) => c.id)).toContain("veasel.assistant.open")

    assistantCmd?.run()
    expect(opened).toBe(1)

    // Omitted when openAssistant handler is absent
    const withoutAssistant = buildLivePaletteCommands(stubLiveHandlers())
    expect(withoutAssistant.some((command) => command.id === "veasel.assistant.open")).toBe(false)
  })

  test("mergeListedSessionsWithAssistant preserves active veasel_assistant at front when listSessions omits it without duplicating workspace sessions", () => {
    const ws1: ApiSession = {
      id: "ws-1",
      title: "HorneroOS",
      directory: "/repos/HorneroOS/hornero",
      created_at: "2026-12-17T10:00:00Z",
      session_kind: "workspace",
    }
    const ws2: ApiSession = {
      id: "ws-2",
      title: "Veasel Labs",
      directory: "/repos/veasel-labs/veasel",
      created_at: "2026-12-17T11:00:00Z",
      session_kind: "workspace",
    }
    const assistant: ApiSession = {
      id: "assistant-1",
      title: "Veasel Management Assistant",
      directory: "/home/ulisesjcf/.local/share/veasel",
      created_at: "2026-12-17T12:00:00Z",
      session_kind: "veasel_assistant",
    }

    // When listSessions() omits veasel_assistant, active assistant is prepended cleanly
    const merged = mergeListedSessionsWithAssistant([ws1, ws2], assistant.id, assistant)
    expect(merged.map((s) => s.id)).toEqual(["assistant-1", "ws-1", "ws-2"])

    // When listSessions() already contains assistant, do not duplicate it
    const alreadyPresent = mergeListedSessionsWithAssistant([assistant, ws1, ws2], assistant.id, assistant)
    expect(alreadyPresent.map((s) => s.id)).toEqual(["assistant-1", "ws-1", "ws-2"])

    // When active session is a normal workspace session, return listed sessions unchanged without duplicating ws1
    expect(mergeListedSessionsWithAssistant([ws1, ws2], ws1.id, ws1).map((s) => s.id)).toEqual(["ws-1", "ws-2"])
    expect(mergeListedSessionsWithAssistant([ws1, ws2], undefined, assistant).map((s) => s.id)).toEqual(["ws-1", "ws-2"])
  })
})

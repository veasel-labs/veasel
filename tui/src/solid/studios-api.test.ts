import { afterEach, describe, expect, test } from "bun:test"
import { VeaselApiClient } from "../api-client"
import { buildLivePaletteCommands } from "./commands"
import { slashCommands } from "../slash-commands"

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

describe("TUI Studios, Doctor, People & Intents integration", () => {
  test("registers /studios, /doctor, /intents, and /people in slash catalog and palette", () => {
    const names = slashCommands.map((c) => c.name)
    expect(names).toContain("/studios")
    expect(names).toContain("/doctor")
    expect(names).toContain("/intents")
    expect(names).toContain("/people")

    let called = ""
    const noop = () => {}
    const palette = buildLivePaletteCommands({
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
      cycleTheme: () => "mint",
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
      showStudios: () => {
        called = "studios"
      },
      showDoctor: () => {
        called = "doctor"
      },
      showIntents: () => {
        called = "intents"
      },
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
    })

    const studiosCmd = palette.find((c) => c.id === "veasel.studios")
    const doctorCmd = palette.find((c) => c.id === "veasel.doctor")
    const intentsCmd = palette.find((c) => c.id === "veasel.intents")
    expect(studiosCmd).toBeDefined()
    expect(doctorCmd).toBeDefined()
    expect(intentsCmd).toBeDefined()
    studiosCmd?.run()
    expect(called).toBe("studios")
    doctorCmd?.run()
    expect(called).toBe("doctor")
    intentsCmd?.run()
    expect(called).toBe("intents")
  })

  test("VeaselApiClient calls canonical /v1/studios, /v1/people, and /v1/intents endpoints", async () => {
    const requests: Array<{ method: string; url: string; body?: string }> = []
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({
        method: init?.method ?? "GET",
        url: String(input),
        body: typeof init?.body === "string" ? init.body : undefined,
      })
      return new Response(
        JSON.stringify({
          ok: true,
          studios: [],
          studio: { id: "creative-studio", name: "Creative Studio", enabled: true, surfaces: ["/creative"], plugins: [], mcps: [], description: "" },
          studio_id: "creative-studio",
          overall_state: "ready-verified",
          checks: [],
          checked_at: "2026-12-16T00:00:00Z",
          people: [],
          sessions: [],
          session: { id: "ps_1", person_id: "director", person: "Director", role: "director", project_id: "", provider: "claude", status: "running", started_at: "" },
          intents: [],
          intent: { id: "int_1", title: "Daily reel", kind: "creative", scope: "creative", priority: 1, status: "paused", natural_language_spec: "daily reel" },
          action: "update",
          summary: "Pause intent",
          diff: ["- status: active", "+ status: paused"],
          warnings: [],
          requires_confirmation: true,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    }) as typeof fetch

    const client = new VeaselApiClient("http://127.0.0.1:4097", new AbortController().signal)
    await client.listStudios("/ws")
    await client.patchStudio("creative-studio", { enabled: true, workspace: "/ws" })
    await client.getStudioDoctor("creative-studio", "/ws")
    await client.listPeople("/ws")
    await client.listPersonSessions("/ws")
    await client.startPersonSession("director", { workspace: "/ws", provider: "claude" })
    await client.listIntents("/ws")
    await client.parseIntentDiff("pause intent", "int_1")
    await client.applyIntentDiff("int_1", "pause intent")
    await client.pauseIntent("int_1")
    await client.resumeIntent("int_1")

    expect(requests.map((r) => `${r.method} ${new URL(r.url).pathname}`)).toEqual([
      "GET /v1/studios",
      "PATCH /v1/studios/creative-studio",
      "GET /v1/studios/creative-studio/doctor",
      "GET /v1/people",
      "GET /v1/people/sessions",
      "POST /v1/people/director/start",
      "GET /v1/intents",
      "POST /v1/intents/parse-diff",
      "POST /v1/intents/int_1/apply-diff",
      "POST /v1/intents/int_1/pause",
      "POST /v1/intents/int_1/resume",
    ])
  })
})

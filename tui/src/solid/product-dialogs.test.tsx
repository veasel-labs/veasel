/** @jsxImportSource @opentui/solid */
import { afterEach, describe, expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { VeaselApiClient } from "../api-client"
import { App } from "./app"
import { buildModelSelectOptions, catalogEntryToSolidModel, demoFavoriteModels, demoModels, demoRecentModels } from "./component/model-dialog"
import { demoStashEntries } from "./component/stash-dialog"
import { LiveApp } from "./live-app"

const setups: Array<Awaited<ReturnType<typeof testRender>>> = []

afterEach(() => {
  for (const setup of setups.splice(0)) {
    setup.renderer.destroy()
  }
})

const demoSize = { width: 80, height: 30, kittyKeyboard: true } as const

async function openPaletteCommand(setup: Awaited<ReturnType<typeof testRender>>, query: string) {
  setup.mockInput.pressKey("p", { ctrl: true })
  await setup.renderOnce()
  await setup.mockInput.typeText(query)
  await setup.renderOnce()
  setup.mockInput.pressEnter()
  await setup.renderOnce()
}

describe("Solid product dialogs", () => {
  test("buildModelSelectOptions puts favorites and recents first", () => {
    const options = buildModelSelectOptions({
      models: demoModels(),
      favorites: demoFavoriteModels(),
      recents: demoRecentModels(),
    })
    expect(options[0]?.category).toBe("Favorites")
    expect(options[0]?.title).toBe("Claude Sonnet 4")
    expect(options.some((item) => item.category === "Recent")).toBe(true)
    expect(demoStashEntries().length).toBeGreaterThan(0)
  })

  test("model catalog privacy disclosures are visible in picker options", () => {
    const model = catalogEntryToSolidModel("opencode-go", "OpenCode Go", {
      id: "iceman-contributor-free",
      name: "Iceman Contributor Free",
      data_use_notice: "Prompts may be used to improve this model.",
    })
    const [option] = buildModelSelectOptions({ models: [model] })
    expect(option?.footer).toContain("⚠ Prompts may be used to improve this model.")
  })

  test("palette opens model picker with favorites section", async () => {
    const setup = await testRender(() => <App initialMessages={[]} initialReviews={[]} />, demoSize)
    setups.push(setup)
    await setup.renderOnce()
    await openPaletteCommand(setup, "select model")
    const frame = setup.captureCharFrame()
    expect(frame).toContain("Select model")
    expect(frame).toContain("Favorites")
    expect(frame).toContain("Claude Sonnet 4")
  })

  test("palette opens stash dialog", async () => {
    const setup = await testRender(() => <App initialMessages={[]} initialReviews={[]} />, demoSize)
    setups.push(setup)
    await setup.renderOnce()
    await openPaletteCommand(setup, "prompt stash")
    const frame = setup.captureCharFrame()
    expect(frame).toContain("Stash")
    expect(frame).toContain("Explain the Solid dialog host")
  })

  test("palette opens error details dialog", async () => {
    const setup = await testRender(() => <App initialMessages={[]} initialReviews={[]} />, demoSize)
    setups.push(setup)
    await setup.renderOnce()
    await openPaletteCommand(setup, "error details")
    const frame = setup.captureCharFrame()
    expect(frame).toContain("Provider error")
    expect(frame).toContain("rate_limit_error")
  })

  test("palette opens shell output dialog", async () => {
    const setup = await testRender(() => <App initialMessages={[]} initialReviews={[]} />, demoSize)
    setups.push(setup)
    await setup.renderOnce()
    await openPaletteCommand(setup, "shell output")
    const frame = setup.captureCharFrame()
    expect(frame).toContain("Shell output")
    expect(frame).toContain("bun test")
  })

  test("palette opens theme list", async () => {
    const setup = await testRender(() => <App initialMessages={[]} initialReviews={[]} />, demoSize)
    setups.push(setup)
    await setup.renderOnce()
    await openPaletteCommand(setup, "theme list")
    const frame = setup.captureCharFrame()
    expect(frame).toContain("Themes")
    expect(frame).toContain("mint")
  })

  test("palette opens MCP servers dialog", async () => {
    const setup = await testRender(() => <App initialMessages={[]} initialReviews={[]} />, demoSize)
    setups.push(setup)
    await setup.renderOnce()
    await openPaletteCommand(setup, "mcp servers")
    const frame = setup.captureCharFrame()
    expect(frame).toContain("MCP servers")
    expect(frame).toContain("filesystem")
    expect(frame).toContain("Connected")
  })

  test("MCP failed server opens error details", async () => {
    const setup = await testRender(() => <App initialMessages={[]} initialReviews={[]} />, demoSize)
    setups.push(setup)
    await setup.renderOnce()
    await openPaletteCommand(setup, "mcp servers")
    await setup.mockInput.typeText("echo")
    await setup.renderOnce()
    setup.mockInput.pressEnter()
    await setup.renderOnce()
    const frame = setup.captureCharFrame()
    expect(frame).toContain("MCP · echo-tools")
    expect(frame).toContain("spawn ENOENT")
  })

  test("palette opens skills dialog", async () => {
    const setup = await testRender(() => <App initialMessages={[]} initialReviews={[]} />, demoSize)
    setups.push(setup)
    await setup.renderOnce()
    await openPaletteCommand(setup, "skills")
    const frame = setup.captureCharFrame()
    expect(frame).toContain("Skills")
    expect(frame).toContain("code-review")
  })

  test("palette opens agent picker", async () => {
    const setup = await testRender(() => <App initialMessages={[]} initialReviews={[]} />, demoSize)
    setups.push(setup)
    await setup.renderOnce()
    await openPaletteCommand(setup, "select agent")
    const frame = setup.captureCharFrame()
    expect(frame).toContain("Select agent")
    expect(frame).toContain("build")
    expect(frame).toContain("plan")
  })

  test("palette opens variant picker", async () => {
    const setup = await testRender(() => <App initialMessages={[]} initialReviews={[]} />, demoSize)
    setups.push(setup)
    await setup.renderOnce()
    await openPaletteCommand(setup, "select variant")
    const frame = setup.captureCharFrame()
    expect(frame).toContain("Select variant")
    expect(frame).toContain("Default")
    expect(frame).toContain("fast")
  })

  test("palette opens workspaces dialog", async () => {
    const setup = await testRender(() => <App initialMessages={[]} initialReviews={[]} />, demoSize)
    setups.push(setup)
    await setup.renderOnce()
    await openPaletteCommand(setup, "workspaces")
    const frame = setup.captureCharFrame()
    expect(frame).toContain("Workspaces")
    expect(frame).toContain("Worktrees")
    expect(frame).toContain("tui-solid")
  })

  test("LiveApp F4 agent picker shows scoped plugin agents and presets and starts scoped sessions", async () => {
    const controller = new AbortController()
    const createdSessions: Array<Record<string, unknown>> = []
    const sessions = [
      { id: "sess-1", title: "Alpha project", directory: "/project/alpha", created_at: "2026-12-19T00:00:00Z" },
    ]
    const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
      const url = new URL(request.url)
      if (url.pathname === "/v1/events") {
        return new Response(new ReadableStream({
          start(stream) {
            stream.enqueue(new TextEncoder().encode(": connected\n\n"))
          },
        }), { headers: { "content-type": "text/event-stream" } })
      }
      if (url.pathname === "/v1/sessions" && request.method === "GET") {
        return Response.json(sessions)
      }
      if (url.pathname === "/v1/sessions" && request.method === "POST") {
        const body = await request.json() as Record<string, unknown>
        createdSessions.push(body)
        const next = {
          id: `sess-${createdSessions.length + 1}`,
          title: String(body.title ?? "Scoped"),
          directory: String(body.directory ?? "/project/alpha"),
          created_at: "2026-12-19T00:00:01Z",
        }
        sessions.push(next)
        return Response.json(next, { status: 201 })
      }
      if (url.pathname.endsWith("/messages")) return Response.json([])
      if (url.pathname === "/v1/plugins/agents") {
        expect(url.searchParams.get("directory")).toBe("/project/alpha")
        return Response.json({
          ok: true,
          directory: "/project/alpha",
          agents: [
            {
              id: "nanlabs-agents/nanlabs-architect",
              plugin_name: "nanlabs-agents",
              name: "nanlabs-architect",
              description: "System architecture specialist",
              scope: { scope: "group", group_ids: ["client-engineering"] },
              enabled: true,
            },
            {
              id: "nanlabs-agents/disabled-specialist",
              plugin_name: "nanlabs-agents",
              name: "disabled-specialist",
              description: "Should stay hidden",
              scope: { scope: "global" },
              enabled: false,
            },
          ],
        })
      }
      if (url.pathname === "/v1/presets") {
        return Response.json({
          ok: true,
          presets: [
            {
              id: "security-auditor",
              name: "Security Auditor",
              goal: "Audit diffs for vulnerabilities",
              system_prompt: "You are a security auditor.",
              skills: ["core/security"],
              archived: false,
            },
          ],
        })
      }
      return Response.json({})
    } })

    const setup = await testRender(
      () => <LiveApp api={new VeaselApiClient(server.url.origin, controller.signal)} directory="/launch" />,
      { width: 120, height: 35, kittyKeyboard: true },
    )
    setups.push(setup)
    async function until(text: string) {
      for (let n = 0; n < 120; n++) {
        await setup.renderOnce()
        if (setup.captureCharFrame().includes(text)) return
        await Bun.sleep(5)
      }
      throw new Error(`Missing ${text}\n${setup.captureCharFrame()}`)
    }
    try {
      await until("Alpha project")
      setup.mockInput.pressEnter()
      await setup.renderOnce()

      setup.mockInput.pressKey("F4")
      await until("nanlabs-architect [plugin:nanlabs-agents")
      const pickerFrame = setup.captureCharFrame()
      expect(pickerFrame).toContain("ask")
      expect(pickerFrame).toContain("Security Auditor [preset]")
      expect(pickerFrame).not.toContain("disabled-specialist")

      await setup.mockInput.typeText("nanlabs-architect")
      await setup.renderOnce()
      setup.mockInput.pressEnter()
      await until("Agent session · nanlabs-architect")
      expect(createdSessions[0]).toEqual({
        title: "nanlabs-architect",
        directory: "/project/alpha",
        plugin_agent: "nanlabs-agents/nanlabs-architect",
      })

      setup.mockInput.pressKey("F4")
      await until("Security Auditor [preset]")
      await setup.mockInput.typeText("Security Auditor")
      await setup.renderOnce()
      setup.mockInput.pressEnter()
      await until("Preset session · Security Auditor")
      expect(createdSessions[1]).toEqual({
        title: "Security Auditor",
        directory: "/project/alpha",
        system_prompt: "You are a security auditor.",
        skills: ["core/security"],
      })
    } finally {
      controller.abort()
      server.stop(true)
    }
  })
})

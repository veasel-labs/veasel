/** @jsxImportSource @opentui/solid */
import { describe, expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { VeaselApiClient, type ApiLibraryEntry } from "../api-client"
import { LiveApp } from "./live-app"

const sampleEntries = (): ApiLibraryEntry[] => [
  {
    id: "review-tools",
    version: "1.2.0",
    license: "MIT",
    trust: "first-party",
    review: "approved",
    installable: true,
    installable_reason: "",
    opt_in_required: false,
    permissions_summary: "shell=none network=none mcp=none hooks=none dangerous_permissions=none",
    installed: true,
    review_provenance_valid: true,
  },
  {
    id: "community-fs",
    version: "0.4.0",
    license: "Apache-2.0",
    trust: "community",
    review: "approved",
    installable: true,
    installable_reason: "",
    opt_in_required: true,
    permissions_summary: "shell=git network=none mcp=none hooks=none dangerous_permissions=filesystem_write",
    installed: false,
    review_provenance_valid: true,
  },
  {
    id: "unverified-ext",
    version: "0.1.0",
    license: "MIT",
    trust: "verified",
    review: "approved",
    installable: false,
    installable_reason: "approved external source is missing valid review provenance",
    opt_in_required: false,
    permissions_summary: "shell=none network=none mcp=none hooks=none dangerous_permissions=none",
    installed: false,
    review_provenance_valid: false,
  },
]

function createMockServer(options: {
  entries?: ApiLibraryEntry[]
  onInstall?: (id: string, body: Record<string, boolean>) => Response
  onRemove?: (id: string) => Response
} = {}) {
  const entries = options.entries ?? sampleEntries()
  const installCalls: Array<{ id: string; body: Record<string, boolean> }> = []
  const removeCalls: string[] = []
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const url = new URL(request.url)
      if (url.pathname === "/v1/events") {
        return new Response(
          new ReadableStream({
            start(stream) {
              stream.enqueue(new TextEncoder().encode(": connected\n\n"))
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        )
      }
      if (url.pathname === "/v1/sessions") {
        return Response.json([{ id: "a", title: "Real project", directory: "/project/alpha" }])
      }
      if (url.pathname.endsWith("/messages")) return Response.json([])
      if (url.pathname === "/v1/plugins/library" && request.method === "GET") {
        return Response.json({ name: "official", entries })
      }
      const installMatch = /^\/v1\/plugins\/library\/([^/]+)\/install$/.exec(url.pathname)
      if (installMatch && request.method === "POST") {
        const id = decodeURIComponent(installMatch[1]!)
        const body = (await request.json()) as Record<string, boolean>
        installCalls.push({ id, body })
        if (options.onInstall) return options.onInstall(id, body)
        return Response.json({
          name: id,
          path: `/plugins/${id}`,
          skill_count: 1,
          mcp_server_count: 0,
        })
      }
      const removeMatch = /^\/v1\/plugins\/library\/([^/]+)$/.exec(url.pathname)
      if (removeMatch && request.method === "DELETE") {
        const id = decodeURIComponent(removeMatch[1]!)
        removeCalls.push(id)
        if (options.onRemove) return options.onRemove(id)
        return Response.json({ removed: id })
      }
      return Response.json({})
    },
  })
  return { server, installCalls, removeCalls }
}

async function waitForText(
  setup: Awaited<ReturnType<typeof testRender>>,
  text: string,
) {
  for (let n = 0; n < 120; n++) {
    await setup.renderOnce()
    if (setup.captureCharFrame().includes(text)) return
    await Bun.sleep(5)
  }
  throw new Error(`Missing ${text}\n${setup.captureCharFrame()}`)
}

describe("LiveApp /library commands", () => {
  test("lists Library catalog entries with provenance, permissions, and installed state, and filters via /library list", async () => {
    const controller = new AbortController()
    const { server } = createMockServer()
    const setup = await testRender(
      () => <LiveApp api={new VeaselApiClient(server.url.origin, controller.signal)} directory="/launch" />,
      { width: 100, height: 35, kittyKeyboard: true },
    )
    try {
      await waitForText(setup, "Real project")
      setup.mockInput.pressEnter()
      await setup.renderOnce()

      await setup.mockInput.typeText("/library")
      setup.mockInput.pressEnter()
      await waitForText(setup, "Library · official")
      const frame = setup.captureCharFrame()
      expect(frame).toContain("review-tools")
      expect(frame).toContain("[installed]")
      expect(frame).toContain("first-party")
      expect(frame).toContain("provenance valid")
      expect(frame).toContain("dangerous_permissions=none")
      expect(frame).toContain("community-fs")
      expect(frame).toContain("community")
      expect(frame).toContain("dangerous_permissions=filesystem_write")

      setup.mockInput.pressEscape()
      await setup.renderOnce()

      await setup.mockInput.typeText("/library list provenance invalid")
      setup.mockInput.pressEnter()
      await waitForText(setup, "unverified-ext")
      const filtered = setup.captureCharFrame()
      expect(filtered).toContain("provenance invalid")
      expect(filtered).toContain("blocked:")
      expect(filtered).not.toContain("review-tools")
    } finally {
      setup.renderer.destroy()
      controller.abort()
      server.stop(true)
    }
  })

  test("/library install sends exact flags, reports gating flags on rejection without auto-enabling, and succeeds when explicit", async () => {
    const controller = new AbortController()
    const { server, installCalls } = createMockServer({
      onInstall(id, body) {
        if (!body.allow_community) {
          return Response.json(
            { error: `library entry \`${id}\` is a community plugin and requires explicit opt-in` },
            { status: 400 },
          )
        }
        if (!body.accept_dangerous) {
          return Response.json(
            { error: `library entry \`${id}\` declares dangerous permissions and requires explicit acknowledgement` },
            { status: 400 },
          )
        }
        return Response.json({
          name: id,
          path: `/plugins/${id}`,
          skill_count: 2,
          mcp_server_count: 1,
        })
      },
    })
    const setup = await testRender(
      () => <LiveApp api={new VeaselApiClient(server.url.origin, controller.signal)} directory="/launch" />,
      { width: 100, height: 35, kittyKeyboard: true },
    )
    try {
      await waitForText(setup, "Real project")
      setup.mockInput.pressEnter()
      await setup.renderOnce()

      // Default install: never auto-enables community or dangerous opt-ins.
      await setup.mockInput.typeText("/library install community-fs")
      setup.mockInput.pressEnter()
      await waitForText(setup, "Library install blocked")
      const alertFrame = setup.captureCharFrame()
      expect(alertFrame).toContain("--allow-community")
      expect(alertFrame).toContain("/library install community-fs --allow-community")
      expect(installCalls).toEqual([
        { id: "community-fs", body: { allow_community: false, accept_dangerous: false, update: false } },
      ])

      setup.mockInput.pressEnter()
      await setup.renderOnce()

      // Community opt-in without --accept-dangerous still surfaces dangerous flag guidance.
      await setup.mockInput.typeText("/library install community-fs --allow-community")
      setup.mockInput.pressEnter()
      await waitForText(setup, "--accept-dangerous")
      expect(installCalls).toEqual([
        { id: "community-fs", body: { allow_community: false, accept_dangerous: false, update: false } },
        { id: "community-fs", body: { allow_community: true, accept_dangerous: false, update: false } },
      ])

      setup.mockInput.pressEnter()
      await setup.renderOnce()

      // Explicit flags succeed.
      await setup.mockInput.typeText("/library install community-fs --allow-community --accept-dangerous --update")
      setup.mockInput.pressEnter()
      await waitForText(setup, "Installed community-fs")
      expect(installCalls[2]).toEqual({
        id: "community-fs",
        body: { allow_community: true, accept_dangerous: true, update: true },
      })
    } finally {
      setup.renderer.destroy()
      controller.abort()
      server.stop(true)
    }
  })

  test("/library remove confirms and calls DELETE /v1/plugins/library/:id, and /library remove autocompletes installed entries", async () => {
    const controller = new AbortController()
    const { server, removeCalls } = createMockServer()
    const setup = await testRender(
      () => <LiveApp api={new VeaselApiClient(server.url.origin, controller.signal)} directory="/launch" />,
      { width: 100, height: 35, kittyKeyboard: true },
    )
    try {
      await waitForText(setup, "Real project")
      setup.mockInput.pressEnter()
      await setup.renderOnce()

      await setup.mockInput.typeText("/library remove ")
      await waitForText(setup, "review-tools")
      setup.mockInput.pressTab()
      await setup.renderOnce()
      expect(setup.renderer.currentFocusedEditor?.plainText).toBe("/library remove review-tools")

      setup.mockInput.pressEnter()
      await waitForText(setup, "Remove library plugin?")
      expect(removeCalls).toEqual([])

      setup.mockInput.pressEnter()
      await waitForText(setup, "Removed library plugin · review-tools")
      expect(removeCalls).toEqual(["review-tools"])
    } finally {
      setup.renderer.destroy()
      controller.abort()
      server.stop(true)
    }
  })

  test("Ctrl+P palette exposes Plugin library and opens the catalog panel", async () => {
    const controller = new AbortController()
    const { server } = createMockServer()
    const setup = await testRender(
      () => <LiveApp api={new VeaselApiClient(server.url.origin, controller.signal)} directory="/launch" />,
      { width: 100, height: 35, kittyKeyboard: true },
    )
    try {
      await waitForText(setup, "Real project")
      setup.mockInput.pressKey("p", { ctrl: true })
      await waitForText(setup, "Filter commands")
      await setup.mockInput.typeText("Plugin library")
      await waitForText(setup, "1 match")
      setup.mockInput.pressEnter()
      await waitForText(setup, "Library · official")
      expect(setup.captureCharFrame()).toContain("review-tools")
    } finally {
      setup.renderer.destroy()
      controller.abort()
      server.stop(true)
    }
  })

  test("interactive Library panel prompts explicit opt-in confirmation for community/dangerous entries", async () => {
    const controller = new AbortController()
    const { server, installCalls } = createMockServer()
    const setup = await testRender(
      () => <LiveApp api={new VeaselApiClient(server.url.origin, controller.signal)} directory="/launch" />,
      { width: 100, height: 35, kittyKeyboard: true },
    )
    try {
      await waitForText(setup, "Real project")
      setup.mockInput.pressEnter()
      await setup.renderOnce()

      await setup.mockInput.typeText("/library list community-fs")
      setup.mockInput.pressEnter()
      await waitForText(setup, "community-fs")
      setup.mockInput.pressEnter()
      await waitForText(setup, "Install plugin (explicit opt-in required)")
      setup.mockInput.pressEnter()
      await waitForText(setup, "Install community-fs with opt-in?")
      expect(setup.captureCharFrame()).toContain("--allow-community")
      expect(setup.captureCharFrame()).toContain("--accept-dangerous")
      expect(installCalls).toEqual([])
      setup.mockInput.pressEnter()
      await waitForText(setup, "Installed community-fs")
      expect(installCalls).toEqual([
        { id: "community-fs", body: { allow_community: true, accept_dangerous: true, update: false } },
      ])
    } finally {
      setup.renderer.destroy()
      controller.abort()
      server.stop(true)
    }
  })
})

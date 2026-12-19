/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { VeaselApiClient } from "../api-client"
import { LiveApp } from "./live-app"

test("LiveApp adds a local plugin through API validation and confirms replacement", async () => {
  const controller = new AbortController()
  const requests: Array<{ path: string; replace: boolean }> = []
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    const url = new URL(request.url)
    if (url.pathname === "/v1/events") return new Response(new ReadableStream({ start(stream) {
      stream.enqueue(new TextEncoder().encode(": connected\n\n"))
    } }), { headers: { "content-type": "text/event-stream" } })
    if (url.pathname === "/v1/sessions") return Response.json([{ id: "a", title: "Real project", directory: "/project/alpha" }])
    if (url.pathname.endsWith("/messages")) return Response.json([])
    if (url.pathname === "/v1/plugins/links" && request.method === "POST") {
      const body = await request.json() as { path: string; replace: boolean }
      requests.push(body)
      return Response.json({ name: "review-tools", path: body.path, version: "1.0.0" })
    }
    return Response.json({})
  } })
  const setup = await testRender(
    () => <LiveApp api={new VeaselApiClient(server.url.origin, controller.signal)} directory="/launch" />,
    { width: 100, height: 35, kittyKeyboard: true },
  )
  async function until(text: string) {
    for (let n = 0; n < 100; n++) {
      await setup.renderOnce()
      if (setup.captureCharFrame().includes(text)) return
      await Bun.sleep(5)
    }
    throw new Error(`Missing ${text}\n${setup.captureCharFrame()}`)
  }
  try {
    await until("Real project")
    setup.mockInput.pressEnter()
    await setup.renderOnce()
    await setup.mockInput.typeText("/plugin add")
    setup.mockInput.pressEnter()
    await until("Add local Agent Plugin")
    await setup.mockInput.typeText("/tmp/review-tools")
    setup.mockInput.pressEnter()
    await until("Linked plugin · review-tools")
    expect(requests).toEqual([{ path: "/tmp/review-tools", replace: false }])

    await setup.mockInput.typeText("/plugin add --replace /tmp/replacement")
    setup.mockInput.pressEnter()
    await until("Replace plugin link?")
    expect(requests).toHaveLength(1)
    setup.mockInput.pressEnter()
    // The first success banner is still on screen, so waiting for that text
    // returns immediately; wait for the second request itself.
    for (let n = 0; n < 200 && requests.length < 2; n++) {
      await setup.renderOnce()
      await Bun.sleep(5)
    }
    await until("Linked plugin · review-tools")
    expect(requests).toEqual([
      { path: "/tmp/review-tools", replace: false },
      { path: "/tmp/replacement", replace: true },
    ])
  } finally {
    setup.renderer.destroy()
    controller.abort()
    server.stop(true)
  }
})

test("LiveApp supports scoped /plugin add, /plugin scope, and renders scope badges in /plugins", async () => {
  const controller = new AbortController()
  const linkRequests: Array<Record<string, unknown>> = []
  const scopeRequests: Array<{ name: string; body: Record<string, unknown> }> = []
  const managedLinks = [
    {
      name: "agent-toolkit-core",
      path: "/toolkits/core",
      scope: { scope: "global" },
    },
    {
      name: "nanlabs-forge",
      path: "/toolkits/nanlabs-forge",
      scope: { scope: "group", group_ids: ["client-engineering"] },
    },
    {
      name: "agent-toolkit-social-studio",
      path: "/toolkits/social-studio",
      scope: { scope: "social", require_social_enabled: true },
    },
  ]

  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    const url = new URL(request.url)
    if (url.pathname === "/v1/events") return new Response(new ReadableStream({ start(stream) {
      stream.enqueue(new TextEncoder().encode(": connected\n\n"))
    } }), { headers: { "content-type": "text/event-stream" } })
    if (url.pathname === "/v1/sessions") return Response.json([{ id: "a", title: "Real project", directory: "/project/alpha" }])
    if (url.pathname.endsWith("/messages")) return Response.json([])
    if (url.pathname === "/v1/plugins/links" && request.method === "GET") {
      return Response.json({ links: managedLinks })
    }
    if (url.pathname === "/v1/plugins/links" && request.method === "POST") {
      const body = await request.json() as Record<string, unknown>
      linkRequests.push(body)
      return Response.json({
        name: "nanlabs-forge",
        path: String(body.path),
        scope: {
          scope: body.scope ?? "global",
          group_ids: body.group_ids,
          project_ids: body.project_ids,
          require_social_enabled: body.require_social_enabled,
        },
      })
    }
    if (url.pathname === "/v1/plugins/links/nanlabs-forge/scope" && request.method === "PATCH") {
      const body = await request.json() as Record<string, unknown>
      scopeRequests.push({ name: "nanlabs-forge", body })
      return Response.json({
        name: "nanlabs-forge",
        path: "/toolkits/nanlabs-forge",
        scope: body,
      })
    }
    return Response.json({})
  } })

  const setup = await testRender(
    () => <LiveApp api={new VeaselApiClient(server.url.origin, controller.signal)} directory="/launch" />,
    { width: 120, height: 35, kittyKeyboard: true },
  )
  async function until(text: string) {
    for (let n = 0; n < 120; n++) {
      await setup.renderOnce()
      if (setup.captureCharFrame().includes(text)) return
      await Bun.sleep(5)
    }
    throw new Error(`Missing ${text}\n${setup.captureCharFrame()}`)
  }
  try {
    await until("Real project")
    setup.mockInput.pressEnter()
    await setup.renderOnce()

    await setup.mockInput.typeText("/plugins")
    setup.mockInput.pressEnter()
    await until("Plugin links")
    const pluginsFrame = setup.captureCharFrame()
    expect(pluginsFrame).toContain("[global]")
    expect(pluginsFrame).toContain("[group:client-engineering]")
    expect(pluginsFrame).toContain("[social-only]")
    setup.mockInput.pressEscape()
    await setup.renderOnce()

    await setup.mockInput.typeText("/plugin add --group client-engineering /tmp/nanlabs-forge")
    setup.mockInput.pressEnter()
    await until("Linked plugin · nanlabs-forge")
    expect(linkRequests).toEqual([
      {
        path: "/tmp/nanlabs-forge",
        replace: false,
        scope: "group",
        group_ids: ["client-engineering"],
      },
    ])

    await setup.mockInput.typeText("/plugin scope nanlabs-forge --project veasel")
    setup.mockInput.pressEnter()
    await until("Updated scope · nanlabs-forge")
    expect(scopeRequests).toEqual([
      {
        name: "nanlabs-forge",
        body: { scope: "project", project_ids: ["veasel"] },
      },
    ])
  } finally {
    setup.renderer.destroy()
    controller.abort()
    server.stop(true)
  }
})

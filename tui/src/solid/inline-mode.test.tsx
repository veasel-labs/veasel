/** @jsxImportSource @opentui/solid */
import { afterEach, describe, expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { VeaselApiClient } from "../api-client"
import { parseTuiCliOptions, resolveTuiRendererConfig } from "../cli"
import { App } from "./app"
import { LiveApp } from "./live-app"

const setups: Array<Awaited<ReturnType<typeof testRender>>> = []

afterEach(() => {
  for (const setup of setups.splice(0)) {
    setup.renderer.destroy()
  }
})

function serveMockHealth() {
  return Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const url = new URL(req.url)
      if (url.pathname === "/v1/health") return Response.json({ healthy: true })
      if (url.pathname === "/v1/sessions") return Response.json([])
      if (url.pathname === "/v1/config/model") {
        return Response.json({
          active_provider: "openai-compatible",
          profiles: {},
          providers: [],
          configured_providers: [],
          model_ready: true,
        })
      }
      if (url.pathname === "/v1/events") {
        return new Response(new ReadableStream({ start() {} }), {
          headers: { "content-type": "text/event-stream" },
        })
      }
      return Response.json({})
    },
  })
}

describe("--no-alt-screen inline mode", () => {
  test("App defaults to alternate-screen and enables main-screen inline mode with --no-alt-screen", async () => {
    const defaultSetup = await testRender(
      () => <App initialReviews={[]} />,
      { width: 80, height: 24, ...resolveTuiRendererConfig(parseTuiCliOptions(["veasel-tui"])) },
    )
    setups.push(defaultSetup)
    await defaultSetup.renderOnce()
    expect(defaultSetup.renderer.screenMode).toBe("alternate-screen")
    expect(defaultSetup.captureCharFrame()).not.toContain("· inline")

    const inlineOptions = parseTuiCliOptions(["veasel-tui", "--no-alt-screen"])
    const inlineSetup = await testRender(
      () => <App initialReviews={[]} altScreen={inlineOptions.altScreen} />,
      { width: 80, height: 24, ...resolveTuiRendererConfig(inlineOptions) },
    )
    setups.push(inlineSetup)
    await inlineSetup.renderOnce()
    expect(inlineSetup.renderer.screenMode).toBe("main-screen")
    const inlineFrame = inlineSetup.captureCharFrame()
    expect(inlineFrame).toContain("VEASEL")
    expect(inlineFrame).toContain("CODE")
    expect(inlineFrame).toContain("· inline")
  })

  test("LiveApp honors main-screen renderer config and altScreen prop", async () => {
    const server = serveMockHealth()
    const controller = new AbortController()
    try {
      const inlineOptions = parseTuiCliOptions(["veasel-tui", "--no-alt-screen"])
      const setup = await testRender(
        () => (
          <LiveApp
            api={new VeaselApiClient(`http://127.0.0.1:${server.port}`, controller.signal)}
            directory="/project"
            altScreen={inlineOptions.altScreen}
          />
        ),
        { width: 80, height: 24, ...resolveTuiRendererConfig(inlineOptions) },
      )
      setups.push(setup)
      await setup.renderOnce()
      expect(setup.renderer.screenMode).toBe("main-screen")
      const frame = setup.captureCharFrame()
      expect(frame).toContain("VEASEL")
      expect(frame).toContain("· inline")
    } finally {
      controller.abort()
      server.stop(true)
    }
  })
})

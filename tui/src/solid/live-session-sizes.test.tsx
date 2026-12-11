/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { VeaselApiClient } from "../api-client"
import { LiveApp } from "./live-app"
import { renderMarkdownFrame } from "./markdown-test-helpers"

// #552 size matrix for the session view. Verifies the sleek 1-row borderless
// header + 1-row borderless tab rail fit cleanly at all supported widths, and
// that long error statuses never collide with the `VEASEL / CODE` wordmark.
const SIZES: Array<[number, number]> = [
  [32, 12], [40, 16], [80, 24], [80, 30], [100, 35], [120, 40],
]

function serveSession(options: { failSend?: boolean } = {}) {
  return Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
    const path = new URL(request.url).pathname
    if (path === "/v1/events") return new Response(new ReadableStream({ start(stream) {
      stream.enqueue(new TextEncoder().encode(": connected\n\n"))
    } }), { headers: { "content-type": "text/event-stream" } })
    if (path === "/v1/sessions") return Response.json([
      { id: "a", title: "Fix flaky parser in src/main.v", directory: "/project" },
    ])
    if (path === "/v1/sessions/a/messages") {
      if (request.method === "POST" && options.failSend) {
        return new Response(
          JSON.stringify({
            error: "Upstream provider failure: timeout waiting for model response after 30000ms on primary endpoint",
          }),
          { status: 500, headers: { "content-type": "application/json" } },
        )
      }
      return Response.json([
        { role: "user", content: "Fix the flaky parser test" },
        { role: "assistant", content: "I found the race in the lexer and patched the token buffer handling." },
      ])
    }
    if (path === "/v1/sessions/a/operations") return Response.json([])
    if (path === "/v1/config/model") return Response.json({
      active_provider: "openai-compatible",
      profiles: { "openai-compatible": { model: "smoke-model", base_url: "", api_key_saved: true, max_output_tokens: 0 } },
      providers: [], configured_providers: ["openai-compatible"], model_ready: true,
    })
    return Response.json({})
  } })
}

for (const [width, height] of SIZES) {
  test(`session chrome fits borderless 1-row header and tabs at ${width}x${height}`, async () => {
    const controller = new AbortController()
    const server = serveSession()
    const setup = await testRender(
      () => <LiveApp api={new VeaselApiClient(server.url.origin, controller.signal)} directory="/project" />,
      { width, height, kittyKeyboard: true },
    )
    async function until(text: string) {
      for (let i = 0; i < 120; i++) {
        await setup.renderOnce()
        if (setup.captureCharFrame().includes(text)) return
        await Bun.sleep(5)
      }
      throw new Error(`Missing ${text}\n${setup.captureCharFrame()}`)
    }
    try {
      await until("Fix flaky")
      setup.mockInput.pressEnter()
      await until("Message Veasel")
      await renderMarkdownFrame(setup)
      await until("I found the race")

      const lines = setup.captureCharFrame().split("\n")
      const headerLine = (lines[0] ?? "").trimEnd()
      expect(headerLine).toContain("VEASEL / CODE")
      expect(headerLine).not.toContain("┌")
      expect(headerLine).not.toContain("└")
      expect(headerLine.length).toBeLessThanOrEqual(width)

      // The active tab sits on the 1-row borderless tab rail right below the header.
      const tabLine = lines[1] ?? ""
      expect(tabLine).toContain("Fix flaky parser")
      expect(tabLine.startsWith("└")).toBe(false)
      expect(tabLine.startsWith("┌")).toBe(false)

      if (width >= 120) {
        expect(setup.captureCharFrame()).toContain("◆ openai-compatible/smoke-model")
      } else if (width >= 80) {
        expect(setup.captureCharFrame()).toContain("◆ openai-comp")
      }
    } finally {
      setup.renderer.destroy()
      controller.abort()
      server.stop(true)
    }
  })
}

for (const [width, height] of [[32, 12], [80, 24]] as Array<[number, number]>) {
  test(`VEASEL / CODE never collides with long error status and Esc dismisses callout at ${width}x${height}`, async () => {
    const controller = new AbortController()
    const server = serveSession({ failSend: true })
    const setup = await testRender(
      () => <LiveApp api={new VeaselApiClient(server.url.origin, controller.signal)} directory="/project" />,
      { width, height, kittyKeyboard: true },
    )
    async function until(text: string) {
      for (let i = 0; i < 120; i++) {
        await setup.renderOnce()
        if (setup.captureCharFrame().includes(text)) return
        await Bun.sleep(5)
      }
      throw new Error(`Missing ${text}\n${setup.captureCharFrame()}`)
    }
    try {
      await until("Fix flaky")
      setup.mockInput.pressEnter()
      await until("Message Veasel")
      await setup.mockInput.typeText("Trigger error")
      setup.mockInput.pressEnter()
      await until("Esc dismiss")

      const frame = setup.captureCharFrame()
      const headerLine = (frame.split("\n")[0] ?? "").trimEnd()
      expect(headerLine).toContain("VEASEL / CODE")
      expect(headerLine).toContain("✖")
      expect(headerLine).not.toContain("CODEX")
      expect(headerLine).not.toContain("CODE✖")
      expect(headerLine.length).toBeLessThanOrEqual(width)
      expect(frame).toContain("Ctrl+P details")
      expect(frame).toContain("Esc dismiss")

      setup.mockInput.pressEscape()
      for (let i = 0; i < 60; i++) {
        await setup.renderOnce()
        if (!setup.captureCharFrame().includes("Esc dismiss")) break
        await Bun.sleep(5)
      }
      expect(setup.captureCharFrame()).not.toContain("Esc dismiss")
    } finally {
      setup.renderer.destroy()
      controller.abort()
      server.stop(true)
    }
  })
}

/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { VeaselApiClient, type ApiSession } from "../api-client"
import { LiveApp } from "./live-app"

const HTTP_PROVIDER = {
  id: "openai",
  name: "OpenAI",
  description: "OpenAI API",
  protocol: "openai-responses" as const,
  base_url: "https://api.openai.com/v1",
  environment_key: "OPENAI_API_KEY",
  requires_api_key: true,
}

const CLI_PROVIDERS = [
  {
    id: "claude-code",
    name: "Claude Code",
    exec: "claude",
    protocol: "stream-json",
    installed: true,
    version: "2.1.322",
    auth_probe_present: true,
    auth_state: "verified" as const,
    auth_method: "claude.ai",
    account_mode: "max",
    permission_modes: ["ask", "accept-edits", "plan", "bypass"],
    session_resume_verified: true,
    usage_reporting: "adapter-reported",
    launchable: true,
    supported_efforts: ["low", "medium", "high", "max"],
    default_models: [
      { id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", supported_efforts: ["low", "medium", "high", "max"] },
      { id: "claude-opus-4-6", name: "Claude Opus 4.6", supported_efforts: ["low", "medium", "high", "max"] },
    ],
  },
]

test("LiveApp /effort direct arg, /effort picker dialog, header badge, and CLI /models PATCH /v1/sessions/:id", async () => {
  const controller = new AbortController()
  const patchBodies: Array<Record<string, unknown>> = []
  let session: ApiSession = {
    id: "sess-effort-1",
    title: "Effort Session",
    directory: "/tmp/ws",
    created_at: "2026-12-30T00:00:00Z",
    preferred_provider: "claude-code",
    preferred_model: "claude-sonnet-4-6",
    permission_mode: "ask",
    reasoning_effort: "",
    prefs_version: 1,
  }

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const url = new URL(request.url)
      const path = url.pathname
      if (path === "/v1/events") {
        return new Response(
          new ReadableStream({
            start(stream) {
              stream.enqueue(new TextEncoder().encode(": connected\n\n"))
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        )
      }
      if (path === "/v1/sessions" && request.method === "GET") {
        return Response.json([session])
      }
      if (path === `/v1/sessions/${session.id}` && request.method === "PATCH") {
        const body = await request.json() as Record<string, unknown>
        patchBodies.push(body)
        session = {
          ...session,
          ...(typeof body.preferred_provider === "string" ? { preferred_provider: body.preferred_provider } : {}),
          ...(typeof body.preferred_model === "string" ? { preferred_model: body.preferred_model } : {}),
          ...(typeof body.reasoning_effort === "string" ? { reasoning_effort: body.reasoning_effort } : {}),
          prefs_version: (session.prefs_version ?? 0) + 1,
        }
        return Response.json(session)
      }
      if (path === `/v1/sessions/${session.id}/messages`) return Response.json([])
      if (path === `/v1/sessions/${session.id}/operations`) return Response.json([])
      if (path === `/v1/sessions/${session.id}/workspace/edits`) return Response.json([])
      if (path === `/v1/sessions/${session.id}/workspace/commands`) return Response.json([])
      if (path === `/v1/sessions/${session.id}/mcp-tool-calls`) return Response.json([])
      if (path === `/v1/sessions/${session.id}/cli-approvals`) return Response.json([])
      if (path === `/v1/sessions/${session.id}/teamwork`) {
        return Response.json({ session_id: session.id, active: null, runs: [] })
      }
      if (path === "/v1/providers/cli") return Response.json(CLI_PROVIDERS)
      if (path === "/v1/plugins") return Response.json({ plugins: [] })
      if (path === "/v1/plugins/links") return Response.json({ links: [] })
      if (path === "/v1/plugins/library") return Response.json({ name: "official", entries: [] })
      if (path === "/v1/mcp-servers") return Response.json({ servers: [] })
      if (path === "/v1/config/models") {
        return Response.json({
          provider: url.searchParams.get("provider") || "claude-code",
          models: CLI_PROVIDERS[0]!.default_models,
        })
      }
      if (path === "/v1/config/model" && request.method === "GET") {
        return Response.json({
          active_provider: "claude-code",
          active_model: "claude-sonnet-4-6",
          active_provider_source: "auto-cli",
          profiles: {},
          providers: [HTTP_PROVIDER],
          configured_providers: ["claude-code"],
          cli_providers: CLI_PROVIDERS,
          model_ready: true,
        })
      }
      return Response.json({})
    },
  })

  const api = new VeaselApiClient(`http://127.0.0.1:${server.port}`, controller.signal)
  const setup = await testRender(() => <LiveApp api={api} directory="/tmp/ws" />, {
    width: 132,
    height: 30,
    kittyKeyboard: true,
  })
  const until = async (needle: string, timeoutMs = 4000) => {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      await setup.renderOnce()
      if (setup.captureCharFrame().includes(needle)) return
      await Bun.sleep(15)
    }
    throw new Error(`Timed out waiting for ${JSON.stringify(needle)} in:\n${setup.captureCharFrame()}`)
  }

  try {
    // Open the session from Home.
    await until("Effort Session")
    setup.mockInput.pressEnter()
    await until("claude-code/claude-sonnet-4-6")

    // 1. Direct /effort high patches the session and immediately renders `effort: high`.
    await setup.mockInput.typeText("/effort high")
    setup.mockInput.pressEnter()
    await until("effort: high")
    expect(patchBodies[0]).toEqual({
      expected_prefs_version: 1,
      reasoning_effort: "high",
    })

    // 2. Bare /effort opens the effort picker dialog and selecting Max patches the session.
    await setup.mockInput.typeText("/effort")
    setup.mockInput.pressEnter()
    await until("Select reasoning effort · Claude Code")
    await setup.mockInput.typeText("max")
    await until("▸ Max")
    setup.mockInput.pressEnter()
    await until("effort: max")
    expect(patchBodies[1]).toEqual({
      expected_prefs_version: 2,
      reasoning_effort: "max",
    })

    // 3. /models with active CLI harness opens its model picker and patches session preferred_model.
    await setup.mockInput.typeText("/models")
    setup.mockInput.pressEnter()
    await until("Select model")
    await setup.mockInput.typeText("opus")
    await until("Claude Opus 4.6")
    setup.mockInput.pressEnter()
    await until("claude-code/claude-opus-4-6")
    expect(patchBodies[2]).toEqual({
      expected_prefs_version: 3,
      preferred_provider: "claude-code",
      preferred_model: "claude-opus-4-6",
    })
  } finally {
    setup.renderer.destroy()
    controller.abort()
    server.stop(true)
  }
})

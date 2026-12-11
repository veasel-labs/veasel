/** @jsxImportSource @opentui/solid */
import { afterEach, describe, expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { onMount } from "solid-js"
import {
  VeaselApiClient,
  type ApiTeamworkIntegrateResponse,
  type ApiTeamworkRunSnapshot,
  type TeamworkInterviewInput,
} from "../../api-client"
import { DialogProvider, useDialog } from "../ui/dialog"
import { LiveApp } from "../live-app"
import {
  openTeamworkInterviewDialog,
  openTeamworkLaunchDialog,
  openTeamworkStatusDialog,
} from "./teamwork-dialog"

const setups: Array<Awaited<ReturnType<typeof testRender>>> = []

afterEach(() => {
  for (const setup of setups.splice(0)) setup.renderer.destroy()
})

const size = { width: 100, height: 34, kittyKeyboard: true } as const

type TestSetup = Awaited<ReturnType<typeof testRender>>

async function waitForScreen(setup: TestSetup, predicate: (frame: string) => boolean, timeoutMs = 3_000) {
  const deadline = Date.now() + timeoutMs
  await setup.renderOnce()
  let frame = setup.captureCharFrame()
  while (!predicate(frame) && Date.now() < deadline) {
    await Bun.sleep(25)
    await setup.renderOnce()
    frame = setup.captureCharFrame()
  }
  if (!predicate(frame)) throw new Error(`Timed out waiting for terminal state:\n${frame}`)
  return frame
}

async function waitForCondition(setup: TestSetup, predicate: () => boolean, timeoutMs = 3_000) {
  const deadline = Date.now() + timeoutMs
  await setup.renderOnce()
  while (!predicate() && Date.now() < deadline) {
    await Bun.sleep(25)
    await setup.renderOnce()
  }
  if (!predicate()) throw new Error(`Timed out waiting for condition.\nLast frame:\n${setup.captureCharFrame()}`)
}

function makeSnapshot(overrides: {
  run?: Partial<ApiTeamworkRunSnapshot["run"]>
  interview?: Partial<ApiTeamworkRunSnapshot["interview"]>
  members?: ApiTeamworkRunSnapshot["members"]
  tasks?: ApiTeamworkRunSnapshot["tasks"]
  board?: ApiTeamworkRunSnapshot["board"]
} = {}): ApiTeamworkRunSnapshot {
  return {
    run: {
      id: "team-1",
      request_id: "req-1",
      session_id: "sess-1",
      goal: "Add PKCE auth flow",
      refined_brief: "Add PKCE auth flow with tests",
      status: "interviewing",
      phase_label: "Scoping Interview",
      phase_index: 1,
      phase_total: 4,
      skip_interview: false,
      execution_policy: "ask",
      cancel_requested: false,
      created_at: "2026-12-10T20:00:00Z",
      updated_at: "2026-12-10T20:00:00Z",
      ...overrides.run,
    },
    interview: {
      generating: false,
      round: 1,
      max_rounds: 2,
      ready_to_launch: false,
      questions: [],
      answers: [],
      ...overrides.interview,
    },
    members: overrides.members ?? [],
    tasks: overrides.tasks ?? [],
    board: overrides.board ?? [],
  }
}

describe("TeamworkLaunchDialog", () => {
  test("validates empty goal and supports interview vs skip launch", async () => {
    const launches: Array<{ prompt: string; skipInterview: boolean }> = []
    function Fixture() {
      const dialog = useDialog()
      onMount(() =>
        openTeamworkLaunchDialog(dialog, {
          onLaunch: (input) => launches.push(input),
        }),
      )
      return <box width="100%" height="100%" />
    }

    const setup = await testRender(
      () => (
        <DialogProvider>
          <Fixture />
        </DialogProvider>
      ),
      size,
    )
    setups.push(setup)
    await setup.renderOnce()
    await setup.renderOnce()

    expect(setup.captureCharFrame()).toContain("Start Teamwork")
    setup.mockInput.pressEnter()
    await setup.renderOnce()
    expect(setup.captureCharFrame()).toContain("Enter a goal to start Teamwork.")
    expect(launches).toEqual([])

    await setup.mockInput.typeText("Build cache layer")
    setup.mockInput.pressTab()
    await setup.renderOnce()
    setup.mockInput.pressEnter()
    await setup.renderOnce()

    expect(launches).toEqual([{ prompt: "Build cache layer", skipInterview: true }])
  })
})

describe("TeamworkInterviewDialog", () => {
  test("renders generating state, handles error, and supports Skip & Launch", async () => {
    const submitted: TeamworkInterviewInput[] = []
    const transitions: ApiTeamworkRunSnapshot[] = []
    let current = makeSnapshot({
      interview: { generating: true, round: 1, max_rounds: 2, ready_to_launch: false, questions: [], answers: [] },
    })

    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname
        if (path.endsWith("/interview")) {
          const body = await request.json() as TeamworkInterviewInput
          submitted.push(body)
          current = makeSnapshot({
            run: { status: "planning", phase_label: "Planning", phase_index: 2 },
            interview: { generating: false, round: 1, max_rounds: 2, ready_to_launch: true, questions: [], answers: [] },
          })
          return Response.json(current, { status: 202 })
        }
        return Response.json(current)
      },
    })

    try {
      const api = new VeaselApiClient(server.url.origin)
      let triggerRefresh: ((teamId: string) => void) | undefined
      function Fixture() {
        const dialog = useDialog()
        onMount(() =>
          openTeamworkInterviewDialog(dialog, {
            api,
            sessionId: "sess-1",
            initialSnapshot: current,
            subscribeRefresh: (listener) => {
              triggerRefresh = listener
              return () => {}
            },
            onTransitionToStatus: (snap) => transitions.push(snap),
          }),
        )
        return <box width="100%" height="100%" />
      }

      const setup = await testRender(
        () => (
          <DialogProvider>
            <Fixture />
          </DialogProvider>
        ),
        size,
      )
      setups.push(setup)
      await setup.renderOnce()
      await setup.renderOnce()
      expect(setup.captureCharFrame()).toContain("Preparing scoping questions")
      expect(setup.captureCharFrame()).toContain("Skip Interview & Launch Now")

      // Simulate interview.error arriving via SSE refresh
      current = makeSnapshot({
        interview: {
          generating: false,
          round: 1,
          max_rounds: 2,
          ready_to_launch: false,
          questions: [],
          answers: [],
          error: "Provider timed out",
        },
      })
      triggerRefresh?.("team-1")
      await waitForScreen(setup, (frame) => frame.includes("Provider timed out"))

      // Regression: bare 's' must type into Additional notes instead of triggering Skip & Launch
      await setup.mockInput.typeText("skip docs")
      await setup.renderOnce()
      expect(submitted).toEqual([])
      expect(setup.captureCharFrame()).toContain("skip docs")

      // Ctrl+S triggers Skip & Launch with the entered additional_notes
      setup.mockInput.pressKey("s", { ctrl: true })
      await waitForCondition(setup, () => transitions.length === 1)
      expect(submitted[0]?.action).toBe("skip")
      expect(submitted[0]?.additional_notes).toBe("skip docs")
      expect(transitions[0]?.run.status).toBe("planning")
    } finally {
      server.stop(true)
    }
  })

  test("does not poll or recreate question inputs while interview.generating is false", async () => {
    let getCount = 0
    const current = makeSnapshot({
      interview: {
        generating: false,
        round: 1,
        max_rounds: 2,
        ready_to_launch: false,
        questions: [
          {
            id: "q1",
            header: "Scope",
            question: "Which target?",
            options: [{ label: "API" }],
            allow_other: true,
          },
        ],
        answers: [],
      },
    })

    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch() {
        getCount += 1
        return Response.json(current)
      },
    })

    try {
      const api = new VeaselApiClient(server.url.origin)
      let triggerRefresh: ((teamId: string) => void) | undefined
      function Fixture() {
        const dialog = useDialog()
        onMount(() =>
          openTeamworkInterviewDialog(dialog, {
            api,
            sessionId: "sess-1",
            initialSnapshot: current,
            subscribeRefresh: (listener) => {
              triggerRefresh = listener
              return () => {}
            },
            onTransitionToStatus: () => {},
          }),
        )
        return <box width="100%" height="100%" />
      }

      const setup = await testRender(
        () => (
          <DialogProvider>
            <Fixture />
          </DialogProvider>
        ),
        size,
      )
      setups.push(setup)
      await setup.renderOnce()
      await setup.renderOnce()

      await setup.mockInput.typeText("draft answer")
      await setup.renderOnce()
      expect(setup.captureCharFrame()).toContain("draft answer")

      // Waiting past the 2s poll interval must not poll while generating === false
      await Bun.sleep(2_200)
      await setup.renderOnce()
      expect(getCount).toBe(0)

      // Even if an SSE refresh delivers identical state, input text & focus stay intact
      triggerRefresh?.("team-1")
      await waitForCondition(setup, () => getCount === 1)
      await setup.mockInput.typeText(" more")
      await setup.renderOnce()
      expect(setup.captureCharFrame()).toContain("draft answer more")
    } finally {
      server.stop(true)
    }
  })

  test("handles multi-round Q&A and Launch Team transition", async () => {
    const actions: TeamworkInterviewInput[] = []
    const transitions: ApiTeamworkRunSnapshot[] = []
    let current = makeSnapshot({
      interview: {
        generating: false,
        round: 1,
        max_rounds: 2,
        ready_to_launch: false,
        questions: [
          {
            id: "q1",
            header: "Scope",
            question: "Which components should be updated?",
            options: [
              { label: "Backend only" },
              { label: "Full stack" },
            ],
            allow_other: true,
          },
        ],
        answers: [],
      },
    })

    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname
        if (path.endsWith("/interview")) {
          const body = await request.json() as TeamworkInterviewInput
          actions.push(body)
          if (body.action === "answer") {
            current = makeSnapshot({
              interview: {
                generating: false,
                round: 2,
                max_rounds: 2,
                ready_to_launch: true,
                questions: [],
                answers: body.answers ?? [],
              },
            })
            return Response.json(current)
          }
          if (body.action === "launch") {
            current = makeSnapshot({
              run: { status: "planning", phase_label: "Planning", phase_index: 2 },
              interview: { generating: false, round: 2, max_rounds: 2, ready_to_launch: true, questions: [], answers: [] },
            })
            return Response.json(current, { status: 202 })
          }
        }
        return Response.json(current)
      },
    })

    try {
      const api = new VeaselApiClient(server.url.origin)
      function Fixture() {
        const dialog = useDialog()
        onMount(() =>
          openTeamworkInterviewDialog(dialog, {
            api,
            sessionId: "sess-1",
            initialSnapshot: current,
            onTransitionToStatus: (snap) => transitions.push(snap),
          }),
        )
        return <box width="100%" height="100%" />
      }

      const setup = await testRender(
        () => (
          <DialogProvider>
            <Fixture />
          </DialogProvider>
        ),
        size,
      )
      setups.push(setup)
      await setup.renderOnce()
      await setup.renderOnce()

      const frame = setup.captureCharFrame()
      expect(frame).toContain("1. Scope:")
      expect(frame).toContain("[1] Backend only")

      await setup.mockInput.typeText("Full stack")
      setup.mockInput.pressEnter()
      await waitForScreen(setup, (frame) => frame.includes("Scoping brief is ready"))

      setup.mockInput.pressKey("l", { ctrl: true })
      await waitForCondition(setup, () => transitions.length === 1)

      expect(actions.map((item) => item.action)).toEqual(["answer", "launch"])
      expect(actions[0]?.answers).toEqual([{ question_id: "q1", answer: "Full stack" }])
      expect(transitions[0]?.run.status).toBe("planning")
    } finally {
      server.stop(true)
    }
  })
})

describe("TeamworkStatusDialog", () => {
  test("displays members, tasks, live #seq board, supports stop and integrate", async () => {
    const calls: string[] = []
    const integratedResults: ApiTeamworkIntegrateResponse[] = []
    let current = makeSnapshot({
      run: { status: "running", phase_label: "Running", phase_index: 3, phase_total: 4 },
      members: [
        {
          id: "m-0",
          team_id: "team-1",
          name: "coordinator",
          role: "coordinator",
          agent_id: "",
          status: "working",
          activity: "Coordinating milestones",
          owned_paths: [],
          created_at: "",
          updated_at: "",
        },
        {
          id: "m-1",
          team_id: "team-1",
          name: "implementer-1",
          role: "implementer",
          agent_id: "implementer",
          subagent_run_id: "sub-1",
          status: "working",
          owned_paths: ["src/auth.v"],
          provider: "anthropic",
          model: "claude-sonnet",
          created_at: "",
          updated_at: "",
        },
      ],
      tasks: [
        {
          id: "t-1",
          team_id: "team-1",
          seq: 1,
          title: "Implement PKCE",
          description: "Add verifier",
          role: "implementer",
          assigned_member: "implementer-1",
          owned_paths: ["src/auth.v"],
          depends_on: [],
          status: "running",
          created_at: "",
          updated_at: "",
        },
      ],
      board: [
        {
          id: 1,
          team_id: "team-1",
          seq: 1,
          author: "coordinator",
          kind: "brief",
          body: "Starting PKCE workstream",
          created_at: "",
        },
      ],
    })

    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname
        calls.push(`${request.method} ${path}`)
        if (path.endsWith("/cancel")) {
          current = makeSnapshot({
            ...current,
            run: { ...current.run, cancel_requested: true },
          })
          return Response.json(current, { status: 202 })
        }
        if (path.endsWith("/integrate")) {
          return Response.json({
            team_id: "team-1",
            total_proposals: 1,
            total_conflicts: 0,
            results: [
              {
                run_id: "sub-1",
                status: "integrated",
                proposals: [{ id: "edit-1", path: "src/auth.v", status: "pending", diff: "+pkce" }],
                conflicts: [],
              },
            ],
          })
        }
        return Response.json(current)
      },
    })

    try {
      const api = new VeaselApiClient(server.url.origin)
      let triggerRefresh: ((teamId: string) => void) | undefined
      function Fixture() {
        const dialog = useDialog()
        onMount(() =>
          openTeamworkStatusDialog(dialog, {
            api,
            sessionId: "sess-1",
            initialSnapshot: current,
            subscribeRefresh: (listener) => {
              triggerRefresh = listener
              return () => {}
            },
            onOpenReviewPanel: (result) => integratedResults.push(result),
          }),
        )
        return <box width="100%" height="100%" />
      }

      const setup = await testRender(
        () => (
          <DialogProvider>
            <Fixture />
          </DialogProvider>
        ),
        size,
      )
      setups.push(setup)
      await setup.renderOnce()
      await setup.renderOnce()

      const initialFrame = setup.captureCharFrame()
      expect(initialFrame).toContain("Add PKCE auth flow")
      expect(initialFrame).toContain("Phase 3/4 · Running")
      expect(initialFrame).toContain("implementer-1 (implementer)")
      expect(initialFrame).toContain("#1 Implement PKCE")
      expect(initialFrame).toContain("#1 [brief] coordinator: Starting PKCE workstream")
      expect(initialFrame).toContain("[C] Stop Team")

      // Stop Team hotkey
      setup.mockInput.pressKey("c")
      await waitForScreen(setup, (frame) => frame.includes("Cancellation requested."))

      // Transition to completed with SSE refresh -> [I] Integrate Changes becomes available
      current = makeSnapshot({
        run: { status: "completed", phase_label: "Completed", phase_index: 4, phase_total: 4 },
        members: [
          {
            ...current.members[0]!,
            status: "completed",
          },
          {
            ...current.members[1]!,
            status: "completed",
            result_summary: "Implemented PKCE",
          },
        ],
        tasks: [
          {
            ...current.tasks[0]!,
            status: "completed",
          },
        ],
        board: [
          ...current.board,
          {
            id: 2,
            team_id: "team-1",
            seq: 2,
            author: "implementer-1",
            kind: "done",
            body: "Completed PKCE (#1)",
            created_at: "",
          },
        ],
      })
      triggerRefresh?.("team-1")
      await waitForScreen(setup, (frame) => frame.includes("[I] Integrate Changes"))
      expect(setup.captureCharFrame()).toContain("#2 [done] implementer-1: Completed PKCE (#1)")

      setup.mockInput.pressKey("i")
      await waitForCondition(setup, () => integratedResults.length === 1)
      expect(integratedResults[0]?.total_proposals).toBe(1)
      expect(calls.some((call) => call.endsWith("/team-1/cancel"))).toBe(true)
      expect(calls.some((call) => call.endsWith("/team-1/integrate"))).toBe(true)
    } finally {
      server.stop(true)
    }
  })
})

describe("LiveApp /teamwork integration", () => {
  test("handles no-active-session status alert, Home auto-session launch, status cue, and palette", async () => {
    const sessions: Array<{ id: string; title: string; directory: string; created_at: string }> = []
    const createdTeamworkBodies: Array<Record<string, unknown>> = []
    let activeRun: ApiTeamworkRunSnapshot | null = null

    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const url = new URL(request.url)
        const path = url.pathname
        if (path === "/v1/sessions" && request.method === "GET") {
          return Response.json(sessions)
        }
        if (path === "/v1/sessions" && request.method === "POST") {
          const body = await request.json() as { title: string; directory: string }
          const created = {
            id: "sess-team-1",
            title: body.title,
            directory: body.directory,
            created_at: "2026-12-10T20:00:00Z",
          }
          sessions.push(created)
          return Response.json(created, { status: 201 })
        }
        if (path === "/v1/config/model") {
          return Response.json({
            active_provider: "anthropic",
            profiles: {
              anthropic: { model: "claude-sonnet", base_url: "", api_key_saved: true, max_output_tokens: 8192 },
            },
            providers: [],
            configured_providers: ["anthropic"],
            model_ready: true,
          })
        }
        if (path === "/v1/events") {
          return new Response(new ReadableStream<Uint8Array>({
            start(controller) {
              request.signal.addEventListener("abort", () => {
                try { controller.close() } catch {}
              }, { once: true })
            },
          }), { headers: { "content-type": "text/event-stream" } })
        }
        if (path.endsWith("/messages") || path.endsWith("/operations") || path.endsWith("/workspace/edits") || path.endsWith("/workspace/commands") || path.endsWith("/mcp-tool-calls") || path.endsWith("/cli-approvals")) {
          return Response.json([])
        }
        if (path === "/v1/sessions/sess-team-1/teamwork" && request.method === "GET") {
          return Response.json({
            session_id: "sess-team-1",
            active: activeRun,
            runs: activeRun ? [activeRun.run] : [],
          })
        }
        if (path === "/v1/sessions/sess-team-1/teamwork" && request.method === "POST") {
          const body = await request.json() as Record<string, unknown>
          createdTeamworkBodies.push(body)
          activeRun = makeSnapshot({
            run: {
              session_id: "sess-team-1",
              goal: String(body.prompt ?? ""),
              status: "running",
              phase_label: "Running",
              phase_index: 3,
              phase_total: 4,
              skip_interview: Boolean(body.skip_interview),
            },
          })
          return Response.json(activeRun, { status: 202 })
        }
        if (path === "/v1/sessions/sess-team-1/teamwork/team-1") {
          return Response.json(activeRun)
        }
        return Response.json({})
      },
    })

    const abort = new AbortController()
    try {
      const api = new VeaselApiClient(server.url.origin, abort.signal)
      const setup = await testRender(
        () => <LiveApp api={api} directory="/workspace/demo" />,
        size,
      )
      setups.push(setup)
      await setup.renderOnce()
      await setup.renderOnce()

      // 1. /teamwork status with no active session shows Session required alert
      await setup.mockInput.typeText("/teamwork status")
      setup.mockInput.pressEnter()
      await waitForScreen(setup, (frame) => frame.includes("Session required"))
      setup.mockInput.pressEnter()
      await waitForScreen(setup, (frame) => !frame.includes("Session required"))

      // 2. Command palette includes Start Teamwork (/teamwork) and Teamwork status
      setup.mockInput.pressKey("p", { ctrl: true })
      await waitForScreen(setup, (frame) => frame.includes("Filter commands"))
      await setup.mockInput.typeText("teamwork")
      await waitForScreen(setup, (frame) => frame.includes("Start Teamwork (/teamwork)") && frame.includes("Teamwork status"))
      setup.mockInput.pressEscape()
      await waitForScreen(setup, (frame) => !frame.includes("Filter commands"))

      // 3. /teamwork --skip-interview from Home auto-creates session and opens TeamworkStatusDialog
      await setup.mockInput.typeText("/teamwork --skip-interview Build auth")
      setup.mockInput.pressEnter()
      await waitForScreen(setup, (frame) => frame.includes("Phase 3/4 · Running") && frame.includes("Build auth"))

      expect(createdTeamworkBodies).toHaveLength(1)
      expect(createdTeamworkBodies[0]?.prompt).toBe("Build auth")
      expect(createdTeamworkBodies[0]?.skip_interview).toBe(true)

      // 4. Esc closes dialog while header shows live Team: Running (3/4) cue
      setup.mockInput.pressEscape()
      await waitForScreen(setup, (frame) => !frame.includes("[R] Refresh") && frame.includes("Team: Running (3/4)"))
    } finally {
      abort.abort()
      server.stop(true)
    }
  })
})

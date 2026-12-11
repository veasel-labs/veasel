import { afterEach, describe, expect, test } from "bun:test"
import {
  VeaselApiClient,
  type ApiTeamworkIntegrateResponse,
  type ApiTeamworkRunSnapshot,
  type ApiTeamworkSseEvent,
} from "../api-client"
import {
  formatTeamworkBoardLine,
  formatTeamworkMemberLine,
  formatTeamworkTaskLine,
  isTeamworkActiveStatus,
  isTeamworkTerminalStatus,
  parseTeamworkCommand,
  teamworkCanIntegrate,
  teamworkIntegrationReviewTarget,
  teamworkIntegrationSummary,
  teamworkPhaseBadge,
  teamworkSessionTitle,
  teamworkStatusCue,
} from "./teamwork"

function sampleSnapshot(overrides: Partial<ApiTeamworkRunSnapshot["run"]> = {}): ApiTeamworkRunSnapshot {
  return {
    run: {
      id: "team-1",
      request_id: "req-1",
      session_id: "sess-1",
      goal: "Build OAuth PKCE flow",
      refined_brief: "Build OAuth PKCE flow with tests",
      status: "running",
      phase_label: "Running",
      phase_index: 3,
      phase_total: 4,
      skip_interview: false,
      execution_policy: "ask",
      cancel_requested: false,
      created_at: "2026-12-10T20:00:00Z",
      updated_at: "2026-12-10T20:01:00Z",
      ...overrides,
    },
    interview: {
      generating: false,
      round: 1,
      max_rounds: 2,
      ready_to_launch: true,
      questions: [],
      answers: [],
    },
    members: [
      {
        id: "m-0",
        team_id: "team-1",
        name: "coordinator",
        role: "coordinator",
        agent_id: "",
        status: "working",
        activity: "Tracking implementers",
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
        task_id: "t-1",
        status: "completed",
        owned_paths: ["src/oauth.v"],
        provider: "anthropic",
        model: "claude-sonnet",
        result_summary: "Added PKCE helper",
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
        description: "Add PKCE verifier",
        role: "implementer",
        assigned_member: "implementer-1",
        subagent_run_id: "sub-1",
        owned_paths: ["src/oauth.v"],
        depends_on: [],
        status: "completed",
        note: "Done",
        created_at: "",
        updated_at: "",
      },
      {
        id: "t-2",
        team_id: "team-1",
        seq: 2,
        title: "Review PKCE",
        description: "Verify diff",
        role: "reviewer",
        assigned_member: "reviewer-1",
        owned_paths: [],
        depends_on: ["t-1"],
        status: "queued",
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
        body: "Decomposed into 2 milestones.",
        created_at: "",
      },
      {
        id: 2,
        team_id: "team-1",
        seq: 2,
        author: "implementer-1",
        kind: "done",
        body: "Added PKCE helper",
        refs: ["#1"],
        created_at: "",
      },
    ],
  }
}

describe("parseTeamworkCommand", () => {
  test("parses bare, status, cancel, stop, and prompt forms", () => {
    expect(parseTeamworkCommand("/teamwork")).toEqual({
      action: "launch",
      skipInterview: false,
      prompt: "",
    })
    expect(parseTeamworkCommand("  /teamwork   ")).toEqual({
      action: "launch",
      skipInterview: false,
      prompt: "",
    })
    expect(parseTeamworkCommand("/teamwork status")).toEqual({ action: "status" })
    expect(parseTeamworkCommand("/teamwork   STATUS ")).toEqual({ action: "status" })
    expect(parseTeamworkCommand("/teamwork cancel")).toEqual({ action: "cancel" })
    expect(parseTeamworkCommand("/teamwork stop")).toEqual({ action: "cancel" })
    expect(parseTeamworkCommand("/teamwork build OAuth PKCE")).toEqual({
      action: "launch",
      skipInterview: false,
      prompt: "build OAuth PKCE",
    })
  })

  test("parses leading skip flags in any order and preserves non-leading flags", () => {
    expect(parseTeamworkCommand("/teamwork --skip-interview")).toEqual({
      action: "launch",
      skipInterview: true,
      prompt: "",
    })
    expect(parseTeamworkCommand("/teamwork --fast --no-interview add tests")).toEqual({
      action: "launch",
      skipInterview: true,
      prompt: "add tests",
    })
    expect(parseTeamworkCommand("/teamwork add --fast tests")).toEqual({
      action: "launch",
      skipInterview: false,
      prompt: "add --fast tests",
    })
    expect(parseTeamworkCommand("/teamwork status check")).toEqual({
      action: "launch",
      skipInterview: false,
      prompt: "status check",
    })
  })

  test("rejects non-matching commands", () => {
    expect(parseTeamworkCommand("/teamworker status")).toBeNull()
    expect(parseTeamworkCommand("teamwork status")).toBeNull()
    expect(parseTeamworkCommand("")).toBeNull()
  })
})

describe("teamwork helpers", () => {
  test("formats session title, phase badge, and status bar cue", () => {
    expect(teamworkSessionTitle("")).toBe("Teamwork session")
    expect(teamworkSessionTitle("  add   tests  ")).toBe("Teamwork · add tests")
    expect(teamworkSessionTitle("x".repeat(80)).length).toBeLessThanOrEqual(60)

    const running = sampleSnapshot()
    expect(isTeamworkActiveStatus(running.run.status)).toBe(true)
    expect(isTeamworkTerminalStatus(running.run.status)).toBe(false)
    expect(teamworkPhaseBadge(running.run)).toBe("Phase 3/4 · Running")
    expect(teamworkStatusCue(running)).toBe("Team: Running (3/4)")

    const completed = sampleSnapshot({ status: "completed", phase_label: "Completed" })
    expect(isTeamworkTerminalStatus(completed.run.status)).toBe(true)
    expect(teamworkPhaseBadge(completed.run)).toBe("Completed")
    expect(teamworkStatusCue(completed)).toBeUndefined()
  })

  test("checks integration eligibility and formats lines", () => {
    expect(teamworkCanIntegrate(sampleSnapshot({ status: "running" }))).toBe(false)
    expect(teamworkCanIntegrate(sampleSnapshot({ status: "completed" }))).toBe(true)

    const integrate: ApiTeamworkIntegrateResponse = {
      team_id: "team-1",
      total_proposals: 1,
      total_conflicts: 1,
      results: [
        {
          run_id: "sub-1",
          status: "partial",
          proposals: [{ id: "edit-99", path: "src/oauth.v", status: "pending", diff: "+ok" }],
          conflicts: [{ path: "src/shared.v", reason: "overlapping implementers" }],
        },
      ],
    }
    expect(teamworkIntegrationReviewTarget(integrate)).toBe("edit-99")
    expect(teamworkIntegrationSummary(integrate)).toContain("1 proposal · 1 conflict")
    expect(teamworkIntegrationSummary(integrate)).toContain("src/shared.v")

    const snap = sampleSnapshot()
    expect(formatTeamworkMemberLine(snap.members[1]!)).toContain("implementer-1 (implementer)")
    expect(formatTeamworkMemberLine(snap.members[1]!)).toContain("anthropic/claude-sonnet")
    const seqMap = new Map(snap.tasks.map((t) => [t.id, t.seq]))
    expect(formatTeamworkTaskLine(snap.tasks[1]!, seqMap)).toContain("after #1")
    expect(formatTeamworkBoardLine(snap.board[1]!)).toBe("#2 [done] implementer-1: Added PKCE helper (#1)")
  })
})

describe("VeaselApiClient teamwork API & SSE", () => {
  const originalFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  test("calls all 6 /v1/sessions/:id/teamwork* routes", async () => {
    const calls: Array<{ method: string; url: string; body?: unknown }> = []
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = String(init?.method ?? "GET")
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined
      calls.push({ method, url, body })
      if (url.endsWith("/teamwork") && method === "GET") {
        return Response.json({ session_id: "sess-1", active: sampleSnapshot(), runs: [sampleSnapshot().run] })
      }
      if (url.endsWith("/integrate")) {
        return Response.json({ team_id: "team-1", results: [], total_proposals: 2, total_conflicts: 0 })
      }
      return Response.json(sampleSnapshot())
    }) as typeof fetch

    const api = new VeaselApiClient("http://127.0.0.1:4097")
    await api.createTeamwork("sess/1", { prompt: "goal", skip_interview: false })
    await api.listTeamwork("sess/1")
    await api.getTeamwork("sess/1", "team/1")
    await api.submitTeamworkInterview("sess/1", "team/1", { action: "skip" })
    await api.cancelTeamwork("sess/1", "team/1")
    const integrated = await api.integrateTeamwork("sess/1", "team/1")

    expect(integrated.total_proposals).toBe(2)
    expect(calls).toEqual([
      {
        method: "POST",
        url: "http://127.0.0.1:4097/v1/sessions/sess%2F1/teamwork",
        body: { prompt: "goal", skip_interview: false },
      },
      {
        method: "GET",
        url: "http://127.0.0.1:4097/v1/sessions/sess%2F1/teamwork",
        body: undefined,
      },
      {
        method: "GET",
        url: "http://127.0.0.1:4097/v1/sessions/sess%2F1/teamwork/team%2F1",
        body: undefined,
      },
      {
        method: "POST",
        url: "http://127.0.0.1:4097/v1/sessions/sess%2F1/teamwork/team%2F1/interview",
        body: { action: "skip" },
      },
      {
        method: "POST",
        url: "http://127.0.0.1:4097/v1/sessions/sess%2F1/teamwork/team%2F1/cancel",
        body: undefined,
      },
      {
        method: "POST",
        url: "http://127.0.0.1:4097/v1/sessions/sess%2F1/teamwork/team%2F1/integrate",
        body: undefined,
      },
    ])
  })

  test("dispatches teamwork.* SSE events to onTeamworkEvent", async () => {
    const controller = new AbortController()
    const encoder = new TextEncoder()
    globalThis.fetch = (async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(new ReadableStream<Uint8Array>({
      start(stream) {
        stream.enqueue(encoder.encode(
          `event: teamwork.interview_ready\ndata: ${JSON.stringify({
            session_id: "sess-1",
            data: { teamwork_id: "team-1", teamwork_status: "interviewing", teamwork_phase: "Scoping Interview" },
          })}\n\n`,
        ))
        stream.enqueue(encoder.encode(
          `event: teamwork.completed\ndata: ${JSON.stringify({
            session_id: "sess-1",
            data: { teamwork_id: "team-1", teamwork_status: "completed", teamwork_phase: "Completed" },
          })}\n\n`,
        ))
        stream.close()
      },
    }), { headers: { "content-type": "text/event-stream" } })) as typeof fetch

    const received: ApiTeamworkSseEvent[] = []
    const api = new VeaselApiClient("http://127.0.0.1:4097", controller.signal)
    await api.consumeEvents({
      onTeamworkEvent: (event) => {
        received.push(event)
        if (received.length >= 2) controller.abort()
      },
    }, { activeSessionId: () => "sess-1", activeTurnId: () => undefined })

    expect(received).toEqual([
      {
        type: "teamwork.interview_ready",
        session_id: "sess-1",
        data: { teamwork_id: "team-1", teamwork_status: "interviewing", teamwork_phase: "Scoping Interview" },
      },
      {
        type: "teamwork.completed",
        session_id: "sess-1",
        data: { teamwork_id: "team-1", teamwork_status: "completed", teamwork_phase: "Completed" },
      },
    ])
  })
})

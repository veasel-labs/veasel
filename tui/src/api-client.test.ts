import { afterEach, describe, expect, test } from "bun:test"
import { resolveLoopbackApiBase, VeaselApiClient, type ApiSession } from "./api-client"

describe("resolveLoopbackApiBase", () => {
  test("defaults to loopback port 4097", () => {
    expect(resolveLoopbackApiBase({})).toBe("http://127.0.0.1:4097")
  })

  test("honors VEASEL_PORT and VEASEL_API_URL on loopback", () => {
    expect(resolveLoopbackApiBase({ VEASEL_PORT: "5100" })).toBe("http://127.0.0.1:5100")
    expect(resolveLoopbackApiBase({ VEASEL_API_URL: "http://localhost:4200/" })).toBe(
      "http://localhost:4200",
    )
  })

  test("rejects non-loopback and credentialed URLs", () => {
    expect(() => resolveLoopbackApiBase({ VEASEL_API_URL: "http://example.com" })).toThrow(
      /loopback/,
    )
    expect(() =>
      resolveLoopbackApiBase({ VEASEL_API_URL: "http://user:pass@127.0.0.1:4097" }),
    ).toThrow(/loopback/)
    expect(() => resolveLoopbackApiBase({ VEASEL_API_URL: "https://127.0.0.1:4097" })).toThrow(
      /loopback/,
    )
  })
})

describe("VeaselApiClient health", () => {
  const originalFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  test("getHealth GETs /v1/health", async () => {
    let url = ""
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      url = String(input)
      return new Response(JSON.stringify({ healthy: true, version: "0.42.0-dev" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    }) as typeof fetch
    const client = new VeaselApiClient("http://127.0.0.1:4097")
    const health = await client.getHealth()
    expect(url).toContain("/v1/health")
    expect(health.version).toBe("0.42.0-dev")
  })
})

describe("VeaselApiClient installed CLI approvals", () => {
  const originalFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  test("lists and decides a durable approval for the exact session and request", async () => {
    const observed: Array<{ url: string; method: string }> = []
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      observed.push({ url: String(input), method: String(init?.method ?? "GET") })
      const approval = {
        id: "approval-1",
        session_id: "session/one",
        request_id: "request-1",
        tool_name: "Edit",
        input_json: '{"path":"a.ts"}',
        status: init?.method === "POST" ? "approved" : "pending",
        created_at: "",
        updated_at: "",
      }
      return Response.json(init?.method === "POST" ? approval : [approval])
    }) as typeof fetch
    const client = new VeaselApiClient("http://127.0.0.1:4097")
    const approvals = await client.listCliToolApprovals("session/one")
    const decision = await client.decideCliToolApproval("session/one", "approval/one", "approve")
    expect(approvals[0]?.request_id).toBe("request-1")
    expect(decision.status).toBe("approved")
    expect(observed).toEqual([
      { url: "http://127.0.0.1:4097/v1/sessions/session%2Fone/cli-approvals", method: "GET" },
      { url: "http://127.0.0.1:4097/v1/sessions/session%2Fone/cli-approvals/approval%2Fone/approve", method: "POST" },
    ])
  })
})

describe("VeaselApiClient model settings", () => {
  const originalFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  test("listProviderModels GETs the catalog for a provider", async () => {
    let url = ""
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      url = String(input)
      return new Response(
        JSON.stringify({
          provider: "openai-compatible",
          models: [{ id: "muse-wonder", name: "Muse Wonder" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    }) as typeof fetch
    const client = new VeaselApiClient("http://127.0.0.1:4097")
    const catalog = await client.listProviderModels("openai-compatible")
    expect(url).toContain("/v1/config/models?provider=openai-compatible")
    expect(catalog.models[0]?.id).toBe("muse-wonder")
  })

  test("discoverProviderModels POSTs credentials for catalog discovery", async () => {
    let method = ""
    let body = ""
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      method = String(init?.method ?? "GET")
      body = String(init?.body ?? "")
      return new Response(
        JSON.stringify({
          provider: "meta",
          models: [{ id: "muse-wonder", name: "Muse Wonder" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    }) as typeof fetch
    const client = new VeaselApiClient("http://127.0.0.1:4097")
    const catalog = await client.discoverProviderModels({
      provider: "meta",
      base_url: "https://api.meta.ai/v1",
      api_key: "test-key",
    })
    expect(method).toBe("POST")
    expect(JSON.parse(body)).toEqual({
      provider: "meta",
      base_url: "https://api.meta.ai/v1",
      api_key: "test-key",
    })
    expect(catalog.models[0]?.id).toBe("muse-wonder")
  })

  test("updateModelSettings POSTs the active model profile", async () => {
    let method = ""
    let body = ""
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      method = String(init?.method ?? "GET")
      body = String(init?.body ?? "")
      return new Response(
        JSON.stringify({
          active_provider: "openai-compatible",
          profiles: {
            "openai-compatible": {
              model: "muse-wonder",
              base_url: "https://api.example",
              api_key_saved: true,
              max_output_tokens: 8192,
            },
          },
          providers: [],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    }) as typeof fetch
    const client = new VeaselApiClient("http://127.0.0.1:4097")
    const view = await client.updateModelSettings({
      provider: "openai-compatible",
      model: "muse-wonder",
      base_url: "https://api.example",
      max_output_tokens: 8192,
    })
    expect(method).toBe("POST")
    expect(JSON.parse(body)).toEqual({
      provider: "openai-compatible",
      model: "muse-wonder",
      base_url: "https://api.example",
      max_output_tokens: 8192,
    })
    expect(view.active_provider).toBe("openai-compatible")
    expect(view.profiles["openai-compatible"]?.model).toBe("muse-wonder")
  })

  test("updateModelSettings forwards reasoning_effort in model profile payload", async () => {
    let body = ""
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      body = String(init?.body ?? "")
      return new Response(
        JSON.stringify({
          active_provider: "openai",
          profiles: {
            openai: {
              model: "gpt-5.4",
              base_url: "https://api.openai.com/v1",
              api_key_saved: true,
              max_output_tokens: 16384,
              reasoning_effort: "xhigh",
            },
          },
          providers: [],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    }) as typeof fetch
    const client = new VeaselApiClient("http://127.0.0.1:4097")
    const view = await client.updateModelSettings({
      provider: "openai",
      model: "gpt-5.4",
      reasoning_effort: "xhigh",
    })
    expect(JSON.parse(body)).toEqual({
      provider: "openai",
      model: "gpt-5.4",
      reasoning_effort: "xhigh",
    })
    expect(view.profiles.openai?.reasoning_effort).toBe("xhigh")
  })
})

describe("VeaselApiClient sendMessage", () => {
  const originalFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  test("includes execution_policy when not ask", async () => {
    let body = ""
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      body = String(init?.body ?? "")
      return new Response(JSON.stringify({ operation_id: "op-1", status: "running" }), {
        status: 202,
        headers: { "content-type": "application/json" },
      })
    }) as typeof fetch
    const client = new VeaselApiClient("http://127.0.0.1:4097")
    await client.sendMessage("sess-1", "hi", "op-1", undefined, "auto-edit")
    expect(JSON.parse(body)).toEqual({ content: "hi", execution_policy: "auto-edit" })
    await client.sendMessage("sess-1", "hi", "op-1", undefined, "ask")
    expect(JSON.parse(body)).toEqual({ content: "hi" })
  })

  test("gets and updates execution policy via /v1/config/execution-policy", async () => {
    const seen: Array<{ url: string; method: string; body?: string }> = []
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push({
        url: String(input),
        method: init?.method ?? "GET",
        body: init?.body ? String(init.body) : undefined,
      })
      return new Response(JSON.stringify({
        allow_auto_edit: true,
        allow_autonomous: false,
        default_policy: "auto-edit",
        effective_allow_auto_edit: true,
        effective_allow_autonomous: false,
        env_allow_auto_edit: false,
        env_allow_autonomous: false,
      }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    }) as typeof fetch

    const client = new VeaselApiClient("http://127.0.0.1:4097")
    const got = await client.getExecutionPolicy()
    expect(got.effective_allow_auto_edit).toBe(true)
    const updated = await client.updateExecutionPolicy({ allow_auto_edit: true, default_policy: "auto-edit" })
    expect(updated.default_policy).toBe("auto-edit")
    expect(seen).toEqual([
      { url: "http://127.0.0.1:4097/v1/config/execution-policy", method: "GET", body: undefined },
      {
        url: "http://127.0.0.1:4097/v1/config/execution-policy",
        method: "POST",
        body: JSON.stringify({ allow_auto_edit: true, default_policy: "auto-edit" }),
      },
    ])
  })

  test("gets and updates runtime settings via /v1/config/runtime", async () => {
    const seen: Array<{ url: string; method: string; body?: string }> = []
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push({
        url: String(input),
        method: init?.method ?? "GET",
        body: init?.body ? String(init.body) : undefined,
      })
      return new Response(JSON.stringify({
        shell_sandbox_network: "allow",
        sandbox_provider: "os",
        mcp_stdio_sandbox: "auto",
        architect_model: "",
        editor_model: "",
        prompt_caching: false,
        session_compaction_summarizer: true,
        parent_token_budget: 0,
        child_token_budget: 0,
        parent_cost_budget_usd: 0,
        child_cost_budget_usd: 0,
        allow_unpriced_models: true,
        mcp_lazy_discovery: true,
        mcp_lazy_threshold: 0,
        exthost_runtime: "auto",
        effective_shell_sandbox_network: "allow",
        effective_sandbox_provider: "os",
        effective_mcp_stdio_sandbox: "auto",
        effective_architect_model: "",
        effective_editor_model: "",
        effective_prompt_caching: false,
        effective_session_compaction_summarizer: true,
        effective_parent_token_budget: 1048576,
        effective_child_token_budget: 262144,
        effective_parent_cost_budget_usd: 0,
        effective_child_cost_budget_usd: 0,
        effective_allow_unpriced_models: true,
        effective_mcp_lazy_discovery: true,
        effective_mcp_lazy_threshold: 24,
        effective_exthost_runtime: "auto",
        env_overrides: [],
      }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    }) as typeof fetch

    const client = new VeaselApiClient("http://127.0.0.1:4097")
    const got = await client.getRuntimeSettings()
    expect(got.effective_shell_sandbox_network).toBe("allow")
    const updated = await client.updateRuntimeSettings({
      shell_sandbox_network: "allow",
      prompt_caching: false,
    })
    expect(updated.effective_prompt_caching).toBe(false)
    expect(seen).toEqual([
      { url: "http://127.0.0.1:4097/v1/config/runtime", method: "GET", body: undefined },
      {
        url: "http://127.0.0.1:4097/v1/config/runtime",
        method: "POST",
        body: JSON.stringify({ shell_sandbox_network: "allow", prompt_caching: false }),
      },
    ])
  })
})

describe("VeaselApiClient turn lifecycle events", () => {
  const originalFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  test("reports queued and started operation IDs from the replayable stream", async () => {
    const controller = new AbortController()
    const encoder = new TextEncoder()
    globalThis.fetch = (async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(new ReadableStream<Uint8Array>({
      start(stream) {
        for (const [type, id] of [["session.turn_queued", "queued-1"], ["session.turn_started", "queued-1"]]) {
          stream.enqueue(encoder.encode(
            `event: ${type}\ndata: ${JSON.stringify({
              session_id: "sess-1",
              data: { operation_id: id, status: type.endsWith("queued") ? "queued" : "running" },
            })}\n\n`,
          ))
        }
        stream.close()
      },
    }), { headers: { "content-type": "text/event-stream" } })) as typeof fetch
    const client = new VeaselApiClient("http://127.0.0.1:4097", controller.signal)
    const lifecycle: string[] = []
    await client.consumeEvents({
      onTurnQueued: (sessionId, id) => lifecycle.push(`queued:${sessionId}:${id}`),
      onTurnStarted: (sessionId, id) => {
        lifecycle.push(`started:${sessionId}:${id}`)
        controller.abort()
      },
    }, { activeSessionId: () => "sess-1", activeTurnId: () => undefined })
    expect(lifecycle).toEqual(["queued:sess-1:queued-1", "started:sess-1:queued-1"])
  })
})

describe("VeaselApiClient renameSession", () => {
  const originalFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  test("PATCHes session title", async () => {
    let method = ""
    let body = ""
    let url = ""
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      url = String(input)
      method = String(init?.method ?? "GET")
      body = String(init?.body ?? "")
      return new Response(
        JSON.stringify({
          id: "sess-1",
          title: "Renamed",
          directory: "/tmp",
          created_at: "2026-10-16T00:00:00Z",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    }) as typeof fetch
    const client = new VeaselApiClient("http://127.0.0.1:4097")
    const session = await client.renameSession("sess-1", "Renamed")
    expect(method).toBe("PATCH")
    expect(url).toContain("/v1/sessions/sess-1")
    expect(JSON.parse(body)).toEqual({ title: "Renamed" })
    expect(session.title).toBe("Renamed")
  })
})

describe("VeaselApiClient git worktrees", () => {
  const originalFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  test("listGitWorktrees GETs the session catalog", async () => {
    const calls: string[] = []
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      calls.push(String(input))
      return new Response(
        JSON.stringify({
          worktrees: [
            {
              path: "/tmp/repo",
              branch: "main",
              locked: false,
              missing: false,
              is_main: true,
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    }) as typeof fetch

    const client = new VeaselApiClient("http://127.0.0.1:4097")
    const catalog = await client.listGitWorktrees("sess-1")
    expect(calls[0]).toContain("/v1/sessions/sess-1/workspace/git/worktrees")
    expect(catalog.worktrees).toHaveLength(1)
    expect(catalog.worktrees[0]?.is_main).toBe(true)
  })

  test("addGitWorktree POSTs path and new_branch", async () => {
    let body = ""
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      body = String(init?.body ?? "")
      return new Response(
        JSON.stringify({
          path: "/tmp/feature",
          branch: "feature",
          locked: false,
          missing: false,
          is_main: false,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    }) as typeof fetch

    const client = new VeaselApiClient("http://127.0.0.1:4097")
    const tree = await client.addGitWorktree("sess-1", {
      path: "/tmp/feature",
      new_branch: "feature",
    })
    expect(JSON.parse(body)).toEqual({ path: "/tmp/feature", new_branch: "feature" })
    expect(tree.path).toBe("/tmp/feature")
  })
})

describe("VeaselApiClient workspace edits", () => {
  const originalFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  test("listWorkspaceEdits and getWorkspaceEdit hit session edit routes", async () => {
    const calls: string[] = []
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input)
      calls.push(url)
      if (url.includes("/workspace/edits/") && !url.endsWith("/workspace/edits")) {
        return new Response(
          JSON.stringify({
            id: "edit-1",
            path: "src/main.v",
            status: "pending",
            diff: "--- a\n+++ b\n+hi\n",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        )
      }
      return new Response(
        JSON.stringify([{ id: "edit-1", path: "src/main.v", status: "pending" }]),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    }) as typeof fetch

    const client = new VeaselApiClient("http://127.0.0.1:4097")
    const listed = await client.listWorkspaceEdits("sess-1")
    expect(calls[0]).toContain("/v1/sessions/sess-1/workspace/edits")
    expect(listed[0]?.path).toBe("src/main.v")
    const proposal = await client.getWorkspaceEdit("sess-1", "edit-1")
    expect(calls[1]).toContain("/workspace/edits/edit-1")
    expect(proposal.diff).toContain("+hi")
  })

  test("decideWorkspaceEdit POSTs approve/reject", async () => {
    let method = ""
    let url = ""
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      url = String(input)
      method = String(init?.method ?? "GET")
      return new Response(JSON.stringify({ id: "edit-1", status: "applied" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    }) as typeof fetch
    const client = new VeaselApiClient("http://127.0.0.1:4097")
    const result = await client.decideWorkspaceEdit("sess-1", "edit-1", "approve")
    expect(method).toBe("POST")
    expect(url).toContain("/workspace/edits/edit-1/approve")
    expect(result.status).toBe("applied")
  })

  test("listWorkspaceCommands and decideWorkspaceCommand hit command routes", async () => {
    const calls: Array<{ url: string; method: string }> = []
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      calls.push({ url, method: String(init?.method ?? "GET") })
      if (url.includes("/approve") || url.includes("/reject")) {
        return new Response(JSON.stringify({ id: "cmd-1", status: "rejected" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      }
      if (url.includes("/workspace/commands/")) {
        return new Response(
          JSON.stringify({
            id: "cmd-1",
            command: "echo hi",
            cwd: "/tmp",
            timeout_seconds: 30,
            status: "pending",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        )
      }
      return new Response(
        JSON.stringify([
          {
            id: "cmd-1",
            command: "echo hi",
            cwd: "/tmp",
            timeout_seconds: 30,
            status: "pending",
          },
        ]),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    }) as typeof fetch
    const client = new VeaselApiClient("http://127.0.0.1:4097")
    const listed = await client.listWorkspaceCommands("sess-1")
    expect(listed[0]?.command).toBe("echo hi")
    await client.getWorkspaceCommand("sess-1", "cmd-1")
    await client.decideWorkspaceCommand("sess-1", "cmd-1", "reject")
    expect(calls.map((call) => call.method)).toEqual(["GET", "GET", "POST"])
    expect(calls[2]?.url).toContain("/workspace/commands/cmd-1/reject")
  })
})

describe("VeaselApiClient usage and MCP", () => {
  const originalFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  test("getSessionUsage and listSessionMcpServers hit session routes", async () => {
    const calls: string[] = []
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input)
      calls.push(url)
      if (url.includes("/usage")) {
        return new Response(
          JSON.stringify({
            session_id: "sess-1",
            completed_turns: 2,
            reported_turns: 1,
            input_tokens: 10,
            output_tokens: 4,
            usage_reported: true,
            cache_read_tokens: 0,
            cache_creation_tokens: 0,
            cache_reported: false,
            reasoning_tokens: 0,
            reasoning_reported: false,
            cost: "unavailable",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        )
      }
      return new Response(
        JSON.stringify([{ plugin_name: "local-tools", server_name: "workspace" }]),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    }) as typeof fetch

    const client = new VeaselApiClient("http://127.0.0.1:4097")
    const usage = await client.getSessionUsage("sess-1")
    expect(calls[0]).toContain("/v1/sessions/sess-1/usage")
    expect(usage.input_tokens).toBe(10)
    const servers = await client.listSessionMcpServers("sess-1")
    expect(calls[1]).toContain("/v1/sessions/sess-1/mcp-servers")
    expect(servers[0]?.server_name).toBe("workspace")
  })

  test("getUsage hits the global usage route", async () => {
    const calls: string[] = []
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      calls.push(String(input))
      return new Response(
        JSON.stringify({
          sessions: 2,
          completed_turns: 3,
          reported_turns: 2,
          input_tokens: 150,
          output_tokens: 30,
          usage_reported: true,
          cache_read_tokens: 0,
          cache_creation_tokens: 0,
          cache_reported: false,
          reasoning_tokens: 0,
          reasoning_reported: false,
          cost: "unavailable",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    }) as typeof fetch

    const client = new VeaselApiClient("http://127.0.0.1:4097")
    const usage = await client.getUsage()
    expect(calls[0]).toContain("/v1/usage")
    expect(usage.sessions).toBe(2)
    expect(usage.input_tokens).toBe(150)
  })

  test("listGlobalOperations sends a bounded cursor page request", async () => {
    let requestedUrl = ""
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      requestedUrl = String(input)
      return new Response(JSON.stringify({
        operations: [{
          session_title: "Example",
          operation: { id: "op-id", session_id: "session-id", status: "completed" },
        }],
        next_before: "op-id",
      }), { status: 200, headers: { "content-type": "application/json" } })
    }) as typeof fetch
    const client = new VeaselApiClient("http://127.0.0.1:4097")
    const page = await client.listGlobalOperations({ before: "cursor-id", limit: 50, search: "  parser error  " })
    expect(requestedUrl).toBe("http://127.0.0.1:4097/v1/operations?before=cursor-id&limit=50&search=parser+error")
    expect(page.operations[0]?.session_title).toBe("Example")
    expect(page.next_before).toBe("op-id")
  })

  test("forkSession posts to the fork route", async () => {
    const calls: Array<{ url: string; method?: string }> = []
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), method: init?.method })
      return new Response(
        JSON.stringify({
          id: "sess-2",
          title: "Chat (fork)",
          directory: "/tmp/work",
          created_at: "2026-10-19T00:00:00Z",
        }),
        { status: 201, headers: { "content-type": "application/json" } },
      )
    }) as typeof fetch

    const client = new VeaselApiClient("http://127.0.0.1:4097")
    const forked = await client.forkSession("sess-1")
    expect(calls[0]?.url).toContain("/v1/sessions/sess-1/fork")
    expect(calls[0]?.method).toBe("POST")
    expect(forked.id).toBe("sess-2")
    expect(forked.title).toBe("Chat (fork)")
  })

  test("deleteSession issues DELETE to the session route", async () => {
    const calls: Array<{ url: string; method?: string }> = []
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), method: init?.method })
      return new Response(JSON.stringify({ deleted: "sess-1" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    }) as typeof fetch

    const client = new VeaselApiClient("http://127.0.0.1:4097")
    const result = await client.deleteSession("sess-1")
    expect(calls[0]?.url).toContain("/v1/sessions/sess-1")
    expect(calls[0]?.method).toBe("DELETE")
    expect(result.deleted).toBe("sess-1")
  })

  test("listConfiguredMcpServers passes directory query", async () => {
    let url = ""
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      url = String(input)
      return new Response(JSON.stringify({ servers: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    }) as typeof fetch
    const client = new VeaselApiClient("http://127.0.0.1:4097")
    await client.listConfiguredMcpServers("/tmp/proj")
    expect(url).toContain("/v1/mcp-servers?")
    expect(url).toContain("directory=%2Ftmp%2Fproj")
  })

  test("configured MCP mutations use the scoped server API", async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = []
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), method: init?.method ?? "GET", body: typeof init?.body === "string" ? init.body : undefined })
      return new Response(JSON.stringify({ name: "docs", transport: "stdio", scope: "project", enabled: false }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    }) as typeof fetch
    const client = new VeaselApiClient("http://127.0.0.1:4097")
    await client.addConfiguredMcpServer({ name: "docs", transport: "stdio", command: "node", args: ["server.js"], scope: "project", directory: "/tmp/proj" })
    await client.updateConfiguredMcpServer("docs", { enabled: false, scope: "project", directory: "/tmp/proj" })
    await client.removeConfiguredMcpServer("docs", "project", "/tmp/proj")
    expect(calls.map(({ method }) => method)).toEqual(["POST", "PATCH", "DELETE"])
    expect(calls[0]?.url).toBe("http://127.0.0.1:4097/v1/mcp-servers")
    expect(JSON.parse(calls[0]?.body ?? "{}")).toMatchObject({ scope: "project", directory: "/tmp/proj", enabled: true })
    expect(calls[1]?.url).toContain("scope=project&directory=%2Ftmp%2Fproj")
    expect(calls[2]?.url).toContain("/v1/mcp-servers/docs?scope=project&directory=%2Ftmp%2Fproj")
  })
})

describe("VeaselApiClient session runner", () => {
  const originalFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  test("lists installed CLI provider capability records", async () => {
    let url = ""
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      url = String(input)
      return new Response(JSON.stringify([{ id: "opencode", installed: true }]), { status: 200 })
    }) as typeof fetch
    const providers = await new VeaselApiClient("http://127.0.0.1:4097").listCliProviders()
    expect(url).toBe("http://127.0.0.1:4097/v1/providers/cli")
    expect(providers[0]?.id).toBe("opencode")
  })

  test("patches a session runner with its optimistic preferences version", async () => {
    let request: RequestInit | undefined
    let url = ""
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      url = String(input)
      request = init
      return new Response(JSON.stringify({ id: "s-1", preferred_provider: "opencode" }), { status: 200 })
    }) as typeof fetch
    const client = new VeaselApiClient("http://127.0.0.1:4097")
    const updated = await client.updateSessionTarget({ id: "s/1", prefs_version: 4 } as ApiSession, "opencode")
    expect(url).toBe("http://127.0.0.1:4097/v1/sessions/s%2F1")
    expect(request?.method).toBe("PATCH")
    expect(JSON.parse(String(request?.body))).toEqual({
      preferred_provider: "opencode",
      preferred_model: "",
      expected_prefs_version: 4,
    })
    expect(updated.preferred_provider).toBe("opencode")
  })

  test("updateSessionPreferences PATCHes reasoning_effort and model fields with optimistic version", async () => {
    let request: RequestInit | undefined
    let url = ""
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      url = String(input)
      request = init
      return new Response(
        JSON.stringify({
          id: "s-1",
          preferred_provider: "claude-code",
          preferred_model: "claude-opus-4-6",
          reasoning_effort: "high",
          prefs_version: 5,
        }),
        { status: 200 },
      )
    }) as typeof fetch
    const client = new VeaselApiClient("http://127.0.0.1:4097")
    const updated = await client.updateSessionPreferences("s-1", {
      expected_prefs_version: 4,
      preferred_provider: "claude-code",
      preferred_model: "claude-opus-4-6",
      reasoning_effort: "high",
    })
    expect(url).toBe("http://127.0.0.1:4097/v1/sessions/s-1")
    expect(request?.method).toBe("PATCH")
    expect(JSON.parse(String(request?.body))).toEqual({
      expected_prefs_version: 4,
      preferred_provider: "claude-code",
      preferred_model: "claude-opus-4-6",
      reasoning_effort: "high",
    })
    expect(updated.reasoning_effort).toBe("high")
    expect(updated.preferred_model).toBe("claude-opus-4-6")
  })

  test("updateSessionPreferences sends only provided fields when updating reasoning_effort alone", async () => {
    let body = ""
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      body = String(init?.body ?? "")
      return new Response(
        JSON.stringify({ id: "s-2", reasoning_effort: "", prefs_version: 3 }),
        { status: 200 },
      )
    }) as typeof fetch
    const client = new VeaselApiClient("http://127.0.0.1:4097")
    const updated = await client.updateSessionPreferences("s-2", {
      expected_prefs_version: 2,
      reasoning_effort: "",
    })
    expect(JSON.parse(body)).toEqual({
      expected_prefs_version: 2,
      reasoning_effort: "",
    })
    expect(updated.reasoning_effort).toBe("")
  })
})

describe("VeaselApiClient error surfacing", () => {
  const originalFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  function failingFetch(body: BodyInit | null, status: number) {
    globalThis.fetch = (async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(body, { status })) as typeof fetch
    return new VeaselApiClient("http://127.0.0.1:4097")
  }

  test("JSON error bodies surface the backend message, not raw JSON", async () => {
    const client = failingFetch(
      JSON.stringify({ error: "No model provider is configured. Run `veasel config model set`." }),
      503,
    )
    const failure = client.createSession("t", "/tmp").catch((error: unknown) => error)
    const error = await failure
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toBe(
      "HTTP 503: No model provider is configured. Run `veasel config model set`.",
    )
  })

  test("status-only endpoints also surface the backend message", async () => {
    const client = failingFetch(JSON.stringify({ error: "session store unavailable" }), 503)
    await expect(client.listSessions()).rejects.toThrow("HTTP 503: session store unavailable")
  })

  test("plain-text and empty bodies keep a useful message", async () => {
    await expect(failingFetch("upstream exploded", 502).listSessions()).rejects.toThrow(
      "HTTP 502: upstream exploded",
    )
    await expect(failingFetch(null, 500).listSessions()).rejects.toThrow("HTTP 500")
  })
})

describe("VeaselApiClient plugin library", () => {
  const originalFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  test("listLibraryPlugins GETs /v1/plugins/library", async () => {
    let url = ""
    let method = ""
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      url = String(input)
      method = String(init?.method ?? "GET")
      return Response.json({
        name: "official",
        entries: [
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
        ],
      })
    }) as typeof fetch
    const client = new VeaselApiClient("http://127.0.0.1:4097")
    const catalog = await client.listLibraryPlugins()
    expect(method).toBe("GET")
    expect(url).toBe("http://127.0.0.1:4097/v1/plugins/library")
    expect(catalog.name).toBe("official")
    expect(catalog.entries[0]?.review_provenance_valid).toBe(true)
    expect(catalog.entries[0]?.installed).toBe(true)
  })

  test("installLibraryPlugin POSTs explicit opt-in and update flags", async () => {
    const calls: Array<{ url: string; method: string; body: unknown }> = []
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: String(init?.method ?? "GET"),
        body: JSON.parse(String(init?.body ?? "{}")),
      })
      return Response.json({
        name: "community/kit",
        path: "/plugins/community-kit",
        skill_count: 2,
        mcp_server_count: 1,
      })
    }) as typeof fetch
    const client = new VeaselApiClient("http://127.0.0.1:4097")
    await client.installLibraryPlugin("community/kit")
    const installed = await client.installLibraryPlugin("community/kit", {
      allow_community: true,
      accept_dangerous: true,
      update: true,
    })
    expect(installed.name).toBe("community/kit")
    expect(calls).toEqual([
      {
        url: "http://127.0.0.1:4097/v1/plugins/library/community%2Fkit/install",
        method: "POST",
        body: { allow_community: false, accept_dangerous: false, update: false },
      },
      {
        url: "http://127.0.0.1:4097/v1/plugins/library/community%2Fkit/install",
        method: "POST",
        body: { allow_community: true, accept_dangerous: true, update: true },
      },
    ])
  })

  test("removeLibraryPlugin DELETEs /v1/plugins/library/:id and surfaces errors", async () => {
    const calls: Array<{ url: string; method: string }> = []
    let mode: "json" | "empty" | "not_found" = "json"
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), method: String(init?.method ?? "GET") })
      if (mode === "json") return Response.json({ removed: "review-tools" })
      if (mode === "empty") return new Response(null, { status: 204 })
      return Response.json({ error: "plugin link not found" }, { status: 404 })
    }) as typeof fetch
    const client = new VeaselApiClient("http://127.0.0.1:4097")
    expect(await client.removeLibraryPlugin("review-tools")).toEqual({ removed: "review-tools" })
    mode = "empty"
    expect(await client.removeLibraryPlugin("other/kit")).toEqual({ removed: "other/kit" })
    mode = "not_found"
    await expect(client.removeLibraryPlugin("missing")).rejects.toThrow("HTTP 404: plugin link not found")
    expect(calls).toEqual([
      { url: "http://127.0.0.1:4097/v1/plugins/library/review-tools", method: "DELETE" },
      { url: "http://127.0.0.1:4097/v1/plugins/library/other%2Fkit", method: "DELETE" },
      { url: "http://127.0.0.1:4097/v1/plugins/library/missing", method: "DELETE" },
    ])
  })
})

describe("VeaselApiClient steerSession and listBoardIssues", () => {
  const originalFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  test("steerSession POSTs /v1/sessions/:id/steer with directive and rejects empty directives", async () => {
    const calls: Array<{ url: string; method: string; body: Record<string, unknown> }> = []
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: String(init?.method ?? "GET"),
        body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
      })
      return Response.json(
        {
          ok: true,
          session_id: "sess/1",
          supports_mid_run_steer: true,
          pending_count: 1,
          directive: {
            id: "steer-1",
            session_id: "sess/1",
            author: "tui-operator",
            priority: "urgent",
            directive: "check auth edge cases",
            status: "queued",
            delivery_channel: "v_native",
            created_at: "2026-12-17T00:00:00Z",
          },
        },
        { status: 202 },
      )
    }) as typeof fetch

    const client = new VeaselApiClient("http://127.0.0.1:4097")
    await expect(client.steerSession("sess/1", "   ")).rejects.toThrow("Steering directive cannot be empty")
    const res = await client.steerSession("sess/1", "  check auth edge cases  ", { priority: "urgent" })
    expect(res.ok).toBe(true)
    expect(res.supports_mid_run_steer).toBe(true)
    expect(res.pending_count).toBe(1)
    expect(calls).toEqual([
      {
        url: "http://127.0.0.1:4097/v1/sessions/sess%2F1/steer",
        method: "POST",
        body: {
          directive: "check auth edge cases",
          message: "check auth edge cases",
          author: "tui-operator",
          priority: "urgent",
        },
      },
    ])
  })

  test("listBoardIssues GETs /v1/board/issues with optional project_id and status filters", async () => {
    const urls: string[] = []
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      urls.push(String(input))
      return Response.json({
        ok: true,
        issues: [
          {
            id: "iss-1",
            project_id: "veasel",
            title: "Verify TUI board parity",
            body: "",
            status: "in_progress",
            priority: "high",
            assignee_preset_id: "",
            linked_session_id: "",
            wakeup_at: "",
            wakeup_reason: "",
            created_at: "2026-12-17T00:00:00Z",
            updated_at: "2026-12-17T00:00:00Z",
          },
        ],
      })
    }) as typeof fetch

    const client = new VeaselApiClient("http://127.0.0.1:4097")
    const all = await client.listBoardIssues()
    const filtered = await client.listBoardIssues("veasel", "in_progress")
    expect(all.issues).toHaveLength(1)
    expect(filtered.issues[0]?.title).toBe("Verify TUI board parity")
    expect(urls).toEqual([
      "http://127.0.0.1:4097/v1/board/issues",
      "http://127.0.0.1:4097/v1/board/issues?project_id=veasel&status=in_progress",
    ])
  })
})

describe("VeaselApiClient multi-toolkit scoping, agents, presets, and sessions", () => {
  const originalFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  test("createSession omits options when unset and forwards plugin_agent or system_prompt/skills when set", async () => {
    const bodies: Array<Record<string, unknown>> = []
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>)
      return Response.json({
        id: "sess-new",
        title: "Agent session",
        directory: "/tmp/proj",
        created_at: "2026-12-19T00:00:00Z",
      })
    }) as typeof fetch

    const client = new VeaselApiClient("http://127.0.0.1:4097")
    await client.createSession("Plain", "/tmp/proj")
    await client.createSession("Architect", "/tmp/proj", {
      plugin_agent: "nanlabs-agents/nanlabs-architect",
    })
    await client.createSession("Preset", "/tmp/proj", {
      system_prompt: "Focus on security.",
      skills: ["core/audit"],
    })

    expect(bodies).toEqual([
      { title: "Plain", directory: "/tmp/proj" },
      {
        title: "Architect",
        directory: "/tmp/proj",
        plugin_agent: "nanlabs-agents/nanlabs-architect",
      },
      {
        title: "Preset",
        directory: "/tmp/proj",
        system_prompt: "Focus on security.",
        skills: ["core/audit"],
      },
    ])
  })

  test("addPluginLink omits scope fields for undefined or unconstrained global and sends constrained scopes", async () => {
    const calls: Array<{ url: string; method: string; body: Record<string, unknown> }> = []
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: String(init?.method ?? "GET"),
        body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
      })
      return Response.json({ name: "demo", path: "/tmp/demo" })
    }) as typeof fetch

    const client = new VeaselApiClient("http://127.0.0.1:4097")
    await client.addPluginLink("/tmp/a")
    await client.addPluginLink("/tmp/b", true, { scope: "global" })
    await client.addPluginLink("/tmp/c", false, {
      scope: "group",
      group_ids: ["client-engineering"],
    })
    await client.addPluginLink("/tmp/d", true, {
      scope: "social",
      require_social_enabled: true,
    })
    await client.updatePluginLinkScope("nanlabs/forge", {
      scope: "project",
      project_ids: ["veasel"],
    })

    expect(calls).toEqual([
      {
        url: "http://127.0.0.1:4097/v1/plugins/links",
        method: "POST",
        body: { path: "/tmp/a", replace: false },
      },
      {
        url: "http://127.0.0.1:4097/v1/plugins/links",
        method: "POST",
        body: { path: "/tmp/b", replace: true },
      },
      {
        url: "http://127.0.0.1:4097/v1/plugins/links",
        method: "POST",
        body: {
          path: "/tmp/c",
          replace: false,
          scope: "group",
          group_ids: ["client-engineering"],
        },
      },
      {
        url: "http://127.0.0.1:4097/v1/plugins/links",
        method: "POST",
        body: {
          path: "/tmp/d",
          replace: true,
          scope: "social",
          require_social_enabled: true,
        },
      },
      {
        url: "http://127.0.0.1:4097/v1/plugins/links/nanlabs%2Fforge/scope",
        method: "PATCH",
        body: {
          scope: "project",
          project_ids: ["veasel"],
        },
      },
    ])
  })

  test("listPluginAgents and listPresets hit scoped endpoints", async () => {
    const urls: string[] = []
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input)
      urls.push(url)
      if (url.includes("/v1/plugins/agents")) {
        return Response.json({
          ok: true,
          directory: "/tmp/work",
          agents: [
            {
              id: "nanlabs-agents/nanlabs-architect",
              plugin_name: "nanlabs-agents",
              name: "nanlabs-architect",
              description: "Architecture specialist",
              scope: { scope: "group", group_ids: ["client-engineering"] },
              enabled: true,
            },
          ],
        })
      }
      return Response.json({
        ok: true,
        presets: [
          {
            id: "security-reviewer",
            name: "Security Reviewer",
            role: "reviewer",
            system_prompt: "Audit changes",
            skills: ["core/audit"],
          },
        ],
      })
    }) as typeof fetch

    const client = new VeaselApiClient("http://127.0.0.1:4097")
    const agents = await client.listPluginAgents("/tmp/work")
    const presets = await client.listPresets()
    expect(agents.agents[0]?.id).toBe("nanlabs-agents/nanlabs-architect")
    expect(presets.presets[0]?.name).toBe("Security Reviewer")
    expect(urls).toEqual([
      "http://127.0.0.1:4097/v1/plugins/agents?directory=%2Ftmp%2Fwork",
      "http://127.0.0.1:4097/v1/presets",
    ])
  })
})

describe("VeaselApiClient live tool, subagent, compaction, and steering SSE events", () => {
  const originalFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  test("parses tool.*, subagent.updated, session.compaction, and session.steering_* scoped strictly to activeSessionId()", async () => {
    const controller = new AbortController()
    const encoder = new TextEncoder()
    const frames = [
      // Wrong session_id frames must be ignored strictly.
      {
        event: "tool.started",
        data: {
          session_id: "sess-other",
          data: { tool_call_id: "wrong-1", tool_name: "Bash", tool_kind: "command" },
        },
      },
      {
        event: "subagent.updated",
        data: {
          session_id: "sess-other",
          data: { subagent_run_id: "sub-wrong", subagent_status: "running" },
        },
      },
      {
        event: "session.compaction",
        data: {
          session_id: "sess-other",
          data: { compaction_summarized_messages: 99 },
        },
      },
      {
        event: "session.steering_queued",
        data: {
          session_id: "sess-other",
          data: { delta: "wrong session steer" },
        },
      },
      // Active session frames must be dispatched.
      {
        event: "tool.started",
        data: {
          session_id: "sess-active",
          data: {
            operation_id: "op-1",
            tool_call_id: "call-1",
            tool_name: "workspace_read_file",
            tool_kind: "read",
            tool_title: "workspace_read_file: main.v",
          },
        },
      },
      {
        event: "tool.finished",
        data: {
          session_id: "sess-active",
          data: {
            operation_id: "op-1",
            tool_call_id: "call-1",
            tool_name: "workspace_read_file",
            tool_ok: true,
            tool_output_preview: "module main",
          },
        },
      },
      {
        event: "subagent.updated",
        data: {
          session_id: "sess-active",
          data: {
            operation_id: "op-1",
            subagent_run_id: "sub-1",
            subagent_status: "running",
            error: "",
          },
        },
      },
      {
        event: "session.compaction",
        data: {
          session_id: "sess-active",
          data: {
            operation_id: "op-1",
            compaction_bytes_before: 100_000,
            compaction_bytes_after: 12_000,
            compaction_summarized_messages: 42,
            compaction_kept_messages: 16,
            compaction_reason: "message_pressure",
          },
        },
      },
      {
        event: "session.steering_queued",
        data: {
          session_id: "sess-active",
          data: {
            operation_id: "op-1",
            steering_id: "st-1",
            status: "queued",
            delta: "focus on tests",
            steering_channel: "claude_stream_json",
          },
        },
      },
      {
        event: "session.steering_applied",
        data: {
          session_id: "sess-active",
          data: {
            operation_id: "op-1",
            steering_id: "st-1",
            status: "injected_mid_turn",
            delta: "focus on tests",
            steering_channel: "claude_stream_json",
          },
        },
      },
    ]

    globalThis.fetch = (async () => new Response(new ReadableStream<Uint8Array>({
      start(stream) {
        for (const frame of frames) {
          stream.enqueue(encoder.encode(`event: ${frame.event}\ndata: ${JSON.stringify(frame.data)}\n\n`))
        }
        stream.close()
      },
    }), { headers: { "content-type": "text/event-stream" } })) as unknown as typeof fetch

    const received: Record<string, unknown[]> = {
      toolStarted: [],
      toolFinished: [],
      subagentUpdated: [],
      compaction: [],
      steeringQueued: [],
      steeringApplied: [],
    }
    const client = new VeaselApiClient("http://127.0.0.1:4097", controller.signal)
    await client.consumeEvents({
      onToolStarted: (ev) => received.toolStarted.push(ev),
      onToolFinished: (ev) => received.toolFinished.push(ev),
      onSubagentUpdated: (ev) => received.subagentUpdated.push(ev),
      onSessionCompaction: (ev) => received.compaction.push(ev),
      onSteeringQueued: (ev) => received.steeringQueued.push(ev),
      onSteeringApplied: (ev) => {
        received.steeringApplied.push(ev)
        controller.abort()
      },
    }, { activeSessionId: () => "sess-active", activeTurnId: () => undefined })

    expect(received.toolStarted).toEqual([
      {
        type: "tool.started",
        session_id: "sess-active",
        operation_id: "op-1",
        call_id: "call-1",
        tool_name: "workspace_read_file",
        tool_kind: "read",
        title: "workspace_read_file: main.v",
        ok: undefined,
        output_preview: undefined,
        parent_item_id: undefined,
      },
    ])
    expect(received.toolFinished).toEqual([
      {
        type: "tool.finished",
        session_id: "sess-active",
        operation_id: "op-1",
        call_id: "call-1",
        tool_name: "workspace_read_file",
        tool_kind: undefined,
        title: undefined,
        ok: true,
        output_preview: "module main",
        parent_item_id: undefined,
      },
    ])
    expect(received.subagentUpdated).toEqual([
      {
        session_id: "sess-active",
        operation_id: "op-1",
        subagent_run_id: "sub-1",
        subagent_status: "running",
        error: "",
        subagent_untrusted: undefined,
      },
    ])
    expect(received.compaction).toEqual([
      expect.objectContaining({
        session_id: "sess-active",
        bytes_before: 100_000,
        bytes_after: 12_000,
        summarized_messages: 42,
        kept_messages: 16,
        reason: "message_pressure",
      }),
    ])
    expect(received.steeringQueued).toEqual([
      expect.objectContaining({
        type: "session.steering_queued",
        session_id: "sess-active",
        steering_id: "st-1",
        status: "queued",
        delta: "focus on tests",
      }),
    ])
    expect(received.steeringApplied).toEqual([
      expect.objectContaining({
        type: "session.steering_applied",
        session_id: "sess-active",
        steering_id: "st-1",
        status: "injected_mid_turn",
        delta: "focus on tests",
      }),
    ])
  })
})

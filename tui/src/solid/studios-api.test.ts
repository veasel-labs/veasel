import { afterEach, describe, expect, test } from "bun:test"
import { createComponent, onMount } from "solid-js"
import { testRender } from "@opentui/solid"
import { VeaselApiClient, type ApiPerson, type ApiPersonWriteOptions } from "../api-client"
import { buildLivePaletteCommands } from "./commands"
import { resolveLiveSlash } from "./live-slash"
import { slashCommands } from "../slash-commands"
import { DialogProvider, useDialog } from "./ui/dialog"
import {
  buildPersonFieldOptions,
  createDefaultPersonDraft,
  openPersonConfigDialog,
  parseCliFlagsInput,
  parseCsvList,
  slugifyPersonId,
} from "./component/person-config-dialog"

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
    expect(names).toContain("/projects")
    expect(names).toContain("/attention")
    expect(resolveLiveSlash("/projects creative")).toEqual({ kind: "projects", filter: "creative" })
    expect(resolveLiveSlash("/attention social_publish")).toEqual({ kind: "attention", filter: "social_publish" })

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
      showProjects: () => {
        called = "projects"
      },
      showAttention: () => {
        called = "attention"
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
    const projectsCmd = palette.find((c) => c.id === "veasel.projects")
    const attentionCmd = palette.find((c) => c.id === "veasel.attention")
    expect(studiosCmd).toBeDefined()
    expect(doctorCmd).toBeDefined()
    expect(intentsCmd).toBeDefined()
    expect(projectsCmd).toBeDefined()
    expect(attentionCmd).toBeDefined()
    studiosCmd?.run()
    expect(called).toBe("studios")
    doctorCmd?.run()
    expect(called).toBe("doctor")
    intentsCmd?.run()
    expect(called).toBe("intents")
    projectsCmd?.run()
    expect(called).toBe("projects")
    attentionCmd?.run()
    expect(called).toBe("attention")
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
          projects: [],
          project: { id: "film-0", name: "Film 0", target: "/creative/film-0", status: "ok", kind: "creative", repositories: [] },
          items: [],
          id: "edit:s1:e1",
          decision: "approve",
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
    await client.listProjects("/ws")
    await client.createProject({ name: "Film 0", kind: "creative", repositories: [] })
    await client.listAttention({ status: "pending" })
    await client.decideAttention("edit:s1:e1", { decision: "approve", expected_revision_hash: "h1", workspace: "/ws" })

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
      "GET /v1/projects",
      "POST /v1/projects",
      "GET /v1/attention",
      "POST /v1/attention/edit%3As1%3Ae1/decide",
    ])
    expect(requests.at(-1)?.body).toBe('{"decision":"approve","expected_revision_hash":"h1","workspace":"/ws"}')
  })

  test("VeaselApiClient supports full ApiPerson CRUD, start fields, and discovery endpoints", async () => {
    const requests: Array<{ method: string; path: string; search: string; body?: string }> = []
    const samplePerson: ApiPerson = {
      spec: "agent-toolkit/person@1",
      id: "ada",
      name: "Ada Lovelace",
      role: "architect",
      goal: "Design resilient systems",
      notes: "Lead systems reviewer",
      archived: false,
      harness: "agy",
      custom_command: "",
      cli_flags: ["--verbose"],
      system_prompt: "Verify invariants before editing.",
      preferred_provider: "agy",
      preferred_model: "default",
      permission_mode: "accept-edits",
      permissions: {
        allow_tools: ["read_file"],
        deny_tools: ["run_shell"],
        allow_auto_edit: true,
        allow_autonomous: false,
      },
      capabilities: ["architecture"],
      skills: ["local/review"],
      mcp_servers: ["context7"],
      isolation: "worktree",
      budget: { max_tokens: 120000, max_cost_usd: 2.5, max_seconds: 180 },
      studio_bindings: ["guild-studio", "engineering-village"],
      project_bindings: ["veasel"],
      avatar: {
        character: "scholar",
        accent: "#4FD1C5",
        sprite: "architect",
        outfit: "hearth-robe",
        hat: "goggles",
        accessory: "crystal",
      },
    }

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const parsed = new URL(String(input))
      requests.push({
        method: init?.method ?? "GET",
        path: parsed.pathname,
        search: parsed.search,
        body: typeof init?.body === "string" ? init.body : undefined,
      })
      return Response.json({
        ok: true,
        person: samplePerson,
        provider: "anthropic",
        models: [{ id: "claude-sonnet-4", name: "Claude Sonnet 4" }],
        skills: [{ key: "local/review", name: "review", description: "Code review", source: "local", scope: "project", root: "/ws" }],
        servers: [{ name: "context7", enabled: true, transport: "stdio" }],
        session: { id: "ps_2", person_id: "ada", person: "Ada Lovelace", role: "architect", project_id: "", provider: "agy", status: "running", started_at: "" },
      })
    }) as typeof fetch

    const client = new VeaselApiClient("http://127.0.0.1:4097", new AbortController().signal)
    const created = await client.createPerson(samplePerson, "/ws")
    expect(created.person.harness).toBe("agy")
    await client.updatePerson("ada", { ...samplePerson, notes: "Updated" }, "/ws")
    await client.archivePerson("ada", "/ws")
    await client.restorePerson("ada", "/ws")
    const models = await client.listModels("anthropic")
    expect(models.models[0]?.id).toBe("claude-sonnet-4")
    await client.listModels()
    const skills = await client.listSkills("/ws")
    expect(skills.skills[0]?.key).toBe("local/review")
    const mcps = await client.listMcpServers("/ws")
    expect(mcps.servers[0]?.name).toBe("context7")
    await client.startPersonSession("ada", {
      workspace: "/ws",
      harness: "agy",
      cli_flags: ["--verbose"],
      system_prompt: "Verify invariants",
      permission_mode: "accept-edits",
    })

    expect(requests.map((r) => `${r.method} ${r.path}${r.search}`)).toEqual([
      "POST /v1/people",
      "PUT /v1/people/ada",
      "POST /v1/people/ada/archive",
      "POST /v1/people/ada/restore",
      "GET /v1/config/models?provider=anthropic",
      "GET /v1/config/models",
      "GET /v1/skills?directory=%2Fws",
      "GET /v1/mcp-servers?directory=%2Fws",
      "POST /v1/people/ada/start",
    ])
    const createBody = JSON.parse(requests[0]!.body!) as { workspace: string; person: ApiPerson }
    expect(createBody.workspace).toBe("/ws")
    expect(createBody.person.avatar?.hat).toBe("goggles")
    expect(createBody.person.studio_bindings).toEqual(["guild-studio", "engineering-village"])
  })

  test("person-config-dialog helpers format and validate Person fields", () => {
    expect(slugifyPersonId("Ada Lovelace!!")).toBe("ada-lovelace")
    expect(slugifyPersonId("---")).toBe("collaborator")
    expect(parseCliFlagsInput('--model "claude sonnet" --max-turns, 5')).toEqual([
      "--model",
      "claude sonnet",
      "--max-turns",
      "5",
    ])
    expect(parseCsvList("read_file, grep, read_file, write_file")).toEqual([
      "read_file",
      "grep",
      "write_file",
    ])
    const draft = createDefaultPersonDraft({ name: "Grace Hopper", harness: "agy" })
    expect(draft.id).toBe("grace-hopper")
    expect(draft.harness).toBe("agy")
    const options = buildPersonFieldOptions(draft, true)
    const values = options.map((o) => o.value)
    expect(values).toContain("action:create")
    expect(values).toContain("field:harness")
    expect(values).toContain("field:custom_command")
    expect(values).toContain("field:cli_flags")
    expect(values).toContain("field:system_prompt")
    expect(values).toContain("field:provider")
    expect(values).toContain("field:model")
    expect(values).toContain("field:skills")
    expect(values).toContain("field:mcp_servers")
    expect(values).toContain("field:permission_mode")
    expect(values).toContain("field:budget")
    expect(values).toContain("field:avatar_sprite")
    expect(values).toContain("field:avatar_gear")
    expect(values).toContain("field:studio_bindings")
    expect(values).toContain("field:project_bindings")
  })

  test("openPersonConfigDialog lists People, edits harness to agy, and persists live", async () => {
    let currentPerson: ApiPerson = {
      spec: "agent-toolkit/person@1",
      id: "linus",
      name: "Linus",
      role: "reviewer",
      goal: "Review kernel patches",
      archived: false,
      harness: "veasel",
      preferred_provider: "anthropic",
      preferred_model: "claude-sonnet-4",
      permission_mode: "ask",
    }
    const updatedCalls: ApiPerson[] = []
    const mockApi = {
      listPeople: async () => ({ ok: true, people: [currentPerson] }),
      createPerson: async (p: Omit<ApiPerson, "archived"> & { archived?: boolean }) => ({
        ok: true,
        person: { ...p, archived: Boolean(p.archived) },
      }),
      updatePerson: async (_id: string, p: ApiPerson) => {
        currentPerson = p
        updatedCalls.push(p)
        return { ok: true, person: p }
      },
      archivePerson: async () => ({ ok: true, person: { ...currentPerson, archived: true } }),
      restorePerson: async () => ({ ok: true, person: { ...currentPerson, archived: false } }),
      startPersonSession: async () => ({
        ok: true,
        session: {
          id: "ps_1",
          person_id: currentPerson.id,
          person: currentPerson.name,
          role: currentPerson.role,
          project_id: "",
          provider: currentPerson.preferred_provider ?? "agy",
          status: "running",
          started_at: "",
        },
      }),
      getModelSettings: async () => ({
        active_provider: "anthropic",
        profiles: {},
        providers: [],
      }),
      listCliProviders: async () => [
        {
          id: "agy",
          name: "Antigravity CLI",
          exec: "agy",
          protocol: "acp",
          installed: true,
          version: "1.5.30",
          auth_probe_present: true,
          auth_state: "probe-present" as const,
          permission_modes: ["ask", "accept-edits", "plan", "bypass"],
          session_resume_verified: true,
          usage_reporting: "adapter-reported",
          launchable: true,
        },
      ],
      listModels: async () => ({ provider: "anthropic", models: [] }),
      listSkills: async () => ({ skills: [] }),
      listMcpServers: async () => ({ servers: [] }),
      listStudios: async () => ({ ok: true, studios: [] }),
      listProjects: async () => ({ ok: true, projects: [] }),
    }

    function Harness() {
      const dialog = useDialog()
      onMount(() => {
        openPersonConfigDialog(dialog, {
          api: mockApi,
          workspace: "/ws",
        })
      })
      return null
    }

    const setup = await testRender(
      () =>
        createComponent(DialogProvider, {
          get children() {
            return createComponent(Harness, {})
          },
        }),
      { width: 96, height: 32, kittyKeyboard: true },
    )
    try {
      await Bun.sleep(30)
      await setup.renderOnce()
      const hubFrame = setup.captureCharFrame()
      expect(hubFrame).toContain("People — In-App Configuration")
      expect(hubFrame).toContain("Linus (reviewer)")

      // Move down to Linus and open editor
      setup.mockInput.pressArrow("down")
      await setup.renderOnce()
      setup.mockInput.pressEnter()
      await setup.renderOnce()
      expect(setup.captureCharFrame()).toContain("Configure Person · Linus")

      // Filter to Harness: and open harness picker
      await setup.mockInput.typeText("Harness:")
      await setup.renderOnce()
      setup.mockInput.pressEnter()
      await Bun.sleep(30)
      await setup.renderOnce()
      expect(setup.captureCharFrame()).toContain("Select Person Harness")

      // Filter to agy and select it
      await setup.mockInput.typeText("agy")
      await setup.renderOnce()
      setup.mockInput.pressEnter()
      await Bun.sleep(30)
      await setup.renderOnce()

      expect(updatedCalls.length).toBe(1)
      expect(updatedCalls[0]?.harness).toBe("agy")
      expect(setup.captureCharFrame()).toContain("Harness: agy")
    } finally {
      setup.renderer.destroy()
    }
  })

  test("openPersonConfigDialog creates a new Person via POST /v1/people and transitions to live edit", async () => {
    const createdCalls: Array<Omit<ApiPerson, "archived">> = []
    const mockApi = {
      listPeople: async () => ({ ok: true, people: [] }),
      createPerson: async (p: Omit<ApiPerson, "archived"> & { archived?: boolean }) => {
        createdCalls.push(p)
        return { ok: true, person: { ...p, archived: Boolean(p.archived) } }
      },
      updatePerson: async (_id: string, p: ApiPerson) => ({ ok: true, person: p }),
      archivePerson: async () => ({ ok: true, person: createDefaultPersonDraft({ archived: true }) }),
      restorePerson: async () => ({ ok: true, person: createDefaultPersonDraft({ archived: false }) }),
      startPersonSession: async () => ({
        ok: true,
        session: {
          id: "ps_new",
          person_id: "ada-lovelace",
          person: "Ada Lovelace",
          role: "implementer",
          project_id: "",
          provider: "",
          status: "running",
          started_at: "",
        },
      }),
      getModelSettings: async () => ({ active_provider: "anthropic", profiles: {}, providers: [] }),
      listCliProviders: async () => [],
      listModels: async () => ({ provider: "anthropic", models: [] }),
      listSkills: async () => ({ skills: [] }),
      listMcpServers: async () => ({ servers: [] }),
      listStudios: async () => ({ ok: true, studios: [] }),
      listProjects: async () => ({ ok: true, projects: [] }),
    }

    function Harness() {
      const dialog = useDialog()
      onMount(() => {
        openPersonConfigDialog(dialog, {
          api: mockApi,
          workspace: "/ws",
        })
      })
      return null
    }

    const setup = await testRender(
      () =>
        createComponent(DialogProvider, {
          get children() {
            return createComponent(Harness, {})
          },
        }),
      { width: 96, height: 32, kittyKeyboard: true },
    )
    try {
      await Bun.sleep(30)
      await setup.renderOnce()
      expect(setup.captureCharFrame()).toContain("+ Create new Person…")

      setup.mockInput.pressEnter()
      await setup.renderOnce()
      expect(setup.captureCharFrame()).toContain("New Person Name")

      await setup.mockInput.typeText("Ada Lovelace")
      setup.mockInput.pressEnter()
      await setup.renderOnce()
      expect(setup.captureCharFrame()).toContain("New Person · Ada Lovelace")
      expect(setup.captureCharFrame()).toContain("✓ Create Person (persist now)")

      setup.mockInput.pressEnter()
      await Bun.sleep(30)
      await setup.renderOnce()

      expect(createdCalls.length).toBe(1)
      expect(createdCalls[0]?.id).toBe("ada-lovelace")
      expect(createdCalls[0]?.name).toBe("Ada Lovelace")
      expect(setup.captureCharFrame()).toContain("Configure Person · Ada Lovelace")
    } finally {
      setup.renderer.destroy()
    }
  })

  test("createPerson, updatePerson, and bypass confirmation UI forward confirm_bypass: true", async () => {
    const requests: Array<{ method: string; path: string; body?: Record<string, unknown> }> = []
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const parsed = new URL(String(input))
      requests.push({
        method: init?.method ?? "GET",
        path: parsed.pathname,
        body: typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : undefined,
      })
      return Response.json({
        ok: true,
        person: createDefaultPersonDraft({ id: "ada", name: "Ada", permission_mode: "bypass" }),
      })
    }) as typeof fetch

    const client = new VeaselApiClient("http://127.0.0.1:4097", new AbortController().signal)
    await client.createPerson(
      { ...createDefaultPersonDraft({ id: "ada", name: "Ada", permission_mode: "bypass" }), confirm_bypass: true },
      "/ws",
    )
    await client.updatePerson(
      "ada",
      createDefaultPersonDraft({ id: "ada", name: "Ada", permission_mode: "bypass" }),
      { workspace: "/ws", confirm_bypass: true },
    )
    await client.updatePerson(
      "ada",
      createDefaultPersonDraft({ id: "ada", name: "Ada", permission_mode: "ask" }),
      "/ws",
    )

    expect(requests[0]?.body?.confirm_bypass).toBe(true)
    expect((requests[0]?.body?.person as Record<string, unknown>)?.confirm_bypass).toBeUndefined()
    expect(requests[1]?.body?.confirm_bypass).toBe(true)
    expect(requests[2]?.body?.confirm_bypass).toBeUndefined()

    const updateOptions: Array<ApiPersonWriteOptions | undefined> = []
    const basePerson = createDefaultPersonDraft({ id: "linus", name: "Linus", permission_mode: "ask" })
    const mockApi = {
      listPeople: async () => ({ ok: true, people: [basePerson] }),
      createPerson: async (p: Omit<ApiPerson, "archived"> & { archived?: boolean }) => ({
        ok: true,
        person: { ...p, archived: Boolean(p.archived) },
      }),
      updatePerson: async (_id: string, p: ApiPerson, opts?: ApiPersonWriteOptions) => {
        updateOptions.push(opts)
        return { ok: true, person: p }
      },
      archivePerson: async () => ({ ok: true, person: { ...basePerson, archived: true } }),
      restorePerson: async () => ({ ok: true, person: { ...basePerson, archived: false } }),
      startPersonSession: async () => ({
        ok: true,
        session: {
          id: "ps_1",
          person_id: basePerson.id,
          person: basePerson.name,
          role: basePerson.role,
          project_id: "",
          provider: "",
          status: "running",
          started_at: "",
        },
      }),
      getModelSettings: async () => ({ active_provider: "anthropic", profiles: {}, providers: [] }),
      listCliProviders: async () => [],
      listModels: async () => ({ provider: "anthropic", models: [] }),
      listSkills: async () => ({ skills: [] }),
      listMcpServers: async () => ({ servers: [] }),
      listStudios: async () => ({ ok: true, studios: [] }),
      listProjects: async () => ({ ok: true, projects: [] }),
    }

    function Harness() {
      const dialog = useDialog()
      onMount(() => {
        openPersonConfigDialog(dialog, {
          api: mockApi,
          workspace: "/ws",
          initialPerson: basePerson,
        })
      })
      return null
    }

    const setup = await testRender(
      () =>
        createComponent(DialogProvider, {
          get children() {
            return createComponent(Harness, {})
          },
        }),
      { width: 96, height: 32, kittyKeyboard: true },
    )
    try {
      await setup.renderOnce()
      await setup.mockInput.typeText("Permission Mode:")
      await setup.renderOnce()
      setup.mockInput.pressEnter()
      await setup.renderOnce()
      expect(setup.captureCharFrame()).toContain("Permission Mode")

      await setup.mockInput.typeText("bypass")
      await setup.renderOnce()
      setup.mockInput.pressEnter()
      await setup.renderOnce()
      expect(setup.captureCharFrame()).toContain("Enable bypass permission mode?")

      await setup.mockInput.typeText("Enable bypass")
      await setup.renderOnce()
      setup.mockInput.pressEnter()
      await Bun.sleep(30)
      await setup.renderOnce()

      expect(updateOptions).toEqual([{ workspace: "/ws", confirm_bypass: true }])
      await setup.mockInput.typeText("Permission Mode:")
      await setup.renderOnce()
      expect(setup.captureCharFrame()).toContain("Permission Mode: bypass")
    } finally {
      setup.renderer.destroy()
    }
  })

  test("MultiToggleSelect preserves prior toggles across + Add custom entry, stacked Esc pops one level, provider switch clears stale model & supports Default, and project_bindings uses name", async () => {
    let persisted: ApiPerson = createDefaultPersonDraft({
      id: "linus",
      name: "Linus",
      preferred_provider: "anthropic",
      preferred_model: "claude-sonnet-4",
      skills: [],
      project_bindings: [],
    })
    const updates: ApiPerson[] = []
    const mockApi = {
      listPeople: async () => ({ ok: true, people: [persisted] }),
      createPerson: async (p: Omit<ApiPerson, "archived"> & { archived?: boolean }) => ({
        ok: true,
        person: { ...p, archived: Boolean(p.archived) },
      }),
      updatePerson: async (_id: string, p: ApiPerson) => {
        persisted = p
        updates.push(p)
        return { ok: true, person: p }
      },
      archivePerson: async () => ({ ok: true, person: { ...persisted, archived: true } }),
      restorePerson: async () => ({ ok: true, person: { ...persisted, archived: false } }),
      startPersonSession: async () => ({
        ok: true,
        session: {
          id: "ps_1",
          person_id: persisted.id,
          person: persisted.name,
          role: persisted.role,
          project_id: "",
          provider: "",
          status: "running",
          started_at: "",
        },
      }),
      getModelSettings: async () => ({
        active_provider: "anthropic",
        profiles: {},
        providers: [
          {
            id: "anthropic",
            name: "Anthropic",
            description: "Claude API",
            protocol: "anthropic" as const,
            base_url: "https://api.anthropic.com",
            environment_key: "ANTHROPIC_API_KEY",
            requires_api_key: true,
          },
          {
            id: "openai",
            name: "OpenAI",
            description: "OpenAI API",
            protocol: "openai-responses" as const,
            base_url: "https://api.openai.com/v1",
            environment_key: "OPENAI_API_KEY",
            requires_api_key: true,
          },
        ],
      }),
      listCliProviders: async () => [],
      listModels: async () => ({ provider: "openai", models: [] }),
      listSkills: async () => ({
        skills: [
          {
            key: "local/review",
            name: "review",
            description: "Code review",
            source: "local",
            scope: "project",
            root: "/ws",
          },
        ],
      }),
      listMcpServers: async () => ({ servers: [] }),
      listStudios: async () => ({ ok: true, studios: [] }),
      listProjects: async () => ({
        ok: true,
        projects: [{ id: "proj-1", name: "Veasel App", target: "/ws/veasel", status: "ok", kind: "engineering" }],
      }),
    }

    function Harness() {
      const dialog = useDialog()
      onMount(() => {
        openPersonConfigDialog(dialog, {
          api: mockApi,
          workspace: "/ws",
          initialPerson: persisted,
        })
      })
      return null
    }

    const setup = await testRender(
      () =>
        createComponent(DialogProvider, {
          get children() {
            return createComponent(Harness, {})
          },
        }),
      { width: 96, height: 32, kittyKeyboard: true },
    )
    try {
      await setup.renderOnce()

      // 1. Open Notes prompt and press Esc -> stacked Esc returns to Configure Person (cursor preserved on Notes)
      await setup.mockInput.typeText("Notes:")
      await setup.renderOnce()
      setup.mockInput.pressEnter()
      await setup.renderOnce()
      expect(setup.captureCharFrame()).toContain("Notes")
      setup.mockInput.pressEscape()
      await setup.renderOnce()
      const afterEscFrame = setup.captureCharFrame()
      expect(afterEscFrame).toContain("Configure Person · Linus")
      expect(afterEscFrame).toContain("● Notes:")

      // 2. Open Skills MultiToggleSelect, toggle local/review, then + Add custom entry, and verify both persist
      await setup.mockInput.typeText("Skills")
      await setup.renderOnce()
      setup.mockInput.pressEnter()
      await Bun.sleep(30)
      await setup.renderOnce()
      expect(setup.captureCharFrame()).toContain("[ ] local/review")

      await setup.mockInput.typeText("local/review")
      await setup.renderOnce()
      setup.mockInput.pressEnter()
      await setup.renderOnce()
      expect(setup.captureCharFrame()).toContain("[x] local/review")

      // Clear filter and choose + Add custom entry…
      setup.mockInput.pressKey("BACKSPACE")
      for (let i = 0; i < 12; i++) setup.mockInput.pressKey("BACKSPACE")
      await setup.renderOnce()
      await setup.mockInput.typeText("Add custom")
      await setup.renderOnce()
      setup.mockInput.pressEnter()
      await setup.renderOnce()
      expect(setup.captureCharFrame()).toContain("Add · Person Skills")

      await setup.mockInput.typeText("custom/audit")
      setup.mockInput.pressEnter()
      await setup.renderOnce()
      const multiFrame = setup.captureCharFrame()
      expect(multiFrame).toContain("[x] local/review")
      expect(multiFrame).toContain("[x] custom/audit")

      // Press ✓ Done
      await setup.mockInput.typeText("Done")
      await setup.renderOnce()
      setup.mockInput.pressEnter()
      await Bun.sleep(30)
      await setup.renderOnce()
      expect(updates.at(-1)?.skills).toEqual(["local/review", "custom/audit"])

      // 3. Switch Provider to openai -> clears stale preferred_model
      await setup.mockInput.typeText("Provider:")
      await setup.renderOnce()
      setup.mockInput.pressEnter()
      await Bun.sleep(30)
      await setup.renderOnce()
      await setup.mockInput.typeText("openai")
      await setup.renderOnce()
      setup.mockInput.pressEnter()
      await Bun.sleep(30)
      await setup.renderOnce()
      expect(updates.at(-1)?.preferred_provider).toBe("openai")
      expect(updates.at(-1)?.preferred_model).toBeUndefined()

      // 4. Clear Provider back to Default ("")
      await setup.mockInput.typeText("Provider:")
      await setup.renderOnce()
      setup.mockInput.pressEnter()
      await Bun.sleep(30)
      await setup.renderOnce()
      await setup.mockInput.typeText("Default")
      await setup.renderOnce()
      setup.mockInput.pressEnter()
      await Bun.sleep(30)
      await setup.renderOnce()
      expect(updates.at(-1)?.preferred_provider).toBe("")

      // 5. Project Bindings normalizes to p.name ("Veasel App") matching Desktop
      await setup.mockInput.typeText("Project Bindings")
      await setup.renderOnce()
      setup.mockInput.pressEnter()
      await Bun.sleep(30)
      await setup.renderOnce()
      expect(setup.captureCharFrame()).toContain("[ ] Veasel App")
      await setup.mockInput.typeText("Veasel App")
      await setup.renderOnce()
      setup.mockInput.pressEnter()
      await setup.renderOnce()
      for (let i = 0; i < 10; i++) setup.mockInput.pressKey("BACKSPACE")
      await setup.renderOnce()
      await setup.mockInput.typeText("Done")
      await setup.renderOnce()
      setup.mockInput.pressEnter()
      await Bun.sleep(30)
      await setup.renderOnce()
      expect(updates.at(-1)?.project_bindings).toEqual(["Veasel App"])
    } finally {
      setup.renderer.destroy()
    }
  })
})

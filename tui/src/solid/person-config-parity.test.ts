import { describe, expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { createComponent, onMount } from "solid-js"
import { DialogProvider, useDialog } from "./ui/dialog"
import {
  createDefaultPersonDraft,
  openPersonConfigDialog,
  type PersonConfigApi,
} from "./component/person-config-dialog"
import type { ApiPerson } from "../api-client"

function makeApi(person: ApiPerson, modelCalls: string[]): PersonConfigApi {
  return {
    listPeople: async () => ({ ok: true, people: [person] }),
    createPerson: async (p) => ({ ok: true, person: { ...p, archived: Boolean(p.archived) } }),
    updatePerson: async (_id, p) => ({ ok: true, person: p }),
    archivePerson: async () => ({ ok: true, person: { ...person, archived: true } }),
    restorePerson: async () => ({ ok: true, person: { ...person, archived: false } }),
    startPersonSession: async () => ({
      ok: true,
      session: {
        id: "ps_1",
        person_id: person.id,
        person: person.name,
        role: person.role,
        project_id: "",
        provider: person.preferred_provider || person.harness || "veasel",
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
          protocol: "anthropic",
          base_url: "https://api.anthropic.com",
          environment_key: "ANTHROPIC_API_KEY",
          requires_api_key: true,
        },
      ],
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
        auth_state: "probe-present",
        permission_modes: ["ask", "accept-edits", "plan", "bypass"],
        session_resume_verified: true,
        usage_reporting: "adapter-reported",
        launchable: true,
      },
    ],
    listModels: async (provider = "") => {
      modelCalls.push(provider)
      return {
        provider,
        models: [{ id: "gemini-3-pro", name: "Gemini 3 Pro" }],
      }
    },
    listSkills: async () => ({ skills: [] }),
    listMcpServers: async () => ({ servers: [] }),
    listStudios: async () => ({ ok: true, studios: [] }),
    listProjects: async () => ({ ok: true, projects: [] }),
  }
}

describe("TUI person-config-dialog parity regressions", () => {
  test("Model picker uses person.harness (agy) instead of global active_provider when preferred_provider is empty", async () => {
    const modelCalls: string[] = []
    const person = createDefaultPersonDraft({
      id: "agy-arch",
      name: "Agy Architect",
      harness: "agy",
      preferred_provider: "",
      preferred_model: "",
    })
    const api = makeApi(person, modelCalls)

    function Harness() {
      const dialog = useDialog()
      onMount(() => {
        openPersonConfigDialog(dialog, {
          api,
          workspace: "/ws",
          initialPerson: person,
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
      await setup.mockInput.typeText("Model:")
      await setup.renderOnce()
      setup.mockInput.pressEnter()
      await Bun.sleep(30)
      await setup.renderOnce()

      expect(modelCalls).toEqual(["agy"])
      expect(setup.captureCharFrame()).toContain("Select Model · agy")
    } finally {
      setup.renderer.destroy()
    }
  })

  test("Pressing Escape in Provider picker returns to Configure Person instead of wiping the dialog stack", async () => {
    const person = createDefaultPersonDraft({
      id: "linus",
      name: "Linus",
      harness: "veasel",
      preferred_provider: "anthropic",
    })
    const api = makeApi(person, [])

    function Harness() {
      const dialog = useDialog()
      onMount(() => {
        openPersonConfigDialog(dialog, {
          api,
          workspace: "/ws",
          initialPerson: person,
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
      await setup.mockInput.typeText("Provider:")
      await setup.renderOnce()
      setup.mockInput.pressEnter()
      await Bun.sleep(30)
      await setup.renderOnce()
      expect(setup.captureCharFrame()).toContain("MODEL SETTINGS")

      setup.mockInput.pressEscape()
      await setup.renderOnce()
      expect(setup.captureCharFrame()).toContain("Configure Person · Linus")
    } finally {
      setup.renderer.destroy()
    }
  })

  test("Reasoning Effort picker edits and persists reasoning_effort on a Person", async () => {
    const saved: ApiPerson[] = []
    const person = createDefaultPersonDraft({
      id: "agy-arch",
      name: "Agy Architect",
      harness: "agy",
      preferred_provider: "",
      preferred_model: "gemini-3-pro",
      reasoning_effort: "",
    })
    const baseApi = makeApi(person, [])
    const api: PersonConfigApi = {
      ...baseApi,
      updatePerson: async (_id, updated) => {
        saved.push(updated)
        return { ok: true, person: updated }
      },
      listCliProviders: async () => [
        {
          id: "agy",
          name: "Antigravity CLI",
          exec: "agy",
          protocol: "acp",
          installed: true,
          version: "1.5.30",
          auth_probe_present: true,
          auth_state: "probe-present",
          permission_modes: ["ask", "accept-edits", "plan", "bypass"],
          session_resume_verified: true,
          usage_reporting: "adapter-reported",
          launchable: true,
          supported_efforts: ["low", "medium", "high", "xhigh"],
        },
      ],
    }

    function Harness() {
      const dialog = useDialog()
      onMount(() => {
        openPersonConfigDialog(dialog, {
          api,
          workspace: "/ws",
          initialPerson: person,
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
      await setup.mockInput.typeText("Reasoning Effort:")
      await setup.renderOnce()
      setup.mockInput.pressEnter()
      await Bun.sleep(40)
      await setup.renderOnce()

      const pickerFrame = setup.captureCharFrame()
      expect(pickerFrame).toContain("Reasoning Effort · agy")
      expect(pickerFrame).toContain("Extra High (xhigh)")

      await setup.mockInput.typeText("xhigh")
      await setup.renderOnce()
      setup.mockInput.pressEnter()
      await Bun.sleep(40)
      await setup.renderOnce()

      expect(saved.length).toBe(1)
      expect(saved[0]?.reasoning_effort).toBe("xhigh")
      expect(setup.captureCharFrame()).toContain("Configure Person · Agy Architect")
    } finally {
      setup.renderer.destroy()
    }
  })
})

/** @jsxImportSource @opentui/solid */
import { afterEach, describe, expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { onMount } from "solid-js"
import {
  CANONICAL_REASONING_EFFORTS,
  PERSON_HARNESS_CATALOG,
  formatEffortBadge,
  formatReasoningEffortLabel,
  normalizeReasoningEffort,
  resolveFallbackModelsForHarness,
  resolveSupportedEfforts,
  type ReasoningEffort,
} from "../../model-providers"
import { DialogProvider, useDialog } from "../ui/dialog"
import { effortOptions, openEffortDialog } from "./effort-dialog"

const setups: Array<Awaited<ReturnType<typeof testRender>>> = []

afterEach(() => {
  for (const setup of setups.splice(0)) {
    setup.renderer.destroy()
  }
})

describe("reasoning effort normalization & harness metadata", () => {
  test("normalizes all canonical values, aliases, and rejects unknown values", () => {
    expect(normalizeReasoningEffort(undefined)).toBe("")
    expect(normalizeReasoningEffort("")).toBe("")
    expect(normalizeReasoningEffort("default")).toBe("")
    expect(normalizeReasoningEffort("INHERIT")).toBe("")
    expect(normalizeReasoningEffort("auto")).toBe("")
    expect(normalizeReasoningEffort("clear")).toBe("")
    expect(normalizeReasoningEffort("reset")).toBe("")

    for (const effort of CANONICAL_REASONING_EFFORTS) {
      expect(normalizeReasoningEffort(effort)).toBe(effort)
      expect(normalizeReasoningEffort(`  ${effort.toUpperCase()}  `)).toBe(effort)
    }

    expect(normalizeReasoningEffort("extra-high")).toBe("xhigh")
    expect(normalizeReasoningEffort("extra_high")).toBe("xhigh")
    expect(normalizeReasoningEffort("med")).toBe("medium")
    expect(normalizeReasoningEffort("min")).toBe("minimal")
    expect(normalizeReasoningEffort("maximum")).toBe("max")
    expect(normalizeReasoningEffort("bogus")).toBeUndefined()
    expect(normalizeReasoningEffort("turbo")).toBeUndefined()
  })

  test("formats effort labels and header badges cleanly", () => {
    expect(formatReasoningEffortLabel("")).toBe("Default")
    expect(formatReasoningEffortLabel("default")).toBe("Default")
    expect(formatReasoningEffortLabel("high")).toBe("High")
    expect(formatReasoningEffortLabel("xhigh")).toBe("Extra High (xhigh)")
    expect(formatReasoningEffortLabel("max")).toBe("Max")

    expect(formatEffortBadge("")).toBe("")
    expect(formatEffortBadge("default")).toBe("")
    expect(formatEffortBadge("high")).toBe("effort: high")
    expect(formatEffortBadge("xhigh")).toBe("effort: xhigh")
  })

  test("provides fallback curated models and efforts for every CLI harness", () => {
    const cliHarnesses = PERSON_HARNESS_CATALOG.filter(
      (item) => item.id !== "veasel" && item.id !== "custom",
    )
    expect(cliHarnesses.length).toBeGreaterThanOrEqual(10)

    for (const harness of cliHarnesses) {
      const models = resolveFallbackModelsForHarness(harness.id)
      expect(models.length).toBeGreaterThan(0)
      const efforts = resolveSupportedEfforts({ providerId: harness.id })
      expect(efforts.length).toBeGreaterThan(0)
    }
  })

  test("resolves supported efforts with model > CLI provider > fallback precedence", () => {
    const cliProviders = [
      {
        id: "codex",
        name: "OpenAI Codex",
        exec: "codex",
        protocol: "app-server",
        installed: true,
        version: "0.200.0",
        auth_probe_present: true,
        auth_state: "verified" as const,
        permission_modes: ["ask"],
        session_resume_verified: true,
        usage_reporting: "adapter-reported",
        supported_efforts: ["low", "medium", "high", "xhigh"],
        default_models: [
          { id: "o3-mini", name: "o3-mini", supported_efforts: ["low", "high"] },
        ],
      },
    ]

    // Explicit discovered model overrides everything.
    expect(
      resolveSupportedEfforts({
        providerId: "codex",
        modelId: "gpt-5.4",
        cliProviders,
        models: [{ id: "gpt-5.4", name: "GPT-5.4", supported_efforts: ["minimal", "xhigh"] }],
      }),
    ).toEqual(["minimal", "xhigh"])

    // Matching CLI default_models entry takes precedence over harness-level efforts.
    expect(
      resolveSupportedEfforts({
        providerId: "codex",
        modelId: "o3-mini",
        cliProviders,
      }),
    ).toEqual(["low", "high"])

    // Harness-level supported_efforts applies when model has no override.
    expect(
      resolveSupportedEfforts({
        providerId: "codex",
        modelId: "unknown-model",
        cliProviders,
      }),
    ).toEqual(["low", "medium", "high", "xhigh"])
  })
})

describe("effortOptions & openEffortDialog", () => {
  test("builds Default first followed by canonical ordered efforts and preserves non-listed current", () => {
    const opts = effortOptions(["high", "low", "xhigh", "low", "bogus"], "max")
    expect(opts.map((opt) => opt.value)).toEqual(["", "low", "high", "xhigh", "max"])
    expect(opts[0]?.title).toBe("Default")
  })

  test("keyboard selection highlights current effort and invokes onSelect with canonical value", async () => {
    const selected: ReasoningEffort[] = []
    function Fixture() {
      const dialog = useDialog()
      onMount(() => {
        openEffortDialog(dialog, {
          efforts: ["low", "medium", "high", "max"],
          current: "medium",
          providerName: "Claude Code",
          modelName: "claude-sonnet-4-6",
          onSelect: (effort) => selected.push(effort),
        })
      })
      return <box width="100%" height="100%" />
    }

    const setup = await testRender(
      () => (
        <DialogProvider>
          <Fixture />
        </DialogProvider>
      ),
      { width: 90, height: 24, kittyKeyboard: true },
    )
    setups.push(setup)
    await setup.renderOnce()
    await setup.renderOnce()

    const frame = setup.captureCharFrame()
    expect(frame).toContain("Select reasoning effort · Claude Code")
    expect(frame).toContain("Default")
    expect(frame).toContain("Medium")
    expect(frame).toContain("High")
    expect(frame).toContain("Max")

    // Filter to High and press Enter.
    await setup.mockInput.typeText("high")
    await setup.renderOnce()
    setup.mockInput.pressEnter()
    await setup.renderOnce()

    expect(selected).toEqual(["high"])
  })

  test("selecting Default returns empty string", async () => {
    const selected: ReasoningEffort[] = []
    function Fixture() {
      const dialog = useDialog()
      onMount(() => {
        openEffortDialog(dialog, {
          efforts: ["low", "high"],
          current: "high",
          onSelect: (effort) => selected.push(effort),
        })
      })
      return <box width="100%" height="100%" />
    }

    const setup = await testRender(
      () => (
        <DialogProvider>
          <Fixture />
        </DialogProvider>
      ),
      { width: 84, height: 20, kittyKeyboard: true },
    )
    setups.push(setup)
    await setup.renderOnce()
    await setup.renderOnce()

    await setup.mockInput.typeText("default")
    await setup.renderOnce()
    setup.mockInput.pressEnter()
    await setup.renderOnce()

    expect(selected).toEqual([""])
  })
})

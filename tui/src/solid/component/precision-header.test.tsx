/** @jsxImportSource @opentui/solid */
import { afterEach, describe, expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { themes } from "../../themes"
import {
  PrecisionHeader,
  compactModelBadge,
  contextMeterColor,
  formatContextMeter,
  formatWorkspaceBadge,
} from "./precision-header"

const setups: Array<Awaited<ReturnType<typeof testRender>>> = []

afterEach(() => {
  for (const setup of setups.splice(0)) {
    setup.renderer.destroy()
  }
})

describe("PrecisionHeader", () => {
  test("formats context meter bar and clamps out-of-range values", () => {
    expect(formatContextMeter(0.34).text).toBe("━━──── 34%")
    expect(formatContextMeter(0.5).text).toBe("━━━─── 50%")
    expect(formatContextMeter(1.5).text).toBe("━━━━━━ 100%")
    expect(formatContextMeter(-0.2).text).toBe("────── 0%")
  })

  test("maps context meter colors across normal, warn, and high utilization", () => {
    expect(contextMeterColor(0.3, themes.obsidian)).toBe(themes.obsidian.localStatus)
    expect(contextMeterColor(0.7, themes.obsidian)).toBe(themes.obsidian.statusWarn)
    expect(contextMeterColor(0.9, themes.obsidian)).toBe(themes.obsidian.statusError)
  })

  test("extracts concise workspace/branch and model badges", () => {
    expect(formatWorkspaceBadge("/home/user/veasel", "main")).toBe("veasel:main")
    expect(formatWorkspaceBadge("/home/user/veasel")).toBe("veasel")
    expect(compactModelBadge("anthropic/claude-sonnet-4-6")).toBe("claude-sonnet-4-6")
    expect(compactModelBadge("gpt-5")).toBe("gpt-5")
  })

  test("renders 1-line Obsidian header with brand, workspace, model, meter, and live status", async () => {
    const setup = await testRender(
      () => (
        <PrecisionHeader
          directory="/home/user/veasel"
          branch="main"
          modelBadge="anthropic/claude-sonnet-4-6"
          contextRatio={0.34}
          status="● streaming"
        />
      ),
      { width: 120, height: 3 },
    )
    setups.push(setup)
    await setup.renderOnce()

    const firstLine = (setup.captureCharFrame().split("\n")[0] ?? "").trimEnd()
    expect(firstLine).toContain("◆ VEASEL")
    expect(firstLine).toContain("veasel:main")
    expect(firstLine).toContain("claude-sonnet-4-6")
    expect(firstLine).toContain("━━──── 34%")
    expect(firstLine).toContain("● streaming")
    expect(firstLine.length).toBeLessThanOrEqual(120)
  })

  test("stays single-line and uncrowded at narrow 32-col width", async () => {
    const setup = await testRender(
      () => (
        <PrecisionHeader
          directory="/home/user/veasel"
          branch="feat/very-long-branch-name"
          modelBadge="anthropic/claude-sonnet-4-6"
          contextRatio={0.88}
          status="✖ provider timeout while streaming"
        />
      ),
      { width: 32, height: 3 },
    )
    setups.push(setup)
    await setup.renderOnce()

    const lines = setup.captureCharFrame().split("\n")
    const firstLine = (lines[0] ?? "").trimEnd()
    expect(firstLine).toContain("◆ VEASEL")
    expect(firstLine).toContain("✖")
    expect(firstLine.length).toBeLessThanOrEqual(32)
    expect(lines[1]?.trim()).toBe("")
  })
})

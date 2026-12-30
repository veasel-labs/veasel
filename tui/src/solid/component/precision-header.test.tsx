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
  heroRoleGlyph,
  resolveHeroRoleBadge,
} from "./precision-header"

const setups: Array<Awaited<ReturnType<typeof testRender>>> = []

afterEach(() => {
  for (const setup of setups.splice(0)) {
    setup.renderer.destroy()
  }
})

describe("PrecisionHeader", () => {
  test("formats stepped Context / Mana gauge bar and clamps out-of-range values", () => {
    expect(formatContextMeter(0.34).text).toBe("██░░░░ 34%")
    expect(formatContextMeter(0.4).text).toBe("██▒░░░ 40%")
    expect(formatContextMeter(0.48).text).toBe("██▓░░░ 48%")
    expect(formatContextMeter(0.5).text).toBe("███░░░ 50%")
    expect(formatContextMeter(1.5).text).toBe("██████ 100%")
    expect(formatContextMeter(-0.2).text).toBe("░░░░░░ 0%")
  })

  test("resolves hero archetype role badges cleanly", () => {
    expect(resolveHeroRoleBadge("architect").text).toBe("◈ Architect")
    expect(resolveHeroRoleBadge("implementer").text).toBe("⚒ Implementer")
    expect(resolveHeroRoleBadge("reviewer").text).toBe("◉ Reviewer")
    expect(resolveHeroRoleBadge("security").text).toBe("⛨ Security")
    expect(resolveHeroRoleBadge("veasel").text).toBe("◆ Veasel")
    expect(resolveHeroRoleBadge(undefined).text).toBe("◆ Veasel")
    expect(heroRoleGlyph("coder")).toBe("⚒")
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

  test("renders 1-line Obsidian header with brand, workspace, role badge, model, meter, and live status", async () => {
    const setup = await testRender(
      () => (
        <PrecisionHeader
          directory="/home/user/veasel"
          branch="main"
          agentRole="architect"
          modelBadge="anthropic/claude-sonnet-4-6"
          contextRatio={0.48}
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
    expect(firstLine).toContain("◈ Architect")
    expect(firstLine).toContain("claude-sonnet-4-6")
    expect(firstLine).toContain("██▓░░░ 48%")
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

  test("keeps VEASEL wordmark separated from long errors, custom roles, and models at 80-120 cols", async () => {
    for (const width of [80, 88, 104, 120]) {
      const setup = await testRender(
        () => (
          <PrecisionHeader
            directory="/home/user/super-long-workspace-name"
            branch="feat/very-long-branch-name"
            agentRole="very-long-custom-architect-role-name"
            modelBadge="anthropic/claude-sonnet-4-6-20250514"
            contextRatio={0.72}
            inlineMode={true}
            status="✖ Upstream provider failure: timeout waiting for model response after 30000ms"
          />
        ),
        { width, height: 2 },
      )
      setups.push(setup)
      await setup.renderOnce()

      const firstLine = (setup.captureCharFrame().split("\n")[0] ?? "").trimEnd()
      expect(firstLine).toContain("◆ VEASEL")
      expect(firstLine).toContain("✖ Upstream")
      expect(firstLine).toContain("…")
      expect(firstLine).not.toContain("VEASEL✖")
      expect(firstLine.length).toBeLessThanOrEqual(width)
    }
  })

  test("renders effortBadge in the header bar when non-empty and omits when empty", async () => {
    const withEffort = await testRender(
      () => (
        <PrecisionHeader
          directory="/home/user/veasel"
          modelBadge="claude-code/claude-sonnet-4-6"
          effortBadge="effort: high"
          status="● connected"
        />
      ),
      { width: 120, height: 2 },
    )
    setups.push(withEffort)
    await withEffort.renderOnce()
    expect(withEffort.captureCharFrame()).toContain("effort: high")

    const withoutEffort = await testRender(
      () => (
        <PrecisionHeader
          directory="/home/user/veasel"
          modelBadge="claude-code/claude-sonnet-4-6"
          effortBadge=""
          status="● connected"
        />
      ),
      { width: 120, height: 2 },
    )
    setups.push(withoutEffort)
    await withoutEffort.renderOnce()
    expect(withoutEffort.captureCharFrame()).not.toContain("effort:")
  })
})

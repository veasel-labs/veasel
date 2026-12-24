/** @jsxImportSource @opentui/solid */
import { RGBA } from "@opentui/core"
import { testRender } from "@opentui/solid"
import { expect, test } from "bun:test"
import { defaultThemeId, themes } from "../../themes"
import { SessionTabs } from "./session-tabs"

test("session tabs keep the active session and controls visible at narrow widths", async () => {
  const tabs = Array.from({ length: 20 }, (_, index) => ({
    id: `session-${index}`,
    title: index === 10 ? "CURRENT SESSION" : `Session ${String(index).padStart(2, "0")} long project title`,
  }))

  const setup = await testRender(
    () => (
      <box width="100%" height="100%">
        <SessionTabs
          tabs={tabs}
          activeId="session-10"
          onSelect={() => {}}
          onNew={() => {}}
          onCloseActive={() => {}}
        />
      </box>
    ),
    { width: 120, height: 4 },
  )

  try {
    for (const width of [32, 40, 80, 120]) {
      setup.resize(width, 4)
      await setup.renderOnce()
      const frame = setup.captureCharFrame()
      expect(frame).toContain("+")
      expect(frame).toContain("✕")
      expect(frame).toContain("CUR")
      expect(frame.split("\n").every((line) => line.length <= width)).toBe(true)
    }
  } finally {
    setup.renderer.destroy()
  }
})

test("session tabs render as a 1-row borderless strip without TABS prefix", async () => {
  const setup = await testRender(
    () => (
      <box width="100%" height="100%">
        <SessionTabs
          tabs={[
            { id: "s1", title: "Main" },
            { id: "s2", title: "Refactor", unread: true },
            { id: "s3", title: "Docs" },
          ]}
          activeId="s1"
          onSelect={() => {}}
          onNew={() => {}}
          onCloseActive={() => {}}
        />
      </box>
    ),
    { width: 80, height: 3 },
  )

  try {
    await setup.renderOnce()
    const frame = setup.captureCharFrame()
    const lines = frame.split("\n")
    expect(lines[0]).toContain("● Main")
    expect(lines[0]).toContain("● Refactor")
    expect(lines[0]).toContain("Docs")
    expect(lines[0]).toContain("+")
    expect(lines[0]).toContain("✕")
    expect(frame).not.toContain("TABS")
    expect(frame).not.toContain("┌")
    expect(frame).not.toContain("└")
    expect(lines[1]?.trim()).toBe("")

    const spans = setup.captureSpans().lines[0]!.spans
    const unreadSpan = spans.find((span) => span.text.includes("Refactor"))
    expect(unreadSpan).toBeDefined()
    expect(unreadSpan!.fg.equals(RGBA.fromHex(themes[defaultThemeId].muted))).toBe(true)
  } finally {
    setup.renderer.destroy()
  }
})

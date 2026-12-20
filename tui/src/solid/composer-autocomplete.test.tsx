/** @jsxImportSource @opentui/solid */
import { afterEach, describe, expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { SolidComposer } from "./composer"
import { demoComposerSkills } from "./composer-autocomplete"

const setups: Array<Awaited<ReturnType<typeof testRender>>> = []

afterEach(() => {
  for (const setup of setups.splice(0)) {
    setup.renderer.destroy()
  }
})

const size = { width: 80, height: 20 } as const

/** Lone ESC is ambiguous until the stdin parser timeout (~20ms) flushes. */
async function pressEscapeSettled(setup: Awaited<ReturnType<typeof testRender>>) {
  setup.mockInput.pressEscape()
  await Bun.sleep(30)
  await setup.renderOnce()
}

describe("SolidComposer autocomplete", () => {
  test("shows slash command suggestions for /", async () => {
    const setup = await testRender(
      () => (
        <box width="100%" height="100%" flexDirection="column">
          <SolidComposer focused={true} />
        </box>
      ),
      size,
    )
    setups.push(setup)
    await setup.renderOnce()

    await setup.mockInput.typeText("/he")
    await setup.renderOnce()

    const frame = setup.captureCharFrame()
    expect(frame).toContain("commands")
    expect(frame).toContain("/help")
    expect(frame).toContain("Tab")
  })

  test("Tab accepts a slash suggestion without submitting", async () => {
    const submitted: string[] = []
    const setup = await testRender(
      () => (
        <box width="100%" height="100%" flexDirection="column">
          <SolidComposer
            focused={true}
            onSubmit={(text) => {
              submitted.push(text)
            }}
          />
        </box>
      ),
      size,
    )
    setups.push(setup)
    await setup.renderOnce()

    await setup.mockInput.typeText("/he")
    await setup.renderOnce()
    setup.mockInput.pressTab()
    await setup.renderOnce()

    const frame = setup.captureCharFrame()
    expect(frame).toContain("/help")
    expect(submitted).toEqual([])
  })

  test("Enter sends when the autocomplete menu is closed", async () => {
    const submitted: string[] = []
    const setup = await testRender(
      () => (
        <box width="100%" height="100%" flexDirection="column">
          <SolidComposer
            focused={true}
            onSubmit={(text) => {
              submitted.push(text)
            }}
          />
        </box>
      ),
      size,
    )
    setups.push(setup)
    await setup.renderOnce()

    await setup.mockInput.typeText("hello solid")
    setup.mockInput.pressEnter()
    await setup.renderOnce()
    expect(submitted).toEqual(["hello solid"])
  })

  test("shows @ path suggestions from a fixture lister", async () => {
    const setup = await testRender(
      () => (
        <box width="100%" height="100%" flexDirection="column">
          <SolidComposer
            focused={true}
            workspaceRoot="/tmp/ws"
            listPaths={() => ["src/main.ts", "src/composer.tsx"]}
          />
        </box>
      ),
      size,
    )
    setups.push(setup)
    await setup.renderOnce()

    await setup.mockInput.typeText("@src/ma")
    await setup.renderOnce()

    const frame = setup.captureCharFrame()
    expect(frame).toContain("paths")
    expect(frame).toContain("@src/main.ts")
  })

  test("shows $ skill suggestions from the demo catalog", async () => {
    const setup = await testRender(
      () => (
        <box width="100%" height="100%" flexDirection="column">
          <SolidComposer focused={true} skills={demoComposerSkills()} />
        </box>
      ),
      size,
    )
    setups.push(setup)
    await setup.renderOnce()

    await setup.mockInput.typeText("$demo/code")
    await setup.renderOnce()

    const frame = setup.captureCharFrame()
    expect(frame).toContain("skills")
    expect(frame).toContain("$demo/code-review")
  })

  test("Esc dismisses the menu and keeps the draft", async () => {
    const setup = await testRender(
      () => (
        <box width="100%" height="100%" flexDirection="column">
          <SolidComposer focused={true} />
        </box>
      ),
      size,
    )
    setups.push(setup)
    await setup.renderOnce()

    await setup.mockInput.typeText("/he")
    await setup.renderOnce()
    expect(setup.captureCharFrame()).toContain("/help")

    await pressEscapeSettled(setup)

    const frame = setup.captureCharFrame()
    expect(frame).toContain("/he")
    expect(frame).not.toContain("▸ /help")
  })

  test("arrow keys move the selected suggestion", async () => {
    const setup = await testRender(
      () => (
        <box width="100%" height="100%" flexDirection="column">
          <SolidComposer
            focused={true}
            listPaths={() => ["a.ts", "b.ts", "c.ts"]}
            workspaceRoot="/tmp/ws"
          />
        </box>
      ),
      size,
    )
    setups.push(setup)
    await setup.renderOnce()

    await setup.mockInput.typeText("@")
    await setup.renderOnce()
    expect(setup.captureCharFrame()).toContain("@a.ts")

    setup.mockInput.pressArrow("down")
    await setup.renderOnce()
    const frame = setup.captureCharFrame()
    expect(frame).toMatch(/▸\s+@b\.ts/)
  })

  test("Backspace deletes characters while the slash tooltip is open without pressing Esc", async () => {
    const drafts: string[] = []
    const setup = await testRender(
      () => (
        <box width="100%" height="100%" flexDirection="column">
          <SolidComposer
            focused={true}
            onDraftChange={(value) => {
              drafts.push(value)
            }}
          />
        </box>
      ),
      size,
    )
    setups.push(setup)
    await setup.renderOnce()

    await setup.mockInput.typeText("/connect")
    await setup.renderOnce()
    expect(setup.captureCharFrame()).toContain("▸ /connect")

    setup.mockInput.pressBackspace()
    await setup.renderOnce()
    expect(drafts[drafts.length - 1]).toBe("/connec")

    // Delete the rest of /connec including the leading slash; tooltip closes automatically.
    for (let index = 0; index < 7; index++) {
      setup.mockInput.pressBackspace()
    }
    await setup.renderOnce()
    expect(drafts[drafts.length - 1]).toBe("")
    expect(setup.captureCharFrame()).not.toContain("▸ /")
  })

  test("Ctrl+W and Ctrl+U clear words/line while the slash tooltip is open", async () => {
    const drafts: string[] = []
    const setup = await testRender(
      () => (
        <box width="100%" height="100%" flexDirection="column">
          <SolidComposer
            focused={true}
            onDraftChange={(value) => {
              drafts.push(value)
            }}
          />
        </box>
      ),
      size,
    )
    setups.push(setup)
    await setup.renderOnce()

    await setup.mockInput.typeText("/connect")
    await setup.renderOnce()
    expect(setup.captureCharFrame()).toContain("▸ /connect")

    setup.mockInput.pressKey("w", { ctrl: true })
    await setup.renderOnce()
    expect(drafts[drafts.length - 1]).toBe("")
    expect(setup.captureCharFrame()).not.toContain("▸ /")

    await setup.mockInput.typeText("/models")
    await setup.renderOnce()
    expect(setup.captureCharFrame()).toContain("▸ /models")

    setup.mockInput.pressKey("u", { ctrl: true })
    await setup.renderOnce()
    expect(drafts[drafts.length - 1]).toBe("")
    expect(setup.captureCharFrame()).not.toContain("▸ /")
  })

  test("Delete key erases forward while the slash tooltip is open", async () => {
    const drafts: string[] = []
    const setup = await testRender(
      () => (
        <box width="100%" height="100%" flexDirection="column">
          <SolidComposer
            focused={true}
            onDraftChange={(value) => {
              drafts.push(value)
            }}
          />
        </box>
      ),
      size,
    )
    setups.push(setup)
    await setup.renderOnce()

    await setup.mockInput.typeText("/help")
    await setup.renderOnce()
    setup.mockInput.pressArrow("left")
    await setup.renderOnce()
    setup.mockInput.pressKey("\x1b[3~")
    await setup.renderOnce()

    expect(drafts[drafts.length - 1]).toBe("/hel")
  })

  test("renders left-rail dock metadata strip for modelLabel, permissionMode, agentLabel, and busy state", async () => {
    const setup = await testRender(
      () => (
        <box width="100%" height="100%" flexDirection="column">
          <SolidComposer
            focused={true}
            modelLabel="claude-sonnet"
            permissionMode="accept-edits"
            agentLabel="coder"
            attachments={[
              { id: "att-1", path: "/tmp/file.ts", name: "file.ts", kind: "file", bytes: 42 },
            ]}
          />
        </box>
      ),
      size,
    )
    setups.push(setup)
    await setup.renderOnce()

    const frame = setup.captureCharFrame()
    expect(frame).toContain("›")
    expect(frame).toContain("╭")
    expect(frame).toContain("◆ claude-sonnet")
    expect(frame).toContain("accept-edits")
    expect(frame).toContain("coder")
    expect(frame).toContain("Enter send · / commands")
    expect(frame).toContain("@file.ts")
    expect(frame).toContain("Ctrl+Shift+X clear")
    expect(frame).not.toContain("┌─ Compose")

    const busySetup = await testRender(
      () => (
        <box width="100%" height="100%" flexDirection="column">
          <SolidComposer
            focused={true}
            modelLabel="claude-sonnet"
            permissionMode="bypass"
            busy={true}
          />
        </box>
      ),
      size,
    )
    setups.push(busySetup)
    await busySetup.renderOnce()

    const busyFrame = busySetup.captureCharFrame()
    expect(busyFrame).toContain("◆ claude-sonnet")
    expect(busyFrame).toContain("bypass")
    expect(busyFrame).toContain("Esc cancel")
  })

  test("Home/End move the composer cursor while the slash tooltip is open without trapping the user", async () => {
    const setup = await testRender(
      () => (
        <box width="100%" height="100%" flexDirection="column">
          <SolidComposer focused={true} />
        </box>
      ),
      size,
    )
    setups.push(setup)
    await setup.renderOnce()

    await setup.mockInput.typeText("/connect")
    await setup.renderOnce()
    expect(setup.captureCharFrame()).toContain("▸ /connect")
    expect(setup.renderer.currentFocusedEditor?.cursorOffset).toBe(8)

    setup.mockInput.pressKey("HOME")
    await setup.renderOnce()
    expect(setup.renderer.currentFocusedEditor?.cursorOffset).toBe(0)

    setup.mockInput.pressKey("END")
    await setup.renderOnce()
    expect(setup.renderer.currentFocusedEditor?.cursorOffset).toBe(8)

    // Left/Right and Esc + cursor edit must not snap the slash tooltip back open.
    setup.mockInput.pressArrow("left")
    await setup.renderOnce()
    expect(setup.renderer.currentFocusedEditor?.cursorOffset).toBe(7)

    await pressEscapeSettled(setup)
    expect(setup.captureCharFrame()).not.toContain("▸ /connect")

    setup.mockInput.pressArrow("left")
    await setup.renderOnce()
    expect(setup.renderer.currentFocusedEditor?.cursorOffset).toBe(6)
    expect(setup.captureCharFrame()).not.toContain("▸ /connect")
  })

  test("80-col tooltip and composer dock truncate cleanly with ellipses instead of hard clipping", async () => {
    const setup = await testRender(
      () => (
        <box width="100%" height="100%" flexDirection="column">
          <SolidComposer
            focused={true}
            modelLabel="anthropic/claude-sonnet-4-6-20250514"
            permissionMode="accept-edits"
            agentLabel="implementer"
            workspaceRoot="/tmp/ws"
            listPaths={() => [
              "tui/src/solid/component/provider-settings-dialog.smoke-geometry.test.tsx",
            ]}
          />
        </box>
      ),
      { width: 80, height: 24 },
    )
    setups.push(setup)
    await setup.renderOnce()

    await setup.mockInput.typeText("@tui/")
    await setup.renderOnce()
    const pathFrame = setup.captureCharFrame()
    expect(pathFrame).toContain(".tsx")
    expect(pathFrame).toContain("accept-edits")
    expect(pathFrame).toContain("implementer")
    expect(pathFrame).toContain("…")
    for (const line of pathFrame.split("\n")) {
      expect(line.trimEnd().length).toBeLessThanOrEqual(80)
    }
  })
})

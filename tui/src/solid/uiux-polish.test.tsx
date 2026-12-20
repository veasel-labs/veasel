/** @jsxImportSource @opentui/solid */
import { afterEach, describe, expect, test } from "bun:test"
import { onMount } from "solid-js"
import { testRender } from "@opentui/solid"
import { VeaselApiClient } from "../api-client"
import { themes } from "../themes"
import { App } from "./app"
import { LiveApp } from "./live-app"
import { LiveHome } from "./component/live-home"
import { SessionTabs } from "./component/session-tabs"
import { themedScrollbarOptions } from "./theme"
import { DialogProvider, useDialog } from "./ui/dialog"
import { openDialogHelp } from "./ui/dialog-help"
import { openDialogConfirm } from "./ui/dialog-confirm"

const setups: Array<Awaited<ReturnType<typeof testRender>>> = []

afterEach(() => {
  for (const setup of setups.splice(0)) {
    setup.renderer.destroy()
  }
})

async function pressEscapeSettled(setup: Awaited<ReturnType<typeof testRender>>) {
  setup.mockInput.pressEscape()
  await Bun.sleep(30)
  await setup.renderOnce()
}

describe("TUI UI/UX polish regressions", () => {
  test("LiveApp session composer keeps Ctrl+W/Ctrl+E/Home/End/Left/Right/Backspace working with slash tooltip open", async () => {
    const controller = new AbortController()
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        const path = new URL(request.url).pathname
        if (path === "/v1/events") {
          return new Response(
            new ReadableStream({
              start(stream) {
                stream.enqueue(new TextEncoder().encode(": connected\n\n"))
              },
            }),
            { headers: { "content-type": "text/event-stream" } },
          )
        }
        if (path === "/v1/sessions") {
          return Response.json([
            { id: "polish-sess", title: "Polish check", directory: "/tmp/polish" },
          ])
        }
        if (path === "/v1/sessions/polish-sess/messages") return Response.json([])
        if (path === "/v1/sessions/polish-sess/operations") return Response.json([])
        return Response.json({})
      },
    })

    const setup = await testRender(
      () => (
        <LiveApp
          api={new VeaselApiClient(server.url.origin, controller.signal)}
          directory="/tmp/polish"
        />
      ),
      { width: 100, height: 30, kittyKeyboard: true },
    )

    try {
      for (let i = 0; i < 60; i++) {
        await setup.renderOnce()
        if (setup.captureCharFrame().includes("Polish check")) break
        await Bun.sleep(5)
      }

      // 1. On LiveHome, `/` opens home slash composer; Esc dismisses tooltip FIRST, second Esc exits home composer.
      setup.mockInput.pressKey("/")
      await setup.renderOnce()
      await setup.mockInput.typeText("co")
      await setup.renderOnce()
      expect(setup.captureCharFrame()).toContain("/connect")

      await pressEscapeSettled(setup)
      expect(setup.renderer.currentFocusedEditor?.plainText).toBe("/co")
      expect(setup.captureCharFrame()).not.toContain("▸ /connect")

      await pressEscapeSettled(setup)
      expect(setup.captureCharFrame()).toContain("q quit")

      // 2. Enter the session; Ctrl+W / Ctrl+E must edit composer instead of opening Workspaces / Export!
      setup.mockInput.pressEnter()
      for (let i = 0; i < 60; i++) {
        await setup.renderOnce()
        if (setup.captureCharFrame().includes("Message Veasel")) break
        await Bun.sleep(5)
      }

      await setup.mockInput.typeText("/connect")
      await setup.renderOnce()
      expect(setup.captureCharFrame()).toContain("▸ /connect")

      setup.mockInput.pressKey("HOME")
      await setup.renderOnce()
      expect(setup.renderer.currentFocusedEditor?.cursorOffset).toBe(0)

      setup.mockInput.pressKey("e", { ctrl: true })
      await setup.renderOnce()
      expect(setup.renderer.currentFocusedEditor?.cursorOffset).toBe(8)
      expect(setup.captureCharFrame()).not.toContain("Export session")

      setup.mockInput.pressArrow("left")
      setup.mockInput.pressBackspace()
      await setup.renderOnce()
      expect(setup.renderer.currentFocusedEditor?.plainText).toBe("/connet")

      setup.mockInput.pressKey("w", { ctrl: true })
      await setup.renderOnce()
      expect(setup.renderer.currentFocusedEditor?.plainText).toBe("t")
      expect(setup.captureCharFrame()).not.toContain("Workspaces")

      setup.mockInput.pressKey("END")
      setup.mockInput.pressKey("w", { ctrl: true })
      await setup.renderOnce()
      expect(setup.renderer.currentFocusedEditor?.plainText).toBe("")
    } finally {
      controller.abort()
      setup.renderer.destroy()
      server.stop(true)
    }
  })

  test("App empty welcome state fits 80x24 with all shortcut hints visible", async () => {
    const setup = await testRender(
      () => <App initialMessages={[]} initialReviews={[]} directory="/home/user/veasel" />,
      { width: 80, height: 24, kittyKeyboard: true },
    )
    setups.push(setup)
    await setup.renderOnce()

    const frame = setup.captureCharFrame()
    expect(frame).toContain("◆ VEASEL")
    expect(frame).toContain("/connect model · n new session")
    expect(frame).toContain("Ctrl+P")
    expect(frame).toContain("Ctrl+R reviews")
    expect(frame).toContain("Message Veasel")
  })

  test("LiveHome 80x24 sidebar windows many sessions, truncates titles cleanly, and preserves footer", async () => {
    const sessions = Array.from({ length: 25 }, (_, i) => ({
      id: `s-${i}`,
      title: `Session ${i} very long project title that exceeds sidebar`,
      directory: "/home/ulises/very/deep/nested/workspace/project",
    }))
    const setup = await testRender(
      () => (
        <LiveHome
          sessions={sessions}
          selectedIndex={20}
          directory="/home/ulises/very/deep/nested/workspace/project"
          theme={themes.obsidian}
          terminalColumns={80}
        />
      ),
      { width: 80, height: 24, kittyKeyboard: true },
    )
    setups.push(setup)
    await setup.renderOnce()

    const frame = setup.captureCharFrame()
    expect(frame).toContain("▸ Session 20")
    expect(frame).toContain("21/25")
    expect(frame).toContain("local workspace")
    expect(frame).toContain("q quit")
    expect(frame).toContain("…")
    for (const line of frame.split("\n")) {
      expect(line.trimEnd().length).toBeLessThanOrEqual(80)
    }
  })

  test("SessionTabs shows readable titles beyond 18 chars when only 1-2 tabs exist at 80 cols", async () => {
    const setup = await testRender(
      () => (
        <box width="100%" height="100%">
          <SessionTabs
            tabs={[{ id: "s1", title: "Fix flaky parser in src/main.v" }]}
            activeId="s1"
            onSelect={() => {}}
            onNew={() => {}}
            onCloseActive={() => {}}
          />
        </box>
      ),
      { width: 80, height: 3 },
    )
    setups.push(setup)
    await setup.renderOnce()

    const firstLine = setup.captureCharFrame().split("\n")[0] ?? ""
    expect(firstLine).toContain("Fix flaky parser in src/main.v")
  })

  test("DialogHelp advanced guide scrolls cleanly at 80x24 and DialogHeader collapses long hints at narrow width", async () => {
    function HelpHost() {
      const dialog = useDialog()
      onMount(() => openDialogHelp(dialog, { compact: false }))
      return <text>bg</text>
    }
    const helpSetup = await testRender(
      () => (
        <DialogProvider>
          <HelpHost />
        </DialogProvider>
      ),
      { width: 80, height: 24, kittyKeyboard: true },
    )
    setups.push(helpSetup)
    await helpSetup.renderOnce()

    const initial = helpSetup.captureCharFrame()
    expect(initial).toContain("Help")
    expect(initial).toContain("VEASEL CODE / QUICK HELP")
    const bottomBorder = initial.split("\n").findIndex((line) => line.includes("╰"))
    expect(bottomBorder).toBeGreaterThan(0)

    helpSetup.mockInput.pressKey("\x1b[6~")
    await helpSetup.renderOnce()
    const scrolled = helpSetup.captureCharFrame()
    expect(scrolled).not.toBe(initial)

    function ConfirmHost() {
      const dialog = useDialog()
      onMount(() =>
        openDialogConfirm(dialog, {
          title: "Trust this long MCP server action?",
          message: "Confirm action?",
        }),
      )
      return <text>bg</text>
    }
    const narrowSetup = await testRender(
      () => (
        <DialogProvider>
          <ConfirmHost />
        </DialogProvider>
      ),
      { width: 48, height: 16, kittyKeyboard: true },
    )
    setups.push(narrowSetup)
    await narrowSetup.renderOnce()

    const narrowFrame = narrowSetup.captureCharFrame()
    expect(narrowFrame).toContain("Trust this long MCP server action?")
    expect(narrowFrame).toContain("Esc")
  })

  test("themedScrollbarOptions derives distinct Obsidian and Daylight track/thumb colors", () => {
    const obsidianBar = themedScrollbarOptions(themes.obsidian, "shell")
    const daylightBar = themedScrollbarOptions(themes.day, "shell")
    expect(obsidianBar.trackOptions.foregroundColor).toBe(themes.obsidian.muted)
    expect(obsidianBar.trackOptions.backgroundColor).toBe(themes.obsidian.panelBg)
    expect(daylightBar.trackOptions.foregroundColor).toBe(themes.day.muted)
    expect(daylightBar.trackOptions.backgroundColor).toBe(themes.day.panelBg)
    expect(obsidianBar.trackOptions.backgroundColor).not.toBe(daylightBar.trackOptions.backgroundColor)
  })
})

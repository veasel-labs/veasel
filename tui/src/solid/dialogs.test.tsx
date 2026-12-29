/** @jsxImportSource @opentui/solid */
import { afterEach, describe, expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { onMount } from "solid-js"
import { App } from "./app"
import { DialogProvider, useDialog } from "./ui/dialog"
import { DialogAlert, openDialogAlert } from "./ui/dialog-alert"
import { DialogConfirm, openDialogConfirm } from "./ui/dialog-confirm"
import { DialogExportOptions } from "./ui/dialog-export-options"
import { DialogHelp } from "./ui/dialog-help"
import { DialogPrompt } from "./ui/dialog-prompt"
import { DialogSelect } from "./ui/dialog-select"
import { openStatusDialog, demoStatusSnapshot } from "./component/status-dialog"

const setups: Array<Awaited<ReturnType<typeof testRender>>> = []

afterEach(() => {
  for (const setup of setups.splice(0)) {
    setup.renderer.destroy()
  }
})

const demoSize = { width: 80, height: 30, kittyKeyboard: true } as const

describe("Solid dialog primitives", () => {
  test("DialogAlert renders title/message and Enter confirms", async () => {
    const ran: string[] = []
    function Fixture() {
      const dialog = useDialog()
      onMount(() => {
        dialog.replace(() => (
          <DialogAlert
            title="Alert"
            message="Something needs attention"
            onConfirm={() => ran.push("ok")}
          />
        ))
      })
      return <box width="100%" height="100%" />
    }

    const setup = await testRender(
      () => (
        <DialogProvider>
          <Fixture />
        </DialogProvider>
      ),
      demoSize,
    )
    setups.push(setup)
    await setup.renderOnce()
    await setup.renderOnce()

    const frame = setup.captureCharFrame()
    expect(frame).toContain("Alert")
    expect(frame).toContain("Something needs attention")
    expect(frame).toContain("ok")

    setup.mockInput.pressEnter()
    await setup.renderOnce()
    expect(ran).toEqual(["ok"])
    expect(setup.captureCharFrame()).not.toContain("Something needs attention")
  })

  test("DialogConfirm Enter confirms the focused action", async () => {
    const ran: string[] = []
    function Fixture() {
      const dialog = useDialog()
      onMount(() => {
        dialog.replace(() => (
          <DialogConfirm
            title="Confirm"
            message="Proceed with action?"
            onConfirm={() => ran.push("confirm")}
            onCancel={() => ran.push("cancel")}
          />
        ))
      })
      return <box width="100%" height="100%" />
    }

    const setup = await testRender(
      () => (
        <DialogProvider>
          <Fixture />
        </DialogProvider>
      ),
      demoSize,
    )
    setups.push(setup)
    await setup.renderOnce()
    await setup.renderOnce()

    expect(setup.captureCharFrame()).toContain("Proceed with action?")
    expect(setup.captureCharFrame()).toContain("Confirm")
    expect(setup.captureCharFrame()).toContain("Cancel")

    setup.mockInput.pressEnter()
    await setup.renderOnce()
    expect(ran).toEqual(["confirm"])
  })

  test("DialogConfirm left arrow then Enter cancels", async () => {
    const ran: string[] = []
    function Fixture() {
      const dialog = useDialog()
      onMount(() => {
        dialog.replace(() => (
          <DialogConfirm
            title="Confirm"
            message="Discard changes?"
            onConfirm={() => ran.push("confirm")}
            onCancel={() => ran.push("cancel")}
          />
        ))
      })
      return <box width="100%" height="100%" />
    }

    const setup = await testRender(
      () => (
        <DialogProvider>
          <Fixture />
        </DialogProvider>
      ),
      demoSize,
    )
    setups.push(setup)
    await setup.renderOnce()
    await setup.renderOnce()

    setup.mockInput.pressArrow("left")
    await setup.renderOnce()
    setup.mockInput.pressEnter()
    await setup.renderOnce()
    expect(ran).toEqual(["cancel"])
  })

  test("DialogPrompt submits typed value", async () => {
    const values: string[] = []
    function Fixture() {
      const dialog = useDialog()
      onMount(() => {
        dialog.replace(() => (
          <DialogPrompt
            title="Rename"
            placeholder="Session name"
            value="draft"
            onConfirm={(value) => values.push(value)}
          />
        ))
      })
      return <box width="100%" height="100%" />
    }

    const setup = await testRender(
      () => (
        <DialogProvider>
          <Fixture />
        </DialogProvider>
      ),
      demoSize,
    )
    setups.push(setup)
    await setup.renderOnce()
    await setup.renderOnce()

    expect(setup.captureCharFrame()).toContain("Rename")
    await setup.mockInput.typeText("-session")
    await setup.renderOnce()
    setup.mockInput.pressEnter()
    await setup.renderOnce()
    expect(values).toEqual(["draft-session"])
  })

  test("DialogHelp shows quick help body", async () => {
    function Fixture() {
      const dialog = useDialog()
      onMount(() => {
        dialog.replace(() => <DialogHelp compact />)
      })
      return <box width="100%" height="100%" />
    }

    const setup = await testRender(
      () => (
        <DialogProvider>
          <Fixture />
        </DialogProvider>
      ),
      demoSize,
    )
    setups.push(setup)
    await setup.renderOnce()
    await setup.renderOnce()

    const frame = setup.captureCharFrame()
    expect(frame).toContain("Help")
    expect(frame).toContain("VEASEL CODE / QUICK HELP")
    expect(frame).toContain("Ctrl+P")
  })

  test("DialogSelect filters categories and selects with Enter", async () => {
    const picked: string[] = []
    function Fixture() {
      const dialog = useDialog()
      onMount(() => {
        dialog.replace(() => (
          <DialogSelect
            title="Themes"
            options={[
              { title: "Mint", value: "mint", category: "Builtin" },
              { title: "Ember", value: "ember", category: "Builtin" },
              { title: "Night", value: "night", category: "Custom" },
            ]}
            onSelect={(option) => picked.push(option.value)}
          />
        ))
      })
      return <box width="100%" height="100%" />
    }

    const setup = await testRender(
      () => (
        <DialogProvider>
          <Fixture />
        </DialogProvider>
      ),
      demoSize,
    )
    setups.push(setup)
    await setup.renderOnce()
    await setup.renderOnce()

    let frame = setup.captureCharFrame()
    expect(frame).toContain("Themes")
    expect(frame).toContain("Builtin")
    expect(frame).toContain("Mint")
    expect(frame).toContain("Custom")

    await setup.mockInput.typeText("emb")
    await setup.renderOnce()
    frame = setup.captureCharFrame()
    expect(frame).toContain("Ember")
    expect(frame).not.toContain("Night")

    setup.mockInput.pressEnter()
    await setup.renderOnce()
    expect(picked).toEqual(["ember"])
  })

  test("DialogSelect keeps the highlighted model notice visible in compact terminals", async () => {
    function Fixture() {
      const dialog = useDialog()
      onMount(() => {
        dialog.replace(() => (
          <DialogSelect
            title="Models"
            options={[
              { title: "Iceman", value: "iceman", notice: "Prompts may be used to improve this model." },
            ]}
            footer="Enter selects · Favorites / Recent when present"
          />
        ))
      })
      return <box width="100%" height="100%" />
    }

    const setup = await testRender(
      () => (
        <DialogProvider>
          <Fixture />
        </DialogProvider>
      ),
      { width: 40, height: 20, kittyKeyboard: true },
    )
    setups.push(setup)
    await setup.renderOnce()
    await setup.renderOnce()

    const frame = setup.captureCharFrame()
    expect(frame).toContain("Prompts may be used")
    expect(frame).toContain("this model.")
  })
})

describe("Solid App dialog smoke", () => {
  test("palette confirm demo confirms via App shell", async () => {
    const setup = await testRender(() => <App initialMessages={[]} initialReviews={[]} />, demoSize)
    setups.push(setup)
    await setup.renderOnce()

    setup.mockInput.pressKey("p", { ctrl: true })
    await setup.renderOnce()
    await setup.mockInput.typeText("confirm dialog")
    await setup.renderOnce()
    expect(setup.captureCharFrame()).toContain("Show confirm dialog")

    setup.mockInput.pressEnter()
    await setup.renderOnce()
    let frame = setup.captureCharFrame()
    expect(frame).toContain("Confirm")
    expect(frame).toContain("Apply this Solid shell action?")
    expect(frame).not.toContain("Filter commands")

    setup.mockInput.pressEnter()
    await setup.renderOnce()
    frame = setup.captureCharFrame()
    expect(frame).toContain("Confirmed")
    expect(frame).not.toContain("Apply this Solid shell action?")
  })

  test("palette theme list opens DialogSelect of builtins", async () => {
    const setup = await testRender(() => <App initialMessages={[]} initialReviews={[]} />, demoSize)
    setups.push(setup)
    await setup.renderOnce()

    setup.mockInput.pressKey("p", { ctrl: true })
    await setup.renderOnce()
    await setup.mockInput.typeText("theme list")
    await setup.renderOnce()
    expect(setup.captureCharFrame()).toContain("Theme list")

    setup.mockInput.pressEnter()
    await setup.renderOnce()
    const frame = setup.captureCharFrame()
    expect(frame).toContain("Themes")
    expect(frame).toContain("Builtin")
    expect(frame).toContain("mint")
    expect(frame).not.toContain("Filter commands")
  })
})

describe("TUI navigation, category tabs, remoteFilter, disabled rows, and stacked dialogs", () => {
  test("DialogSelect cycles category tabs with Tab/Shift+Tab and shows Ctrl+L and Page A/B", async () => {
    function Fixture() {
      const dialog = useDialog()
      onMount(() => {
        dialog.replace(
          () => (
            <DialogSelect
              title="Catalog"
              maxVisible={2}
              options={[
                { title: "Alpha", value: "a", category: "Core", description: "first core" },
                { title: "Beta", value: "b", category: "Core", description: "second core" },
                { title: "Gamma", value: "g", category: "Extra", description: "extra item" },
              ]}
            />
          ),
          { size: "large" },
        )
      })
      return <box width="100%" height="100%" />
    }

    const setup = await testRender(
      () => (
        <DialogProvider>
          <Fixture />
        </DialogProvider>
      ),
      demoSize,
    )
    setups.push(setup)
    await setup.renderOnce()
    await setup.renderOnce()

    let frame = setup.captureCharFrame()
    expect(frame).toContain("All | Core | Extra")
    expect(frame).toContain("Page 1/2")

    // Tab switches to Core category tab, hiding Extra items.
    setup.mockInput.pressTab()
    await setup.renderOnce()
    frame = setup.captureCharFrame()
    expect(frame).toContain("Alpha")
    expect(frame).not.toContain("Gamma")

    // Tab again switches to Extra category tab.
    setup.mockInput.pressTab()
    await setup.renderOnce()
    frame = setup.captureCharFrame()
    expect(frame).toContain("Gamma")
    expect(frame).not.toContain("Alpha")

    // Shift+Tab cycles back to Core.
    setup.mockInput.pressKey("TAB", { shift: true })
    await setup.renderOnce()
    frame = setup.captureCharFrame()
    expect(frame).toContain("Alpha")

    // Typing shows Ctrl+L hint and Ctrl+L clears the query.
    await setup.mockInput.typeText("Beta")
    await setup.renderOnce()
    frame = setup.captureCharFrame()
    expect(frame).toContain("Beta")
    expect(frame).toContain("Ctrl+L")
    setup.mockInput.pressKey("l", { ctrl: true })
    await setup.renderOnce()
    frame = setup.captureCharFrame()
    expect(frame).toContain("Alpha")
    expect(frame).not.toContain("Ctrl+L")
  })

  test("DialogSelect preserves remoteFilter and pinned rows while query is non-empty", async () => {
    const selected: string[] = []
    function Fixture() {
      const dialog = useDialog()
      onMount(() => {
        dialog.replace(
          () => (
            <DialogSelect
              title="Executions"
              remoteFilter={true}
              dismissOnSelect={false}
              options={[
                { title: "FAILED", value: "run-1", description: "Beta project", footer: "20 in · 8 out" },
                { title: "Load older executions…", value: "__load__", description: "Fetch next page", pinned: true },
              ]}
              onSelect={(option) => selected.push(option.value)}
            />
          ),
          { size: "large" },
        )
      })
      return <box width="100%" height="100%" />
    }

    const setup = await testRender(
      () => (
        <DialogProvider>
          <Fixture />
        </DialogProvider>
      ),
      demoSize,
    )
    setups.push(setup)
    await setup.renderOnce()
    await setup.renderOnce()

    // Both description and footer render together without discarding description.
    let frame = setup.captureCharFrame()
    expect(frame).toContain("Beta project")
    expect(frame).toContain("20 in · 8 out")

    // Typing a query keeps remote rows and pinned Load older row visible.
    await setup.mockInput.typeText("server-query")
    await setup.renderOnce()
    frame = setup.captureCharFrame()
    expect(frame).toContain("FAILED")
    expect(frame).toContain("Load older executions")

    setup.mockInput.pressArrow("down")
    await setup.renderOnce()
    setup.mockInput.pressEnter()
    await setup.renderOnce()
    expect(selected).toEqual(["__load__"])
  })

  test("DialogSelect keeps disabled options visible and skips them on Enter", async () => {
    const picked: string[] = []
    function Fixture() {
      const dialog = useDialog()
      onMount(() => {
        dialog.replace(
          () => (
            <DialogSelect
              title="Runners"
              dismissOnSelect={false}
              options={[
                { title: "Default runner", value: "default", description: "Configured provider" },
                {
                  title: "Cursor Agent",
                  value: "cursor",
                  description: "unavailable in ask mode",
                  disabled: true,
                },
              ]}
              onSelect={(option) => picked.push(option.value)}
            />
          ),
          { size: "large" },
        )
      })
      return <box width="100%" height="100%" />
    }

    const setup = await testRender(
      () => (
        <DialogProvider>
          <Fixture />
        </DialogProvider>
      ),
      demoSize,
    )
    setups.push(setup)
    await setup.renderOnce()
    await setup.renderOnce()

    const frame = setup.captureCharFrame()
    expect(frame).toContain("Cursor Agent")
    expect(frame).toContain("unavailable in ask mode")

    // Moving onto the disabled option and pressing Enter does not trigger onSelect.
    setup.mockInput.pressArrow("down")
    await setup.renderOnce()
    setup.mockInput.pressEnter()
    await setup.renderOnce()
    expect(picked).toEqual([])

    // Moving back up to enabled option and pressing Enter selects it.
    setup.mockInput.pressArrow("up")
    await setup.renderOnce()
    setup.mockInput.pressEnter()
    await setup.renderOnce()
    expect(picked).toEqual(["default"])
  })

  test("stacked DialogAlert and DialogConfirm pop back to the parent DialogSelect without destroying it", async () => {
    const decisions: string[] = []
    function Fixture() {
      const dialog = useDialog()
      onMount(() => {
        dialog.replace(
          () => (
            <DialogSelect
              title="Parent List"
              dismissOnSelect={false}
              options={[
                { title: "Inspect alert", value: "alert" },
                { title: "Inspect confirm", value: "confirm" },
              ]}
              onSelect={(option) => {
                if (option.value === "alert") {
                  openDialogAlert(dialog, {
                    title: "Item details",
                    message: Array.from({ length: 20 }, (_, i) => `Line ${i + 1}: detail payload`).join("\n"),
                    stacked: true,
                  })
                } else {
                  openDialogConfirm(dialog, {
                    title: "Confirm item",
                    message: "Approve this item?",
                    stacked: true,
                    onConfirm: () => decisions.push("approved"),
                  })
                }
              }}
            />
          ),
          { size: "large" },
        )
      })
      return <box width="100%" height="100%" />
    }

    const setup = await testRender(
      () => (
        <DialogProvider>
          <Fixture />
        </DialogProvider>
      ),
      demoSize,
    )
    setups.push(setup)
    await setup.renderOnce()
    await setup.renderOnce()

    // Open stacked alert, press Esc, verify parent list is still open.
    setup.mockInput.pressEnter()
    await setup.renderOnce()
    expect(setup.captureCharFrame()).toContain("Item details")
    setup.mockInput.pressEscape()
    await setup.renderOnce()
    expect(setup.captureCharFrame()).toContain("Parent List")
    expect(setup.captureCharFrame()).not.toContain("Item details")

    // Open stacked confirm, press Enter, verify callback ran AND parent list remains open.
    setup.mockInput.pressArrow("down")
    await setup.renderOnce()
    setup.mockInput.pressEnter()
    await setup.renderOnce()
    expect(setup.captureCharFrame()).toContain("Confirm item")
    setup.mockInput.pressEnter()
    await setup.renderOnce()
    expect(decisions).toEqual(["approved"])
    expect(setup.captureCharFrame()).toContain("Parent List")
  })

  test("DialogExportOptions supports Arrow navigation, Shift+Tab, and Space checkbox toggling", async () => {
    let result: { thinking: boolean; tools: boolean } | undefined
    function Fixture() {
      const dialog = useDialog()
      onMount(() => {
        dialog.replace(() => (
          <DialogExportOptions
            defaultThinking={true}
            onConfirm={(opts) => {
              result = { thinking: opts.thinking, tools: opts.tools }
              dialog.clear()
            }}
          />
        ))
      })
      return <box width="100%" height="100%" />
    }

    const setup = await testRender(
      () => (
        <DialogProvider>
          <Fixture />
        </DialogProvider>
      ),
      demoSize,
    )
    setups.push(setup)
    await setup.renderOnce()
    await setup.renderOnce()

    // Initial active is "markdown"; down twice lands on "thinking", Space toggles it off.
    setup.mockInput.pressArrow("down")
    setup.mockInput.pressArrow("down")
    await setup.renderOnce()
    setup.mockInput.pressKey(" ")
    await setup.renderOnce()
    expect(setup.captureCharFrame()).toContain("[ ] Include thinking")

    // Down lands on "tools", Space toggles it off; Shift+Tab moves back to "thinking".
    setup.mockInput.pressArrow("down")
    await setup.renderOnce()
    setup.mockInput.pressKey(" ")
    await setup.renderOnce()
    expect(setup.captureCharFrame()).toContain("[ ] Include tools")

    setup.mockInput.pressKey("TAB", { shift: true })
    await setup.renderOnce()
    setup.mockInput.pressKey(" ")
    await setup.renderOnce()
    expect(setup.captureCharFrame()).toContain("[x] Include thinking")

    setup.mockInput.pressKey("x")
    await setup.renderOnce()
    expect(result).toEqual({ thinking: true, tools: false })
  })

  test("StatusDialog m shortcut opens MCP dialog", async () => {
    function Fixture() {
      const dialog = useDialog()
      onMount(() => {
        openStatusDialog(dialog, demoStatusSnapshot())
      })
      return <box width="100%" height="100%" />
    }

    const setup = await testRender(
      () => (
        <DialogProvider>
          <Fixture />
        </DialogProvider>
      ),
      demoSize,
    )
    setups.push(setup)
    await setup.renderOnce()
    await setup.renderOnce()
    expect(setup.captureCharFrame()).toContain("Status")

    setup.mockInput.pressKey("m")
    await setup.renderOnce()
    const frame = setup.captureCharFrame()
    expect(frame).toContain("MCP servers")
    expect(frame).toContain("filesystem")
  })
})

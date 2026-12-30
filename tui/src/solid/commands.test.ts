import { describe, expect, test } from "bun:test"
import {
  buildLivePaletteCommands,
  buildPaletteCommands,
  filterPaletteCommands,
  nextBuiltinThemeId,
  paletteHelpText,
  paletteShortcut,
  type PaletteCommand,
} from "./commands"
import { slashCommands } from "../slash-commands"

describe("Solid palette commands", () => {
  test("documents Ctrl+P (not Ctrl+K) as the palette shortcut", () => {
    expect(paletteShortcut.label).toBe("Ctrl+P")
    expect(paletteShortcut.name).toBe("p")
    expect(paletteShortcut.ctrl).toBe(true)
  })

  test("builds actions from slash helpers plus guide/theme/session stubs", () => {
    const ran: string[] = []
    const commands = buildPaletteCommands({
      showHelp: () => ran.push("help"),
      runSlash: (name) => ran.push(name),
      cycleTheme: () => {
        ran.push("theme")
        return "ember"
      },
      showSessions: () => ran.push("sessions"),
      toggleActivity: () => ran.push("activity"),
      previousUserMessage: () => ran.push("prev-user"),
      nextUserMessage: () => ran.push("next-user"),
      lastUserMessage: () => ran.push("last-user"),
      cycleVerbosity: () => {
        ran.push("verbosity")
        return "quiet" as const
      },
      toggleThinking: () => ran.push("thinking"),
      openReviews: () => ran.push("reviews"),
      showToast: () => ran.push("toast"),
      showConfirm: () => ran.push("confirm"),
      showThemeList: () => ran.push("themes"),
      showModelPicker: () => ran.push("model"),
      showStash: () => ran.push("stash"),
      showErrorDetails: () => ran.push("error"),
      showShellOutput: () => ran.push("shell"),
      showMcp: () => ran.push("mcp"),
      showPlugins: () => ran.push("plugins"),
      showLibrary: () => ran.push("library"),
      showSkills: () => ran.push("skills"),
      showExport: () => ran.push("export"),
      showOpen: () => ran.push("open"),
      showStatus: () => ran.push("status"),
      showRuns: () => ran.push("runs"),
      showAgent: () => ran.push("agent"),
      showVariant: () => ran.push("variant"),
      showWorkspaces: () => ran.push("workspaces"),
      showUpdate: () => ran.push("update"),
      showPair: () => ran.push("pair"),
      showHighlights: () => ran.push("highlights"),
      showImagePreview: () => ran.push("image"),
    })

    expect(commands.some((command) => command.id === "veasel.help")).toBe(true)
    expect(commands.some((command) => command.id === "veasel.theme.cycle")).toBe(true)
    expect(commands.some((command) => command.id === "veasel.theme.list")).toBe(true)
    expect(commands.some((command) => command.id === "veasel.session.list")).toBe(true)
    expect(commands.some((command) => command.id === "veasel.activity.toggle")).toBe(true)
    expect(commands.some((command) => command.id === "veasel.message.user.previous")).toBe(true)
    expect(commands.some((command) => command.id === "veasel.message.user.next")).toBe(true)
    expect(commands.some((command) => command.id === "veasel.message.user.last")).toBe(true)
    expect(commands.some((command) => command.id === "veasel.transcript.verbosity")).toBe(true)
    expect(commands.some((command) => command.id === "veasel.thinking.toggle")).toBe(true)
    expect(commands.some((command) => command.id === "veasel.reviews.open")).toBe(true)
    expect(commands.some((command) => command.id === "veasel.toast.demo")).toBe(true)
    expect(commands.some((command) => command.id === "veasel.confirm.demo")).toBe(true)
    expect(commands.some((command) => command.id === "veasel.model.picker")).toBe(true)
    expect(commands.some((command) => command.id === "veasel.stash.list")).toBe(true)
    expect(commands.some((command) => command.id === "veasel.error.details")).toBe(true)
    expect(commands.some((command) => command.id === "veasel.shell.output")).toBe(true)
    expect(commands.some((command) => command.id === "veasel.mcp.list")).toBe(true)
    expect(commands.some((command) => command.id === "veasel.plugins.list")).toBe(true)
    expect(commands.some((command) => command.id === "veasel.library.list")).toBe(true)
    expect(commands.some((command) => command.id === "veasel.skills.list")).toBe(true)
    expect(commands.some((command) => command.id === "veasel.session.export")).toBe(true)
    expect(commands.some((command) => command.id === "veasel.open.dialog")).toBe(true)
    expect(commands.some((command) => command.id === "veasel.status.dialog")).toBe(true)
    expect(commands.some((command) => command.id === "veasel.agent.picker")).toBe(true)
    expect(commands.some((command) => command.id === "veasel.workspaces.list")).toBe(true)
    expect(commands.filter((command) => command.id.startsWith("veasel.slash.")).length).toBe(
      slashCommands.length,
    )

    commands.find((command) => command.id === "veasel.help")!.run()
    commands.find((command) => command.title === "/map")!.run()
    commands.find((command) => command.id === "veasel.activity.toggle")!.run()
    commands.find((command) => command.id === "veasel.reviews.open")!.run()
    commands.find((command) => command.id === "veasel.toast.demo")!.run()
    commands.find((command) => command.id === "veasel.confirm.demo")!.run()
    commands.find((command) => command.id === "veasel.model.picker")!.run()
    expect(ran).toEqual(["help", "/map", "activity", "reviews", "toast", "confirm", "model"])
  })

  test("filters by title, group, and keywords", () => {
    const sample: PaletteCommand[] = [
      {
        id: "a",
        title: "Show quick help",
        description: "guide",
        group: "guide",
        keywords: ["?"],
        run: () => {},
      },
      {
        id: "b",
        title: "/theme",
        description: "colors",
        group: "setup",
        run: () => {},
      },
    ]
    expect(filterPaletteCommands(sample, "help").map((item) => item.id)).toEqual(["a"])
    expect(filterPaletteCommands(sample, "setup theme").map((item) => item.id)).toEqual(["b"])
    expect(filterPaletteCommands(sample, "zzz")).toEqual([])
  })

  test("cycles builtin theme ids", () => {
    expect(nextBuiltinThemeId("twilight")).toBe("obsidian")
    expect(nextBuiltinThemeId("obsidian")).toBe("mint")
    expect(nextBuiltinThemeId("mint")).toBe("ember")
    expect(nextBuiltinThemeId("contrast")).toBe("twilight")
  })

  test("palette help text comes from renderHelp", () => {
    expect(paletteHelpText(true)).toContain("VEASEL CODE / QUICK HELP")
    expect(paletteHelpText(false)).toContain("/connect")
  })

  test("live palette exposes settings, session runner, theme, stash, open, workspaces, quit", () => {
    const ran: string[] = []
    const commands = buildLivePaletteCommands({
      cancelTurn: () => ran.push("cancel"),
      showHelp: () => ran.push("help"),
      openSettings: () => ran.push("settings"),
      showModelPicker: () => ran.push("model"),
      showCliProviderPicker: () => ran.push("runner"),
      showVariant: () => ran.push("variant"),
      showAgent: () => ran.push("agent"),
      showSessions: () => ran.push("sessions"),
      showUpdate: () => ran.push("update"),
      showHighlights: () => ran.push("highlights"),
      showPair: () => ran.push("pair"),
      createSession: () => ran.push("new"),
      openRecent: () => ran.push("open"),
      openWorkspaces: () => ran.push("workspaces"),
      stashDraft: () => ran.push("stash"),
      showStash: () => ran.push("stash-list"),
      cycleTheme: () => ran.push("theme"),
      showThemeList: () => ran.push("theme-list"),
      renameSession: () => ran.push("rename"),
      attachFile: () => ran.push("attach"),
      showSessionDiffs: () => ran.push("diff"),
      showReviews: () => ran.push("reviews"),
      showShellOutput: () => ran.push("shell"),
      showSessionTimeline: () => ran.push("timeline"),
      showStatus: () => ran.push("status"),
      showRuns: () => ran.push("runs"),
      showExport: () => ran.push("export"),
      showMcp: () => ran.push("mcp"),
      showPlugins: () => ran.push("plugins"),
      showLibrary: () => ran.push("library"),
      showSkills: () => ran.push("skills"),
      showErrorDetails: () => ran.push("error"),
      previousUserMessage: () => ran.push("prev-user"),
      nextUserMessage: () => ran.push("next-user"),
      lastUserMessage: () => ran.push("last-user"),
      cycleVerbosity: () => {
        ran.push("verbosity")
        return "default" as const
      },
      toggleThinking: () => ran.push("thinking"),
      nextSessionTab: () => ran.push("tab-next"),
      prevSessionTab: () => ran.push("tab-prev"),
      widenSidebar: () => ran.push("widen"),
      narrowSidebar: () => ran.push("narrow"),
      resetSidebar: () => ran.push("reset-sidebar"),
      quit: () => ran.push("quit"),
    })
    expect(commands.map((command) => command.id)).toEqual([
      "veasel.turn.cancel",
      "veasel.help",
      "veasel.settings",
      "veasel.model.picker",
      "veasel.session.runner",
      "veasel.variant.picker",
      "veasel.agent.picker",
      "veasel.theme.cycle",
      "veasel.theme.list",
      "veasel.update.dialog",
      "veasel.highlights.dialog",
      "veasel.pair.dialog",
      "veasel.session.new",
      "veasel.session.list",
      "veasel.session.rename",
      "veasel.open",
      "veasel.workspaces",
      "veasel.stash.push",
      "veasel.stash.list",
      "veasel.attach.file",
      "veasel.session.diff",
      "veasel.reviews.open",
      "veasel.shell.output",
      "veasel.session.timeline",
      "veasel.message.user.previous",
      "veasel.message.user.next",
      "veasel.message.user.last",
      "veasel.transcript.verbosity",
      "veasel.thinking.toggle",
      "veasel.status",
      "veasel.execution.history",
      "veasel.error.details",
      "veasel.session.export",
      "veasel.mcp.list",
      "veasel.plugins.list",
      "veasel.library.list",
      "veasel.skills.list",
      "veasel.session.tab.next",
      "veasel.session.tab.prev",
      "veasel.layout.sidebar.widen",
      "veasel.layout.sidebar.narrow",
      "veasel.layout.sidebar.reset",
      "veasel.quit",
    ])
    expect(filterPaletteCommands(commands, "plugin").map((c) => c.id)).toEqual([
      "veasel.plugins.list",
      "veasel.library.list",
    ])
    expect(filterPaletteCommands(commands, "library").map((c) => c.id)).toEqual([
      "veasel.library.list",
    ])
    expect(filterPaletteCommands(commands, "provider").map((c) => c.id)).toEqual([
      "veasel.settings",
      "veasel.model.picker",
      "veasel.session.runner",
    ])
    commands.find((command) => command.id === "veasel.session.runner")?.run()
    expect(ran).toContain("runner")
    expect(filterPaletteCommands(commands, "stash").map((c) => c.id)).toEqual([
      "veasel.stash.push",
      "veasel.stash.list",
    ])
    commands.find((command) => command.id === "veasel.settings")!.run()
    commands.find((command) => command.id === "veasel.model.picker")!.run()
    commands.find((command) => command.id === "veasel.variant.picker")!.run()
    commands.find((command) => command.id === "veasel.agent.picker")!.run()
    commands.find((command) => command.id === "veasel.open")!.run()
    commands.find((command) => command.id === "veasel.theme.cycle")!.run()
    expect(ran).toEqual(["runner", "settings", "model", "variant", "agent", "open", "theme"])
  })

  test("live palette exposes Select reasoning effort distinct from Select variant", () => {
    const ran: string[] = []
    const noop = () => {}
    const commands = buildLivePaletteCommands({
      cancelTurn: noop,
      showHelp: noop,
      openSettings: noop,
      showModelPicker: noop,
      showCliProviderPicker: noop,
      showVariant: () => ran.push("variant"),
      showEffort: () => ran.push("effort"),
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

    const effortCmd = commands.find((c) => c.id === "veasel.effort.picker")
    const variantCmd = commands.find((c) => c.id === "veasel.variant.picker")
    expect(effortCmd?.title).toBe("Select reasoning effort")
    expect(variantCmd?.title).toBe("Select variant")
    expect(filterPaletteCommands(commands, "effort").map((c) => c.id)).toEqual([
      "veasel.effort.picker",
    ])

    effortCmd?.run()
    variantCmd?.run()
    expect(ran).toEqual(["effort", "variant"])
  })
})

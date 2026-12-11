import { describe, expect, test } from "bun:test"
import {
  formatTuiHelp,
  formatTuiVersion,
  parseTuiCliAction,
  parseTuiCliOptions,
  resolveTuiRendererConfig,
  tuiScreenMode,
} from "./cli"

describe("TUI CLI", () => {
  test("finds help and version flags independent of Bun's argv layout", () => {
    expect(parseTuiCliAction(["/path/veasel-tui", "--help"])).toBe("help")
    expect(parseTuiCliAction(["/usr/bin/bun", "src/main.ts", "-v"])).toBe("version")
    expect(parseTuiCliAction(["/path/veasel-tui", "workspace"])).toBe("run")
  })

  test("parses --no-alt-screen and --alt-screen into renderer config without breaking defaults", () => {
    expect(parseTuiCliOptions(["/path/veasel-tui"])).toEqual({ action: "run", altScreen: true })
    expect(parseTuiCliOptions(["/path/veasel-tui", "--no-alt-screen"])).toEqual({
      action: "run",
      altScreen: false,
    })
    expect(parseTuiCliOptions(["/path/veasel-tui", "--no-alt-screen", "--alt-screen"])).toEqual({
      action: "run",
      altScreen: true,
    })
    expect(parseTuiCliOptions(["/path/veasel-tui", "--alt-screen", "--no-alt-screen"])).toEqual({
      action: "run",
      altScreen: false,
    })
    expect(parseTuiCliOptions(["/path/veasel-tui", "--no-alt-screen", "--help"])).toEqual({
      action: "help",
      altScreen: false,
    })

    expect(tuiScreenMode(true)).toBe("alternate-screen")
    expect(tuiScreenMode(false)).toBe("main-screen")
    expect(resolveTuiRendererConfig(parseTuiCliOptions(["/path/veasel-tui"]))).toEqual({
      screenMode: "alternate-screen",
    })
    expect(
      resolveTuiRendererConfig(parseTuiCliOptions(["/path/veasel-tui", "--no-alt-screen"]), {
        exitOnCtrlC: true,
      }),
    ).toEqual({
      exitOnCtrlC: true,
      screenMode: "main-screen",
    })
  })

  test("prints product-versioned help and version text", () => {
    const help = formatTuiHelp("0.24.1-next.0")
    expect(help).toContain("Usage: veasel-tui")
    expect(help).toContain("--no-alt-screen")
    expect(formatTuiVersion("0.24.1-next.0")).toBe("Veasel Code Terminal 0.24.1-next.0")
  })
})

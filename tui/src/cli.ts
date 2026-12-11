import type { CliRendererConfig, ScreenMode } from "@opentui/core"

export type TuiCliAction = "run" | "help" | "version"

export type TuiCliOptions = {
  action: TuiCliAction
  altScreen: boolean
}

export function parseTuiCliAction(argv: readonly string[]): TuiCliAction {
  if (argv.includes("--help") || argv.includes("-h")) return "help"
  if (argv.includes("--version") || argv.includes("-v")) return "version"
  return "run"
}

export function parseTuiCliOptions(argv: readonly string[]): TuiCliOptions {
  let altScreen = true
  for (const arg of argv) {
    if (arg === "--no-alt-screen") altScreen = false
    else if (arg === "--alt-screen") altScreen = true
  }
  return {
    action: parseTuiCliAction(argv),
    altScreen,
  }
}

export function tuiScreenMode(altScreen: boolean): ScreenMode {
  return altScreen ? "alternate-screen" : "main-screen"
}

export function resolveTuiRendererConfig(
  options: Pick<TuiCliOptions, "altScreen">,
  overrides: Partial<CliRendererConfig> = {},
): CliRendererConfig {
  return {
    ...overrides,
    screenMode: tuiScreenMode(options.altScreen),
  }
}

export function formatTuiHelp(version: string): string {
  return [
    `Veasel Code Terminal ${version}`,
    "",
    "Usage: veasel-tui [--help] [--version] [--no-alt-screen]",
    "",
    "Launch Veasel's interactive terminal client.",
    "",
    "Options:",
    "  -h, --help           Show this help message and exit",
    "  -v, --version        Show version information and exit",
    "  --no-alt-screen      Run in inline main-screen mode to preserve terminal scrollback",
  ].join("\n")
}

export function formatTuiVersion(version: string): string {
  return `Veasel Code Terminal ${version}`
}

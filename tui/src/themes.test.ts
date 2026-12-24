import { describe, expect, test } from "bun:test"
import { diffRenderableTheme } from "./diff-view"
import {
  clearCustomThemes,
  defaultThemeId,
  ensureThemeDirs,
  formatThemeList,
  formatThemeLoadStatusHint,
  formatThemeOpenNotice,
  formatThemePreviewStatus,
  formatThemeReloadStatus,
  isThemeActionId,
  isThemeId,
  listThemeChoices,
  loadCustomThemes,
  loadThemeId,
  parseThemeJson,
  resolveTheme,
  saveThemeId,
  themeConfigPath,
  themeIdFromSlashSuggestion,
  themeThemesDir,
  themes,
} from "./themes"

function colorLuminance(hex: string): number {
  const values = hex.match(/[0-9a-f]{2}/gi)?.map((pair) => Number.parseInt(pair, 16) / 255)
  if (!values || values.length !== 3) throw new Error("Expected six-digit hex color")
  const linear = values.map((value) =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
  )
  return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!
}

function contrastRatio(foreground: string, background: string): number {
  const values = [colorLuminance(foreground), colorLuminance(background)].sort((a, b) => b - a)
  return (values[0]! + 0.05) / (values[1]! + 0.05)
}

describe("TUI themes", () => {
  test("secondary text and warning status keep readable contrast on their surfaces", () => {
    for (const theme of Object.values(themes)) {
      for (const token of [theme.muted, theme.meta]) {
        for (const background of [
          theme.shellBg,
          theme.panelBg,
          theme.headerBg,
          theme.inputBg,
          theme.inputFocusBg,
        ]) {
          expect(contrastRatio(token, background)).toBeGreaterThanOrEqual(4.5)
        }
      }
      for (const background of [theme.shellBg, theme.panelBg, theme.inputBg]) {
        expect(contrastRatio(theme.statusWarn, background)).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  test("transcript role labels and text meet readable contrast on their rendered surfaces", () => {
    for (const theme of Object.values(themes)) {
      for (const [foreground, background] of [
        [theme.userLabel, theme.panelBg],
        [theme.userText, theme.panelBg],
        [theme.assistantLabel, theme.shellBg],
        [theme.assistantText, theme.shellBg],
        [theme.systemLabel, theme.shellBg],
        [theme.systemText, theme.shellBg],
        [theme.toolLabel, theme.shellBg],
        [theme.toolText, theme.shellBg],
      ]) {
        expect(contrastRatio(foreground, background)).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  test("split diff line numbers and diff signs remain readable over added and removed lines", () => {
    for (const theme of Object.values(themes)) {
      const diff = diffRenderableTheme(theme)
      for (const background of [diff.addedBg, diff.removedBg]) {
        expect(contrastRatio(diff.lineNumberFg, background)).toBeGreaterThanOrEqual(4.5)
      }
      expect(contrastRatio(diff.addedSignColor, diff.addedContentBg)).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(diff.removedSignColor, diff.removedContentBg)).toBeGreaterThanOrEqual(4.5)
    }
  })

  test("every text token meets WCAG AA contrast on the surfaces it renders on", () => {
    // Full token/surface matrix (WCAG 2.2 SC 1.4.3, normal text >= 4.5:1).
    // Decorative border tokens are excluded on purpose: panel boundaries
    // are conveyed by border glyphs plus labeled content, not by fill
    // contrast alone; the dedicated contrast theme clears 3:1 there too.
    const pairs: Array<[string, string[]]> = [
      ["body", ["shellBg", "panelBg"]],
      ["muted", ["shellBg", "panelBg"]],
      ["brand", ["shellBg", "panelBg", "headerBg", "inputFocusBg"]],
      ["hearthAccent", ["shellBg", "panelBg", "headerBg", "inputFocusBg"]],
      ["headerTitle", ["headerBg"]],
      ["headerMeta", ["headerBg"]],
      ["localStatus", ["headerBg", "shellBg"]],
      ["sidebarLabel", ["panelBg"]],
      ["sidebarFg", ["panelBg"]],
      ["sessionSelectedFg", ["inputFocusBg", "panelBg"]],
      ["statusWarn", ["shellBg", "panelBg"]],
      ["statusOk", ["shellBg", "panelBg"]],
      ["statusError", ["shellBg", "panelBg"]],
      ["inputText", ["inputBg", "inputFocusBg"]],
      ["title", ["shellBg", "panelBg"]],
      ["meta", ["shellBg", "panelBg"]],
      ["notice", ["shellBg", "panelBg"]],
      ["userLabel", ["shellBg"]],
      ["userText", ["shellBg"]],
      ["assistantLabel", ["shellBg"]],
      ["assistantText", ["shellBg"]],
      ["systemLabel", ["shellBg"]],
      ["systemText", ["shellBg"]],
      ["toolLabel", ["shellBg"]],
      ["toolText", ["shellBg"]],
      ["status", ["shellBg", "panelBg"]],
      ["hint", ["shellBg", "panelBg"]],
      ["diffAdd", ["shellBg", "panelBg"]],
      ["diffRemove", ["shellBg", "panelBg"]],
      ["diffMeta", ["shellBg", "panelBg"]],
    ]
    const failures: string[] = []
    for (const theme of Object.values(themes)) {
      const record = theme as unknown as Record<string, string>
      for (const [foreground, surfaces] of pairs) {
        for (const surface of surfaces) {
          const ratio = contrastRatio(record[foreground]!, record[surface]!)
          if (ratio < 4.5) failures.push(`${theme.id}:${foreground} on ${surface}=${ratio.toFixed(2)}`)
        }
      }
    }
    expect(failures).toEqual([])
  })

  test("ships the Cozy Twilight Workshop look as the default theme and preserves Obsidian", () => {
    expect(defaultThemeId).toBe("twilight")
    expect(themes.twilight.shellBg).toBe("#0d101d")
    expect(themes.twilight.panelBg).toBe("#14192b")
    expect(themes.twilight.inputFocusBg).toBe("#1c233b")
    expect(themes.twilight.body).toBe("#f4efe6")
    expect(themes.twilight.brand).toBe("#f5a623")
    expect(themes.twilight.localStatus).toBe("#38bdf8")
    expect(themes.twilight.statusOk).toBe("#34d399")
    expect(themes.twilight.statusError).toBe("#fb7185")
    expect(themes.obsidian.brand).toBe("#f59e0b")
    expect(themes.obsidian.hearthBorder).toBe("#78481c")
    expect(themes.obsidian.hearthAccent).toBe("#e5a145")
    expect(themes.obsidian.headerTitle).toBe("#f1f3f7")
    expect(themes.obsidian.shellBg).toBe("#090a0d")
    expect(themes.obsidian.localStatus).toBe("#38bdf8")
    expect(themes.mint.brand).toBe("#9af7c9")
    expect(themes.mint.shellBg).toBe("#0b0e12")
  })

  test("exposes a fixed set of selectable theme ids", () => {
    expect(Object.keys(themes).sort()).toEqual([
      "aurora",
      "contrast",
      "day",
      "ember",
      "hornero-signal",
      "hornero-signal-day",
      "mint",
      "mono",
      "obsidian",
      "slate",
      "twilight",
    ])
    expect(isThemeId("twilight")).toBe(true)
    expect(isThemeId("obsidian")).toBe(true)
    expect(isThemeId("mint")).toBe(true)
    expect(isThemeId("hornero-signal")).toBe(true)
    expect(isThemeId("hornero-signal-day")).toBe(true)
    expect(isThemeId("day")).toBe(true)
    expect(isThemeId("contrast")).toBe(true)
    expect(isThemeId("neon")).toBe(false)
    expect(resolveTheme("ember").id).toBe("ember")
    expect(resolveTheme("hornero-signal").id).toBe("hornero-signal")
    expect(resolveTheme("hornero-signal-day").id).toBe("hornero-signal-day")
    expect(resolveTheme("missing").id).toBe("twilight")
  })

  test("ships a light Daylight theme and a high-contrast white theme", () => {
    expect(themes.day.name).toBe("Daylight")
    expect(themes.day.shellBg).toBe("#f8fafc")
    expect(themes.day.panelBg).toBe("#ffffff")
    expect(themes.day.brand).toBe("#92400e")
    expect(themes.day.inputText).toBe("#0f172a")
    expect(themes.contrast.shellBg).toBe("#ffffff")
    expect(themes.contrast.body).toBe("#000000")
    expect(themes.contrast.panelBorder).toBe("#000000")
    expect(themes.contrast.statusOk).toBe("#006600")
    expect(themes.contrast.statusError).toBe("#990000")
    expect(themes["hornero-signal"].shellBg).toBe("#11161f")
    expect(themes["hornero-signal"].panelBg).toBe("#171e2b")
    expect(themes["hornero-signal"].inputFocusBg).toBe("#1e2738")
    expect(themes["hornero-signal"].brand).toBe("#f0a943")
    expect(themes["hornero-signal"].localStatus).toBe("#5bc0be")
    expect(themes["hornero-signal"].statusOk).toBe("#5fd09d")
    expect(themes["hornero-signal"].statusError).toBe("#e05d5d")
    expect(themes["hornero-signal-day"].shellBg).toBe("#f4f1ea")
    expect(themes["hornero-signal-day"].panelBg).toBe("#ffffff")
    expect(themes["hornero-signal-day"].body).toBe("#151b26")
    expect(themes["hornero-signal-day"].brand).toBe("#9a5a07")
    expect(themes["hornero-signal-day"].localStatus).toBe("#0d7377")
  })

  test("gives system and tool roles first-class colors distinct from meta/warn reuse", () => {
    for (const theme of Object.values(themes)) {
      expect(theme.systemLabel).toMatch(/^#[0-9a-fA-F]{6}$/)
      expect(theme.systemText).toMatch(/^#[0-9a-fA-F]{6}$/)
      expect(theme.toolLabel).toMatch(/^#[0-9a-fA-F]{6}$/)
      expect(theme.toolText).toMatch(/^#[0-9a-fA-F]{6}$/)
      // Labels stay distinct from each other so roles are not color-only twins.
      expect(new Set([theme.userLabel, theme.assistantLabel, theme.systemLabel, theme.toolLabel]).size).toBe(4)
    }
    // Contrast keeps system blue and tool amber so color-blind-adjacent cues differ.
    expect(themes.contrast.systemLabel).toBe("#0000aa")
    expect(themes.contrast.toolLabel).toBe("#7a5200")
    expect(themes.mint.systemLabel).not.toBe(themes.mint.meta)
    expect(themes.mint.toolLabel).toBe(themes.mint.statusWarn)
  })

  test("loads the saved theme id and falls back safely", () => {
    const home = "/tmp/veasel-theme-home"
    const env = { XDG_CONFIG_HOME: `${home}/.config` }
    expect(themeConfigPath(env, home)).toBe(`${home}/.config/veasel/tui-theme`)
    expect(loadThemeId(env, home, () => {
      throw new Error("missing")
    })).toBe("twilight")
    expect(loadThemeId({ ...env, VEASEL_TUI_THEME: "slate" }, home, () => "ember")).toBe("slate")
    expect(loadThemeId(env, home, () => "ember\n")).toBe("ember")
    expect(loadThemeId(env, home, () => "not-a-theme")).toBe("twilight")
  })

  test("persists the chosen theme id", () => {
    const writes: Array<{ path: string; data: string }> = []
    saveThemeId("aurora", { XDG_CONFIG_HOME: "/tmp/veasel-cfg" }, "/tmp/unused", (path, data) => {
      writes.push({ path, data })
    })
    expect(writes).toEqual([{ path: "/tmp/veasel-cfg/veasel/tui-theme", data: "aurora" }])
  })

  test("formats a selectable theme list with the active marker", () => {
    const text = formatThemeList("mint")
    expect(text).toContain("Active: Mint (mint)")
    expect(text).toContain("● mint  Mint")
    expect(text).toContain("○ ember  Ember")
    expect(text).toContain("/theme <id>")
    expect(text).toContain("/theme reload")
    expect(text).toContain("/theme open")
    expect(text).toContain("preview colors live")
  })

  test("lists reload and open ahead of theme ids in slash choices", () => {
    clearCustomThemes()
    const choices = listThemeChoices()
    expect(choices.slice(0, 2).map((item) => item.value)).toEqual(["reload", "open"])
    expect(choices.some((item) => item.value === "mint")).toBe(true)
    expect(isThemeActionId("reload")).toBe(true)
    expect(isThemeActionId("open")).toBe(true)
    expect(isThemeActionId("mint")).toBe(false)
    expect(formatThemeReloadStatus(1, 0)).toBe("● ok  ·  reloaded 1 custom theme  ·  /theme")
    expect(formatThemeReloadStatus(0, 2)).toBe("▲ attention  ·  reloaded 0 custom themes  ·  2 JSON errors  ·  /theme")
  })

  test("creates missing theme directories for /theme open", () => {
    const created: string[] = []
    const result = ensureThemeDirs({
      env: { XDG_CONFIG_HOME: "/tmp/veasel-open-cfg" },
      home: "/tmp/veasel-open-home",
      projectDir: "/tmp/veasel-open-project",
      existsDir: () => false,
      mkdir: (path) => {
        created.push(path)
      },
    })
    expect(result.userDir).toBe("/tmp/veasel-open-cfg/veasel/themes")
    expect(result.workspaceDir).toBe("/tmp/veasel-open-project/.veasel/themes")
    expect(created).toEqual([
      "/tmp/veasel-open-cfg/veasel/themes",
      "/tmp/veasel-open-project/.veasel/themes",
    ])
    const notice = formatThemeOpenNotice(result, "/tmp/veasel-open-home")
    expect(notice).toContain("THEME DIRECTORIES")
    expect(notice).toContain("/theme reload")
    expect(notice).toContain("Created:")
  })

  test("lists custom theme directories and surfaces JSON errors", () => {
    const text = formatThemeList("mint", {
      home: "/home/dev",
      scans: [
        { path: "/home/dev/.config/veasel/themes", label: "user", present: false, files: [] },
        {
          path: "/tmp/proj/.veasel/themes",
          label: "workspace",
          present: true,
          files: ["ocean.json", "broken.json"],
        },
      ],
      errors: ["/tmp/proj/.veasel/themes/broken.json: invalid JSON"],
    })
    expect(text).toContain("Custom theme directories:")
    expect(text).toContain("~/.config/veasel/themes  (user, missing - create to add JSON)")
    expect(text).toContain("/tmp/proj/.veasel/themes  (workspace, ocean.json, broken.json)")
    expect(text).toContain("Theme JSON errors (1):")
    expect(text).toContain("✖ /tmp/proj/.veasel/themes/broken.json: invalid JSON")
    expect(formatThemeLoadStatusHint(["a"])).toBe("1 theme JSON error · /theme")
    expect(formatThemeLoadStatusHint(["a", "b"])).toBe("2 theme JSON errors · /theme")
    expect(formatThemeLoadStatusHint([])).toBeUndefined()
  })

  test("reads a theme id from a /theme suggestion", () => {
    expect(themeIdFromSlashSuggestion("/theme ember")).toBe("ember")
    expect(themeIdFromSlashSuggestion("/theme AURORA")).toBe("aurora")
    expect(themeIdFromSlashSuggestion("/theme hornero-signal")).toBe("hornero-signal")
    expect(themeIdFromSlashSuggestion("/theme hornero-signal-day")).toBe("hornero-signal-day")
    expect(themeIdFromSlashSuggestion("/theme")).toBeUndefined()
    expect(themeIdFromSlashSuggestion("/theme neon")).toBeUndefined()
    expect(themeIdFromSlashSuggestion("/theme reload")).toBeUndefined()
    expect(themeIdFromSlashSuggestion("/theme open")).toBeUndefined()
    expect(themeIdFromSlashSuggestion("/themes ember")).toBeUndefined()
  })

  test("formats a preview status that names the saved theme", () => {
    expect(formatThemePreviewStatus("ember", "mint")).toBe(
      "▲ attention  ·  preview Ember  ·  Enter keeps · Esc restores Mint",
    )
    expect(formatThemePreviewStatus("mint", "mint")).toBe("● ok  ·  theme Mint  ·  saved")
  })

  test("parses custom theme JSON that extends a builtin", () => {
    clearCustomThemes()
    const parsed = parseThemeJson(
      JSON.stringify({
        id: "ocean",
        name: "Ocean",
        description: "Deep blue workspace",
        extends: "mint",
        brand: "#7dd3fc",
        shellBg: "#0a1628",
      }),
      "ocean.json",
    )
    expect(parsed.error).toBeUndefined()
    expect(parsed.theme?.id).toBe("ocean")
    expect(parsed.theme?.brand).toBe("#7dd3fc")
    expect(parsed.theme?.shellBg).toBe("#0a1628")
    expect(parsed.theme?.panelBg).toBe(themes.mint.panelBg)
  })

  test("rejects custom themes that replace builtins or use bad colors", () => {
    expect(parseThemeJson(JSON.stringify({ id: "mint", name: "Nope" }), "bad.json").error).toContain("builtin")
    expect(parseThemeJson(JSON.stringify({ id: "reload", name: "Nope" }), "bad.json").error).toContain("reserved")
    expect(parseThemeJson(JSON.stringify({ id: "open", name: "Nope" }), "bad.json").error).toContain("reserved")
    expect(parseThemeJson(JSON.stringify({ id: "neon", name: "Neon", brand: "mint" }), "bad.json").error).toContain("hex")
    expect(parseThemeJson("{", "bad.json").error).toContain("invalid JSON")
  })

  test("loads custom themes from user and project theme dirs", () => {
    clearCustomThemes()
    const home = "/tmp/veasel-custom-theme-home"
    const env = { XDG_CONFIG_HOME: `${home}/.config` }
    const userDir = themeThemesDir(env, home)
    const projectDir = "/tmp/veasel-project"
    const files = new Map<string, string>([
      [`${userDir}/ocean.json`, JSON.stringify({
        id: "ocean",
        name: "Ocean",
        extends: "mint",
        brand: "#7dd3fc",
      })],
      [`${projectDir}/.veasel/themes/forest.json`, JSON.stringify({
        id: "forest",
        name: "Forest",
        extends: "ember",
        brand: "#86efac",
      })],
      [`${projectDir}/.veasel/themes/broken.json`, "{not-json"],
    ])
    const result = loadCustomThemes({
      env,
      home,
      projectDir,
      readDir: (path) => {
        if (path === userDir) return ["ocean.json"]
        if (path === `${projectDir}/.veasel/themes`) return ["forest.json", "broken.json"]
        throw new Error(`missing ${path}`)
      },
      readFile: (path) => {
        const raw = files.get(path)
        if (raw === undefined) throw new Error(`missing ${path}`)
        return raw
      },
    })
    expect(result.loaded.map((theme) => theme.id).sort()).toEqual(["forest", "ocean"])
    expect(result.errors.some((error) => error.includes("broken.json"))).toBe(true)
    expect(result.scans).toEqual([
      { path: userDir, label: "user", present: true, files: ["ocean.json"] },
      {
        path: `${projectDir}/.veasel/themes`,
        label: "workspace",
        present: true,
        files: ["broken.json", "forest.json"],
      },
    ])
    expect(isThemeId("ocean")).toBe(true)
    expect(isThemeId("forest")).toBe(true)
    expect(resolveTheme("ocean").brand).toBe("#7dd3fc")
    expect(resolveTheme("forest").brand).toBe("#86efac")
    expect(themeIdFromSlashSuggestion("/theme ocean")).toBe("ocean")
    expect(formatThemeList("ocean", { errors: result.errors, scans: result.scans, home })).toContain("(custom)")
    expect(formatThemeList("ocean", { errors: result.errors, scans: result.scans, home })).toContain("Theme JSON errors")
    clearCustomThemes()
  })
})

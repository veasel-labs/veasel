/** @jsxImportSource @opentui/solid */
import { For, Show, createMemo } from "solid-js"
import stringWidth from "string-width"
import { type Theme } from "../../themes"
import { useTerminalDimensions } from "@opentui/solid"
import {
  VEASEL_PORTRAIT_ROWS,
  portraitRowCells,
} from "../../veasel-portrait"
import { useSolidTheme } from "../theme"
import { paletteShortcut } from "../commands"
import { activityToggleShortcut } from "../activity-group"
import { reviewShortcut } from "../reviews"
import { truncateCellText } from "../text-fit"

export type HomeSplashProps = {
  theme?: Theme
  directory?: string
  /** Available terminal cells for the project path. */
  directoryMaxWidth?: number
  /** Compact layout for narrow / short terminals. */
  compact?: boolean
}

/** Keep the path ending visible without letting it wrap through the splash. */
export function compactDirectory(path: string, maxWidth: number): string {
  const limit = Math.max(1, Math.floor(maxWidth))
  if (stringWidth(path) <= limit) return path
  if (limit === 1) return "…"

  const separator = path.includes("\\") && !path.includes("/") ? "\\" : "/"
  const parts = path.split(/[\\/]+/).filter(Boolean)
  const fileName = parts.at(-1) ?? path
  let suffix = fileName

  for (let index = parts.length - 2; index >= 0; index -= 1) {
    const candidate = `${parts[index]}${separator}${suffix}`
    if (stringWidth(`…${separator}${candidate}`) > limit) break
    suffix = candidate
  }

  const withParent = `…${separator}${suffix}`
  if (stringWidth(withParent) <= limit) return withParent

  let tail = ""
  for (const character of [...fileName].reverse()) {
    if (stringWidth(`…${character}${tail}`) > limit) break
    tail = `${character}${tail}`
  }
  return `…${tail}`
}

export function homeSplashCompact(width: number, height: number): boolean {
  return width < 76 || height < 36
}

/**
 * Empty-home composition: original pixel companion + Cozy Twilight Workshop card.
 */
export function HomeSplash(props: HomeSplashProps) {
  const colors = useSolidTheme()
  const dimensions = useTerminalDimensions()
  const theme = () => props.theme ?? colors
  const directory = () => props.directory ?? "~/your-project"
  const visibleDirectory = () => {
    const widthLimit = Math.min(props.directoryMaxWidth ?? 64, Math.max(16, dimensions().width - 4))
    return compactDirectory(directory(), widthLimit)
  }
  const compact = () =>
    props.compact ?? homeSplashCompact(dimensions().width, dimensions().height)
  const showCrestFlanks = () => dimensions().width >= 44
  const loadoutLine = () =>
    dimensions().width >= 54
      ? `/connect · /code · /tasks · /theme · ${paletteShortcut.label}`
      : `/connect · ${paletteShortcut.label} · /theme`
  const reviewLine = `${activityToggleShortcut.label} activity · ${reviewShortcut.label} reviews`
  const fullPortraitPairs = Array.from(
    { length: Math.ceil(VEASEL_PORTRAIT_ROWS.length / 2) },
    (_, index) => index,
  )
  const trimmedPortraitPairs = (() => {
    const hasPixels = (pair: number) => {
      const top = VEASEL_PORTRAIT_ROWS[pair * 2] ?? ""
      const bottom = VEASEL_PORTRAIT_ROWS[pair * 2 + 1] ?? ""
      return top.trim().length > 0 || bottom.trim().length > 0
    }
    const first = fullPortraitPairs.findIndex(hasPixels)
    if (first < 0) return fullPortraitPairs
    let last = fullPortraitPairs.length - 1
    while (last > first && !hasPixels(fullPortraitPairs[last]!)) last -= 1
    return fullPortraitPairs.slice(first, last + 1)
  })()
  const portraitPairs = createMemo(() => (compact() ? trimmedPortraitPairs : fullPortraitPairs))
  const compactMaxTextWidth = () => Math.max(16, dimensions().width - 2)

  return (
    <box
      width="100%"
      flexGrow={1}
      flexDirection="column"
      alignItems="center"
      justifyContent="flex-start"
      backgroundColor={colors.panelBg}
      gap={compact() ? 0 : 1}
      paddingTop={compact() ? 0 : 1}
      paddingBottom={compact() ? 0 : 1}
    >
      <box width="100%" flexDirection="column" alignItems="center" flexShrink={0}>
        <text wrapMode="none">
          <Show when={showCrestFlanks()}>
            <span style={{ fg: colors.hearthBorder }}>{"── "}</span>
            <span style={{ fg: colors.hearthAccent }}>{"✦ "}</span>
          </Show>
          <span style={{ fg: colors.brand }}><strong>◆</strong></span>
          <span style={{ fg: colors.headerTitle }}><strong> VEASEL</strong></span>
          <Show when={showCrestFlanks()}>
            <span style={{ fg: colors.hearthAccent }}>{" ✦"}</span>
            <span style={{ fg: colors.hearthBorder }}>{" ──"}</span>
          </Show>
        </text>
        <text fg={colors.headerMeta}>{visibleDirectory()}</text>
      </box>

      <box flexDirection="column" alignItems="center" flexShrink={0}>
        <For each={portraitPairs()}>
          {(pair) => (
            <text>
              <For
                each={portraitRowCells(
                  theme(),
                  VEASEL_PORTRAIT_ROWS[pair * 2] ?? "",
                  VEASEL_PORTRAIT_ROWS[pair * 2 + 1] ?? "",
                )}
              >
                {(cell) => <span style={{ fg: cell.color, bg: cell.background }}>{cell.glyph}</span>}
              </For>
            </text>
          )}
        </For>
      </box>

      <Show
        when={!compact()}
        fallback={
          <box flexDirection="column" alignItems="center" flexShrink={0}>
            <text fg={colors.body} wrapMode="none">
              {truncateCellText("/connect model · n new session", compactMaxTextWidth())}
            </text>
            <text fg={colors.hearthAccent} wrapMode="none">
              {truncateCellText(loadoutLine(), compactMaxTextWidth())}
            </text>
            <text fg={colors.muted} wrapMode="none">
              {truncateCellText(reviewLine, compactMaxTextWidth())}
            </text>
          </box>
        }
      >
        <box
          flexDirection="column"
          alignItems="center"
          flexShrink={0}
          paddingLeft={2}
          paddingRight={2}
          border
          borderStyle="rounded"
          borderColor={colors.hearthBorder}
          title=" ◈ TWILIGHT WORKSHOP "
          titleColor={colors.hearthAccent}
          backgroundColor={colors.shellBg}
        >
          <text fg={colors.body} wrapMode="none">
            <span style={{ fg: colors.brand }}><strong>› </strong></span>
            /connect to choose a model · n new session
          </text>
          <text wrapMode="none">
            <span style={{ fg: colors.hearthBorder }}>──────── </span>
            <span style={{ fg: colors.localStatus }}>✦ </span>
            <span style={{ fg: colors.hearthAccent }}>◆</span>
            <span style={{ fg: colors.localStatus }}> ✦</span>
            <span style={{ fg: colors.hearthBorder }}> ────────</span>
          </text>
          <text fg={colors.hearthAccent} wrapMode="none">{loadoutLine()}</text>
          <text fg={colors.muted} wrapMode="none">{reviewLine}</text>
        </box>
      </Show>
    </box>
  )
}

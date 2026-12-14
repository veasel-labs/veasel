/** @jsxImportSource @opentui/solid */
import { Show, createMemo } from "solid-js"
import { useTerminalDimensions } from "@opentui/solid"
import type { Theme } from "../../themes"
import { useSolidTheme } from "../theme"

/** Strictly cap right-hand header status so it never collides with left brand chrome. */
export function truncateHeaderStatus(text: string, columns: number, leftWidth: number): string {
  const singleLine = text.replace(/[\r\n]+/g, " ").trim()
  const max = Math.max(8, columns - leftWidth - 4)
  if (singleLine.length <= max) return singleLine
  return `${singleLine.slice(0, max - 1).trimEnd()}…`
}

/** Map leading status glyphs to semantic header colors. */
export function headerStatusColor(text: string, colors: Theme): string {
  const trimmed = text.trimStart()
  if (trimmed.startsWith("✖")) return colors.statusError
  if (trimmed.startsWith("▲")) return colors.statusWarn
  if (/^[◌◍○]/.test(trimmed)) return colors.localStatus
  if (trimmed.startsWith("✓")) return colors.statusOk
  return colors.localStatus
}

/** Render a compact 6-cell context usage bar: `━━━─── 34%`. */
export function formatContextMeter(ratio: number, width = 6): {
  filled: string
  empty: string
  percent: string
  text: string
} {
  const clamped = Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : 0
  const cells = Math.max(2, Math.round(width))
  const filledCount = Math.round(clamped * cells)
  const filled = "━".repeat(filledCount)
  const empty = "─".repeat(cells - filledCount)
  const percent = `${Math.round(clamped * 100)}%`
  return { filled, empty, percent, text: `${filled}${empty} ${percent}` }
}

/** Color the context meter by utilization tier. */
export function contextMeterColor(ratio: number, colors: Theme): string {
  if (ratio >= 0.85) return colors.statusError
  if (ratio >= 0.65) return colors.statusWarn
  return colors.localStatus
}

/** Extract a concise workspace/branch badge without repeating full paths. */
export function formatWorkspaceBadge(directory?: string, branch?: string, maxLen = 18): string {
  const cleanDir = directory?.trim().replace(/[\\/]+$/, "") ?? ""
  const folder = cleanDir ? (cleanDir.split(/[\\/]/).filter(Boolean).at(-1) ?? cleanDir) : ""
  const cleanBranch = branch?.trim() ?? ""
  const raw = folder && cleanBranch && cleanBranch !== folder ? `${folder}:${cleanBranch}` : (cleanBranch || folder)
  if (raw.length <= maxLen) return raw
  return `${raw.slice(0, maxLen - 1)}…`
}

/** Trim provider prefixes on long model strings so the header stays uncrowded. */
export function compactModelBadge(modelBadge?: string, maxLen = 22): string {
  const clean = modelBadge?.trim() ?? ""
  if (!clean) return ""
  const short = clean.length > maxLen && clean.includes("/")
    ? (clean.split("/").at(-1) ?? clean)
    : clean
  if (short.length <= maxLen) return short
  return `${short.slice(0, maxLen - 1)}…`
}

export type PrecisionHeaderProps = {
  /** Active workspace directory path (reduced to basename in the header). */
  directory?: string
  /** Optional git branch name when known. */
  branch?: string
  /** Optional active model or harness badge (shown on wide terminals). */
  modelBadge?: string
  /** Optional context window utilization in [0, 1]. Omitted unless real data exists. */
  contextRatio?: number
  /** Show `· inline` indicator when running in main-screen inline mode. */
  inlineMode?: boolean
  /** Right-hand live agent state text. */
  status: string
}

/**
 * Single-line instrument header:
 * `◆ VEASEL · workspace · model` on the left, `[━━━─── 34%]  ● status` on the right.
 */
export function PrecisionHeader(props: PrecisionHeaderProps) {
  const colors = useSolidTheme()
  const dimensions = useTerminalDimensions()
  const cols = () => dimensions().width

  const showInline = () => Boolean(props.inlineMode) && cols() >= 56
  const workspaceBadge = createMemo(() => formatWorkspaceBadge(props.directory, props.branch))
  const modelBadge = createMemo(() => compactModelBadge(props.modelBadge))
  const showWorkspace = () => Boolean(workspaceBadge()) && cols() >= 72
  const showModel = () => Boolean(modelBadge()) && cols() >= 104
  const showMeter = () => props.contextRatio !== undefined && cols() >= 76

  const meter = createMemo(() =>
    props.contextRatio !== undefined ? formatContextMeter(props.contextRatio) : undefined,
  )

  const leftWidth = createMemo(() => {
    // "◆ VEASEL" = 8 cells
    let width = 8
    if (showWorkspace()) width += 3 + workspaceBadge().length
    if (showModel()) width += 3 + modelBadge().length
    if (showInline()) width += 9
    if (showMeter() && meter()) width += 2 + meter()!.text.length
    return width
  })

  const statusText = createMemo(() => {
    const raw = /^[●▲✖◌◍○✓]/.test(props.status) ? props.status : `● ${props.status}`
    return truncateHeaderStatus(raw, cols(), leftWidth())
  })

  return (
    <box
      width="100%"
      height={1}
      flexShrink={0}
      flexDirection="row"
      justifyContent="space-between"
      alignItems="center"
      gap={2}
      backgroundColor={colors.headerBg}
      paddingLeft={1}
      paddingRight={1}
    >
      <text flexShrink={0} wrapMode="none">
        <span style={{ fg: colors.brand }}><strong>◆</strong></span>
        <span style={{ fg: colors.headerTitle }}><strong> VEASEL</strong></span>
        <Show when={showWorkspace()}>
          <span style={{ fg: colors.muted }}> · </span>
          <span style={{ fg: colors.headerMeta }}>{workspaceBadge()}</span>
        </Show>
        <Show when={showModel()}>
          <span style={{ fg: colors.muted }}> · </span>
          <span style={{ fg: colors.localStatus }}>{modelBadge()}</span>
        </Show>
        <Show when={showInline()}>
          <span style={{ fg: colors.muted }}> · inline</span>
        </Show>
      </text>

      <box flexDirection="row" alignItems="center" gap={2} flexShrink={1} overflow="hidden">
        <Show when={showMeter() && meter()}>
          {(current) => (
            <text flexShrink={0} wrapMode="none">
              <span style={{ fg: contextMeterColor(props.contextRatio ?? 0, colors) }}>
                {current().filled}
              </span>
              <span style={{ fg: colors.muted }}>{current().empty}</span>
              <span style={{ fg: colors.headerMeta }}>{` ${current().percent}`}</span>
            </text>
          )}
        </Show>
        <box flexShrink={1} overflow="hidden">
          <text fg={headerStatusColor(statusText(), colors)} wrapMode="none">
            {statusText()}
          </text>
        </box>
      </box>
    </box>
  )
}

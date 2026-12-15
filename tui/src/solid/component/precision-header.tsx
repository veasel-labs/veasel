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

export type HeroRoleTone = "brand" | "hearthAccent" | "localStatus" | "statusWarn"

export type HeroRoleBadge = {
  glyph: string
  label: string
  text: string
  tone: HeroRoleTone
}

/** Resolve a role or agent identifier into a crisp Obsidian & Hearth archetype badge. */
export function resolveHeroRoleBadge(role?: string): HeroRoleBadge {
  const clean = role?.trim() ?? ""
  const normalized = clean.toLowerCase()
  if (!normalized || normalized === "veasel" || normalized === "assistant") {
    return { glyph: "◆", label: "Veasel", text: "◆ Veasel", tone: "localStatus" }
  }
  if (normalized.includes("architect") || normalized === "plan" || normalized.includes("planner")) {
    return { glyph: "◈", label: "Architect", text: "◈ Architect", tone: "hearthAccent" }
  }
  if (
    normalized.includes("implement")
    || normalized.includes("coder")
    || normalized.includes("builder")
    || normalized === "auto-edit"
    || normalized === "sandbox-auto"
  ) {
    return { glyph: "⚒", label: "Implementer", text: "⚒ Implementer", tone: "brand" }
  }
  if (normalized.includes("review") || normalized.includes("explorer")) {
    return { glyph: "◉", label: "Reviewer", text: "◉ Reviewer", tone: "localStatus" }
  }
  if (normalized.includes("security") || normalized.includes("audit") || normalized.includes("guard")) {
    return { glyph: "⛨", label: "Security", text: "⛨ Security", tone: "statusWarn" }
  }
  return { glyph: "◆", label: clean, text: `◆ ${clean}`, tone: "hearthAccent" }
}

/** Return the archetype glyph for a role/agent label without rewriting the label text. */
export function heroRoleGlyph(role?: string): string {
  return resolveHeroRoleBadge(role).glyph
}

/** Map a resolved hero role badge to a WCAG-AA theme color token. */
export function heroRoleColor(badge: HeroRoleBadge, colors: Theme): string {
  return colors[badge.tone]
}

/** Render a stepped 6-cell Context / Mana gauge (`█▓▒░`) with clear numeric `%`. */
export function formatContextMeter(ratio: number, width = 6): {
  filled: string
  empty: string
  percent: string
  text: string
} {
  const clamped = Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : 0
  const cells = Math.max(2, Math.round(width))
  const total = clamped * cells
  const fullCount = Math.floor(total)
  const remainder = total - fullCount
  let partial = ""
  if (fullCount < cells) {
    if (remainder >= 0.65) partial = "▓"
    else if (remainder >= 0.25) partial = "▒"
  }
  const filled = `${"█".repeat(Math.min(cells, fullCount))}${partial}`
  const emptyCount = Math.max(0, cells - Math.min(cells, fullCount) - (partial ? 1 : 0))
  const empty = "░".repeat(emptyCount)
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
  /** Optional active agent archetype role (e.g. architect, implementer, reviewer, security). */
  agentRole?: string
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
  const roleBadge = createMemo(() =>
    props.agentRole?.trim() ? resolveHeroRoleBadge(props.agentRole) : undefined,
  )
  const showWorkspace = () => Boolean(workspaceBadge()) && cols() >= 72
  const showRole = () => Boolean(roleBadge()) && cols() >= 88
  const showModel = () => Boolean(modelBadge()) && cols() >= 104
  const showMeter = () => props.contextRatio !== undefined && cols() >= 76

  const meter = createMemo(() =>
    props.contextRatio !== undefined ? formatContextMeter(props.contextRatio) : undefined,
  )

  const leftWidth = createMemo(() => {
    // "◆ VEASEL" = 8 cells
    let width = 8
    if (showWorkspace()) width += 3 + workspaceBadge().length
    if (showRole() && roleBadge()) width += 3 + roleBadge()!.text.length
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
        <Show when={showRole() && roleBadge()}>
          {(badge) => (
            <>
              <span style={{ fg: colors.muted }}> · </span>
              <span style={{ fg: heroRoleColor(badge(), colors) }}>
                <strong>{badge().text}</strong>
              </span>
            </>
          )}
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

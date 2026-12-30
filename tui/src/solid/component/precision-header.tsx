/** @jsxImportSource @opentui/solid */
import { Show, createMemo } from "solid-js"
import { useTerminalDimensions } from "@opentui/solid"
import stringWidth from "string-width"
import type { Theme } from "../../themes"
import { useSolidTheme } from "../theme"
import { truncateCellText } from "../text-fit"

/** Strictly cap right-hand header status so it never collides with left brand chrome. */
export function truncateHeaderStatus(text: string, columns: number, leftWidth: number): string {
  const max = Math.max(8, columns - leftWidth - 4)
  return truncateCellText(text, max)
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
  const capped = truncateCellText(clean, 18)
  return { glyph: "◆", label: capped, text: `◆ ${capped}`, tone: "hearthAccent" }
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
  /** Optional active reasoning effort badge (e.g. `effort: high`). */
  effortBadge?: string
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

  const workspaceBadge = createMemo(() => formatWorkspaceBadge(props.directory, props.branch))
  const modelBadge = createMemo(() => compactModelBadge(props.modelBadge))
  const effortBadge = createMemo(() => {
    const clean = props.effortBadge?.trim() ?? ""
    return clean ? truncateCellText(clean, 16) : ""
  })
  const roleBadge = createMemo(() =>
    props.agentRole?.trim() ? resolveHeroRoleBadge(props.agentRole) : undefined,
  )
  const meter = createMemo(() =>
    props.contextRatio !== undefined ? formatContextMeter(props.contextRatio) : undefined,
  )

  // Budget-aware progressive disclosure: keep at least `minStatusWidth` cells
  // free for live status / errors so the left wordmark and badges never collide.
  const headerPlan = createMemo(() => {
    const totalCols = cols()
    const minStatusWidth = totalCols >= 72 ? 20 : 12
    const brandWidth = 8 // "◆ VEASEL"
    const paddingAndGap = 4 // paddingLeft(1) + paddingRight(1) + gap(2)
    let used = brandWidth

    const canFit = (extra: number) => totalCols - (used + extra) - paddingAndGap >= minStatusWidth

    const showMeter = Boolean(meter()) && totalCols >= 76 && canFit(2 + stringWidth(meter()!.text))
    if (showMeter && meter()) used += 2 + stringWidth(meter()!.text)

    const showWorkspace =
      Boolean(workspaceBadge()) && totalCols >= 72 && canFit(3 + stringWidth(workspaceBadge()))
    if (showWorkspace) used += 3 + stringWidth(workspaceBadge())

    const showRole =
      Boolean(roleBadge()) && totalCols >= 88 && canFit(3 + stringWidth(roleBadge()!.text))
    if (showRole && roleBadge()) used += 3 + stringWidth(roleBadge()!.text)

    const showModel =
      Boolean(modelBadge()) && totalCols >= 104 && canFit(3 + stringWidth(modelBadge()))
    if (showModel) used += 3 + stringWidth(modelBadge())

    const showEffort =
      Boolean(effortBadge()) && totalCols >= 80 && canFit(3 + stringWidth(effortBadge()))
    if (showEffort) used += 3 + stringWidth(effortBadge())

    const showInline = Boolean(props.inlineMode) && totalCols >= 56 && canFit(9)
    if (showInline) used += 9

    return {
      showWorkspace,
      showRole,
      showModel,
      showEffort,
      showInline,
      showMeter,
      leftWidth: used,
    }
  })

  const showWorkspace = () => headerPlan().showWorkspace
  const showRole = () => headerPlan().showRole
  const showModel = () => headerPlan().showModel
  const showEffort = () => headerPlan().showEffort
  const showInline = () => headerPlan().showInline
  const showMeter = () => headerPlan().showMeter

  const statusText = createMemo(() => {
    const raw = /^[●▲✖◌◍○✓]/.test(props.status) ? props.status : `● ${props.status}`
    return truncateHeaderStatus(raw, cols(), headerPlan().leftWidth)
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
        <Show when={showEffort()}>
          <span style={{ fg: colors.muted }}> · </span>
          <span style={{ fg: colors.hearthAccent }}>{effortBadge()}</span>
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

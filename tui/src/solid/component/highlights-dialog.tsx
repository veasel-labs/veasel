/** @jsxImportSource @opentui/solid */
import { For, Show } from "solid-js"
import { useKeyboard, useTerminalDimensions } from "@opentui/solid"
import type { KeyEvent, ScrollBoxRenderable } from "@opentui/core"
import { DialogHeader, DialogLayout, useDialog } from "../ui/dialog"
import { dialogGeometry, wrappedLineCount } from "../ui/dialog-layout"
import { scrollBoxMovement } from "../ui/list-navigation"
import { themedScrollbarOptions, useSolidTheme } from "../theme"

export type HighlightEntry = {
  title: string
  body: string
}

/**
 * Like the provider and status dialogs, the fixed chrome plus wrapped
 * entry bodies exceed the content height at 24 rows, so treat 24 rows
 * as compact too: the per-entry bottom margin collapses.
 */
export function highlightsDialogCompact(columns: number, rows: number): boolean {
  return dialogGeometry(columns, rows, 72).compact || rows <= 24
}

/** Lines `text` occupies when word-wrapped at `width` columns. */
export const highlightWrappedLines = wrappedLineCount

/**
 * Entries that fit the initial viewport at this terminal size, charged by
 * wrapped height (title + body + bottom margin) against the shared dialog
 * content height at the large dialog's content width, less DialogLayout
 * chrome (header, footer, two gaps, bottom padding = 5).
 */
export function highlightsVisibleCount(
  entries: HighlightEntry[],
  columns: number,
  rows: number,
): number {
  const geometry = dialogGeometry(columns, rows, 72)
  const contentWidth = Math.max(1, geometry.width - 2 - geometry.paddingX * 2)
  const margin = highlightsDialogCompact(columns, rows) ? 0 : 1
  const costs = entries.map(
    (entry) =>
      highlightWrappedLines(entry.title, contentWidth) +
      highlightWrappedLines(entry.body, contentWidth) +
      margin,
  )
  const fit = (budget: number) => {
    let used = 0
    let count = 0
    for (const cost of costs) {
      if (used + cost > budget) break
      used += cost
      count += 1
    }
    return count
  }
  const budget = geometry.contentHeight - 5
  const all = fit(budget)
  if (all >= entries.length) return entries.length
  return fit(budget - 1)
}

export function demoHighlights(): HighlightEntry[] {
  return [
    {
      title: "Solid dialog host",
      body: "DialogSelect, Confirm, Prompt, and product dialogs share mint chrome.",
    },
    {
      title: "Open recent sessions & worktrees",
      body: "Ctrl+O opens sessions and live git worktrees (GET workspace/git/worktrees).",
    },
    {
      title: "Reviews stay first-class",
      body: "Multi-select file, shell, and MCP reviews with sandbox honesty.",
    },
  ]
}

export function HighlightsDialog(props: { entries: HighlightEntry[] }) {
  const colors = useSolidTheme()
  const dialog = useDialog()
  const dimensions = useTerminalDimensions()
  let scroll: ScrollBoxRenderable | undefined

  const compact = () => highlightsDialogCompact(dimensions().width, dimensions().height)
  const hiddenCount = () =>
    Math.max(0, props.entries.length - highlightsVisibleCount(props.entries, dimensions().width, dimensions().height))
  const scrollHeight = () => {
    const budget = Math.max(1, dialogGeometry(dimensions().width, dimensions().height, 72).contentHeight - 6)
    return Math.max(1, budget - (hiddenCount() > 0 ? 1 : 0))
  }

  useKeyboard((key: KeyEvent) => {
    if (scrollBoxMovement(key, scroll, Math.max(1, scrollHeight() - 1))) return
    if (key.name === "return" || key.name === "kpenter") {
      key.preventDefault()
      dialog.clear()
    }
  })

  return (
    <DialogLayout
      header={<DialogHeader title="What's new" hint="↑/↓ · PgUp/Dn · Enter · Esc" />}
      footer={<text fg={colors.muted}>Tip LiveApp highlights · Enter closes</text>}
    >
      <box width="100%" flexDirection="column">
        <scrollbox
          ref={(next: ScrollBoxRenderable) => {
            scroll = next
          }}
          width="100%"
          maxHeight={scrollHeight()}
          stickyScroll={false}
          verticalScrollbarOptions={themedScrollbarOptions(colors, "panel")}
        >
          <box width="100%" flexDirection="column">
            <For each={props.entries}>
              {(entry) => (
                <box flexDirection="column" flexShrink={0} marginBottom={compact() ? 0 : 1}>
                  <text fg={colors.headerTitle} flexShrink={0}>
                    {entry.title}
                  </text>
                  <text fg={colors.muted} wrapMode="word" flexShrink={0}>
                    {entry.body}
                  </text>
                </box>
              )}
            </For>
          </box>
        </scrollbox>
        <Show when={hiddenCount() > 0}>
          <text fg={colors.muted} wrapMode="none" flexShrink={0}>
            +{hiddenCount()} more · ↑/↓ or PgUp/PgDn to scroll
          </text>
        </Show>
      </box>
    </DialogLayout>
  )
}

export function openHighlightsDialog(
  dialog: ReturnType<typeof useDialog>,
  entries: HighlightEntry[] = demoHighlights(),
) {
  dialog.replace(() => <HighlightsDialog entries={entries} />, { size: "large" })
}

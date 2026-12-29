/** @jsxImportSource @opentui/solid */
import { dialogGeometry } from "../ui/dialog-layout"
import { For, Show, createEffect, createMemo, createSignal, onMount } from "solid-js"
import { useKeyboard, useTerminalDimensions } from "@opentui/solid"
import type { InputRenderable, KeyEvent } from "@opentui/core"
import {
  filterPaletteCommands,
  paletteShortcut,
  type PaletteCommand,
} from "../commands"
import { DialogHeader, useDialog, useDialogContentWidth } from "../ui/dialog"
import { visibleCategoryTabs } from "../ui/dialog-select-filter"
import { listMatchStatus, listMovement, moveListIndex } from "../ui/list-navigation"
import { truncateCellText } from "../text-fit"
import { useSolidTheme } from "../theme"

export type CommandPaletteProps = {
  commands: PaletteCommand[]
  /** Max visible rows in the result list. */
  maxVisible?: number
}

const visibleDefault = 8

export function CommandPalette(props: CommandPaletteProps) {
  const colors = useSolidTheme()
  const dialog = useDialog()
  const dimensions = useTerminalDimensions()
  const contentWidth = useDialogContentWidth()
  const compact = () => dialogGeometry(dimensions().width, dimensions().height, 72).compact
  const [query, setQuery] = createSignal("")
  const [selected, setSelected] = createSignal(0)
  const [groupIndex, setGroupIndex] = createSignal(0)
  let filterInput: InputRenderable | undefined

  const groups = createMemo(() => {
    const seen = new Set<string>()
    const result: string[] = []
    for (const command of props.commands) {
      const group = command.group?.trim()
      if (!group || seen.has(group)) continue
      seen.add(group)
      result.push(group)
    }
    return result
  })
  const hasGroupTabs = () => groups().length >= 2
  const activeGroup = () => {
    const idx = groupIndex()
    if (idx <= 0 || idx > groups().length) return undefined
    return groups()[idx - 1]
  }

  createEffect(() => {
    if (groupIndex() > groups().length) setGroupIndex(0)
  })

  const tabStrip = createMemo(() =>
    hasGroupTabs()
      ? visibleCategoryTabs(groups(), groupIndex(), contentWidth())
      : { tabs: [], hasLeft: false, hasRight: false },
  )

  const scopedCommands = createMemo(() => {
    const group = activeGroup()
    return group ? props.commands.filter((command) => command.group === group) : props.commands
  })

  const filtered = createMemo(() => filterPaletteCommands(scopedCommands(), query()))
  const visible = () => {
    const geometry = dialogGeometry(dimensions().width, dimensions().height, 72)
    const tabCost = hasGroupTabs() ? (compact() ? 1 : 2) : 0
    const available = Math.max(1, geometry.contentHeight - 7 - tabCost)
    return Math.max(1, Math.min(Math.max(1, props.maxVisible ?? visibleDefault), available))
  }

  const windowed = createMemo(() => {
    const items = filtered()
    if (items.length === 0) return [] as PaletteCommand[]
    const index = Math.min(Math.max(0, selected()), items.length - 1)
    const size = visible()
    const start = Math.max(0, Math.min(index - Math.floor(size / 2), items.length - size))
    return items.slice(start, start + size)
  })

  const selectGroupTab = (nextIndex: number) => {
    const total = groups().length + 1
    const normalized = ((nextIndex % total) + total) % total
    setGroupIndex(normalized)
    setSelected(0)
  }

  const runSelected = () => {
    const items = filtered()
    const command = items[Math.min(Math.max(0, selected()), Math.max(0, items.length - 1))]
    if (!command) return
    dialog.clear()
    command.run()
  }

  const footerStatus = () => {
    const parts = [listMatchStatus(selected(), filtered().length, visible()), "PgUp/PgDn"]
    if (query().length > 0) parts.push("Ctrl+L")
    return truncateCellText(parts.join(" · "), contentWidth())
  }

  onMount(() => {
    queueMicrotask(() => filterInput?.focus())
  })

  useKeyboard((key: KeyEvent) => {
    if (hasGroupTabs() && key.name === "tab" && !key.ctrl && !key.meta) {
      key.preventDefault()
      selectGroupTab(groupIndex() + (key.shift ? -1 : 1))
      return
    }
    // Arrows / page / home / end only: j/k must type into the filter input.
    const movement = listMovement(key)
    if (movement) {
      key.preventDefault()
      setSelected((current) => moveListIndex(current, filtered().length, movement, visible()))
      return
    }
    if (key.ctrl && !key.meta && key.name === "l") {
      key.preventDefault()
      filterInput?.setText("")
      if (query()) {
        setQuery("")
        setSelected(0)
      }
      return
    }
    if (key.name === "return" || key.name === "kpenter") {
      key.preventDefault()
      runSelected()
      return
    }
    // Keep Ctrl+P as a toggle while the palette is open.
    if (key.ctrl && key.name === paletteShortcut.name) {
      key.preventDefault()
      dialog.clear()
    }
  })

  return (
    <box width="100%" flexDirection="column" gap={compact() ? 0 : 1}>
      <DialogHeader
        title="Commands"
        hint={hasGroupTabs() ? `Tab · ${paletteShortcut.label} · Esc` : `${paletteShortcut.label} · Esc`}
      />
      <Show when={hasGroupTabs()}>
        <box width="100%" flexDirection="row" overflow="hidden" flexShrink={0}>
          <Show when={tabStrip().hasLeft}>
            <text fg={colors.muted} flexShrink={0} wrapMode="none">‹ </text>
          </Show>
          <For each={tabStrip().tabs}>
            {(tab, idx) => (
              <>
                <Show when={idx() > 0}>
                  <text fg={colors.muted} flexShrink={0} wrapMode="none"> | </text>
                </Show>
                <box
                  flexShrink={0}
                  backgroundColor={tab.active ? colors.inputFocusBg : undefined}
                  onMouseUp={() => selectGroupTab(tab.index)}
                >
                  <text fg={tab.active ? colors.brand : colors.muted} wrapMode="none">
                    {tab.active ? <strong>{tab.label}</strong> : tab.label}
                  </text>
                </box>
              </>
            )}
          </For>
          <Show when={tabStrip().hasRight}>
            <text fg={colors.muted} flexShrink={0} wrapMode="none"> ›</text>
          </Show>
        </box>
      </Show>
      <input
        ref={(next: InputRenderable) => {
          filterInput = next
        }}
        width="100%"
        focused={true}
        placeholder="Filter commands…"
        placeholderColor={colors.muted}
        textColor={colors.inputText}
        focusedTextColor={colors.inputText}
        backgroundColor={colors.inputBg}
        focusedBackgroundColor={colors.inputFocusBg}
        cursorColor={colors.cursor}
        onInput={(value: string) => {
          setQuery(value)
          setSelected(0)
        }}
      />
      <Show
        when={filtered().length > 0}
        fallback={<text fg={colors.muted}>No matching commands</text>}
      >
        <box width="100%" flexDirection="column">
          <For each={windowed()}>
            {(command) => {
              const items = filtered()
              const index = () => items.indexOf(command)
              const active = () => index() === selected()
              return (
                <box
                  width="100%"
                  flexDirection="row"
                  backgroundColor={active() ? colors.inputFocusBg : colors.panelBg}
                  paddingLeft={1}
                  paddingRight={1}
                  overflow="hidden"
                  onMouseUp={() => {
                    dialog.clear()
                    command.run()
                  }}
                >
                  <text fg={active() ? colors.brand : colors.body} flexGrow={1} flexShrink={1} wrapMode="none">
                    {active() ? "▸ " : "  "}
                    {command.title}
                  </text>
                  <Show when={!compact()}>
                    <text fg={colors.muted} flexShrink={0} wrapMode="none">
                      {"  "}
                      {command.group}
                      {command.shortcut ? ` · ${command.shortcut}` : ""}
                    </text>
                  </Show>
                </box>
              )
            }}
          </For>
        </box>
        <text fg={colors.muted} wrapMode="none">
          {footerStatus()}
        </text>
      </Show>
    </box>
  )
}

/** Open the command palette on the dialog stack. */
export function openCommandPalette(dialog: ReturnType<typeof useDialog>, commands: PaletteCommand[]) {
  dialog.replace(() => <CommandPalette commands={commands} />, { size: "large" })
}

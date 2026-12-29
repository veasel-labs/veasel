/** @jsxImportSource @opentui/solid */
import { For, Show, createMemo, createSignal, onMount } from "solid-js"
import { useKeyboard, useTerminalDimensions } from "@opentui/solid"
import type { InputRenderable, KeyEvent } from "@opentui/core"
import type { ApiLibraryEntry } from "../../api-client"
import {
  filterLibraryEntries,
  formatLibraryEntryLines,
} from "../../library-catalog"
import { useSolidTheme } from "../theme"
import { DialogHeader, useDialog, useDialogContentWidth, type DialogHost } from "../ui/dialog"
import { dialogGeometry, wrappedLineCount } from "../ui/dialog-layout"
import { truncateCellText } from "../text-fit"
import { listMovement, listPageStatus, moveListIndex } from "../ui/list-navigation"

export type LibraryDialogProps = {
  catalogName: string
  entries: ApiLibraryEntry[]
  initialQuery?: string
  initialEntryId?: string
  onSelect?: (entry: ApiLibraryEntry, query: string) => void
  onCancel?: () => void
}

export function LibraryDialog(props: LibraryDialogProps) {
  const colors = useSolidTheme()
  const dialog = useDialog()
  const dimensions = useTerminalDimensions()
  const geometry = () => dialogGeometry(dimensions().width, dimensions().height, 72)
  const compact = () => geometry().compact
  const contentWidth = useDialogContentWidth()
  const rowWidth = () => Math.max(8, contentWidth() - 4)
  const [query, setQuery] = createSignal(props.initialQuery ?? "")
  const [selected, setSelected] = createSignal(0)
  let filterInput: InputRenderable | undefined

  const filtered = createMemo(() => filterLibraryEntries(props.entries, query()))
  const showCommands = () => !compact() && geometry().contentHeight >= 17
  const showPermissions = () => geometry().contentHeight >= 8

  const entryRowCost = (entry: ApiLibraryEntry, isActive: boolean): number => {
    const lines = formatLibraryEntryLines(entry)
    const wrapWidth = rowWidth()
    const statusLines = wrappedLineCount(lines.status, wrapWidth)
    const showPerms = showPermissions() && (!compact() || isActive)
    const permLines = showPerms ? wrappedLineCount(lines.permissions, wrapWidth) : 0
    return 1 + statusLines + permLines
  }

  const window = createMemo(() => {
    const items = filtered()
    if (items.length === 0) return { start: 0, end: 0 }
    const index = Math.min(Math.max(0, selected()), items.length - 1)
    // Header (with margin), filter, position, and gaps around sections.
    const chrome = compact() ? 4 : 7 + (showCommands() ? 2 : 0)
    const budget = Math.max(1, geometry().contentHeight - chrome)
    let start = index
    let end = Math.min(index + 1, items.length)
    let used = entryRowCost(items[index]!, true)

    while (used < budget) {
      const left = items[start - 1]
      const right = items[end]
      const leftCost = left ? entryRowCost(left, false) : Infinity
      const rightCost = right ? entryRowCost(right, false) : Infinity
      const fitsLeft = Boolean(left) && used + leftCost <= budget
      const fitsRight = Boolean(right) && used + rightCost <= budget
      if (fitsLeft && (!fitsRight || index - start <= end - index - 1)) {
        start -= 1
        used += leftCost
      } else if (fitsRight) {
        end += 1
        used += rightCost
      } else {
        break
      }
    }

    return { start, end }
  })

  const visibleEntries = createMemo(() => {
    const { start, end } = window()
    return filtered().slice(start, end)
  })
  const pageSize = () => Math.max(1, window().end - window().start)

  const submit = (entry = filtered()[selected()]) => {
    if (entry) props.onSelect?.(entry, query())
  }

  const updateQuery = (value: string) => {
    setQuery(value)
    setSelected(0)
  }

  onMount(() => {
    const index = filtered().findIndex((entry) => entry.id === props.initialEntryId)
    if (index >= 0) setSelected(index)
    queueMicrotask(() => filterInput?.focus())
  })

  useKeyboard((key: KeyEvent) => {
    const movement = listMovement(key)
    if (movement) {
      key.preventDefault()
      setSelected((current) => moveListIndex(current, filtered().length, movement, pageSize()))
      return
    }
    if (key.ctrl && key.name === "l" && !key.meta) {
      key.preventDefault()
      filterInput?.setText("")
      updateQuery("")
      return
    }
    if (key.name === "return" || key.name === "kpenter") {
      key.preventDefault()
      submit()
      return
    }
    if (key.name === "escape" && props.onCancel) {
      key.preventDefault()
      dialog.pop()
      props.onCancel()
    }
  })

  const title = () => {
    const total = props.entries.length
    const shown = filtered().length
    const base = props.catalogName.trim() ? `Library · ${props.catalogName}` : "Plugin Library"
    return query().trim() ? `${base} (${shown}/${total})` : `${base} (${total})`
  }

  return (
    <box width="100%" flexDirection="column" gap={compact() ? 0 : 1}>
      <DialogHeader title={title()} hint="↑/↓ · PgUp/PgDn · Enter · Esc" />
      <input
        ref={(next: InputRenderable) => {
          filterInput = next
        }}
        width="100%"
        focused={true}
        value={query()}
        placeholder="Filter library plugins (id, trust, provenance, permissions)…"
        placeholderColor={colors.muted}
        textColor={colors.inputText}
        focusedTextColor={colors.inputText}
        backgroundColor={colors.inputBg}
        focusedBackgroundColor={colors.inputFocusBg}
        cursorColor={colors.cursor}
        onInput={updateQuery}
      />
      <Show
        when={filtered().length > 0}
        fallback={
          <text fg={colors.muted}>
            {query().trim()
              ? `No library plugins match “${query().trim()}”.`
              : "No plugin entries found in the Library catalog."}
          </text>
        }
      >
        <box width="100%" flexDirection="column">
          <For each={visibleEntries()}>
            {(entry, localIndex) => {
              const absoluteIndex = () => window().start + localIndex()
              const active = () => absoluteIndex() === selected()
              const lines = formatLibraryEntryLines(entry)
              const statusColor = () => {
                if (!entry.review_provenance_valid || !entry.installable) return colors.statusWarn
                if (entry.installed) return colors.statusOk
                return colors.muted
              }
              return (
                <box
                  width="100%"
                  flexDirection="column"
                  backgroundColor={active() ? colors.inputFocusBg : colors.panelBg}
                  paddingLeft={1}
                  paddingRight={1}
                  onMouseUp={() => {
                    setSelected(absoluteIndex())
                    submit(entry)
                  }}
                >
                  <text fg={active() ? colors.brand : colors.body} wrapMode="none">
                    {active() ? "▸ " : "  "}
                    {truncateCellText(lines.header, rowWidth())}
                  </text>
                  <text fg={statusColor()} wrapMode="word">
                    {"  "}{lines.status}
                  </text>
                  <Show when={showPermissions() && (!compact() || active())}>
                    <text fg={colors.muted} wrapMode="word">
                      {"  "}{lines.permissions}
                    </text>
                  </Show>
                </box>
              )
            }}
          </For>
        </box>
        <text fg={colors.muted} wrapMode="none">
          {selected() + 1}/{filtered().length} · {listPageStatus(selected(), filtered().length, pageSize())} · PgUp/PgDn · Enter
        </text>
      </Show>
      <Show when={showCommands()}>
        <text fg={colors.muted} wrapMode="none">
          /library install &lt;id&gt; · /library remove &lt;id&gt;
        </text>
      </Show>
    </box>
  )
}

export function openLibraryDialog(
  dialog: DialogHost,
  props: LibraryDialogProps,
) {
  dialog.replace(() => <LibraryDialog {...props} />, {
    size: "large",
  })
}

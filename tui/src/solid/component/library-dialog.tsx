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
import { dialogGeometry } from "../ui/dialog-layout"
import { truncateCellText } from "../text-fit"
import { listMovement, listWindowStart, moveListIndex } from "../ui/list-navigation"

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
  const rowWidth = () => contentWidth() - 4
  const [query, setQuery] = createSignal(props.initialQuery ?? "")
  const [selected, setSelected] = createSignal(0)
  let filterInput: InputRenderable | undefined

  const filtered = createMemo(() => filterLibraryEntries(props.entries, query()))
  const showCommands = () => !compact() && geometry().contentHeight >= 17
  const showPermissions = () => geometry().contentHeight >= 8
  const pageSize = () => {
    // Header (with margin), filter and position take four rows before gaps.
    const chrome = compact() ? 4 + Number(showPermissions()) : 7 + (showCommands() ? 2 : 0)
    const rowHeight = compact() ? 2 : 3
    return Math.max(1, Math.floor((geometry().contentHeight - chrome) / rowHeight))
  }
  const windowStart = () => listWindowStart(selected(), filtered().length, pageSize())
  const visibleEntries = createMemo(() =>
    filtered().slice(windowStart(), windowStart() + pageSize()),
  )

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
              const absoluteIndex = () => windowStart() + localIndex()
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
          {selected() + 1}/{filtered().length} · PgUp/PgDn · Enter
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

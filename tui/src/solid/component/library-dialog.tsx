/** @jsxImportSource @opentui/solid */
import { For, Show, createMemo, createSignal, onMount } from "solid-js"
import { useKeyboard, useTerminalDimensions } from "@opentui/solid"
import type { InputRenderable, KeyEvent } from "@opentui/core"
import type { ApiLibraryEntry } from "../../api-client"
import {
  filterLibraryEntries,
  formatLibraryEntryLines,
  libraryVisibleRange,
} from "../../library-catalog"
import { useSolidTheme } from "../theme"
import { DialogHeader, useDialog, type DialogHost } from "../ui/dialog"
import { dialogGeometry } from "../ui/dialog-layout"

export type LibraryDialogProps = {
  catalogName: string
  entries: ApiLibraryEntry[]
  initialQuery?: string
  onSelect?: (entry: ApiLibraryEntry) => void
  onCancel?: () => void
}

export function LibraryDialog(props: LibraryDialogProps) {
  const colors = useSolidTheme()
  const dialog = useDialog()
  const dimensions = useTerminalDimensions()
  const geometry = () => dialogGeometry(dimensions().width, dimensions().height, 72)
  const compact = () => geometry().compact
  const contentWidth = () => Math.max(1, geometry().width - 2 - geometry().paddingX * 2)
  const [query, setQuery] = createSignal(props.initialQuery ?? "")
  const [selected, setSelected] = createSignal(0)
  let filterInput: InputRenderable | undefined

  const filtered = createMemo(() => filterLibraryEntries(props.entries, query()))

  const listBudget = () => {
    const chrome = compact() ? 5 : 7
    return Math.max(3, geometry().contentHeight - chrome)
  }

  const visibleRange = createMemo(() =>
    libraryVisibleRange(filtered(), selected(), contentWidth(), listBudget()),
  )

  const visibleEntries = createMemo(() => {
    const range = visibleRange()
    return filtered().slice(range.start, range.end)
  })

  const move = (delta: number) => {
    const count = filtered().length
    if (count === 0) return
    setSelected((current) => (((current + delta) % count) + count) % count)
  }

  const submit = () => {
    const entry = filtered()[selected()]
    if (!entry) return
    props.onSelect?.(entry)
  }

  onMount(() => {
    queueMicrotask(() => filterInput?.focus())
  })

  useKeyboard((key: KeyEvent) => {
    if (key.name === "up") {
      key.preventDefault()
      move(-1)
      return
    }
    if (key.name === "down") {
      key.preventDefault()
      move(1)
      return
    }
    if (key.name === "pageup") {
      key.preventDefault()
      setSelected((current) => Math.max(0, current - 3))
      return
    }
    if (key.name === "pagedown") {
      key.preventDefault()
      setSelected((current) => Math.min(Math.max(0, filtered().length - 1), current + 3))
      return
    }
    if (key.name === "home") {
      key.preventDefault()
      setSelected(0)
      return
    }
    if (key.name === "end") {
      key.preventDefault()
      setSelected(Math.max(0, filtered().length - 1))
      return
    }
    if (key.name === "return" || key.name === "kpenter") {
      key.preventDefault()
      submit()
      return
    }
    if (key.name === "escape" && props.onCancel) {
      key.preventDefault()
      props.onCancel()
      dialog.clear()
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
      <DialogHeader title={title()} hint="↑/↓ · Enter · Esc" />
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
        onInput={(value: string) => {
          setQuery(value)
          setSelected(0)
        }}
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
              const absoluteIndex = () => visibleRange().start + localIndex()
              const active = () => absoluteIndex() === selected()
              const lines = () => formatLibraryEntryLines(entry)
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
                    props.onSelect?.(entry)
                  }}
                >
                  <text fg={active() ? colors.brand : colors.body} wrapMode="none">
                    {active() ? "▸ " : "  "}
                    {lines().header}
                  </text>
                  <text fg={statusColor()} wrapMode="word">
                    {"  "}
                    {lines().status}
                  </text>
                  <text fg={colors.muted} wrapMode="word">
                    {"  "}
                    {lines().permissions}
                  </text>
                </box>
              )
            }}
          </For>
        </box>
        <text fg={colors.muted}>
          {visibleRange().start + 1}-{visibleRange().end} of {filtered().length} · ↑/↓ · Enter inspect/install · Esc
        </text>
      </Show>
      <text fg={colors.muted}>
        /library install &lt;id&gt; [--allow-community] [--accept-dangerous] [--update] · /library remove &lt;id&gt;
      </text>
    </box>
  )
}

export function openLibraryDialog(
  dialog: DialogHost,
  props: LibraryDialogProps,
) {
  dialog.replace(() => <LibraryDialog {...props} />, {
    size: "large",
    onClose: props.onCancel,
  })
}

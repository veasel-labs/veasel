/** @jsxImportSource @opentui/solid */
import { dialogGeometry, wrappedLineCount } from "./dialog-layout"
import { For, Show, createEffect, createMemo, createSignal, onMount, type JSX } from "solid-js"
import { useKeyboard, useTerminalDimensions } from "@opentui/solid"
import type { InputRenderable, KeyEvent } from "@opentui/core"
import { DialogHeader, useDialog, useDialogContentWidth } from "./dialog"
import { useSolidTheme } from "../theme"
import { truncateCellText } from "../text-fit"
import { listMatchStatus, listMovement, moveListIndex } from "./list-navigation"
import {
  extractSelectCategories,
  filterSelectOptions,
  formatSelectRowSegments,
  groupSelectOptions,
  visibleCategoryTabs,
  type DialogSelectOption,
} from "./dialog-select-filter"

export type { DialogSelectOption }

export type DialogSelectProps<T = string> = {
  title: string
  options: DialogSelectOption<T>[]
  placeholder?: string
  footer?: JSX.Element | string
  /** Flatten categories while filtering (OpenCode default when query non-empty). */
  flatOnFilter?: boolean
  /** Skip local text matching when results are filtered remotely by the caller. */
  remoteFilter?: boolean
  /** Currently selected value (shows ● marker). */
  current?: T
  maxVisible?: number
  onSelect?: (option: DialogSelectOption<T>) => void
  /** Fires when the highlight moves (theme live-preview). */
  onMove?: (option: DialogSelectOption<T>) => void
  /** Fires whenever the local filter changes, for remote-backed catalogs. */
  onQueryChange?: (query: string) => void
  /** Optional custom key handler; return true to consume the key. */
  onKey?: (
    key: KeyEvent,
    context: {
      active: DialogSelectOption<T> | undefined
      query: string
      clearInput: () => void
    },
  ) => boolean | void
  onCancel?: () => void
  /**
   * When false, leave the dialog stack alone after onSelect (caller may
   * `replace`/`push` a follow-up dialog). Default true.
   */
  dismissOnSelect?: boolean
}

const visibleDefault = 10

export function DialogSelect<T>(props: DialogSelectProps<T>) {
  const colors = useSolidTheme()
  const dialog = useDialog()
  const dimensions = useTerminalDimensions()
  const geometry = () => dialogGeometry(dimensions().width, dimensions().height)
  const compact = () => geometry().compact
  const contentWidth = useDialogContentWidth()
  const [query, setQuery] = createSignal("")
  const [selection, setSelected] = createSignal(0)
  const [categoryIndex, setCategoryIndex] = createSignal(0)
  let filterInput: InputRenderable | undefined

  const categories = createMemo(() => extractSelectCategories(props.options))
  const hasCategoryTabs = () => categories().length >= 2
  const activeCategory = () => {
    const idx = categoryIndex()
    if (idx <= 0 || idx > categories().length) return undefined
    return categories()[idx - 1]
  }

  createEffect(() => {
    const maxIdx = categories().length
    if (categoryIndex() > maxIdx) setCategoryIndex(0)
  })

  const tabStrip = createMemo(() =>
    hasCategoryTabs()
      ? visibleCategoryTabs(categories(), categoryIndex(), contentWidth())
      : { tabs: [], hasLeft: false, hasRight: false },
  )

  const filtered = createMemo(() =>
    filterSelectOptions(props.options, query(), {
      remoteFilter: props.remoteFilter,
      category: activeCategory(),
    }),
  )
  const flatOnFilter = () =>
    Boolean(activeCategory()) || (props.flatOnFilter !== false && query().trim().length > 0)
  const flatMode = () => compact() || flatOnFilter()
  const flat = createMemo(() =>
    groupSelectOptions(filtered(), flatOnFilter()).flatMap(([, options]) => options),
  )
  const selected = () => Math.min(selection(), Math.max(0, flat().length - 1))
  const activeOption = createMemo(() => flat()[selected()])
  const activeNotice = () => activeOption()?.notice
  const hasFooter = () => Boolean(props.footer) && geometry().contentHeight >= 8
  const activeDescription = () => compact() && geometry().contentHeight >= 8
    ? (activeOption()?.compactDescription ?? activeOption()?.description)
    : undefined
  const noticeRows = () => {
    const notice = activeNotice()
    if (!notice) return 0
    const available = Math.max(1, geometry().contentHeight - 6)
    return Math.min(wrappedLineCount(`⚠ ${notice}`, contentWidth()), available, 3)
  }

  const window = createMemo(() => {
    const items = flat()
    const index = selected()
    const gap = compact() ? 0 : 1
    // Header (with margin), optional category tab strip, input, position and gaps.
    const chrome = 4 + gap * 3
      + (hasCategoryTabs() ? 1 + gap : 0)
      + (hasFooter() ? 1 + gap : 0)
      + (noticeRows() ? noticeRows() + gap : 0)
      + (activeDescription() ? 1 : 0)
    const budget = Math.max(1, geometry().contentHeight - chrome)
    const limit = Math.max(1, props.maxVisible ?? visibleDefault)
    let start = index
    let end = Math.min(index + 1, items.length)
    let used = 1 + Number(!flatMode() && Boolean(items[index]?.category))

    while (end - start < limit && used < budget) {
      const left = items[start - 1]
      const right = items[end]
      const leftCost = 1 + Number(!flatMode() && Boolean(left?.category) && left?.category !== items[start]?.category)
      const rightCost = 1 + Number(!flatMode() && Boolean(right?.category) && right?.category !== items[end - 1]?.category)
      const fitsLeft = left && used + leftCost <= budget
      const fitsRight = right && used + rightCost <= budget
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

    return { start, end, groups: groupSelectOptions(items.slice(start, end), flatMode()) }
  })

  const firstSelectableIndex = (items: readonly DialogSelectOption<T>[]) => {
    const idx = items.findIndex((item) => item.disabled !== true)
    return idx >= 0 ? idx : 0
  }

  const updateQuery = (value: string) => {
    setQuery(value)
    setSelected(firstSelectableIndex(flat()))
    props.onQueryChange?.(value)
  }

  const clearInput = () => {
    filterInput?.setText("")
    if (query()) updateQuery("")
  }

  const selectCategoryTab = (nextIndex: number) => {
    const total = categories().length + 1
    const normalized = ((nextIndex % total) + total) % total
    setCategoryIndex(normalized)
    setSelected(firstSelectableIndex(flat()))
    const option = activeOption()
    if (option) props.onMove?.(option)
  }

  const submit = (option = activeOption()) => {
    if (!option || option.disabled === true) return
    const entry = dialog.stack().at(-1)
    props.onSelect?.(option)
    if (props.dismissOnSelect !== false && dialog.stack().at(-1) === entry) dialog.clear()
  }

  const statusLine = () => {
    const pageSize = Math.max(1, window().end - window().start)
    const parts = [listMatchStatus(selected(), flat().length, pageSize), "PgUp/PgDn"]
    if (query().length > 0) parts.push("Ctrl+L")
    return truncateCellText(parts.join(" · "), contentWidth())
  }

  onMount(() => {
    const current = props.current
    if (current !== undefined) {
      const index = flat().findIndex((option) => option.value === current)
      if (index >= 0) setSelected(index)
      else setSelected(firstSelectableIndex(flat()))
    } else {
      setSelected(firstSelectableIndex(flat()))
    }
    queueMicrotask(() => filterInput?.focus())
  })

  useKeyboard((key: KeyEvent) => {
    if (props.onKey?.(key, { active: activeOption(), query: query(), clearInput })) {
      return
    }
    if (hasCategoryTabs() && key.name === "tab" && !key.ctrl && !key.meta) {
      key.preventDefault()
      selectCategoryTab(categoryIndex() + (key.shift ? -1 : 1))
      return
    }
    const movement = listMovement(key)
    if (movement) {
      key.preventDefault()
      const { start, end } = window()
      const next = moveListIndex(selected(), flat().length, movement, end - start)
      if (next !== selected()) {
        setSelected(next)
        const option = activeOption()
        if (option) props.onMove?.(option)
      }
      return
    }
    if (key.ctrl && key.name === "l" && !key.meta) {
      key.preventDefault()
      clearInput()
      return
    }
    if (key.name === "return" || key.name === "kpenter") {
      key.preventDefault()
      submit()
      return
    }
    if (key.name === "escape" && props.onCancel) {
      key.preventDefault()
      const entry = dialog.stack().at(-1)
      props.onCancel()
      if (dialog.stack().at(-1) === entry) dialog.pop()
    }
  })

  return (
    <box width="100%" flexDirection="column" gap={compact() ? 0 : 1}>
      <DialogHeader
        title={props.title}
        hint={hasCategoryTabs() ? "Tab · ↑/↓ · PgUp/PgDn · Enter · Esc" : "↑/↓ · PgUp/PgDn · Enter · Esc"}
      />
      <Show when={hasCategoryTabs()}>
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
                  onMouseUp={() => selectCategoryTab(tab.index)}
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
      <box
        width="100%"
        flexDirection="row"
        alignItems="center"
        gap={1}
        backgroundColor={colors.inputFocusBg}
        paddingLeft={1}
        paddingRight={1}
      >
        <text fg={colors.brand} flexShrink={0} wrapMode="none">
          <strong>›</strong>
        </text>
        <input
          ref={(next: InputRenderable) => {
            filterInput = next
          }}
          flexGrow={1}
          focused={true}
          placeholder={props.placeholder ?? "Search…"}
          placeholderColor={colors.muted}
          textColor={colors.inputText}
          focusedTextColor={colors.inputText}
          backgroundColor={colors.inputFocusBg}
          focusedBackgroundColor={colors.inputFocusBg}
          cursorColor={colors.cursor}
          onInput={updateQuery}
        />
      </box>
      <Show
        when={flat().length > 0}
        fallback={
          <text fg={colors.muted}>
            {query().trim() ? "No results found" : "No items available"}
          </text>
        }
      >
        <box width="100%" flexDirection="column">
          <For each={window().groups}>
            {([category, options]) => (
              <>
                <Show when={category}>
                  <text fg={colors.brand} wrapMode="none">
                    <strong>{category}</strong>
                  </text>
                </Show>
                <For each={options}>
                  {(option) => {
                    const index = () => flat().indexOf(option)
                    const active = () => index() === selected()
                    const disabled = () => option.disabled === true
                    const isCurrent = () =>
                      props.current !== undefined && option.value === props.current
                    const segments = () =>
                      formatSelectRowSegments(option, contentWidth(), flatMode(), compact())
                    return (
                      <>
                        <box
                          width="100%"
                          flexDirection="row"
                          backgroundColor={active() ? colors.inputFocusBg : colors.panelBg}
                          paddingLeft={1}
                          paddingRight={1}
                          overflow="hidden"
                          onMouseUp={() => submit(option)}
                        >
                          <text flexGrow={1} flexShrink={0} wrapMode="none">
                            <span style={{ fg: disabled() ? colors.muted : active() ? colors.brand : colors.muted }}>
                              <strong>{isCurrent() ? "● " : active() ? "▸ " : "  "}</strong>
                            </span>
                            <span style={{ fg: disabled() ? colors.muted : active() ? colors.headerTitle : colors.body }}>
                              {!disabled() && active() ? <strong>{segments().title}</strong> : segments().title}
                            </span>
                          </text>
                          <Show when={!compact() && segments().detail}>
                            <text fg={colors.muted} flexShrink={1} wrapMode="none">
                              {"  "}{segments().detail}
                            </text>
                          </Show>
                        </box>
                        <Show when={active() && activeDescription()}>
                          <text fg={colors.muted} paddingLeft={3} wrapMode="none">
                            {truncateCellText(activeDescription() ?? "", contentWidth() - 3)}
                          </text>
                        </Show>
                      </>
                    )
                  }}
                </For>
              </>
            )}
          </For>
        </box>
        <text fg={colors.muted} wrapMode="none">
          {statusLine()}
        </text>
      </Show>
      <Show when={hasFooter()}>
        <text fg={colors.muted} wrapMode="none">
          {typeof props.footer === "string" ? truncateCellText(props.footer, contentWidth()) : props.footer}
        </text>
      </Show>
      <Show when={activeNotice()}>
        {(notice) => <text fg={colors.statusWarn} height={noticeRows()} overflow="hidden">⚠ {notice()}</text>}
      </Show>
    </box>
  )
}

export function openDialogSelect<T>(
  dialog: ReturnType<typeof useDialog>,
  props: DialogSelectProps<T> & { size?: "medium" | "large" },
) {
  const { size, ...selectProps } = props
  dialog.replace(() => <DialogSelect {...selectProps} />, { size })
}

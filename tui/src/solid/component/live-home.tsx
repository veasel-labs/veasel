/** @jsxImportSource @opentui/solid */
import { For, Show, createMemo } from "solid-js"
import type { MouseEvent } from "@opentui/core"
import { useTerminalDimensions } from "@opentui/solid"
import { homeFooterHintForWidth } from "../../footer-hints"
import { useSolidTheme } from "../theme"
import { truncateCellText } from "../text-fit"
import { HomeSplash } from "./home-splash"
import type { SolidSessionEntry } from "./session-list-dialog"
import type { Theme } from "../../themes"
import {
  HOME_SIDEBAR_DEFAULT,
  clampHomeSidebarWidth,
} from "../ui/pane-layout"
import { createPaneResize } from "../ui/pane-resize"
import { PaneResizeHandle } from "../ui/pane-resize-handle"

export type LiveHomeProps = {
  sessions: SolidSessionEntry[]
  selectedIndex: number
  directory: string
  theme: Theme
  filter?: string
  /** Preferred SESSIONS column width (persisted by LiveApp). */
  sidebarWidth?: number
  terminalColumns?: number
  onSidebarWidthChange?: (width: number) => void
  /** When false, omit the bottom hint row (LiveApp draws a shared footer). */
  showFooter?: boolean
}

/** Classic-compatible home: SESSIONS sidebar + splash + q quit footer. */
export function LiveHome(props: LiveHomeProps) {
  const colors = useSolidTheme()
  const dimensions = useTerminalDimensions()
  const filter = () => props.filter?.trim() ?? ""
  const cols = () => props.terminalColumns ?? dimensions().width ?? 80
  const rows = () => dimensions().height ?? 24
  const preferred = () =>
    clampHomeSidebarWidth(props.sidebarWidth ?? HOME_SIDEBAR_DEFAULT, cols())

  const resize = createPaneResize({
    value: preferred,
    defaultValue: () => clampHomeSidebarWidth(HOME_SIDEBAR_DEFAULT, cols()),
    clamp: (size) => clampHomeSidebarWidth(size, cols()),
    fromMouse: (event: MouseEvent) => event.x,
    contains: (event: MouseEvent, size: number) =>
      event.x >= size - 1 && event.x <= size + 1,
    onCommit: (size) => props.onSidebarWidthChange?.(size),
  })

  const visible = createMemo(() => {
    const needle = filter().toLowerCase()
    if (!needle) return props.sessions
    return props.sessions.filter(
      (session) =>
        session.title.toLowerCase().includes(needle)
        || session.directory.toLowerCase().includes(needle),
    )
  })

  // Keep the selected session visible and preserve the sidebar footer even on 24-row terminals.
  const maxSidebarRows = () => Math.max(1, rows() - (props.showFooter !== false ? 9 : 8))
  const windowedSessions = createMemo(() => {
    const items = visible()
    const cap = maxSidebarRows()
    if (items.length <= cap) {
      return { items, start: 0, above: 0, below: 0 }
    }
    const index = Math.min(Math.max(0, props.selectedIndex), items.length - 1)
    const start = Math.max(0, Math.min(index - Math.floor(cap / 2), items.length - cap))
    const end = start + cap
    return {
      items: items.slice(start, end),
      start,
      above: start,
      below: Math.max(0, items.length - end),
    }
  })

  const sidebarTitleBudget = () => Math.max(4, resize.size() - 4)

  return (
    <box width="100%" flexGrow={1} flexDirection="column" gap={0}>
      <box width="100%" flexGrow={1} flexDirection="row" gap={0}>
        <box
          width={resize.size()}
          flexShrink={0}
          flexDirection="column"
          paddingLeft={1}
          paddingRight={1}
          paddingTop={1}
          gap={1}
          backgroundColor={colors.panelBg}
        >
          <text fg={colors.sidebarLabel} minHeight={1}>
            SESSIONS
            <Show when={props.sessions.length > 0}>
              {"  "}
              {props.sessions.length}
            </Show>
          </text>
          <Show
            when={visible().length > 0}
            fallback={<text fg={colors.muted} minHeight={1}>No sessions yet · press n</text>}
          >
            <box width="100%" flexDirection="column" gap={0}>
              <For each={windowedSessions().items}>
                {(session, localIndex) => {
                  const index = () => windowedSessions().start + localIndex()
                  const active = () => index() === props.selectedIndex
                  return (
                    <box
                      width="100%"
                      backgroundColor={active() ? colors.inputFocusBg : undefined}
                    >
                      <text width="100%" wrapMode="none" minHeight={1}>
                        <span style={{ fg: active() ? colors.brand : colors.muted }}>
                          {active() ? "▸ " : "  "}
                        </span>
                        <span style={{ fg: active() ? colors.sessionSelectedFg : colors.sidebarFg }}>
                          {truncateCellText(session.title, sidebarTitleBudget(), { fallback: "Session" })}
                        </span>
                      </text>
                    </box>
                  )
                }}
              </For>
              <Show when={windowedSessions().above > 0 || windowedSessions().below > 0}>
                <text fg={colors.muted} wrapMode="none" minHeight={1}>
                  {`${props.selectedIndex + 1}/${visible().length}`}
                </text>
              </Show>
            </box>
          </Show>
          <text fg={colors.muted} minHeight={1}>◆ VEASEL{"\n"}local workspace</text>
        </box>

        <PaneResizeHandle resize={resize} />

        <box
          flexGrow={1}
          flexDirection="column"
          backgroundColor={colors.panelBg}
        >
          <HomeSplash
            theme={props.theme}
            directory={props.directory}
            directoryMaxWidth={Math.max(1, cols() - preferred() - 6)}
          />
        </box>
      </box>

      <Show when={props.showFooter !== false}>
        <box
          width="100%"
          height={1}
          flexShrink={0}
          paddingLeft={1}
          paddingRight={1}
          backgroundColor={colors.shellBg}
        >
          <text fg={colors.muted} wrapMode="none">
            {cols() >= 96
              ? `${homeFooterHintForWidth(cols())} · drag │ · Alt+←/→ resize sidebar`
              : homeFooterHintForWidth(cols())}
          </text>
        </box>
      </Show>
    </box>
  )
}

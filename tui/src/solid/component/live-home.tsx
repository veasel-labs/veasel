/** @jsxImportSource @opentui/solid */
import { For, Show } from "solid-js"
import type { MouseEvent } from "@opentui/core"
import { homeFooterHintForWidth } from "../../footer-hints"
import { useSolidTheme } from "../theme"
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
  const filter = () => props.filter?.trim() ?? ""
  const cols = () => props.terminalColumns ?? process.stdout.columns ?? 80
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

  const visible = () => {
    const needle = filter().toLowerCase()
    if (!needle) return props.sessions
    return props.sessions.filter(
      (session) =>
        session.title.toLowerCase().includes(needle)
        || session.directory.toLowerCase().includes(needle),
    )
  }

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
              <For each={visible()}>
                {(session, index) => {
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
                          {session.title}
                        </span>
                      </text>
                    </box>
                  )
                }}
              </For>
            </box>
          </Show>
          <text fg={colors.muted} minHeight={1}>VEASEL CODE{"\n"}your local workspace</text>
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

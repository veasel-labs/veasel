/** @jsxImportSource @opentui/solid */
import { For, Show, createMemo } from "solid-js"
import { useTerminalDimensions } from "@opentui/solid"
import { useSolidTheme } from "../theme"
import {
  formatSessionTabLabel,
  sessionTabUnreadMarker,
  sessionTabsLayout,
  truncateTabTitle,
  type SessionTab,
} from "../session-tabs"

export type SessionTabsProps = {
  tabs: SessionTab[]
  activeId?: string
  maxVisible?: number
  onSelect: (id: string) => void
  onCloseActive?: () => void
  onNew?: () => void
}

/** Compact 1-row borderless session tab strip — switch without leaving the session chrome. */
export function SessionTabs(props: SessionTabsProps) {
  const colors = useSolidTheme()
  const dimensions = useTerminalDimensions()
  const windowed = createMemo(() =>
    sessionTabsLayout(props.tabs, props.activeId, dimensions().width, {
      maxVisible: props.maxVisible,
      showNew: Boolean(props.onNew),
      showClose: Boolean(props.onCloseActive && props.activeId),
    }),
  )

  return (
    <box
      width="100%"
      height={1}
      flexShrink={0}
      flexDirection="row"
      alignItems="center"
      backgroundColor={colors.panelBg}
      paddingLeft={1}
      paddingRight={1}
      gap={1}
    >
      <Show when={windowed().overflowLeft > 0}>
        <text fg={colors.muted} flexShrink={0}>‹{windowed().overflowLeft}</text>
      </Show>
      <For each={windowed().tabs}>
        {(tab) => {
          const active = () => tab.id === props.activeId
          const showActiveDot = () => active() && !tab.unread && windowed().showLabel
          return (
            <Show
              when={active()}
              fallback={
                <box flexShrink={0} onMouseUp={() => props.onSelect(tab.id)}>
                  <text wrapMode="none">
                    <Show
                      when={tab.unread}
                      fallback={
                        <span style={{ fg: colors.muted }}>
                          {truncateTabTitle(tab.title, windowed().titleWidth)}
                        </span>
                      }
                    >
                      <Show
                        when={windowed().titleWidth > 2}
                        fallback={<span style={{ fg: colors.brand }}>{sessionTabUnreadMarker}</span>}
                      >
                        <span style={{ fg: colors.brand }}>{sessionTabUnreadMarker} </span>
                        <span style={{ fg: colors.muted }}>
                          {truncateTabTitle(tab.title, windowed().titleWidth - 2)}
                        </span>
                      </Show>
                    </Show>
                  </text>
                </box>
              }
            >
              <box
                flexShrink={0}
                backgroundColor={colors.inputFocusBg}
                paddingLeft={1}
                paddingRight={1}
                onMouseUp={() => props.onSelect(tab.id)}
              >
                <text wrapMode="none">
                  <Show when={showActiveDot()}>
                    <span style={{ fg: colors.brand }}>{sessionTabUnreadMarker} </span>
                  </Show>
                  <span style={{ fg: colors.headerTitle }}>
                    <strong>{formatSessionTabLabel(tab, windowed().titleWidth)}</strong>
                  </span>
                </text>
              </box>
            </Show>
          )
        }}
      </For>
      <Show when={windowed().overflowRight > 0}>
        <text fg={colors.muted} flexShrink={0}>{windowed().overflowRight}›</text>
      </Show>
      <box flexGrow={1} />
      <Show when={windowed().showNew}>
        <box flexShrink={0} onMouseUp={() => props.onNew?.()}>
          <text fg={colors.muted}>+</text>
        </box>
      </Show>
      <Show when={windowed().showClose && props.activeId}>
        <box flexShrink={0} onMouseUp={() => props.onCloseActive?.()}>
          <text fg={colors.muted}>✕</text>
        </box>
      </Show>
    </box>
  )
}

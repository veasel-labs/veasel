/** @jsxImportSource @opentui/solid */
import { createMemo } from "solid-js"
import { useKeyboard, useTerminalDimensions } from "@opentui/solid"
import type { KeyEvent, ScrollBoxRenderable } from "@opentui/core"
import { DialogHeader, DialogLayout, useDialog } from "./dialog"
import { dialogGeometry } from "./dialog-layout"
import { themedScrollbarOptions, useSolidTheme } from "../theme"
import { paletteHelpText, paletteShortcut } from "../commands"

export type DialogHelpProps = {
  /** Compact quick-help vs full /help advanced guide. */
  compact?: boolean
  onClose?: () => void
}

export function DialogHelp(props: DialogHelpProps) {
  const colors = useSolidTheme()
  const dialog = useDialog()
  const dimensions = useTerminalDimensions()
  const body = createMemo(() => paletteHelpText(props.compact ?? true))
  let scroll: ScrollBoxRenderable | undefined

  const preferredWidth = () => (props.compact === false ? 72 : 56)
  const bodyHeight = () => {
    const { contentHeight } = dialogGeometry(dimensions().width, dimensions().height, preferredWidth())
    // Reserve header (2), intro line + gap (2), footer + gap (3).
    return Math.max(4, contentHeight - 7)
  }

  const close = () => {
    props.onClose?.()
    dialog.clear()
  }

  useKeyboard((key: KeyEvent) => {
    if (key.name === "up") {
      key.preventDefault()
      scroll?.scrollBy(-1)
      return
    }
    if (key.name === "down") {
      key.preventDefault()
      scroll?.scrollBy(1)
      return
    }
    if (key.name === "pageup" || key.name === "ppage") {
      key.preventDefault()
      scroll?.scrollBy(-Math.max(1, bodyHeight() - 1))
      return
    }
    if (key.name === "pagedown" || key.name === "npage") {
      key.preventDefault()
      scroll?.scrollBy(Math.max(1, bodyHeight() - 1))
      return
    }
    if (key.name === "home") {
      key.preventDefault()
      scroll?.scrollTo(0)
      return
    }
    if (key.name === "end") {
      key.preventDefault()
      scroll?.scrollTo(Number.MAX_SAFE_INTEGER)
      return
    }
    if (key.name === "return" || key.name === "kpenter") {
      key.preventDefault()
      close()
    }
  })

  return (
    <DialogLayout
      header={<DialogHeader title="Help" hint="↑/↓ · PgUp/Dn · Enter · Esc" />}
      footer={
        <box flexDirection="row" justifyContent="flex-end">
          <box
            paddingLeft={2}
            paddingRight={2}
            backgroundColor={colors.inputFocusBg}
            onMouseUp={close}
          >
            <text fg={colors.brand}>ok</text>
          </box>
        </box>
      }
    >
      <box width="100%" flexDirection="column" gap={1}>
        <text fg={colors.muted}>
          Press {paletteShortcut.label} for commands in any context.
        </text>
        <scrollbox
          ref={(next: ScrollBoxRenderable) => {
            scroll = next
          }}
          width="100%"
          maxHeight={bodyHeight()}
          stickyScroll={false}
          verticalScrollbarOptions={themedScrollbarOptions(colors, "panel")}
        >
          <text fg={colors.body} wrapMode="word">{body()}</text>
        </scrollbox>
      </box>
    </DialogLayout>
  )
}

export function openDialogHelp(
  dialog: ReturnType<typeof useDialog>,
  props: DialogHelpProps = {},
) {
  dialog.replace(() => <DialogHelp {...props} />, { size: props.compact === false ? "large" : "medium" })
}

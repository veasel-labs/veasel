/** @jsxImportSource @opentui/solid */
import { createMemo } from "solid-js"
import { useKeyboard, useTerminalDimensions } from "@opentui/solid"
import type { KeyEvent, ScrollBoxRenderable } from "@opentui/core"
import { DialogHeader, DialogLayout, useDialog } from "../ui/dialog"
import { dialogGeometry } from "../ui/dialog-layout"
import { scrollBoxMovement } from "../ui/list-navigation"
import { themedScrollbarOptions, useSolidTheme } from "../theme"

export type ShellOutputDialogProps = {
  command: string
  output: string
  status?: string
  exitCode?: number
  onClose?: () => void
}

export function ShellOutputDialog(props: ShellOutputDialogProps) {
  const colors = useSolidTheme()
  const dialog = useDialog()
  const dimensions = useTerminalDimensions()
  let scroll: ScrollBoxRenderable | undefined

  const outputHeight = () => {
    const { contentHeight } = dialogGeometry(dimensions().width, dimensions().height, 72)
    // Reserve header (2), command line + gap (2), footer + gaps + padding (4).
    return Math.max(4, contentHeight - 8)
  }

  const statusLine = createMemo(() => {
    if (props.status) return props.status
    if (props.exitCode === undefined) return "Exited"
    return `Exited · code ${props.exitCode}`
  })

  const close = () => {
    props.onClose?.()
    dialog.clear()
  }

  useKeyboard((key: KeyEvent) => {
    if (scrollBoxMovement(key, scroll, Math.max(1, outputHeight() - 1))) return
    if (key.name === "return" || key.name === "kpenter") {
      key.preventDefault()
      close()
    }
  })

  return (
    <DialogLayout
      header={<DialogHeader title="Shell output" hint="↑/↓ · PgUp/Dn · Enter · Esc" />}
      footer={<text fg={colors.muted}>{statusLine()} · Enter closes</text>}
    >
      <box width="100%" flexDirection="column" gap={1}>
        <text fg={colors.brand} wrapMode="none">$ {props.command}</text>
        <scrollbox
          ref={(next: ScrollBoxRenderable) => {
            scroll = next
          }}
          width="100%"
          height={outputHeight()}
          stickyScroll={true}
          stickyStart="bottom"
          verticalScrollbarOptions={themedScrollbarOptions(colors, "panel")}
        >
          <text fg={colors.body}>{props.output}</text>
        </scrollbox>
      </box>
    </DialogLayout>
  )
}

export function openShellOutputDialog(
  dialog: ReturnType<typeof useDialog>,
  props: ShellOutputDialogProps,
) {
  dialog.replace(() => <ShellOutputDialog {...props} />, { size: "large" })
}

/** Demo shell capture for palette / tests. */
export function demoShellOutput(): ShellOutputDialogProps {
  return {
    command: "bun test tui/src/solid --bail",
    status: "Exited · code 0",
    exitCode: 0,
    output: [
      "bun test v1.4.3",
      "",
      "src/solid/dialog-select-filter.test.ts:",
      "(pass) DialogSelect filter helpers > fuzzyScore prefers exact and prefix matches",
      "(pass) DialogSelect filter helpers > filterSelectOptions keeps disabled visible and ranks title hits",
      "",
      " 2 pass",
      " 0 fail",
    ].join("\n"),
  }
}

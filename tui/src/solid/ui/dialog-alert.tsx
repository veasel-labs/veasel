/** @jsxImportSource @opentui/solid */
import { useKeyboard, useTerminalDimensions } from "@opentui/solid"
import type { KeyEvent, ScrollBoxRenderable } from "@opentui/core"
import { DialogHeader, DialogLayout, dialogWidth, useDialog, type DialogSize } from "./dialog"
import { dialogGeometry } from "./dialog-layout"
import { scrollBoxMovement } from "./list-navigation"
import { themedScrollbarOptions, useSolidTheme } from "../theme"

export type DialogAlertProps = {
  title: string
  message: string
  confirmLabel?: string
  /** When true, push above the current dialog and pop on dismiss instead of replacing. */
  stacked?: boolean
  size?: DialogSize
  onConfirm?: () => void
  onCancel?: () => void
}

export function DialogAlert(props: DialogAlertProps) {
  const colors = useSolidTheme()
  const dialog = useDialog()
  const dimensions = useTerminalDimensions()
  const label = () => props.confirmLabel ?? "ok"
  let scroll: ScrollBoxRenderable | undefined

  const bodyHeight = () => {
    const { contentHeight } = dialogGeometry(
      dimensions().width,
      dimensions().height,
      dialogWidth(props.size ?? "medium"),
    )
    // Reserve header (2), footer (1), DialogLayout gaps (2), and bottom padding (1).
    return Math.max(2, contentHeight - 6)
  }

  const dismiss = () => {
    if (props.stacked) dialog.pop()
    else dialog.clear()
  }

  const confirm = () => {
    const entry = dialog.stack().at(-1)
    props.onConfirm?.()
    if (dialog.stack().at(-1) === entry) dismiss()
  }

  useKeyboard((key: KeyEvent) => {
    if (scrollBoxMovement(key, scroll, Math.max(1, bodyHeight() - 1))) return
    if (key.name === "return" || key.name === "kpenter") {
      key.preventDefault()
      confirm()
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
    <DialogLayout
      header={<DialogHeader title={props.title} hint="Enter · Esc" />}
      footer={
        <box flexDirection="row" justifyContent="flex-end">
          <box
            paddingLeft={2}
            paddingRight={2}
            backgroundColor={colors.inputFocusBg}
            onMouseUp={confirm}
          >
            <text fg={colors.brand}>{label()}</text>
          </box>
        </box>
      }
    >
      <scrollbox
        ref={(next: ScrollBoxRenderable) => {
          scroll = next
        }}
        width="100%"
        maxHeight={bodyHeight()}
        stickyScroll={false}
        verticalScrollbarOptions={themedScrollbarOptions(colors, "panel")}
      >
        <text fg={colors.muted} wrapMode="word">{props.message}</text>
      </scrollbox>
    </DialogLayout>
  )
}

export function openDialogAlert(
  dialog: ReturnType<typeof useDialog>,
  props: DialogAlertProps,
) {
  if (props.stacked) {
    dialog.push(() => <DialogAlert {...props} />, { size: props.size })
    return
  }
  dialog.replace(() => <DialogAlert {...props} />, { size: props.size })
}

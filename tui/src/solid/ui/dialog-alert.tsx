/** @jsxImportSource @opentui/solid */
import { useKeyboard } from "@opentui/solid"
import type { KeyEvent } from "@opentui/core"
import { DialogHeader, DialogLayout, useDialog } from "./dialog"
import { useSolidTheme } from "../theme"

export type DialogAlertProps = {
  title: string
  message: string
  confirmLabel?: string
  onConfirm?: () => void
  onCancel?: () => void
}

export function DialogAlert(props: DialogAlertProps) {
  const colors = useSolidTheme()
  const dialog = useDialog()
  const label = () => props.confirmLabel ?? "ok"

  const confirm = () => {
    const entry = dialog.stack().at(-1)
    props.onConfirm?.()
    if (dialog.stack().at(-1) === entry) dialog.clear()
  }

  useKeyboard((key: KeyEvent) => {
    if (key.name === "return" || key.name === "kpenter") {
      key.preventDefault()
      confirm()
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
      <text fg={colors.muted}>{props.message}</text>
    </DialogLayout>
  )
}

export function openDialogAlert(
  dialog: ReturnType<typeof useDialog>,
  props: DialogAlertProps,
) {
  dialog.replace(() => <DialogAlert {...props} />)
}

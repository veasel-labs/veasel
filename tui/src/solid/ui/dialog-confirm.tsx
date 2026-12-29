/** @jsxImportSource @opentui/solid */
import { For, createSignal } from "solid-js"
import { useKeyboard, useTerminalDimensions } from "@opentui/solid"
import type { KeyEvent, ScrollBoxRenderable } from "@opentui/core"
import { DialogHeader, DialogLayout, dialogWidth, useDialog, type DialogSize } from "./dialog"
import { dialogGeometry } from "./dialog-layout"
import { scrollBoxMovement } from "./list-navigation"
import { themedScrollbarOptions, useSolidTheme } from "../theme"

export type DialogConfirmProps = {
  title: string
  message: string
  /** When true, push above the current dialog and pop on dismiss instead of replacing. */
  stacked?: boolean
  size?: DialogSize
  onConfirm?: () => void
  onCancel?: () => void
  onClose?: () => void
  label?: {
    confirm?: string
    cancel?: string
  }
}

type ConfirmChoice = "cancel" | "confirm"

function titlecase(value: string): string {
  if (!value) return value
  return value.charAt(0).toUpperCase() + value.slice(1)
}

export function DialogConfirm(props: DialogConfirmProps) {
  const colors = useSolidTheme()
  const dialog = useDialog()
  const dimensions = useTerminalDimensions()
  const [active, setActive] = createSignal<ConfirmChoice>("confirm")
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

  const finish = (choice: ConfirmChoice) => {
    const entry = dialog.stack().at(-1)
    if (choice === "confirm") props.onConfirm?.()
    else props.onCancel?.()
    if (dialog.stack().at(-1) === entry) {
      if (props.stacked) dialog.pop()
      else dialog.clear()
    }
  }

  useKeyboard((key: KeyEvent) => {
    if (scrollBoxMovement(key, scroll, Math.max(1, bodyHeight() - 1))) return
    if (key.name === "left" || key.name === "right" || key.name === "tab") {
      key.preventDefault()
      setActive((current) => (current === "confirm" ? "cancel" : "confirm"))
      return
    }
    if (key.name === "return" || key.name === "kpenter") {
      key.preventDefault()
      finish(active())
    }
  })

  const choices = ["cancel", "confirm"] as const

  return (
    <DialogLayout
      header={<DialogHeader title={props.title} hint="←/→ · Enter · Esc" />}
      footer={
        <box flexDirection="row" justifyContent="flex-end" gap={1}>
          <For each={choices}>
            {(key) => {
              const selected = () => active() === key
              const caption = () =>
                titlecase(props.label?.[key] ?? key)
              return (
                <box
                  paddingLeft={2}
                  paddingRight={2}
                  backgroundColor={selected() ? colors.inputFocusBg : undefined}
                  onMouseUp={() => finish(key)}
                >
                  <text fg={selected() ? colors.brand : colors.muted}>
                    {caption()}
                  </text>
                </box>
              )
            }}
          </For>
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

export function openDialogConfirm(
  dialog: ReturnType<typeof useDialog>,
  props: DialogConfirmProps,
) {
  if (props.stacked) {
    dialog.push(() => <DialogConfirm {...props} />, { onClose: props.onClose, size: props.size })
    return
  }
  dialog.replace(() => <DialogConfirm {...props} />, { onClose: props.onClose, size: props.size })
}

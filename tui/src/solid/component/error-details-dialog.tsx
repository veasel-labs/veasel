/** @jsxImportSource @opentui/solid */
import { createSignal, onMount } from "solid-js"
import { useKeyboard, useTerminalDimensions } from "@opentui/solid"
import type { KeyEvent, ScrollBoxRenderable } from "@opentui/core"
import { DialogHeader, DialogLayout, useDialog, type DialogEntry } from "../ui/dialog"
import { dialogGeometry } from "../ui/dialog-layout"
import { scrollBoxMovement } from "../ui/list-navigation"
import { themedScrollbarOptions, useSolidTheme } from "../theme"

export type ErrorDetailsDialogProps = {
  title?: string
  source?: string
  error: string
  context?: string
  /** When true, push above the current dialog and pop on dismiss instead of replacing. */
  stacked?: boolean
  onCopy?: (text: string) => void
  onClose?: () => void
}

export function formatErrorDetailsText(props: ErrorDetailsDialogProps): string {
  const parts = [
    props.title ?? "Error",
    props.source ? `Source: ${props.source}` : "",
    props.context ? `Context: ${props.context}` : "",
    "",
    props.error,
  ]
  return parts.filter((line, index) => line.length > 0 || index === 3).join("\n")
}

export function ErrorDetailsDialog(props: ErrorDetailsDialogProps) {
  const colors = useSolidTheme()
  const dialog = useDialog()
  const dimensions = useTerminalDimensions()
  const [copied, setCopied] = createSignal(false)
  let scroll: ScrollBoxRenderable | undefined
  let ownEntry: DialogEntry | undefined
  let closed = false

  onMount(() => {
    ownEntry = dialog.stack().at(-1)
  })

  const bodyHeight = () => {
    const { contentHeight } = dialogGeometry(dimensions().width, dimensions().height, 72)
    // Reserve header (2), footer (1), DialogLayout gaps (2), and bottom padding (1).
    return Math.max(3, contentHeight - 6)
  }

  const close = () => {
    if (closed) return
    closed = true
    if (props.stacked) dialog.pop()
    else dialog.clear()
    props.onClose?.()
  }

  const copy = () => {
    const text = formatErrorDetailsText(props)
    props.onCopy?.(text)
    setCopied(true)
  }

  useKeyboard((key: KeyEvent) => {
    if (ownEntry && dialog.stack().at(-1) !== ownEntry) return
    if (scrollBoxMovement(key, scroll, Math.max(1, bodyHeight() - 1))) return
    if (key.name === "c" && !key.ctrl && !key.meta) {
      key.preventDefault()
      copy()
      return
    }
    if (key.name === "return" || key.name === "kpenter" || key.name === "escape") {
      key.preventDefault()
      close()
    }
  })

  return (
    <DialogLayout
      header={<DialogHeader title={props.title ?? "Error details"} hint="↑/↓ · c copy · Enter · Esc" />}
      footer={
        <text fg={colors.muted}>
          {copied() ? "Copied · " : ""}
          c copies details · Enter / Esc closes
        </text>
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
        <box width="100%" flexDirection="column" gap={1}>
          {props.source ? <text fg={colors.muted}>Source · {props.source}</text> : null}
          {props.context ? <text fg={colors.muted}>Context · {props.context}</text> : null}
          <text fg={colors.statusError} wrapMode="word">{props.error}</text>
        </box>
      </scrollbox>
    </DialogLayout>
  )
}

export function openErrorDetailsDialog(
  dialog: ReturnType<typeof useDialog>,
  props: ErrorDetailsDialogProps,
) {
  if (props.stacked) {
    dialog.push(() => <ErrorDetailsDialog {...props} />, { size: "large" })
    return
  }
  dialog.replace(() => <ErrorDetailsDialog {...props} />, { size: "large" })
}

/** Demo error for palette / tests. */
export function demoErrorDetails(): ErrorDetailsDialogProps {
  return {
    title: "Provider error",
    source: "anthropic",
    context: "POST /v1/messages",
    error:
      "rate_limit_error: This organization has exceeded its rate limit. Retry after 12s.\nRequest id: req_demo_solid_001",
  }
}

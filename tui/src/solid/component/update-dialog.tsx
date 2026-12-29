/** @jsxImportSource @opentui/solid */
import { For, createSignal } from "solid-js"
import { useKeyboard, useTerminalDimensions } from "@opentui/solid"
import type { KeyEvent, ScrollBoxRenderable } from "@opentui/core"
import { DialogHeader, DialogLayout, useDialog } from "../ui/dialog"
import { dialogGeometry } from "../ui/dialog-layout"
import { scrollBoxMovement } from "../ui/list-navigation"
import { themedScrollbarOptions, useSolidTheme } from "../theme"

export type UpdateDialogState =
  | { type: "current"; version: string }
  | { type: "available"; version: string; notes: string[] }
  | { type: "checking" }

export type UpdateDialogProps = {
  state: UpdateDialogState
  onSkip?: () => void
  onInstall?: () => void
}

/** Changelog stub for Solid update dialog / tests. */
export function demoUpdateNotes(): string[] {
  return [
    "Solid dialog parity wave (Open, Status, Agent, Variant, Workspaces)",
    "Mint chrome preserved · no OpenCode branding",
    "Wire to release channel when Veasel ships auto-update",
  ]
}

export function demoUpdateAvailable(): UpdateDialogState {
  return {
    type: "available",
    version: "0.2.0-preview",
    notes: demoUpdateNotes(),
  }
}

type UpdateChoice = "skip" | "install"

export function UpdateDialog(props: UpdateDialogProps) {
  const colors = useSolidTheme()
  const dialog = useDialog()
  const dimensions = useTerminalDimensions()
  const [active, setActive] = createSignal<UpdateChoice>("install")
  let scroll: ScrollBoxRenderable | undefined

  const notesHeight = () => {
    const { contentHeight } = dialogGeometry(dimensions().width, dimensions().height, 56)
    // Reserve header (2), version line + gap (2), footer + gaps + padding (4).
    return Math.max(2, contentHeight - 8)
  }

  const finish = (choice: UpdateChoice) => {
    if (choice === "install") props.onInstall?.()
    else props.onSkip?.()
    dialog.clear()
  }

  useKeyboard((key: KeyEvent) => {
    const state = props.state
    if (state.type === "available" && scrollBoxMovement(key, scroll, Math.max(1, notesHeight() - 1))) {
      return
    }
    if (state.type === "checking") return
    if (key.name === "left" || key.name === "right" || key.name === "tab") {
      key.preventDefault()
      setActive((current) => (current === "install" ? "skip" : "install"))
      return
    }
    if (key.name === "return" || key.name === "kpenter") {
      key.preventDefault()
      if (state.type === "current") finish("skip")
      else finish(active())
    }
  })

  const title = () => {
    switch (props.state.type) {
      case "checking":
        return "Checking for updates"
      case "available":
        return "Update available"
      default:
        return "Veasel is up to date"
    }
  }

  return (
    <DialogLayout
      header={<DialogHeader title={title()} hint="↑/↓ · ←/→ · Enter · Esc" />}
      footer={
        props.state.type === "available" ? (
          <box flexDirection="row" justifyContent="flex-end" gap={1}>
            {(["skip", "install"] as const).map((key) => {
              const selected = () => active() === key
              const label = key === "skip" ? "Skip" : "Install (stub)"
              return (
                <box
                  paddingLeft={2}
                  paddingRight={2}
                  backgroundColor={selected() ? colors.inputFocusBg : undefined}
                  onMouseUp={() => finish(key)}
                >
                  <text fg={selected() ? colors.brand : colors.muted}>{label}</text>
                </box>
              )
            })}
          </box>
        ) : (
          <text fg={colors.muted}>Release channel stub · no live download in TUI yet</text>
        )
      }
    >
      {props.state.type === "checking" ? (
        <text fg={colors.muted}>Contacting release metadata…</text>
      ) : props.state.type === "current" ? (
        <text fg={colors.body}>Running {props.state.version}</text>
      ) : (
        <box flexDirection="column" gap={1}>
          <text fg={colors.body} flexShrink={0}>Veasel {props.state.version}</text>
          <scrollbox
            ref={(next: ScrollBoxRenderable) => {
              scroll = next
            }}
            width="100%"
            maxHeight={notesHeight()}
            stickyScroll={false}
            verticalScrollbarOptions={themedScrollbarOptions(colors, "panel")}
          >
            <box width="100%" flexDirection="column" gap={1}>
              <For each={props.state.notes}>
                {(line) => (
                  <text fg={colors.muted} wrapMode="word">
                    • {line}
                  </text>
                )}
              </For>
            </box>
          </scrollbox>
        </box>
      )}
    </DialogLayout>
  )
}

export function openUpdateDialog(
  dialog: ReturnType<typeof useDialog>,
  props: UpdateDialogProps,
) {
  dialog.replace(() => <UpdateDialog {...props} />)
}

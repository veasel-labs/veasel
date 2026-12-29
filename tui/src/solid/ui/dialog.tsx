/** @jsxImportSource @opentui/solid */
import {
  createContext,
  createSignal,
  onCleanup,
  Show,
  useContext,
  type JSX,
  type ParentProps,
} from "solid-js"
import { useKeyboard, useRenderer, useTerminalDimensions } from "@opentui/solid"
import type { KeyEvent, Renderable } from "@opentui/core"
import stringWidth from "string-width"
import { dialogGeometry } from "./dialog-layout"
import { useSolidTheme } from "../theme"

export type DialogSize = "medium" | "large"

export type DialogEntry = {
  element: () => JSX.Element
  onClose?: () => void
  size?: DialogSize
}

export type DialogReplaceOptions = {
  onClose?: () => void
  size?: DialogSize
}

export type DialogHost = {
  readonly open: () => boolean
  readonly stack: () => DialogEntry[]
  replace: (element: () => JSX.Element, options?: DialogReplaceOptions | (() => void)) => void
  /** Stack a dialog above the current one (Esc / pop returns to the previous). */
  push: (element: () => JSX.Element, options?: DialogReplaceOptions) => void
  clear: () => void
  pop: () => void
}

const DialogContext = createContext<DialogHost>()
const DialogWidthContext = createContext<() => number>()

export function dialogWidth(size: DialogSize = "medium"): number {
  return size === "large" ? 72 : 56
}

export function DialogProvider(props: ParentProps) {
  const renderer = useRenderer()
  const [stack, setStack] = createSignal<DialogEntry[]>([])
  let previousFocus: Renderable | null = null

  const restoreFocus = () => {
    const target = previousFocus
    previousFocus = null
    if (!target || target.isDestroyed) return
    queueMicrotask(() => {
      if (!target.isDestroyed && stack().length === 0) target.focus()
    })
  }

  const host: DialogHost = {
    open: () => stack().length > 0,
    stack,
    replace(element, options) {
      const normalized: DialogReplaceOptions =
        typeof options === "function" ? { onClose: options } : (options ?? {})
      if (stack().length === 0) {
        previousFocus = renderer.currentFocusedRenderable
        previousFocus?.blur()
      }
      for (const entry of stack()) entry.onClose?.()
      setStack([{ element, onClose: normalized.onClose, size: normalized.size }])
    },
    push(element, options = {}) {
      if (stack().length === 0) {
        previousFocus = renderer.currentFocusedRenderable
        previousFocus?.blur()
      }
      setStack((current) => [
        ...current,
        { element, onClose: options.onClose, size: options.size },
      ])
    },
    clear() {
      for (const entry of stack()) entry.onClose?.()
      setStack([])
      restoreFocus()
    },
    pop() {
      const current = stack()
      if (current.length === 0) return
      current.at(-1)?.onClose?.()
      const next = current.slice(0, -1)
      setStack(next)
      if (next.length === 0) restoreFocus()
    },
  }

  return (
    <DialogContext.Provider value={host}>
      {props.children}
      <Show when={stack().length > 0}>
        <DialogBackdrop
          size={stack().at(-1)?.size ?? "medium"}
          onDismiss={() => host.clear()}
        >
          <Show when={stack().at(-1)} keyed>
            {(entry) => (
              <>
                {entry.element()}
                <DialogEscapeFallback entry={entry} onEscape={() => host.pop()} />
              </>
            )}
          </Show>
        </DialogBackdrop>
      </Show>
    </DialogContext.Provider>
  )
}

function DialogEscapeFallback(props: { entry: DialogEntry; onEscape: () => void }) {
  const dialog = useDialog()
  useKeyboard((key: KeyEvent) => {
    if (key.name !== "escape") return
    if (dialog.stack().at(-1) !== props.entry) return
    key.preventDefault()
    props.onEscape()
  })
  return null
}

export function useDialog(): DialogHost {
  const value = useContext(DialogContext)
  if (!value) throw new Error("useDialog must be used within DialogProvider")
  return value
}

export function useDialogContentWidth(): () => number {
  const dimensions = useTerminalDimensions()
  const providedWidth = useContext(DialogWidthContext)
  return () => {
    const geometry = dialogGeometry(dimensions().width, dimensions().height)
    return Math.max(1, (providedWidth?.() ?? geometry.width) - 2 - geometry.paddingX * 2)
  }
}

function DialogBackdrop(props: ParentProps<{ onDismiss: () => void; size?: DialogSize }>) {
  const colors = useSolidTheme()
  const dimensions = useTerminalDimensions()
  const size = () => props.size ?? "medium"
  const geometry = () => dialogGeometry(dimensions().width, dimensions().height, dialogWidth(size()))
  return (
    <DialogWidthContext.Provider value={() => geometry().width}>
      <box
        position="absolute"
        left={0}
        top={0}
        zIndex={3000}
        width={dimensions().width}
        height={dimensions().height}
        alignItems="center"
        justifyContent="center"
        backgroundColor={colors.shellBg}
        onMouseUp={() => props.onDismiss()}
      >
        <box
          onMouseUp={(event: { stopPropagation(): void }) => event.stopPropagation()}
          width={geometry().width}
          maxHeight={geometry().height}
          flexDirection="column"
          backgroundColor={colors.panelBg}
          border
          borderStyle="rounded"
          borderColor={colors.headerBorder}
          paddingTop={geometry().paddingY}
          paddingBottom={geometry().paddingY}
          paddingLeft={geometry().paddingX}
          paddingRight={geometry().paddingX}
        >
          {props.children}
        </box>
      </box>
    </DialogWidthContext.Provider>
  )
}

export function DialogHeader(props: { title: string; hint?: string }) {
  const dimensions = useTerminalDimensions()
  const colors = useSolidTheme()
  const providedWidth = useContext(DialogWidthContext)
  const hint = () => {
    const raw = props.hint ?? "Esc"
    if (dimensions().width < 44) return "Esc"
    const geometry = dialogGeometry(dimensions().width, dimensions().height, 56)
    const width = providedWidth ? providedWidth() : geometry.width
    const innerWidth = Math.max(12, width - 2 - geometry.paddingX * 2)
    return stringWidth(props.title) + stringWidth(raw) + 2 > innerWidth ? "Esc" : raw
  }
  return (
    <box
      width="100%"
      flexDirection="row"
      justifyContent="space-between"
      gap={1}
      flexShrink={0}
      marginBottom={1}
    >
      <text fg={colors.headerTitle} flexGrow={1} flexShrink={1} wrapMode="none">
        <strong>{props.title}</strong>
      </text>
      <text fg={colors.muted} flexShrink={0} wrapMode="none">{hint()}</text>
    </box>
  )
}

/** Shared header / body / footer chrome used by alert, confirm, prompt, and help. */
export function DialogLayout(
  props: ParentProps<{
    header: JSX.Element
    footer?: JSX.Element
  }>,
) {
  return (
    <box width="100%" flexDirection="column" gap={1} paddingBottom={1}>
      {props.header}
      <box width="100%" flexGrow={1} flexShrink={1}>
        {props.children}
      </box>
      {props.footer}
    </box>
  )
}

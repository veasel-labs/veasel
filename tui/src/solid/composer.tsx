/** @jsxImportSource @opentui/solid */
import { For, Show, batch, createEffect, createMemo, createSignal, onCleanup } from "solid-js"
import { useKeyboard, useTerminalDimensions } from "@opentui/solid"
import type { KeyEvent, PasteEvent, TextareaRenderable } from "@opentui/core"
import stringWidth from "string-width"
import {
  composerHeightForText,
  composerKeyBindings,
  composerMaxHeight,
} from "../composer-input"
import { pathMentionAt } from "../path-autocomplete"
import { skillMentionAt } from "../skill-autocomplete"
import type { SkillCatalogEntry } from "../skill-autocomplete"
import { completeSlashCommand } from "../slash-commands"
import type { SlashCompletionContext } from "../slash-commands"
import { useSolidTheme } from "./theme"
import { heroRoleGlyph } from "./component/precision-header"
import { truncateCellText } from "./text-fit"
import {
  acceptComposerAutocomplete,
  jumpComposerAutocomplete,
  moveComposerAutocomplete,
  resolveComposerAutocomplete,
  windowedComposerItems,
  type ComposerAutocompleteDismissed,
  type ComposerAutocompleteMenu,
} from "./composer-autocomplete"
import {
  formatMessageWithAttachments,
  normalizeAttachmentPath,
  resolveAttachmentPath,
  type ComposerAttachment,
} from "./composer-attachments"
import { resolveLiveSlash } from "./live-slash"
import {
  applyComposerReadlineKey,
  emptyComposerReadlineState,
  rememberReadlineSubmit,
  type ComposerReadlineState,
} from "./composer-readline"
import { sharedPathFrecencyStore } from "../path-frecency"

export type SolidComposerProps = {
  placeholder?: string
  focused?: boolean
  onSubmit?: (text: string) => void
  workspaceRoot?: string
  skills?: SkillCatalogEntry[]
  skillCatalogStatus?: string
  slashContext?: SlashCompletionContext
  listPaths?: (root: string) => string[]
  /** When this token changes, replace the composer draft (stash restore). */
  restoreToken?: { id: string; text: string }
  /** Latest draft text for stash / external observers. */
  onDraftChange?: (text: string) => void
  /** Staged local files / images (paths; text API mentions on submit). */
  attachments?: ComposerAttachment[]
  onRemoveAttachment?: (id: string) => void
  onPreviewAttachment?: (attachment: ComposerAttachment) => void
  /** When paste is a local filepath, stage it instead of inserting text. */
  onPathPaste?: (path: string) => boolean | void
  modelLabel?: string
  effortLabel?: string
  permissionMode?: string
  agentLabel?: string
  busy?: boolean
  onMenuOpenChange?: (open: boolean) => void
}

function kindTitle(kind: ComposerAutocompleteMenu["kind"]): string {
  if (kind === "path") return "paths"
  if (kind === "skill") return "skills"
  return "commands"
}

function accentColor(colors: ReturnType<typeof useSolidTheme>): string {
  return (colors as { accent?: string }).accent ?? colors.diffMeta
}

function permissionModeColor(mode: string, colors: ReturnType<typeof useSolidTheme>): string {
  if (mode === "bypass") return colors.statusError
  if (mode === "accept-edits") return colors.statusWarn
  if (mode === "plan") return accentColor(colors)
  return colors.muted
}

// Reactive multiline composer with `/` `@` `$` autocomplete (classic matchers).
export function SolidComposer(props: SolidComposerProps) {
  const colors = useSolidTheme()
  const dimensions = useTerminalDimensions()
  const [draft, setDraft] = createSignal("")
  const [caret, setCaret] = createSignal(0)
  const [selected, setSelected] = createSignal(0)
  const [dismissed, setDismissed] = createSignal<ComposerAutocompleteDismissed | undefined>(undefined)
  const [readline, setReadline] = createSignal<ComposerReadlineState>(emptyComposerReadlineState())
  const [areaHeight, setAreaHeight] = createSignal(1)
  let area: TextareaRenderable | undefined
  let lastRestoreId: string | undefined
  /** Token waiting for the textarea mount (home `/` race). */
  let pendingRestore: { id: string; text: string } | undefined

  const skills = () => props.skills ?? []
  const pathFrecency = sharedPathFrecencyStore()
  const isFocused = () => props.focused ?? true
  const dockBackground = () => (isFocused() ? colors.inputFocusBg : colors.inputBg)
  const dockBorderColor = () =>
    props.busy ? colors.localStatus : isFocused() ? colors.brand : colors.panelBorder
  const composerShortcutHint = () => {
    const cols = dimensions().width
    if (props.busy) return cols >= 52 ? "Esc cancel" : "Esc"
    if (cols >= 96) return "Enter send · / commands · @ files · Ctrl+P palette"
    if (cols >= 52) return "Enter send · / commands"
    return "↵ send · /"
  }

  const syncAreaHeight = (text: string) => {
    const virtualLines = area ? area.virtualLineCount : 0
    const next = Math.min(composerMaxHeight, Math.max(1, composerHeightForText(text), virtualLines))
    setAreaHeight(next)
    if (area) area.height = next
  }

  const applyRestore = (token: { id: string; text: string }) => {
    lastRestoreId = token.id
    pendingRestore = undefined
    setCaret(token.text.length)
    setDraft(token.text)
    setDismissed(undefined)
    setSelected(0)
    if (area) {
      area.setText(token.text)
      syncAreaHeight(token.text)
      area.cursorOffset = token.text.length
    } else {
      pendingRestore = token
      setAreaHeight(composerHeightForText(token.text))
    }
    props.onDraftChange?.(token.text)
  }

  createEffect(() => {
    const token = props.restoreToken
    if (!token || token.id === lastRestoreId) return
    applyRestore(token)
  })

  const menu = createMemo(() => {
    const value = draft()
    const cursor = caret()
    return resolveComposerAutocomplete({
      value,
      cursor,
      skills: skills(),
      slashContext: props.slashContext,
      workspaceRoot: props.workspaceRoot,
      listPaths: props.listPaths,
      pathFrecency,
      dismissed: dismissed(),
      selected: selected(),
    })
  })

  const visibleItems = createMemo(() => {
    const active = menu()
    return active ? windowedComposerItems(active) : []
  })

  createEffect(() => {
    props.onMenuOpenChange?.(Boolean(menu()))
  })

  onCleanup(() => {
    props.onMenuOpenChange?.(false)
  })

  const tooltipInnerWidth = () => Math.max(16, dimensions().width - 6)

  const menuNameColWidth = createMemo(() => {
    const items = visibleItems()
    if (items.length === 0) return 0
    const cap = Math.min(48, Math.max(20, Math.floor(tooltipInnerWidth() * 0.52)))
    return Math.min(cap, Math.max(...items.map((item) => stringWidth(item.name) + 2)))
  })

  const dockMetadata = createMemo(() => {
    const innerWidth = Math.max(16, dimensions().width - 4)
    const hint = composerShortcutHint()
    const totalLeftBudget = Math.max(0, innerWidth - stringWidth(hint) - 2)
    const mode = props.permissionMode?.trim() || ""
    const modePillWidth = mode ? stringWidth(mode) + 2 : 0
    const showPermission = Boolean(mode) && totalLeftBudget >= modePillWidth
    let remaining = totalLeftBudget - (showPermission ? modePillWidth : 0)

    const rawAgent = props.agentLabel?.trim() || ""
    const agentFull = rawAgent ? `${heroRoleGlyph(rawAgent)} ${rawAgent}` : ""
    const agentReserve = agentFull ? Math.min(stringWidth(agentFull), 14) : 0
    const agentGap = showPermission && agentFull ? 2 : 0
    const modelGap = (showPermission || agentFull) ? 2 : 0

    let modelText = ""
    if (props.modelLabel?.trim() && remaining > 6 + modelGap) {
      const reserveForAgent = agentFull && remaining > 16 + agentReserve + agentGap + modelGap
        ? agentReserve + agentGap
        : 0
      const budget = Math.max(6, remaining - modelGap - reserveForAgent)
      modelText = `◆ ${truncateCellText(props.modelLabel, budget - 2)}`
      remaining -= stringWidth(modelText) + (showPermission ? 2 : 0)
    }

    let agentText = ""
    if (agentFull && remaining >= 6 + agentGap) {
      const budget = remaining - (showPermission || modelText ? 2 : 0)
      if (budget >= 6) agentText = truncateCellText(agentFull, budget)
    }
    if (agentText) remaining -= stringWidth(agentText) + (showPermission || modelText ? 2 : 0)

    const rawEffort = props.effortLabel?.trim() || ""
    let effortText = ""
    if (rawEffort) {
      const effortGap = showPermission || modelText || agentText ? 2 : 0
      const effortWidth = stringWidth(rawEffort) + 2
      if (remaining >= effortWidth + effortGap) {
        effortText = rawEffort
      }
    }

    return {
      hint,
      modelText,
      effortText,
      permissionMode: showPermission ? mode : "",
      agentText,
    }
  })

  // When the menu is open, suspend textarea navigation bindings and claim Esc /
  // Tab / Enter so classic autocomplete chords win (OpenCode prompt traits pattern).
  createEffect(() => {
    if (!area) return
    if (menu()) {
      area.traits = {
        ...area.traits,
        capture: ["escape", "navigate", "submit", "tab"],
        suspend: true,
      }
      return
    }
    area.traits = {
      ...area.traits,
      capture: ["tab"],
      suspend: false,
    }
  })

  const applyEdit = (value: string, cursor: number) => {
    setCaret(cursor)
    if (!area) {
      setDraft(value)
      setAreaHeight(composerHeightForText(value))
      setDismissed(undefined)
      setSelected(0)
      return
    }
    area.setText(value)
    area.cursorOffset = cursor
    setDraft(value)
    syncAreaHeight(value)
    setDismissed(undefined)
    setSelected(0)
  }

  const clearComposer = () => {
    setCaret(0)
    area?.setText("")
    setDraft("")
    props.onDraftChange?.("")
    setSelected(0)
    setDismissed(undefined)
    syncAreaHeight("")
  }

  const attachments = () => props.attachments ?? []

  const send = (text: string) => {
    const payload = formatMessageWithAttachments(text, attachments())
    if (!payload.trim()) return
    setReadline((current) => rememberReadlineSubmit(current, payload))
    // A synchronous refusal may restore the draft through restoreToken. Flush
    // that effect after clearing, so the accepted submit path cannot erase it.
    batch(() => {
      props.onSubmit?.(payload)
      clearComposer()
    })
  }

  const accept = (mode: "tab" | "enter"): boolean => {
    const value = area?.plainText ?? draft()
    const cursor = area?.cursorOffset ?? value.length
    const active = menu()
    if (!active) return false
    // Prefer an already-typed runnable LiveApp slash over a fuzzy description
    // hit (e.g. `/status` must not become `/patches` via "filter by … status").
    if (mode === "enter" && active.kind === "slash") {
      const trimmed = value.trimEnd()
      const action = resolveLiveSlash(trimmed)
      if (
        action.kind !== "passthrough"
        && action.kind !== "unknown"
        && action.kind !== "unsupported"
      ) {
        send(trimmed)
        return true
      }
    }
    const result = acceptComposerAutocomplete({
      value,
      cursor,
      skills: skills(),
      slashContext: props.slashContext,
      workspaceRoot: props.workspaceRoot,
      listPaths: props.listPaths,
      pathFrecency,
      selected: active.selected,
    })
    if (!result) {
      // Already-complete runnable slash: Enter submits the draft.
      if (mode === "enter" && active.kind === "slash") {
        send(value.trimEnd())
        return true
      }
      return false
    }
    if (result.submit && mode === "enter") {
      applyEdit(result.value, result.cursor)
      send(result.value.trimEnd())
      return true
    }
    applyEdit(result.value, result.cursor)
    return true
  }

  const submit = () => {
    // Textarea Enter binding; when the menu is open, accept instead of send.
    if (menu()) {
      accept("enter")
      return
    }
    send((area?.plainText ?? draft()).trimEnd())
  }

  const handlePaste = (event: PasteEvent) => {
    if (!props.onPathPaste) return
    const text = new TextDecoder().decode(event.bytes).replace(/[\x00-\x1f\x7f-\x9f]/g, "")
    // Only intercept paste when the clipboard looks like a single local path.
    if (!normalizeAttachmentPath(text)) return
    const resolved = resolveAttachmentPath(text, { cwd: props.workspaceRoot })
    if (!resolved) return
    props.onPathPaste(resolved)
    event.preventDefault()
    event.stopPropagation()
  }

  useKeyboard((key: KeyEvent) => {
    if (!(props.focused ?? true)) return
    const active = menu()

    const consume = () => {
      key.preventDefault()
      key.stopPropagation()
    }

    if (active) {
      if (key.name === "left" || key.name === "right") {
        consume()
        const options = { select: key.shift }
        if (key.ctrl || key.meta) {
          if (key.name === "left") area?.moveWordBackward(options)
          else area?.moveWordForward(options)
        } else {
          if (key.name === "left") area?.moveCursorLeft(options)
          else area?.moveCursorRight(options)
        }
        if (area) setCaret(area.cursorOffset)
        return
      }
      if (
        (key.name === "backspace" && !key.ctrl && !key.meta)
        || (key.ctrl && key.name === "h" && !key.meta)
      ) {
        consume()
        if (area) {
          area.deleteCharBackward()
          const next = area.plainText
          setDraft(next)
          setCaret(area.cursorOffset)
          syncAreaHeight(next)
          setSelected(0)
          props.onDraftChange?.(next)
        }
        return
      }
      if (
        (key.name === "delete" && !key.ctrl && !key.meta)
        || (key.ctrl && key.name === "d" && !key.meta)
      ) {
        consume()
        if (area) {
          area.deleteChar()
          const next = area.plainText
          setDraft(next)
          setCaret(area.cursorOffset)
          syncAreaHeight(next)
          setSelected(0)
          props.onDraftChange?.(next)
        }
        return
      }
      if (key.name === "down") {
        consume()
        setSelected((current) => moveComposerAutocomplete(current, 1, active.items.length))
        return
      }
      if (key.name === "up" || (key.name === "tab" && key.shift)) {
        consume()
        setSelected((current) => moveComposerAutocomplete(current, -1, active.items.length))
        return
      }
      if (key.name === "tab" && !key.shift) {
        consume()
        // Tab completes; once completed, further Tabs cycle (classic parity).
        if (isAlreadyCompleted(active, area?.plainText ?? draft(), area?.cursorOffset ?? draft().length) && active.items.length > 1) {
          setSelected((current) => moveComposerAutocomplete(current, 1, active.items.length))
          return
        }
        accept("tab")
        return
      }
      if ((key.name === "home" || key.name === "end") && !key.ctrl && !key.meta) {
        consume()
        const options = { select: key.shift }
        if (key.name === "home") area?.gotoLineHome(options)
        else area?.gotoLineEnd(options)
        if (area) setCaret(area.cursorOffset)
        return
      }
      if (key.name === "pageup") {
        consume()
        setSelected((current) => jumpComposerAutocomplete(current, active.items.length, "pageup"))
        return
      }
      if (key.name === "pagedown") {
        consume()
        setSelected((current) => jumpComposerAutocomplete(current, active.items.length, "pagedown"))
        return
      }
      if (key.name === "escape") {
        consume()
        setDismissed({ kind: active.kind, value: area?.plainText ?? draft() })
        return
      }
      if (key.name === "return" || key.name === "kpenter") {
        // Prefer keyboard path so textarea submit does not double-fire.
        consume()
        accept("enter")
        return
      }
    }

    // Readline editing chords (and ↑↓ prompt history when autocomplete is closed).
    const value = area?.plainText ?? draft()
    const cursor = area?.cursorOffset ?? value.length
    const result = applyComposerReadlineKey(
      { ...readline(), value, cursor },
      {
        name: key.name,
        ctrl: key.ctrl,
        meta: key.meta,
        shift: key.shift,
        sequence: key.sequence,
      },
    )
    if (result.kind === "ignore") return
    consume()
    setReadline(result.state)
    applyEdit(result.state.value, result.state.cursor)
    props.onDraftChange?.(result.state.value)
  })

  return (
    <box width="100%" flexShrink={0} flexDirection="column" gap={0}>
      <Show when={(props.focused ?? true) && props.skillCatalogStatus && skillMentionAt(draft(), area?.cursorOffset ?? draft().length)}>
        <text fg={colors.muted}>{props.skillCatalogStatus}</text>
      </Show>
      <Show when={menu()}>
        {(active) => (
          <box
            width="100%"
            border
            borderStyle="rounded"
            borderColor={colors.hearthBorder}
            backgroundColor={colors.panelBg}
            paddingLeft={1}
            paddingRight={1}
            paddingTop={0}
            paddingBottom={0}
            title={` ${kindTitle(active().kind)} `}
            titleColor={colors.hearthAccent}
            flexDirection="column"
          >
            <For each={visibleItems()}>
              {(item, index) => {
                const absolute = () => active().window.start + index()
                const isSelected = () => absolute() === active().selected
                const nameCol = () => menuNameColWidth()
                const nameBudget = () => Math.max(8, nameCol() - 2)
                const descBudget = () => Math.max(8, tooltipInnerWidth() - nameCol() - 2)
                const displayName = () =>
                  truncateCellText(item.name, nameBudget(), {
                    mode: active().kind === "path" ? "middle" : "end",
                  })
                const displayDescription = () =>
                  truncateCellText(item.description, descBudget())
                return (
                  <box
                    width="100%"
                    flexDirection="row"
                    gap={2}
                    backgroundColor={isSelected() ? colors.inputFocusBg : colors.panelBg}
                    paddingLeft={1}
                    paddingRight={1}
                    overflow="hidden"
                  >
                    <box width={nameCol()} flexShrink={0}>
                      <Show
                        when={isSelected()}
                        fallback={
                          <text fg={colors.body} wrapMode="none">
                            {`  ${displayName()}`}
                          </text>
                        }
                      >
                        <text fg={colors.brand} wrapMode="none">
                          <strong>{`▸ ${displayName()}`}</strong>
                        </text>
                      </Show>
                    </box>
                    <text fg={colors.muted} flexShrink={1} wrapMode="none" overflow="hidden">
                      {displayDescription()}
                    </text>
                  </box>
                )
              }}
            </For>
            <box paddingLeft={1} paddingRight={1} overflow="hidden">
              <text fg={colors.muted} wrapMode="none">
                {truncateCellText(active().footer, tooltipInnerWidth())}
              </text>
            </box>
          </box>
        )}
      </Show>
      <Show when={attachments().length > 0}>
        <box
          width="100%"
          flexShrink={0}
          flexDirection="row"
          justifyContent="space-between"
          alignItems="center"
          gap={2}
          border={["left"]}
          borderColor={accentColor(colors)}
          backgroundColor={colors.panelBg}
          paddingLeft={1}
          paddingRight={1}
        >
          <box flexDirection="row" gap={1} flexShrink={1} overflow="hidden">
            <For each={attachments()}>
              {(item) => (
                <box flexDirection="row" gap={1} flexShrink={0}>
                  <box onMouseUp={() => props.onPreviewAttachment?.(item)}>
                    <text fg={colors.body} wrapMode="none">
                      {`@${item.name}`}
                    </text>
                  </box>
                  <box onMouseUp={() => props.onRemoveAttachment?.(item.id)}>
                    <text fg={colors.muted} wrapMode="none">
                      ✕
                    </text>
                  </box>
                </box>
              )}
            </For>
          </box>
          <box flexShrink={0}>
            <text fg={colors.muted} wrapMode="none">
              Ctrl+Shift+X clear
            </text>
          </box>
        </box>
      </Show>
      <box
        width="100%"
        flexShrink={0}
        flexDirection="column"
        border
        borderStyle="rounded"
        borderColor={dockBorderColor()}
        backgroundColor={dockBackground()}
        paddingLeft={1}
        paddingRight={1}
        paddingTop={0}
        paddingBottom={0}
      >
        <box flexDirection="row" gap={1} width="100%">
          <text fg={isFocused() ? colors.brand : colors.muted} flexShrink={0} wrapMode="none">
            <strong>›</strong>
          </text>
          <textarea
            ref={(next: TextareaRenderable) => {
              area = next
              // Home `/` opens the composer and sets restoreToken before the
              // textarea exists; flush so `/connect` is not submitted as `connect`.
              if (next && pendingRestore) {
                const token = pendingRestore
                pendingRestore = undefined
                next.setText(token.text)
                syncAreaHeight(token.text)
                next.cursorOffset = token.text.length
                setDraft(token.text)
                props.onDraftChange?.(token.text)
              }
            }}
            flexGrow={1}
            minHeight={1}
            maxHeight={composerMaxHeight}
            height={areaHeight()}
            wrapMode="word"
            focused={isFocused()}
            placeholder={
              props.placeholder ?? "Message Veasel…  (/ commands · @ files · $ skills)"
            }
            placeholderColor={colors.muted}
            textColor={colors.inputText}
            focusedTextColor={colors.inputText}
            backgroundColor={dockBackground()}
            focusedBackgroundColor={colors.inputFocusBg}
            cursorColor={colors.cursor}
            keyBindings={composerKeyBindings}
            onPaste={handlePaste}
            onCursorChange={() => {
              const next = area?.cursorOffset ?? 0
              if (next === caret()) return
              setCaret(next)
              setSelected(0)
              const prior = dismissed()
              if (prior && prior.kind !== "slash") setDismissed(undefined)
            }}
            onContentChange={() => {
              const next = area?.plainText ?? ""
              setDraft(next)
              props.onDraftChange?.(next)
              syncAreaHeight(next)
              const prior = dismissed()
              if (prior && prior.value !== next) setDismissed(undefined)
              setSelected(0)
            }}
            onSubmit={submit}
          />
        </box>
        <box
          width="100%"
          flexDirection="row"
          justifyContent="space-between"
          alignItems="center"
          gap={2}
        >
          <box flexDirection="row" gap={2} flexShrink={1} overflow="hidden">
            <Show when={dockMetadata().modelText}>
              {(label) => (
                <text fg={colors.brand} wrapMode="none" flexShrink={0}>
                  {label()}
                </text>
              )}
            </Show>
            <Show when={dockMetadata().effortText}>
              {(label) => (
                <box backgroundColor={colors.panelBg} paddingLeft={1} paddingRight={1} flexShrink={0}>
                  <text fg={colors.hearthAccent} wrapMode="none">
                    {label()}
                  </text>
                </box>
              )}
            </Show>
            <Show when={dockMetadata().permissionMode}>
              {(mode) => (
                <box backgroundColor={colors.panelBg} paddingLeft={1} paddingRight={1} flexShrink={0}>
                  <text fg={permissionModeColor(mode(), colors)} wrapMode="none">
                    {mode()}
                  </text>
                </box>
              )}
            </Show>
            <Show when={dockMetadata().agentText}>
              {(label) => (
                <text fg={colors.hearthAccent} wrapMode="none" flexShrink={0}>
                  {label()}
                </text>
              )}
            </Show>
          </box>
          <box flexShrink={0}>
            <text fg={colors.muted} wrapMode="none">
              {dockMetadata().hint}
            </text>
          </box>
        </box>
      </box>
    </box>
  )
}

function isAlreadyCompleted(
  menu: ComposerAutocompleteMenu,
  value: string,
  cursor: number,
): boolean {
  const item = menu.items[menu.selected]
  if (!item) return false
  if (menu.kind === "slash") {
    return value.trim() === completeSlashCommand({
      name: item.name,
      insert: item.insert,
      usage: item.usage,
    }).trim()
  }
  if (menu.kind === "path") {
    const mention = pathMentionAt(value, cursor)
    return Boolean(mention && mention.query === item.name.replace(/^@/, ""))
  }
  const mention = skillMentionAt(value, cursor)
  return Boolean(mention && mention.query === item.name.replace(/^\$/, ""))
}

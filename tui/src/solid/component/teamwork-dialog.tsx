/** @jsxImportSource @opentui/solid */
import { For, Show, createEffect, createMemo, createSignal, on, onCleanup, onMount } from "solid-js"
import { useKeyboard, useTerminalDimensions } from "@opentui/solid"
import type { InputRenderable, KeyEvent, ScrollBoxRenderable } from "@opentui/core"
import type {
  ApiTeamworkIntegrateResponse,
  ApiTeamworkInterviewAnswer,
  ApiTeamworkRunSnapshot,
  VeaselApiClient,
} from "../../api-client"
import { prefersReducedMotion } from "../../reduced-motion"
import { DialogHeader, DialogLayout, useDialog, type DialogHost } from "../ui/dialog"
import { dialogGeometry } from "../ui/dialog-layout"
import { scrollBoxMovement } from "../ui/list-navigation"
import { themedScrollbarOptions, useSolidTheme } from "../theme"
import {
  formatTeamworkBoardLine,
  formatTeamworkMemberLine,
  formatTeamworkTaskLine,
  isTeamworkActiveStatus,
  teamworkCanIntegrate,
  teamworkPhaseBadge,
  teamworkStatusGlyph,
} from "../teamwork"

export type TeamworkLaunchDialogProps = {
  initialPrompt?: string
  initialSkipInterview?: boolean
  onLaunch: (input: { prompt: string; skipInterview: boolean }) => void
  onCancel?: () => void
}

export function TeamworkLaunchDialog(props: TeamworkLaunchDialogProps) {
  const colors = useSolidTheme()
  const dialog = useDialog()
  const [prompt, setPrompt] = createSignal(props.initialPrompt ?? "")
  const [skipInterview, setSkipInterview] = createSignal(Boolean(props.initialSkipInterview))
  const [error, setError] = createSignal<string>()
  let goalInput: InputRenderable | undefined

  const submit = (overrideSkip?: boolean) => {
    const trimmed = prompt().trim()
    if (!trimmed) {
      setError("Enter a goal to start Teamwork.")
      return
    }
    const skip = overrideSkip ?? skipInterview()
    dialog.clear()
    props.onLaunch({ prompt: trimmed, skipInterview: skip })
  }

  const cancel = () => {
    props.onCancel?.()
    dialog.clear()
  }

  onMount(() => {
    queueMicrotask(() => goalInput?.focus())
  })

  useKeyboard((key: KeyEvent) => {
    if (key.name === "tab") {
      key.preventDefault()
      setSkipInterview((prev) => !prev)
      return
    }
    if (key.ctrl && key.name === "s" && !key.meta) {
      key.preventDefault()
      submit(true)
      return
    }
    if (key.name === "return" || key.name === "kpenter") {
      key.preventDefault()
      submit()
      return
    }
    if (key.name === "escape") {
      key.preventDefault()
      cancel()
    }
  })

  return (
    <DialogLayout
      header={<DialogHeader title="Start Teamwork" hint="Enter · Ctrl+S skip · Esc" />}
      footer={
        <box flexDirection="row" flexWrap="wrap" justifyContent="flex-end" gap={1}>
          <box
            paddingLeft={1}
            paddingRight={1}
            flexShrink={0}
            backgroundColor={!skipInterview() ? colors.inputFocusBg : colors.inputBg}
            onMouseUp={() => submit(false)}
          >
            <text fg={!skipInterview() ? colors.brand : colors.muted} wrapMode="none">
              [Enter] Start with Interview
            </text>
          </box>
          <box
            paddingLeft={1}
            paddingRight={1}
            flexShrink={0}
            backgroundColor={skipInterview() ? colors.inputFocusBg : colors.inputBg}
            onMouseUp={() => submit(true)}
          >
            <text fg={skipInterview() ? colors.brand : colors.muted} wrapMode="none">
              [Ctrl+S] Skip Interview & Launch
            </text>
          </box>
        </box>
      }
    >
      <box width="100%" flexDirection="column" gap={1}>
        <text fg={colors.muted}>
          Describe the goal for the team. A brief scoping interview clarifies constraints before planning, or Tab/Ctrl+S skips directly to launch.
        </text>
        <input
          ref={(next: InputRenderable) => {
            goalInput = next
          }}
          width="100%"
          focused={true}
          value={prompt()}
          placeholder="e.g. Add OAuth PKCE support with unit and integration tests"
          placeholderColor={colors.muted}
          textColor={colors.inputText}
          focusedTextColor={colors.inputText}
          backgroundColor={colors.inputBg}
          focusedBackgroundColor={colors.inputFocusBg}
          cursorColor={colors.cursor}
          onInput={(value: string) => {
            setPrompt(value)
            if (error()) setError(undefined)
          }}
        />
        <Show when={error()}>
          {(msg) => <text fg={colors.statusWarn}>{msg()}</text>}
        </Show>
      </box>
    </DialogLayout>
  )
}

export function openTeamworkLaunchDialog(dialog: DialogHost, props: TeamworkLaunchDialogProps) {
  dialog.replace(() => <TeamworkLaunchDialog {...props} />, {
    size: "large",
  })
}

export type TeamworkInterviewDialogProps = {
  api: VeaselApiClient
  sessionId: string
  initialSnapshot: ApiTeamworkRunSnapshot
  subscribeRefresh?: (listener: (teamId: string) => void) => () => void
  onTransitionToStatus: (snapshot: ApiTeamworkRunSnapshot) => void
  onCancelled?: (snapshot: ApiTeamworkRunSnapshot) => void
  onSnapshotChange?: (snapshot: ApiTeamworkRunSnapshot) => void
  onClose?: () => void
}

export function TeamworkInterviewDialog(props: TeamworkInterviewDialogProps) {
  const colors = useSolidTheme()
  const dialog = useDialog()
  const dimensions = useTerminalDimensions()
  const reducedMotion = prefersReducedMotion()
  const [snapshot, setSnapshot] = createSignal<ApiTeamworkRunSnapshot>(props.initialSnapshot)
  const [answers, setAnswers] = createSignal<Record<string, string>>({})
  const [additionalNotes, setAdditionalNotes] = createSignal("")
  const [activeField, setActiveField] = createSignal(0)
  const [busy, setBusy] = createSignal(false)
  const [actionError, setActionError] = createSignal<string>()
  const [spinnerFrame, setSpinnerFrame] = createSignal(0)
  const inputRefs: Array<InputRenderable | undefined> = []
  let interviewScroll: ScrollBoxRenderable | undefined
  let disposed = false
  let transitioned = false
  let pollTimer: ReturnType<typeof setTimeout> | undefined

  if (!reducedMotion) {
    const spinner = setInterval(() => {
      if (!disposed) setSpinnerFrame((frame) => (frame + 1) % 3)
    }, 350)
    onCleanup(() => clearInterval(spinner))
  }

  const spinnerGlyph = () => {
    if (reducedMotion) return "◌"
    return ["◌", "◍", "○"][spinnerFrame()] ?? "◌"
  }

  const questions = createMemo(() => snapshot().interview.questions ?? [])
  const fieldCount = createMemo(() => questions().length + 1)

  const needsInterviewPoll = (snap: ApiTeamworkRunSnapshot) =>
    snap.run.status === "interviewing" && snap.interview.generating

  const scheduleInterviewPoll = (snap: ApiTeamworkRunSnapshot) => {
    if (pollTimer) {
      clearTimeout(pollTimer)
      pollTimer = undefined
    }
    if (!disposed && !transitioned && needsInterviewPoll(snap)) {
      pollTimer = setTimeout(() => void refresh(), 2000)
    }
  }

  createEffect(
    on(
      () => [activeField(), snapshot().interview.generating, busy(), questions().length] as const,
      ([field, generating, isBusy, qLen]) => {
        const total = qLen + 1
        const idx = Math.min(field, Math.max(0, total - 1))
        if (idx !== field) setActiveField(idx)
        if (!generating && !isBusy) {
          queueMicrotask(() => {
            if (disposed) return
            const target = inputRefs[idx]
            if (target && !target.isDestroyed) target.focus()
          })
        }
      },
    ),
  )

  const interviewStateChanged = (prev: ApiTeamworkRunSnapshot, next: ApiTeamworkRunSnapshot) => {
    if (prev.run.status !== next.run.status) return true
    if (prev.run.goal !== next.run.goal) return true
    if (prev.run.error !== next.run.error) return true
    if (prev.interview.generating !== next.interview.generating) return true
    if (prev.interview.round !== next.interview.round) return true
    if (prev.interview.max_rounds !== next.interview.max_rounds) return true
    if (prev.interview.ready_to_launch !== next.interview.ready_to_launch) return true
    if (prev.interview.error !== next.interview.error) return true
    if (JSON.stringify(prev.interview.questions) !== JSON.stringify(next.interview.questions)) return true
    if (JSON.stringify(prev.interview.answers) !== JSON.stringify(next.interview.answers)) return true
    return false
  }

  const applySnapshot = (next: ApiTeamworkRunSnapshot) => {
    if (disposed || transitioned) return
    const current = snapshot()
    if (interviewStateChanged(current, next)) {
      setSnapshot(next)
      props.onSnapshotChange?.(next)
    }
    if (next.run.status === "cancelled") {
      transitioned = true
      if (pollTimer) {
        clearTimeout(pollTimer)
        pollTimer = undefined
      }
      dialog.clear()
      props.onCancelled?.(next)
      return
    }
    if (next.run.status !== "interviewing") {
      transitioned = true
      if (pollTimer) {
        clearTimeout(pollTimer)
        pollTimer = undefined
      }
      props.onTransitionToStatus(next)
      return
    }
    scheduleInterviewPoll(next)
  }

  const refresh = async () => {
    if (disposed || transitioned) return
    try {
      const next = await props.api.getTeamwork(props.sessionId, snapshot().run.id)
      applySnapshot(next)
    } catch {
      scheduleInterviewPoll(snapshot())
    }
  }

  onMount(() => {
    const unsubscribe = props.subscribeRefresh?.((teamId) => {
      if (teamId === snapshot().run.id) void refresh()
    })
    scheduleInterviewPoll(snapshot())
    onCleanup(() => {
      disposed = true
      if (pollTimer) clearTimeout(pollTimer)
      unsubscribe?.()
    })
  })

  const collectAnswers = (): ApiTeamworkInterviewAnswer[] => {
    const map = answers()
    const items: ApiTeamworkInterviewAnswer[] = []
    for (const q of questions()) {
      const value = (map[q.id] ?? "").trim()
      if (value) items.push({ question_id: q.id, answer: value })
    }
    return items
  }

  const skipAndLaunch = async () => {
    if (busy() || transitioned) return
    setBusy(true)
    setActionError(undefined)
    try {
      const next = await props.api.submitTeamworkInterview(props.sessionId, snapshot().run.id, {
        action: "skip",
        additional_notes: additionalNotes().trim() || undefined,
      })
      applySnapshot(next)
    } catch (error) {
      if (!disposed) setActionError(error instanceof Error ? error.message : "Failed to skip interview")
    } finally {
      if (!disposed) setBusy(false)
    }
  }

  const launchTeam = async () => {
    if (busy() || transitioned) return
    setBusy(true)
    setActionError(undefined)
    try {
      const next = await props.api.submitTeamworkInterview(props.sessionId, snapshot().run.id, {
        action: "launch",
        answers: collectAnswers(),
        additional_notes: additionalNotes().trim() || undefined,
      })
      applySnapshot(next)
    } catch (error) {
      if (!disposed) setActionError(error instanceof Error ? error.message : "Failed to launch team")
    } finally {
      if (!disposed) setBusy(false)
    }
  }

  const submitAnswers = async () => {
    if (busy() || transitioned) return
    const collected = collectAnswers()
    const notes = additionalNotes().trim()
    if (collected.length === 0 && !notes) {
      setActionError("Answer at least one question, add notes, or choose Skip & Launch.")
      return
    }
    setBusy(true)
    setActionError(undefined)
    try {
      const next = await props.api.submitTeamworkInterview(props.sessionId, snapshot().run.id, {
        action: "answer",
        answers: collected,
        additional_notes: notes || undefined,
      })
      setAnswers({})
      setAdditionalNotes("")
      setActiveField(0)
      applySnapshot(next)
    } catch (error) {
      if (!disposed) setActionError(error instanceof Error ? error.message : "Failed to submit answers")
    } finally {
      if (!disposed) setBusy(false)
    }
  }

  const cancelTeam = async () => {
    if (busy() || transitioned) return
    setBusy(true)
    setActionError(undefined)
    try {
      const next = await props.api.cancelTeamwork(props.sessionId, snapshot().run.id)
      applySnapshot(next)
    } catch (error) {
      if (!disposed) {
        setActionError(error instanceof Error ? error.message : "Failed to cancel teamwork run")
      }
    } finally {
      if (!disposed) setBusy(false)
    }
  }

  useKeyboard((key: KeyEvent) => {
    const current = snapshot()
    if (current.interview.generating) {
      if ((key.name === "s" || (key.ctrl && key.name === "s")) && !key.meta) {
        key.preventDefault()
        void skipAndLaunch()
        return
      }
      if ((key.name === "c" || (key.ctrl && key.name === "x")) && !key.meta) {
        key.preventDefault()
        void cancelTeam()
        return
      }
      if (key.name === "escape") {
        key.preventDefault()
        if (!current.interview.error) {
          void cancelTeam()
        } else {
          dialog.clear()
        }
        return
      }
      return
    }

    if (current.interview.error && questions().length === 0) {
      if (key.ctrl && key.name === "s" && !key.meta) {
        key.preventDefault()
        void skipAndLaunch()
        return
      }
      if (key.name === "escape") {
        key.preventDefault()
        dialog.clear()
        return
      }
    }

    if (key.ctrl && key.name === "s" && !key.meta) {
      key.preventDefault()
      void skipAndLaunch()
      return
    }
    if (key.ctrl && key.name === "l" && !key.meta) {
      key.preventDefault()
      void launchTeam()
      return
    }
    if ((key.ctrl || key.meta) && /^[1-9]$/.test(key.name)) {
      const q = questions()[activeField()]
      const option = q?.options?.[Number(key.name) - 1]
      if (q && option) {
        key.preventDefault()
        setAnswers((prev) => ({ ...prev, [q.id]: option.label }))
        setActionError(undefined)
        return
      }
    }
    if ((key.name === "pageup" || key.name === "ppage" || key.name === "kppageup") && !key.ctrl && !key.meta && !key.shift) {
      key.preventDefault()
      interviewScroll?.scrollBy(-Math.max(1, scrollHeight() - 1))
      return
    }
    if ((key.name === "pagedown" || key.name === "npage" || key.name === "kppagedown") && !key.ctrl && !key.meta && !key.shift) {
      key.preventDefault()
      interviewScroll?.scrollBy(Math.max(1, scrollHeight() - 1))
      return
    }
    if (key.name === "tab" || key.name === "down") {
      key.preventDefault()
      const total = fieldCount()
      setActiveField((index) => (key.shift ? (index - 1 + total) % total : (index + 1) % total))
      return
    }
    if (key.name === "up") {
      key.preventDefault()
      const total = fieldCount()
      setActiveField((index) => (index - 1 + total) % total)
      return
    }
    if (key.name === "return" || key.name === "kpenter") {
      key.preventDefault()
      if (current.interview.ready_to_launch || questions().length === 0) {
        void launchTeam()
      } else {
        void submitAnswers()
      }
    }
  })

  const scrollHeight = () => Math.max(4, dialogGeometry(dimensions().width, dimensions().height, 72).contentHeight - 10)

  return (
    <DialogLayout
      header={
        <DialogHeader
          title={`Teamwork · Interview (Round ${snapshot().interview.round}/${snapshot().interview.max_rounds || 2})`}
          hint={snapshot().interview.generating ? "S skip · Esc cancel" : "Enter submit · Ctrl+L launch · Ctrl+S skip"}
        />
      }
      footer={
        <Show
          when={!snapshot().interview.generating}
          fallback={
            <box flexDirection="row" flexWrap="wrap" justifyContent="flex-end" gap={1}>
              <box paddingLeft={1} paddingRight={1} flexShrink={0} backgroundColor={colors.inputFocusBg} onMouseUp={() => void skipAndLaunch()}>
                <text fg={colors.brand} wrapMode="none">[S] Skip Interview & Launch Now</text>
              </box>
              <box paddingLeft={1} paddingRight={1} flexShrink={0} backgroundColor={colors.inputBg} onMouseUp={() => void cancelTeam()}>
                <text fg={colors.muted} wrapMode="none">[Esc] Cancel Team</text>
              </box>
            </box>
          }
        >
          <box flexDirection="row" flexWrap="wrap" justifyContent="flex-end" gap={1}>
            <Show when={questions().length > 0 && !snapshot().interview.ready_to_launch}>
              <box paddingLeft={1} paddingRight={1} flexShrink={0} backgroundColor={colors.inputFocusBg} onMouseUp={() => void submitAnswers()}>
                <text fg={colors.brand} wrapMode="none">[Enter] Submit Answers</text>
              </box>
            </Show>
            <box
              paddingLeft={1}
              paddingRight={1}
              flexShrink={0}
              backgroundColor={snapshot().interview.ready_to_launch ? colors.inputFocusBg : colors.inputBg}
              onMouseUp={() => void launchTeam()}
            >
              <text fg={snapshot().interview.ready_to_launch ? colors.brand : colors.body} wrapMode="none">
                [Ctrl+L] Launch Team
              </text>
            </box>
            <box paddingLeft={1} paddingRight={1} flexShrink={0} backgroundColor={colors.inputBg} onMouseUp={() => void skipAndLaunch()}>
              <text fg={colors.muted} wrapMode="none">[Ctrl+S] Skip & Launch</text>
            </box>
          </box>
        </Show>
      }
    >
      <box width="100%" flexDirection="column" gap={1}>
        <text fg={colors.body} wrapMode="word" flexShrink={0}>
          <strong>Goal: </strong>
          {snapshot().run.goal}
        </text>

        <Show when={snapshot().interview.error}>
          {(err) => (
            <text fg={colors.statusError} wrapMode="word" flexShrink={0}>
              ▲ {err()} - use [Ctrl+S] Skip & Launch or [Esc] Close.
            </text>
          )}
        </Show>

        <Show when={actionError()}>
          {(err) => <text fg={colors.statusWarn} wrapMode="word" flexShrink={0}>{err()}</text>}
        </Show>

        <Show
          when={!snapshot().interview.generating}
          fallback={
            <box flexDirection="column" gap={1}>
              <text fg={colors.brand}>{spinnerGlyph()} Preparing scoping questions…</text>
              <text fg={colors.muted}>
                Analyzing your goal for ambiguities. Press S to skip the interview and launch immediately, or Esc to cancel.
              </text>
            </box>
          }
        >
          <scrollbox
            ref={(next: ScrollBoxRenderable) => {
              interviewScroll = next
            }}
            width="100%"
            maxHeight={scrollHeight()}
            stickyScroll={false}
            verticalScrollbarOptions={themedScrollbarOptions(colors, "panel")}
          >
            <box width="100%" flexDirection="column" gap={1}>
              <Show when={snapshot().interview.ready_to_launch}>
                <text fg={colors.statusOk}>
                  ● Scoping brief is ready; press Enter or Ctrl+L to Launch Team.
                </text>
              </Show>
              <For each={questions()}>
                {(question, index) => {
                  const isActive = () => activeField() === index()
                  const currentValue = () => answers()[question.id] ?? ""
                  return (
                    <box width="100%" flexDirection="column" gap={0}>
                      <text fg={isActive() ? colors.brand : colors.headerTitle} wrapMode="word">
                        <strong>{index() + 1}. {question.header}:</strong> {question.question}
                      </text>
                      <Show when={question.options && question.options.length > 0}>
                        <box flexDirection="row" flexWrap="wrap" gap={1}>
                          <For each={question.options}>
                            {(option, optIdx) => {
                              const picked = () => currentValue() === option.label
                              return (
                                <box
                                  paddingLeft={1}
                                  paddingRight={1}
                                  backgroundColor={picked() ? colors.inputFocusBg : colors.inputBg}
                                  onMouseUp={() => {
                                    setActiveField(index())
                                    setAnswers((prev) => ({ ...prev, [question.id]: option.label }))
                                    setActionError(undefined)
                                  }}
                                >
                                  <text fg={picked() ? colors.brand : colors.muted}>
                                    [{optIdx() + 1}] {option.label}
                                  </text>
                                </box>
                              )
                            }}
                          </For>
                        </box>
                      </Show>
                      <input
                        ref={(el: InputRenderable) => {
                          inputRefs[index()] = el
                        }}
                        width="100%"
                        focused={isActive() && !busy()}
                        value={currentValue()}
                        placeholder={question.options?.length ? "Pick option or type answer…" : "Type your answer…"}
                        placeholderColor={colors.muted}
                        textColor={colors.inputText}
                        focusedTextColor={colors.inputText}
                        backgroundColor={colors.inputBg}
                        focusedBackgroundColor={colors.inputFocusBg}
                        cursorColor={colors.cursor}
                        onInput={(value: string) => {
                          setAnswers((prev) => ({ ...prev, [question.id]: value }))
                          setActionError(undefined)
                        }}
                      />
                    </box>
                  )
                }}
              </For>
              <box width="100%" flexDirection="column" gap={0}>
                <text fg={activeField() === questions().length ? colors.brand : colors.muted}>
                  Additional notes (optional)
                </text>
                <input
                  ref={(el: InputRenderable) => {
                    inputRefs[questions().length] = el
                  }}
                  width="100%"
                  focused={activeField() === questions().length && !busy()}
                  value={additionalNotes()}
                  placeholder="Constraints, paths to avoid, verification commands…"
                  placeholderColor={colors.muted}
                  textColor={colors.inputText}
                  focusedTextColor={colors.inputText}
                  backgroundColor={colors.inputBg}
                  focusedBackgroundColor={colors.inputFocusBg}
                  cursorColor={colors.cursor}
                  onInput={(value: string) => setAdditionalNotes(value)}
                />
              </box>
            </box>
          </scrollbox>
        </Show>
      </box>
    </DialogLayout>
  )
}

export function openTeamworkInterviewDialog(dialog: DialogHost, props: TeamworkInterviewDialogProps) {
  dialog.replace(() => <TeamworkInterviewDialog {...props} />, {
    size: "large",
    onClose: props.onClose,
  })
}

export type TeamworkStatusDialogProps = {
  api: VeaselApiClient
  sessionId: string
  initialSnapshot: ApiTeamworkRunSnapshot
  subscribeRefresh?: (listener: (teamId: string) => void) => () => void
  onResumeInterview?: (snapshot: ApiTeamworkRunSnapshot) => void
  onOpenReviewPanel?: (result: ApiTeamworkIntegrateResponse) => void
  onSnapshotChange?: (snapshot: ApiTeamworkRunSnapshot) => void
  onClose?: () => void
}

type TeamworkStatusTab = "all" | "members" | "tasks" | "board"

const TEAMWORK_TABS: readonly TeamworkStatusTab[] = ["all", "members", "tasks", "board"]

export function TeamworkStatusDialog(props: TeamworkStatusDialogProps) {
  const colors = useSolidTheme()
  const dialog = useDialog()
  const dimensions = useTerminalDimensions()
  const [snapshot, setSnapshot] = createSignal<ApiTeamworkRunSnapshot>(props.initialSnapshot)
  const [activeTab, setActiveTab] = createSignal<TeamworkStatusTab>("all")
  const [busy, setBusy] = createSignal(false)
  const [actionError, setActionError] = createSignal<string>()
  const [infoNotice, setInfoNotice] = createSignal<string>()
  let scroll: ScrollBoxRenderable | undefined
  let disposed = false
  let pollTimer: ReturnType<typeof setTimeout> | undefined

  const schedulePollIfActive = (next: ApiTeamworkRunSnapshot) => {
    if (pollTimer) clearTimeout(pollTimer)
    if (!disposed && isTeamworkActiveStatus(next.run.status)) {
      pollTimer = setTimeout(() => void refresh(), 2000)
    }
  }

  const refresh = async () => {
    if (disposed) return
    try {
      const next = await props.api.getTeamwork(props.sessionId, snapshot().run.id)
      if (disposed) return
      setSnapshot(next)
      setActionError(undefined)
      props.onSnapshotChange?.(next)
      schedulePollIfActive(next)
    } catch (error) {
      if (!disposed) {
        setActionError(error instanceof Error ? error.message : "Could not refresh teamwork status")
        schedulePollIfActive(snapshot())
      }
    }
  }

  onMount(() => {
    const unsubscribe = props.subscribeRefresh?.((teamId) => {
      if (teamId === snapshot().run.id) void refresh()
    })
    schedulePollIfActive(snapshot())
    onCleanup(() => {
      disposed = true
      if (pollTimer) clearTimeout(pollTimer)
      unsubscribe?.()
    })
  })

  const stopTeam = async () => {
    const current = snapshot()
    if (busy() || !isTeamworkActiveStatus(current.run.status) || current.run.cancel_requested) return
    setBusy(true)
    setActionError(undefined)
    try {
      const next = await props.api.cancelTeamwork(props.sessionId, current.run.id)
      if (disposed) return
      setSnapshot(next)
      setInfoNotice("Cancellation requested.")
      props.onSnapshotChange?.(next)
    } catch (error) {
      if (!disposed) setActionError(error instanceof Error ? error.message : "Could not stop team")
    } finally {
      if (!disposed) setBusy(false)
    }
  }

  const integrateChanges = async () => {
    const current = snapshot()
    if (busy() || !teamworkCanIntegrate(current)) return
    setBusy(true)
    setActionError(undefined)
    try {
      const result = await props.api.integrateTeamwork(props.sessionId, current.run.id)
      if (disposed) return
      dialog.clear()
      props.onOpenReviewPanel?.(result)
    } catch (error) {
      if (!disposed) {
        setActionError(error instanceof Error ? error.message : "Could not prepare team changes for review")
      }
    } finally {
      if (!disposed) setBusy(false)
    }
  }

  const statusColor = (status: string) => {
    switch (status) {
      case "completed":
        return colors.statusOk
      case "failed":
        return colors.statusError
      case "cancelled":
      case "uncertain":
        return colors.statusWarn
      case "working":
      case "running":
      case "planning":
      case "verifying":
      case "interviewing":
        return colors.brand
      default:
        return colors.muted
    }
  }

  const taskSeqById = createMemo(() => {
    const map = new Map<string, number>()
    for (const task of snapshot().tasks) {
      map.set(task.id, task.seq)
    }
    return map
  })

  const scrollHeight = () => Math.max(4, dialogGeometry(dimensions().width, dimensions().height, 72).contentHeight - 11)

  const switchTab = (next: TeamworkStatusTab) => {
    setActiveTab(next)
    scroll?.scrollTo(0)
  }

  useKeyboard((key: KeyEvent) => {
    if (scrollBoxMovement(key, scroll, Math.max(1, scrollHeight() - 1))) return
    if (key.name === "tab" && !key.ctrl && !key.meta) {
      key.preventDefault()
      const idx = TEAMWORK_TABS.indexOf(activeTab())
      const next = TEAMWORK_TABS[(idx + (key.shift ? -1 : 1) + TEAMWORK_TABS.length) % TEAMWORK_TABS.length]!
      switchTab(next)
      return
    }
    if (!key.ctrl && !key.meta && !key.shift && (key.name === "1" || key.name === "2" || key.name === "3" || key.name === "4")) {
      key.preventDefault()
      switchTab(TEAMWORK_TABS[Number(key.name) - 1]!)
      return
    }
    if (key.name === "r" && !key.ctrl && !key.meta) {
      key.preventDefault()
      void refresh()
      return
    }
    if (key.name === "c" && !key.ctrl && !key.meta) {
      key.preventDefault()
      void stopTeam()
      return
    }
    if (key.name === "i" && !key.ctrl && !key.meta) {
      key.preventDefault()
      void integrateChanges()
      return
    }
    if (key.name === "a" && !key.ctrl && !key.meta && snapshot().run.status === "interviewing" && props.onResumeInterview) {
      key.preventDefault()
      props.onResumeInterview(snapshot())
    }
  })

  const run = () => snapshot().run

  return (
    <DialogLayout
      header={
        <DialogHeader
          title={`Teamwork · ${teamworkPhaseBadge(run())}`}
          hint="Tab/1-4 · ↑/↓ · R refresh · Esc"
        />
      }
      footer={
        <box flexDirection="column" width="100%" gap={0}>
          <box flexDirection="row" flexWrap="wrap" justifyContent="flex-end" gap={1} width="100%">
            <Show when={run().status === "interviewing" && props.onResumeInterview}>
              <box paddingLeft={1} paddingRight={1} flexShrink={0} backgroundColor={colors.inputFocusBg} onMouseUp={() => props.onResumeInterview?.(snapshot())}>
                <text fg={colors.brand} wrapMode="none">[A] Interview</text>
              </box>
            </Show>
            <Show when={isTeamworkActiveStatus(run().status) && !run().cancel_requested}>
              <box paddingLeft={1} paddingRight={1} flexShrink={0} backgroundColor={colors.inputBg} onMouseUp={() => void stopTeam()}>
                <text fg={colors.statusWarn} wrapMode="none">[C] Stop Team</text>
              </box>
            </Show>
            <Show when={teamworkCanIntegrate(snapshot())}>
              <box paddingLeft={1} paddingRight={1} flexShrink={0} backgroundColor={colors.inputFocusBg} onMouseUp={() => void integrateChanges()}>
                <text fg={colors.brand} wrapMode="none">[I] Integrate Changes</text>
              </box>
            </Show>
            <box paddingLeft={1} paddingRight={1} flexShrink={0} backgroundColor={colors.inputBg} onMouseUp={() => void refresh()}>
              <text fg={colors.body} wrapMode="none">[R] Refresh</text>
            </box>
            <box paddingLeft={1} paddingRight={1} flexShrink={0} backgroundColor={colors.inputBg} onMouseUp={() => dialog.clear()}>
              <text fg={colors.muted} wrapMode="none">[Esc] Close</text>
            </box>
          </box>
          <Show when={isTeamworkActiveStatus(run().status)}>
            <text fg={colors.muted} wrapMode="none">Team continues running in background after Esc</text>
          </Show>
        </box>
      }
    >
      <box width="100%" flexDirection="column" gap={1}>
        <box width="100%" flexDirection="row" gap={1} flexShrink={0}>
          <text fg={statusColor(run().status)} flexShrink={0} wrapMode="none">
            {teamworkStatusGlyph(run().status)} {run().status.toUpperCase()}
          </text>
          <text fg={colors.body} flexShrink={1} wrapMode="word">
            · {run().goal}
          </text>
        </box>

        <Show when={run().error}>
          {(err) => <text fg={colors.statusError} wrapMode="word" flexShrink={0}>▲ {err()}</text>}
        </Show>
        <Show when={actionError()}>
          {(err) => <text fg={colors.statusWarn} wrapMode="word" flexShrink={0}>▲ {err()}</text>}
        </Show>
        <Show when={infoNotice()}>
          {(msg) => <text fg={colors.muted} wrapMode="word" flexShrink={0}>{msg()}</text>}
        </Show>

        <box width="100%" flexDirection="row" overflow="hidden" flexShrink={0}>
          <For each={[
            { id: "all" as const, label: "1:All" },
            { id: "members" as const, label: `2:Members (${snapshot().members.length})` },
            { id: "tasks" as const, label: `3:Tasks (${snapshot().tasks.length})` },
            { id: "board" as const, label: `4:Board (${snapshot().board.length})` },
          ]}>
            {(tab, idx) => (
              <>
                <Show when={idx() > 0}>
                  <text fg={colors.muted} flexShrink={0} wrapMode="none"> | </text>
                </Show>
                <box
                  flexShrink={0}
                  backgroundColor={activeTab() === tab.id ? colors.inputFocusBg : undefined}
                  onMouseUp={() => switchTab(tab.id)}
                >
                  <text fg={activeTab() === tab.id ? colors.brand : colors.muted} wrapMode="none">
                    {activeTab() === tab.id ? <strong>{tab.label}</strong> : tab.label}
                  </text>
                </box>
              </>
            )}
          </For>
        </box>

        <scrollbox
          ref={(next: ScrollBoxRenderable) => {
            scroll = next
          }}
          width="100%"
          height={scrollHeight()}
          stickyScroll={false}
          verticalScrollbarOptions={themedScrollbarOptions(colors, "panel")}
        >
          <box width="100%" flexDirection="column" gap={1}>
            <Show when={activeTab() === "all" && run().summary}>
              {(summary) => (
                <box flexDirection="column" gap={0}>
                  <text fg={colors.headerTitle}><strong>Summary</strong></text>
                  <text fg={colors.body} wrapMode="word">{summary()}</text>
                </box>
              )}
            </Show>

            <Show when={activeTab() === "all" || activeTab() === "members"}>
              <box flexDirection="column" gap={0}>
                <text fg={colors.headerTitle}><strong>Members ({snapshot().members.length})</strong></text>
                <Show
                  when={snapshot().members.length > 0}
                  fallback={<text fg={colors.muted}>Waiting for coordinator to assign team members…</text>}
                >
                  <For each={snapshot().members}>
                    {(member) => (
                      <text fg={statusColor(member.status)} wrapMode="word">
                        {formatTeamworkMemberLine(member)}
                      </text>
                    )}
                  </For>
                </Show>
              </box>
            </Show>

            <Show when={activeTab() === "all" || activeTab() === "tasks"}>
              <box flexDirection="column" gap={0}>
                <text fg={colors.headerTitle}><strong>Tasks ({snapshot().tasks.length})</strong></text>
                <Show
                  when={snapshot().tasks.length > 0}
                  fallback={<text fg={colors.muted}>No milestone tasks planned yet.</text>}
                >
                  <For each={snapshot().tasks}>
                    {(task) => (
                      <text fg={statusColor(task.status)} wrapMode="word">
                        {formatTeamworkTaskLine(task, taskSeqById())}
                      </text>
                    )}
                  </For>
                </Show>
              </box>
            </Show>

            <Show when={activeTab() === "all" || activeTab() === "board"}>
              <box flexDirection="column" gap={0}>
                <text fg={colors.headerTitle}><strong>Live Board ({snapshot().board.length})</strong></text>
                <Show
                  when={snapshot().board.length > 0}
                  fallback={<text fg={colors.muted}>No board posts yet.</text>}
                >
                  <For each={snapshot().board}>
                    {(post) => (
                      <text fg={colors.body} wrapMode="word">
                        {formatTeamworkBoardLine(post)}
                      </text>
                    )}
                  </For>
                </Show>
              </box>
            </Show>
          </box>
        </scrollbox>
      </box>
    </DialogLayout>
  )
}

export function openTeamworkStatusDialog(dialog: DialogHost, props: TeamworkStatusDialogProps) {
  dialog.replace(() => <TeamworkStatusDialog {...props} />, {
    size: "large",
    onClose: props.onClose,
  })
}

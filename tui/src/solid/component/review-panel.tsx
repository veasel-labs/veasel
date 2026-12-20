/** @jsxImportSource @opentui/solid */
import { For, Show, createEffect, createMemo, createSignal, on, onCleanup } from "solid-js"
import { useKeyboard, useRenderer, useTerminalDimensions } from "@opentui/solid"
import type { DiffRenderable, KeyEvent, ScrollBoxRenderable } from "@opentui/core"
import {
  moveActiveReviewIndex,
  reviewHotkey,
  reviewHotkeyHint,
  reviewSelectionKey,
  toggleReviewSelection,
  type ActiveReview,
} from "../../active-review"
import {
  cycleReviewDiffSurface,
  createDiffSyntaxStyle,
  diffRenderableTheme,
  filetypeFromReviewPath,
  reviewDiffSurfaceHint,
  scrollDiffRenderableToHunk,
  type ReviewDiffSurface,
} from "../../diff-view"
import {
  moveReviewDiffPage,
  moveReviewHunkIndex,
  reviewDiffLineBudget,
  reviewHunkLineCount,
} from "../../review-diff"
import { noticeSegments, type TranscriptSegment } from "../../transcript"
import { DialogHeader, useDialog } from "../ui/dialog"
import { useSolidTheme, solidToneBold, solidToneFg, themedScrollbarOptions } from "../theme"
import {
  formatSolidReviewBody,
  hunkCountForReview,
  patchSplitChrome,
  pendingSolidReviews,
  resolveReviewAction,
  reviewKindLabel,
  reviewPanelTitle,
  reviewShortcut,
  reviewSummaryLine,
  settleReviews,
  type ReviewDecision,
  type ReviewDecisionResult,
  type SolidReviewItem,
} from "../reviews"

export type ReviewPanelProps = {
  reviews: SolidReviewItem[]
  /** Called when the operator approves or rejects one or more pending items. */
  onDecide: (
    decision: ReviewDecision,
    targets: ActiveReview[],
  ) => ReviewDecisionResult | Promise<ReviewDecisionResult>
  onInspect?: (target: ActiveReview) => Promise<SolidReviewItem>
  onClose?: () => void
  /** Initial queue index (clamped). */
  initialIndex?: number
}

function SegmentSpan(props: { segment: TranscriptSegment }) {
  const colors = useSolidTheme()
  const fg = () => solidToneFg(props.segment.tone, colors)
  const bold = () => solidToneBold(props.segment.tone)
  return (
    <Show
      when={bold()}
      fallback={<span style={{ fg: fg() }}>{props.segment.text}</span>}
    >
      <span style={{ fg: fg() }}>
        <strong>{props.segment.text}</strong>
      </span>
    </Show>
  )
}

export function ReviewPanel(props: ReviewPanelProps) {
  const colors = useSolidTheme()
  const dialog = useDialog()
  const dimensions = useTerminalDimensions()
  const renderer = useRenderer()
  // Local queue so approve/reject stays responsive without reopening the dialog.
  const [queue, setQueue] = createSignal<SolidReviewItem[]>([...props.reviews])
  const pending = createMemo(() => pendingSolidReviews(queue()))
  const [index, setIndex] = createSignal(
    Math.min(Math.max(0, props.initialIndex ?? 0), Math.max(0, pending().length - 1)),
  )
  const [hunkIndex, setHunkIndex] = createSignal(0)
  const [diffLineOffset, setDiffLineOffset] = createSignal(0)
  const [selectedKeys, setSelectedKeys] = createSignal<Set<string>>(new Set())
  const [diffSurface, setDiffSurface] = createSignal<ReviewDiffSurface>("segments")
  const [syntaxStyle, setSyntaxStyle] = createSignal<ReturnType<typeof createDiffSyntaxStyle>>()
  let bodyScroll: ScrollBoxRenderable | undefined
  createEffect(() => {
    if (diffSurface() !== "split") return
    // In OpenTUI 0.7, CodeRenderable can attempt syntax highlighting before
    // DiffRenderable has a usable fallback style. Supply a themed native style
    // explicitly and keep its ownership scoped to the active split review.
    const style = createDiffSyntaxStyle(colors, renderer.nativeScene)
    setSyntaxStyle(style)
    onCleanup(() => style.destroy())
  })
  let settledOnce = false
  let disposed = false
  let splitDiffRenderable: DiffRenderable | undefined
  onCleanup(() => {
    disposed = true
  })
  const [busy, setBusy] = createSignal(false)
  const [failures, setFailures] = createSignal<string[]>([])

  const current = createMemo(() => {
    const items = pending()
    if (items.length === 0) return undefined
    const safe = moveActiveReviewIndex(index(), 0, items.length)
    return items[safe]
  })

  createEffect(() => {
    const items = pending()
    if (items.length === 0) {
      if (settledOnce) dialog.clear()
      return
    }
    setIndex((currentIndex) => moveActiveReviewIndex(currentIndex, 0, items.length))
  })

  const [inspecting, setInspecting] = createSignal(false)
  const [inspectionError, setInspectionError] = createSignal<string>()
  const [inspectionRetry, setInspectionRetry] = createSignal(0)
  createEffect(on(() => `${current() ? reviewSelectionKey(current()!) : ""}:${inspectionRetry()}`, () => {
    const item = current()
    setInspectionError(undefined)
    setInspecting(false)
    if (!item || !props.onInspect || item.inspected === true) return
    let active = true
    onCleanup(() => { active = false })
    setInspecting(true)
    const inspect = props.onInspect
    void (async () => await inspect(item))().then((detail) => {
      if (!active || disposed) return
      if (detail.id !== item.id || detail.kind !== item.kind) throw new Error("Review details did not match the requested item")
      setQueue((items) => items.map((entry) => reviewSelectionKey(entry) === reviewSelectionKey(item) ? { ...detail, inspected: true } : entry))
    }).catch((error) => {
      if (active && !disposed) setInspectionError(error instanceof Error ? error.message : "Could not load review details")
    }).finally(() => {
      if (active && !disposed) setInspecting(false)
    })
  }))

  // DiffRenderable rebuilds its code panes after receiving a new diff. Defer
  // hunk navigation until that rebuild has populated the row offsets.
  createEffect(() => {
    const item = current()
    const surface = diffSurface()
    const targetHunk = hunkIndex()
    if (!item || item.kind !== "patch" || surface !== "split") return
    const key = reviewSelectionKey(item)
    queueMicrotask(() => {
      const activeItem = current()
      if (disposed || diffSurface() !== "split" || !activeItem || reviewSelectionKey(activeItem) !== key) return
      const diff = splitDiffRenderable
      if (!diff) return
      scrollDiffRenderableToHunk(
        diff as unknown as Parameters<typeof scrollDiffRenderableToHunk>[0],
        targetHunk,
        { accent: colors.brand },
      )
    })
  })

  const hotkeyHint = createMemo(() => {
    const item = current()
    if (!item) return undefined
    const key = reviewSelectionKey({ kind: item.kind, id: item.id })
    return reviewHotkeyHint(
      { kind: item.kind, id: item.id, pending: item.pending },
      {
        hunkCount: hunkCountForReview(item),
        selectedCount: selectedKeys().size,
        currentSelected: selectedKeys().has(key),
        diffSurfaceHint: item.kind === "patch" ? reviewDiffSurfaceHint(diffSurface()) : undefined,
      },
    )
  })

  const bodyText = createMemo(() => {
    const item = current()
    if (!item) return "No pending file, shell, MCP, or installed-CLI reviews."
    if (item.kind === "patch" && diffSurface() === "split") {
      return patchSplitChrome(item, hunkIndex(), dimensions().width)
    }
    return formatSolidReviewBody(item, {
      terminalRows: dimensions().height,
      terminalColumns: dimensions().width,
      hunkIndex: hunkIndex(),
      lineOffset: diffLineOffset(),
    })
  })

  const bodySegments = createMemo(() => noticeSegments(bodyText(), { cols: dimensions().width }))
  const bodyViewportHeight = () => dimensions().height <= 12
    ? Math.max(4, dimensions().height - 8)
    : Math.max(8, dimensions().height - 14)
  const bodyPageStep = () => Math.max(1, bodyViewportHeight() - 1)

  const diffTheme = () => diffRenderableTheme(colors)

  const applyDecision = async (decision: ReviewDecision, targets: ActiveReview[]) => {
    if (busy()) return
    if (decision === "approve" && targets.some((target) => target.kind === "cli")) {
      const item = targets.length === 1
        ? queue().find((candidate) => candidate.kind === "cli" && candidate.id === targets[0]!.id)
        : undefined
      if (item?.kind !== "cli" || !item.inputFullyVisible) {
        setFailures([targets.length === 1
          ? "Installed CLI approval is disabled because the complete request is not visible."
          : "Installed CLI requests must be approved one at a time."])
        return
      }
    }
    if (decision === "approve" && props.onInspect && targets.some((target) =>
      queue().find((item) => reviewSelectionKey(item) === reviewSelectionKey(target))?.inspected !== true,
    )) {
      setFailures(["Open and inspect every selected item before approving."])
      return
    }
    setBusy(true)
    setFailures([])
    try {
      const result = await props.onDecide(decision, targets)
      if (disposed) return
      settledOnce = result.settled.length > 0
      setFailures(result.failed)
      setQueue((prev) => settleReviews(prev, result.settled))
      setSelectedKeys(new Set<string>())
      setHunkIndex(0)
      setDiffLineOffset(0)
    } catch (error) {
      if (!disposed) setFailures([error instanceof Error ? error.message : "Decision request failed"])
    } finally {
      if (!disposed) setBusy(false)
    }
  }

  useKeyboard((key: KeyEvent) => {
    // Shell/MCP bodies use the native scrollbox. Preserve the patch diff's
    // existing PageUp/PageDown behavior instead of intercepting those keys.
    const bodyCanPage = current()?.kind !== "patch"
    if (bodyCanPage && key.name === "pageup") {
      key.preventDefault()
      bodyScroll?.scrollBy(-bodyPageStep())
      return
    }
    if (bodyCanPage && key.name === "pagedown") {
      key.preventDefault()
      bodyScroll?.scrollBy(bodyPageStep())
      return
    }
    if (bodyCanPage && key.name === "home") {
      key.preventDefault()
      bodyScroll?.scrollTo(0)
      return
    }
    if (bodyCanPage && key.name === "end") {
      key.preventDefault()
      bodyScroll?.scrollTo(Number.MAX_SAFE_INTEGER)
      return
    }
    // Toggle closed with the same chord that opened the panel.
    if (key.ctrl && key.name === reviewShortcut.name && !key.meta) {
      key.preventDefault()
      dialog.clear()
      return
    }

    if (key.name === "r" && !key.ctrl && !key.meta && inspectionError()) {
      key.preventDefault()
      setInspectionRetry((value) => value + 1)
      return
    }
    const item = current()
    const hotkey = reviewHotkey(
      { name: key.name, ctrl: key.ctrl, meta: key.meta, shift: key.shift },
      {
        composerEmpty: true,
        review: item ? { kind: item.kind, id: item.id, pending: item.pending } : undefined,
      },
    )
    if (!hotkey) return
    if (hotkey.action === "approveAll" && item?.kind === "cli") {
      key.preventDefault()
      setFailures(["Installed CLI requests must be approved one at a time."])
      return
    }

    const result = resolveReviewAction(hotkey, queue(), item, selectedKeys())
    if (!result) return
    // Let DiffRenderable own normal viewport scrolling in split mode.
    if (result.type === "diffPage" && result.delta > 0 && diffSurface() === "split") return
    key.preventDefault()

    if (result.type === "toggleSelect" && item) {
      setSelectedKeys((prev) => toggleReviewSelection(prev, item))
      return
    }
    if (result.type === "navigate") {
      setIndex((currentIndex) => moveActiveReviewIndex(currentIndex, result.delta, pending().length))
      setHunkIndex(0)
      setDiffLineOffset(0)
      return
    }
    if (result.type === "hunk") {
      setHunkIndex((currentHunk) =>
        moveReviewHunkIndex(currentHunk, result.delta, hunkCountForReview(item)),
      )
      setDiffLineOffset(0)
      return
    }
    if (result.type === "diffPage") {
      if (!item || item.kind !== "patch") return
      const pageSize = reviewDiffLineBudget(dimensions().height)
      if (diffSurface() === "split") {
        const viewport = splitDiffRenderable as unknown as {
          leftCodeRenderable?: { scrollY: number } | null
          rightCodeRenderable?: { scrollY: number } | null
        } | undefined
        if (viewport?.leftCodeRenderable) {
          viewport.leftCodeRenderable.scrollY = Math.max(0, viewport.leftCodeRenderable.scrollY + result.delta * pageSize)
        }
        if (viewport?.rightCodeRenderable) {
          viewport.rightCodeRenderable.scrollY = Math.max(0, viewport.rightCodeRenderable.scrollY + result.delta * pageSize)
        }
        return
      }
      setDiffLineOffset((offset) =>
        moveReviewDiffPage(offset, result.delta, pageSize, reviewHunkLineCount(item.diff, hunkIndex())),
      )
      return
    }
    if (result.type === "toggleDiffSurface") {
      setDiffSurface((surface) => cycleReviewDiffSurface(surface))
      return
    }
    if (result.type === "decide") {
      void applyDecision(result.decision, result.targets)
    }
  })

  return (
    <box width="100%" flexDirection="column" gap={dimensions().height <= 12 ? 0 : 1}>
      <DialogHeader
        title={reviewPanelTitle(current(), pending().length)}
        hint={`${reviewShortcut.label} · Esc`}
      />
      <Show
        when={current()}
        fallback={<text fg={colors.muted}>Queue empty. Nothing to approve.</text>}
      >
        {(item) => (
          <>
            <box width="100%" flexDirection="row" gap={1} minHeight={1}>
              <text fg={colors.statusWarn} flexShrink={0} wrapMode="none">
                <strong>{reviewKindLabel(item().kind).toUpperCase()}</strong>
              </text>
              <text fg={colors.body} flexShrink={1} wrapMode="none">{reviewSummaryLine(item())}</text>
              <text fg={colors.muted} flexShrink={0} wrapMode="none">
                {" "}
                · {moveActiveReviewIndex(index(), 0, pending().length) + 1}/{pending().length} pending
              </text>
            </box>
            <Show when={busy()}>
              <text fg={colors.statusWarn}>Waiting for server confirmation…</text>
            </Show>
            <For each={failures()}>
              {(failure) => <text fg={colors.statusWarn}>{failure}</text>}
            </For>
            <Show when={!busy() && hotkeyHint()}>
              {(hint) => (
                <text fg={colors.muted} minHeight={1} wrapMode="none">
                  {(current()?.kind === "command" || current()?.kind === "mcp")
                    ? dimensions().width < 64
                      ? "PgUp/Dn a approve x reject"
                      : `PgUp/Dn scroll · a approve · x reject · A/X all · ]/[ next`
                    : current()?.kind === "patch"
                    ? `a approve · x reject · A/X · Space · ]/[ · {/} · ${diffSurface() === "split" ? "v word-diff" : "v split view"}`
                    : hint()}
                </text>
              )}
            </Show>
            <Show when={inspecting()}><text fg={colors.muted}>Loading review details…</text></Show>
            <Show when={inspectionError()}>{(error) => <text fg={colors.statusWarn}>{error()} · r retry</text>}</Show>
            <Show when={!inspecting() && !inspectionError()}>
            <Show
              when={item().kind === "patch" && diffSurface() === "split"}
              fallback={
                <scrollbox
                  ref={(next: ScrollBoxRenderable) => { bodyScroll = next }}
                  width="100%"
                  flexGrow={1}
                  stickyScroll={false}
                  maxHeight={bodyViewportHeight()}
                  verticalScrollbarOptions={themedScrollbarOptions(colors, "panel")}
                >
                  <text>
                    <For each={bodySegments()}>{(segment) => <SegmentSpan segment={segment} />}</For>
                  </text>
                </scrollbox>
              }
            >
              <box width="100%" flexDirection="column" gap={1}>
                <text minHeight={1}>
                  <For each={bodySegments()}>{(segment) => <SegmentSpan segment={segment} />}</For>
                </text>
                <diff
                  ref={(node: DiffRenderable) => { splitDiffRenderable = node }}
                  width="100%"
                  height={Math.max(
                    3,
                    Math.min(16, dimensions().height - (dimensions().width < 44 ? 14 : 16)),
                  )}
                  diff={(item() as Extract<SolidReviewItem, { kind: "patch" }>).diff}
                  view="split"
                  syntaxStyle={syntaxStyle()}
                  filetype={filetypeFromReviewPath(
                    (item() as Extract<SolidReviewItem, { kind: "patch" }>).path,
                  )}
                  fg={diffTheme().fg}
                  addedSignColor={diffTheme().addedSignColor}
                  removedSignColor={diffTheme().removedSignColor}
                  lineNumberFg={diffTheme().lineNumberFg}
                  addedBg={diffTheme().addedBg}
                  removedBg={diffTheme().removedBg}
                  contextBg={diffTheme().contextBg}
                  addedContentBg={diffTheme().addedContentBg}
                  removedContentBg={diffTheme().removedContentBg}
                  contextContentBg={diffTheme().contextContentBg}
                  selectionBg={diffTheme().selectionBg}
                  selectionFg={diffTheme().selectionFg}
                  showLineNumbers={diffTheme().showLineNumbers}
                  syncScroll={diffTheme().syncScroll}
                  wrapMode={diffTheme().wrapMode}
                />
              </box>
            </Show>
            </Show>
          </>
        )}
      </Show>
    </box>
  )
}

/** Open the review panel on the dialog stack (large mint chrome). */
export function openReviewPanel(
  dialog: ReturnType<typeof useDialog>,
  props: ReviewPanelProps,
) {
  dialog.replace(() => <ReviewPanel {...props} />, { size: "large", onClose: props.onClose })
}

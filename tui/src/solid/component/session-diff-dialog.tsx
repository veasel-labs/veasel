/** @jsxImportSource @opentui/solid */
import { Show, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js"
import { useKeyboard, useRenderer, useTerminalDimensions } from "@opentui/solid"
import type { DiffRenderable, KeyEvent } from "@opentui/core"
import {
  createDiffSyntaxStyle,
  diffRenderableTheme,
  filetypeFromReviewPath,
  scrollDiffRenderableToHunk,
} from "../../diff-view"
import { DialogHeader, DialogLayout, useDialog } from "../ui/dialog"
import { dialogGeometry } from "../ui/dialog-layout"
import { openDialogSelect } from "../ui/dialog-select"
import { scrollBoxMovement, type ScrollTarget } from "../ui/list-navigation"
import { useSolidTheme } from "../theme"
import {
  sessionDiffFileRows,
  sessionDiffStatusLabel,
  summarizeUnifiedDiff,
  type WorkspaceEditProposal,
  type WorkspaceEditSummary,
} from "../session-diff"

export type SessionDiffDialogProps = {
  edits: WorkspaceEditSummary[]
  loadDiff: (editId: string) => Promise<WorkspaceEditProposal>
  onError?: (message: string) => void
}

type SplitDiffViewport = {
  getHunkRowOffsets?: () => number[]
  leftCodeRenderable?: { scrollY: number; maxScrollY?: number } | null
  rightCodeRenderable?: { scrollY: number; maxScrollY?: number } | null
  clearAllLineColors?: () => void
  highlightLines?: (startLine: number, endLine: number, color: string) => void
}

function SessionDiffView(props: { proposal: WorkspaceEditProposal }) {
  const colors = useSolidTheme()
  const dialog = useDialog()
  const renderer = useRenderer()
  const dimensions = useTerminalDimensions()
  const [hunkIndex, setHunkIndex] = createSignal(0)
  const stats = createMemo(() => summarizeUnifiedDiff(props.proposal.diff))
  const diffTheme = () => diffRenderableTheme(colors)
  let diffNode: DiffRenderable | undefined

  const diffHeight = () => {
    const { contentHeight } = dialogGeometry(dimensions().width, dimensions().height, 72)
    return Math.max(6, contentHeight - 7)
  }

  // Match the review panel: supply the themed native style or DiffRenderable
  // falls back to an empty default and renders without filetype coloring.
  // Destroy each superseded generation when the theme recreates it.
  const syntaxStyle = createMemo(() => createDiffSyntaxStyle(colors, renderer.nativeScene))
  createEffect(() => {
    const style = syntaxStyle()
    onCleanup(() => style.destroy())
  })

  const diffScrollTarget: ScrollTarget = {
    scrollBy(delta: number) {
      const viewport = diffNode as unknown as SplitDiffViewport | undefined
      if (!viewport) return
      const current = viewport.leftCodeRenderable?.scrollY ?? viewport.rightCodeRenderable?.scrollY ?? 0
      const next = Math.max(0, current + delta)
      if (viewport.leftCodeRenderable) viewport.leftCodeRenderable.scrollY = next
      if (viewport.rightCodeRenderable) viewport.rightCodeRenderable.scrollY = next
    },
    scrollTo(position: number) {
      const viewport = diffNode as unknown as SplitDiffViewport | undefined
      if (!viewport) return
      const maxScroll = Math.max(
        viewport.leftCodeRenderable?.maxScrollY ?? 0,
        viewport.rightCodeRenderable?.maxScrollY ?? 0,
      )
      const next = position >= Number.MAX_SAFE_INTEGER
        ? (maxScroll > 0 ? maxScroll : 100_000)
        : Math.max(0, position)
      if (viewport.leftCodeRenderable) viewport.leftCodeRenderable.scrollY = next
      if (viewport.rightCodeRenderable) viewport.rightCodeRenderable.scrollY = next
    },
  }

  const jumpHunk = (delta: 1 | -1) => {
    const viewport = diffNode as unknown as SplitDiffViewport | undefined
    if (!viewport?.getHunkRowOffsets) return
    const offsets = viewport.getHunkRowOffsets()
    if (offsets.length === 0) return
    const next = Math.min(offsets.length - 1, Math.max(0, hunkIndex() + delta))
    setHunkIndex(next)
    scrollDiffRenderableToHunk(
      viewport as Parameters<typeof scrollDiffRenderableToHunk>[0],
      next,
      { accent: colors.brand },
    )
  }

  useKeyboard((key: KeyEvent) => {
    if (scrollBoxMovement(key, diffScrollTarget, Math.max(1, diffHeight() - 1))) return
    if (!key.ctrl && !key.meta && key.name === "}") {
      key.preventDefault()
      jumpHunk(1)
      return
    }
    if (!key.ctrl && !key.meta && key.name === "{") {
      key.preventDefault()
      jumpHunk(-1)
      return
    }
    if (key.name === "return" || key.name === "kpenter") {
      key.preventDefault()
      dialog.pop()
    }
  })

  return (
    <DialogLayout
      header={<DialogHeader title="Session diff" hint="↑/↓ · {/} hunk · Esc back" />}
      footer={
        <text fg={colors.muted}>
          {sessionDiffStatusLabel(props.proposal.status)} · +{stats().added} −{stats().removed} · OpenTUI
          split
        </text>
      }
    >
      <text fg={colors.body}>
        <strong>{props.proposal.path}</strong>
      </text>
      <Show
        when={props.proposal.diff.trim().length > 0}
        fallback={<text fg={colors.muted}>Empty diff</text>}
      >
        <diff
          ref={(node: DiffRenderable) => {
            diffNode = node
          }}
          width="100%"
          height={diffHeight()}
          diff={props.proposal.diff}
          view="split"
          syntaxStyle={syntaxStyle()}
          filetype={filetypeFromReviewPath(props.proposal.path)}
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
      </Show>
    </DialogLayout>
  )
}

function SessionDiffLoader(props: {
  editId: string
  path: string
  loadDiff: (editId: string) => Promise<WorkspaceEditProposal>
  onError?: (message: string) => void
}) {
  const colors = useSolidTheme()
  const [proposal, setProposal] = createSignal<WorkspaceEditProposal | undefined>()
  const [failed, setFailed] = createSignal<string | undefined>()

  onMount(() => {
    void props
      .loadDiff(props.editId)
      .then((next) => setProposal(next))
      .catch((error) => {
        const message = error instanceof Error ? error.message : "failed to load diff"
        setFailed(message)
        props.onError?.(message)
      })
  })

  return (
    <Show
      when={proposal()}
      fallback={
        <Show
          when={failed()}
          fallback={
            <DialogLayout header={<DialogHeader title="Session diff" hint="Esc back" />}>
              <text fg={colors.muted}>Loading · {props.path}</text>
            </DialogLayout>
          }
        >
          {(message) => (
            <DialogLayout header={<DialogHeader title="Session diff" hint="Esc back" />}>
              <text fg={colors.statusError}>{message()}</text>
            </DialogLayout>
          )}
        </Show>
      }
    >
      {(loaded) => <SessionDiffView proposal={loaded()} />}
    </Show>
  )
}

/** File picker -> split DiffRenderable for a workspace edit proposal. */
export function openSessionDiffDialog(
  dialog: ReturnType<typeof useDialog>,
  props: SessionDiffDialogProps,
) {
  const rows = sessionDiffFileRows(props.edits)
  if (rows.length === 0) {
    props.onError?.("No workspace edit proposals in this session")
    return
  }

  openDialogSelect(dialog, {
    title: "Session diffs",
    placeholder: "Filter path / status / id…",
    size: "large",
    options: rows.map((row) => ({
      title: row.path,
      value: row.id,
      description: `${sessionDiffStatusLabel(row.status)} · ${row.name}`,
      searchText: row.searchText,
    })),
    // Keep the file picker underneath so Esc from the diff view returns to it.
    dismissOnSelect: false,
    onSelect: (option) => {
      const row = rows.find((item) => item.id === option.value)
      if (!row) return
      dialog.push(
        () => (
          <SessionDiffLoader
            editId={row.id}
            path={row.path}
            loadDiff={props.loadDiff}
            onError={props.onError}
          />
        ),
        { size: "large" },
      )
    },
    footer: `${rows.length} file${rows.length === 1 ? "" : "s"} · Enter opens split diff`,
  })
}

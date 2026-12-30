/** @jsxImportSource @opentui/solid */
import { createEffect, createMemo, createSignal, onCleanup, onMount, Show } from "solid-js"
import type { KeyEvent } from "@opentui/core"
import { useKeyboard, useRenderer, useTerminalDimensions } from "@opentui/solid"
import {
  appendStreamingDelta,
  type ApiSession,
  type ApiSessionCompactionEvent,
  type ApiSessionOperation,
  type ApiSessionSteeringEvent,
  type ApiSubagentUpdatedEvent,
  type ApiTeamworkIntegrateResponse,
  type ApiTeamworkRunSnapshot,
  type ApiToolEvent,
  type ModelSettingsView,
  type SessionKind,
  type SessionTurnCompletion,
  type VeaselApiClient,
  type VeaselAssistantState,
} from "../api-client"
import { createStreamDeltaBatcher } from "../stream-events"
import {
  formatHomeSessionStatus,
  formatBusyStatus,
  formatErrorStatus,
  formatStreamingBusyStatus,
  formatWarnStatus,
} from "../status-a11y"
import { prefersReducedMotion } from "../reduced-motion"
import { liveStreamStatusMessage } from "../transcript-scroll"
import { formatProviderConnectionError } from "../settings-errors"
import { homeFooterHintForWidth, sessionFooterForMode } from "../footer-hints"
import { pathMentionAt } from "../path-autocomplete"
import { skillMentionAt } from "../skill-autocomplete"
import { PrecisionHeader } from "./component/precision-header"
import {
  isBuiltinThemeId,
  resolveTheme,
  saveThemeId,
} from "../themes"
import { DialogProvider, useDialog } from "./ui/dialog"
import { ToastProvider, useToast } from "./ui/toast"
import { openDialogHelp } from "./ui/dialog-help"
import { openDialogAlert } from "./ui/dialog-alert"
import { SolidComposer } from "./composer"
import { SolidTranscript, transcriptMessagesFromChatTurns, type ToolAwareMessage } from "./transcript"
import {
  formatCompactionNotice,
  formatSteeringNotice,
  formatSubagentBadgeText,
  formatTeamworkNotice,
  type LiveSubagentBadge,
  type LiveToolRow,
  type LiveTranscriptNotice,
} from "../transcript"
import {
  cycleTranscriptVerbosity,
  transcriptVerbosityLabel,
  type TranscriptVerbosity,
} from "./transcript-verbosity"
import { LiveHome } from "./component/live-home"
import { openProviderSettingsDialog } from "./component/provider-settings-dialog"
import { openCommandPalette } from "./component/command-palette"
import { openStashDialog, type SolidStashEntry } from "./component/stash-dialog"
import { openImagePreviewDialog } from "./component/image-preview-dialog"
import { openSessionDiffDialog } from "./component/session-diff-dialog"
import { openReviewPanel } from "./component/review-panel"
import { decideSolidReviews, loadPendingSolidReviews, inspectSolidReview } from "./reviews-inventory"
import {
  countsFromReviews,
  reviewShortcut,
  reviewSummaryLine,
  type SolidReviewItem,
} from "./reviews"
import { pendingReviewInventoryFailureNotice, totalPendingReviews } from "../pending-reviews"
import type { ActiveReviewKind } from "../active-review"
import { createCliApprovalPoller } from "../cli-approval-review"
import { openAgentDialog, formatPluginScopeBadge } from "./component/agent-dialog"
import { openCliProviderDialog } from "./component/cli-provider-dialog"
import {
  EXECUTION_POLICY_AGENTS,
  agentPolicyLabel,
  buildLiveAgentChoices,
  executionPolicyForAgent,
  isExecutionPolicyId,
  type ExecutionPolicyId,
} from "./agent-policy"
import { openSessionTimelineDialog } from "./component/session-timeline-dialog"
import { openSkillDialog } from "./component/skill-dialog"
import { openStatusDialog } from "./component/status-dialog"
import { openExecutionHistoryDialog } from "./component/execution-history-dialog"
import { openSubagentDelegateDialog } from "./component/subagent-delegate-dialog"
import { loadDelegateCatalogs } from "./component/subagent-model-catalog"
import { openSubagentRunsDialog } from "./component/subagent-runs-dialog"
import { subagentIntegrationReviewTarget, subagentIntegrationSummary, type SubagentRunView } from "./subagent-runs"
import {
  openTeamworkInterviewDialog,
  openTeamworkLaunchDialog,
  openTeamworkStatusDialog,
} from "./component/teamwork-dialog"
import {
  isTeamworkActiveStatus,
  teamworkIntegrationReviewTarget,
  teamworkIntegrationSummary,
  teamworkSessionTitle,
  teamworkStatusCue,
} from "./teamwork"
import { openUsageDashboardDialog } from "./component/usage-dashboard-dialog"
import { openStudiosDialog } from "./component/studios-dialog"
import { openPersonConfigDialog } from "./component/person-config-dialog"
import { openDoctorDialog } from "./component/doctor-dialog"
import { openIntentsDialog } from "./component/intents-dialog"
import { openProjectsDialog } from "./component/projects-dialog"
import { openAttentionDialog } from "./component/attention-dialog"
import type { ApiGlobalSessionOperation, ApiPerson } from "../api-client"
import { openErrorDetailsDialog } from "./component/error-details-dialog"
import {
  recordLiveLastError,
  resolveLiveErrorDetails,
  type LiveLastError,
} from "./last-error"
import { openDialogThemeList } from "./component/dialog-theme-list"
import {
  catalogEntryToSolidModel,
  openModelDialog,
  type SolidModelRef,
} from "./component/model-dialog"
import { openVariantDialog } from "./component/variant-dialog"
import { openEffortDialog } from "./component/effort-dialog"
import { openSessionListDialog } from "./component/session-list-dialog"
import { SessionRenameDialog } from "./component/session-rename-dialog"
import { openUpdateDialog } from "./component/update-dialog"
import { openHighlightsDialog } from "./component/highlights-dialog"
import { openPairDialog } from "./component/pair-dialog"
import { openShellOutputDialog } from "./component/shell-output-dialog"
import { openDialogSelect } from "./ui/dialog-select"
import { liveReleaseHighlights } from "./release-highlights"
import { shellCommandsWithOutput } from "./shell-output-live"
import { cancelledTurnNote, completedTurnNote } from "../turn-outcome"
import {
  formatActiveModelLabel,
  formatAutoDetectedCliStatus,
  formatSessionSettings,
  needsModelSetup,
  NO_MODEL_SETUP_GUIDANCE,
} from "../session-model"
import {
  formatEffortBadge,
  formatLocalCliBadge,
  formatReasoningEffortLabel,
  isCliHarnessId,
  isReadyLocalCli,
  mergeProvidersWithLocalCli,
  normalizeReasoningEffort,
  resolveFallbackModelsForHarness,
  resolveSupportedEfforts,
  safeModelCatalogText,
  type ModelCatalogEntry,
  type ModelProvider,
  type ReasoningEffort,
} from "../model-providers"
import { exportOpenCodeGoApiKey } from "../opencode-auth"
import {
  modelVariantIds,
  outputBudgetForVariant,
  variantBudgetLabel,
  variantForOutputBudget,
  type ModelVariantId,
} from "./variant-budget"
import { skillCatalogFromPlugins } from "./skills-inventory"
import { type SkillCatalogEntry } from "../skill-autocomplete"
import { SessionTabs } from "./component/session-tabs"
import { solidMcpServersFromCatalog } from "./mcp-inventory"
import { createLiveMcpWorkflows, openLiveMcpDialog } from "./live-mcp-dialog"
import { createLivePluginWorkflows } from "./live-plugin-workflows"
import { createLiveLibraryWorkflows } from "./live-library-workflows"
import { openDialogExportOptions } from "./ui/dialog-export-options"
import { openDialogExportResult } from "./ui/dialog-export-result"
import { openDialogPrompt } from "./ui/dialog-prompt"
import { openDialogConfirm } from "./ui/dialog-confirm"
import {
  formatGlobalUsageLine,
  formatSessionExport,
  formatUsageLine,
  sessionExportPath,
  writeSessionExport,
} from "./session-export"
import type { SolidMcpServer } from "./component/mcp-dialog"
import {
  clearSessionUnread,
  markSessionUnread,
  moveSessionTabIndex,
  sessionTabsFromEntries,
} from "./session-tabs"
import { buildLivePaletteCommands, nextBuiltinThemeId, paletteShortcut } from "./commands"
import { resolveLiveSlash } from "./live-slash"
import {
  DEFAULT_EXECUTION_POLICY_RESET,
  DEFAULT_RUNTIME_SETTINGS_RESET,
  formatRuntimeSettingsSummary,
  parseSettingsCommand,
} from "./live-settings"
import { createAttentionNotifier } from "./attention"
import { mergeChatTurns, pageMayHaveOlder, type ChatTurn } from "../chat-history"
import { formatRepositoryMapSummary } from "../repository-map"
import type { SlashArgument } from "../slash-commands"
import {
  HOME_SIDEBAR_DEFAULT,
  clampHomeSidebarWidth,
  loadHomeSidebarWidth,
  saveHomeSidebarWidth,
  stepHomeSidebarWidth,
} from "./ui/pane-layout"
import {
  loadDraftStash,
  pushDraftStash,
  removeDraftStash,
  saveDraftStash,
} from "./draft-stash"
import { loadSessionDrafts, saveSessionDrafts, upsertSessionDraft } from "./session-drafts"
import {
  addComposerAttachment,
  asciiImagePreview,
  createComposerAttachment,
  removeComposerAttachment,
  resolveAttachmentPath,
  type ComposerAttachment,
} from "./composer-attachments"

/** Solid live chrome: Open/Workspaces use session git worktree HTTP. */
const historyPageSize = 100
import {
  type SolidOpenProject,
  fetchOpenProjects,
  groupWorktreesByProject,
  openOpenDialog,
} from "./component/open-dialog"
import { openWorkspacesDialog } from "./component/workspaces-dialog"
import { useSolidTheme, useSolidThemeState, SolidThemeProvider } from "./theme"
import type { SolidSessionEntry } from "./component/session-list-dialog"
import {
  findSessionForDirectory,
  mapApiWorktreesToOpenCatalog,
  mapApiWorktreesToSolidWorkspaces,
  suggestedLinkedWorktreePath,
  sanitizeWorktreeName,
} from "./workspace-git"

type QueuedFollowUp = {
  id: string
  sessionId: string
  message?: ToolAwareMessage
}

type LiveToolEntry = LiveToolRow & {
  sessionId: string
  operationId?: string
  startedAtMs: number
  durationMs?: number
}

type LiveSubagentEntry = LiveSubagentBadge & {
  sessionId: string
  operationId?: string
  updatedAtMs: number
}

type LiveNoticeEntry = LiveTranscriptNotice & {
  id: string
  sessionId: string
  operationId?: string
}

const MAX_LIVE_TOOL_ENTRIES = 48
const MAX_LIVE_SUBAGENT_ENTRIES = 24
const MAX_LIVE_NOTICE_ENTRIES = 16

function isTerminalSubagentStatus(status: string): boolean {
  const normalized = status.trim().toLowerCase()
  return (
    normalized === "completed"
    || normalized === "failed"
    || normalized === "cancelled"
    || normalized === "uncertain"
  )
}

export type LiveAppProps = {
  api: VeaselApiClient
  directory?: string
  /** Use terminal alternate screen buffer (false for `--no-alt-screen` inline scrollback). */
  altScreen?: boolean
  onQuit?: () => void
}

function sessionEntry(session: ApiSession): SolidSessionEntry {
  return {
    id: session.id,
    title: session.title,
    directory: session.directory,
    settings: formatSessionSettings(session),
  }
}

export function mergeListedSessionsWithAssistant(
  listed: ApiSession[],
  activeId?: string,
  activeDetails?: ApiSession,
): ApiSession[] {
  if (
    activeId
    && activeDetails?.session_kind === "veasel_assistant"
    && !listed.some((item) => item.id === activeId)
  ) {
    return [activeDetails, ...listed]
  }
  return listed
}

/** Format active model / local CLI harness pill for the composer footer. */
export function formatActiveModelPill(
  view?: ModelSettingsView,
  session?: Pick<ApiSession, "preferred_provider" | "preferred_model">,
): string | undefined {
  const preferredProvider = session?.preferred_provider?.trim()
  if (preferredProvider) {
    const cli = view?.cli_providers?.find((item) => item.id === preferredProvider)
    const preferredModel = session?.preferred_model?.trim()
    if (cli) {
      if (preferredModel && preferredModel !== "default") {
        return `${preferredProvider}/${preferredModel} (CLI)`
      }
      if (cli.account_mode) {
        return `${cli.name || preferredProvider} · ${cli.account_mode.toUpperCase()} (CLI)`
      }
      return `${preferredProvider}/${preferredModel || "default"} (CLI)`
    }
    const isCli =
      view?.providers?.find((item) => item.id === preferredProvider)?.protocol === "installed-cli"
      || preferredModel === "default"
    const model = preferredModel || view?.profiles?.[preferredProvider]?.model?.trim()
    if (isCli) return `${preferredProvider}/${model || "default"} (CLI)`
    return model ? `${preferredProvider}/${model}` : providerLabelFallback(preferredProvider)
  }
  if (!view || needsModelSetup(view)) return undefined
  const provider = view.active_provider?.trim()
  if (!provider) return undefined
  const cli = view.cli_providers?.find((item) => item.id === provider)
  if (view.active_provider_source === "auto-cli") {
    if (cli) {
      const plan = cli.account_mode ? ` · ${cli.account_mode.toUpperCase()}` : ""
      return `${cli.name || provider}${plan} (CLI)`
    }
    return `${provider}/default (CLI)`
  }
  const model = view.profiles?.[provider]?.model?.trim() || view.active_model?.trim()
  const isCli =
    Boolean(cli)
    || view.providers?.find((item) => item.id === provider)?.protocol === "installed-cli"
  if (isCli) return `${provider}/${model || "default"} (CLI)`
  return model ? `${provider}/${model}` : provider
}

function providerLabelFallback(provider: string): string {
  return provider
}

function formatInlineErrorSummary(error: string, columns: number): string {
  const compact = error.replace(/\s+/g, " ").trim()
  const max = Math.max(32, columns * 2 - 42)
  if (compact.length <= max) return compact
  return `${compact.slice(0, max - 1).trimEnd()}…`
}

function LiveAppShell(props: LiveAppProps) {
  const renderer = useRenderer()
  const attention = createAttentionNotifier(renderer)
  const inlineMode = () => props.altScreen === false || renderer.screenMode === "main-screen"
  const terminalDimensions = useTerminalDimensions()
  const colors = useSolidTheme()
  const dialog = useDialog()
  const toast = useToast()
  const launchDirectory = () => props.directory ?? process.env.VEASEL_PROJECT_DIR ?? process.cwd()
  const [sessionDirectory, setSessionDirectory] = createSignal<string | undefined>()
  const directory = () => sessionDirectory() ?? launchDirectory()

  const [sessions, setSessions] = createSignal<SolidSessionEntry[]>([])
  const [sessionDetailsById, setSessionDetailsById] = createSignal<Record<string, ApiSession>>({})
  const [modelSettings, setModelSettings] = createSignal<ModelSettingsView | undefined>()
  const [selectedIndex, setSelectedIndex] = createSignal(0)
  const [activeSessionId, setActiveSessionId] = createSignal<string | undefined>()
  const [activeSessionKind, setActiveSessionKind] = createSignal<SessionKind>("workspace")
  const isAssistantMode = createMemo(() => activeSessionKind() === "veasel_assistant")
  const [assistantState, setAssistantState] = createSignal<VeaselAssistantState | undefined>()
  const activeSessionDetails = createMemo(() => {
    const id = activeSessionId()
    return id ? sessionDetailsById()[id] : undefined
  })
  const activeModelPill = createMemo(() =>
    formatActiveModelPill(modelSettings(), activeSessionDetails()),
  )
  const activeReasoningEffort = createMemo<ReasoningEffort>(() => {
    const sessionEffort = normalizeReasoningEffort(activeSessionDetails()?.reasoning_effort)
    if (sessionEffort) return sessionEffort
    const view = modelSettings()
    const provider = activeSessionDetails()?.preferred_provider?.trim() || view?.active_provider?.trim()
    const profileEffort = provider
      ? normalizeReasoningEffort(view?.profiles?.[provider]?.reasoning_effort)
      : undefined
    return profileEffort ?? ""
  })
  const activeEffortBadge = createMemo(() => formatEffortBadge(activeReasoningEffort()))
  const activeSessionPermissionMode = createMemo(() => {
    const mode = activeSessionDetails()?.permission_mode?.trim()
    return mode || "ask"
  })
  const rememberSessionDetails = (list: ApiSession[]) => {
    const next: Record<string, ApiSession> = {}
    for (const item of list) next[item.id] = item
    setSessionDetailsById(next)
  }
  const upsertSessionDetail = (session: ApiSession) => {
    setSessionDetailsById((current) => ({ ...current, [session.id]: session }))
  }
  const [pendingReviewItems, setPendingReviewItems] = createSignal<SolidReviewItem[]>([])
  const [pendingReviewSessionId, setPendingReviewSessionId] = createSignal<string | undefined>()
  const [pendingReviewInventoryError, setPendingReviewInventoryError] = createSignal(false)
  const [activeTeamwork, setActiveTeamwork] = createSignal<ApiTeamworkRunSnapshot | undefined>()
  const activeTeamworkCue = createMemo(() =>
    activeTeamwork()?.run.session_id === activeSessionId() ? teamworkStatusCue(activeTeamwork()) : undefined,
  )
  const teamworkRefreshListeners = new Set<(teamId: string) => void>()
  const subscribeTeamworkRefresh = (listener: (teamId: string) => void) => {
    teamworkRefreshListeners.add(listener)
    return () => teamworkRefreshListeners.delete(listener)
  }
  /** Session ids with background turn completions while another tab is focused. */
  const [unreadSessionIds, setUnreadSessionIds] = createSignal<Record<string, true>>({})
  // Invalidates history reads when navigating, including A -> B -> A.
  let sessionViewRevision = 0
  let historyRevision = 0
  let disposed = false
  const [messages, setMessages] = createSignal<ToolAwareMessage[]>([])
  const [liveTools, setLiveTools] = createSignal<LiveToolEntry[]>([])
  const [liveSubagents, setLiveSubagents] = createSignal<LiveSubagentEntry[]>([])
  const [liveNotices, setLiveNotices] = createSignal<LiveNoticeEntry[]>([])
  const clearLiveToolIndicators = (sessionId?: string) => {
    if (!sessionId) {
      setLiveTools([])
      setLiveSubagents([])
      return
    }
    setLiveTools((current) => current.filter((item) => item.sessionId !== sessionId))
    setLiveSubagents((current) =>
      current.filter((item) => item.sessionId !== sessionId || !isTerminalSubagentStatus(item.status)),
    )
  }
  const clearLiveSessionIndicators = (sessionId?: string) => {
    if (!sessionId) {
      setLiveTools([])
      setLiveSubagents([])
      setLiveNotices([])
      return
    }
    setLiveTools((current) => current.filter((item) => item.sessionId !== sessionId))
    setLiveSubagents((current) => current.filter((item) => item.sessionId !== sessionId))
    setLiveNotices((current) => current.filter((item) => item.sessionId !== sessionId))
  }
  const appendLiveNotice = (entry: LiveNoticeEntry) => {
    setLiveNotices((current) => {
      const filtered = current.filter((item) => !(item.sessionId === entry.sessionId && item.id === entry.id))
      return [...filtered.slice(-(MAX_LIVE_NOTICE_ENTRIES - 1)), entry]
    })
  }
  const transcriptMessages = createMemo<ToolAwareMessage[]>(() => {
    const base = messages()
    const sessionId = activeSessionId()
    if (!sessionId) return base
    const notices = liveNotices().filter((item) => item.sessionId === sessionId)
    const subagents = liveSubagents().filter((item) => item.sessionId === sessionId)
    const tools = liveTools().filter((item) => item.sessionId === sessionId)
    if (notices.length === 0 && subagents.length === 0 && tools.length === 0) {
      return base
    }
    const extras: ToolAwareMessage[] = []
    for (const item of notices) {
      extras.push({
        role: "system",
        content: item.text,
      })
    }
    for (const sub of subagents) {
      extras.push({
        role: "system",
        content: formatSubagentBadgeText(sub),
      })
    }
    for (const tool of tools) {
      const detailParts: string[] = []
      if (tool.title && tool.title.trim() && tool.title.trim() !== tool.toolName) {
        detailParts.push(tool.title.trim())
      }
      if (tool.preview && tool.preview.trim()) {
        detailParts.push(tool.preview.trim().replace(/\s+/g, " ").slice(0, 160))
      }
      extras.push({
        role: "tool",
        toolId: tool.callId,
        toolName: tool.toolName,
        toolStatus: tool.status,
        durationMs: tool.durationMs,
        content: detailParts.length > 0
          ? `${tool.toolName}: ${detailParts.join(" · ")}`
          : tool.toolName,
      })
    }
    return [...base, ...extras]
  })
  const activeSubagentCount = createMemo(() => {
    const sessionId = activeSessionId()
    if (!sessionId) return 0
    return liveSubagents().filter((item) =>
      item.sessionId === sessionId && !isTerminalSubagentStatus(item.status),
    ).length
  })
  const [lastError, setLastError] = createSignal<LiveLastError | undefined>()
  const [oldestTurnId, setOldestTurnId] = createSignal<number | undefined>()
  const [historyHasOlder, setHistoryHasOlder] = createSignal(false)
  const reducedMotion = prefersReducedMotion()
  const [status, setStatus] = createSignal(formatBusyStatus("connecting", { reducedMotion }))
  const statusNeedsPriority = () => {
    const current = status()
    if (/^[▲✖]/.test(current)) return true
    return /^[◌◍○]/.test(current)
      && Boolean(activeTurnId())
      && activeTurnSessionId === activeSessionId()
  }
  // Cycle the busy glyph while a busy status is shown, matching the
  // classic shell. Reduced motion keeps the static glyph and no timer.
  let busyFrame = 0
  if (!reducedMotion) {
    const busyTimer = setInterval(() => {
      if (disposed) return
      const match = status().match(/^[◌◍○] (busy(?: {2}· {2}.*| .*)?)$/)
      if (!match) return
      busyFrame += 1
      const rest = match[1]!
      const message = rest.startsWith("busy  ·  ") ? rest.slice("busy  ·  ".length) : rest
      setStatus(formatBusyStatus(message, { frame: busyFrame }))
    }, 400)
    onCleanup(() => clearInterval(busyTimer))
  }
  const noteError = (
    source: string,
    message: string,
    context?: string,
    title = "Request failed",
  ) => {
    setLastError((previous) =>
      recordLiveLastError(previous, {
        title,
        source,
        context,
        error: message,
      }),
    )
    const firstLine = message.replace(/\s+/g, " ").trim()
    const summary = firstLine.length > 48 ? `${firstLine.slice(0, 47).trimEnd()}…` : firstLine
    setStatus(formatErrorStatus(summary))
  }
  const [streaming, setStreaming] = createSignal(false)
  const [streamingText, setStreamingText] = createSignal("")
  const streamDeltaBatch = createStreamDeltaBatcher(
    (delta) => setStreamingText((current) => appendStreamingDelta(current, delta)),
    (flush) => setTimeout(flush, 16),
    (timer) => clearTimeout(timer),
  )
  const [sending, setSending] = createSignal(false)
  const { themeId, setThemeId } = useSolidThemeState()
  /**
   * Home keeps session-nav hotkeys (s/n/q/j/k) until `/` opens the slash bar.
   * Always-on home composer stole `s` from the standalone smoke / classic bindings.
   */
  const [composerFocused, setComposerFocused] = createSignal(false)
  const [homeComposerOpen, setHomeComposerOpen] = createSignal(false)
  const [composerMenuOpen, setComposerMenuOpen] = createSignal(false)

  let currentChatTurns: ChatTurn[] = []

  const applyHistoryPage = (turns: ChatTurn[], mode: "replace" | "prepend") => {
    historyRevision++
    const mapped = transcriptMessagesFromChatTurns(turns)
    if (mode === "replace") {
      currentChatTurns = turns
      setMessages(mapped)
      setOldestTurnId(turns[0]?.id)
    } else if (turns.length > 0) {
      currentChatTurns = [...turns, ...currentChatTurns]
      setMessages((prev) => [...mapped, ...prev])
      setOldestTurnId(turns[0]!.id)
    }
    setHistoryHasOlder(pageMayHaveOlder(turns, historyPageSize))
  }
  const [composerDraft, setComposerDraft] = createSignal("")
  const [restoreToken, setRestoreToken] = createSignal<{ id: string; text: string } | undefined>()
  const [stashEntries, setStashEntries] = createSignal<SolidStashEntry[]>(loadDraftStash())
  const [messageNavRequest, setMessageNavRequest] = createSignal<
    | { tick: number; direction: "next" | "prev"; userOnly?: boolean }
    | { tick: number; action: "last-user" }
    | undefined
  >(undefined)
  let messageNavTick = 0
  const requestMessageNav = (
    request:
      | { direction: "next" | "prev"; userOnly?: boolean }
      | { action: "last-user" },
  ) => {
    messageNavTick += 1
    if ("action" in request) {
      setMessageNavRequest({ tick: messageNavTick, action: request.action })
      return
    }
    setMessageNavRequest({
      tick: messageNavTick,
      direction: request.direction,
      userOnly: request.userOnly,
    })
  }
  const [verbosity, setVerbosity] = createSignal<TranscriptVerbosity>("default")
  const [thinkingToggleTick, setThinkingToggleTick] = createSignal(0)
  const terminalColumns = () => terminalDimensions().width
  const [sidebarWidth, setSidebarWidth] = createSignal(
    loadHomeSidebarWidth({}, terminalColumns()),
  )
  const [cancelling, setCancelling] = createSignal(false)
  const [queuedFollowUps, setQueuedFollowUps] = createSignal<QueuedFollowUp[]>([])
  const [restoringSessionOperations, setRestoringSessionOperations] = createSignal<string>()
  let activeTurnSessionId: string | undefined
  const [activeTurnId, setActiveTurnId] = createSignal<string | undefined>()
  const [executionPolicy, setExecutionPolicy] = createSignal<ExecutionPolicyId>("ask")
  let turnController: AbortController | undefined
  const handledCompletions = new Set<string>()
  const queuedOperationIds = new Set<string>()
  let operationEventRevision = 0
  const observedOperationStatuses = new Map<string, {
    sessionId: string
    status: string
    revision: number
  }>()

  const observeOperationStatus = (sessionId: string, operationId: string, status: string) => {
    observedOperationStatuses.delete(operationId)
    observedOperationStatuses.set(operationId, { sessionId, status, revision: ++operationEventRevision })
    while (observedOperationStatuses.size > 256) {
      const oldest = observedOperationStatuses.keys().next().value
      if (!oldest) break
      observedOperationStatuses.delete(oldest)
    }
  }

  const commitSidebarWidth = (width: number) => {
    const next = clampHomeSidebarWidth(width, terminalColumns())
    setSidebarWidth(next)
    saveHomeSidebarWidth(next, {}, terminalColumns())
  }

  const persistStash = (entries: SolidStashEntry[]) => {
    setStashEntries(entries)
    saveDraftStash(entries)
  }

  const stashComposerDraft = () => {
    const next = pushDraftStash(stashEntries(), composerDraft())
    if (next.length === stashEntries().length) {
      toast.info("Composer is empty; nothing to stash", "Stash")
      return
    }
    persistStash(next)
    toast.success(`Stashed draft · ${next.length} saved`, "Stash")
  }

  const openLiveStash = () => {
    const entries = stashEntries()
    if (entries.length === 0) {
      toast.info("No stashed drafts yet · Ctrl+S or palette → Stash composer draft", "Stash")
      return
    }
    setComposerFocused(false)
    openStashDialog(dialog, {
      entries,
      onSelect: (entry) => {
        setRestoreToken({ id: entry.id, text: entry.text })
        setComposerDraft(entry.text)
        setComposerFocused(true)
        toast.success("Restored stash into composer", "Stash")
      },
      onDelete: (entry) => {
        persistStash(removeDraftStash(stashEntries(), entry.id))
      },
    })
  }

  const cycleTheme = () => {
    const next = nextBuiltinThemeId(themeId())
    setThemeId(next)
    saveThemeId(next)
    toast.success(`Theme · ${next}`, "Theme")
  }

  const openThemeList = () => {
    setComposerFocused(false)
    const previous = themeId()
    openDialogThemeList(dialog, {
      current: previous,
      onPreview: (id) => setThemeId(id),
      onSelect: (id) => {
        setThemeId(id)
        saveThemeId(id)
        toast.success(`Theme · ${id}`, "Theme")
      },
    })
  }

  const openRenameSession = (session?: SolidSessionEntry) => {
    const target =
      session
      ?? (inSession()
        ? sessions().find((item) => item.id === activeSessionId())
        : sessions()[selectedIndex()])
    if (!target) {
      toast.info("Select a session to rename", "Rename")
      return
    }
    setComposerFocused(false)
    dialog.replace(
      () => (
        <SessionRenameDialog
          session={target}
          onConfirm={(title) => {
            void (async () => {
              try {
                const updated = await props.api.renameSession(target.id, title)
                await refreshSessions()
                toast.success(`Renamed · ${updated.title}`, "Rename")
              } catch (error) {
                toast.info(
                  error instanceof Error ? error.message : "could not rename session",
                  "Rename",
                )
              }
            })()
          }}
        />
      ),
      { size: "medium" },
    )
  }

  const [attachments, setAttachments] = createSignal<ComposerAttachment[]>([])
  let sessionDrafts = loadSessionDrafts()
  let draftRevision = 0

  // Drafts are scoped to the session's workspace so reused session ids on
  // other servers or directories never restore each other's text.
  const draftKey = (id: string) => `${directory()}\n${id}`

  const rememberSessionDraft = () => {
    const id = activeSessionId()
    if (!id) return
    sessionDrafts = upsertSessionDraft(sessionDrafts, draftKey(id), { text: composerDraft(), attachments: [...attachments()] })
    saveSessionDrafts(sessionDrafts)
  }

  // Persist while typing (debounced) so a crash or restart keeps the draft.
  createEffect(() => {
    composerDraft()
    attachments()
    activeSessionId()
    const timer = setTimeout(rememberSessionDraft, 250)
    onCleanup(() => clearTimeout(timer))
  })

  const restoreSessionDraft = (id: string) => {
    const draft = sessionDrafts.get(draftKey(id))
    const text = draft?.text ?? ""
    setComposerDraft(text)
    setAttachments(draft?.attachments ?? [])
    setRestoreToken({ id: `session-draft-${++draftRevision}`, text })
  }

  const stageAttachmentPath = (raw: string) => {
    const resolved = resolveAttachmentPath(raw, { cwd: directory() })
    if (!resolved) {
      toast.info("Path not found · use ./project-path, an absolute path, or ~/", "Attach")
      return false
    }
    const next = createComposerAttachment(resolved)
    let staged = false
    setAttachments((current) => {
      const merged = addComposerAttachment(current, next)
      if (merged.length === current.length) toast.info("Already attached", "Attach")
      else {
        staged = true
        toast.success(`Attached · ${next.name}`, "Attach")
      }
      return merged
    })
    return staged
  }

  const openAttachPrompt = () => {
    setComposerFocused(false)
    openDialogPrompt(dialog, {
      title: "Attach file / image",
      description: "Local path staged for the next message (sent as @path).",
      placeholder: "/path/to/file.png",
      confirmLabel: "Attach",
      onConfirm: (value) => {
        stageAttachmentPath(value)
        setComposerFocused(true)
      },
      onCancel: () => setComposerFocused(true),
    })
  }

  const previewAttachment = (attachment: ComposerAttachment) => {
    setComposerFocused(false)
    openImagePreviewDialog(dialog, {
      path: attachment.path,
      alt: attachment.name,
      preview:
        attachment.kind === "image"
          ? asciiImagePreview(attachment)
          : `file · ${attachment.name}\n${attachment.path}`,
    })
  }

  const openSessionDiffs = async () => {
    const sessionId = activeSessionId()
    if (!sessionId) {
      toast.info("Open a session first", "Diffs")
      return
    }
    setComposerFocused(false)
    try {
      const edits = await props.api.listWorkspaceEdits(sessionId)
      if (edits.length === 0) {
        toast.info("No workspace edit proposals yet", "Diffs")
        setComposerFocused(true)
        return
      }
      openSessionDiffDialog(dialog, {
        edits,
        loadDiff: (editId) => props.api.getWorkspaceEdit(sessionId, editId),
        onError: (message) => toast.info(message, "Diffs"),
      })
    } catch (error) {
      toast.info(
        error instanceof Error ? error.message : "could not list workspace edits",
        "Diffs",
      )
      setComposerFocused(true)
    }
  }

  const syncExecutionPolicyToServer = async (policy: ExecutionPolicyId, updateDefault = false) => {
    const updater = (props.api as { updateExecutionPolicy?: (input: {
      allow_auto_edit?: boolean
      allow_autonomous?: boolean
      default_policy?: ExecutionPolicyId
    }) => Promise<unknown> }).updateExecutionPolicy
    if (!updater) return
    const payload: {
      allow_auto_edit?: boolean
      allow_autonomous?: boolean
      default_policy?: ExecutionPolicyId
    } = {}
    if (policy === "auto-edit") {
      payload.allow_auto_edit = true
    } else if (policy === "sandbox-auto") {
      payload.allow_autonomous = true
      payload.allow_auto_edit = true
    }
    if (updateDefault) {
      payload.default_policy = policy
    }
    if (Object.keys(payload).length === 0) return
    try {
      await updater.call(props.api, payload)
    } catch {
      // Best-effort policy sync; launch path still handles server response directly.
    }
  }

  const handleLiveSettingsCommand = async (args: string) => {
    const parsed = parseSettingsCommand(args)
    if (parsed.kind === "error") {
      openDialogAlert(dialog, {
        title: "Settings",
        message: parsed.message,
        onConfirm: () => setComposerFocused(true),
      })
      return
    }
    const apiAny = props.api as unknown as {
      getExecutionPolicy?: () => Promise<import("../api-client").ExecutionPolicySettingsView>
      updateExecutionPolicy?: (input: import("../api-client").ExecutionPolicySettingsInput) => Promise<import("../api-client").ExecutionPolicySettingsView>
      getRuntimeSettings?: () => Promise<import("../api-client").RuntimeSettingsView>
      updateRuntimeSettings?: (input: import("../api-client").RuntimeSettingsInput) => Promise<import("../api-client").RuntimeSettingsView>
    }
    try {
      if (parsed.kind === "show") {
        if (!apiAny.getExecutionPolicy || !apiAny.getRuntimeSettings) {
          openDialogAlert(dialog, {
            title: "Settings",
            message: "Live runtime settings require a connected Veasel backend.",
            onConfirm: () => setComposerFocused(true),
          })
          return
        }
        const [policy, runtime] = await Promise.all([
          apiAny.getExecutionPolicy.call(props.api),
          apiAny.getRuntimeSettings.call(props.api),
        ])
        setComposerFocused(false)
        openDialogAlert(dialog, {
          title: "Runtime & Policy Settings",
          message: formatRuntimeSettingsSummary(policy, runtime),
          onConfirm: () => setComposerFocused(true),
        })
        return
      }
      if (parsed.kind === "reset") {
        if (!apiAny.updateExecutionPolicy || !apiAny.updateRuntimeSettings) {
          throw new Error("Live runtime settings API is unavailable")
        }
        await Promise.all([
          apiAny.updateExecutionPolicy.call(props.api, DEFAULT_EXECUTION_POLICY_RESET),
          apiAny.updateRuntimeSettings.call(props.api, DEFAULT_RUNTIME_SETTINGS_RESET),
        ])
        setExecutionPolicy("ask")
        toast.success("Reset policy and runtime settings to defaults", "Settings")
        setComposerFocused(true)
        return
      }
      if (parsed.kind === "update-policy") {
        if (!apiAny.updateExecutionPolicy) {
          throw new Error("Execution policy API is unavailable")
        }
        const updated = await apiAny.updateExecutionPolicy.call(props.api, parsed.input)
        if (parsed.input.default_policy && isExecutionPolicyId(updated.default_policy)) {
          setExecutionPolicy(updated.default_policy)
        } else if (parsed.input.allow_auto_edit === true && executionPolicy() === "ask") {
          setExecutionPolicy("auto-edit")
        } else if (parsed.input.allow_autonomous === true) {
          setExecutionPolicy("sandbox-auto")
        }
        const envPinned =
          (parsed.input.allow_auto_edit !== undefined && updated.env_allow_auto_edit)
          || (parsed.input.allow_autonomous !== undefined && updated.env_allow_autonomous)
        if (envPinned) {
          toast.info(`${parsed.label} saved, but pinned by environment`, "Settings")
        } else {
          toast.success(parsed.label, "Settings")
        }
        setComposerFocused(true)
        return
      }
      if (!apiAny.updateRuntimeSettings) {
        throw new Error("Runtime settings API is unavailable")
      }
      const updated = await apiAny.updateRuntimeSettings.call(props.api, parsed.input)
      const pinned = (updated.env_overrides ?? []).includes(String(parsed.key))
      if (pinned) {
        toast.info(`${parsed.label} saved, but pinned by environment`, "Settings")
      } else {
        toast.success(parsed.label, "Settings")
      }
      setComposerFocused(true)
    } catch (error) {
      openDialogAlert(dialog, {
        title: "Settings",
        message: error instanceof Error ? error.message : "Failed to update live settings.",
        onConfirm: () => setComposerFocused(true),
      })
    }
  }

  const openLiveAgentPicker = async () => {
    setComposerFocused(false)
    const targetDirectory = directory()
    const apiAny = props.api as unknown as {
      listPluginAgents?: (dir: string) => Promise<import("../api-client").ApiPluginAgentCatalog>
      listPresets?: () => Promise<{ ok: boolean; presets: import("../api-client").ApiPreset[] }>
    }
    const [pluginAgentRes, presetRes] = await Promise.all([
      typeof apiAny.listPluginAgents === "function"
        ? apiAny.listPluginAgents
            .call(props.api, targetDirectory)
            .catch(() => ({ ok: false, directory: targetDirectory, agents: [] }))
        : Promise.resolve({ ok: false, directory: targetDirectory, agents: [] }),
      typeof apiAny.listPresets === "function"
        ? apiAny.listPresets
            .call(props.api)
            .catch(() => ({ ok: false, presets: [] }))
        : Promise.resolve({ ok: false, presets: [] }),
    ])
    if (disposed || directory() !== targetDirectory) return
    const agents = buildLiveAgentChoices({
      directory: targetDirectory,
      pluginAgents: Array.isArray(pluginAgentRes?.agents) ? pluginAgentRes.agents : [],
      presets: Array.isArray(presetRes?.presets) ? presetRes.presets : [],
    })
    openAgentDialog(dialog, {
      agents,
      current: executionPolicy(),
      onSelect: (agent) => {
        if (agent.kind === "plugin-agent") {
          void (async () => {
            try {
              const title = agent.name?.trim() || agent.id
              const created = await props.api.createSession(title, targetDirectory, {
                plugin_agent: agent.id,
              })
              upsertSessionDetail(created)
              await refreshSessions()
              await openSession(sessionEntry(created))
              toast.success(`Agent session · ${created.title}`, "Agents")
            } catch (error) {
              toast.error(
                error instanceof Error ? error.message : "Could not start specialist agent session",
                "Agents",
              )
              setComposerFocused(true)
            }
          })()
          return
        }
        if (agent.kind === "preset") {
          void (async () => {
            try {
              const title = agent.name?.trim() || agent.id
              const created = await props.api.createSession(title, targetDirectory, {
                system_prompt: agent.system_prompt ?? "",
                skills: agent.skills ?? [],
              })
              upsertSessionDetail(created)
              await refreshSessions()
              await openSession(sessionEntry(created))
              toast.success(`Preset session · ${created.title}`, "Agents")
            } catch (error) {
              toast.error(
                error instanceof Error ? error.message : "Could not start preset session",
                "Agents",
              )
              setComposerFocused(true)
            }
          })()
          return
        }
        const policy = executionPolicyForAgent(agent.id)
        setExecutionPolicy(policy)
        void syncExecutionPolicyToServer(policy, true)
        toast.success(`Agent · ${agentPolicyLabel(policy)}`, "Agents")
        setComposerFocused(true)
      },
      onCancel: () => setComposerFocused(true),
    })
  }

  const openLiveCliProviderPicker = async () => {
    const sessionId = activeSessionId()
    if (!sessionId) {
      toast.info("Open or create a session before choosing its runner", "Session runner")
      return
    }
    setComposerFocused(false)
    try {
      const [providers, listedSessions] = await Promise.all([
        props.api.listCliProviders(),
        props.api.listSessions(),
      ])
      let session = listedSessions.find((item) => item.id === sessionId)
      if (!session && activeSessionKind() === "veasel_assistant") {
        try {
          const assistantRes = await props.api.getAssistantSession()
          if (assistantRes.session?.id === sessionId) {
            session = {
              ...assistantRes.session,
              session_kind: assistantRes.session.session_kind ?? "veasel_assistant",
            }
            upsertSessionDetail(session)
          }
        } catch {
          // Fall back to cached session details if assistant session fetch fails.
        }
        if (!session) {
          session = sessionDetailsById()[sessionId]
        }
      }
      if (!session) throw new Error("The active session is no longer available")
      const resolvedSession = session
      openCliProviderDialog(dialog, {
        providers,
        current: resolvedSession.preferred_provider ?? "",
        permissionMode: resolvedSession.permission_mode ?? "ask",
        onSelect: (provider) => {
          void (async () => {
            try {
              if (activeSessionId() !== sessionId) {
                throw new Error("The active session changed; reopen the runner picker")
              }
              const updated = await props.api.updateSessionTarget(resolvedSession, provider)
              const normalizedUpdated: ApiSession = {
                ...updated,
                session_kind: updated.session_kind ?? resolvedSession.session_kind,
              }
              upsertSessionDetail(normalizedUpdated)
              await refreshSessions()
              const label = provider || "default model provider"
              if (activeSessionId() !== sessionId) {
                toast.info(`Runner updated for ${normalizedUpdated.title} · ${label}`, "Session runner")
                return
              }
              await openSession(sessionEntry(normalizedUpdated))
              toast.success(`Session runner · ${label}`, "Session")
            } catch (error) {
              toast.info(error instanceof Error ? error.message : "could not update session runner", "Session runner")
            } finally {
              setComposerFocused(true)
            }
          })()
        },
        onCancel: () => setComposerFocused(true),
      })
    } catch (error) {
      toast.info(error instanceof Error ? error.message : "could not load installed CLI providers", "Session runner")
      setComposerFocused(true)
    }
  }

  const openLiveSessionList = () => {
    setComposerFocused(false)
    void (async () => {
      try {
        await refreshSessions()
        openSessionListDialog(dialog, {
          sessions: sessions(),
          activeId: activeSessionId(),
          onSelect: (session) => {
            void openSession(session)
          },
          onRename: (session, title) => {
            void (async () => {
              try {
                const updated = await props.api.renameSession(session.id, title)
                await refreshSessions()
                toast.success(`Renamed · ${updated.title}`, "Sessions")
              } catch (error) {
                toast.info(
                  error instanceof Error ? error.message : "could not rename session",
                  "Sessions",
                )
              }
            })()
          },
          onDelete: (session) => {
            void (async () => {
              try {
                await props.api.deleteSession(session.id)
                if (activeSessionId() === session.id) {
                  setActiveSessionId(undefined)
                  setActiveSessionKind("workspace")
                  setAssistantState(undefined)
                  setMessages([])
                }
                await refreshSessions()
                toast.success(`Deleted · ${session.title}`, "Sessions")
              } catch (error) {
                toast.info(
                  error instanceof Error ? error.message : "could not delete session",
                  "Sessions",
                )
              }
            })()
          },
          onCreate: () => {
            void createSession()
          },
        })
      } catch (error) {
        toast.info(
          error instanceof Error ? error.message : "could not list sessions",
          "Sessions",
        )
        setComposerFocused(true)
      }
    })()
  }

  const openLiveUpdate = async () => {
    setComposerFocused(false)
    openUpdateDialog(dialog, { state: { type: "checking" } })
    try {
      const health = await props.api.getHealth()
      openUpdateDialog(dialog, {
        state: {
          type: "current",
          version: health.version || "unknown",
        },
        onSkip: () => setComposerFocused(true),
      })
    } catch (error) {
      openUpdateDialog(dialog, {
        state: {
          type: "current",
          version: error instanceof Error ? `unavailable · ${error.message}` : "unavailable",
        },
        onSkip: () => setComposerFocused(true),
      })
    }
  }

  const openLiveHighlights = () => {
    setComposerFocused(false)
    openHighlightsDialog(dialog, liveReleaseHighlights())
  }

  const openLivePair = () => {
    setComposerFocused(false)
    openPairDialog(dialog)
  }

  const openLivePeople = (initialPerson?: ApiPerson) => {
    setComposerFocused(false)
    openPersonConfigDialog(dialog, {
      api: props.api,
      workspace: directory(),
      initialPerson,
      onToast: (kind, message, title) => {
        if (kind === "success") toast.success(message, title ?? "People")
        else if (kind === "error") toast.error(message, title ?? "People")
        else toast.info(message, title ?? "People")
      },
      onStartSession: (_person, res) => {
        void (async () => {
          await refreshSessions()
          if (res.veasel_session?.id) {
            upsertSessionDetail(res.veasel_session)
            await openSession(sessionEntry(res.veasel_session))
          }
        })()
      },
      onCancel: () => setComposerFocused(true),
    })
  }

  const openLiveStudios = async () => {
    setComposerFocused(false)
    const dir = directory()
    try {
      const [studiosRes, peopleRes, sessionsRes] = await Promise.all([
        props.api.listStudios(dir),
        props.api.listPeople(dir),
        props.api.listPersonSessions(dir),
      ])
      openStudiosDialog(dialog, {
        studios: studiosRes.studios,
        people: peopleRes.people,
        sessions: sessionsRes.sessions,
        onConfigurePeople: () => openLivePeople(),
        onEditPerson: (person) => openLivePeople(person),
        onToggleStudio: (studio) => {
          void (async () => {
            try {
              const updated = await props.api.patchStudio(studio.id, {
                enabled: !studio.enabled,
                workspace: dir,
              })
              toast.success(
                `${updated.studio.name} · ${updated.studio.enabled ? "enabled" : "disabled"}`,
                "Studios",
              )
              void openLiveStudios()
            } catch (error) {
              toast.info(error instanceof Error ? error.message : "Failed to update studio", "Studios")
              setComposerFocused(true)
            }
          })()
        },
        onStartPerson: (person) => {
          void (async () => {
            try {
              const res = await props.api.startPersonSession(person.id, {
                workspace: dir,
                provider: person.preferred_provider || undefined,
                model: person.preferred_model || undefined,
                reasoning_effort: person.reasoning_effort || undefined,
                harness: person.harness || undefined,
                custom_command: person.custom_command || undefined,
                cli_flags: person.cli_flags?.length ? person.cli_flags : undefined,
                system_prompt: person.system_prompt || undefined,
                permission_mode: person.permission_mode || undefined,
                confirm_bypass: person.permission_mode === "bypass" ? true : undefined,
              })
              toast.success(`Started ${person.name} (${res.session.status})`, "People")
              await refreshSessions()
              void openLiveStudios()
            } catch (error) {
              toast.info(error instanceof Error ? error.message : "Failed to start Person session", "People")
              setComposerFocused(true)
            }
          })()
        },
        onCancel: () => setComposerFocused(true),
      })
    } catch (error) {
      toast.info(error instanceof Error ? error.message : "Could not load Studios/People", "Studios")
      setComposerFocused(true)
    }
  }

  const openLiveDoctor = async (studioId = "creative-studio") => {
    setComposerFocused(false)
    const dir = directory()
    try {
      const report = await props.api.getStudioDoctor(studioId, dir)
      openDoctorDialog(dialog, {
        report,
        onCancel: () => setComposerFocused(true),
      })
    } catch (error) {
      toast.info(error instanceof Error ? error.message : "Could not run Studio Doctor", "Doctor")
      setComposerFocused(true)
    }
  }

  const openLiveIntents = async (filterOrInstruction = "") => {
    setComposerFocused(false)
    const dir = directory()
    try {
      const res = await props.api.listIntents(dir)
      if (filterOrInstruction.trim()) {
        const preview = await props.api.parseIntentDiff(filterOrInstruction.trim(), res.intents[0]?.id)
        const lines = [
          `Summary: ${preview.summary}`,
          ...preview.diff.map((line) => `  ${line}`),
          ...(preview.warnings.length > 0 ? [`Warnings: ${preview.warnings.join("; ")}`] : []),
        ].join("\n")
        if (preview.intent_id) {
          openDialogConfirm(dialog, {
            title: "Apply Intent Diff?",
            message: lines,
            label: { confirm: "Apply Diff", cancel: "Cancel" },
            onConfirm: () => {
              void props.api.applyIntentDiff(preview.intent_id!, filterOrInstruction.trim()).then(
                () => {
                  toast.success("Intent diff applied", "Intents")
                  void openLiveIntents()
                },
                (err) => {
                  toast.info(err instanceof Error ? err.message : "Failed to apply intent diff", "Intents")
                  setComposerFocused(true)
                },
              )
            },
            onCancel: () => setComposerFocused(true),
          })
          return
        }
      }

      openIntentsDialog(dialog, {
        intents: res.intents,
        onTogglePause: (intent) => {
          void (async () => {
            try {
              const updated =
                intent.status === "paused"
                  ? await props.api.resumeIntent(intent.id)
                  : await props.api.pauseIntent(intent.id)
              toast.success(`${updated.intent.title} · ${updated.intent.status}`, "Intents")
              void openLiveIntents()
            } catch (error) {
              toast.info(error instanceof Error ? error.message : "Failed to toggle intent", "Intents")
              setComposerFocused(true)
            }
          })()
        },
        onParseDiff: (instruction, intentId) => props.api.parseIntentDiff(instruction, intentId),
        onApplyDiff: async (intentId, instruction) => {
          await props.api.applyIntentDiff(intentId, instruction)
          toast.success("Intent diff applied", "Intents")
          void openLiveIntents()
        },
        onError: (msg) => toast.info(msg, "Intents"),
        onCancel: () => setComposerFocused(true),
      })
    } catch (error) {
      toast.info(error instanceof Error ? error.message : "Could not load Persistent Intent Stack", "Intents")
      setComposerFocused(true)
    }
  }

  const openLiveProjects = async (filter = "") => {
    setComposerFocused(false)
    const dir = directory()
    try {
      const res = await props.api.listProjects(dir)
      openProjectsDialog(dialog, {
        projects: res.projects,
        filter,
        onSelectProject: (project) => {
          toast.success(`Project: ${project.name} (${project.kind ?? "engineering"})`, "Projects")
          setComposerFocused(true)
        },
        onCancel: () => setComposerFocused(true),
      })
    } catch (error) {
      toast.info(error instanceof Error ? error.message : "Could not load Projects", "Projects")
      setComposerFocused(true)
    }
  }

  const openLiveBoard = async (projectId?: string) => {
    setComposerFocused(false)
    try {
      const res = await props.api.listBoardIssues(projectId)
      const issues = Array.isArray(res.issues) ? res.issues : []
      if (issues.length === 0) {
        openDialogAlert(dialog, {
          title: projectId ? `Ops Board · ${projectId}` : "Ops Board",
          message: projectId
            ? `No board issues found for project "${projectId}".`
            : "No board issues found. Create issues in Desktop Mission Control -> Ops Board or via /v1/board/issues.",
          onConfirm: () => setComposerFocused(true),
        })
        return
      }
      openDialogSelect(dialog, {
        title: projectId ? `Ops Board · ${projectId} (${issues.length})` : `Ops Board (${issues.length})`,
        placeholder: "Filter issues by title, status, priority, or project…",
        dismissOnSelect: false,
        options: issues.map((issue) => ({
          title: `[${issue.status}] ${issue.title}`,
          value: issue.id,
          category: issue.project_id || "global",
          description: `${issue.priority.toUpperCase()}${issue.assignee_preset_id ? ` · @${issue.assignee_preset_id}` : ""}${issue.wakeup_at ? ` · wakeup ${issue.wakeup_at}` : ""}`,
          searchText: `${issue.id} ${issue.title} ${issue.status} ${issue.priority} ${issue.project_id} ${issue.assignee_preset_id}`,
        })),
        onSelect: (option) => {
          const issue = issues.find((item) => item.id === option.value)
          if (!issue) {
            dialog.clear()
            setComposerFocused(true)
            return
          }
          const details = [
            `ID: ${issue.id}`,
            `Project: ${issue.project_id || "(none)"}`,
            `Status: ${issue.status}  ·  Priority: ${issue.priority}`,
            issue.assignee_preset_id ? `Assignee: @${issue.assignee_preset_id}` : undefined,
            issue.linked_session_id ? `Linked session: ${issue.linked_session_id}` : undefined,
            issue.wakeup_at
              ? `Wakeup: ${issue.wakeup_at}${issue.wakeup_reason ? ` (${issue.wakeup_reason})` : ""}`
              : undefined,
            issue.body ? `\n${issue.body}` : undefined,
          ]
            .filter(Boolean)
            .join("\n")
          openDialogAlert(dialog, {
            title: issue.title,
            message: details,
            onConfirm: () => setComposerFocused(true),
          })
        },
        onCancel: () => setComposerFocused(true),
      })
    } catch (error) {
      toast.info(error instanceof Error ? error.message : "Could not load Ops Board", "Ops Board")
      setComposerFocused(true)
    }
  }

  const openLiveAttention = async (kindFilter = "") => {
    setComposerFocused(false)
    const dir = directory()
    try {
      const res = await props.api.listAttention({
        kind: kindFilter.trim() || undefined,
        status: "pending",
      })
      openAttentionDialog(dialog, {
        items: res.items,
        onDecide: (item, decision) => {
          void (async () => {
            try {
              await props.api.decideAttention(item.id, {
                decision,
                expected_revision_hash: item.revision_hash,
                workspace: dir,
              })
              toast.success(`${decision === "approve" ? "Approved" : "Rejected"}: ${item.title}`, "Attention")
              void openLiveAttention(kindFilter)
            } catch (error) {
              toast.info(error instanceof Error ? error.message : "Failed to submit attention decision", "Attention")
              setComposerFocused(true)
            }
          })()
        },
        onCancel: () => setComposerFocused(true),
      })
    } catch (error) {
      toast.info(error instanceof Error ? error.message : "Could not load Attention inbox", "Attention")
      setComposerFocused(true)
    }
  }

  const openLiveShellOutput = async () => {
    const sessionId = activeSessionId()
    if (!sessionId) {
      toast.info("Open a session to browse shell output", "Shell")
      return
    }
    setComposerFocused(false)
    try {
      const commands = await props.api.listWorkspaceCommands(sessionId)
      const withOutput = shellCommandsWithOutput(commands)
      if (withOutput.length === 0) {
        toast.info("No completed shell command output yet", "Shell")
        setComposerFocused(true)
        return
      }
      const openOne = (item: (typeof withOutput)[number]) => {
        openShellOutputDialog(dialog, {
          command: item.command,
          output: item.output ?? "",
          status: item.status,
          exitCode: item.exit_code,
          onClose: () => setComposerFocused(true),
        })
      }
      if (withOutput.length === 1) {
        openOne(withOutput[0]!)
        return
      }
      openDialogSelect(dialog, {
        title: "Shell output",
        placeholder: "Filter commands…",
        options: withOutput.map((item) => ({
          title: item.command.split("\n")[0] ?? item.command,
          value: item.id,
          description: `${item.status}${item.exit_code !== undefined ? ` · ${item.exit_code}` : ""}`,
          searchText: `${item.command} ${item.status} ${item.id}`,
        })),
        // openOne replaces this picker with the output dialog; keep the
        // stack intact or dialog-select clears the replacement on select.
        dismissOnSelect: false,
        onSelect: (option) => {
          const item = withOutput.find((entry) => entry.id === option.value)
          if (item) openOne(item)
          else setComposerFocused(true)
        },
        onCancel: () => setComposerFocused(true),
      })
    } catch (error) {
      toast.info(
        error instanceof Error ? error.message : "could not list shell commands",
        "Shell",
      )
      setComposerFocused(true)
    }
  }

  const openLiveReviews = async (
    target?: { kind: ActiveReviewKind; id: string },
    automatic = false,
  ) => {
    if (automatic && explicitReviewOpenPending) return
    const sessionId = activeSessionId()
    if (!sessionId) {
      toast.info("Open a session to review pending proposals", "Reviews")
      return
    }
    if (!automatic) setComposerFocused(false)
    const openRevision = ++pendingReviewOpenRevision
    if (!automatic) explicitReviewOpenPending = true
    const inventoryRevision = pendingReviewRevision
    try {
      let reviews = await loadPendingSolidReviews(props.api, sessionId)
      if (openRevision !== pendingReviewOpenRevision || sessionId !== activeSessionId()) return
      if (automatic && dialog.open()) return
      if (inventoryRevision !== pendingReviewRevision) {
        if (automatic) return
        const retryRevision = pendingReviewRevision
        reviews = await loadPendingSolidReviews(props.api, sessionId)
        if (openRevision !== pendingReviewOpenRevision || sessionId !== activeSessionId()) return
        if (retryRevision !== pendingReviewRevision) {
          toast.info("The review queue changed while loading. Press Ctrl+R to retry.", "Reviews")
          setComposerFocused(true)
          return
        }
      }
      setPendingReviewItems(reviews)
      setPendingReviewSessionId(sessionId)
      setPendingReviewInventoryError(false)
      if (reviews.length === 0) {
        if (automatic) return
        openDialogAlert(dialog, {
          title: "Reviews",
          message: "No pending edits, shell commands, or MCP calls.",
          onConfirm: () => setComposerFocused(true),
        })
        return
      }
      const targetIndex = target
        ? reviews.findIndex((item) => item.kind === target.kind && item.id === target.id)
        : 0
      if (target && targetIndex < 0) {
        if (automatic) return
        toast.info(`Review ${target.kind}:${target.id.slice(0, 8)} is no longer pending`, "Reviews")
        setComposerFocused(true)
        return
      }
      setComposerFocused(false)
      openReviewPanel(dialog, {
        reviews,
        initialIndex: Math.max(0, targetIndex),
        onClose: () => setComposerFocused(true),
        onInspect: (target) => inspectSolidReview(props.api, sessionId, target),
        onDecide: async (decision, targets) => {
          const result = await decideSolidReviews(props.api, sessionId, decision, targets)
          await refreshPendingReviews(sessionId)
          const verb = decision === "approve" ? "Approved" : "Rejected"
          if (result.settled.length > 0) {
            toast.success(
              `${verb} ${result.settled.length} review${result.settled.length === 1 ? "" : "s"}`,
              "Reviews",
            )
          }
          if (result.failed.length > 0) {
            toast.info(result.failed[0]!, "Reviews")
          }
          return result
        },
      })
    } catch {
      if (openRevision === pendingReviewOpenRevision && sessionId === activeSessionId()) {
        if (inventoryRevision !== pendingReviewRevision) {
          toast.info("The review queue changed while loading. Press Ctrl+R to retry.", "Reviews")
          setComposerFocused(true)
          return
        }
        setPendingReviewSessionId(sessionId)
        setPendingReviewInventoryError(true)
        toast.info(pendingReviewInventoryFailureNotice(), "Reviews")
        setComposerFocused(true)
      }
    } finally {
      if (!automatic && openRevision === pendingReviewOpenRevision) {
        explicitReviewOpenPending = false
      }
    }
  }

  const integrateSubagent = async (sessionId: string, run: SubagentRunView) => {
    try {
      const result = await props.api.integrateSubagent(sessionId, run.id)
      if (sessionId !== activeSessionId()) {
        toast.info("Agent proposals were created in the original conversation; reopen it to review them.", "Agent changes")
        return
      }
      const reviewTarget = subagentIntegrationReviewTarget(result)
      const summary = subagentIntegrationSummary(result)
      const resolvedNote = result.proposals.length > 0 && !reviewTarget
        ? " · no pending proposals remain; this may be an already-resolved retry"
        : ""
      toast.info(`${summary}${resolvedNote}`, "Agent changes")
      if (reviewTarget) {
        await openLiveReviews({ kind: "patch", id: reviewTarget })
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not prepare agent changes for review", "Agent changes")
    }
  }

  const inSession = createMemo(() => Boolean(activeSessionId()))
  const composerVisible = createMemo(() => inSession() || homeComposerOpen())
  const sessionTitle = createMemo(() => {
    const id = activeSessionId()
    return sessions().find((item) => item.id === id)?.title ?? "Session"
  })

  const openSessionTimeline = () => {
    if (!inSession()) {
      toast.info("Open a session to browse the timeline", "Timeline")
      return
    }
    setComposerFocused(false)
    openSessionTimelineDialog(dialog, {
      messages: messages(),
      onRestore: (entry) => {
        setRestoreToken({ id: `timeline-${entry.id}-${Date.now()}`, text: entry.content })
        toast.success(`Restored turn ${entry.turn}`, "Timeline")
      },
    })
  }

  const openLiveStatus = async () => {
    setComposerFocused(false)
    let provider: string | undefined
    let model: string | undefined
    let usageLine: string | undefined
    let mcpServers: SolidMcpServer[] = []
    try {
      const settings = await props.api.getModelSettings()
      provider = settings.active_provider
      const profile = settings.profiles[settings.active_provider]
      model = profile?.model || settings.active_model
      if (profile) {
        usageLine = profile.base_url
          ? `max out ${profile.max_output_tokens} · key ${profile.api_key_saved ? "saved" : "missing"}`
          : "local CLI harness (subscription managed by CLI)"
      } else if (settings.active_provider_source === "auto-cli") {
        usageLine = "auto-detected local CLI harness"
      }
    } catch {
      // Status still useful without model settings.
    }
    const sessionId = activeSessionId()
    if (sessionId) {
      try {
        const usage = await props.api.getSessionUsage(sessionId)
        const fromUsage = formatUsageLine(usage)
        if (fromUsage) usageLine = fromUsage
      } catch {
        // Keep model settings fallback line.
      }
      try {
        const trusted = await props.api.listSessionMcpServers(sessionId)
        mcpServers = trusted.map((server) => ({
          name: `${server.plugin_name}/${server.server_name}`,
          transport: "plugin",
          status: "trusted" as const,
          scope: "session",
        }))
      } catch {
        mcpServers = []
      }
    }
    try {
      const globalLine = formatGlobalUsageLine(await props.api.getUsage())
      if (globalLine) usageLine = usageLine ? `${usageLine} · ${globalLine}` : globalLine
    } catch {
      // Global usage is additive; model/session status still stands on its own.
    }
    openStatusDialog(dialog, {
      sessionTitle: inSession() ? sessionTitle() : "Home",
      directory: directory(),
      provider,
      model,
      usageLine,
      connection: "LOCAL · loopback",
      mcpServers,
      onOpenMcp: () => void openLiveMcp(),
    })
  }

  const openLiveExecutionHistory = () => {
    setComposerFocused(false)
    openExecutionHistoryDialog(dialog, props.api)
  }

  const openLiveSubagents = () => {
    const sessionId = activeSessionId()
    if (!sessionId) {
      openDialogAlert(dialog, {
        title: "Session required",
        message: "Open a conversation before inspecting delegated agents.",
        onConfirm: () => setComposerFocused(true),
      })
      return
    }
    setComposerFocused(false)
    openSubagentRunsDialog(dialog, {
      api: props.api,
      sessionId,
      onCancelled: (run) => toast.info(
        `Run ${run.id} is ${run.status}${run.cancel_requested ? " · cancellation requested" : ""}.`,
        "Agent",
      ),
      onIntegrate: (run) => { void integrateSubagent(sessionId, run) },
      onFollowUp: (run) => {
        void props.api.listSessions().then((items) => {
          const child = items.find((item) => item.id === run.child_session_id)
          if (!child) {
            toast.error("Child session is unavailable", "Agents")
            return
          }
          void openSession(sessionEntry(child))
        }).catch((error: unknown) => {
          toast.error(error instanceof Error ? error.message : "Could not open child session", "Agents")
        })
      },
    })
  }

  const openLiveDelegate = async (initialTask: string, initialRole?: string) => {
    const sessionId = activeSessionId()
    if (!sessionId) {
      openDialogAlert(dialog, {
        title: "Session required",
        message: "Open a conversation before delegating a task.",
        onConfirm: () => setComposerFocused(true),
      })
      return
    }
    setComposerFocused(false)
    try {
      const settings = await props.api.getModelSettings()
      const configured = new Set(settings.configured_providers ?? [])
      const catalogs = await loadDelegateCatalogs(
        settings.providers ?? [],
        configured,
        async (providerId) => (await props.api.listProviderModels(providerId)).models,
      )
      const models = catalogs.flatMap(({ provider, models: catalogModels }) =>
        catalogModels.map((model) => catalogEntryToSolidModel(provider.id, provider.name, {
          ...model,
          id: safeModelCatalogText(model.id) || model.id,
          name: safeModelCatalogText(model.name) || model.name,
        })))
      const catalogFailures = catalogs.flatMap(({ provider, error }) => error
        ? [{ providerId: provider.id, providerName: provider.name, detail: error }]
        : [])
      for (const providerId of configured) {
        const profileModel = settings.profiles[providerId]?.model
        if (!profileModel || models.some((model) => model.providerID === providerId && model.modelID === profileModel)) continue
        const provider = settings.providers.find((item) => item.id === providerId)
        models.push({
          providerID: providerId,
          modelID: profileModel,
          name: profileModel,
          providerName: provider?.name ?? providerId,
        })
      }
      const profile = settings.profiles[settings.active_provider]
      const currentModel = profile?.model ? {
        providerID: settings.active_provider,
        modelID: profile.model,
        name: profile.model,
        providerName: settings.providers.find((provider) => provider.id === settings.active_provider)?.name,
      } : undefined
      if (currentModel && !models.some((model) => model.providerID === currentModel.providerID && model.modelID === currentModel.modelID)) models.unshift(currentModel)
      openSubagentDelegateDialog(dialog, {
        roles: [
          { id: "explorer", description: "Read-only repository investigation" },
          { id: "reviewer", description: "Read-only code and change review" },
          { id: "implementer", description: "File edits only; parent reviews changes and runs tests" },
        ],
        models,
        initialRole,
        catalogFailures,
        onRetryProviderCatalog: (providerId, roleId) => {
          const failed = catalogFailures.find((failure) => failure.providerId === providerId)
          if (!failed) return
          void openLiveDelegate(initialTask, roleId)
        },
        currentModel,
        initialTask,
        onSubmit: (input) => {
          void props.api.createSubagent(sessionId, {
            request_id: crypto.randomUUID(),
            agent_id: input.agent_id,
            task: input.task,
            target: input.target,
            mode: "async",
          }).then((run) => {
            toast.success(`Queued ${run.agent_id} · ${run.provider}/${run.model}`, "Agent")
            openSubagentRunsDialog(dialog, {
              api: props.api,
              sessionId,
              onCancelled: (childRun) => toast.info(
                `Run ${childRun.id} is ${childRun.status}${childRun.cancel_requested ? " · cancellation requested" : ""}.`,
                "Agent",
              ),
              onIntegrate: (childRun) => { void integrateSubagent(sessionId, childRun) },
            })
          }).catch((error: unknown) => {
            openDialogAlert(dialog, {
              title: "Could not delegate task",
              message: error instanceof Error ? error.message : "The server could not create the delegated run.",
              onConfirm: () => setComposerFocused(true),
            })
          })
        },
      })
    } catch (error) {
      openDialogAlert(dialog, {
        title: "Could not load agent models",
        message: error instanceof Error ? error.message : "Provider settings are unavailable.",
        onConfirm: () => setComposerFocused(true),
      })
    }
  }

  const refreshActiveTeamwork = async (sessionId = activeSessionId()) => {
    if (!sessionId) {
      setActiveTeamwork(undefined)
      return
    }
    try {
      const listed = await props.api.listTeamwork(sessionId)
      if (disposed || activeSessionId() !== sessionId) return
      setActiveTeamwork(listed.active ?? undefined)
    } catch {
      // Best-effort status bar cue; dialog surfaces explicit errors.
    }
  }

  const integrateTeamworkResult = async (sessionId: string, result: ApiTeamworkIntegrateResponse) => {
    await refreshPendingReviews(sessionId)
    if (sessionId !== activeSessionId()) {
      toast.info("Team proposals were created in the original conversation; reopen it to review them.", "Teamwork")
      return
    }
    toast.info(teamworkIntegrationSummary(result), "Teamwork")
    const target = teamworkIntegrationReviewTarget(result)
    if (target) {
      await openLiveReviews({ kind: "patch", id: target })
    } else if (result.total_conflicts > 0) {
      openDialogAlert(dialog, {
        title: "Teamwork integration",
        message: teamworkIntegrationSummary(result),
        onConfirm: () => setComposerFocused(true),
      })
    } else {
      setComposerFocused(true)
    }
  }

  const openLiveTeamworkStatusDialogFor = (sessionId: string, snapshot: ApiTeamworkRunSnapshot) => {
    setComposerFocused(false)
    setActiveTeamwork(isTeamworkActiveStatus(snapshot.run.status) ? snapshot : undefined)
    openTeamworkStatusDialog(dialog, {
      api: props.api,
      sessionId,
      initialSnapshot: snapshot,
      subscribeRefresh: subscribeTeamworkRefresh,
      onSnapshotChange: (next) => {
        if (activeSessionId() === sessionId) {
          setActiveTeamwork(isTeamworkActiveStatus(next.run.status) ? next : undefined)
        }
      },
      onResumeInterview: (next) => {
        openLiveTeamworkInterview(sessionId, next)
      },
      onOpenReviewPanel: (result) => {
        void integrateTeamworkResult(sessionId, result)
      },
      onClose: () => setComposerFocused(true),
    })
  }

  const openLiveTeamworkInterview = (sessionId: string, snapshot: ApiTeamworkRunSnapshot) => {
    setComposerFocused(false)
    setActiveTeamwork(isTeamworkActiveStatus(snapshot.run.status) ? snapshot : undefined)
    openTeamworkInterviewDialog(dialog, {
      api: props.api,
      sessionId,
      initialSnapshot: snapshot,
      subscribeRefresh: subscribeTeamworkRefresh,
      onSnapshotChange: (next) => {
        if (activeSessionId() === sessionId) {
          setActiveTeamwork(isTeamworkActiveStatus(next.run.status) ? next : undefined)
        }
      },
      onTransitionToStatus: (next) => {
        openLiveTeamworkStatusDialogFor(sessionId, next)
      },
      onCancelled: () => {
        if (activeSessionId() === sessionId) setActiveTeamwork(undefined)
        toast.info("Teamwork run cancelled.", "Teamwork")
        setComposerFocused(true)
      },
      onClose: () => setComposerFocused(true),
    })
  }

  const launchTeamworkInSession = async (sessionId: string, prompt: string, skipInterview: boolean) => {
    const policy = executionPolicyForAgent(executionPolicy())
    await syncExecutionPolicyToServer(policy, false)
    try {
      const snapshot = await props.api.createTeamwork(sessionId, {
        request_id: crypto.randomUUID(),
        prompt,
        skip_interview: skipInterview,
        execution_policy: policy,
      })
      if (disposed || activeSessionId() !== sessionId) return
      setActiveTeamwork(isTeamworkActiveStatus(snapshot.run.status) ? snapshot : undefined)
      if (snapshot.run.status === "interviewing") {
        openLiveTeamworkInterview(sessionId, snapshot)
      } else {
        openLiveTeamworkStatusDialogFor(sessionId, snapshot)
      }
    } catch (error) {
      openDialogAlert(dialog, {
        title: "Could not start Teamwork",
        message: error instanceof Error ? error.message : "The server could not start the teamwork run.",
        onConfirm: () => setComposerFocused(true),
      })
    }
  }

  const startLiveTeamwork = async (prompt: string, skipInterview: boolean) => {
    setComposerFocused(false)
    let sessionId = activeSessionId()
    if (!sessionId) {
      const dir = directory()
      if (!dir) {
        openDialogAlert(dialog, {
          title: "Workspace required",
          message: "Select or open a workspace directory before starting Teamwork.",
          onConfirm: () => setComposerFocused(true),
        })
        return
      }
      try {
        const created = await props.api.createSession(teamworkSessionTitle(prompt), dir)
        await refreshSessions()
        await openSession(sessionEntry(created))
        sessionId = created.id
      } catch (error) {
        openDialogAlert(dialog, {
          title: "Could not create session",
          message: error instanceof Error ? error.message : "Failed to create a session for Teamwork.",
          onConfirm: () => setComposerFocused(true),
        })
        return
      }
    }
    if (!prompt.trim()) {
      openTeamworkLaunchDialog(dialog, {
        initialSkipInterview: skipInterview,
        onLaunch: ({ prompt: goal, skipInterview: skip }) => {
          void launchTeamworkInSession(sessionId!, goal, skip)
        },
        onCancel: () => setComposerFocused(true),
      })
      return
    }
    await launchTeamworkInSession(sessionId, prompt.trim(), skipInterview)
  }

  const openLiveTeamworkStatus = async () => {
    const sessionId = activeSessionId()
    if (!sessionId) {
      openDialogAlert(dialog, {
        title: "Session required",
        message: "Open or start a session before inspecting or cancelling a teamwork run.",
        onConfirm: () => setComposerFocused(true),
      })
      return
    }
    setComposerFocused(false)
    try {
      const listed = await props.api.listTeamwork(sessionId)
      const snapshot = listed.active
        ?? (listed.runs[0] ? await props.api.getTeamwork(sessionId, listed.runs[0].id) : undefined)
      if (!snapshot) {
        openDialogAlert(dialog, {
          title: "Teamwork",
          message: "No teamwork runs in this session yet. Type /teamwork <goal> to start one.",
          onConfirm: () => setComposerFocused(true),
        })
        return
      }
      openLiveTeamworkStatusDialogFor(sessionId, snapshot)
    } catch (error) {
      openDialogAlert(dialog, {
        title: "Teamwork status unavailable",
        message: error instanceof Error ? error.message : "Could not load teamwork status.",
        onConfirm: () => setComposerFocused(true),
      })
    }
  }

  const cancelLiveTeamwork = async () => {
    const sessionId = activeSessionId()
    if (!sessionId) {
      openDialogAlert(dialog, {
        title: "Session required",
        message: "Open or start a session before inspecting or cancelling a teamwork run.",
        onConfirm: () => setComposerFocused(true),
      })
      return
    }
    setComposerFocused(false)
    try {
      const listed = await props.api.listTeamwork(sessionId)
      if (!listed.active) {
        toast.info("No active teamwork run to stop", "Teamwork")
        setActiveTeamwork(undefined)
        setComposerFocused(true)
        return
      }
      const cancelled = await props.api.cancelTeamwork(sessionId, listed.active.run.id)
      setActiveTeamwork(isTeamworkActiveStatus(cancelled.run.status) ? cancelled : undefined)
      toast.success(`Teamwork · ${cancelled.run.status}`, "Teamwork")
      setComposerFocused(true)
    } catch (error) {
      openDialogAlert(dialog, {
        title: "Could not stop Teamwork",
        message: error instanceof Error ? error.message : "Failed to cancel teamwork run.",
        onConfirm: () => setComposerFocused(true),
      })
    }
  }

  const [composerSkills, setComposerSkills] = createSignal<SkillCatalogEntry[]>([])
  const [skillCatalogStatus, setSkillCatalogStatus] = createSignal<string>()
  const [mcpArgumentServers, setMcpArgumentServers] = createSignal<SlashArgument[]>([])
  const [configuredMcpArguments, setConfiguredMcpArguments] = createSignal<SlashArgument[]>([])
  const [reviewArgumentItems, setReviewArgumentItems] = createSignal<SolidReviewItem[]>([])
  let pendingReviewRevision = 0
  let pendingReviewOpenRevision = 0
  let explicitReviewOpenPending = false
  const knownPendingReviewIds = new Map<string, Set<string>>()
  const turnPendingReviewBaselines = new Map<string, Set<string> | null>()
  const refreshPendingReviews = async (sessionId = activeSessionId(), detectNew = false) => {
    // Background completions must not invalidate a pending refresh for the
    // currently focused tab.
    if (sessionId && sessionId !== activeSessionId()) return
    if (!sessionId) {
      pendingReviewRevision++
      setPendingReviewItems([])
      setPendingReviewSessionId(undefined)
      setPendingReviewInventoryError(false)
      return null
    }
    if (pendingReviewSessionId() !== sessionId) {
      setPendingReviewItems([])
      setPendingReviewSessionId(sessionId)
      setPendingReviewInventoryError(false)
    }
    const revision = ++pendingReviewRevision
    try {
      const items = await loadPendingSolidReviews(props.api, sessionId)
      if (revision !== pendingReviewRevision || sessionId !== activeSessionId()) return undefined
      const previousIds = knownPendingReviewIds.get(sessionId)
      const hasTurnBaseline = turnPendingReviewBaselines.has(sessionId)
      const baseline = detectNew
        ? (hasTurnBaseline ? turnPendingReviewBaselines.get(sessionId) : previousIds)
        : undefined
      const newReview = detectNew
        ? baseline
          ? items.find((item) => !baseline.has(`${item.kind}:${item.id}`))
          : items[0]
        : undefined
      knownPendingReviewIds.set(sessionId, new Set(items.map((item) => `${item.kind}:${item.id}`)))
      setPendingReviewItems(items)
      setPendingReviewInventoryError(false)
      return newReview ?? null
    } catch {
      if (revision === pendingReviewRevision && sessionId === activeSessionId()) {
        // Preserve known pending work during transient inventory failures and
        // show an explicit unavailable cue if this session has no prior view.
        setPendingReviewInventoryError(true)
      }
      return undefined
    }
  }
  const currentPendingReviewItems = () =>
    pendingReviewSessionId() === activeSessionId() ? pendingReviewItems() : []
  createEffect(() => {
    void refreshPendingReviews(activeSessionId())
  })
  const cliApprovalPoller = createCliApprovalPoller({
    list: (sessionId) => props.api.listCliToolApprovals(sessionId),
    isCurrent: (sessionId) =>
      activeTurnId() !== undefined
      && activeTurnSessionId === sessionId
      && activeSessionId() === sessionId,
    onPending: async (sessionId) => {
      const newReview = await refreshPendingReviews(sessionId, true)
      if (newReview === undefined) return false
      if (newReview && activeSessionId() === sessionId && !dialog.open()) {
        void openLiveReviews({ kind: newReview.kind, id: newReview.id }, true)
      }
      return true
    },
  })
  createEffect(() => {
    const operationId = activeTurnId()
    const focusedSessionId = activeSessionId()
    const sessionId = activeTurnSessionId
    if (operationId && sessionId && focusedSessionId === sessionId) {
      cliApprovalPoller.start(sessionId)
    } else {
      cliApprovalPoller.stop()
    }
    onCleanup(() => cliApprovalPoller.stop())
  })
  const [pluginLinkArguments, setPluginLinkArguments] = createSignal<SlashArgument[]>([])
  const [libraryEntryArguments, setLibraryEntryArguments] = createSignal<SlashArgument[]>([])
  const [installedLibraryArguments, setInstalledLibraryArguments] = createSignal<SlashArgument[]>([])
  const wantsSkillSuggestions = createMemo(() => {
    const draft = composerDraft()
    return /(^|\s)\$/.test(draft) || /^\/skill\s+(?:on|off|run)\s+/.test(draft)
  })
  const mcpTrustCompletionAction = createMemo(() => {
    const match = /^\/mcp\s+(trust|untrust)\s+/i.exec(composerDraft())
    const action = match?.[1]?.toLowerCase()
    return action === "trust" || action === "untrust" ? action : undefined
  })
  const configuredMcpCompletionScope = createMemo(() => {
    const match = /^\/mcp\s+(?:remove|enable|disable)(?:\s+(user|project))?\s+/i.exec(composerDraft())
    if (!match) return undefined
    return match[1]?.toLowerCase() === "project" ? "project" : "user"
  })
  const reviewCompletionKind = createMemo(() => {
    const draft = composerDraft()
    if (/^\/patch\s+(?:show|approve|reject)\s+/i.test(draft)) return "patch"
    if (/^\/command\s+(?:show|approve|reject)\s+/i.test(draft)) return "command"
    if (/^\/mcp\s+call\s+(?:show|approve|reject)\s+/i.test(draft)) return "mcp"
    return undefined
  })
  const wantsPluginRemovalSuggestions = createMemo(() =>
    /^\/plugin\s+(?:remove|scope)\s+/i.test(composerDraft()),
  )
  const wantsLibrarySuggestions = createMemo(() =>
    /^\/library\s+(?:install|remove)\s+/i.test(composerDraft()),
  )
  const skillDirectory = createMemo(() =>
    sessions().find((session) => session.id === activeSessionId())?.directory ?? directory(),
  )
  createEffect(() => {
    const root = skillDirectory()
    const sessionId = activeSessionId()
    const wanted = wantsSkillSuggestions()
    setComposerSkills([])
    setSkillCatalogStatus(undefined)
    if (!wanted) return
    let current = true
    onCleanup(() => { current = false })
    setSkillCatalogStatus("Loading workspace Skills…")
    void props.api.listPlugins(root).then((catalog) => {
      if (!current || sessionId !== activeSessionId()) return
      const entries = skillCatalogFromPlugins(catalog)
      setComposerSkills(entries)
      setSkillCatalogStatus(entries.length ? undefined : "No workspace Skills · /plugins to add one")
    }).catch(() => {
      if (!current) return
      setSkillCatalogStatus("Skills unavailable · use /skills to retry")
    })
  })
  createEffect(() => {
    const scope = configuredMcpCompletionScope()
    const root = directory()
    const sessionId = activeSessionId()
    setConfiguredMcpArguments([])
    if (!scope) return
    let current = true
    onCleanup(() => { current = false })
    void props.api.listConfiguredMcpServers(root).then((catalog) => {
      if (!current || sessionId !== activeSessionId() || root !== directory()) return
      setConfiguredMcpArguments(catalog.servers
        .filter((server) => server.scope === scope)
        .map((server) => ({
          value: server.name,
          description: `${server.scope} · ${server.enabled ? "enabled" : "disabled"} · ${server.transport}`,
        })))
    }).catch(() => {
      if (current) setConfiguredMcpArguments([])
    })
  })
  createEffect(() => {
    const sessionId = activeSessionId()
    const root = directory()
    const action = mcpTrustCompletionAction()
    setMcpArgumentServers([])
    if (!action || !sessionId) return
    let current = true
    onCleanup(() => { current = false })
    void Promise.all([
      props.api.listConfiguredMcpServers(root),
      props.api.listSessionMcpServers(sessionId),
    ]).then(([configured, trusted]) => {
      if (!current || sessionId !== activeSessionId()) return
      const rows = solidMcpServersFromCatalog(configured, trusted)
      const eligible = rows.filter((server) =>
        action === "untrust"
          ? server.status === "trusted"
          : server.status === "available",
      )
      setMcpArgumentServers(
        eligible.map((server) => ({
          value: server.name,
          description: `${server.transport} · ${server.status}`,
        })),
      )
    }).catch(() => {
      if (current) setMcpArgumentServers([])
    })
  })
  createEffect(() => {
    const sessionId = activeSessionId()
    const kind = reviewCompletionKind()
    setReviewArgumentItems([])
    if (!kind || !sessionId) return
    let current = true
    onCleanup(() => { current = false })
    void loadPendingSolidReviews(props.api, sessionId).then((items) => {
      if (!current || sessionId !== activeSessionId()) return
      setReviewArgumentItems(items)
    }).catch(() => {
      if (current) setReviewArgumentItems([])
    })
  })
  createEffect(() => {
    const wanted = wantsPluginRemovalSuggestions()
    setPluginLinkArguments([])
    if (!wanted) return
    let current = true
    onCleanup(() => { current = false })
    void props.api.listPluginLinks().then((catalog) => {
      if (!current) return
      setPluginLinkArguments(catalog.links.map((link) => ({
        value: link.name,
        description: `[${formatPluginScopeBadge(link.scope)}] ${link.path}`,
      })))
    }).catch(() => {
      if (current) setPluginLinkArguments([])
    })
  })
  createEffect(() => {
    const wanted = wantsLibrarySuggestions()
    setLibraryEntryArguments([])
    setInstalledLibraryArguments([])
    if (!wanted) return
    let current = true
    onCleanup(() => { current = false })
    void props.api.listLibraryPlugins().then((catalog) => {
      if (!current) return
      setLibraryEntryArguments(
        catalog.entries
          .filter((entry) => entry.installable)
          .map((entry) => ({
            value: entry.id,
            description: `${entry.trust} · ${entry.review_provenance_valid ? "provenance valid" : "provenance invalid"}${entry.installed ? " · installed" : ""}`,
          })),
      )
      setInstalledLibraryArguments(
        catalog.entries
          .filter((entry) => entry.installed)
          .map((entry) => ({
            value: entry.id,
            description: `v${entry.version} · ${entry.trust}`,
          })),
      )
    }).catch(() => {
      if (!current) return
      setLibraryEntryArguments([])
      setInstalledLibraryArguments([])
    })
  })

  const openLiveSkills = async (filter = "") => {
    setComposerFocused(false)
    const sessionId = activeSessionId()
    try {
      const [catalog, enabled] = await Promise.all([
        props.api.listPlugins(skillDirectory()),
        sessionId
          ? props.api.listSessionSkills(sessionId)
          : Promise.resolve([] as Awaited<ReturnType<typeof props.api.listSessionSkills>>),
      ])
      const entries = skillCatalogFromPlugins(catalog, enabled)
      const needle = filter.trim().toLowerCase()
      const skills = entries.filter((skill) => {
        if (!needle) return true
        const haystack = `${skill.key} ${skill.description}`.toLowerCase()
        return needle.split(/\s+/).every((token) => haystack.includes(token))
      })
      if (skills.length === 0) {
        openDialogAlert(dialog, {
          title: "Skills",
          message: needle
            ? `No skills match “${filter.trim()}”. Link a plugin with /plugins, then retry.`
            : "No skills discovered for this workspace. Link an Agent Plugin package (/plugins) or open a session with skills enabled.",
          onConfirm: () => setComposerFocused(true),
        })
        return
      }
      openSkillDialog(dialog, {
        skills,
        onSelect: (skill) => {
          const token = `$${skill.key}`
          const current = composerDraft().trimEnd()
          const next = current ? `${current} ${token}` : token
          setRestoreToken({ id: `skill-${skill.key}-${Date.now()}`, text: next })
          setComposerFocused(true)
          toast.success(`Inserted ${token}`, "Skills")
        },
      })
    } catch (error) {
      openDialogAlert(dialog, {
        title: "Skills",
        message: error instanceof Error ? error.message : "could not list skills",
        onConfirm: () => setComposerFocused(true),
      })
    }
  }

  const mcpWorkflows = createLiveMcpWorkflows({
    api: props.api,
    dialog,
    toast,
    directory,
    sessionId: activeSessionId,
    setComposerFocused,
  })
  const pluginWorkflows = createLivePluginWorkflows({
    api: props.api,
    dialog,
    toast,
    setComposerFocused,
  })
  const libraryWorkflows = createLiveLibraryWorkflows({
    api: props.api,
    dialog,
    toast,
    setComposerFocused,
  })
  const openLiveMcp = (filter = "") => {
    const context = { directory: directory(), sessionId: activeSessionId() }
    return openLiveMcpDialog({
      api: props.api,
      dialog,
      toast,
      ...context,
      setComposerFocused,
      isCurrentContext: () => directory() === context.directory && activeSessionId() === context.sessionId,
      runTrustAction: (trusted, key, target) => { void mcpWorkflows.runTrustAction(trusted, key, target) },
      runConfigure: (action, scope, name, target) => { void mcpWorkflows.runConfigure(action, scope, name, target) },
      filter,
    })
  }

  const openLiveMap = async (hint = "") => {
    const sessionId = activeSessionId()
    if (!sessionId) {
      openDialogAlert(dialog, {
        title: "Repository map",
        message: "Open a session first, then run /map [hint].",
        onConfirm: () => setComposerFocused(true),
      })
      return
    }
    setComposerFocused(false)
    try {
      const map = await props.api.getWorkspaceMap(sessionId, hint)
      openDialogAlert(dialog, {
        title: "Repository map",
        message: formatRepositoryMapSummary(map, hint),
        onConfirm: () => setComposerFocused(true),
      })
      setStatus(
        `● repository map  ·  ${map.bytes} B · ${map.file_count} files · ${map.symbol_count} symbols${map.truncated ? " · truncated" : ""}`,
      )
    } catch (error) {
      openDialogAlert(dialog, {
        title: "Repository map",
        message: error instanceof Error ? error.message : "repository map unavailable",
        onConfirm: () => setComposerFocused(true),
      })
    }
  }

  const loadOlderHistory = async () => {
    const sessionId = activeSessionId()
    if (!sessionId) {
      openDialogAlert(dialog, {
        title: "History",
        message: "Open a session first, then run /history older.",
        onConfirm: () => setComposerFocused(true),
      })
      return
    }
    const before = oldestTurnId()
    if (!historyHasOlder() || before === undefined) {
      toast.info("No earlier chat messages", "History")
      return
    }
    const viewRevision = sessionViewRevision
    const pageRevision = historyRevision
    const isCurrent = () => !disposed
      && viewRevision === sessionViewRevision
      && pageRevision === historyRevision
    setStatus(formatBusyStatus("loading earlier messages…"))
    try {
      const older = await props.api.listMessages(sessionId, {
        before,
        limit: historyPageSize,
      })
      if (!isCurrent()) return
      applyHistoryPage(older, "prepend")
      toast.success(
        older.length > 0
          ? `Loaded ${older.length} earlier message${older.length === 1 ? "" : "s"}`
          : "No earlier chat messages",
        "History",
      )
      setStatus("● connected  ·  listening for activity")
    } catch (error) {
      if (!isCurrent()) return
      setStatus(
        formatErrorStatus(
          `history load failed  ·  ${error instanceof Error ? error.message : "request failed"}`,
        ),
      )
    }
  }

  const openLiveExport = () => {
    if (!inSession()) {
      toast.info("Open a session to export", "Export")
      return
    }
    setComposerFocused(false)
    openDialogExportOptions(dialog, {
      defaultThinking: true,
      onConfirm: async (options) => {
        const body = formatSessionExport(
          messages(),
          {
            title: sessionTitle(),
            directory: directory(),
            sessionId: activeSessionId(),
          },
          {
            format: options.format,
            tools: options.tools,
            thinking: options.thinking,
            sanitize: options.sanitize,
          },
        )
        if (options.action === "copy") {
          const clipboard = globalThis.navigator?.clipboard
          if (clipboard?.writeText) {
            try {
              await clipboard.writeText(body)
              dialog.clear()
              toast.success(`Copied · ${options.format} (${body.length} chars)`, "Export")
              return
            } catch {
              // Fall through to file export hint.
            }
          }
          dialog.clear()
          toast.info("Clipboard unavailable; use Export to file", "Export")
          return
        }
        const path = sessionExportPath(options.format)
        try {
          writeSessionExport(path, body)
          openDialogExportResult(dialog, { path })
        } catch (error) {
          dialog.clear()
          toast.info(
            error instanceof Error ? error.message : "could not write export",
            "Export",
          )
        }
      },
    })
  }

  const refreshSessions = async () => {
    try {
      const listed = await props.api.listSessions()
      const activeId = activeSessionId()
      const combined = mergeListedSessionsWithAssistant(
        listed,
        activeId,
        activeId ? sessionDetailsById()[activeId] : undefined,
      )
      rememberSessionDetails(combined)
      setSessions(combined.map(sessionEntry))
      setSelectedIndex((index) => Math.min(index, Math.max(0, combined.length - 1)))
      if (!activeSessionId()) {
        setStatus(formatHomeSessionStatus(selectedIndex(), combined.length))
      }
    } catch (error) {
      noteError(
        "sessions.list",
        `server unavailable  ·  ${error instanceof Error ? error.message : "request failed"}`,
        directory(),
        "Session list failed",
      )
    }
  }

  const restoreSessionOperations = (
    sessionId: string,
    operations: ApiSessionOperation[],
    snapshotRevision: number,
  ) => {
    if (!Array.isArray(operations)) return
    const reconciled = operations.map(({ id, status }) => ({ id, status }))
    // Only events received during this fetch supersede its snapshot. Older
    // events must not overwrite a newer server state (e.g. running -> cancelling).
    for (const [id, observed] of observedOperationStatuses) {
      if (observed.sessionId !== sessionId || observed.revision <= snapshotRevision) continue
      const operation = reconciled.find((item) => item.id === id)
      if (operation) operation.status = observed.status
      else reconciled.push({ id, status: observed.status })
    }
    const queued = reconciled.filter((operation) => operation.status === "queued")
    const queuedIds = new Set(queued.map((operation) => operation.id))
    const knownIds = new Set(reconciled.map((operation) => operation.id))
    const current = queuedFollowUps()
    const localRequests = current.filter((item) =>
      item.sessionId === sessionId && queuedOperationIds.has(item.id) && !knownIds.has(item.id)
    )
    for (const item of current) {
      if (item.sessionId === sessionId && !queuedIds.has(item.id) && !localRequests.includes(item)) {
        queuedOperationIds.delete(item.id)
      }
    }
    const recovered = queued.map((operation) => {
      queuedOperationIds.add(operation.id)
      return current.find((item) => item.id === operation.id)
        ?? { id: operation.id, sessionId }
    })
    setQueuedFollowUps((items) => [
      ...items.filter((item) => item.sessionId !== sessionId),
      ...recovered,
      ...localRequests,
    ])

    const active = reconciled.filter((operation) =>
      operation.status === "running" || operation.status === "cancelling"
    ).at(-1)
    const latest = reconciled.at(-1)
    if (!activeTurnId() || activeTurnSessionId === sessionId) {
      if (active) {
        setActiveTurnId(active.id)
        activeTurnSessionId = sessionId
        setSending(true)
        setCancelling(active.status === "cancelling")
        setStreaming(false)
        turnController = new AbortController()
      } else if (activeTurnSessionId === sessionId) {
        setActiveTurnId(undefined)
        activeTurnSessionId = undefined
        setSending(false)
        setCancelling(false)
        setStreaming(false)
        turnController = undefined
      }
    }

    if (sessionId !== activeSessionId()) return
    const waiting = queued.length + localRequests.length
    if (activeTurnSessionId === sessionId && activeTurnId()) {
      const activity = active?.status === "cancelling" ? "Cancellation requested…" : "Veasel is working…"
      setStatus(formatBusyStatus(waiting > 0
        ? `${activity} · ${waiting} follow-up${waiting === 1 ? "" : "s"} queued`
        : activity))
    } else if (activeTurnId()) {
      setStatus(formatBusyStatus("Turn active in another session"))
    } else if (waiting > 0) {
      setStatus(formatBusyStatus(`${waiting} follow-up${waiting === 1 ? "" : "s"} queued`))
    } else if (latest?.status === "uncertain") {
      setStatus(formatWarnStatus("Outcome uncertain; inspect the workspace before retrying"))
    } else {
      setStatus("● connected  ·  listening for activity")
    }
  }

  const openSession = async (session: SolidSessionEntry) => {
    rememberSessionDraft()
    streamDeltaBatch.clear()
    clearLiveSessionIndicators()
    setSessionDirectory(session.directory)
    const viewRevision = ++sessionViewRevision
    const kind: SessionKind = sessionDetailsById()[session.id]?.session_kind === "veasel_assistant"
      ? "veasel_assistant"
      : "workspace"
    setActiveSessionKind(kind)
    setActiveSessionId(session.id)
    if (kind === "veasel_assistant") {
      void props.api.getAssistantState().then((res) => {
        if (!disposed && activeSessionId() === session.id && res?.state) {
          setAssistantState(res.state)
        }
      }).catch(() => {})
    }
    restoreSessionDraft(session.id)
    setUnreadSessionIds((current) => clearSessionUnread(current, session.id))
    setMessages([])
    setOldestTurnId(undefined)
    setHistoryHasOlder(false)
    setStreamingText("")
    setStreaming(false)
    setActiveTeamwork(undefined)
    setRestoringSessionOperations(session.id)
    void refreshActiveTeamwork(session.id)
    setStatus(formatBusyStatus("Restoring session activity…"))
    setHomeComposerOpen(false)
    setComposerFocused(true)
    const snapshotRevision = operationEventRevision
    try {
      const operationsPromise = props.api.listSessionOperations(session.id).then(
        (operations) => ({ operations }),
        (error: unknown) => ({ error }),
      )
      const turns = await props.api.listMessages(session.id, { limit: historyPageSize })
      if (disposed || viewRevision !== sessionViewRevision) return
      applyHistoryPage(Array.isArray(turns) ? turns : [], "replace")
      const operationsResult = await operationsPromise
      if (disposed || viewRevision !== sessionViewRevision) return
      if ("operations" in operationsResult) {
        restoreSessionOperations(session.id, operationsResult.operations, snapshotRevision)
      } else {
        setStatus("● connected  ·  listening for activity")
        noteError(
          "sessions.operations",
          `could not restore queued turns · ${operationsResult.error instanceof Error ? operationsResult.error.message : "request failed"}`,
          session.id,
          "Turn recovery unavailable",
        )
      }
      setRestoringSessionOperations((current) => current === session.id ? undefined : current)
    } catch (error) {
      if (disposed || viewRevision !== sessionViewRevision) return
      setRestoringSessionOperations((current) => current === session.id ? undefined : current)
      noteError(
        "sessions.open",
        `could not open session  ·  ${error instanceof Error ? error.message : "request failed"}`,
        session.id,
        "Open session failed",
      )
    }
  }

  const openAssistantSession = async () => {
    dismissHomeComposer()
    rememberSessionDraft()
    streamDeltaBatch.clear()
    clearLiveSessionIndicators()
    const viewRevision = ++sessionViewRevision
    setStatus(formatBusyStatus("Opening Veasel Management Assistant…"))
    try {
      const response = await props.api.getAssistantSession()
      if (disposed || viewRevision !== sessionViewRevision) return
      const session = response.session
      if (!session?.id) throw new Error("Assistant session unavailable")
      const normalizedSession: ApiSession = {
        ...session,
        session_kind: session.session_kind ?? "veasel_assistant",
      }
      upsertSessionDetail(normalizedSession)
      setSessions((current) => {
        const entry = sessionEntry(normalizedSession)
        const idx = current.findIndex((item) => item.id === normalizedSession.id)
        if (idx >= 0) {
          const next = [...current]
          next[idx] = entry
          return next
        }
        return [entry, ...current]
      })
      setAssistantState(response.state)
      setActiveSessionKind("veasel_assistant")
      setSessionDirectory(normalizedSession.directory || directory())
      setActiveSessionId(normalizedSession.id)
      restoreSessionDraft(normalizedSession.id)
      setUnreadSessionIds((current) => clearSessionUnread(current, normalizedSession.id))
      setStreamingText("")
      setStreaming(false)
      setActiveTeamwork(undefined)
      applyHistoryPage(Array.isArray(response.messages) ? response.messages : [], "replace")
      setHomeComposerOpen(false)
      setComposerFocused(true)
      const snapshotRevision = operationEventRevision
      setRestoringSessionOperations(normalizedSession.id)
      try {
        const operations = await props.api.listSessionOperations(normalizedSession.id)
        if (disposed || viewRevision !== sessionViewRevision) return
        if (Array.isArray(operations)) {
          restoreSessionOperations(normalizedSession.id, operations, snapshotRevision)
        } else {
          setStatus("● connected  ·  Veasel Assistant ready")
        }
      } catch {
        if (disposed || viewRevision !== sessionViewRevision) return
        setStatus("● connected  ·  Veasel Assistant ready")
      } finally {
        setRestoringSessionOperations((current) =>
          current === normalizedSession.id ? undefined : current,
        )
      }
    } catch (error) {
      if (disposed || viewRevision !== sessionViewRevision) return
      noteError(
        "assistant.open",
        `could not open Veasel Assistant · ${error instanceof Error ? error.message : "request failed"}`,
        undefined,
        "Assistant unavailable",
      )
      setComposerFocused(true)
    }
  }

  const resetAssistantSession = async () => {
    setStatus(formatBusyStatus("Resetting Veasel Management Assistant…"))
    try {
      const response = await props.api.resetAssistantSession()
      const session = response.session
      if (!session?.id) throw new Error("Assistant session unavailable")
      const normalizedSession: ApiSession = {
        ...session,
        session_kind: session.session_kind ?? "veasel_assistant",
      }
      const previousId = activeSessionId()
      const wasAssistant = previousId
        ? sessionDetailsById()[previousId]?.session_kind === "veasel_assistant"
        : false
      setSessionDetailsById((current) => {
        const next = { ...current }
        if (previousId && wasAssistant) delete next[previousId]
        next[normalizedSession.id] = normalizedSession
        return next
      })
      setSessions((current) => {
        const filtered = wasAssistant && previousId
          ? current.filter((item) => item.id !== previousId)
          : current
        return [
          sessionEntry(normalizedSession),
          ...filtered.filter((item) => item.id !== normalizedSession.id),
        ]
      })
      setActiveSessionKind("veasel_assistant")
      setActiveSessionId(normalizedSession.id)
      setSessionDirectory(normalizedSession.directory || directory())
      setComposerDraft("")
      setRestoreToken({ id: `assistant-reset-${++draftRevision}`, text: "" })
      setStreamingText("")
      setStreaming(false)
      setSending(false)
      setActiveTurnId(undefined)
      activeTurnSessionId = undefined
      clearLiveSessionIndicators()
      applyHistoryPage([], "replace")
      setComposerFocused(true)
      setStatus("● connected  ·  Veasel Assistant reset")
      toast.success("Started a fresh Veasel Management Assistant session", "Assistant")
      try {
        const stateRes = await props.api.getAssistantState()
        if (stateRes?.state) setAssistantState(stateRes.state)
      } catch {
        // Best-effort state refresh
      }
    } catch (error) {
      noteError(
        "assistant.reset",
        `could not reset assistant session · ${error instanceof Error ? error.message : "request failed"}`,
        activeSessionId(),
        "Reset failed",
      )
      setComposerFocused(true)
    }
  }

  const createSession = async () => {
    try {
      const created = await props.api.createSession("New session", directory())
      upsertSessionDetail(created)
      await refreshSessions()
      await openSession(sessionEntry(created))
      toast.success(`Created · ${created.title}`, "Session")
    } catch (error) {
      noteError(
        "sessions.create",
        `could not create session  ·  ${error instanceof Error ? error.message : "request failed"}`,
        directory(),
        "Create session failed",
      )
    }
  }

  const forkCurrentSession = async () => {
    const sessionId = activeSessionId()
    if (!sessionId) {
      toast.info("Open a session first, then /fork it", "Session")
      return
    }
    try {
      const forked = await props.api.forkSession(sessionId)
      upsertSessionDetail(forked)
      await refreshSessions()
      await openSession(sessionEntry(forked))
      toast.success(`Forked · ${forked.title}`, "Session")
    } catch (error) {
      noteError(
        "sessions.fork",
        `could not fork session  ·  ${error instanceof Error ? error.message : "request failed"}`,
        sessionId,
        "Fork session failed",
      )
    }
  }

  const steerCurrentSession = async (rawDirective: string) => {
    const sessionId = activeSessionId()
    if (!sessionId) {
      openDialogAlert(dialog, {
        title: "Session required",
        message: "Open a session first, then use /steer <directive>.",
        onConfirm: () => setComposerFocused(true),
      })
      return
    }
    const directive = rawDirective.trim()
    if (!directive) {
      setComposerFocused(false)
      openDialogPrompt(dialog, {
        title: "Steer active session",
        description: "Send a high-priority directive to guide the active or next turn.",
        placeholder: "Focus on fixing the failing test first…",
        confirmLabel: "Send steer",
        onConfirm: (value) => {
          if (value.trim()) void steerCurrentSession(value)
          else setComposerFocused(true)
        },
        onCancel: () => setComposerFocused(true),
      })
      return
    }
    try {
      const res = await props.api.steerSession(sessionId, directive)
      const delivery = res.supports_mid_run_steer ? "mid-run steer queued" : "queued for next turn"
      toast.success(`Steer accepted (${delivery} · ${res.pending_count} pending)`, "Steer")
      setComposerFocused(true)
    } catch (error) {
      noteError(
        "sessions.steer",
        `could not send steer directive  ·  ${error instanceof Error ? error.message : "request failed"}`,
        sessionId,
        "Steer failed",
      )
      setComposerFocused(true)
    }
  }

  const finishTurn = async (sessionId: string, completion: SessionTurnCompletion) => {
    const operationId = completion.operation_id
    if (!operationId || handledCompletions.has(operationId)) return
    if (activeTurnId() === operationId) streamDeltaBatch.flush()
    handledCompletions.add(operationId)
    if (handledCompletions.size > 128) {
      const oldest = handledCompletions.values().next().value
      if (oldest) handledCompletions.delete(oldest)
    }
    const viewRevision = sessionViewRevision
    const focused = activeSessionId() === sessionId
    if (!focused) {
      setUnreadSessionIds((current) => markSessionUnread(current, sessionId, activeSessionId()))
      if (activeTurnId() !== operationId) return
    }
    try {
      const latest = await props.api.listMessages(sessionId, { limit: historyPageSize })
      if (!disposed && viewRevision === sessionViewRevision && activeSessionId() === sessionId && Array.isArray(latest)) {
        applyHistoryPage(latest, "replace")
      }
    } catch {
      // History reload is best-effort; reopen still works.
    }
    if (focused && activeSessionKind() === "veasel_assistant") {
      void props.api.getAssistantState().then((res) => {
        if (!disposed && activeSessionId() === sessionId && res?.state) {
          setAssistantState(res.state)
        }
      }).catch(() => {})
    }
    const newReview = await refreshPendingReviews(sessionId, focused)
    turnPendingReviewBaselines.delete(sessionId)
    if (activeTurnId() === operationId) {
      clearLiveToolIndicators(sessionId)
      setActiveTurnId(undefined)
      activeTurnSessionId = undefined
      setCancelling(false)
      turnController = undefined
      setSending(false)
      setStreaming(false)
      setStreamingText("")
      if (activeSessionId() === sessionId) {
        if (completion.status === "completed") {
          const waiting = queuedFollowUps().length
          const note = completedTurnNote(completion)
          setStatus(waiting > 0
            ? formatBusyStatus(`${waiting} follow-up${waiting === 1 ? "" : "s"} queued`)
            : note ? formatWarnStatus(note) : "● connected  ·  listening for activity")
        } else if (completion.status === "cancelled") {
          setStatus(formatWarnStatus(cancelledTurnNote(completion, "Turn cancelled")))
        } else if (completion.status === "uncertain") {
          setStatus(formatWarnStatus("Outcome uncertain; inspect the workspace before retrying"))
        } else {
          noteError("turns.complete", completion.error ?? "Assistant turn failed", sessionId)
        }
        setComposerFocused(true)
      } else if (activeSessionId() && status().includes("Turn active in another session")) {
        if (completion.status === "cancelled") {
          setStatus(formatWarnStatus("Turn cancelled in another session"))
        } else if (completion.status === "uncertain") {
          setStatus(formatWarnStatus("Other session outcome uncertain; inspect before retrying"))
        } else if (completion.status !== "completed") {
          noteError("turns.complete", completion.error ?? "Assistant turn failed in another session", sessionId)
        } else {
          const waiting = queuedFollowUps().filter((item) => item.sessionId === activeSessionId()).length
          setStatus(waiting > 0
            ? formatBusyStatus(`${waiting} follow-up${waiting === 1 ? "" : "s"} queued`)
            : "● connected  ·  listening for activity")
        }
      }
      attention.notifyTurnFinished(
        completion.status ?? "",
        sessions().find((session) => session.id === sessionId)?.title,
      )
    }
    if (newReview && focused && activeSessionId() === sessionId && !dialog.open()) {
      void openLiveReviews({ kind: newReview.kind, id: newReview.id }, true)
    }
  }

  const cancelActiveTurn = async () => {
    const operationId = activeTurnId()
    const sessionId = activeTurnSessionId
    if (!operationId || !sessionId) {
      toast.info("No active turn to stop", "Turn")
      return
    }
    if (cancelling()) return
    setCancelling(true)
    setStatus(formatBusyStatus("Requesting cancellation…"))
    try {
      const result = await props.api.cancelOperation(sessionId, operationId)
      if (activeTurnId() !== operationId) return
      if (["completed", "failed", "cancelled", "uncertain"].includes(result.status ?? "")) {
        await finishTurn(sessionId, result)
      } else {
        setStatus(formatBusyStatus("Cancellation requested; waiting for the server…"))
      }
    } catch (error) {
      if (activeTurnId() !== operationId) return
      setCancelling(false)
      noteError("turns.cancel", error instanceof Error ? error.message : "Cancellation failed", sessionId)
    }
  }

  const forgetQueuedFollowUp = (queued: QueuedFollowUp, removeMessage: boolean) => {
    queuedOperationIds.delete(queued.id)
    setQueuedFollowUps((current) => current.filter((item) => item.id !== queued.id))
    if (removeMessage && queued.message) {
      setMessages((current) => current.filter((item) => item !== queued.message))
    }
  }

  const cancelQueuedFollowUp = async () => {
    const queued = queuedFollowUps().at(-1)
    if (!queued) {
      toast.info("No queued follow-up to cancel", "Turn queue")
      return
    }
    try {
      const result = await props.api.cancelOperation(queued.sessionId, queued.id)
      if (result.status === "cancelled") {
        const remaining = queuedFollowUps().filter((item) => item.id !== queued.id).length
        forgetQueuedFollowUp(queued, true)
        setStatus(remaining > 0
          ? formatBusyStatus(`${remaining} follow-up${remaining === 1 ? "" : "s"} queued`)
          : activeTurnId()
            ? formatBusyStatus(streaming() ? "Veasel is working…" : "Veasel is thinking…")
            : "● connected  ·  listening for activity")
        toast.success("Removed the most recent follow-up", "Turn queue")
      } else if (result.status === "cancelling") {
        forgetQueuedFollowUp(queued, false)
        setActiveTurnId(queued.id)
        activeTurnSessionId = queued.sessionId
        setCancelling(true)
        turnController = new AbortController()
        setStreamingText("")
        setStreaming(true)
        setSending(true)
        setStatus(formatBusyStatus("Cancellation requested; waiting for the server…"))
        toast.info("Follow-up started; stopping that turn", "Turn queue")
      } else if (["completed", "failed", "uncertain"].includes(result.status ?? "")) {
        forgetQueuedFollowUp(queued, true)
        void finishTurn(queued.sessionId, result)
        void refreshSessions()
        toast.info("Follow-up already finished; conversation refreshed", "Turn queue")
      } else {
        forgetQueuedFollowUp(queued, true)
        toast.info("Follow-up already finished", "Turn queue")
      }
    } catch (error) {
      noteError(
        "turns.queue.cancel",
        `could not cancel queued follow-up · ${error instanceof Error ? error.message : "request failed"}`,
        queued.sessionId,
        "Turn queue",
      )
    }
  }

  const dismissHomeComposer = () => {
    if (homeComposerOpen()) setHomeComposerOpen(false)
  }

  const runLiveSkillAction = async (action: "on" | "off" | "run", key?: string) => {
    const sessionId = activeSessionId()
    if (!sessionId) {
      openDialogAlert(dialog, {
        title: "Session required",
        message: "Open a session before enabling or invoking a Skill.",
        onConfirm: () => setComposerFocused(true),
      })
      return
    }
    if (!key) {
      openDialogAlert(dialog, {
        title: "Skill name required",
        message: `Use /skill ${action} <source>/<skill>. Open /skills to browse available Skills.`,
        onConfirm: () => setComposerFocused(true),
      })
      return
    }
    const separator = key.indexOf("/")
    if (separator <= 0 || separator === key.length - 1) {
      openDialogAlert(dialog, {
        title: "Invalid Skill name",
        message: "Use the source/skill key shown by /skills, for example /skill run local-kit/review.",
        onConfirm: () => setComposerFocused(true),
      })
      return
    }
    const pluginName = key.slice(0, separator)
    const skillName = key.slice(separator + 1)
    try {
      if (action === "run") {
        await props.api.invokeSessionSkill(sessionId, pluginName, skillName)
        toast.success(`Queued ${pluginName}/${skillName} for the next turn`, "Skill")
      } else {
        await props.api.setSessionSkill(sessionId, pluginName, skillName, action === "on")
        toast.success(`${action === "on" ? "Enabled" : "Disabled"} ${pluginName}/${skillName} for this session`, "Skill")
      }
      setComposerFocused(true)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update Skill", "Skill")
      setComposerFocused(true)
    }
  }

  const handleComposerSubmit = (text: string) => {
    const action = resolveLiveSlash(text, { sessionKind: activeSessionKind() })
    switch (action.kind) {
      case "assistant":
        dismissHomeComposer()
        void openAssistantSession()
        return
      case "assistant-reset":
        dismissHomeComposer()
        void resetAssistantSession()
        return
      case "assistant-message":
        dismissHomeComposer()
        void sendMessage(action.content)
        return
      case "passthrough":
        if (!activeSessionId()) {
          // Home `/` can race the textarea mount so the leading slash is lost
          // (`connect` instead of `/connect`). Recover known slash names.
          const trimmed = text.trim()
          if (trimmed && !trimmed.startsWith("/")) {
            const recovered = resolveLiveSlash(`/${trimmed}`)
            if (recovered.kind !== "passthrough" && recovered.kind !== "unknown") {
              handleComposerSubmit(`/${trimmed}`)
              return
            }
          }
          openDialogAlert(dialog, {
            title: "Session required",
            message: "Open a session (n or Enter) before chatting. Slash commands like /connect and /skills work from home; press / first, then type the command.",
            onConfirm: () => setComposerFocused(true),
          })
          return
        }
        void sendMessage(text)
        return
      case "connect":
        dismissHomeComposer()
        void openSettings("connect")
        return
      case "models": {
        dismissHomeComposer()
        const session = activeSessionDetails()
        const settings = modelSettings()
        const effectiveProvider = session?.preferred_provider?.trim() || settings?.active_provider?.trim() || ""
        const hasActiveCliHarness = Boolean(
          session
          && effectiveProvider
          && (isCliHarnessId(effectiveProvider)
            || settings?.cli_providers?.some((item) => item.id === effectiveProvider)),
        )
        if (hasActiveCliHarness) {
          void openLiveModelPicker()
        } else {
          void openSettings("models")
        }
        return
      }
      case "effort": {
        dismissHomeComposer()
        if (!action.value) {
          void openLiveEffortPicker()
          return
        }
        const normalized = normalizeReasoningEffort(action.value)
        if (normalized === undefined) {
          toast.info(
            `Unknown reasoning effort "${action.value}" · use default, none, minimal, low, medium, high, xhigh, or max`,
            "Effort",
          )
          setComposerFocused(true)
          return
        }
        void applySessionEffort(normalized)
        return
      }
      case "settings":
        dismissHomeComposer()
        void handleLiveSettingsCommand(action.args)
        return
      case "skills":
        dismissHomeComposer()
        void openLiveSkills(action.filter)
        return
      case "skill-action":
        dismissHomeComposer()
        void runLiveSkillAction(action.action, action.key)
        return
      case "mcp":
        dismissHomeComposer()
        void openLiveMcp(action.filter)
        return
      case "mcp-trust":
        dismissHomeComposer()
        void mcpWorkflows.runTrustAction(action.trusted, action.key)
        return
      case "mcp-add":
        dismissHomeComposer()
        void mcpWorkflows.runAdd(action)
        return
      case "mcp-add-wizard":
        dismissHomeComposer()
        mcpWorkflows.openAddWizard()
        return
      case "mcp-configure":
        dismissHomeComposer()
        void mcpWorkflows.runConfigure(action.action, action.scope, action.name)
        return
      case "plugins":
        dismissHomeComposer()
        void pluginWorkflows.openPlugins(action.filter)
        return
      case "plugin-add":
        dismissHomeComposer()
        pluginWorkflows.add(action.path, action.replace, action.scope)
        return
      case "plugin-scope":
        dismissHomeComposer()
        void pluginWorkflows.updateScope(action.name, action.scope)
        return
      case "plugin-remove":
        dismissHomeComposer()
        void pluginWorkflows.remove(action.name)
        return
      case "library":
        dismissHomeComposer()
        void libraryWorkflows.openLibrary(action.filter)
        return
      case "library-install":
        dismissHomeComposer()
        void libraryWorkflows.install(action.id, {
          allow_community: action.allowCommunity,
          accept_dangerous: action.acceptDangerous,
          update: action.update,
        })
        return
      case "library-remove":
        dismissHomeComposer()
        libraryWorkflows.remove(action.id)
        return
      case "map":
        dismissHomeComposer()
        void openLiveMap(action.hint)
        return
      case "history-older":
        void loadOlderHistory()
        return
      case "history-hint":
        openDialogAlert(dialog, {
          title: "History",
          message: "Use /history older to load the preceding page of this session's chat history.",
          onConfirm: () => setComposerFocused(true),
        })
        return
      case "runs":
        dismissHomeComposer()
        void openLiveExecutionHistory()
        return
      case "agents":
        dismissHomeComposer()
        openLiveSubagents()
        return
      case "delegate":
        dismissHomeComposer()
        void openLiveDelegate(action.task)
        return
      case "teamwork-launch":
        dismissHomeComposer()
        void startLiveTeamwork(action.prompt, action.skipInterview)
        return
      case "teamwork-status":
        dismissHomeComposer()
        void openLiveTeamworkStatus()
        return
      case "teamwork-cancel":
        dismissHomeComposer()
        void cancelLiveTeamwork()
        return
      case "help":
        dismissHomeComposer()
        setComposerFocused(false)
        openDialogHelp(dialog, { compact: !action.advanced })
        return
      case "theme":
        dismissHomeComposer()
        if (action.mode === "list") {
          openThemeList()
          return
        }
        if (action.mode === "id" && action.id && isBuiltinThemeId(action.id)) {
          setThemeId(action.id)
          saveThemeId(action.id)
          toast.success(`Theme · ${action.id}`, "Theme")
          return
        }
        toast.info(`Unknown theme · ${action.id ?? "?"}`, "Theme")
        return
      case "status":
        dismissHomeComposer()
        void openLiveStatus()
        return
      case "studios":
        dismissHomeComposer()
        void openLiveStudios()
        return
      case "people":
        dismissHomeComposer()
        openLivePeople()
        return
      case "doctor":
        dismissHomeComposer()
        void openLiveDoctor(action.studioId)
        return
      case "intents":
        dismissHomeComposer()
        void openLiveIntents(action.filter)
        return
      case "projects":
        dismissHomeComposer()
        void openLiveProjects(action.filter)
        return
      case "attention":
        dismissHomeComposer()
        void openLiveAttention(action.filter)
        return
      case "usage":
        dismissHomeComposer()
        openUsageDashboardDialog(dialog, props.api)
        return
      case "reviews":
        dismissHomeComposer()
        void openLiveReviews(action.target)
        return
      case "export":
        dismissHomeComposer()
        openLiveExport()
        return
      case "session-list":
        dismissHomeComposer()
        openLiveSessionList()
        return
      case "fork":
        dismissHomeComposer()
        void forkCurrentSession()
        return
      case "steer":
        dismissHomeComposer()
        void steerCurrentSession(action.directive)
        return
      case "board":
        dismissHomeComposer()
        void openLiveBoard(action.projectId)
        return
      case "fleet":
        dismissHomeComposer()
        void (async () => {
          setComposerFocused(false)
          try {
            if (action.subcommand === "launch" && action.id) {
              const res = await props.api.launchSharedFleet(action.id, {
                prompt: "Execute shared fleet workflow",
              })
              toast.success(
                res.lease_id
                  ? `Dispatched fleet ${action.id} (lease ${res.lease_id})`
                  : `Launched fleet ${action.id} (${res.session_id ?? "started"})`,
                "Fleet",
              )
              setComposerFocused(true)
              return
            }
            const res = await props.api.listSharedFleets()
            const fleets = Array.isArray(res.fleets) ? res.fleets : []
            if (fleets.length === 0) {
              openDialogAlert(dialog, {
                title: "Shared Fleets & Squads",
                message: "No shared fleets registered yet. Create or import fleets in Mission Control -> Sharing & Nodes.",
                onConfirm: () => setComposerFocused(true),
              })
              return
            }
            openDialogSelect(dialog, {
              title: `Shared Fleets (${fleets.length})`,
              options: fleets.map((f) => ({
                title: `${f.name} (@${f.slug})`,
                value: f.id,
                description: `${f.handoff_mode} · ${f.visibility} · ${f.members?.length ?? 0} member(s)`,
                onSelect: () => {
                  void props.api
                    .launchSharedFleet(f.id, { prompt: `Run ${f.name}` })
                    .then((launched) => {
                      toast.success(
                        launched.lease_id
                          ? `Dispatched ${f.name} (lease ${launched.lease_id})`
                          : `Launched ${f.name}`,
                        "Fleet",
                      )
                    })
                    .catch((err) => {
                      toast.error(err instanceof Error ? err.message : "Launch failed", "Fleet")
                    })
                    .finally(() => setComposerFocused(true))
                },
              })),
              onCancel: () => setComposerFocused(true),
            })
          } catch (error) {
            toast.info(error instanceof Error ? error.message : "Could not load shared fleets", "Fleet")
            setComposerFocused(true)
          }
        })()
        return
      case "node":
        dismissHomeComposer()
        void (async () => {
          setComposerFocused(false)
          try {
            const res = await props.api.listRunnerNodes()
            const nodes = Array.isArray(res.nodes) ? res.nodes : []
            if (nodes.length === 0) {
              openDialogAlert(dialog, {
                title: "Remote Runner Nodes",
                message: "No remote runner nodes registered. Use `veasel node register` or Mission Control -> Sharing & Nodes.",
                onConfirm: () => setComposerFocused(true),
              })
              return
            }
            openDialogAlert(dialog, {
              title: `Runner Nodes (${nodes.length})`,
              message: nodes
                .map(
                  (n) =>
                    `[${n.status}] ${n.name} (${n.os}/${n.arch}) · ${n.active_runs}/${n.max_concurrent_runs} runs${n.labels?.length ? ` · ${n.labels.join(",")}` : ""}`,
                )
                .join("\n"),
              onConfirm: () => setComposerFocused(true),
            })
          } catch (error) {
            toast.info(error instanceof Error ? error.message : "Could not load runner nodes", "Nodes")
            setComposerFocused(true)
          }
        })()
        return
      case "org":
        dismissHomeComposer()
        void (async () => {
          setComposerFocused(false)
          try {
            const [orgsRes, sessionRes] = await Promise.all([
              props.api.listOrgs().catch(() => ({ orgs: [] })),
              props.api.getAuthSession().catch(() => ({ authenticated: false })),
            ])
            const orgs = orgsRes.orgs ?? []
            const lines: string[] = []
            const activeOrg = "org_name" in sessionRes ? sessionRes.org_name : undefined
            const activeOrgId = "org_id" in sessionRes ? sessionRes.org_id : undefined
            const activeRole =
              "org_role" in sessionRes && sessionRes.org_role
                ? sessionRes.org_role
                : "role" in sessionRes
                  ? sessionRes.role
                  : undefined
            if (activeOrg || activeOrgId) {
              lines.push(
                `Active org: ${activeOrg || activeOrgId} · role: ${activeRole ?? "owner"}`,
              )
            }
            if (orgs.length === 0) {
              lines.push("No enterprise organizations configured (single-owner local mode).")
            } else {
              for (const org of orgs) {
                lines.push(`- ${org.name} (@${org.slug}) · sso: ${org.sso_mode}`)
              }
            }
            openDialogAlert(dialog, {
              title: "Organization & RBAC",
              message: lines.join("\n"),
              onConfirm: () => setComposerFocused(true),
            })
          } catch (error) {
            toast.info(error instanceof Error ? error.message : "Could not load organization info", "Org")
            setComposerFocused(true)
          }
        })()
        return
      case "unsupported":
        openDialogAlert(dialog, {
          title: "Slash",
          message: `${action.command} is not wired in LiveApp yet. Try Ctrl+P for the matching dialog, or the headless CLI for manage subcommands.`,
          onConfirm: () => setComposerFocused(true),
        })
        return
      case "unknown":
        openDialogAlert(dialog, {
          title: "Slash",
          message: `Unknown command · ${action.command}\n\nType /help to see available commands.`,
          onConfirm: () => setComposerFocused(true),
        })
        return
    }
  }

  const sendMessage = async (text: string) => {
    const content = text.trim()
    const sessionId = activeSessionId()
    if (!content || !sessionId) return
    const assistantMode =
      activeSessionKind() === "veasel_assistant"
      || sessionDetailsById()[sessionId]?.session_kind === "veasel_assistant"
    if (restoringSessionOperations() === sessionId) {
      setRestoreToken({ id: crypto.randomUUID(), text: content })
      toast.info("Restoring this session's queued turns; try again shortly", "Session recovery")
      return
    }
    setLastError(undefined)
    if (sending() || queuedFollowUps().length > 0) {
      const queueSessionId = activeTurnSessionId ?? queuedFollowUps().at(-1)?.sessionId
      if (queueSessionId && queueSessionId !== sessionId) {
        setRestoreToken({ id: crypto.randomUUID(), text: content })
        toast.info("Return to the active session to queue a follow-up", "Turn in progress")
        return
      }
      const queuedId = crypto.randomUUID()
      const queuedMessage: ToolAwareMessage = { role: "user", content }
      queuedOperationIds.add(queuedId)
      setQueuedFollowUps((current) => [...current, { id: queuedId, sessionId, message: queuedMessage }])
      setMessages((current) => [...current, queuedMessage])
      setStatus(formatBusyStatus(`Queuing follow-up · ${queuedFollowUps().length} waiting`))
      try {
        if (assistantMode) {
          await props.api.sendAssistantMessage({
            content,
            operationId: queuedId,
            preferAsync: true,
          })
        } else {
          await props.api.sendMessage(
            sessionId,
            content,
            queuedId,
            undefined,
            executionPolicyForAgent(executionPolicy()),
          )
        }
      } catch (error) {
        // A replayed start/completion event proves the server accepted it even
        // if the HTTP response was lost after commit.
        if (!queuedOperationIds.has(queuedId)) return
        queuedOperationIds.delete(queuedId)
        setQueuedFollowUps((current) => current.filter((item) => item.id !== queuedId))
        setMessages((current) => current.filter((item) => item !== queuedMessage))
        setRestoreToken({ id: crypto.randomUUID(), text: content })
        setComposerFocused(true)
        noteError(
          "messages.queue",
          `follow-up could not be queued · ${error instanceof Error ? error.message : "request failed"}`,
          sessionId,
          "Queue failed",
        )
        return
      }
      if (queuedOperationIds.has(queuedId)) {
        setStatus(formatBusyStatus(`${queuedFollowUps().length} follow-up${queuedFollowUps().length === 1 ? "" : "s"} queued`))
      }
      return
    }
    const operationId = crypto.randomUUID()
    const knownReviews = knownPendingReviewIds.get(sessionId)
    if (knownReviews) turnPendingReviewBaselines.set(sessionId, new Set(knownReviews))
    else turnPendingReviewBaselines.set(sessionId, null)
    streamDeltaBatch.clear()
    setSending(true)
    setActiveTurnId(operationId)
    activeTurnSessionId = sessionId
    setCancelling(false)
    turnController = new AbortController()
    setStreamingText("")
    setStreaming(true)
    setMessages((prev) => [...prev, { role: "user", content }])
    setStatus(formatBusyStatus("Veasel is thinking…"))
    try {
      const result = assistantMode
        ? await props.api.sendAssistantMessage({
            content,
            operationId,
            turnSignal: turnController.signal,
            preferAsync: true,
          })
        : await props.api.sendMessage(
            sessionId,
            content,
            operationId,
            turnController.signal,
            executionPolicyForAgent(executionPolicy()),
          )
      if (result.kind === "async") return
      streamDeltaBatch.flush()
      if (assistantMode) {
        let applied = false
        try {
          const listed = await props.api.listMessages(sessionId, { limit: historyPageSize })
          if (!disposed && activeSessionId() === sessionId && Array.isArray(listed) && listed.length > 0) {
            applyHistoryPage(listed, "replace")
            applied = true
          }
        } catch {
          // Fall back to the sync exchange returned by POST /v1/assistant/messages.
        }
        if (!applied && !disposed && activeSessionId() === sessionId) {
          if (result.messages.some((item) => item.role === "user")) {
            applyHistoryPage(mergeChatTurns(currentChatTurns, result.messages), "replace")
          } else {
            const merged = mergeChatTurns(currentChatTurns, result.messages)
            const prior = transcriptMessagesFromChatTurns(currentChatTurns)
            const incoming = transcriptMessagesFromChatTurns(result.messages)
            currentChatTurns = merged
            setMessages([...prior, { role: "user", content }, ...incoming])
          }
        }
        void props.api.getAssistantState().then((res) => {
          if (!disposed && activeSessionId() === sessionId && res?.state) {
            setAssistantState(res.state)
          }
        }).catch(() => {})
      } else if (!disposed && activeSessionId() === sessionId) {
        applyHistoryPage(result.messages, "replace")
      }
      const newReview = await refreshPendingReviews(sessionId, true)
      turnPendingReviewBaselines.delete(sessionId)
      clearLiveToolIndicators(sessionId)
      setStreaming(false)
      setStreamingText("")
      setSending(false)
      setActiveTurnId(undefined)
      activeTurnSessionId = undefined
      setCancelling(false)
      turnController = undefined
      setStatus("● connected  ·  listening for activity")
      setComposerFocused(true)
      if (newReview && activeSessionId() === sessionId && !dialog.open()) {
        void openLiveReviews({ kind: newReview.kind, id: newReview.id }, true)
      }
    } catch (error) {
      turnPendingReviewBaselines.delete(sessionId)
      streamDeltaBatch.flush()
      if (turnController?.signal.aborted) {
        setStatus("▲ response cancelled")
      } else {
        noteError(
          "messages.send",
          `message failed  ·  ${error instanceof Error ? error.message : "request failed"}`,
          sessionId,
          "Send failed",
        )
      }
      setSending(false)
      setStreaming(false)
      clearLiveToolIndicators(sessionId)
      setActiveTurnId(undefined)
      activeTurnSessionId = undefined
      setCancelling(false)
      turnController = undefined
      setComposerFocused(true)
    }
  }

  const promptForModelID = (
    providerName: string,
    description: string,
    onSubmit: (modelID: string) => void,
  ) => {
    openDialogPrompt(dialog, {
      title: `Model ID · ${providerName}`,
      description,
      placeholder: "e.g. kimi-k3",
      confirmLabel: "Use model",
      onConfirm: (value) => {
        const modelID = value.trim()
        if (!modelID) {
          toast.info("Enter a model ID to continue", "MODEL SETTINGS")
          return false
        }
        onSubmit(modelID)
        return true
      },
      onCancel: () => setComposerFocused(true),
    })
  }

  const finishProviderConnect = (
    provider: ModelProvider,
    apiKey: string,
    profileModel: string | undefined,
    profileMaxOut: number | undefined,
  ) => {
    const saveConnectedModel = (model: string) => {
      void (async () => {
        try {
          const saved = await props.api.updateModelSettings({
            provider: provider.id,
            model,
            base_url: provider.base_url,
            api_key: apiKey || undefined,
            max_output_tokens: profileMaxOut,
          })
          setModelSettings(saved)
          const label = formatActiveModelLabel(saved) ?? `${provider.id}/${model}`
          toast.success(`Connected · ${label}`, "MODEL SETTINGS")
        } catch (error) {
          toast.info(
            formatProviderConnectionError(
              provider.id,
              error instanceof Error ? error.message : "could not save provider",
            ),
            "MODEL SETTINGS",
          )
        } finally {
          setComposerFocused(true)
        }
      })()
    }
    const enterModelManually = (description: string) => {
      promptForModelID(provider.name, description, saveConnectedModel)
    }

    void (async () => {
      try {
        toast.info(`Discovering models · ${provider.name}…`, "MODEL SETTINGS")
        const catalog = await props.api.discoverProviderModels({
          provider: provider.id,
          base_url: provider.base_url,
          api_key: apiKey,
        })
        const models = catalog.models.map((model) =>
          catalogEntryToSolidModel(provider.id, provider.name, {
            ...model,
            id: safeModelCatalogText(model.id) || model.id,
            name: safeModelCatalogText(model.name) || model.name,
          }),
        )
        if (models.length === 0) {
          if (profileModel) {
            saveConnectedModel(profileModel)
          } else {
            enterModelManually("The provider returned no model IDs. Enter one manually to finish connecting.")
          }
          return
        }
        const current = profileModel
          ? {
              providerID: provider.id,
              modelID: profileModel,
              name: profileModel,
              providerName: provider.name,
            }
          : undefined
        openModelDialog(dialog, {
          models,
          current,
          onSelect: (model) => saveConnectedModel(model.modelID),
          onManual: () => enterModelManually("Enter the model ID exactly as the provider documents it."),
          onCancel: () => setComposerFocused(true),
        })
      } catch (error) {
        enterModelManually(
          `${formatProviderConnectionError(
            provider.id,
            error instanceof Error ? error.message : "model discovery failed",
          )} Enter a model ID manually to continue.`,
        )
      }
    })()
  }

  const openSettings = async (mode: "connect" | "models" = "models") => {
    dismissHomeComposer()
    setComposerFocused(false)
    try {
      const view = await props.api.getModelSettings()
      setModelSettings(view)
      const rawCli = Array.isArray(view.cli_providers) && view.cli_providers.length > 0
        ? view.cli_providers
        : await props.api.listCliProviders().catch(() => [])
      const cliProviders = Array.isArray(rawCli) ? rawCli : []
      const merged = mergeProvidersWithLocalCli(
        view.providers,
        cliProviders,
        view.active_provider,
        view.configured_providers,
      )
      openProviderSettingsDialog(dialog, {
        mode,
        providers: merged.providers,
        configuredProviders: merged.configuredProviders,
        activeProvider: view.active_provider,
        onStatus: (line) => setStatus(line),
        onSelect: (provider) => {
          if (provider.protocol === "installed-cli") {
            const cli = provider.cli_status
            const launchable = cli
              ? (cli.id === "cursor-agent" ? cli.launchable === true : cli.launchable !== false)
              : false
            if (!launchable) {
              toast.info(
                cli?.launch_reason || `${provider.name} is not launchable yet`,
                "CONNECT",
              )
              return
            }
            dialog.clear()
            if (mode === "connect") {
              void (async () => {
                try {
                  const saved = await props.api.updateModelSettings({
                    provider: provider.id,
                    model: "default",
                    base_url: "",
                  })
                  setModelSettings(saved)
                  const label = formatActiveModelLabel(saved) ?? `${provider.id}/default`
                  setStatus(formatHomeSessionStatus(selectedIndex(), sessions().length))
                  toast.success(`Connected · ${provider.name} (${label})`, "CONNECT")
                } catch (error) {
                  toast.info(
                    error instanceof Error ? error.message : "could not select local CLI harness",
                    "CONNECT",
                  )
                } finally {
                  setComposerFocused(true)
                }
              })()
              return
            }
            void (async () => {
              const cliName = cli?.name || provider.name
              let discovered: ModelCatalogEntry[] = []
              try {
                const catalog = await props.api.listProviderModels(provider.id)
                discovered = Array.isArray(catalog.models) ? catalog.models : []
              } catch {
                discovered = []
              }
              const mergedModels = mergeCliModelEntries(
                provider.id,
                cliName,
                discovered,
                cli,
                cli ? formatLocalCliBadge(cli) : undefined,
              )
              const saveCliHarnessModel = (modelID: string) => {
                void (async () => {
                  try {
                    const effectiveModel = modelID.trim() || "default"
                    const saved = await props.api.updateModelSettings({
                      provider: provider.id,
                      model: effectiveModel,
                      base_url: "",
                    })
                    setModelSettings(saved)
                    const sessionId = activeSessionId()
                    if (sessionId) {
                      const fresh = await resolveFreshSession(sessionId)
                      if (fresh && activeSessionId() === sessionId) {
                        const updated = await props.api.updateSessionPreferences(sessionId, {
                          expected_prefs_version: fresh.prefs_version ?? 0,
                          preferred_provider: provider.id,
                          preferred_model: effectiveModel === "default" ? "" : effectiveModel,
                        })
                        upsertSessionDetail({
                          ...updated,
                          session_kind: updated.session_kind ?? fresh.session_kind,
                        })
                        await refreshSessions()
                      }
                    }
                    const label = `${provider.id}/${effectiveModel}`
                    setStatus(formatHomeSessionStatus(selectedIndex(), sessions().length))
                    toast.success(`Connected · ${cliName} (${label})`, "CONNECT")
                  } catch (error) {
                    toast.info(
                      error instanceof Error ? error.message : "could not select local CLI harness",
                      "CONNECT",
                    )
                  } finally {
                    setComposerFocused(true)
                  }
                })()
              }
              const currentSession = activeSessionDetails()
              const currentModelId =
                (currentSession?.preferred_provider === provider.id
                  ? currentSession.preferred_model?.trim()
                  : undefined)
                || view.profiles[provider.id]?.model?.trim()
                || "default"
              openModelDialog(dialog, {
                models: mergedModels,
                current: {
                  providerID: provider.id,
                  modelID: currentModelId,
                  name: currentModelId,
                  providerName: cliName,
                },
                onSelect: (model) => saveCliHarnessModel(model.modelID),
                onManual: () => {
                  promptForModelID(
                    cliName,
                    `Enter a model ID for ${cliName} (leave blank or "default" for harness default).`,
                    (modelID) => saveCliHarnessModel(modelID),
                  )
                },
                onCancel: () => {
                  setStatus(formatHomeSessionStatus(selectedIndex(), sessions().length))
                  setComposerFocused(true)
                },
              })
            })()
            return
          }
          const profile = view.profiles[provider.id]
          const keySaved = Boolean(profile?.api_key_saved)
          const promptForApiKey = () => {
            openDialogPrompt(dialog, {
              title: `API key · ${provider.name}`,
              secret: true,
              description: keySaved
                ? `Key already saved for ${provider.id}. Leave blank to keep it, or paste a new key.`
                : `Paste the ${provider.environment_key || "API"} key for ${provider.name}.`,
              placeholder: keySaved ? "(keep saved key)" : "sk-…",
              confirmLabel: "Continue",
              onConfirm: (value) => {
                finishProviderConnect(
                  provider,
                  value.trim(),
                  profile?.model,
                  profile?.max_output_tokens,
                )
              },
              onCancel: () => {
                setStatus(formatHomeSessionStatus(selectedIndex(), sessions().length))
                setComposerFocused(true)
              },
            })
          }
          if (provider.id !== "opencode-go") {
            promptForApiKey()
            return
          }
          openDialogSelect(dialog, {
            title: "OpenCode Go credentials",
            placeholder: "Choose a credential source…",
            dismissOnSelect: false,
            options: [
              {
                title: "Import saved OpenCode CLI credential",
                value: "import",
                description: "Uses the active OpenCode Go API key without displaying it",
              },
              {
                title: "Enter OpenCode Console API key",
                value: "manual",
                description: keySaved ? "Replace or keep the saved Veasel key" : "Paste a Console API key",
              },
            ],
            onSelect: (option) => {
              if (option.value === "manual") {
                promptForApiKey()
                return
              }
              dialog.clear()
              toast.info("Importing saved OpenCode Go credentials…", "MODEL SETTINGS")
              void exportOpenCodeGoApiKey()
                .then((apiKey) =>
                  finishProviderConnect(
                    provider,
                    apiKey,
                    profile?.model,
                    profile?.max_output_tokens,
                  ),
                )
                .catch((error) => {
                  toast.info(
                    error instanceof Error ? error.message : "OpenCode credential import failed",
                    "MODEL SETTINGS",
                  )
                  setComposerFocused(true)
                })
            },
            onCancel: () => setComposerFocused(true),
          })
        },
        onCancel: () => {
          setStatus(formatHomeSessionStatus(selectedIndex(), sessions().length))
          setComposerFocused(true)
        },
      })
    } catch (error) {
      setStatus(
        formatErrorStatus(
          `settings unavailable  ·  ${error instanceof Error ? error.message : "request failed"}`,
        ),
      )
      setComposerFocused(true)
    }
  }

  const saveLiveModelSelection = (
    provider: string,
    model: string,
    baseUrl: string,
    maxOutputTokens: number | undefined,
  ) => {
    void (async () => {
      try {
        const saved = await props.api.updateModelSettings({
          provider,
          model,
          base_url: baseUrl,
          max_output_tokens: maxOutputTokens,
        })
        setModelSettings(saved)
        const label = formatActiveModelLabel(saved) ?? `${provider}/${model}`
        toast.success(`Model · ${label}`, "Models")
      } catch (error) {
        toast.info(error instanceof Error ? error.message : "could not save model", "Models")
      } finally {
        setComposerFocused(true)
      }
    })()
  }

  const resolveFreshSession = async (sessionId: string): Promise<ApiSession | undefined> => {
    const listedSessions = await props.api.listSessions().catch(() => [])
    let session = listedSessions.find((item) => item.id === sessionId)
    if (!session && activeSessionKind() === "veasel_assistant") {
      try {
        const assistantRes = await props.api.getAssistantSession()
        if (assistantRes.session?.id === sessionId) {
          session = {
            ...assistantRes.session,
            session_kind: assistantRes.session.session_kind ?? "veasel_assistant",
          }
          upsertSessionDetail(session)
        }
      } catch {
        // Fall back to cached session details if assistant session fetch fails.
      }
    }
    return session ?? sessionDetailsById()[sessionId]
  }

  const mergeCliModelEntries = (
    providerID: string,
    providerName: string,
    discovered: ModelCatalogEntry[],
    cli?: import("../api-client").ApiCliProvider,
    badge?: string,
  ): SolidModelRef[] => {
    const result: SolidModelRef[] = []
    const seen = new Set<string>()
    const defaultLabel = badge
      ? `${providerName} default (${badge})`
      : `${providerName} default`
    result.push({
      providerID,
      modelID: "default",
      name: defaultLabel,
      providerName,
    })
    seen.add("default")
    const candidates = discovered.length > 0
      ? discovered
      : resolveFallbackModelsForHarness(providerID, cli)
    for (const model of candidates) {
      const id = safeModelCatalogText(model.id).trim() || model.id
      if (!id || seen.has(id)) continue
      seen.add(id)
      result.push(
        catalogEntryToSolidModel(providerID, providerName, {
          ...model,
          id,
          name: safeModelCatalogText(model.name || id) || id,
        }),
      )
    }
    return result
  }

  const saveSessionModelSelection = (
    sessionId: string,
    providerID: string,
    modelID: string,
  ) => {
    void (async () => {
      try {
        const fresh = await resolveFreshSession(sessionId)
        if (!fresh) throw new Error("The active session is no longer available")
        if (activeSessionId() !== sessionId) {
          throw new Error("The active session changed; reopen the model picker")
        }
        const cleanModel = modelID.trim()
        const preferredModel = cleanModel === "default" ? "" : cleanModel
        const updated = await props.api.updateSessionPreferences(sessionId, {
          expected_prefs_version: fresh.prefs_version ?? 0,
          preferred_provider: providerID,
          preferred_model: preferredModel,
        })
        const normalizedUpdated: ApiSession = {
          ...updated,
          session_kind: updated.session_kind ?? fresh.session_kind,
        }
        upsertSessionDetail(normalizedUpdated)
        await refreshSessions()
        const label = preferredModel ? `${providerID}/${preferredModel}` : `${providerID}/default`
        toast.success(`Model · ${label}`, "Models")
      } catch (error) {
        toast.info(error instanceof Error ? error.message : "could not update session model", "Models")
      } finally {
        setComposerFocused(true)
      }
    })()
  }

  const applySessionEffort = async (effort: ReasoningEffort) => {
    const sessionId = activeSessionId()
    if (!sessionId) {
      toast.info("Open or create a session before setting reasoning effort", "Effort")
      setComposerFocused(true)
      return
    }
    try {
      const fresh = await resolveFreshSession(sessionId)
      if (!fresh) throw new Error("The active session is no longer available")
      if (activeSessionId() !== sessionId) {
        throw new Error("The active session changed; retry /effort")
      }
      const updated = await props.api.updateSessionPreferences(sessionId, {
        expected_prefs_version: fresh.prefs_version ?? 0,
        reasoning_effort: effort,
      })
      const normalizedUpdated: ApiSession = {
        ...updated,
        session_kind: updated.session_kind ?? fresh.session_kind,
      }
      upsertSessionDetail(normalizedUpdated)
      await refreshSessions()
      toast.success(`Effort · ${formatReasoningEffortLabel(effort)}`, "Effort")
    } catch (error) {
      toast.info(error instanceof Error ? error.message : "could not update reasoning effort", "Effort")
    } finally {
      setComposerFocused(true)
    }
  }

  const openLiveEffortPicker = async () => {
    const sessionId = activeSessionId()
    if (!sessionId) {
      toast.info("Open or create a session before choosing reasoning effort", "Effort")
      setComposerFocused(true)
      return
    }
    setComposerFocused(false)
    try {
      const [fresh, settings] = await Promise.all([
        resolveFreshSession(sessionId),
        props.api.getModelSettings().catch(() => modelSettings()),
      ])
      if (settings) setModelSettings(settings)
      if (!fresh) throw new Error("The active session is no longer available")
      const rawCli = Array.isArray(settings?.cli_providers) && settings.cli_providers.length > 0
        ? settings.cli_providers
        : await props.api.listCliProviders().catch(() => [])
      const cliProviders = Array.isArray(rawCli) ? rawCli : []
      const providerId = fresh.preferred_provider?.trim() || settings?.active_provider?.trim() || ""
      const activeCli = cliProviders.find((item) => item.id === providerId)
      const providerInfo = settings?.providers?.find((item) => item.id === providerId)
      const providerName = activeCli?.name ?? providerInfo?.name ?? (providerId || undefined)
      const modelId =
        fresh.preferred_model?.trim()
        || (providerId ? settings?.profiles?.[providerId]?.model?.trim() : undefined)
        || settings?.active_model?.trim()
        || ""
      let discoveredModels: ModelCatalogEntry[] = []
      if (providerId) {
        try {
          const catalog = await props.api.listProviderModels(providerId)
          discoveredModels = Array.isArray(catalog.models) ? catalog.models : []
        } catch {
          discoveredModels = []
        }
      }
      const supported = resolveSupportedEfforts({
        providerId,
        modelId,
        cliProviders,
        models: discoveredModels,
      })
      openEffortDialog(dialog, {
        efforts: supported,
        current: fresh.reasoning_effort ?? "",
        providerName,
        modelName: modelId || undefined,
        onSelect: (effort) => {
          void applySessionEffort(effort)
        },
        onCancel: () => setComposerFocused(true),
      })
    } catch (error) {
      toast.info(error instanceof Error ? error.message : "could not load effort options", "Effort")
      setComposerFocused(true)
    }
  }

  const openLiveModelPicker = async () => {
    setComposerFocused(false)
    try {
      const sessionId = activeSessionId()
      const [settings, freshSession] = await Promise.all([
        props.api.getModelSettings(),
        sessionId ? resolveFreshSession(sessionId) : Promise.resolve(undefined),
      ])
      setModelSettings(settings)
      const rawCli = Array.isArray(settings.cli_providers) && settings.cli_providers.length > 0
        ? settings.cli_providers
        : await props.api.listCliProviders().catch(() => [])
      const cliProviders = Array.isArray(rawCli) ? rawCli : []
      const provider = freshSession?.preferred_provider?.trim() || settings.active_provider
      const activeCli = cliProviders.find((item) => item.id === provider)
      const activeIsCli = Boolean(activeCli) || isCliHarnessId(provider)
      const providerInfo = settings.providers.find((item) => item.id === provider)
      const providerName = activeCli?.name ?? providerInfo?.name ?? provider
      const profile = settings.profiles[provider]
      let catalogModels: SolidModelRef[] = []
      let catalogError: string | undefined
      try {
        const catalog = await props.api.listProviderModels(provider)
        if (activeIsCli) {
          catalogModels = mergeCliModelEntries(
            provider,
            providerName,
            Array.isArray(catalog.models) ? catalog.models : [],
            activeCli,
            activeCli ? formatLocalCliBadge(activeCli) : undefined,
          )
        } else {
          catalogModels = catalog.models.map((model) =>
            catalogEntryToSolidModel(provider, providerName, {
              ...model,
              id: safeModelCatalogText(model.id) || model.id,
              name: safeModelCatalogText(model.name) || model.name,
            }),
          )
        }
      } catch (error) {
        if (activeIsCli) {
          catalogModels = mergeCliModelEntries(
            provider,
            providerName,
            [],
            activeCli,
            activeCli ? formatLocalCliBadge(activeCli) : undefined,
          )
        } else {
          catalogError = error instanceof Error
            ? error.message
            : "Model catalog unavailable; configure credentials first"
        }
      }
      // Surface all ready installed local CLI harnesses directly in /models
      // so switching between Claude Code, Codex, OpenCode, Antigravity, Copilot, Cursor, and Muse is one step.
      for (const cli of cliProviders.filter(isReadyLocalCli)) {
        if (catalogModels.some((item) => item.providerID === cli.id && item.modelID === "default")) {
          continue
        }
        catalogModels.push({
          providerID: cli.id,
          modelID: "default",
          name: `${cli.name} default (${formatLocalCliBadge(cli)})`,
          providerName: cli.name,
        })
        for (const fallback of resolveFallbackModelsForHarness(cli.id, cli)) {
          if (catalogModels.some((item) => item.providerID === cli.id && item.modelID === fallback.id)) {
            continue
          }
          catalogModels.push(catalogEntryToSolidModel(cli.id, cli.name, fallback))
        }
      }
      if (catalogModels.length === 0 && (profile?.model || settings.active_model)) {
        const fallbackModel = profile?.model || settings.active_model || "default"
        catalogModels = [
          {
            providerID: provider,
            modelID: fallbackModel,
            name: fallbackModel,
            providerName,
          },
        ]
      }
      const persistPickedModel = (modelProviderID: string, modelID: string) => {
        const targetCli = cliProviders.find((item) => item.id === modelProviderID)
        const targetIsCli = Boolean(targetCli) || isCliHarnessId(modelProviderID)
        const targetProfile = settings.profiles[modelProviderID]
        const targetInfo = settings.providers.find((item) => item.id === modelProviderID)
        if (sessionId && (targetIsCli || Boolean(freshSession?.preferred_provider?.trim()))) {
          saveSessionModelSelection(sessionId, modelProviderID, modelID)
          return
        }
        saveLiveModelSelection(
          modelProviderID,
          modelID,
          targetIsCli ? "" : targetProfile?.base_url || targetInfo?.base_url || "",
          targetIsCli ? undefined : targetProfile?.max_output_tokens,
        )
      }
      if (catalogModels.length === 0) {
        promptForModelID(
          providerName,
          `${catalogError ?? "No model IDs were returned by the provider."} Enter one manually to continue.`,
          (modelID) => persistPickedModel(provider, modelID),
        )
        return
      }
      if (catalogError && !activeIsCli) toast.info(catalogError, "Models")
      const currentModelId =
        (freshSession?.preferred_provider?.trim() === provider
          ? freshSession.preferred_model?.trim() || "default"
          : undefined)
        || profile?.model
        || settings.active_model
        || (activeIsCli ? "default" : undefined)
      const current: SolidModelRef | undefined = currentModelId
        ? {
            providerID: provider,
            modelID: currentModelId,
            name: currentModelId,
            providerName,
          }
        : undefined
      openModelDialog(dialog, {
        models: catalogModels,
        current,
        onSelect: (model) => {
          persistPickedModel(model.providerID, model.modelID)
        },
        onManual: () => {
          promptForModelID(
            providerName,
            "Enter the model ID exactly as the provider documents it.",
            (modelID) => persistPickedModel(provider, modelID),
          )
        },
        onCancel: () => setComposerFocused(true),
      })
    } catch (error) {
      toast.info(
        error instanceof Error ? error.message : "could not load model settings",
        "Models",
      )
      setComposerFocused(true)
    }
  }

  const openLiveVariantPicker = async () => {
    setComposerFocused(false)
    try {
      const settings = await props.api.getModelSettings()
      setModelSettings(settings)
      const provider = settings.active_provider
      const providerInfo = settings.providers.find((item) => item.id === provider)
      const profile = settings.profiles[provider]
      if (!profile?.model) {
        toast.info("Configure a model first (F2 or Provider settings)", "Variant")
        setComposerFocused(true)
        return
      }
      const current = variantForOutputBudget(profile.max_output_tokens)
      openVariantDialog(dialog, {
        variants: [...modelVariantIds],
        current,
        onSelect: (variant) => {
          const id = (variant ?? "default") as ModelVariantId
          const budget = outputBudgetForVariant(id)
          void (async () => {
            try {
              const saved = await props.api.updateModelSettings({
                provider,
                model: profile.model,
                base_url: profile.base_url || providerInfo?.base_url || "",
                max_output_tokens: budget,
              })
              setModelSettings(saved)
              toast.success(`Variant · ${variantBudgetLabel(id)}`, "Variant")
            } catch (error) {
              toast.info(
                error instanceof Error ? error.message : "could not save variant",
                "Variant",
              )
            } finally {
              setComposerFocused(true)
            }
          })()
        },
        onCancel: () => setComposerFocused(true),
      })
    } catch (error) {
      toast.info(
        error instanceof Error ? error.message : "could not load model settings",
        "Variant",
      )
      setComposerFocused(true)
    }
  }

  const sessionIdForWorktrees = () =>
    activeSessionId() ?? sessions()[selectedIndex()]?.id ?? sessions()[0]?.id

  const openLiveOpenDialog = async () => {
    setComposerFocused(false)
    const sessionId = sessionIdForWorktrees()
    try {
      const listed = await props.api.listSessions()
      const activeId = activeSessionId()
      const combined = mergeListedSessionsWithAssistant(
        listed,
        activeId,
        activeId ? sessionDetailsById()[activeId] : undefined,
      )
      rememberSessionDetails(combined)
      setSessions(combined.map(sessionEntry))
      let projects: SolidOpenProject[] = await fetchOpenProjects(props.api)
      let worktreesByProject = groupWorktreesByProject([])
      if (sessionId) {
        try {
          const catalog = await props.api.listGitWorktrees(sessionId)
          const mapped = mapApiWorktreesToOpenCatalog(catalog.worktrees)
          const byId = new Map(projects.map((p) => [p.id, p]))
          for (const proj of mapped.projects) {
            if (!byId.has(proj.id)) byId.set(proj.id, proj)
          }
          projects = [...byId.values()]
          worktreesByProject = groupWorktreesByProject(mapped.worktrees)
        } catch {
          // Keep dynamic /v1/projects list if worktrees endpoint is unavailable.
        }
      }
      openOpenDialog(dialog, {
        currentDirectory: directory(),
        onCreateSession: () => { void createSession() },
        recentSessions: listed.map(sessionEntry),
        projects,
        worktreesByProject,
        onOpenSession: (session) => {
          void openSession(session)
          toast.info(`Opened · ${session.title}`, "Open")
        },
        onOpenWorktree: (worktree) => {
          void (async () => {
            const match = findSessionForDirectory(listed, worktree.path)
            if (match) {
              await openSession(sessionEntry(match))
              toast.success(`Opened session · ${match.title}`, "Open")
              return
            }
            const created = await props.api.createSession(
              `Worktree · ${worktree.name}`,
              worktree.path,
            )
            await refreshSessions()
            await openSession(sessionEntry(created))
            toast.success(`Session in · ${worktree.name}`, "Open")
          })().catch((error) => {
            setStatus(
              formatErrorStatus(
                `open worktree failed  ·  ${error instanceof Error ? error.message : "request failed"}`,
              ),
            )
          })
        },
      })
    } catch (error) {
      setStatus(
        formatErrorStatus(
          `open dialog failed  ·  ${error instanceof Error ? error.message : "request failed"}`,
        ),
      )
      setComposerFocused(true)
    }
  }

  const openLiveWorkspacesDialog = async () => {
    const sessionId = sessionIdForWorktrees()
    if (!sessionId) {
      toast.info("Create or select a session first", "Workspaces")
      return
    }
    setComposerFocused(false)
    try {
      const catalog = await props.api.listGitWorktrees(sessionId)
      const workspaces = mapApiWorktreesToSolidWorkspaces(catalog.worktrees)
      const main = catalog.worktrees.find((tree) => tree.is_main) ?? catalog.worktrees[0]
      const current =
        workspaces.find((item) => item.path === directory())?.id ?? workspaces[0]?.id
      openWorkspacesDialog(dialog, {
        workspaces,
        current,
        onSelect: (workspace) => {
          void (async () => {
            const listed = await props.api.listSessions()
            const match = findSessionForDirectory(listed, workspace.path)
            if (match) {
              await openSession(sessionEntry(match))
              toast.info(`Workspace · ${workspace.name}`, "Workspaces")
              return
            }
            const created = await props.api.createSession(
              `Workspace · ${workspace.name}`,
              workspace.path,
            )
            await refreshSessions()
            await openSession(sessionEntry(created))
            toast.success(`Session · ${workspace.name}`, "Workspaces")
          })().catch((error) => {
            setStatus(
              formatErrorStatus(
                `workspace switch failed  ·  ${error instanceof Error ? error.message : "request failed"}`,
              ),
            )
          })
        },
        onCreateWorktree: (name) => {
          if (!main) {
            toast.info("No main checkout to attach a worktree", "Workspaces")
            return
          }
          const branch = sanitizeWorktreeName(name)
          const path = suggestedLinkedWorktreePath(main.path, branch)
          void (async () => {
            const created = await props.api.addGitWorktree(sessionId, {
              path,
              new_branch: branch,
            })
            toast.success(`Worktree · ${created.path}`, "Workspaces")
            await openLiveWorkspacesDialog()
          })().catch((error) => {
            setStatus(
              formatErrorStatus(
                `worktree add failed  ·  ${error instanceof Error ? error.message : "request failed"}`,
              ),
            )
            setComposerFocused(true)
          })
        },
      })
    } catch (error) {
      setStatus(
        formatErrorStatus(
          `workspaces unavailable  ·  ${error instanceof Error ? error.message : "request failed"}`,
        ),
      )
      setComposerFocused(true)
    }
  }

  onMount(() => {
    void refreshSessions()
    // Clean-profile first run: say so up front instead of letting the first
    // prompt fail. Best-effort only; a settings fetch failure stays silent
    // here because connection errors already surface through the event loop.
    let detectedCliBanner: string | undefined
    void (async () => {
      try {
        const getter = (props.api as { getExecutionPolicy?: () => Promise<{ default_policy?: string }> }).getExecutionPolicy
        if (getter) {
          const policyView = await getter.call(props.api)
          if (policyView?.default_policy && isExecutionPolicyId(policyView.default_policy)) {
            setExecutionPolicy(policyView.default_policy)
          }
        }
      } catch {
        // Best-effort hydration only.
      }
    })()
    void (async () => {
      try {
        const view = await props.api.getModelSettings()
        setModelSettings(view)
        if (needsModelSetup(view)) {
          // The toast occupies almost the full top row on compact terminals.
          // Keep the brand and tabs visible there; the persistent status still
          // tells the operator how to configure a model.
          if (terminalDimensions().width >= 96 && terminalDimensions().height >= 24) {
            toast.warning(NO_MODEL_SETUP_GUIDANCE, "Model setup")
          }
          if (!activeSessionId() && !dialog.open()) {
            setStatus(formatWarnStatus("no model configured · type /connect to set one up"))
          }
        } else {
          const autoCliStatus = formatAutoDetectedCliStatus(view)
          if (autoCliStatus) {
            detectedCliBanner = `● ready  ·  ${autoCliStatus}`
            if (!activeSessionId() && !dialog.open()) {
              setStatus(detectedCliBanner)
            }
          }
        }
      } catch {
        // ignored: see above
      }
    })()
    void props.api.consumeEvents(
      {
        onConnected: () => {
          if (!activeSessionId() && !dialog.open()) {
            setStatus(detectedCliBanner ?? formatHomeSessionStatus(selectedIndex(), sessions().length))
          }
        },
        onReconnect: () => setStatus(formatBusyStatus("reconnecting to event stream…")),
        onAssistantDelta: (delta) => {
          streamDeltaBatch.push(delta)
          setStreaming(true)
        },
        onTurnStarted: (sessionId, operationId) => {
          observeOperationStatus(sessionId, operationId, "running")
          const queued = queuedOperationIds.has(operationId)
          if (!queued && sessionId !== activeSessionId()) return
          if (!queued && activeTurnSessionId && activeTurnSessionId !== sessionId) return
          if (queued) {
            const pending = queuedFollowUps().find((item) => item.id === operationId)
            if (pending) forgetQueuedFollowUp(pending, false)
          }
          clearLiveToolIndicators(sessionId)
          setActiveTurnId(operationId)
          activeTurnSessionId = sessionId
          setCancelling(false)
          turnController = new AbortController()
          setStreamingText("")
          setStreaming(true)
          setSending(true)
          if (sessionId === activeSessionId()) {
            const waiting = queuedFollowUps().length
            setStatus(formatBusyStatus(waiting > 0
              ? `Veasel is working… · ${waiting} follow-up${waiting === 1 ? "" : "s"} queued`
              : queued ? "Veasel is working on the queued follow-up…" : "Veasel is working…"))
          }
        },
        onTurnCompleted: (sessionId, completion) => {
          const queuedId = completion.operation_id
          if (queuedId) observeOperationStatus(sessionId, queuedId, completion.status ?? "completed")
          const pending = queuedFollowUps().find((item) => item.id === queuedId)
          if (queuedId && pending && queuedOperationIds.has(queuedId)) {
            forgetQueuedFollowUp(pending, true)
          }
          void finishTurn(sessionId, completion)
          void refreshSessions()
        },
        onToolStarted: (event: ApiToolEvent) => {
          if (event.session_id !== activeSessionId()) return
          setLiveTools((current) => {
            const idx = current.findIndex(
              (item) => item.sessionId === event.session_id && item.callId === event.call_id,
            )
            const nextItem: LiveToolEntry = {
              sessionId: event.session_id,
              operationId: event.operation_id,
              callId: event.call_id,
              toolName: event.tool_name,
              title: event.title,
              status: "running",
              startedAtMs: idx >= 0 ? current[idx]!.startedAtMs : Date.now(),
            }
            if (idx >= 0) {
              const copy = [...current]
              copy[idx] = nextItem
              return copy
            }
            return [...current.slice(-(MAX_LIVE_TOOL_ENTRIES - 1)), nextItem]
          })
        },
        onToolFinished: (event: ApiToolEvent) => {
          if (event.session_id !== activeSessionId()) return
          setLiveTools((current) => {
            const idx = current.findIndex(
              (item) => item.sessionId === event.session_id && item.callId === event.call_id,
            )
            const existing = idx >= 0 ? current[idx] : undefined
            const isError = event.ok === false
            const nextItem: LiveToolEntry = {
              sessionId: event.session_id,
              operationId: event.operation_id ?? existing?.operationId,
              callId: event.call_id,
              toolName: event.tool_name || existing?.toolName || "tool",
              title: event.title ?? existing?.title,
              status: isError ? "error" : "done",
              ok: event.ok,
              preview: event.output_preview ?? existing?.preview,
              startedAtMs: existing?.startedAtMs ?? Date.now(),
              durationMs: existing ? Math.max(0, Date.now() - existing.startedAtMs) : undefined,
            }
            if (idx >= 0) {
              const copy = [...current]
              copy[idx] = nextItem
              return copy
            }
            return [...current.slice(-(MAX_LIVE_TOOL_ENTRIES - 1)), nextItem]
          })
        },
        onSubagentUpdated: (event: ApiSubagentUpdatedEvent) => {
          if (event.session_id !== activeSessionId()) return
          setLiveSubagents((current) => {
            const idx = current.findIndex(
              (item) => item.sessionId === event.session_id && item.runId === event.subagent_run_id,
            )
            const nextItem: LiveSubagentEntry = {
              sessionId: event.session_id,
              operationId: event.operation_id,
              runId: event.subagent_run_id,
              status: event.subagent_status,
              detail: event.error,
              updatedAtMs: Date.now(),
            }
            if (idx >= 0) {
              const copy = [...current]
              copy[idx] = nextItem
              return copy
            }
            return [...current.slice(-(MAX_LIVE_SUBAGENT_ENTRIES - 1)), nextItem]
          })
          if (isTerminalSubagentStatus(event.subagent_status)) {
            appendLiveNotice({
              id: `subagent-${event.subagent_run_id}-${event.subagent_status}`,
              sessionId: event.session_id,
              operationId: event.operation_id,
              kind: "subagent",
              text: formatSubagentBadgeText({
                runId: event.subagent_run_id,
                status: event.subagent_status,
                detail: event.error,
              }),
            })
          }
        },
        onSessionCompaction: (event: ApiSessionCompactionEvent) => {
          if (event.session_id !== activeSessionId()) return
          appendLiveNotice({
            id: `compaction-${event.operation_id ?? Date.now()}`,
            sessionId: event.session_id,
            operationId: event.operation_id,
            kind: "compaction",
            text: formatCompactionNotice({
              reason: event.reason,
              bytesBefore: event.bytes_before,
              bytesAfter: event.bytes_after,
              summarizedMessages: event.summarized_messages,
              keptMessages: event.kept_messages,
              summaryPreview: event.summary_preview,
            }),
          })
        },
        onSteeringQueued: (event: ApiSessionSteeringEvent) => {
          if (event.session_id !== activeSessionId()) return
          appendLiveNotice({
            id: `steer-q-${event.steering_id ?? Date.now()}`,
            sessionId: event.session_id,
            operationId: event.operation_id,
            kind: "steering",
            text: formatSteeringNotice({
              kind: "queued",
              status: event.status,
              delta: event.delta,
              channel: event.steering_channel,
            }),
          })
        },
        onSteeringApplied: (event: ApiSessionSteeringEvent) => {
          if (event.session_id !== activeSessionId()) return
          appendLiveNotice({
            id: `steer-a-${event.steering_id ?? Date.now()}`,
            sessionId: event.session_id,
            operationId: event.operation_id,
            kind: "steering",
            text: formatSteeringNotice({
              kind: "applied",
              status: event.status,
              delta: event.delta,
              channel: event.steering_channel,
            }),
          })
        },
        onTeamworkEvent: (event) => {
          const teamId = event.data?.teamwork_id
          const sessionId = event.session_id
          if (sessionId && sessionId === activeSessionId()) {
            appendLiveNotice({
              id: `teamwork-${teamId ?? "run"}-${event.type}-${event.data?.teamwork_status ?? ""}-${event.data?.teamwork_phase ?? ""}-${event.data?.teamwork_member ?? ""}-${event.data?.teamwork_task_id ?? ""}-${event.data?.teamwork_stage ?? ""}`,
              sessionId,
              kind: "teamwork",
              text: formatTeamworkNotice({
                type: event.type,
                phase: event.data?.teamwork_phase,
                status: event.data?.teamwork_status,
                member: event.data?.teamwork_member,
                taskId: event.data?.teamwork_task_id,
              }),
            })
          }
          if (sessionId && sessionId === activeSessionId() && teamId) {
            for (const listener of teamworkRefreshListeners) listener(teamId)
            if (event.type === "teamwork.completed" || event.type === "teamwork.failed" || event.type === "teamwork.cancelled") {
              setActiveTeamwork(undefined)
              if (!dialog.open()) {
                if (event.type === "teamwork.completed") toast.success("Teamwork completed; run /teamwork status to review", "Teamwork")
                else if (event.type === "teamwork.failed") toast.error("Teamwork failed; run /teamwork status for details", "Teamwork")
                else toast.info("Teamwork cancelled", "Teamwork")
              }
            } else {
              void props.api.getTeamwork(sessionId, teamId).then((snap) => {
                if (!disposed && activeSessionId() === sessionId) {
                  setActiveTeamwork(isTeamworkActiveStatus(snap.run.status) ? snap : undefined)
                }
              }).catch(() => {})
            }
          }
        },
        onEvent: (eventType) => {
          if (eventType === "tool.started" || eventType === "tool.finished") return
          void refreshSessions()
        },
      },
      {
        activeSessionId: () => activeSessionId(),
        activeTurnId: () => activeTurnId(),
      },
    )
  })

  createEffect(() => {
    if (!dialog.open()) setComposerFocused(true)
  })

  const switchSessionTab = (delta: number) => {
    const list = sessions()
    if (list.length === 0) return
    const current = Math.max(
      0,
      list.findIndex((item) => item.id === activeSessionId()),
    )
    const session = list[moveSessionTabIndex(current, delta, list.length)]
    if (session) void openSession(session)
  }

  const openPalette = () => {
    setComposerFocused(false)
    openCommandPalette(
      dialog,
      buildLivePaletteCommands({
        cancelTurn: () => { void cancelActiveTurn() },
        showHelp: () => openDialogHelp(dialog, { compact: true }),
        openSettings: () => {
          void openSettings()
        },
        showModelPicker: () => {
          void openLiveModelPicker()
        },
        showCliProviderPicker: () => {
          void openLiveCliProviderPicker()
        },
        showVariant: () => {
          void openLiveVariantPicker()
        },
        showEffort: () => {
          void openLiveEffortPicker()
        },
        showAgent: () => {
          void openLiveAgentPicker()
        },
        showSessions: () => openLiveSessionList(),
        showUpdate: () => {
          void openLiveUpdate()
        },
        showHighlights: () => openLiveHighlights(),
        showPair: () => openLivePair(),
        createSession: () => {
          void createSession()
        },
        openRecent: () => {
          void openLiveOpenDialog()
        },
        openWorkspaces: () => {
          void openLiveWorkspacesDialog()
        },
        stashDraft: () => stashComposerDraft(),
        showStash: () => openLiveStash(),
        cycleTheme: () => cycleTheme(),
        showThemeList: () => openThemeList(),
        renameSession: () => openRenameSession(),
        attachFile: () => openAttachPrompt(),
        showSessionDiffs: () => {
          void openSessionDiffs()
        },
        showReviews: () => {
          void openLiveReviews()
        },
        showShellOutput: () => {
          void openLiveShellOutput()
        },
        showSessionTimeline: () => openSessionTimeline(),
        showStatus: () => {
          void openLiveStatus()
        },
        showRuns: () => {
          void openLiveExecutionHistory()
        },
        showExport: () => openLiveExport(),
        showMcp: () => {
          void openLiveMcp()
        },
        showPlugins: () => {
          void pluginWorkflows.openPlugins()
        },
        showLibrary: () => {
          void libraryWorkflows.openLibrary()
        },
        showSkills: () => {
          void openLiveSkills()
        },
        showErrorDetails: () => {
          setComposerFocused(false)
          const details = resolveLiveErrorDetails(lastError())
          openErrorDetailsDialog(dialog, {
            ...details,
            onCopy: () => toast.success("Error details copied", "Error"),
            onClose: () => setComposerFocused(true),
          })
        },
        startTeamwork: () => {
          void startLiveTeamwork("", false)
        },
        showTeamworkStatus: () => {
          void openLiveTeamworkStatus()
        },
        showStudios: () => {
          void openLiveStudios()
        },
        showDoctor: () => {
          void openLiveDoctor()
        },
        showIntents: () => {
          void openLiveIntents()
        },
        showProjects: () => {
          void openLiveProjects()
        },
        showAttention: () => {
          void openLiveAttention()
        },
        openAssistant: () => {
          void openAssistantSession()
        },
        previousUserMessage: () => requestMessageNav({ direction: "prev", userOnly: true }),
        nextUserMessage: () => requestMessageNav({ direction: "next", userOnly: true }),
        lastUserMessage: () => requestMessageNav({ action: "last-user" }),
        cycleVerbosity: () => {
          const next = cycleTranscriptVerbosity(verbosity())
          setVerbosity(next)
          toast.info(`Verbosity · ${transcriptVerbosityLabel(next)}`, "Transcript")
          return next
        },
        toggleThinking: () => {
          setThinkingToggleTick((tick) => tick + 1)
          toast.info("Toggled latest thinking block", "Transcript")
        },
        nextSessionTab: () => switchSessionTab(1),
        prevSessionTab: () => switchSessionTab(-1),
        widenSidebar: () => {
          const next = stepHomeSidebarWidth(sidebarWidth(), 2, terminalColumns())
          commitSidebarWidth(next)
          toast.success(`Sidebar · ${next} cols`, "Layout")
        },
        narrowSidebar: () => {
          const next = stepHomeSidebarWidth(sidebarWidth(), -2, terminalColumns())
          commitSidebarWidth(next)
          toast.success(`Sidebar · ${next} cols`, "Layout")
        },
        resetSidebar: () => {
          commitSidebarWidth(HOME_SIDEBAR_DEFAULT)
          toast.success(`Sidebar · ${HOME_SIDEBAR_DEFAULT} cols (default)`, "Layout")
        },
        quit: () => props.onQuit?.(),
      }),
    )
  }

  useKeyboard((key: KeyEvent) => {
    if (dialog.open()) return
    if (key.ctrl && key.shift && key.name === "x" && !key.meta) {
      key.preventDefault()
      void cancelQueuedFollowUp()
      return
    }
    if (key.ctrl && key.name === "x" && !key.meta) {
      key.preventDefault()
      void cancelActiveTurn()
      return
    }
    // Classic parity: empty composer + `?` opens quick help (same as /help).
    if (
      inSession()
      && composerDraft().trim() === ""
      && !key.ctrl
      && !key.meta
      && (key.name === "?" || key.sequence === "?")
    ) {
      key.preventDefault()
      setComposerFocused(false)
      openDialogHelp(dialog, { compact: true })
      return
    }
    if (key.ctrl && key.name === paletteShortcut.name && !key.meta) {
      key.preventDefault()
      openPalette()
      return
    }
    if (key.ctrl && key.name === "o" && !key.meta) {
      key.preventDefault()
      void openLiveOpenDialog()
      return
    }
    const composerOwnsReadline =
      composerVisible() && composerFocused() && (composerDraft().length > 0 || composerMenuOpen())
    if (key.ctrl && key.name === "w" && !key.meta) {
      if (composerOwnsReadline) return
      key.preventDefault()
      void openLiveWorkspacesDialog()
      return
    }
    if (key.ctrl && key.name === "s" && !key.meta) {
      key.preventDefault()
      stashComposerDraft()
      return
    }
    if (key.ctrl && key.name === "d" && !key.meta) {
      if (composerOwnsReadline) return
      key.preventDefault()
      void openSessionDiffs()
      return
    }
    if (
      key.ctrl
      && key.name === reviewShortcut.name
      && !key.meta
      && Boolean(reviewShortcut.ctrl)
    ) {
      key.preventDefault()
      void openLiveReviews()
      return
    }
    if (key.ctrl && key.name === "t" && !key.meta) {
      if (composerOwnsReadline) return
      key.preventDefault()
      openSessionTimeline()
      return
    }
    if (key.ctrl && key.name === "i" && !key.meta) {
      key.preventDefault()
      void openLiveStatus()
      return
    }
    if (key.ctrl && key.name === "e" && !key.meta) {
      if (composerOwnsReadline) return
      key.preventDefault()
      openLiveExport()
      return
    }
    if (key.ctrl && key.name === "m" && !key.meta) {
      key.preventDefault()
      void openLiveMcp()
      return
    }
    if (key.name === "f2" && !key.ctrl && !key.meta) {
      key.preventDefault()
      void openLiveModelPicker()
      return
    }
    if (key.name === "f3" && !key.ctrl && !key.meta) {
      key.preventDefault()
      void openLiveVariantPicker()
      return
    }
    if (key.name === "f4" && !key.ctrl && !key.meta) {
      key.preventDefault()
      void openLiveAgentPicker()
      return
    }
    if (key.ctrl && key.name === "l" && !key.meta) {
      key.preventDefault()
      openLiveSessionList()
      return
    }
    if (inSession() && key.ctrl && (key.name === "]" || key.name === "[")) {
      key.preventDefault()
      switchSessionTab(key.name === "]" ? 1 : -1)
      return
    }
    if (key.name === "escape" && !key.ctrl && !key.meta && composerMenuOpen()) {
      return
    }
    if (key.name === "escape" && !key.ctrl && !key.meta && homeComposerOpen()) {
      key.preventDefault()
      setHomeComposerOpen(false)
      setComposerFocused(false)
      setComposerMenuOpen(false)
      return
    }
    if (key.name === "escape" && !key.ctrl && !key.meta && lastError() && !activeTurnId()) {
      key.preventDefault()
      setLastError(undefined)
      if (status().startsWith("✖")) {
        setStatus(
          inSession()
            ? "● connected  ·  listening for activity"
            : formatHomeSessionStatus(selectedIndex(), sessions().length),
        )
      }
      return
    }
    if (!inSession()) {
      if (key.meta && (key.name === "left" || key.name === "right") && !key.ctrl) {
        key.preventDefault()
        commitSidebarWidth(
          stepHomeSidebarWidth(sidebarWidth(), key.name === "right" ? 2 : -2, terminalColumns()),
        )
        return
      }
      // Slash composer on home: `/` mounts it; Esc dismisses back to session nav.
      if (key.name === "/" && !key.ctrl && !key.meta && !homeComposerOpen()) {
        key.preventDefault()
        setHomeComposerOpen(true)
        setRestoreToken({ id: `home-slash-${Date.now()}`, text: "/" })
        setComposerFocused(true)
        return
      }
      if (key.name === "escape" && homeComposerOpen()) {
        key.preventDefault()
        setHomeComposerOpen(false)
        setComposerFocused(false)
        return
      }
      if (homeComposerOpen()) return
      if (key.name === "s" && !key.ctrl && !key.meta) {
        key.preventDefault()
        void openSettings("models")
        return
      }
      if (key.name === "q" && !key.ctrl && !key.meta) {
        key.preventDefault()
        props.onQuit?.()
        return
      }
      if (key.name === "n" && !key.ctrl && !key.meta) {
        key.preventDefault()
        void createSession()
        return
      }
      if (key.name === "r" && !key.ctrl && !key.meta) {
        key.preventDefault()
        openRenameSession()
        return
      }
      if (key.name === "j" || key.name === "down") {
        key.preventDefault()
        const next = Math.min(selectedIndex() + 1, Math.max(0, sessions().length - 1))
        setSelectedIndex(next)
        setStatus(formatHomeSessionStatus(next, sessions().length))
        return
      }
      if (key.name === "k" || key.name === "up") {
        key.preventDefault()
        const next = Math.max(0, selectedIndex() - 1)
        setSelectedIndex(next)
        setStatus(formatHomeSessionStatus(next, sessions().length))
        return
      }
      if (key.name === "return" || key.name === "kpenter") {
        const session = sessions()[selectedIndex()]
        if (session) {
          key.preventDefault()
          void openSession(session)
        }
        return
      }
    }
  })

  onCleanup(() => {
    disposed = true
    streamDeltaBatch.clear()
    attention.dispose()
    sessionViewRevision++
    turnController?.abort()
  })

  const rawHeaderStatus = createMemo(() => {
    const pendingCount = totalPendingReviews(countsFromReviews(currentPendingReviewItems()))
    const teamworkCue = activeTeamworkCue()
    const subagents = activeSubagentCount()
    const subagentCue = subagents > 0 ? `${subagents} subagent${subagents === 1 ? "" : "s"}` : undefined
    const extraCue = [teamworkCue, subagentCue].filter(Boolean).join(" · ")
    if (statusNeedsPriority()) {
      const base = terminalColumns() < 44 ? (status().split("·")[0]?.trimEnd() ?? status()) : status()
      return extraCue && terminalColumns() >= 44 ? `${base} · ${extraCue}` : base
    }
    if (extraCue) {
      return pendingCount > 0 ? `${extraCue} · ▲ ${pendingCount} pending` : extraCue
    }
    if (pendingCount > 0) {
      return `▲ ${pendingCount} pending${terminalColumns() >= 44 ? ` · ${reviewShortcut.label}` : ""}${pendingReviewInventoryError() ? " · refresh failed" : ""}`
    }
    if (pendingReviewInventoryError()) {
      return terminalColumns() < 44 ? "▲ approvals unavailable" : `▲ approvals unavailable · ${reviewShortcut.label}`
    }
    return terminalColumns() < 44 ? (status().split("·")[0]?.trimEnd() ?? status()) : status()
  })
  const sessionFooterText = createMemo(() => {
    const cols = terminalColumns()
    const pendingCount = totalPendingReviews(countsFromReviews(currentPendingReviewItems()))
    const hasPendingOrReviewError = pendingCount > 0 || pendingReviewInventoryError()
    if (hasPendingOrReviewError) {
      if (cols < 40) return "Ctrl+R reviews"
      if (cols < 84) return "Ctrl+R reviews · Ctrl+P commands · Esc · ? help"
      return `Ctrl+R reviews · ${sessionFooterForMode({ streaming: streaming() || Boolean(activeTurnId()) })}`
    }
    const draft = composerDraft()
    const pathComplete = Boolean(pathMentionAt(draft, draft.length))
    const skillComplete = Boolean(skillMentionAt(draft, draft.length))
    const slashComplete = !pathComplete && !skillComplete && /^\/\S*$/.test(draft.trimStart())
    return sessionFooterForMode({
      pathComplete,
      skillComplete,
      slashComplete,
      streaming: streaming() || Boolean(activeTurnId()),
    })
  })

  return (
    <box
      width="100%"
      height="100%"
      flexDirection="column"
      backgroundColor={colors.shellBg}
    >
      <PrecisionHeader
        directory={directory()}
        modelBadge={activeModelPill()}
        effortBadge={activeEffortBadge()}
        inlineMode={inlineMode()}
        status={rawHeaderStatus()}
      />

      <Show
        when={inSession()}
        fallback={
          <LiveHome
            sessions={sessions()}
            selectedIndex={selectedIndex()}
            directory={directory()}
            theme={resolveTheme(themeId())}
            sidebarWidth={sidebarWidth()}
            terminalColumns={terminalColumns()}
            onSidebarWidthChange={commitSidebarWidth}
            showFooter={!homeComposerOpen()}
          />
        }
      >
        <SessionTabs
          tabs={sessionTabsFromEntries(sessions(), unreadSessionIds())}
          activeId={activeSessionId()}
          onSelect={(id) => {
            const session = sessions().find((item) => item.id === id)
            if (session) void openSession(session)
          }}
          onNew={() => {
            void createSession()
          }}
          onCloseActive={() => {
            rememberSessionDraft()
            sessionViewRevision++
            setActiveSessionId(undefined)
            setActiveSessionKind("workspace")
            setAssistantState(undefined)
            setSessionDirectory(undefined)
            setComposerDraft("")
            setRestoreToken({ id: `home-draft-${++draftRevision}`, text: "" })
            setMessages([])
            clearLiveSessionIndicators()
            setOldestTurnId(undefined)
            setHistoryHasOlder(false)
            setAttachments([])
            setActiveTeamwork(undefined)
            setHomeComposerOpen(false)
            setComposerFocused(false)
            setStatus(formatHomeSessionStatus(selectedIndex(), sessions().length))
          }}
        />
        <Show when={isAssistantMode()}>
          <box
            width="100%"
            height={1}
            flexShrink={0}
            flexDirection="row"
            justifyContent="space-between"
            alignItems="center"
            backgroundColor={colors.panelBg}
            paddingLeft={1}
            paddingRight={1}
            gap={2}
          >
            <text flexShrink={1} wrapMode="none" overflow="hidden">
              <span style={{ fg: colors.brand }}><strong>[Veasel Assistant]</strong></span>
              <Show when={assistantState()}>
                {(state) => (
                  <>
                    <span style={{ fg: colors.muted }}>{" · "}</span>
                    <span style={{ fg: colors.headerMeta }}>
                      {`${state().project_count} projects · ${state().repo_count} repos · manifest ${state().manifest_in_sync ? "synced" : state().manifest_exists ? "out of sync" : "missing"}`}
                    </span>
                  </>
                )}
              </Show>
            </text>
            <Show when={terminalColumns() >= 92}>
              <text fg={colors.muted} flexShrink={1} wrapMode="none" overflow="hidden">
                {"/overview · /projects · /config · /sync-manifest · /reset"}
              </text>
            </Show>
          </box>
        </Show>
        <SolidTranscript
          messages={transcriptMessages}
          session={{ title: sessionTitle(), directory: directory() }}
          streaming={streaming()}
          streamingText={streamingText()}
          followTail={true}
          enableActivityKeys={!dialog.open()}
          messageNavRequest={messageNavRequest}
          verbosity={verbosity}
          thinkingToggleTick={thinkingToggleTick()}
          onMessageNavigated={(info) => {
            toast.info(`Jumped to ${info.role} message`, "Transcript")
          }}
          onScrollViewport={({ offsetFromBottom }) => {
            const live = liveStreamStatusMessage({
              followKey: "Ctrl+End",
              offsetFromBottom,
              streaming: streaming() || Boolean(activeTurnId()),
              streamingChars: streamingText().length,
              formatStreaming: (chars) => formatStreamingBusyStatus(chars),
            })
            if (!live) return
            if (cancelling()) return
            setStatus(offsetFromBottom > 0 ? formatWarnStatus(live) : live)
          }}
          cols={terminalColumns()}
          hasOlder={historyHasOlder()}
        />
      </Show>
      <Show when={lastError()}>
        {(err) => (
          <box
            width="100%"
            flexShrink={0}
            border={["left"]}
            borderColor={colors.statusError}
            backgroundColor={colors.panelBg}
            paddingLeft={1}
            paddingRight={1}
          >
            <text wrapMode="word">
              <span style={{ fg: colors.statusError }}>
                {`✖ ${formatInlineErrorSummary(err().error, terminalColumns())}`}
              </span>
              <span style={{ fg: colors.muted }}>{"  ·  Ctrl+P details · Esc dismiss"}</span>
            </text>
          </box>
        )}
      </Show>
      <Show when={composerVisible()}>
        <SolidComposer
          modelLabel={activeModelPill()}
          effortLabel={activeEffortBadge()}
          permissionMode={activeSessionPermissionMode()}
          agentLabel={executionPolicy() === "ask" ? undefined : executionPolicy()}
          busy={streaming() || Boolean(activeTurnId())}
          placeholder={
            inSession()
              ? (restoringSessionOperations() === activeSessionId()
                ? "Restoring this session's queued turns…"
                : sending()
                  ? activeTurnSessionId === activeSessionId()
                    ? "Message Veasel…  ·  queued after this turn"
                    : "Turn in another session · return to queue a follow-up"
                  : isAssistantMode()
                    ? "Veasel Management Assistant: ask about or manage projects, repos, sessions, config..."
                    : undefined)
              : "Type /connect · /skills · /help  (Esc dismisses)"
          }
          onSubmit={(text) => {
            setAttachments([])
            handleComposerSubmit(text)
          }}
          // Structural guard for #564: never keep the composer textarea
          // focused while a modal dialog is open, regardless of which of
          // the many focus setters raced last. Palette filter keystrokes
          // once leaked into the (persisted) session draft this way.
          focused={composerFocused() && !dialog.open()}
          restoreToken={restoreToken()}
          onDraftChange={setComposerDraft}
          onMenuOpenChange={setComposerMenuOpen}
          skills={composerSkills()}
          skillCatalogStatus={skillCatalogStatus()}
          slashContext={{
            skills: composerSkills().map((skill) => ({
              value: skill.key,
              description: skill.description,
            })),
            mcpServers: mcpArgumentServers(),
            configuredMcpServers: configuredMcpArguments(),
            patches: reviewArgumentItems()
              .filter((item) => item.kind === "patch")
              .map((item) => ({ value: item.id, description: reviewSummaryLine(item) })),
            commands: reviewArgumentItems()
              .filter((item) => item.kind === "command")
              .map((item) => ({ value: item.id, description: reviewSummaryLine(item) })),
            mcpCalls: reviewArgumentItems()
              .filter((item) => item.kind === "mcp")
              .map((item) => ({ value: item.id, description: reviewSummaryLine(item) })),
            pluginLinks: pluginLinkArguments(),
            libraryEntries: libraryEntryArguments(),
            installedLibraryEntries: installedLibraryArguments(),
          }}
          attachments={inSession() ? attachments() : []}
          onRemoveAttachment={(id) => setAttachments((current) => removeComposerAttachment(current, id))}
          onPreviewAttachment={previewAttachment}
          onPathPaste={(path) => stageAttachmentPath(path)}
          workspaceRoot={directory()}
        />
      </Show>
      <Show when={inSession() || homeComposerOpen()}>
        <box width="100%" height={1} flexShrink={0} paddingLeft={1} paddingRight={1} overflow="hidden">
          <text fg={colors.muted} wrapMode="none">
            <Show
              when={inSession()}
              fallback={homeFooterHintForWidth(terminalColumns())}
            >
              {sessionFooterText()}
            </Show>
          </text>
        </box>
      </Show>
    </box>
  )
}

/** Production Solid entry: loopback HTTP sessions + SSE + MODEL SETTINGS. */
export function LiveApp(props: LiveAppProps) {
  return (
    <SolidThemeProvider>
      <ToastProvider>
        <DialogProvider>
          <LiveAppShell {...props} />
        </DialogProvider>
      </ToastProvider>
    </SolidThemeProvider>
  )
}

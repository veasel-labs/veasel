import { QueryClientContext } from '@tanstack/react-query';
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import { openAssistantDrawer } from '../../data/assistant';
import { useFocusBridge, useFocusStore, useFocusTimeline } from '../../data/focus';
import { parseTeamworkCommand, type TeamworkParsedCommand, type TeamworkRunSnapshot } from '../../data/teamwork';
import {
  nextChatWidth,
  setChatWidth,
  setDiffColorScheme,
  setThemePreference,
  useAppearance,
  type ThemePreference,
} from '../../design/theme';
import { openThemeStudio } from '../../shell/events';
import type {
  FocusApprovalDecision,
  FocusApprovalRule,
  FocusEvent,
  FocusPermissionMode,
  FocusProviderStatus,
  FocusSessionTree,
  FocusSessionTreeNode,
  FocusSteeringDirective,
  FocusSubagentRun,
  FocusThread,
} from '../../types/focus';
import { Button, Dialog, PixelIcon } from '../../ui';
import { Skeleton } from '../../ui/primitives';
import { AssistantSelectionToolbar } from './AssistantSelectionToolbar';
import {
  appendPromptText,
  consumePendingPromptInjection,
  FOCUS_INJECT_PROMPT_EVENT,
  type FocusInjectPromptDetail,
} from './composerBridge';
import {
  applyComposerCompletion,
  detectComposerTrigger,
  filterComposerSuggestions,
  SLASH_COMMAND_SUGGESTIONS,
  type ComposerSuggestionItem,
  type ComposerTriggerMatch,
} from './composerMentions';
import { detectPastedSecret, redactSecretsInText, type SecretMatch } from './composerSecrets';
import { ComposerTriggerMenu } from './ComposerTriggerMenu';
import { approvalQuestion, MODE_OPTIONS, relativeTime, STATUS_LABEL, threadTitle } from './labels';
import { Markdown } from './Markdown';
import type { StartProject } from './NewSession';
import { usePermissionModeGuard } from './PermissionModeGuard';
import { usePromptStash } from './promptStashStore';
import { SessionInsightsModals, triggerSessionExportDownload } from './SessionInsightsModals';
import { dispatchFocusSlashCommand, type FocusModalId, type FocusSlashAction } from './slashCommands';
import { findThreadMatches, stepThreadFindIndex } from './threadFind';
import { ThreadFindBar } from './ThreadFindBar';
import {
  buildTimeline,
  formatDuration,
  formatTokens,
  groupTurnTimelineItems,
  pendingApproval,
  pendingUserInput,
  type TimelineItem,
  type TimelineTurn,
  type ToolItem,
} from './timeline';
import { TimelineMinimap } from './TimelineMinimap';
import { ToolDetail, ToolRow } from './ToolRow';
import { WorkGroupRow } from './WorkGroupRow';
import { appendDroppedFilesToDraft, makeWorkspaceFileDropHandlers } from './workspaceFileDrop';
import { WorkspaceFileDropOverlay } from './WorkspaceFileDropOverlay';
import styles from './focus.module.css';
import parityStyles from './focusParity.module.css';

interface StagedClipboardImage {
  id: string;
  name: string;
  sizeLabel: string;
  previewUrl: string;
}

interface StagedTextAttachment {
  id: string;
  name: string;
  sizeBytes: number;
  sizeLabel: string;
  text: string;
}

interface QueuedFollowUp {
  id: string;
  text: string;
  minUserIndex: number;
  requiredTurnFinishes: number;
}

export const LARGE_PASTE_BYTES = 32 * 1024;

function utf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).byteLength;
  return text.length;
}

export const OPEN_THREAD_FIND_EVENT = 'veasel:focus-find';

const SHORT_MODE_LABEL: Record<FocusPermissionMode, string> = {
  ask: 'Ask',
  'accept-edits': 'Auto-edit',
  plan: 'Plan',
  bypass: 'Bypass',
};

export function computeTurnMessagePrefixCount(
  events: readonly FocusEvent[],
  upToTurn: number,
  maxTurnCount?: number,
): number {
  let count = 0;
  for (const event of events) {
    if (event.turn <= upToTurn && (event.type === 'user' || event.type === 'assistant')) {
      count += 1;
    }
  }
  if (typeof maxTurnCount === 'number' && maxTurnCount >= 0) {
    return Math.min(count, maxTurnCount);
  }
  return count;
}

function findCurrentTreeNode(node: FocusSessionTreeNode | undefined, sessionId: string): FocusSessionTreeNode | null {
  if (!node) return null;
  if (node.id === sessionId || node.is_current) return node;
  for (const child of node.children ?? []) {
    const found = findCurrentTreeNode(child, sessionId);
    if (found) return found;
  }
  return null;
}

function formatTurnCopyText(turn: TimelineTurn): string {
  const blocks: string[] = [];
  for (const item of turn.items) {
    if (item.kind === 'user' && item.text.trim()) {
      blocks.push(`User:\n${item.text.trim()}`);
    } else if (item.kind === 'assistant' && item.text.trim()) {
      blocks.push(`Assistant:\n${item.text.trim()}`);
    }
  }
  return blocks.join('\n\n');
}

function turnPromptText(turn: TimelineTurn): string {
  const user = turn.items.find((item): item is Extract<TimelineItem, { kind: 'user' }> => item.kind === 'user');
  return user?.text ?? '';
}

function TurnEnd({ item }: { item: Extract<TimelineItem, { kind: 'turn-end' }> }) {
  // Partial work is never reduced to "failed" (it hides what was applied) and
  // is never shown as done: the server's fact-derived summary is the text.
  if (item.outcomeDetail === 'partial') {
    return (
      <div className={styles.turnFailed} role="alert">
        <strong>This turn stopped early, but changes were applied.</strong>
        <pre>{item.detail ?? 'Review the working tree before relying on it.'}</pre>
      </div>
    );
  }
  if (item.outcomeDetail === 'uncertain') {
    return (
      <p className={styles.turnEnd} data-outcome="uncertain" role="status">
        Result uncertain{item.detail ? `: ${item.detail}` : '.'}
      </p>
    );
  }
  const parts: string[] = [];
  if (item.outcome === 'completed') {
    const base = item.durationMs ? `Done in ${formatDuration(item.durationMs)}` : 'Done';
    parts.push(item.outcomeDetail === 'completed_with_denials' ? `${base}, with denied approvals` : base);
  }
  if (item.outcome === 'interrupted') parts.push(item.detail ?? 'Stopped');
  if (item.usage && item.usage.outputTokens > 0) parts.push(`${formatTokens(item.usage.outputTokens)} tokens written`);
  if (item.outcome === 'failed') {
    return (
      <div className={styles.turnFailed} role="alert">
        <strong>This turn failed.</strong>
        <pre>{item.detail ?? 'The provider gave no reason.'}</pre>
      </div>
    );
  }
  // A completed turn keeps the server's note (applied-but-unverified work,
  // denied or expired approvals) next to "Done".
  if (item.outcome === 'completed' && item.detail) parts.push(item.detail);
  return (
    <p className={styles.turnEnd} data-outcome={item.outcome}>
      {parts.join(', ')}
    </p>
  );
}

function Reasoning({ text, streaming }: { text: string; streaming: boolean }) {
  return (
    <details className={styles.reasoning} open={streaming}>
      <summary>{streaming ? 'Thinking' : 'Thought process'}</summary>
      <p>{text}</p>
    </details>
  );
}

function Item({ item, providerLabel, turnNumber }: { item: TimelineItem; providerLabel: string; turnNumber?: number }) {
  switch (item.kind) {
    case 'user':
      return (
        <div className={styles.userMessage}>
          <p>{item.text}</p>
        </div>
      );
    case 'assistant':
      return (
        <div
          className={styles.assistantMessage}
          data-assistant-turn={turnNumber ?? 1}
          data-streaming={item.streaming || undefined}
        >
          <Markdown source={item.text} />
        </div>
      );
    case 'reasoning':
      return <Reasoning text={item.text} streaming={item.streaming} />;
    case 'tool':
      return <ToolRow item={item} />;
    case 'notice':
      return (
        <p className={styles.notice} data-level={item.level} role={item.level === 'error' ? 'alert' : undefined}>
          {item.text}
        </p>
      );
    case 'user-input':
      return (
        <div className={styles.userInputRecord}>
          <strong>
            {item.pending
              ? `${providerLabel} is waiting for your answer`
              : item.resolvedBy === 'user'
                ? `${providerLabel} question answered`
                : `${providerLabel} question dismissed`}
          </strong>
          {!item.pending
            ? item.questions.map((question) => (
                <p key={question.id}>
                  {question.header}: {question.question}
                </p>
              ))
            : null}
        </div>
      );
    case 'turn-end':
      return <TurnEnd item={item} />;
  }
}

function UserInputBar({
  request,
  providerLabel,
  blockedDependents = [],
  onSubmit,
}: {
  request: Extract<TimelineItem, { kind: 'user-input' }>;
  providerLabel: string;
  blockedDependents?: readonly string[];
  onSubmit: (answers: Record<string, string[]>) => Promise<boolean>;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const firstAnswer = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    firstAnswer.current?.focus();
  }, []);
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          (target.tagName === 'INPUT' &&
            ['text', 'password', 'search', 'email', 'url'].includes((target as HTMLInputElement).type)))
      ) {
        return;
      }
      if (!/^[1-9]$/.test(event.key)) return;
      const optionIdx = Number.parseInt(event.key, 10) - 1;
      const firstQuestionWithOptions = request.questions.find((q) => q.options.length > 0);
      if (!firstQuestionWithOptions) return;
      const chosen = firstQuestionWithOptions.options[optionIdx];
      if (!chosen) return;
      event.preventDefault();
      setValues((current) => ({ ...current, [firstQuestionWithOptions.id]: chosen.label }));
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [request.questions]);
  const answers = Object.fromEntries(
    request.questions.map((question) => {
      const selected = values[question.id] ?? '';
      const note = (notes[question.id] ?? '').trim();
      const value =
        question.options.length === 0
          ? note
            ? [`user_note: ${note}`]
            : []
          : [
              ...(selected ? [selected === '__other__' ? 'None of the above' : selected] : []),
              ...(note ? [`user_note: ${note}`] : []),
            ];
      return [question.id, value];
    }),
  );
  const ready = request.questions.every((question) =>
    question.options.length === 0
      ? Boolean(notes[question.id]?.trim())
      : Boolean(values[question.id] || notes[question.id]?.trim()),
  );
  return (
    <form
      className={`${styles.approval} ${styles.userInput}`}
      aria-label={`${providerLabel} asks a question`}
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready || submitting) return;
        setSubmitting(true);
        void onSubmit(answers).then((accepted) => {
          if (!accepted) setSubmitting(false);
        });
      }}
    >
      <strong className={styles.approvalQuestion}>{providerLabel} needs your input</strong>
      {blockedDependents.length > 0 ? (
        <p className={styles.approvalCascade} role="status">
          Blocked downstream: {blockedDependents.join(', ')}
        </p>
      ) : null}
      {request.questions.map((question, questionIndex) => {
        return (
          <fieldset className={styles.userInputQuestion} key={question.id}>
            <legend>{question.header}</legend>
            <p>{question.question}</p>
            {question.options.length > 0 ? (
              <div className={styles.userInputOptions}>
                {question.options.map((option, index) => (
                  <div key={option.label}>
                    <input
                      ref={questionIndex === 0 && index === 0 ? firstAnswer : undefined}
                      id={`focus-option-${question.id}-${index}`}
                      type="radio"
                      aria-label={option.label}
                      aria-describedby={`focus-option-description-${question.id}-${index}`}
                      name={`focus-question-${question.id}`}
                      value={option.label}
                      checked={values[question.id] === option.label}
                      onChange={() => setValues((current) => ({ ...current, [question.id]: option.label }))}
                    />
                    <span>
                      <strong>
                        {index < 9 ? <kbd className={styles.optionHotkey}>{index + 1}</kbd> : null}
                        {option.label}
                      </strong>
                      <small id={`focus-option-description-${question.id}-${index}`}>{option.description}</small>
                    </span>
                  </div>
                ))}
                {question.isOther ? (
                  <div>
                    <input
                      id={`focus-option-${question.id}-other`}
                      type="radio"
                      aria-label="None of the above"
                      name={`focus-question-${question.id}`}
                      value="__other__"
                      checked={values[question.id] === '__other__'}
                      onChange={() => setValues((current) => ({ ...current, [question.id]: '__other__' }))}
                    />
                    <span>
                      <strong>None of the above</strong>
                      <small>Optionally add details below.</small>
                    </span>
                  </div>
                ) : null}
              </div>
            ) : null}
            <label className={styles.userInputAnswer}>
              <span>
                {question.options.length > 0
                  ? 'Notes (optional)'
                  : question.isSecret
                    ? 'Private answer'
                    : 'Your answer'}
              </span>
              <input
                ref={questionIndex === 0 && question.options.length === 0 ? firstAnswer : undefined}
                type={question.isSecret ? 'password' : 'text'}
                autoComplete="off"
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault();
                }}
                value={notes[question.id] ?? ''}
                onChange={(event) => setNotes((current) => ({ ...current, [question.id]: event.target.value }))}
                required={question.options.length === 0}
              />
            </label>
          </fieldset>
        );
      })}
      <div className={styles.approvalActions}>
        <Button variant="primary" type="submit" disabled={!ready || submitting}>
          {submitting ? 'Sending…' : 'Continue'}
        </Button>
      </div>
    </form>
  );
}

function Turn({
  turn,
  providerLabel,
  hasActiveApproval,
  isMatch,
  isActiveMatch,
  canFork,
  canRewind,
  copiedTurn,
  forkingTurn,
  onCopyTurn,
  onForkTurn,
  onRewindTurn,
  registerRef,
}: {
  turn: TimelineTurn;
  providerLabel: string;
  hasActiveApproval: boolean;
  isMatch: boolean;
  isActiveMatch: boolean;
  canFork: boolean;
  canRewind: boolean;
  copiedTurn: boolean;
  forkingTurn: boolean;
  onCopyTurn: (turn: TimelineTurn) => void;
  onForkTurn: (turn: TimelineTurn) => void;
  onRewindTurn: (turn: TimelineTurn) => void;
  registerRef: (turnNumber: number, node: HTMLElement | null) => void;
}) {
  const copyable = turn.items.some((item) => (item.kind === 'user' || item.kind === 'assistant') && item.text.trim());
  const groupedItems = useMemo(() => groupTurnTimelineItems(turn.items), [turn.items]);
  return (
    <section
      ref={(node) => registerRef(turn.turn, node)}
      className={styles.turn}
      aria-label={`Turn ${turn.turn}`}
      data-find-match={isMatch || undefined}
      data-find-active={isActiveMatch || undefined}
    >
      <div className={styles.turnHeader}>
        <span className={styles.turnNumberBadge}>Turn {turn.turn}</span>
        <div className={styles.turnActions} role="toolbar" aria-label={`Actions for turn ${turn.turn}`}>
          {copyable ? (
            <button
              type="button"
              className={styles.turnActionButton}
              onClick={() => onCopyTurn(turn)}
              title="Copy turn text"
            >
              {copiedTurn ? 'Copied' : 'Copy'}
            </button>
          ) : null}
          {canFork ? (
            <button
              type="button"
              className={styles.turnActionButton}
              disabled={forkingTurn}
              aria-label={`Fork from turn ${turn.turn}`}
              onClick={() => onForkTurn(turn)}
              title="Fork a new session from this turn"
            >
              {forkingTurn ? 'Forking…' : 'Fork'}
            </button>
          ) : null}
          {canRewind ? (
            <button
              type="button"
              className={styles.turnActionButton}
              aria-label={`Rewind to turn ${turn.turn}`}
              onClick={() => onRewindTurn(turn)}
              title="Rewind session to this turn"
            >
              Rewind
            </button>
          ) : null}
        </div>
      </div>
      {groupedItems.map((entry) =>
        entry.kind === 'work-group' ? (
          <WorkGroupRow key={entry.key} group={entry} hasActiveApproval={hasActiveApproval} />
        ) : entry.kind === 'teamwork-activity' ? (
          <details key={entry.key} className={styles.notice} data-level={entry.hasError ? 'error' : 'info'}>
            <summary>
              Teamwork activity ({entry.items.length} updates) · {entry.latestText}
            </summary>
            <div>
              {entry.items.map((notice) => (
                <p key={notice.key} className={styles.notice} data-level={notice.level}>
                  {notice.text}
                </p>
              ))}
            </div>
          </details>
        ) : (
          <Item key={entry.key} item={entry} providerLabel={providerLabel} turnNumber={turn.turn} />
        ),
      )}
    </section>
  );
}

function ApprovalBar({
  item,
  providerLabel,
  blockedDependents = [],
  onDecide,
}: {
  item: ToolItem;
  providerLabel: string;
  blockedDependents?: readonly string[];
  onDecide: (decision: FocusApprovalDecision) => void;
}) {
  return (
    <div
      className={styles.approval}
      role="alertdialog"
      aria-label="Approval needed"
      aria-describedby="focus-approval-what"
    >
      <div className={styles.approvalText}>
        <p className={styles.approvalQuestion}>{approvalQuestion(providerLabel, item.toolKind, item.name)}</p>
        {/* A command is shown in full below; repeating its first line here adds nothing. */}
        <p id="focus-approval-what" className={item.toolKind === 'command' ? styles.srOnly : styles.approvalTitle}>
          {item.title}
        </p>
        {blockedDependents.length > 0 ? (
          <p className={styles.approvalCascade} role="status">
            Blocked downstream: {blockedDependents.join(', ')}
          </p>
        ) : null}
      </div>
      <ToolDetail item={{ ...item, output: '', children: [] }} />
      <div className={styles.approvalActions}>
        <Button variant="ghost" onClick={() => onDecide('deny')}>
          Don’t allow
        </Button>
        {item.approval?.canAllowForSession ? (
          <>
            <Button variant="secondary" onClick={() => onDecide('allow-session')}>
              Allow for this session
            </Button>
            <Button variant="secondary" onClick={() => onDecide('allow-project')}>
              Allow in this project
            </Button>
          </>
        ) : null}
        <Button variant="primary" onClick={() => onDecide('allow')}>
          Allow once
        </Button>
      </div>
    </div>
  );
}

export function Conversation({
  thread,
  provider,
  providers = [],
  projects = [],
  threads = [],
  people = [],
  teamworkSnapshot = null,
  onError,
  onTeamworkCommand,
  onSelectThread,
  onOpenSubagents,
  onNavigate,
  onOpenModal,
  onNewSession,
  onShowSessions,
  onOpenChanges,
  onRunReview,
  onRequestRename,
  findOpenRequestId = 0,
}: {
  thread: FocusThread;
  provider: FocusProviderStatus | undefined;
  providers?: readonly FocusProviderStatus[];
  projects?: readonly StartProject[];
  threads?: readonly FocusThread[];
  people?: readonly { id: string; name: string; role?: string }[];
  teamworkSnapshot?: TeamworkRunSnapshot | null;
  onError: (message: string) => void;
  onTeamworkCommand?: (command: TeamworkParsedCommand) => void;
  onSelectThread?: (threadId: string) => void;
  onOpenSubagents?: (delegateTask?: string) => void;
  onNavigate?: (path: string, search?: Record<string, string>) => void;
  onOpenModal?: (modal: FocusModalId, initialArg?: string) => void;
  onNewSession?: () => void;
  onShowSessions?: () => void;
  onOpenChanges?: (focusPending?: 'patch' | 'command' | 'mcp' | 'attention') => void;
  onRunReview?: (scope?: 'uncommitted' | 'base' | 'commit', target?: string) => void;
  onRequestRename?: () => void;
  findOpenRequestId?: number;
}) {
  const bridge = useFocusBridge();
  const focusStore = useFocusStore();
  const queryClient = useContext(QueryClientContext);
  const appearance = useAppearance();
  const timeline = useFocusTimeline(thread.id);
  const turns = useMemo(() => buildTimeline(timeline.events, timeline.live), [timeline.events, timeline.live]);
  const approval = pendingApproval(turns);
  const userInput = pendingUserInput(turns);
  const userInputRequestId = userInput?.requestId;
  const [draft, setDraft] = useState(() => focusStore.getDraft(thread.id));
  const [cursorPos, setCursorPos] = useState(0);
  const [dismissedTriggerKey, setDismissedTriggerKey] = useState<string | null>(null);
  const [triggerIndex, setTriggerIndex] = useState(0);
  const [stashOpen, setStashOpen] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [findIndex, setFindIndex] = useState(0);
  const [findFocusRequestId, setFindFocusRequestId] = useState(0);
  const [findFilterOnly, setFindFilterOnly] = useState(false);
  const [copiedTurnNumber, setCopiedTurnNumber] = useState<number | null>(null);
  const [forkingTurnNumber, setForkingTurnNumber] = useState<number | null>(null);
  const [rewindTarget, setRewindTarget] = useState<{
    turn: TimelineTurn;
    turnIndex: number;
    hasCheckpoint: boolean;
    checkpointId: string;
  } | null>(null);
  const [restoreCheckpoint, setRestoreCheckpoint] = useState(true);
  const [rewindBusy, setRewindBusy] = useState(false);
  const [rewindError, setRewindError] = useState<{ message: string; missingCheckpoint: boolean } | null>(null);
  const [steerReceipts, setSteerReceipts] = useState<FocusSteeringDirective[]>([]);
  const [steerBusy, setSteerBusy] = useState(false);
  const [queuedFollowUps, setQueuedFollowUps] = useState<QueuedFollowUp[]>([]);
  const [secretWarning, setSecretWarning] = useState<SecretMatch | null>(null);
  const [stagedImages, setStagedImages] = useState<StagedClipboardImage[]>([]);
  const [stagedTextAttachments, setStagedTextAttachments] = useState<StagedTextAttachment[]>([]);
  const [historyIndex, setHistoryIndex] = useState<number>(-1);
  const [sentHistory, setSentHistory] = useState<string[]>([]);
  const [approvalRules, setApprovalRules] = useState<FocusApprovalRule[]>([]);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [handoffProviderNotice, setHandoffProviderNotice] = useState<string | null>(null);
  const [localModal, setLocalModal] = useState<{ modal: FocusModalId; initialArg?: string } | null>(null);
  const [slashNotice, setSlashNotice] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const [unknownSlash, setUnknownSlash] = useState<{ command: string; rawText: string } | null>(null);
  const pasteInlineNextRef = useRef(false);
  const [viewportRatio, setViewportRatio] = useState(0);
  const [activeMinimapTurn, setActiveMinimapTurn] = useState<number | null>(null);
  const { entries: stashEntries, stash: stashPrompt, take: takeStash, remove: removeStash } = usePromptStash(thread.id);

  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const composer = useRef<HTMLTextAreaElement>(null);
  const activeThreadId = useRef(thread.id);
  const previousUserInputId = useRef<string | null>(null);
  const turnRefs = useRef(new Map<number, HTMLElement>());
  const copyTurnTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const running =
    thread.status === 'running' || thread.status === 'awaiting-approval' || thread.status === 'awaiting-input';
  const isMidRunRunning = thread.status === 'running' && !approval && !userInput;
  const canSendWhileRunning = provider?.capabilities?.sendWhileRunning !== false;
  const waitingForTurn = (running && !canSendWhileRunning) || Boolean(approval || userInput);
  const providerLabel =
    provider?.label ?? (thread.provider && thread.provider !== 'unknown' ? thread.provider : 'The agent');
  const isAssistantSession = thread.sessionKind === 'veasel_assistant';
  const canForkBridge = typeof bridge?.forkThread === 'function' && !isAssistantSession;
  const canRewindBridge = typeof bridge?.rewindThread === 'function';
  const canSteerBridge = typeof bridge?.steer === 'function';

  const permissionGuard = usePermissionModeGuard(
    thread.permissionMode,
    providerLabel,
    thread.cwd,
    thread.id,
    (nextMode) => {
      void bridge?.updateThread(thread.id, { permissionMode: nextMode }).then((res) => {
        if (!res.ok) onError(res.error);
      });
    },
  );

  // Silent background fetches for tree/checkpoints, workspace files, skills, and steering receipts.
  const [treeData, setTreeData] = useState<FocusSessionTree | null>(null);
  const [treeRefreshTick, setTreeRefreshTick] = useState(0);
  const [workspaceFiles, setWorkspaceFiles] = useState<string[]>([]);
  const [skillsList, setSkillsList] = useState<Array<{ key: string; name: string; description: string }>>([]);
  const [polledSteerDirectives, setPolledSteerDirectives] = useState<FocusSteeringDirective[]>([]);

  useEffect(() => {
    setTreeData(null);
    setWorkspaceFiles([]);
    setPolledSteerDirectives([]);
    setApprovalRules([]);
    setRulesOpen(false);
    setHandoffProviderNotice(null);
    setLocalModal(null);
    setSlashNotice(null);
    setUnknownSlash(null);
    setHistoryIndex(-1);
    setStagedTextAttachments([]);
    setQueuedFollowUps([]);
  }, [thread.id]);

  const refreshApprovalRules = useCallback(() => {
    if (typeof bridge?.listApprovalRules !== 'function') return;
    void bridge
      .listApprovalRules(thread.id)
      .then((res) => {
        if (res.ok && activeThreadId.current === thread.id) {
          setApprovalRules(res.value);
        }
      })
      .catch(() => undefined);
  }, [bridge, thread.id]);

  useEffect(() => {
    if (!timeline.loaded) return;
    refreshApprovalRules();
  }, [refreshApprovalRules, timeline.loaded, turns.length]);

  useEffect(() => {
    if (typeof bridge?.getThreadTree !== 'function' || !timeline.loaded) return;
    let cancelled = false;
    void bridge
      .getThreadTree(thread.id)
      .then((res) => {
        if (!cancelled && res.ok) setTreeData(res.value);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [bridge, thread.id, timeline.loaded, treeRefreshTick]);

  useEffect(() => {
    if (typeof bridge?.listWorkspaceFiles !== 'function') return;
    let cancelled = false;
    void bridge
      .listWorkspaceFiles(thread.id)
      .then((res) => {
        if (!cancelled && res.ok) setWorkspaceFiles(res.value);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [bridge, thread.id]);

  useEffect(() => {
    if (typeof bridge?.listSkills !== 'function') return;
    let cancelled = false;
    void bridge
      .listSkills(thread.cwd)
      .then((res) => {
        if (!cancelled && res.ok) setSkillsList(res.value);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [bridge, thread.cwd]);

  const fetchSteerQueue = useCallback(async () => {
    if (typeof bridge?.listSteer !== 'function') return;
    const targetThreadId = thread.id;
    try {
      const res = await bridge.listSteer(targetThreadId);
      if (activeThreadId.current !== targetThreadId) return;
      if (res.ok) setPolledSteerDirectives(res.value.directives ?? []);
    } catch {
      // Fail silently on 404 / unsupported servers.
    }
  }, [bridge, thread.id]);

  useEffect(() => {
    if (!isMidRunRunning || typeof bridge?.listSteer !== 'function') return;
    void fetchSteerQueue();
    const timer = setInterval(() => void fetchSteerQueue(), 2_500);
    return () => clearInterval(timer);
  }, [bridge, fetchSteerQueue, isMidRunRunning]);

  useEffect(() => {
    if (queuedFollowUps.length === 0) return;
    const userEvents = timeline.events.filter(
      (item): item is Extract<FocusEvent, { type: 'user' }> => item.type === 'user',
    );
    const turnFinishedCount = timeline.events.filter((item) => item.type === 'turn.finished').length;
    setQueuedFollowUps((prev) => {
      if (prev.length === 0) return prev;
      const consumedUserIndices = new Set<number>();
      const next: QueuedFollowUp[] = [];
      for (const item of prev) {
        const matchedIndex = userEvents.findIndex(
          (userEvent, userIndex) =>
            userIndex >= item.minUserIndex &&
            !consumedUserIndices.has(userIndex) &&
            userEvent.text.trim() === item.text.trim(),
        );
        if (matchedIndex !== -1) {
          consumedUserIndices.add(matchedIndex);
          continue;
        }
        if (turnFinishedCount >= item.requiredTurnFinishes) {
          continue;
        }
        next.push(item);
      }
      return next.length === prev.length ? prev : next;
    });
  }, [queuedFollowUps.length, timeline.events]);

  useEffect(() => {
    if (running || queuedFollowUps.length === 0 || typeof bridge?.listOperations !== 'function') return;
    let cancelled = false;
    const targetThreadId = thread.id;
    void bridge
      .listOperations()
      .then((operations) => {
        if (cancelled || activeThreadId.current !== targetThreadId) return;
        const hasPendingForThread = operations.some(
          (op) =>
            op.sessionId === targetThreadId &&
            (op.status === 'queued' || op.status === 'running' || op.status === 'cancelling'),
        );
        if (!hasPendingForThread) {
          setQueuedFollowUps([]);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [bridge, queuedFollowUps.length, running, thread.id]);

  const currentTreeNode = useMemo(() => findCurrentTreeNode(treeData?.root, thread.id), [thread.id, treeData?.root]);

  const combinedSteerReceipts = useMemo(() => {
    const byId = new Map<string, FocusSteeringDirective>();
    for (const item of steerReceipts) byId.set(item.id, item);
    for (const item of polledSteerDirectives) byId.set(item.id, item);
    return [...byId.values()];
  }, [polledSteerDirectives, steerReceipts]);

  const registerTurnRef = useCallback((turnNumber: number, node: HTMLElement | null) => {
    if (node) turnRefs.current.set(turnNumber, node);
    else turnRefs.current.delete(turnNumber);
  }, []);

  const openFind = useCallback(() => {
    setFindOpen(true);
    setFindFocusRequestId((id) => id + 1);
  }, []);

  const closeFind = useCallback(() => {
    setFindOpen(false);
    setFindFilterOnly(false);
    composer.current?.focus();
  }, []);

  // Follow new output only while the reader is already at the bottom.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element && pinned.current) element.scrollTop = element.scrollHeight;
  }, [turns]);

  useEffect(() => {
    activeThreadId.current = thread.id;
    let initialDraft = focusStore.getDraft(thread.id);
    const pending = consumePendingPromptInjection(thread.id);
    if (pending) {
      initialDraft = appendPromptText(initialDraft, pending.text);
      focusStore.setDraft(thread.id, initialDraft);
    }
    setDraft(initialDraft);
    setCursorPos(initialDraft.length);
    setDismissedTriggerKey(null);
    setTriggerIndex(0);
    setStashOpen(false);
    setDragActive(false);
    setFindOpen(false);
    setFindQuery('');
    setFindIndex(0);
    setFindFilterOnly(false);
    setRewindTarget(null);
    setRewindError(null);
    setSteerReceipts([]);
    setSteerBusy(false);
    setSecretWarning(null);
    setStagedImages((prev) => {
      for (const img of prev) {
        if (img.previewUrl.startsWith('blob:')) URL.revokeObjectURL(img.previewUrl);
      }
      return [];
    });
    pinned.current = true;
    composer.current?.focus();
  }, [focusStore, thread.id]);

  useEffect(() => () => void (copyTurnTimer.current && clearTimeout(copyTurnTimer.current)), []);

  useEffect(() => {
    const onInjectPrompt = (event: Event) => {
      const detail = (event as CustomEvent<FocusInjectPromptDetail | undefined>).detail;
      if (!detail || !detail.text) return;
      if (detail.threadId && detail.threadId !== thread.id) return;
      consumePendingPromptInjection(thread.id);
      if (detail.persistedToStore && detail.threadId === thread.id) {
        setDraft(focusStore.getDraft(thread.id));
      } else {
        const current = focusStore.getDraft(thread.id);
        const next = appendPromptText(current, detail.text);
        setDraft(next);
        focusStore.setDraft(thread.id, next);
      }
      if (detail.focusComposer !== false) {
        requestAnimationFrame(() => composer.current?.focus());
      }
    };
    window.addEventListener(FOCUS_INJECT_PROMPT_EVENT, onInjectPrompt);
    return () => window.removeEventListener(FOCUS_INJECT_PROMPT_EVENT, onInjectPrompt);
  }, [focusStore, thread.id]);

  useEffect(() => {
    if (findOpenRequestId > 0) openFind();
  }, [findOpenRequestId, openFind]);

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f' && !event.altKey && !event.shiftKey) {
        event.preventDefault();
        openFind();
      }
    };
    const onEvent = () => openFind();
    window.addEventListener('keydown', onKey);
    window.addEventListener(OPEN_THREAD_FIND_EVENT, onEvent);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener(OPEN_THREAD_FIND_EVENT, onEvent);
    };
  }, [openFind]);

  useLayoutEffect(() => {
    if (userInputRequestId) {
      previousUserInputId.current = userInputRequestId;
    } else if (previousUserInputId.current) {
      previousUserInputId.current = null;
      composer.current?.focus();
    }
  }, [userInputRequestId]);

  const matches = useMemo(() => findThreadMatches(turns, findQuery), [turns, findQuery]);
  const clampedFindIndex = matches.length === 0 ? 0 : Math.min(findIndex, matches.length - 1);
  const activeMatch = matches[clampedFindIndex] ?? null;
  const matchingTurns = useMemo(() => new Set(matches.map((match) => match.turn)), [matches]);
  const visibleTurns = useMemo(
    () => (findOpen && findFilterOnly && findQuery.trim() ? turns.filter((t) => matchingTurns.has(t.turn)) : turns),
    [findFilterOnly, findOpen, findQuery, matchingTurns, turns],
  );

  useEffect(() => {
    if (!findOpen || !activeMatch) return;
    const node = turnRefs.current.get(activeMatch.turn);
    node?.scrollIntoView?.({ block: 'nearest' });
  }, [activeMatch, findOpen]);

  // CSS Custom Highlight API for Find-in-Thread (graceful no-op if unsupported)
  useEffect(() => {
    const cssApi = typeof CSS !== 'undefined' ? (CSS as unknown as { highlights?: Map<string, unknown> }) : null;
    const HighlightCtor = (globalThis as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;
    const highlights = cssApi?.highlights;
    if (!highlights || !HighlightCtor) return;

    const clearHighlights = () => {
      highlights.delete('veasel-thread-find');
      highlights.delete('veasel-thread-find-active');
    };

    const container = scroller.current;
    const needle = findQuery.trim().toLowerCase();
    if (!findOpen || !needle || !container || typeof document.createTreeWalker !== 'function') {
      clearHighlights();
      return;
    }

    try {
      const ranges: Range[] = [];
      const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node) {
        const text = node.textContent ?? '';
        const lower = text.toLowerCase();
        let offset = 0;
        while (offset <= lower.length - needle.length) {
          const idx = lower.indexOf(needle, offset);
          if (idx === -1) break;
          const range = document.createRange();
          range.setStart(node, idx);
          range.setEnd(node, idx + needle.length);
          ranges.push(range);
          offset = idx + needle.length;
          if (ranges.length >= 250) break;
        }
        if (ranges.length >= 250) break;
        node = walker.nextNode();
      }
      if (ranges.length > 0) {
        highlights.set('veasel-thread-find', new HighlightCtor(...ranges));
        const activeRange = ranges[Math.min(clampedFindIndex, ranges.length - 1)];
        if (activeRange) {
          highlights.set('veasel-thread-find-active', new HighlightCtor(activeRange));
        }
      } else {
        clearHighlights();
      }
    } catch {
      clearHighlights();
    }
    return clearHighlights;
  }, [clampedFindIndex, findOpen, findQuery, turns]);

  const blockedDependents = useMemo(() => {
    if (!queryClient || (!approval && !userInput)) return [];
    const items: string[] = [];
    const teamworkSnap = queryClient.getQueryData<TeamworkRunSnapshot | null>(['teamwork', thread.id]);
    for (const task of teamworkSnap?.tasks ?? []) {
      if (task.status === 'blocked' || task.status === 'pending') {
        items.push(task.title || task.id);
      }
    }
    const subagents = queryClient.getQueryData<FocusSubagentRun[]>(['focus', 'subagents', thread.id]);
    for (const sub of subagents ?? []) {
      if (sub.status === 'queued' || sub.status === 'running') {
        items.push(`@${sub.agent_id || sub.requested_title || sub.id}`);
      }
    }
    return items.slice(0, 4);
  }, [approval, queryClient, thread.id, userInput]);

  const run = useCallback(
    async (action: Promise<{ ok: true } | { ok: false; error: string }> | undefined) => {
      const result = await action;
      if (result && !result.ok) onError(result.error);
      return result?.ok === true;
    },
    [onError],
  );

  const updateDraft = useCallback(
    (next: string, nextCursor?: number) => {
      setDraft(next);
      if (nextCursor !== undefined) setCursorPos(nextCursor);
      setDismissedTriggerKey(null);
      focusStore.setDraft(thread.id, next);
    },
    [focusStore, thread.id],
  );

  const rawTriggerMatch: ComposerTriggerMatch | null = useMemo(
    () => (approval || userInput ? null : detectComposerTrigger(draft, cursorPos)),
    [approval, cursorPos, draft, userInput],
  );
  const triggerKey = rawTriggerMatch
    ? `${rawTriggerMatch.trigger}:${rawTriggerMatch.startIndex}:${rawTriggerMatch.query}`
    : null;
  const activeTriggerMatch = triggerKey && dismissedTriggerKey !== triggerKey ? rawTriggerMatch : null;

  const allSuggestions = useMemo<ComposerSuggestionItem[]>(() => {
    const items: ComposerSuggestionItem[] = [...SLASH_COMMAND_SUGGESTIONS];
    for (const file of workspaceFiles) {
      items.push({
        id: `file:${file}`,
        trigger: '@',
        category: 'file',
        label: file,
        insertText: `@${file}`,
        detail: 'Workspace file',
      });
    }
    for (const proj of projects) {
      if (proj.isWorkspaceFallback) continue;
      items.push({
        id: `project:${proj.id ?? proj.name}`,
        trigger: '@',
        category: 'project',
        label: proj.name,
        insertText: `@${proj.name}`,
        detail: proj.target,
      });
    }
    for (const person of people) {
      items.push({
        id: `agent:${person.id}`,
        trigger: '@',
        category: 'agent',
        label: person.name,
        insertText: `@${person.name}`,
        detail: person.role || 'Collaborator',
      });
    }
    for (const other of threads) {
      if (other.id === thread.id) continue;
      items.push({
        id: `thread:${other.id}`,
        trigger: '@',
        category: 'thread',
        label: threadTitle(other),
        insertText: `@${threadTitle(other)}`,
        detail: other.projectName ?? 'Focus thread',
      });
    }
    for (const skill of skillsList) {
      items.push({
        id: `skill:${skill.key}`,
        trigger: '$',
        category: 'skill',
        label: skill.name,
        insertText: `$${skill.name}`,
        detail: skill.description,
      });
    }
    return items;
  }, [people, projects, skillsList, thread.id, threads, workspaceFiles]);

  const allTriggerMatches = useMemo(() => {
    if (!activeTriggerMatch) return [];
    return filterComposerSuggestions(
      allSuggestions,
      activeTriggerMatch.trigger,
      activeTriggerMatch.query,
      Number.MAX_SAFE_INTEGER,
    );
  }, [activeTriggerMatch, allSuggestions]);

  const triggerSuggestions = useMemo(() => allTriggerMatches.slice(0, 25), [allTriggerMatches]);

  const clampedTriggerIndex =
    triggerSuggestions.length === 0 ? 0 : Math.min(triggerIndex, triggerSuggestions.length - 1);

  const selectTriggerSuggestion = useCallback(
    (item: ComposerSuggestionItem) => {
      if (!activeTriggerMatch) return;
      const { nextText, nextCursor } = applyComposerCompletion(draft, activeTriggerMatch, item);
      updateDraft(nextText, nextCursor);
      setTriggerIndex(0);
      requestAnimationFrame(() => {
        if (composer.current) {
          composer.current.focus();
          composer.current.setSelectionRange(nextCursor, nextCursor);
        }
      });
    },
    [activeTriggerMatch, draft, updateDraft],
  );

  const handleCopyTurn = useCallback(
    (turn: TimelineTurn) => {
      const text = formatTurnCopyText(turn);
      if (!text) return;
      if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
        onError('Clipboard is unavailable in this environment.');
        return;
      }
      void navigator.clipboard.writeText(text).then(
        () => {
          setCopiedTurnNumber(turn.turn);
          if (copyTurnTimer.current) clearTimeout(copyTurnTimer.current);
          copyTurnTimer.current = setTimeout(() => setCopiedTurnNumber(null), 2_000);
        },
        () => onError('Could not copy turn text.'),
      );
    },
    [onError],
  );

  const handleForkTurn = useCallback(
    async (turn?: TimelineTurn) => {
      if (!bridge?.forkThread || isAssistantSession) return;
      const targetTurnNum = turn?.turn ?? turns.at(-1)?.turn ?? 0;
      const turnIndex = computeTurnMessagePrefixCount(timeline.events, targetTurnNum, currentTreeNode?.turn_count);
      setForkingTurnNumber(targetTurnNum);
      try {
        const res = await bridge.forkThread(thread.id, {
          turn_index: turnIndex,
          label: targetTurnNum > 0 ? `turn-${targetTurnNum}` : undefined,
        });
        if (!res.ok) {
          onError(res.error);
          return;
        }
        focusStore.apply({ kind: 'thread', thread: res.value });
        setTreeRefreshTick((n) => n + 1);
        onSelectThread?.(res.value.id);
      } finally {
        setForkingTurnNumber(null);
      }
    },
    [
      bridge,
      currentTreeNode?.turn_count,
      focusStore,
      isAssistantSession,
      onError,
      onSelectThread,
      thread.id,
      timeline.events,
      turns,
    ],
  );

  const openRewindForTurn = useCallback(
    (turn?: TimelineTurn) => {
      const targetTurn = turn ?? turns.at(-1);
      if (!targetTurn || !bridge?.rewindThread) return;
      const turnIndex = computeTurnMessagePrefixCount(timeline.events, targetTurn.turn, currentTreeNode?.turn_count);
      const checkpoint = (currentTreeNode?.checkpoints ?? []).find((cp) => cp.turn_index === turnIndex);
      setRewindError(null);
      setRestoreCheckpoint(Boolean(checkpoint));
      setRewindTarget({
        turn: targetTurn,
        turnIndex,
        hasCheckpoint: Boolean(checkpoint),
        checkpointId: checkpoint?.checkpoint_id ?? '',
      });
    },
    [bridge?.rewindThread, currentTreeNode?.checkpoints, currentTreeNode?.turn_count, timeline.events, turns],
  );

  const executeRewind = useCallback(
    async (useCheckpoint: boolean) => {
      if (!rewindTarget || !bridge?.rewindThread || rewindBusy) return;
      setRewindBusy(true);
      setRewindError(null);
      try {
        const res = await bridge.rewindThread(thread.id, {
          turn_index: rewindTarget.turnIndex,
          ...(useCheckpoint && rewindTarget.checkpointId ? { checkpoint_id: rewindTarget.checkpointId } : {}),
          restore_checkpoint: useCheckpoint,
        });
        if (!res.ok) {
          const msg = res.error;
          const missingCp = useCheckpoint && (res.status === 400 || msg.toLowerCase().includes('no shadow checkpoint'));
          setRewindError({
            message: res.status === 409 ? `Active operation conflict (409): ${msg}` : msg,
            missingCheckpoint: missingCp,
          });
          return;
        }
        const prompt = turnPromptText(rewindTarget.turn);
        if (prompt) {
          updateDraft(prompt, prompt.length);
        }
        setRewindTarget(null);
        setRewindError(null);
        focusStore.refreshThread(thread.id);
        setTreeRefreshTick((n) => n + 1);
        void queryClient?.invalidateQueries({ queryKey: ['focus', 'git', thread.id] });
        requestAnimationFrame(() => composer.current?.focus());
      } finally {
        setRewindBusy(false);
      }
    },
    [bridge, focusStore, queryClient, rewindBusy, rewindTarget, thread.id, updateDraft],
  );

  const steerNow = useCallback(
    async (overrideText?: string) => {
      const text = (overrideText ?? draft).trim();
      if (!text || !bridge?.steer || steerBusy) return;
      const threadId = thread.id;
      setSteerBusy(true);
      if (overrideText === undefined) {
        setDraft('');
        setCursorPos(0);
        focusStore.setDraft(threadId, '');
      }
      try {
        const res = await bridge.steer(threadId, text);
        if (!res.ok) {
          if (overrideText === undefined) {
            focusStore.setDraft(threadId, text);
            if (activeThreadId.current === threadId) setDraft(text);
          }
          onError(res.error);
          return;
        }
        if (activeThreadId.current !== threadId) return;
        const receipt: FocusSteeringDirective = res.value.directive ?? {
          id: `local-${Date.now()}`,
          session_id: threadId,
          author: 'operator',
          priority: 'high',
          directive: text,
          status: 'queued',
          delivery_channel: res.value.supports_mid_run_steer ? 'v_native' : 'next_turn_fallback',
          created_at: new Date().toISOString(),
        };
        setSteerReceipts((prev) => [...prev, receipt]);
        void fetchSteerQueue();
      } finally {
        if (activeThreadId.current === threadId) setSteerBusy(false);
      }
    },
    [bridge, draft, fetchSteerQueue, focusStore, onError, steerBusy, thread.id],
  );

  const promptHistory = useMemo(() => {
    const items: string[] = [];
    for (const turn of turns) {
      const prompt = turnPromptText(turn).trim();
      if (prompt) items.push(prompt);
    }
    for (const prompt of sentHistory) {
      if (prompt.trim() && items.at(-1) !== prompt.trim()) items.push(prompt.trim());
    }
    return items;
  }, [sentHistory, turns]);

  const openModal = useCallback(
    (modal: FocusModalId, initialArg?: string) => {
      if (onOpenModal) {
        onOpenModal(modal, initialArg);
      } else {
        setLocalModal({ modal, ...(initialArg !== undefined ? { initialArg } : {}) });
      }
    },
    [onOpenModal],
  );

  const navigateRoute = useCallback(
    (path: string, search?: Record<string, string>) => {
      if (onNavigate) {
        onNavigate(path, search);
        return;
      }
      if (typeof window !== 'undefined') {
        const params = new URLSearchParams(search);
        const qs = params.toString();
        window.location.hash = `#${path}${qs ? `?${qs}` : ''}`;
      }
    },
    [onNavigate],
  );

  const clearComposerAttachments = useCallback(() => {
    setSecretWarning(null);
    setStagedTextAttachments([]);
    setStagedImages((prev) => {
      for (const img of prev) {
        if (img.previewUrl.startsWith('blob:')) URL.revokeObjectURL(img.previewUrl);
      }
      return [];
    });
  }, []);

  const dispatchPayloadToAgent = useCallback(
    async (payloadText: string, rawDraftText: string) => {
      if (!bridge || waitingForTurn) return;
      const threadId = thread.id;
      const wasRunning = running;
      const userCount = timeline.events.filter((item) => item.type === 'user').length;
      const turnFinishedCount = timeline.events.filter((item) => item.type === 'turn.finished').length;
      const assistantCount = timeline.events.filter((item) => item.type === 'assistant').length;
      const activeTurnHasPersistedUser = userCount > Math.max(turnFinishedCount, assistantCount);
      const minUserIndex = userCount + (activeTurnHasPersistedUser ? 0 : 1);
      const prevTextAttachments = stagedTextAttachments;
      const prevImages = stagedImages;
      if (rawDraftText) setSentHistory((prev) => [...prev, rawDraftText]);
      setHistoryIndex(-1);
      setDraft('');
      setCursorPos(0);
      setSecretWarning(null);
      setUnknownSlash(null);
      setStagedTextAttachments([]);
      setStagedImages([]);
      focusStore.setDraft(threadId, '');
      pinned.current = true;
      const sent = await run(bridge.send(threadId, payloadText));
      if (!sent) {
        focusStore.setDraft(threadId, rawDraftText);
        if (activeThreadId.current === threadId) {
          setDraft(rawDraftText);
          if (prevTextAttachments.length > 0) setStagedTextAttachments(prevTextAttachments);
          if (prevImages.length > 0) setStagedImages(prevImages);
        } else {
          for (const img of prevImages) {
            if (img.previewUrl.startsWith('blob:')) URL.revokeObjectURL(img.previewUrl);
          }
        }
      } else {
        for (const img of prevImages) {
          if (img.previewUrl.startsWith('blob:')) URL.revokeObjectURL(img.previewUrl);
        }
        if (wasRunning && activeThreadId.current === threadId) {
          setQueuedFollowUps((prev) => {
            const maxExistingRequired = prev.reduce((max, item) => Math.max(max, item.requiredTurnFinishes), 0);
            return [
              ...prev,
              {
                id: `queued-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                text: payloadText,
                minUserIndex,
                requiredTurnFinishes: Math.max(turnFinishedCount + 2, maxExistingRequired + 1),
              },
            ];
          });
        }
      }
    },
    [bridge, focusStore, run, running, stagedImages, stagedTextAttachments, thread.id, timeline.events, waitingForTurn],
  );

  const handleSlashAction = useCallback(
    async (action: FocusSlashAction): Promise<void> => {
      setUnknownSlash(null);
      switch (action.kind) {
        case 'teamwork':
          updateDraft('', 0);
          clearComposerAttachments();
          if (onTeamworkCommand) onTeamworkCommand(action.command);
          return;
        case 'clear-draft':
          updateDraft('', 0);
          setSlashNotice(null);
          return;
        case 'open-modal':
          updateDraft('', 0);
          openModal(action.modal, action.initialArg);
          return;
        case 'navigate':
          updateDraft('', 0);
          navigateRoute(action.path, action.search);
          return;
        case 'theme':
          updateDraft('', 0);
          if (action.themeId) {
            setThemePreference(action.themeId as ThemePreference);
            setSlashNotice({ tone: 'info', text: `Switched theme to ${action.themeId}.` });
          } else {
            openThemeStudio();
          }
          return;
        case 'new-session':
          updateDraft('', 0);
          if (onNewSession) onNewSession();
          else navigateRoute('/focus');
          return;
        case 'show-sessions':
          updateDraft('', 0);
          onShowSessions?.();
          return;
        case 'open-assistant':
          updateDraft('', 0);
          openAssistantDrawer();
          return;
        case 'open-subagents':
          updateDraft('', 0);
          if (action.delegateTask && bridge?.delegateSubagent) {
            const res = await bridge.delegateSubagent(thread.id, { task: action.delegateTask });
            if (!res.ok) {
              onError(res.error);
            } else {
              setSlashNotice({ tone: 'info', text: `Delegated subagent (${res.value.agent_id}).` });
              void queryClient?.invalidateQueries({ queryKey: ['focus', 'subagents', thread.id] });
            }
          }
          onOpenSubagents?.(action.delegateTask);
          return;
        case 'open-approvals-or-changes':
          updateDraft('', 0);
          if (approval || userInput) {
            document
              .querySelector('[aria-label="Approval needed"], [aria-label*="asks a question"]')
              ?.scrollIntoView?.({
                block: 'nearest',
              });
          } else {
            onOpenChanges?.(action.focusPending);
          }
          return;
        case 'fork':
          updateDraft('', 0);
          await handleForkTurn(turns.at(-1));
          return;
        case 'rewind':
          updateDraft('', 0);
          openRewindForTurn(turns.at(-1));
          return;
        case 'steer':
          if (!action.directive) {
            setSlashNotice({ tone: 'error', text: 'Usage: /steer <directive>' });
            return;
          }
          if (!canSteerBridge) {
            onError('Steering is unavailable in this session.');
            return;
          }
          updateDraft('', 0);
          await steerNow(action.directive);
          return;
        case 'compact': {
          updateDraft('', 0);
          if (!bridge?.compactThread) {
            onError('Session compaction is unavailable on this bridge.');
            return;
          }
          const res = await bridge.compactThread(thread.id, action.reason);
          if (!res.ok) {
            onError(res.error);
            return;
          }
          focusStore.refreshThread(thread.id);
          setSlashNotice({
            tone: 'info',
            text: `Compacted ${res.value.summarized_messages} messages, kept ${res.value.kept_messages}.`,
          });
          return;
        }
        case 'export':
          updateDraft('', 0);
          if (action.format) {
            const { filename } = triggerSessionExportDownload(thread, timeline.events, action.format);
            setSlashNotice({ tone: 'info', text: `Exported ${filename}.` });
          } else {
            openModal('export');
          }
          return;
        case 'rename': {
          if (!action.title.trim()) {
            updateDraft('', 0);
            if (onRequestRename) onRequestRename();
            else setSlashNotice({ tone: 'error', text: 'Usage: /rename <title>' });
            return;
          }
          updateDraft('', 0);
          const res = bridge?.renameThread
            ? await bridge.renameThread(thread.id, action.title.trim())
            : await bridge?.updateThread(thread.id, { title: action.title.trim() });
          if (res && !res.ok) {
            onError(res.error);
            return;
          }
          if (res?.ok) {
            focusStore.apply({ kind: 'thread', thread: res.value });
            setSlashNotice({ tone: 'info', text: `Renamed session to "${res.value.title}".` });
          }
          return;
        }
        case 'checkpoint-create': {
          updateDraft('', 0);
          if (!bridge?.createCheckpoint) {
            onError('Shadow checkpoints are unavailable on this bridge.');
            return;
          }
          const res = await bridge.createCheckpoint(thread.id, action.label);
          if (!res.ok) {
            onError(res.error);
            return;
          }
          void queryClient?.invalidateQueries({ queryKey: ['focus', 'insights', 'checkpoints', thread.id] });
          setSlashNotice({ tone: 'info', text: `Created shadow checkpoint ${res.value.id.slice(0, 12)}.` });
          return;
        }
        case 'review':
          updateDraft('', 0);
          if (onRunReview) onRunReview(action.scope, action.target);
          else onOpenChanges?.();
          return;
        case 'history-older': {
          updateDraft('', 0);
          if (!bridge?.readOlderMessages) {
            setSlashNotice({ tone: 'info', text: 'All available session messages are already loaded.' });
            return;
          }
          const res = await bridge.readOlderMessages(thread.id);
          if (!res.ok) {
            onError(res.error);
            return;
          }
          if (res.value.events.length === 0) {
            setSlashNotice({ tone: 'info', text: 'No earlier messages found.' });
            return;
          }
          focusStore.prependTimelineEvents(thread.id, res.value.events);
          setSlashNotice({ tone: 'info', text: `Loaded ${res.value.events.length} earlier message events.` });
          return;
        }
        case 'skill-action': {
          updateDraft('', 0);
          if (action.verb === 'run') {
            const res = await bridge?.invokeSessionSkill?.(thread.id, action.pluginName, action.skillName);
            if (res && !res.ok) {
              onError(res.error);
              return;
            }
            setSlashNotice({
              tone: 'info',
              text: `Queued one-shot skill ${action.pluginName}/${action.skillName}.`,
            });
          } else {
            const enabled = action.verb === 'on';
            const res = await bridge?.setSessionSkill?.(thread.id, action.pluginName, action.skillName, enabled);
            if (res && !res.ok) {
              onError(res.error);
              return;
            }
            setSlashNotice({
              tone: 'info',
              text: `${enabled ? 'Enabled' : 'Disabled'} skill ${action.pluginName}/${action.skillName}.`,
            });
          }
          return;
        }
        case 'mcp-trust-action': {
          updateDraft('', 0);
          const res = await bridge?.setSessionMcpTrust?.(
            thread.id,
            action.pluginName,
            action.serverName,
            action.trusted,
          );
          if (res && !res.ok) {
            onError(res.error);
            return;
          }
          setSlashNotice({
            tone: 'info',
            text: `${action.trusted ? 'Trusted' : 'Untrusted'} MCP server ${action.pluginName}/${action.serverName}.`,
          });
          return;
        }
        case 'unknown':
          setUnknownSlash({ command: action.command, rawText: action.rawText });
          return;
      }
    },
    [
      approval,
      bridge,
      canSteerBridge,
      clearComposerAttachments,
      focusStore,
      handleForkTurn,
      navigateRoute,
      onError,
      onNewSession,
      onOpenChanges,
      onOpenSubagents,
      onRequestRename,
      onRunReview,
      onShowSessions,
      onTeamworkCommand,
      openModal,
      openRewindForTurn,
      queryClient,
      steerNow,
      thread,
      timeline.events,
      turns,
      updateDraft,
      userInput,
    ],
  );

  const send = async () => {
    const text = draft.trim();
    const attachmentBlocks =
      stagedTextAttachments.length > 0
        ? `\n\n${stagedTextAttachments
            .map((att) => `[Attached text: ${att.name} (${att.sizeLabel})]\n\`\`\`\n${att.text}\n\`\`\``)
            .join('\n\n')}`
        : '';
    const imageNotes =
      stagedImages.length > 0
        ? `\n\n${stagedImages.map((img) => `[Attached screenshot: ${img.name} (${img.sizeLabel})]`).join('\n')}`
        : '';
    const payloadText = `${text}${attachmentBlocks}${imageNotes}`.trim();
    if (!payloadText) return;

    if (text.startsWith('/') && stagedTextAttachments.length === 0 && stagedImages.length === 0) {
      const action = dispatchFocusSlashCommand(text);
      if (action) {
        await handleSlashAction(action);
        return;
      }
    }

    await dispatchPayloadToAgent(payloadText, text);
  };

  const stop = () => void run(bridge?.interrupt(thread.id));

  const stashCurrentDraft = () => {
    if (!draft.trim()) return;
    const result = stashPrompt(draft);
    if (result.full) {
      onError('Prompt stash is full for this session. Discard or restore an item first.');
      return;
    }
    if (!result.written) {
      onError('Could not save prompt to stash.');
      return;
    }
    updateDraft('');
    composer.current?.focus();
  };

  const restoreStashedPrompt = (entryId: string) => {
    const existingDraft = draft.trim();
    const { entry } = takeStash(entryId);
    if (!entry) return;
    if (existingDraft) {
      stashPrompt(draft);
    }
    updateDraft(entry.prompt);
    setStashOpen(false);
    composer.current?.focus();
  };

  const dropHandlers = useMemo(
    () =>
      makeWorkspaceFileDropHandlers({
        setDragActive,
        addFiles: (files) => {
          const current = focusStore.getDraft(thread.id);
          const { nextDraft } = appendDroppedFilesToDraft(current, files, thread.cwd);
          updateDraft(nextDraft);
          composer.current?.focus();
        },
      }),
    [focusStore, thread.cwd, thread.id, updateDraft],
  );

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (activeTriggerMatch && triggerSuggestions.length > 0) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setTriggerIndex((idx) => (idx + 1) % triggerSuggestions.length);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setTriggerIndex((idx) => (idx - 1 + triggerSuggestions.length) % triggerSuggestions.length);
        return;
      }
      if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey && !event.nativeEvent.isComposing) {
        event.preventDefault();
        const item = triggerSuggestions[clampedTriggerIndex];
        if (item) selectTriggerSuggestion(item);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        if (triggerKey) setDismissedTriggerKey(triggerKey);
        return;
      }
    } else if (activeTriggerMatch && event.key === 'Escape') {
      event.preventDefault();
      if (triggerKey) setDismissedTriggerKey(triggerKey);
      return;
    }

    if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.key === 'ArrowUp') {
      const lastQueued =
        combinedSteerReceipts.filter((item) => item.status === 'queued').at(-1) ?? combinedSteerReceipts.at(-1);
      if (lastQueued && !draft.trim()) {
        event.preventDefault();
        updateDraft(`/steer ${lastQueued.directive}`, `/steer ${lastQueued.directive}`.length);
        return;
      }
    }

    if (!event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && promptHistory.length > 0) {
      const selStart = event.currentTarget.selectionStart ?? 0;
      const selEnd = event.currentTarget.selectionEnd ?? selStart;
      if (event.key === 'ArrowUp' && (draft === '' || (historyIndex >= 0 && selStart === 0 && selEnd === 0))) {
        event.preventDefault();
        const nextIndex = historyIndex < 0 ? promptHistory.length - 1 : Math.max(0, historyIndex - 1);
        const entry = promptHistory[nextIndex] ?? '';
        setHistoryIndex(nextIndex);
        updateDraft(entry, entry.length);
        return;
      }
      if (event.key === 'ArrowDown' && historyIndex >= 0) {
        event.preventDefault();
        const nextIndex = historyIndex + 1;
        if (nextIndex >= promptHistory.length) {
          setHistoryIndex(-1);
          updateDraft('', 0);
        } else {
          const entry = promptHistory[nextIndex] ?? '';
          setHistoryIndex(nextIndex);
          updateDraft(entry, entry.length);
        }
        return;
      }
    }

    if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'v') {
      if (stagedTextAttachments.length > 0) {
        event.preventDefault();
        const last = stagedTextAttachments[stagedTextAttachments.length - 1];
        if (last) {
          setStagedTextAttachments((prev) => prev.slice(0, -1));
          const next = appendPromptText(draft, last.text);
          updateDraft(next, next.length);
        }
        return;
      }
      pasteInlineNextRef.current = true;
    }

    if (event.key === '?' && !event.ctrlKey && !event.metaKey && !event.altKey && draft === '') {
      event.preventDefault();
      openModal('help');
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'e') {
      event.preventDefault();
      openModal('export');
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'r') {
      event.preventDefault();
      if (approval || userInput) {
        document.querySelector('[aria-label="Approval needed"], [aria-label*="asks a question"]')?.scrollIntoView?.({
          block: 'nearest',
        });
      } else {
        onOpenChanges?.();
      }
      return;
    }
    if (
      event.key === 'Enter' &&
      (event.ctrlKey || event.metaKey) &&
      isMidRunRunning &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      if (canSteerBridge) {
        void steerNow();
      }
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    }
    if (event.key === 'Escape' && running) {
      event.preventDefault();
      stop();
    }
    // The conversation scrolls from the keyboard without leaving the message box.
    if (event.key === 'PageUp' || event.key === 'PageDown') {
      const element = scroller.current;
      if (!element) return;
      event.preventDefault();
      element.scrollBy({ top: (event.key === 'PageUp' ? -0.85 : 0.85) * element.clientHeight });
    }
  };

  const handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const pastedText = event.clipboardData?.getData('text/plain') ?? '';
    if (pastedText) {
      const match = detectPastedSecret(pastedText);
      if (match) {
        setSecretWarning(match);
      }
      const byteSize = utf8ByteLength(pastedText);
      const forceInline = pasteInlineNextRef.current;
      pasteInlineNextRef.current = false;
      if (!forceInline && byteSize >= LARGE_PASTE_BYTES) {
        event.preventDefault();
        const kb = Math.round(byteSize / 1024);
        setStagedTextAttachments((prev) => [
          ...prev,
          {
            id: `txt-${Date.now()}-${prev.length + 1}`,
            name: `pasted-text-${prev.length + 1}.txt`,
            sizeBytes: byteSize,
            sizeLabel: `${kb} KiB`,
            text: pastedText,
          },
        ]);
        return;
      }
    }
    const items = event.clipboardData?.items ? Array.from(event.clipboardData.items) : [];
    const imageItems = items.filter((item) => item.type.startsWith('image/'));
    if (imageItems.length > 0) {
      event.preventDefault();
      const added: StagedClipboardImage[] = [];
      for (const item of imageItems) {
        const file = item.getAsFile();
        if (!file) continue;
        const sizeKb = Math.max(1, Math.round(file.size / 1024));
        const previewUrl = typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : '';
        added.push({
          id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: file.name || `screenshot-${added.length + 1}.png`,
          sizeLabel: `${sizeKb} KB`,
          previewUrl,
        });
      }
      if (added.length > 0) {
        setStagedImages((prev) => [...prev, ...added]);
      }
    }
  };

  const handleCiteSelection = useCallback(
    (quote: string, turnNumber: number) => {
      const formatted = quote
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n');
      const block = `${formatted}\n> (Turn ${turnNumber})\n\n`;
      const next = appendPromptText(draft, block);
      updateDraft(next, next.length);
      composer.current?.focus();
    },
    [draft, updateDraft],
  );

  const handleAskSideChatSelection = useCallback(
    (quote: string, turnNumber: number) => {
      const next = appendPromptText(draft, `> ${quote} (Turn ${turnNumber})\n\n`);
      updateDraft(next, next.length);
      onOpenSubagents?.();
      composer.current?.focus();
    },
    [draft, onOpenSubagents, updateDraft],
  );

  const scrollToTurn = useCallback((turnNumber: number) => {
    const node = turnRefs.current.get(turnNumber);
    node?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    setActiveMinimapTurn(turnNumber);
  }, []);

  const mode = MODE_OPTIONS.find((option) => option.id === thread.permissionMode);
  const parsedTeamworkDraft = useMemo(() => parseTeamworkCommand(draft), [draft]);
  const showTeamworkHint = draft.trimStart().startsWith('/teamwork');
  const isSpecialSlash = useMemo(() => {
    const t = draft.trim();
    if (!t.startsWith('/')) return false;
    const action = dispatchFocusSlashCommand(t);
    if (!action) return false;
    if (action.kind === 'steer') return Boolean(action.directive && canSteerBridge);
    return true;
  }, [canSteerBridge, draft]);
  const sendDisabled =
    (!draft.trim() && stagedImages.length === 0) ||
    Boolean(approval || userInput) ||
    (waitingForTurn && !(parsedTeamworkDraft && onTeamworkCommand) && !isSpecialSlash);
  const models = (provider?.models ?? []).filter((m) => m.id !== 'default');
  const canSwitchPrefs = typeof bridge?.updateThread === 'function' && !running;

  return (
    <div className={styles.conversation}>
      <ThreadFindBar
        open={findOpen}
        query={findQuery}
        matchCount={matches.length}
        activeIndex={clampedFindIndex}
        focusRequestId={findFocusRequestId}
        filterOnly={findFilterOnly}
        onQueryChange={(next) => {
          setFindQuery(next);
          setFindIndex(0);
        }}
        onToggleFilter={() => setFindFilterOnly((current) => !current)}
        onNext={() => setFindIndex((index) => stepThreadFindIndex(index, matches.length, 1))}
        onPrevious={() => setFindIndex((index) => stepThreadFindIndex(index, matches.length, -1))}
        onClose={closeFind}
      />

      <div className={styles.timelineStage}>
        <div
          ref={scroller}
          className={styles.timeline}
          role="log"
          aria-label="Conversation"
          aria-live="polite"
          aria-relevant="additions"
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable conversation log must be keyboard-reachable
          tabIndex={0}
          onScroll={(event) => {
            const element = event.currentTarget;
            pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 48;
            const maxScroll = Math.max(1, element.scrollHeight - element.clientHeight);
            setViewportRatio(element.scrollTop / maxScroll);
          }}
        >
          <div className={styles.timelineInner}>
            {!timeline.loaded ? (
              <div className={styles.timelineSkeleton} aria-hidden="true">
                <Skeleton variant="line" lines={3} />
                <Skeleton variant="card" height={64} />
              </div>
            ) : null}
            {timeline.loaded && turns.length === 0 && !teamworkSnapshot ? (
              <p className={styles.quiet}>
                Nothing here yet. Say what you want done in {thread.projectName ?? 'this folder'}.
              </p>
            ) : null}
            {findOpen && findFilterOnly && findQuery.trim() && visibleTurns.length === 0 ? (
              <p className={styles.quiet} role="status">
                No turns match “{findQuery.trim()}”.
              </p>
            ) : null}
            {visibleTurns.map((turn) => (
              <Turn
                key={turn.turn}
                turn={turn}
                providerLabel={providerLabel}
                hasActiveApproval={Boolean(approval)}
                isMatch={findOpen && Boolean(findQuery.trim()) && matchingTurns.has(turn.turn)}
                isActiveMatch={findOpen && activeMatch?.turn === turn.turn}
                canFork={canForkBridge}
                canRewind={canRewindBridge && !running}
                copiedTurn={copiedTurnNumber === turn.turn}
                forkingTurn={forkingTurnNumber === turn.turn}
                onCopyTurn={handleCopyTurn}
                onForkTurn={(t) => void handleForkTurn(t)}
                onRewindTurn={openRewindForTurn}
                registerRef={registerTurnRef}
              />
            ))}
            {teamworkSnapshot?.run.summary ? (
              <section className={styles.turn} aria-label="Teamwork summary report">
                <div className={styles.assistantMessage}>
                  <Markdown source={teamworkSnapshot.run.summary} />
                </div>
              </section>
            ) : null}
            {queuedFollowUps.length > 0 ? (
              <div className={styles.steerReceipts} aria-label="Queued follow-ups">
                {queuedFollowUps.map((item) => (
                  <div key={item.id} className={styles.steerReceipt} data-status="queued">
                    <span className={styles.steerReceiptBadge}>Queued</span>
                    <span className={styles.steerReceiptText}>{item.text}</span>
                  </div>
                ))}
              </div>
            ) : null}
            {combinedSteerReceipts.length > 0 ? (
              <div className={styles.steerReceipts} aria-label="Steering directives">
                {combinedSteerReceipts.map((receipt) => (
                  <div key={receipt.id} className={styles.steerReceipt} data-status={receipt.status}>
                    <span className={styles.steerReceiptBadge}>
                      {receipt.status === 'injected_mid_turn'
                        ? 'Steered mid-turn'
                        : receipt.status === 'delivered_next_turn'
                          ? 'Delivered'
                          : 'Steer queued'}
                    </span>
                    <span className={styles.steerReceiptText}>{receipt.directive}</span>
                  </div>
                ))}
              </div>
            ) : null}
            {thread.status === 'running' && !approval ? (
              <p className={styles.working} role="status">
                <span className={styles.spinner} aria-hidden="true" />
                {providerLabel} is working
              </p>
            ) : null}
          </div>
          <AssistantSelectionToolbar
            containerRef={scroller}
            onCite={handleCiteSelection}
            onAskSideChat={handleAskSideChatSelection}
          />
        </div>
        <TimelineMinimap
          turns={visibleTurns}
          activeTurn={activeMinimapTurn ?? visibleTurns.at(-1)?.turn ?? null}
          viewportRatio={viewportRatio}
          onSelectTurn={scrollToTurn}
        />
      </div>

      {approval ? (
        <ApprovalBar
          item={approval}
          providerLabel={providerLabel}
          blockedDependents={blockedDependents}
          onDecide={(decision) =>
            void run(bridge?.respondApproval(thread.id, approval.approval?.requestId ?? '', decision)).then(() => {
              refreshApprovalRules();
            })
          }
        />
      ) : null}
      {approvalRules.length > 0 ? (
        <div className={styles.approvalRulesBar} aria-label="Scoped approval rules">
          <button
            type="button"
            className={styles.composerFooterPill}
            aria-expanded={rulesOpen}
            onClick={() => setRulesOpen((open) => !open)}
          >
            Approval rules ({approvalRules.length})
          </button>
          {rulesOpen ? (
            <ul className={styles.approvalRulesList}>
              {approvalRules.map((rule) => (
                <li key={rule.id} className={styles.approvalRuleItem}>
                  <span>
                    {rule.tool_name || rule.tool} ({rule.scope_kind || rule.scope})
                  </span>
                  {typeof bridge?.revokeApprovalRule === 'function' ? (
                    <button
                      type="button"
                      className={styles.branchMiniAction}
                      onClick={() => {
                        void bridge.revokeApprovalRule?.(thread.id, rule.id).then((res) => {
                          if (res.ok) refreshApprovalRules();
                        });
                      }}
                    >
                      Revoke
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {userInput ? (
        <UserInputBar
          key={userInput.requestId}
          request={userInput}
          providerLabel={providerLabel}
          blockedDependents={blockedDependents}
          onSubmit={(answers) => run(bridge?.respondUserInput(thread.id, userInput.requestId, answers))}
        />
      ) : null}

      <form
        className={styles.composer}
        data-drag-active={dragActive || undefined}
        onDragEnter={(event: DragEvent<HTMLFormElement>) => dropHandlers.onDragEnter(event as never)}
        onDragOver={(event: DragEvent<HTMLFormElement>) => dropHandlers.onDragOver(event as never)}
        onDragLeave={(event: DragEvent<HTMLFormElement>) => dropHandlers.onDragLeave(event as never)}
        onDrop={(event: DragEvent<HTMLFormElement>) => dropHandlers.onDrop(event as never)}
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <WorkspaceFileDropOverlay active={dragActive} />
        <ComposerTriggerMenu
          open={Boolean(activeTriggerMatch)}
          trigger={activeTriggerMatch?.trigger ?? null}
          query={activeTriggerMatch?.query ?? ''}
          items={triggerSuggestions}
          totalCount={allTriggerMatches.length}
          activeIndex={clampedTriggerIndex}
          onHover={setTriggerIndex}
          onSelect={selectTriggerSuggestion}
        />
        {showTeamworkHint ? (
          <div className={styles.teamworkHint} role="status">
            <span className={styles.teamworkHintPill}>/teamwork</span>
            <span>Scoping interview &amp; multi-agent team · flags: --skip-interview, status, cancel</span>
          </div>
        ) : null}
        {slashNotice ? (
          <p className={slashNotice.tone === 'error' ? parityStyles.noticeErr : parityStyles.noticeOk} role="status">
            {slashNotice.text}
          </p>
        ) : null}
        {unknownSlash ? (
          <div className={parityStyles.unknownSlashBar} role="alert" aria-label="Unknown slash command">
            <span>
              Unknown command <code>{unknownSlash.command}</code>. Run <code>/help</code> to see available slash
              commands, or send it as a plain message.
            </span>
            <div className={parityStyles.unknownSlashActions}>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setUnknownSlash(null);
                  openModal('help');
                }}
              >
                Show /help
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={waitingForTurn}
                onClick={() => {
                  const textToSend = unknownSlash.rawText;
                  setUnknownSlash(null);
                  void dispatchPayloadToAgent(textToSend, textToSend);
                }}
              >
                Send as message
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setUnknownSlash(null)}>
                Dismiss
              </Button>
            </div>
          </div>
        ) : null}
        {stashOpen && stashEntries.length > 0 ? (
          <div className={styles.stashDrawer} role="region" aria-label="Stashed prompts">
            <div className={styles.stashDrawerHeader}>
              <span>Stashed prompts ({stashEntries.length})</span>
              <button type="button" className={styles.linkButton} onClick={() => setStashOpen(false)}>
                Hide
              </button>
            </div>
            {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable stash list must be keyboard-reachable */}
            <ul className={styles.stashList} tabIndex={0}>
              {stashEntries.map((entry) => (
                <li key={entry.id} className={styles.stashItem}>
                  <span className={styles.stashPreview} title={entry.prompt}>
                    {entry.prompt.replace(/\s+/g, ' ').trim()}
                  </span>
                  <span className={styles.stashAge}>{relativeTime(entry.createdAt)}</span>
                  <div className={styles.stashItemActions}>
                    <Button variant="secondary" size="sm" onClick={() => restoreStashedPrompt(entry.id)}>
                      Restore
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Discard stashed prompt ${entry.prompt.slice(0, 24)}`}
                      onClick={() => removeStash(entry.id)}
                    >
                      Discard
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {secretWarning ? (
          <div className={styles.secretWarningChip} role="status" aria-label="Pasted secret detected">
            <span>
              Possible {secretWarning.kind} detected ({secretWarning.preview})
            </span>
            <div className={styles.secretWarningActions}>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  const redacted = redactSecretsInText(draft);
                  updateDraft(redacted, redacted.length);
                  setSecretWarning(null);
                  composer.current?.focus();
                }}
              >
                Redact secret
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setSecretWarning(null)}>
                Keep
              </Button>
            </div>
          </div>
        ) : null}
        {stagedTextAttachments.length > 0 ? (
          <div className={styles.stagedImagesRow} aria-label="Large paste attachments">
            {stagedTextAttachments.map((att) => (
              <div key={att.id} className={styles.stagedImageChip}>
                <span>
                  {att.name} ({att.sizeLabel})
                </span>
                <button
                  type="button"
                  className={styles.branchMiniAction}
                  onClick={() => {
                    setStagedTextAttachments((prev) => prev.filter((item) => item.id !== att.id));
                    const next = appendPromptText(draft, att.text);
                    updateDraft(next, next.length);
                    composer.current?.focus();
                  }}
                >
                  Paste inline (Ctrl+Shift+V)
                </button>
                <button
                  type="button"
                  className={styles.stagedImageRemove}
                  aria-label={`Remove ${att.name}`}
                  onClick={() => setStagedTextAttachments((prev) => prev.filter((item) => item.id !== att.id))}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        ) : null}
        {stagedImages.length > 0 ? (
          <div className={styles.stagedImagesRow} aria-label="Staged clipboard images">
            {stagedImages.map((img) => (
              <div key={img.id} className={styles.stagedImageChip}>
                {img.previewUrl ? (
                  <img src={img.previewUrl} alt={img.name} className={styles.stagedImageThumb} />
                ) : null}
                <span>
                  {img.name} ({img.sizeLabel})
                </span>
                <button
                  type="button"
                  className={styles.stagedImageRemove}
                  aria-label={`Remove ${img.name}`}
                  onClick={() => {
                    if (img.previewUrl.startsWith('blob:')) URL.revokeObjectURL(img.previewUrl);
                    setStagedImages((prev) => prev.filter((item) => item.id !== img.id));
                  }}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        ) : null}
        <label className={styles.srOnly} htmlFor="focus-composer">
          Message
        </label>
        <textarea
          id="focus-composer"
          ref={composer}
          className={styles.composerInput}
          value={draft}
          rows={Math.min(8, Math.max(2, draft.split('\n').length))}
          placeholder={
            approval
              ? 'Answer the request above to continue'
              : isMidRunRunning && canSteerBridge
                ? 'Queue a follow-up (Enter), steer mid-run (Ctrl+Enter), or type @ / $ for mentions & commands'
                : isMidRunRunning
                  ? 'Queue a follow-up (Enter), or type @ / $ for mentions & commands'
                  : waitingForTurn
                    ? 'Draft your next message. Send it when the agent finishes, or stop the current turn'
                    : running
                      ? 'Add a note for the agent. It is delivered when the current step ends'
                      : 'Describe the next change - type @ for files, / for commands, $ for skills'
          }
          disabled={Boolean(approval || userInput)}
          onChange={(event) =>
            updateDraft(event.target.value, event.target.selectionStart ?? event.target.value.length)
          }
          onPaste={handlePaste}
          onSelect={(event) => setCursorPos(event.currentTarget.selectionStart ?? draft.length)}
          onKeyDown={onKeyDown}
        />
        <div className={styles.composerBar}>
          <div className={styles.composerMeta} title={mode?.hint}>
            <span data-status={thread.status}>{STATUS_LABEL[thread.status]}</span>
            {canSwitchPrefs ? (
              <label className={styles.composerInlineSelect}>
                <span className={styles.srOnly}>Composer permission mode</span>
                <select
                  aria-label="Composer permission mode"
                  value={thread.permissionMode}
                  onChange={(event) => permissionGuard.choose(event.target.value as FocusPermissionMode)}
                >
                  {MODE_OPTIONS.map((option) => (
                    <option
                      key={option.id}
                      value={option.id}
                      disabled={provider?.capabilities?.permissionModes?.includes(option.id) === false}
                    >
                      {SHORT_MODE_LABEL[option.id]}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <span>{mode?.label}</span>
            )}
            {canSwitchPrefs && providers.length > 0 ? (
              <label className={styles.composerInlineSelect}>
                <span className={styles.srOnly}>Composer provider</span>
                <select
                  aria-label="Composer provider"
                  value={thread.provider === 'unknown' ? '' : thread.provider}
                  onChange={(event) => {
                    const nextProvider = event.target.value;
                    if (!nextProvider) return;
                    void bridge?.updateThread(thread.id, { provider: nextProvider, model: null }).then((res) => {
                      if (!res.ok) {
                        onError(res.error);
                      } else {
                        const lbl = providers.find((p) => p.id === nextProvider)?.label ?? nextProvider;
                        setHandoffProviderNotice(`Handoff: ${lbl}`);
                      }
                    });
                  }}
                >
                  {thread.provider === 'unknown' ? <option value="">Provider</option> : null}
                  {providers.map((p) => (
                    <option key={p.id} value={p.id} disabled={p.installed === false || p.auth === 'signed-out'}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {handoffProviderNotice ? (
              <span className={styles.handoffBadge} role="status">
                {handoffProviderNotice}
              </span>
            ) : null}
            {canSwitchPrefs && models.length > 0 ? (
              <label className={styles.composerInlineSelect}>
                <span className={styles.srOnly}>Composer model</span>
                <select
                  aria-label="Composer model"
                  value={thread.model ?? ''}
                  onChange={(event) => {
                    void bridge?.updateThread(thread.id, { model: event.target.value || null }).then((res) => {
                      if (!res.ok) onError(res.error);
                    });
                  }}
                >
                  <option value="">Default model</option>
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : thread.resolvedModel ? (
              <span>{thread.resolvedModel}</span>
            ) : null}
            <button
              type="button"
              className={styles.composerFooterPill}
              onClick={() => setChatWidth(nextChatWidth(appearance.chatWidth))}
              title="Cycle reading width (Alt+Shift+W)"
            >
              Width:{' '}
              {appearance.chatWidth === 'standard' ? 'Standard' : appearance.chatWidth === 'wide' ? 'Wide' : 'Full'}
            </button>
            <button
              type="button"
              className={styles.composerFooterPill}
              data-active={appearance.diffColorScheme === 'blue-orange' || undefined}
              onClick={() =>
                setDiffColorScheme(appearance.diffColorScheme === 'blue-orange' ? 'default' : 'blue-orange')
              }
              title="Toggle colorblind-safe blue/orange diff palette"
            >
              Diff: {appearance.diffColorScheme === 'blue-orange' ? 'Blue-Orange' : 'Default'}
            </button>
          </div>
          <div className={styles.composerActions}>
            {stashEntries.length > 0 ? (
              <Button
                variant="ghost"
                size="sm"
                aria-expanded={stashOpen}
                onClick={() => setStashOpen((open) => !open)}
                title="View stashed prompts for this session"
              >
                Stashed ({stashEntries.length})
              </Button>
            ) : null}
            {draft.trim() && !approval && !userInput ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={stashCurrentDraft}
                title="Stash current draft and clear composer"
              >
                Stash
              </Button>
            ) : null}
            {isMidRunRunning && canSteerBridge ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={!draft.trim() || steerBusy}
                busy={steerBusy}
                busyLabel="Steering…"
                onClick={() => void steerNow()}
                title="Send steering directive mid-run (Ctrl+Enter)"
              >
                Steer now
              </Button>
            ) : null}
            {running ? (
              <Button variant="secondary" onClick={stop} title="Stop the agent (Esc)">
                <PixelIcon name="stop" size={12} />
                Stop
              </Button>
            ) : null}
            <Button
              type="submit"
              variant="primary"
              disabled={sendDisabled}
              title={isMidRunRunning && canSendWhileRunning ? 'Queue follow-up (Enter)' : 'Send (Enter)'}
            >
              <PixelIcon name="send" size={12} />
              {isMidRunRunning && canSendWhileRunning ? 'Queue' : 'Send'}
            </Button>
          </div>
        </div>
      </form>
      <Dialog
        open={Boolean(rewindTarget)}
        onClose={() => {
          if (!rewindBusy) {
            setRewindTarget(null);
            setRewindError(null);
          }
        }}
        title={rewindTarget ? `Rewind to Turn ${rewindTarget.turn.turn}?` : 'Rewind session'}
        description={
          rewindTarget
            ? `Truncates conversation history after turn ${rewindTarget.turn.turn} (message prefix ${rewindTarget.turnIndex}) and restores that prompt into the composer.`
            : undefined
        }
        closeDisabled={rewindBusy}
        footer={
          <>
            <Button
              variant="ghost"
              disabled={rewindBusy}
              onClick={() => {
                setRewindTarget(null);
                setRewindError(null);
              }}
            >
              Cancel
            </Button>
            {rewindError?.missingCheckpoint ? (
              <Button
                variant="secondary"
                disabled={rewindBusy}
                busy={rewindBusy}
                busyLabel="Rewinding…"
                onClick={() => void executeRewind(false)}
              >
                Rewind conversation only
              </Button>
            ) : null}
            <Button
              variant="primary"
              disabled={rewindBusy}
              busy={rewindBusy}
              busyLabel="Rewinding…"
              onClick={() => void executeRewind(restoreCheckpoint)}
            >
              Rewind
            </Button>
          </>
        }
      >
        {rewindTarget ? (
          <div className={styles.rewindDialogBody}>
            <label className={styles.teamworkPolicyToggle}>
              <input
                type="checkbox"
                checked={restoreCheckpoint}
                onChange={(event) => setRestoreCheckpoint(event.target.checked)}
              />
              <span>Restore workspace files from shadow checkpoint</span>
            </label>
            <p className={styles.startHint}>
              {rewindTarget.hasCheckpoint
                ? `Shadow checkpoint ${rewindTarget.checkpointId.slice(0, 12)} is available for this turn.`
                : 'No shadow checkpoint recorded for this turn; uncheck to rewind conversation history only.'}
            </p>
            {rewindError ? (
              <p className={styles.proposalError} role="alert">
                {rewindError.message}
              </p>
            ) : null}
          </div>
        ) : null}
      </Dialog>
      {permissionGuard.dialog}
      {!onOpenModal && localModal ? (
        <SessionInsightsModals
          activeModal={localModal.modal}
          initialArg={localModal.initialArg}
          thread={thread}
          events={timeline.events}
          onClose={() => setLocalModal(null)}
          onSelectThread={onSelectThread}
        />
      ) : null}
    </div>
  );
}

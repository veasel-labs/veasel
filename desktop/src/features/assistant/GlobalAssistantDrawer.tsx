import { useQueryClient } from '@tanstack/react-query';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from 'react';
import { useNavigate } from 'react-router';
import {
  assistantKeys,
  invalidateAssistantDomainQueries,
  useAssistantActivity,
  useAssistantSession,
  useAssistantState,
  useResetAssistantSession,
  useSendAssistantMessage,
  useSyncAssistantManifest,
} from '../../data/assistant';
import { useBackend } from '../../data/backend';
import { useOptionalFocusStore } from '../../data/focus';
import { useUniversalProjects } from '../../data/unified';
import type { FocusThread } from '../../types/focus';
import {
  errorMessage,
  isAssistantTurnAccepted,
  type AssistantActivityEntry,
  type AssistantChatTurn,
  type UniversalProject,
  type VeaselAssistantState,
} from '../../lib/api';
import { useSessionContext } from '../../shell/useSessionContext';
import { formatWhen } from '../../lib/format';
import { Button, ConfirmAction, Kbd, Pagination, PixelIcon, usePagination } from '../../ui';
import { Skeleton } from '../../ui/primitives';
import { Markdown } from '../focus/Markdown';
import styles from './assistant.module.css';

export interface QuickActionItem {
  id: string;
  label: string;
  prompt: string;
}

export const ASSISTANT_QUICK_ACTIONS: readonly QuickActionItem[] = [
  { id: 'overview', label: 'Overview', prompt: '/overview' },
  { id: 'projects', label: 'List Projects', prompt: '/projects' },
  { id: 'sessions', label: 'Sessions', prompt: '/sessions' },
  {
    id: 'discover',
    label: 'Discover Unlinked Repos',
    prompt: 'Discover unlinked local git repositories and summarize how they map to Veasel projects.',
  },
  { id: 'sync-manifest', label: 'Sync Manifest', prompt: '/sync-manifest' },
  { id: 'config', label: 'Show Config', prompt: '/config' },
  { id: 'help', label: 'Help', prompt: '/help' },
];

export const ASSISTANT_SLASH_COMMANDS: readonly { cmd: string; description: string }[] = [
  { cmd: '/overview', description: 'Live Veasel health, counts & manifest status' },
  { cmd: '/projects', description: 'List all projects in SQLite' },
  { cmd: '/project ', description: 'Inspect one project by ID or name' },
  { cmd: '/sessions', description: 'List workspace & assistant sessions' },
  { cmd: '/config', description: 'Non-secret model, policy & studio config' },
  { cmd: '/sync-manifest', description: 'Export SQLite state to veasel.manifest.json' },
  { cmd: '/help', description: 'Show assistant commands & capabilities' },
];

export type AssistantDialogueStatus = 'idle' | 'thinking' | 'speaking' | 'error';

export interface AssistantWorkspaceMeta {
  status: AssistantDialogueStatus;
  messageCount: number;
}

interface NoticeBanner {
  tone: 'ok' | 'err';
  text: string;
}

const COMPANION_PRIMARY_SRC = './veasel-companion.png';
const COMPANION_FALLBACK_SRC = './world-art/portrait-architect.webp';

function manifestChipInfo(state: VeaselAssistantState | undefined): {
  label: string;
  tone: 'ok' | 'warn' | 'idle';
} {
  if (!state) return { label: 'Manifest: unknown', tone: 'idle' };
  if (state.manifest_in_sync) return { label: 'Manifest: synced', tone: 'ok' };
  if (state.manifest_exists) return { label: 'Manifest: out of sync', tone: 'warn' };
  return { label: 'Manifest: missing', tone: 'warn' };
}

function toolDisplayName(entry: AssistantActivityEntry): string {
  const title = entry.title || '';
  if (title.startsWith('Tool call: ')) return title.slice('Tool call: '.length);
  return title || entry.event_kind || 'tool';
}

function selectCompactExchange(messages: readonly AssistantChatTurn[]): AssistantChatTurn[] {
  if (messages.length <= 1) return [...messages];
  const last = messages[messages.length - 1]!;
  const prev = messages[messages.length - 2]!;
  if (last.role === 'assistant' && prev.role === 'user') {
    return [prev, last];
  }
  return [last];
}

function statusPillLabel(status: AssistantDialogueStatus): string {
  switch (status) {
    case 'thinking':
      return 'Thinking...';
    case 'speaking':
      return 'Replying';
    case 'error':
      return 'Error';
    case 'idle':
    default:
      return 'Ready';
  }
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  const handleCopy = async () => {
    try {
      await navigator.clipboard?.writeText(text);
      setCopied(true);
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setCopied(false);
      }, 1_500);
    } catch {
      // Ignore clipboard failure in restricted test/browser contexts.
    }
  };

  return (
    <button type="button" className={styles.copyBtn} aria-label={label} onClick={() => void handleCopy()}>
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

const EMPTY_FOCUS_THREADS: readonly FocusThread[] = [];

type MessageSegment = { kind: 'markdown'; text: string } | { kind: 'code'; lang: string; text: string };

function splitCodeBlocks(content: string): MessageSegment[] {
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  const segments: MessageSegment[] = [];
  let mdBuffer: string[] = [];
  let i = 0;

  const flushMd = () => {
    const joined = mdBuffer.join('\n').trim();
    if (joined) segments.push({ kind: 'markdown', text: joined });
    mdBuffer = [];
  };

  while (i < lines.length) {
    const line = lines[i] ?? '';
    const fence = /^\s*(```|~~~)\s*([\w+#.-]*)/.exec(line);
    if (fence) {
      flushMd();
      const marker = fence[1] ?? '```';
      const lang = fence[2] ?? '';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? '').trimStart().startsWith(marker)) {
        codeLines.push(lines[i] ?? '');
        i += 1;
      }
      i += 1;
      segments.push({ kind: 'code', lang, text: codeLines.join('\n') });
      continue;
    }
    mdBuffer.push(line);
    i += 1;
  }
  flushMd();
  return segments;
}

function AssistantMessageBody({ content }: { content: string }) {
  const segments = useMemo(() => splitCodeBlocks(content), [content]);
  if (!segments.some((seg) => seg.kind === 'code')) {
    return <Markdown source={content} />;
  }
  return (
    <>
      {segments.map((seg, idx) =>
        seg.kind === 'code' ? (
          <div key={idx} className={styles.codeBlockWrap}>
            <div className={styles.codeBlockHeader}>
              <span>{seg.lang || 'code'}</span>
              <CopyButton text={seg.text} label={`Copy ${seg.lang || 'code'} block`} />
            </div>
            <pre className={styles.codeBlockPre}>
              <code>{seg.text}</code>
            </pre>
          </div>
        ) : (
          <Markdown key={idx} source={seg.text} />
        ),
      )}
    </>
  );
}

interface DeepLinkTarget {
  key: string;
  kind: 'project' | 'session';
  id: string;
  label: string;
}

function extractDeepLinks(
  content: string,
  projects: readonly UniversalProject[],
  threadIds: ReadonlySet<string>,
): DeepLinkTarget[] {
  const out: DeepLinkTarget[] = [];
  const seen = new Set<string>();
  const lower = content.toLowerCase();

  for (const proj of projects) {
    const id = proj.id || proj.name;
    if (!id) continue;
    const idMatch =
      id.length >= 3 && new RegExp(`\\b${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(content);
    const nameMatch = proj.name.length >= 3 && lower.includes(proj.name.toLowerCase());
    if (idMatch || nameMatch) {
      const key = `project:${id}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push({ key, kind: 'project', id, label: `Open project: ${proj.name || id}` });
      }
    }
  }

  for (const match of content.matchAll(/\b(sess(?:ion)?[-_][a-zA-Z0-9_-]{3,})\b/g)) {
    const sid = match[1];
    if (!sid) continue;
    const key = `session:${sid}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push({ key, kind: 'session', id: sid, label: `Open session: ${sid}` });
    }
  }

  for (const tid of threadIds) {
    if (tid.length >= 4 && content.includes(tid)) {
      const key = `session:${tid}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push({ key, kind: 'session', id: tid, label: `Open session: ${tid}` });
      }
    }
  }

  return out.slice(0, 4);
}

export function AssistantStateChips({
  state,
  compact = false,
}: {
  state: VeaselAssistantState | undefined;
  compact?: boolean;
}) {
  if (!state) return null;
  const manifestInfo = manifestChipInfo(state);
  const providerText = state.active_model
    ? `${state.active_provider || 'none'} / ${state.active_model}`
    : state.active_provider || 'none';

  return (
    <div
      className={compact ? `${styles.stateStrip} ${styles.stateStripCompact}` : styles.stateStrip}
      aria-label="Live Veasel state"
    >
      <span className={styles.stateChip}>{state.project_count} projects</span>
      <span className={styles.stateChip}>{state.repo_count} repos</span>
      <span className={styles.stateChip}>{state.group_count} groups</span>
      <span className={styles.stateChip}>{state.session_count} sessions</span>
      <span className={styles.stateChip} data-tone={state.model_ready ? 'info' : 'warn'}>
        Provider: {providerText}
      </span>
      <span className={styles.stateChip} data-tone={manifestInfo.tone}>
        {manifestInfo.label}
      </span>
    </div>
  );
}

export function AssistantWorkspace({
  draft,
  onDraftChange,
  externalNotice,
  onClearExternalNotice,
  autoFocusInput = false,
  onAfterNavigate,
  mode = 'full',
  historyExpanded = true,
  onExpandHistory,
  onMetaChange,
  showStateStrip = true,
}: {
  draft: string;
  onDraftChange: (value: string) => void;
  externalNotice?: NoticeBanner | null;
  onClearExternalNotice?: () => void;
  autoFocusInput?: boolean;
  onAfterNavigate?: () => void;
  mode?: 'full' | 'dialog';
  historyExpanded?: boolean;
  onExpandHistory?: () => void;
  onMetaChange?: (meta: AssistantWorkspaceMeta) => void;
  showStateStrip?: boolean;
}) {
  const { client } = useBackend();
  const navigate = useNavigate();
  const { setContext, href } = useSessionContext();
  const focusStore = useOptionalFocusStore();
  const queryClient = useQueryClient();
  const sessionQuery = useAssistantSession();
  const stateQuery = useAssistantState();
  const projectsQuery = useUniversalProjects('', { enabled: typeof client?.projects === 'function' });
  const knownProjects = useMemo(() => projectsQuery.data?.projects ?? [], [projectsQuery.data]);
  const subscribeFocus = useCallback(
    (onStoreChange: () => void) => (focusStore ? focusStore.subscribe(onStoreChange) : () => {}),
    [focusStore],
  );
  const getFocusThreads = useCallback(() => (focusStore ? focusStore.getThreads() : EMPTY_FOCUS_THREADS), [focusStore]);
  const focusThreads = useSyncExternalStore(subscribeFocus, getFocusThreads, getFocusThreads);
  const knownThreadIds = useMemo(() => new Set(focusThreads.map((t) => t.id)), [focusThreads]);
  const session = sessionQuery.data?.session;
  const state = stateQuery.data?.state ?? sessionQuery.data?.state;
  const messages = useMemo(() => sessionQuery.data?.messages ?? [], [sessionQuery.data?.messages]);

  const activityQuery = useAssistantActivity(session?.id);
  const sendMessage = useSendAssistantMessage();

  const [streamingText, setStreamingText] = useState('');
  const [activeOperationId, setActiveOperationId] = useState<string | null>(null);
  const [isTurnRunning, setIsTurnRunning] = useState(false);
  const [optimisticUserPrompt, setOptimisticUserPrompt] = useState<string | null>(null);
  const [localNotice, setLocalNotice] = useState<NoticeBanner | null>(null);
  const [receiptsOpen, setReceiptsOpen] = useState(false);

  const inputRef = useRef<HTMLTextAreaElement>(null);
  const timelineEndRef = useRef<HTMLDivElement>(null);
  const seenEventIdsRef = useRef<Set<string>>(new Set());
  const baselineMessageCountRef = useRef<number>(0);

  const isDialogMode = mode === 'dialog';
  const isCompactDialog = isDialogMode && !historyExpanded;

  useEffect(() => {
    seenEventIdsRef.current.clear();
  }, [session?.id]);

  useEffect(() => {
    if (autoFocusInput) {
      inputRef.current?.focus();
    }
  }, [autoFocusInput]);

  useEffect(() => {
    if (!isDialogMode) return;
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    if (el.scrollHeight > 0) {
      el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
    }
  }, [draft, isDialogMode]);

  useEffect(() => {
    if (typeof timelineEndRef.current?.scrollIntoView === 'function') {
      timelineEndRef.current.scrollIntoView({ block: 'end' });
    }
  }, [messages.length, streamingText, optimisticUserPrompt, historyExpanded]);

  const settleTurn = useCallback(
    (status?: string, errorText?: string) => {
      setIsTurnRunning(false);
      setActiveOperationId(null);
      setStreamingText('');
      setOptimisticUserPrompt(null);
      if (status && status !== 'completed') {
        const fallbackMsg =
          status === 'cancelled'
            ? 'Turn cancelled.'
            : status === 'uncertain'
              ? 'Turn outcome is uncertain.'
              : 'Assistant turn failed.';
        setLocalNotice({ tone: 'err', text: errorText || fallbackMsg });
      }
      void invalidateAssistantDomainQueries(queryClient);
    },
    [queryClient],
  );

  // Subscribe to SSE /api/v1/events only while an async turn is actively running,
  // deduplicating by event id and filtering strictly by session_id + activeOperationId.
  useEffect(() => {
    if (!isTurnRunning || !activeOperationId || !session?.id || !client || typeof client.eventsUrl !== 'function') {
      return;
    }
    const EventSourceCtor = (globalThis as { EventSource?: typeof EventSource }).EventSource;
    if (!EventSourceCtor) return;

    const url = client.eventsUrl({ types: 'assistant.delta,session.turn_started,session.turn_completed' });
    const source = new EventSourceCtor(url);
    let closed = false;

    const parseScopedEvent = (rawEvent: MessageEvent) => {
      try {
        const parsed = JSON.parse(String(rawEvent.data ?? '{}')) as {
          id?: number | string;
          session_id?: string;
          data?: { operation_id?: string; delta?: string; status?: string; error?: string };
        };
        if (parsed.session_id !== session.id) return null;
        if (parsed.data?.operation_id !== activeOperationId) return null;
        const eventKey = String(rawEvent.lastEventId || parsed.id || '');
        if (eventKey) {
          if (seenEventIdsRef.current.has(eventKey)) return null;
          if (seenEventIdsRef.current.size >= 2000) {
            seenEventIdsRef.current.clear();
          }
          seenEventIdsRef.current.add(eventKey);
        }
        return parsed;
      } catch {
        return null;
      }
    };

    const onDelta = (rawEvent: MessageEvent) => {
      const parsed = parseScopedEvent(rawEvent);
      const delta = parsed?.data?.delta;
      if (typeof delta === 'string' && delta.length > 0) {
        setStreamingText((prev) => prev + delta);
      }
    };

    const onTurnStarted = (rawEvent: MessageEvent) => {
      parseScopedEvent(rawEvent);
    };

    const onTurnCompleted = (rawEvent: MessageEvent) => {
      const parsed = parseScopedEvent(rawEvent);
      if (!parsed) return;
      settleTurn(parsed.data?.status, parsed.data?.error);
    };

    const onError = () => {
      if (closed) return;
      closed = true;
      source.close();
    };

    source.addEventListener('assistant.delta', onDelta);
    source.addEventListener('session.turn_started', onTurnStarted);
    source.addEventListener('session.turn_completed', onTurnCompleted);
    source.addEventListener('error', onError);

    return () => {
      closed = true;
      source.removeEventListener('assistant.delta', onDelta);
      source.removeEventListener('session.turn_started', onTurnStarted);
      source.removeEventListener('session.turn_completed', onTurnCompleted);
      source.removeEventListener('error', onError);
      source.close();
    };
  }, [activeOperationId, client, isTurnRunning, session?.id, settleTurn]);

  // Fallback polling while an async turn is running so SSE drops or missed frames still settle.
  useEffect(() => {
    if (!isTurnRunning || !session?.id || !client) return;
    let cancelled = false;

    const poll = async () => {
      if (cancelled) return;
      try {
        if (activeOperationId && typeof client.getSessionOperation === 'function') {
          const op = await client.getSessionOperation(session.id, activeOperationId);
          if (cancelled) return;
          if (op && ['completed', 'failed', 'cancelled', 'uncertain'].includes(op.status)) {
            settleTurn(op.status, op.error || op.outcome_summary);
            return;
          }
        }
        if (typeof client.getAssistantSession === 'function') {
          const snapshot = await client.getAssistantSession();
          if (cancelled) return;
          const lastMsg = snapshot.messages.at(-1);
          if (
            snapshot.session.id === session.id &&
            snapshot.messages.length > baselineMessageCountRef.current &&
            lastMsg?.role === 'assistant'
          ) {
            queryClient.setQueryData(assistantKeys.session(), snapshot);
            settleTurn('completed');
          }
        }
      } catch {
        // Keep polling on transient network errors until the turn completes or is stopped.
      }
    };

    const timer = setInterval(() => {
      void poll();
    }, 1_500);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [activeOperationId, client, isTurnRunning, queryClient, session?.id, settleTurn]);

  const busy = sendMessage.isPending || isTurnRunning;

  const submitPrompt = useCallback(
    async (rawText: string) => {
      const content = rawText.trim();
      if (!content || busy) return;
      setLocalNotice(null);
      onClearExternalNotice?.();
      baselineMessageCountRef.current = messages.length;
      setOptimisticUserPrompt(content);
      setStreamingText('');
      if (rawText === draft) onDraftChange('');

      try {
        const response = await sendMessage.mutateAsync({ content });
        if (isAssistantTurnAccepted(response)) {
          setActiveOperationId(response.operation_id);
          setIsTurnRunning(true);
        } else {
          setOptimisticUserPrompt(null);
          setIsTurnRunning(false);
          setActiveOperationId(null);
        }
      } catch (err) {
        setOptimisticUserPrompt(null);
        setIsTurnRunning(false);
        setActiveOperationId(null);
        setLocalNotice({ tone: 'err', text: errorMessage(err) });
      }
    },
    [busy, draft, messages.length, onClearExternalNotice, onDraftChange, sendMessage],
  );

  const handleStop = useCallback(async () => {
    if (!client || !session?.id || !activeOperationId || typeof client.cancelSessionOperation !== 'function') return;
    try {
      await client.cancelSessionOperation(session.id, activeOperationId);
      setLocalNotice({ tone: 'ok', text: 'Cancellation requested.' });
    } catch (err) {
      setLocalNotice({ tone: 'err', text: errorMessage(err) });
    }
  }, [activeOperationId, client, session?.id]);

  const handleComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submitPrompt(draft);
    }
  };

  const toolReceipts = useMemo(
    () =>
      (activityQuery.data?.items ?? []).filter(
        (item) => item.event_kind === 'tool' || item.title.startsWith('Tool call:'),
      ),
    [activityQuery.data?.items],
  );
  const receiptsPagination = usePagination(toolReceipts, 5, `${session?.id ?? ''}:${toolReceipts.length}`);

  const trimmedDraftStart = draft.trimStart();
  const showSlashHints = trimmedDraftStart.startsWith('/');
  const filteredSlashCommands = useMemo(() => {
    if (!showSlashHints) return [];
    const token = trimmedDraftStart.slice(1).split(/\s+/)[0]?.toLowerCase() ?? '';
    if (!token) return ASSISTANT_SLASH_COMMANDS;
    return ASSISTANT_SLASH_COMMANDS.filter(
      (item) => item.cmd.toLowerCase().includes(token) || item.description.toLowerCase().includes(token),
    );
  }, [showSlashHints, trimmedDraftStart]);
  const activeNotice = localNotice ?? externalNotice ?? null;

  const dialogueStatus: AssistantDialogueStatus = useMemo(() => {
    if (sessionQuery.isError || activeNotice?.tone === 'err') return 'error';
    if (busy && streamingText.length > 0) return 'speaking';
    if (busy) return 'thinking';
    return 'idle';
  }, [activeNotice?.tone, busy, sessionQuery.isError, streamingText.length]);

  useEffect(() => {
    onMetaChange?.({ status: dialogueStatus, messageCount: messages.length });
  }, [dialogueStatus, messages.length, onMetaChange]);

  const hasPendingOptimisticUser = Boolean(
    optimisticUserPrompt && !messages.some((m) => m.role === 'user' && m.content === optimisticUserPrompt),
  );

  const visibleMessages = useMemo(() => {
    if (!isCompactDialog) return messages;
    // While sending a fresh prompt in compact dialogue mode, focus on the active exchange.
    if (hasPendingOptimisticUser || busy) return [];
    return selectCompactExchange(messages);
  }, [busy, hasPendingOptimisticUser, isCompactDialog, messages]);

  const hiddenMessageCount = isCompactDialog ? Math.max(0, messages.length - visibleMessages.length) : 0;
  const showReadyEmblem =
    isCompactDialog && !busy && !sessionQuery.isPending && !sessionQuery.isError && visibleMessages.length > 0;

  return (
    <div className={isDialogMode ? `${styles.workspace} ${styles.workspaceDialog}` : styles.workspace}>
      {showStateStrip ? <AssistantStateChips state={state} compact={isDialogMode} /> : null}

      {!isDialogMode ? (
        <div className={styles.quickActions} role="group" aria-label="Quick assistant actions">
          {ASSISTANT_QUICK_ACTIONS.map((action) => (
            <button
              key={action.id}
              type="button"
              className={styles.quickChip}
              disabled={busy || !client}
              title={action.prompt}
              onClick={() => void submitPrompt(action.prompt)}
            >
              {action.label}
            </button>
          ))}
        </div>
      ) : null}

      {activeNotice ? (
        <div
          className={styles.statusBanner}
          data-tone={activeNotice.tone}
          role={activeNotice.tone === 'err' ? 'alert' : 'status'}
        >
          <span>{activeNotice.text}</span>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setLocalNotice(null);
              onClearExternalNotice?.();
            }}
          >
            Dismiss
          </Button>
        </div>
      ) : null}

      <div
        className={
          isDialogMode
            ? historyExpanded
              ? `${styles.timeline} ${styles.timelineDialogExpanded}`
              : `${styles.timeline} ${styles.timelineDialogCompact}`
            : styles.timeline
        }
        aria-label="Assistant conversation"
        data-view-mode={isDialogMode ? (historyExpanded ? 'history' : 'compact') : 'full'}
      >
        {sessionQuery.isPending ? (
          <div role="status" aria-label="Loading Veasel Management Assistant">
            <Skeleton variant="card" height={72} label="Loading Veasel Management Assistant" />
          </div>
        ) : null}
        {sessionQuery.isError ? (
          <div className={styles.statusBanner} data-tone="err" role="alert">
            <span>{errorMessage(sessionQuery.error)}</span>
            <Button size="sm" onClick={() => void sessionQuery.refetch()}>
              Retry
            </Button>
          </div>
        ) : null}

        {!sessionQuery.isPending && messages.length === 0 && !optimisticUserPrompt ? (
          <div className={styles.emptyCard}>
            <p className={styles.emptyTitle}>Scoped exclusively to Veasel management &amp; Q&amp;A</p>
            <p className={styles.emptyHint}>
              Ask about projects, repositories, groups, sessions, presets, automations, studios, or configuration - or
              use deterministic offline commands like <code>/overview</code>, <code>/projects</code>,{' '}
              <code>/sessions</code>, <code>/config</code>, and <code>/sync-manifest</code>.
            </p>
          </div>
        ) : null}

        {hiddenMessageCount > 0 && onExpandHistory ? (
          <button type="button" className={styles.earlierBannerBtn} onClick={onExpandHistory}>
            <span>
              Showing latest dialogue · {hiddenMessageCount} earlier message{hiddenMessageCount === 1 ? '' : 's'}
            </span>
            <span className={styles.earlierBannerCta}>Expand History</span>
          </button>
        ) : null}

        {visibleMessages.map((msg) => {
          const links = msg.role === 'assistant' ? extractDeepLinks(msg.content, knownProjects, knownThreadIds) : [];
          return (
            <article key={msg.id} className={styles.message} data-role={msg.role}>
              <div className={styles.messageMeta}>
                <span>{msg.role === 'user' ? 'You' : 'Veasel Assistant'}</span>
                <span className={styles.messageMetaActions}>
                  {msg.created_at ? (
                    <time dateTime={msg.created_at} title={msg.created_at}>
                      {formatWhen(msg.created_at)}
                    </time>
                  ) : null}
                  {msg.role === 'assistant' ? <CopyButton text={msg.content} label="Copy assistant reply" /> : null}
                </span>
              </div>
              {msg.role === 'user' ? (
                <p className={styles.userText}>{msg.content}</p>
              ) : (
                <AssistantMessageBody content={msg.content} />
              )}
              {links.length > 0 ? (
                <div className={styles.deepLinkRow} aria-label="Detected deep links">
                  {links.map((link) => (
                    <button
                      key={link.key}
                      type="button"
                      className={styles.deepLinkChip}
                      onClick={() => {
                        if (link.kind === 'project') {
                          setContext({ project: link.id });
                          onAfterNavigate?.();
                          navigate(href(`/projects/${encodeURIComponent(link.id)}`, { project: link.id }));
                        } else {
                          onAfterNavigate?.();
                          navigate(href('/focus', { thread: link.id }));
                        }
                      }}
                    >
                      {link.label}
                    </button>
                  ))}
                </div>
              ) : null}
            </article>
          );
        })}

        {hasPendingOptimisticUser ? (
          <article className={styles.message} data-role="user">
            <div className={styles.messageMeta}>
              <span>You</span>
            </div>
            <p className={styles.userText}>{optimisticUserPrompt}</p>
          </article>
        ) : null}

        {busy ? (
          <article className={styles.message} data-role="assistant" data-streaming="true">
            <div className={styles.messageMeta}>
              <span className={styles.streamingLine}>Veasel Assistant · Working…</span>
              {activeOperationId ? (
                <Button size="sm" variant="ghost" onClick={() => void handleStop()}>
                  Stop
                </Button>
              ) : null}
            </div>
            {streamingText ? <Markdown source={streamingText} /> : null}
          </article>
        ) : null}

        {toolReceipts.length > 0 ? (
          <section className={styles.toolReceipts} aria-label="Tool execution receipts">
            <button
              type="button"
              className={styles.toolReceiptsToggle}
              aria-expanded={receiptsOpen}
              onClick={() => setReceiptsOpen((prev) => !prev)}
            >
              <span className={styles.toolReceiptsTitle}>Tool receipts ({toolReceipts.length})</span>
              <span className={styles.sideItemMono}>{receiptsOpen ? 'Hide' : 'Show'}</span>
            </button>
            {receiptsOpen ? (
              <>
                {receiptsPagination.pageItems.map((entry) => {
                  const receiptText = entry.detail || entry.summary || entry.detail_json || '(no detail)';
                  return (
                    <details key={entry.id} className={styles.toolReceipt}>
                      <summary className={styles.toolReceiptSummary}>
                        <span>{toolDisplayName(entry)}</span>
                        <span title={entry.created_at}>{formatWhen(entry.created_at)}</span>
                      </summary>
                      <div className={styles.toolReceiptHeader}>
                        <span className={styles.sideItemMono}>{entry.event_kind}</span>
                        <CopyButton text={receiptText} label={`Copy receipt ${toolDisplayName(entry)}`} />
                      </div>
                      <pre className={styles.toolReceiptDetail}>{receiptText}</pre>
                    </details>
                  );
                })}
                <Pagination
                  pagination={receiptsPagination}
                  label="Tool receipts"
                  itemName="receipt"
                  itemNamePlural="receipts"
                  compact
                />
              </>
            ) : null}
          </section>
        ) : null}

        {showReadyEmblem ? (
          <div className={styles.rpgNextEmblemRow} aria-hidden="true">
            <span className={styles.rpgNextEmblem} title="Ready">
              ▼
            </span>
          </div>
        ) : null}

        <div ref={timelineEndRef} />
      </div>

      <form
        className={isDialogMode ? `${styles.composer} ${styles.composerCompact}` : styles.composer}
        onSubmit={(event) => {
          event.preventDefault();
          void submitPrompt(draft);
        }}
      >
        {isDialogMode ? (
          <div
            className={`${styles.quickActions} ${styles.quickActionsDialog}`}
            role="group"
            aria-label="Quick assistant actions"
          >
            {ASSISTANT_QUICK_ACTIONS.map((action) => (
              <button
                key={action.id}
                type="button"
                className={styles.quickChip}
                disabled={busy || !client}
                title={action.prompt}
                onClick={() => void submitPrompt(action.prompt)}
              >
                {action.label}
              </button>
            ))}
          </div>
        ) : null}
        {showSlashHints && filteredSlashCommands.length > 0 ? (
          <div className={styles.slashHintRow} aria-label="Slash commands">
            {filteredSlashCommands.map((item) => (
              <button
                key={item.cmd}
                type="button"
                className={styles.slashPill}
                title={item.description}
                onClick={() => {
                  if (item.cmd.endsWith(' ')) {
                    onDraftChange(item.cmd);
                    inputRef.current?.focus();
                  } else {
                    void submitPrompt(item.cmd);
                  }
                }}
              >
                {item.cmd.trim()}
              </button>
            ))}
          </div>
        ) : null}
        <div className={styles.composerBox}>
          <textarea
            ref={inputRef}
            className={isDialogMode ? `${styles.composerInput} ${styles.composerInputCompact}` : styles.composerInput}
            rows={isDialogMode ? 1 : 2}
            value={draft}
            onChange={(event) => onDraftChange(event.target.value)}
            onKeyDown={handleComposerKeyDown}
            placeholder="Ask about or manage anything in Veasel (projects, repos, sessions, config)..."
            aria-label="Message Veasel Management Assistant"
          />
          <Button
            type="submit"
            variant="primary"
            size="md"
            busy={busy}
            busyLabel="Running"
            disabled={!draft.trim() || !client}
          >
            Send
          </Button>
        </div>
        <div className={styles.composerFooter}>
          <span>
            Enter to send · Shift+Enter for newline · Slash: /overview /projects /sessions /config /sync-manifest
          </span>
        </div>
      </form>
    </div>
  );
}

function RpgCompanionPortrait({
  status,
  variant = 'stage',
}: {
  status: AssistantDialogueStatus;
  variant?: 'stage' | 'inline';
}) {
  const [src, setSrc] = useState(COMPANION_PRIMARY_SRC);

  return (
    <div
      className={variant === 'inline' ? styles.rpgInlineAvatar : styles.rpgPortraitStage}
      data-status={status}
      role={variant === 'stage' ? 'img' : undefined}
      aria-label={variant === 'stage' ? 'Veasel Companion' : undefined}
      aria-hidden={variant === 'inline' ? 'true' : undefined}
    >
      <div className={styles.rpgPortraitAura} aria-hidden="true" />
      <img
        className={styles.rpgPortraitImg}
        src={src}
        alt=""
        decoding="async"
        onError={() => {
          if (src !== COMPANION_FALLBACK_SRC) {
            setSrc(COMPANION_FALLBACK_SRC);
          }
        }}
      />
      {variant === 'stage' ? <div className={styles.rpgPortraitFade} aria-hidden="true" /> : null}
    </div>
  );
}

export function GlobalAssistantDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const { href } = useSessionContext();
  const sessionQuery = useAssistantSession();
  const stateQuery = useAssistantState();
  const resetSession = useResetAssistantSession();
  const syncManifest = useSyncAssistantManifest();
  const [draft, setDraft] = useState('');
  const [headerNotice, setHeaderNotice] = useState<NoticeBanner | null>(null);
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [meta, setMeta] = useState<AssistantWorkspaceMeta>({ status: 'idle', messageCount: 0 });
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);

  const state = stateQuery.data?.state ?? sessionQuery.data?.state;

  useLayoutEffect(() => {
    if (open && !wasOpenRef.current) {
      previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    } else if (!open && wasOpenRef.current) {
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected && typeof prev.focus === 'function') {
        prev.focus();
      }
    }
    wasOpenRef.current = open;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'a') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, open]);

  if (!open) return null;

  const handleOpenFullView = () => {
    onClose();
    navigate(href('/assistant'));
  };

  const handleSyncManifest = async () => {
    setHeaderNotice(null);
    try {
      const res = await syncManifest.mutateAsync();
      setHeaderNotice({
        tone: 'ok',
        text: `Synced manifest to ${res.path} (${res.projects} projects, ${res.project_groups} groups).`,
      });
    } catch (err) {
      setHeaderNotice({ tone: 'err', text: errorMessage(err) });
    }
  };

  const handleReset = async () => {
    setHeaderNotice(null);
    try {
      await resetSession.mutateAsync();
      setHistoryExpanded(false);
      setHeaderNotice({ tone: 'ok', text: 'Started a fresh assistant session.' });
    } catch (err) {
      setHeaderNotice({ tone: 'err', text: errorMessage(err) });
    }
  };

  const statusText = statusPillLabel(meta.status);

  return (
    <aside
      className={styles.cutsceneOverlay}
      data-expanded={historyExpanded ? 'true' : 'false'}
      data-status={meta.status}
      role="dialog"
      aria-modal="true"
      aria-label="Veasel Management Assistant"
    >
      <div className={styles.cutsceneScrim} data-testid="assistant-scrim" aria-hidden="true" onClick={onClose} />

      <header className={styles.cutsceneTopBar}>
        <div className={styles.cutsceneTopLeft}>
          <span className={styles.cutsceneBadge} aria-hidden="true">
            <PixelIcon name="lantern" size={14} />
          </span>
          <h2 className={styles.srOnly}>Veasel Assistant</h2>
          <AssistantStateChips state={state} compact />
        </div>

        <div className={styles.drawerActions}>
          <Button
            size="sm"
            variant={historyExpanded ? 'secondary' : 'ghost'}
            aria-expanded={historyExpanded}
            onClick={() => setHistoryExpanded((prev) => !prev)}
          >
            History ({meta.messageCount})
          </Button>
          <Button size="sm" variant="ghost" aria-label="Open Full View" onClick={handleOpenFullView}>
            Full view
          </Button>
          <Button
            size="sm"
            variant="secondary"
            busy={syncManifest.isPending}
            busyLabel="Syncing"
            onClick={() => void handleSyncManifest()}
          >
            Sync Manifest
          </Button>
          <ConfirmAction
            size="sm"
            label="Reset"
            title="Reset assistant session?"
            description="This starts a fresh management assistant session and clears the current conversation timeline."
            confirmLabel="Reset session"
            triggerVariant="ghost"
            busy={resetSession.isPending}
            onConfirm={() => void handleReset()}
          />
          <Button size="sm" variant="ghost" aria-label="Close assistant" onClick={onClose}>
            <span>Close</span>
            <span aria-hidden="true">
              <Kbd keys={['Esc']} />
            </span>
          </Button>
        </div>
      </header>

      <div
        className={styles.cutsceneStage}
        role="presentation"
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            onClose();
          }
        }}
      >
        <div className={styles.rpgDock} data-expanded={historyExpanded ? 'true' : 'false'} data-status={meta.status}>
          <div className={styles.rpgCharacterStage}>
            <RpgCompanionPortrait status={meta.status} variant="stage" />
          </div>

          <div className={styles.rpgFrame}>
            <div className={styles.rpgNameplateTab} data-status={meta.status}>
              <RpgCompanionPortrait status={meta.status} variant="inline" />
              <span className={styles.rpgNameplateStar} aria-hidden="true">
                ✦
              </span>
              <span className={styles.rpgNameplateLabel}>VEASEL · ASSISTANT</span>
              <span className={styles.rpgStatusPill} data-status={meta.status}>
                <span className={styles.rpgStatusDot} aria-hidden="true" />
                <span>{statusText}</span>
              </span>
            </div>

            <div className={styles.rpgMainColumn}>
              <AssistantWorkspace
                draft={draft}
                onDraftChange={setDraft}
                externalNotice={headerNotice}
                onClearExternalNotice={() => setHeaderNotice(null)}
                autoFocusInput
                onAfterNavigate={onClose}
                mode="dialog"
                historyExpanded={historyExpanded}
                onExpandHistory={() => setHistoryExpanded(true)}
                onMetaChange={setMeta}
                showStateStrip={false}
              />
            </div>
          </div>
        </div>
      </div>

      <div className={styles.cutsceneBottomBar} aria-hidden="true">
        <span className={styles.cutsceneBottomHint}>Press Esc or Ctrl+Shift+A to return to workspace</span>
      </div>
    </aside>
  );
}

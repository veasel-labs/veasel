import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useBackend } from '../../data/backend';
import { createVeaselFocusBridge, type VeaselServerEvent } from '../../data/veasel-bridge';
import { resolveVeaselBackendUrl } from '../../data/veasel-focus';
import type { Person, PersonStartResponse } from '../../lib/api/contracts';
import type { FocusBridge, FocusEvent } from '../../types/focus';
import styles from './worldDiorama.module.css';

const INITIAL_VISIBLE_MESSAGES = 12;
const EARLIER_MESSAGES_STEP = 20;

export interface WorldNpcChatDrawerProps {
  npcName: string;
  npcRole: string;
  personId?: string;
  person?: Person;
  threadId?: string;
  workspace: string;
  projectId?: string;
  harness?: string;
  provider?: string;
  model?: string;
  bridge?: FocusBridge;
  onSessionStarted?: (res: PersonStartResponse) => void;
  onRefreshParent?: () => void;
}

interface ChatTurnItem {
  readonly id: string;
  readonly role: 'user' | 'assistant';
  readonly text: string;
}

interface PendingTurnApproval {
  readonly requestId: string;
  readonly tool: string;
  readonly title: string;
  readonly kind: string;
}

function extractTurnsAndApprovals(events: readonly FocusEvent[]): {
  turns: ChatTurnItem[];
  pendingApprovals: PendingTurnApproval[];
  latestError: string | null;
} {
  const turns: ChatTurnItem[] = [];
  const requested = new Map<string, PendingTurnApproval>();
  const resolved = new Set<string>();
  let latestError: string | null = null;

  for (const event of events) {
    if (event.type === 'user' && event.text.trim()) {
      turns.push({ id: `u-${event.seq}`, role: 'user', text: event.text });
      latestError = null;
    } else if (event.type === 'assistant' && event.text.trim()) {
      turns.push({ id: event.itemId || `a-${event.seq}`, role: 'assistant', text: event.text });
    } else if (event.type === 'approval.requested') {
      requested.set(event.requestId, {
        requestId: event.requestId,
        tool: event.tool,
        title: event.title,
        kind: event.kind,
      });
    } else if (event.type === 'approval.resolved') {
      resolved.add(event.requestId);
    } else if (event.type === 'turn.finished') {
      if (event.outcome === 'failed') {
        latestError = event.detail || 'Turn failed.';
      } else {
        latestError = null;
      }
    }
  }

  const pendingApprovals = [...requested.values()].filter((item) => !resolved.has(item.requestId));
  return { turns, pendingApprovals, latestError };
}

function mergeTurnsWithPendingLocals(
  serverTurns: readonly ChatTurnItem[],
  previousTurns: readonly ChatTurnItem[],
): ChatTurnItem[] {
  const serverUserCounts = new Map<string, number>();
  for (const turn of serverTurns) {
    if (turn.role === 'user') {
      const key = turn.text.trim();
      serverUserCounts.set(key, (serverUserCounts.get(key) ?? 0) + 1);
    }
  }

  // Count how many matching user turns were already present on the server vs local optimistic additions
  const prevServerUserCounts = new Map<string, number>();
  for (const turn of previousTurns) {
    if (turn.role === 'user' && !turn.id.startsWith('local-')) {
      const key = turn.text.trim();
      prevServerUserCounts.set(key, (prevServerUserCounts.get(key) ?? 0) + 1);
    }
  }

  const newlyPersistedCounts = new Map<string, number>();
  for (const [key, count] of serverUserCounts.entries()) {
    const delta = count - (prevServerUserCounts.get(key) ?? 0);
    if (delta > 0) newlyPersistedCounts.set(key, delta);
  }

  const pendingLocals: ChatTurnItem[] = [];
  for (const turn of previousTurns) {
    if (turn.role === 'user' && turn.id.startsWith('local-')) {
      const key = turn.text.trim();
      const remaining = newlyPersistedCounts.get(key) ?? 0;
      if (remaining > 0) {
        newlyPersistedCounts.set(key, remaining - 1);
      } else {
        pendingLocals.push(turn);
      }
    }
  }

  return [...serverTurns, ...pendingLocals];
}

export function WorldNpcChatDrawer({
  npcName,
  npcRole,
  personId,
  person,
  threadId,
  workspace,
  projectId,
  harness,
  provider,
  model,
  bridge: injectedBridge,
  onSessionStarted,
  onRefreshParent,
}: WorldNpcChatDrawerProps) {
  const { client, backendUrl } = useBackend();
  const baseUrl = client?.url || backendUrl || null;

  const fallbackBridge = useMemo(() => {
    if (injectedBridge) return injectedBridge;
    if (baseUrl) return createVeaselFocusBridge({ baseUrl });
    if (typeof window !== 'undefined' && window.atk?.focus) return window.atk.focus;
    return null;
  }, [injectedBridge, baseUrl]);

  const [startedThreadId, setStartedThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatTurnItem[]>([]);
  const [pendingApprovals, setPendingApprovals] = useState<PendingTurnApproval[]>([]);
  const [streamingText, setStreamingText] = useState('');
  const [turnActive, setTurnActive] = useState(false);
  const [sending, setSending] = useState(false);
  const [busyApprovalId, setBusyApprovalId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [visibleMessageCount, setVisibleMessageCount] = useState(INITIAL_VISIBLE_MESSAGES);
  const [error, setError] = useState<string | null>(null);
  const logRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const npcGenerationRef = useRef(0);
  const seenEventIdsRef = useRef<Set<number>>(new Set());
  const turnActiveRef = useRef(false);

  const activeThreadId = threadId || startedThreadId || null;

  // Reset local thread state when switching to a different NPC and bump generation to cancel stale async reads
  const npcKey = `${personId ?? ''}:${threadId ?? ''}:${npcName}`;
  useEffect(() => {
    npcGenerationRef.current += 1;
    seenEventIdsRef.current.clear();
    turnActiveRef.current = false;
    setStartedThreadId(null);
    setMessages([]);
    setVisibleMessageCount(INITIAL_VISIBLE_MESSAGES);
    setPendingApprovals([]);
    setStreamingText('');
    setTurnActive(false);
    setSending(false);
    setBusyApprovalId(null);
    setError(null);
  }, [npcKey]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
  }, [draft]);

  const resolveBridge = useCallback(async (): Promise<FocusBridge | null> => {
    if (fallbackBridge) return fallbackBridge;
    if (typeof window !== 'undefined' && window.veaselDesktop) {
      const resolved = await resolveVeaselBackendUrl().catch(() => null);
      return resolved ? createVeaselFocusBridge({ baseUrl: resolved }) : null;
    }
    return null;
  }, [fallbackBridge]);

  const refreshThread = useCallback(
    async (targetId: string, gen = npcGenerationRef.current) => {
      const bridge = await resolveBridge();
      if (!bridge || npcGenerationRef.current !== gen) return;
      const snapshot = await bridge.readThread(targetId).catch(() => null);
      if (!snapshot || npcGenerationRef.current !== gen) return;
      const parsed = extractTurnsAndApprovals(snapshot.events);
      const active = snapshot.thread.status === 'running' || snapshot.thread.status === 'awaiting-approval';
      turnActiveRef.current = active;
      setMessages((prev) => mergeTurnsWithPendingLocals(parsed.turns, prev));
      setPendingApprovals(parsed.pendingApprovals);
      setTurnActive(active);
      if (!active) {
        setStreamingText('');
      }
      if (parsed.latestError) {
        setError(parsed.latestError);
      }
    },
    [resolveBridge],
  );

  useEffect(() => {
    if (!activeThreadId) return;
    void refreshThread(activeThreadId, npcGenerationRef.current);
  }, [activeThreadId, refreshThread]);

  // Subscribe to canonical /v1/events SSE stream for live deltas & completion
  useEffect(() => {
    if (!activeThreadId || !baseUrl) return;
    const EventSourceCtor = (globalThis as { EventSource?: typeof EventSource }).EventSource;
    if (!EventSourceCtor) return;

    const eventsUrl =
      client && typeof client.eventsUrl === 'function' ? client.eventsUrl() : `${baseUrl.replace(/\/$/, '')}/v1/events`;

    let source: EventSource | null = null;
    try {
      source = new EventSourceCtor(eventsUrl);
    } catch {
      return;
    }

    const gen = npcGenerationRef.current;

    const handleFrame = (type: string, raw: string) => {
      if (npcGenerationRef.current !== gen) return;
      let parsed: VeaselServerEvent;
      try {
        parsed = JSON.parse(raw) as VeaselServerEvent;
      } catch {
        return;
      }
      if (parsed.session_id !== activeThreadId) return;

      if (typeof parsed.id === 'number') {
        if (seenEventIdsRef.current.has(parsed.id)) return;
        seenEventIdsRef.current.add(parsed.id);
        if (seenEventIdsRef.current.size > 2000) {
          const oldest = seenEventIdsRef.current.values().next().value;
          if (oldest !== undefined) seenEventIdsRef.current.delete(oldest);
        }
      }

      if (type === 'assistant.delta' && typeof parsed.data?.delta === 'string') {
        turnActiveRef.current = true;
        setTurnActive(true);
        setStreamingText((prev) => prev + parsed.data.delta);
      } else if (type === 'session.turn_started' || type === 'session.turn_queued') {
        turnActiveRef.current = true;
        setTurnActive(true);
      } else if (type === 'session.turn_completed') {
        if (!turnActiveRef.current) return;
        turnActiveRef.current = false;
        setStreamingText('');
        setTurnActive(false);
        if (parsed.data?.status === 'failed' || parsed.data?.error) {
          setError(parsed.data?.error || 'Turn failed.');
        }
        void refreshThread(activeThreadId, gen);
        onRefreshParent?.();
      }
    };

    const listeners = ['assistant.delta', 'session.turn_started', 'session.turn_queued', 'session.turn_completed'].map(
      (type) => {
        const listener = (msg: MessageEvent) => handleFrame(type, String(msg.data ?? ''));
        source?.addEventListener(type, listener);
        return { type, listener };
      },
    );

    return () => {
      for (const { type, listener } of listeners) {
        source?.removeEventListener(type, listener);
      }
      source?.close();
    };
  }, [activeThreadId, baseUrl, client, onRefreshParent, refreshThread]);

  // Fallback polling while a turn is active if SSE is absent or delayed
  useEffect(() => {
    if (!activeThreadId || !turnActive) return;
    const gen = npcGenerationRef.current;
    const timer = window.setInterval(() => {
      void refreshThread(activeThreadId, gen);
    }, 1500);
    return () => window.clearInterval(timer);
  }, [activeThreadId, refreshThread, turnActive]);

  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [messages.length, streamingText]);

  const submitPrompt = async () => {
    const prompt = draft.trim();
    if (!prompt || sending) return;

    const gen = npcGenerationRef.current;
    setSending(true);
    setError(null);

    let addedLocalId: string | null = null;

    try {
      let targetId = activeThreadId;
      if (!targetId) {
        if (!personId || !client || typeof client.startPersonSession !== 'function') {
          throw new Error('Backend session API is unavailable to start a new conversation.');
        }
        const started = await client.startPersonSession(personId, {
          workspace: workspace || '.',
          ...(projectId ? { project_id: projectId } : {}),
          ...(person?.harness ? { harness: person.harness } : {}),
          ...(person?.custom_command ? { custom_command: person.custom_command } : {}),
          ...(person?.cli_flags?.length ? { cli_flags: person.cli_flags } : {}),
          ...(person?.system_prompt ? { system_prompt: person.system_prompt } : {}),
          ...(person?.preferred_provider ? { provider: person.preferred_provider } : {}),
          ...(person?.preferred_model ? { model: person.preferred_model } : {}),
          ...(person?.permission_mode ? { permission_mode: person.permission_mode } : {}),
          ...(person?.permissions ? { permissions: person.permissions } : {}),
          ...(person?.skills?.length ? { skills: person.skills } : {}),
          ...(person?.mcp_servers?.length ? { mcp_servers: person.mcp_servers } : {}),
          ...(person?.budget ? { budget: person.budget } : {}),
          ...(person?.permission_mode === 'bypass' ? { confirm_bypass: true } : {}),
        });
        if (npcGenerationRef.current !== gen) return;
        targetId = started.veasel_session?.id || started.session?.session_id || '';
        if (!targetId) {
          throw new Error('Person session started without a canonical session ID.');
        }
        setStartedThreadId(targetId);
        onSessionStarted?.(started);
      }

      const bridge = await resolveBridge();
      if (npcGenerationRef.current !== gen) return;
      if (!bridge) {
        throw new Error('Focus conversation bridge is not connected.');
      }

      addedLocalId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const localId = addedLocalId;
      setDraft('');
      setMessages((prev) => [...prev, { id: localId, role: 'user', text: prompt }]);
      setStreamingText('');
      turnActiveRef.current = true;
      setTurnActive(true);

      const sent = await bridge.send(targetId, prompt);
      if (npcGenerationRef.current !== gen) return;
      if (!sent.ok) {
        turnActiveRef.current = false;
        setTurnActive(false);
        setMessages((prev) => prev.filter((item) => item.id !== localId));
        setDraft(prompt);
        setError(sent.error || 'Failed to send message.');
        return;
      }

      await refreshThread(targetId, gen);
      if (npcGenerationRef.current !== gen) return;
      onRefreshParent?.();
    } catch (err) {
      if (npcGenerationRef.current !== gen) return;
      turnActiveRef.current = false;
      setTurnActive(false);
      if (addedLocalId) {
        const failedId = addedLocalId;
        setMessages((prev) => prev.filter((item) => item.id !== failedId));
        setDraft(prompt);
      }
      setError(err instanceof Error ? err.message : 'Failed to send prompt.');
    } finally {
      if (npcGenerationRef.current === gen) {
        setSending(false);
      }
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    await submitPrompt();
  };

  const handleTextareaKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void submitPrompt();
    }
  };

  const hiddenMessageCount = Math.max(0, messages.length - visibleMessageCount);
  const visibleMessages = hiddenMessageCount > 0 ? messages.slice(hiddenMessageCount) : messages;

  const handleApproval = async (requestId: string, decision: 'allow' | 'deny') => {
    if (!activeThreadId) return;
    const gen = npcGenerationRef.current;
    const bridge = await resolveBridge();
    if (!bridge || npcGenerationRef.current !== gen) return;
    setBusyApprovalId(requestId);
    setError(null);
    try {
      const res = await bridge.respondApproval(activeThreadId, requestId, decision);
      if (npcGenerationRef.current !== gen) return;
      if (!res.ok) {
        setError(res.error || 'Approval response failed.');
      }
      await refreshThread(activeThreadId, gen);
      if (npcGenerationRef.current !== gen) return;
      onRefreshParent?.();
    } catch (err) {
      if (npcGenerationRef.current !== gen) return;
      setError(err instanceof Error ? err.message : 'Approval response failed.');
    } finally {
      if (npcGenerationRef.current === gen) {
        setBusyApprovalId(null);
      }
    }
  };

  const runnerSummary = [
    harness || person?.harness,
    provider || person?.preferred_provider,
    model || person?.preferred_model,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <section
      className={styles.npcChatSection}
      aria-label={`Direct conversation with ${npcName}`}
      data-testid="world-npc-chat-drawer"
    >
      <div className={styles.npcChatHeader}>
        <h3 className={styles.inspectorSectionTitle}>Direct Conversation</h3>
        <span className={styles.npcChatStatusTag} data-active={activeThreadId ? 'true' : undefined}>
          {activeThreadId ? (turnActive ? 'Responding…' : 'Live Session') : 'Standby · Starts on Send'}
        </span>
      </div>

      {runnerSummary ? (
        <p className={styles.npcChatMeta}>
          {npcRole} · {runnerSummary}
        </p>
      ) : null}

      {pendingApprovals.length > 0 ? (
        <ul className={styles.approvalList} aria-label="Session tool approvals">
          {pendingApprovals.map((item) => {
            const busy = busyApprovalId === item.requestId;
            return (
              <li key={item.requestId} className={styles.approvalCard}>
                <div className={styles.approvalMeta}>
                  <span className={styles.approvalKind}>{item.kind.toUpperCase()}</span>
                  <strong className={styles.approvalTitle}>{item.title || item.tool}</strong>
                </div>
                <div className={styles.approvalActions}>
                  <button
                    type="button"
                    className={styles.approveBtn}
                    disabled={busy}
                    onClick={() => void handleApproval(item.requestId, 'allow')}
                  >
                    {busy ? 'Working…' : 'Approve'}
                  </button>
                  <button
                    type="button"
                    className={styles.denyBtn}
                    disabled={busy}
                    onClick={() => void handleApproval(item.requestId, 'deny')}
                  >
                    Deny
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}

      <div ref={logRef} className={styles.npcChatLog} role="log" aria-live="polite" aria-label="Conversation history">
        {hiddenMessageCount > 0 ? (
          <button
            type="button"
            className={styles.npcChatEarlierBtn}
            onClick={() => setVisibleMessageCount((count) => count + EARLIER_MESSAGES_STEP)}
          >
            Show earlier messages ({hiddenMessageCount})
          </button>
        ) : null}
        {messages.length === 0 && !streamingText ? (
          <p className={styles.npcChatPlaceholder}>
            {activeThreadId
              ? `Connected to ${npcName}. Send a quick prompt or follow-up directly from the map.`
              : `${npcName} is on standby. Send a prompt to start a canonical session and reply here.`}
          </p>
        ) : null}
        {visibleMessages.map((item) => (
          <div key={item.id} className={styles.npcChatTurn} data-role={item.role}>
            <span className={styles.npcChatRole}>{item.role === 'user' ? 'You' : npcName}</span>
            <p className={styles.npcChatText}>{item.text}</p>
          </div>
        ))}
        {streamingText ? (
          <div className={styles.npcChatTurn} data-role="assistant" data-streaming="true">
            <span className={styles.npcChatRole}>{npcName}</span>
            <p className={styles.npcChatText}>{streamingText}</p>
          </div>
        ) : null}
      </div>

      {error ? (
        <p className={styles.inspectorError} role="alert">
          {error}
        </p>
      ) : null}

      <form className={styles.npcChatForm} onSubmit={(e) => void handleSubmit(e)}>
        <textarea
          ref={textareaRef}
          rows={1}
          className={styles.npcChatInput}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleTextareaKeyDown}
          placeholder={`Message ${npcName}…`}
          aria-label={`Message ${npcName}`}
          disabled={sending}
        />
        <button type="submit" className={styles.primaryActionBtn} disabled={sending || !draft.trim()}>
          {sending ? 'Sending…' : 'Send'}
        </button>
      </form>
    </section>
  );
}

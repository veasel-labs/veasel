import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import { useFocusBridge, useFocusStore, useFocusTimeline } from '../../data/focus';
import { parseTeamworkCommand, type TeamworkParsedCommand } from '../../data/teamwork';
import type { FocusApprovalDecision, FocusProviderStatus, FocusThread } from '../../types/focus';
import { Button, PixelIcon } from '../../ui';
import {
  appendPromptText,
  consumePendingPromptInjection,
  FOCUS_INJECT_PROMPT_EVENT,
  type FocusInjectPromptDetail,
} from './composerBridge';
import { approvalQuestion, MODE_OPTIONS, relativeTime, STATUS_LABEL } from './labels';
import { Markdown } from './Markdown';
import { usePromptStash } from './promptStashStore';
import { findThreadMatches, stepThreadFindIndex } from './threadFind';
import { ThreadFindBar } from './ThreadFindBar';
import {
  buildTimeline,
  formatDuration,
  formatTokens,
  pendingApproval,
  pendingUserInput,
  type TimelineItem,
  type TimelineTurn,
  type ToolItem,
} from './timeline';
import { ToolDetail, ToolRow } from './ToolRow';
import { appendDroppedFilesToDraft, makeWorkspaceFileDropHandlers } from './workspaceFileDrop';
import { WorkspaceFileDropOverlay } from './WorkspaceFileDropOverlay';
import styles from './focus.module.css';

export const OPEN_THREAD_FIND_EVENT = 'veasel:focus-find';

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

function Item({ item, providerLabel }: { item: TimelineItem; providerLabel: string }) {
  switch (item.kind) {
    case 'user':
      return (
        <div className={styles.userMessage}>
          <p>{item.text}</p>
        </div>
      );
    case 'assistant':
      return (
        <div className={styles.assistantMessage} data-streaming={item.streaming || undefined}>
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
  onSubmit,
}: {
  request: Extract<TimelineItem, { kind: 'user-input' }>;
  providerLabel: string;
  onSubmit: (answers: Record<string, string[]>) => Promise<boolean>;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const firstAnswer = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    firstAnswer.current?.focus();
  }, []);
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
                      <strong>{option.label}</strong>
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
  isMatch,
  isActiveMatch,
  registerRef,
}: {
  turn: TimelineTurn;
  providerLabel: string;
  isMatch: boolean;
  isActiveMatch: boolean;
  registerRef: (turnNumber: number, node: HTMLElement | null) => void;
}) {
  return (
    <section
      ref={(node) => registerRef(turn.turn, node)}
      className={styles.turn}
      aria-label={`Turn ${turn.turn}`}
      data-find-match={isMatch || undefined}
      data-find-active={isActiveMatch || undefined}
    >
      {turn.items.map((item) => (
        <Item key={item.key} item={item} providerLabel={providerLabel} />
      ))}
    </section>
  );
}

function ApprovalBar({
  item,
  providerLabel,
  onDecide,
}: {
  item: ToolItem;
  providerLabel: string;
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
      </div>
      <ToolDetail item={{ ...item, output: '', children: [] }} />
      <div className={styles.approvalActions}>
        <Button variant="ghost" onClick={() => onDecide('deny')}>
          Don’t allow
        </Button>
        {item.approval?.canAllowForSession ? (
          <Button variant="secondary" onClick={() => onDecide('allow-session')}>
            Allow for this session
          </Button>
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
  onError,
  onTeamworkCommand,
  findOpenRequestId = 0,
}: {
  thread: FocusThread;
  provider: FocusProviderStatus | undefined;
  onError: (message: string) => void;
  onTeamworkCommand?: (command: TeamworkParsedCommand) => void;
  findOpenRequestId?: number;
}) {
  const bridge = useFocusBridge();
  const focusStore = useFocusStore();
  const timeline = useFocusTimeline(thread.id);
  const turns = useMemo(() => buildTimeline(timeline.events, timeline.live), [timeline.events, timeline.live]);
  const approval = pendingApproval(turns);
  const userInput = pendingUserInput(turns);
  const userInputRequestId = userInput?.requestId;
  const [draft, setDraft] = useState(() => focusStore.getDraft(thread.id));
  const [stashOpen, setStashOpen] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [findIndex, setFindIndex] = useState(0);
  const [findFocusRequestId, setFindFocusRequestId] = useState(0);
  const [findFilterOnly, setFindFilterOnly] = useState(false);
  const { entries: stashEntries, stash: stashPrompt, take: takeStash, remove: removeStash } = usePromptStash(thread.id);

  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const composer = useRef<HTMLTextAreaElement>(null);
  const activeThreadId = useRef(thread.id);
  const previousUserInputId = useRef<string | null>(null);
  const turnRefs = useRef(new Map<number, HTMLElement>());
  const running =
    thread.status === 'running' || thread.status === 'awaiting-approval' || thread.status === 'awaiting-input';
  const waitingForTurn = (running && !provider?.capabilities?.sendWhileRunning) || Boolean(approval || userInput);
  const providerLabel =
    provider?.label ?? (thread.provider && thread.provider !== 'unknown' ? thread.provider : 'The agent');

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
    setStashOpen(false);
    setDragActive(false);
    setFindOpen(false);
    setFindQuery('');
    setFindIndex(0);
    setFindFilterOnly(false);
    pinned.current = true;
    composer.current?.focus();
  }, [focusStore, thread.id]);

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

  const run = useCallback(
    async (action: Promise<{ ok: true } | { ok: false; error: string }> | undefined) => {
      const result = await action;
      if (result && !result.ok) onError(result.error);
      return result?.ok === true;
    },
    [onError],
  );

  const updateDraft = useCallback(
    (next: string) => {
      setDraft(next);
      focusStore.setDraft(thread.id, next);
    },
    [focusStore, thread.id],
  );

  const send = async () => {
    const text = draft.trim();
    if (!text) return;
    const parsedTeamwork = parseTeamworkCommand(text);
    if (parsedTeamwork && onTeamworkCommand) {
      updateDraft('');
      onTeamworkCommand(parsedTeamwork);
      return;
    }
    if (!bridge || waitingForTurn) return;
    const threadId = thread.id;
    setDraft('');
    focusStore.setDraft(threadId, '');
    pinned.current = true;
    const sent = await run(bridge.send(threadId, text));
    if (!sent) {
      focusStore.setDraft(threadId, text);
      if (activeThreadId.current === threadId) setDraft(text);
    }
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

  const mode = MODE_OPTIONS.find((option) => option.id === thread.permissionMode);
  const parsedTeamworkDraft = useMemo(() => parseTeamworkCommand(draft), [draft]);
  const showTeamworkHint = draft.trimStart().startsWith('/teamwork');
  const sendDisabled =
    !draft.trim() || Boolean(approval || userInput) || (waitingForTurn && !(parsedTeamworkDraft && onTeamworkCommand));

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
        }}
      >
        <div className={styles.timelineInner}>
          {!timeline.loaded ? <p className={styles.quiet}>Loading this session…</p> : null}
          {timeline.loaded && turns.length === 0 ? (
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
              isMatch={findOpen && Boolean(findQuery.trim()) && matchingTurns.has(turn.turn)}
              isActiveMatch={findOpen && activeMatch?.turn === turn.turn}
              registerRef={registerTurnRef}
            />
          ))}
          {thread.status === 'running' && !approval ? (
            <p className={styles.working} role="status">
              <span className={styles.spinner} aria-hidden="true" />
              {providerLabel} is working
            </p>
          ) : null}
        </div>
      </div>

      {approval ? (
        <ApprovalBar
          item={approval}
          providerLabel={providerLabel}
          onDecide={(decision) =>
            void run(bridge?.respondApproval(thread.id, approval.approval?.requestId ?? '', decision))
          }
        />
      ) : null}
      {userInput ? (
        <UserInputBar
          key={userInput.requestId}
          request={userInput}
          providerLabel={providerLabel}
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
        {showTeamworkHint ? (
          <div className={styles.teamworkHint} role="status">
            <span className={styles.teamworkHintPill}>/teamwork</span>
            <span>Scoping interview &amp; multi-agent team · flags: --skip-interview, status, cancel</span>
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
              : waitingForTurn
                ? 'Draft your next message. Send it when the agent finishes, or stop the current turn'
                : running
                  ? 'Add a note for the agent. It is delivered when the current step ends'
                  : 'Describe the next change (or drop files here)'
          }
          disabled={Boolean(approval || userInput)}
          onChange={(event) => updateDraft(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className={styles.composerBar}>
          <p className={styles.composerMeta} title={mode?.hint}>
            <span data-status={thread.status}>{STATUS_LABEL[thread.status]}</span>
            <span>{mode?.label}</span>
            {thread.resolvedModel ? <span>{thread.resolvedModel}</span> : null}
          </p>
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
            {running ? (
              <Button variant="secondary" onClick={stop} title="Stop the agent (Esc)">
                <PixelIcon name="stop" size={12} />
                Stop
              </Button>
            ) : null}
            <Button type="submit" variant="primary" disabled={sendDisabled} title="Send (Enter)">
              <PixelIcon name="send" size={12} />
              Send
            </Button>
          </div>
        </div>
      </form>
    </div>
  );
}

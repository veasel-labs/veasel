import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useBackend } from '../../data/backend';
import {
  useFocusBackendDown,
  useFocusBridge,
  useFocusProviders,
  useFocusThreads,
  useFocusTimeline,
  useFocusOperations,
  useOptionalFocusStore,
} from '../../data/focus';
import { useFocusFolders } from '../../data/focus-folders';
import { useUniversalProjects } from '../../data/unified';
import { resolveScopedProject, threadMatchesProject } from '../../data/projectScope';
import {
  cancelTeamworkRun,
  consumePendingOpenTeamwork,
  createTeamworkRun,
  getTeamworkRun,
  isTeamworkActive,
  listTeamworkRuns,
  loadPreferredRunnerTarget,
  mapPermissionModeToExecutionPolicy,
  OPEN_TEAMWORK_EVENT,
  savePreferredRunnerTarget,
  useTeamworkSession,
  type OpenTeamworkDetail,
  type TeamworkIntegrateResponse,
  type TeamworkParsedCommand,
  type TeamworkRunSnapshot,
} from '../../data/teamwork';
import { getExecutionPolicy } from '../../data/workspace-capabilities';
import { getEffortOptionsForHarness, mergeHarnessModels } from '../../data/harnessCatalog';
import { useTerminalSessions } from '../../data/terminal';
import {
  consumePendingFocusParityAction,
  FOCUS_PARITY_ACTION_EVENT,
  OPEN_TERMINAL_DOCK_EVENT,
  SELECT_FOCUS_THREAD_INDEX_EVENT,
  TOGGLE_FOCUS_RAIL_EVENT,
  type FocusParityActionDetail,
} from '../../shell/events';
import { openCommandPalette } from '../../shell/CommandPalette';
import { useSessionContext } from '../../shell/useSessionContext';
import type { FocusPermissionMode, FocusProjectRepo, FocusProviderStatus, FocusThread } from '../../types/focus';
import {
  AgentPortrait,
  Button,
  ConfirmAction,
  Pagination,
  PixelIcon,
  useOptionalReceipts,
  usePagination,
  type AgentPortraitStatus,
} from '../../ui';
import { Skeleton } from '../../ui/primitives';
import { BrowserPreviewPane } from '../code/BrowserPreviewPane';
import { NewSessionDialog } from '../terminal/NewSessionDialog';
import { TerminalHost, TerminalTabs } from '../terminal/TerminalHost';
import { BranchToolbar } from './BranchToolbar';
import { dispatchPromptToFocusComposer } from './composerBridge';
import { Conversation } from './Conversation';
import { MODE_OPTIONS, relativeTime, STATUS_LABEL, threadTitle } from './labels';
import { NewSession, type StartProject } from './NewSession';
import { usePermissionModeGuard } from './PermissionModeGuard';
import { SessionChanges, type DeterministicReviewTrigger } from './SessionChanges';
import { SessionInsightsModals } from './SessionInsightsModals';
import type { FocusModalId } from './slashCommands';
import { SubagentsPanel } from './SubagentsPanel';
import {
  ATTENTION_FILTERS,
  ATTENTION_LABEL,
  classifySessionAttention,
  getCachedSessionSignals,
  matchesAttentionFilter,
  readSettledThreadIds,
  readSnoozedThreads,
  resolveRepoGroup,
  saveLastFocusThreadId,
  summarizeFleetAttention,
  useAttentionCacheTick,
  writeSettledThreadIds,
  writeSnoozedThreads,
  type FleetAttentionSummary,
  type FocusRailFilter,
} from './attentionState';
import { TeamworkModal, TeamworkPanel, type TeamworkModalDefaults } from './TeamworkPanel';
import styles from './focus.module.css';

const WIDE_WINDOW = '(min-width: 78.0625rem)';

type InspectorTab = 'changes' | 'teamwork' | 'subagents';

function threadPortraitStatus(
  threadStatus: FocusThread['status'],
  attentionState?: FleetAttentionSummary['state'],
): AgentPortraitStatus {
  if (attentionState === 'needs_you' || threadStatus === 'awaiting-approval' || threadStatus === 'awaiting-input') {
    return 'needs_you';
  }
  if (attentionState === 'stalled' || threadStatus === 'error') {
    return 'error';
  }
  if (attentionState === 'working' || threadStatus === 'running') {
    return 'running';
  }
  return 'idle';
}

function ThreadList({
  threads,
  loaded,
  collapsed,
  activeId,
  attentionByThreadId,
  activeProjectLabel,
  onClearProjectFilter,
  onSelect,
  onNew,
  onToggleRail,
  onRenameThread,
}: {
  threads: readonly FocusThread[];
  loaded: boolean;
  collapsed: boolean;
  activeId: string | null;
  attentionByThreadId: ReadonlyMap<string, FleetAttentionSummary>;
  activeProjectLabel?: string | null;
  onClearProjectFilter?: () => void;
  onSelect: (id: string) => void;
  onNew: () => void;
  onToggleRail: () => void;
  onRenameThread?: (id: string, title: string) => Promise<void>;
}) {
  const receipts = useOptionalReceipts();
  const [filter, setFilter] = useState<FocusRailFilter>('all');
  const [search, setSearch] = useState('');
  const [renamingThreadId, setRenamingThreadId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [settledIds, setSettledIds] = useState<string[]>(() => readSettledThreadIds());
  const [snoozedMap, setSnoozedMap] = useState<Record<string, number>>(() => readSnoozedThreads());
  const lastUndoRef = useRef<{ settled: string[]; snoozed: Record<string, number> } | null>(null);

  const settledSet = useMemo(() => new Set(settledIds), [settledIds]);
  const isArchived = useCallback(
    (id: string) => settledSet.has(id) || (snoozedMap[id] ?? 0) > Date.now(),
    [settledSet, snoozedMap],
  );

  const applyTriageSnapshot = useCallback(
    (nextSettled: string[], nextSnoozed: Record<string, number>, undoTitle?: string) => {
      const prevSettled = settledIds;
      const prevSnoozed = snoozedMap;
      lastUndoRef.current = { settled: prevSettled, snoozed: prevSnoozed };
      setSettledIds(nextSettled);
      setSnoozedMap(nextSnoozed);
      writeSettledThreadIds(nextSettled);
      writeSnoozedThreads(nextSnoozed);
      if (undoTitle && receipts) {
        receipts.push({
          tone: 'info',
          title: undoTitle,
          detail: 'Press Ctrl+Z or click Undo to restore.',
          actionLabel: 'Undo',
          onAction: () => {
            setSettledIds(prevSettled);
            setSnoozedMap(prevSnoozed);
            writeSettledThreadIds(prevSettled);
            writeSnoozedThreads(prevSnoozed);
          },
        });
      }
    },
    [receipts, settledIds, snoozedMap],
  );

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'z') {
        const target = event.target as HTMLElement | null;
        if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
          return;
        }
        const undo = lastUndoRef.current;
        if (!undo) return;
        event.preventDefault();
        lastUndoRef.current = null;
        setSettledIds(undo.settled);
        setSnoozedMap(undo.snoozed);
        writeSettledThreadIds(undo.settled);
        writeSnoozedThreads(undo.snoozed);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const [mobileListOpen, setMobileListOpen] = useState(true);
  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlySet<string>>(() => new Set());
  const activeThreads = useMemo(() => threads.filter((t) => !isArchived(t.id)), [isArchived, threads]);
  const settledThreads = useMemo(() => threads.filter((t) => isArchived(t.id)), [isArchived, threads]);

  const counts = useMemo(
    () =>
      summarizeFleetAttention(
        activeThreads.map(
          (thread) => attentionByThreadId.get(thread.id) ?? classifySessionAttention({ threadStatus: thread.status }),
        ),
      ),
    [activeThreads, attentionByThreadId],
  );
  const visibleThreads = useMemo(() => {
    const query = search.trim().toLowerCase();
    const pool = filter === 'settled' ? settledThreads : activeThreads;
    return pool.filter((thread) => {
      if (filter !== 'settled') {
        const summary = attentionByThreadId.get(thread.id) ?? classifySessionAttention({ threadStatus: thread.status });
        if (!matchesAttentionFilter(summary, filter)) return false;
      }
      if (!query) return true;
      const hay = `${thread.title} ${thread.projectName ?? ''} ${thread.cwd}`.toLowerCase();
      return hay.includes(query);
    });
  }, [activeThreads, attentionByThreadId, filter, search, settledThreads]);
  const pagination = usePagination(visibleThreads, 25, `${filter}:${search}:${activeProjectLabel ?? ''}`);
  const activeGroupLabel = useMemo(() => {
    if (!activeId) return null;
    const match = threads.find((t) => t.id === activeId);
    return match ? resolveRepoGroup(match).repoLabel : null;
  }, [activeId, threads]);

  useEffect(() => {
    if (!activeGroupLabel) return;
    setCollapsedGroups((prev) => {
      if (!prev.has(activeGroupLabel)) return prev;
      const next = new Set(prev);
      next.delete(activeGroupLabel);
      return next;
    });
  }, [activeGroupLabel]);

  const toggleGroupCollapsed = (label: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(label)) next.delete(label);
      else next.add(label);
      return next;
    });
  };

  const groups = useMemo(() => {
    const byRepo = new Map<
      string,
      { label: string; items: Array<{ thread: FocusThread; worktreeLabel: string | null }> }
    >();
    for (const thread of pagination.pageItems) {
      const info = resolveRepoGroup(thread);
      const existing = byRepo.get(info.groupKey);
      if (existing) {
        existing.items.push({ thread, worktreeLabel: info.worktreeLabel });
      } else {
        byRepo.set(info.groupKey, {
          label: info.repoLabel,
          items: [{ thread, worktreeLabel: info.worktreeLabel }],
        });
      }
    }
    return [...byRepo.values()];
  }, [pagination.pageItems]);

  if (collapsed) {
    return (
      <nav className={styles.threadsCollapsed} aria-label="Sessions">
        <button
          type="button"
          className={styles.railCollapseButton}
          onClick={onToggleRail}
          title="Expand sessions rail (Ctrl+B)"
          aria-label="Expand sessions rail"
        >
          <PixelIcon name="chevron" size={12} />
        </button>
        <button
          type="button"
          className={styles.railNewCompact}
          onClick={onNew}
          title="New session"
          aria-label="New session"
        >
          <PixelIcon name="plus" size={12} />
        </button>
      </nav>
    );
  }

  return (
    <nav
      className={styles.threads}
      data-mobile-collapsed={!mobileListOpen || undefined}
      aria-label="Sessions"
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable session rail must be keyboard-reachable
      tabIndex={0}
    >
      <div className={styles.threadsTopRow}>
        <Button variant="secondary" onClick={onNew} aria-current={activeId === null ? 'page' : undefined}>
          <PixelIcon name="plus" size={12} />
          New session
        </Button>
        <button
          type="button"
          className={styles.mobileThreadsToggle}
          aria-expanded={mobileListOpen}
          onClick={() => setMobileListOpen((open) => !open)}
        >
          Sessions ({threads.length}) {mobileListOpen ? '▴' : '▾'}
        </button>
        <button
          type="button"
          className={styles.railCollapseButton}
          onClick={onToggleRail}
          title="Collapse sessions rail (Ctrl+B)"
          aria-label="Collapse sessions rail"
        >
          <PixelIcon name="chevron" size={12} />
        </button>
      </div>
      {activeProjectLabel ? (
        <div className={styles.triageFilters} role="status" aria-label="Active project filter">
          <span className={styles.triageFilter} data-filter="all" aria-pressed="true">
            <span>Project: {activeProjectLabel}</span>
          </span>
          {onClearProjectFilter ? (
            <button type="button" className={styles.triageFilter} onClick={onClearProjectFilter}>
              All projects
            </button>
          ) : null}
        </div>
      ) : null}
      {threads.length > 0 ? (
        <>
          <div className={styles.threadSearchWrap}>
            <input
              type="search"
              className={styles.threadSearchInput}
              aria-label="Filter sessions"
              placeholder="Search sessions…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <div className={styles.triageFilters} role="group" aria-label="Session attention filter">
            {ATTENTION_FILTERS.map((item) => {
              const count = counts[item.id];
              return (
                <button
                  key={item.id}
                  type="button"
                  className={styles.triageFilter}
                  data-filter={item.id}
                  aria-pressed={filter === item.id}
                  onClick={() => setFilter(item.id)}
                >
                  <span>{item.label}</span>
                  {count > 0 ? <span className={styles.triageFilterCount}>{count}</span> : null}
                </button>
              );
            })}
            <button
              type="button"
              className={styles.triageFilter}
              data-filter="settled"
              aria-pressed={filter === 'settled'}
              onClick={() => setFilter('settled')}
            >
              <span>Settled</span>
              {settledThreads.length > 0 ? (
                <span className={styles.triageFilterCount}>{settledThreads.length}</span>
              ) : null}
            </button>
          </div>
        </>
      ) : null}
      {!loaded ? (
        <div className={styles.threadsSkeleton} aria-label="Loading sessions">
          <Skeleton variant="row" lines={4} label="Loading sessions" />
        </div>
      ) : threads.length === 0 ? (
        <p className={styles.quiet}>Sessions you start appear here and stay after a restart.</p>
      ) : groups.length === 0 ? (
        <div className={styles.triageEmpty}>
          <p className={styles.quiet}>
            {search.trim()
              ? `No sessions match “${search.trim()}”.`
              : filter === 'settled'
                ? 'No settled or snoozed sessions.'
                : `No ${ATTENTION_LABEL[filter === 'all' ? 'idle' : filter].toLowerCase()} sessions.`}
          </p>
          <button
            type="button"
            className={styles.linkButton}
            onClick={() => {
              setFilter('all');
              setSearch('');
            }}
          >
            Show all
          </button>
        </div>
      ) : null}
      {groups.map((group) => {
        const isGroupExpanded = Boolean(search.trim()) || !collapsedGroups.has(group.label);
        return (
          <section key={group.label} aria-label={group.label}>
            <h2 className={styles.threadGroup}>
              <button
                type="button"
                className={styles.threadGroupToggle}
                aria-expanded={isGroupExpanded}
                onClick={() => toggleGroupCollapsed(group.label)}
              >
                <span aria-hidden="true">{isGroupExpanded ? '▾' : '▸'}</span>
                <span>{group.label}</span>
                <span className={styles.threadGroupCount}>({group.items.length})</span>
              </button>
            </h2>
            {isGroupExpanded ? (
              <ul>
                {group.items.map(({ thread, worktreeLabel }) => {
                  const attention =
                    attentionByThreadId.get(thread.id) ?? classifySessionAttention({ threadStatus: thread.status });
                  const archived = isArchived(thread.id);
                  return (
                    <li key={thread.id} className={styles.threadRowWrap}>
                      {renamingThreadId === thread.id ? (
                        <div className={styles.thread}>
                          <input
                            className={styles.titleInput}
                            aria-label={`Rename session ${threadTitle(thread)}`}
                            value={renameDraft}
                            ref={(el) => el?.focus()}
                            onChange={(event) => setRenameDraft(event.target.value)}
                            onBlur={() => {
                              const nextTitle = renameDraft.trim();
                              setRenamingThreadId(null);
                              if (nextTitle && nextTitle !== thread.title) {
                                void onRenameThread?.(thread.id, nextTitle);
                              }
                            }}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter') event.currentTarget.blur();
                              if (event.key === 'Escape') {
                                setRenamingThreadId(null);
                                setRenameDraft('');
                              }
                            }}
                          />
                        </div>
                      ) : (
                        <button
                          type="button"
                          className={styles.thread}
                          data-status={thread.status}
                          data-attention={attention.state}
                          aria-current={thread.id === activeId ? 'page' : undefined}
                          onClick={() => onSelect(thread.id)}
                          title={attention.state !== 'idle' ? `${attention.label}: ${attention.reason}` : undefined}
                        >
                          <AgentPortrait
                            seed={`${thread.title} ${thread.provider} ${thread.id}`}
                            size={24}
                            status={threadPortraitStatus(thread.status, attention.state)}
                          />
                          <span className={styles.threadBody}>
                            <span className={styles.threadTitle}>{threadTitle(thread)}</span>
                            <span className={styles.threadSubRow}>
                              {worktreeLabel ? <span className={styles.worktreeChip}>{worktreeLabel}</span> : null}
                              {attention.state !== 'idle' ? (
                                <span
                                  className={styles.threadAttentionBadge}
                                  data-state={attention.state}
                                  data-tone={attention.tone}
                                >
                                  {attention.label}
                                </span>
                              ) : null}
                              <span className={styles.threadMeta}>
                                {thread.status === 'idle'
                                  ? relativeTime(thread.updatedAt)
                                  : STATUS_LABEL[thread.status]}
                              </span>
                            </span>
                          </span>
                        </button>
                      )}
                      <div className={styles.threadRowQuickActions}>
                        {onRenameThread && renamingThreadId !== thread.id ? (
                          <button
                            type="button"
                            className={styles.threadQuickActionBtn}
                            aria-label={`Rename ${threadTitle(thread)}`}
                            title="Rename session"
                            onClick={() => {
                              setRenamingThreadId(thread.id);
                              setRenameDraft(thread.title);
                            }}
                          >
                            Rename
                          </button>
                        ) : null}
                        {archived ? (
                          <button
                            type="button"
                            className={styles.threadQuickActionBtn}
                            aria-label={`Restore ${threadTitle(thread)}`}
                            title="Restore to active sessions"
                            onClick={() => {
                              const nextSnoozed = { ...snoozedMap };
                              delete nextSnoozed[thread.id];
                              applyTriageSnapshot(
                                settledIds.filter((id) => id !== thread.id),
                                nextSnoozed,
                                `Restored "${threadTitle(thread)}"`,
                              );
                            }}
                          >
                            Restore
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              className={styles.threadQuickActionBtn}
                              aria-label={`Settle ${threadTitle(thread)}`}
                              title="Mark settled"
                              onClick={() =>
                                applyTriageSnapshot(
                                  [...settledIds, thread.id],
                                  snoozedMap,
                                  `Settled "${threadTitle(thread)}"`,
                                )
                              }
                            >
                              Settle
                            </button>
                            <button
                              type="button"
                              className={styles.threadQuickActionBtn}
                              aria-label={`Snooze ${threadTitle(thread)}`}
                              title="Snooze for 2 hours"
                              onClick={() =>
                                applyTriageSnapshot(
                                  settledIds,
                                  { ...snoozedMap, [thread.id]: Date.now() + 2 * 60 * 60 * 1000 },
                                  `Snoozed "${threadTitle(thread)}" (2h)`,
                                )
                              }
                            >
                              Snooze
                            </button>
                          </>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </section>
        );
      })}
      {visibleThreads.length > 0 ? (
        <Pagination pagination={pagination} label="Sessions" itemName="session" itemNamePlural="sessions" compact />
      ) : null}
    </nav>
  );
}

function Header({
  thread,
  projectName,
  projectRepos = [],
  activeRepoPath,
  provider,
  providers = [],
  models,
  inspectorOpen,
  inspectorTab,
  ptyMode,
  previewOpen,
  teamworkActive,
  renameRequestId = 0,
  onToggleInspector,
  onTogglePty,
  onTogglePreview,
  onOpenTeamwork,
  onOpenTerminal,
  onOpenModal,
  onCompact,
  onError,
  onDeleted,
}: {
  thread: FocusThread;
  projectName?: string | null;
  projectRepos?: readonly FocusProjectRepo[];
  activeRepoPath?: string;
  provider: FocusProviderStatus | undefined;
  providers?: readonly FocusProviderStatus[];
  models: ReadonlyArray<{ id: string; label: string }>;
  inspectorOpen: boolean;
  inspectorTab: InspectorTab;
  ptyMode: boolean;
  previewOpen: boolean;
  teamworkActive: boolean;
  renameRequestId?: number;
  onToggleInspector: () => void;
  onTogglePty: () => void;
  onTogglePreview: () => void;
  onOpenTeamwork: () => void;
  onOpenTerminal: () => void;
  onOpenModal: (modal: FocusModalId) => void;
  onCompact: () => void;
  onError: (message: string) => void;
  onDeleted: () => void;
}) {
  const bridge = useFocusBridge();
  const focusStore = useOptionalFocusStore();
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState(thread.title);
  const [handoffNotice, setHandoffNotice] = useState<string | null>(null);
  const busy =
    thread.status === 'running' || thread.status === 'awaiting-approval' || thread.status === 'awaiting-input';

  useEffect(() => {
    setTitle(thread.title);
    setRenaming(false);
    setHandoffNotice(null);
  }, [thread.id, thread.title]);

  useEffect(() => {
    if (renameRequestId > 0) {
      setTitle(thread.title);
      setRenaming(true);
    }
  }, [renameRequestId, thread.title]);

  const patch = async (change: {
    title?: string;
    provider?: string | null;
    model?: string | null;
    reasoningEffort?: string | null;
    permissionMode?: FocusPermissionMode;
  }) => {
    const result =
      change.title !== undefined &&
      change.provider === undefined &&
      change.model === undefined &&
      change.reasoningEffort === undefined &&
      change.permissionMode === undefined &&
      typeof bridge?.renameThread === 'function'
        ? await bridge.renameThread(thread.id, change.title)
        : await bridge?.updateThread(thread.id, change);
    if (result && !result.ok) {
      onError(result.error);
    } else if (result?.ok) {
      focusStore?.apply({ kind: 'thread', thread: result.value });
      if (change.provider) {
        const nextLabel = providers.find((p) => p.id === change.provider)?.label ?? change.provider;
        setHandoffNotice(`Switched to ${nextLabel}`);
      }
    }
  };

  // Switching an existing session to bypass needs explicit confirmation
  const { href: sessionHref } = useSessionContext();
  // (#1799 port); the select stays on the current mode until confirmed.
  const permissionGuard = usePermissionModeGuard(
    thread.permissionMode,
    provider?.label ?? thread.provider,
    thread.cwd,
    thread.id,
    (mode) => void patch({ permissionMode: mode }),
  );

  return (
    <header className={styles.header}>
      <div className={styles.headerIdentity}>
        <AgentPortrait
          seed={`${thread.title} ${thread.provider} ${thread.id}`}
          size={32}
          status={threadPortraitStatus(thread.status)}
        />
        <div className={styles.headerMain}>
          {renaming ? (
            <input
              className={styles.titleInput}
              aria-label="Session name"
              value={title}
              ref={(element) => element?.focus()}
              onChange={(event) => setTitle(event.target.value)}
              onBlur={() => {
                setRenaming(false);
                if (title.trim() && title !== thread.title) void patch({ title });
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur();
                if (event.key === 'Escape') {
                  setTitle(thread.title);
                  setRenaming(false);
                }
              }}
            />
          ) : (
            <h1 className={styles.title}>
              <button
                type="button"
                onClick={() => setRenaming(true)}
                title={`${threadTitle(thread)} - Rename this session`}
              >
                {threadTitle(thread)}
              </button>
            </h1>
          )}
          {(() => {
            const normActiveRepo = (activeRepoPath ?? thread.cwd).replaceAll('\\', '/').replace(/\/+$/, '');
            const activeRepo =
              projectRepos.length > 1
                ? projectRepos.find((r) => r.path.replaceAll('\\', '/').replace(/\/+$/, '') === normActiveRepo)
                : undefined;
            const displayProject = projectName || thread.projectName || thread.cwd;
            const showRepoSuffix =
              Boolean(activeRepo?.name) && activeRepo!.name.toLowerCase() !== displayProject.toLowerCase();
            return (
              <div className={styles.headerContextRow}>
                <p className={styles.headerPath} title={activeRepo?.path ?? thread.cwd}>
                  {displayProject}
                  {showRepoSuffix ? ` / ${activeRepo!.name}` : ''}
                </p>
                {projectRepos.length > 1 ? (
                  <button
                    type="button"
                    className={styles.multiRepoBadge}
                    onClick={onToggleInspector}
                    title={`Universal Project with ${projectRepos.length} linked repositories. Click to inspect or switch repos.`}
                  >
                    {projectRepos.length} repos
                  </button>
                ) : null}
              </div>
            );
          })()}
        </div>
      </div>
      <div className={styles.headerControls}>
        <label className={styles.inlineSelect}>
          <span className={styles.srOnly}>Permissions</span>
          <select
            value={thread.permissionMode}
            disabled={busy}
            title={busy ? 'Stop the running turn to change this' : undefined}
            onChange={(event) => permissionGuard.choose(event.target.value as FocusPermissionMode)}
          >
            {MODE_OPTIONS.map((option) => (
              <option
                key={option.id}
                value={option.id}
                disabled={provider?.capabilities.permissionModes?.includes(option.id) === false}
              >
                {option.label}
              </option>
            ))}
          </select>
        </label>
        {providers.length > 0 ? (
          <label className={styles.inlineSelect}>
            <span className={styles.srOnly}>Provider</span>
            <select
              aria-label="Provider"
              value={thread.provider === 'unknown' ? '' : thread.provider}
              disabled={busy}
              title={busy ? 'Stop the running turn to switch provider' : 'Switch session provider'}
              onChange={(event) => {
                const next = event.target.value;
                if (next) void patch({ provider: next, model: null });
              }}
            >
              {thread.provider === 'unknown' ? <option value="">Provider</option> : null}
              {providers.map((entry) => (
                <option
                  key={entry.id}
                  value={entry.id}
                  disabled={entry.installed === false || entry.auth === 'signed-out'}
                >
                  {entry.label}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {handoffNotice ? (
          <span className={styles.handoffBadge} role="status">
            {handoffNotice}
          </span>
        ) : null}
        {(() => {
          const effectiveProviderKey = thread.provider !== 'unknown' ? thread.provider : (provider?.id ?? 'veasel');
          const effectiveModels = mergeHarnessModels(effectiveProviderKey, models, {
            includeCurrentModel: thread.model,
          });
          const selectedModelEntry = effectiveModels.find((entry) => entry.id === thread.model);
          const effortOptions = getEffortOptionsForHarness(
            effectiveProviderKey,
            selectedModelEntry?.supportedEfforts ?? provider?.supportedEfforts,
            thread.reasoningEffort,
          );
          return (
            <>
              <label className={styles.inlineSelect}>
                <span className={styles.srOnly}>Model</span>
                <select
                  aria-label="Model"
                  value={thread.model ?? ''}
                  disabled={busy}
                  title={busy ? 'Stop the running turn to change this' : 'Select model'}
                  onChange={(event) => void patch({ model: event.target.value || null })}
                >
                  <option value="">Default model</option>
                  {effectiveModels.map((model) => (
                    <option key={model.id} value={model.id}>
                      {model.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className={styles.inlineSelect}>
                <span className={styles.srOnly}>Reasoning effort</span>
                <select
                  aria-label="Reasoning effort"
                  value={thread.reasoningEffort ?? ''}
                  disabled={busy}
                  title={busy ? 'Stop the running turn to change this' : 'Select reasoning effort'}
                  onChange={(event) => void patch({ reasoningEffort: event.target.value || null })}
                >
                  {effortOptions.map((option) => (
                    <option key={option.value || '__default__'} value={option.value}>
                      {option.value ? `Effort: ${option.label}` : 'Effort: Default'}
                    </option>
                  ))}
                </select>
              </label>
            </>
          );
        })()}
        <Button
          variant={ptyMode ? 'primary' : 'ghost'}
          size="sm"
          onClick={onTogglePty}
          aria-pressed={ptyMode}
          title="Switch between Agent Chat and integrated PTY terminal (Ctrl+Shift+T)"
        >
          <PixelIcon name="terminal" size={12} />
          {ptyMode ? 'Chat' : 'PTY'}
        </Button>
        <Button
          variant={previewOpen ? 'primary' : 'ghost'}
          size="sm"
          onClick={onTogglePreview}
          aria-pressed={previewOpen}
          title="Toggle split loopback browser preview"
        >
          Preview
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={onOpenTeamwork}
          aria-pressed={inspectorOpen && inspectorTab === 'teamwork'}
          title="Start or inspect multi-agent Teamwork"
        >
          <PixelIcon name="people" size={12} />
          Teamwork
          {teamworkActive ? <span className={styles.teamworkLiveDot} aria-hidden="true" /> : null}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={onToggleInspector}
          aria-pressed={inspectorOpen && inspectorTab === 'changes'}
          title="Show changes and files"
        >
          <PixelIcon name="branch" size={12} />
          Changes
        </Button>
        <Button variant="ghost" size="sm" onClick={() => onOpenModal('export')} title="Export session (Ctrl+E)">
          Export
        </Button>
        <label className={styles.inlineSelect}>
          <span className={styles.srOnly}>Session tools</span>
          <select
            aria-label="Session tools"
            value=""
            onChange={(event) => {
              const choice = event.target.value;
              if (!choice) return;
              if (choice === 'compact') {
                onCompact();
              } else if (choice === 'terminal') {
                onOpenTerminal();
              } else {
                onOpenModal(choice as FocusModalId);
              }
            }}
          >
            <option value="">Tools…</option>
            <option value="terminal">Open Terminal in Project</option>
            <option value="status">Status &amp; Handoffs (/status)</option>
            <option value="usage">Usage &amp; Limits (/usage)</option>
            <option value="map">Repository Map (/map)</option>
            <option value="runs">Durable Runs (/runs)</option>
            <option value="checkpoints">Shadow Checkpoints (/checkpoints)</option>
            <option value="skills">Session Skills (/skills)</option>
            <option value="mcp">Session MCP Trust (/mcp)</option>
            <option value="compact">Compact Context (/compact)</option>
            <option value="help">Shortcuts &amp; Slash Help (?)</option>
          </select>
        </label>
        <Link className={styles.worldToggleLink} to={sessionHref('/world')} title="Switch to Cozy Pixel World (Alt+W)">
          World
        </Link>
        <ConfirmAction
          label="Delete"
          size="sm"
          triggerVariant="ghost"
          title="Delete this session?"
          description="Its history is removed from this workspace. Files the agent changed stay as they are."
          confirmLabel="Delete session"
          disabled={busy}
          onConfirm={() => {
            void bridge?.deleteThread(thread.id).then((result) => {
              if (result.ok) onDeleted();
              else onError(result.error);
            });
          }}
        />
      </div>
      {permissionGuard.dialog}
    </header>
  );
}

function Inspector({
  thread,
  projectId,
  projectRepos = [],
  activeRepoPath,
  onSelectRepo,
  tab,
  onTabChange,
  onDiffLayoutChange,
  onSendAnnotationsPrompt,
  onClose,
  teamworkSnapshot,
  teamworkLoading,
  teamworkError,
  teamworkBaseUrl,
  onStartNewTeamwork,
  onResumeInterview,
  onIntegrated,
  delegateTaskPrefill,
  reviewTrigger,
}: {
  thread: FocusThread;
  projectId?: string | null;
  projectRepos?: readonly FocusProjectRepo[];
  activeRepoPath?: string;
  onSelectRepo?: (path: string) => void;
  tab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  onDiffLayoutChange?: (layout: 'unified' | 'split') => void;
  onSendAnnotationsPrompt?: (prompt: string) => void;
  onClose: () => void;
  teamworkSnapshot: TeamworkRunSnapshot | null;
  teamworkLoading: boolean;
  teamworkError: Error | null;
  teamworkBaseUrl: string | null;
  onStartNewTeamwork: () => void;
  onResumeInterview: () => void;
  onIntegrated: (response: TeamworkIntegrateResponse) => void;
  delegateTaskPrefill?: string | null;
  reviewTrigger?: DeterministicReviewTrigger | null;
}) {
  const bridge = useFocusBridge();
  const queryClient = useQueryClient();
  const timeline = useFocusTimeline(thread.id);
  const lastSeq = timeline.events.at(-1)?.seq ?? 0;
  const lastType = timeline.events.at(-1)?.type;
  const teamworkActive = isTeamworkActive(teamworkSnapshot?.run.status);
  const subagentsCountQuery = useQuery({
    queryKey: ['focus', 'subagents', thread.id],
    queryFn: async () => {
      if (!bridge?.listSubagents) return [];
      const res = await bridge.listSubagents(thread.id);
      return res.ok ? res.value : [];
    },
    enabled: typeof bridge?.listSubagents === 'function',
    staleTime: 5_000,
    retry: false,
  });
  const subagentsCount = subagentsCountQuery.data?.length ?? 0;
  const changesTabRef = useRef<HTMLButtonElement>(null);
  const teamworkTabRef = useRef<HTMLButtonElement>(null);
  const subagentsTabRef = useRef<HTMLButtonElement>(null);

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home' && event.key !== 'End') {
      return;
    }
    event.preventDefault();
    const order: readonly InspectorTab[] = ['changes', 'teamwork', 'subagents'];
    const currentIndex = order.indexOf(tab);
    const nextTab: InspectorTab =
      event.key === 'Home'
        ? 'changes'
        : event.key === 'End'
          ? 'subagents'
          : event.key === 'ArrowRight'
            ? order[(currentIndex + 1) % order.length]!
            : order[(currentIndex - 1 + order.length) % order.length]!;
    onTabChange(nextTab);
    if (nextTab === 'changes') changesTabRef.current?.focus();
    else if (nextTab === 'teamwork') teamworkTabRef.current?.focus();
    else subagentsTabRef.current?.focus();
  };

  const { href: inspectorHref } = useSessionContext();
  // The working tree changes when a tool finishes or a turn ends: re-read Git then, not on a timer.
  useEffect(() => {
    if (lastType !== 'tool.finished' && lastType !== 'turn.finished') return;
    void queryClient.invalidateQueries({ queryKey: ['focus', 'git', thread.id] });
  }, [queryClient, lastSeq, lastType, thread.id]);

  return (
    <aside className={styles.inspector} aria-label="Changes and files">
      <div className={styles.tabs}>
        <div className={styles.tabList} role="tablist" aria-label="Inspector">
          <button
            ref={changesTabRef}
            id="inspector-tab-changes"
            type="button"
            role="tab"
            tabIndex={tab === 'changes' ? 0 : -1}
            aria-selected={tab === 'changes'}
            aria-controls="inspector-panel-changes"
            onClick={() => onTabChange('changes')}
            onKeyDown={onTabKeyDown}
          >
            Working tree
          </button>
          <button
            ref={teamworkTabRef}
            id="inspector-tab-teamwork"
            type="button"
            role="tab"
            tabIndex={tab === 'teamwork' ? 0 : -1}
            aria-selected={tab === 'teamwork'}
            aria-controls="inspector-panel-teamwork"
            onClick={() => onTabChange('teamwork')}
            onKeyDown={onTabKeyDown}
          >
            Teamwork
            {teamworkActive ? <span className={styles.teamworkLiveDot} aria-hidden="true" /> : null}
          </button>
          <button
            ref={subagentsTabRef}
            id="inspector-tab-subagents"
            type="button"
            role="tab"
            tabIndex={tab === 'subagents' ? 0 : -1}
            aria-selected={tab === 'subagents'}
            aria-controls="inspector-panel-subagents"
            onClick={() => onTabChange('subagents')}
            onKeyDown={onTabKeyDown}
          >
            Subagents
            {subagentsCount > 0 ? (
              <span className={styles.inspectorTabBadge} aria-hidden="true">
                {subagentsCount}
              </span>
            ) : null}
          </button>
        </div>
        <span className={styles.tabsClose}>
          <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close inspector">
            <PixelIcon name="cross" size={12} />
          </Button>
        </span>
      </div>
      <div
        className={styles.inspectorBody}
        role="tabpanel"
        id={
          tab === 'changes'
            ? 'inspector-panel-changes'
            : tab === 'teamwork'
              ? 'inspector-panel-teamwork'
              : 'inspector-panel-subagents'
        }
        aria-labelledby={
          tab === 'changes'
            ? 'inspector-tab-changes'
            : tab === 'teamwork'
              ? 'inspector-tab-teamwork'
              : 'inspector-tab-subagents'
        }
      >
        {tab === 'changes' ? (
          <SessionChanges
            key={thread.id}
            threadId={thread.id}
            threadCwd={thread.cwd}
            projectId={projectId}
            projectHref={
              projectId
                ? inspectorHref(`/projects/${encodeURIComponent(projectId)}`, { project: projectId })
                : undefined
            }
            projectRepos={projectRepos}
            activeRepoPath={activeRepoPath}
            onSelectRepo={onSelectRepo}
            onDiffLayoutChange={onDiffLayoutChange}
            onSendAnnotationsPrompt={onSendAnnotationsPrompt}
            reviewTrigger={reviewTrigger}
          />
        ) : tab === 'teamwork' ? (
          <TeamworkPanel
            key={`${thread.id}:${teamworkSnapshot?.run.id ?? 'none'}`}
            threadId={thread.id}
            snapshot={teamworkSnapshot}
            isLoading={teamworkLoading}
            error={teamworkError}
            baseUrl={teamworkBaseUrl}
            onStartNew={onStartNewTeamwork}
            onResumeInterview={onResumeInterview}
            onIntegrated={onIntegrated}
          />
        ) : (
          <SubagentsPanel
            key={thread.id}
            threadId={thread.id}
            initialDelegateTask={delegateTaskPrefill}
            onIntegrated={() => onTabChange('changes')}
          />
        )}
      </div>
    </aside>
  );
}

/**
 * Focus: one real coding session at a time. The conversation, tool activity
 * and approvals come from the session journal; the project's working tree,
 * pending proposals, and Teamwork team state sit beside it; a real terminal
 * opens in the same folder.
 */
export default function FocusView() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { context, setContext, href } = useSessionContext();
  const { backend, client } = useBackend();
  const { threads, loaded } = useFocusThreads();
  const backendDown = useFocusBackendDown();
  const providers = useFocusProviders();
  const folders = useFocusFolders(threads);
  const requestedWorkspace = params.get('workspace') || backend?.harness?.path || '';
  const universalProjectsQuery = useUniversalProjects(requestedWorkspace, {
    enabled: Boolean(client && typeof client.projects === 'function'),
  });
  const workspaceScope = requestedWorkspace || universalProjectsQuery.data?.workspace || '';
  const workspaceFallback = useMemo<StartProject | undefined>(() => {
    const target = workspaceScope || folders.folders[0]?.target || '';
    if (!target) return undefined;
    return {
      id: 'veasel-workspace',
      name: 'Veasel Workspace',
      target,
      status: 'ok',
      isWorkspaceFallback: true,
    };
  }, [folders.folders, workspaceScope]);
  const startProjects = useMemo<StartProject[]>(() => {
    const merged: StartProject[] = [];
    const seenTargets = new Set<string>();
    for (const proj of universalProjectsQuery.data?.projects ?? []) {
      const repos = (proj.repositories ?? [])
        .filter((repo) => Boolean(repo?.path?.trim()))
        .map((repo) => ({ id: repo.id, name: repo.name || repo.id, path: repo.path }));
      const wsRoot = proj.workspace_root?.trim() || undefined;
      const target =
        (repos.length > 1 && wsRoot) || proj.target || proj.directories?.[0] || repos[0]?.path || workspaceScope;
      if (!target) continue;
      seenTargets.add(target);
      merged.push({
        id: proj.id || proj.name,
        name: proj.name || proj.id,
        target,
        workspaceRoot: wsRoot,
        status: !proj.status || proj.status === 'active' ? 'ok' : proj.status,
        kind: proj.kind,
        repositories: repos,
      });
    }
    for (const folder of folders.folders) {
      if (!folder.target || seenTargets.has(folder.target)) continue;
      seenTargets.add(folder.target);
      merged.push(folder);
    }
    if (merged.length === 0 && workspaceFallback) {
      merged.push(workspaceFallback);
    }
    return merged;
  }, [folders.folders, universalProjectsQuery.data?.projects, workspaceFallback, workspaceScope]);
  const terminals = useTerminalSessions();
  const bridge = useFocusBridge();
  const focusStore = useOptionalFocusStore();
  const [error, setError] = useState<string | null>(null);
  const [diffLayout, setDiffLayout] = useState<'unified' | 'split'>('unified');
  // Beside the conversation on a wide window; an overlay you open on demand on a compact one.
  const [inspectorOpen, setInspectorOpen] = useState(() => window.matchMedia(WIDE_WINDOW).matches);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('changes');
  const [teamworkModalOpen, setTeamworkModalOpen] = useState(false);
  const [teamworkForceGoal, setTeamworkForceGoal] = useState(false);
  const [teamworkDefaults, setTeamworkDefaults] = useState<TeamworkModalDefaults | null>(null);
  const [findOpenRequestId, setFindOpenRequestId] = useState(0);
  const [ptyByThread, setPtyByThread] = useState<Record<string, boolean>>({});
  const [selectedRepoByThread, setSelectedRepoByThread] = useState<Record<string, string>>({});
  const [previewOpen, setPreviewOpen] = useState(false);
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [activeModal, setActiveModal] = useState<{ modal: FocusModalId; initialArg?: string } | null>(null);
  const [delegateTaskPrefill, setDelegateTaskPrefill] = useState<string | null>(null);
  const [reviewTrigger, setReviewTrigger] = useState<DeterministicReviewTrigger | null>(null);
  const [renameRequestId, setRenameRequestId] = useState(0);

  const peopleQuery = useQuery({
    queryKey: ['focus', 'people', workspaceScope],
    queryFn: async () => {
      if (!client || typeof client.people !== 'function') return [];
      const res = await client.people(workspaceScope, false).catch(() => null);
      return (res?.people ?? []).map((p) => ({ id: p.id, name: p.name, role: p.role }));
    },
    enabled: Boolean(client && typeof client.people === 'function' && workspaceScope),
    staleTime: 60_000,
    retry: false,
  });

  useEffect(() => {
    const query = window.matchMedia(WIDE_WINDOW);
    const onChange = (event: MediaQueryListEvent) => setInspectorOpen(event.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);
  const errorTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const requested = params.get('thread');
  const active = threads.find((thread) => thread.id === requested) ?? null;
  const activeTimeline = useFocusTimeline(active?.id ?? null);
  const ptyMode = active ? Boolean(ptyByThread[active.id]) : false;

  const togglePtyMode = useCallback(() => {
    if (!active) return;
    setPtyByThread((prev) => {
      const nextValue = !prev[active.id];
      if (!nextValue) {
        requestAnimationFrame(() => document.getElementById('focus-composer')?.focus());
      }
      return { ...prev, [active.id]: nextValue };
    });
  }, [active]);

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.isComposing) return;
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === 't') {
        event.preventDefault();
        togglePtyMode();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, togglePtyMode]);
  const teamwork = useTeamworkSession(active?.id ?? null);
  const teamworkActive = isTeamworkActive(teamwork.snapshot?.run.status);
  const operationsQuery = useFocusOperations();
  const { tick: attentionTick } = useAttentionCacheTick();

  useEffect(() => {
    saveLastFocusThreadId(active?.id ?? null);
  }, [active?.id]);

  const latestOperationBySession = useMemo(() => {
    const latest = new Map<string, string>();
    for (const operation of operationsQuery.data ?? []) {
      if (!latest.has(operation.sessionId)) latest.set(operation.sessionId, operation.status);
    }
    return latest;
  }, [operationsQuery.data]);

  const attentionByThreadId = useMemo(() => {
    void attentionTick;
    const map = new Map<string, FleetAttentionSummary>();
    for (const thread of threads) {
      const signals = getCachedSessionSignals(queryClient, thread.id);
      const liveTeamwork =
        thread.id === active?.id ? (teamwork.snapshot?.run.status ?? signals.teamworkStatus) : signals.teamworkStatus;
      map.set(
        thread.id,
        classifySessionAttention({
          threadStatus: thread.status,
          operationStatus: latestOperationBySession.get(thread.id),
          teamworkStatus: liveTeamwork,
          changedFileCount: signals.changedFileCount,
          pendingEditCount: signals.pendingEditCount,
        }),
      );
    }
    return map;
  }, [active?.id, attentionTick, latestOperationBySession, queryClient, teamwork.snapshot?.run.status, threads]);

  const select = useCallback(
    (id: string | null) => {
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          if (id) next.set('thread', id);
          else next.delete('thread');
          next.delete('project');
          return next;
        },
        { replace: false },
      );
    },
    [setParams],
  );

  useEffect(() => {
    const onToggleRail = () => setRailCollapsed((collapsed) => !collapsed);
    const onSelectThreadIndex = (event: Event) => {
      const detail = (event as CustomEvent<{ index?: number; threadId?: string } | undefined>).detail;
      const targetId =
        typeof detail?.threadId === 'string' && detail.threadId.length > 0
          ? detail.threadId
          : typeof detail?.index === 'number' && detail.index >= 0
            ? threads[detail.index]?.id
            : undefined;
      if (!targetId || targetId === active?.id) return;
      select(targetId);
    };
    window.addEventListener(TOGGLE_FOCUS_RAIL_EVENT, onToggleRail);
    window.addEventListener(SELECT_FOCUS_THREAD_INDEX_EVENT, onSelectThreadIndex);
    return () => {
      window.removeEventListener(TOGGLE_FOCUS_RAIL_EVENT, onToggleRail);
      window.removeEventListener(SELECT_FOCUS_THREAD_INDEX_EVENT, onSelectThreadIndex);
    };
  }, [active?.id, select, threads]);

  const showError = useCallback((message: string) => {
    setError(message);
    if (errorTimer.current) clearTimeout(errorTimer.current);
    errorTimer.current = setTimeout(() => setError(null), 12_000);
  }, []);
  useEffect(() => () => void (errorTimer.current && clearTimeout(errorTimer.current)), []);

  const openModal = useCallback((modal: FocusModalId, initialArg?: string) => {
    setActiveModal({ modal, ...(initialArg !== undefined ? { initialArg } : {}) });
  }, []);

  const handleRenameThread = useCallback(
    async (threadId: string, nextTitle: string) => {
      const res =
        typeof bridge?.renameThread === 'function'
          ? await bridge.renameThread(threadId, nextTitle)
          : await bridge?.updateThread(threadId, { title: nextTitle });
      if (res && !res.ok) {
        showError(res.error);
        return;
      }
      if (res?.ok) {
        focusStore?.apply({ kind: 'thread', thread: res.value });
      }
    },
    [bridge, focusStore, showError],
  );

  const handleCompactActive = useCallback(async () => {
    if (!active || !bridge?.compactThread) {
      showError('Session compaction is unavailable on this bridge.');
      return;
    }
    const res = await bridge.compactThread(active.id);
    if (!res.ok) {
      showError(res.error);
      return;
    }
    focusStore?.refreshThread(active.id);
  }, [active, bridge, focusStore, showError]);

  const handleParityAction = useCallback(
    (detail: FocusParityActionDetail) => {
      switch (detail.action) {
        case 'export':
          if (active) openModal('export', detail.arg);
          return;
        case 'compact':
          void handleCompactActive();
          return;
        case 'status':
          if (active) openModal('status', detail.arg);
          return;
        case 'usage':
          openModal('usage', detail.arg);
          return;
        case 'map':
          if (active) openModal('map', detail.arg);
          return;
        case 'runs':
          if (active) openModal('runs', detail.arg);
          return;
        case 'checkpoints':
          if (active) openModal('checkpoints', detail.arg);
          return;
        case 'review':
          if (active) {
            setInspectorTab('changes');
            setInspectorOpen(true);
            setReviewTrigger({ id: Date.now(), scope: 'uncommitted' });
          }
          return;
        case 'skills':
          if (active) openModal('skills', detail.arg);
          return;
        case 'mcp':
          if (active) openModal('mcp', detail.arg);
          return;
        case 'help':
          openModal('help', detail.arg);
          return;
        case 'rename':
          if (active) setRenameRequestId((n) => n + 1);
          return;
        case 'delegate':
          if (active) {
            setDelegateTaskPrefill(detail.arg ?? null);
            setInspectorTab('subagents');
            setInspectorOpen(true);
          }
          return;
      }
    },
    [active, handleCompactActive, openModal],
  );

  useEffect(() => {
    const pending = consumePendingFocusParityAction();
    if (pending) handleParityAction(pending);
    const onParity = (event: Event) => {
      consumePendingFocusParityAction();
      const detail = (event as CustomEvent<FocusParityActionDetail | undefined>).detail;
      if (detail) handleParityAction(detail);
    };
    window.addEventListener(FOCUS_PARITY_ACTION_EVENT, onParity);
    return () => window.removeEventListener(FOCUS_PARITY_ACTION_EVENT, onParity);
  }, [handleParityAction]);

  useEffect(() => {
    if (!active) return;
    const onWindowKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'e') {
        event.preventDefault();
        openModal('export');
        return;
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'r') {
        event.preventDefault();
        const approvalEl = document.querySelector('[aria-label="Approval needed"], [aria-label*="asks a question"]');
        if (approvalEl) {
          approvalEl.scrollIntoView?.({ block: 'nearest' });
        } else {
          setInspectorTab('changes');
          setInspectorOpen(true);
        }
        return;
      }
      if (event.key === 'Escape') {
        const target = event.target as HTMLElement | null;
        if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
          return;
        }
        if (
          active.status === 'running' ||
          active.status === 'awaiting-approval' ||
          active.status === 'awaiting-input'
        ) {
          event.preventDefault();
          void bridge?.interrupt(active.id);
        }
      }
    };
    window.addEventListener('keydown', onWindowKeyDown);
    return () => window.removeEventListener('keydown', onWindowKeyDown);
  }, [active, bridge, openModal]);

  const openTeamworkLauncher = useCallback((defaults?: TeamworkModalDefaults | null, forceGoal = false) => {
    setTeamworkDefaults(defaults ?? null);
    setTeamworkForceGoal(forceGoal);
    setTeamworkModalOpen(true);
  }, []);

  useEffect(() => {
    const pending = consumePendingOpenTeamwork();
    if (pending) {
      openTeamworkLauncher(
        {
          initialPrompt: pending.initialPrompt,
          skipInterview: pending.skipInterview,
          project: params.get('project') ?? undefined,
        },
        true,
      );
    }
    const onOpen = (event: Event) => {
      consumePendingOpenTeamwork();
      const detail = (event as CustomEvent<OpenTeamworkDetail | undefined>).detail;
      openTeamworkLauncher(
        {
          initialPrompt: detail?.initialPrompt,
          skipInterview: detail?.skipInterview,
          project: params.get('project') ?? undefined,
        },
        true,
      );
    };
    window.addEventListener(OPEN_TEAMWORK_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_TEAMWORK_EVENT, onOpen);
  }, [openTeamworkLauncher, params]);

  const openTerminal = async (thread: FocusThread) => {
    const session = await terminals
      .create({ agent: 'shell', cmd: '@shell', cwd: thread.cwd, projectId: thread.projectName ?? undefined })
      .catch(() => null);
    if (!session) {
      showError('The terminal could not be opened in this folder.');
      return;
    }
    setPtyByThread((prev) => ({ ...prev, [thread.id]: true }));
    window.dispatchEvent(new Event(OPEN_TERMINAL_DOCK_EVENT));
  };

  const handleTeamworkCommand = useCallback(
    async (command: TeamworkParsedCommand) => {
      if (!active) return;
      if (command.kind === 'status') {
        setInspectorTab('teamwork');
        setInspectorOpen(true);
        return;
      }
      if (command.kind === 'cancel') {
        let snap = teamwork.snapshot;
        if (!snap || !isTeamworkActive(snap.run.status)) {
          try {
            const opts = teamwork.baseUrl ? { baseUrl: teamwork.baseUrl } : undefined;
            const listed = await listTeamworkRuns(active.id, opts);
            if (listed.active && isTeamworkActive(listed.active.run.status)) {
              snap = listed.active;
              queryClient.setQueryData(['teamwork', active.id], listed.active);
            } else {
              const activeRun = listed.runs.find((run) => isTeamworkActive(run.status));
              if (activeRun) {
                const fetched = await getTeamworkRun(active.id, activeRun.id, opts);
                if (isTeamworkActive(fetched.run.status)) {
                  snap = fetched;
                  queryClient.setQueryData(['teamwork', active.id], fetched);
                }
              }
            }
          } catch {
            // Fall through to the no-active-run notice below.
          }
        }
        if (!snap || !isTeamworkActive(snap.run.status)) {
          showError('No active teamwork run to cancel in this session.');
          return;
        }
        try {
          await cancelTeamworkRun(active.id, snap.run.id, { baseUrl: teamwork.baseUrl });
          await queryClient.invalidateQueries({ queryKey: ['teamwork', active.id] });
          setInspectorTab('teamwork');
          setInspectorOpen(true);
        } catch (cause) {
          showError(cause instanceof Error ? cause.message : String(cause));
        }
        return;
      }
      if (!command.prompt) {
        openTeamworkLauncher(
          {
            initialPrompt: '',
            skipInterview: command.skipInterview,
            ...(command.runnerTarget ? { runnerTarget: command.runnerTarget } : {}),
          },
          true,
        );
        return;
      }
      try {
        const effectiveRunner = (command.runnerTarget ?? loadPreferredRunnerTarget()).trim() || 'local';
        if (command.runnerTarget) {
          savePreferredRunnerTarget(effectiveRunner);
        }
        let allowAutonomous = false;
        try {
          const ep = await queryClient.fetchQuery({
            queryKey: ['veasel', 'execution-policy'],
            queryFn: () => getExecutionPolicy({ baseUrl: teamwork.baseUrl }),
            staleTime: 30_000,
          });
          allowAutonomous = Boolean(ep?.effective_allow_autonomous);
        } catch {
          allowAutonomous = false;
        }
        const created = await createTeamworkRun(
          active.id,
          {
            prompt: command.prompt,
            skip_interview: command.skipInterview,
            execution_policy: mapPermissionModeToExecutionPolicy(active.permissionMode, {
              allowAutonomous,
            }),
            ...(effectiveRunner !== 'local' ? { runner_target: effectiveRunner } : {}),
          },
          { baseUrl: teamwork.baseUrl },
        );
        queryClient.setQueryData(['teamwork', active.id], created);
        void queryClient.invalidateQueries({ queryKey: ['teamwork', active.id] });
        setInspectorTab('teamwork');
        setInspectorOpen(true);
        if (created.run.status === 'interviewing') {
          setTeamworkForceGoal(false);
          setTeamworkDefaults(null);
          setTeamworkModalOpen(true);
        }
      } catch (cause) {
        showError(cause instanceof Error ? cause.message : String(cause));
      }
    },
    [active, openTeamworkLauncher, queryClient, showError, teamwork.baseUrl, teamwork.snapshot],
  );

  const provider = providers.data?.find((entry) => entry.id === active?.provider);
  const matchedProject = useMemo(() => {
    if (!active) return null;
    const normCwd = active.cwd.replaceAll('\\', '/').replace(/\/+$/, '');
    for (const proj of universalProjectsQuery.data?.projects ?? []) {
      const targets = [
        proj.workspace_root,
        proj.target,
        ...(proj.directories ?? []),
        ...(proj.repositories ?? []).map((r) => r.path),
      ];
      if (
        targets.some((t) => {
          if (!t) return false;
          const normT = t.replaceAll('\\', '/').replace(/\/+$/, '');
          return normCwd === normT || normCwd.startsWith(`${normT}/`);
        })
      ) {
        return proj;
      }
      if (active.projectName && (proj.name === active.projectName || proj.id === active.projectName)) {
        return proj;
      }
    }
    return null;
  }, [active, universalProjectsQuery.data?.projects]);
  const matchedProjectId = matchedProject ? matchedProject.id || matchedProject.name : null;
  const projectRepos = useMemo<FocusProjectRepo[]>(() => {
    if (!matchedProject) return [];
    const out: FocusProjectRepo[] = [];
    const seen = new Set<string>();
    for (const repo of matchedProject.repositories ?? []) {
      const rawPath = repo?.path?.trim() ?? '';
      if (!rawPath) continue;
      const norm = rawPath.replaceAll('\\', '/').replace(/\/+$/, '');
      if (seen.has(norm)) continue;
      seen.add(norm);
      out.push({
        id: repo.id,
        name: repo.name || repo.id || norm.split('/').filter(Boolean).pop() || rawPath,
        path: rawPath,
        defaultBranch: repo.default_branch,
      });
    }
    return out;
  }, [matchedProject]);
  const inspectedRepoPath = useMemo(() => {
    if (!active) return '';
    if (projectRepos.length <= 1) return active.cwd;
    const normCwd = active.cwd.replaceAll('\\', '/').replace(/\/+$/, '');
    const saved = selectedRepoByThread[active.id];
    if (saved) {
      const normSaved = saved.replaceAll('\\', '/').replace(/\/+$/, '');
      const match = projectRepos.find((r) => r.path.replaceAll('\\', '/').replace(/\/+$/, '') === normSaved);
      if (match) return match.path;
    }
    const cwdMatch = projectRepos.find((r) => r.path.replaceAll('\\', '/').replace(/\/+$/, '') === normCwd);
    return cwdMatch?.path ?? projectRepos[0]?.path ?? active.cwd;
  }, [active, projectRepos, selectedRepoByThread]);
  const handleSelectRepo = useCallback(
    (repoPath: string) => {
      if (!active) return;
      setSelectedRepoByThread((prev) => ({ ...prev, [active.id]: repoPath }));
    },
    [active],
  );

  const scopedProjectId = context.project?.trim() ?? '';
  const scopedUniversalProject = useMemo(
    () => resolveScopedProject(universalProjectsQuery.data?.projects ?? [], scopedProjectId),
    [scopedProjectId, universalProjectsQuery.data?.projects],
  );

  const railThreads = useMemo(() => {
    if (!scopedProjectId) return threads;
    return threads.filter((thread) => threadMatchesProject(thread, scopedProjectId, scopedUniversalProject));
  }, [scopedProjectId, scopedUniversalProject, threads]);

  return (
    <div
      className={styles.focus}
      data-rail={railCollapsed ? 'collapsed' : 'open'}
      data-inspector={active && inspectorOpen ? 'open' : 'closed'}
      data-preview={active && previewOpen ? 'open' : 'closed'}
      data-diff-layout={active && inspectorOpen && inspectorTab === 'changes' ? diffLayout : 'unified'}
    >
      <ThreadList
        threads={railThreads}
        loaded={loaded}
        collapsed={railCollapsed}
        activeId={active?.id ?? null}
        attentionByThreadId={attentionByThreadId}
        activeProjectLabel={scopedProjectId ? (scopedUniversalProject?.name ?? scopedProjectId) : null}
        onClearProjectFilter={scopedProjectId ? () => setContext({ project: '' }) : undefined}
        onSelect={select}
        onNew={() => select(null)}
        onToggleRail={() => setRailCollapsed((c) => !c)}
        onRenameThread={handleRenameThread}
      />
      <div className={styles.stage}>
        {backendDown ? (
          <p className={styles.banner} role="alert">
            The backend stopped responding. The running turn was interrupted and its outcome is unknown until the
            backend answers again.
          </p>
        ) : null}
        {error ? (
          <p className={styles.banner} role="alert">
            {error}
            <button type="button" className={styles.linkButton} onClick={() => setError(null)}>
              Dismiss
            </button>
          </p>
        ) : null}
        {!bridge ? (
          <p className={styles.quiet}>Sessions run inside Veasel Code. This preview has no session runtime.</p>
        ) : active ? (
          <>
            <Header
              thread={active}
              projectName={matchedProject?.name ?? null}
              projectRepos={projectRepos}
              activeRepoPath={inspectedRepoPath}
              provider={provider}
              providers={providers.data ?? []}
              models={provider?.models ?? []}
              inspectorOpen={inspectorOpen}
              inspectorTab={inspectorTab}
              ptyMode={ptyMode}
              previewOpen={previewOpen}
              teamworkActive={teamworkActive}
              renameRequestId={renameRequestId}
              onToggleInspector={() => {
                if (inspectorOpen && inspectorTab === 'changes') {
                  setInspectorOpen(false);
                } else {
                  setInspectorTab('changes');
                  setInspectorOpen(true);
                }
              }}
              onTogglePty={togglePtyMode}
              onTogglePreview={() => setPreviewOpen((open) => !open)}
              onOpenTeamwork={() => {
                if (teamwork.snapshot) {
                  if (inspectorOpen && inspectorTab === 'teamwork') {
                    setInspectorOpen(false);
                  } else {
                    setInspectorTab('teamwork');
                    setInspectorOpen(true);
                  }
                } else {
                  openTeamworkLauncher(null, true);
                }
              }}
              onOpenTerminal={() => void openTerminal(active)}
              onOpenModal={(modal) => openModal(modal)}
              onCompact={() => void handleCompactActive()}
              onError={showError}
              onDeleted={() => select(null)}
            />
            <BranchToolbar
              thread={active}
              projectName={matchedProject?.name ?? null}
              projectRepos={projectRepos}
              activeRepoPath={inspectedRepoPath}
              onSelectRepo={handleSelectRepo}
              onOpenChanges={() => {
                setInspectorTab('changes');
                setInspectorOpen(true);
              }}
              onOpenFind={() => setFindOpenRequestId((id) => id + 1)}
              onSelectThread={select}
            />
            <div className={styles.conversationStageHost} hidden={ptyMode}>
              <Conversation
                thread={active}
                provider={provider}
                providers={providers.data ?? []}
                projects={startProjects}
                threads={threads}
                people={peopleQuery.data ?? []}
                teamworkSnapshot={teamwork.snapshot}
                onError={showError}
                onTeamworkCommand={(cmd) => void handleTeamworkCommand(cmd)}
                onSelectThread={select}
                onOpenSubagents={(task) => {
                  if (task) setDelegateTaskPrefill(task);
                  setInspectorTab('subagents');
                  setInspectorOpen(true);
                }}
                onNavigate={(path, search) => {
                  const sp = new URLSearchParams(search);
                  const extra: Record<string, string | undefined> = {};
                  sp.forEach((value, key) => {
                    extra[key] = value;
                  });
                  navigate(href(path, extra));
                }}
                onOpenModal={openModal}
                onNewSession={() => select(null)}
                onShowSessions={() => setRailCollapsed(false)}
                onOpenChanges={() => {
                  setInspectorTab('changes');
                  setInspectorOpen(true);
                }}
                onRunReview={(scope, target) => {
                  setInspectorTab('changes');
                  setInspectorOpen(true);
                  setReviewTrigger({ id: Date.now(), scope, target });
                }}
                onRequestRename={() => setRenameRequestId((n) => n + 1)}
                findOpenRequestId={findOpenRequestId}
              />
            </div>
            {ptyMode ? (
              <section className={styles.ptyStage} aria-label="Integrated terminal">
                <div className={styles.ptyStageBar}>
                  <div className={styles.ptyStageGroup}>
                    <span className={styles.ptyStageTitle}>Integrated PTY (Witty VT)</span>
                    <TerminalTabs />
                  </div>
                  <div className={styles.ptyStageGroup}>
                    {terminals.available ? (
                      <Button size="sm" variant="secondary" onClick={() => void openTerminal(active)}>
                        New PTY
                      </Button>
                    ) : null}
                    <Button size="sm" variant="ghost" onClick={togglePtyMode}>
                      Back to Chat (Ctrl+Shift+T)
                    </Button>
                  </div>
                </div>
                <div className={styles.ptyStageHost}>
                  {!terminals.available ? (
                    <p className={styles.quiet}>Integrated Witty VT PTY terminals require the native desktop bridge.</p>
                  ) : terminals.sessions.length > 0 ? (
                    <TerminalHost />
                  ) : (
                    <div className={styles.ptyStageEmpty}>
                      <p className={styles.quiet}>No active PTY terminal session for this thread.</p>
                      <Button size="sm" variant="primary" onClick={() => void openTerminal(active)}>
                        Start PTY Terminal
                      </Button>
                    </div>
                  )}
                </div>
                <NewSessionDialog />
              </section>
            ) : null}
          </>
        ) : requested && !loaded ? (
          <div className={styles.stageSkeleton} aria-label="Loading sessions">
            <Skeleton variant="line" lines={3} label="Loading sessions" />
            <Skeleton variant="card" height={96} />
          </div>
        ) : requested ? (
          <div className={styles.quiet} role="status">
            <p>This saved session is no longer available in this workspace.</p>
            <Button onClick={() => select(null)}>Return to sessions</Button>
          </div>
        ) : (
          <NewSession
            projects={startProjects}
            projectsLoading={universalProjectsQuery.isLoading}
            workspaceFallback={workspaceFallback}
            onChooseFolder={folders.choose}
            providers={providers.data ?? []}
            providersLoading={providers.isLoading}
            onRefreshProviders={() => {
              void bridge.providers({ refresh: true }).then(() => providers.refetch());
            }}
            defaults={{ project: params.get('project') ?? undefined }}
            onStarted={select}
            onStartTeamwork={(defaults) =>
              openTeamworkLauncher(
                {
                  initialPrompt: defaults.initialPrompt,
                  skipInterview: defaults.skipInterview,
                  project: defaults.project ?? params.get('project') ?? undefined,
                  providerId: defaults.providerId,
                  model: defaults.model,
                  reasoningEffort: defaults.reasoningEffort,
                  mode: defaults.mode,
                },
                true,
              )
            }
          />
        )}
      </div>
      {active && inspectorOpen ? (
        <Inspector
          thread={active}
          projectId={matchedProjectId}
          projectRepos={projectRepos}
          activeRepoPath={inspectedRepoPath}
          onSelectRepo={handleSelectRepo}
          tab={inspectorTab}
          onTabChange={setInspectorTab}
          onDiffLayoutChange={setDiffLayout}
          onSendAnnotationsPrompt={(prompt) =>
            dispatchPromptToFocusComposer({
              text: prompt,
              focusStore,
              threadId: active.id,
              focusComposer: true,
            })
          }
          onClose={() => setInspectorOpen(false)}
          teamworkSnapshot={teamwork.snapshot}
          teamworkLoading={teamwork.isLoading}
          teamworkError={teamwork.error}
          teamworkBaseUrl={teamwork.baseUrl}
          onStartNewTeamwork={() => openTeamworkLauncher(null, true)}
          onResumeInterview={() => openTeamworkLauncher(null, false)}
          onIntegrated={(response) => {
            setInspectorTab('changes');
            setInspectorOpen(true);
            if (response.total_conflicts > 0) {
              showError(
                `Integrated ${response.total_proposals} proposal(s) with ${response.total_conflicts} cross-member conflict(s). Review carefully.`,
              );
            }
          }}
          delegateTaskPrefill={delegateTaskPrefill}
          reviewTrigger={reviewTrigger}
        />
      ) : null}
      {active && previewOpen ? (
        <aside className={styles.previewSidebar} aria-label="Split browser preview">
          <BrowserPreviewPane threadId={active.id} onClose={() => setPreviewOpen(false)} />
        </aside>
      ) : null}
      <TeamworkModal
        open={teamworkModalOpen}
        onClose={() => setTeamworkModalOpen(false)}
        thread={active}
        snapshot={teamwork.snapshot}
        baseUrl={teamwork.baseUrl}
        projects={startProjects}
        workspaceFallback={workspaceFallback}
        onChooseFolder={folders.choose}
        providers={providers.data ?? []}
        onRefreshProviders={() => {
          void bridge?.providers({ refresh: true }).then(() => providers.refetch());
        }}
        defaults={teamworkDefaults}
        forceGoalEntry={teamworkForceGoal}
        onThreadCreated={(id) => select(id)}
        onLaunched={() => {
          setInspectorTab('teamwork');
          setInspectorOpen(true);
        }}
      />
      <SessionInsightsModals
        activeModal={activeModal?.modal ?? null}
        initialArg={activeModal?.initialArg}
        thread={active}
        events={activeTimeline.events}
        onClose={() => setActiveModal(null)}
        onSelectThread={select}
        onOpenCommandPalette={openCommandPalette}
      />
    </div>
  );
}

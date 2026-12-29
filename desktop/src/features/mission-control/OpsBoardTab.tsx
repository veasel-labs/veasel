import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { useBackend } from '../../data/backend';
import {
  useAddBoardIssueComment,
  useBoardIssueComments,
  useBoardIssues,
  useBoardWorkflow,
  useCreateBoardIssue,
  useDeleteBoardIssue,
  usePreviewBoardIssueTrigger,
  useScheduleBoardIssueWakeup,
  useTransitionBoardIssue,
  useUpdateBoardIssue,
} from '../../data/board';
import { useSharedFleets } from '../../data/enterprise';
import { useUniversalProjects } from '../../data/unified';
import {
  errorMessage,
  type BoardDeliveryMode,
  type BoardIssue,
  type BoardIssuePriority,
  type BoardIssueStatus,
} from '../../lib/api';
import { useSessionContext } from '../../shell/useSessionContext';
import {
  Button,
  ButtonRow,
  ConfirmAction,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  Pagination,
  Panel,
  Select,
  StatusBadge,
  TextArea,
  TextInput,
  usePagination,
  useReceipts,
  type Tone,
} from '../../ui';
import { Skeleton } from '../../ui/primitives';
import {
  applyComposerCompletion,
  detectComposerTrigger,
  filterComposerSuggestions,
  type ComposerSuggestionItem,
} from '../focus/composerMentions';
import { ComposerTriggerMenu } from '../focus/ComposerTriggerMenu';
import { AnalyticsSummary } from './AnalyticsSummary';
import styles from './missionControl.module.css';

const KANBAN_COLUMNS: ReadonlyArray<{ id: BoardIssueStatus; label: string }> = [
  { id: 'backlog', label: 'Backlog' },
  { id: 'todo', label: 'Todo' },
  { id: 'in_progress', label: 'In Progress' },
  { id: 'in_review', label: 'In Review' },
  { id: 'done', label: 'Done' },
];

const ALL_STATUSES: ReadonlyArray<{ id: BoardIssueStatus; label: string }> = [
  ...KANBAN_COLUMNS,
  { id: 'cancelled', label: 'Cancelled' },
];

const PRIORITIES: readonly BoardIssuePriority[] = ['urgent', 'high', 'medium', 'low', 'p0', 'p1', 'p2', 'p3'];

type BoardLayoutMode = 'board' | 'list' | 'table' | 'timeline';
type TableSortField = 'title' | 'status' | 'priority' | 'project_id' | 'assignee_preset_id' | 'updated_at';

interface SavedBoardView {
  id: string;
  name: string;
  viewMode: BoardLayoutMode;
  projectFilter: string;
  showCancelled: boolean;
}

const SAVED_VIEWS_KEY = 'veasel.board.savedViews';

const DELIVERY_MODE_OPTIONS: ReadonlyArray<{ value: BoardDeliveryMode; label: string }> = [
  { value: 'after_run', label: 'Queue after current run' },
  { value: 'add_to_run', label: 'Add to active run' },
  { value: 'restart', label: 'Stop & restart run' },
  { value: 'comment_only', label: 'Comment only (no wakeup)' },
];

function readSavedViews(): SavedBoardView[] {
  try {
    const raw = window.localStorage.getItem(SAVED_VIEWS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as SavedBoardView[]) : [];
  } catch {
    return [];
  }
}

function writeSavedViews(views: SavedBoardView[]): void {
  try {
    window.localStorage.setItem(SAVED_VIEWS_KEY, JSON.stringify(views));
  } catch {
    // ignore storage failures
  }
}

function priorityTone(priority: string): Tone {
  const p = priority.toLowerCase();
  if (p === 'urgent' || p === 'p0') return 'err';
  if (p === 'high' || p === 'p1') return 'warn';
  if (p === 'medium' || p === 'p2') return 'info';
  return 'idle';
}

function statusTone(status: string): Tone {
  const s = status.toLowerCase();
  if (s === 'done') return 'ok';
  if (s === 'in_progress' || s === 'in_review') return 'info';
  if (s === 'todo') return 'warn';
  return 'idle';
}

function formatIsoShort(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function OpsBoardTab() {
  const { client } = useBackend();
  const navigate = useNavigate();
  const { context, setContext, href } = useSessionContext();
  const { push: pushReceipt } = useReceipts();

  const [viewMode, setViewMode] = useState<BoardLayoutMode>('board');
  const projectFilter = context.project?.trim() ?? '';
  const [showCancelled, setShowCancelled] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [priorityFilter, setPriorityFilter] = useState<string>('all');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [showAnalytics, setShowAnalytics] = useState(false);
  const [selectedIssueId, setSelectedIssueId] = useState<string | null>(null);
  const [draggingIssueId, setDraggingIssueId] = useState<string | null>(null);
  const [dragOverColumn, setDragOverColumn] = useState<string | null>(null);
  const [tableSort, setTableSort] = useState<{ field: TableSortField; dir: 'asc' | 'desc' }>({
    field: 'updated_at',
    dir: 'desc',
  });
  const [savedViews, setSavedViews] = useState<SavedBoardView[]>(() => readSavedViews());
  const [saveViewName, setSaveViewName] = useState('');
  const [saveViewOpen, setSaveViewOpen] = useState(false);
  const [rejectionDraft, setRejectionDraft] = useState<{ issue: BoardIssue; nextStatus: BoardIssueStatus } | null>(
    null,
  );
  const [rejectionReason, setRejectionReason] = useState('');

  // Create modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [newProjectId, setNewProjectId] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newBody, setNewBody] = useState('');
  const [newStatus, setNewStatus] = useState<BoardIssueStatus>('todo');
  const [newPriority, setNewPriority] = useState<BoardIssuePriority>('medium');
  const [newAssignee, setNewAssignee] = useState('');

  // Drawer comment & wakeup state
  const [commentBody, setCommentBody] = useState('');
  const [commentCursor, setCommentCursor] = useState(0);
  const [mentionIdx, setMentionIdx] = useState(0);
  const [deliveryMode, setDeliveryMode] = useState<BoardDeliveryMode>('after_run');
  const [suppressedTargets, setSuppressedTargets] = useState<string[]>([]);
  const [wakeupReason, setWakeupReason] = useState('');
  const [wakeupAt, setWakeupAt] = useState('');

  const workflowQuery = useBoardWorkflow(projectFilter);
  const triggerPreviewQuery = usePreviewBoardIssueTrigger(selectedIssueId ?? '', commentBody, {
    enabled: Boolean(selectedIssueId && commentBody.includes('@')),
  });

  const projectsQuery = useUniversalProjects(context.workspace, {
    enabled: typeof client?.projects === 'function',
  });
  const projects = useMemo(
    () => (Array.isArray(projectsQuery.data?.projects) ? projectsQuery.data.projects : []),
    [projectsQuery.data],
  );
  const sharedFleetsQuery = useSharedFleets();
  const sharedFleets = useMemo(
    () => (Array.isArray(sharedFleetsQuery.data?.fleets) ? sharedFleetsQuery.data.fleets : []),
    [sharedFleetsQuery.data],
  );

  const issuesQuery = useBoardIssues({ project_id: projectFilter || undefined });
  const issues = useMemo(
    () => (Array.isArray(issuesQuery.data?.issues) ? issuesQuery.data.issues : []),
    [issuesQuery.data],
  );

  const createIssue = useCreateBoardIssue();
  const updateIssue = useUpdateBoardIssue();
  const transitionIssue = useTransitionBoardIssue();
  const deleteIssue = useDeleteBoardIssue();
  const addComment = useAddBoardIssueComment();
  const scheduleWakeup = useScheduleBoardIssueWakeup();

  const selectedIssue = useMemo(
    () => issues.find((iss) => iss.id === selectedIssueId) ?? null,
    [issues, selectedIssueId],
  );
  const commentsQuery = useBoardIssueComments(selectedIssue?.id ?? '', {
    enabled: Boolean(selectedIssue?.id),
  });
  const comments = Array.isArray(commentsQuery.data?.comments) ? commentsQuery.data.comments : [];
  const triggerTargets = Array.isArray(triggerPreviewQuery.data?.targets) ? triggerPreviewQuery.data.targets : [];

  const projectOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of projects) {
      map.set(p.id || p.name, p.name || p.id);
    }
    for (const iss of issues) {
      if (iss.project_id && !map.has(iss.project_id)) {
        map.set(iss.project_id, iss.project_id);
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [issues, projects]);

  const visibleColumns = useMemo(() => (showCancelled ? ALL_STATUSES : KANBAN_COLUMNS), [showCancelled]);

  const assigneeOptions = useMemo(() => {
    const set = new Set<string>();
    for (const iss of issues) {
      if (iss.assignee_preset_id) set.add(iss.assignee_preset_id);
    }
    return Array.from(set).sort();
  }, [issues]);

  const visibleIssues = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return issues.filter((iss) => {
      if (!showCancelled && iss.status === 'cancelled') return false;
      if (priorityFilter !== 'all' && iss.priority !== priorityFilter) return false;
      if (assigneeFilter === '__unassigned__' && iss.assignee_preset_id) return false;
      if (
        assigneeFilter !== 'all' &&
        assigneeFilter !== '__unassigned__' &&
        iss.assignee_preset_id !== assigneeFilter
      ) {
        return false;
      }
      if (viewMode !== 'board' && statusFilter !== 'all' && iss.status !== statusFilter) return false;
      if (!q) return true;
      return [iss.title, iss.id, iss.body, iss.project_id, iss.assignee_preset_id, iss.wakeup_reason]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });
  }, [assigneeFilter, issues, priorityFilter, searchQuery, showCancelled, statusFilter, viewMode]);

  const sortedTableIssues = useMemo(() => {
    const items = [...visibleIssues];
    const mult = tableSort.dir === 'asc' ? 1 : -1;
    items.sort((a, b) => {
      const av = String(a[tableSort.field] ?? '');
      const bv = String(b[tableSort.field] ?? '');
      return av.localeCompare(bv) * mult;
    });
    return items;
  }, [tableSort.dir, tableSort.field, visibleIssues]);

  const timelineIssues = useMemo(() => {
    return [...visibleIssues].sort((a, b) => {
      const at = Date.parse(a.wakeup_at || a.updated_at || a.created_at || '');
      const bt = Date.parse(b.wakeup_at || b.updated_at || b.created_at || '');
      if (Number.isFinite(at) && Number.isFinite(bt)) return at - bt;
      if (Number.isFinite(at)) return -1;
      if (Number.isFinite(bt)) return 1;
      return a.title.localeCompare(b.title);
    });
  }, [visibleIssues]);

  const filterResetKey = JSON.stringify([
    projectFilter,
    showCancelled,
    searchQuery.trim().toLowerCase(),
    priorityFilter,
    assigneeFilter,
    statusFilter,
    viewMode,
  ]);
  const tablePagination = usePagination(sortedTableIssues, 15, `${filterResetKey}:${tableSort.field}:${tableSort.dir}`);
  const listPagination = usePagination(visibleIssues, 12, filterResetKey);
  const timelinePagination = usePagination(timelineIssues, 12, filterResetKey);
  const commentsPagination = usePagination(comments, 10, selectedIssue?.id ?? '');

  const mentionItems = useMemo<ComposerSuggestionItem[]>(() => {
    const seen = new Map<string, ComposerSuggestionItem>();
    for (const f of sharedFleets) {
      const id = `squad:${f.slug}`;
      seen.set(id, {
        id: `fleet:${id}`,
        trigger: '@',
        category: 'agent',
        label: `@${id}`,
        detail: `${f.name} (squad)`,
        insertText: `@${id}`,
      });
    }
    for (const iss of issues) {
      if (iss.assignee_preset_id && !seen.has(iss.assignee_preset_id)) {
        seen.set(iss.assignee_preset_id, {
          id: `assignee:${iss.assignee_preset_id}`,
          trigger: '@',
          category: 'agent',
          label: `@${iss.assignee_preset_id}`,
          detail: 'assignee',
          insertText: `@${iss.assignee_preset_id}`,
        });
      }
    }
    for (const preset of ['reviewer', 'architect', 'implementer', 'security']) {
      if (!seen.has(preset)) {
        seen.set(preset, {
          id: `preset:${preset}`,
          trigger: '@',
          category: 'agent',
          label: `@${preset}`,
          detail: 'preset',
          insertText: `@${preset}`,
        });
      }
    }
    return [...seen.values()];
  }, [issues, sharedFleets]);

  const commentTrigger = useMemo(() => detectComposerTrigger(commentBody, commentCursor), [commentBody, commentCursor]);
  const mentionSuggestions = useMemo(() => {
    if (!commentTrigger || commentTrigger.trigger !== '@') return [] as ComposerSuggestionItem[];
    return filterComposerSuggestions(mentionItems, '@', commentTrigger.query);
  }, [commentTrigger, mentionItems]);

  useEffect(() => {
    setSuppressedTargets([]);
  }, [selectedIssueId]);

  useEffect(() => {
    if (!selectedIssueId) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !createOpen && !rejectionDraft) {
        setSelectedIssueId(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [createOpen, rejectionDraft, selectedIssueId]);

  const handleOpenCreate = () => {
    setNewProjectId(projectFilter || context.project || projectOptions[0]?.id || 'veasel');
    setCreateOpen(true);
  };

  const handleCreateSubmit = async () => {
    const title = newTitle.trim();
    const projectId = (newProjectId || 'veasel').trim();
    if (!title || !projectId) return;
    try {
      const res = await createIssue.mutateAsync({
        project_id: projectId,
        title,
        body: newBody.trim() || undefined,
        status: newStatus,
        priority: newPriority,
        assignee_preset_id: newAssignee.trim() || undefined,
      });
      setCreateOpen(false);
      setNewTitle('');
      setNewBody('');
      setNewAssignee('');
      setSelectedIssueId(res.issue.id);
      pushReceipt({
        tone: 'ok',
        title: `Created board issue "${res.issue.title}"`,
        detail: `${res.issue.project_id} · ${res.issue.status}`,
      });
    } catch (err) {
      pushReceipt({ tone: 'err', title: 'Failed to create issue', detail: errorMessage(err) });
    }
  };

  const executeTransition = async (issue: BoardIssue, nextStatus: BoardIssueStatus, reasonNote?: string) => {
    if (issue.status === nextStatus) return;
    try {
      const trimmedReason = reasonNote?.trim();
      const res =
        typeof client?.transitionBoardIssue === 'function'
          ? await transitionIssue.mutateAsync({
              issueId: issue.id,
              input: {
                to_status: nextStatus,
                outcome: trimmedReason ? 'reject' : undefined,
                reason: trimmedReason || undefined,
              },
            })
          : await updateIssue.mutateAsync({
              id: issue.id,
              patch: { status: nextStatus },
            });
      if (trimmedReason) {
        await addComment.mutateAsync({
          issueId: issue.id,
          input: {
            body: `Transition (${issue.status} -> ${nextStatus}): ${trimmedReason}`,
            author_kind: 'human',
            author_id: 'operator',
          },
        });
      }
      pushReceipt({
        tone: res.wakeup_triggered ? 'info' : 'ok',
        title: `Moved "${issue.title}" to ${nextStatus.replace('_', ' ')}`,
        detail: res.wakeup_triggered ? 'Agent wakeup dispatched' : undefined,
      });
    } catch (err) {
      pushReceipt({ tone: 'err', title: 'Failed to update issue status', detail: errorMessage(err) });
    }
  };

  const handleTransition = async (issue: BoardIssue, nextStatus: BoardIssueStatus) => {
    if (issue.status === nextStatus) return;
    const step = (Array.isArray(workflowQuery.data?.workflow?.steps) ? workflowQuery.data.workflow.steps : []).find(
      (s) => s.status === issue.status,
    );
    const isRejection =
      step?.on_reject_status === nextStatus || (issue.status === 'in_review' && nextStatus === 'in_progress');
    if (isRejection) {
      setRejectionDraft({ issue, nextStatus });
      setRejectionReason('');
      return;
    }
    await executeTransition(issue, nextStatus);
  };

  const handlePriorityChange = async (issue: BoardIssue, nextPriority: BoardIssuePriority) => {
    if (issue.priority === nextPriority) return;
    try {
      await updateIssue.mutateAsync({
        id: issue.id,
        patch: { priority: nextPriority },
      });
      pushReceipt({
        tone: 'ok',
        title: `Updated "${issue.title}" priority to ${nextPriority}`,
      });
    } catch (err) {
      pushReceipt({ tone: 'err', title: 'Failed to update issue priority', detail: errorMessage(err) });
    }
  };

  const handleAddComment = async () => {
    if (!selectedIssue || !commentBody.trim()) return;
    try {
      const res = await addComment.mutateAsync({
        issueId: selectedIssue.id,
        input: {
          body: commentBody.trim(),
          author_kind: 'human',
          author_id: 'operator',
          delivery_mode: deliveryMode,
          ...(suppressedTargets.length > 0 ? { suppress_targets: suppressedTargets } : {}),
        },
      });
      setCommentBody('');
      setSuppressedTargets([]);
      const commentMentions = Array.isArray(res.comment?.mentions) ? res.comment.mentions : [];
      pushReceipt({
        tone: res.wakeup_triggered ? 'info' : 'ok',
        title: 'Added issue comment',
        detail: res.wakeup_triggered
          ? `Mention wakeup triggered (${commentMentions.map((m) => `@${m}`).join(', ')})`
          : undefined,
      });
    } catch (err) {
      pushReceipt({ tone: 'err', title: 'Failed to post comment', detail: errorMessage(err) });
    }
  };

  const handleSaveView = () => {
    const name = saveViewName.trim();
    if (!name) return;
    const next: SavedBoardView[] = [
      ...savedViews,
      {
        id: `view-${Date.now()}`,
        name,
        viewMode,
        projectFilter,
        showCancelled,
      },
    ];
    setSavedViews(next);
    writeSavedViews(next);
    setSaveViewName('');
    setSaveViewOpen(false);
    pushReceipt({ tone: 'ok', title: `Saved view "${name}"` });
  };

  const applySavedView = (view: SavedBoardView) => {
    setViewMode(view.viewMode);
    setContext({ project: view.projectFilter });
    setShowCancelled(view.showCancelled);
  };

  const deleteSavedView = (id: string) => {
    const next = savedViews.filter((v) => v.id !== id);
    setSavedViews(next);
    writeSavedViews(next);
  };

  const handleScheduleWakeup = async () => {
    if (!selectedIssue) return;
    try {
      const res = await scheduleWakeup.mutateAsync({
        issueId: selectedIssue.id,
        input: {
          wakeup_at: wakeupAt.trim() || undefined,
          wakeup_reason: wakeupReason.trim() || 'manual_wakeup',
        },
      });
      setWakeupReason('');
      setWakeupAt('');
      pushReceipt({
        tone: 'info',
        title: `Wakeup scheduled for "${res.issue.title}"`,
        detail: res.issue.wakeup_reason || formatIsoShort(res.issue.wakeup_at),
      });
    } catch (err) {
      pushReceipt({ tone: 'err', title: 'Failed to schedule wakeup', detail: errorMessage(err) });
    }
  };

  const handleDeleteIssue = async (issue: BoardIssue) => {
    try {
      await deleteIssue.mutateAsync(issue.id);
      if (selectedIssueId === issue.id) setSelectedIssueId(null);
      pushReceipt({ tone: 'warn', title: `Deleted issue "${issue.title}"` });
    } catch (err) {
      pushReceipt({ tone: 'err', title: 'Failed to delete issue', detail: errorMessage(err) });
    }
  };

  const handleStartFocusForIssue = (issue: BoardIssue) => {
    if (issue.project_id) {
      setContext({ project: issue.project_id });
    }
    if (issue.linked_session_id) {
      navigate(href('/focus', { thread: issue.linked_session_id, project: issue.project_id || undefined }));
      return;
    }
    navigate(href('/focus', { project: issue.project_id || undefined }));
  };

  return (
    <div className={styles.subView}>
      <div className={styles.toolbar}>
        <div className={styles.toolbarLeft}>
          <div className={styles.segmented} role="group" aria-label="Board layout mode">
            <button
              type="button"
              className={styles.segmentedBtn}
              data-active={viewMode === 'board'}
              onClick={() => setViewMode('board')}
            >
              Board
            </button>
            <button
              type="button"
              className={styles.segmentedBtn}
              data-active={viewMode === 'list'}
              onClick={() => setViewMode('list')}
            >
              List
            </button>
            <button
              type="button"
              className={styles.segmentedBtn}
              data-active={viewMode === 'table'}
              onClick={() => setViewMode('table')}
            >
              Table
            </button>
            <button
              type="button"
              className={styles.segmentedBtn}
              data-active={viewMode === 'timeline'}
              onClick={() => setViewMode('timeline')}
            >
              Timeline
            </button>
          </div>
          <button
            type="button"
            className={styles.filterBtn}
            data-active={showCancelled}
            aria-pressed={showCancelled}
            onClick={() => setShowCancelled((prev) => !prev)}
          >
            {showCancelled ? 'Hide Cancelled' : 'Show Cancelled'}
          </button>
          <input
            type="search"
            aria-label="Search board issues"
            className={styles.searchInput}
            placeholder="Search issues..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          <select
            aria-label="Filter by priority"
            className={styles.compactSelect}
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
          >
            <option value="all">All priorities</option>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by assignee"
            className={styles.compactSelect}
            value={assigneeFilter}
            onChange={(e) => setAssigneeFilter(e.target.value)}
          >
            <option value="all">All assignees</option>
            <option value="__unassigned__">Unassigned</option>
            {assigneeOptions.map((a) => (
              <option key={a} value={a}>
                @{a}
              </option>
            ))}
          </select>
          {viewMode !== 'board' ? (
            <select
              aria-label="Filter by status"
              className={styles.compactSelect}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="all">All statuses</option>
              {ALL_STATUSES.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.label}
                </option>
              ))}
            </select>
          ) : null}
        </div>
        <div className={styles.toolbarRight}>
          <Button size="sm" variant="ghost" onClick={() => setSaveViewOpen((v) => !v)}>
            Save View
          </Button>
          <Button
            size="sm"
            variant={showAnalytics ? 'secondary' : 'ghost'}
            aria-pressed={showAnalytics}
            onClick={() => setShowAnalytics((v) => !v)}
          >
            Analytics
          </Button>
          <StatusBadge tone="idle" label={`${visibleIssues.length} issues`} />
          <Button size="sm" variant="primary" disabled={!client} onClick={handleOpenCreate}>
            + New Issue
          </Button>
        </div>
      </div>

      {savedViews.length > 0 || saveViewOpen ? (
        <div className={styles.savedViewsBar} aria-label="Saved board views">
          {savedViews.map((view) => (
            <div key={view.id} className={styles.savedViewChip}>
              <button type="button" className={styles.savedViewBtn} onClick={() => applySavedView(view)}>
                {view.name} ({view.viewMode})
              </button>
              <button
                type="button"
                className={styles.savedViewRemove}
                aria-label={`Delete saved view ${view.name}`}
                onClick={() => deleteSavedView(view.id)}
              >
                ×
              </button>
            </div>
          ))}
          {saveViewOpen ? (
            <div className={styles.savedViewForm}>
              <input
                type="text"
                aria-label="Saved view name"
                placeholder="View name..."
                value={saveViewName}
                onChange={(e) => setSaveViewName(e.target.value)}
              />
              <Button size="sm" variant="primary" disabled={!saveViewName.trim()} onClick={handleSaveView}>
                Save
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {showAnalytics ? <AnalyticsSummary projectId={projectFilter || undefined} /> : null}

      {issuesQuery.isLoading ? (
        <div className={styles.kanbanGrid} aria-label="Loading Ops Board">
          {KANBAN_COLUMNS.map((col) => (
            <div key={col.id} className={styles.kanbanColumn}>
              <div className={styles.kanbanColumnHeader}>
                <span>{col.label}</span>
              </div>
              <Skeleton variant="card" height={72} />
              <Skeleton variant="card" height={72} />
            </div>
          ))}
        </div>
      ) : issuesQuery.isError ? (
        <ErrorState
          title="Could not load Ops Board"
          error={issuesQuery.error}
          onRetry={() => void issuesQuery.refetch()}
        />
      ) : viewMode === 'board' ? (
        <div className={styles.kanbanGrid} data-cols={visibleColumns.length}>
          {visibleColumns.map((col) => {
            const colIssues = visibleIssues.filter((iss) => iss.status === col.id);
            return (
              <section
                key={col.id}
                className={styles.kanbanColumn}
                data-drag-over={dragOverColumn === col.id || undefined}
                aria-label={`${col.label} column`}
                onDragOver={(event) => {
                  event.preventDefault();
                  setDragOverColumn(col.id);
                }}
                onDragLeave={() => {
                  if (dragOverColumn === col.id) setDragOverColumn(null);
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  setDragOverColumn(null);
                  const droppedId = event.dataTransfer?.getData('text/plain') || draggingIssueId;
                  setDraggingIssueId(null);
                  const issue = issues.find((item) => item.id === droppedId);
                  if (issue && issue.status !== col.id) {
                    void handleTransition(issue, col.id);
                  }
                }}
              >
                <header className={styles.kanbanColumnHeader}>
                  <span className={styles.kanbanColumnTitle}>{col.label}</span>
                  <span className={styles.kanbanCount}>{colIssues.length}</span>
                </header>
                <div className={styles.kanbanCards}>
                  {colIssues.length === 0 ? (
                    <p className={styles.kanbanEmpty}>No issues</p>
                  ) : (
                    colIssues.map((issue) => (
                      <article
                        key={issue.id}
                        draggable
                        onDragStart={(event) => {
                          setDraggingIssueId(issue.id);
                          event.dataTransfer?.setData('text/plain', issue.id);
                        }}
                        onDragEnd={() => {
                          setDraggingIssueId(null);
                          setDragOverColumn(null);
                        }}
                        className={styles.issueCard}
                        data-selected={selectedIssueId === issue.id}
                      >
                        <div className={styles.issueCardTop}>
                          <StatusBadge tone={priorityTone(issue.priority)} label={issue.priority} />
                          {issue.wakeup_at ? <StatusBadge tone="info" label="Wakeup" live /> : null}
                          <span className={styles.issueProjectTag}>{issue.project_id}</span>
                        </div>
                        <button
                          type="button"
                          className={styles.issueTitleBtn}
                          onClick={() => setSelectedIssueId(issue.id)}
                        >
                          {issue.title}
                        </button>
                        <div className={styles.issueCardFooter}>
                          {issue.assignee_preset_id ? (
                            <span className={styles.mono}>
                              {issue.assignee_preset_id.startsWith('squad:')
                                ? `@${issue.assignee_preset_id}`
                                : `@${issue.assignee_preset_id}`}
                            </span>
                          ) : (
                            <span className={styles.issueMuted}>Unassigned</span>
                          )}
                          {issue.wakeup_reason?.toLowerCase().includes('block') ||
                          issue.body?.toLowerCase().includes('depends on') ? (
                            <StatusBadge tone="warn" label="depends" />
                          ) : null}
                          <select
                            aria-label={`Move ${issue.title} status`}
                            className={styles.cardStatusSelect}
                            value={issue.status}
                            disabled={updateIssue.isPending}
                            onChange={(event) => void handleTransition(issue, event.target.value as BoardIssueStatus)}
                          >
                            {ALL_STATUSES.map((st) => (
                              <option key={st.id} value={st.id}>
                                {st.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      </article>
                    ))
                  )}
                </div>
              </section>
            );
          })}
        </div>
      ) : viewMode === 'table' ? (
        <Panel title="Ops Board Table" meta={`${sortedTableIssues.length} issue(s)`}>
          <div className={styles.boardTableWrap}>
            <table className={styles.boardTable} aria-label="Ops Board table">
              <thead>
                <tr>
                  {(
                    [
                      ['title', 'Title'],
                      ['status', 'Status'],
                      ['priority', 'Priority'],
                      ['project_id', 'Project'],
                      ['assignee_preset_id', 'Assignee'],
                      ['updated_at', 'Updated'],
                    ] as const
                  ).map(([field, label]) => (
                    <th key={field}>
                      <button
                        type="button"
                        className={styles.tableSortBtn}
                        onClick={() =>
                          setTableSort((prev) => ({
                            field,
                            dir: prev.field === field && prev.dir === 'asc' ? 'desc' : 'asc',
                          }))
                        }
                      >
                        {label} {tableSort.field === field ? (tableSort.dir === 'asc' ? '↑' : '↓') : ''}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {tablePagination.pageItems.map((issue) => (
                  <tr key={issue.id} data-selected={selectedIssueId === issue.id || undefined}>
                    <td>
                      <button
                        type="button"
                        className={styles.inlineLinkBtn}
                        onClick={() => setSelectedIssueId(issue.id)}
                      >
                        {issue.title}
                      </button>
                    </td>
                    <td>
                      <StatusBadge tone={statusTone(issue.status)} label={issue.status.replace('_', ' ')} />
                    </td>
                    <td>
                      <StatusBadge tone={priorityTone(issue.priority)} label={issue.priority} />
                    </td>
                    <td className={styles.mono}>{issue.project_id}</td>
                    <td className={styles.mono}>
                      {issue.assignee_preset_id ? `@${issue.assignee_preset_id}` : 'Unassigned'}
                    </td>
                    <td className={styles.mono}>{formatIsoShort(issue.updated_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination pagination={tablePagination} label="Ops Board table" itemName="issue" />
        </Panel>
      ) : viewMode === 'timeline' ? (
        <Panel title="Wakeup & Schedule Timeline" meta="Chronological date and wakeup span view">
          {timelineIssues.length === 0 ? (
            <EmptyState title="No scheduled or active issues in timeline." icon="mission" />
          ) : (
            <>
              <ul className={styles.boardTimelineList} aria-label="Ops Board schedule timeline">
                {timelinePagination.pageItems.map((issue) => {
                  const spanDate = issue.wakeup_at || issue.updated_at || issue.created_at;
                  return (
                    <li key={issue.id} className={styles.boardTimelineRow}>
                      <div className={styles.boardTimelineStamp}>
                        <span className={styles.mono}>{formatIsoShort(spanDate) || 'Unscheduled'}</span>
                        {issue.wakeup_at ? <StatusBadge tone="info" label="Wakeup" live /> : null}
                      </div>
                      <div className={styles.boardTimelineBar}>
                        <button
                          type="button"
                          className={styles.inlineLinkBtn}
                          onClick={() => setSelectedIssueId(issue.id)}
                        >
                          {issue.title}
                        </button>
                        <div className={styles.rowTitleLine}>
                          <StatusBadge tone={statusTone(issue.status)} label={issue.status.replace('_', ' ')} />
                          <StatusBadge tone={priorityTone(issue.priority)} label={issue.priority} />
                          {issue.wakeup_reason ? <span className={styles.rowDetail}>{issue.wakeup_reason}</span> : null}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
              <Pagination pagination={timelinePagination} label="Ops Board timeline" itemName="issue" />
            </>
          )}
        </Panel>
      ) : (
        <Panel title="Ops Board Issues" meta={`${visibleIssues.length} issue(s)`}>
          {visibleIssues.length === 0 ? (
            <EmptyState
              title="No board issues yet."
              icon="mission"
              action={
                <Button size="sm" variant="primary" onClick={handleOpenCreate}>
                  + New Issue
                </Button>
              }
            >
              Create an operational issue to coordinate agent wakeups, priorities, and linked Focus sessions.
            </EmptyState>
          ) : (
            <div className={styles.list}>
              {listPagination.pageItems.map((issue) => (
                <div key={issue.id} className={styles.rowCard}>
                  <div className={styles.rowMain}>
                    <div className={styles.rowTitleLine}>
                      <StatusBadge tone={statusTone(issue.status)} label={issue.status.replace('_', ' ')} />
                      <StatusBadge tone={priorityTone(issue.priority)} label={issue.priority} />
                      <button
                        type="button"
                        className={styles.inlineLinkBtn}
                        onClick={() => setSelectedIssueId(issue.id)}
                      >
                        {issue.title}
                      </button>
                      {issue.wakeup_at ? <StatusBadge tone="info" label="Wakeup" live /> : null}
                    </div>
                    <span className={styles.rowDetail}>
                      {issue.project_id}
                      {issue.assignee_preset_id ? ` · @${issue.assignee_preset_id}` : ''}
                      {issue.wakeup_at ? ` · wakeup ${formatIsoShort(issue.wakeup_at)}` : ''}
                    </span>
                  </div>
                  <div className={styles.rowActions}>
                    <select
                      aria-label={`Move ${issue.title} status`}
                      className={styles.compactSelect}
                      value={issue.status}
                      disabled={updateIssue.isPending}
                      onChange={(event) => void handleTransition(issue, event.target.value as BoardIssueStatus)}
                    >
                      {ALL_STATUSES.map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.label}
                        </option>
                      ))}
                    </select>
                    <Button size="sm" variant="secondary" onClick={() => setSelectedIssueId(issue.id)}>
                      Inspect
                    </Button>
                  </div>
                </div>
              ))}
              <Pagination pagination={listPagination} label="Ops Board issues" itemName="issue" />
            </div>
          )}
        </Panel>
      )}

      {/* Slide-over Issue Detail Drawer */}
      {selectedIssue ? (
        <div className={styles.issueDrawerBackdrop}>
          <button
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            className={styles.issueDrawerDismiss}
            onClick={() => setSelectedIssueId(null)}
          />
          <aside
            className={styles.issueDrawer}
            role="dialog"
            aria-modal="false"
            aria-label={`Issue details: ${selectedIssue.title}`}
          >
            <header className={styles.issueDrawerHeader}>
              <div className={styles.issueDrawerTitleWrap}>
                <div className={styles.rowTitleLine}>
                  <StatusBadge tone={statusTone(selectedIssue.status)} label={selectedIssue.status.replace('_', ' ')} />
                  <StatusBadge tone={priorityTone(selectedIssue.priority)} label={selectedIssue.priority} />
                  {selectedIssue.wakeup_at ? <StatusBadge tone="info" label="Wakeup" live /> : null}
                </div>
                <h2 className={styles.issueDrawerTitle}>{selectedIssue.title}</h2>
                <span className={styles.mono}>
                  {selectedIssue.project_id} · {selectedIssue.id}
                </span>
              </div>
              <ButtonRow>
                <Button size="sm" variant="primary" onClick={() => handleStartFocusForIssue(selectedIssue)}>
                  Start Focus Session for Issue
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setSelectedIssueId(null)}>
                  Close
                </Button>
              </ButtonRow>
            </header>

            <div className={styles.issueDrawerBody}>
              <div className={styles.drawerSection}>
                <div className={styles.formGrid}>
                  <Field label="Status">
                    {(control) => (
                      <Select
                        {...control}
                        value={selectedIssue.status}
                        onChange={(event) =>
                          void handleTransition(selectedIssue, event.target.value as BoardIssueStatus)
                        }
                      >
                        {ALL_STATUSES.map((st) => (
                          <option key={st.id} value={st.id}>
                            {st.label}
                          </option>
                        ))}
                      </Select>
                    )}
                  </Field>
                  <Field label="Priority">
                    {(control) => (
                      <Select
                        {...control}
                        value={selectedIssue.priority}
                        onChange={(event) =>
                          void handlePriorityChange(selectedIssue, event.target.value as BoardIssuePriority)
                        }
                      >
                        {PRIORITIES.map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </Select>
                    )}
                  </Field>
                </div>

                <div className={styles.descriptionBox}>
                  <span className={styles.drawerLabel}>Description</span>
                  <p className={styles.descriptionText}>
                    {selectedIssue.body || 'No description provided for this issue.'}
                  </p>
                </div>

                {selectedIssue.wakeup_at ? (
                  <div className={styles.wakeupCallout}>
                    <span>
                      Scheduled wakeup: <strong>{formatIsoShort(selectedIssue.wakeup_at)}</strong>
                      {selectedIssue.wakeup_reason ? ` (${selectedIssue.wakeup_reason})` : ''}
                    </span>
                  </div>
                ) : null}
              </div>

              <div className={styles.drawerSection}>
                <span className={styles.drawerLabel}>Schedule Wakeup</span>
                <div className={styles.formGrid}>
                  <Field label="Wakeup reason">
                    {(control) => (
                      <TextInput
                        {...control}
                        value={wakeupReason}
                        placeholder="manual_wakeup or follow_up"
                        onChange={(event) => setWakeupReason(event.target.value)}
                      />
                    )}
                  </Field>
                  <Field label="Timestamp (RFC 3339 optional)">
                    {(control) => (
                      <TextInput
                        {...control}
                        mono
                        value={wakeupAt}
                        placeholder="RFC 3339 (blank = now)"
                        onChange={(event) => setWakeupAt(event.target.value)}
                      />
                    )}
                  </Field>
                </div>
                <ButtonRow>
                  <Button
                    size="sm"
                    variant="secondary"
                    busy={scheduleWakeup.isPending}
                    onClick={() => void handleScheduleWakeup()}
                  >
                    Schedule Wakeup
                  </Button>
                  <ConfirmAction
                    label="Delete Issue"
                    size="sm"
                    variant="danger"
                    title={`Delete issue "${selectedIssue.title}"?`}
                    description="Permanently deletes this Ops Board issue and its comment history."
                    confirmLabel="Delete issue"
                    busy={deleteIssue.isPending}
                    onConfirm={() => void handleDeleteIssue(selectedIssue)}
                  />
                </ButtonRow>
              </div>

              <div className={styles.drawerSection}>
                <span className={styles.drawerLabel}>Comments Timeline ({comments.length})</span>
                {commentsQuery.isLoading ? (
                  <Skeleton variant="row" />
                ) : comments.length === 0 ? (
                  <p className={styles.emptyNote}>No comments yet. Mention `@preset` to dispatch a wakeup.</p>
                ) : (
                  <>
                    <ul className={styles.commentList}>
                      {commentsPagination.pageItems.map((comment) => {
                        const commentMentions = Array.isArray(comment.mentions) ? comment.mentions : [];
                        return (
                          <li key={comment.id} className={styles.commentItem}>
                            <div className={styles.commentMeta}>
                              <strong>{comment.author_id || comment.author_kind}</strong>
                              <span className={styles.mono}>{formatIsoShort(comment.created_at)}</span>
                            </div>
                            <p className={styles.commentBody}>{comment.body}</p>
                            {comment.read_by_agent_at ? (
                              <span className={styles.readReceiptBadge}>
                                Read by agent {formatIsoShort(comment.read_by_agent_at)}
                              </span>
                            ) : null}
                            {commentMentions.length > 0 ? (
                              <div className={styles.mentionRow}>
                                {commentMentions.map((m) => (
                                  <span key={m} className={styles.mentionChip}>
                                    @{m}
                                  </span>
                                ))}
                              </div>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                    <Pagination pagination={commentsPagination} label="Issue comments" itemName="comment" compact />
                  </>
                )}

                <div className={styles.commentComposerWrap}>
                  <ComposerTriggerMenu
                    open={Boolean(commentTrigger && commentTrigger.trigger === '@' && mentionSuggestions.length > 0)}
                    trigger="@"
                    query={commentTrigger?.query ?? ''}
                    items={mentionSuggestions}
                    activeIndex={Math.min(mentionIdx, Math.max(0, mentionSuggestions.length - 1))}
                    onHover={setMentionIdx}
                    onSelect={(item: ComposerSuggestionItem) => {
                      if (!commentTrigger) return;
                      const applied = applyComposerCompletion(commentBody, commentTrigger, item);
                      setCommentBody(applied.nextText);
                      setCommentCursor(applied.nextCursor);
                      setMentionIdx(0);
                    }}
                  />
                  <Field label="Add comment">
                    {(control) => (
                      <TextArea
                        {...control}
                        rows={3}
                        value={commentBody}
                        placeholder="Leave an update or @mention an agent preset..."
                        onChange={(event) => {
                          setCommentBody(event.target.value);
                          setCommentCursor(event.target.selectionStart ?? event.target.value.length);
                          setMentionIdx(0);
                        }}
                        onSelect={(event) => setCommentCursor(event.currentTarget.selectionStart ?? commentBody.length)}
                        onKeyDown={(event) => {
                          if (commentTrigger?.trigger === '@' && mentionSuggestions.length > 0) {
                            if (event.key === 'ArrowDown') {
                              event.preventDefault();
                              setMentionIdx((i) => (i + 1) % mentionSuggestions.length);
                            } else if (event.key === 'ArrowUp') {
                              event.preventDefault();
                              setMentionIdx((i) => (i - 1 + mentionSuggestions.length) % mentionSuggestions.length);
                            } else if (event.key === 'Enter' && !event.shiftKey) {
                              const picked = mentionSuggestions[Math.min(mentionIdx, mentionSuggestions.length - 1)];
                              if (picked) {
                                event.preventDefault();
                                const applied = applyComposerCompletion(commentBody, commentTrigger, picked);
                                setCommentBody(applied.nextText);
                                setCommentCursor(applied.nextCursor);
                              }
                            }
                          }
                        }}
                      />
                    )}
                  </Field>
                </div>

                {triggerTargets.length > 0 ? (
                  <div className={styles.triggerPreviewBox} aria-label="Trigger preview">
                    <span className={styles.drawerLabel}>Trigger preview</span>
                    <ul className={styles.triggerPreviewList}>
                      {triggerTargets.map((target) => {
                        const suppressed = suppressedTargets.includes(target.id);
                        return (
                          <li key={target.id} className={styles.triggerPreviewRow}>
                            <label className={styles.checkboxLabel}>
                              <input
                                type="checkbox"
                                checked={!suppressed && target.will_trigger}
                                onChange={(e) => {
                                  if (!e.target.checked) {
                                    setSuppressedTargets((prev) =>
                                      prev.includes(target.id) ? prev : [...prev, target.id],
                                    );
                                  } else {
                                    setSuppressedTargets((prev) => prev.filter((id) => id !== target.id));
                                  }
                                }}
                              />
                              <span>
                                Wake @{target.name} ({target.kind})
                              </span>
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ) : null}

                <div className={styles.commentFooterRow}>
                  <label className={styles.inlineFilter}>
                    <span className={styles.inlineFilterLabel}>Delivery</span>
                    <select
                      aria-label="Active run delivery mode"
                      className={styles.compactSelect}
                      value={deliveryMode}
                      onChange={(e) => setDeliveryMode(e.target.value as BoardDeliveryMode)}
                    >
                      {DELIVERY_MODE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={!commentBody.trim()}
                    busy={addComment.isPending}
                    onClick={() => void handleAddComment()}
                  >
                    Post Comment
                  </Button>
                </div>
              </div>
            </div>
          </aside>
        </div>
      ) : null}

      {/* Create Issue Dialog */}
      <Dialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New Ops Board Issue"
        footer={
          <ButtonRow>
            <Button size="sm" variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={!newTitle.trim() || !newProjectId.trim()}
              busy={createIssue.isPending}
              onClick={() => void handleCreateSubmit()}
            >
              Create Issue
            </Button>
          </ButtonRow>
        }
      >
        <div className={styles.list}>
          <Field label="Title">
            {(control) => (
              <TextInput
                {...control}
                required
                value={newTitle}
                placeholder="Investigate CI latency spike on Linux runner"
                onChange={(event) => setNewTitle(event.target.value)}
              />
            )}
          </Field>
          <div className={styles.formGrid}>
            <Field label="Project ID">
              {(control) => (
                <TextInput
                  {...control}
                  mono
                  value={newProjectId}
                  placeholder="veasel"
                  onChange={(event) => setNewProjectId(event.target.value)}
                />
              )}
            </Field>
            <Field label="Status">
              {(control) => (
                <Select
                  {...control}
                  value={newStatus}
                  onChange={(event) => setNewStatus(event.target.value as BoardIssueStatus)}
                >
                  {ALL_STATUSES.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.label}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Priority">
              {(control) => (
                <Select
                  {...control}
                  value={newPriority}
                  onChange={(event) => setNewPriority(event.target.value as BoardIssuePriority)}
                >
                  {PRIORITIES.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Assignee Preset or @squad:<slug> (optional)">
              {(control) => (
                <div className={styles.list}>
                  <TextInput
                    {...control}
                    mono
                    value={newAssignee}
                    placeholder="reviewer or squad:security-review"
                    onChange={(event) => setNewAssignee(event.target.value)}
                  />
                  {sharedFleets.length > 0 ? (
                    <Select
                      aria-label="Quick assign shared squad"
                      value={newAssignee.startsWith('squad:') ? newAssignee : ''}
                      onChange={(e) => {
                        if (e.target.value) setNewAssignee(e.target.value);
                      }}
                    >
                      <option value="">Assign shared squad...</option>
                      {sharedFleets.map((f) => (
                        <option key={f.id} value={`squad:${f.slug}`}>
                          @squad:{f.slug} ({f.name})
                        </option>
                      ))}
                    </Select>
                  ) : null}
                </div>
              )}
            </Field>
          </div>
          <Field label="Description">
            {(control) => (
              <TextArea
                {...control}
                rows={4}
                value={newBody}
                placeholder="Context, acceptance criteria, or repro steps..."
                onChange={(event) => setNewBody(event.target.value)}
              />
            )}
          </Field>
        </div>
      </Dialog>

      <Dialog
        open={Boolean(rejectionDraft)}
        onClose={() => setRejectionDraft(null)}
        title="Return issue to In Progress"
        description={
          rejectionDraft
            ? `Record a reason for moving "${rejectionDraft.issue.title}" back from ${rejectionDraft.issue.status.replace('_', ' ')} to ${rejectionDraft.nextStatus.replace('_', ' ')}.`
            : undefined
        }
        footer={
          <ButtonRow>
            <Button size="sm" variant="ghost" onClick={() => setRejectionDraft(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                if (!rejectionDraft) return;
                const { issue, nextStatus } = rejectionDraft;
                setRejectionDraft(null);
                void executeTransition(issue, nextStatus, rejectionReason);
              }}
            >
              Confirm Rejection
            </Button>
          </ButtonRow>
        }
      >
        <Field label="Rejection reason (optional)">
          {(control) => (
            <TextArea
              {...control}
              rows={3}
              value={rejectionReason}
              placeholder="Explain what needs revision..."
              onChange={(e) => setRejectionReason(e.target.value)}
            />
          )}
        </Field>
      </Dialog>
    </div>
  );
}

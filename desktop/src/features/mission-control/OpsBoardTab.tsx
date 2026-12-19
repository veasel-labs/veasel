import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { useBackend } from '../../data/backend';
import {
  useAddBoardIssueComment,
  useBoardIssueComments,
  useBoardIssues,
  useCreateBoardIssue,
  useDeleteBoardIssue,
  useScheduleBoardIssueWakeup,
  useUpdateBoardIssue,
} from '../../data/board';
import { useSharedFleets } from '../../data/enterprise';
import { useUniversalProjects } from '../../data/unified';
import { errorMessage, type BoardIssue, type BoardIssuePriority, type BoardIssueStatus } from '../../lib/api';
import { useSessionContext } from '../../shell/useSessionContext';
import {
  Button,
  ButtonRow,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  Panel,
  Select,
  StatusBadge,
  TextArea,
  TextInput,
  useReceipts,
  type Tone,
} from '../../ui';
import { Skeleton } from '../../ui/primitives';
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

  const [viewMode, setViewMode] = useState<'board' | 'list'>('board');
  const [projectFilter, setProjectFilter] = useState<string>('');
  const [showCancelled, setShowCancelled] = useState(false);
  const [selectedIssueId, setSelectedIssueId] = useState<string | null>(null);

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
  const [wakeupReason, setWakeupReason] = useState('');
  const [wakeupAt, setWakeupAt] = useState('');

  const projectsQuery = useUniversalProjects(context.workspace, {
    enabled: typeof client?.projects === 'function',
  });
  const projects = useMemo(() => projectsQuery.data?.projects ?? [], [projectsQuery.data]);
  const sharedFleetsQuery = useSharedFleets();
  const sharedFleets = useMemo(() => sharedFleetsQuery.data?.fleets ?? [], [sharedFleetsQuery.data]);

  const issuesQuery = useBoardIssues({ project_id: projectFilter || undefined });
  const issues = useMemo(() => issuesQuery.data?.issues ?? [], [issuesQuery.data]);

  const createIssue = useCreateBoardIssue();
  const updateIssue = useUpdateBoardIssue();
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
  const comments = commentsQuery.data?.comments ?? [];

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

  const visibleIssues = useMemo(
    () => (showCancelled ? issues : issues.filter((iss) => iss.status !== 'cancelled')),
    [issues, showCancelled],
  );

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

  const handleTransition = async (issue: BoardIssue, nextStatus: BoardIssueStatus) => {
    if (issue.status === nextStatus) return;
    try {
      const res = await updateIssue.mutateAsync({
        id: issue.id,
        patch: { status: nextStatus },
      });
      pushReceipt({
        tone: res.wakeup_triggered ? 'info' : 'ok',
        title: `Moved "${issue.title}" to ${nextStatus.replace('_', ' ')}`,
        detail: res.wakeup_triggered ? 'Agent wakeup dispatched' : undefined,
      });
    } catch (err) {
      pushReceipt({ tone: 'err', title: 'Failed to update issue status', detail: errorMessage(err) });
    }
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
        input: { body: commentBody.trim(), author_kind: 'human', author_id: 'operator' },
      });
      setCommentBody('');
      pushReceipt({
        tone: res.wakeup_triggered ? 'info' : 'ok',
        title: 'Added issue comment',
        detail: res.wakeup_triggered
          ? `Mention wakeup triggered (${res.comment.mentions.map((m) => `@${m}`).join(', ')})`
          : undefined,
      });
    } catch (err) {
      pushReceipt({ tone: 'err', title: 'Failed to post comment', detail: errorMessage(err) });
    }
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
          </div>
          <label className={styles.inlineFilter}>
            <span className={styles.inlineFilterLabel}>Project</span>
            <select
              aria-label="Filter board by project"
              className={styles.compactSelect}
              value={projectFilter}
              onChange={(event) => setProjectFilter(event.target.value)}
            >
              <option value="">All projects</option>
              {projectOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className={styles.filterBtn}
            data-active={showCancelled}
            aria-pressed={showCancelled}
            onClick={() => setShowCancelled((prev) => !prev)}
          >
            {showCancelled ? 'Hide Cancelled' : 'Show Cancelled'}
          </button>
        </div>
        <div className={styles.toolbarRight}>
          <StatusBadge tone="idle" label={`${visibleIssues.length} issues`} />
          <Button size="sm" variant="primary" disabled={!client} onClick={handleOpenCreate}>
            + New Issue
          </Button>
        </div>
      </div>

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
              <section key={col.id} className={styles.kanbanColumn} aria-label={`${col.label} column`}>
                <header className={styles.kanbanColumnHeader}>
                  <span className={styles.kanbanColumnTitle}>{col.label}</span>
                  <span className={styles.kanbanCount}>{colIssues.length}</span>
                </header>
                <div className={styles.kanbanCards}>
                  {colIssues.length === 0 ? (
                    <p className={styles.kanbanEmpty}>No issues</p>
                  ) : (
                    colIssues.map((issue) => (
                      <article key={issue.id} className={styles.issueCard} data-selected={selectedIssueId === issue.id}>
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
              {visibleIssues.map((issue) => (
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
                  <Button
                    size="sm"
                    variant="danger"
                    busy={deleteIssue.isPending}
                    onClick={() => void handleDeleteIssue(selectedIssue)}
                  >
                    Delete Issue
                  </Button>
                </ButtonRow>
              </div>

              <div className={styles.drawerSection}>
                <span className={styles.drawerLabel}>Comments Timeline ({comments.length})</span>
                {commentsQuery.isLoading ? (
                  <Skeleton variant="row" />
                ) : comments.length === 0 ? (
                  <p className={styles.emptyNote}>No comments yet. Mention `@preset` to dispatch a wakeup.</p>
                ) : (
                  <ul className={styles.commentList}>
                    {comments.map((comment) => (
                      <li key={comment.id} className={styles.commentItem}>
                        <div className={styles.commentMeta}>
                          <strong>{comment.author_id || comment.author_kind}</strong>
                          <span className={styles.mono}>{formatIsoShort(comment.created_at)}</span>
                        </div>
                        <p className={styles.commentBody}>{comment.body}</p>
                        {comment.mentions.length > 0 ? (
                          <div className={styles.mentionRow}>
                            {comment.mentions.map((m) => (
                              <span key={m} className={styles.mentionChip}>
                                @{m}
                              </span>
                            ))}
                          </div>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}

                <Field label="Add comment">
                  {(control) => (
                    <TextArea
                      {...control}
                      rows={3}
                      value={commentBody}
                      placeholder="Leave an update or @mention an agent preset..."
                      onChange={(event) => setCommentBody(event.target.value)}
                    />
                  )}
                </Field>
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
    </div>
  );
}

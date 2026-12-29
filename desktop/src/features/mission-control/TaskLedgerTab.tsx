import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  ButtonRow,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  Pagination,
  Panel,
  StatusBadge,
  TextArea,
  TextInput,
  usePagination,
  useReceipts,
  type Tone,
} from '../../ui';
import { Skeleton } from '../../ui/primitives';
import {
  addWorkTaskEdge,
  blockWorkTask,
  claimWorkTask,
  completeWorkTask,
  createWorkTask,
  getWorkTaskGraph,
  heartbeatWorkTask,
  listReadyWorkTasks,
  listWorkTasks,
} from './missionControlApi';
import styles from './missionControl.module.css';

type TaskLedgerFilter = 'all' | 'ready' | 'blocked' | 'done';

function taskTone(status: string): Tone {
  if (status === 'done') return 'ok';
  if (status === 'blocked') return 'err';
  if (status === 'claimed') return 'info';
  return 'idle';
}

export function TaskLedgerTab() {
  const qc = useQueryClient();
  const { push: pushReceipt } = useReceipts();

  const [filter, setFilter] = useState<TaskLedgerFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [goalIdFilter, setGoalIdFilter] = useState('');
  const [workerId, setWorkerId] = useState('desktop-operator');

  // Add Task dialog
  const [addOpen, setAddOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [goalId, setGoalId] = useState('');
  const [ownedPaths, setOwnedPaths] = useState('');
  const [dependsOn, setDependsOn] = useState('');

  // Add Edge dialog
  const [edgeTaskId, setEdgeTaskId] = useState<string | null>(null);
  const [edgeDependsOnId, setEdgeDependsOnId] = useState('');

  // Block Reason dialog
  const [blockTaskId, setBlockTaskId] = useState<string | null>(null);
  const [blockReason, setBlockReason] = useState('');

  const tasksQuery = useQuery({
    queryKey: ['mission-control', 'tasks', filter],
    queryFn: () => {
      if (filter === 'ready') return listReadyWorkTasks();
      if (filter === 'blocked') return listWorkTasks({ status: 'blocked' });
      if (filter === 'done') return listWorkTasks({ status: 'done' });
      return listWorkTasks();
    },
    retry: false,
  });

  const graphQuery = useQuery({
    queryKey: ['mission-control', 'tasks', 'graph'],
    queryFn: () => getWorkTaskGraph(),
    retry: false,
  });

  const invalidateTasks = () => qc.invalidateQueries({ queryKey: ['mission-control', 'tasks'] });

  const createMutation = useMutation({
    mutationFn: () =>
      createWorkTask({
        title: title.trim(),
        ...(description.trim() ? { description: description.trim() } : {}),
        ...(goalId.trim() ? { goal_id: goalId.trim() } : {}),
        owned_paths: ownedPaths
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        depends_on: dependsOn
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      }),
    onSuccess: async (created) => {
      setAddOpen(false);
      setTitle('');
      setDescription('');
      setGoalId('');
      setOwnedPaths('');
      setDependsOn('');
      await invalidateTasks();
      pushReceipt({ tone: 'ok', title: `Added task "${created.title}"`, detail: created.id });
    },
  });

  const edgeMutation = useMutation({
    mutationFn: () => {
      if (!edgeTaskId) throw new Error('Task ID required.');
      return addWorkTaskEdge(edgeTaskId, edgeDependsOnId.trim());
    },
    onSuccess: async () => {
      setEdgeTaskId(null);
      setEdgeDependsOnId('');
      await invalidateTasks();
      pushReceipt({ tone: 'ok', title: 'Added dependency edge' });
    },
  });

  const claimMutation = useMutation({
    mutationFn: (id: string) => claimWorkTask(id, { worker_id: workerId.trim() || 'desktop-operator' }),
    onSuccess: async (task) => {
      await invalidateTasks();
      pushReceipt({ tone: 'info', title: `Claimed "${task.title}"` });
    },
  });

  const heartbeatMutation = useMutation({
    mutationFn: (id: string) => heartbeatWorkTask(id, { worker_id: workerId.trim() || 'desktop-operator' }),
    onSuccess: async (task) => {
      await invalidateTasks();
      pushReceipt({ tone: 'ok', title: `Renewed lease for "${task.title}"` });
    },
  });

  const blockMutation = useMutation({
    mutationFn: () => {
      if (!blockTaskId) throw new Error('Task ID required.');
      return blockWorkTask(blockTaskId, blockReason.trim() || undefined);
    },
    onSuccess: async (task) => {
      setBlockTaskId(null);
      setBlockReason('');
      await invalidateTasks();
      pushReceipt({ tone: 'warn', title: `Blocked "${task.title}"` });
    },
  });

  const doneMutation = useMutation({
    mutationFn: (id: string) => completeWorkTask(id, workerId.trim() || undefined),
    onSuccess: async (task) => {
      await invalidateTasks();
      pushReceipt({ tone: 'ok', title: `Marked "${task.title}" done` });
    },
  });

  const tasks = useMemo(() => (Array.isArray(tasksQuery.data) ? tasksQuery.data : []), [tasksQuery.data]);
  const graph = graphQuery.data;
  const graphTasks = useMemo(() => (Array.isArray(graph?.tasks) ? graph.tasks : []), [graph?.tasks]);
  const graphEdges = useMemo(() => (Array.isArray(graph?.edges) ? graph.edges : []), [graph?.edges]);
  const readyIds = useMemo(() => (Array.isArray(graph?.ready_ids) ? graph.ready_ids : []), [graph?.ready_ids]);

  const filterCounts = useMemo(() => {
    const source = graphTasks.length > 0 ? graphTasks : filter === 'all' ? tasks : [];
    const blockedCount = source.filter((t) => t.status === 'blocked').length;
    const doneCount = source.filter((t) => t.status === 'done').length;
    return {
      all: source.length,
      ready: readyIds.length,
      blocked: filter === 'blocked' ? Math.max(blockedCount, tasks.length) : blockedCount,
      done: filter === 'done' ? Math.max(doneCount, tasks.length) : doneCount,
    };
  }, [filter, graphTasks, readyIds.length, tasks]);

  const goalOptions = useMemo(() => {
    const set = new Set<string>();
    for (const t of [...tasks, ...graphTasks]) {
      if (t.goal_id) set.add(t.goal_id);
    }
    return Array.from(set).sort();
  }, [graphTasks, tasks]);

  const filteredTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const g = goalIdFilter.trim().toLowerCase();
    return tasks.filter((task) => {
      if (g && (task.goal_id ?? '').toLowerCase() !== g) return false;
      if (!q) return true;
      return [
        task.id,
        task.title,
        task.description,
        task.goal_id,
        task.owner_worker_id,
        ...(Array.isArray(task.owned_paths) ? task.owned_paths : []),
        ...(Array.isArray(task.depends_on) ? task.depends_on : []),
      ]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });
  }, [goalIdFilter, searchQuery, tasks]);

  const tasksPagination = usePagination(
    filteredTasks,
    10,
    `${filter}:${goalIdFilter}:${searchQuery.trim().toLowerCase()}`,
  );
  const edgesPagination = usePagination(graphEdges, 8, 'task-edges');

  const toggleTaskIdFilter = (taskId: string) => {
    setSearchQuery((cur) => (cur.trim() === taskId ? '' : taskId));
  };

  const handleAddSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim()) return;
    createMutation.mutate();
  };

  return (
    <div className={styles.subView}>
      <div className={styles.toolbar}>
        <div className={styles.toolbarLeft}>
          <div className={styles.segmented} role="group" aria-label="Task ledger filter">
            {(
              [
                ['all', 'All', filterCounts.all],
                ['ready', 'Ready', filterCounts.ready],
                ['blocked', 'Blocked', filterCounts.blocked],
                ['done', 'Done', filterCounts.done],
              ] as const
            ).map(([id, label, count]) => (
              <button
                key={id}
                type="button"
                className={styles.segmentedBtn}
                data-active={filter === id}
                aria-pressed={filter === id}
                onClick={() => setFilter(id)}
              >
                {label} ({count})
              </button>
            ))}
          </div>
          <input
            type="search"
            aria-label="Search tasks"
            className={styles.searchInput}
            placeholder="Search ID, title, owner, path..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          {goalOptions.length > 0 ? (
            <select
              aria-label="Filter tasks by goal ID"
              className={styles.compactSelect}
              value={goalIdFilter}
              onChange={(e) => setGoalIdFilter(e.target.value)}
            >
              <option value="">All goals</option>
              {goalOptions.map((gid) => (
                <option key={gid} value={gid}>
                  goal:{gid}
                </option>
              ))}
            </select>
          ) : (
            <input
              type="text"
              aria-label="Filter tasks by goal ID"
              className={styles.compactSelect}
              placeholder="Goal ID..."
              value={goalIdFilter}
              onChange={(e) => setGoalIdFilter(e.target.value)}
            />
          )}
          <label className={styles.inlineFilter}>
            <span className={styles.inlineFilterLabel}>Worker ID</span>
            <input
              type="text"
              className={styles.compactSelect}
              aria-label="Task worker ID"
              value={workerId}
              onChange={(e) => setWorkerId(e.target.value)}
            />
          </label>
        </div>
        <div className={styles.toolbarRight}>
          <Button size="sm" variant="primary" onClick={() => setAddOpen(true)}>
            + Add Task
          </Button>
        </div>
      </div>

      <div className={styles.columns}>
        <div className={styles.column}>
          <Panel title="Persistent Task Ledger" meta={`${filteredTasks.length} task(s) · /v1/tasks`}>
            {tasksQuery.isLoading ? (
              <div className={styles.list}>
                <Skeleton variant="row" />
                <Skeleton variant="row" />
                <Skeleton variant="row" />
              </div>
            ) : tasksQuery.isError ? (
              <ErrorState title="Unable to load tasks" error={tasksQuery.error} />
            ) : filteredTasks.length === 0 ? (
              <EmptyState
                title="No tasks match this filter."
                action={
                  <ButtonRow>
                    {searchQuery || goalIdFilter ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setSearchQuery('');
                          setGoalIdFilter('');
                        }}
                      >
                        Clear filters
                      </Button>
                    ) : null}
                    <Button size="sm" variant="primary" onClick={() => setAddOpen(true)}>
                      + Add Task
                    </Button>
                  </ButtonRow>
                }
              >
                Create persistent tasks with file ownership and DAG dependencies for multi-agent coordination.
              </EmptyState>
            ) : (
              <div className={styles.list}>
                {tasksPagination.pageItems.map((task) => {
                  const deps = Array.isArray(task.depends_on) ? task.depends_on : [];
                  return (
                    <div key={task.id} className={styles.rowCard}>
                      <div className={styles.rowMain}>
                        <div className={styles.rowTitleLine}>
                          <StatusBadge tone={taskTone(task.status)} label={task.status} />
                          <span className={styles.rowTitle}>{task.title}</span>
                          <span className={styles.mono}>{task.id}</span>
                          {task.goal_id ? <StatusBadge tone="idle" label={`goal:${task.goal_id}`} /> : null}
                        </div>
                        <span className={styles.rowDetail}>
                          {task.owner_worker_id ? `owner: ${task.owner_worker_id} · ` : ''}
                          {deps.length > 0 ? `depends_on: ${deps.join(', ')} · ` : ''}
                          {task.description || 'No description'}
                        </span>
                      </div>
                      <div className={styles.rowActions}>
                        {task.status === 'open' ? (
                          <Button size="sm" variant="primary" onClick={() => claimMutation.mutate(task.id)}>
                            Claim
                          </Button>
                        ) : null}
                        {task.status === 'claimed' ? (
                          <Button size="sm" variant="secondary" onClick={() => heartbeatMutation.mutate(task.id)}>
                            Heartbeat
                          </Button>
                        ) : null}
                        {task.status !== 'done' && task.status !== 'blocked' ? (
                          <Button size="sm" variant="ghost" onClick={() => setBlockTaskId(task.id)}>
                            Block
                          </Button>
                        ) : null}
                        {task.status !== 'done' ? (
                          <Button size="sm" variant="secondary" onClick={() => doneMutation.mutate(task.id)}>
                            Mark Done
                          </Button>
                        ) : null}
                        <Button size="sm" variant="ghost" onClick={() => setEdgeTaskId(task.id)}>
                          + Edge
                        </Button>
                      </div>
                    </div>
                  );
                })}
                <Pagination pagination={tasksPagination} label="Task ledger" itemName="task" />
              </div>
            )}
          </Panel>
        </div>

        <div className={styles.column}>
          <Panel title="Dependency Graph Summary" meta="/v1/tasks/graph">
            {graphQuery.isLoading ? (
              <div className={styles.list}>
                <Skeleton variant="row" />
                <Skeleton variant="row" />
              </div>
            ) : graphQuery.data ? (
              <div className={styles.list}>
                <div className={styles.rowCard}>
                  <div className={styles.rowMain}>
                    <span className={styles.rowTitle}>
                      {graphTasks.length} tasks · {graphEdges.length} edges · {readyIds.length} ready
                    </span>
                    {readyIds.length > 0 ? (
                      <div className={styles.pillRow} aria-label="Ready task pills">
                        {readyIds.map((rid) => (
                          <button
                            key={rid}
                            type="button"
                            className={styles.pillBtn}
                            data-active={searchQuery.trim() === rid}
                            onClick={() => toggleTaskIdFilter(rid)}
                          >
                            {rid}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <span className={styles.rowDetail}>Ready IDs: none</span>
                    )}
                  </div>
                </div>
                {edgesPagination.pageItems.map((edge, idx) => (
                  <div key={`${edge.task_id}:${edge.depends_on_task_id}:${idx}`} className={styles.rowCard}>
                    <div className={styles.pillRow}>
                      <button
                        type="button"
                        className={styles.pillBtn}
                        data-active={searchQuery.trim() === edge.task_id}
                        onClick={() => toggleTaskIdFilter(edge.task_id)}
                      >
                        {edge.task_id}
                      </button>
                      <span className={styles.rowMeta}>depends on</span>
                      <button
                        type="button"
                        className={styles.pillBtn}
                        data-active={searchQuery.trim() === edge.depends_on_task_id}
                        onClick={() => toggleTaskIdFilter(edge.depends_on_task_id)}
                      >
                        {edge.depends_on_task_id}
                      </button>
                    </div>
                  </div>
                ))}
                <Pagination pagination={edgesPagination} label="Dependency edges" itemName="edge" compact />
              </div>
            ) : (
              <p className={styles.emptyNote}>Dependency graph summary will appear once tasks exist.</p>
            )}
          </Panel>
        </div>
      </div>

      <Dialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add Persistent Task"
        footer={
          <ButtonRow>
            <Button size="sm" variant="ghost" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={!title.trim()}
              busy={createMutation.isPending}
              onClick={() => createMutation.mutate()}
            >
              Add Task
            </Button>
          </ButtonRow>
        }
      >
        <form onSubmit={handleAddSubmit} className={styles.list}>
          <Field label="Task title">
            {(control) => (
              <TextInput
                {...control}
                required
                value={title}
                placeholder="Implement API validation"
                onChange={(e) => setTitle(e.target.value)}
              />
            )}
          </Field>
          <Field label="Description">
            {(control) => (
              <TextArea
                {...control}
                rows={3}
                value={description}
                placeholder="Details and verification steps"
                onChange={(e) => setDescription(e.target.value)}
              />
            )}
          </Field>
          <div className={styles.formGrid}>
            <Field label="Goal ID (optional)">
              {(control) => <TextInput {...control} mono value={goalId} onChange={(e) => setGoalId(e.target.value)} />}
            </Field>
            <Field label="Owned paths (csv)">
              {(control) => (
                <TextInput
                  {...control}
                  mono
                  value={ownedPaths}
                  placeholder="src/api.v, src/api_test.v"
                  onChange={(e) => setOwnedPaths(e.target.value)}
                />
              )}
            </Field>
            <Field label="Depends on task IDs (csv)">
              {(control) => (
                <TextInput {...control} mono value={dependsOn} onChange={(e) => setDependsOn(e.target.value)} />
              )}
            </Field>
          </div>
        </form>
      </Dialog>

      <Dialog
        open={Boolean(edgeTaskId)}
        onClose={() => setEdgeTaskId(null)}
        title={`Add Dependency Edge for ${edgeTaskId ?? ''}`}
        footer={
          <ButtonRow>
            <Button size="sm" variant="ghost" onClick={() => setEdgeTaskId(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={!edgeDependsOnId.trim()}
              busy={edgeMutation.isPending}
              onClick={() => edgeMutation.mutate()}
            >
              Add Edge
            </Button>
          </ButtonRow>
        }
      >
        <Field label="Depends on task ID">
          {(control) => (
            <TextInput
              {...control}
              mono
              value={edgeDependsOnId}
              placeholder="task-id"
              onChange={(e) => setEdgeDependsOnId(e.target.value)}
            />
          )}
        </Field>
      </Dialog>

      <Dialog
        open={Boolean(blockTaskId)}
        onClose={() => setBlockTaskId(null)}
        title={`Block Task ${blockTaskId ?? ''}`}
        footer={
          <ButtonRow>
            <Button size="sm" variant="ghost" onClick={() => setBlockTaskId(null)}>
              Cancel
            </Button>
            <Button size="sm" variant="danger" busy={blockMutation.isPending} onClick={() => blockMutation.mutate()}>
              Block Task
            </Button>
          </ButtonRow>
        }
      >
        <Field label="Reason">
          {(control) => (
            <TextInput
              {...control}
              value={blockReason}
              placeholder="Waiting for upstream dependency"
              onChange={(e) => setBlockReason(e.target.value)}
            />
          )}
        </Field>
      </Dialog>
    </div>
  );
}

import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useBackend } from '../../data/backend';
import { resolveScopedProject } from '../../data/projectScope';
import { useUniversalProjects } from '../../data/unified';
import type { GoalAdmission, GoalTaskProjectionItem, GoalTaskReceiptProjection } from '../../lib/api/contracts';
import { useSessionContext } from '../../shell/useSessionContext';
import {
  Button,
  ButtonRow,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  KeyValue,
  Mono,
  Pagination,
  Panel,
  Select,
  StatusBadge,
  TextArea,
  TextInput,
  usePagination,
  useReceipts,
} from '../../ui';
import { Skeleton } from '../../ui/primitives';
import {
  acceptGoalTask,
  acceptGoalTaskArtifact,
  admitGoal,
  getGoalPreflight,
  getGoalTaskReceipts,
  getGoalTasks,
  listGoals,
  startGoalTask,
} from './missionControlApi';
import styles from './missionControl.module.css';

function defaultGoalDeadlineIso(): string {
  return new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

const SAMPLE_GOAL_TEMPLATE = JSON.stringify(
  {
    schema_version: 2,
    id: 'goal-release-check',
    title: 'Verify repository release readiness',
    authorized_repositories: [{ owner: 'org', name: 'repo', path: '/path/to/repo' }],
    acceptance_criteria: [{ id: 'ac-1', description: 'All checks pass', verification: 'tests' }],
    deadline: defaultGoalDeadlineIso(),
    budget: { max_attempts: 3, wall_seconds: 1800, provider_turns: 20 },
    delivery_mode: 'pull_request',
    policy_ceiling: ['repository.read', 'repository.write'],
    tasks: [
      {
        id: 'task-1',
        title: 'Run verification suite',
        repository: 'repo',
        base_sha: '0000000000000000000000000000000000000000',
        paths: ['src/'],
        depends_on: [],
        recipe: 'verify',
        runner: 'veasel',
        verifier: 'deterministic',
        permissions: ['repository.read'],
      },
    ],
  },
  null,
  2,
);

export function GoalsTab({ initialGoalId = '' }: { initialGoalId?: string }) {
  const { client } = useBackend();
  const { context, setContext } = useSessionContext();
  const qc = useQueryClient();
  const { push: pushReceipt } = useReceipts();

  const scopedProjectId = context.project?.trim() ?? '';
  const projectsQuery = useUniversalProjects(context.workspace, {
    enabled: typeof client?.projects === 'function',
  });
  const scopedProject = useMemo(
    () => resolveScopedProject(projectsQuery.data?.projects ?? [], scopedProjectId),
    [projectsQuery.data?.projects, scopedProjectId],
  );
  const [ignoreProjectScope, setIgnoreProjectScope] = useState(false);
  const effectiveProjectScope = ignoreProjectScope ? '' : scopedProjectId;

  const [selectedGoalId, setSelectedGoalId] = useState(initialGoalId);
  const [goalSearch, setGoalSearch] = useState('');
  const [goalStatusFilter, setGoalStatusFilter] = useState('all');
  const [taskSearch, setTaskSearch] = useState('');
  const [taskStatusFilter, setTaskStatusFilter] = useState('all');
  const [admitOpen, setAdmitOpen] = useState(false);
  const [goalJson, setGoalJson] = useState(SAMPLE_GOAL_TEMPLATE);

  // Start Task modal state
  const [startTarget, setStartTarget] = useState<GoalTaskProjectionItem | null>(null);
  const [startTitle, setStartTitle] = useState('');
  const [startPrompt, setStartPrompt] = useState('');
  const [startPermission, setStartPermission] = useState('ask');

  // Accept Task / Artifact modal state
  const [acceptTarget, setAcceptTarget] = useState<GoalTaskProjectionItem | null>(null);
  const [acceptMode, setAcceptMode] = useState<'git' | 'artifact'>('git');
  const [acceptAttempt, setAcceptAttempt] = useState('1');
  const [acceptSha, setAcceptSha] = useState('');
  const [acceptDecision, setAcceptDecision] = useState<'accept' | 'reject'>('accept');
  const [artifactEvidenceType, setArtifactEvidenceType] = useState<
    'creative' | 'research' | 'distribution' | 'media_qa'
  >('research');
  const [artifactDigest, setArtifactDigest] = useState('');
  const [artifactPath, setArtifactPath] = useState('');

  // Receipts modal state
  const [receiptData, setReceiptData] = useState<GoalTaskReceiptProjection | null>(null);
  const [receiptError, setReceiptError] = useState<string | null>(null);

  const goalsQuery = useQuery({
    queryKey: ['mission-control', 'goals'],
    queryFn: () => listGoals(),
    retry: false,
  });

  const allGoals = useMemo(() => (Array.isArray(goalsQuery.data) ? goalsQuery.data : []), [goalsQuery.data]);
  const scopedGoals = useMemo(() => {
    if (!effectiveProjectScope) return allGoals;
    const needles = [effectiveProjectScope, scopedProject?.id, scopedProject?.name]
      .filter((v): v is string => Boolean(v && v.trim()))
      .map((v) => v.trim().toLowerCase());
    return allGoals.filter((g) => {
      const hay = `${g.id} ${g.title}`.toLowerCase();
      return needles.some((n) => hay.includes(n));
    });
  }, [allGoals, effectiveProjectScope, scopedProject]);

  const goalStatusOptions = useMemo(() => {
    const set = new Set<string>();
    for (const g of scopedGoals) {
      if (g.status) set.add(g.status);
    }
    return Array.from(set).sort();
  }, [scopedGoals]);

  const filteredGoals = useMemo(() => {
    const q = goalSearch.trim().toLowerCase();
    return scopedGoals.filter((g) => {
      if (goalStatusFilter !== 'all' && g.status !== goalStatusFilter) return false;
      if (!q) return true;
      return `${g.id} ${g.title} ${g.status}`.toLowerCase().includes(q);
    });
  }, [goalSearch, goalStatusFilter, scopedGoals]);

  const goalsPagination = usePagination(
    filteredGoals,
    8,
    `${effectiveProjectScope}:${goalStatusFilter}:${goalSearch.trim().toLowerCase()}`,
  );

  const activeGoalId =
    selectedGoalId && filteredGoals.some((g) => g.id === selectedGoalId)
      ? selectedGoalId
      : (filteredGoals[0]?.id ?? '');

  const preflightQuery = useQuery({
    queryKey: ['mission-control', 'goals', activeGoalId, 'preflight'],
    queryFn: () => getGoalPreflight(activeGoalId),
    enabled: Boolean(activeGoalId),
    retry: false,
  });

  const tasksQuery = useQuery({
    queryKey: ['mission-control', 'goals', activeGoalId, 'tasks'],
    queryFn: () => getGoalTasks(activeGoalId),
    enabled: Boolean(activeGoalId),
    retry: false,
  });

  const admitMutation = useMutation({
    mutationFn: () => {
      const parsed = JSON.parse(goalJson) as GoalAdmission;
      return admitGoal(parsed);
    },
    onSuccess: async (admitted) => {
      setAdmitOpen(false);
      setSelectedGoalId(admitted.id);
      await qc.invalidateQueries({ queryKey: ['mission-control', 'goals'] });
      pushReceipt({ tone: 'ok', title: `Admitted goal "${admitted.title}"`, detail: admitted.id });
    },
  });

  const startTaskMutation = useMutation({
    mutationFn: () => {
      if (!activeGoalId || !startTarget) throw new Error('Select a goal task first.');
      return startGoalTask(activeGoalId, startTarget.id, {
        title: startTitle.trim() || startTarget.title,
        prompt: startPrompt.trim(),
        permission_mode: startPermission,
      });
    },
    onSuccess: async (res) => {
      setStartTarget(null);
      setStartPrompt('');
      await qc.invalidateQueries({ queryKey: ['mission-control', 'goals', activeGoalId, 'tasks'] });
      pushReceipt({
        tone: 'ok',
        title: `Started task ${res.task_id} (attempt #${res.attempt})`,
        detail: res.session_id ? `Session ${res.session_id}` : undefined,
      });
    },
  });

  const acceptTaskMutation = useMutation({
    mutationFn: () => {
      if (!activeGoalId || !acceptTarget) throw new Error('Select a goal task first.');
      const attemptNum = Number.parseInt(acceptAttempt, 10) || 1;
      if (acceptMode === 'artifact') {
        return acceptGoalTaskArtifact(activeGoalId, acceptTarget.id, {
          attempt: attemptNum,
          evidence_type: artifactEvidenceType,
          artifact_digest: artifactDigest.trim(),
          ...(artifactPath.trim() ? { artifact_path: artifactPath.trim() } : {}),
          receipt: { verified_in_desktop: true },
          decision: 'accept',
        });
      }
      return acceptGoalTask(activeGoalId, acceptTarget.id, {
        attempt: attemptNum,
        candidate_sha: acceptSha.trim(),
        decision: acceptDecision,
      });
    },
    onSuccess: async () => {
      setAcceptTarget(null);
      await qc.invalidateQueries({ queryKey: ['mission-control', 'goals', activeGoalId, 'tasks'] });
      pushReceipt({ tone: 'ok', title: 'Recorded goal task acceptance' });
    },
  });

  const handleLoadReceipts = async (task: GoalTaskProjectionItem) => {
    if (!activeGoalId) return;
    setReceiptError(null);
    const attempt = Math.max(1, task.attempt_count || task.attempts?.length || 1);
    try {
      const proj = await getGoalTaskReceipts(activeGoalId, task.id, attempt);
      setReceiptData(proj);
    } catch (err) {
      setReceiptData(null);
      setReceiptError(err instanceof Error ? err.message : 'Unable to fetch verifier receipts.');
    }
  };

  const handleCopyReceipt = async () => {
    if (!receiptData) return;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(JSON.stringify(receiptData, null, 2)).catch(() => undefined);
      pushReceipt({ tone: 'ok', title: 'Copied verifier receipt JSON' });
    }
  };

  const handleAdmitSubmit = (event: FormEvent) => {
    event.preventDefault();
    admitMutation.mutate();
  };

  const goalTasks = useMemo(
    () => (Array.isArray(tasksQuery.data?.tasks) ? tasksQuery.data.tasks : []),
    [tasksQuery.data?.tasks],
  );
  const taskStatusOptions = useMemo(() => {
    const set = new Set<string>();
    for (const t of goalTasks) {
      if (t.status) set.add(t.status);
    }
    return Array.from(set).sort();
  }, [goalTasks]);
  const filteredTasks = useMemo(() => {
    const q = taskSearch.trim().toLowerCase();
    return goalTasks.filter((t) => {
      if (taskStatusFilter !== 'all' && t.status !== taskStatusFilter) return false;
      if (!q) return true;
      return `${t.id} ${t.title} ${t.repository ?? ''} ${t.status}`.toLowerCase().includes(q);
    });
  }, [goalTasks, taskSearch, taskStatusFilter]);

  const tasksPagination = usePagination(
    filteredTasks,
    8,
    `${activeGoalId}:${taskStatusFilter}:${taskSearch.trim().toLowerCase()}`,
  );

  return (
    <div className={styles.subView}>
      <div className={styles.toolbar}>
        <div className={styles.toolbarLeft}>
          <StatusBadge
            tone="info"
            label={`${filteredGoals.length} admitted goal${filteredGoals.length === 1 ? '' : 's'}`}
          />
          <input
            type="search"
            aria-label="Search goals"
            className={styles.searchInput}
            placeholder="Search goals..."
            value={goalSearch}
            onChange={(e) => setGoalSearch(e.target.value)}
          />
          <select
            aria-label="Filter goals by status"
            className={styles.compactSelect}
            value={goalStatusFilter}
            onChange={(e) => setGoalStatusFilter(e.target.value)}
          >
            <option value="all">All statuses</option>
            {goalStatusOptions.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
          {effectiveProjectScope ? (
            <Button size="sm" variant="ghost" onClick={() => setIgnoreProjectScope(true)}>
              Show all projects
            </Button>
          ) : scopedProjectId && ignoreProjectScope ? (
            <Button size="sm" variant="ghost" onClick={() => setIgnoreProjectScope(false)}>
              Scope to {scopedProject?.name ?? scopedProjectId}
            </Button>
          ) : null}
        </div>
        <div className={styles.toolbarRight}>
          <Button size="sm" variant="primary" onClick={() => setAdmitOpen(true)}>
            + Admit Goal
          </Button>
        </div>
      </div>

      <div className={styles.columns}>
        <div className={styles.column}>
          <Panel title="Admitted Goals" meta="GET /v1/goals">
            {goalsQuery.isLoading ? (
              <div className={styles.list}>
                <Skeleton variant="row" />
                <Skeleton variant="row" />
              </div>
            ) : goalsQuery.isError ? (
              <ErrorState title="Unable to load goals" error={goalsQuery.error} />
            ) : filteredGoals.length === 0 ? (
              <EmptyState
                title={
                  effectiveProjectScope
                    ? `No goals matched ${scopedProject?.name ?? effectiveProjectScope}.`
                    : allGoals.length === 0
                      ? 'No goals admitted yet.'
                      : 'No goals match these filters.'
                }
                action={
                  <ButtonRow>
                    {effectiveProjectScope ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setIgnoreProjectScope(true);
                          setContext({ project: '' });
                        }}
                      >
                        Show all projects
                      </Button>
                    ) : null}
                    <Button size="sm" variant="primary" onClick={() => setAdmitOpen(true)}>
                      + Admit Goal
                    </Button>
                  </ButtonRow>
                }
              >
                {effectiveProjectScope
                  ? `Showing goals matching ${scopedProject?.name ?? effectiveProjectScope} (${allGoals.length} total across all projects).`
                  : 'Admit a Goal v1 or v2 JSON manifest to run repository checkout preflight and fenced task dispatch.'}
              </EmptyState>
            ) : (
              <div className={styles.list}>
                {goalsPagination.pageItems.map((goal) => (
                  <div
                    key={goal.id}
                    className={styles.rowCard}
                    data-selected={goal.id === activeGoalId ? 'true' : undefined}
                  >
                    <div className={styles.rowMain}>
                      <div className={styles.rowTitleLine}>
                        <StatusBadge tone="info" label={goal.status || 'admitted'} />
                        <button
                          type="button"
                          className={styles.inlineLinkBtn}
                          onClick={() => {
                            setSelectedGoalId(goal.id);
                            setReceiptData(null);
                            setReceiptError(null);
                          }}
                        >
                          {goal.title || goal.id}
                        </button>
                      </div>
                      <span className={styles.rowDetail}>
                        <Mono>{goal.id}</Mono> · created {goal.created_at}
                      </span>
                    </div>
                  </div>
                ))}
                <Pagination pagination={goalsPagination} label="Admitted goals" itemName="goal" compact />
              </div>
            )}
          </Panel>
        </div>

        <div className={styles.column}>
          <Panel
            title={activeGoalId ? `Goal Inspector: ${activeGoalId}` : 'Goal Inspector'}
            meta="Preflight, Task DAG, Start / Accept, and Verifier Receipts"
            actions={
              activeGoalId ? (
                <div className={styles.inlineRow}>
                  <input
                    type="search"
                    aria-label="Search goal tasks"
                    className={styles.compactSelect}
                    placeholder="Filter tasks..."
                    value={taskSearch}
                    onChange={(e) => setTaskSearch(e.target.value)}
                  />
                  <select
                    aria-label="Filter goal tasks by status"
                    className={styles.compactSelect}
                    value={taskStatusFilter}
                    onChange={(e) => setTaskStatusFilter(e.target.value)}
                  >
                    <option value="all">All statuses</option>
                    {taskStatusOptions.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null
            }
          >
            {!activeGoalId ? (
              <p className={styles.emptyNote}>Select an admitted goal to inspect preflight and tasks.</p>
            ) : tasksQuery.isLoading ? (
              <div className={styles.list}>
                <Skeleton variant="row" />
                <Skeleton variant="row" />
              </div>
            ) : (
              <div className={styles.list}>
                {preflightQuery.data ? (
                  <div className={styles.drawerSection}>
                    <div className={styles.rowTitleLine}>
                      <span className={styles.drawerLabel}>Checkout Preflight</span>
                      <StatusBadge
                        tone={preflightQuery.data.checkouts_validated ? 'ok' : 'warn'}
                        label={preflightQuery.data.checkouts_validated ? 'Validated' : 'Action required'}
                      />
                    </div>
                    {Array.isArray(preflightQuery.data.diagnostics) && preflightQuery.data.diagnostics.length > 0 ? (
                      <ul className={styles.nextRunsList}>
                        {preflightQuery.data.diagnostics.map((d, idx) => (
                          <li key={idx}>
                            {d.code ? `[${d.code}] ` : ''}
                            {d.message}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ) : null}

                {receiptError ? <p className={styles.secretNotice}>{receiptError}</p> : null}

                {filteredTasks.length === 0 ? (
                  <p className={styles.emptyNote}>
                    {goalTasks.length === 0
                      ? 'No tasks projected for this goal.'
                      : 'No goal tasks match the active filter.'}
                  </p>
                ) : (
                  <>
                    {tasksPagination.pageItems.map((task) => {
                      const deps = Array.isArray(task.depends_on) ? task.depends_on : [];
                      return (
                        <div key={task.id} className={styles.rowCard}>
                          <div className={styles.rowMain}>
                            <div className={styles.rowTitleLine}>
                              <StatusBadge
                                tone={
                                  task.status === 'accepted' || task.status === 'completed'
                                    ? 'ok'
                                    : task.status === 'failed'
                                      ? 'err'
                                      : 'info'
                                }
                                label={task.status}
                              />
                              <span className={styles.rowTitle}>{task.title || task.id}</span>
                            </div>
                            <span className={styles.rowDetail}>
                              <Mono>{task.id}</Mono> · attempts: {task.attempt_count}
                              {deps.length > 0 ? ` · depends_on: ${deps.join(', ')}` : ''}
                              {task.repository ? ` · repo: ${task.repository}` : ' · non-git'}
                            </span>
                          </div>
                          <div className={styles.rowActions}>
                            <Button
                              size="sm"
                              variant="primary"
                              onClick={() => {
                                setStartTarget(task);
                                setStartTitle(task.title || task.id);
                                setStartPrompt('');
                              }}
                            >
                              Start Task
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => {
                                setAcceptTarget(task);
                                setAcceptMode(task.repository ? 'git' : 'artifact');
                                setAcceptAttempt(String(Math.max(1, task.attempt_count || 1)));
                                setAcceptSha(task.attempts?.[task.attempts.length - 1]?.candidate_sha ?? '');
                              }}
                            >
                              Accept
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => void handleLoadReceipts(task)}>
                              Receipts
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                    <Pagination pagination={tasksPagination} label="Goal tasks" itemName="task" compact />
                  </>
                )}
              </div>
            )}
          </Panel>
        </div>
      </div>

      {/* Verifier Receipt Dialog */}
      <Dialog
        open={Boolean(receiptData)}
        onClose={() => setReceiptData(null)}
        title={
          receiptData ? `Verifier Receipt (${receiptData.task_id} attempt #${receiptData.attempt})` : 'Verifier Receipt'
        }
        size="wide"
        footer={
          <ButtonRow>
            <Button size="sm" variant="secondary" onClick={() => void handleCopyReceipt()}>
              Copy JSON
            </Button>
            <Button size="sm" variant="primary" onClick={() => setReceiptData(null)}>
              Close
            </Button>
          </ButtonRow>
        }
      >
        {receiptData ? (
          <div className={styles.list}>
            <KeyValue
              items={[
                {
                  label: 'Verification verdict',
                  value: receiptData.verification_receipt?.verdict ?? 'Not recorded',
                },
                {
                  label: 'Acceptance decision',
                  value: receiptData.acceptance_receipt?.decision ?? 'Pending',
                },
              ]}
            />
            <pre className={styles.codePre}>{JSON.stringify(receiptData, null, 2)}</pre>
          </div>
        ) : null}
      </Dialog>

      <Dialog
        open={admitOpen}
        onClose={() => setAdmitOpen(false)}
        title="Admit Goal Manifest"
        description="Submit a Goal v1 or v2 JSON manifest to /v1/goals."
        size="wide"
        footer={
          <ButtonRow>
            <Button size="sm" variant="ghost" onClick={() => setAdmitOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              busy={admitMutation.isPending}
              disabled={!goalJson.trim()}
              onClick={() => admitMutation.mutate()}
            >
              Admit Goal
            </Button>
          </ButtonRow>
        }
      >
        <form onSubmit={handleAdmitSubmit} className={styles.list}>
          <Field label="Goal JSON manifest">
            {(control) => (
              <TextArea {...control} rows={12} value={goalJson} onChange={(event) => setGoalJson(event.target.value)} />
            )}
          </Field>
          {admitMutation.isError ? <ErrorState title="Goal admission rejected" error={admitMutation.error} /> : null}
        </form>
      </Dialog>

      <Dialog
        open={Boolean(startTarget)}
        onClose={() => setStartTarget(null)}
        title={startTarget ? `Start Goal Task: ${startTarget.id}` : 'Start Goal Task'}
        footer={
          <ButtonRow>
            <Button size="sm" variant="ghost" onClick={() => setStartTarget(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={!startPrompt.trim()}
              busy={startTaskMutation.isPending}
              onClick={() => startTaskMutation.mutate()}
            >
              Dispatch Task
            </Button>
          </ButtonRow>
        }
      >
        <div className={styles.list}>
          <Field label="Title">
            {(control) => <TextInput {...control} value={startTitle} onChange={(e) => setStartTitle(e.target.value)} />}
          </Field>
          <Field label="Permission mode">
            {(control) => (
              <Select {...control} value={startPermission} onChange={(e) => setStartPermission(e.target.value)}>
                <option value="ask">ask</option>
                <option value="accept-edits">accept-edits</option>
                <option value="plan">plan</option>
              </Select>
            )}
          </Field>
          <Field label="Explicit dispatch prompt">
            {(control) => (
              <TextArea
                {...control}
                rows={4}
                value={startPrompt}
                placeholder="Implement and verify the task according to acceptance criteria."
                onChange={(e) => setStartPrompt(e.target.value)}
              />
            )}
          </Field>
          {startTaskMutation.isError ? <ErrorState title="Dispatch failed" error={startTaskMutation.error} /> : null}
        </div>
      </Dialog>

      <Dialog
        open={Boolean(acceptTarget)}
        onClose={() => setAcceptTarget(null)}
        title={acceptTarget ? `Accept Goal Task: ${acceptTarget.id}` : 'Accept Goal Task'}
        footer={
          <ButtonRow>
            <Button size="sm" variant="ghost" onClick={() => setAcceptTarget(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              busy={acceptTaskMutation.isPending}
              disabled={acceptMode === 'git' ? !acceptSha.trim() : !artifactDigest.trim()}
              onClick={() => acceptTaskMutation.mutate()}
            >
              Submit Acceptance
            </Button>
          </ButtonRow>
        }
      >
        <div className={styles.list}>
          <div className={styles.formGrid}>
            <Field label="Acceptance type">
              {(control) => (
                <Select
                  {...control}
                  value={acceptMode}
                  onChange={(e) => setAcceptMode(e.target.value as 'git' | 'artifact')}
                >
                  <option value="git">Git candidate SHA (/accept)</option>
                  <option value="artifact">Non-git artifact (/accept-artifact)</option>
                </Select>
              )}
            </Field>
            <Field label="Attempt number">
              {(control) => (
                <TextInput {...control} mono value={acceptAttempt} onChange={(e) => setAcceptAttempt(e.target.value)} />
              )}
            </Field>
          </div>
          {acceptMode === 'git' ? (
            <div className={styles.formGrid}>
              <Field label="Candidate commit SHA">
                {(control) => (
                  <TextInput
                    {...control}
                    mono
                    value={acceptSha}
                    placeholder="40-char commit SHA"
                    onChange={(e) => setAcceptSha(e.target.value)}
                  />
                )}
              </Field>
              <Field label="Decision">
                {(control) => (
                  <Select
                    {...control}
                    value={acceptDecision}
                    onChange={(e) => setAcceptDecision(e.target.value as 'accept' | 'reject')}
                  >
                    <option value="accept">accept</option>
                    <option value="reject">reject</option>
                  </Select>
                )}
              </Field>
            </div>
          ) : (
            <div className={styles.formGrid}>
              <Field label="Evidence type">
                {(control) => (
                  <Select
                    {...control}
                    value={artifactEvidenceType}
                    onChange={(e) =>
                      setArtifactEvidenceType(e.target.value as 'creative' | 'research' | 'distribution' | 'media_qa')
                    }
                  >
                    <option value="research">research</option>
                    <option value="creative">creative</option>
                    <option value="distribution">distribution</option>
                    <option value="media_qa">media_qa</option>
                  </Select>
                )}
              </Field>
              <Field label="Artifact SHA-256 digest">
                {(control) => (
                  <TextInput
                    {...control}
                    mono
                    value={artifactDigest}
                    placeholder="64-hex SHA-256"
                    onChange={(e) => setArtifactDigest(e.target.value)}
                  />
                )}
              </Field>
              <Field label="Artifact path (optional)">
                {(control) => (
                  <TextInput
                    {...control}
                    mono
                    value={artifactPath}
                    placeholder="reports/output.json"
                    onChange={(e) => setArtifactPath(e.target.value)}
                  />
                )}
              </Field>
            </div>
          )}
          {acceptTaskMutation.isError ? (
            <ErrorState title="Acceptance failed" error={acceptTaskMutation.error} />
          ) : null}
        </div>
      </Dialog>
    </div>
  );
}

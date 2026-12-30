import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useSessionContext } from '../../shell/useSessionContext';
import { useFocusBridge, useFocusProviders } from '../../data/focus';
import { getEffortOptionsForHarness, mergeHarnessModels } from '../../data/harnessCatalog';
import type { FocusSubagentRun } from '../../types/focus';
import { Button, EmptyState, Pagination, PixelIcon, StatusBadge, usePagination, type Tone } from '../../ui';
import { Skeleton } from '../../ui/primitives';
import styles from './focus.module.css';
import parityStyles from './focusParity.module.css';

type SubagentStatusFilter = 'all' | 'active' | 'completed' | 'failed';
const SUBAGENT_PAGE_SIZE = 6;
const LONG_RESULT_THRESHOLD = 160;

function subagentTone(status: string): Tone {
  switch (status) {
    case 'completed':
      return 'ok';
    case 'running':
    case 'queued':
      return 'info';
    case 'cancelling':
      return 'warn';
    case 'failed':
    case 'cancelled':
      return 'err';
    default:
      return 'idle';
  }
}

function isActiveSubagent(status: string): boolean {
  return status === 'queued' || status === 'running' || status === 'cancelling';
}

export function SubagentsPanel({
  threadId,
  initialDelegateTask,
  onIntegrated,
}: {
  threadId: string;
  initialDelegateTask?: string | null;
  onIntegrated?: () => void;
}) {
  const bridge = useFocusBridge();
  const providersQuery = useFocusProviders();
  const queryClient = useQueryClient();
  const { href } = useSessionContext();
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [delegateOpen, setDelegateOpen] = useState(Boolean(initialDelegateTask));
  const [delegateTask, setDelegateTask] = useState(initialDelegateTask ?? '');
  const [delegateRole, setDelegateRole] = useState('implementer');
  const [delegateProvider, setDelegateProvider] = useState('');
  const [delegateModel, setDelegateModel] = useState('');
  const [delegateEffort, setDelegateEffort] = useState('');
  const [statusFilter, setStatusFilter] = useState<SubagentStatusFilter>('all');
  const [expandedResults, setExpandedResults] = useState<ReadonlySet<string>>(() => new Set());

  useEffect(() => {
    if (initialDelegateTask && initialDelegateTask.trim()) {
      setDelegateOpen(true);
      setDelegateTask(initialDelegateTask);
    }
  }, [initialDelegateTask]);

  const hasSubagentBridge = typeof bridge?.listSubagents === 'function';
  const hasDelegateBridge = typeof bridge?.delegateSubagent === 'function';
  const availableProviders = (providersQuery.data ?? []).filter((p) => p.installed && p.capabilities.sessions);
  const selectedProviderObj = availableProviders.find((p) => p.id === delegateProvider);
  const delegateModels = useMemo(
    () => (delegateProvider ? mergeHarnessModels(delegateProvider, selectedProviderObj?.models) : []),
    [delegateProvider, selectedProviderObj?.models],
  );
  const selectedModelObj = delegateModels.find((m) => m.id === delegateModel);
  const delegateEffortOptions = useMemo(
    () =>
      getEffortOptionsForHarness(
        delegateProvider || 'veasel',
        selectedModelObj?.supportedEfforts ?? selectedProviderObj?.supportedEfforts,
        delegateEffort,
      ),
    [delegateEffort, delegateProvider, selectedModelObj?.supportedEfforts, selectedProviderObj?.supportedEfforts],
  );

  const subagentsQuery = useQuery<FocusSubagentRun[]>({
    queryKey: ['focus', 'subagents', threadId],
    queryFn: async () => {
      if (!bridge?.listSubagents) return [];
      const res = await bridge.listSubagents(threadId);
      // Fail silently on 404 / unsupported servers so E2E mocks stay clean.
      if (!res.ok) return [];
      return res.value;
    },
    enabled: hasSubagentBridge,
    staleTime: 2_000,
    retry: false,
    refetchInterval: (query) => {
      const list = query.state.data ?? [];
      return list.some((run) => isActiveSubagent(run.status)) ? 3_000 : false;
    },
  });

  const cancelMutation = useMutation({
    mutationFn: async (runId: string) => {
      if (!bridge?.cancelSubagent) throw new Error('Cancel subagent is unavailable.');
      const res = await bridge.cancelSubagent(threadId, runId);
      if (!res.ok) throw new Error(res.error);
      return res.value;
    },
    onSuccess: async () => {
      setActionError(null);
      setActionSuccess('Subagent cancellation requested.');
      await queryClient.invalidateQueries({ queryKey: ['focus', 'subagents', threadId] });
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : String(err));
    },
  });

  const integrateMutation = useMutation({
    mutationFn: async (runId: string) => {
      if (!bridge?.integrateSubagent) throw new Error('Integrate subagent is unavailable.');
      const res = await bridge.integrateSubagent(threadId, runId);
      if (!res.ok) throw new Error(res.error);
      return res.value;
    },
    onSuccess: async () => {
      setActionError(null);
      setActionSuccess('Changes prepared for review in Working tree.');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['focus', 'subagents', threadId] }),
        queryClient.invalidateQueries({ queryKey: ['workspace-edits', threadId] }),
        queryClient.invalidateQueries({ queryKey: ['focus', 'git', threadId] }),
      ]);
      onIntegrated?.();
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : String(err));
    },
  });

  const delegateMutation = useMutation({
    mutationFn: async () => {
      if (!bridge?.delegateSubagent) throw new Error('Subagent delegation is unavailable.');
      const trimmedTask = delegateTask.trim();
      if (!trimmedTask) throw new Error('Enter a task for the subagent.');
      const res = await bridge.delegateSubagent(threadId, {
        task: trimmedTask,
        agent_id: delegateRole.trim() || 'implementer',
        ...(delegateEffort ? { reasoning_effort: delegateEffort } : {}),
        ...(delegateProvider && delegateModel
          ? {
              target: {
                provider: delegateProvider,
                model: delegateModel,
                ...(delegateEffort ? { reasoning_effort: delegateEffort } : {}),
              },
            }
          : {}),
      });
      if (!res.ok) throw new Error(res.error);
      return res.value;
    },
    onSuccess: async (run) => {
      setActionError(null);
      setActionSuccess(`Delegated task to ${run.agent_id} (${run.id.slice(0, 8)}).`);
      setDelegateTask('');
      await queryClient.invalidateQueries({ queryKey: ['focus', 'subagents', threadId] });
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : String(err));
    },
  });

  const handleDelegateSubmit = (event: FormEvent) => {
    event.preventDefault();
    delegateMutation.mutate();
  };

  const runs = useMemo(() => subagentsQuery.data ?? [], [subagentsQuery.data]);
  const counts = useMemo(() => {
    let active = 0;
    let completed = 0;
    let failed = 0;
    for (const run of runs) {
      if (isActiveSubagent(run.status)) active += 1;
      else if (run.status === 'completed') completed += 1;
      else if (run.status === 'failed' || run.status === 'cancelled') failed += 1;
    }
    return { all: runs.length, active, completed, failed };
  }, [runs]);

  const filteredRuns = useMemo(() => {
    if (statusFilter === 'all') return runs;
    if (statusFilter === 'active') return runs.filter((run) => isActiveSubagent(run.status));
    if (statusFilter === 'completed') return runs.filter((run) => run.status === 'completed');
    return runs.filter((run) => run.status === 'failed' || run.status === 'cancelled');
  }, [runs, statusFilter]);

  const pagination = usePagination(filteredRuns, SUBAGENT_PAGE_SIZE, `${threadId}:${statusFilter}`);

  const toggleResultExpanded = (runId: string) => {
    setExpandedResults((prev) => {
      const next = new Set(prev);
      if (next.has(runId)) next.delete(runId);
      else next.add(runId);
      return next;
    });
  };

  if (!hasSubagentBridge) {
    return (
      <EmptyState title="Subagents unavailable" icon="people">
        Connect to the Veasel backend to inspect delegated child agent runs.
      </EmptyState>
    );
  }

  if (subagentsQuery.isPending) {
    return (
      <div className={styles.subagentsList} aria-label="Loading subagents">
        <Skeleton variant="card" height={76} label="Loading subagents" />
        <Skeleton variant="card" height={76} />
      </div>
    );
  }

  return (
    <div className={styles.subagentsPanel}>
      <div className={styles.subagentsHeader}>
        <h2 className={styles.threadGroup}>Subagents ({runs.length})</h2>
        <div className={parityStyles.itemActions}>
          {hasDelegateBridge ? (
            <Button
              variant={delegateOpen ? 'primary' : 'secondary'}
              size="sm"
              onClick={() => setDelegateOpen((open) => !open)}
            >
              {delegateOpen ? 'Close Delegate' : 'Delegate Subagent'}
            </Button>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void subagentsQuery.refetch()}
            disabled={subagentsQuery.isFetching}
          >
            <PixelIcon name="refresh" size={12} />
            Refresh
          </Button>
        </div>
      </div>

      {hasDelegateBridge && delegateOpen ? (
        <form className={parityStyles.delegateForm} aria-label="Delegate Subagent" onSubmit={handleDelegateSubmit}>
          <textarea
            className={parityStyles.delegateTextarea}
            aria-label="Subagent task"
            placeholder="Describe the focused task to delegate in an isolated worktree..."
            value={delegateTask}
            onChange={(e) => setDelegateTask(e.target.value)}
            required
          />
          <div className={parityStyles.delegateRow}>
            <select
              aria-label="Subagent role"
              className={parityStyles.selectInput}
              value={delegateRole}
              onChange={(e) => setDelegateRole(e.target.value)}
            >
              <option value="implementer">implementer</option>
              <option value="explorer">explorer</option>
              <option value="reviewer">reviewer</option>
              <option value="architect">architect</option>
            </select>
            {availableProviders.length > 0 ? (
              <select
                aria-label="Subagent provider"
                className={parityStyles.selectInput}
                value={delegateProvider}
                onChange={(e) => {
                  setDelegateProvider(e.target.value);
                  setDelegateModel('');
                  setDelegateEffort('');
                }}
              >
                <option value="">Default provider</option>
                {availableProviders.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            ) : null}
            {delegateProvider ? (
              <select
                aria-label="Subagent model"
                className={parityStyles.selectInput}
                value={delegateModel}
                onChange={(e) => setDelegateModel(e.target.value)}
              >
                <option value="">Provider default</option>
                {delegateModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            ) : null}
            <select
              aria-label="Subagent reasoning effort"
              className={parityStyles.selectInput}
              value={delegateEffort}
              onChange={(e) => setDelegateEffort(e.target.value)}
            >
              {delegateEffortOptions.map((opt) => (
                <option key={opt.value || '__default__'} value={opt.value}>
                  {opt.value ? `Effort: ${opt.label}` : 'Effort: Default'}
                </option>
              ))}
            </select>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={!delegateTask.trim() || delegateMutation.isPending}
              busy={delegateMutation.isPending}
              busyLabel="Delegating..."
            >
              Launch Subagent
            </Button>
          </div>
        </form>
      ) : null}

      {actionError ? (
        <p className={styles.proposalError} role="alert">
          {actionError}
        </p>
      ) : null}
      {actionSuccess ? (
        <p className={styles.diffFeedback} role="status">
          {actionSuccess}
        </p>
      ) : null}

      {runs.length === 0 ? (
        <EmptyState title="No delegated subagents yet" icon="people">
          Child runs spawned by this session or Teamwork appear here with live status, model, and merge controls.
        </EmptyState>
      ) : (
        <>
          <div className={styles.filterPillsRow} role="group" aria-label="Filter subagents by status">
            {(
              [
                ['all', `All (${counts.all})`],
                ['active', `Active (${counts.active})`],
                ['completed', `Completed (${counts.completed})`],
                ['failed', `Failed (${counts.failed})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={styles.filterPill}
                aria-pressed={statusFilter === key}
                onClick={() => setStatusFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>

          {filteredRuns.length === 0 ? (
            <p className={styles.quiet}>No {statusFilter} subagent runs.</p>
          ) : (
            <>
              <ul className={styles.subagentsList}>
                {pagination.pageItems.map((run) => {
                  const active = isActiveSubagent(run.status);
                  const canCancel = active && !run.cancel_requested && typeof bridge?.cancelSubagent === 'function';
                  const canIntegrate =
                    run.status === 'completed' &&
                    !run.outcome_claimed &&
                    typeof bridge?.integrateSubagent === 'function';
                  const modelLabel = run.model || run.target_model || run.provider || run.target_provider;
                  const isLongResult =
                    Boolean(run.result) &&
                    (run.result.length > LONG_RESULT_THRESHOLD || run.result.split('\n').length > 3);
                  const isExpanded = expandedResults.has(run.id);
                  return (
                    <li key={run.id} className={styles.subagentCard} data-status={run.status}>
                      <div className={styles.subagentHead}>
                        <div className={styles.subagentTitleWrap}>
                          <strong className={styles.subagentAgent}>{run.agent_id}</strong>
                          {modelLabel ? <span className={styles.subagentModel}>{modelLabel}</span> : null}
                        </div>
                        <StatusBadge tone={subagentTone(run.status)} label={run.status} live={active} />
                      </div>
                      <p className={styles.subagentTask}>{run.task || run.requested_title || run.id}</p>
                      {run.error ? (
                        <p className={styles.proposalError} role="alert">
                          {run.error}
                        </p>
                      ) : run.result ? (
                        <div className={styles.subagentResultWrap}>
                          <p className={styles.subagentResult}>
                            {isLongResult && !isExpanded
                              ? `${run.result.slice(0, LONG_RESULT_THRESHOLD)}...`
                              : run.result}
                          </p>
                          {isLongResult ? (
                            <button
                              type="button"
                              className={styles.linkButton}
                              aria-expanded={isExpanded}
                              onClick={() => toggleResultExpanded(run.id)}
                            >
                              {isExpanded ? 'Show less' : 'Show more'}
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                      <div className={styles.subagentFooter}>
                        <span className={styles.subagentMeta}>
                          {run.usage_reported
                            ? `${run.input_tokens + run.output_tokens} tok`
                            : run.workspace_ready
                              ? 'Isolated worktree'
                              : `Depth ${run.depth}`}
                        </span>
                        <div className={styles.subagentActions}>
                          {run.child_session_id ? (
                            <Link
                              className={styles.worldToggleLink}
                              to={href('/focus', { thread: run.child_session_id })}
                            >
                              Open session
                            </Link>
                          ) : null}
                          {canCancel ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={cancelMutation.isPending}
                              onClick={() => cancelMutation.mutate(run.id)}
                            >
                              Cancel
                            </Button>
                          ) : null}
                          {canIntegrate ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={integrateMutation.isPending}
                              onClick={() => integrateMutation.mutate(run.id)}
                            >
                              Integrate
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
              <Pagination
                pagination={pagination}
                label="Subagents"
                itemName="subagent"
                itemNamePlural="subagents"
                compact
              />
            </>
          )}
        </>
      )}
    </div>
  );
}

import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { openAssistantDrawer } from '../../data/assistant';
import { useBackend } from '../../data/backend';
import { projectIdMatches, resolveScopedProject } from '../../data/projectScope';
import { useUniversalProjects } from '../../data/unified';
import { useSessionContext } from '../../shell/useSessionContext';
import {
  useAutopilotNextRuns,
  useAutomationRuns,
  useAutomations,
  useCreateAutomation,
  useDeleteAutomation,
  useReplayAutopilotRun,
  useRotateAutopilotSecret,
  useRunAutomation,
  useUpdateAutomation,
} from '../../data/automations';
import {
  errorMessage,
  type Automation,
  type AutopilotDeliveryStatus,
  type AutopilotFilterOp,
  type AutopilotRunMode,
  type AutopilotWebhookCondition,
} from '../../lib/api';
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
import styles from './missionControl.module.css';

const TRIGGER_KINDS = ['manual', 'cron', 'git', 'ci_failure', 'pr_comment', 'webhook'] as const;
type TriggerKind = (typeof TRIGGER_KINDS)[number];

const COMMON_TIMEZONES = [
  'UTC',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Berlin',
  'Asia/Tokyo',
] as const;

function formatTimestamp(ts: string | number | undefined): string {
  if (ts === undefined || ts === null || ts === '' || ts === 0) return 'Never';
  const date = typeof ts === 'number' ? new Date(ts * 1000) : new Date(ts);
  if (Number.isNaN(date.getTime())) return String(ts);
  return date.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function runStatusTone(status: AutopilotDeliveryStatus | string): Tone {
  const s = status.toLowerCase();
  if (s === 'completed' || s === 'succeeded' || s === 'ok') return 'ok';
  if (s === 'failed' || s === 'error' || s === 'rate_limited') return 'err';
  if (s === 'running' || s === 'queued') return 'info';
  if (s === 'filtered' || s === 'needs_you') return 'warn';
  return 'idle';
}

function triggerTone(kind: string): Tone {
  if (kind === 'cron' || kind === 'ci_failure') return 'info';
  if (kind === 'git' || kind === 'pr_comment') return 'warn';
  if (kind === 'webhook') return 'ok';
  return 'idle';
}

function formatDuration(
  startedAt: string | number | undefined,
  finishedAt: string | number | undefined,
): string | null {
  if (!startedAt || !finishedAt) return null;
  const start = typeof startedAt === 'number' ? startedAt * 1000 : Date.parse(startedAt);
  const end = typeof finishedAt === 'number' ? finishedAt * 1000 : Date.parse(finishedAt);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return null;
  const sec = (end - start) / 1000;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const min = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return `${min}m ${rem}s`;
}

export function AutopilotsTab() {
  const { client } = useBackend();
  const navigate = useNavigate();
  const { context, setContext, href } = useSessionContext();
  const { push: pushReceipt } = useReceipts();

  const scopedProjectId = context.project?.trim() ?? '';
  const projectsQuery = useUniversalProjects(context.workspace, {
    enabled: typeof client?.projects === 'function',
  });
  const scopedProject = useMemo(
    () => resolveScopedProject(projectsQuery.data?.projects ?? [], scopedProjectId),
    [projectsQuery.data?.projects, scopedProjectId],
  );

  const automationsQuery = useAutomations();
  const allAutomations = useMemo(
    () => (Array.isArray(automationsQuery.data?.automations) ? automationsQuery.data.automations : []),
    [automationsQuery.data],
  );
  const automations = useMemo(() => {
    if (!scopedProjectId) return allAutomations;
    return allAutomations.filter((auto) => projectIdMatches(auto.project_id, scopedProjectId, scopedProject));
  }, [allAutomations, scopedProject, scopedProjectId]);

  const [autoSearch, setAutoSearch] = useState('');
  const [autoStatusFilter, setAutoStatusFilter] = useState<'all' | 'enabled' | 'paused'>('all');
  const [autoTriggerFilter, setAutoTriggerFilter] = useState<'all' | TriggerKind>('all');
  const [runStatusFilter, setRunStatusFilter] = useState<string>('all');
  const filteredAutomations = useMemo(() => {
    const q = autoSearch.trim().toLowerCase();
    return automations.filter((auto) => {
      if (autoStatusFilter === 'enabled' && !auto.enabled) return false;
      if (autoStatusFilter === 'paused' && auto.enabled) return false;
      if (autoTriggerFilter !== 'all' && auto.trigger_kind !== autoTriggerFilter) return false;
      if (!q) return true;
      return [auto.name, auto.id, auto.project_id, auto.trigger_kind, auto.preset_id, auto.cron_expr]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });
  }, [autoSearch, autoStatusFilter, autoTriggerFilter, automations]);
  const autoPagination = usePagination(
    filteredAutomations,
    8,
    JSON.stringify([scopedProjectId, autoSearch.trim().toLowerCase(), autoStatusFilter, autoTriggerFilter]),
  );

  const [selectedId, setSelectedId] = useState<string>('');
  const effectiveSelectedId = useMemo(() => {
    if (selectedId && filteredAutomations.some((a) => a.id === selectedId)) return selectedId;
    return filteredAutomations[0]?.id ?? automations[0]?.id ?? '';
  }, [automations, filteredAutomations, selectedId]);

  const selectedAutomation = useMemo(
    () => automations.find((a) => a.id === effectiveSelectedId) ?? null,
    [automations, effectiveSelectedId],
  );

  const runsQuery = useAutomationRuns(effectiveSelectedId, {
    enabled: Boolean(effectiveSelectedId),
  });
  const runs = useMemo(() => (Array.isArray(runsQuery.data?.runs) ? runsQuery.data.runs : []), [runsQuery.data?.runs]);
  const runStatusOptions = useMemo(() => {
    const set = new Set<string>();
    for (const r of runs) {
      if (r.status) set.add(r.status);
    }
    return Array.from(set).sort();
  }, [runs]);
  const filteredRuns = useMemo(() => {
    if (runStatusFilter === 'all') return runs;
    return runs.filter((r) => r.status === runStatusFilter);
  }, [runStatusFilter, runs]);
  const runsPagination = usePagination(filteredRuns, 6, `${effectiveSelectedId}:${runStatusFilter}`);

  const nextRunsQuery = useAutopilotNextRuns(
    effectiveSelectedId,
    {
      count: 5,
      timezone: selectedAutomation?.timezone || 'UTC',
      cron_expr: selectedAutomation?.cron_expr || undefined,
    },
    {
      enabled: Boolean(
        effectiveSelectedId && selectedAutomation?.trigger_kind === 'cron' && selectedAutomation?.cron_expr,
      ),
    },
  );
  const nextRuns = Array.isArray(nextRunsQuery.data?.next_runs) ? nextRunsQuery.data.next_runs : [];

  const createAutomation = useCreateAutomation();
  const updateAutomation = useUpdateAutomation();
  const deleteAutomation = useDeleteAutomation();
  const runAutomation = useRunAutomation();
  const rotateSecret = useRotateAutopilotSecret();
  const replayRun = useReplayAutopilotRun();

  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newProjectId, setNewProjectId] = useState('');
  const [newTriggerKind, setNewTriggerKind] = useState<TriggerKind>('manual');
  const [newCronExpr, setNewCronExpr] = useState('');
  const [newTimezone, setNewTimezone] = useState('UTC');
  const [newMode, setNewMode] = useState<AutopilotRunMode>('run_only');
  const [newMaxRunsPerHour, setNewMaxRunsPerHour] = useState('10');
  const [newWebhookConditions, setNewWebhookConditions] = useState<AutopilotWebhookCondition[]>([]);
  const [newPresetId, setNewPresetId] = useState('');
  const [newPrompt, setNewPrompt] = useState('');
  const [newEnabled, setNewEnabled] = useState(true);
  const [rotatedSecret, setRotatedSecret] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const handleRunNow = async (auto: Automation) => {
    setBusyId(auto.id);
    setSelectedId(auto.id);
    try {
      const res = await runAutomation.mutateAsync(auto.id);
      pushReceipt({
        tone: 'info',
        title: `Triggered autopilot "${auto.name}"`,
        detail: `${res.run.id} · ${res.run.status}`,
      });
    } catch (err) {
      pushReceipt({ tone: 'err', title: 'Failed to trigger autopilot', detail: errorMessage(err) });
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleEnabled = async (auto: Automation) => {
    setBusyId(auto.id);
    try {
      const res = await updateAutomation.mutateAsync({
        id: auto.id,
        input: {
          id: auto.id,
          project_id: auto.project_id,
          name: auto.name,
          cron_expr: auto.cron_expr,
          trigger_kind: auto.trigger_kind,
          prompt: auto.prompt,
          preset_id: auto.preset_id,
          enabled: !auto.enabled,
        },
      });
      pushReceipt({
        tone: res.automation.enabled ? 'ok' : 'warn',
        title: `${res.automation.enabled ? 'Enabled' : 'Paused'} autopilot "${auto.name}"`,
      });
    } catch (err) {
      pushReceipt({ tone: 'err', title: 'Failed to update autopilot', detail: errorMessage(err) });
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (auto: Automation) => {
    setBusyId(auto.id);
    try {
      await deleteAutomation.mutateAsync(auto.id);
      pushReceipt({ tone: 'warn', title: `Deleted autopilot "${auto.name}"` });
    } catch (err) {
      pushReceipt({ tone: 'err', title: 'Failed to delete autopilot', detail: errorMessage(err) });
    } finally {
      setBusyId(null);
    }
  };

  const handleCreate = async () => {
    const name = newName.trim();
    if (!name) return;
    const parsedRate = Number.parseInt(newMaxRunsPerHour, 10);
    const cleanedConditions = newWebhookConditions.filter((f) => f.path.trim().length > 0);
    try {
      const res = await createAutomation.mutateAsync({
        name,
        project_id: newProjectId.trim() || undefined,
        trigger_kind: newTriggerKind,
        cron_expr: newCronExpr.trim() || undefined,
        timezone: newTimezone.trim() || 'UTC',
        mode: newMode,
        max_runs_per_hour: Number.isFinite(parsedRate) && parsedRate > 0 ? parsedRate : undefined,
        webhook_filters: cleanedConditions.length > 0 ? { conditions: cleanedConditions } : undefined,
        preset_id: newPresetId.trim() || undefined,
        prompt: newPrompt.trim() || undefined,
        enabled: newEnabled,
      });
      setCreateOpen(false);
      setNewName('');
      setNewCronExpr('');
      setNewPrompt('');
      setNewWebhookConditions([]);
      if (res.webhook_signing_key) {
        setRotatedSecret(res.webhook_signing_key);
      }
      setSelectedId(res.automation.id);
      pushReceipt({
        tone: 'ok',
        title: `Created autopilot "${res.automation.name}"`,
        detail: res.automation.trigger_kind,
      });
    } catch (err) {
      pushReceipt({ tone: 'err', title: 'Failed to create autopilot', detail: errorMessage(err) });
    }
  };

  const handleRotateSecret = async (auto: Automation) => {
    try {
      const res = await rotateSecret.mutateAsync(auto.id);
      setRotatedSecret(res.webhook_secret || res.webhook_signing_key || null);
      pushReceipt({ tone: 'ok', title: `Rotated HMAC secret for "${auto.name}"` });
    } catch (err) {
      pushReceipt({ tone: 'err', title: 'Failed to rotate secret', detail: errorMessage(err) });
    }
  };

  const handleReplayRun = async (auto: Automation, runId: string) => {
    try {
      const res = await replayRun.mutateAsync({ id: auto.id, runId });
      pushReceipt({ tone: 'info', title: `Replayed run ${runId}`, detail: res.run.status });
    } catch (err) {
      pushReceipt({ tone: 'err', title: 'Failed to replay run', detail: errorMessage(err) });
    }
  };

  return (
    <div className={styles.subView}>
      <div className={styles.toolbar}>
        <div className={styles.toolbarLeft}>
          <StatusBadge tone="idle" label={`${automations.length} autopilot(s)`} />
          <StatusBadge tone="ok" label={`${automations.filter((a) => a.enabled).length} enabled`} />
        </div>
        <div className={styles.toolbarRight}>
          <Button
            size="sm"
            variant="primary"
            disabled={!client}
            onClick={() => {
              if (scopedProjectId) setNewProjectId(scopedProject?.id ?? scopedProjectId);
              setCreateOpen(true);
            }}
          >
            + New Autopilot
          </Button>
        </div>
      </div>

      <div className={styles.columns}>
        <Panel title="Autopilots" meta="Scheduled & event-driven automations (/api/v1/automations)">
          {automationsQuery.isLoading ? (
            <div className={styles.list}>
              <Skeleton variant="row" />
              <Skeleton variant="row" />
            </div>
          ) : automationsQuery.isError ? (
            <ErrorState
              title="Could not load autopilots"
              error={automationsQuery.error}
              onRetry={() => void automationsQuery.refetch()}
            />
          ) : automations.length === 0 ? (
            <EmptyState
              title={
                scopedProjectId
                  ? `No autopilots for ${scopedProject?.name ?? scopedProjectId}.`
                  : 'No autopilots configured yet.'
              }
              icon="mission"
              action={
                <ButtonRow>
                  {scopedProjectId ? (
                    <Button size="sm" variant="secondary" onClick={() => setContext({ project: '' })}>
                      Show all projects
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      if (scopedProjectId) setNewProjectId(scopedProject?.id ?? scopedProjectId);
                      setCreateOpen(true);
                    }}
                  >
                    + New Autopilot
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      openAssistantDrawer({
                        prompt: 'Help me design and create a safe autonomous autopilot for my projects.',
                      })
                    }
                  >
                    Ask Assistant
                  </Button>
                </ButtonRow>
              }
            >
              {scopedProjectId
                ? `Showing autopilots scoped to ${scopedProject?.name ?? scopedProjectId} (${allAutomations.length} total across all projects).`
                : 'Create manual, cron, git, CI, PR, or webhook autopilots to run autonomous workflows.'}
            </EmptyState>
          ) : (
            <div className={styles.list}>
              <div className={styles.toolbar}>
                <TextInput
                  type="search"
                  aria-label="Search autopilots"
                  placeholder="Filter autopilots by name, project, or preset..."
                  value={autoSearch}
                  style={{ flex: 1, minWidth: 180 }}
                  onChange={(event) => setAutoSearch(event.target.value)}
                />
                <Select
                  aria-label="Filter autopilots by trigger kind"
                  value={autoTriggerFilter}
                  onChange={(event) => setAutoTriggerFilter(event.target.value as 'all' | TriggerKind)}
                >
                  <option value="all">All triggers</option>
                  {TRIGGER_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {kind}
                    </option>
                  ))}
                </Select>
                <Select
                  aria-label="Filter autopilots by state"
                  value={autoStatusFilter}
                  onChange={(event) => setAutoStatusFilter(event.target.value as 'all' | 'enabled' | 'paused')}
                >
                  <option value="all">All states</option>
                  <option value="enabled">Enabled</option>
                  <option value="paused">Paused</option>
                </Select>
              </div>
              {filteredAutomations.length === 0 ? (
                <EmptyState title="No autopilots match these filters.">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setAutoSearch('');
                      setAutoStatusFilter('all');
                      setAutoTriggerFilter('all');
                    }}
                  >
                    Clear filters
                  </Button>
                </EmptyState>
              ) : (
                <>
                  {autoPagination.pageItems.map((auto) => {
                    const isBusy = busyId === auto.id;
                    const isSelected = effectiveSelectedId === auto.id;
                    return (
                      <div key={auto.id} className={styles.rowCard} data-selected={isSelected}>
                        <div className={styles.rowMain}>
                          <div className={styles.rowTitleLine}>
                            <StatusBadge
                              tone={auto.enabled ? 'ok' : 'idle'}
                              label={auto.enabled ? 'enabled' : 'paused'}
                            />
                            <StatusBadge tone={triggerTone(auto.trigger_kind)} label={auto.trigger_kind} />
                            {auto.trigger_kind === 'webhook' ? <StatusBadge tone="info" label="replay ready" /> : null}
                            <button
                              type="button"
                              className={styles.inlineLinkBtn}
                              onClick={() => setSelectedId(auto.id)}
                            >
                              {auto.name}
                            </button>
                          </div>
                          <span className={styles.rowDetail}>
                            {auto.project_id ? `project:${auto.project_id} · ` : ''}
                            {auto.cron_expr ? `cron:${auto.cron_expr} (${auto.timezone || 'UTC'}) · ` : ''}
                            {auto.mode === 'create_issue' ? 'mode:create_issue · ' : ''}
                            {auto.max_runs_per_hour ? `cap:${auto.max_runs_per_hour}/hr · ` : ''}
                            {auto.preset_id ? `preset:${auto.preset_id} · ` : ''}
                            last run: {formatTimestamp(auto.last_triggered_at)}
                          </span>
                        </div>
                        <div className={styles.rowActions}>
                          <Button
                            size="sm"
                            variant="primary"
                            busy={isBusy && runAutomation.isPending}
                            onClick={() => void handleRunNow(auto)}
                          >
                            Run Now
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={isBusy}
                            onClick={() => void handleToggleEnabled(auto)}
                          >
                            {auto.enabled ? 'Pause' : 'Enable'}
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setSelectedId(auto.id)}>
                            History
                          </Button>
                          <ConfirmAction
                            label="Delete"
                            size="sm"
                            variant="danger"
                            title={`Delete autopilot "${auto.name}"?`}
                            description="Removes this autopilot schedule and its webhook configuration."
                            confirmLabel="Delete autopilot"
                            disabled={isBusy}
                            onConfirm={() => void handleDelete(auto)}
                          />
                        </div>
                      </div>
                    );
                  })}
                  <Pagination pagination={autoPagination} label="Autopilots" itemName="autopilot" />
                </>
              )}
            </div>
          )}
        </Panel>

        <Panel
          title="Run History"
          meta={
            selectedAutomation ? `${selectedAutomation.name} · ${filteredRuns.length} run(s)` : 'Select an autopilot'
          }
          actions={
            selectedAutomation && runs.length > 0 ? (
              <select
                aria-label="Filter runs by status"
                className={styles.compactSelect}
                value={runStatusFilter}
                onChange={(e) => setRunStatusFilter(e.target.value)}
              >
                <option value="all">All run statuses</option>
                {runStatusOptions.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            ) : undefined
          }
        >
          {!selectedAutomation ? (
            <EmptyState title="Select an autopilot to inspect its execution runs." />
          ) : runsQuery.isLoading ? (
            <div className={styles.list}>
              <Skeleton variant="row" />
              <Skeleton variant="row" />
            </div>
          ) : runsQuery.isError ? (
            <ErrorState
              title="Could not load run history"
              error={runsQuery.error}
              onRetry={() => void runsQuery.refetch()}
            />
          ) : (
            <div className={styles.list}>
              {selectedAutomation.prompt ? (
                <div className={styles.descriptionBox}>
                  <span className={styles.drawerLabel}>Prompt</span>
                  <p className={styles.descriptionText}>{selectedAutomation.prompt}</p>
                </div>
              ) : null}
              {nextRuns.length > 0 ? (
                <div className={styles.descriptionBox}>
                  <span className={styles.drawerLabel}>
                    Next 5 scheduled runs ({selectedAutomation.timezone || 'UTC'})
                  </span>
                  <ul className={styles.nextRunsList}>
                    {nextRuns.map((ts) => (
                      <li key={ts} className={styles.mono}>
                        {ts}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {selectedAutomation.trigger_kind === 'webhook' ? (
                <div className={styles.descriptionBox}>
                  <div className={styles.drawerRowHeader}>
                    <span className={styles.drawerLabel}>
                      Webhook HMAC ({selectedAutomation.has_webhook_secret ? 'configured' : 'unset'})
                    </span>
                    <Button
                      size="sm"
                      variant="secondary"
                      busy={rotateSecret.isPending}
                      onClick={() => void handleRotateSecret(selectedAutomation)}
                    >
                      Rotate HMAC Secret
                    </Button>
                  </div>
                  {rotatedSecret ? (
                    <div className={styles.secretBanner} role="status">
                      <span>
                        New secret (copy once): <code>{rotatedSecret}</code>
                      </span>
                      <ButtonRow>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                              void navigator.clipboard.writeText(rotatedSecret).catch(() => undefined);
                              pushReceipt({ tone: 'ok', title: 'Copied rotated HMAC secret' });
                            }
                          }}
                        >
                          Copy
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setRotatedSecret(null)}>
                          Dismiss
                        </Button>
                      </ButtonRow>
                    </div>
                  ) : null}
                </div>
              ) : null}
              {filteredRuns.length === 0 ? (
                <EmptyState
                  title={
                    runs.length === 0
                      ? 'No runs recorded for this autopilot yet.'
                      : 'No runs match the selected status filter.'
                  }
                />
              ) : (
                <>
                  {runsPagination.pageItems.map((run) => {
                    const duration = formatDuration(run.started_at, run.finished_at);
                    return (
                      <div key={run.id} className={styles.rowCard}>
                        <div className={styles.rowMain}>
                          <div className={styles.rowTitleLine}>
                            <StatusBadge tone={runStatusTone(run.status)} label={run.status} />
                            <span className={styles.rowTitle}>
                              {run.payload_summary || run.summary || run.trigger_source || run.id}
                            </span>
                          </div>
                          <span className={styles.rowDetail}>
                            started {formatTimestamp(run.started_at)}
                            {run.finished_at ? ` · finished ${formatTimestamp(run.finished_at)}` : ''}
                            {duration ? ` (${duration})` : ''}
                            {run.created_issue_id ? ` · issue: ${run.created_issue_id}` : ''}
                            {run.artifact_path ? ` · artifact: ${run.artifact_path}` : ''}
                          </span>
                        </div>
                        <div className={styles.rowActions}>
                          {run.session_id ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => navigate(href('/focus', { thread: run.session_id! }))}
                            >
                              Open Session
                            </Button>
                          ) : null}
                          {typeof client?.replayAutopilotRun === 'function' ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              busy={replayRun.isPending}
                              onClick={() => void handleReplayRun(selectedAutomation, run.id)}
                            >
                              Replay
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                  <Pagination pagination={runsPagination} label="Run history" itemName="run" />
                </>
              )}
            </div>
          )}
        </Panel>
      </div>

      <Dialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New Autopilot"
        footer={
          <ButtonRow>
            <Button size="sm" variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={!newName.trim()}
              busy={createAutomation.isPending}
              onClick={() => void handleCreate()}
            >
              Create Autopilot
            </Button>
          </ButtonRow>
        }
      >
        <div className={styles.list}>
          <Field label="Autopilot name">
            {(control) => (
              <TextInput
                {...control}
                required
                value={newName}
                placeholder="Nightly CI triage"
                onChange={(event) => setNewName(event.target.value)}
              />
            )}
          </Field>
          <div className={styles.formGrid}>
            <Field label="Trigger kind">
              {(control) => (
                <Select
                  {...control}
                  value={newTriggerKind}
                  onChange={(event) => setNewTriggerKind(event.target.value as TriggerKind)}
                >
                  {TRIGGER_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {kind}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Cron expression (optional)">
              {(control) => (
                <TextInput
                  {...control}
                  mono
                  value={newCronExpr}
                  placeholder="0 2 * * *"
                  onChange={(event) => setNewCronExpr(event.target.value)}
                />
              )}
            </Field>
            <Field label="Timezone (IANA)">
              {(control) => (
                <Select {...control} value={newTimezone} onChange={(event) => setNewTimezone(event.target.value)}>
                  {COMMON_TIMEZONES.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Run mode">
              {(control) => (
                <Select
                  {...control}
                  value={newMode}
                  onChange={(event) => setNewMode(event.target.value as AutopilotRunMode)}
                >
                  <option value="run_only">run_only (direct run)</option>
                  <option value="create_issue">create_issue (file Ops Board issue)</option>
                </Select>
              )}
            </Field>
            <Field label="Max runs per hour">
              {(control) => (
                <TextInput
                  {...control}
                  mono
                  type="number"
                  min={1}
                  value={newMaxRunsPerHour}
                  onChange={(event) => setNewMaxRunsPerHour(event.target.value)}
                />
              )}
            </Field>
            <Field label="Project ID (optional)">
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
            <Field label="Preset ID (optional)">
              {(control) => (
                <TextInput
                  {...control}
                  mono
                  value={newPresetId}
                  placeholder="reviewer"
                  onChange={(event) => setNewPresetId(event.target.value)}
                />
              )}
            </Field>
          </div>
          <Field label="Prompt / instructions">
            {(control) => (
              <TextArea
                {...control}
                rows={4}
                value={newPrompt}
                placeholder="Summarize failing checks and open remediation issues..."
                onChange={(event) => setNewPrompt(event.target.value)}
              />
            )}
          </Field>
          {newTriggerKind === 'webhook' ? (
            <div className={styles.descriptionBox}>
              <div className={styles.drawerRowHeader}>
                <span className={styles.drawerLabel}>Webhook payload filters</span>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setNewWebhookConditions((prev) => [...prev, { path: 'action', op: 'equals', value: 'opened' }])
                  }
                >
                  + Add filter
                </Button>
              </div>
              {newWebhookConditions.map((filter, idx) => (
                <div key={idx} className={styles.filterBuilderRow}>
                  <input
                    type="text"
                    aria-label={`Filter path ${idx + 1}`}
                    value={filter.path}
                    placeholder="pull_request.base.ref"
                    onChange={(e) =>
                      setNewWebhookConditions((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, path: e.target.value } : item)),
                      )
                    }
                  />
                  <select
                    aria-label={`Filter operator ${idx + 1}`}
                    value={filter.op}
                    onChange={(e) =>
                      setNewWebhookConditions((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, op: e.target.value as AutopilotFilterOp } : item,
                        ),
                      )
                    }
                  >
                    <option value="equals">equals</option>
                    <option value="not_equals">not_equals</option>
                    <option value="contains">contains</option>
                    <option value="in">in</option>
                    <option value="exists">exists</option>
                  </select>
                  <input
                    type="text"
                    aria-label={`Filter value ${idx + 1}`}
                    value={filter.value ?? ''}
                    placeholder="main"
                    onChange={(e) =>
                      setNewWebhookConditions((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, value: e.target.value } : item)),
                      )
                    }
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setNewWebhookConditions((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    Remove
                  </Button>
                </div>
              ))}
            </div>
          ) : null}
          <label className={styles.checkboxLabel}>
            <input type="checkbox" checked={newEnabled} onChange={(event) => setNewEnabled(event.target.checked)} />{' '}
            Enabled immediately
          </label>
        </div>
      </Dialog>
    </div>
  );
}

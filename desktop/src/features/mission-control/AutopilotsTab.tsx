import { useMemo, useState } from 'react';
import { useBackend } from '../../data/backend';
import {
  useAutomationRuns,
  useAutomations,
  useCreateAutomation,
  useDeleteAutomation,
  useRunAutomation,
  useUpdateAutomation,
} from '../../data/automations';
import { errorMessage, type Automation } from '../../lib/api';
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

const TRIGGER_KINDS = ['manual', 'cron', 'git', 'ci', 'pr', 'webhook'] as const;
type TriggerKind = (typeof TRIGGER_KINDS)[number];

function formatUnixTime(unixSeconds: number): string {
  if (!unixSeconds || unixSeconds <= 0) return 'Never';
  const date = new Date(unixSeconds * 1000);
  if (Number.isNaN(date.getTime())) return String(unixSeconds);
  return date.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function runStatusTone(status: string): Tone {
  const s = status.toLowerCase();
  if (s === 'completed' || s === 'succeeded' || s === 'ok') return 'ok';
  if (s === 'failed' || s === 'error') return 'err';
  if (s === 'running' || s === 'queued') return 'info';
  return 'idle';
}

function triggerTone(kind: string): Tone {
  if (kind === 'cron' || kind === 'ci') return 'info';
  if (kind === 'git' || kind === 'pr') return 'warn';
  if (kind === 'webhook') return 'ok';
  return 'idle';
}

export function AutopilotsTab() {
  const { client } = useBackend();
  const { push: pushReceipt } = useReceipts();

  const automationsQuery = useAutomations();
  const automations = useMemo(() => automationsQuery.data?.automations ?? [], [automationsQuery.data]);

  const [selectedId, setSelectedId] = useState<string>('');
  const effectiveSelectedId = useMemo(() => {
    if (selectedId && automations.some((a) => a.id === selectedId)) return selectedId;
    return automations[0]?.id ?? '';
  }, [automations, selectedId]);

  const selectedAutomation = useMemo(
    () => automations.find((a) => a.id === effectiveSelectedId) ?? null,
    [automations, effectiveSelectedId],
  );

  const runsQuery = useAutomationRuns(effectiveSelectedId, {
    enabled: Boolean(effectiveSelectedId),
  });
  const runs = runsQuery.data?.runs ?? [];

  const createAutomation = useCreateAutomation();
  const updateAutomation = useUpdateAutomation();
  const deleteAutomation = useDeleteAutomation();
  const runAutomation = useRunAutomation();

  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newProjectId, setNewProjectId] = useState('');
  const [newTriggerKind, setNewTriggerKind] = useState<TriggerKind>('manual');
  const [newSchedule, setNewSchedule] = useState('');
  const [newPresetId, setNewPresetId] = useState('');
  const [newPrompt, setNewPrompt] = useState('');
  const [newEnabled, setNewEnabled] = useState(true);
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
          schedule: auto.schedule,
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
    try {
      const res = await createAutomation.mutateAsync({
        name,
        project_id: newProjectId.trim() || undefined,
        trigger_kind: newTriggerKind,
        schedule: newSchedule.trim() || undefined,
        preset_id: newPresetId.trim() || undefined,
        prompt: newPrompt.trim() || undefined,
        enabled: newEnabled,
      });
      setCreateOpen(false);
      setNewName('');
      setNewSchedule('');
      setNewPrompt('');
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

  return (
    <div className={styles.subView}>
      <div className={styles.toolbar}>
        <div className={styles.toolbarLeft}>
          <StatusBadge tone="idle" label={`${automations.length} autopilot(s)`} />
          <StatusBadge tone="ok" label={`${automations.filter((a) => a.enabled).length} enabled`} />
        </div>
        <div className={styles.toolbarRight}>
          <Button size="sm" variant="primary" disabled={!client} onClick={() => setCreateOpen(true)}>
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
              title="No autopilots configured yet."
              icon="mission"
              action={
                <Button size="sm" variant="primary" onClick={() => setCreateOpen(true)}>
                  + New Autopilot
                </Button>
              }
            >
              Create manual, cron, git, CI, PR, or webhook autopilots to run autonomous workflows.
            </EmptyState>
          ) : (
            <div className={styles.list}>
              {automations.map((auto) => {
                const isBusy = busyId === auto.id;
                const isSelected = effectiveSelectedId === auto.id;
                return (
                  <div key={auto.id} className={styles.rowCard} data-selected={isSelected}>
                    <div className={styles.rowMain}>
                      <div className={styles.rowTitleLine}>
                        <StatusBadge tone={auto.enabled ? 'ok' : 'idle'} label={auto.enabled ? 'enabled' : 'paused'} />
                        <StatusBadge tone={triggerTone(auto.trigger_kind)} label={auto.trigger_kind} />
                        {auto.trigger_kind === 'webhook' ? <StatusBadge tone="info" label="replay ready" /> : null}
                        <button type="button" className={styles.inlineLinkBtn} onClick={() => setSelectedId(auto.id)}>
                          {auto.name}
                        </button>
                      </div>
                      <span className={styles.rowDetail}>
                        {auto.project_id ? `project:${auto.project_id} · ` : ''}
                        {auto.schedule ? `schedule:${auto.schedule} (UTC) · ` : ''}
                        {auto.preset_id ? `preset:${auto.preset_id} · ` : ''}
                        {auto.enabled ? 'auto-pause:armed · ' : 'auto-pause:standby · '}
                        last run: {formatUnixTime(auto.last_run_at)}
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
                      <Button size="sm" variant="danger" disabled={isBusy} onClick={() => void handleDelete(auto)}>
                        Delete
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Panel>

        <Panel
          title="Run History"
          meta={selectedAutomation ? `${selectedAutomation.name} · ${runs.length} run(s)` : 'Select an autopilot'}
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
              {runs.length === 0 ? (
                <EmptyState title="No runs recorded for this autopilot yet." />
              ) : (
                runs.map((run) => (
                  <div key={run.id} className={styles.rowCard}>
                    <div className={styles.rowMain}>
                      <div className={styles.rowTitleLine}>
                        <StatusBadge tone={runStatusTone(run.status)} label={run.status} />
                        <span className={styles.rowTitle}>{run.summary || run.id}</span>
                      </div>
                      <span className={styles.rowDetail}>
                        started {formatUnixTime(run.started_at)}
                        {run.finished_at > 0 ? ` · finished ${formatUnixTime(run.finished_at)}` : ''}
                        {run.artifact_path ? ` · artifact: ${run.artifact_path}` : ''}
                      </span>
                    </div>
                  </div>
                ))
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
            <Field label="Schedule / target (optional)">
              {(control) => (
                <TextInput
                  {...control}
                  mono
                  value={newSchedule}
                  placeholder="0 2 * * * or main"
                  onChange={(event) => setNewSchedule(event.target.value)}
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
          <label className={styles.checkboxLabel}>
            <input type="checkbox" checked={newEnabled} onChange={(event) => setNewEnabled(event.target.checked)} />{' '}
            Enabled immediately
          </label>
        </div>
      </Dialog>
    </div>
  );
}

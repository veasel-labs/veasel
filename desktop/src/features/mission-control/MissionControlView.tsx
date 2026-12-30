import { QueryClientContext, useQueryClient } from '@tanstack/react-query';
import { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useAutomations } from '../../data/automations';
import { useBackend } from '../../data/backend';
import { useBoardIssues } from '../../data/board';
import { useRunnerNodes } from '../../data/enterprise';
import { useFocusThreads } from '../../data/focus';
import { useGovernanceBreakers } from '../../data/governance';
import { useContinuousLoops } from '../../data/studios';
import {
  pathMatchesProject,
  projectIdMatches,
  resolveScopedProject,
  threadMatchesProject,
} from '../../data/projectScope';
import { useAttentionFeed, useMobileDevices, useUniversalProjects } from '../../data/unified';
import type {
  ContinuousLoopRecord,
  MobilePairCreateResponse,
  PairedDevice,
  WorkspaceWorktreeAdminEntry,
} from '../../lib/api/contracts';
import { qk } from '../../lib/query/keys';
import { authStatusLabel, providerAuthTone } from '../../data/workspace-capabilities';
import { useSessionContext } from '../../shell/useSessionContext';
import {
  AgentPortrait,
  Button,
  ConfirmAction,
  Pagination,
  Panel,
  StatusBadge,
  TextInput,
  usePagination,
  useReceipts,
  type AgentPortraitStatus,
  type Tone,
} from '../../ui';
import { Skeleton } from '../../ui/primitives';
import { ATTENTION_FILTERS, summarizeFleetAttention, type FleetAttentionFilter } from '../focus/attentionState';
import { useOptionalFleetAttention } from '../focus/useOptionalFleetAttention';
import { processRefineryQueue } from '../../data/teamwork';
import { PipelineRail } from '../live/PipelineRail';
import { AutopilotsTab } from './AutopilotsTab';
import { BotGatewaysTab } from './BotGatewaysTab';
import { EvalInspectorTab } from './EvalInspectorTab';
import { GoalsTab } from './GoalsTab';
import { GovernanceTab } from './GovernanceTab';
import { OpsBoardTab } from './OpsBoardTab';
import { SharingTab } from './SharingTab';
import { TaskLedgerTab } from './TaskLedgerTab';
import {
  decideMissionApproval,
  fetchMissionControlSnapshot,
  listAdminWorktrees,
  type MissionControlSnapshot,
  type PendingApprovalItem,
} from './missionControlApi';
import styles from './missionControl.module.css';

export type MissionControlTab =
  'fleet' | 'board' | 'goals' | 'tasks' | 'autopilots' | 'bots' | 'governance' | 'evals' | 'sharing';

const MISSION_TABS: ReadonlyArray<{ id: MissionControlTab; label: string }> = [
  { id: 'fleet', label: 'Live Fleet' },
  { id: 'board', label: 'Ops Board' },
  { id: 'goals', label: 'Goals' },
  { id: 'tasks', label: 'Task Ledger' },
  { id: 'autopilots', label: 'Autopilots' },
  { id: 'bots', label: 'Bot Gateways' },
  { id: 'governance', label: 'Governance' },
  { id: 'evals', label: 'ATIF Evals' },
  { id: 'sharing', label: 'Sharing & Nodes' },
];

function parseMissionTab(raw: string | null): MissionControlTab {
  if (
    raw === 'board' ||
    raw === 'goals' ||
    raw === 'tasks' ||
    raw === 'autopilots' ||
    raw === 'bots' ||
    raw === 'governance' ||
    raw === 'evals' ||
    raw === 'sharing' ||
    raw === 'fleet'
  ) {
    return raw;
  }
  return 'fleet';
}

function goalTone(status: string): Tone {
  const s = status.toLowerCase();
  if (s === 'completed' || s === 'accepted' || s === 'succeeded') return 'ok';
  if (s === 'failed' || s === 'rejected' || s === 'blocked') return 'err';
  if (s === 'running' || s === 'active' || s === 'in_progress') return 'info';
  if (s === 'pending' || s === 'admitted') return 'warn';
  return 'idle';
}

function teamworkTone(status: string): Tone {
  if (status === 'completed') return 'ok';
  if (status === 'failed') return 'err';
  if (status === 'interviewing') return 'warn';
  if (status === 'running' || status === 'planning' || status === 'verifying') return 'info';
  return 'idle';
}

function attentionPortraitStatus(state: string): AgentPortraitStatus {
  if (state === 'needs_you') return 'needs_you';
  if (state === 'stalled') return 'error';
  if (state === 'working') return 'running';
  return 'idle';
}

function teamworkPortraitStatus(status: string): AgentPortraitStatus {
  if (status === 'interviewing') return 'needs_you';
  if (status === 'failed') return 'error';
  if (status === 'running' || status === 'planning' || status === 'verifying') return 'running';
  return 'idle';
}

function formatShortTime(iso: string | undefined): string {
  if (!iso) return '-';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function approvalKindLabel(kind: PendingApprovalItem['kind']): string {
  switch (kind) {
    case 'cli':
      return 'CLI';
    case 'edit':
      return 'Edit';
    case 'command':
      return 'Shell';
    case 'mcp':
      return 'MCP';
    case 'creative_qa':
      return 'Creative QA';
    case 'social_publish':
      return 'Social Publish';
    case 'feedback':
      return 'Feedback';
    case 'task_blocked':
      return 'Blocked';
    default:
      return String(kind || 'Attention');
  }
}

function ContinuousLoopsSync({ onSync }: { onSync: (loops: readonly ContinuousLoopRecord[]) => void }) {
  const loopsQuery = useContinuousLoops();
  const loops = useMemo(
    () => (Array.isArray(loopsQuery.data?.loops) ? loopsQuery.data.loops : []),
    [loopsQuery.data?.loops],
  );
  useEffect(() => {
    onSync(loops);
  }, [loops, onSync]);
  return null;
}

export function attentionSyncFingerprint(
  items: ReadonlyArray<{ id: string; status: string; revision_hash?: string; invalidated_reason?: string }>,
  updatedAt = 0,
): string {
  const rows = items
    .map((item) => `${item.id}:${item.status}:${item.revision_hash ?? ''}:${item.invalidated_reason ?? ''}`)
    .join('|');
  return `${updatedAt}#${rows}`;
}

function AttentionAndMobileSync({
  onAttentionSignal,
  onDevices,
}: {
  onAttentionSignal: (signal: string) => void;
  onDevices: (devices: readonly PairedDevice[]) => void;
}) {
  const attention = useAttentionFeed({ status: 'pending' });
  const devices = useMobileDevices();
  useEffect(() => {
    onAttentionSignal(
      attentionSyncFingerprint(
        Array.isArray(attention.data?.items) ? attention.data.items : [],
        attention.dataUpdatedAt,
      ),
    );
  }, [attention.data?.items, attention.dataUpdatedAt, onAttentionSignal]);
  useEffect(() => {
    onDevices(Array.isArray(devices.data) ? devices.data : []);
  }, [devices.data, onDevices]);
  return null;
}

export default function MissionControlView() {
  const { threads, loaded: threadsLoaded } = useFocusThreads();
  const { client } = useBackend();
  const queryClient = useContext(QueryClientContext);
  const queryClientWrite = useQueryClient();
  const fleet = useOptionalFleetAttention();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { context, setContext, href } = useSessionContext();
  const { push: pushReceipt } = useReceipts();

  const scopedProjectId = context.project?.trim() ?? '';
  const universalProjectsQuery = useUniversalProjects(context.workspace, {
    enabled: typeof client?.projects === 'function',
  });
  const scopedProject = useMemo(
    () => resolveScopedProject(universalProjectsQuery.data?.projects ?? [], scopedProjectId),
    [scopedProjectId, universalProjectsQuery.data?.projects],
  );
  const scopedProjectLabel = scopedProject?.name ?? scopedProjectId;

  const activeTab = parseMissionTab(searchParams.get('tab') ?? searchParams.get('panel') ?? searchParams.get('modal'));
  const [inspectGoalId, setInspectGoalId] = useState<string>('');
  const [adminWorktrees, setAdminWorktrees] = useState<WorkspaceWorktreeAdminEntry[]>([]);
  const setActiveTab = useCallback(
    (next: MissionControlTab) => {
      const updated = new URLSearchParams(searchParams);
      updated.delete('panel');
      updated.delete('modal');
      if (next === 'fleet') {
        updated.delete('tab');
      } else {
        updated.set('tab', next);
      }
      setSearchParams(updated, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  const boardIssuesSummary = useBoardIssues({ project_id: scopedProjectId || undefined });
  const automationsSummary = useAutomations();
  const scopedAutomationsCount = useMemo(() => {
    const all = Array.isArray(automationsSummary.data?.automations) ? automationsSummary.data.automations : null;
    if (!all) return undefined;
    if (!scopedProjectId) return all.length;
    return all.filter((auto) => projectIdMatches(auto.project_id, scopedProjectId, scopedProject)).length;
  }, [automationsSummary.data?.automations, scopedProject, scopedProjectId]);
  const breakersSummary = useGovernanceBreakers({ include_resolved: false });
  const runnerNodesQuery = useRunnerNodes(undefined, { enabled: Boolean(queryClient) });
  const runnerNodes = Array.isArray(runnerNodesQuery.data?.nodes) ? runnerNodesQuery.data.nodes : [];

  const [snapshot, setSnapshot] = useState<MissionControlSnapshot | null>(null);
  const [continuousLoops, setContinuousLoops] = useState<readonly ContinuousLoopRecord[]>([]);
  const [sseAttentionSignal, setSseAttentionSignal] = useState<string>('');
  const [pairedDevices, setPairedDevices] = useState<readonly PairedDevice[]>([]);
  const [pairCode, setPairCode] = useState<MobilePairCreateResponse | null>(null);
  const [pairError, setPairError] = useState<string | null>(null);
  const [busyLoopId, setBusyLoopId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sessionFilter, setSessionFilter] = useState<FleetAttentionFilter>('all');
  const [sessionSearch, setSessionSearch] = useState('');
  const [rightRailTab, setRightRailTab] = useState<'goals-loops' | 'worktrees' | 'providers-mobile'>('goals-loops');
  const [busyApprovalKey, setBusyApprovalKey] = useState<string | null>(null);
  const [busyRefineryTeamId, setBusyRefineryTeamId] = useState<string | null>(null);

  const handleProcessRefinery = async (sessionId: string, teamId: string) => {
    setBusyRefineryTeamId(teamId);
    try {
      const res = await processRefineryQueue(sessionId, teamId);
      pushReceipt({
        tone: res.verified ? 'ok' : res.error ? 'err' : 'info',
        title: res.processed
          ? res.verified
            ? `Merged ${res.entry?.branch ?? 'branch'} onto ${res.target_branch}`
            : `Refinery ${res.entry?.status ?? 'failed'}: ${res.error ?? 'verification failed'}`
          : 'Refinery queue is empty',
        detail: teamId,
      });
      await refresh();
    } catch (err) {
      pushReceipt({
        tone: 'err',
        title: 'Refinery process failed',
        detail: err instanceof Error ? err.message : 'Unable to process Refinery queue.',
      });
    } finally {
      setBusyRefineryTeamId(null);
    }
  };

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [next, adminWtRes] = await Promise.all([
        fetchMissionControlSnapshot(threads),
        listAdminWorktrees().catch(() => ({ ok: false, worktrees: [] as WorkspaceWorktreeAdminEntry[] })),
      ]);
      setSnapshot(next);
      setAdminWorktrees(Array.isArray(adminWtRes?.worktrees) ? adminWtRes.worktrees : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Mission Control telemetry.');
    } finally {
      setLoading(false);
    }
  }, [threads]);

  useEffect(() => {
    if (!threadsLoaded) return;
    void refresh();
  }, [refresh, threadsLoaded, sseAttentionSignal]);

  const handleApproval = async (approval: PendingApprovalItem, decision: 'approve' | 'reject') => {
    const key = `${approval.kind}:${approval.sessionId}:${approval.id}`;
    setBusyApprovalKey(key);
    try {
      await decideMissionApproval(approval, decision, fetch, context.workspace);
      await queryClientWrite.invalidateQueries({ queryKey: qk.domain('attention') });
      pushReceipt({
        tone: decision === 'approve' ? 'ok' : 'warn',
        title: decision === 'approve' ? `Approved ${approval.title}` : `Denied ${approval.title}`,
        detail: approval.sessionTitle,
      });
      await refresh();
    } catch (err) {
      pushReceipt({
        tone: 'err',
        title: `Approval action failed`,
        detail: err instanceof Error ? err.message : 'Request rejected by backend.',
      });
    } finally {
      setBusyApprovalKey(null);
    }
  };

  const handleCreateMobilePair = async () => {
    if (!client) return;
    setPairError(null);
    try {
      const res = await client.createMobilePairing(300);
      setPairCode(res);
      pushReceipt({ tone: 'info', title: 'Mobile pairing code generated', detail: res.code });
    } catch (err) {
      setPairError(err instanceof Error ? err.message : 'Mobile pairing unavailable.');
    }
  };

  const handleRevokeDevice = async (deviceId: string) => {
    if (!client) return;
    await client.revokeMobileDevice(deviceId);
    await queryClientWrite.invalidateQueries({ queryKey: qk.domain('mobile') });
    pushReceipt({ tone: 'warn', title: 'Revoked mobile companion device', detail: deviceId });
  };

  const scopedFleetItems = useMemo(() => {
    if (!scopedProjectId) return fleet.items;
    return fleet.items.filter((item) => threadMatchesProject(item.thread, scopedProjectId, scopedProject));
  }, [fleet.items, scopedProject, scopedProjectId]);

  const scopedFleetCounts = useMemo(
    () => summarizeFleetAttention(scopedFleetItems.map((item) => item.summary)),
    [scopedFleetItems],
  );

  const scopedSessionIds = useMemo(() => {
    if (!scopedProjectId) return null;
    return new Set(scopedFleetItems.map((item) => item.thread.id));
  }, [scopedFleetItems, scopedProjectId]);

  const filteredSessions = useMemo(() => {
    const q = sessionSearch.trim().toLowerCase();
    return scopedFleetItems.filter((item) => {
      if (sessionFilter !== 'all' && item.summary.state !== sessionFilter) return false;
      if (!q) return true;
      return [item.thread.title, item.thread.id, item.thread.provider, item.thread.model, item.thread.cwd]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });
  }, [scopedFleetItems, sessionFilter, sessionSearch]);

  const readyCliCount = useMemo(
    () =>
      (Array.isArray(snapshot?.cliProviders) ? snapshot.cliProviders : []).filter(
        (p) => p.installed && p.launchable !== false,
      ).length,
    [snapshot],
  );
  const configuredDirectCount = useMemo(
    () => (Array.isArray(snapshot?.directProviders) ? snapshot.directProviders : []).filter((p) => p.configured).length,
    [snapshot],
  );

  const pendingApprovals = useMemo(() => {
    const all = Array.isArray(snapshot?.approvals) ? snapshot.approvals : [];
    if (!scopedSessionIds) return all;
    return all.filter((item) => {
      if (item.projectId) return item.projectId === scopedProjectId;
      if (item.attentionId) return true;
      return scopedSessionIds.has(item.sessionId);
    });
  }, [scopedProjectId, scopedSessionIds, snapshot?.approvals]);
  const activeTeamwork = useMemo(() => {
    const all = Array.isArray(snapshot?.teamwork) ? snapshot.teamwork : [];
    if (!scopedSessionIds) return all;
    return all.filter((item) => scopedSessionIds.has(item.sessionId));
  }, [scopedSessionIds, snapshot?.teamwork]);
  const goals = useMemo(() => (Array.isArray(snapshot?.goals) ? snapshot.goals : []), [snapshot?.goals]);
  const worktrees = useMemo(() => {
    const all = Array.isArray(snapshot?.worktrees) ? snapshot.worktrees : [];
    if (!scopedProjectId) return all;
    return all.filter((wt) => pathMatchesProject(wt.path, scopedProjectId, scopedProject));
  }, [scopedProject, scopedProjectId, snapshot?.worktrees]);
  const combinedWorktrees = useMemo(() => {
    const dedupedAdmin = adminWorktrees.filter((awt) => !worktrees.some((wt) => wt.path === awt.path));
    return [
      ...worktrees.map((wt) => ({ kind: 'session' as const, key: wt.path, wt })),
      ...dedupedAdmin.map((awt) => ({ kind: 'admin' as const, key: `admin:${awt.path}`, awt })),
    ];
  }, [adminWorktrees, worktrees]);
  const cliProviders = Array.isArray(snapshot?.cliProviders) ? snapshot.cliProviders : [];
  const directProviders = Array.isArray(snapshot?.directProviders) ? snapshot.directProviders : [];

  const approvalsPagination = usePagination(pendingApprovals, 6, scopedProjectId);
  const sessionsPagination = usePagination(
    filteredSessions,
    8,
    `${scopedProjectId}:${sessionFilter}:${sessionSearch.trim().toLowerCase()}`,
  );
  const teamworkPagination = usePagination(activeTeamwork, 4, scopedProjectId);
  const goalsPagination = usePagination(goals, 5, 'fleet-goals');
  const worktreesPagination = usePagination(combinedWorktrees, 6, scopedProjectId);
  const loopsPagination = usePagination(continuousLoops, 5, 'fleet-loops');

  const liveAttentionCount = Math.max(pendingApprovals.length, scopedFleetCounts.needs_you);
  const activeDevicesCount = pairedDevices.filter((d) => !d.revoked).length;
  const scopedSessionCount = scopedProjectId
    ? scopedFleetItems.length
    : Math.max(threads.length, scopedFleetItems.length);

  const handleLoopAction = async (loop: ContinuousLoopRecord, action: 'tick' | 'pause' | 'resume') => {
    if (!client) return;
    setBusyLoopId(loop.id);
    try {
      if (action === 'tick') {
        const res = await client.tickContinuousLoop(loop.id);
        pushReceipt({
          tone: res.loop.status === 'paused' || res.missed_detected ? 'warn' : 'ok',
          title: `Loop ${loop.name}: ${res.action || res.loop.status}`,
          detail: `Fencing token #${res.loop.fencing_token}${res.missed_detected ? ' · missed window detected' : ''}`,
        });
      } else if (action === 'pause') {
        await client.pauseContinuousLoop(loop.id);
        pushReceipt({ tone: 'warn', title: `Paused loop ${loop.name}` });
      } else {
        await client.resumeContinuousLoop(loop.id);
        pushReceipt({ tone: 'ok', title: `Resumed loop ${loop.name}` });
      }
    } catch (err) {
      pushReceipt({
        tone: 'err',
        title: `Loop ${action} failed`,
        detail: err instanceof Error ? err.message : 'Unable to update continuous loop.',
      });
    } finally {
      setBusyLoopId(null);
    }
  };

  return (
    <div className={styles.mission}>
      {queryClient ? <ContinuousLoopsSync onSync={setContinuousLoops} /> : null}
      {queryClient ? (
        <AttentionAndMobileSync onAttentionSignal={setSseAttentionSignal} onDevices={setPairedDevices} />
      ) : null}
      <header className={styles.headerRow}>
        <div className={styles.headerMeta}>
          <span className={styles.eyebrow}>Live SSE runtime telemetry</span>
          <h1 className={styles.title}>Mission Control</h1>
          <p className={styles.subtitle}>
            Unified Attention &amp; Approvals inbox, Ops Kanban Board, Autopilots, Governance Budgets &amp; Circuit
            Breakers, and consolidated fleet telemetry.
          </p>
        </div>
        <div className={styles.headerActions}>
          <StatusBadge
            tone={snapshot?.health.online ? 'ok' : snapshot ? 'err' : 'idle'}
            label={
              snapshot?.health.online
                ? `Backend online${snapshot.health.version ? ` · v${snapshot.health.version}` : ''}`
                : snapshot
                  ? 'Backend offline'
                  : 'Connecting…'
            }
          />
          <StatusBadge tone="info" label="SSE Live" />
          {scopedProjectId ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setContext({ project: '' })}
              title="Clear active project filter and show all projects"
            >
              Project: {scopedProjectLabel} ×
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" onClick={() => navigate(href('/projects'))}>
            Projects
          </Button>
          <Button size="sm" variant="ghost" onClick={() => navigate(href('/studios'))}>
            Studios
          </Button>
          <Button size="sm" variant="ghost" onClick={() => navigate(href('/people'))}>
            People
          </Button>
          <Button
            size="sm"
            variant="primary"
            busy={manualRefreshing}
            busyLabel="Syncing..."
            onClick={() => {
              setManualRefreshing(true);
              void refresh().finally(() => setManualRefreshing(false));
            }}
          >
            Refresh
          </Button>
        </div>
      </header>

      <div className={styles.subNav} role="tablist" aria-label="Mission Control sections">
        {MISSION_TABS.map((tabDef) => {
          const count =
            tabDef.id === 'fleet'
              ? liveAttentionCount > 0
                ? liveAttentionCount
                : undefined
              : tabDef.id === 'goals'
                ? snapshot
                  ? goals.length
                  : undefined
                : tabDef.id === 'board'
                  ? Array.isArray(boardIssuesSummary.data?.issues)
                    ? boardIssuesSummary.data.issues.length
                    : undefined
                  : tabDef.id === 'autopilots'
                    ? scopedAutomationsCount
                    : tabDef.id === 'governance'
                      ? Array.isArray(breakersSummary.data?.events)
                        ? breakersSummary.data.events.filter((e) => !e.resolved).length
                        : undefined
                      : tabDef.id === 'sharing' && runnerNodes.length > 0
                        ? runnerNodes.length
                        : undefined;
          return (
            <button
              key={tabDef.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tabDef.id}
              className={styles.subNavTab}
              data-active={activeTab === tabDef.id}
              onClick={() => setActiveTab(tabDef.id)}
            >
              <span>{tabDef.label}</span>
              {typeof count === 'number' ? <span className={styles.subNavCount}>{count}</span> : null}
            </button>
          );
        })}
      </div>

      {activeTab === 'board' ? <OpsBoardTab /> : null}
      {activeTab === 'goals' ? <GoalsTab initialGoalId={inspectGoalId} /> : null}
      {activeTab === 'tasks' ? <TaskLedgerTab /> : null}
      {activeTab === 'autopilots' ? <AutopilotsTab /> : null}
      {activeTab === 'bots' ? <BotGatewaysTab /> : null}
      {activeTab === 'governance' ? <GovernanceTab /> : null}
      {activeTab === 'evals' ? <EvalInspectorTab /> : null}
      {activeTab === 'sharing' ? <SharingTab /> : null}

      {activeTab === 'fleet' ? (
        <>
          {error ? (
            <Panel title="Backend sync warning" tone="notice">
              <p className={styles.emptyNote}>{error}</p>
            </Panel>
          ) : null}

          {loading && !snapshot ? (
            <section className={styles.telemetryStrip} aria-label="Loading operational counts">
              {Array.from({ length: 6 }, (_, idx) => (
                <div key={idx} className={styles.metricCell}>
                  <Skeleton variant="line" width="55%" />
                  <Skeleton variant="line" width="35%" height={20} />
                </div>
              ))}
            </section>
          ) : null}

          {/* Strictly live telemetry strip - zero hardcoded numbers */}
          <section className={styles.telemetryStrip} aria-label="Live operational counts">
            <div className={styles.metricCell}>
              <span className={styles.metricLabel}>Sessions</span>
              <span className={styles.metricValue}>{scopedSessionCount}</span>
              <span className={styles.metricSub}>
                {scopedFleetCounts.working} working · {scopedFleetCounts.idle} idle
              </span>
            </div>
            <div
              className={styles.metricCell}
              data-tone={pendingApprovals.length > 0 || scopedFleetCounts.needs_you > 0 ? 'warn' : undefined}
            >
              <span className={styles.metricLabel}>Approvals</span>
              <span className={styles.metricValue}>{pendingApprovals.length}</span>
              <span className={styles.metricSub}>
                {scopedFleetCounts.needs_you} {scopedFleetCounts.needs_you === 1 ? 'session needs' : 'sessions need'}{' '}
                you
              </span>
            </div>
            <div className={styles.metricCell}>
              <span className={styles.metricLabel}>Teamwork</span>
              <span className={styles.metricValue}>{activeTeamwork.length}</span>
              <span className={styles.metricSub}>
                {activeTeamwork.filter((t) => t.snapshot.run.status === 'running').length} active runs
              </span>
            </div>
            <div className={styles.metricCell}>
              <span className={styles.metricLabel}>Goals</span>
              <span className={styles.metricValue}>{goals.length}</span>
              <span className={styles.metricSub}>{goals.reduce((acc, g) => acc + g.taskCount, 0)} tasks tracked</span>
            </div>
            <div className={styles.metricCell}>
              <span className={styles.metricLabel}>Worktrees</span>
              <span className={styles.metricValue}>{combinedWorktrees.length}</span>
              <span className={styles.metricSub}>
                {worktrees.filter((w) => w.locked).length} locked · {worktrees.filter((w) => w.missing).length} missing
              </span>
            </div>
            <div className={styles.metricCell}>
              <span className={styles.metricLabel}>Providers</span>
              <span className={styles.metricValue}>{readyCliCount + configuredDirectCount}</span>
              <span className={styles.metricSub}>
                {readyCliCount} CLI · {configuredDirectCount} API ready
              </span>
            </div>
            {runnerNodes.length > 0 ? (
              <div className={styles.metricCell}>
                <span className={styles.metricLabel}>Runner Nodes</span>
                <span className={styles.metricValue}>
                  {runnerNodes.filter((n) => n.status === 'online' || n.status === 'busy').length}/{runnerNodes.length}
                </span>
                <span className={styles.metricSub}>
                  {runnerNodes.filter((n) => n.status === 'draining').length} draining
                </span>
              </div>
            ) : null}
            {snapshot?.usage.reported ? (
              <div className={styles.metricCell}>
                <span className={styles.metricLabel}>Reported Usage</span>
                <span className={styles.metricValue}>
                  {(snapshot.usage.inputTokens + snapshot.usage.outputTokens).toLocaleString()} tok
                </span>
                <span className={styles.metricSub}>
                  {snapshot.usage.costUsd > 0 ? `$${snapshot.usage.costUsd.toFixed(4)}` : 'Backend reported'}
                </span>
              </div>
            ) : null}
          </section>

          <PipelineRail />

          <div className={styles.columns}>
            {/* Primary left column: Approvals, Sessions, Teamwork */}
            <div className={styles.column}>
              <Panel
                title="Pending Approvals"
                tone={pendingApprovals.length > 0 ? 'notice' : 'menu'}
                meta={
                  pendingApprovals.length > 0
                    ? `${pendingApprovals.length} request${pendingApprovals.length === 1 ? '' : 's'} awaiting your decision`
                    : 'CLI, workspace edit, shell command, and MCP approval queues'
                }
              >
                {pendingApprovals.length === 0 ? (
                  <p className={styles.emptyNote}>No pending approval requests across active sessions.</p>
                ) : (
                  <div className={styles.list}>
                    {approvalsPagination.pageItems.map((approval) => {
                      const key = `${approval.kind}:${approval.sessionId}:${approval.id}`;
                      const busy = busyApprovalKey === key;
                      const linkedTeam = activeTeamwork.find((t) => t.sessionId === approval.sessionId);
                      const blockedTasks = (
                        Array.isArray(linkedTeam?.snapshot?.tasks) ? linkedTeam.snapshot.tasks : []
                      ).filter((t) => t.status === 'blocked' || t.status === 'pending');
                      return (
                        <div key={key} className={styles.rowCard} data-kind="approval">
                          <AgentPortrait
                            seed={`${approval.sessionTitle} ${approval.kind} ${approval.sessionId}`}
                            size={28}
                            status="needs_you"
                          />
                          <div className={styles.rowMain}>
                            <div className={styles.rowTitleLine}>
                              <StatusBadge tone="warn" label={approvalKindLabel(approval.kind)} />
                              <span className={styles.rowTitle}>{approval.title}</span>
                              <span className={styles.mono}>{approval.sessionTitle}</span>
                              {approval.revisionHash ? (
                                <span className={styles.mono}>rev:{approval.revisionHash.slice(0, 8)}</span>
                              ) : null}
                              {blockedTasks.length > 0 ? (
                                <StatusBadge
                                  tone="err"
                                  label={`blocks ${blockedTasks.length} task${blockedTasks.length === 1 ? '' : 's'}`}
                                />
                              ) : null}
                            </div>
                            {approval.invalidatedReason ? (
                              <span className={styles.rowDetail} role="alert">
                                Approval invalidated ({approval.invalidatedReason}) - review updated payload before
                                approving.
                              </span>
                            ) : null}
                            {approval.detail ? (
                              <span className={styles.rowDetail} title={approval.detail}>
                                {approval.detail}
                              </span>
                            ) : null}
                          </div>
                          <div className={styles.rowActions}>
                            <Button
                              size="sm"
                              variant="primary"
                              busy={busy}
                              busyLabel="…"
                              onClick={() => void handleApproval(approval, 'approve')}
                            >
                              Approve
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              disabled={busy}
                              onClick={() => void handleApproval(approval, 'reject')}
                            >
                              Deny
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => navigate(href('/focus', { thread: approval.sessionId }))}
                            >
                              Focus
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                    <Pagination
                      pagination={approvalsPagination}
                      label="Pending approvals"
                      itemName="approval"
                      compact
                    />
                  </div>
                )}
              </Panel>

              <Panel
                title="Agent Sessions"
                meta={`${filteredSessions.length} of ${scopedFleetItems.length} sessions · sorted by attention priority`}
              >
                <div className={styles.toolbar}>
                  <div className={styles.filterBar} role="group" aria-label="Filter sessions by attention">
                    {ATTENTION_FILTERS.map((f) => {
                      const count = f.id === 'all' ? scopedFleetCounts.all : scopedFleetCounts[f.id];
                      return (
                        <button
                          key={f.id}
                          type="button"
                          className={styles.filterBtn}
                          data-active={sessionFilter === f.id}
                          onClick={() => setSessionFilter(f.id)}
                        >
                          {f.label} ({count})
                        </button>
                      );
                    })}
                  </div>
                  <TextInput
                    type="search"
                    aria-label="Search agent sessions"
                    className={styles.searchInput}
                    placeholder="Search sessions, provider, workspace..."
                    value={sessionSearch}
                    onChange={(event) => setSessionSearch(event.target.value)}
                  />
                </div>

                {filteredSessions.length === 0 ? (
                  <p className={styles.emptyNote}>No sessions match this filter.</p>
                ) : (
                  <div className={styles.list}>
                    {sessionsPagination.pageItems.map(({ thread, summary }) => (
                      <div key={thread.id} className={styles.rowCard} data-attention={summary.state}>
                        <AgentPortrait
                          seed={`${thread.title} ${thread.provider} ${thread.id}`}
                          size={28}
                          status={attentionPortraitStatus(summary.state)}
                        />
                        <div className={styles.rowMain}>
                          <div className={styles.rowTitleLine}>
                            <StatusBadge tone={summary.tone} label={summary.label} />
                            <span className={styles.rowTitle} title={thread.title || thread.id}>
                              {thread.title || thread.id}
                            </span>
                            {thread.provider ? <StatusBadge tone="idle" label={thread.provider} /> : null}
                            {thread.model ? <span className={styles.mono}>{thread.model}</span> : null}
                          </div>
                          <span className={styles.rowDetail} title={thread.cwd}>
                            {summary.reason} · {thread.cwd || 'No workspace'} · updated{' '}
                            {formatShortTime(thread.updatedAt)}
                          </span>
                        </div>
                        <div className={styles.rowActions}>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => navigate(href('/focus', { thread: thread.id }))}
                          >
                            Focus
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => navigate(href('/code', { session: thread.id }))}
                          >
                            Code
                          </Button>
                        </div>
                      </div>
                    ))}
                    <Pagination pagination={sessionsPagination} label="Agent sessions" itemName="session" compact />
                  </div>
                )}
              </Panel>

              <Panel
                title="Teamwork & Swarms"
                meta="Live multi-agent /teamwork runs, verification gates, and Refinery queue"
              >
                {activeTeamwork.length === 0 ? (
                  <p className={styles.emptyNote}>No active or recent teamwork runs reported by the backend.</p>
                ) : (
                  <div className={styles.list}>
                    {teamworkPagination.pageItems.map(
                      ({ sessionId, sessionTitle, snapshot: snap, mergeQueue, ciRemediations }) => {
                        const snapTasks = Array.isArray(snap?.tasks) ? snap.tasks : [];
                        const snapMembers = Array.isArray(snap?.members) ? snap.members : [];
                        const safeMergeQueue = Array.isArray(mergeQueue) ? mergeQueue : [];
                        const safeCiRemediations = Array.isArray(ciRemediations) ? ciRemediations : [];
                        const totalTasks = snapTasks.length;
                        const doneTasks = snapTasks.filter((t) => t.status === 'completed').length;
                        const specStatus = snap?.run?.spec_review_status || 'pending';
                        const qualityStatus = snap?.run?.quality_review_status || 'pending';
                        const queuedCount = safeMergeQueue.filter((q) => q.status === 'queued').length;
                        const conflictCount = safeMergeQueue.filter(
                          (q) => q.status === 'conflict' || q.status === 'failed',
                        ).length;
                        const latestCi = safeCiRemediations[safeCiRemediations.length - 1];
                        return (
                          <div key={`${sessionId}:${snap.run.id}`} className={styles.rowCard} data-kind="teamwork">
                            <AgentPortrait
                              seed={`${snap.run.goal || sessionTitle} architect ${snap.run.id}`}
                              size={28}
                              status={teamworkPortraitStatus(snap.run.status)}
                            />
                            <div className={styles.rowMain}>
                              <div className={styles.rowTitleLine}>
                                <StatusBadge tone={teamworkTone(snap.run.status)} label={snap.run.status} />
                                <span className={styles.rowTitle}>{snap.run.goal || snap.run.id}</span>
                                {snap.run.topology ? <StatusBadge tone="info" label={snap.run.topology} /> : null}
                                <StatusBadge
                                  tone={specStatus === 'passed' ? 'ok' : specStatus === 'failed' ? 'err' : 'idle'}
                                  label={`spec:${specStatus}`}
                                />
                                <StatusBadge
                                  tone={qualityStatus === 'passed' ? 'ok' : qualityStatus === 'failed' ? 'err' : 'idle'}
                                  label={`quality:${qualityStatus}`}
                                />
                              </div>
                              <span className={styles.rowDetail}>
                                {sessionTitle} · {snapMembers.length} members (
                                {snapMembers
                                  .map(
                                    (m) =>
                                      `${m.name}:${m.ephemeral !== false && !m.person_id ? 'Ephemeral' : 'Persistent'}`,
                                  )
                                  .join(', ') || 'none'}
                                ) · {doneTasks}/{totalTasks} tasks complete
                                {safeMergeQueue.length > 0
                                  ? ` · Refinery: ${safeMergeQueue.length} (${queuedCount} queued${conflictCount > 0 ? `, ${conflictCount} conflict` : ''})`
                                  : ''}
                                {latestCi
                                  ? ` · CI remediation: ${latestCi.attempt}/${latestCi.max_attempts} (${latestCi.status})`
                                  : ''}
                              </span>
                              {safeMergeQueue.map((entry) => (
                                <span key={entry.id} className={styles.rowDetail}>
                                  Queue #{entry.position}: {entry.branch} [{entry.status}]
                                  {entry.conflict_detail ? ` - ${entry.conflict_detail}` : ''}
                                </span>
                              ))}
                            </div>
                            <div className={styles.rowActions}>
                              {queuedCount > 0 ? (
                                <Button
                                  size="sm"
                                  variant="primary"
                                  busy={busyRefineryTeamId === snap.run.id}
                                  busyLabel="Merging…"
                                  onClick={() => void handleProcessRefinery(sessionId, snap.run.id)}
                                >
                                  Process Queue
                                </Button>
                              ) : null}
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => navigate(href('/focus', { thread: sessionId }))}
                              >
                                Inspect
                              </Button>
                            </div>
                          </div>
                        );
                      },
                    )}
                    <Pagination pagination={teamworkPagination} label="Teamwork runs" itemName="run" compact />
                  </div>
                )}
              </Panel>
            </div>

            {/* Secondary right column: tabbed Goals & Loops, Worktrees, Providers & Mobile */}
            <div className={styles.column}>
              <div className={styles.innerTabBar} role="tablist" aria-label="Live Fleet right rail sections">
                <button
                  type="button"
                  role="tab"
                  aria-selected={rightRailTab === 'goals-loops'}
                  className={styles.innerTab}
                  data-active={rightRailTab === 'goals-loops'}
                  onClick={() => setRightRailTab('goals-loops')}
                >
                  <span>Overview &amp; Loops</span>
                  <span className={styles.innerTabCount}>{goals.length + continuousLoops.length}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={rightRailTab === 'worktrees'}
                  className={styles.innerTab}
                  data-active={rightRailTab === 'worktrees'}
                  onClick={() => setRightRailTab('worktrees')}
                >
                  <span>Worktrees</span>
                  <span className={styles.innerTabCount}>{combinedWorktrees.length}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={rightRailTab === 'providers-mobile'}
                  className={styles.innerTab}
                  data-active={rightRailTab === 'providers-mobile'}
                  onClick={() => setRightRailTab('providers-mobile')}
                >
                  <span>Providers &amp; Mobile</span>
                  <span className={styles.innerTabCount}>
                    {readyCliCount + configuredDirectCount + activeDevicesCount}
                  </span>
                </button>
              </div>

              {rightRailTab === 'goals-loops' ? (
                <>
                  <Panel
                    title="Goals"
                    meta="Admitted goals from /v1/goals"
                    actions={
                      <Button size="sm" variant="primary" onClick={() => setActiveTab('goals')}>
                        Admit / Inspect Goals
                      </Button>
                    }
                  >
                    {goals.length === 0 ? (
                      <p className={styles.emptyNote}>No goals admitted on this Veasel runtime yet.</p>
                    ) : (
                      <div className={styles.list}>
                        {goalsPagination.pageItems.map((goal) => (
                          <div key={goal.id} className={styles.rowCard}>
                            <div className={styles.rowMain}>
                              <div className={styles.rowTitleLine}>
                                <StatusBadge tone={goalTone(goal.status)} label={goal.status} />
                                <span className={styles.rowTitle}>{goal.title}</span>
                              </div>
                              <span className={styles.rowDetail}>
                                {goal.completedTaskCount}/{goal.taskCount} tasks
                                {goal.delivery_mode ? ` · ${goal.delivery_mode}` : ''}
                                {goal.deadline ? ` · due ${goal.deadline}` : ''}
                              </span>
                            </div>
                            <div className={styles.rowActions}>
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => {
                                  setInspectGoalId(goal.id);
                                  setActiveTab('goals');
                                }}
                              >
                                Inspect
                              </Button>
                            </div>
                          </div>
                        ))}
                        <Pagination pagination={goalsPagination} label="Goals" itemName="goal" compact />
                      </div>
                    )}
                  </Panel>

                  <Panel
                    title="Bounded Continuous Loops"
                    meta="SQLite-leased scheduled monitors with single-writer fencing and missed-window budgets"
                    actions={
                      <Button size="sm" variant="ghost" onClick={() => navigate(href('/studios'))}>
                        Studios &amp; Doctor
                      </Button>
                    }
                  >
                    {continuousLoops.length === 0 ? (
                      <p className={styles.emptyNote}>No continuous studio loops registered for this workspace yet.</p>
                    ) : (
                      <div className={styles.list}>
                        {loopsPagination.pageItems.map((loop) => {
                          const busy = busyLoopId === loop.id;
                          const paused = loop.status === 'paused';
                          return (
                            <div key={loop.id} className={styles.rowCard}>
                              <div className={styles.rowMain}>
                                <div className={styles.rowTitleLine}>
                                  <StatusBadge
                                    tone={
                                      paused
                                        ? 'warn'
                                        : loop.status === 'failed' || loop.status === 'fenced'
                                          ? 'err'
                                          : 'ok'
                                    }
                                    label={paused ? 'Paused' : loop.status || 'Active'}
                                  />
                                  <span className={styles.rowTitle}>{loop.name}</span>
                                  <span className={styles.rowMeta}>{loop.cadence}</span>
                                </div>
                                <span className={styles.rowDetail}>
                                  Token #{loop.fencing_token} · missed {loop.missed_windows}
                                  {loop.last_error ? ` · ${loop.last_error}` : ''}
                                </span>
                              </div>
                              <div className={styles.rowActions}>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  disabled={busy || !client}
                                  onClick={() => void handleLoopAction(loop, 'tick')}
                                >
                                  Tick
                                </Button>
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  disabled={busy || !client}
                                  onClick={() => void handleLoopAction(loop, paused ? 'resume' : 'pause')}
                                >
                                  {paused ? 'Resume' : 'Pause'}
                                </Button>
                              </div>
                            </div>
                          );
                        })}
                        <Pagination pagination={loopsPagination} label="Continuous loops" itemName="loop" compact />
                      </div>
                    )}
                  </Panel>
                </>
              ) : null}

              {rightRailTab === 'worktrees' ? (
                <Panel
                  title="Git Worktrees"
                  meta="Live session worktrees & global admin overview (/v1/worktrees/admin)"
                >
                  {combinedWorktrees.length === 0 ? (
                    <p className={styles.emptyNote}>No Git worktrees reported for active session directories.</p>
                  ) : (
                    <div className={styles.list}>
                      {worktreesPagination.pageItems.map((entry) =>
                        entry.kind === 'session' ? (
                          <div key={entry.key} className={styles.rowCard}>
                            <div className={styles.rowMain}>
                              <div className={styles.rowTitleLine}>
                                <span className={styles.rowTitle}>{entry.wt.branch || '(detached)'}</span>
                                {entry.wt.is_main ? <StatusBadge tone="info" label="main" /> : null}
                                {entry.wt.locked ? <StatusBadge tone="warn" label="locked" /> : null}
                                {entry.wt.missing ? <StatusBadge tone="err" label="missing" /> : null}
                              </div>
                              <span className={styles.rowDetail} title={entry.wt.path}>
                                {entry.wt.head ? `${entry.wt.head.slice(0, 8)} · ` : ''}
                                {entry.wt.path}
                              </span>
                            </div>
                            <div className={styles.rowActions}>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => navigate(href('/code', { session: entry.wt.sessionId }))}
                              >
                                Code
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <div key={entry.key} className={styles.rowCard}>
                            <div className={styles.rowMain}>
                              <div className={styles.rowTitleLine}>
                                <span className={styles.rowTitle}>{entry.awt.branch || '(detached)'}</span>
                                {entry.awt.is_main ? <StatusBadge tone="info" label="main" /> : null}
                                {entry.awt.locked ? <StatusBadge tone="warn" label="locked" /> : null}
                                {entry.awt.dirty ? <StatusBadge tone="warn" label="dirty" /> : null}
                                {entry.awt.unmerged ? <StatusBadge tone="warn" label="unmerged" /> : null}
                                {entry.awt.missing ? <StatusBadge tone="err" label="missing" /> : null}
                              </div>
                              <span className={styles.rowDetail} title={entry.awt.path}>
                                {entry.awt.base_commit ? `${entry.awt.base_commit.slice(0, 8)} · ` : ''}
                                {Math.round((entry.awt.disk_bytes || 0) / 1024)} KiB · {entry.awt.path}
                              </span>
                            </div>
                          </div>
                        ),
                      )}
                      <Pagination pagination={worktreesPagination} label="Git worktrees" itemName="worktree" compact />
                    </div>
                  )}
                </Panel>
              ) : null}

              {rightRailTab === 'providers-mobile' ? (
                <>
                  <Panel
                    title="Mobile Companion Pairing"
                    meta={`${activeDevicesCount} active device(s)`}
                    actions={
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={!client}
                        onClick={() => void handleCreateMobilePair()}
                      >
                        Generate Pair Code
                      </Button>
                    }
                  >
                    {pairError ? <p className={styles.emptyNote}>{pairError}</p> : null}
                    {pairCode ? (
                      <div className={styles.rowCard} role="status">
                        <div className={styles.rowMain}>
                          <span className={styles.rowTitle}>Pairing Code: {pairCode.code}</span>
                          <span className={styles.rowDetail}>
                            Expires {formatShortTime(pairCode.expires_at)} · {pairCode.pair_url}
                          </span>
                        </div>
                      </div>
                    ) : null}
                    {pairedDevices.length === 0 ? (
                      <p className={styles.emptyNote}>
                        No mobile companions paired yet. Start serve with --pair-qr and generate a pairing code to
                        triage on LAN.
                      </p>
                    ) : (
                      <div className={styles.list}>
                        {pairedDevices.map((dev) => (
                          <div key={dev.id} className={styles.rowCard}>
                            <div className={styles.rowMain}>
                              <div className={styles.rowTitleLine}>
                                <StatusBadge
                                  tone={dev.revoked ? 'idle' : 'ok'}
                                  label={dev.revoked ? 'Revoked' : 'Paired'}
                                />
                                <span className={styles.rowTitle}>{dev.device_name || dev.id}</span>
                                <span className={styles.mono}>{dev.platform}</span>
                              </div>
                              <span className={styles.rowDetail}>Last seen {formatShortTime(dev.last_seen)}</span>
                            </div>
                            {!dev.revoked ? (
                              <div className={styles.rowActions}>
                                <ConfirmAction
                                  label="Revoke"
                                  size="sm"
                                  variant="danger"
                                  title={`Revoke device ${dev.device_name || dev.id}?`}
                                  description="Revokes this mobile companion's pairing credentials immediately. You will need a new pairing code to reconnect."
                                  confirmLabel="Revoke device"
                                  onConfirm={() => void handleRevokeDevice(dev.id)}
                                />
                              </div>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    )}
                  </Panel>

                  <Panel
                    title="Provider Health"
                    meta="Installed CLI harnesses & configured direct-API providers"
                    actions={
                      <Button size="sm" variant="ghost" onClick={() => navigate(href('/providers'))}>
                        Configure
                      </Button>
                    }
                  >
                    {cliProviders.length === 0 && directProviders.length === 0 ? (
                      <p className={styles.emptyNote}>Waiting for provider inventory from the backend.</p>
                    ) : (
                      <div className={styles.list}>
                        {cliProviders.map((provider) => (
                          <div key={`cli:${provider.id}`} className={styles.rowCard}>
                            <div className={styles.rowMain}>
                              <div className={styles.rowTitleLine}>
                                <StatusBadge
                                  tone={provider.installed ? providerAuthTone(provider.auth_state) : 'idle'}
                                  label={provider.installed ? authStatusLabel(provider.auth_state) : 'Not installed'}
                                />
                                <span className={styles.rowTitle}>{provider.name}</span>
                              </div>
                              <span className={styles.rowDetail}>
                                {provider.protocol}
                                {provider.version ? ` · ${provider.version}` : ''}
                                {provider.launch_reason ? ` · ${provider.launch_reason}` : ''}
                              </span>
                            </div>
                          </div>
                        ))}
                        {directProviders.map((dp) => (
                          <div key={`api:${dp.provider}`} className={styles.rowCard}>
                            <div className={styles.rowMain}>
                              <div className={styles.rowTitleLine}>
                                <StatusBadge
                                  tone={dp.configured ? 'ok' : 'idle'}
                                  label={dp.configured ? 'API ready' : 'Unconfigured'}
                                />
                                <span className={styles.rowTitle}>{dp.provider}</span>
                                {dp.isDefault ? <StatusBadge tone="info" label="default" /> : null}
                              </div>
                              {dp.model ? <span className={styles.rowDetail}>{dp.model}</span> : null}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </Panel>
                </>
              ) : null}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}

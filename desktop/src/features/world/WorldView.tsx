import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useFocusBackendDown, useFocusOperations, useFocusProviders, useFocusThreads } from '../../data/focus';
import {
  classifySessionAttention,
  getCachedSessionSignals,
  readLastFocusThreadId,
  summarizeFleetAttention,
  useAttentionCacheTick,
} from '../focus/attentionState';
import { threadTitle } from '../focus/labels';
import { useMemoryFile, useMemoryList } from '../../data/memory';
import { useBackend } from '../../data/backend';
import { useSessionContext } from '../../shell/useSessionContext';
import {
  decideMissionApproval,
  fetchMissionControlSnapshot,
  type PendingApprovalItem,
} from '../mission-control/missionControlApi';
import { MemoryRecordInspector } from './MemoryRecordInspector';
import { ToolRecordInspector } from './ToolRecordInspector';
import { worldDetailBackExtra, worldDetailBackLabel } from './inspectors';
import { useWorldDetailEscape } from './useWorldDetailEscape';
import {
  resolveSessionArchetype,
  type DioramaSceneId,
  type ForgeStation,
  type HeroArchetypeId,
  type VillageHotspot,
} from './dioramaConfig';
import type { DioramaSelection, LiveAgentSeat, WorldDioramaSnapshot } from './dioramaTypes';
import { DioramaRosterBar } from './DioramaRosterBar';
import { DioramaStage } from './DioramaStage';
import { DioramaInspector } from './DioramaInspector';
import { DioramaHotbar } from './DioramaHotbar';
import { DioramaTableView } from './DioramaTableView';
import styles from './worldDiorama.module.css';

const EMPTY_SNAPSHOT: WorldDioramaSnapshot = {
  health: null,
  goals: [],
  approvals: [],
  teamwork: [],
  worktrees: [],
  cliProviders: [],
  directProviders: [],
};

function activityStatusFromOperation(threadStatus: string, operationStatus?: string): string {
  if (!operationStatus) return threadStatus;
  if (operationStatus === 'queued' || operationStatus === 'running' || operationStatus === 'cancelling') {
    return threadStatus === 'awaiting-approval' || threadStatus === 'awaiting-input' ? threadStatus : 'running';
  }
  if (operationStatus === 'cancelled') return 'interrupted';
  if (operationStatus === 'failed' || operationStatus === 'uncertain') return 'error';
  if (operationStatus === 'completed') return 'idle';
  return threadStatus;
}

function projectNameOf(cwd: string, projectName: string | null): string {
  if (projectName) return projectName;
  const parts = cwd
    .replace(/[/\\]+$/, '')
    .split(/[/\\]/)
    .filter(Boolean);
  return parts[parts.length - 1] ?? cwd;
}

function workspaceLabelOf(workspacePath: string): string {
  if (!workspacePath) return 'Veasel World';
  const parts = workspacePath
    .replace(/[/\\]+$/, '')
    .split(/[/\\]/)
    .filter(Boolean);
  return parts[parts.length - 1] ?? workspacePath;
}

function parseSceneParam(raw: string | null, focusProject: string | null): DioramaSceneId {
  if (raw === 'studio' || raw === 'forge' || raw === 'village') return raw;
  if (focusProject) return 'studio';
  return 'village';
}

/**
 * World: HD-2D Isometric Diorama & RPG-Instrument Command Surface.
 * Every agent token, hero counter, approval, goal, and forge queue item is
 * projected strictly from real Veasel backend state — zero invented metrics.
 */
export default function WorldView() {
  const { client } = useBackend();
  const { context, href } = useSessionContext();
  const [params] = useSearchParams();
  const focusProject = params.get('project');
  const sceneParam = params.get('scene');
  const memoryPath = params.get('memory')?.trim() || '';
  const toolId = params.get('tool')?.trim() || '';

  const { threads, loaded } = useFocusThreads();
  const focusBackendDown = useFocusBackendDown();
  const operationsQuery = useFocusOperations();
  const providersQuery = useFocusProviders();
  useMemoryList({ enabled: Boolean(memoryPath) });
  const memoryFileQuery = useMemoryFile(memoryPath);
  const navigate = useNavigate();

  const workspacePath = context.workspace || threads[0]?.workspace || threads[0]?.cwd || '';
  const [scene, setScene] = useState<DioramaSceneId>(() => parseSceneParam(sceneParam, focusProject));
  const [selection, setSelection] = useState<DioramaSelection | null>(null);
  const [tableViewOpen, setTableViewOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<WorldDioramaSnapshot>(EMPTY_SNAPSHOT);
  const [snapshotTick, setSnapshotTick] = useState(0);

  // Sync scene if query parameters change (e.g. Command Palette jump to ?project=... or ?scene=forge)
  useEffect(() => {
    if (sceneParam === 'village' || sceneParam === 'studio' || sceneParam === 'forge') {
      setScene(sceneParam);
    } else if (focusProject) {
      setScene('studio');
    }
  }, [sceneParam, focusProject]);

  // Poll real Mission Control / Refinery / Goals / Approvals snapshot when backend is connected
  useEffect(() => {
    if (client === null || focusBackendDown) return;
    let cancelled = false;

    const loadSnapshot = async () => {
      try {
        const data = await fetchMissionControlSnapshot(threads);
        if (!cancelled) {
          setSnapshot({
            health: data.health,
            goals: data.goals,
            approvals: data.approvals,
            teamwork: data.teamwork,
            worktrees: data.worktrees,
            cliProviders: data.cliProviders,
            directProviders: data.directProviders,
          });
        }
      } catch {
        // Backend snapshot is best-effort; core Focus/Operations/Providers remain primary.
      }
    };

    void loadSnapshot();
    const timer = window.setInterval(() => void loadSnapshot(), 15_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [client, focusBackendDown, threads, snapshotTick]);

  const tools = useMemo(
    () =>
      (providersQuery.data ?? []).map((provider) => ({
        id: provider.id,
        toolName: provider.label,
        detected: provider.installed,
        configured: provider.auth === 'ready',
        enabled: provider.installed ? 'true' : 'false',
        verified: provider.auth === 'ready',
        version: provider.version ?? '',
        authStatus: provider.auth,
        authDetail: provider.authDetail,
        signInHint: provider.signInHint,
        launchBlocker: provider.launchBlocker ?? null,
        binary: provider.binary,
      })),
    [providersQuery.data],
  );

  const detectedToolLabels = useMemo(() => {
    const labels = new Set<string>();
    for (const tool of tools) {
      if (tool.detected) labels.add(tool.toolName);
    }
    for (const cli of snapshot.cliProviders) {
      if (cli.installed) labels.add(cli.name || cli.id);
    }
    return [...labels];
  }, [tools, snapshot.cliProviders]);

  const operationsBySession = useMemo(() => {
    const latest = new Map<string, string>();
    const counts = new Map<string, number>();
    for (const operation of operationsQuery.data ?? []) {
      if (!latest.has(operation.sessionId)) latest.set(operation.sessionId, operation.status);
      counts.set(operation.sessionId, (counts.get(operation.sessionId) ?? 0) + 1);
    }
    return { latest, counts };
  }, [operationsQuery.data]);

  const { queryClient, tick: attentionTick } = useAttentionCacheTick();

  const threadAttention = useMemo(() => {
    void attentionTick;
    return threads.map((thread) => {
      const opStatus = operationsBySession.latest.get(thread.id);
      const signals = getCachedSessionSignals(queryClient, thread.id);
      const summary = classifySessionAttention({
        threadStatus: thread.status,
        operationStatus: opStatus,
        teamworkStatus: signals.teamworkStatus,
        changedFileCount: signals.changedFileCount,
        pendingEditCount: signals.pendingEditCount,
      });
      return { thread, opStatus, summary };
    });
  }, [attentionTick, operationsBySession.latest, queryClient, threads]);

  const fleetSummary = useMemo(
    () => summarizeFleetAttention(threadAttention.map((item) => item.summary)),
    [threadAttention],
  );

  const urgentAttention = useMemo(
    () =>
      threadAttention
        .filter((item) => item.summary.state === 'needs_you')
        .sort(
          (a, b) => a.summary.priority - b.summary.priority || b.thread.updatedAt.localeCompare(a.thread.updatedAt),
        ),
    [threadAttention],
  );

  const agents: LiveAgentSeat[] = useMemo(() => {
    const approvalsBySession = new Map<string, PendingApprovalItem[]>();
    for (const approval of snapshot.approvals) {
      const list = approvalsBySession.get(approval.sessionId) ?? [];
      list.push(approval);
      approvalsBySession.set(approval.sessionId, list);
    }
    const teamworkBySession = new Map(snapshot.teamwork.map((entry) => [entry.sessionId, entry]));
    const worktreeBySession = new Map(snapshot.worktrees.map((wt) => [wt.sessionId, wt]));

    return threadAttention.map(({ thread, opStatus, summary }, index) => {
      const baseStatus = activityStatusFromOperation(thread.status, opStatus);
      const proj = projectNameOf(thread.cwd, thread.projectName);
      const title = thread.title || proj;
      let status = baseStatus;
      if (
        summary.state === 'needs_you' &&
        baseStatus !== 'awaiting-approval' &&
        baseStatus !== 'awaiting-input' &&
        baseStatus !== 'error' &&
        baseStatus !== 'failed'
      ) {
        status = 'error';
      } else if (summary.state === 'in_review' && baseStatus === 'idle') {
        status = 'in-review';
      }

      return {
        id: thread.id,
        thread,
        title,
        projectName: proj,
        status,
        attention: summary,
        operationCount: operationsBySession.counts.get(thread.id) ?? 0,
        activeOperationStatus: opStatus,
        archetype: resolveSessionArchetype({ id: thread.id, title, provider: thread.provider }, index),
        approvals: approvalsBySession.get(thread.id) ?? [],
        teamwork: teamworkBySession.get(thread.id),
        worktree: worktreeBySession.get(thread.id),
      };
    });
  }, [threadAttention, operationsBySession.counts, snapshot.approvals, snapshot.teamwork, snapshot.worktrees]);

  const visibleAgents = useMemo(() => {
    if (!focusProject) return agents;
    const filtered = agents.filter(
      (agent) => agent.projectName === focusProject || agent.thread.cwd.endsWith(`/${focusProject}`),
    );
    return filtered.length > 0 ? filtered : agents;
  }, [agents, focusProject]);

  const focusToggleThreadId = useMemo(() => {
    const lastId = readLastFocusThreadId();
    return (lastId && threads.some((t) => t.id === lastId) ? lastId : null) ?? urgentAttention[0]?.thread.id ?? null;
  }, [threads, urgentAttention]);

  const gathering = client !== null && (!loaded || operationsQuery.isPending || providersQuery.isPending);
  const showingLastKnownState =
    (client === null || focusBackendDown) &&
    (threads.length > 0 ||
      operationsQuery.data !== undefined ||
      providersQuery.data !== undefined ||
      (memoryPath !== '' && memoryFileQuery.data !== undefined));
  const liveDataUnavailable =
    showingLastKnownState ||
    (client !== null &&
      !focusBackendDown &&
      (operationsQuery.isError || providersQuery.isError || (memoryPath !== '' && memoryFileQuery.isError)));

  const toolEntry = toolId ? tools.find((tool) => tool.id === toolId) : undefined;
  const detailOpen = Boolean(memoryPath || toolId);
  const needsWorkspace = !focusProject && !workspacePath && threads.length === 0;

  const goBackFromDetail = useCallback(() => {
    navigate(href('/world', worldDetailBackExtra(focusProject)));
  }, [navigate, href, focusProject]);

  const handleEscape = useCallback(() => {
    if (detailOpen) {
      goBackFromDetail();
      return;
    }
    if (selection) {
      setSelection(null);
      return;
    }
    if (tableViewOpen) {
      setTableViewOpen(false);
      return;
    }
    if (scene !== 'village') {
      setScene('village');
    }
  }, [detailOpen, goBackFromDetail, selection, tableViewOpen, scene]);

  useWorldDetailEscape(handleEscape, detailOpen || Boolean(selection) || tableViewOpen || scene !== 'village');

  const handleSelectScene = useCallback((next: DioramaSceneId) => {
    setScene(next);
    setTableViewOpen(false);
    setSelection(null);
  }, []);

  const handleSelectAgent = useCallback((sessionId: string) => {
    setSelection({ kind: 'agent', sessionId });
  }, []);

  const handleSelectArchetype = useCallback((archetypeId: HeroArchetypeId) => {
    setSelection({ kind: 'archetype', archetypeId });
  }, []);

  const handleSelectBuilding = useCallback((buildingId: VillageHotspot['id']) => {
    setSelection({ kind: 'building', buildingId });
  }, []);

  const handleSelectForgeStation = useCallback((stationId: ForgeStation['id']) => {
    setSelection({ kind: 'forge-station', stationId });
  }, []);

  const handleDecideApproval = useCallback(async (approval: PendingApprovalItem, decision: 'approve' | 'reject') => {
    await decideMissionApproval(approval, decision);
    setSnapshotTick((n) => n + 1);
  }, []);

  const title = focusProject ? `${focusProject} Studio` : workspaceLabelOf(workspacePath);
  const focusHref = href('/focus', focusToggleThreadId ? { thread: focusToggleThreadId } : undefined);
  const codeHref = href('/code');
  const missionHref = href('/mission-control');
  const newSessionHref = href('/focus');

  return (
    <div className={styles.worldShell} data-scene={scene} data-focus={focusProject ? 'interior' : 'grounds'}>
      <DioramaRosterBar
        title={title}
        scene={scene}
        focusProject={focusProject}
        agents={visibleAgents}
        selection={selection}
        urgentCount={urgentAttention.length}
        workingCount={fleetSummary.working}
        inReviewCount={fleetSummary.in_review}
        urgentJumpHref={urgentAttention[0] ? href('/focus', { thread: urgentAttention[0].thread.id }) : null}
        urgentJumpLabel={urgentAttention[0] ? threadTitle(urgentAttention[0].thread) : null}
        onSelectScene={handleSelectScene}
        onSelectAgent={handleSelectAgent}
        onSelectArchetype={handleSelectArchetype}
        onExitProject={focusProject ? () => navigate(href('/world')) : undefined}
      />

      <div className={styles.stageContainer} aria-busy={gathering}>
        {memoryPath ? (
          <MemoryRecordInspector
            path={memoryPath}
            data={memoryFileQuery.data}
            error={memoryFileQuery.error as Error | null}
            isPending={memoryFileQuery.isPending}
            onBack={goBackFromDetail}
            backLabel={worldDetailBackLabel(focusProject)}
            onRetry={() => void memoryFileQuery.refetch()}
          />
        ) : toolId ? (
          <ToolRecordInspector
            toolId={toolId}
            tool={toolEntry}
            error={providersQuery.error as Error | null}
            isPending={providersQuery.isPending}
            onBack={goBackFromDetail}
            backLabel={worldDetailBackLabel(focusProject)}
            onRetry={() => void providersQuery.refetch()}
          />
        ) : (
          <>
            {needsWorkspace ? (
              <aside className={styles.workspacePromptBanner} aria-labelledby="workspace-prompt-title">
                <div className={styles.workspacePromptCopy}>
                  <h2 id="workspace-prompt-title">Your valley is waiting for a workspace</h2>
                  <p>
                    Set a workspace in the context bar above to bring its real sessions, tools, and activity into this
                    world.
                  </p>
                </div>
                <Link
                  className={styles.primaryActionBtn}
                  to={href('/focus')}
                  aria-label="Open Focus to choose a workspace"
                >
                  Open Focus →
                </Link>
              </aside>
            ) : null}

            {tableViewOpen ? (
              <DioramaTableView
                agents={visibleAgents}
                snapshot={snapshot}
                href={href}
                onSelectAgent={(sessionId) => {
                  setSelection({ kind: 'agent', sessionId });
                }}
                onSelectScene={handleSelectScene}
              />
            ) : (
              <DioramaStage
                scene={scene}
                agents={visibleAgents}
                snapshot={snapshot}
                detectedToolCount={detectedToolLabels.length}
                selection={selection}
                focusHref={focusHref}
                onEnterScene={handleSelectScene}
                onSelectBuilding={handleSelectBuilding}
                onSelectAgent={handleSelectAgent}
                onSelectArchetype={handleSelectArchetype}
                onSelectForgeStation={handleSelectForgeStation}
              />
            )}

            {selection ? (
              <DioramaInspector
                selection={selection}
                scene={scene}
                agents={visibleAgents}
                snapshot={snapshot}
                detectedToolLabels={detectedToolLabels}
                href={href}
                onClose={() => setSelection(null)}
                onSelectScene={handleSelectScene}
                onDecideApproval={handleDecideApproval}
              />
            ) : null}

            <DioramaHotbar
              scene={scene}
              tableViewOpen={tableViewOpen}
              suspended={detailOpen}
              focusHref={focusHref}
              codeHref={codeHref}
              missionHref={missionHref}
              newSessionHref={newSessionHref}
              onSelectScene={handleSelectScene}
              onToggleTableView={() => setTableViewOpen((prev) => !prev)}
              onNavigate={(to) => navigate(to)}
            />
          </>
        )}

        {gathering || liveDataUnavailable ? (
          <p className={styles.statusToast} role="status" aria-live="polite">
            {gathering
              ? 'Checking live workspace details…'
              : showingLastKnownState
                ? 'Connection lost; showing last known workspace data.'
                : 'Some live runtime details are unavailable; missing activity is omitted.'}
          </p>
        ) : null}
      </div>
    </div>
  );
}

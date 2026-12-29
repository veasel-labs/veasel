import { QueryClientContext } from '@tanstack/react-query';
import { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { usePeople } from '../../data/catalog';
import {
  useFocusBackendDown,
  useFocusOperations,
  useFocusProviders,
  useFocusThreads,
  useOptionalFocusStore,
} from '../../data/focus';
import { useProjects } from '../../data/projects';
import { useEnabledStudioSurfaces, usePersonSessions } from '../../data/studios';
import type { Person, PersonSession, ProjectListEntry } from '../../lib/api/contracts';
import { qk } from '../../lib/query/keys';
import { personNpcAppearance } from '../people/avatar';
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
import { resolveScopedProject, threadMatchesProject } from '../../data/projectScope';
import {
  decideMissionApproval,
  fetchMissionControlSnapshot,
  type PendingApprovalItem,
} from '../mission-control/missionControlApi';
import { MemoryGraphPanel } from './MemoryGraphPanel';
import { MemoryRecordInspector } from './MemoryRecordInspector';
import { ToolRecordInspector } from './ToolRecordInspector';
import { worldDetailBackExtra, worldDetailBackLabel } from './inspectors';
import { useWorldDetailEscape } from './useWorldDetailEscape';
import {
  getHeroArchetype,
  resolveCreativeWorkstationId,
  resolvePersonStudioScenes,
  resolveSessionArchetype,
  type CreativeWorkstation,
  type DioramaSceneId,
  type ForgeStation,
  type HeroArchetypeId,
  type VillageHotspot,
} from './dioramaConfig';
import type {
  CreativePresenceSeat,
  DioramaSelection,
  LiveAgentSeat,
  StandbyNpcSeat,
  WorldDioramaSnapshot,
} from './dioramaTypes';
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
  if (raw === 'creative') return 'creative-studio';
  if (raw === 'island' || raw === 'open-world') return 'open-world';
  if (raw === 'studio' || raw === 'forge' || raw === 'village' || raw === 'creative-studio') return raw;
  if (focusProject) return 'studio';
  return 'open-world';
}

function WorldStudiosSync({
  workspace,
  onSync,
}: {
  workspace: string;
  onSync: (state: {
    creativeEnabled: boolean;
    socialEnabled: boolean;
    personSessions: readonly PersonSession[];
    people: readonly Person[];
    projects: readonly ProjectListEntry[];
  }) => void;
}) {
  const { creativeEnabled, socialEnabled } = useEnabledStudioSurfaces(workspace);
  const sessionsQuery = usePersonSessions(workspace);
  const peopleQuery = usePeople(workspace, true);
  const projectsQuery = useProjects(workspace);
  const sessions = useMemo(
    () => (Array.isArray(sessionsQuery.data?.sessions) ? sessionsQuery.data.sessions : []),
    [sessionsQuery.data?.sessions],
  );
  const people = useMemo(
    () => (Array.isArray(peopleQuery.data?.people) ? peopleQuery.data.people : []),
    [peopleQuery.data?.people],
  );
  const projects = useMemo(
    () => (Array.isArray(projectsQuery.data?.projects) ? projectsQuery.data.projects : []),
    [projectsQuery.data?.projects],
  );
  useEffect(() => {
    onSync({ creativeEnabled, socialEnabled, personSessions: sessions, people, projects });
  }, [creativeEnabled, onSync, people, projects, sessions, socialEnabled]);
  return null;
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
  const focusStore = useOptionalFocusStore();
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
  const [memoryGraphOpen, setMemoryGraphOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<WorldDioramaSnapshot>(EMPTY_SNAPSHOT);
  const [snapshotTick, setSnapshotTick] = useState(0);
  const [studioPresence, setStudioPresence] = useState<{
    creativeEnabled: boolean;
    socialEnabled: boolean;
    personSessions: readonly PersonSession[];
    people: readonly Person[];
    projects: readonly ProjectListEntry[];
  }>({
    creativeEnabled: false,
    socialEnabled: false,
    personSessions: [],
    people: [],
    projects: [],
  });

  // Sync scene if query parameters change (e.g. Command Palette jump to ?project=... or ?scene=forge)
  useEffect(() => {
    if (sceneParam === 'creative') {
      setScene('creative-studio');
    } else if (sceneParam === 'island' || sceneParam === 'open-world') {
      setScene('open-world');
    } else if (
      sceneParam === 'village' ||
      sceneParam === 'studio' ||
      sceneParam === 'forge' ||
      sceneParam === 'creative-studio'
    ) {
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
            goals: Array.isArray(data.goals) ? data.goals : [],
            approvals: Array.isArray(data.approvals) ? data.approvals : [],
            teamwork: Array.isArray(data.teamwork) ? data.teamwork : [],
            worktrees: Array.isArray(data.worktrees) ? data.worktrees : [],
            cliProviders: Array.isArray(data.cliProviders) ? data.cliProviders : [],
            directProviders: Array.isArray(data.directProviders) ? data.directProviders : [],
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
      (Array.isArray(providersQuery.data) ? providersQuery.data : []).map((provider) => ({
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
    for (const cli of Array.isArray(snapshot.cliProviders) ? snapshot.cliProviders : []) {
      if (cli.installed) labels.add(cli.name || cli.id);
    }
    return [...labels];
  }, [tools, snapshot.cliProviders]);

  const operationsBySession = useMemo(() => {
    const latest = new Map<string, string>();
    const counts = new Map<string, number>();
    for (const operation of Array.isArray(operationsQuery.data) ? operationsQuery.data : []) {
      if (!latest.has(operation.sessionId)) latest.set(operation.sessionId, operation.status);
      counts.set(operation.sessionId, (counts.get(operation.sessionId) ?? 0) + 1);
    }
    return { latest, counts };
  }, [operationsQuery.data]);

  const { queryClient: attentionClient, tick: attentionTick } = useAttentionCacheTick();
  const rootQueryClient = useContext(QueryClientContext);

  const scopedProjectId = (focusProject ?? context.project ?? '').trim();
  const scopedWorldProject = useMemo(
    () => resolveScopedProject(studioPresence.projects, scopedProjectId),
    [scopedProjectId, studioPresence.projects],
  );
  const scopedThreads = useMemo(() => {
    if (!scopedProjectId) return threads;
    return threads.filter((thread) => threadMatchesProject(thread, scopedProjectId, scopedWorldProject));
  }, [scopedProjectId, scopedWorldProject, threads]);

  const threadAttention = useMemo(() => {
    void attentionTick;
    return scopedThreads.map((thread) => {
      const opStatus = operationsBySession.latest.get(thread.id);
      const signals = getCachedSessionSignals(attentionClient, thread.id);
      const summary = classifySessionAttention({
        threadStatus: thread.status,
        operationStatus: opStatus,
        teamworkStatus: signals.teamworkStatus,
        changedFileCount: signals.changedFileCount,
        pendingEditCount: signals.pendingEditCount,
      });
      return { thread, opStatus, summary };
    });
  }, [attentionTick, operationsBySession.latest, attentionClient, scopedThreads]);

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
    for (const approval of Array.isArray(snapshot.approvals) ? snapshot.approvals : []) {
      const list = approvalsBySession.get(approval.sessionId) ?? [];
      list.push(approval);
      approvalsBySession.set(approval.sessionId, list);
    }
    const snapshotTeamwork = Array.isArray(snapshot.teamwork) ? snapshot.teamwork : [];
    const snapshotWorktrees = Array.isArray(snapshot.worktrees) ? snapshot.worktrees : [];
    const teamworkBySession = new Map(snapshotTeamwork.map((entry) => [entry.sessionId, entry]));
    const worktreeBySession = new Map(snapshotWorktrees.map((wt) => [wt.sessionId, wt]));

    const activePersonSessionByThreadId = new Map<string, PersonSession>();
    for (const ps of studioPresence.personSessions) {
      if ((ps.status === 'running' || ps.status === 'launching') && ps.session_id) {
        activePersonSessionByThreadId.set(ps.session_id, ps);
      }
    }
    const peopleById = new Map(studioPresence.people.map((person) => [person.id, person]));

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

      const personSession = activePersonSessionByThreadId.get(thread.id);
      const person = personSession ? peopleById.get(personSession.person_id) : undefined;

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
        persistent: Boolean(personSession),
        personId: personSession?.person_id,
        person,
        appearance: person ? personNpcAppearance(person) : undefined,
      };
    });
  }, [
    threadAttention,
    operationsBySession.counts,
    snapshot.approvals,
    snapshot.teamwork,
    snapshot.worktrees,
    studioPresence.personSessions,
    studioPresence.people,
  ]);

  const visibleAgents = useMemo(() => {
    if (!focusProject) return agents;
    const filtered = agents.filter(
      (agent) => agent.projectName === focusProject || agent.thread.cwd.endsWith(`/${focusProject}`),
    );
    return filtered.length > 0 ? filtered : agents;
  }, [agents, focusProject]);

  // Real active PersonSessions and TeamworkMembers only — zero fake presence.
  const creativeSeats = useMemo<CreativePresenceSeat[]>(() => {
    const seats: CreativePresenceSeat[] = [];
    const seen = new Set<string>();
    const peopleById = new Map(studioPresence.people.map((person) => [person.id, person]));

    for (const ps of studioPresence.personSessions) {
      if (ps.status !== 'running' && ps.status !== 'launching') continue;
      const role = ps.role || 'Collaborator';
      const personLabel = ps.person || ps.person_id;
      const person = peopleById.get(ps.person_id);
      const archetype = resolveSessionArchetype(
        { id: ps.id, title: `${personLabel} ${role}`, provider: ps.provider },
        seats.length,
      );
      seats.push({
        id: ps.id,
        kind: 'person-session',
        name: personLabel,
        role,
        runner: ps.provider || 'local',
        status: ps.status === 'launching' ? 'Launching' : 'Running',
        workstationId: resolveCreativeWorkstationId(`${role} ${personLabel}`),
        portrait: archetype.portrait,
        accent: person?.avatar?.accent || archetype.accent,
        projectRef: ps.project_id || undefined,
        projectId: ps.project_id || undefined,
        threadId: ps.session_id || undefined,
        persistent: true,
        personId: ps.person_id,
        person,
        appearance: person ? personNpcAppearance(person) : undefined,
      });
      seen.add(ps.person_id);
    }
    for (const entry of Array.isArray(snapshot.teamwork) ? snapshot.teamwork : []) {
      for (const member of Array.isArray(entry?.snapshot?.members) ? entry.snapshot.members : []) {
        if (!member || typeof member !== 'object') continue;
        const st = typeof member.status === 'string' ? member.status.toLowerCase() : '';
        if (st !== 'running' && st !== 'working' && st !== 'active' && st !== 'in_progress') continue;
        if (seen.has(member.id)) continue;
        const person = member.person_id ? peopleById.get(member.person_id) : undefined;
        const hero = getHeroArchetype(
          resolveSessionArchetype({ id: member.id, title: member.role, provider: member.provider }, seats.length).id,
        );
        seats.push({
          id: `tw:${entry.sessionId}:${member.id}`,
          kind: 'teamwork-member',
          name: member.name || member.id,
          role: member.role || 'Teamwork member',
          runner: member.provider || 'teamwork',
          status: 'Working',
          workstationId: resolveCreativeWorkstationId(member.role || member.name || member.id),
          portrait: hero.portrait,
          accent: person?.avatar?.accent || hero.accent,
          projectRef: entry.snapshot?.run?.goal || undefined,
          threadId: entry.sessionId,
          persistent: Boolean(member.person_id && member.ephemeral === false),
          personId: member.person_id || undefined,
          person,
          appearance: person ? personNpcAppearance(person) : undefined,
        });
      }
    }
    return seats;
  }, [snapshot.teamwork, studioPresence.personSessions, studioPresence.people]);

  // Idle bound People rendered strictly as Standby NPCs (never fabricated as Running/Working)
  const standbyNpcs = useMemo<StandbyNpcSeat[]>(() => {
    const activePersonIds = new Set(
      (Array.isArray(studioPresence.personSessions) ? studioPresence.personSessions : [])
        .filter((ps) => ps && (ps.status === 'running' || ps.status === 'launching'))
        .map((ps) => ps.person_id),
    );
    for (const entry of Array.isArray(snapshot.teamwork) ? snapshot.teamwork : []) {
      for (const member of Array.isArray(entry?.snapshot?.members) ? entry.snapshot.members : []) {
        if (!member || typeof member !== 'object') continue;
        const st = typeof member.status === 'string' ? member.status.toLowerCase() : '';
        if (st !== 'running' && st !== 'working' && st !== 'active' && st !== 'in_progress') continue;
        if (member.person_id) activePersonIds.add(member.person_id);
      }
    }
    const projectById = new Map(
      (Array.isArray(studioPresence.projects) ? studioPresence.projects : [])
        .filter((p) => Boolean(p && typeof p === 'object'))
        .map((p) => [p.id || p.name, p]),
    );
    return (Array.isArray(studioPresence.people) ? studioPresence.people : [])
      .filter(
        (person) =>
          Boolean(person && typeof person === 'object') && !person.archived && !activePersonIds.has(person.id),
      )
      .map((person) => {
        const scenes = new Set<DioramaSceneId>(resolvePersonStudioScenes(person.studio_bindings, person.role));
        for (const pid of Array.isArray(person.project_bindings) ? person.project_bindings : []) {
          const proj = projectById.get(pid);
          if (proj?.kind === 'creative' || proj?.social_enabled) {
            scenes.add('creative-studio');
          }
        }
        return {
          id: person.id,
          person,
          name: person.name,
          role: person.role,
          harness: person.harness || 'veasel',
          provider: person.preferred_provider || 'default',
          model: person.preferred_model || 'default',
          scenes: [...scenes],
          appearance: personNpcAppearance(person),
          projectId: person.project_bindings?.[0],
        };
      });
  }, [studioPresence.people, studioPresence.personSessions, studioPresence.projects, snapshot.teamwork]);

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
    if (memoryGraphOpen) {
      setMemoryGraphOpen(false);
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
    if (scene !== 'open-world') {
      setScene('open-world');
    }
  }, [detailOpen, goBackFromDetail, memoryGraphOpen, selection, tableViewOpen, scene]);

  useWorldDetailEscape(
    handleEscape,
    detailOpen || memoryGraphOpen || Boolean(selection) || tableViewOpen || scene !== 'open-world',
  );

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

  const handleSelectCreativeSeat = useCallback((seatId: string) => {
    setSelection({ kind: 'creative-seat', seatId });
  }, []);

  const handleSelectCreativeWorkstation = useCallback((workstationId: CreativeWorkstation['id']) => {
    setSelection({ kind: 'creative-workstation', workstationId });
  }, []);

  const handleSelectStandbyNpc = useCallback((personId: string, targetScene: DioramaSceneId) => {
    setSelection({ kind: 'standby-npc', personId, scene: targetScene });
  }, []);

  const handleRefreshWorld = useCallback(() => {
    setSnapshotTick((n) => n + 1);
    void focusStore?.reload();
    if (rootQueryClient) {
      void rootQueryClient.invalidateQueries({ queryKey: qk.people.sessions(workspacePath) });
    }
  }, [focusStore, rootQueryClient, workspacePath]);

  const handleDecideApproval = useCallback(async (approval: PendingApprovalItem, decision: 'approve' | 'reject') => {
    await decideMissionApproval(approval, decision);
    setSnapshotTick((n) => n + 1);
  }, []);

  const title = focusProject ? `${focusProject} Studio` : workspaceLabelOf(workspacePath);
  const focusHref = href('/focus', focusToggleThreadId ? { thread: focusToggleThreadId } : undefined);
  const codeHref = href('/code');
  const missionHref = href('/mission-control');
  const newSessionHref = href('/focus');
  const peopleHref = href('/people');

  return (
    <div
      className={styles.worldShell}
      data-scene={scene}
      data-focus={focusProject ? 'interior' : 'grounds'}
      data-inspector-open={selection ? 'true' : undefined}
    >
      {rootQueryClient ? <WorldStudiosSync workspace={workspacePath} onSync={setStudioPresence} /> : null}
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
        onOpenTableView={() => setTableViewOpen(true)}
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
                creativeSeats={creativeSeats}
                snapshot={snapshot}
                href={href}
                memoryGraphOpen={memoryGraphOpen}
                onToggleMemoryGraph={() => setMemoryGraphOpen((open) => !open)}
                onSelectAgent={(sessionId) => {
                  setSelection({ kind: 'agent', sessionId });
                }}
                onSelectScene={handleSelectScene}
              />
            ) : (
              <DioramaStage
                scene={scene}
                agents={visibleAgents}
                creativeSeats={creativeSeats}
                standbyNpcs={standbyNpcs}
                studioSurfaces={{
                  creativeEnabled: studioPresence.creativeEnabled,
                  socialEnabled: studioPresence.socialEnabled,
                }}
                snapshot={snapshot}
                detectedToolCount={detectedToolLabels.length}
                selection={selection}
                focusHref={focusHref}
                peopleHref={peopleHref}
                onEnterScene={handleSelectScene}
                onSelectBuilding={handleSelectBuilding}
                onSelectAgent={handleSelectAgent}
                onSelectArchetype={handleSelectArchetype}
                onSelectForgeStation={handleSelectForgeStation}
                onSelectCreativeSeat={handleSelectCreativeSeat}
                onSelectCreativeWorkstation={handleSelectCreativeWorkstation}
                onSelectStandbyNpc={handleSelectStandbyNpc}
              />
            )}

            {selection ? (
              <DioramaInspector
                selection={selection}
                scene={scene}
                agents={visibleAgents}
                creativeSeats={creativeSeats}
                standbyNpcs={standbyNpcs}
                people={studioPresence.people}
                workspace={workspacePath}
                snapshot={snapshot}
                detectedToolLabels={detectedToolLabels}
                href={href}
                onClose={() => setSelection(null)}
                onSelectScene={handleSelectScene}
                onDecideApproval={handleDecideApproval}
                onPersonSessionStarted={() => handleRefreshWorld()}
                onRefreshWorld={handleRefreshWorld}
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
            {!tableViewOpen ? (
              <button
                type="button"
                className={styles.memoryGraphToggle}
                aria-pressed={memoryGraphOpen}
                onClick={() => setMemoryGraphOpen((open) => !open)}
              >
                {memoryGraphOpen ? 'Hide Memory Graph' : 'Memory Graph'}
              </button>
            ) : null}
            {memoryGraphOpen ? (
              <div className={styles.memoryGraphDrawer}>
                <MemoryGraphPanel workspace={workspacePath} onClose={() => setMemoryGraphOpen(false)} />
              </div>
            ) : null}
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

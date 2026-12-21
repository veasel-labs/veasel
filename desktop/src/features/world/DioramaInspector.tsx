import { useState } from 'react';
import { Link } from 'react-router';
import type { Person, PersonStartResponse } from '../../lib/api/contracts';
import { personNpcAppearance } from '../people/avatar';
import {
  CREATIVE_STUDIO_WORKSTATIONS,
  FORGE_STATIONS,
  getHeroArchetype,
  VILLAGE_HOTSPOTS,
  type DioramaSceneId,
} from './dioramaConfig';
import {
  appearanceFromArchetype,
  statusLabelForAgent,
  toneForAgentStatus,
  type CreativePresenceSeat,
  type DioramaSelection,
  type LiveAgentSeat,
  type StandbyNpcSeat,
  type WorldDioramaSnapshot,
} from './dioramaTypes';
import type { PendingApprovalItem } from '../mission-control/missionControlApi';
import { WorldNpcCharacter } from './WorldNpcCharacter';
import { WorldNpcChatDrawer } from './WorldNpcChatDrawer';
import styles from './worldDiorama.module.css';

export interface DioramaInspectorProps {
  selection: DioramaSelection;
  scene: DioramaSceneId;
  agents: readonly LiveAgentSeat[];
  creativeSeats: readonly CreativePresenceSeat[];
  standbyNpcs?: readonly StandbyNpcSeat[];
  people?: readonly Person[];
  workspace?: string;
  snapshot: WorldDioramaSnapshot;
  detectedToolLabels: readonly string[];
  href: (path: string, extra?: Record<string, string>) => string;
  onClose: () => void;
  onSelectScene: (scene: DioramaSceneId) => void;
  onDecideApproval: (approval: PendingApprovalItem, decision: 'approve' | 'reject') => Promise<void>;
  onPersonSessionStarted?: (res: PersonStartResponse) => void;
  onRefreshWorld?: () => void;
}

export function DioramaInspector({
  selection,
  scene,
  agents,
  creativeSeats,
  standbyNpcs = [],
  people = [],
  workspace = '',
  snapshot,
  detectedToolLabels,
  href,
  onClose,
  onSelectScene,
  onDecideApproval,
  onPersonSessionStarted,
  onRefreshWorld,
}: DioramaInspectorProps) {
  const [busyApprovalId, setBusyApprovalId] = useState<string | null>(null);
  const [approvalError, setApprovalError] = useState<string | null>(null);

  const handleDecision = async (approval: PendingApprovalItem, decision: 'approve' | 'reject') => {
    setBusyApprovalId(approval.id);
    setApprovalError(null);
    try {
      await onDecideApproval(approval, decision);
    } catch (err) {
      setApprovalError(err instanceof Error ? err.message : 'Approval action failed.');
    } finally {
      setBusyApprovalId(null);
    }
  };

  if (selection.kind === 'agent') {
    const agent = agents.find((item) => item.id === selection.sessionId);
    if (!agent) return null;

    const tone = toneForAgentStatus(agent.status, agent.attention.state);
    const statusLabel = statusLabelForAgent(agent.status, agent.attention.state);
    const modelLabel = agent.thread.resolvedModel ?? agent.thread.model ?? 'Default model';
    const activeGoals = (Array.isArray(snapshot.goals) ? snapshot.goals : []).slice(0, 3);
    const teamworkTasks = Array.isArray(agent.teamwork?.snapshot?.tasks) ? agent.teamwork.snapshot.tasks : [];
    const agentApprovals = Array.isArray(agent.approvals) ? agent.approvals : [];
    const activeTasks = teamworkTasks.filter((task) => task.status !== 'completed').slice(0, 3);
    const appearance = agent.appearance ?? appearanceFromArchetype(agent.archetype.id, agent.archetype.accent);
    const npcState = tone === 'urgent' ? 'attention' : tone === 'working' || tone === 'review' ? 'working' : 'idle';

    return (
      <aside
        className={styles.inspectorPanel}
        aria-label={`Agent inspector: ${agent.title}`}
        data-testid="diorama-inspector"
      >
        <div className={styles.inspectorHeader}>
          <div className={styles.inspectorIdentity}>
            <span className={styles.inspectorNpcFrame}>
              <WorldNpcCharacter appearance={appearance} state={npcState} facing="right" size="preview" />
            </span>
            <div className={styles.inspectorTitleBlock}>
              <span className={styles.inspectorEyebrow}>
                {agent.person?.role || agent.archetype.name} · {agent.person?.harness || agent.thread.provider}
              </span>
              <h2 className={styles.inspectorTitle}>{agent.title}</h2>
              <span className={styles.statusChip} data-tone={tone}>
                {statusLabel}
              </span>
            </div>
          </div>
          <button
            type="button"
            className={styles.inspectorClose}
            onClick={onClose}
            aria-label="Close inspector"
            title="Close inspector (Esc)"
          >
            ✕
          </button>
        </div>

        <dl className={styles.inspectorStats}>
          <div>
            <dt>Identity</dt>
            <dd>{agent.persistent ? 'Persistent Person' : 'Ephemeral Agent'}</dd>
          </div>
          <div>
            <dt>Workspace</dt>
            <dd title={agent.thread.cwd}>{agent.thread.cwd || agent.projectName}</dd>
          </div>
          <div>
            <dt>Model / Harness</dt>
            <dd>
              {modelLabel} · {agent.thread.provider}
            </dd>
          </div>
          <div>
            <dt>Live Ops</dt>
            <dd className={styles.tabular}>
              {agent.operationCount} {agent.operationCount === 1 ? 'operation' : 'operations'}
              {agent.activeOperationStatus ? ` (${agent.activeOperationStatus})` : ''}
            </dd>
          </div>
          {agent.worktree ? (
            <div>
              <dt>Worktree</dt>
              <dd title={agent.worktree.path}>{agent.worktree.branch || agent.worktree.path}</dd>
            </div>
          ) : null}
        </dl>

        {agentApprovals.length > 0 ? (
          <section className={styles.inspectorSection} aria-label="Pending approvals">
            <h3 className={styles.inspectorSectionTitle}>
              Needs Your Approval (<span className={styles.tabular}>{agentApprovals.length}</span>)
            </h3>
            {approvalError ? (
              <p className={styles.inspectorError} role="alert">
                {approvalError}
              </p>
            ) : null}
            <ul className={styles.approvalList}>
              {agentApprovals.slice(0, 3).map((item) => {
                const busy = busyApprovalId === item.id;
                return (
                  <li key={item.id} className={styles.approvalCard}>
                    <div className={styles.approvalMeta}>
                      <span className={styles.approvalKind}>{item.kind.toUpperCase()}</span>
                      <strong className={styles.approvalTitle}>{item.title}</strong>
                    </div>
                    {item.detail ? <p className={styles.approvalDetail}>{item.detail}</p> : null}
                    <div className={styles.approvalActions}>
                      <button
                        type="button"
                        className={styles.approveBtn}
                        disabled={busy}
                        onClick={() => void handleDecision(item, 'approve')}
                      >
                        {busy ? 'Working…' : 'Approve'}
                      </button>
                      <button
                        type="button"
                        className={styles.denyBtn}
                        disabled={busy}
                        onClick={() => void handleDecision(item, 'reject')}
                      >
                        Deny
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}

        {activeTasks.length > 0 || activeGoals.length > 0 ? (
          <section className={styles.inspectorSection} aria-label="Goal and task lineage">
            <h3 className={styles.inspectorSectionTitle}>Quest & Goal Lineage</h3>
            <ul className={styles.lineageList}>
              {activeTasks.map((task) => (
                <li key={task.id} className={styles.lineageItem}>
                  <span className={styles.lineageTag}>Task</span>
                  <span className={styles.lineageText}>{task.title || task.id}</span>
                  <span className={styles.lineageState}>{task.status}</span>
                </li>
              ))}
              {activeGoals.map((goal) => (
                <li key={goal.id} className={styles.lineageItem}>
                  <span className={styles.lineageTag}>Goal</span>
                  <span className={styles.lineageText}>{goal.title}</span>
                  <span className={`${styles.lineageState} ${styles.tabular}`}>
                    {goal.completedTaskCount}/{goal.taskCount}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section className={styles.inspectorSection} aria-label="Equipped tools and harnesses">
          <h3 className={styles.inspectorSectionTitle}>Equipped Inventory</h3>
          {detectedToolLabels.length > 0 ? (
            <div className={styles.inventoryChips}>
              {detectedToolLabels.slice(0, 6).map((label) => (
                <span key={label} className={styles.inventoryChip}>
                  {label}
                </span>
              ))}
            </div>
          ) : (
            <p className={styles.inspectorEmptyNote}>No CLI harnesses detected yet.</p>
          )}
        </section>

        <WorldNpcChatDrawer
          npcName={agent.title}
          npcRole={agent.person?.role || agent.archetype.name}
          personId={agent.personId}
          person={agent.person}
          threadId={agent.id}
          workspace={workspace || agent.thread.workspace || agent.thread.cwd}
          projectId={agent.projectName || undefined}
          harness={agent.person?.harness}
          provider={agent.thread.provider}
          model={modelLabel}
          onSessionStarted={onPersonSessionStarted}
          onRefreshParent={onRefreshWorld}
        />

        <div className={styles.inspectorActions}>
          <Link className={styles.primaryActionBtn} to={href('/focus', { thread: agent.id })}>
            Open in Focus
          </Link>
          {agent.personId ? (
            <Link className={styles.secondaryActionBtn} to={href('/people')}>
              Edit Person
            </Link>
          ) : null}
          {agent.projectName ? (
            <Link
              className={styles.secondaryActionBtn}
              to={href(`/projects/${encodeURIComponent(agent.projectName)}`, { project: agent.projectName })}
            >
              Project Workbench
            </Link>
          ) : null}
          {agentApprovals.length > 0 ? (
            <Link className={styles.secondaryActionBtn} to={href('/mission-control')}>
              Attention ({agentApprovals.length})
            </Link>
          ) : null}
          <Link className={styles.secondaryActionBtn} to={href('/code')}>
            Inspect in Code
          </Link>
          {scene !== 'studio' ? (
            <button type="button" className={styles.secondaryActionBtn} onClick={() => onSelectScene('studio')}>
              Guild Studio
            </button>
          ) : null}
        </div>
      </aside>
    );
  }

  if (selection.kind === 'archetype') {
    const hero = getHeroArchetype(selection.archetypeId);
    return (
      <aside
        className={styles.inspectorPanel}
        aria-label={`Guild role inspector: ${hero.name}`}
        data-testid="diorama-inspector"
      >
        <div className={styles.inspectorHeader}>
          <div className={styles.inspectorIdentity}>
            <span className={styles.inspectorPortraitFrame}>
              <img src={hero.portrait} alt={hero.name} width={52} height={52} className={styles.inspectorPortraitImg} />
            </span>
            <div className={styles.inspectorTitleBlock}>
              <span className={styles.inspectorEyebrow}>Guild Role · Standby</span>
              <h2 className={styles.inspectorTitle}>{hero.name}</h2>
              <span className={styles.statusChip} data-tone="idle">
                {hero.roleTitle}
              </span>
            </div>
          </div>
          <button
            type="button"
            className={styles.inspectorClose}
            onClick={onClose}
            aria-label="Close inspector"
            title="Close inspector (Esc)"
          >
            ✕
          </button>
        </div>

        <p className={styles.inspectorDescription}>{hero.description}</p>

        <dl className={styles.inspectorStats}>
          <div>
            <dt>Active Sessions</dt>
            <dd className={styles.tabular}>0 seated</dd>
          </div>
          <div>
            <dt>Available Harnesses</dt>
            <dd className={styles.tabular}>{detectedToolLabels.length} detected</dd>
          </div>
        </dl>

        <div className={styles.inspectorActions}>
          <Link className={styles.primaryActionBtn} to={href('/focus')}>
            Start Session in Focus
          </Link>
          {scene !== 'studio' ? (
            <button type="button" className={styles.secondaryActionBtn} onClick={() => onSelectScene('studio')}>
              Enter Guild Studio
            </button>
          ) : null}
        </div>
      </aside>
    );
  }

  if (selection.kind === 'building') {
    const building = VILLAGE_HOTSPOTS.find((item) => item.id === selection.buildingId);
    if (!building) return null;

    const snapshotTeamwork = Array.isArray(snapshot.teamwork) ? snapshot.teamwork : [];
    const snapshotApprovals = Array.isArray(snapshot.approvals) ? snapshot.approvals : [];
    const snapshotGoals = Array.isArray(snapshot.goals) ? snapshot.goals : [];
    const snapshotDirectProviders = Array.isArray(snapshot.directProviders) ? snapshot.directProviders : [];
    const mergeQueueCount = snapshotTeamwork.reduce(
      (sum, entry) => sum + (Array.isArray(entry.mergeQueue) ? entry.mergeQueue.length : 0),
      0,
    );
    const ciCount = snapshotTeamwork.reduce(
      (sum, entry) => sum + (Array.isArray(entry.ciRemediations) ? entry.ciRemediations.length : 0),
      0,
    );

    return (
      <aside
        className={styles.inspectorPanel}
        aria-label={`Station inspector: ${building.label}`}
        data-testid="diorama-inspector"
      >
        <div className={styles.inspectorHeader}>
          <div className={styles.inspectorTitleBlock}>
            <span className={styles.inspectorEyebrow}>Engineering Village</span>
            <h2 className={styles.inspectorTitle}>{building.label}</h2>
            <span className={styles.inspectorSubtitle}>{building.subtitle}</span>
          </div>
          <button
            type="button"
            className={styles.inspectorClose}
            onClick={onClose}
            aria-label="Close inspector"
            title="Close inspector (Esc)"
          >
            ✕
          </button>
        </div>

        <dl className={styles.inspectorStats}>
          {building.id === 'guild-hall' ? (
            <>
              <div>
                <dt>Live Agent Sessions</dt>
                <dd className={styles.tabular}>{agents.length}</dd>
              </div>
              <div>
                <dt>Pending Approvals</dt>
                <dd className={styles.tabular}>{snapshotApprovals.length}</dd>
              </div>
            </>
          ) : null}
          {building.id === 'forge' ? (
            <>
              <div>
                <dt>Merge Queue</dt>
                <dd className={styles.tabular}>{mergeQueueCount} queued</dd>
              </div>
              <div>
                <dt>CI Remediations</dt>
                <dd className={styles.tabular}>{ciCount} runs</dd>
              </div>
            </>
          ) : null}
          {building.id === 'observatory' ? (
            <>
              <div>
                <dt>Backend Health</dt>
                <dd>{snapshot.health?.online ? `Online (${snapshot.health.version || 'ready'})` : 'Monitoring'}</dd>
              </div>
              <div>
                <dt>Active Goals</dt>
                <dd className={styles.tabular}>{snapshotGoals.length}</dd>
              </div>
            </>
          ) : null}
          {building.id === 'library' ? (
            <>
              <div>
                <dt>Detected Tools</dt>
                <dd className={styles.tabular}>{detectedToolLabels.length}</dd>
              </div>
              <div>
                <dt>Direct Models</dt>
                <dd className={styles.tabular}>{snapshotDirectProviders.filter((p) => p.configured).length}</dd>
              </div>
            </>
          ) : null}
          {building.id === 'creative-studio' ? (
            <>
              <div>
                <dt>Seated Collaborators</dt>
                <dd className={styles.tabular}>{creativeSeats.length}</dd>
              </div>
              <div>
                <dt>Workstations</dt>
                <dd className={styles.tabular}>{CREATIVE_STUDIO_WORKSTATIONS.length} benches</dd>
              </div>
            </>
          ) : null}
        </dl>

        <div className={styles.inspectorActions}>
          {building.targetScene ? (
            <button
              type="button"
              className={styles.primaryActionBtn}
              onClick={() => onSelectScene(building.targetScene!)}
            >
              Enter {building.label}
            </button>
          ) : null}
          {building.routePath ? (
            <Link className={styles.primaryActionBtn} to={href(building.routePath)}>
              Open {building.id === 'observatory' ? 'Mission Control' : 'Library'}
            </Link>
          ) : null}
          <Link className={styles.secondaryActionBtn} to={href('/focus')}>
            Open Focus
          </Link>
        </div>
      </aside>
    );
  }

  if (selection.kind === 'creative-seat') {
    const seat = creativeSeats.find((item) => item.id === selection.seatId);
    if (!seat) return null;
    const desk = CREATIVE_STUDIO_WORKSTATIONS.find((ws) => ws.id === seat.workstationId);
    const appearance = seat.appearance ?? appearanceFromArchetype(desk?.archetype ?? 'implementer', seat.accent);
    return (
      <aside
        className={styles.inspectorPanel}
        aria-label={`Creative workstation occupant: ${seat.name}`}
        data-testid="diorama-inspector"
      >
        <div className={styles.inspectorHeader}>
          <div className={styles.inspectorIdentity}>
            <span className={styles.inspectorNpcFrame}>
              <WorldNpcCharacter appearance={appearance} state="working" facing="right" size="preview" />
            </span>
            <div className={styles.inspectorTitleBlock}>
              <span className={styles.inspectorEyebrow}>
                {seat.kind === 'person-session' ? 'Real PersonSession' : 'Active TeamworkMember'}
              </span>
              <h2 className={styles.inspectorTitle}>{seat.name}</h2>
              <span className={styles.statusChip} data-tone="working">
                {seat.status}
              </span>
            </div>
          </div>
          <button
            type="button"
            className={styles.inspectorClose}
            onClick={onClose}
            aria-label="Close inspector"
            title="Close inspector (Esc)"
          >
            ✕
          </button>
        </div>

        <dl className={styles.inspectorStats}>
          <div>
            <dt>Identity</dt>
            <dd>{seat.persistent ? 'Persistent Person' : 'Ephemeral Specialist'}</dd>
          </div>
          <div>
            <dt>Workstation</dt>
            <dd>{desk?.label ?? seat.workstationId}</dd>
          </div>
          <div>
            <dt>Role</dt>
            <dd>{seat.role}</dd>
          </div>
          <div>
            <dt>Runner</dt>
            <dd>{seat.runner}</dd>
          </div>
          {seat.projectRef ? (
            <div>
              <dt>Target</dt>
              <dd>{seat.projectRef}</dd>
            </div>
          ) : null}
        </dl>

        <WorldNpcChatDrawer
          npcName={seat.name}
          npcRole={seat.role}
          personId={seat.personId}
          person={seat.person}
          threadId={seat.threadId}
          workspace={workspace}
          projectId={seat.projectId}
          harness={seat.person?.harness}
          provider={seat.runner}
          model={seat.person?.preferred_model}
          onSessionStarted={onPersonSessionStarted}
          onRefreshParent={onRefreshWorld}
        />

        <div className={styles.inspectorActions}>
          {seat.threadId ? (
            <Link className={styles.primaryActionBtn} to={href('/focus', { thread: seat.threadId })}>
              Open in Focus
            </Link>
          ) : null}
          {seat.projectId ? (
            <Link
              className={styles.secondaryActionBtn}
              to={href(`/projects/${encodeURIComponent(seat.projectId)}`, { project: seat.projectId })}
            >
              Project Workbench
            </Link>
          ) : null}
          <Link className={styles.secondaryActionBtn} to={href('/people')}>
            Edit Person
          </Link>
          {seat.workstationId === 'social-dispatch-desk' ? (
            <Link className={styles.secondaryActionBtn} to={href('/social')}>
              Open Social
            </Link>
          ) : (
            <Link className={styles.secondaryActionBtn} to={href('/creative')}>
              Open Creative
            </Link>
          )}
        </div>
      </aside>
    );
  }

  if (selection.kind === 'standby-npc') {
    const npc = standbyNpcs.find((item) => item.id === selection.personId);
    const person = npc?.person ?? people.find((item) => item.id === selection.personId);
    if (!person) return null;

    const appearance = npc?.appearance ?? personNpcAppearance(person);
    const harness = npc?.harness ?? person.harness ?? 'veasel';
    const provider = npc?.provider ?? person.preferred_provider ?? 'default';
    const model = npc?.model ?? person.preferred_model ?? 'default';
    const projectId = npc?.projectId ?? person.project_bindings?.[0];

    return (
      <aside
        className={styles.inspectorPanel}
        aria-label={`Person inspector: ${person.name}`}
        data-testid="diorama-inspector"
      >
        <div className={styles.inspectorHeader}>
          <div className={styles.inspectorIdentity}>
            <span className={styles.inspectorNpcFrame}>
              <WorldNpcCharacter appearance={appearance} state="idle" facing="right" standby size="preview" />
            </span>
            <div className={styles.inspectorTitleBlock}>
              <span className={styles.inspectorEyebrow}>
                {person.role} · {harness}
              </span>
              <h2 className={styles.inspectorTitle}>{person.name}</h2>
              <span className={styles.statusChip} data-tone="idle">
                Standby · Idle
              </span>
            </div>
          </div>
          <button
            type="button"
            className={styles.inspectorClose}
            onClick={onClose}
            aria-label="Close inspector"
            title="Close inspector (Esc)"
          >
            ✕
          </button>
        </div>

        {person.goal ? <p className={styles.inspectorDescription}>{person.goal}</p> : null}

        <dl className={styles.inspectorStats}>
          <div>
            <dt>Harness</dt>
            <dd>{harness}</dd>
          </div>
          <div>
            <dt>Provider / Model</dt>
            <dd>
              {provider} · {model}
            </dd>
          </div>
          <div>
            <dt>Permission Mode</dt>
            <dd>{person.permission_mode ?? 'ask'}</dd>
          </div>
          <div>
            <dt>Station Room</dt>
            <dd>{selection.scene}</dd>
          </div>
        </dl>

        <WorldNpcChatDrawer
          npcName={person.name}
          npcRole={person.role}
          personId={person.id}
          person={person}
          workspace={workspace}
          projectId={projectId}
          harness={harness}
          provider={provider}
          model={model}
          onSessionStarted={onPersonSessionStarted}
          onRefreshParent={onRefreshWorld}
        />

        <div className={styles.inspectorActions}>
          <Link className={styles.primaryActionBtn} to={href('/people')}>
            Edit Person
          </Link>
          <Link className={styles.secondaryActionBtn} to={href('/focus')}>
            Open in Focus
          </Link>
          {projectId ? (
            <Link
              className={styles.secondaryActionBtn}
              to={href(`/projects/${encodeURIComponent(projectId)}`, { project: projectId })}
            >
              Project Workbench
            </Link>
          ) : null}
        </div>
      </aside>
    );
  }

  if (selection.kind === 'creative-workstation') {
    const desk = CREATIVE_STUDIO_WORKSTATIONS.find((ws) => ws.id === selection.workstationId);
    if (!desk) return null;
    const hero = getHeroArchetype(desk.archetype);
    return (
      <aside
        className={styles.inspectorPanel}
        aria-label={`Creative workstation inspector: ${desk.label}`}
        data-testid="diorama-inspector"
      >
        <div className={styles.inspectorHeader}>
          <div className={styles.inspectorIdentity}>
            <span className={styles.inspectorPortraitFrame}>
              <img
                src={hero.portrait}
                alt={desk.label}
                width={52}
                height={52}
                className={styles.inspectorPortraitImg}
              />
            </span>
            <div className={styles.inspectorTitleBlock}>
              <span className={styles.inspectorEyebrow}>Creative &amp; Social Studio · Open Seat</span>
              <h2 className={styles.inspectorTitle}>{desk.label}</h2>
              <span className={styles.statusChip} data-tone="idle">
                Standby
              </span>
            </div>
          </div>
          <button
            type="button"
            className={styles.inspectorClose}
            onClick={onClose}
            aria-label="Close inspector"
            title="Close inspector (Esc)"
          >
            ✕
          </button>
        </div>
        <p className={styles.inspectorDescription}>{desk.subtitle}</p>
        <div className={styles.inspectorActions}>
          <Link className={styles.primaryActionBtn} to={href('/people')}>
            Assign via People
          </Link>
          <Link
            className={styles.secondaryActionBtn}
            to={href(desk.id === 'social-dispatch-desk' ? '/social' : '/creative')}
          >
            {desk.id === 'social-dispatch-desk' ? 'Open Social' : 'Open Creative'}
          </Link>
        </div>
      </aside>
    );
  }

  // Forge station inspector
  if (selection.kind !== 'forge-station') return null;
  const station = FORGE_STATIONS.find((item) => item.id === selection.stationId);
  if (!station) return null;

  const snapshotTeamwork = Array.isArray(snapshot.teamwork) ? snapshot.teamwork : [];
  const allMergeItems = snapshotTeamwork.flatMap((entry) => (Array.isArray(entry.mergeQueue) ? entry.mergeQueue : []));
  const allCiRuns = snapshotTeamwork.flatMap((entry) =>
    Array.isArray(entry.ciRemediations) ? entry.ciRemediations : [],
  );
  const completedMergeItems = allMergeItems.filter((item) => item.status === 'merged' || item.status === 'completed');

  return (
    <aside
      className={styles.inspectorPanel}
      aria-label={`Forge station inspector: ${station.label}`}
      data-testid="diorama-inspector"
    >
      <div className={styles.inspectorHeader}>
        <div className={styles.inspectorTitleBlock}>
          <span className={styles.inspectorEyebrow}>Refinery Forge</span>
          <h2 className={styles.inspectorTitle}>{station.label}</h2>
          <span className={styles.inspectorSubtitle}>{station.subtitle}</span>
        </div>
        <button
          type="button"
          className={styles.inspectorClose}
          onClick={onClose}
          aria-label="Close inspector"
          title="Close inspector (Esc)"
        >
          ✕
        </button>
      </div>

      {station.id === 'anvil' ? (
        <section className={styles.inspectorSection} aria-label="Refinery merge queue">
          <h3 className={styles.inspectorSectionTitle}>
            Merge Queue (<span className={styles.tabular}>{allMergeItems.length}</span>)
          </h3>
          {allMergeItems.length > 0 ? (
            <ul className={styles.lineageList}>
              {allMergeItems.slice(0, 5).map((item) => (
                <li key={item.id} className={styles.lineageItem}>
                  <span className={styles.lineageTag}>PR</span>
                  <span className={styles.lineageText}>{item.branch || item.member_id || item.id}</span>
                  <span className={styles.lineageState}>{item.status}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.inspectorEmptyNote}>The anvil is clear — no branches currently queued for merge.</p>
          )}
        </section>
      ) : null}

      {station.id === 'furnace' ? (
        <section className={styles.inspectorSection} aria-label="CI remediation runs">
          <h3 className={styles.inspectorSectionTitle}>
            CI & Build Checks (<span className={styles.tabular}>{allCiRuns.length}</span>)
          </h3>
          {allCiRuns.length > 0 ? (
            <ul className={styles.lineageList}>
              {allCiRuns.slice(0, 5).map((run) => (
                <li key={run.id} className={styles.lineageItem}>
                  <span className={styles.lineageTag}>CI</span>
                  <span className={styles.lineageText}>{run.pr_ref || run.id}</span>
                  <span className={styles.lineageState}>{run.status}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.inspectorEmptyNote}>Hearth is steady — no active CI remediation runs.</p>
          )}
        </section>
      ) : null}

      {station.id === 'smithing-bench' ? (
        <section className={styles.inspectorSection} aria-label="Active git worktrees">
          {(() => {
            const worktrees = Array.isArray(snapshot.worktrees) ? snapshot.worktrees : [];
            return (
              <>
                <h3 className={styles.inspectorSectionTitle}>
                  Active Worktrees (<span className={styles.tabular}>{worktrees.length}</span>)
                </h3>
                {worktrees.length > 0 ? (
                  <ul className={styles.lineageList}>
                    {worktrees.slice(0, 5).map((wt) => (
                      <li key={wt.path} className={styles.lineageItem}>
                        <span className={styles.lineageTag}>WT</span>
                        <span className={styles.lineageText} title={wt.path}>
                          {wt.branch || wt.path}
                        </span>
                        <span className={styles.lineageState}>{wt.sessionTitle}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className={styles.inspectorEmptyNote}>No isolated git worktrees detected for active sessions.</p>
                )}
              </>
            );
          })()}
        </section>
      ) : null}

      {station.id === 'quench-trough' ? (
        <section className={styles.inspectorSection} aria-label="Merged artifacts">
          <h3 className={styles.inspectorSectionTitle}>
            Tempered & Merged (<span className={styles.tabular}>{completedMergeItems.length}</span>)
          </h3>
          {completedMergeItems.length > 0 ? (
            <ul className={styles.lineageList}>
              {completedMergeItems.slice(0, 5).map((item) => (
                <li key={item.id} className={styles.lineageItem}>
                  <span className={styles.lineageTag}>Done</span>
                  <span className={styles.lineageText}>{item.branch || item.member_id || item.id}</span>
                  <span className={styles.lineageState}>{item.status}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.inspectorEmptyNote}>No recently merged refinery items in this session.</p>
          )}
        </section>
      ) : null}

      <div className={styles.inspectorActions}>
        <Link className={styles.primaryActionBtn} to={href('/mission-control')}>
          Open Mission Control
        </Link>
        <button type="button" className={styles.secondaryActionBtn} onClick={() => onSelectScene('village')}>
          Back to Village
        </button>
      </div>
    </aside>
  );
}

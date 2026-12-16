import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Link } from 'react-router';
import {
  CREATIVE_STUDIO_WORKSTATIONS,
  FORGE_STATIONS,
  getDioramaScene,
  resolveForgeStationId,
  STUDIO_WORKSTATIONS,
  VILLAGE_HOTSPOTS,
  type CreativeWorkstation,
  type DioramaSceneId,
  type ForgeStation,
  type HeroArchetypeId,
  type VillageHotspot,
} from './dioramaConfig';
import { DioramaParticles, isReducedMotionActive } from './DioramaParticles';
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
import {
  createInitialNpcMotionState,
  effectiveNpcVisualState,
  stepNpcMotionState,
  type NpcActorDescriptor,
  type NpcMotionState,
} from './npcMovement';
import { WorldNpcCharacter } from './WorldNpcCharacter';
import styles from './worldDiorama.module.css';

export interface DioramaStageProps {
  scene: DioramaSceneId;
  agents: readonly LiveAgentSeat[];
  creativeSeats: readonly CreativePresenceSeat[];
  standbyNpcs?: readonly StandbyNpcSeat[];
  studioSurfaces: { creativeEnabled: boolean; socialEnabled: boolean };
  snapshot: WorldDioramaSnapshot;
  detectedToolCount: number;
  selection: DioramaSelection | null;
  focusHref: string;
  peopleHref: string;
  onEnterScene: (scene: DioramaSceneId) => void;
  onSelectBuilding: (buildingId: VillageHotspot['id']) => void;
  onSelectAgent: (sessionId: string) => void;
  onSelectArchetype: (archetypeId: HeroArchetypeId) => void;
  onSelectForgeStation: (stationId: ForgeStation['id']) => void;
  onSelectCreativeSeat: (seatId: string) => void;
  onSelectCreativeWorkstation: (workstationId: CreativeWorkstation['id']) => void;
  onSelectStandbyNpc?: (personId: string, scene: DioramaSceneId) => void;
}

function useNpcPatrol(scene: DioramaSceneId, actors: readonly NpcActorDescriptor[]): Record<string, NpcMotionState> {
  const actorKey = actors.map((a) => `${a.id}:${a.scene}:${a.homeWaypointId ?? ''}:${a.baseState}`).join('|');

  const [motionById, setMotionById] = useState<Record<string, NpcMotionState>>(() => {
    const initial: Record<string, NpcMotionState> = {};
    for (const actor of actors) {
      initial[actor.id] = createInitialNpcMotionState(actor);
    }
    return initial;
  });

  useEffect(() => {
    setMotionById((prev) => {
      const next: Record<string, NpcMotionState> = {};
      for (const actor of actors) {
        const existing = prev[actor.id];
        if (existing && existing.scene === actor.scene) {
          next[actor.id] = existing;
        } else {
          next[actor.id] = createInitialNpcMotionState(actor);
        }
      }
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, actorKey]);

  useEffect(() => {
    if (actors.length === 0 || isReducedMotionActive()) return;
    const tickMs = 120;
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (isReducedMotionActive()) return;
      setMotionById((prev) => {
        const next: Record<string, NpcMotionState> = {};
        for (const actor of actors) {
          const current = prev[actor.id] ?? createInitialNpcMotionState(actor);
          next[actor.id] = stepNpcMotionState(current, actor, tickMs);
        }
        return next;
      });
    }, tickMs);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, actorKey]);

  return motionById;
}

function villageHomeForAgent(agent: LiveAgentSeat): VillageHotspot['id'] | 'village-square' {
  if (agent.approvals.length > 0) return 'observatory';
  if (agent.worktree) return 'forge';
  if (agent.archetype.id === 'architect') return 'observatory';
  if (agent.archetype.id === 'reviewer') return 'library';
  if (agent.archetype.id === 'security') return 'forge';
  return 'guild-hall';
}

function villageHomeForStandby(npc: StandbyNpcSeat, index: number): string {
  const role = npc.role.toLowerCase();
  if (/creative|director|social|media|brand/.test(role)) return 'creative-studio';
  if (/forge|ci|sec|ops|release/.test(role)) return 'forge';
  if (/arch|plan/.test(role)) return 'observatory';
  if (/review|qa|doc|skill|lib/.test(role)) return 'library';
  const order = ['village-square', 'guild-hall', 'observatory', 'library', 'forge'] as const;
  return order[index % order.length]!;
}

function contextualAgentPhrase(agent: LiveAgentSeat, statusText: string, stationLabel?: string): string {
  const tone = toneForAgentStatus(agent.status, agent.attention.state);
  if (tone === 'urgent') {
    return agent.approvals.length > 0 ? 'Approval needed' : statusText;
  }
  if (tone === 'working') {
    return stationLabel ? `${statusText} · ${stationLabel}` : `${statusText} · Active`;
  }
  if (tone === 'review') {
    return stationLabel ? `Review · ${stationLabel}` : 'In review';
  }
  return stationLabel ? `${statusText} · ${stationLabel}` : statusText;
}

export function DioramaStage({
  scene,
  agents,
  creativeSeats,
  standbyNpcs = [],
  studioSurfaces,
  snapshot,
  detectedToolCount,
  selection,
  focusHref,
  peopleHref,
  onEnterScene,
  onSelectBuilding,
  onSelectAgent,
  onSelectArchetype,
  onSelectForgeStation,
  onSelectCreativeSeat,
  onSelectCreativeWorkstation,
  onSelectStandbyNpc,
}: DioramaStageProps) {
  const sceneMeta = getDioramaScene(scene);

  const mergeQueue = snapshot.teamwork.flatMap((entry) => entry.mergeQueue);
  const ciRuns = snapshot.teamwork.flatMap((entry) => entry.ciRemediations);
  const completedMerges = mergeQueue.filter((item) => item.status === 'merged' || item.status === 'completed');

  const buildingBadge = (id: VillageHotspot['id']): { text: string; tone: 'urgent' | 'working' | 'idle' } => {
    if (id === 'guild-hall') {
      const urgent = agents.filter((a) => toneForAgentStatus(a.status, a.attention.state) === 'urgent').length;
      const working = agents.filter((a) => toneForAgentStatus(a.status, a.attention.state) === 'working').length;
      if (urgent > 0) return { text: `${urgent} needs you`, tone: 'urgent' };
      if (working > 0) return { text: `${working} working`, tone: 'working' };
      return { text: `${agents.length} ${agents.length === 1 ? 'session' : 'sessions'}`, tone: 'idle' };
    }
    if (id === 'forge') {
      const activeCount = mergeQueue.length + ciRuns.length;
      if (activeCount > 0) return { text: `${activeCount} active`, tone: 'working' };
      return { text: 'Clear', tone: 'idle' };
    }
    if (id === 'observatory') {
      if (snapshot.approvals.length > 0) return { text: `${snapshot.approvals.length} approvals`, tone: 'urgent' };
      if (snapshot.goals.length > 0) return { text: `${snapshot.goals.length} goals`, tone: 'working' };
      return { text: snapshot.health?.online ? 'Online' : 'Telemetry', tone: 'idle' };
    }
    if (id === 'creative-studio') {
      if (creativeSeats.length > 0) {
        return {
          text: `${creativeSeats.length} active`,
          tone: 'working',
        };
      }
      if (studioSurfaces.creativeEnabled || studioSurfaces.socialEnabled) {
        return { text: 'Standby', tone: 'idle' };
      }
      return { text: 'Studio Off', tone: 'idle' };
    }
    return {
      text: `${detectedToolCount} ${detectedToolCount === 1 ? 'tool' : 'tools'}`,
      tone: detectedToolCount > 0 ? 'working' : 'idle',
    };
  };

  // Seat live agents cleanly onto the 4 primary cutaway workstations + overflow slots
  const { seatedBySlot, slotByAgentId } = useMemo(() => {
    const bySlot = new Map<string, LiveAgentSeat>();
    const slotById = new Map<string, string>();
    const overflowQueue: LiveAgentSeat[] = [];
    for (const agent of agents) {
      const preferred = STUDIO_WORKSTATIONS.find((ws) => ws.archetype === agent.archetype.id && !bySlot.has(ws.id));
      if (preferred) {
        bySlot.set(preferred.id, agent);
        slotById.set(agent.id, preferred.id);
      } else {
        overflowQueue.push(agent);
      }
    }
    for (const agent of overflowQueue) {
      const openSlot = STUDIO_WORKSTATIONS.find((ws) => !bySlot.has(ws.id));
      if (openSlot) {
        bySlot.set(openSlot.id, agent);
        slotById.set(agent.id, openSlot.id);
      }
    }
    return { seatedBySlot: bySlot, slotByAgentId: slotById };
  }, [agents]);

  // Seat real active PersonSessions / TeamworkMembers strictly onto Creative & Social Studio desks (zero fake presence)
  const creativeSeatedByDesk = useMemo(() => {
    const byDesk = new Map<CreativeWorkstation['id'], CreativePresenceSeat>();
    const overflow: CreativePresenceSeat[] = [];
    for (const seat of creativeSeats) {
      if (!byDesk.has(seat.workstationId)) {
        byDesk.set(seat.workstationId, seat);
      } else {
        overflow.push(seat);
      }
    }
    for (const seat of overflow) {
      const openDesk = CREATIVE_STUDIO_WORKSTATIONS.find((ws) => !byDesk.has(ws.id));
      if (openDesk) byDesk.set(openDesk.id, seat);
    }
    return byDesk;
  }, [creativeSeats]);

  // Active agents relevant to Refinery Forge (worktrees, CI/merge operations, or forge keywords)
  const forgeAgents = useMemo(() => {
    return agents.filter((agent) => {
      if (agent.worktree) return true;
      if (agent.teamwork && (agent.teamwork.mergeQueue.length > 0 || agent.teamwork.ciRemediations.length > 0)) {
        return true;
      }
      return /forge|ci|merge|build|worktree|patch|release|pr/i.test(`${agent.title} ${agent.projectName}`);
    });
  }, [agents]);

  const sceneStandbyNpcs = useMemo(() => standbyNpcs.filter((npc) => npc.scenes.includes(scene)), [standbyNpcs, scene]);

  // Build deterministic actor descriptors for the currently active room
  const sceneActors = useMemo<NpcActorDescriptor[]>(() => {
    const list: NpcActorDescriptor[] = [];

    if (scene === 'village') {
      agents.forEach((agent, idx) => {
        const tone = toneForAgentStatus(agent.status, agent.attention.state);
        list.push({
          id: `agent:${agent.id}`,
          scene: 'village',
          homeWaypointId: villageHomeForAgent(agent),
          baseState: tone === 'urgent' ? 'attention' : tone === 'working' || tone === 'review' ? 'working' : 'idle',
          slotIndex: idx,
        });
      });
    } else if (scene === 'studio') {
      for (const ws of STUDIO_WORKSTATIONS) {
        const agent = seatedBySlot.get(ws.id);
        if (!agent) continue;
        const tone = toneForAgentStatus(agent.status, agent.attention.state);
        list.push({
          id: `agent:${agent.id}`,
          scene: 'studio',
          homeWaypointId: ws.id,
          baseState: tone === 'urgent' ? 'attention' : tone === 'working' || tone === 'review' ? 'working' : 'idle',
          slotIndex: 0,
        });
      }
      // Also allow overflow agents beyond 6 workstations to patrol studio aisle
      agents.forEach((agent, idx) => {
        if (slotByAgentId.has(agent.id)) return;
        const tone = toneForAgentStatus(agent.status, agent.attention.state);
        list.push({
          id: `agent:${agent.id}`,
          scene: 'studio',
          homeWaypointId: 'studio-aisle',
          baseState: tone === 'urgent' ? 'attention' : tone === 'working' || tone === 'review' ? 'working' : 'idle',
          slotIndex: idx + 1,
        });
      });
    } else if (scene === 'forge') {
      forgeAgents.forEach((agent, idx) => {
        const tone = toneForAgentStatus(agent.status, agent.attention.state);
        const stationId =
          agent.forgeStationId ??
          resolveForgeStationId(`${agent.title} ${agent.worktree?.branch ?? ''} ${agent.projectName}`);
        list.push({
          id: `agent:${agent.id}`,
          scene: 'forge',
          homeWaypointId: stationId,
          baseState: tone === 'urgent' ? 'attention' : tone === 'working' || tone === 'review' ? 'working' : 'idle',
          slotIndex: idx,
        });
      });
    } else if (scene === 'creative-studio') {
      CREATIVE_STUDIO_WORKSTATIONS.forEach((ws) => {
        const seat = creativeSeatedByDesk.get(ws.id);
        if (!seat) return;
        list.push({
          id: `creative:${seat.id}`,
          scene: 'creative-studio',
          homeWaypointId: ws.id,
          baseState: 'working',
          slotIndex: 0,
        });
      });
    }

    sceneStandbyNpcs.forEach((npc, idx) => {
      const home =
        scene === 'village'
          ? villageHomeForStandby(npc, idx)
          : scene === 'studio'
            ? STUDIO_WORKSTATIONS[idx % 4]!.id
            : scene === 'forge'
              ? FORGE_STATIONS[idx % FORGE_STATIONS.length]!.id
              : CREATIVE_STUDIO_WORKSTATIONS[idx % CREATIVE_STUDIO_WORKSTATIONS.length]!.id;
      list.push({
        id: `standby:${npc.id}`,
        scene,
        homeWaypointId: home,
        baseState: 'idle',
        slotIndex: idx + 1,
      });
    });

    return list;
  }, [scene, agents, seatedBySlot, slotByAgentId, forgeAgents, creativeSeatedByDesk, sceneStandbyNpcs]);

  const motionById = useNpcPatrol(scene, sceneActors);

  const renderStandbyNpc = (npc: StandbyNpcSeat, idx: number) => {
    const actor = sceneActors.find((a) => a.id === `standby:${npc.id}`);
    const motion = motionById[`standby:${npc.id}`];
    const visualState = motion && actor ? effectiveNpcVisualState(motion, actor.baseState) : 'idle';
    const selected = selection?.kind === 'standby-npc' && selection.personId === npc.id;
    const x = motion?.x ?? (scene === 'village' ? 24 + (idx % 4) * 14 : 34 + (idx % 3) * 14);
    const y = motion?.y ?? (scene === 'village' ? 62 : 58);

    return (
      <button
        key={`standby-${npc.id}`}
        type="button"
        className={`${styles.agentToken} ${styles.npcCharacterPin}`}
        data-tone="idle"
        data-standby="true"
        data-selected={selected || undefined}
        data-testid={`standby-npc-${npc.id}`}
        style={
          {
            left: `${x}%`,
            top: `${y}%`,
            '--hero-accent': npc.appearance.accent,
          } as CSSProperties
        }
        onClick={() => onSelectStandbyNpc?.(npc.id, scene)}
        aria-pressed={selected}
        aria-label={`${npc.name} (${npc.role}, Standby · Idle)`}
      >
        <span className={styles.speechBubble} data-tone="idle">
          <span className={styles.speechDot} data-tone="idle" aria-hidden="true" />
          <span className={styles.speechText}>Standby · Idle</span>
          <span className={styles.speechHarness}>
            {npc.harness} · {npc.provider}
          </span>
        </span>
        <WorldNpcCharacter
          appearance={npc.appearance}
          state={visualState}
          facing={motion?.facing ?? 'right'}
          standby
          size="map"
        />
        <span className={styles.agentTokenName}>{npc.name}</span>
      </button>
    );
  };

  return (
    <div className={styles.stageViewport} data-scene={scene} data-testid={`diorama-scene-${scene}`}>
      <div className={styles.stageCanvasFrame}>
        <img
          src={sceneMeta.artUrl}
          alt={sceneMeta.alt}
          className={styles.stageArt}
          draggable={false}
          decoding="async"
        />

        <DioramaParticles scene={scene} />

        {/* Subtle warm lantern vignette for depth */}
        <div className={styles.stageVignette} aria-hidden="true" />

        {scene === 'village' ? (
          <div className={styles.hotspotLayer} role="group" aria-label="Engineering Village landmarks and NPCs">
            {VILLAGE_HOTSPOTS.map((spot) => {
              const badge = buildingBadge(spot.id);
              const selected = selection?.kind === 'building' && selection.buildingId === spot.id;
              return (
                <button
                  key={spot.id}
                  type="button"
                  className={styles.buildingHotspot}
                  data-selected={selected || undefined}
                  data-building={spot.id}
                  style={
                    {
                      left: `${spot.x}%`,
                      top: `${spot.y}%`,
                      width: `${spot.width}%`,
                      height: `${spot.height}%`,
                      '--hotspot-accent': spot.accent,
                    } as CSSProperties
                  }
                  onClick={() => {
                    if (spot.targetScene) {
                      onEnterScene(spot.targetScene);
                    } else {
                      onSelectBuilding(spot.id);
                    }
                  }}
                  aria-label={`${spot.label} — ${spot.subtitle} (${badge.text})`}
                >
                  <span className={styles.buildingHalo} aria-hidden="true" />
                  <span className={styles.buildingPlate}>
                    <span className={styles.buildingName}>{spot.label}</span>
                    <span className={styles.buildingMetaRow}>
                      <span className={styles.buildingBadge} data-tone={badge.tone}>
                        {badge.text}
                      </span>
                      {spot.targetScene ? (
                        <span className={styles.buildingEnterHint} aria-hidden="true">
                          Enter ↵
                        </span>
                      ) : null}
                    </span>
                  </span>
                </button>
              );
            })}

            {agents.map((agent) => {
              const tone = toneForAgentStatus(agent.status, agent.attention.state);
              const statusText = statusLabelForAgent(agent.status, agent.attention.state);
              const selected = selection?.kind === 'agent' && selection.sessionId === agent.id;
              const actor = sceneActors.find((a) => a.id === `agent:${agent.id}`);
              const motion = motionById[`agent:${agent.id}`];
              const visualState = motion && actor ? effectiveNpcVisualState(motion, actor.baseState) : 'idle';
              const appearance =
                agent.appearance ?? appearanceFromArchetype(agent.archetype.id, agent.archetype.accent);
              const phrase = contextualAgentPhrase(agent, statusText, motion?.stationLabel);

              return (
                <button
                  key={`village-agent-${agent.id}`}
                  type="button"
                  className={`${styles.agentToken} ${styles.npcCharacterPin}`}
                  data-tone={tone}
                  data-selected={selected || undefined}
                  data-testid={`village-agent-${agent.id}`}
                  style={
                    {
                      left: `${motion?.x ?? 52}%`,
                      top: `${motion?.y ?? 56}%`,
                      '--hero-accent': appearance.accent,
                    } as CSSProperties
                  }
                  onClick={() => onSelectAgent(agent.id)}
                  aria-pressed={selected}
                  aria-label={`${agent.title} in Engineering Village (${phrase})`}
                >
                  <span className={styles.speechBubble} data-tone={tone}>
                    <span className={styles.speechDot} data-tone={tone} aria-hidden="true" />
                    <span className={styles.speechText}>{phrase}</span>
                    <span className={styles.speechHarness}>
                      {agent.persistent ? 'Persistent' : 'Ephemeral'} · {agent.thread.provider}
                    </span>
                  </span>
                  <WorldNpcCharacter
                    appearance={appearance}
                    state={visualState}
                    facing={motion?.facing ?? 'right'}
                    size="map"
                  />
                  <span className={styles.agentTokenName}>{agent.title}</span>
                </button>
              );
            })}

            {sceneStandbyNpcs.map((npc, idx) => renderStandbyNpc(npc, idx))}
          </div>
        ) : null}

        {scene === 'studio' ? (
          <div className={styles.hotspotLayer} role="group" aria-label="Guild Studio workstations">
            {STUDIO_WORKSTATIONS.map((ws) => {
              const agent = seatedBySlot.get(ws.id);
              if (agent) {
                const tone = toneForAgentStatus(agent.status, agent.attention.state);
                const statusText = statusLabelForAgent(agent.status, agent.attention.state);
                const selected = selection?.kind === 'agent' && selection.sessionId === agent.id;
                const actor = sceneActors.find((a) => a.id === `agent:${agent.id}`);
                const motion = motionById[`agent:${agent.id}`];
                const visualState = motion && actor ? effectiveNpcVisualState(motion, actor.baseState) : 'idle';
                const appearance =
                  agent.appearance ?? appearanceFromArchetype(agent.archetype.id, agent.archetype.accent);
                const phrase = contextualAgentPhrase(agent, statusText, motion?.stationLabel ?? ws.label);

                return (
                  <button
                    key={ws.id}
                    type="button"
                    className={`${styles.agentToken} ${styles.npcCharacterPin}`}
                    data-tone={tone}
                    data-selected={selected || undefined}
                    data-testid={`studio-agent-${agent.id}`}
                    style={
                      {
                        left: `${motion?.x ?? ws.x}%`,
                        top: `${motion?.y ?? ws.y}%`,
                        '--hero-accent': appearance.accent,
                      } as CSSProperties
                    }
                    onClick={() => onSelectAgent(agent.id)}
                    aria-pressed={selected}
                    aria-label={`${agent.title} at ${ws.label} (${statusText})`}
                  >
                    <span className={styles.speechBubble} data-tone={tone}>
                      <span className={styles.speechDot} data-tone={tone} aria-hidden="true" />
                      <span className={styles.speechText}>{phrase}</span>
                      <span className={styles.speechHarness}>
                        {agent.persistent ? 'Persistent' : 'Ephemeral'} · {agent.thread.provider}
                      </span>
                    </span>
                    <WorldNpcCharacter
                      appearance={appearance}
                      state={visualState}
                      facing={motion?.facing ?? 'right'}
                      size="map"
                    />
                    <span className={styles.agentTokenName}>{agent.title}</span>
                  </button>
                );
              }

              // Primary 4 workstations remain clickable even when empty
              if (ws.id === 'hearth-dais' || ws.id === 'supply-stall') return null;
              const selected = selection?.kind === 'archetype' && selection.archetypeId === ws.archetype;
              return (
                <button
                  key={ws.id}
                  type="button"
                  className={styles.workstationMarker}
                  data-selected={selected || undefined}
                  style={{ left: `${ws.x}%`, top: `${ws.y}%` }}
                  onClick={() => onSelectArchetype(ws.archetype)}
                  aria-pressed={selected}
                  aria-label={`${ws.label} (${ws.subtitle}, open seat)`}
                >
                  <span className={styles.workstationBeacon} aria-hidden="true" />
                  <span className={styles.workstationLabel}>{ws.label}</span>
                </button>
              );
            })}

            {agents
              .filter((agent) => !slotByAgentId.has(agent.id))
              .map((agent) => {
                const tone = toneForAgentStatus(agent.status, agent.attention.state);
                const statusText = statusLabelForAgent(agent.status, agent.attention.state);
                const selected = selection?.kind === 'agent' && selection.sessionId === agent.id;
                const actor = sceneActors.find((a) => a.id === `agent:${agent.id}`);
                const motion = motionById[`agent:${agent.id}`];
                const visualState = motion && actor ? effectiveNpcVisualState(motion, actor.baseState) : 'idle';
                const appearance =
                  agent.appearance ?? appearanceFromArchetype(agent.archetype.id, agent.archetype.accent);
                const phrase = contextualAgentPhrase(agent, statusText, motion?.stationLabel ?? 'Guild Hall Aisle');

                return (
                  <button
                    key={`studio-overflow-${agent.id}`}
                    type="button"
                    className={`${styles.agentToken} ${styles.npcCharacterPin}`}
                    data-tone={tone}
                    data-selected={selected || undefined}
                    data-testid={`studio-agent-${agent.id}`}
                    style={
                      {
                        left: `${motion?.x ?? 48}%`,
                        top: `${motion?.y ?? 58}%`,
                        '--hero-accent': appearance.accent,
                      } as CSSProperties
                    }
                    onClick={() => onSelectAgent(agent.id)}
                    aria-pressed={selected}
                    aria-label={`${agent.title} in Guild Studio (${statusText})`}
                  >
                    <span className={styles.speechBubble} data-tone={tone}>
                      <span className={styles.speechDot} data-tone={tone} aria-hidden="true" />
                      <span className={styles.speechText}>{phrase}</span>
                      <span className={styles.speechHarness}>
                        {agent.persistent ? 'Persistent' : 'Ephemeral'} · {agent.thread.provider}
                      </span>
                    </span>
                    <WorldNpcCharacter
                      appearance={appearance}
                      state={visualState}
                      facing={motion?.facing ?? 'right'}
                      size="map"
                    />
                    <span className={styles.agentTokenName}>{agent.title}</span>
                  </button>
                );
              })}

            {sceneStandbyNpcs.map((npc, idx) => renderStandbyNpc(npc, idx))}

            {agents.length === 0 ? (
              <div className={styles.sceneEmptyBanner} role="status">
                <span>Guild Studio is quiet — no live agent sessions seated yet.</span>
                <Link className={styles.sceneEmptyAction} to={focusHref}>
                  Start Session in Focus →
                </Link>
              </div>
            ) : null}
          </div>
        ) : null}

        {scene === 'forge' ? (
          <div className={styles.hotspotLayer} role="group" aria-label="Refinery Forge stations">
            {FORGE_STATIONS.map((station) => {
              const selected = selection?.kind === 'forge-station' && selection.stationId === station.id;
              let count = 0;
              let unit = 'items';
              let tone: 'working' | 'idle' = 'idle';

              if (station.id === 'furnace') {
                count = ciRuns.length;
                unit = count === 1 ? 'CI run' : 'CI runs';
                tone = count > 0 ? 'working' : 'idle';
              } else if (station.id === 'anvil') {
                count = mergeQueue.length;
                unit = 'queued';
                tone = count > 0 ? 'working' : 'idle';
              } else if (station.id === 'smithing-bench') {
                count = snapshot.worktrees.length;
                unit = count === 1 ? 'worktree' : 'worktrees';
                tone = count > 0 ? 'working' : 'idle';
              } else {
                count = completedMerges.length;
                unit = 'merged';
                tone = count > 0 ? 'working' : 'idle';
              }

              return (
                <button
                  key={station.id}
                  type="button"
                  className={styles.forgeMarker}
                  data-selected={selected || undefined}
                  data-tone={tone}
                  style={
                    {
                      left: `${station.x}%`,
                      top: `${station.y}%`,
                      '--hotspot-accent': station.accent,
                    } as CSSProperties
                  }
                  onClick={() => onSelectForgeStation(station.id)}
                  aria-pressed={selected}
                  aria-label={`${station.label}: ${count} ${unit}`}
                >
                  <span className={styles.forgePulse} aria-hidden="true" />
                  <span className={styles.forgePlate}>
                    <span className={styles.forgePlateName}>{station.label}</span>
                    <span className={`${styles.forgePlateCount} ${styles.tabular}`}>
                      {count} {unit}
                    </span>
                  </span>
                </button>
              );
            })}

            {forgeAgents.map((agent) => {
              const tone = toneForAgentStatus(agent.status, agent.attention.state);
              const statusText = statusLabelForAgent(agent.status, agent.attention.state);
              const selected = selection?.kind === 'agent' && selection.sessionId === agent.id;
              const actor = sceneActors.find((a) => a.id === `agent:${agent.id}`);
              const motion = motionById[`agent:${agent.id}`];
              const visualState = motion && actor ? effectiveNpcVisualState(motion, actor.baseState) : 'idle';
              const appearance =
                agent.appearance ?? appearanceFromArchetype(agent.archetype.id, agent.archetype.accent);
              const phrase = contextualAgentPhrase(agent, statusText, motion?.stationLabel);

              return (
                <button
                  key={`forge-agent-${agent.id}`}
                  type="button"
                  className={`${styles.agentToken} ${styles.npcCharacterPin}`}
                  data-tone={tone}
                  data-selected={selected || undefined}
                  data-testid={`forge-agent-${agent.id}`}
                  style={
                    {
                      left: `${motion?.x ?? 50}%`,
                      top: `${motion?.y ?? 56}%`,
                      '--hero-accent': appearance.accent,
                    } as CSSProperties
                  }
                  onClick={() => onSelectAgent(agent.id)}
                  aria-pressed={selected}
                  aria-label={`${agent.title} in Refinery Forge (${phrase})`}
                >
                  <span className={styles.speechBubble} data-tone={tone}>
                    <span className={styles.speechDot} data-tone={tone} aria-hidden="true" />
                    <span className={styles.speechText}>{phrase}</span>
                    <span className={styles.speechHarness}>
                      {agent.persistent ? 'Persistent' : 'Ephemeral'} · {agent.thread.provider}
                    </span>
                  </span>
                  <WorldNpcCharacter
                    appearance={appearance}
                    state={visualState}
                    facing={motion?.facing ?? 'right'}
                    size="map"
                  />
                  <span className={styles.agentTokenName}>{agent.title}</span>
                </button>
              );
            })}

            {sceneStandbyNpcs.map((npc, idx) => renderStandbyNpc(npc, idx))}
          </div>
        ) : null}

        {scene === 'creative-studio' ? (
          <div className={styles.hotspotLayer} role="group" aria-label="Creative and Social Studio workstations">
            {CREATIVE_STUDIO_WORKSTATIONS.map((ws) => {
              const seat = creativeSeatedByDesk.get(ws.id);
              if (seat) {
                const selected = selection?.kind === 'creative-seat' && selection.seatId === seat.id;
                const actor = sceneActors.find((a) => a.id === `creative:${seat.id}`);
                const motion = motionById[`creative:${seat.id}`];
                const visualState = motion && actor ? effectiveNpcVisualState(motion, actor.baseState) : 'working';
                const appearance = seat.appearance ?? appearanceFromArchetype(ws.archetype, seat.accent);

                return (
                  <button
                    key={ws.id}
                    type="button"
                    className={`${styles.agentToken} ${styles.npcCharacterPin}`}
                    data-tone="working"
                    data-selected={selected || undefined}
                    data-testid={`creative-seat-${seat.id}`}
                    data-workstation={ws.id}
                    style={
                      {
                        left: `${motion?.x ?? ws.x}%`,
                        top: `${motion?.y ?? ws.y}%`,
                        '--hero-accent': appearance.accent,
                      } as CSSProperties
                    }
                    onClick={() => onSelectCreativeSeat(seat.id)}
                    aria-pressed={selected}
                    aria-label={`${seat.name} (${seat.role}) at ${ws.label} (${seat.status})`}
                  >
                    <span className={styles.speechBubble} data-tone="working">
                      <span className={styles.speechDot} data-tone="working" aria-hidden="true" />
                      <span className={styles.speechText}>
                        {seat.status} · {motion?.stationLabel ?? ws.label}
                      </span>
                      <span className={styles.speechHarness}>
                        {seat.persistent ? 'Persistent' : 'Ephemeral'} · {seat.runner}
                      </span>
                    </span>
                    <WorldNpcCharacter
                      appearance={appearance}
                      state={visualState}
                      facing={motion?.facing ?? 'right'}
                      size="map"
                    />
                    <span className={styles.agentTokenName}>
                      {seat.name} · {ws.label}
                    </span>
                  </button>
                );
              }

              const selected = selection?.kind === 'creative-workstation' && selection.workstationId === ws.id;
              return (
                <button
                  key={ws.id}
                  type="button"
                  className={styles.workstationMarker}
                  data-selected={selected || undefined}
                  data-testid={`creative-workstation-${ws.id}`}
                  style={{ left: `${ws.x}%`, top: `${ws.y}%` }}
                  onClick={() => onSelectCreativeWorkstation(ws.id)}
                  aria-pressed={selected}
                  aria-label={`${ws.label} (${ws.subtitle}, open seat)`}
                >
                  <span className={styles.workstationBeacon} aria-hidden="true" />
                  <span className={styles.workstationLabel}>{ws.label}</span>
                </button>
              );
            })}

            {sceneStandbyNpcs.map((npc, idx) => renderStandbyNpc(npc, idx))}

            {creativeSeats.length === 0 ? (
              <div className={styles.sceneEmptyBanner} role="status">
                <span>
                  Creative &amp; Social Studio is on standby — no active PersonSessions or TeamworkMembers seated.
                </span>
                <Link className={styles.sceneEmptyAction} to={peopleHref}>
                  Manage People Sessions →
                </Link>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

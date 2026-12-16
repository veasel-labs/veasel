import type { CSSProperties } from 'react';
import { Link } from 'react-router';
import {
  CREATIVE_STUDIO_WORKSTATIONS,
  FORGE_STATIONS,
  getDioramaScene,
  STUDIO_WORKSTATIONS,
  VILLAGE_HOTSPOTS,
  type CreativeWorkstation,
  type DioramaSceneId,
  type ForgeStation,
  type HeroArchetypeId,
  type VillageHotspot,
} from './dioramaConfig';
import { DioramaParticles } from './DioramaParticles';
import {
  statusLabelForAgent,
  toneForAgentStatus,
  type CreativePresenceSeat,
  type DioramaSelection,
  type LiveAgentSeat,
  type WorldDioramaSnapshot,
} from './dioramaTypes';
import styles from './worldDiorama.module.css';

export interface DioramaStageProps {
  scene: DioramaSceneId;
  agents: readonly LiveAgentSeat[];
  creativeSeats: readonly CreativePresenceSeat[];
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
}

export function DioramaStage({
  scene,
  agents,
  creativeSeats,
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
          text: `${creativeSeats.length} ${creativeSeats.length === 1 ? 'active' : 'active'}`,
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
  const seatedBySlot = new Map<string, LiveAgentSeat>();
  const overflowQueue: LiveAgentSeat[] = [];
  for (const agent of agents) {
    const preferred = STUDIO_WORKSTATIONS.find((ws) => ws.archetype === agent.archetype.id && !seatedBySlot.has(ws.id));
    if (preferred) {
      seatedBySlot.set(preferred.id, agent);
    } else {
      overflowQueue.push(agent);
    }
  }
  for (const agent of overflowQueue) {
    const openSlot = STUDIO_WORKSTATIONS.find((ws) => !seatedBySlot.has(ws.id));
    if (openSlot) seatedBySlot.set(openSlot.id, agent);
  }

  // Seat real active PersonSessions / TeamworkMembers strictly onto Creative & Social Studio desks (zero fake presence)
  const creativeSeatedByDesk = new Map<CreativeWorkstation['id'], CreativePresenceSeat>();
  const creativeOverflow: CreativePresenceSeat[] = [];
  for (const seat of creativeSeats) {
    if (!creativeSeatedByDesk.has(seat.workstationId)) {
      creativeSeatedByDesk.set(seat.workstationId, seat);
    } else {
      creativeOverflow.push(seat);
    }
  }
  for (const seat of creativeOverflow) {
    const openDesk = CREATIVE_STUDIO_WORKSTATIONS.find((ws) => !creativeSeatedByDesk.has(ws.id));
    if (openDesk) creativeSeatedByDesk.set(openDesk.id, seat);
  }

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
          <div className={styles.hotspotLayer} role="group" aria-label="Engineering Village landmarks">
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
          </div>
        ) : null}

        {scene === 'studio' ? (
          <div className={styles.hotspotLayer} role="group" aria-label="Guild Studio workstations">
            {STUDIO_WORKSTATIONS.slice(0, Math.max(4, seatedBySlot.size)).map((ws) => {
              const agent = seatedBySlot.get(ws.id);
              if (agent) {
                const tone = toneForAgentStatus(agent.status, agent.attention.state);
                const statusText = statusLabelForAgent(agent.status, agent.attention.state);
                const selected = selection?.kind === 'agent' && selection.sessionId === agent.id;
                return (
                  <button
                    key={ws.id}
                    type="button"
                    className={styles.agentToken}
                    data-tone={tone}
                    data-selected={selected || undefined}
                    data-testid={`studio-agent-${agent.id}`}
                    style={
                      {
                        left: `${ws.x}%`,
                        top: `${ws.y}%`,
                        '--hero-accent': agent.archetype.accent,
                      } as CSSProperties
                    }
                    onClick={() => onSelectAgent(agent.id)}
                    aria-pressed={selected}
                    aria-label={`${agent.title} at ${ws.label} (${statusText})`}
                  >
                    <span className={styles.speechBubble} data-tone={tone}>
                      <span className={styles.speechDot} data-tone={tone} aria-hidden="true" />
                      <span className={styles.speechText}>{statusText}</span>
                      <span className={styles.speechHarness}>
                        {agent.persistent ? 'Persistent' : 'Ephemeral'} · {agent.thread.provider}
                      </span>
                    </span>
                    <span className={styles.agentTokenFrame}>
                      <img
                        src={agent.archetype.portrait}
                        alt=""
                        width={46}
                        height={46}
                        className={styles.agentTokenImg}
                      />
                    </span>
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
          </div>
        ) : null}

        {scene === 'creative-studio' ? (
          <div className={styles.hotspotLayer} role="group" aria-label="Creative and Social Studio workstations">
            {CREATIVE_STUDIO_WORKSTATIONS.map((ws) => {
              const seat = creativeSeatedByDesk.get(ws.id);
              if (seat) {
                const selected = selection?.kind === 'creative-seat' && selection.seatId === seat.id;
                return (
                  <button
                    key={ws.id}
                    type="button"
                    className={styles.agentToken}
                    data-tone="working"
                    data-selected={selected || undefined}
                    data-testid={`creative-seat-${seat.id}`}
                    data-workstation={ws.id}
                    style={
                      {
                        left: `${ws.x}%`,
                        top: `${ws.y}%`,
                        '--hero-accent': seat.accent,
                      } as CSSProperties
                    }
                    onClick={() => onSelectCreativeSeat(seat.id)}
                    aria-pressed={selected}
                    aria-label={`${seat.name} (${seat.role}) at ${ws.label} (${seat.status})`}
                  >
                    <span className={styles.speechBubble} data-tone="working">
                      <span className={styles.speechDot} data-tone="working" aria-hidden="true" />
                      <span className={styles.speechText}>{seat.status}</span>
                      <span className={styles.speechHarness}>
                        {seat.persistent ? 'Persistent' : 'Ephemeral'} · {seat.runner}
                      </span>
                    </span>
                    <span className={styles.agentTokenFrame}>
                      <img src={seat.portrait} alt="" width={46} height={46} className={styles.agentTokenImg} />
                    </span>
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

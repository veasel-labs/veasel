import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type RefObject,
} from 'react';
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
  commandNpcWalkTo,
  computeGroundShadowScale,
  createWorldPhysicsState,
  physicsToVisualState,
  stepWorldPhysics,
  syncWorldPhysicsActors,
  triggerNpcHop,
  type NpcPhysicsState,
  type PhysicsActorInput,
  type WorldPhysicsState,
} from './worldPhysicsEngine';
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

function renderPhysicsCanvas(canvas: HTMLCanvasElement | null, world: WorldPhysicsState) {
  if (!canvas) return;
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext('2d');
  } catch {
    ctx = null;
  }
  if (!ctx) return;

  const width = canvas.clientWidth || 960;
  const height = canvas.clientHeight || 540;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const targetW = Math.max(1, Math.floor(width * dpr));
  const targetH = Math.max(1, Math.floor(height * dpr));
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  // 1. Glowing isometric ground click ripples
  for (const ripple of world.ripples) {
    const t = Math.min(1, ripple.age / ripple.maxAge);
    const alpha = Math.max(0, 1 - t);
    const cx = (ripple.x / 100) * width;
    const cy = (ripple.y / 100) * height;
    const rx = 8 + t * 28;
    const ry = rx * 0.46;

    ctx.save();
    ctx.strokeStyle = ripple.color;
    ctx.globalAlpha = alpha * 0.85;
    ctx.lineWidth = Math.max(1, 2.4 * (1 - t * 0.5));
    ctx.shadowColor = ripple.color;
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Inner accent ring
    if (t < 0.65) {
      ctx.globalAlpha = (1 - t / 0.65) * 0.55;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx * 0.52, ry * 0.52, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 2. Gravity-driven physics particles
  for (const p of world.particles) {
    const progress = p.life / p.maxLife;
    const fade = progress < 0.15 ? progress / 0.15 : Math.max(0, 1 - (progress - 0.15) / 0.85);
    const px = (p.x / 100) * width;
    const py = (p.y / 100) * height - p.z * 0.9;

    ctx.save();
    ctx.globalAlpha = fade * (p.kind === 'dust' ? 0.55 : 0.9);

    if (p.kind === 'music-note') {
      ctx.fillStyle = p.color;
      ctx.shadowColor = p.color;
      ctx.shadowBlur = 6;
      ctx.font = `bold ${Math.round(p.size * 3.4)}px sans-serif`;
      ctx.fillText('♪', px, py);
    } else if (p.kind === 'creative-sparkle' || p.kind === 'star-mote') {
      ctx.fillStyle = p.color;
      ctx.shadowColor = p.color;
      ctx.shadowBlur = 7;
      const r = p.size;
      ctx.beginPath();
      ctx.moveTo(px, py - r * 1.4);
      ctx.lineTo(px + r * 0.5, py - r * 0.5);
      ctx.lineTo(px + r * 1.4, py);
      ctx.lineTo(px + r * 0.5, py + r * 0.5);
      ctx.lineTo(px, py + r * 1.4);
      ctx.lineTo(px - r * 0.5, py + r * 0.5);
      ctx.lineTo(px - r * 1.4, py);
      ctx.lineTo(px - r * 0.5, py - r * 0.5);
      ctx.closePath();
      ctx.fill();
    } else if (p.kind === 'code-mote') {
      ctx.fillStyle = p.color;
      ctx.shadowColor = p.color;
      ctx.shadowBlur = 5;
      ctx.fillRect(px - p.size * 0.6, py - p.size * 0.6, p.size * 1.2, p.size * 1.2);
    } else {
      ctx.fillStyle = p.color;
      if (p.kind === 'forge-spark') {
        ctx.shadowColor = '#f97316';
        ctx.shadowBlur = 7;
      }
      ctx.beginPath();
      ctx.arc(px, py, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

function useWorldPhysics(
  scene: DioramaSceneId,
  actors: readonly PhysicsActorInput[],
  canvasRef: RefObject<HTMLCanvasElement | null>,
) {
  const actorKey = actors.map((a) => `${a.id}:${a.scene}:${a.homeWaypointId ?? ''}:${a.baseState}`).join('|');
  const [reducedMotion, setReducedMotion] = useState<boolean>(() => isReducedMotionActive());

  const worldRef = useRef<WorldPhysicsState>(createWorldPhysicsState(scene, actors));
  const [npcsById, setNpcsById] = useState<Record<string, NpcPhysicsState>>(() => worldRef.current.npcs);

  useEffect(() => {
    const sync = () => setReducedMotion(isReducedMotionActive());
    sync();

    const mql = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    mql?.addEventListener?.('change', sync);

    const observer = typeof MutationObserver === 'function' ? new MutationObserver(sync) : null;
    if (observer && document.documentElement) {
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-motion'] });
    }
    if (observer && document.body) {
      observer.observe(document.body, { attributes: true, attributeFilter: ['data-motion'] });
    }

    return () => {
      mql?.removeEventListener?.('change', sync);
      observer?.disconnect();
    };
  }, []);

  useEffect(() => {
    worldRef.current = syncWorldPhysicsActors(worldRef.current, scene, actors);
    setNpcsById(worldRef.current.npcs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, actorKey]);

  useEffect(() => {
    if (reducedMotion || actors.length === 0) return;

    let rafId = 0;
    let lastTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let lastFlush = lastTime;

    const tick = (now: number) => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        lastTime = now;
        rafId = window.requestAnimationFrame(tick);
        return;
      }
      if (isReducedMotionActive()) {
        return;
      }

      const dtSec = Math.min(0.1, Math.max(0, (now - lastTime) / 1000));
      lastTime = now;

      worldRef.current = stepWorldPhysics(worldRef.current, actors, dtSec, { reducedMotion: false });
      renderPhysicsCanvas(canvasRef.current, worldRef.current);

      if (now - lastFlush >= 33) {
        lastFlush = now;
        setNpcsById(worldRef.current.npcs);
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reducedMotion, scene, actorKey]);

  const triggerHop = useCallback(
    (npcId: string) => {
      if (isReducedMotionActive()) return;
      worldRef.current = triggerNpcHop(worldRef.current, npcId, 'wave');
      setNpcsById(worldRef.current.npcs);
      renderPhysicsCanvas(canvasRef.current, worldRef.current);
    },
    [canvasRef],
  );

  const commandWalkTo = useCallback(
    (xPct: number, yPct: number, preferredNpcId?: string | null) => {
      const rippleColor =
        scene === 'forge'
          ? '#f97316'
          : scene === 'creative-studio'
            ? '#f472b6'
            : scene === 'studio'
              ? '#38bdf8'
              : '#f2c16b';
      const result = commandNpcWalkTo(worldRef.current, xPct, yPct, preferredNpcId, rippleColor);
      worldRef.current = result.world;
      setNpcsById(worldRef.current.npcs);
      if (!isReducedMotionActive()) {
        renderPhysicsCanvas(canvasRef.current, worldRef.current);
      }
      return result.commandedNpcId;
    },
    [canvasRef, scene],
  );

  return { npcsById, reducedMotion, triggerHop, commandWalkTo };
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
  const sceneActors = useMemo<PhysicsActorInput[]>(() => {
    const list: PhysicsActorInput[] = [];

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

  const stageFrameRef = useRef<HTMLDivElement | null>(null);
  const physicsCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const {
    npcsById: motionById,
    reducedMotion,
    triggerHop,
    commandWalkTo,
  } = useWorldPhysics(scene, sceneActors, physicsCanvasRef);

  const selectedNpcActorId = useMemo(() => {
    if (!selection) return null;
    if (selection.kind === 'agent') return `agent:${selection.sessionId}`;
    if (selection.kind === 'creative-seat') return `creative:${selection.seatId}`;
    if (selection.kind === 'standby-npc') return `standby:${selection.personId}`;
    return null;
  }, [selection]);

  const handleFloorPointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('button, a, input, textarea, select, [role="button"]')) {
        return;
      }
      const frame = stageFrameRef.current;
      if (!frame) return;
      const rect = frame.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const xPct = ((event.clientX - rect.left) / rect.width) * 100;
      const yPct = ((event.clientY - rect.top) / rect.height) * 100;
      commandWalkTo(xPct, yPct, selectedNpcActorId);
    },
    [commandWalkTo, selectedNpcActorId],
  );

  const renderStandbyNpc = (npc: StandbyNpcSeat, idx: number) => {
    const actorId = `standby:${npc.id}`;
    const actor = sceneActors.find((a) => a.id === actorId);
    const motion = motionById[actorId];
    const visualState = motion && actor ? physicsToVisualState(motion, actor.baseState) : 'idle';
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
        onClick={(e) => {
          e.stopPropagation();
          triggerHop(actorId);
          onSelectStandbyNpc?.(npc.id, scene);
        }}
        aria-pressed={selected}
        aria-label={`${npc.name} (${npc.role}, Standby · Idle)`}
      >
        {motion?.banterText ? (
          <span className={styles.banterBubble} data-testid={`banter-${npc.id}`}>
            {motion.banterText}
          </span>
        ) : null}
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
          jumpZ={motion?.jumpZ ?? 0}
          shadowScale={computeGroundShadowScale(motion?.jumpZ ?? 0)}
          emote={motion?.emote ?? null}
          standby
          size="map"
        />
        <span className={styles.agentTokenName}>{npc.name}</span>
      </button>
    );
  };

  return (
    <div className={styles.stageViewport} data-scene={scene} data-testid={`diorama-scene-${scene}`}>
      <div
        ref={stageFrameRef}
        className={styles.stageCanvasFrame}
        data-testid="diorama-walkable-floor"
        onPointerDown={handleFloorPointerDown}
      >
        <img
          src={sceneMeta.artUrl}
          alt={sceneMeta.alt}
          className={styles.stageArt}
          draggable={false}
          decoding="async"
        />

        <DioramaParticles scene={scene} />

        {!reducedMotion ? (
          <canvas
            ref={physicsCanvasRef}
            className={styles.physicsCanvas}
            aria-hidden="true"
            data-testid="world-physics-particles"
          />
        ) : null}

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
              const actorId = `agent:${agent.id}`;
              const actor = sceneActors.find((a) => a.id === actorId);
              const motion = motionById[actorId];
              const visualState = motion && actor ? physicsToVisualState(motion, actor.baseState) : 'idle';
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
                  onClick={(e) => {
                    e.stopPropagation();
                    triggerHop(actorId);
                    onSelectAgent(agent.id);
                  }}
                  aria-pressed={selected}
                  aria-label={`${agent.title} in Engineering Village (${phrase})`}
                >
                  {motion?.banterText ? <span className={styles.banterBubble}>{motion.banterText}</span> : null}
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
                    jumpZ={motion?.jumpZ ?? 0}
                    shadowScale={computeGroundShadowScale(motion?.jumpZ ?? 0)}
                    emote={motion?.emote ?? null}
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
                const actorId = `agent:${agent.id}`;
                const actor = sceneActors.find((a) => a.id === actorId);
                const motion = motionById[actorId];
                const visualState = motion && actor ? physicsToVisualState(motion, actor.baseState) : 'idle';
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
                    onClick={(e) => {
                      e.stopPropagation();
                      triggerHop(actorId);
                      onSelectAgent(agent.id);
                    }}
                    aria-pressed={selected}
                    aria-label={`${agent.title} at ${ws.label} (${statusText})`}
                  >
                    {motion?.banterText ? <span className={styles.banterBubble}>{motion.banterText}</span> : null}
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
                      jumpZ={motion?.jumpZ ?? 0}
                      shadowScale={computeGroundShadowScale(motion?.jumpZ ?? 0)}
                      emote={motion?.emote ?? null}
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
                const actorId = `agent:${agent.id}`;
                const actor = sceneActors.find((a) => a.id === actorId);
                const motion = motionById[actorId];
                const visualState = motion && actor ? physicsToVisualState(motion, actor.baseState) : 'idle';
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
                    onClick={(e) => {
                      e.stopPropagation();
                      triggerHop(actorId);
                      onSelectAgent(agent.id);
                    }}
                    aria-pressed={selected}
                    aria-label={`${agent.title} in Guild Studio (${statusText})`}
                  >
                    {motion?.banterText ? <span className={styles.banterBubble}>{motion.banterText}</span> : null}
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
                      jumpZ={motion?.jumpZ ?? 0}
                      shadowScale={computeGroundShadowScale(motion?.jumpZ ?? 0)}
                      emote={motion?.emote ?? null}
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
              const actorId = `agent:${agent.id}`;
              const actor = sceneActors.find((a) => a.id === actorId);
              const motion = motionById[actorId];
              const visualState = motion && actor ? physicsToVisualState(motion, actor.baseState) : 'idle';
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
                  onClick={(e) => {
                    e.stopPropagation();
                    triggerHop(actorId);
                    onSelectAgent(agent.id);
                  }}
                  aria-pressed={selected}
                  aria-label={`${agent.title} in Refinery Forge (${phrase})`}
                >
                  {motion?.banterText ? <span className={styles.banterBubble}>{motion.banterText}</span> : null}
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
                    jumpZ={motion?.jumpZ ?? 0}
                    shadowScale={computeGroundShadowScale(motion?.jumpZ ?? 0)}
                    emote={motion?.emote ?? null}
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
          <div className={styles.hotspotLayer} role="group" aria-label="Creative Atelier workstations">
            {CREATIVE_STUDIO_WORKSTATIONS.map((ws) => {
              const seat = creativeSeatedByDesk.get(ws.id);
              if (seat) {
                const selected = selection?.kind === 'creative-seat' && selection.seatId === seat.id;
                const actorId = `creative:${seat.id}`;
                const actor = sceneActors.find((a) => a.id === actorId);
                const motion = motionById[actorId];
                const visualState = motion && actor ? physicsToVisualState(motion, actor.baseState) : 'working';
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
                    onClick={(e) => {
                      e.stopPropagation();
                      triggerHop(actorId);
                      onSelectCreativeSeat(seat.id);
                    }}
                    aria-pressed={selected}
                    aria-label={`${seat.name} (${seat.role}) at ${ws.label} (${seat.status})`}
                  >
                    {motion?.banterText ? <span className={styles.banterBubble}>{motion.banterText}</span> : null}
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
                      jumpZ={motion?.jumpZ ?? 0}
                      shadowScale={computeGroundShadowScale(motion?.jumpZ ?? 0)}
                      emote={motion?.emote ?? null}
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

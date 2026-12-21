import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type RefObject,
  type WheelEvent,
} from 'react';
import { Link } from 'react-router';
import { readSurfaceTokens } from '../../design/surfaceTheme';
import { useAppearance } from '../../design/theme';
import {
  CREATIVE_STUDIO_WORKSTATIONS,
  FORGE_STATIONS,
  getDioramaScene,
  OPEN_WORLD_DISTRICTS,
  resolveForgeStationId,
  STUDIO_WORKSTATIONS,
  VILLAGE_HOTSPOTS,
  type CreativeWorkstation,
  type DioramaSceneId,
  type ForgeStation,
  type HeroArchetypeId,
  type OpenWorldDistrict,
  type VillageHotspot,
} from './dioramaConfig';
import { DioramaParticles, isReducedMotionActive } from './DioramaParticles';
import {
  appearanceFromArchetype,
  statusLabelForAgent,
  toneForAgentStatus,
  type CozyAmbienceMode,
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

function openWorldHomeForAgent(agent: LiveAgentSeat): OpenWorldDistrict['id'] | 'compass-plaza' {
  if (Array.isArray(agent.approvals) && agent.approvals.length > 0) return 'citadel-observatory';
  if (agent.worktree) return 'refinery-forge';
  if (agent.archetype.id === 'architect') return 'citadel-observatory';
  if (agent.archetype.id === 'security') return 'refinery-forge';
  if (agent.archetype.id === 'reviewer') return 'compass-plaza';
  return 'guild-town-square';
}

function openWorldHomeForStandby(npc: StandbyNpcSeat, index: number): string {
  const role = npc.role.toLowerCase();
  if (/creative|director|social|media|brand/.test(role)) return 'creative-atelier';
  if (/forge|ci|sec|ops|release/.test(role)) return 'refinery-forge';
  if (/arch|plan/.test(role)) return 'citadel-observatory';
  const order = [
    'compass-plaza',
    'guild-town-square',
    'citadel-observatory',
    'refinery-forge',
    'creative-atelier',
  ] as const;
  return order[index % order.length]!;
}

const CAMERA_MIN_SCALE = 1.0;
const CAMERA_MAX_SCALE = 2.2;
const CAMERA_ZOOM_STEP = 0.25;

function clampCameraPan(scale: number, panX: number, panY: number): { panX: number; panY: number } {
  if (scale <= 1.001) return { panX: 0, panY: 0 };
  const maxPan = 50 * (1 - 1 / scale);
  return {
    panX: Math.min(maxPan, Math.max(-maxPan, panX)),
    panY: Math.min(maxPan, Math.max(-maxPan, panY)),
  };
}

const AMBIENCE_OPTIONS: readonly { id: CozyAmbienceMode; label: string }[] = [
  { id: 'twilight', label: 'Twilight' },
  { id: 'golden-hour', label: 'Golden Hour' },
  { id: 'midnight', label: 'Midnight' },
];

function villageHomeForAgent(agent: LiveAgentSeat): VillageHotspot['id'] | 'village-square' {
  if (Array.isArray(agent.approvals) && agent.approvals.length > 0) return 'observatory';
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
    return Array.isArray(agent.approvals) && agent.approvals.length > 0 ? 'Approval needed' : statusText;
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

  const snapshotTeamwork = Array.isArray(snapshot.teamwork) ? snapshot.teamwork : [];
  const snapshotApprovals = Array.isArray(snapshot.approvals) ? snapshot.approvals : [];
  const snapshotGoals = Array.isArray(snapshot.goals) ? snapshot.goals : [];
  const mergeQueue = snapshotTeamwork.flatMap((entry) => (Array.isArray(entry.mergeQueue) ? entry.mergeQueue : []));
  const ciRuns = snapshotTeamwork.flatMap((entry) => (Array.isArray(entry.ciRemediations) ? entry.ciRemediations : []));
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
      if (snapshotApprovals.length > 0) return { text: `${snapshotApprovals.length} approvals`, tone: 'urgent' };
      if (snapshotGoals.length > 0) return { text: `${snapshotGoals.length} goals`, tone: 'working' };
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
      if (
        agent.teamwork &&
        ((Array.isArray(agent.teamwork.mergeQueue) && agent.teamwork.mergeQueue.length > 0) ||
          (Array.isArray(agent.teamwork.ciRemediations) && agent.teamwork.ciRemediations.length > 0))
      ) {
        return true;
      }
      return /forge|ci|merge|build|worktree|patch|release|pr/i.test(`${agent.title} ${agent.projectName}`);
    });
  }, [agents]);

  const sceneStandbyNpcs = useMemo(() => standbyNpcs.filter((npc) => npc.scenes.includes(scene)), [standbyNpcs, scene]);

  // Build deterministic actor descriptors for the currently active room
  const sceneActors = useMemo<PhysicsActorInput[]>(() => {
    const list: PhysicsActorInput[] = [];

    if (scene === 'open-world') {
      agents.forEach((agent, idx) => {
        const tone = toneForAgentStatus(agent.status, agent.attention.state);
        list.push({
          id: `agent:${agent.id}`,
          scene: 'open-world',
          homeWaypointId: openWorldHomeForAgent(agent),
          baseState: tone === 'urgent' ? 'attention' : tone === 'working' || tone === 'review' ? 'working' : 'idle',
          slotIndex: idx,
        });
      });
      creativeSeats.forEach((seat, idx) => {
        list.push({
          id: `creative:${seat.id}`,
          scene: 'open-world',
          homeWaypointId: 'creative-atelier',
          baseState: 'working',
          slotIndex: idx + 1,
        });
      });
    } else if (scene === 'village') {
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
        scene === 'open-world'
          ? openWorldHomeForStandby(npc, idx)
          : scene === 'village'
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
  }, [scene, agents, creativeSeats, seatedBySlot, slotByAgentId, forgeAgents, creativeSeatedByDesk, sceneStandbyNpcs]);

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

  // --- Cozy MMO Camera, Follow-Agent & Ambience State ---
  const [camera, setCamera] = useState<{ scale: number; panX: number; panY: number }>({
    scale: 1,
    panX: 0,
    panY: 0,
  });
  const [followAgent, setFollowAgent] = useState(false);
  const [ambience, setAmbience] = useState<CozyAmbienceMode>('twilight');
  const [isPanning, setIsPanning] = useState(false);
  const dragRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startPanX: number;
    startPanY: number;
    moved: boolean;
  } | null>(null);

  // Reset camera & follow mode when switching scenes
  useEffect(() => {
    setCamera({ scale: 1, panX: 0, panY: 0 });
    setFollowAgent(false);
    setIsPanning(false);
    dragRef.current = null;
  }, [scene]);

  // Turn off follow mode when selection clears
  useEffect(() => {
    if (!selectedNpcActorId) {
      setFollowAgent(false);
    }
  }, [selectedNpcActorId]);

  // Follow-Agent smooth camera centering
  const followedMotion = selectedNpcActorId ? motionById[selectedNpcActorId] : undefined;
  useEffect(() => {
    if (!followAgent || !followedMotion) return;
    setCamera((prev) => {
      const targetScale = prev.scale < 1.35 ? 1.5 : prev.scale;
      const clamped = clampCameraPan(targetScale, 50 - followedMotion.x, 50 - followedMotion.y);
      if (
        Math.abs(prev.scale - targetScale) < 0.005 &&
        Math.abs(prev.panX - clamped.panX) < 0.05 &&
        Math.abs(prev.panY - clamped.panY) < 0.05
      ) {
        return prev;
      }
      return { scale: targetScale, panX: clamped.panX, panY: clamped.panY };
    });
  }, [followAgent, followedMotion]);

  const setZoomScale = useCallback((nextRaw: number) => {
    setCamera((prev) => {
      const nextScale = Math.round(Math.min(CAMERA_MAX_SCALE, Math.max(CAMERA_MIN_SCALE, nextRaw)) * 100) / 100;
      const clamped = clampCameraPan(nextScale, prev.panX, prev.panY);
      return { scale: nextScale, panX: clamped.panX, panY: clamped.panY };
    });
  }, []);

  const resetCamera = useCallback(() => {
    setFollowAgent(false);
    setCamera({ scale: 1, panX: 0, panY: 0 });
  }, []);

  const panToWorldPoint = useCallback((xPct: number, yPct: number) => {
    setFollowAgent(false);
    setCamera((prev) => {
      const targetScale = prev.scale <= 1.01 ? 1.45 : prev.scale;
      const clamped = clampCameraPan(targetScale, 50 - xPct, 50 - yPct);
      return { scale: targetScale, panX: clamped.panX, panY: clamped.panY };
    });
  }, []);

  const handleStageWheel = useCallback((event: WheelEvent<HTMLDivElement>) => {
    const delta = event.deltaY < 0 ? 0.14 : -0.14;
    setCamera((prev) => {
      const nextScale =
        Math.round(Math.min(CAMERA_MAX_SCALE, Math.max(CAMERA_MIN_SCALE, prev.scale + delta)) * 100) / 100;
      const clamped = clampCameraPan(nextScale, prev.panX, prev.panY);
      return { scale: nextScale, panX: clamped.panX, panY: clamped.panY };
    });
  }, []);

  const screenToWorldPct = useCallback(
    (clientX: number, clientY: number): { xPct: number; yPct: number } | null => {
      const frame = stageFrameRef.current;
      if (!frame) return null;
      const rect = frame.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const rawX = ((clientX - rect.left) / rect.width) * 100;
      const rawY = ((clientY - rect.top) / rect.height) * 100;
      const xPct = 50 + (rawX - 50) / camera.scale - camera.panX;
      const yPct = 50 + (rawY - 50) / camera.scale - camera.panY;
      return { xPct, yPct };
    },
    [camera.panX, camera.panY, camera.scale],
  );

  const handleFloorPointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('button, a, input, textarea, select, [role="button"], [data-mmo-hud="true"]')) {
        return;
      }
      if (camera.scale <= 1.01) {
        const pt = screenToWorldPct(event.clientX, event.clientY);
        if (pt) commandWalkTo(pt.xPct, pt.yPct, selectedNpcActorId);
        return;
      }
      dragRef.current = {
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startPanX: camera.panX,
        startPanY: camera.panY,
        moved: false,
      };
    },
    [camera.panX, camera.panY, camera.scale, commandWalkTo, screenToWorldPct, selectedNpcActorId],
  );

  const handleFloorPointerMove = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const dx = event.clientX - drag.startClientX;
      const dy = event.clientY - drag.startClientY;
      if (!drag.moved && Math.hypot(dx, dy) < 5) return;
      drag.moved = true;
      setIsPanning(true);
      setFollowAgent(false);
      const frame = stageFrameRef.current;
      if (!frame) return;
      const rect = frame.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const nextPanX = drag.startPanX + (dx / rect.width) * (100 / camera.scale);
      const nextPanY = drag.startPanY + (dy / rect.height) * (100 / camera.scale);
      const clamped = clampCameraPan(camera.scale, nextPanX, nextPanY);
      setCamera((prev) => ({ ...prev, panX: clamped.panX, panY: clamped.panY }));
    },
    [camera.scale],
  );

  const handleFloorPointerUp = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      dragRef.current = null;
      setIsPanning(false);
      if (!drag.moved) {
        const pt = screenToWorldPct(event.clientX, event.clientY);
        if (pt) commandWalkTo(pt.xPct, pt.yPct, selectedNpcActorId);
      }
    },
    [commandWalkTo, screenToWorldPct, selectedNpcActorId],
  );

  const districtBadge = (id: OpenWorldDistrict['id']): { text: string; tone: 'urgent' | 'working' | 'idle' } => {
    if (id === 'citadel-observatory') return buildingBadge('observatory');
    if (id === 'guild-town-square') return buildingBadge('guild-hall');
    if (id === 'refinery-forge') return buildingBadge('forge');
    return buildingBadge('creative-studio');
  };

  // Live minimap dots for every active & standby NPC in the current scene
  const { resolvedTheme } = useAppearance();
  const surfaceTokens = useMemo(() => {
    void resolvedTheme;
    return readSurfaceTokens();
  }, [resolvedTheme]);
  const minimapDots = useMemo(() => {
    const dots: Array<{ id: string; label: string; x: number; y: number; color: string; selected: boolean }> = [];
    for (const actor of sceneActors) {
      const m = motionById[actor.id];
      if (!m) continue;
      let color = surfaceTokens.accentAmber;
      let label = actor.id;
      if (actor.id.startsWith('agent:')) {
        const aid = actor.id.slice('agent:'.length);
        const agent = agents.find((a) => a.id === aid);
        label = agent?.title ?? aid;
        const tone = agent ? toneForAgentStatus(agent.status, agent.attention.state) : 'idle';
        color =
          tone === 'urgent'
            ? surfaceTokens.accentAmber
            : tone === 'working'
              ? surfaceTokens.statusOk
              : (agent?.archetype.accent ?? surfaceTokens.accentCyan);
      } else if (actor.id.startsWith('creative:')) {
        const cid = actor.id.slice('creative:'.length);
        const seat = creativeSeats.find((s) => s.id === cid);
        label = seat?.name ?? cid;
        color = seat?.accent ?? '#f472b6';
      } else if (actor.id.startsWith('standby:')) {
        const pid = actor.id.slice('standby:'.length);
        const npc = sceneStandbyNpcs.find((n) => n.id === pid);
        label = npc?.name ?? pid;
        color = npc?.appearance.accent ?? surfaceTokens.textMuted;
      }
      dots.push({
        id: actor.id,
        label,
        x: m.x,
        y: m.y,
        color,
        selected: selectedNpcActorId === actor.id,
      });
    }
    return dots;
  }, [sceneActors, motionById, agents, creativeSeats, sceneStandbyNpcs, selectedNpcActorId, surfaceTokens]);

  const showMinimap = scene === 'open-world' || camera.scale > 1.01;
  const minimapViewportRect = useMemo(() => {
    const widthPct = 100 / camera.scale;
    const heightPct = 100 / camera.scale;
    const centerX = 50 - camera.panX;
    const centerY = 50 - camera.panY;
    return {
      left: `${Math.max(0, Math.min(100 - widthPct, centerX - widthPct / 2))}%`,
      top: `${Math.max(0, Math.min(100 - heightPct, centerY - heightPct / 2))}%`,
      width: `${widthPct}%`,
      height: `${heightPct}%`,
    };
  }, [camera.panX, camera.panY, camera.scale]);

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
        data-ambience={ambience}
        data-zoomed={camera.scale > 1.01 ? 'true' : undefined}
        data-panning={isPanning ? 'true' : undefined}
        onPointerDown={handleFloorPointerDown}
        onPointerMove={handleFloorPointerMove}
        onPointerUp={handleFloorPointerUp}
        onPointerCancel={handleFloorPointerUp}
        onWheel={handleStageWheel}
      >
        <div
          className={styles.stageCameraLayer}
          data-testid="world-camera-layer"
          data-scale={camera.scale.toFixed(2)}
          style={{
            transform: `scale(${camera.scale}) translate3d(${camera.panX}%, ${camera.panY}%, 0)`,
          }}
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

          {/* Subtle warm lantern vignette & ambience lighting overlay */}
          <div className={styles.stageVignette} aria-hidden="true" />
          <div className={styles.stageAmbienceWash} data-ambience={ambience} aria-hidden="true" />

          {scene === 'open-world' ? (
            <div
              className={styles.hotspotLayer}
              role="group"
              aria-label="Floating Island Open World districts and NPCs"
            >
              {OPEN_WORLD_DISTRICTS.map((district) => {
                const badge = districtBadge(district.id);
                const selected = selection?.kind === 'open-world-district' && selection.districtId === district.id;
                return (
                  <button
                    key={district.id}
                    type="button"
                    className={styles.buildingHotspot}
                    data-selected={selected || undefined}
                    data-building={district.id}
                    data-testid={`open-world-district-${district.id}`}
                    style={
                      {
                        left: `${district.x}%`,
                        top: `${district.y}%`,
                        width: `${district.width}%`,
                        height: `${district.height}%`,
                        '--hotspot-accent': district.accent,
                      } as CSSProperties
                    }
                    onClick={() => onEnterScene(district.targetScene)}
                    aria-label={`${district.label} — ${district.subtitle} (${badge.text})`}
                  >
                    <span className={styles.buildingHalo} aria-hidden="true" />
                    <span className={styles.buildingPlate}>
                      <span className={styles.buildingName}>{district.label}</span>
                      <span className={styles.buildingMetaRow}>
                        <span className={styles.buildingBadge} data-tone={badge.tone}>
                          {badge.text}
                        </span>
                        <span className={styles.buildingEnterHint} aria-hidden="true">
                          Enter ↵
                        </span>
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
                    key={`open-world-agent-${agent.id}`}
                    type="button"
                    className={`${styles.agentToken} ${styles.npcCharacterPin}`}
                    data-tone={tone}
                    data-selected={selected || undefined}
                    data-testid={`open-world-agent-${agent.id}`}
                    style={
                      {
                        left: `${motion?.x ?? 50}%`,
                        top: `${motion?.y ?? 49}%`,
                        '--hero-accent': appearance.accent,
                      } as CSSProperties
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      triggerHop(actorId);
                      onSelectAgent(agent.id);
                    }}
                    aria-pressed={selected}
                    aria-label={`${agent.title} in Floating Island Open World (${phrase})`}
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

              {creativeSeats.map((seat) => {
                const selected = selection?.kind === 'creative-seat' && selection.seatId === seat.id;
                const actorId = `creative:${seat.id}`;
                const actor = sceneActors.find((a) => a.id === actorId);
                const motion = motionById[actorId];
                const visualState = motion && actor ? physicsToVisualState(motion, actor.baseState) : 'working';
                const appearance = seat.appearance ?? appearanceFromArchetype('architect', seat.accent);

                return (
                  <button
                    key={`open-world-creative-${seat.id}`}
                    type="button"
                    className={`${styles.agentToken} ${styles.npcCharacterPin}`}
                    data-tone="working"
                    data-selected={selected || undefined}
                    data-testid={`open-world-creative-${seat.id}`}
                    style={
                      {
                        left: `${motion?.x ?? 73}%`,
                        top: `${motion?.y ?? 66}%`,
                        '--hero-accent': appearance.accent,
                      } as CSSProperties
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      triggerHop(actorId);
                      onSelectCreativeSeat(seat.id);
                    }}
                    aria-pressed={selected}
                    aria-label={`${seat.name} (${seat.role}) in Creative Atelier & Garden`}
                  >
                    {motion?.banterText ? <span className={styles.banterBubble}>{motion.banterText}</span> : null}
                    <span className={styles.speechBubble} data-tone="working">
                      <span className={styles.speechDot} data-tone="working" aria-hidden="true" />
                      <span className={styles.speechText}>
                        {seat.status} · {motion?.stationLabel ?? 'Creative Atelier'}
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
                    <span className={styles.agentTokenName}>{seat.name}</span>
                  </button>
                );
              })}

              {sceneStandbyNpcs.map((npc, idx) => renderStandbyNpc(npc, idx))}
            </div>
          ) : null}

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
                  count = Array.isArray(snapshot.worktrees) ? snapshot.worktrees.length : 0;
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

        {/* Cozy MMO Camera & Ambience HUD */}
        <div className={styles.mmoHudBar} data-mmo-hud="true" aria-label="World camera and ambience controls">
          <div
            className={styles.mmoHudGroup}
            role="group"
            aria-label="Cozy ambience lighting"
            data-testid="world-ambience-switcher"
          >
            {AMBIENCE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={styles.mmoHudBtn}
                data-active={ambience === opt.id || undefined}
                aria-pressed={ambience === opt.id}
                onClick={() => setAmbience(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className={styles.mmoHudGroup} role="group" aria-label="Camera zoom and follow">
            <button
              type="button"
              className={styles.mmoHudBtn}
              aria-label="Zoom out"
              data-testid="world-zoom-out"
              disabled={camera.scale <= CAMERA_MIN_SCALE + 0.01}
              onClick={() => setZoomScale(camera.scale - CAMERA_ZOOM_STEP)}
            >
              −
            </button>
            <span className={styles.mmoHudReadout} data-testid="world-zoom-readout">
              {Math.round(camera.scale * 100)}%
            </span>
            <button
              type="button"
              className={styles.mmoHudBtn}
              aria-label="Zoom in"
              data-testid="world-zoom-in"
              disabled={camera.scale >= CAMERA_MAX_SCALE - 0.01}
              onClick={() => setZoomScale(camera.scale + CAMERA_ZOOM_STEP)}
            >
              +
            </button>
            <button
              type="button"
              className={styles.mmoHudBtn}
              aria-label="Reset camera"
              data-testid="world-zoom-reset"
              disabled={camera.scale <= 1.01 && Math.abs(camera.panX) < 0.1 && Math.abs(camera.panY) < 0.1}
              onClick={resetCamera}
            >
              Reset
            </button>
            <button
              type="button"
              className={styles.mmoHudBtn}
              data-active={followAgent || undefined}
              data-testid="world-follow-toggle"
              aria-pressed={followAgent}
              disabled={!selectedNpcActorId}
              title={selectedNpcActorId ? 'Follow selected NPC with camera' : 'Select an NPC to enable Follow Camera'}
              onClick={() => setFollowAgent((prev) => !prev)}
            >
              {followAgent ? 'Following' : 'Follow'}
            </button>
          </div>
        </div>

        {/* Interactive Minimap HUD */}
        {showMinimap ? (
          <div className={styles.mmoMinimap} data-mmo-hud="true" data-testid="world-minimap">
            <div className={styles.mmoMinimapHeader}>
              <span>{sceneMeta.shortLabel} Map</span>
              <span>{minimapDots.length} NPCs</span>
            </div>
            <button
              type="button"
              className={styles.mmoMinimapCanvas}
              data-testid="world-minimap-canvas"
              aria-label={`Interactive ${sceneMeta.shortLabel} minimap — click to pan camera`}
              onClick={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                if (rect.width > 0 && rect.height > 0) {
                  const xPct = ((event.clientX - rect.left) / rect.width) * 100;
                  const yPct = ((event.clientY - rect.top) / rect.height) * 100;
                  panToWorldPoint(xPct, yPct);
                } else {
                  panToWorldPoint(50, 50);
                }
              }}
            >
              <img src={sceneMeta.artUrl} alt="" className={styles.mmoMinimapImg} draggable={false} />
              <span className={styles.mmoMinimapViewport} style={minimapViewportRect} aria-hidden="true" />
              {minimapDots.map((dot) => (
                <span
                  key={dot.id}
                  className={styles.mmoMinimapDot}
                  data-selected={dot.selected || undefined}
                  data-testid={`minimap-dot-${dot.id}`}
                  title={dot.label}
                  style={{
                    left: `${dot.x}%`,
                    top: `${dot.y}%`,
                    backgroundColor: dot.color,
                  }}
                />
              ))}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

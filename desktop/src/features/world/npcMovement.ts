import type { DioramaSceneId } from './dioramaConfig';

export interface RoomBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

export interface RoomWaypoint {
  readonly id: string;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly stationId?: string;
  readonly adjacent: readonly string[];
}

export type NpcMotionPhase = 'working' | 'walk' | 'idle';
export type NpcBaseState = 'working' | 'idle' | 'attention';
export type NpcVisualState = 'idle' | 'walk' | 'working' | 'attention';
export type NpcFacing = 'left' | 'right';

export interface NpcActorDescriptor {
  readonly id: string;
  readonly scene: DioramaSceneId;
  readonly homeWaypointId?: string;
  readonly baseState: NpcBaseState;
  readonly slotIndex?: number;
}

export interface NpcMotionState {
  readonly id: string;
  readonly scene: DioramaSceneId;
  readonly x: number;
  readonly y: number;
  readonly startX: number;
  readonly startY: number;
  readonly targetX: number;
  readonly targetY: number;
  readonly currentWaypointId: string;
  readonly targetWaypointId: string;
  readonly stationLabel: string;
  readonly phase: NpcMotionPhase;
  readonly facing: NpcFacing;
  readonly phaseElapsedMs: number;
  readonly phaseDurationMs: number;
  readonly stepIndex: number;
}

export const ROOM_BOUNDS: Record<DioramaSceneId, RoomBounds> = {
  'open-world': { minX: 14, maxX: 86, minY: 20, maxY: 82 },
  village: { minX: 16, maxX: 84, minY: 34, maxY: 82 },
  studio: { minX: 24, maxX: 76, minY: 40, maxY: 78 },
  forge: { minX: 28, maxX: 72, minY: 37, maxY: 68 },
  'creative-studio': { minX: 26, maxX: 72, minY: 30, maxY: 78 },
};

export const ROOM_WAYPOINTS: Record<DioramaSceneId, readonly RoomWaypoint[]> = {
  'open-world': [
    {
      id: 'compass-plaza',
      label: 'Compass Mosaic Plaza',
      x: 50,
      y: 49,
      adjacent: [
        'citadel-observatory',
        'guild-town-square',
        'refinery-forge',
        'creative-atelier',
        'north-bridge',
        'west-promenade',
        'east-promenade',
        'south-garden',
      ],
    },
    {
      id: 'citadel-observatory',
      label: 'Citadel Keep & Observatory',
      x: 29,
      y: 26,
      stationId: 'citadel-observatory',
      adjacent: ['compass-plaza', 'north-bridge', 'west-promenade'],
    },
    {
      id: 'guild-town-square',
      label: 'Guild Town Square',
      x: 68,
      y: 31,
      stationId: 'guild-town-square',
      adjacent: ['compass-plaza', 'north-bridge', 'east-promenade'],
    },
    {
      id: 'refinery-forge',
      label: 'Refinery Forge & Waterwheel',
      x: 27,
      y: 67,
      stationId: 'refinery-forge',
      adjacent: ['compass-plaza', 'west-promenade', 'south-garden'],
    },
    {
      id: 'creative-atelier',
      label: 'Creative Atelier & Garden',
      x: 73,
      y: 66,
      stationId: 'creative-atelier',
      adjacent: ['compass-plaza', 'east-promenade', 'south-garden'],
    },
    {
      id: 'north-bridge',
      label: 'Northern Skybridge',
      x: 49,
      y: 28,
      adjacent: ['compass-plaza', 'citadel-observatory', 'guild-town-square'],
    },
    {
      id: 'west-promenade',
      label: 'West Terrace',
      x: 22,
      y: 47,
      adjacent: ['compass-plaza', 'citadel-observatory', 'refinery-forge'],
    },
    {
      id: 'east-promenade',
      label: 'East Promenade',
      x: 78,
      y: 48,
      adjacent: ['compass-plaza', 'guild-town-square', 'creative-atelier'],
    },
    {
      id: 'south-garden',
      label: 'Lantern South Garden',
      x: 50,
      y: 73,
      adjacent: ['compass-plaza', 'refinery-forge', 'creative-atelier'],
    },
  ],
  village: [
    {
      id: 'observatory',
      label: 'Observatory Courtyard',
      x: 45,
      y: 42,
      stationId: 'observatory',
      adjacent: ['village-square', 'creative-studio', 'guild-hall'],
    },
    {
      id: 'creative-studio',
      label: 'Creative & Social Gate',
      x: 24,
      y: 46,
      stationId: 'creative-studio',
      adjacent: ['observatory', 'forge'],
    },
    {
      id: 'forge',
      label: 'Forge Forecourt',
      x: 32,
      y: 58,
      stationId: 'forge',
      adjacent: ['creative-studio', 'village-square'],
    },
    {
      id: 'village-square',
      label: 'Lantern Crossroads',
      x: 52,
      y: 56,
      adjacent: ['observatory', 'forge', 'guild-hall', 'library'],
    },
    {
      id: 'guild-hall',
      label: 'Guild Studio Steps',
      x: 66,
      y: 50,
      stationId: 'guild-hall',
      adjacent: ['observatory', 'village-square', 'library'],
    },
    {
      id: 'library',
      label: 'Arcane Library Walk',
      x: 76,
      y: 69,
      stationId: 'library',
      adjacent: ['village-square', 'guild-hall'],
    },
  ],
  studio: [
    {
      id: 'architecture-table',
      label: 'Architecture Table',
      x: 47,
      y: 41,
      stationId: 'architecture-table',
      adjacent: ['hearth-dais', 'alchemy-bench', 'studio-aisle'],
    },
    {
      id: 'alchemy-bench',
      label: 'Alchemy & Testing Bench',
      x: 28,
      y: 55,
      stationId: 'alchemy-bench',
      adjacent: ['architecture-table', 'code-desk'],
    },
    {
      id: 'code-desk',
      label: 'Code Desk',
      x: 42,
      y: 73,
      stationId: 'code-desk',
      adjacent: ['alchemy-bench', 'studio-aisle', 'tinker-bench'],
    },
    {
      id: 'tinker-bench',
      label: 'Tinker & Security Bench',
      x: 58,
      y: 76,
      stationId: 'tinker-bench',
      adjacent: ['code-desk', 'studio-aisle', 'supply-stall'],
    },
    {
      id: 'hearth-dais',
      label: 'Hearthside Briefing',
      x: 56,
      y: 47,
      stationId: 'hearth-dais',
      adjacent: ['architecture-table', 'studio-aisle', 'supply-stall'],
    },
    {
      id: 'supply-stall',
      label: 'Provision Stall',
      x: 74,
      y: 53,
      stationId: 'supply-stall',
      adjacent: ['hearth-dais', 'tinker-bench'],
    },
    {
      id: 'studio-aisle',
      label: 'Guild Hall Aisle',
      x: 48,
      y: 58,
      adjacent: ['architecture-table', 'code-desk', 'tinker-bench', 'hearth-dais'],
    },
    {
      id: 'west-alcove',
      label: 'West Alcove',
      x: 30,
      y: 68,
      adjacent: ['alchemy-bench', 'code-desk', 'studio-aisle'],
    },
    {
      id: 'east-alcove',
      label: 'East Alcove',
      x: 70,
      y: 66,
      adjacent: ['supply-stall', 'tinker-bench', 'hearth-dais'],
    },
  ],
  forge: [
    {
      id: 'furnace',
      label: 'CI & Build Furnace',
      x: 43,
      y: 37,
      stationId: 'furnace',
      adjacent: ['smithing-bench', 'anvil'],
    },
    {
      id: 'smithing-bench',
      label: 'Patch & Worktree Bench',
      x: 32,
      y: 50,
      stationId: 'smithing-bench',
      adjacent: ['furnace', 'anvil'],
    },
    {
      id: 'anvil',
      label: 'Merge Anvil',
      x: 50,
      y: 56,
      stationId: 'anvil',
      adjacent: ['furnace', 'smithing-bench', 'quench-trough'],
    },
    {
      id: 'quench-trough',
      label: 'Release Quench',
      x: 69,
      y: 63,
      stationId: 'quench-trough',
      adjacent: ['anvil'],
    },
  ],
  'creative-studio': [
    {
      id: 'edit-suite',
      label: 'Video & Color Bay',
      x: 36,
      y: 34,
      stationId: 'edit-suite',
      adjacent: ['motion-sound-booth', 'creative-aisle', 'director-desk'],
    },
    {
      id: 'motion-sound-booth',
      label: 'Sound & Foley Booth',
      x: 61,
      y: 38,
      stationId: 'motion-sound-booth',
      adjacent: ['edit-suite', 'creative-aisle', 'social-dispatch-desk'],
    },
    {
      id: 'director-desk',
      label: 'Design Workbench',
      x: 36,
      y: 67,
      stationId: 'director-desk',
      adjacent: ['edit-suite', 'creative-aisle', 'social-dispatch-desk'],
    },
    {
      id: 'social-dispatch-desk',
      label: 'Social Broadcast Deck',
      x: 61,
      y: 73,
      stationId: 'social-dispatch-desk',
      adjacent: ['motion-sound-booth', 'creative-aisle', 'director-desk'],
    },
    {
      id: 'creative-aisle',
      label: 'Atelier Floor',
      x: 49,
      y: 53,
      adjacent: ['edit-suite', 'motion-sound-booth', 'director-desk', 'social-dispatch-desk'],
    },
  ],
};

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h = Math.imul(h ^ input.charCodeAt(i), 16777619);
  }
  return h >>> 0;
}

export function clampToRoomBounds(scene: DioramaSceneId, x: number, y: number): { x: number; y: number } {
  const bounds = ROOM_BOUNDS[scene];
  return {
    x: Math.min(bounds.maxX, Math.max(bounds.minX, x)),
    y: Math.min(bounds.maxY, Math.max(bounds.minY, y)),
  };
}

export function findWaypoint(scene: DioramaSceneId, waypointId?: string): RoomWaypoint {
  const list = ROOM_WAYPOINTS[scene];
  if (waypointId) {
    const match = list.find((wp) => wp.id === waypointId || wp.stationId === waypointId);
    if (match) return match;
  }
  return list[0]!;
}

function slotOffset(id: string, slotIndex = 0): { dx: number; dy: number } {
  if (slotIndex === 0) return { dx: 0, dy: 0 };
  const h = hashString(`${id}:${slotIndex}`);
  const angle = ((h % 360) * Math.PI) / 180;
  const radiusX = 2.4 + (slotIndex % 3) * 1.1;
  const radiusY = 1.8 + (slotIndex % 2) * 1.1;
  return {
    dx: Math.cos(angle) * radiusX,
    dy: Math.sin(angle) * radiusY,
  };
}

function dwellDurationMs(id: string, baseState: NpcBaseState, stepIndex: number): number {
  const h = hashString(`${id}:${stepIndex}`);
  if (baseState === 'working') {
    // 10s - 18s station work window per spec
    return 10_000 + (h % 8_001);
  }
  // Standby idle pause: 7s - 12s before gentle stroll
  return 7_000 + (h % 5_001);
}

function idlePauseDurationMs(id: string, stepIndex: number): number {
  const h = hashString(`pause:${id}:${stepIndex}`);
  return 2_200 + (h % 2_300);
}

function walkDurationMs(x1: number, y1: number, x2: number, y2: number): number {
  const dist = Math.hypot(x2 - x1, y2 - y1);
  return Math.max(1_800, Math.min(6_500, Math.round(dist * 135)));
}

function pickNextWaypoint(scene: DioramaSceneId, current: RoomWaypoint, id: string, stepIndex: number): RoomWaypoint {
  const candidates = current.adjacent
    .map((adjId) => ROOM_WAYPOINTS[scene].find((wp) => wp.id === adjId))
    .filter((wp): wp is RoomWaypoint => wp !== undefined);
  if (candidates.length === 0) return current;
  const h = hashString(`next:${id}:${stepIndex}`);
  return candidates[h % candidates.length]!;
}

export function createInitialNpcMotionState(actor: NpcActorDescriptor): NpcMotionState {
  const wp = findWaypoint(actor.scene, actor.homeWaypointId);
  const offset = slotOffset(actor.id, actor.slotIndex);
  const pos = clampToRoomBounds(actor.scene, wp.x + offset.dx, wp.y + offset.dy);
  const h = hashString(actor.id);
  const phase: NpcMotionPhase = actor.baseState === 'working' ? 'working' : 'idle';
  const duration = dwellDurationMs(actor.id, actor.baseState, 0);
  // Stagger initial phase elapsed so multiple NPCs don't all start walking at the exact same tick
  const initialElapsed = actor.baseState === 'attention' ? 0 : h % Math.max(1, Math.floor(duration * 0.75));
  return {
    id: actor.id,
    scene: actor.scene,
    x: pos.x,
    y: pos.y,
    startX: pos.x,
    startY: pos.y,
    targetX: pos.x,
    targetY: pos.y,
    currentWaypointId: wp.id,
    targetWaypointId: wp.id,
    stationLabel: wp.label,
    phase,
    facing: h % 2 === 0 ? 'right' : 'left',
    phaseElapsedMs: initialElapsed,
    phaseDurationMs: duration,
    stepIndex: 0,
  };
}

export function stepNpcMotionState(state: NpcMotionState, actor: NpcActorDescriptor, deltaMs: number): NpcMotionState {
  if (state.scene !== actor.scene) {
    return createInitialNpcMotionState(actor);
  }
  const dt = Math.max(0, deltaMs);

  // Attention NPCs hold position at their current spot so the user can inspect/approve reliably
  if (actor.baseState === 'attention') {
    const clamped = clampToRoomBounds(actor.scene, state.x, state.y);
    return {
      ...state,
      x: clamped.x,
      y: clamped.y,
      phase: 'idle',
      phaseElapsedMs: 0,
    };
  }

  const elapsed = state.phaseElapsedMs + dt;

  if (state.phase === 'walk') {
    const progress = state.phaseDurationMs > 0 ? Math.min(1, elapsed / state.phaseDurationMs) : 1;
    const rawX = state.startX + (state.targetX - state.startX) * progress;
    const rawY = state.startY + (state.targetY - state.startY) * progress;
    const clamped = clampToRoomBounds(actor.scene, rawX, rawY);

    if (progress < 1) {
      return {
        ...state,
        x: clamped.x,
        y: clamped.y,
        phaseElapsedMs: elapsed,
      };
    }

    const arrived = findWaypoint(actor.scene, state.targetWaypointId);
    const nextStep = state.stepIndex + 1;
    return {
      ...state,
      x: state.targetX,
      y: state.targetY,
      startX: state.targetX,
      startY: state.targetY,
      currentWaypointId: arrived.id,
      stationLabel: arrived.label,
      phase: 'idle',
      phaseElapsedMs: 0,
      phaseDurationMs: idlePauseDurationMs(actor.id, nextStep),
      stepIndex: nextStep,
    };
  }

  if (state.phase === 'idle') {
    if (elapsed < state.phaseDurationMs) {
      return { ...state, phaseElapsedMs: elapsed };
    }
    const nextStep = state.stepIndex + 1;
    if (actor.baseState === 'working') {
      // Transition from brief idle pause into working at the station, or walk to next station
      const shouldWorkHere = hashString(`work:${actor.id}:${nextStep}`) % 3 !== 0;
      if (shouldWorkHere) {
        return {
          ...state,
          phase: 'working',
          phaseElapsedMs: 0,
          phaseDurationMs: dwellDurationMs(actor.id, actor.baseState, nextStep),
          stepIndex: nextStep,
        };
      }
    }
    // Start walking to an adjacent waypoint
    const current = findWaypoint(actor.scene, state.currentWaypointId);
    const nextWp = pickNextWaypoint(actor.scene, current, actor.id, nextStep);
    const offset = slotOffset(actor.id, actor.slotIndex);
    const dest = clampToRoomBounds(actor.scene, nextWp.x + offset.dx, nextWp.y + offset.dy);
    const facing: NpcFacing = dest.x < state.x - 0.3 ? 'left' : dest.x > state.x + 0.3 ? 'right' : state.facing;
    return {
      ...state,
      startX: state.x,
      startY: state.y,
      targetX: dest.x,
      targetY: dest.y,
      targetWaypointId: nextWp.id,
      phase: 'walk',
      facing,
      phaseElapsedMs: 0,
      phaseDurationMs: walkDurationMs(state.x, state.y, dest.x, dest.y),
      stepIndex: nextStep,
    };
  }

  // phase === 'working'
  if (actor.baseState !== 'working') {
    // Dropped from working to idle -> transition cleanly to idle
    return {
      ...state,
      phase: 'idle',
      phaseElapsedMs: 0,
      phaseDurationMs: dwellDurationMs(actor.id, actor.baseState, state.stepIndex + 1),
      stepIndex: state.stepIndex + 1,
    };
  }

  if (elapsed < state.phaseDurationMs) {
    return { ...state, phaseElapsedMs: elapsed };
  }

  const nextStep = state.stepIndex + 1;
  const current = findWaypoint(actor.scene, state.currentWaypointId);
  const nextWp = pickNextWaypoint(actor.scene, current, actor.id, nextStep);
  const offset = slotOffset(actor.id, actor.slotIndex);
  const dest = clampToRoomBounds(actor.scene, nextWp.x + offset.dx, nextWp.y + offset.dy);
  const facing: NpcFacing = dest.x < state.x - 0.3 ? 'left' : dest.x > state.x + 0.3 ? 'right' : state.facing;
  return {
    ...state,
    startX: state.x,
    startY: state.y,
    targetX: dest.x,
    targetY: dest.y,
    targetWaypointId: nextWp.id,
    phase: 'walk',
    facing,
    phaseElapsedMs: 0,
    phaseDurationMs: walkDurationMs(state.x, state.y, dest.x, dest.y),
    stepIndex: nextStep,
  };
}

export function effectiveNpcVisualState(motion: NpcMotionState, baseState: NpcBaseState): NpcVisualState {
  if (baseState === 'attention') return 'attention';
  if (motion.phase === 'walk') return 'walk';
  if (baseState === 'idle') return 'idle';
  return motion.phase;
}

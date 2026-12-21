import type { DioramaSceneId } from './dioramaConfig';
import {
  clampToRoomBounds,
  findWaypoint,
  ROOM_BOUNDS,
  ROOM_WAYPOINTS,
  type NpcBaseState,
  type NpcFacing,
  type NpcVisualState,
  type RoomWaypoint,
} from './npcMovement';

export type PhysicsNpcStateName = 'idle' | 'walking' | 'working' | 'chatting';
export type NpcEmote = 'spark' | 'wave' | 'idea' | 'heart' | 'music' | 'alert' | null;

export interface ObstacleAABB {
  readonly id: string;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

export interface PhysicsActorInput {
  readonly id: string;
  readonly scene: DioramaSceneId;
  readonly homeWaypointId?: string;
  readonly baseState: NpcBaseState;
  readonly slotIndex?: number;
  readonly accent?: string;
}

export interface NpcPhysicsState {
  readonly id: string;
  readonly scene: DioramaSceneId;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly targetX: number;
  readonly targetY: number;
  readonly facing: NpcFacing;
  readonly walkPhase: number;
  readonly jumpZ: number;
  readonly jumpVz: number;
  readonly state: PhysicsNpcStateName;
  readonly stateTimer: number;
  readonly emote: NpcEmote;
  readonly emoteTimer: number;
  readonly banterText: string | null;
  readonly banterTimer: number;
  readonly stationId: string;
  readonly stationLabel: string;
  readonly stepIndex: number;
  readonly playerCommanded: boolean;
  readonly dustCooldown: number;
  readonly workParticleCooldown: number;
}

export type PhysicsParticleKind =
  'dust' | 'forge-spark' | 'music-note' | 'creative-sparkle' | 'code-mote' | 'star-mote';

export interface PhysicsParticle {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly vx: number;
  readonly vy: number;
  readonly vz: number;
  readonly gravity: number;
  readonly bounce: number;
  readonly life: number;
  readonly maxLife: number;
  readonly size: number;
  readonly color: string;
  readonly kind: PhysicsParticleKind;
}

export interface GroundRipple {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly age: number;
  readonly maxAge: number;
  readonly color: string;
}

export interface WorldPhysicsState {
  readonly scene: DioramaSceneId;
  readonly npcs: Record<string, NpcPhysicsState>;
  readonly particles: readonly PhysicsParticle[];
  readonly ripples: readonly GroundRipple[];
  readonly nextParticleId: number;
  readonly nextRippleId: number;
  readonly tickCount: number;
}

export interface StepPhysicsOptions {
  readonly reducedMotion?: boolean;
}

// Physics tuning constants (percentage coordinate space: 0..100)
export const PHYSICS_CONSTANTS = {
  MAX_SPEED: 14.5, // % per second
  ACCEL_RATE: 8.5, // steering responsiveness
  FRICTION: 10.0, // exponential velocity damping when stopping
  ARRIVAL_RADIUS: 1.25,
  SLOW_RADIUS: 6.5,
  SEPARATION_RADIUS: 9.2,
  SEPARATION_STRENGTH: 36.0,
  OBSTACLE_MARGIN: 1.8,
  OBSTACLE_REPULSION: 38.0,
  HOP_VELOCITY: 46.0, // px/sec upward impulse
  GRAVITY: 165.0, // px/sec^2 downward gravity
  BANTER_RADIUS: 12.0,
  BANTER_DURATION: 3.8,
  MAX_PARTICLES: 96,
  MAX_RIPPLES: 8,
  RIPPLE_MAX_AGE: 0.9,
  MAX_DT: 0.1,
} as const;

/**
 * Per-room obstacle AABBs representing solid furniture, walls, water, and equipment
 * footprints in percentage coordinates (0..100). Waypoints sit outside these AABBs.
 */
export const ROOM_OBSTACLES: Record<DioramaSceneId, readonly ObstacleAABB[]> = {
  'open-world': [
    // Citadel Keep inner bastion wall
    { id: 'citadel-bastion', minX: 20, maxX: 25, minY: 20, maxY: 24 },
    // Waterwheel millpond
    { id: 'forge-millpond', minX: 17, maxX: 23, minY: 71, maxY: 77 },
    // Broadcast garden pergola
    { id: 'garden-pergola', minX: 77, maxX: 83, minY: 71, maxY: 76 },
  ],
  village: [
    // Observatory stone plinth
    { id: 'observatory-plinth', minX: 41, maxX: 48, minY: 35, maxY: 39 },
    // Village pond / water feature
    { id: 'village-pond', minX: 57, maxX: 64, minY: 60, maxY: 67 },
    // Forge wall core
    { id: 'forge-wall', minX: 25, maxX: 30, minY: 50, maxY: 55 },
  ],
  studio: [
    // Central hearth / stone column
    { id: 'studio-hearth', minX: 59, maxX: 65, minY: 41, maxY: 48 },
    // Architecture table core
    { id: 'arch-table-core', minX: 41, maxX: 45, minY: 44, maxY: 49 },
  ],
  forge: [
    // Furnace firebox
    { id: 'furnace-core', minX: 40, maxX: 47, minY: 39, maxY: 44 },
    // Heavy anvil block
    { id: 'anvil-block', minX: 48, maxX: 53, minY: 51, maxY: 54 },
  ],
  'creative-studio': [
    // Acoustic booth glass partition
    { id: 'vocal-booth-wall', minX: 54, maxX: 58, minY: 36, maxY: 43 },
    // Central studio camera dolly & lighting rig
    { id: 'camera-dolly', minX: 45, maxX: 51, minY: 46, maxY: 50 },
    // Design drafting table core
    { id: 'design-table-core', minX: 31, maxX: 35, minY: 58, maxY: 63 },
  ],
};

const ROOM_BANTER_LINES: Record<DioramaSceneId, readonly string[]> = {
  'open-world': [
    'Meet me at Compass Mosaic Plaza!',
    'Waterwheel sparks look bright over the Forge.',
    'Clear skies above Citadel Observatory.',
    'Fresh storyboard up at Creative Atelier!',
  ],
  village: [
    'Lanterns look steady tonight.',
    'Heading to the Guild Studio?',
    'Observatory telemetry is green.',
    'Refinery queue is moving fast.',
  ],
  studio: [
    'Tests are green on this branch.',
    'Mind reviewing this diff?',
    'Spec looks clean — shipping!',
    'Refactoring the core loop.',
  ],
  forge: [
    'CI furnace is running hot!',
    'Merge anvil is clear to strike.',
    'Worktree cleanly rebased.',
    'Quenching the release build.',
  ],
  'creative-studio': [
    'LUT color grade looks crisp!',
    'Foley track synced to frame.',
    'Pantone palette locked in.',
    'Storyboard ready for broadcast!',
  ],
};

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h = Math.imul(h ^ input.charCodeAt(i), 16777619);
  }
  return h >>> 0;
}

function deterministicFloat(seed: string): number {
  return (hashString(seed) % 10_000) / 10_000;
}

export function isPointInsideObstacle(x: number, y: number, obs: ObstacleAABB): boolean {
  return x >= obs.minX && x <= obs.maxX && y >= obs.minY && y <= obs.maxY;
}

/**
 * Push a point outside all obstacle AABBs along the shortest exit axis, then clamp to room bounds.
 */
export function resolveWalkablePoint(scene: DioramaSceneId, rawX: number, rawY: number): { x: number; y: number } {
  const bounds = ROOM_BOUNDS[scene];
  let { x, y } = clampToRoomBounds(scene, rawX, rawY);
  const obstacles = ROOM_OBSTACLES[scene];
  const eps = 0.25;

  for (let pass = 0; pass < 2; pass += 1) {
    for (const obs of obstacles) {
      if (isPointInsideObstacle(x, y, obs)) {
        const candidates: Array<{ nx: number; ny: number; dist: number }> = [];
        if (obs.minX - eps >= bounds.minX) candidates.push({ nx: obs.minX - eps, ny: y, dist: Math.abs(x - obs.minX) });
        if (obs.maxX + eps <= bounds.maxX) candidates.push({ nx: obs.maxX + eps, ny: y, dist: Math.abs(obs.maxX - x) });
        if (obs.minY - eps >= bounds.minY) candidates.push({ nx: x, ny: obs.minY - eps, dist: Math.abs(y - obs.minY) });
        if (obs.maxY + eps <= bounds.maxY) candidates.push({ nx: x, ny: obs.maxY + eps, dist: Math.abs(obs.maxY - y) });
        candidates.sort((a, b) => a.dist - b.dist);
        if (candidates[0]) {
          x = candidates[0].nx;
          y = candidates[0].ny;
        }
      }
    }
    const clamped = clampToRoomBounds(scene, x, y);
    x = clamped.x;
    y = clamped.y;
  }

  return { x, y };
}

export function computeGroundShadowScale(jumpZ: number): number {
  if (jumpZ <= 0) return 1;
  return Math.max(0.55, 1 - jumpZ * 0.022);
}

export function physicsToVisualState(npc: NpcPhysicsState, baseState: NpcBaseState): NpcVisualState {
  if (baseState === 'attention') return 'attention';
  if (npc.state === 'walking') return 'walk';
  if (npc.state === 'working') return 'working';
  return 'idle';
}

function slotOffset(id: string, slotIndex = 0, scene?: DioramaSceneId): { dx: number; dy: number } {
  if (slotIndex === 0) return { dx: 0, dy: 0 };
  const goldenAngle = 2.399963229728653;
  const h = hashString(`${id}:${slotIndex}`);
  const angle = slotIndex * goldenAngle + ((h % 24) - 12) * (Math.PI / 180);
  const ring = Math.floor((slotIndex - 1) / 4);
  const isWideScene = scene === 'open-world' || scene === 'village';
  const baseRx = isWideScene ? 6.2 : 4.6;
  const baseRy = isWideScene ? 4.4 : 3.2;
  const radiusX = baseRx + ring * (isWideScene ? 4.0 : 2.6);
  const radiusY = baseRy + ring * (isWideScene ? 2.8 : 2.0);
  return {
    dx: Math.cos(angle) * radiusX,
    dy: Math.sin(angle) * radiusY,
  };
}

function pickNextStation(
  scene: DioramaSceneId,
  currentStationId: string,
  npcId: string,
  stepIndex: number,
): RoomWaypoint {
  const waypoints = ROOM_WAYPOINTS[scene];
  const current = waypoints.find((wp) => wp.id === currentStationId) ?? waypoints[0]!;
  const adjacent = current.adjacent
    .map((id) => waypoints.find((wp) => wp.id === id))
    .filter((wp): wp is RoomWaypoint => wp !== undefined);
  const pool = adjacent.length > 0 ? adjacent : waypoints;
  const h = hashString(`station:${npcId}:${stepIndex}`);
  return pool[h % pool.length]!;
}

function initialDwellSeconds(id: string, baseState: NpcBaseState, stepIndex: number): number {
  const frac = deterministicFloat(`dwell:${id}:${stepIndex}`);
  if (baseState === 'working') return 6.5 + frac * 6.5; // 6.5s - 13s
  return 4.5 + frac * 5.0; // 4.5s - 9.5s
}

export function createInitialNpcPhysicsState(actor: PhysicsActorInput): NpcPhysicsState {
  const wp = findWaypoint(actor.scene, actor.homeWaypointId);
  const offset = slotOffset(actor.id, actor.slotIndex, actor.scene);
  const pos = resolveWalkablePoint(actor.scene, wp.x + offset.dx, wp.y + offset.dy);
  const h = hashString(actor.id);
  const initialState: PhysicsNpcStateName = actor.baseState === 'working' ? 'working' : 'idle';
  const dwell = initialDwellSeconds(actor.id, actor.baseState, 0);
  // Stagger timers so multiple NPCs don't all move simultaneously
  const staggeredTimer = actor.baseState === 'attention' ? dwell : Math.max(1.5, dwell * (0.35 + (h % 60) / 100));

  return {
    id: actor.id,
    scene: actor.scene,
    x: pos.x,
    y: pos.y,
    vx: 0,
    vy: 0,
    targetX: pos.x,
    targetY: pos.y,
    facing: h % 2 === 0 ? 'right' : 'left',
    walkPhase: 0,
    jumpZ: 0,
    jumpVz: 0,
    state: initialState,
    stateTimer: staggeredTimer,
    emote: null,
    emoteTimer: 0,
    banterText: null,
    banterTimer: 0,
    stationId: wp.id,
    stationLabel: wp.label,
    stepIndex: 0,
    playerCommanded: false,
    dustCooldown: 0,
    workParticleCooldown: 0.4 + (h % 5) * 0.12,
  };
}

/**
 * Runs a brief deterministic pairwise relaxation pass so initial spawns never stack on top of each other.
 */
function relaxInitialPositions(
  scene: DioramaSceneId,
  npcs: Record<string, NpcPhysicsState>,
  pinnedIds?: ReadonlySet<string>,
): Record<string, NpcPhysicsState> {
  const ids = Object.keys(npcs);
  if (ids.length < 2) return npcs;

  const minDist = scene === 'open-world' || scene === 'village' ? 9.5 : 7.5;
  const working: Record<string, NpcPhysicsState> = { ...npcs };

  for (let iter = 0; iter < 10; iter += 1) {
    let moved = false;
    for (let i = 0; i < ids.length; i += 1) {
      for (let j = i + 1; j < ids.length; j += 1) {
        const a = working[ids[i]!]!;
        const b = working[ids[j]!]!;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy);
        if (dist >= minDist) continue;

        moved = true;
        const push = (minDist - dist) * 0.55;
        let nx: number;
        let ny: number;
        if (dist > 0.001) {
          nx = dx / dist;
          ny = dy / dist;
        } else {
          const angle = ((hashString(`${a.id}:${b.id}`) % 360) * Math.PI) / 180;
          nx = Math.cos(angle);
          ny = Math.sin(angle);
        }

        const aPinned = pinnedIds?.has(a.id) ?? false;
        const bPinned = pinnedIds?.has(b.id) ?? false;
        const aWeight = aPinned && !bPinned ? 0.15 : !aPinned && bPinned ? 0.85 : 0.5;
        const bWeight = 1 - aWeight;

        const nextA = resolveWalkablePoint(scene, a.x - nx * push * aWeight, a.y - ny * push * aWeight);
        const nextB = resolveWalkablePoint(scene, b.x + nx * push * bWeight, b.y + ny * push * bWeight);
        working[a.id] = { ...a, x: nextA.x, y: nextA.y, targetX: nextA.x, targetY: nextA.y };
        working[b.id] = { ...b, x: nextB.x, y: nextB.y, targetX: nextB.x, targetY: nextB.y };
      }
    }
    if (!moved) break;
  }

  return working;
}

export function createWorldPhysicsState(
  scene: DioramaSceneId,
  actors: readonly PhysicsActorInput[],
): WorldPhysicsState {
  const npcs: Record<string, NpcPhysicsState> = {};
  const pinnedIds = new Set<string>();
  for (const actor of actors) {
    npcs[actor.id] = createInitialNpcPhysicsState(actor);
    if (actor.baseState === 'attention' || actor.slotIndex === 0) {
      pinnedIds.add(actor.id);
    }
  }
  return {
    scene,
    npcs: relaxInitialPositions(scene, npcs, pinnedIds),
    particles: [],
    ripples: [],
    nextParticleId: 1,
    nextRippleId: 1,
    tickCount: 0,
  };
}

export function syncWorldPhysicsActors(
  world: WorldPhysicsState,
  scene: DioramaSceneId,
  actors: readonly PhysicsActorInput[],
): WorldPhysicsState {
  if (world.scene !== scene) {
    return createWorldPhysicsState(scene, actors);
  }
  const nextNpcs: Record<string, NpcPhysicsState> = {};
  const pinnedIds = new Set<string>();
  let addedNew = false;
  for (const actor of actors) {
    const existing = world.npcs[actor.id];
    if (existing && existing.scene === actor.scene) {
      nextNpcs[actor.id] = existing;
      pinnedIds.add(actor.id);
    } else {
      nextNpcs[actor.id] = createInitialNpcPhysicsState(actor);
      addedNew = true;
    }
  }
  return {
    ...world,
    npcs: addedNew ? relaxInitialPositions(scene, nextNpcs, pinnedIds) : nextNpcs,
  };
}

/**
 * Trigger a physics hop with gravity and friendly emote on a clicked NPC.
 */
export function triggerNpcHop(world: WorldPhysicsState, npcId: string, emote: NpcEmote = 'wave'): WorldPhysicsState {
  const npc = world.npcs[npcId];
  if (!npc) return world;
  return {
    ...world,
    npcs: {
      ...world.npcs,
      [npcId]: {
        ...npc,
        jumpVz: PHYSICS_CONSTANTS.HOP_VELOCITY,
        jumpZ: Math.max(npc.jumpZ, 0.5),
        emote,
        emoteTimer: 1.8,
      },
    },
  };
}

/**
 * Command the selected NPC (or nearest idle/available NPC) to walk to a clicked floor point,
 * spawning a glowing isometric ground ripple ring.
 */
export function commandNpcWalkTo(
  world: WorldPhysicsState,
  rawX: number,
  rawY: number,
  preferredNpcId?: string | null,
  rippleColor = '#f2c16b',
): { world: WorldPhysicsState; commandedNpcId: string | null } {
  const target = resolveWalkablePoint(world.scene, rawX, rawY);
  const ripple: GroundRipple = {
    id: world.nextRippleId,
    x: target.x,
    y: target.y,
    age: 0,
    maxAge: PHYSICS_CONSTANTS.RIPPLE_MAX_AGE,
    color: rippleColor,
  };
  const nextRipples = [...world.ripples, ripple].slice(-PHYSICS_CONSTANTS.MAX_RIPPLES);

  let chosen: NpcPhysicsState | undefined = preferredNpcId ? world.npcs[preferredNpcId] : undefined;
  if (!chosen) {
    const all = Object.values(world.npcs);
    // Prefer nearest idle NPC, falling back to nearest non-chatting NPC, then nearest any NPC
    const idlePool = all.filter((n) => n.state === 'idle');
    const pool = idlePool.length > 0 ? idlePool : all;
    let bestDist = Infinity;
    for (const candidate of pool) {
      const d = Math.hypot(candidate.x - target.x, candidate.y - target.y);
      if (d < bestDist) {
        bestDist = d;
        chosen = candidate;
      }
    }
  }

  if (!chosen) {
    return {
      world: {
        ...world,
        ripples: nextRipples,
        nextRippleId: world.nextRippleId + 1,
      },
      commandedNpcId: null,
    };
  }

  const facing: NpcFacing = target.x < chosen.x - 0.3 ? 'left' : target.x > chosen.x + 0.3 ? 'right' : chosen.facing;
  const updatedNpc: NpcPhysicsState = {
    ...chosen,
    targetX: target.x,
    targetY: target.y,
    facing,
    state: 'walking',
    playerCommanded: true,
    banterText: null,
    banterTimer: 0,
    emote: 'wave',
    emoteTimer: 1.2,
  };

  return {
    world: {
      ...world,
      npcs: {
        ...world.npcs,
        [chosen.id]: updatedNpc,
      },
      ripples: nextRipples,
      nextRippleId: world.nextRippleId + 1,
    },
    commandedNpcId: chosen.id,
  };
}

function makeWorkParticle(id: number, npc: NpcPhysicsState, seed: string): PhysicsParticle {
  const r1 = deterministicFloat(`${seed}:a`) - 0.5;
  const r2 = deterministicFloat(`${seed}:b`) - 0.5;
  const r3 = deterministicFloat(`${seed}:c`);

  if (npc.scene === 'forge') {
    return {
      id,
      x: npc.x + r1 * 1.4,
      y: npc.y - 1.2,
      z: 3 + r3 * 3,
      vx: r1 * 14,
      vy: r2 * 6,
      vz: 18 + r3 * 16,
      gravity: 65,
      bounce: 0.55,
      life: 0,
      maxLife: 0.85 + r3 * 0.45,
      size: 2.2 + r3 * 1.4,
      color: r3 > 0.5 ? '#fb923c' : '#fde047',
      kind: 'forge-spark',
    };
  }

  if (npc.scene === 'creative-studio' && npc.stationId === 'motion-sound-booth') {
    return {
      id,
      x: npc.x + r1 * 1.6,
      y: npc.y - 2.2,
      z: 4 + r3 * 3,
      vx: r1 * 5,
      vy: -2.2 - r3 * 2.5,
      vz: 9 + r3 * 5,
      gravity: 6,
      bounce: 0,
      life: 0,
      maxLife: 1.25 + r3 * 0.4,
      size: 3.0 + r3 * 1.2,
      color: r3 > 0.5 ? '#57d19a' : '#38bdf8',
      kind: 'music-note',
    };
  }

  if (npc.scene === 'creative-studio') {
    const palette = ['#f472b6', '#38bdf8', '#fbbf24', '#a78bfa'];
    const color = palette[Math.floor(r3 * palette.length) % palette.length]!;
    return {
      id,
      x: npc.x + r1 * 1.8,
      y: npc.y - 1.8,
      z: 3 + r3 * 3,
      vx: r1 * 10,
      vy: r2 * 5,
      vz: 14 + r3 * 10,
      gravity: 34,
      bounce: 0.35,
      life: 0,
      maxLife: 0.95 + r3 * 0.45,
      size: 2.4 + r3 * 1.3,
      color,
      kind: 'creative-sparkle',
    };
  }

  if (npc.scene === 'studio') {
    return {
      id,
      x: npc.x + r1 * 1.5,
      y: npc.y - 1.8,
      z: 3 + r3 * 2,
      vx: r1 * 6,
      vy: -2.5 - r3 * 2,
      vz: 10 + r3 * 6,
      gravity: 10,
      bounce: 0,
      life: 0,
      maxLife: 1.1 + r3 * 0.4,
      size: 2.2 + r3 * 1.1,
      color: r3 > 0.45 ? '#38bdf8' : '#7dd3fc',
      kind: 'code-mote',
    };
  }

  // Village star motes
  return {
    id,
    x: npc.x + r1 * 1.8,
    y: npc.y - 2.0,
    z: 3 + r3 * 3,
    vx: r1 * 6,
    vy: -2.0 - r3 * 2,
    vz: 9 + r3 * 6,
    gravity: 8,
    bounce: 0,
    life: 0,
    maxLife: 1.2 + r3 * 0.4,
    size: 2.3 + r3 * 1.2,
    color: '#fde68a',
    kind: 'star-mote',
  };
}

function makeDustParticle(id: number, x: number, y: number, seed: string): PhysicsParticle {
  const r1 = deterministicFloat(`${seed}:dx`) - 0.5;
  const r2 = deterministicFloat(`${seed}:dy`) - 0.5;
  return {
    id,
    x: x + r1 * 1.2,
    y: y + 0.6 + r2 * 0.5,
    z: 0.4,
    vx: r1 * 4.5,
    vy: r2 * 2.2,
    vz: 4.5,
    gravity: 16,
    bounce: 0,
    life: 0,
    maxLife: 0.45,
    size: 2.2,
    color: 'rgba(232, 214, 184, 0.75)',
    kind: 'dust',
  };
}

/**
 * Advance the 2D physics simulation, boids separation, obstacle avoidance,
 * autonomous AI state machine, gravity hops, banter, particles, and ripples.
 */
export function stepWorldPhysics(
  world: WorldPhysicsState,
  actors: readonly PhysicsActorInput[],
  dtSeconds: number,
  options: StepPhysicsOptions = {},
): WorldPhysicsState {
  if (options.reducedMotion) {
    // Under reduced motion, freeze continuous movement and clear transient physics velocity/hops
    const frozenNpcs: Record<string, NpcPhysicsState> = {};
    for (const [id, npc] of Object.entries(world.npcs)) {
      frozenNpcs[id] = {
        ...npc,
        vx: 0,
        vy: 0,
        jumpZ: 0,
        jumpVz: 0,
      };
    }
    return {
      ...world,
      npcs: frozenNpcs,
      particles: [],
      ripples: [],
    };
  }

  const dt = Math.min(Math.max(dtSeconds, 0), PHYSICS_CONSTANTS.MAX_DT);
  if (dt <= 0) return world;

  const actorMap = new Map<string, PhysicsActorInput>();
  for (const actor of actors) actorMap.set(actor.id, actor);

  const npcList = Object.values(world.npcs);
  const obstacles = ROOM_OBSTACLES[world.scene];
  const bounds = ROOM_BOUNDS[world.scene];

  const nextNpcs: Record<string, NpcPhysicsState> = {};
  const spawnedParticles: PhysicsParticle[] = [];
  let nextParticleId = world.nextParticleId;
  const tick = world.tickCount + 1;

  // Enforce at most 1 active banter bubble across the entire room at any time
  const banterPartners = new Map<string, { facing: NpcFacing }>();
  let activeBanterOwnerId: string | null = npcList.find((n) => n.banterTimer > dt && n.banterText !== null)?.id ?? null;

  for (const npc of npcList) {
    const actor = actorMap.get(npc.id);
    const baseState: NpcBaseState = actor?.baseState ?? 'idle';

    let {
      x,
      y,
      vx,
      vy,
      targetX,
      targetY,
      facing,
      walkPhase,
      jumpZ,
      jumpVz,
      state,
      stateTimer,
      emote,
      emoteTimer,
      banterText,
      banterTimer,
      stationId,
      stationLabel,
      stepIndex,
      playerCommanded,
      dustCooldown,
      workParticleCooldown,
    } = npc;

    // 1. Update timers for emote & banter
    if (emoteTimer > 0) {
      emoteTimer = Math.max(0, emoteTimer - dt);
      if (emoteTimer === 0) emote = null;
    }
    if (banterTimer > 0) {
      banterTimer = Math.max(0, banterTimer - dt);
      if (banterTimer === 0) banterText = null;
    }

    // 2. Gravity hop physics
    if (jumpZ > 0 || jumpVz !== 0) {
      jumpZ += jumpVz * dt;
      jumpVz -= PHYSICS_CONSTANTS.GRAVITY * dt;
      if (jumpZ <= 0) {
        jumpZ = 0;
        jumpVz = 0;
        spawnedParticles.push(makeDustParticle(nextParticleId++, x - 0.6, y, `landL:${npc.id}:${tick}`));
        spawnedParticles.push(makeDustParticle(nextParticleId++, x + 0.6, y, `landR:${npc.id}:${tick}`));
      }
    }

    // 3. Apply banter listening state triggered by a neighbor earlier in this tick (emote only, no duplicate text bubble)
    const incomingBanter = banterPartners.get(npc.id);
    if (incomingBanter && !playerCommanded && baseState !== 'attention') {
      state = 'chatting';
      stateTimer = PHYSICS_CONSTANTS.BANTER_DURATION;
      banterText = null;
      banterTimer = 0;
      facing = incomingBanter.facing;
      emote = 'heart';
      emoteTimer = 2.0;
    }

    // 4. Steering forces (acceleration + friction + max speed)
    let ax = 0;
    let ay = 0;

    if (baseState === 'attention' && !playerCommanded) {
      // Attention NPCs hold position so user can reliably click/approve
      state = 'idle';
      const damp = Math.exp(-PHYSICS_CONSTANTS.FRICTION * dt);
      vx *= damp;
      vy *= damp;
    } else if (state === 'walking') {
      const dx = targetX - x;
      const dy = targetY - y;
      const dist = Math.hypot(dx, dy);

      if (dist <= PHYSICS_CONSTANTS.ARRIVAL_RADIUS) {
        // Arrived at target
        vx *= 0.25;
        vy *= 0.25;
        stepIndex += 1;
        if (playerCommanded) {
          playerCommanded = false;
          state = baseState === 'working' ? 'working' : 'idle';
          stateTimer = initialDwellSeconds(npc.id, baseState, stepIndex);
        } else {
          state = baseState === 'working' ? 'working' : 'idle';
          stateTimer = initialDwellSeconds(npc.id, baseState, stepIndex);
        }
      } else {
        const speedScale = Math.min(1, dist / PHYSICS_CONSTANTS.SLOW_RADIUS);
        const desiredSpeed = PHYSICS_CONSTANTS.MAX_SPEED * Math.max(0.28, speedScale);
        const desiredVx = (dx / dist) * desiredSpeed;
        const desiredVy = (dy / dist) * desiredSpeed;
        ax += (desiredVx - vx) * PHYSICS_CONSTANTS.ACCEL_RATE;
        ay += (desiredVy - vy) * PHYSICS_CONSTANTS.ACCEL_RATE;
      }
    } else {
      // Idle, working, or chatting -> smooth friction damping
      const damp = Math.exp(-PHYSICS_CONSTANTS.FRICTION * dt);
      vx *= damp;
      vy *= damp;
      if (Math.hypot(vx, vy) < 0.08) {
        vx = 0;
        vy = 0;
      }

      // Autonomous AI state machine countdown
      stateTimer -= dt;

      if (state === 'working') {
        workParticleCooldown -= dt;
        if (workParticleCooldown <= 0) {
          workParticleCooldown = 0.52 + deterministicFloat(`wp:${npc.id}:${tick}`) * 0.45;
          spawnedParticles.push(makeWorkParticle(nextParticleId++, npc, `work:${npc.id}:${tick}`));
        }
      }

      if (stateTimer <= 0) {
        if (state === 'chatting') {
          state = baseState === 'working' ? 'working' : 'idle';
          stateTimer = initialDwellSeconds(npc.id, baseState, stepIndex + 1);
          stepIndex += 1;
        } else {
          // Check if a nearby NPC is available for a brief contextual banter exchange
          const neighbor = npcList.find(
            (other) =>
              other.id !== npc.id &&
              other.state !== 'walking' &&
              other.state !== 'chatting' &&
              !other.playerCommanded &&
              Math.hypot(other.x - x, other.y - y) <= PHYSICS_CONSTANTS.BANTER_RADIUS,
          );
          const banterRoll = deterministicFloat(`banter:${npc.id}:${stepIndex}:${tick}`);

          if (activeBanterOwnerId === null && neighbor && banterRoll < 0.35 && !banterPartners.has(neighbor.id)) {
            const lines = ROOM_BANTER_LINES[world.scene];
            const lineA = lines[hashString(`lineA:${npc.id}:${stepIndex}`) % lines.length]!;
            state = 'chatting';
            stateTimer = PHYSICS_CONSTANTS.BANTER_DURATION;
            banterText = lineA;
            banterTimer = PHYSICS_CONSTANTS.BANTER_DURATION;
            facing = neighbor.x < x ? 'left' : 'right';
            emote = 'idea';
            emoteTimer = 2.0;
            activeBanterOwnerId = npc.id;
            banterPartners.set(neighbor.id, {
              facing: x < neighbor.x ? 'left' : 'right',
            });
          } else {
            // Pick next station in the room and walk there
            stepIndex += 1;
            const nextWp = pickNextStation(world.scene, stationId, npc.id, stepIndex);
            const offset = slotOffset(npc.id, actor?.slotIndex ?? 0, world.scene);
            const dest = resolveWalkablePoint(world.scene, nextWp.x + offset.dx, nextWp.y + offset.dy);
            targetX = dest.x;
            targetY = dest.y;
            stationId = nextWp.id;
            stationLabel = nextWp.label;
            state = 'walking';
            stateTimer = 0;
          }
        }
      }
    }

    // 5. Boids separation force (so NPCs never stack on top of each other)
    for (const other of npcList) {
      if (other.id === npc.id) continue;
      const sx = x - other.x;
      const sy = y - other.y;
      const dist = Math.hypot(sx, sy);
      if (dist < PHYSICS_CONSTANTS.SEPARATION_RADIUS) {
        const strength =
          ((PHYSICS_CONSTANTS.SEPARATION_RADIUS - dist) / PHYSICS_CONSTANTS.SEPARATION_RADIUS) *
          PHYSICS_CONSTANTS.SEPARATION_STRENGTH;
        if (dist > 0.001) {
          ax += (sx / dist) * strength;
          ay += (sy / dist) * strength;
        } else {
          // Exact overlap tie-breaker using deterministic ID angle
          const angle = ((hashString(`${npc.id}:${other.id}`) % 360) * Math.PI) / 180;
          ax += Math.cos(angle) * strength;
          ay += Math.sin(angle) * strength;
        }
      }
    }

    // 6. Soft obstacle AABB repulsion steering
    for (const obs of obstacles) {
      const closestX = Math.max(obs.minX, Math.min(x, obs.maxX));
      const closestY = Math.max(obs.minY, Math.min(y, obs.maxY));
      const ox = x - closestX;
      const oy = y - closestY;
      const dist = Math.hypot(ox, oy);
      if (dist < PHYSICS_CONSTANTS.OBSTACLE_MARGIN) {
        const push =
          ((PHYSICS_CONSTANTS.OBSTACLE_MARGIN - dist) / PHYSICS_CONSTANTS.OBSTACLE_MARGIN) *
          PHYSICS_CONSTANTS.OBSTACLE_REPULSION;
        if (dist > 0.001) {
          ax += (ox / dist) * push;
          ay += (oy / dist) * push;
        } else {
          const cx = (obs.minX + obs.maxX) / 2;
          const cy = (obs.minY + obs.maxY) / 2;
          const dx = x - cx || 1;
          const dy = y - cy || 1;
          const d = Math.hypot(dx, dy);
          ax += (dx / d) * push;
          ay += (dy / d) * push;
        }
      }
    }

    // 7. Integrate velocity & clamp to max speed
    vx += ax * dt;
    vy += ay * dt;
    const speed = Math.hypot(vx, vy);
    if (speed > PHYSICS_CONSTANTS.MAX_SPEED) {
      const scale = PHYSICS_CONSTANTS.MAX_SPEED / speed;
      vx *= scale;
      vy *= scale;
    }

    // 8. Integrate position + resolve obstacle collisions & room bounds
    const rawNextX = x + vx * dt;
    const rawNextY = y + vy * dt;
    const resolved = resolveWalkablePoint(world.scene, rawNextX, rawNextY);
    x = resolved.x;
    y = resolved.y;

    // Bounce/damp velocity if clamped against room edge
    if (x <= bounds.minX || x >= bounds.maxX) vx *= -0.2;
    if (y <= bounds.minY || y >= bounds.maxY) vy *= -0.2;

    // 9. Walk cycle phase, facing, and footstep dust
    const finalSpeed = Math.hypot(vx, vy);
    if (finalSpeed > 0.5) {
      walkPhase = (walkPhase + finalSpeed * dt * 0.9) % (Math.PI * 2);
      if (Math.abs(vx) > 0.35) {
        facing = vx < 0 ? 'left' : 'right';
      }
      if (state === 'walking') {
        dustCooldown -= dt;
        if (dustCooldown <= 0) {
          dustCooldown = 0.28;
          spawnedParticles.push(makeDustParticle(nextParticleId++, x, y, `step:${npc.id}:${tick}`));
        }
      }
    }

    nextNpcs[npc.id] = {
      id: npc.id,
      scene: npc.scene,
      x,
      y,
      vx,
      vy,
      targetX,
      targetY,
      facing,
      walkPhase,
      jumpZ,
      jumpVz,
      state,
      stateTimer,
      emote,
      emoteTimer,
      banterText,
      banterTimer,
      stationId,
      stationLabel,
      stepIndex,
      playerCommanded,
      dustCooldown,
      workParticleCooldown,
    };
  }

  // 10. Step physics particles (with gravity and ground bounce)
  const nextParticles: PhysicsParticle[] = [];
  for (const p of world.particles) {
    const life = p.life + dt;
    if (life >= p.maxLife) continue;
    let vz = p.vz - p.gravity * dt;
    let z = p.z + vz * dt;
    let vx = p.vx;
    let vy = p.vy;
    if (z <= 0) {
      z = 0;
      if (p.bounce > 0 && Math.abs(vz) > 2) {
        vz = Math.abs(vz) * p.bounce;
        vx *= 0.82;
        vy *= 0.82;
      } else {
        vz = 0;
      }
    }
    const x = p.x + vx * dt;
    const y = p.y + vy * dt;
    nextParticles.push({
      ...p,
      x,
      y,
      z,
      vx,
      vy,
      vz,
      life,
    });
  }
  for (const sp of spawnedParticles) {
    nextParticles.push(sp);
  }
  const cappedParticles =
    nextParticles.length > PHYSICS_CONSTANTS.MAX_PARTICLES
      ? nextParticles.slice(nextParticles.length - PHYSICS_CONSTANTS.MAX_PARTICLES)
      : nextParticles;

  // 11. Step ground click ripples
  const nextRipples: GroundRipple[] = [];
  for (const r of world.ripples) {
    const age = r.age + dt;
    if (age < r.maxAge) {
      nextRipples.push({ ...r, age });
    }
  }

  return {
    scene: world.scene,
    npcs: nextNpcs,
    particles: cappedParticles,
    ripples: nextRipples,
    nextParticleId,
    nextRippleId: world.nextRippleId,
    tickCount: tick,
  };
}

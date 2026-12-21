import { describe, expect, it } from 'vitest';
import type { DioramaSceneId } from './dioramaConfig';
import { ROOM_BOUNDS } from './npcMovement';
import {
  commandNpcWalkTo,
  computeGroundShadowScale,
  createWorldPhysicsState,
  isPointInsideObstacle,
  PHYSICS_CONSTANTS,
  resolveWalkablePoint,
  ROOM_OBSTACLES,
  stepWorldPhysics,
  triggerNpcHop,
  type PhysicsActorInput,
} from './worldPhysicsEngine';

const ALL_SCENES: readonly DioramaSceneId[] = ['village', 'studio', 'forge', 'creative-studio'];

describe('worldPhysicsEngine', () => {
  it('steers smoothly with acceleration, respects max speed, and damps velocity on arrival', () => {
    const actors: PhysicsActorInput[] = [
      { id: 'npc-1', scene: 'creative-studio', homeWaypointId: 'edit-suite', baseState: 'idle', slotIndex: 0 },
    ];
    let world = createWorldPhysicsState('creative-studio', actors);
    const startX = world.npcs['npc-1']!.x;
    const startY = world.npcs['npc-1']!.y;

    const cmd = commandNpcWalkTo(world, 61, 73, 'npc-1');
    world = cmd.world;
    expect(cmd.commandedNpcId).toBe('npc-1');
    expect(world.npcs['npc-1']!.state).toBe('walking');
    expect(world.ripples.length).toBe(1);

    // Step 1 frame (50ms): should accelerate smoothly, not teleport to target
    world = stepWorldPhysics(world, actors, 0.05);
    const afterOneStep = world.npcs['npc-1']!;
    const movedFirstStep = Math.hypot(afterOneStep.x - startX, afterOneStep.y - startY);
    expect(movedFirstStep).toBeGreaterThan(0);
    expect(movedFirstStep).toBeLessThan(2.0);

    // Step through arrival and verify speed never exceeds MAX_SPEED + tiny epsilon
    let maxObservedSpeed = 0;
    let sawDust = false;
    for (let i = 0; i < 160; i += 1) {
      world = stepWorldPhysics(world, actors, 0.05);
      const n = world.npcs['npc-1']!;
      maxObservedSpeed = Math.max(maxObservedSpeed, Math.hypot(n.vx, n.vy));
      if (world.particles.some((p) => p.kind === 'dust')) sawDust = true;
    }

    expect(maxObservedSpeed).toBeGreaterThan(3);
    expect(maxObservedSpeed).toBeLessThanOrEqual(PHYSICS_CONSTANTS.MAX_SPEED + 0.01);
    expect(sawDust).toBe(true);

    const finalNpc = world.npcs['npc-1']!;
    expect(Math.hypot(finalNpc.x - 61, finalNpc.y - 73)).toBeLessThan(3.5);
    expect(Math.hypot(finalNpc.vx, finalNpc.vy)).toBeLessThan(0.5);
  });

  it('applies boids separation force so co-located NPCs never stay stacked', () => {
    const actors: PhysicsActorInput[] = [
      { id: 'npc-a', scene: 'studio', homeWaypointId: 'studio-aisle', baseState: 'idle', slotIndex: 0 },
      { id: 'npc-b', scene: 'studio', homeWaypointId: 'studio-aisle', baseState: 'idle', slotIndex: 0 },
    ];
    let world = createWorldPhysicsState('studio', actors);
    // Force exact overlap
    world = {
      ...world,
      npcs: {
        ...world.npcs,
        'npc-b': { ...world.npcs['npc-b']!, x: world.npcs['npc-a']!.x, y: world.npcs['npc-a']!.y },
      },
    };
    expect(
      Math.hypot(world.npcs['npc-a']!.x - world.npcs['npc-b']!.x, world.npcs['npc-a']!.y - world.npcs['npc-b']!.y),
    ).toBe(0);

    for (let i = 0; i < 30; i += 1) {
      world = stepWorldPhysics(world, actors, 0.05);
    }

    const dist = Math.hypot(
      world.npcs['npc-a']!.x - world.npcs['npc-b']!.x,
      world.npcs['npc-a']!.y - world.npcs['npc-b']!.y,
    );
    expect(dist).toBeGreaterThan(2.0);
  });

  it('keeps NPCs inside room walkable bounds and outside obstacle AABBs across all 4 scenes', () => {
    for (const scene of ALL_SCENES) {
      const bounds = ROOM_BOUNDS[scene];
      const obstacles = ROOM_OBSTACLES[scene];

      // Test obstacle resolution directly by aiming into each obstacle center
      for (const obs of obstacles) {
        const cx = (obs.minX + obs.maxX) / 2;
        const cy = (obs.minY + obs.maxY) / 2;
        const resolved = resolveWalkablePoint(scene, cx, cy);
        expect(resolved.x).toBeGreaterThanOrEqual(bounds.minX);
        expect(resolved.x).toBeLessThanOrEqual(bounds.maxX);
        expect(resolved.y).toBeGreaterThanOrEqual(bounds.minY);
        expect(resolved.y).toBeLessThanOrEqual(bounds.maxY);
        expect(isPointInsideObstacle(resolved.x, resolved.y, obs)).toBe(false);
      }

      // Run autonomous simulation and confirm NPC stays within bounds and outside every obstacle
      const actors: PhysicsActorInput[] = [{ id: `walker-${scene}`, scene, baseState: 'working', slotIndex: 0 }];
      let world = createWorldPhysicsState(scene, actors);
      for (let i = 0; i < 200; i += 1) {
        world = stepWorldPhysics(world, actors, 0.08);
        const npc = world.npcs[`walker-${scene}`]!;
        expect(npc.x).toBeGreaterThanOrEqual(bounds.minX);
        expect(npc.x).toBeLessThanOrEqual(bounds.maxX);
        expect(npc.y).toBeGreaterThanOrEqual(bounds.minY);
        expect(npc.y).toBeLessThanOrEqual(bounds.maxY);
        for (const obs of obstacles) {
          expect(isPointInsideObstacle(npc.x, npc.y, obs)).toBe(false);
        }
      }
    }
  });

  it('simulates gravity hop with arc, ground shadow scaling, landing dust, and emote', () => {
    const actors: PhysicsActorInput[] = [
      { id: 'hopper', scene: 'village', homeWaypointId: 'village-square', baseState: 'idle', slotIndex: 0 },
    ];
    let world = createWorldPhysicsState('village', actors);
    world = triggerNpcHop(world, 'hopper', 'wave');

    expect(world.npcs['hopper']!.jumpVz).toBe(PHYSICS_CONSTANTS.HOP_VELOCITY);
    expect(world.npcs['hopper']!.emote).toBe('wave');

    let peakJumpZ = 0;
    let minShadowScale = 1;
    let landedWithDust = false;

    for (let i = 0; i < 40; i += 1) {
      world = stepWorldPhysics(world, actors, 0.03);
      const npc = world.npcs['hopper']!;
      peakJumpZ = Math.max(peakJumpZ, npc.jumpZ);
      minShadowScale = Math.min(minShadowScale, computeGroundShadowScale(npc.jumpZ));
      if (npc.jumpZ === 0 && world.particles.some((p) => p.kind === 'dust')) {
        landedWithDust = true;
      }
    }

    expect(peakJumpZ).toBeGreaterThan(4);
    expect(minShadowScale).toBeLessThan(0.95);
    expect(world.npcs['hopper']!.jumpZ).toBe(0);
    expect(world.npcs['hopper']!.jumpVz).toBe(0);
    expect(landedWithDust).toBe(true);
  });

  it('emits room-specific gravity particles while working (forge sparks, sound booth notes, creative sparkles)', () => {
    // Forge sparks with bounce
    const forgeActors: PhysicsActorInput[] = [
      { id: 'smith', scene: 'forge', homeWaypointId: 'anvil', baseState: 'working', slotIndex: 0 },
    ];
    let forgeWorld = createWorldPhysicsState('forge', forgeActors);
    let sawForgeSpark = false;
    for (let i = 0; i < 40; i += 1) {
      forgeWorld = stepWorldPhysics(forgeWorld, forgeActors, 0.05);
      if (forgeWorld.particles.some((p) => p.kind === 'forge-spark')) sawForgeSpark = true;
    }
    expect(sawForgeSpark).toBe(true);

    // Sound & Foley Booth music notes
    const soundActors: PhysicsActorInput[] = [
      {
        id: 'foley',
        scene: 'creative-studio',
        homeWaypointId: 'motion-sound-booth',
        baseState: 'working',
        slotIndex: 0,
      },
    ];
    let soundWorld = createWorldPhysicsState('creative-studio', soundActors);
    let sawMusicNote = false;
    for (let i = 0; i < 40; i += 1) {
      soundWorld = stepWorldPhysics(soundWorld, soundActors, 0.05);
      if (soundWorld.particles.some((p) => p.kind === 'music-note')) sawMusicNote = true;
    }
    expect(sawMusicNote).toBe(true);

    // Creative Atelier color sparkles at Video & Color Bay
    const videoActors: PhysicsActorInput[] = [
      { id: 'colorist', scene: 'creative-studio', homeWaypointId: 'edit-suite', baseState: 'working', slotIndex: 0 },
    ];
    let videoWorld = createWorldPhysicsState('creative-studio', videoActors);
    let sawCreativeSparkle = false;
    for (let i = 0; i < 40; i += 1) {
      videoWorld = stepWorldPhysics(videoWorld, videoActors, 0.05);
      if (videoWorld.particles.some((p) => p.kind === 'creative-sparkle')) sawCreativeSparkle = true;
    }
    expect(sawCreativeSparkle).toBe(true);
  });

  it('freezes continuous simulation safely when reducedMotion is active', () => {
    const actors: PhysicsActorInput[] = [
      { id: 'calm', scene: 'studio', homeWaypointId: 'code-desk', baseState: 'working', slotIndex: 0 },
    ];
    let world = createWorldPhysicsState('studio', actors);
    world = triggerNpcHop(world, 'calm', 'wave');
    const beforeX = world.npcs['calm']!.x;
    const beforeY = world.npcs['calm']!.y;

    world = stepWorldPhysics(world, actors, 0.05, { reducedMotion: true });
    expect(world.npcs['calm']!.x).toBe(beforeX);
    expect(world.npcs['calm']!.y).toBe(beforeY);
    expect(world.npcs['calm']!.vx).toBe(0);
    expect(world.npcs['calm']!.vy).toBe(0);
    expect(world.npcs['calm']!.jumpZ).toBe(0);
    expect(world.particles.length).toBe(0);
    expect(world.ripples.length).toBe(0);
  });

  it('caps active ambient chatter bubbles to at most 1 across the map and separates 15 NPCs', () => {
    const actors: PhysicsActorInput[] = Array.from({ length: 15 }, (_, idx) => ({
      id: `standby:person-${idx}`,
      scene: 'open-world',
      homeWaypointId: idx % 2 === 0 ? 'compass-plaza' : 'north-bridge',
      baseState: 'idle',
      slotIndex: idx,
    }));

    let world = createWorldPhysicsState('open-world', actors);
    const initialList = Object.values(world.npcs);
    let initialMinDist = Infinity;
    for (let i = 0; i < initialList.length; i += 1) {
      for (let j = i + 1; j < initialList.length; j += 1) {
        const d = Math.hypot(initialList[i]!.x - initialList[j]!.x, initialList[i]!.y - initialList[j]!.y);
        initialMinDist = Math.min(initialMinDist, d);
      }
    }
    expect(initialMinDist).toBeGreaterThan(5.0);

    let maxSimultaneousBanter = 0;
    let sawBanter = false;
    for (let step = 0; step < 500; step += 1) {
      world = stepWorldPhysics(world, actors, 0.08);
      const activeBanterCount = Object.values(world.npcs).filter((n) => n.banterText !== null).length;
      if (activeBanterCount > 0) sawBanter = true;
      maxSimultaneousBanter = Math.max(maxSimultaneousBanter, activeBanterCount);
      expect(activeBanterCount).toBeLessThanOrEqual(1);
    }

    expect(sawBanter).toBe(true);
    expect(maxSimultaneousBanter).toBe(1);
  });
});

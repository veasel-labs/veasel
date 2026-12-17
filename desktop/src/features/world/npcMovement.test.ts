import { describe, expect, it } from 'vitest';
import type { DioramaSceneId } from './dioramaConfig';
import {
  ROOM_BOUNDS,
  ROOM_WAYPOINTS,
  clampToRoomBounds,
  createInitialNpcMotionState,
  effectiveNpcVisualState,
  stepNpcMotionState,
  type NpcActorDescriptor,
} from './npcMovement';

const ALL_SCENES: readonly DioramaSceneId[] = ['open-world', 'village', 'studio', 'forge', 'creative-studio'];

describe('npcMovement bounded waypoint state machine', () => {
  it('defines walkable bounds and connected waypoints inside bounds for all 4 rooms', () => {
    for (const scene of ALL_SCENES) {
      const bounds = ROOM_BOUNDS[scene];
      const waypoints = ROOM_WAYPOINTS[scene];
      expect(waypoints.length).toBeGreaterThanOrEqual(4);
      const ids = new Set(waypoints.map((wp) => wp.id));

      for (const wp of waypoints) {
        expect(wp.x).toBeGreaterThanOrEqual(bounds.minX);
        expect(wp.x).toBeLessThanOrEqual(bounds.maxX);
        expect(wp.y).toBeGreaterThanOrEqual(bounds.minY);
        expect(wp.y).toBeLessThanOrEqual(bounds.maxY);
        expect(wp.adjacent.length).toBeGreaterThan(0);
        for (const adj of wp.adjacent) {
          expect(ids.has(adj)).toBe(true);
        }
      }
    }
  });

  it('clamps arbitrary coordinates strictly inside room bounds', () => {
    for (const scene of ALL_SCENES) {
      const bounds = ROOM_BOUNDS[scene];
      expect(clampToRoomBounds(scene, -50, -50)).toEqual({ x: bounds.minX, y: bounds.minY });
      expect(clampToRoomBounds(scene, 150, 150)).toEqual({ x: bounds.maxX, y: bounds.maxY });
    }
  });

  it('transitions active NPCs through working -> walk -> idle -> working while staying clamped', () => {
    const actor: NpcActorDescriptor = {
      id: 'agent-1',
      scene: 'studio',
      homeWaypointId: 'code-desk',
      baseState: 'working',
      slotIndex: 0,
    };

    let state = createInitialNpcMotionState(actor);
    const bounds = ROOM_BOUNDS.studio;
    const seenPhases = new Set<string>([state.phase]);
    const visitedWaypoints = new Set<string>([state.currentWaypointId]);
    const seenFacings = new Set<string>([state.facing]);

    for (let i = 0; i < 400; i += 1) {
      state = stepNpcMotionState(state, actor, 500);
      seenPhases.add(state.phase);
      visitedWaypoints.add(state.currentWaypointId);
      seenFacings.add(state.facing);

      expect(state.x).toBeGreaterThanOrEqual(bounds.minX);
      expect(state.x).toBeLessThanOrEqual(bounds.maxX);
      expect(state.y).toBeGreaterThanOrEqual(bounds.minY);
      expect(state.y).toBeLessThanOrEqual(bounds.maxY);
    }

    expect(seenPhases).toContain('working');
    expect(seenPhases).toContain('walk');
    expect(seenPhases).toContain('idle');
    expect(visitedWaypoints.size).toBeGreaterThanOrEqual(2);
    expect(seenFacings.size).toBeGreaterThanOrEqual(1);
  });

  it('never emits working visual state for standby idle NPCs even as they patrol', () => {
    const actor: NpcActorDescriptor = {
      id: 'person-standby',
      scene: 'creative-studio',
      homeWaypointId: 'director-desk',
      baseState: 'idle',
      slotIndex: 1,
    };

    let state = createInitialNpcMotionState(actor);
    const visualStates = new Set<string>();
    for (let i = 0; i < 160; i += 1) {
      state = stepNpcMotionState(state, actor, 500);
      visualStates.add(effectiveNpcVisualState(state, actor.baseState));
    }

    expect(visualStates.has('working')).toBe(false);
    expect(visualStates.has('idle')).toBe(true);
    expect(visualStates.has('walk')).toBe(true);
  });

  it('holds attention NPCs in place with attention visual state', () => {
    const actor: NpcActorDescriptor = {
      id: 'agent-attn',
      scene: 'forge',
      homeWaypointId: 'anvil',
      baseState: 'attention',
    };
    const initial = createInitialNpcMotionState(actor);
    const stepped = stepNpcMotionState(initial, actor, 15_000);
    expect(stepped.x).toBe(initial.x);
    expect(stepped.y).toBe(initial.y);
    expect(effectiveNpcVisualState(stepped, actor.baseState)).toBe('attention');
  });

  it('stress-probes all 4 rooms across slots, base states, and waypoint transitions within room bounds', () => {
    for (const scene of ALL_SCENES) {
      const bounds = ROOM_BOUNDS[scene];
      const waypoints = ROOM_WAYPOINTS[scene];
      for (let slot = 0; slot < 8; slot += 1) {
        for (const baseState of ['working', 'idle', 'attention'] as const) {
          const actor: NpcActorDescriptor = {
            id: `stress-${scene}-${baseState}-${slot}`,
            scene,
            homeWaypointId: waypoints[slot % waypoints.length]!.id,
            baseState,
            slotIndex: slot,
          };
          let state = createInitialNpcMotionState(actor);
          expect(state.x).toBeGreaterThanOrEqual(bounds.minX);
          expect(state.x).toBeLessThanOrEqual(bounds.maxX);
          expect(state.y).toBeGreaterThanOrEqual(bounds.minY);
          expect(state.y).toBeLessThanOrEqual(bounds.maxY);

          for (let step = 0; step < 300; step += 1) {
            state = stepNpcMotionState(state, actor, 250);
            expect(Number.isFinite(state.x)).toBe(true);
            expect(Number.isFinite(state.y)).toBe(true);
            expect(state.x).toBeGreaterThanOrEqual(bounds.minX);
            expect(state.x).toBeLessThanOrEqual(bounds.maxX);
            expect(state.y).toBeGreaterThanOrEqual(bounds.minY);
            expect(state.y).toBeLessThanOrEqual(bounds.maxY);
          }
        }
      }
    }
  });

  it('ignores non-finite deltaMs without poisoning coordinates with NaN', () => {
    const actor: NpcActorDescriptor = {
      id: 'agent-nan',
      scene: 'village',
      homeWaypointId: 'observatory',
      baseState: 'working',
    };
    const initial = createInitialNpcMotionState(actor);
    const stepped = stepNpcMotionState(initial, actor, Number.NaN);
    expect(Number.isFinite(stepped.x)).toBe(true);
    expect(Number.isFinite(stepped.y)).toBe(true);
    expect(Number.isFinite(stepped.phaseElapsedMs)).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import { layoutWorldLabels, worldLabelPosition, type WorldLabelBox } from './worldLabelPosition';

function overlaps(a: WorldLabelBox, b: WorldLabelBox): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function assertNoOverlaps(boxes: readonly WorldLabelBox[]): void {
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      expect(overlaps(boxes[i]!, boxes[j]!)).toBe(false);
    }
  }
}

describe('worldLabelPosition', () => {
  it('keeps emphasized destination plaques inside the right and bottom viewport edges', () => {
    const position = worldLabelPosition({
      entity: { x: 20, y: 20, w: 2, h: 2, name: 'A very long destination name' },
      zoom: 16,
      pan: { x: -50, y: -80 },
      viewport: { width: 320, height: 220 },
      emphasized: true,
    });

    const screenLeft = position.left - 50;
    const screenTop = position.top - 80;
    expect(screenLeft).toBeLessThanOrEqual(240);
    expect(screenLeft).toBeGreaterThan(0);
    expect(screenTop).toBeLessThan(200);
    expect(screenTop).toBeGreaterThanOrEqual(8);
    expect(position.maxWidth).toBe(192);
  });

  it('limits plaque width to a narrow map viewport', () => {
    const position = worldLabelPosition({
      entity: { x: 5, y: 5, w: 2, h: 2, name: 'Workspace' },
      zoom: 16,
      pan: { x: -20, y: -10 },
      viewport: { width: 80, height: 80 },
    });

    expect(position.left - 20).toBeLessThan(48);
    expect(position.left - 20).toBeGreaterThan(32);
    expect(position.top - 10).toBeGreaterThanOrEqual(8);
    expect(position.maxWidth).toBe(64);
  });

  it('keeps a long selected resource label with detail inside a short viewport', () => {
    const position = worldLabelPosition({
      entity: { x: 3, y: 20, w: 2, h: 2, name: 'A very long selected resource name' },
      zoom: 32,
      pan: { x: -40, y: -620 },
      viewport: { width: 180, height: 100 },
      detail: 'waiting for approval',
      emphasized: true,
    });

    const screenLeft = position.left - 40;
    const screenTop = position.top - 620;
    const fontSize = Math.max(9, Math.min(14, 32 * 0.4));
    const maxLabelHeight = fontSize * 1.3 * 2 + 8;
    expect(screenLeft).toBeGreaterThanOrEqual(8);
    expect(screenLeft).toBeLessThanOrEqual(172);
    expect(screenTop).toBeGreaterThanOrEqual(8);
    expect(screenTop + maxLabelHeight).toBeCloseTo(92, 8);
    expect(position.maxWidth).toBe(164);
  });

  it('preserves world coordinates until the map viewport is measured', () => {
    const position = worldLabelPosition({
      entity: { x: 4, y: 3, w: 2, h: 2, name: 'Workshop' },
      zoom: 16,
      pan: { x: -30, y: -20 },
      viewport: { width: 0, height: 0 },
    });

    expect(position).toEqual({ left: 80, top: 82 });
  });
});

describe('layoutWorldLabels', () => {
  const denseRowEntities = [
    { id: 'place:project:ulisesjcf', x: 21, y: 4, w: 3, h: 3, name: 'ULISESJCF', kind: 'place' as const },
    { id: 'place:project:veasel-553', x: 27, y: 4, w: 3, h: 3, name: 'VEASEL-553-MAIN', kind: 'place' as const },
    {
      id: 'place:project:veasel-met',
      x: 33,
      y: 4,
      w: 3,
      h: 3,
      name: 'WORKSPACE · VEASEL-MET',
      kind: 'place' as const,
    },
    {
      id: 'place:project:veasel-redact',
      x: 39,
      y: 4,
      w: 3,
      h: 3,
      name: 'WORKSPACE · VEASEL-REDACT-PII',
      kind: 'place' as const,
    },
    { id: 'place:project:veasel-ui', x: 23, y: 9, w: 3, h: 3, name: 'VEASEL-WORLD-UI', kind: 'place' as const },
    {
      id: 'place:project:veasel-api',
      x: 29,
      y: 9,
      w: 3,
      h: 3,
      name: 'WORKSPACE · VEASEL-API-SERVER',
      kind: 'place' as const,
    },
  ];

  it('prevents bounding-box overlap for adjacent dense project columns at 16px overview zoom', () => {
    const layout = layoutWorldLabels({
      items: denseRowEntities.map((entity) => ({ entity, isSign: true })),
      zoom: 16,
      pan: { x: 48, y: 80 },
      viewport: { width: 1200, height: 780 },
    });

    const entries = [...layout.values()];
    expect(entries).toHaveLength(denseRowEntities.length);
    assertNoOverlaps(entries.map((entry) => entry.box));
    // Adjacent long labels in the same 6-tile row stagger cleanly rather than truncating to unreadable stubs.
    expect(entries.some((entry) => entry.staggered)).toBe(true);
    for (const entry of entries) {
      expect(entry.maxWidth).toBeGreaterThanOrEqual(128);
    }
  });

  it('keeps adjacent long labels aligned with tightened maxWidth at 32px zoom', () => {
    const layout = layoutWorldLabels({
      items: denseRowEntities.slice(0, 4).map((entity) => ({ entity, isSign: true })),
      zoom: 32,
      pan: { x: 0, y: 0 },
      viewport: { width: 1600, height: 900 },
    });

    const entries = [...layout.values()];
    assertNoOverlaps(entries.map((entry) => entry.box));
    const met = layout.get('place:project:veasel-met')!;
    const redact = layout.get('place:project:veasel-redact')!;
    expect(met.staggered).toBe(false);
    expect(redact.staggered).toBe(false);
    expect(met.maxWidth).toBeLessThanOrEqual(186);
    expect(redact.maxWidth).toBeLessThanOrEqual(186);
  });

  it('keeps high-zoom labels full-width and unstaggered when columns clear 192px', () => {
    const layout = layoutWorldLabels({
      items: denseRowEntities.slice(0, 4).map((entity) => ({ entity, isSign: true })),
      zoom: 48,
      pan: { x: 0, y: 0 },
      viewport: { width: 2560, height: 1440 },
    });

    const entries = [...layout.values()];
    assertNoOverlaps(entries.map((entry) => entry.box));
    for (const entry of entries) {
      expect(entry.staggered).toBe(false);
      expect(entry.maxWidth).toBe(192);
    }
  });

  it('prioritizes selected/hovered labels at full width without overlapping passive signs', () => {
    const layout = layoutWorldLabels({
      items: denseRowEntities.slice(0, 4).map((entity) => {
        const active = entity.id === 'place:project:veasel-553';
        return {
          entity,
          emphasized: active,
          isSign: !active,
          priority: active ? 3 : 0,
        };
      }),
      zoom: 16,
      pan: { x: 48, y: 80 },
      viewport: { width: 1200, height: 780 },
    });

    const selected = layout.get('place:project:veasel-553')!;
    expect(selected.staggered).toBe(false);
    expect(selected.maxWidth).toBe(192);
    expect(selected.top).toBe((4 + 3) * 16 + 2);
    assertNoOverlaps([...layout.values()].map((entry) => entry.box));
  });

  it('keeps edge-clamped labels non-overlapping inside a compact viewport', () => {
    const layout = layoutWorldLabels({
      items: denseRowEntities.slice(0, 4).map((entity) => ({ entity, isSign: true })),
      zoom: 32,
      pan: { x: -640, y: -120 },
      viewport: { width: 320, height: 240 },
    });

    const entries = [...layout.values()];
    assertNoOverlaps(entries.map((entry) => entry.box));
    for (const entry of entries) {
      const screenLeft = entry.box.left - 640;
      const screenRight = entry.box.right - 640;
      const screenTop = entry.box.top - 120;
      const screenBottom = entry.box.bottom - 120;
      expect(screenLeft).toBeGreaterThanOrEqual(7);
      expect(screenRight).toBeLessThanOrEqual(313);
      expect(screenTop).toBeGreaterThanOrEqual(8);
      expect(screenBottom).toBeLessThanOrEqual(232);
    }
  });
});

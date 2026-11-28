import type { LaidOutEntity } from './model/types';

const LABEL_EDGE_GUTTER = 8;
const LABEL_MAX_WIDTH = 192;
const LABEL_GAP_X = 6;
const LABEL_GAP_Y = 4;
const MIN_INLINE_WIDTH = 128;
const MIN_FALLBACK_WIDTH = 44;

export type WorldLabelPositionInput = {
  entity: Pick<LaidOutEntity, 'x' | 'y' | 'w' | 'h' | 'name'>;
  zoom: number;
  pan: { x: number; y: number };
  viewport: { width: number; height: number };
  detail?: string;
  emphasized?: boolean;
};

export type WorldLabelPosition = { left: number; top: number; maxWidth?: number };

export interface WorldLabelCandidate {
  entity: Pick<LaidOutEntity, 'id' | 'x' | 'y' | 'w' | 'h' | 'name' | 'kind'>;
  detail?: string;
  emphasized?: boolean;
  isSign?: boolean;
  /** Higher priority keeps its primary slot; hovered/selected > nearby > passive signs. */
  priority?: number;
}

export interface WorldLabelBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface WorldLabelLayoutEntry extends WorldLabelPosition {
  id: string;
  width: number;
  height: number;
  staggered: boolean;
  box: WorldLabelBox;
}

export interface WorldLabelLayoutInput {
  items: readonly WorldLabelCandidate[];
  zoom: number;
  pan: { x: number; y: number };
  viewport: { width: number; height: number };
}

/**
 * Keep floating destination plaques inside the visible map viewport while the
 * map itself pans underneath them. Width is estimated from the same pixel font
 * size used by the plaque; this avoids DOM measurements and layout churn.
 */
export function worldLabelPosition({
  entity,
  zoom,
  pan,
  viewport,
  detail = '',
  emphasized = false,
}: WorldLabelPositionInput): WorldLabelPosition {
  const worldLeft = (entity.x + entity.w / 2) * zoom;
  const worldTop = (entity.y + entity.h) * zoom + 2;
  if (viewport.width <= 0 || viewport.height <= 0) return { left: worldLeft, top: worldTop };

  const fontSize = emphasized ? clamp(zoom * 0.4, 9, 14) : clamp(zoom * 0.34, 7, 12);
  const maxWidth = Math.max(1, Math.min(LABEL_MAX_WIDTH, viewport.width - LABEL_EDGE_GUTTER * 2));
  const textWidth = Math.min(maxWidth, (entity.name.length + detail.length * 0.75) * fontSize * 0.6 + 12);
  const halfWidth = Math.min(viewport.width / 2, textWidth / 2 + LABEL_EDGE_GUTTER);
  const minX = halfWidth;
  const maxX = Math.max(minX, viewport.width - halfWidth);
  const screenX = worldLeft + pan.x;
  const clampedX = clamp(screenX, minX, maxX);

  const lines = detail ? 2 : 1;
  const labelHeight = fontSize * 1.3 * lines + 8;
  const minY = LABEL_EDGE_GUTTER;
  const maxY = Math.max(minY, viewport.height - labelHeight - LABEL_EDGE_GUTTER);
  const screenY = worldTop + pan.y;
  const clampedY = clamp(screenY, minY, maxY);

  return { left: clampedX - pan.x, top: clampedY - pan.y, maxWidth };
}

interface PreparedCandidate {
  candidate: WorldLabelCandidate;
  base: WorldLabelPosition;
  maxLimit: number;
  desiredWidth: number;
  height: number;
}

function estimateLabelMetrics(
  candidate: WorldLabelCandidate,
  zoom: number,
  maxLimit: number,
): { desiredWidth: number; height: number } {
  const detail = candidate.detail ?? '';
  const emphasized = Boolean(candidate.emphasized);
  const isSign = Boolean(candidate.isSign);
  const fontSize = emphasized
    ? clamp(zoom * 0.4, 9, 14)
    : isSign
      ? clamp(zoom * 0.3, 7, 10)
      : clamp(zoom * 0.34, 7, 12);
  // Silkscreen (`--font-display`) uses wide square pixel glyphs (~1.05em advance).
  const paddingX = emphasized ? 18 : 14;
  const nameWidth = candidate.entity.name.length * fontSize * 1.05;
  const detailWidth = detail ? detail.length * (fontSize * 0.82) * 0.65 : 0;
  const desiredWidth = Math.min(maxLimit, Math.max(28, Math.ceil(Math.max(nameWidth, detailWidth) + paddingX)));

  const lines = detail ? 2 : 1;
  const borderY = emphasized ? 4 : isSign ? 4 : 2;
  const pointerY = candidate.entity.kind === 'place' ? 4 : 0;
  const height = Math.ceil(fontSize * 1.3 * lines + 6 + borderY + pointerY);
  return { desiredWidth, height };
}

function boxFor(left: number, top: number, width: number, height: number): WorldLabelBox {
  return {
    left: left - width / 2,
    top,
    right: left + width / 2,
    bottom: top + height,
  };
}

function boxesOverlap(a: WorldLabelBox, b: WorldLabelBox, gapX = LABEL_GAP_X, gapY = LABEL_GAP_Y): boolean {
  return a.left < b.right + gapX && a.right + gapX > b.left && a.top < b.bottom + gapY && a.bottom + gapY > b.top;
}

function availableWidthAt(
  left: number,
  top: number,
  height: number,
  placed: readonly WorldLabelBox[],
  viewMinX: number | null,
  viewMaxX: number | null,
): number {
  let minLeftEdge = viewMinX ?? Number.NEGATIVE_INFINITY;
  let maxRightEdge = viewMaxX ?? Number.POSITIVE_INFINITY;
  const bottom = top + height;
  for (const box of placed) {
    if (!(top < box.bottom + LABEL_GAP_Y && bottom + LABEL_GAP_Y > box.top)) continue;
    if (left >= box.left - LABEL_GAP_X && left <= box.right + LABEL_GAP_X) return 0;
    if (box.right + LABEL_GAP_X < left) {
      minLeftEdge = Math.max(minLeftEdge, box.right + LABEL_GAP_X);
    } else if (box.left - LABEL_GAP_X > left) {
      maxRightEdge = Math.min(maxRightEdge, box.left - LABEL_GAP_X);
    }
  }
  const halfSpace = Math.min(left - minLeftEdge, maxRightEdge - left);
  return halfSpace > 0 ? Math.floor(halfSpace * 2) : 0;
}

function sameRowRightPeerCap(item: PreparedCandidate, allItems: readonly PreparedCandidate[]): number {
  let cap = item.maxLimit;
  for (const peer of allItems) {
    if (peer.candidate.entity.id === item.candidate.entity.id || peer.candidate.emphasized) continue;
    if (Math.abs(peer.base.top - item.base.top) > 4) continue;
    if (peer.base.left <= item.base.left) continue;
    const dx = peer.base.left - item.base.left;
    const bothFitInline = item.desiredWidth / 2 + peer.desiredWidth / 2 + LABEL_GAP_X <= dx;
    if (!bothFitInline && dx < MIN_INLINE_WIDTH + LABEL_GAP_X) {
      // Close neighbor will stagger to another vertical tier; skip reserving for it here.
      continue;
    }
    const fairBudget = Math.max(dx - LABEL_GAP_X, dx * 2 - peer.desiredWidth - 2 * LABEL_GAP_X);
    cap = Math.min(cap, Math.max(MIN_INLINE_WIDTH, Math.floor(fairBudget)));
  }
  return cap;
}

/**
 * Lay out all visible World entity plaques deterministically so adjacent place
 * signs never collide horizontally, while hovered/selected/nearby labels stay
 * crisp, full-width, and anchored on top.
 */
export function layoutWorldLabels({
  items,
  zoom,
  pan,
  viewport,
}: WorldLabelLayoutInput): Map<string, WorldLabelLayoutEntry> {
  const hasViewport = viewport.width > 0 && viewport.height > 0;
  const viewMinX = hasViewport ? LABEL_EDGE_GUTTER - pan.x : null;
  const viewMaxX = hasViewport ? viewport.width - LABEL_EDGE_GUTTER - pan.x : null;
  const viewMinY = hasViewport ? LABEL_EDGE_GUTTER - pan.y : null;
  const viewMaxY = hasViewport ? viewport.height - LABEL_EDGE_GUTTER - pan.y : null;

  const prepared: PreparedCandidate[] = items.map((candidate) => {
    const base = worldLabelPosition({
      entity: candidate.entity,
      zoom,
      pan,
      viewport,
      detail: candidate.detail,
      emphasized: candidate.emphasized,
    });
    const maxLimit = base.maxWidth ?? LABEL_MAX_WIDTH;
    const { desiredWidth, height } = estimateLabelMetrics(candidate, zoom, maxLimit);
    return { candidate, base, maxLimit, desiredWidth, height };
  });

  const ordered = [...prepared].sort((a, b) => {
    const emphDiff = (b.candidate.emphasized ? 1 : 0) - (a.candidate.emphasized ? 1 : 0);
    if (emphDiff !== 0) return emphDiff;
    const priorityDiff = (b.candidate.priority ?? 0) - (a.candidate.priority ?? 0);
    if (priorityDiff !== 0) return priorityDiff;
    if (a.base.top !== b.base.top) return a.base.top - b.base.top;
    if (a.base.left !== b.base.left) return a.base.left - b.base.left;
    return a.candidate.entity.id.localeCompare(b.candidate.entity.id);
  });

  const placedBoxes: WorldLabelBox[] = [];
  const result = new Map<string, WorldLabelLayoutEntry>();

  for (const item of ordered) {
    const { candidate, base, maxLimit, desiredWidth, height } = item;
    const stepY = height + LABEL_GAP_Y;

    if (candidate.emphasized) {
      let chosenTop = base.top;
      const candidateBox = boxFor(base.left, chosenTop, desiredWidth, height);
      if (placedBoxes.some((other) => boxesOverlap(candidateBox, other))) {
        const offsets = [stepY, -stepY, stepY * 2, -stepY * 2];
        for (const delta of offsets) {
          const nextTop = base.top + delta;
          if (viewMinY !== null && viewMaxY !== null && (nextTop < viewMinY || nextTop + height > viewMaxY)) {
            continue;
          }
          if (!placedBoxes.some((other) => boxesOverlap(boxFor(base.left, nextTop, desiredWidth, height), other))) {
            chosenTop = nextTop;
            break;
          }
        }
      }
      const box = boxFor(base.left, chosenTop, desiredWidth, height);
      placedBoxes.push(box);
      result.set(candidate.entity.id, {
        id: candidate.entity.id,
        left: base.left,
        top: chosenTop,
        maxWidth: base.maxWidth,
        width: desiredWidth,
        height,
        staggered: chosenTop !== base.top,
        box,
      });
      continue;
    }

    const peerCap = sameRowRightPeerCap(item, ordered);
    const tierCandidates = [base.top, base.top + stepY, base.top + stepY * 2, base.top - stepY, base.top + stepY * 3]
      .filter((top, index, all) => all.indexOf(top) === index)
      .filter((top) => viewMinY === null || viewMaxY === null || (top >= viewMinY && top + height <= viewMaxY));

    if (tierCandidates.length === 0) tierCandidates.push(base.top);

    const inlineTarget = Math.min(desiredWidth, MIN_INLINE_WIDTH);
    let chosen: { top: number; maxWidth: number; width: number } | null = null;
    let bestFallback: { top: number; maxWidth: number; width: number; score: number } | null = null;

    for (const top of tierCandidates) {
      const avail = availableWidthAt(base.left, top, height, placedBoxes, viewMinX, viewMaxX);
      const budget = Math.min(maxLimit, avail, peerCap);
      const width = Math.min(desiredWidth, budget);
      if (width >= inlineTarget) {
        chosen = { top, maxWidth: budget, width };
        break;
      }
      if (avail >= MIN_FALLBACK_WIDTH) {
        const score = width + (top === base.top ? 1 : 0);
        if (!bestFallback || score > bestFallback.score) {
          bestFallback = { top, maxWidth: Math.min(maxLimit, avail), width, score };
        }
      }
    }

    if (!chosen && bestFallback) {
      chosen = { top: bestFallback.top, maxWidth: bestFallback.maxWidth, width: bestFallback.width };
    }

    if (!chosen) {
      const fallbackTop = tierCandidates[0] ?? base.top;
      const avail = availableWidthAt(base.left, fallbackTop, height, placedBoxes, viewMinX, viewMaxX);
      const width = Math.max(24, Math.min(desiredWidth, avail > 0 ? avail : maxLimit));
      chosen = {
        top: fallbackTop,
        maxWidth: avail > 0 ? Math.min(maxLimit, avail) : maxLimit,
        width,
      };
    }

    const box = boxFor(base.left, chosen.top, chosen.width, height);
    placedBoxes.push(box);
    result.set(candidate.entity.id, {
      id: candidate.entity.id,
      left: base.left,
      top: chosen.top,
      maxWidth: chosen.maxWidth,
      width: chosen.width,
      height,
      staggered: chosen.top !== base.top,
      box,
    });
  }

  return result;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

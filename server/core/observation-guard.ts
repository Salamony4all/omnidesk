import type { CompiledElement, CompiledUiSnapshot } from '../../shared/types.ts';

export const SNAPSHOT_TTL_MS = 30_000;
export const ELEMENT_MOVE_TOLERANCE_PX = 24;

export function snapshotAgeMs(snapshot: CompiledUiSnapshot, now = Date.now()): number {
  const created = Date.parse(snapshot.timestamp);
  if (!Number.isFinite(created)) return Number.POSITIVE_INFINITY;
  return Math.max(0, now - created);
}

export function assertSnapshotFresh(
  snapshot: CompiledUiSnapshot | null | undefined,
  snapshotId: string,
  now = Date.now(),
): CompiledUiSnapshot {
  if (!snapshot) {
    throw new Error(
      `Snapshot ${snapshotId} is no longer retained. Compile the window again before acting.`,
    );
  }
  if (snapshotAgeMs(snapshot, now) > SNAPSHOT_TTL_MS) {
    throw new Error(
      `Snapshot ${snapshot.snapshot_id} is stale. Compile the window again before acting.`,
    );
  }
  return snapshot;
}

function centerOf(bounds: CompiledElement['bounds']): { x: number; y: number } {
  return {
    x: bounds.x + bounds.width / 2,
    y: bounds.y + bounds.height / 2,
  };
}

export function findLiveElementMatch(
  original: CompiledElement,
  live: CompiledUiSnapshot,
): CompiledElement | null {
  const candidates = live.elements.filter(
    (el) =>
      el.rawName === original.rawName &&
      el.controlType === original.controlType &&
      el.enabled !== false,
  );
  if (candidates.length === 0) return null;
  const origin = centerOf(original.bounds);
  let best: CompiledElement | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    const point = centerOf(candidate.bounds);
    const distance = Math.hypot(point.x - origin.x, point.y - origin.y);
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}

export function assertElementStillActionable(
  original: CompiledElement,
  live: CompiledUiSnapshot,
): CompiledElement {
  const match = findLiveElementMatch(original, live);
  if (!match) {
    throw new Error(
      `Element "${original.rawName || original.element_id}" from ${original.snapshot_id} is no longer on screen. Compile the window again before acting.`,
    );
  }
  const origin = centerOf(original.bounds);
  const current = centerOf(match.bounds);
  const moved = Math.hypot(current.x - origin.x, current.y - origin.y);
  if (moved > ELEMENT_MOVE_TOLERANCE_PX) {
    throw new Error(
      `Element "${original.rawName || original.element_id}" moved ${Math.round(moved)}px since ${original.snapshot_id}. Compile the window again before acting.`,
    );
  }
  return match;
}

export function pageCompiledSnapshot(
  snapshot: CompiledUiSnapshot,
  options: { offset?: number; limit?: number; query?: string } = {},
): CompiledUiSnapshot & {
  totalElements: number;
  offset: number;
  limit: number;
  complete: boolean;
} {
  const query = options.query?.trim().toLowerCase() ?? '';
  const filtered = query
    ? snapshot.elements.filter(
        (el) =>
          el.rawName.toLowerCase().includes(query) ||
          el.controlType.toLowerCase().includes(query) ||
          el.element_id.toLowerCase() === query,
      )
    : snapshot.elements;
  const offset = Math.max(0, Math.floor(options.offset ?? 0));
  const limit =
    options.limit === undefined
      ? filtered.length
      : Math.max(1, Math.min(200, Math.floor(options.limit)));
  const elements = filtered.slice(offset, offset + limit);
  return {
    ...snapshot,
    elements,
    totalElements: filtered.length,
    offset,
    limit,
    complete: offset + elements.length >= filtered.length,
  };
}

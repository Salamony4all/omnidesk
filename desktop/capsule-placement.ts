/**
 * Pure spatial placement engine for the floating OmniDesk micro-capsule.
 *
 * Kept inside `desktop/` so `desktop/tsconfig.json` compiles cleanly into
 * CommonJS `dist-electron/` without violating `rootDir: "."` or emitting
 * stray JS files into `shared/`.
 */

export interface CapsuleRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CapsulePoint {
  x: number;
  y: number;
}

export type CapsuleAnchorId =
  | 'top-right'
  | 'bottom-right'
  | 'top-left'
  | 'bottom-left'
  | 'mid-right'
  | 'mid-left'
  | 'top-center'
  | 'bottom-center';

export interface CapsulePlacementInput {
  workArea: CapsuleRect;
  capsuleSize: { width: number; height: number };
  margin?: { top?: number; right?: number; bottom?: number; left?: number };
  currentPos?: CapsulePoint | null;
  userPinned?: boolean;
  obstacles?: CapsuleRect[];
  focusPoints?: CapsulePoint[];
  focusClearance?: number;
  preferredAnchors?: CapsuleAnchorId[];
}

export interface CapsulePlacementResult {
  x: number;
  y: number;
  anchor: CapsuleAnchorId | 'pinned';
  dodged: boolean;
  overlapScore: number;
}

const DEFAULT_PREFERRED_ANCHORS: CapsuleAnchorId[] = [
  'top-right',
  'bottom-right',
  'top-left',
  'bottom-left',
  'mid-right',
  'mid-left',
  'top-center',
  'bottom-center',
];

export function clampCapsulePosition(
  pos: CapsulePoint,
  workArea: CapsuleRect,
  capsuleSize: { width: number; height: number },
  margin: { top?: number; right?: number; bottom?: number; left?: number } = {},
): CapsulePoint {
  const mTop = margin.top ?? 12;
  const mRight = margin.right ?? 12;
  const mBottom = margin.bottom ?? 12;
  const mLeft = margin.left ?? 12;

  const minX = workArea.x + mLeft;
  const maxX = Math.max(minX, workArea.x + workArea.width - capsuleSize.width - mRight);
  const minY = workArea.y + mTop;
  const maxY = Math.max(minY, workArea.y + workArea.height - capsuleSize.height - mBottom);

  return {
    x: Math.round(Math.min(maxX, Math.max(minX, pos.x))),
    y: Math.round(Math.min(maxY, Math.max(minY, pos.y))),
  };
}

export function rectOverlapArea(a: CapsuleRect, b: CapsuleRect): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  if (x2 <= x1 || y2 <= y1) return 0;
  return (x2 - x1) * (y2 - y1);
}

export function distancePointToRect(pt: CapsulePoint, rect: CapsuleRect): number {
  const dx = Math.max(rect.x - pt.x, 0, pt.x - (rect.x + rect.width));
  const dy = Math.max(rect.y - pt.y, 0, pt.y - (rect.y + rect.height));
  return Math.hypot(dx, dy);
}

export function isPositionNearFocus(
  pos: CapsulePoint,
  capsuleSize: { width: number; height: number },
  focusPoints: CapsulePoint[],
  clearance = 136,
): boolean {
  if (!focusPoints.length) return false;
  const rect: CapsuleRect = {
    x: pos.x,
    y: pos.y,
    width: capsuleSize.width,
    height: capsuleSize.height,
  };
  return focusPoints.some((pt) => distancePointToRect(pt, rect) < clearance);
}

export function buildCandidateAnchors(
  workArea: CapsuleRect,
  capsuleSize: { width: number; height: number },
  margin: { top?: number; right?: number; bottom?: number; left?: number } = {},
): Array<{ id: CapsuleAnchorId; x: number; y: number }> {
  const mTop = margin.top ?? 12;
  const mRight = margin.right ?? 12;
  const mBottom = margin.bottom ?? 12;
  const mLeft = margin.left ?? 12;

  const leftX = workArea.x + mLeft;
  const rightX = Math.max(leftX, workArea.x + workArea.width - capsuleSize.width - mRight);
  const centerX = Math.round(
    Math.min(rightX, Math.max(leftX, workArea.x + (workArea.width - capsuleSize.width) / 2)),
  );

  const topY = workArea.y + mTop;
  const bottomY = Math.max(topY, workArea.y + workArea.height - capsuleSize.height - mBottom);
  const midY = Math.round(
    Math.min(bottomY, Math.max(topY, workArea.y + (workArea.height - capsuleSize.height) / 2)),
  );

  return [
    { id: 'top-right', x: Math.round(rightX), y: Math.round(topY) },
    { id: 'bottom-right', x: Math.round(rightX), y: Math.round(bottomY) },
    { id: 'top-left', x: Math.round(leftX), y: Math.round(topY) },
    { id: 'bottom-left', x: Math.round(leftX), y: Math.round(bottomY) },
    { id: 'mid-right', x: Math.round(rightX), y: midY },
    { id: 'mid-left', x: Math.round(leftX), y: midY },
    { id: 'top-center', x: centerX, y: Math.round(topY) },
    { id: 'bottom-center', x: centerX, y: Math.round(bottomY) },
  ];
}

export function snapDraggedPosition(
  pos: CapsulePoint,
  workArea: CapsuleRect,
  capsuleSize: { width: number; height: number },
  margin: { top?: number; right?: number; bottom?: number; left?: number } = {},
  snapThreshold = 24,
): CapsulePoint {
  const clamped = clampCapsulePosition(pos, workArea, capsuleSize, margin);
  const mTop = margin.top ?? 12;
  const mRight = margin.right ?? 12;
  const mBottom = margin.bottom ?? 12;
  const mLeft = margin.left ?? 12;

  const minX = workArea.x + mLeft;
  const maxX = Math.max(minX, workArea.x + workArea.width - capsuleSize.width - mRight);
  const minY = workArea.y + mTop;
  const maxY = Math.max(minY, workArea.y + workArea.height - capsuleSize.height - mBottom);

  let x = clamped.x;
  let y = clamped.y;

  if (Math.abs(x - minX) <= snapThreshold) x = minX;
  else if (Math.abs(x - maxX) <= snapThreshold) x = maxX;

  if (Math.abs(y - minY) <= snapThreshold) y = minY;
  else if (Math.abs(y - maxY) <= snapThreshold) y = maxY;

  return { x: Math.round(x), y: Math.round(y) };
}

export function chooseBestCapsulePosition(
  input: CapsulePlacementInput,
): CapsulePlacementResult {
  const {
    workArea,
    capsuleSize,
    margin = {},
    currentPos = null,
    userPinned = false,
    obstacles = [],
    focusPoints = [],
    focusClearance = 136,
    preferredAnchors = DEFAULT_PREFERRED_ANCHORS,
  } = input;

  const capsuleArea = Math.max(1, capsuleSize.width * capsuleSize.height);

  if (userPinned && currentPos) {
    const clampedCurrent = clampCapsulePosition(currentPos, workArea, capsuleSize, margin);
    const collidesFocus = isPositionNearFocus(
      clampedCurrent,
      capsuleSize,
      focusPoints,
      focusClearance,
    );
    if (!collidesFocus) {
      return {
        x: clampedCurrent.x,
        y: clampedCurrent.y,
        anchor: 'pinned',
        dodged: false,
        overlapScore: 0,
      };
    }
  }

  const candidates = buildCandidateAnchors(workArea, capsuleSize, margin);
  const rankMap = new Map<CapsuleAnchorId, number>();
  preferredAnchors.forEach((id, idx) => rankMap.set(id, idx));

  const currentClamped = currentPos
    ? clampCapsulePosition(currentPos, workArea, capsuleSize, margin)
    : null;
  const diag = Math.max(1, Math.hypot(workArea.width, workArea.height));

  let bestCandidate = candidates[0];
  let bestScore = Infinity;
  let bestOverlapRatio = 0;

  for (const cand of candidates) {
    const rect: CapsuleRect = {
      x: cand.x,
      y: cand.y,
      width: capsuleSize.width,
      height: capsuleSize.height,
    };

    let totalOverlap = 0;
    for (const obs of obstacles) {
      if (obs.width <= 0 || obs.height <= 0) continue;
      totalOverlap += rectOverlapArea(rect, obs);
    }
    const overlapRatio = Math.min(3, totalOverlap / capsuleArea);
    let score = overlapRatio * 1000;

    for (const pt of focusPoints) {
      const dist = distancePointToRect(pt, rect);
      if (dist < focusClearance) {
        const proximity = (focusClearance - dist) / focusClearance;
        score += 2400 * proximity * proximity + 600;
      } else {
        score += Math.max(0, 80 - (dist / diag) * 80);
      }
    }

    const prefRank = rankMap.get(cand.id) ?? preferredAnchors.length;
    score += prefRank * 14;

    if (currentClamped) {
      const moveDist = Math.hypot(cand.x - currentClamped.x, cand.y - currentClamped.y);
      score += (moveDist / diag) * 65;
    }

    if (score < bestScore) {
      bestScore = score;
      bestCandidate = cand;
      bestOverlapRatio = overlapRatio;
    }
  }

  const dodged =
    Boolean(currentClamped) &&
    focusPoints.length > 0 &&
    isPositionNearFocus(currentClamped!, capsuleSize, focusPoints, focusClearance) &&
    (Math.abs(bestCandidate.x - currentClamped!.x) > 8 ||
      Math.abs(bestCandidate.y - currentClamped!.y) > 8);

  return {
    x: bestCandidate.x,
    y: bestCandidate.y,
    anchor: bestCandidate.id,
    dodged,
    overlapScore: Number(bestOverlapRatio.toFixed(3)),
  };
}

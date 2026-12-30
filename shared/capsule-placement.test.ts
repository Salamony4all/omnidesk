import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chooseBestCapsulePosition,
  clampCapsulePosition,
  distancePointToRect,
  isPositionNearFocus,
  rectOverlapArea,
  snapDraggedPosition,
} from './capsule-placement';

const DESKTOP_WORK_AREA = { x: 0, y: 0, width: 1440, height: 900 };
const MICRO_SIZE = { width: 256, height: 38 };

test('chooseBestCapsulePosition picks uncluttered top-right by default when canvas is empty', () => {
  const result = chooseBestCapsulePosition({
    workArea: DESKTOP_WORK_AREA,
    capsuleSize: MICRO_SIZE,
    margin: { top: 14, right: 14, bottom: 14, left: 14 },
  });
  assert.equal(result.anchor, 'top-right');
  assert.equal(result.x, 1440 - 256 - 14);
  assert.equal(result.y, 14);
  assert.equal(result.dodged, false);
});

test('chooseBestCapsulePosition avoids UI obstacles like top header and bottom composer', () => {
  const result = chooseBestCapsulePosition({
    workArea: DESKTOP_WORK_AREA,
    capsuleSize: MICRO_SIZE,
    margin: { top: 12, right: 12, bottom: 12, left: 12 },
    obstacles: [
      // Full-width top header bar
      { x: 0, y: 0, width: 1440, height: 64 },
      // Bottom-right widget
      { x: 1100, y: 800, width: 340, height: 100 },
    ],
  });
  // Top-right and bottom-right are both obstructed; should pick an uncluttered slot (e.g. bottom-left)
  assert.equal(result.overlapScore, 0);
  assert.notEqual(result.anchor, 'top-right');
  assert.notEqual(result.anchor, 'top-left');
  assert.notEqual(result.anchor, 'bottom-right');
});

test('chooseBestCapsulePosition smoothly dodges when an AI click lands near the capsule', () => {
  const startPos = { x: 1440 - 256 - 12, y: 12 }; // currently at top-right
  const result = chooseBestCapsulePosition({
    workArea: DESKTOP_WORK_AREA,
    capsuleSize: MICRO_SIZE,
    currentPos: startPos,
    userPinned: true,
    focusPoints: [{ x: 1300, y: 35 }], // AI clicking right under top-right capsule!
    focusClearance: 140,
  });

  assert.equal(result.dodged, true);
  assert.notEqual(result.anchor, 'top-right');
  assert.equal(
    isPositionNearFocus({ x: result.x, y: result.y }, MICRO_SIZE, [{ x: 1300, y: 35 }], 140),
    false,
  );
});

test('chooseBestCapsulePosition preserves user-pinned spot when AI focus is far away', () => {
  const pinnedPos = { x: 420, y: 180 };
  const result = chooseBestCapsulePosition({
    workArea: DESKTOP_WORK_AREA,
    capsuleSize: MICRO_SIZE,
    currentPos: pinnedPos,
    userPinned: true,
    focusPoints: [{ x: 1200, y: 780 }],
    focusClearance: 140,
  });

  assert.equal(result.anchor, 'pinned');
  assert.equal(result.x, 420);
  assert.equal(result.y, 180);
  assert.equal(result.dodged, false);
});

test('snapDraggedPosition clamps within safe viewport bounds and magnetically snaps near edges', () => {
  // Dropped slightly off-screen left & very close to top margin
  const snapped = snapDraggedPosition(
    { x: -40, y: 20 },
    { x: 0, y: 0, width: 390, height: 844 },
    { width: 220, height: 36 },
    { top: 12, right: 12, bottom: 12, left: 12 },
    24,
  );
  assert.equal(snapped.x, 12);
  assert.equal(snapped.y, 12);

  // Dropped in middle of screen -> stays freely where user dropped it
  const freeDrop = snapDraggedPosition(
    { x: 95, y: 320 },
    { x: 0, y: 0, width: 390, height: 844 },
    { width: 220, height: 36 },
    { top: 12, right: 12, bottom: 12, left: 12 },
    24,
  );
  assert.equal(freeDrop.x, 95);
  assert.equal(freeDrop.y, 320);
});

test('geometry helpers compute exact overlap area, point distance, and clamping', () => {
  assert.equal(
    rectOverlapArea(
      { x: 0, y: 0, width: 100, height: 50 },
      { x: 50, y: 25, width: 100, height: 50 },
    ),
    50 * 25,
  );
  assert.equal(
    rectOverlapArea(
      { x: 0, y: 0, width: 40, height: 40 },
      { x: 100, y: 100, width: 40, height: 40 },
    ),
    0,
  );
  assert.equal(
    distancePointToRect({ x: 50, y: 25 }, { x: 0, y: 0, width: 100, height: 50 }),
    0,
  );
  assert.equal(
    distancePointToRect({ x: 130, y: 25 }, { x: 0, y: 0, width: 100, height: 50 }),
    30,
  );
  const clamped = clampCapsulePosition(
    { x: 9999, y: -50 },
    DESKTOP_WORK_AREA,
    MICRO_SIZE,
    { top: 10, right: 10, bottom: 10, left: 10 },
  );
  assert.equal(clamped.x, 1440 - 256 - 10);
  assert.equal(clamped.y, 10);
});

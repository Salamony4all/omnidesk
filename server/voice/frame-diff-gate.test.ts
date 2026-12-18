import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AdaptiveFrameGate,
  computeCubicBezierTrajectory,
  computeFrameDeltaScore,
  LIVE_VIDEO_TOKENS_PER_FRAME,
} from './frame-diff-gate.ts';

test('AdaptiveFrameGate sends first frame, skips unchanged/throttled frames, and tracks saved tokens', () => {
  const gate = new AdaptiveFrameGate({
    minIntervalMs: 1000,
    changeThreshold: 0.03,
    resolution: 'low',
    heartbeatIntervalMs: 0,
  });

  const frameA = Buffer.alloc(4096, 40);
  const frameB = Buffer.alloc(4096, 40); // identical
  const frameC = Buffer.alloc(4096, 210); // major screen change

  const d1 = gate.evaluate(frameA, 1000);
  assert.equal(d1.shouldSend, true);
  assert.equal(d1.reason, 'initial');

  // Within 1 FPS throttle window -> skipped
  const d2 = gate.evaluate(frameC, 1500);
  assert.equal(d2.shouldSend, false);
  assert.equal(d2.reason, 'throttled');

  // After 1s, identical frame -> skipped (0 tokens!)
  const d3 = gate.evaluate(frameB, 2200);
  assert.equal(d3.shouldSend, false);
  assert.equal(d3.reason, 'unchanged');

  // After 1s, significantly changed frame -> transmitted
  const d4 = gate.evaluate(frameC, 2500);
  assert.equal(d4.shouldSend, true);
  assert.equal(d4.reason, 'changed');
  assert.ok(d4.deltaScore > 0.4);

  const stats = gate.getStats();
  assert.equal(stats.framesEvaluated, 4);
  assert.equal(stats.framesSent, 2);
  assert.equal(stats.framesSkipped, 2);
  assert.equal(stats.estimatedTokens, 2 * LIVE_VIDEO_TOKENS_PER_FRAME.low);
  assert.equal(stats.savedTokens, 2 * LIVE_VIDEO_TOKENS_PER_FRAME.low);
});

test('computeFrameDeltaScore returns 0 for identical vectors and positive bounded delta for changes', () => {
  const v1 = new Uint8Array([10, 20, 30, 40]);
  const v2 = new Uint8Array([10, 20, 30, 40]);
  const v3 = new Uint8Array([250, 240, 230, 220]);

  assert.equal(computeFrameDeltaScore(v1, v2, 1000, 1000), 0);
  const score = computeFrameDeltaScore(v1, v3, 1000, 1400);
  assert.ok(score > 0.5 && score <= 1);
});

test('computeCubicBezierTrajectory produces smooth endpoints and monotonic progression', () => {
  const pts = computeCubicBezierTrajectory({
    startX: 100,
    startY: 200,
    endX: 700,
    endY: 500,
    steps: 12,
  });

  assert.equal(pts.length, 13);
  assert.deepEqual(pts[0], { x: 100, y: 200 });
  assert.deepEqual(pts[pts.length - 1], { x: 700, y: 500 });
  // Midpoint lies smoothly between start and end
  assert.ok(pts[6].x > 250 && pts[6].x < 550);
  assert.ok(pts[6].y > 250 && pts[6].y < 450);
});

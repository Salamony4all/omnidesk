import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeFrameHash,
  estimateBase64Bytes,
  estimateVisionTokensForImage,
  VisionDeltaTracker,
} from './vision-optimizer.ts';

describe('vision-optimizer', () => {
  it('produces stable deterministic hashes for identical frames and distinct hashes for changed frames', () => {
    const frameA = Buffer.from('frame-pixels-alpha-1234567890').toString('base64');
    const frameB = Buffer.from('frame-pixels-beta-1234567890').toString('base64');

    const hashA1 = computeFrameHash(frameA);
    const hashA2 = computeFrameHash(frameA);
    const hashB = computeFrameHash(frameB);

    assert.equal(hashA1.length, 24);
    assert.equal(hashA1, hashA2);
    assert.notEqual(hashA1, hashB);
  });

  it('estimates base64 byte sizes accurately', () => {
    const raw = Buffer.alloc(12_345, 7);
    const b64 = raw.toString('base64');
    assert.equal(estimateBase64Bytes(b64), 12_345);
    assert.equal(estimateBase64Bytes(''), 0);
  });

  it('deduplicates unchanged consecutive frames and tracks saved bytes and tokens', () => {
    const tracker = new VisionDeltaTracker();
    const img1 = Buffer.alloc(50_000, 1).toString('base64');
    const img2 = Buffer.alloc(50_000, 2).toString('base64');

    const d1 = tracker.evaluateStepFrame({
      base64: img1,
      previousHash: null,
      enabled: true,
    });
    assert.equal(d1.shouldUpload, true);
    assert.equal(d1.reason, 'initial_or_changed');

    const d2 = tracker.evaluateStepFrame({
      base64: img1,
      previousHash: d1.frameHash,
      enabled: true,
    });
    assert.equal(d2.shouldUpload, false);
    assert.equal(d2.reason, 'unchanged_frame');
    assert.equal(d2.savedBytes, 50_000);
    assert.equal(d2.savedTokens, estimateVisionTokensForImage(50_000));
    assert.ok(d2.savedTokens >= 258);

    const d3 = tracker.evaluateStepFrame({
      base64: img2,
      previousHash: d2.frameHash,
      enabled: true,
    });
    assert.equal(d3.shouldUpload, true);
    assert.equal(d3.reason, 'initial_or_changed');

    const stats = tracker.getStats();
    assert.equal(stats.framesEvaluated, 3);
    assert.equal(stats.framesUploaded, 2);
    assert.equal(stats.framesDeduplicated, 1);
    assert.equal(stats.bytesSaved, 50_000);
    assert.equal(stats.estimatedTokensSaved, d2.savedTokens);
  });

  it('always uploads when deduplication is disabled or forceUpload is set', () => {
    const tracker = new VisionDeltaTracker();
    const img = Buffer.alloc(30_000, 9).toString('base64');
    const hash = computeFrameHash(img);

    const disabledDecision = tracker.evaluateStepFrame({
      base64: img,
      previousHash: hash,
      enabled: false,
    });
    assert.equal(disabledDecision.shouldUpload, true);
    assert.equal(disabledDecision.reason, 'dedup_disabled');

    const forcedDecision = tracker.evaluateStepFrame({
      base64: img,
      previousHash: hash,
      enabled: true,
      forceUpload: true,
    });
    assert.equal(forcedDecision.shouldUpload, true);
    assert.equal(tracker.getStats().framesDeduplicated, 0);
  });
});

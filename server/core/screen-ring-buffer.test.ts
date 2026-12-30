import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DesktopSnapshot } from '../../shared/types.ts';
import {
  ScreenRingBuffer,
  computeScreenBufferSchedule,
  wantsTemporalScreenHistory,
} from './screen-ring-buffer.ts';
import { SettingsStore } from './settings-store.ts';

function makeFrameBytes(fillByte: number, extraLen = 0): string {
  const buf = Buffer.alloc(1024 + extraLen, fillByte);
  // Vary bytes across the payload so strided vectors differ distinctly per frame
  for (let i = 0; i < buf.length; i += 1) {
    buf[i] = (fillByte + (i % 13)) & 0xff;
  }
  return `data:image/jpeg;base64,${buf.toString('base64')}`;
}

function makeSnapshot(windowTitle: string, fillByte: number, extraLen = 0): DesktopSnapshot {
  return {
    timestamp: new Date().toISOString(),
    environment: 'packaged-exe',
    activeWindow: windowTitle,
    windows: [
      { title: windowTitle, processName: 'app.exe', pid: 100, focused: true },
    ],
    uiTree: [],
    screenshotDataUrl: makeFrameBytes(fillByte, extraLen),
    screenshotSize: { width: 1280, height: 720 },
    resolution: { width: 1920, height: 1080 },
  };
}

test('ScreenRingBuffer skips identical idle frames, retains changed frames, and enforces maxFrames + TTL', () => {
  const buf = new ScreenRingBuffer({ maxFrames: 3, maxAgeMs: 20_000, minIntervalMs: 1000 });
  const t0 = 1_000_000;

  // Frame 1 stored immediately
  const r1 = buf.ingest(makeSnapshot('VS Code', 20), { nowMs: t0 });
  assert.equal(r1.stored, true);
  assert.equal(buf.getStatus(t0).frameCount, 1);

  // Bit-identical idle frame skipped (0 idle tokens / zero duplicate RAM churn)
  const rDup = buf.ingest(makeSnapshot('VS Code', 20), { nowMs: t0 + 2000 });
  assert.equal(rDup.stored, false);
  assert.equal(buf.getStatus(t0 + 2000).frameCount, 1);
  assert.ok(buf.getStatus(t0 + 2000).framesSkippedIdle >= 1);

  // Distinct frames fill ring up to maxFrames = 3 and evict oldest
  assert.equal(buf.ingest(makeSnapshot('Chrome', 90, 200), { nowMs: t0 + 4000 }).stored, true);
  assert.equal(buf.ingest(makeSnapshot('Terminal', 180, 400), { nowMs: t0 + 6000 }).stored, true);
  assert.equal(buf.ingest(makeSnapshot('Explorer', 240, 600), { nowMs: t0 + 8000 }).stored, true);

  const status = buf.getStatus(t0 + 8000);
  assert.equal(status.frameCount, 3);
  assert.equal(buf.getFreshLatest(3000, t0 + 9000)?.activeWindow, 'Explorer');
  assert.equal(buf.getFreshLatest(3000, t0 + 13_000), null, 'Frame older than fresh threshold returns null');

  // TTL expires frames older than 20s cleanly
  assert.equal(buf.getStatus(t0 + 35_000).frameCount, 0);
});

test('wantsTemporalScreenHistory triggers multi-frame recall only for temporal questions and keeps normal prompts at 0 extra tokens', () => {
  assert.equal(wantsTemporalScreenHistory('what just happened?'), true);
  assert.equal(wantsTemporalScreenHistory('what was that error that flashed a second ago?'), true);
  assert.equal(wantsTemporalScreenHistory('compare this with the previous screen'), true);
  assert.equal(wantsTemporalScreenHistory('that popup disappeared before I could read it'), true);

  assert.equal(wantsTemporalScreenHistory('hi'), false);
  assert.equal(wantsTemporalScreenHistory('summarize this page'), false);
  assert.equal(wantsTemporalScreenHistory('open notepad and write hello'), false);

  const buf = new ScreenRingBuffer({ maxFrames: 4, maxAgeMs: 45_000, minIntervalMs: 1000 });
  const t0 = 2_000_000;
  buf.ingest(makeSnapshot('VS Code', 10), { nowMs: t0 });
  buf.ingest(makeSnapshot('Error Dialog', 110, 300), { nowMs: t0 + 2000 });
  buf.ingest(makeSnapshot('Chrome', 220, 600), { nowMs: t0 + 4000 });

  // Normal prompt: 0 prior frames attached (zero extra image tokens!)
  const normal = buf.selectContextForPrompt('summarize what is on my screen', t0 + 5000);
  assert.equal(normal.latestFrame?.activeWindow, 'Chrome');
  assert.equal(normal.priorFrames.length, 0);
  assert.equal(normal.usedTemporalHistory, false);
  assert.match(normal.timelineText, /VS Code -> .*Error Dialog -> .*Chrome/);

  // Temporal prompt: attaches up to 2 prior changed frames before latest
  const temporal = buf.selectContextForPrompt('what just popped up a second ago?', t0 + 5000);
  assert.equal(temporal.latestFrame?.activeWindow, 'Chrome');
  assert.equal(temporal.usedTemporalHistory, true);
  assert.deepEqual(
    temporal.priorFrames.map((f) => f.activeWindow),
    ['VS Code', 'Error Dialog'],
  );

  // clear() wipes RAM immediately
  buf.clear();
  assert.equal(buf.getStatus(t0 + 6000).frameCount, 0);
});

test('SettingsStore persists opt-in localScreenBufferEnabled and disables it when NO_VISION is enabled', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omnidesk-settings-buf-'));
  try {
    const store = new SettingsStore(dir);
    assert.equal(store.get().localScreenBufferEnabled, false);
    assert.equal(store.get().localScreenBufferMaxFrames, 4);

    store.update({ localScreenBufferEnabled: true, localScreenBufferMaxFrames: 6 });
    const reloaded = new SettingsStore(dir).get();
    assert.equal(reloaded.localScreenBufferEnabled, true);
    assert.equal(reloaded.localScreenBufferMaxFrames, 6);

    // Turning on NO_VISION forces localScreenBufferEnabled off
    store.update({ noVision: true, localScreenBufferEnabled: true });
    assert.equal(store.get().localScreenBufferEnabled, false);

    // Clamps maxFrames into [2, 8]
    store.update({ noVision: false, localScreenBufferEnabled: true, localScreenBufferMaxFrames: 99 });
    assert.equal(store.get().localScreenBufferMaxFrames, 8);

    // Fresh store defaults to Live Voice unmuted (interactive voice speaks; typed chat turns stay muted)
    // and selects highest-limit gemini-live-1 model
    assert.equal(store.get().voice.defaultMode, 'live');
    assert.equal(store.get().voice.liveOutputMuted, false);
    assert.equal(store.get().voice.liveModel, 'gemini-live-1');

    // Explicit user mute persists across reloads once migrated
    store.update({ voice: { ...store.get().voice, liveOutputMuted: true } });
    assert.equal(new SettingsStore(dir).get().voice.liveOutputMuted, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('SettingsStore migrates legacy ptt/gemini-4-live settings once to unmuted gemini-live-1 Live Voice', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omnidesk-voice-migrate-'));
  try {
    fs.writeFileSync(
      path.join(dir, 'settings.json'),
      JSON.stringify({
        voice: {
          defaultMode: 'ptt',
          liveModel: 'gemini-4-live',
          idleTimeoutSec: 60,
          voiceName: 'Zephyr',
          liveOutputMuted: true,
          muteDefaultMigrated: true,
        },
      }),
      'utf8',
    );
    const store = new SettingsStore(dir);
    assert.equal(store.get().voice.defaultMode, 'live');
    assert.equal(store.get().voice.liveOutputMuted, false);
    assert.equal(store.get().voice.liveModel, 'gemini-live-1');

    // After migration, explicitly muting or choosing gemini-4-live persists on reload
    store.update({
      voice: { ...store.get().voice, liveOutputMuted: true, liveModel: 'gemini-4-live' },
    });
    assert.equal(new SettingsStore(dir).get().voice.liveOutputMuted, true);
    assert.equal(new SettingsStore(dir).get().voice.liveModel, 'gemini-4-live');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('computeScreenBufferSchedule backs off on static screens and pauses completely when idle or locked', () => {
  // Active changing screen -> 3s cadence
  assert.deepEqual(
    computeScreenBufferSchedule({
      systemIdleSeconds: 5,
      screenLocked: false,
      systemSuspended: false,
      consecutiveUnchangedTicks: 0,
      activeController: 'idle',
    }),
    { shouldCapture: true, nextDelayMs: 3_000, shouldClearRam: false, reason: 'active' },
  );

  // Static screen -> 6s then 10s backoff
  assert.equal(
    computeScreenBufferSchedule({
      systemIdleSeconds: 10,
      consecutiveUnchangedTicks: 3,
      activeController: 'idle',
    }).nextDelayMs,
    6_000,
  );
  assert.equal(
    computeScreenBufferSchedule({
      systemIdleSeconds: 10,
      consecutiveUnchangedTicks: 6,
      activeController: 'idle',
    }).nextDelayMs,
    10_000,
  );

  // User away (>= 90s idle) -> 0 captures
  const idleDecision = computeScreenBufferSchedule({
    systemIdleSeconds: 120,
    consecutiveUnchangedTicks: 0,
    activeController: 'idle',
  });
  assert.equal(idleDecision.shouldCapture, false);
  assert.equal(idleDecision.reason, 'user_idle');

  // Screen locked or laptop asleep -> 0 captures AND wipe RAM
  const lockedDecision = computeScreenBufferSchedule({
    systemIdleSeconds: 0,
    screenLocked: true,
    consecutiveUnchangedTicks: 0,
    activeController: 'idle',
  });
  assert.equal(lockedDecision.shouldCapture, false);
  assert.equal(lockedDecision.shouldClearRam, true);
  assert.equal(lockedDecision.reason, 'locked_or_suspended');

  // Foreground automation active -> never compete with capture
  const busyDecision = computeScreenBufferSchedule({
    systemIdleSeconds: 0,
    consecutiveUnchangedTicks: 0,
    activeController: 'mcp_host',
  });
  assert.equal(busyDecision.shouldCapture, false);
  assert.equal(busyDecision.reason, 'controller_busy');
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { compilePhoneSnapshot, type PhoneCompiledSnapshot } from './phone-observation.ts';
import { executePhoneHomeShortcutTap } from './phone-shortcut-runner.ts';

function makeSnapshot(
  activeApp: string,
  items: Array<{ name: string; x: number; y: number; w?: number; h?: number; clickable?: boolean }>,
): PhoneCompiledSnapshot {
  return compilePhoneSnapshot({
    activeApp,
    launcherApp: 'com.google.android.apps.nexuslauncher',
    width: 1080,
    height: 2400,
    source: 'phone_bridge',
    nodes: items.map((item) => ({
      text: item.name,
      desc: '',
      viewId: '',
      className: 'android.widget.TextView',
      bounds: { x: item.x, y: item.y, width: item.w ?? 180, height: item.h ?? 180 },
      clickable: item.clickable !== false,
      longClickable: false,
      editable: false,
      scrollable: false,
      password: false,
      enabled: true,
    })),
  });
}

test('wakes phone, returns home, clicks shortcut node, and verifies launcher exit', async () => {
  let screenSeq = 0;
  const snapshots = [
    makeSnapshot('com.omnidesk.phone', [{ name: 'OmniDesk', x: 100, y: 100 }]),
    makeSnapshot('com.google.android.apps.nexuslauncher', [{ name: 'YT Music', x: 200, y: 600 }]),
    makeSnapshot('com.brave.browser_beta', [{ name: 'YouTube Music', x: 100, y: 200 }]),
  ];
  let lastSnap: PhoneCompiledSnapshot | null = null;
  const events: string[] = [];

  const result = await executePhoneHomeShortcutTap('YT Music', {
    hasBridge: () => true,
    refreshPhoneControlStatus: async () => ({ screenOn: false }),
    wakePhone: async () => {
      events.push('wake');
    },
    observePhoneScreen: async () => {
      lastSnap = snapshots[Math.min(screenSeq, snapshots.length - 1)];
      screenSeq += 1;
      return { ok: true };
    },
    getLastSnapshot: () => lastSnap,
    executePhoneAction: async (input) => {
      events.push(`action:${input.action}:${input.key ?? input.direction ?? `${input.x},${input.y}`}`);
      return { ok: true, action: input.action, summary: 'ok' };
    },
    performNodeClick: async (input) => {
      events.push(`node:${input.name}`);
      return { ok: true };
    },
    actorLabel: 'test',
    waitMs: async () => {},
  });

  assert.equal(result.ok, true);
  assert.match(result.summary, /YT Music/);
  assert.deepEqual(events, ['wake', 'action:key:HOME', 'node:YT Music']);
});

test('sweeps home pages and falls back from node click to center tap and icon tap above caption', async () => {
  let screenSeq = 0;
  const page1 = makeSnapshot('com.google.android.apps.nexuslauncher', [{ name: 'Maps', x: 100, y: 500 }]);
  const page2 = makeSnapshot('com.google.android.apps.nexuslauncher', [
    { name: 'Liked Music', x: 400, y: 900, w: 180, h: 60 },
  ]);
  const snapshots = [
    page1, // initial
    page1, // 2nd HOME
    page2, // after swipe left
    page2, // after node click stayed in launcher
    page2, // after center tap stayed in launcher
    makeSnapshot('com.brave.browser_beta', [{ name: 'Liked Music', x: 50, y: 50 }]), // after icon-above-caption tap
  ];
  let lastSnap: PhoneCompiledSnapshot | null = null;
  const taps: Array<{ x: number; y: number }> = [];

  const result = await executePhoneHomeShortcutTap('Liked Music', {
    hasBridge: () => true,
    refreshPhoneControlStatus: async () => ({ screenOn: true }),
    wakePhone: async () => {},
    observePhoneScreen: async () => {
      lastSnap = snapshots[Math.min(screenSeq, snapshots.length - 1)];
      screenSeq += 1;
      return { ok: true };
    },
    getLastSnapshot: () => lastSnap,
    executePhoneAction: async (input) => {
      if (input.action === 'tap' && typeof input.x === 'number' && typeof input.y === 'number') {
        taps.push({ x: input.x, y: input.y });
      }
      return { ok: true, action: input.action, summary: 'ok' };
    },
    performNodeClick: async () => ({ ok: true }),
    actorLabel: 'test',
    waitMs: async () => {},
  });

  assert.equal(result.ok, true);
  assert.equal(taps.length, 2);
  assert.ok(taps[1].y < taps[0].y, 'icon-above-caption tap should be higher than caption center');
});

test('returns ok:false when shortcut is not found across launcher pages', async () => {
  const emptyPage = makeSnapshot('com.google.android.apps.nexuslauncher', [{ name: 'Clock', x: 100, y: 200 }]);
  let lastSnap: PhoneCompiledSnapshot | null = null;

  const result = await executePhoneHomeShortcutTap('Missing Shortcut', {
    hasBridge: () => true,
    refreshPhoneControlStatus: async () => ({ screenOn: true }),
    wakePhone: async () => {},
    observePhoneScreen: async () => {
      lastSnap = emptyPage;
      return { ok: true };
    },
    getLastSnapshot: () => lastSnap,
    executePhoneAction: async (input) => ({ ok: true, action: input.action, summary: 'ok' }),
    performNodeClick: async () => ({ ok: false }),
    actorLabel: 'test',
    waitMs: async () => {},
  });

  assert.equal(result.ok, false);
  assert.match(result.error || '', /Could not find/);
});

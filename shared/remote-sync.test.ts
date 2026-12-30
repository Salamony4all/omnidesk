import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRemoteModelSyncPayload,
  buildRemoteSettingsSyncPayload,
  reconcileSyncedTheme,
  REMOTE_REALTIME_FORWARDED_EVENT_SET,
} from './remote-sync.ts';

test('REMOTE_REALTIME_FORWARDED_EVENT_SET includes all paired PC-Phone sync events for WS and SSE parity', () => {
  for (const ev of [
    'arbiter',
    'message',
    'messages_replaced',
    'chat_cleared',
    'sessions',
    'live_quota',
    'actions',
    'action_event',
    'control_target',
    'remote_endpoints',
  ]) {
    assert.equal(REMOTE_REALTIME_FORWARDED_EVENT_SET.has(ev), true, `missing ${ev}`);
  }
});

test('buildRemoteSettingsSyncPayload forwards full theme, safety, session, and Live voice parity settings', () => {
  const payload = buildRemoteSettingsSyncPayload({
    noVision: true,
    safetyPolicy: 'guide',
    hostMode: 'delegate',
    autoCompactSessions: false,
    freshSessionPerTask: false,
    coSupportCursor: false,
    uiTheme: 'dark',
    customAutomations: [{ id: 'a1', name: 'Play' }],
    voice: {
      liveAutoDelegate: true,
      liveModel: 'gemini-4-live',
      liveOutputMuted: true,
      liveThinkingLevel: 'medium',
      liveGoogleSearch: false,
      liveProactiveVideo: true,
    },
  });

  assert.deepEqual(payload, {
    noVision: true,
    safetyPolicy: 'guide',
    hostMode: 'delegate',
    autoCompactSessions: false,
    freshSessionPerTask: false,
    coSupportCursor: false,
    uiTheme: 'dark',
    customAutomations: [{ id: 'a1', name: 'Play' }],
    liveAutoDelegate: true,
    liveModel: 'gemini-4-live',
    liveOutputMuted: true,
    liveThinkingLevel: 'medium',
    liveGoogleSearch: false,
    liveProactiveVideo: true,
  });

  const defaults = buildRemoteSettingsSyncPayload({});
  assert.equal(defaults.freshSessionPerTask, true);
  assert.equal(defaults.autoCompactSessions, true);
  assert.equal(defaults.coSupportCursor, true);
  assert.equal(defaults.noVision, false);
  assert.equal(defaults.uiTheme, undefined);
});

test('buildRemoteModelSyncPayload preserves model, provider, and tier safely', () => {
  assert.deepEqual(
    buildRemoteModelSyncPayload({
      activeModel: 'gemini-2.5-pro',
      activeProvider: 'google',
      activeTier: 'billed',
    }),
    {
      activeModel: 'gemini-2.5-pro',
      activeProvider: 'google',
      activeTier: 'billed',
    },
  );
  assert.equal(buildRemoteModelSyncPayload({ activeTier: 'invalid' }).activeTier, 'free');
});

test('reconcileSyncedTheme converges on bootstrap without ping-ponging duplicate echoes', () => {
  const boot = reconcileSyncedTheme({
    incoming: 'dark',
    lastSynced: 'dark',
    forceOnBootstrap: true,
  });
  assert.equal(boot.shouldApply, true);
  assert.equal(boot.nextTheme, 'dark');

  const duplicate = reconcileSyncedTheme({
    incoming: 'dark',
    lastSynced: 'dark',
  });
  assert.equal(duplicate.shouldApply, false);

  const changed = reconcileSyncedTheme({
    incoming: 'light',
    lastSynced: 'dark',
  });
  assert.equal(changed.shouldApply, true);
  assert.equal(changed.nextTheme, 'light');
  assert.equal(changed.nextLastSynced, 'light');

  const ignored = reconcileSyncedTheme({
    incoming: undefined,
    lastSynced: 'light',
  });
  assert.equal(ignored.shouldApply, false);
  assert.equal(ignored.nextLastSynced, 'light');
});

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  clampPanOffset,
  classifyRemoteCodeInput,
  classifyReviveFailure,
  computeNextScreenToggleState,
  computeRemoteScreenPollMs,
  computeZoomedTapNormCoords,
  formatPhoneVoiceOrbCaption,
  formatRemoteSessionCode,
  isRemoteBearerToken,
  isRemoteSocketStale,
  isValidRemoteSessionCode,
  normalizeRemoteCodeInput,
  QUICK_REMOTE_HOTKEYS,
  resolveRemoteTransportBadge,
  shouldKeepPhoneLiveVoiceOnHide,
  shouldProactivelyMinimizeForPrompt,
} from './remote-ui-utils.ts';

describe('remote-ui-utils', () => {
  it('computes adaptive screen polling cadence and pauses completely when tab is hidden', () => {
    assert.equal(
      computeRemoteScreenPollMs({
        hidden: true,
        activeTask: true,
        recentInteraction: true,
        unchangedStreak: 0,
      }),
      null,
    );
    assert.equal(
      computeRemoteScreenPollMs({
        hidden: false,
        activeTask: false,
        recentInteraction: true,
        unchangedStreak: 5,
      }),
      450,
    );
    assert.equal(
      computeRemoteScreenPollMs({
        hidden: false,
        activeTask: true,
        recentInteraction: false,
        unchangedStreak: 3,
      }),
      600,
    );
    assert.equal(
      computeRemoteScreenPollMs({
        hidden: false,
        activeTask: false,
        recentInteraction: false,
        unchangedStreak: 0,
      }),
      1200,
    );
    assert.equal(
      computeRemoteScreenPollMs({
        hidden: false,
        activeTask: false,
        recentInteraction: false,
        unchangedStreak: 6,
      }),
      2800,
    );
  });

  it('maps unzoomed and zoomed/panned screen taps accurately to 0..1000 normalized desktop coordinates', () => {
    const centerUnzoomed = computeZoomedTapNormCoords({
      clientX: 200,
      clientY: 100,
      rectLeft: 0,
      rectTop: 0,
      rectWidth: 400,
      rectHeight: 200,
      zoom: 1,
      panX: 0,
      panY: 0,
    });
    assert.equal(centerUnzoomed.normX, 500);
    assert.equal(centerUnzoomed.normY, 500);

    // At 2x zoom with zero pan, tapping the left edge (clientX=0) corresponds to 25% (250) on the original screen
    const leftEdgeZoom2x = computeZoomedTapNormCoords({
      clientX: 0,
      clientY: 100,
      rectLeft: 0,
      rectTop: 0,
      rectWidth: 400,
      rectHeight: 200,
      zoom: 2,
      panX: 0,
      panY: 0,
    });
    assert.equal(leftEdgeZoom2x.normX, 250);
    assert.equal(leftEdgeZoom2x.normY, 500);

    // At 2x zoom panned right by +200px (full left edge exposed), tapping left edge (clientX=0) hits 0
    const pannedLeftEdge = computeZoomedTapNormCoords({
      clientX: 0,
      clientY: 0,
      rectLeft: 0,
      rectTop: 0,
      rectWidth: 400,
      rectHeight: 200,
      zoom: 2,
      panX: 200,
      panY: 100,
    });
    assert.equal(pannedLeftEdge.normX, 0);
    assert.equal(pannedLeftEdge.normY, 0);
  });

  it('clamps pan offsets cleanly inside zoomed image boundaries', () => {
    assert.deepEqual(
      clampPanOffset({ panX: 100, panY: -80, zoom: 1, width: 400, height: 200 }),
      { panX: 0, panY: 0 },
    );
    assert.deepEqual(
      clampPanOffset({ panX: 500, panY: -300, zoom: 2, width: 400, height: 200 }),
      { panX: 200, panY: -100 },
    );
  });

  it('proactively minimizes OmniDesk for hands-on desktop tasks but keeps console open for pure Q&A', () => {
    assert.equal(
      shouldProactivelyMinimizeForPrompt(
        'open excel and create a table with nice format for monthly expenses of 1000 omr',
      ),
      true,
    );
    assert.equal(shouldProactivelyMinimizeForPrompt('click the submit button in Chrome'), true);
    assert.equal(shouldProactivelyMinimizeForPrompt('how does AnyDesk work?'), false);
    assert.equal(shouldProactivelyMinimizeForPrompt('explain what MCP is'), false);
    assert.equal(shouldProactivelyMinimizeForPrompt(''), false);
  });

  it('exposes essential quick remote hotkeys including Escape, Backspace, Tab, Alt+Tab, Undo, Save, Win', () => {
    const keys = QUICK_REMOTE_HOTKEYS.map((k) => k.keys);
    for (const expected of ['Escape', 'Backspace', 'Tab', 'Alt+Tab', 'Ctrl+z', 'Ctrl+s', 'Win']) {
      assert.ok(keys.includes(expected), `Missing quick hotkey ${expected}`);
    }
  });

  it('resolves visible mobile transport badges for chat-only, WebRTC, WebSocket, and HTTP fallback states', () => {
    assert.deepEqual(
      resolveRemoteTransportBadge({
        screenStreaming: false,
        rtcConnected: false,
        wsConnected: true,
        connectedSse: false,
      }),
      { label: 'Chat Ready', tone: 'emerald' },
    );
    assert.deepEqual(
      resolveRemoteTransportBadge({
        screenStreaming: false,
        rtcConnected: false,
        wsConnected: false,
        connectedSse: true,
      }),
      { label: 'HTTP Fallback', tone: 'amber' },
    );
    assert.deepEqual(
      resolveRemoteTransportBadge({
        screenStreaming: true,
        rtcConnected: true,
        wsConnected: true,
        connectedSse: false,
      }),
      { label: 'Live Video', tone: 'emerald' },
    );
    assert.deepEqual(
      resolveRemoteTransportBadge({
        screenStreaming: true,
        rtcConnected: false,
        wsConnected: true,
        connectedSse: false,
      }),
      { label: 'Live Stream', tone: 'emerald' },
    );
    assert.deepEqual(
      resolveRemoteTransportBadge({
        screenStreaming: true,
        rtcConnected: false,
        wsConnected: false,
        connectedSse: true,
      }),
      { label: 'HTTP Fallback', tone: 'amber' },
    );
  });

  it('toggles screen streaming cleanly between chat-only default and split live-screen mode', () => {
    assert.deepEqual(computeNextScreenToggleState({ screenStreaming: false }), {
      screenStreaming: true,
      portraitPane: 'split',
      fullscreenScreen: false,
    });
    assert.deepEqual(computeNextScreenToggleState({ screenStreaming: true }), {
      screenStreaming: false,
      portraitPane: 'chat',
      fullscreenScreen: false,
    });
  });

  it('normalizes, formats, and classifies 6-digit pairing PINs vs 8-char session reconnect codes', () => {
    assert.equal(normalizeRemoteCodeInput(' abcd - efgh '), 'ABCDEFGH');
    assert.equal(formatRemoteSessionCode('k7p4m9x2'), 'K7P4-M9X2');
    assert.equal(classifyRemoteCodeInput(''), 'empty');
    assert.equal(classifyRemoteCodeInput('123 456'), 'pairing_pin');
    assert.equal(classifyRemoteCodeInput('k7p4-m9x2'), 'session_code');
    assert.equal(classifyRemoteCodeInput('a1b2c3d4e5f67890a1b2c3d4e5f67890'), 'qr_token');
    assert.equal(isRemoteBearerToken('a'.repeat(64)), true);
    assert.equal(isRemoteBearerToken('a1b2c3d4e5f67890a1b2c3d4e5f67890'), false);
    assert.equal(isRemoteBearerToken('K7P4-M9X2'), false);
    assert.equal(isValidRemoteSessionCode('K7P4-M9X2'), true);
    assert.equal(isValidRemoteSessionCode('123456'), false);
    assert.equal(isValidRemoteSessionCode(''), false);
  });

  it('classifies revive failures without dropping saved sessionCode on transient errors', () => {
    const net = classifyReviveFailure({ status: null, usedSessionCode: true, networkError: true });
    assert.equal(net.keepSessionCode, true);
    assert.equal(net.confirmedRevoked, false);

    const srv = classifyReviveFailure({ status: 503, usedSessionCode: true });
    assert.equal(srv.keepSessionCode, true);
    assert.equal(srv.confirmedRevoked, false);

    const paused = classifyReviveFailure({ status: 403, usedSessionCode: true });
    assert.equal(paused.keepSessionCode, true);
    assert.equal(paused.confirmedRevoked, false);

    const tokOnly = classifyReviveFailure({ status: 401, usedSessionCode: false });
    assert.equal(tokOnly.keepSessionCode, true);
    assert.equal(tokOnly.confirmedRevoked, false);

    const revoked = classifyReviveFailure({ status: 401, usedSessionCode: true });
    assert.equal(revoked.keepSessionCode, false);
    assert.equal(revoked.confirmedRevoked, true);
  });

  it('detects stale half-open WebSockets when pings stop receiving pongs after phone lock', () => {
    assert.equal(
      isRemoteSocketStale({ lastPingSentAtMs: 0, lastPongReceivedAtMs: 0, nowMs: 20_000 }),
      false,
    );
    assert.equal(
      isRemoteSocketStale({ lastPingSentAtMs: 10_000, lastPongReceivedAtMs: 10_120, nowMs: 25_000 }),
      false,
    );
    assert.equal(
      isRemoteSocketStale({ lastPingSentAtMs: 10_000, lastPongReceivedAtMs: 9_000, nowMs: 15_000 }),
      false,
    );
    assert.equal(
      isRemoteSocketStale({ lastPingSentAtMs: 10_000, lastPongReceivedAtMs: 9_000, nowMs: 19_000 }),
      true,
    );
  });

  it('keeps live voice conversations alive when minimized for phone-wide execution, while releasing hold-to-talk', () => {
    assert.equal(
      shouldKeepPhoneLiveVoiceOnHide({
        liveActive: true,
        liveConnecting: false,
        pttHolding: false,
        hasNativeHost: true,
      }),
      true,
    );
    assert.equal(
      shouldKeepPhoneLiveVoiceOnHide({
        liveActive: false,
        liveConnecting: true,
        pttHolding: false,
        hasNativeHost: true,
      }),
      true,
    );
    assert.equal(
      shouldKeepPhoneLiveVoiceOnHide({
        liveActive: true,
        liveConnecting: false,
        pttHolding: true,
        hasNativeHost: true,
      }),
      false,
    );
    assert.equal(
      shouldKeepPhoneLiveVoiceOnHide({
        liveActive: false,
        liveConnecting: false,
        pttHolding: false,
        hasNativeHost: false,
      }),
      false,
    );
  });

  it('formats concise floating voice orb captions across tool execution, speech, and target states', () => {
    assert.equal(
      formatPhoneVoiceOrbCaption({
        active: true,
        connecting: false,
        target: 'phone',
        toolHint: 'Opening YouTube Music…',
      }),
      'Opening YouTube Music…',
    );
    assert.equal(
      formatPhoneVoiceOrbCaption({
        active: false,
        connecting: true,
        target: 'phone',
      }),
      'Connecting voice…',
    );
    assert.equal(
      formatPhoneVoiceOrbCaption({
        active: true,
        connecting: false,
        target: 'phone',
        aiMuted: false,
        aiLevel: 0.4,
      }),
      'Speaking…',
    );
    assert.equal(
      formatPhoneVoiceOrbCaption({
        active: true,
        connecting: false,
        target: 'phone',
        aiMuted: true,
        aiLevel: 0.4,
      }),
      'Listening · Phone',
    );
    assert.equal(
      formatPhoneVoiceOrbCaption({
        active: true,
        connecting: false,
        target: 'pc',
      }),
      'Listening · PC',
    );
  });

  it('proactively minimizes for installed AI app checks and app-name prompts while keeping greetings open', () => {
    assert.equal(
      shouldProactivelyMinimizeForPrompt('check all my installed AI application credit limits'),
      true,
    );
    assert.equal(shouldProactivelyMinimizeForPrompt('Spotify?'), true);
    assert.equal(shouldProactivelyMinimizeForPrompt('hi'), false);
  });
});


import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import WebSocket from 'ws';
import {
  computeByteSignatureDelta,
  computeFluidFrameIntervalMs,
  decodeLiveFramePacket,
  encodeLiveFramePacket,
  evaluatePixelSettleStep,
  sanitizeScreenAnnotations,
  updateMotionVelocity,
  validateRemoteWsInput,
  type PixelSettleState,
} from '../../shared/live-stream-protocol.ts';
import { RemoteLiveStreamHub } from './live-stream-hub.ts';
import { RemotePairingManager } from './remote-pairing.ts';
import { OmniDeskRuntime } from '../core/runtime.ts';

test('computeFluidFrameIntervalMs smoothly adapts between motion impulse, idle decay, and RTT backpressure', () => {
  const highImpulse = computeFluidFrameIntervalMs({
    mode: 'fluid',
    motionVelocity: 0.4,
    msSinceLastImpulse: 50,
    unchangedStreak: 0,
    rttMs: 12,
    activeTask: false,
  });
  const idleStatic = computeFluidFrameIntervalMs({
    mode: 'fluid',
    motionVelocity: 0,
    msSinceLastImpulse: 30_000,
    unchangedStreak: 25,
    rttMs: 12,
    activeTask: false,
  });
  const highRtt = computeFluidFrameIntervalMs({
    mode: 'fluid',
    motionVelocity: 0.4,
    msSinceLastImpulse: 50,
    unchangedStreak: 0,
    rttMs: 400,
    activeTask: false,
  });
  const saverIdle = computeFluidFrameIntervalMs({
    mode: 'saver',
    motionVelocity: 0,
    msSinceLastImpulse: 30_000,
    unchangedStreak: 25,
    rttMs: 20,
    activeTask: false,
  });

  assert.ok(highImpulse <= 95, `expected fluid impulse <= 95ms, got ${highImpulse}`);
  assert.ok(idleStatic >= 800, `expected fluid idle >= 800ms, got ${idleStatic}`);
  assert.ok(highRtt >= 250, `expected RTT backpressure >= 250ms, got ${highRtt}`);
  assert.ok(saverIdle > idleStatic, `expected saver idle (${saverIdle}) > fluid idle (${idleStatic})`);
});

test('updateMotionVelocity tracks exponential moving average cleanly', () => {
  let v = 0;
  v = updateMotionVelocity(v, 0.8);
  assert.ok(v > 0.3 && v < 0.45);
  const decayed = updateMotionVelocity(v, 0);
  assert.ok(decayed < v && decayed > 0);
});

test('computeByteSignatureDelta returns 0 for identical buffers and > 0 for changed buffers', () => {
  const a = new Uint8Array(256).fill(42);
  const b = new Uint8Array(256).fill(42);
  const c = new Uint8Array(256).fill(210);
  assert.equal(computeByteSignatureDelta(a, b), 0);
  assert.ok(computeByteSignatureDelta(a, c) > 0.3);
  assert.equal(computeByteSignatureDelta(null, a), 1);
});

test('evaluatePixelSettleStep waits for change, settles after stable frames, and respects maxWaitMs', () => {
  let state: PixelSettleState = {
    sawVisualChange: false,
    stableSamples: 0,
    lastHash: 'h0',
    elapsedMs: 0,
  };

  // Initial unchanged sample -> still awaiting change
  const step1 = evaluatePixelSettleStep({
    state,
    currentHash: 'h0',
    deltaScore: 0,
    stepElapsedMs: 50,
    maxWaitMs: 600,
  });
  assert.equal(step1.settled, false);
  assert.equal(step1.reason, 'awaiting_change');
  state = step1.nextState;

  // Frame changes -> animating
  const step2 = evaluatePixelSettleStep({
    state,
    currentHash: 'h1',
    deltaScore: 0.25,
    stepElapsedMs: 110,
    maxWaitMs: 600,
  });
  assert.equal(step2.settled, false);
  assert.equal(step2.reason, 'still_animating');
  state = step2.nextState;

  // First stable frame
  const step3 = evaluatePixelSettleStep({
    state,
    currentHash: 'h1',
    deltaScore: 0,
    stepElapsedMs: 170,
    maxWaitMs: 600,
  });
  assert.equal(step3.settled, false);
  state = step3.nextState;

  // Second consecutive stable frame -> immediately settled!
  const step4 = evaluatePixelSettleStep({
    state,
    currentHash: 'h1',
    deltaScore: 0,
    stepElapsedMs: 220,
    maxWaitMs: 600,
  });
  assert.equal(step4.settled, true);
  assert.equal(step4.reason, 'visual_settled');

  // If screen never changes, caps cleanly at maxWaitMs
  const timeoutStep = evaluatePixelSettleStep({
    state: { sawVisualChange: false, stableSamples: 0, lastHash: 'h0', elapsedMs: 0 },
    currentHash: 'h0',
    deltaScore: 0,
    stepElapsedMs: 650,
    maxWaitMs: 600,
  });
  assert.equal(timeoutStep.settled, true);
  assert.equal(timeoutStep.reason, 'max_wait_reached');
});

test('encodeLiveFramePacket and decodeLiveFramePacket round-trip atomically and reject malformed packets', () => {
  const meta = {
    seq: 7,
    width: 1120,
    height: 630,
    activeWindow: 'Excel - Budget.xlsx',
    timestamp: '2026-12-20T12:00:00.000Z',
    hash: 'abc123',
    deltaScore: 0.14,
    mimeType: 'image/jpeg',
  };
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);
  const packet = encodeLiveFramePacket(meta, jpeg);
  const decoded = decodeLiveFramePacket(packet);

  assert.ok(decoded);
  assert.deepEqual(decoded.meta, meta);
  assert.deepEqual(Array.from(decoded.jpegBytes), Array.from(jpeg));

  assert.equal(decodeLiveFramePacket(new Uint8Array([1, 2, 3])), null);
  assert.equal(decodeLiveFramePacket(new Uint8Array([0, 0, 0, 0, 1, 2, 3, 4, 5])), null);
  assert.equal(decodeLiveFramePacket(new Uint8Array([0, 1, 0, 0, 1, 2, 3, 4, 5])), null);
});

test('validateRemoteWsInput validates allowed actions and rejects out-of-bounds or invalid payloads', () => {
  const okClick = validateRemoteWsInput({ action: 'click', x: 420.4, y: 610.6 });
  assert.equal(okClick.ok, true);
  if (okClick.ok) {
    assert.equal(okClick.input.args.x, 420);
    assert.equal(okClick.input.args.y, 611);
    assert.equal(okClick.input.args.coord_space, 'norm_1000');
  }

  const okDrag = validateRemoteWsInput({ action: 'drag', x: 100, y: 200, toX: 500, toY: 600 });
  assert.equal(okDrag.ok, true);
  if (okDrag.ok) {
    assert.equal(okDrag.input.args.to_x, 500);
    assert.equal(okDrag.input.args.to_y, 600);
  }

  const badCoord = validateRemoteWsInput({ action: 'click', x: 1400, y: 10 });
  assert.equal(badCoord.ok, false);

  const badAction = validateRemoteWsInput({ action: 'run_shell', cmd: 'calc' });
  assert.equal(badAction.ok, false);

  const tooLongText = validateRemoteWsInput({ action: 'type', text: 'a'.repeat(501) });
  assert.equal(tooLongText.ok, false);
});

test('sanitizeScreenAnnotations bounds count, coordinates, duration, and strips control characters', () => {
  const raw = Array.from({ length: 12 }, (_, idx) => ({
    kind: idx === 0 ? 'arrow' : idx === 1 ? 'unknown_kind' : 'circle',
    x: idx === 0 ? -50 : 1400,
    y: 500,
    toX: 9999,
    toY: -10,
    label: `Line 1\nLine 2\t${'x'.repeat(120)}`,
    color: idx === 0 ? 'emerald' : 'neon_purple',
    durationMs: 999_999,
  }));

  const cleaned = sanitizeScreenAnnotations(raw, 1_700_000_000_000);
  assert.equal(cleaned.length, 8);
  assert.equal(cleaned[0].kind, 'arrow');
  assert.equal(cleaned[0].x, 0);
  assert.equal(cleaned[0].toX, 1000);
  assert.equal(cleaned[0].toY, 0);
  assert.equal(cleaned[0].color, 'emerald');
  assert.equal(cleaned[0].durationMs, 15_000);
  assert.ok(!cleaned[0].label?.includes('\n'));
  assert.ok((cleaned[0].label?.length ?? 0) <= 80);

  assert.equal(cleaned[1].kind, 'circle');
  assert.equal(cleaned[1].x, 1000);
  assert.equal(cleaned[1].color, 'indigo');
});

test('RemoteLiveStreamHub enforces single-use ticket auth, broadcasts annotations, and closes on revoke', async () => {
  const runtime = new OmniDeskRuntime(0);
  const pairing = new RemotePairingManager({ bridgePort: 0 });
  const hub = new RemoteLiveStreamHub({ runtime, pairing });

  const server = http.createServer((_req, res) => {
    res.writeHead(404);
    res.end();
  });
  server.on('upgrade', (req, socket, head) => {
    if (!hub.handleUpgrade(req, socket, head)) {
      socket.destroy();
    }
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseWsUrl = `ws://127.0.0.1:${addr.port}/api/remote/ws`;

  try {
    // 1. Disabled pairing -> rejected
    const disabledStatus = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`${baseWsUrl}?ticket=invalid`);
      ws.on('unexpected-response', (_req, res) => resolve(res.statusCode || 0));
      ws.on('error', () => {
        // Expected on HTTP 403/401 rejection
      });
    });
    assert.equal(disabledStatus, 403);

    // 2. Enable pairing & pair device
    const pubState = await pairing.enable();
    assert.ok(pubState.pairingCode);
    const exchanged = pairing.exchangePairingCode({
      code: pubState.pairingCode,
      deviceLabel: 'Test Phone',
    });
    assert.equal(exchanged.ok, true);
    if (!exchanged.ok) throw new Error('pair failed');

    // 3. Invalid ticket -> 401
    const badTicketStatus = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`${baseWsUrl}?ticket=not-a-real-ticket`);
      ws.on('unexpected-response', (_req, res) => resolve(res.statusCode || 0));
      ws.on('error', () => {});
    });
    assert.equal(badTicketStatus, 401);

    // 4. Valid single-use ticket -> connects and receives stream_hello + pong + live screen_annotations
    const issued = pairing.issueSseTicket(exchanged.device.id);
    assert.ok(issued?.ticket);

    const ws = new WebSocket(`${baseWsUrl}?ticket=${encodeURIComponent(issued.ticket)}`);
    const received: Record<string, unknown>[] = [];

    ws.on('message', (data, isBinary) => {
      if (!isBinary) {
        received.push(JSON.parse(data.toString('utf8')) as Record<string, unknown>);
      }
    });

    await new Promise<void>((resolve, reject) => {
      ws.on('open', () => resolve());
      ws.on('error', reject);
    });

    // Replaying the same single-use ticket must be rejected with 401
    const replayStatus = await new Promise<number>((resolve) => {
      const ws2 = new WebSocket(`${baseWsUrl}?ticket=${encodeURIComponent(issued.ticket)}`);
      ws2.on('unexpected-response', (_req, res) => resolve(res.statusCode || 0));
      ws2.on('error', () => {});
    });
    assert.equal(replayStatus, 401);

    // Send ping & trigger annotate_screen (allowed even in read_only!)
    ws.send(JSON.stringify({ type: 'ping', ts: 12345, rttMs: 25 }));
    runtime.arbiter.setSafetyPolicy('read_only');
    await runtime.executeTool(
      'annotate_screen',
      {
        annotations: [
          { kind: 'circle', x: 300, y: 400, label: 'Click Save Here', color: 'emerald' },
        ],
      },
      { source: 'text_chat' },
    );

    await new Promise((r) => setTimeout(r, 120));

    assert.ok(received.some((m) => m.type === 'stream_hello'));
    assert.ok(received.some((m) => m.type === 'pong' && m.ts === 12345));
    const annMsg = received.find(
      (m) => m.type === 'event' && m.event === 'screen_annotations' && Array.isArray(m.data) && m.data.length === 1,
    );
    assert.ok(annMsg, 'Expected live screen_annotations event over WebSocket');

    // 5. Revoking device immediately closes WS with code 4001
    const closeCodePromise = new Promise<number>((resolve) => {
      ws.on('close', (codeNum) => resolve(codeNum));
    });
    pairing.revokeDevice(exchanged.device.id);
    const closeCode = await closeCodePromise;
    assert.equal(closeCode, 4001);
  } finally {
    await hub.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    runtime.dispose();
  }
});

test('RemoteLiveStreamHub honors ?paused=1 for zero-capture chat-only connections until unpaused', async () => {
  const runtime = new OmniDeskRuntime(0);
  const pairing = new RemotePairingManager({ bridgePort: 0 });
  const hub = new RemoteLiveStreamHub({ runtime, pairing });

  let captureCalls = 0;
  const origCapture = runtime.windowsDriver.captureRemoteFrame.bind(runtime.windowsDriver);
  runtime.windowsDriver.captureRemoteFrame = async (opts) => {
    captureCalls += 1;
    return origCapture(opts);
  };

  const server = http.createServer((_req, res) => {
    res.writeHead(404);
    res.end();
  });
  server.on('upgrade', (req, socket, head) => {
    if (!hub.handleUpgrade(req, socket, head)) {
      socket.destroy();
    }
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');

  try {
    const pubState = await pairing.enable();
    assert.ok(pubState.pairingCode);
    const exchanged = pairing.exchangePairingCode({
      code: pubState.pairingCode,
      deviceLabel: 'Chat Only Phone',
    });
    assert.equal(exchanged.ok, true);
    if (!exchanged.ok) throw new Error('pair failed');

    const issued = pairing.issueSseTicket(exchanged.device.id);
    assert.ok(issued?.ticket);

    const ws = new WebSocket(
      `ws://127.0.0.1:${addr.port}/api/remote/ws?ticket=${encodeURIComponent(issued.ticket)}&paused=1`,
    );
    const received: Record<string, unknown>[] = [];
    ws.on('message', (data, isBinary) => {
      if (!isBinary) {
        received.push(JSON.parse(data.toString('utf8')) as Record<string, unknown>);
      }
    });

    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });

    await new Promise((r) => setTimeout(r, 120));
    const hello = received.find((m) => m.type === 'stream_hello');
    assert.equal(hello?.paused, true);
    assert.equal(captureCalls, 0, 'Expected zero screen captures while connected in chat-only ?paused=1 mode');

    // Enabling live stream immediately triggers capture loop
    ws.send(JSON.stringify({ type: 'stream_config', paused: false, forceFrame: true }));
    await new Promise((r) => setTimeout(r, 120));
    assert.ok(captureCalls >= 1, 'Expected screen capture to start after stream_config paused=false');

    ws.close();
  } finally {
    await hub.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    runtime.dispose();
  }
});

test('RemoteLiveStreamHub relays phone bridge calls over the connected phone socket', async () => {
  const runtime = new OmniDeskRuntime(0);
  const pairing = new RemotePairingManager({ bridgePort: 0 });
  const hub = new RemoteLiveStreamHub({ runtime, pairing });
  const { getPhoneBridgeRelay } = await import('./phone-bridge-registry.ts');

  const server = http.createServer((_req, res) => {
    res.writeHead(404);
    res.end();
  });
  server.on('upgrade', (req, socket, head) => {
    if (!hub.handleUpgrade(req, socket, head)) {
      socket.destroy();
    }
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');

  try {
    const pubState = await pairing.enable();
    assert.ok(pubState.pairingCode);
    const exchanged = pairing.exchangePairingCode({
      code: pubState.pairingCode,
      deviceLabel: 'Relay Phone',
    });
    assert.equal(exchanged.ok, true);
    if (!exchanged.ok) throw new Error('pair failed');

    const issued = pairing.issueSseTicket(exchanged.device.id);
    assert.ok(issued?.ticket);
    const ws = new WebSocket(
      `ws://127.0.0.1:${addr.port}/api/remote/ws?ticket=${encodeURIComponent(issued.ticket)}&paused=1`,
    );
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });

    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      const msg = JSON.parse(data.toString('utf8')) as Record<string, unknown>;
      if (msg.type !== 'phone_bridge_request' || typeof msg.id !== 'string') return;
      ws.send(
        JSON.stringify({
          type: 'phone_bridge_response',
          id: msg.id,
          status: 200,
          body: JSON.stringify({ ok: true, accessibility: true, path: msg.path }),
        }),
      );
    });

    const relay = getPhoneBridgeRelay();
    assert.ok(relay);
    const result = await relay('/status', 'GET');
    assert.equal(result.status, 200);
    assert.match(result.body, /"accessibility":true/);

    const rejected = await relay('/admin', 'GET');
    assert.equal(rejected.status, 400);

    ws.close();
  } finally {
    await hub.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    runtime.dispose();
  }
});


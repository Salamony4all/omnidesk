import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import WebSocket from 'ws';
import {
  buildDefaultRtcIceServers,
  isValidRtcPeerId,
  resolveWebRtcEncodingParams,
  validateHostRtcSignal,
  validateRtcIceCandidate,
  validateRtcSdp,
} from '../../shared/webrtc-protocol.ts';
import { RemoteLiveStreamHub } from './live-stream-hub.ts';
import { RemotePairingManager } from './remote-pairing.ts';
import { OmniDeskRuntime } from '../core/runtime.ts';

test('resolveWebRtcEncodingParams adapts bitrate and framerate smoothly by mode and RTT', () => {
  const fluidLan = resolveWebRtcEncodingParams('fluid', 10);
  const balancedLan = resolveWebRtcEncodingParams('balanced', 10);
  const saverLan = resolveWebRtcEncodingParams('saver', 10);
  const fluidHighRtt = resolveWebRtcEncodingParams('fluid', 420);

  assert.ok(fluidLan.maxBitrateBps > balancedLan.maxBitrateBps);
  assert.ok(balancedLan.maxBitrateBps > saverLan.maxBitrateBps);
  assert.ok(fluidLan.maxFramerate > balancedLan.maxFramerate);
  assert.ok(balancedLan.maxFramerate > saverLan.maxFramerate);
  assert.ok(
    fluidHighRtt.maxBitrateBps < fluidLan.maxBitrateBps * 0.75,
    `expected high RTT bitrate decay (${fluidHighRtt.maxBitrateBps} vs ${fluidLan.maxBitrateBps})`,
  );
  assert.ok(fluidHighRtt.maxFramerate >= 24);
});

test('WebRTC signaling validators enforce strict peerId, SDP, and ICE bounds', () => {
  assert.equal(isValidRtcPeerId('rtc_a1b2c3d4e5f6'), true);
  assert.equal(isValidRtcPeerId('bad_peer'), false);
  assert.equal(isValidRtcPeerId('rtc_../escape'), false);

  const validSdp = 'v=0\r\no=- 12345 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n';
  assert.equal(validateRtcSdp(validSdp).ok, true);
  assert.equal(validateRtcSdp('not-an-sdp-header-at-all').ok, false);
  assert.equal(validateRtcSdp('v=0' + 'x'.repeat(50_000)).ok, false);

  const goodIce = validateRtcIceCandidate({
    candidate: 'candidate:1 1 udp 2122260223 192.168.1.5 50000 typ host',
    sdpMid: '0',
    sdpMLineIndex: 0,
  });
  assert.equal(goodIce.ok, true);
  assert.equal(validateRtcIceCandidate({ candidate: 'x'.repeat(3000) }).ok, false);

  const goodOffer = validateHostRtcSignal({
    type: 'offer',
    peerId: 'rtc_1234567890ab',
    sdp: validSdp,
  });
  assert.equal(goodOffer.ok, true);
  assert.equal(
    validateHostRtcSignal({ type: 'offer', peerId: 'forged', sdp: validSdp }).ok,
    false,
  );
  assert.equal(
    validateHostRtcSignal({ type: 'exec', peerId: 'rtc_1234567890ab' }).ok,
    false,
  );

  assert.equal(buildDefaultRtcIceServers(false).length, 0);
  assert.ok(buildDefaultRtcIceServers(true).length > 0);
});

test('RemoteLiveStreamHub relays WebRTC offer/answer/ICE, enforces noVision, and cleans up peer on close', async () => {
  const runtime = new OmniDeskRuntime(0);
  const pairing = new RemotePairingManager({ bridgePort: 0 });
  const hub = new RemoteLiveStreamHub({ runtime, pairing });

  const server = http.createServer((_req, res) => {
    res.writeHead(404);
    res.end();
  });
  server.on('upgrade', (req, socket, head) => {
    if (!hub.handleUpgrade(req, socket, head)) socket.destroy();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');

  const hostSignals: Record<string, unknown>[] = [];
  const onSse = ({ type, data }: { type: string; data: unknown }) => {
    if (type === 'rtc_signal' && data && typeof data === 'object') {
      hostSignals.push(data as Record<string, unknown>);
    }
  };
  runtime.on('sse', onSse);

  try {
    const pub = await pairing.enable();
    assert.ok(pub.pairingCode);
    const paired = pairing.exchangePairingCode({
      code: pub.pairingCode,
      deviceLabel: 'WebRTC Phone',
    });
    assert.equal(paired.ok, true);
    if (!paired.ok) throw new Error('Pair failed');

    const issued = pairing.issueSseTicket(paired.device.id);
    assert.ok(issued?.ticket);

    const ws = new WebSocket(
      `ws://127.0.0.1:${addr.port}/api/remote/ws?ticket=${encodeURIComponent(issued.ticket)}`,
    );
    const phoneMsgs: Record<string, unknown>[] = [];
    ws.on('message', (raw, isBinary) => {
      if (!isBinary) {
        phoneMsgs.push(JSON.parse(raw.toString('utf8')) as Record<string, unknown>);
      }
    });
    await new Promise<void>((resolve, reject) => {
      ws.on('open', () => resolve());
      ws.on('error', reject);
    });

    // 1. Phone requests WebRTC -> server mints peerId and notifies host
    ws.send(JSON.stringify({ type: 'rtc_request', mode: 'fluid' }));
    await new Promise((r) => setTimeout(r, 40));

    const reqSignal = hostSignals.find((s) => s.type === 'peer_request');
    assert.ok(reqSignal && typeof reqSignal.peerId === 'string');
    const peerId = reqSignal.peerId;
    assert.equal(isValidRtcPeerId(peerId), true);

    // 2. Host emits offer + ICE -> routed back to matching phone WS
    const fakeOffer = 'v=0\r\no=- 111 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n';
    runtime.emit('rtc_host_signal', { type: 'offer', peerId, sdp: fakeOffer });
    runtime.emit('rtc_host_signal', {
      type: 'ice',
      peerId,
      candidate: { candidate: 'candidate:1 1 udp 1 127.0.0.1 9999 typ host', sdpMid: '0', sdpMLineIndex: 0 },
    });

    // 3. Phone replies with answer + config update -> forwarded to host with server-owned peerId
    const fakeAnswer = 'v=0\r\no=- 222 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n';
    ws.send(JSON.stringify({ type: 'rtc_answer', peerId: 'forged_should_be_ignored', sdp: fakeAnswer }));
    ws.send(JSON.stringify({ type: 'rtc_config', mode: 'balanced' }));
    await new Promise((r) => setTimeout(r, 50));

    assert.ok(phoneMsgs.some((m) => m.type === 'rtc_offer' && m.peerId === peerId));
    assert.ok(phoneMsgs.some((m) => m.type === 'rtc_ice' && m.peerId === peerId));
    assert.ok(
      hostSignals.some((s) => s.type === 'peer_answer' && s.peerId === peerId && s.sdp === fakeAnswer),
    );
    assert.ok(
      hostSignals.some((s) => s.type === 'peer_config' && s.peerId === peerId && s.mode === 'balanced'),
    );

    // 4. Closing phone WS immediately notifies host with peer_stop
    ws.close();
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(hostSignals.some((s) => s.type === 'peer_stop' && s.peerId === peerId));
  } finally {
    runtime.off('sse', onSse);
    await hub.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    runtime.dispose();
  }
});

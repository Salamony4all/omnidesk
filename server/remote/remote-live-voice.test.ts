import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import WebSocket from 'ws';
import { OmniDeskRuntime } from '../core/runtime.ts';
import { RemotePairingManager } from './remote-pairing.ts';
import { RemoteLiveVoiceHub } from './remote-live-voice.ts';

test('RemoteLiveVoiceHub rejects missing tickets and accepts a paired phone ticket', async () => {
  const prevGeminiKey = process.env.GEMINI_API_KEY;
  const prevGoogleKey = process.env.GOOGLE_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.GOOGLE_API_KEY;
  const runtime = new OmniDeskRuntime(0);
  const pairing = new RemotePairingManager({ bridgePort: 0 });
  const hub = new RemoteLiveVoiceHub({ runtime, pairing });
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
  const baseWsUrl = `ws://127.0.0.1:${addr.port}/api/remote/live`;

  try {
    const disabledStatus = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`${baseWsUrl}?ticket=invalid`);
      ws.on('unexpected-response', (_req, res) => resolve(res.statusCode || 0));
      ws.on('error', () => {});
    });
    assert.equal(disabledStatus, 403);

    const pubState = await pairing.enable();
    assert.ok(pubState.pairingCode);
    const exchanged = pairing.exchangePairingCode({
      code: pubState.pairingCode,
      deviceLabel: 'Live Phone',
    });
    assert.equal(exchanged.ok, true);
    if (!exchanged.ok) throw new Error('pair failed');

    const rejected = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`${baseWsUrl}?ticket=not-a-real-ticket`);
      ws.on('unexpected-response', (_req, res) => resolve(res.statusCode || 0));
      ws.on('error', () => {});
    });
    assert.equal(rejected, 401);

    const issued = pairing.issueSseTicket(exchanged.device.id);
    assert.ok(issued?.ticket);
    const firstMessage = await new Promise<string>((resolve, reject) => {
      const ws = new WebSocket(`${baseWsUrl}?ticket=${encodeURIComponent(issued!.ticket)}`);
      const timer = setTimeout(() => reject(new Error('live socket timed out')), 4000);
      ws.on('message', (data) => {
        clearTimeout(timer);
        resolve(String(data));
        ws.close();
      });
      ws.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    const payload = JSON.parse(firstMessage) as { type?: string; message?: string };
    assert.equal(payload.type, 'error');
    assert.match(String(payload.message), /Google AI key/i);

    const reused = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`${baseWsUrl}?ticket=${encodeURIComponent(issued!.ticket)}`);
      ws.on('unexpected-response', (_req, res) => resolve(res.statusCode || 0));
      ws.on('error', () => {});
    });
    assert.equal(reused, 401);
  } finally {
    await hub.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    pairing.disable(true);
    runtime.dispose();
    if (prevGeminiKey !== undefined) process.env.GEMINI_API_KEY = prevGeminiKey;
    else delete process.env.GEMINI_API_KEY;
    if (prevGoogleKey !== undefined) process.env.GOOGLE_API_KEY = prevGoogleKey;
    else delete process.env.GOOGLE_API_KEY;
  }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';

const EXPECTED_VERSION = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')).version;

test(
  'built HTTP server: Phone Remote LAN bridge isolation, pairing, WebRTC signaling, annotations, hard stop & revoke',
  { timeout: 25000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'omni-remote-e2e-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));

    process.env.OMNIDESK_DATA_DIR = dir;
    process.env.OMNIDESK_BROWSER_USER_DATA = dir;
    process.env.NODE_ENV = 'production';
    process.env.OMNIDESK_MCP_TOKEN = 'e2e-remote-token';
    delete process.env.OMNIDESK_REMOTE_PORT;

    const { startOmniDeskServer } = await import('../dist-server/server.cjs');
    const srv = await startOmniDeskServer({
      host: '127.0.0.1',
      port: 0,
      distDir: join(process.cwd(), 'dist'),
    });
    t.after(() => srv.close());

    const port = srv.httpServer.address().port;
    const base = `http://127.0.0.1:${port}`;

    // 1. Bootstrap reports current package version
    const bootRes = await fetch(`${base}/api/bootstrap`);
    const boot = await bootRes.json();
    assert.equal(bootRes.status, 200);
    assert.equal(boot.version, EXPECTED_VERSION);
    assert.equal(boot.controlTarget?.activeTarget, 'pc');

    // 2. Unauthenticated remote endpoints reject with 401
    for (const ep of ['/api/remote/bootstrap', '/api/remote/screen', '/api/remote/sse-ticket']) {
      const r = await fetch(`${base}${ep}`, { method: ep.includes('ticket') ? 'POST' : 'GET' });
      assert.equal(r.status, 401, `${ep} must reject unauthenticated calls with 401`);
    }

    // 3. Enable Phone Remote — ephemeral port 0 automatically binds a valid free LAN bridge port
    const enRes = await fetch(`${base}/api/remote-admin/enable`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const en = await enRes.json();
    assert.equal(enRes.status, 200);
    assert.equal(en.ok, true);
    assert.ok(en.remote.bridgePort > 1024, `expected ephemeral bridge port > 1024, got ${en.remote.bridgePort}`);
    assert.match(en.remote.pairingCode, /^\d{6}$/);

    const bridgePort = en.remote.bridgePort;
    const bridgeBase = `http://127.0.0.1:${bridgePort}`;

    // 4. Root redirect preserves ?pair=... query string
    const redirectRes = await fetch(`${bridgeBase}/?pair=123456`, { redirect: 'manual' });
    assert.equal(redirectRes.status, 302);
    assert.equal(redirectRes.headers.get('location'), '/remote?pair=123456');

    // 5. LAN bridge blocks all admin and MCP endpoints with 404
    for (const blocked of [
      '/mcp',
      '/api/bootstrap',
      '/api/settings',
      '/api/providers',
      '/api/remote-admin/state',
      '/api/remote-admin/rtc-signal',
      '/api/remote-admin/target',
      '/api/remote-admin/phone-bridge/status',
    ]) {
      const r = await fetch(`${bridgeBase}${blocked}`);
      assert.equal(r.status, 404, `Bridge must block ${blocked} with 404`);
    }

    // 6. Exchange single-use 6-digit pairing code over LAN bridge
    const pairRes = await fetch(`${bridgeBase}/api/remote/pair/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: en.remote.pairingCode, deviceLabel: 'E2E Phone' }),
    });
    const pair = await pairRes.json();
    assert.equal(pairRes.status, 200);
    assert.equal(pair.ok, true);
    assert.ok(typeof pair.token === 'string' && pair.token.length >= 32);
    assert.match(String(pair.sessionCode || ''), /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$/);
    assert.equal(pair.sessionCode, pair.device.sessionCode);
    const token = pair.token;

    // 7. Reusing the same pairing code fails
    const replayPair = await fetch(`${bridgeBase}/api/remote/pair/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: en.remote.pairingCode }),
    });
    assert.ok(!replayPair.ok);

    // 8. Authenticated remote bootstrap leaks zero API keys
    const rBootRes = await fetch(`${bridgeBase}/api/remote/bootstrap`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const rBoot = await rBootRes.json();
    assert.equal(rBootRes.status, 200);
    assert.equal(rBoot.device.label, 'E2E Phone');
    assert.equal('providers' in rBoot, false);
    assert.equal(rBoot.controlTarget?.activeTarget, 'pc');

    // 8a. /api/remote/automations enforces auth and syncs customAutomations + liveAutoDelegate
    const unauthAuto = await fetch(`${bridgeBase}/api/remote/automations`);
    assert.equal(unauthAuto.status, 401);

    const putAutoRes = await fetch(`${bridgeBase}/api/remote/automations`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        liveAutoDelegate: false,
        customAutomations: [
          {
            id: 'e2e_music',
            name: 'E2E Music',
            enabled: true,
            triggers: ['play music'],
            steps: [{ id: 's1', kind: 'phone_media', value: 'play_pause' }],
          },
        ],
      }),
    });
    const putAuto = await putAutoRes.json();
    assert.equal(putAutoRes.status, 200);
    assert.equal(putAuto.ok, true);
    assert.equal(putAuto.liveAutoDelegate, false);
    assert.equal(putAuto.customAutomations.length, 1);

    const getAutoRes = await fetch(`${bridgeBase}/api/remote/automations`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const getAuto = await getAutoRes.json();
    assert.equal(getAutoRes.status, 200);
    assert.equal(getAuto.customAutomations[0].id, 'e2e_music');

    const rBootAfterRes = await fetch(`${bridgeBase}/api/remote/bootstrap`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const rBootAfter = await rBootAfterRes.json();
    assert.equal(rBootAfter.liveAutoDelegate, false);
    assert.equal(rBootAfter.customAutomations[0].name, 'E2E Music');

    // 8a-ii. Static asset cache headers & strict 404 on missing chunks (prevents white/black screen across updates)
    const rootHtmlRes = await fetch(`${base}/`);
    assert.equal(rootHtmlRes.status, 200);
    assert.match(rootHtmlRes.headers.get('cache-control') || '', /no-store/i);
    const remoteHtmlRes = await fetch(`${bridgeBase}/remote`);
    assert.equal(remoteHtmlRes.status, 200);
    assert.match(remoteHtmlRes.headers.get('cache-control') || '', /no-store/i);
    const missingChunkRes = await fetch(`${base}/assets/DesktopConsoleApp-missing.js`);
    assert.equal(missingChunkRes.status, 404);
    assert.doesNotMatch(missingChunkRes.headers.get('content-type') || '', /text\/html/i);

    // 8a-iii. POST /api/remote/chat preserves full "Play music on my PC" text & never hijacks Phone automation
    const pcChatRes = await fetch(`${bridgeBase}/api/remote/chat`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ prompt: 'Play music on my PC' }),
    });
    assert.equal(pcChatRes.status, 202);
    for (let i = 0; i < 40; i++) {
      const msgs = srv.runtime.getRecentMessages(10);
      if (msgs.some((m) => m.role === 'user')) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    const recentAfterPcChat = srv.runtime.getRecentMessages(10);
    assert.ok(
      recentAfterPcChat.some((m) => m.role === 'user' && m.text === 'Play music on my PC'),
      `expected exact user message "Play music on my PC", got: ${JSON.stringify(recentAfterPcChat)}`,
    );
    const recentActionsAfterPcChat = srv.runtime.getRecentActions(10);
    assert.ok(
      !recentActionsAfterPcChat.some((a) => /E2E Music|phone_/i.test(`${a.label} ${a.toolName}`)),
      `PC command must not fire phone automation: ${JSON.stringify(recentActionsAfterPcChat)}`,
    );
    srv.runtime.arbiter.abortActive('Cleanup after E2E prompt check');

    // 8b. Bidirectional PC <-> Phone target swap from authenticated Phone Remote
    const swapToPhoneRes = await fetch(`${bridgeBase}/api/remote/target`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ target: 'phone' }),
    });
    const swapToPhone = await swapToPhoneRes.json();
    assert.equal(swapToPhoneRes.status, 200);
    assert.equal(swapToPhone.controlTarget?.activeTarget, 'phone');

    const swapBackRes = await fetch(`${base}/api/remote-admin/target`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'pc' }),
    });
    const swapBack = await swapBackRes.json();
    assert.equal(swapBackRes.status, 200);
    assert.equal(swapBack.controlTarget?.activeTarget, 'pc');

    // 9. Single-use WS ticket & live WebSocket over LAN bridge
    const ticketRes = await fetch(`${bridgeBase}/api/remote/sse-ticket`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    const { ticket } = await ticketRes.json();
    assert.ok(ticket);

    const ws = new WebSocket(
      `ws://127.0.0.1:${bridgePort}/api/remote/ws?ticket=${encodeURIComponent(ticket)}`,
    );
    const wsMsgs = [];
    ws.on('message', (data, isBin) => {
      if (!isBin) wsMsgs.push(JSON.parse(data.toString('utf8')));
    });
    await new Promise((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });

    for (let i = 0; i < 40 && !wsMsgs.some((m) => m.type === 'stream_hello'); i++) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.equal(wsMsgs.find((m) => m.type === 'stream_hello')?.webrtcSupported, true);

    // Ticket replay rejected with 401
    const wsReplay = new WebSocket(
      `ws://127.0.0.1:${bridgePort}/api/remote/ws?ticket=${encodeURIComponent(ticket)}`,
    );
    const replayCode = await new Promise((resolve) => {
      wsReplay.once('unexpected-response', (_req, res) => resolve(res.statusCode));
      wsReplay.once('open', () => resolve(200));
      wsReplay.once('error', () => resolve(401));
    });
    assert.equal(replayCode, 401);

    // 10. Full WebRTC offer/answer/ICE relay across LAN bridge <-> loopback admin
    const hostSignals = [];
    const sseListener = (ev) => {
      if (ev.type === 'rtc_signal') hostSignals.push(ev.data);
    };
    srv.runtime.on('sse', sseListener);
    t.after(() => srv.runtime.off('sse', sseListener));

    ws.send(JSON.stringify({ type: 'rtc_request', mode: 'fluid' }));
    for (let i = 0; i < 40 && !hostSignals.some((s) => s.type === 'peer_request'); i++) {
      await new Promise((r) => setTimeout(r, 25));
    }
    const reqSig = hostSignals.find((s) => s.type === 'peer_request');
    assert.ok(reqSig?.peerId?.startsWith('rtc_'));

    const offerSdp = 'v=0\r\no=- 1001 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n';
    const offerPost = await fetch(`${base}/api/remote-admin/rtc-signal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'offer', peerId: reqSig.peerId, sdp: offerSdp }),
    });
    assert.equal(offerPost.status, 200);

    for (let i = 0; i < 40 && !wsMsgs.some((m) => m.type === 'rtc_offer'); i++) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.equal(wsMsgs.find((m) => m.type === 'rtc_offer')?.sdp, offerSdp);

    const answerSdp = 'v=0\r\no=- 2002 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n';
    ws.send(JSON.stringify({ type: 'rtc_answer', peerId: reqSig.peerId, sdp: answerSdp }));
    ws.send(
      JSON.stringify({
        type: 'rtc_ice',
        peerId: reqSig.peerId,
        candidate: {
          candidate: 'candidate:1 1 udp 2122260223 127.0.0.1 50000 typ host',
          sdpMid: '0',
          sdpMLineIndex: 0,
        },
      }),
    );

    for (let i = 0; i < 40 && !hostSignals.some((s) => s.type === 'peer_ice'); i++) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.equal(hostSignals.find((s) => s.type === 'peer_answer')?.sdp, answerSdp);
    assert.ok(hostSignals.find((s) => s.type === 'peer_ice')?.candidate?.candidate?.includes('127.0.0.1'));

    // 11. Skydive annotations broadcast over LAN bridge WS
    const annRes = await fetch(`${base}/api/annotate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        annotations: [{ kind: 'circle', x: 400, y: 300, color: 'sky', label: 'E2E' }],
      }),
    });
    assert.equal(annRes.status, 200);
    for (
      let i = 0;
      i < 40 && !wsMsgs.some((m) => m.type === 'event' && m.event === 'screen_annotations');
      i++
    ) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.ok(wsMsgs.some((m) => m.type === 'event' && m.event === 'screen_annotations'));

    // 12. Phone Hard Stop blocks chat (409) & Resume restores control
    const stopRes = await fetch(`${bridgeBase}/api/remote/abort`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ hardStop: true }),
    });
    assert.equal((await stopRes.json()).arbiter.hardStopped, true);

    const blockedChat = await fetch(`${bridgeBase}/api/remote/chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'blocked task' }),
    });
    assert.equal(blockedChat.status, 409);

    const resumeRes = await fetch(`${bridgeBase}/api/remote/resume`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal((await resumeRes.json()).arbiter.hardStopped, false);

    // 12.5. Full PC parity endpoints: settings sync (uiTheme + safetyPolicy), pause-host, sessions, attachment validation
    const patchSettingsRes = await fetch(`${bridgeBase}/api/remote/settings`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ uiTheme: 'dark', safetyPolicy: 'guide' }),
    });
    assert.equal(patchSettingsRes.status, 200);
    const patchedSettings = await patchSettingsRes.json();
    assert.equal(patchedSettings.settings.uiTheme, 'dark');
    assert.equal(patchedSettings.settings.safetyPolicy, 'guide');

    const pauseRes = await fetch(`${bridgeBase}/api/remote/pause-host`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ paused: true }),
    });
    assert.equal((await pauseRes.json()).arbiter.hostPausedByUser, true);
    const unpauseRes = await fetch(`${bridgeBase}/api/remote/pause-host`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ paused: false }),
    });
    assert.equal((await unpauseRes.json()).arbiter.hostPausedByUser, false);

    const createSessRes = await fetch(`${bridgeBase}/api/remote/sessions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Phone E2E Session' }),
    });
    assert.equal(createSessRes.status, 200);
    const createdSess = await createSessRes.json();
    assert.equal(createdSess.ok, true);
    const listSessRes = await fetch(`${bridgeBase}/api/remote/sessions`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const listSess = await listSessRes.json();
    assert.ok(listSess.sessions.some((s) => s.title === 'Phone E2E Session'));
    const activateRes = await fetch(
      `${bridgeBase}/api/remote/sessions/${encodeURIComponent(listSess.sessions[0].id)}/activate`,
      { method: 'POST', headers: { Authorization: `Bearer ${token}` } },
    );
    assert.equal(activateRes.status, 200);

    // Attachment-only prompt is accepted (no longer 400 empty message) — check validation rejects invalid non-image
    const badAttachRes = await fetch(`${bridgeBase}/api/remote/chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: '', attachments: [{ id: 'bad', name: 'x.txt', mimeType: 'text/plain', dataUrl: 'data:text/plain;base64,AA==' }] }),
    });
    assert.equal(badAttachRes.status, 400);

    // 13. Cross-origin Origin header blocked on loopback admin endpoint
    const csrfRes = await fetch(`${base}/api/remote-admin/rtc-signal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: JSON.stringify({ type: 'closed', peerId: reqSig.peerId }),
    });
    assert.equal(csrfRes.status, 403);

    // 13.5. 1-click Revive via Bearer token rotates token, flushes old WS with 4002, and accepts Session Code reconnect
    assert.match(pair.device.sessionCode, /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$/);
    const wsFlushed = new Promise((resolve) => ws.once('close', (code) => resolve(code)));
    const reviveRes = await fetch(`${bridgeBase}/api/remote/revive`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const revived = await reviveRes.json();
    assert.equal(reviveRes.status, 200);
    assert.equal(revived.ok, true);
    assert.equal(revived.revivedVia, 'token');
    assert.notEqual(revived.token, token);
    assert.equal(revived.device.sessionCode, pair.device.sessionCode);
    assert.ok(revived.wsTicket?.ticket);
    assert.equal(await wsFlushed, 4002);

    // Old Bearer token is immediately rejected after revive rotation
    const oldTokenBoot = await fetch(`${bridgeBase}/api/remote/bootstrap`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(oldTokenBoot.status, 401);

    // Reconnect using the phone's Session Code (even without Bearer token or active QR)
    const codeReviveRes = await fetch(`${bridgeBase}/api/remote/revive`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionCode: pair.device.sessionCode.toLowerCase().replace('-', '') }),
    });
    const codeRevived = await codeReviveRes.json();
    assert.equal(codeReviveRes.status, 200);
    assert.equal(codeRevived.ok, true);
    assert.equal(codeRevived.revivedVia, 'session_code');
    const activeToken = codeRevived.token;

    // Open fresh WS with revived ticket so host revoke test below verifies 4001 termination
    const ws2 = new WebSocket(
      `ws://127.0.0.1:${bridgePort}/api/remote/ws?ticket=${encodeURIComponent(codeRevived.wsTicket.ticket)}`,
    );
    await new Promise((resolve, reject) => {
      ws2.once('open', resolve);
      ws2.once('error', reject);
    });

    // 14. Revoking device closes WS with 4001, invalidates token, and invalidates Session Code
    const wsClosed = new Promise((resolve) => ws2.once('close', (code) => resolve(code)));
    const revokeRepairRes = await fetch(
      `${base}/api/remote-admin/devices/${encodeURIComponent(pair.device.id)}/revoke-revive`,
      { method: 'POST' },
    );
    const revokeRepair = await revokeRepairRes.json();
    assert.equal(revokeRepairRes.status, 200);
    assert.match(revokeRepair.remote.pairingCode, /^\d{6}$/);
    assert.equal(await wsClosed, 4001);

    const revokedBoot = await fetch(`${bridgeBase}/api/remote/bootstrap`, {
      headers: { Authorization: `Bearer ${activeToken}` },
    });
    assert.equal(revokedBoot.status, 401);

    const revokedCodeRevive = await fetch(`${bridgeBase}/api/remote/revive`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionCode: pair.device.sessionCode }),
    });
    assert.equal(revokedCodeRevive.status, 401);

    // 14b. Re-pair check: bootstrap includes endpoints and /api/remote/media toggles mediaPlaying
    const challengeRes = await fetch(`${base}/api/remote-admin/generate-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const challengeJson = await challengeRes.json();
    const pair2Res = await fetch(`${bridgeBase}/api/remote/pair/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: challengeJson.remote.pairingCode, deviceLabel: 'Media Phone' }),
    });
    const pair2 = await pair2Res.json();
    assert.equal(pair2Res.status, 200);
    assert.ok(pair2.endpoints && typeof pair2.endpoints === 'object');

    const boot2Res = await fetch(`${bridgeBase}/api/remote/bootstrap`, {
      headers: { Authorization: `Bearer ${pair2.token}` },
    });
    const boot2 = await boot2Res.json();
    assert.equal(boot2Res.status, 200);
    assert.ok(boot2.endpoints && typeof boot2.endpoints === 'object');
    assert.equal(typeof boot2.mediaPlayingByTarget?.pc, 'boolean');

    const media1Res = await fetch(`${bridgeBase}/api/remote/media`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${pair2.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'play_pause', target: 'pc' }),
    });
    const media1 = await media1Res.json();
    assert.equal(media1Res.status, 200);
    assert.equal(media1.mediaPlaying, true);

    const media2Res = await fetch(`${bridgeBase}/api/remote/media`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${pair2.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'play_pause', target: 'pc' }),
    });
    const media2 = await media2Res.json();
    assert.equal(media2Res.status, 200);
    assert.equal(media2.mediaPlaying, false);

    // 15. Disabling Phone Remote shuts down LAN bridge cleanly
    await fetch(`${base}/api/remote-admin/disable`, { method: 'POST' });
    let bridgeDown = false;
    try {
      await fetch(`${bridgeBase}/api/remote/status`);
    } catch {
      bridgeDown = true;
    }
    assert.equal(bridgeDown, true);
  },
);

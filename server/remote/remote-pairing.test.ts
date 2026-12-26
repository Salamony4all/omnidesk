import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  appendPairingEndpoints,
  detectLanInterfaces,
  isPrivateLanIpv4,
  isTailscaleIpv4,
  RemotePairingManager,
  summarizeUserAgent,
} from './remote-pairing.ts';

describe('remote-pairing', () => {
  it('detects and ranks Wi-Fi LAN and Tailscale IPv4 interfaces while excluding loopback and link-local', () => {
    const fakeInterfaces = {
      lo: [{ address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4' as const, mac: '00:00:00:00:00:00', internal: true, cidr: '127.0.0.1/8' }],
      'vEthernet (WSL)': [{ address: '172.24.80.1', netmask: '255.255.240.0', family: 'IPv4' as const, mac: '00:15:5d:00:00:01', internal: false, cidr: '172.24.80.1/20' }],
      'Wi-Fi': [{ address: '192.168.1.42', netmask: '255.255.255.0', family: 'IPv4' as const, mac: 'aa:bb:cc:dd:ee:ff', internal: false, cidr: '192.168.1.42/24' }],
      Tailscale: [{ address: '100.88.14.9', netmask: '255.192.0.0', family: 'IPv4' as const, mac: '00:00:00:00:00:00', internal: false, cidr: '100.88.14.9/10' }],
      LinkLocal: [{ address: '169.254.12.34', netmask: '255.255.0.0', family: 'IPv4' as const, mac: 'aa:bb:cc:dd:ee:00', internal: false, cidr: '169.254.12.34/16' }],
    };

    const result = detectLanInterfaces(3841, fakeInterfaces);
    assert.equal(result.length, 3);
    assert.equal(result[0].address, '192.168.1.42');
    assert.equal(result[0].kind, 'wifi_lan');
    assert.equal(result[0].url, 'http://192.168.1.42:3841');
    assert.equal(result[1].address, '100.88.14.9');
    assert.equal(result[1].kind, 'tailscale');
    assert.equal(isTailscaleIpv4('100.88.14.9'), true);
    assert.equal(isPrivateLanIpv4('192.168.1.42'), true);
    assert.equal(isPrivateLanIpv4('8.8.8.8'), false);
  });

  it('enforces single-use pairing code exchange, Bearer verification, SSE tickets, and revocation', async () => {
    let fakeNow = 1_700_000_000_000;
    const manager = new RemotePairingManager({
      bridgePort: 3841,
      now: () => fakeNow,
    });

    // Disabled by default -> reject exchange
    const disabledRes = manager.exchangePairingCode({ code: '123456', remoteIp: '192.168.1.50' });
    assert.equal(disabledRes.ok, false);
    if (!disabledRes.ok) assert.equal(disabledRes.status, 403);

    const state = await manager.enable();
    assert.equal(state.enabled, true);
    assert.ok(state.pairingCode && /^\d{6}$/.test(state.pairingCode));
    assert.ok(state.qrSvg && state.qrSvg.includes('<svg'));
    assert.ok(state.pairingUrl && state.pairingUrl.includes('/remote?pair='));

    // Wrong code fails
    const badRes = manager.exchangePairingCode({ code: '000000', remoteIp: '192.168.1.50' });
    assert.equal(badRes.ok, false);
    if (!badRes.ok) assert.equal(badRes.status, 401);

    // Valid 6-digit code succeeds once
    const goodRes = manager.exchangePairingCode({
      code: state.pairingCode!,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)',
      remoteIp: '192.168.1.50',
    });
    assert.equal(goodRes.ok, true);
    if (!goodRes.ok) return;

    assert.equal(goodRes.device.userAgentSummary, 'iPhone');
    assert.ok(goodRes.token.length >= 64);

    // Replay of same code fails (single-use)
    const replayRes = manager.exchangePairingCode({
      code: state.pairingCode!,
      remoteIp: '192.168.1.50',
    });
    assert.equal(replayRes.ok, false);

    // Bearer verification passes
    const verified = manager.verifyBearerToken(goodRes.token);
    assert.ok(verified);
    assert.equal(verified!.id, goodRes.device.id);
    assert.equal(manager.verifyBearerToken('wrong-token-value-000000000000000000000'), null);

    // SSE ticket is single-use and expires after 15s
    const ticket = manager.issueSseTicket(goodRes.device.id);
    assert.ok(ticket);
    const consumed1 = manager.consumeSseTicket(ticket!.ticket);
    assert.ok(consumed1);
    const consumed2 = manager.consumeSseTicket(ticket!.ticket);
    assert.equal(consumed2, null);

    const expiringTicket = manager.issueSseTicket(goodRes.device.id);
    fakeNow += 20_000;
    assert.equal(manager.consumeSseTicket(expiringTicket!.ticket), null);

    // Revoking device immediately invalidates Bearer token
    assert.equal(manager.revokeDevice(goodRes.device.id), true);
    assert.equal(manager.verifyBearerToken(goodRes.token), null);
  });

  it('rate-limits brute-force pairing attempts per IP and expires old codes after 5 minutes', async () => {
    let fakeNow = 1_700_000_000_000;
    const manager = new RemotePairingManager({
      bridgePort: 3841,
      now: () => fakeNow,
    });
    await manager.enable();

    for (let i = 0; i < 10; i += 1) {
      const r = manager.exchangePairingCode({ code: '999999', remoteIp: '192.168.1.99' });
      assert.equal(r.ok, false);
      if (!r.ok) assert.equal(r.status, 401);
    }
    const throttled = manager.exchangePairingCode({ code: '999999', remoteIp: '192.168.1.99' });
    assert.equal(throttled.ok, false);
    if (!throttled.ok) assert.equal(throttled.status, 429);

    // Advance 6 minutes -> challenge expires
    const fresh = manager.rotatePairingChallenge();
    fakeNow += 6 * 60 * 1000;
    const expired = manager.exchangePairingCode({
      code: fresh.shortCode,
      remoteIp: '192.168.1.77',
    });
    assert.equal(expired.ok, false);
    if (!expired.ok) assert.equal(expired.status, 401);
  });

  it('adds LAN and tunnel endpoints to the pairing URL', async () => {
    const manager = new RemotePairingManager({ bridgePort: 3841 });
    await manager.enable();
    const state = await manager.getPublicState(undefined, undefined, {
      status: 'connected',
      binaryInstalled: true,
      publicUrl: 'https://demo.trycloudflare.com',
      downloadProgressPercent: 100,
      error: null,
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    assert.ok(state.pairingUrl);
    const parsed = new URL(state.pairingUrl!);
    assert.equal(parsed.searchParams.get('tunnel'), 'https://demo.trycloudflare.com');
    assert.match(parsed.searchParams.get('pair') || '', /^[0-9a-f]{32}$/i);
    assert.equal(parsed.searchParams.get('code'), state.pairingCode);
    assert.match(parsed.searchParams.get('code') || '', /^\d{6}$/);
    assert.match(parsed.origin, /^https?:\/\//);
    const lan = parsed.searchParams.get('lan');
    if (lan) assert.match(lan, /^http:\/\//);

    const paired = manager.exchangePairingCode({
      code: parsed.searchParams.get('pair') || '',
      deviceLabel: 'QR Phone',
      remoteIp: '192.168.1.50',
    });
    assert.equal(paired.ok, true);
    if (paired.ok) {
      assert.match(paired.device.sessionCode, /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$/);
    }
  });

  it('drops a saved Cloudflare host that is no longer in the live interface list', async () => {
    const manager = new RemotePairingManager({ bridgePort: 3841 });
    await manager.enable();
    manager.setSelectedHost('deck-ferrari-suspended-ship.trycloudflare.com');
    const state = await manager.getPublicState();
    assert.notEqual(state.selectedHost, 'deck-ferrari-suspended-ship.trycloudflare.com');
    assert.ok(!state.pairingUrl?.includes('deck-ferrari-suspended-ship.trycloudflare.com'));
    assert.ok(!state.pairingUrl?.startsWith('http://deck-ferrari-suspended-ship.trycloudflare.com:3841'));
  });

  it('summarizes mobile user agents cleanly', () => {
    assert.equal(summarizeUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1)'), 'iPhone');
    assert.equal(summarizeUserAgent('Mozilla/5.0 (Linux; Android 15; Pixel 9 Pro Build/AP3A)'), 'Android (Pixel 9 Pro)');
  });

  it('issues formatted session codes, supports 1-click token & code revive, and blocks revive after revoke', async () => {
    let fakeNow = 1_700_000_000_000;
    const manager = new RemotePairingManager({
      bridgePort: 3841,
      now: () => fakeNow,
    });
    const state = await manager.enable();
    const paired = manager.exchangePairingCode({
      code: state.pairingCode!,
      deviceLabel: 'Pixel Phone',
      remoteIp: '192.168.1.40',
    });
    assert.equal(paired.ok, true);
    if (!paired.ok) return;

    // Pairing returns an 8-char formatted session code (XXXX-XXXX)
    assert.match(paired.device.sessionCode, /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$/);

    const revivedIds: string[] = [];
    manager.on('device_revived', (id: string) => revivedIds.push(id));

    // 1-click revive via Bearer token rotates token, emits device_revived, and invalidates old token
    const revivedByToken = manager.reviveSessionByToken(paired.token, { remoteIp: '192.168.1.40' });
    assert.equal(revivedByToken.ok, true);
    if (!revivedByToken.ok) return;
    assert.notEqual(revivedByToken.token, paired.token);
    assert.equal(revivedByToken.device.sessionCode, paired.device.sessionCode);
    assert.ok(revivedByToken.wsTicket.ticket.length >= 20);
    assert.equal(manager.verifyBearerToken(paired.token), null);
    assert.ok(manager.verifyBearerToken(revivedByToken.token));
    assert.deepEqual(revivedIds, [paired.device.id]);

    // 1-click revive via Session Code works even after pairing challenge expired (lowercase + no dash)
    const compactCode = paired.device.sessionCode.replace('-', '').toLowerCase();
    const revivedByCode = manager.exchangePairingCode({
      code: compactCode,
      remoteIp: '192.168.1.41',
    });
    assert.equal(revivedByCode.ok, true);
    if (!revivedByCode.ok) return;
    assert.equal(revivedByCode.revived, true);
    assert.notEqual(revivedByCode.token, revivedByToken.token);
    assert.equal(manager.verifyBearerToken(revivedByToken.token), null);
    assert.ok(manager.verifyBearerToken(revivedByCode.token));

    // PC 1-click Revoke & Re-pair invalidates session code AND mints a fresh pairing code
    assert.equal(manager.revokeDeviceAndRotateCode(paired.device.id), true);
    const afterRevoke = manager.reviveSessionByCode({
      sessionCode: paired.device.sessionCode,
      remoteIp: '192.168.1.41',
    });
    assert.equal(afterRevoke.ok, false);
    if (!afterRevoke.ok) assert.equal(afterRevoke.status, 401);

    const postState = await manager.getPublicState();
    assert.ok(postState.pairingCode && /^\d{6}$/.test(postState.pairingCode));
    assert.equal(postState.devices.length, 0);
  });

  it('appends primary LAN, secondary LAN fallbacks (deduped & capped at 2), and HTTPS tunnel to pairing URLs', () => {
    const url = appendPairingEndpoints(
      'https://demo.trycloudflare.com/remote?pair=abc&code=123456',
      'http://192.168.100.34:3841',
      'https://demo.trycloudflare.com',
      [
        'http://192.168.100.34:3841', // duplicate of primary lan
        'http://192.168.1.42:3841',
        'http://100.88.14.9:3841',
        'http://10.0.0.5:3841', // capped beyond 2 extras
      ],
    );
    const parsed = new URL(url);
    assert.equal(parsed.searchParams.get('lan'), 'http://192.168.100.34:3841');
    assert.equal(parsed.searchParams.get('lans'), 'http://192.168.1.42:3841,http://100.88.14.9:3841');
    assert.equal(parsed.searchParams.get('tunnel'), 'https://demo.trycloudflare.com');
  });
});

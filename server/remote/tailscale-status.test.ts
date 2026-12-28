import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { TailscaleStatusInfo } from '../../shared/types.ts';
import { RemotePairingManager } from './remote-pairing.ts';
import {
  isAllowedTailscaleDownloadUrl,
  isValidWindowsPeBuffer,
  parseTailscaleStatusJson,
  TAILSCALE_DOWNLOAD_URL,
  TAILSCALE_WINDOWS_INSTALLER_URL,
} from './tailscale-status.ts';

test('parseTailscaleStatusJson parses connected Tailscale status with MagicDNS and IPv4', () => {
  const raw = JSON.stringify({
    BackendState: 'Running',
    Self: {
      TailscaleIPs: ['fd7a:115c:a1e0::1', '100.88.42.19'],
      DNSName: 'workstation.tail1234.ts.net.',
      Online: true,
    },
    CurrentTailnet: {
      Name: 'my-home.ts.net',
    },
  });

  const parsed = parseTailscaleStatusJson(raw);
  assert.equal(parsed.installed, true);
  assert.equal(parsed.running, true);
  assert.equal(parsed.connected, true);
  assert.equal(parsed.backendState, 'Running');
  assert.equal(parsed.tailscaleIp, '100.88.42.19');
  assert.equal(parsed.magicDnsName, 'workstation.tail1234.ts.net');
  assert.equal(parsed.tailnetName, 'my-home.ts.net');
  assert.equal(parsed.authUrl, null);
});

test('parseTailscaleStatusJson exposes safe login.tailscale.com AuthURL when NeedsLogin', () => {
  const raw = JSON.stringify({
    BackendState: 'NeedsLogin',
    AuthURL: 'https://login.tailscale.com/a/abc123def456',
    Self: {
      TailscaleIPs: [],
    },
  });

  const parsed = parseTailscaleStatusJson(raw);
  assert.equal(parsed.installed, true);
  assert.equal(parsed.running, false);
  assert.equal(parsed.connected, false);
  assert.equal(parsed.backendState, 'NeedsLogin');
  assert.equal(parsed.tailscaleIp, null);
  assert.equal(parsed.authUrl, 'https://login.tailscale.com/a/abc123def456');
});

test('parseTailscaleStatusJson strips untrusted AuthURL hosts', () => {
  const raw = JSON.stringify({
    BackendState: 'NeedsLogin',
    AuthURL: 'https://evil.example.com/phish',
  });

  const parsed = parseTailscaleStatusJson(raw);
  assert.equal(parsed.authUrl, null);
});

test('parseTailscaleStatusJson handles Stopped state and malformed JSON gracefully', () => {
  const stopped = parseTailscaleStatusJson(JSON.stringify({ BackendState: 'Stopped' }));
  assert.equal(stopped.installed, true);
  assert.equal(stopped.running, false);
  assert.equal(stopped.connected, false);
  assert.equal(stopped.backendState, 'Stopped');

  const malformed = parseTailscaleStatusJson('not valid json');
  assert.equal(malformed.installed, true);
  assert.equal(malformed.running, false);
  assert.equal(malformed.connected, false);
  assert.equal(malformed.backendState, 'Unknown');
});

test('RemotePairingManager.getPublicState merges connected Tailscale IP into interfaces', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-ts-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const manager = new RemotePairingManager({ bridgePort: 3841, dataDir: dir });
  await manager.enable('100.92.14.7');
  manager.setBridgeStatus(true, null);

  const tailscale: TailscaleStatusInfo = {
    installed: true,
    running: true,
    connected: true,
    backendState: 'Running',
    tailscaleIp: '100.92.14.7',
    magicDnsName: 'home-pc.tail99.ts.net',
    tailnetName: 'home.ts.net',
    authUrl: null,
    downloadUrl: TAILSCALE_DOWNLOAD_URL,
    checkedAt: new Date().toISOString(),
  };

  const state = await manager.getPublicState('http://127.0.0.1:3000', tailscale);
  assert.equal(state.tailscale?.connected, true);
  assert.equal(state.selectedHost, '100.92.14.7');
  const tsIface = state.interfaces.find((iface) => iface.address === '100.92.14.7');
  assert.ok(tsIface);
  assert.equal(tsIface.kind, 'tailscale');
  assert.equal(tsIface.url, 'http://100.92.14.7:3841');
  assert.ok(state.pairingUrl?.startsWith('http://100.92.14.7:3841/remote?pair='));
  assert.ok(state.qrSvg?.includes('<svg'));
});

test('isAllowedTailscaleDownloadUrl only permits official HTTPS Tailscale hosts', () => {
  assert.equal(isAllowedTailscaleDownloadUrl(TAILSCALE_WINDOWS_INSTALLER_URL), true);
  assert.equal(isAllowedTailscaleDownloadUrl('https://pkgs.tailscale.com/stable/tailscale-setup-1.106.6.exe'), true);
  assert.equal(isAllowedTailscaleDownloadUrl('https://tailscale.com/download/windows'), true);
  assert.equal(isAllowedTailscaleDownloadUrl('http://pkgs.tailscale.com/stable/tailscale-setup-latest.exe'), false);
  assert.equal(isAllowedTailscaleDownloadUrl('https://evil.example.com/tailscale.exe'), false);
  assert.equal(isAllowedTailscaleDownloadUrl('https://pkgs.tailscale.com.evil.com/x.exe'), false);
  assert.equal(isAllowedTailscaleDownloadUrl('not-a-url'), false);
});

test('isValidWindowsPeBuffer enforces MZ header and sane executable size bounds', () => {
  const validPe = new Uint8Array(150_000);
  validPe[0] = 0x4d;
  validPe[1] = 0x5a;
  assert.equal(isValidWindowsPeBuffer(validPe), true);

  const tooSmall = new Uint8Array(1024);
  tooSmall[0] = 0x4d;
  tooSmall[1] = 0x5a;
  assert.equal(isValidWindowsPeBuffer(tooSmall), false);

  const htmlErrorPage = new Uint8Array(150_000);
  htmlErrorPage[0] = 0x3c; // '<'
  htmlErrorPage[1] = 0x21; // '!'
  assert.equal(isValidWindowsPeBuffer(htmlErrorPage), false);
});

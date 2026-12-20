import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {
  CloudflareTunnelManager,
  extractTryCloudflareUrl,
  isAllowedCloudflaredDownloadUrl,
  isValidCloudflaredBinaryBuffer,
  resolveCloudflaredReleaseAsset,
} from './cloudflare-tunnel.ts';
import { RemotePairingManager } from './remote-pairing.ts';
import type { CloudflareTunnelStatus } from '../../shared/types.ts';

describe('cloudflare-tunnel', () => {
  it('resolves official GitHub Releases assets for Windows and Linux architectures', () => {
    const win64 = resolveCloudflaredReleaseAsset('win32', 'x64');
    assert.ok(win64);
    assert.equal(win64.localBinaryName, 'cloudflared.exe');
    assert.equal(win64.binaryFormat, 'pe');
    assert.equal(
      win64.downloadUrl,
      'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe',
    );

    const win32 = resolveCloudflaredReleaseAsset('win32', 'ia32');
    assert.ok(win32);
    assert.equal(
      win32.downloadUrl,
      'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-386.exe',
    );

    const linuxArm64 = resolveCloudflaredReleaseAsset('linux', 'arm64');
    assert.ok(linuxArm64);
    assert.equal(linuxArm64.localBinaryName, 'cloudflared');
    assert.equal(linuxArm64.binaryFormat, 'elf');
    assert.equal(
      linuxArm64.downloadUrl,
      'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-arm64',
    );

    assert.equal(resolveCloudflaredReleaseAsset('darwin', 'arm64'), null);
  });

  it('strictly allowlists official HTTPS GitHub Releases hosts for downloads', () => {
    assert.equal(
      isAllowedCloudflaredDownloadUrl(
        'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe',
      ),
      true,
    );
    assert.equal(
      isAllowedCloudflaredDownloadUrl(
        'https://release-assets.githubusercontent.com/github-production-release-asset/12345',
      ),
      true,
    );
    assert.equal(
      isAllowedCloudflaredDownloadUrl(
        'https://objects.githubusercontent.com/github-production-release-asset-2e65be/asset',
      ),
      true,
    );

    // Reject HTTP, spoofed subdomains, and unrelated domains
    assert.equal(
      isAllowedCloudflaredDownloadUrl('http://github.com/cloudflare/cloudflared/releases/latest'),
      false,
    );
    assert.equal(
      isAllowedCloudflaredDownloadUrl('https://github.com.evil.example/cloudflared.exe'),
      false,
    );
    assert.equal(
      isAllowedCloudflaredDownloadUrl('https://evil.example/cloudflared.exe'),
      false,
    );
    assert.equal(isAllowedCloudflaredDownloadUrl('not-a-url'), false);
  });

  it('validates PE and ELF binary magic bytes and size bounds', () => {
    const validPe = new Uint8Array(2_100_000);
    validPe[0] = 0x4d; // 'M'
    validPe[1] = 0x5a; // 'Z'
    assert.equal(isValidCloudflaredBinaryBuffer(validPe, 'pe'), true);
    assert.equal(isValidCloudflaredBinaryBuffer(validPe, 'elf'), false);

    const validElf = new Uint8Array(2_100_000);
    validElf[0] = 0x7f;
    validElf[1] = 0x45; // 'E'
    validElf[2] = 0x4c; // 'L'
    validElf[3] = 0x46; // 'F'
    assert.equal(isValidCloudflaredBinaryBuffer(validElf, 'elf'), true);
    assert.equal(isValidCloudflaredBinaryBuffer(validElf, 'pe'), false);

    // Reject undersized buffers and HTML error pages
    const tooSmall = new Uint8Array([0x4d, 0x5a, 0x90, 0x00]);
    assert.equal(isValidCloudflaredBinaryBuffer(tooSmall, 'pe'), false);

    const htmlBuf = new Uint8Array(2_100_000);
    htmlBuf.set(Buffer.from('<!DOCTYPE html><html>Error</html>'));
    assert.equal(isValidCloudflaredBinaryBuffer(htmlBuf, 'pe'), false);
  });

  it('extracts clean https://*.trycloudflare.com origins from cloudflared output', () => {
    const banner = [
      '2026-12-20T15:20:01Z INF +--------------------------------------------------------------------------------------------+',
      '2026-12-20T15:20:01Z INF |  Your quick Tunnel has been created! Visit it at (it may take some time to be reachable):  |',
      '2026-12-20T15:20:01Z INF |  https://Bright-Harbor-42.trycloudflare.com                                                |',
      '2026-12-20T15:20:01Z INF +--------------------------------------------------------------------------------------------+',
    ].join('\n');

    assert.equal(
      extractTryCloudflareUrl(banner),
      'https://bright-harbor-42.trycloudflare.com',
    );
    assert.equal(
      extractTryCloudflareUrl('http://insecure-host.trycloudflare.com'),
      null,
    );
    assert.equal(
      extractTryCloudflareUrl('https://trycloudflare.com.attacker.example'),
      null,
    );
    assert.equal(extractTryCloudflareUrl('no url in this line'), null);
  });

  it('rejects invalid local bridge ports in CloudflareTunnelManager.start', async () => {
    const manager = new CloudflareTunnelManager({
      dataDir: path.join(os.tmpdir(), 'omnidesk-tunnel-test-nonexistent'),
    });
    await assert.rejects(() => manager.start(0), /Invalid local bridge port/);
    await assert.rejects(() => manager.start(70000), /Invalid local bridge port/);
    await assert.rejects(() => manager.start(3841.5), /Invalid local bridge port/);
  });

  it('prepends connected HTTPS tunnel in RemotePairingManager and generates clean HTTPS QR URLs', async () => {
    const pairing = new RemotePairingManager({ bridgePort: 3841 });
    await pairing.enable();

    const connectedTunnel: CloudflareTunnelStatus = {
      status: 'connected',
      binaryInstalled: true,
      publicUrl: 'https://harbor-ridge-remote.trycloudflare.com',
      downloadProgressPercent: 100,
      error: null,
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const state = await pairing.getPublicState('http://127.0.0.1:3840', undefined, connectedTunnel);
    assert.equal(state.interfaces[0]?.kind, 'tunnel');
    assert.equal(state.interfaces[0]?.address, 'harbor-ridge-remote.trycloudflare.com');
    assert.equal(state.interfaces[0]?.url, 'https://harbor-ridge-remote.trycloudflare.com');
    assert.ok(
      state.pairingUrl?.startsWith('https://harbor-ridge-remote.trycloudflare.com/remote?pair='),
      `Expected HTTPS tunnel pairingUrl, got: ${state.pairingUrl}`,
    );
    assert.ok(!state.pairingUrl?.includes(':3841'), 'Tunnel QR URL must not append :3841');
    assert.ok(state.qrSvg && state.qrSvg.includes('<svg'));

    // Explicitly selecting the tunnel host and then clearing on stop restores default selection
    pairing.setSelectedHost('harbor-ridge-remote.trycloudflare.com');
    const selectedState = await pairing.getPublicState(
      'http://127.0.0.1:3840',
      undefined,
      connectedTunnel,
    );
    assert.equal(selectedState.selectedHost, 'harbor-ridge-remote.trycloudflare.com');

    pairing.clearSelectedHostIfMatches('harbor-ridge-remote.trycloudflare.com');
    const afterStopState = await pairing.getPublicState('http://127.0.0.1:3840');
    assert.notEqual(afterStopState.selectedHost, 'harbor-ridge-remote.trycloudflare.com');
    assert.ok(!afterStopState.pairingUrl?.includes('trycloudflare.com'));
  });
});

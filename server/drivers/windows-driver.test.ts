import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  WindowsDesktopDriver,
  formatPowershellError,
  resolvePowershellScriptPath,
} from './windows-driver';

test('resolvePowershellScriptPath prefers OMNIDESK_RESOURCES_DIR when set', () => {
  const resolved = resolvePowershellScriptPath('desktop-inspect.ps1', {
    env: { OMNIDESK_RESOURCES_DIR: '/opt/OmniDesk/resources' },
    cwd: '/workspace',
  });
  assert.equal(
    resolved,
    path.join('/opt/OmniDesk/resources', 'server', 'drivers', 'powershell', 'desktop-inspect.ps1'),
  );
});

test('resolvePowershellScriptPath uses Electron resourcesPath when OMNIDESK_PACKAGED=1', () => {
  const resolved = resolvePowershellScriptPath('idle-time.ps1', {
    env: { OMNIDESK_PACKAGED: '1' },
    resourcesPath: '/app/OmniDesk MCP/resources',
    cwd: '/different/cwd',
  });
  assert.equal(
    resolved,
    path.join('/app/OmniDesk MCP/resources', 'server', 'drivers', 'powershell', 'idle-time.ps1'),
  );
});

test('resolvePowershellScriptPath falls back to cwd in local dev mode', () => {
  const resolved = resolvePowershellScriptPath('winrt-ocr.ps1', {
    env: {},
    cwd: '/dev/omnidesk-mcp',
  });
  assert.equal(
    resolved,
    path.resolve('/dev/omnidesk-mcp', 'server', 'drivers', 'powershell', 'winrt-ocr.ps1'),
  );
});

test('WindowsDesktopDriver uses native capture provider without PowerShell', async () => {
  const driver = new WindowsDesktopDriver();
  let calls = 0;
  driver.setNativeCaptureProvider(async ({ includeScreenshot }) => {
    calls++;
    return {
      activeWindow: 'Visual Studio Code',
      windows: [
        {
          title: 'Visual Studio Code',
          processName: 'window',
          pid: 0,
          handle: 'window:1',
          className: 'ElectronDesktopSource',
          focused: true,
        },
      ],
      screenshotDataUrl: includeScreenshot ? 'data:image/jpeg;base64,ZmFrZQ==' : undefined,
      resolution: { width: 1920, height: 1080 },
    };
  });

  const snap = await driver.getDesktopState({
    include_ui_tree: false,
    include_screenshot: true,
  });

  assert.equal(calls, 1);
  assert.equal(snap.activeWindow, 'Visual Studio Code');
  assert.equal(snap.windows.length, 1);
  assert.equal(snap.screenshotDataUrl, 'data:image/jpeg;base64,ZmFrZQ==');
  assert.deepEqual(snap.resolution, { width: 1920, height: 1080 });
});

test('formatPowershellError translates Defender AMSI ScriptContainedMaliciousContent into clear guidance', () => {
  const formatted = formatPowershellError(
    new Error('This script contains malicious content and has been blocked by your antivirus software. FullyQualifiedErrorId : ScriptContainedMaliciousContent'),
    'desktop-inspect.ps1',
  );
  assert.match(formatted.message, /Windows Security/i);
  assert.match(formatted.message, /Exclusions/i);
});

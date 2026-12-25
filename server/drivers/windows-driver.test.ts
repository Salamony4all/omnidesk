import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import {
  WindowsDesktopDriver,
  formatPowershellError,
  isSyntheticAiInputIdle,
  resolvePowershellScriptPath,
} from './windows-driver';

test('focus_window reports a missing window without launching or retaining focus', {
  skip: process.platform !== 'win32',
}, async () => {
  const driver = new WindowsDesktopDriver();
  try {
    const result = await driver.performAction({ action: 'focus_window', window_title: randomUUID() });
    assert.equal(result.ok, false);
    assert.equal(result.notFound, true);
    assert.equal(driver.getExplicitlyFocusedWindow(), null);
  } finally {
    driver.dispose();
  }
});

// Opt in on an interactive Windows desktop with two already open, uniquely named windows.
const focusTargets = [process.env.OMNI_FOCUS_FIRST, process.env.OMNI_FOCUS_SECOND];
test('switching and restoring keep both existing windows accessible', {
  skip: process.platform !== 'win32' || !focusTargets.every(Boolean),
}, async () => {
  const driver = new WindowsDesktopDriver();
  try {
    const [first, second] = focusTargets;
    async function focus(window_title: string | undefined) {
      const result = await driver.performAction({ action: 'focus_window', window_title });
      assert.equal(result.ok, true);
      assert.ok(result.windowTitle);
      assert.equal(await driver.getLiveActiveWindowTitle(), result.windowTitle);
      return result.windowTitle;
    }
    const original = await focus(first);
    const other = await focus(second);
    assert.notEqual(original, other);
    assert.equal(await focus(first), original);
    assert.equal(await focus(first), original);
    assert.equal((await driver.performAction({ action: 'minimize_window', window_title: first })).ok, true);
    assert.equal(await focus(first), original);
    assert.equal(await focus(second), other);
    assert.equal(await focus(first), original);
  } finally {
    driver.dispose();
  }
});

test('Windows helpers preserve Unicode in JSON on OEM consoles', {
  skip: process.platform !== 'win32',
}, () => {
  for (const name of ['desktop-inspect', 'desktop-action', 'winrt-ocr', 'uia-action']) {
    const source = readFileSync(path.resolve('server/drivers/powershell', name + '.ps1'), 'utf8');
    // Exercise only the output setup so the test never captures or controls the desktop.
    const setup = source.match(/^\[Console\]::OutputEncoding\s*=.*$/mi)?.[0];
    assert.ok(setup, name);
    const json = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', [
      '[Console]::OutputEncoding = [Text.Encoding]::GetEncoding(437)',
      setup,
      '[pscustomobject]@{text = "• → العربية"} | ConvertTo-Json -Compress',
    ].join('\n')], { windowsHide: true, encoding: 'utf8', timeout: 20_000 });
    assert.equal(JSON.parse(json).text, '• → العربية', name);
  }
});

test('WinRT OCR honors window_title instead of reading the whole desktop', () => {
  const worker = readFileSync(path.resolve('server/drivers/powershell/persistent-worker.ps1'), 'utf8');
  const fallback = readFileSync(path.resolve('server/drivers/powershell/winrt-ocr.ps1'), 'utf8');
  assert.match(worker, /'winrt_ocr'\s+\{\s*Invoke-WinRtOcr -payload \$payload\s*\}/);
  assert.match(worker, /function Invoke-WinRtOcr \{\s*param\(\$payload\)/);
  assert.match(worker, /PrintWindow/);
  assert.match(worker, /\$payload\.window_title/);
  assert.match(fallback, /OMNIDESK_PAYLOAD_JSON/);
  assert.match(fallback, /window_title/);
  assert.match(fallback, /PrintWindow/);
});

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
  assert.equal(snap.screenshotDataUrl, 'data:image/jpeg;base64,ZmFrZQ==');
  assert.equal(snap.uiTree.length, 0);
  if (process.platform !== 'win32') {
    assert.equal(snap.activeWindow, 'Visual Studio Code');
    assert.equal(snap.windows.length, 1);
  } else {
    assert.ok(snap.windows.length >= 1);
  }
  assert.deepEqual(snap.resolution, { width: 1920, height: 1080 });

  let requestedFormat: string | undefined;
  driver.setNativeCaptureProvider(async ({ includeScreenshot, imageFormat }) => {
    requestedFormat = imageFormat;
    return {
      activeWindow: 'Visual Studio Code',
      windows: [],
      screenshotDataUrl: includeScreenshot
        ? `data:image/${imageFormat === 'png' ? 'png' : 'jpeg'};base64,ZmFrZQ==`
        : undefined,
      resolution: { width: 1920, height: 1080 },
    };
  });
  const pngSnap = await driver.getDesktopState({
    include_ui_tree: false,
    include_screenshot: true,
    image_format: 'png',
  });
  assert.equal(requestedFormat, 'png');
  assert.equal(pngSnap.screenshotDataUrl, 'data:image/png;base64,ZmFrZQ==');
  driver.dispose();
});

test('window list includes minimized Win32 windows when the UI tree is omitted', {
  skip: process.platform !== 'win32',
}, async () => {
  const driver = new WindowsDesktopDriver();
  driver.setNativeCaptureProvider(async () => ({
    activeWindow: 'Native Only',
    windows: [
      {
        title: 'Native Only',
        processName: 'window',
        pid: 0,
        handle: 'window:1',
        className: 'ElectronDesktopSource',
        focused: true,
      },
    ],
    resolution: { width: 1920, height: 1080 },
  }));
  try {
    const snap = await driver.getDesktopState({
      include_ui_tree: false,
      include_screenshot: false,
      include_windows: true,
    });
    assert.equal(snap.uiTree.length, 0);
    assert.ok(
      snap.windows.some((window) => window.title !== 'Native Only'),
      'expected the Win32 inspector to replace the native window list',
    );
  } finally {
    driver.dispose();
  }
});

test('formatPowershellError translates Defender AMSI ScriptContainedMaliciousContent into clear guidance', () => {
  const formatted = formatPowershellError(
    new Error('This script contains malicious content and has been blocked by your antivirus software. FullyQualifiedErrorId : ScriptContainedMaliciousContent'),
    'desktop-inspect.ps1',
  );
  assert.match(formatted.message, /Windows Security/i);
  assert.match(formatted.message, /Exclusions/i);
});

test('WindowsDesktopDriver handles wait action natively without spawning PowerShell', async () => {
  const driver = new WindowsDesktopDriver();
  const res = await driver.performAction({ action: 'wait', wait_ms: 15 });
  assert.equal(res.ok, true);
  assert.equal(res.action, 'wait');
  assert.match(res.summary, /Waited 15ms/);
});

test('WindowsDesktopDriver uses native clipboard provider without PowerShell', async () => {
  const driver = new WindowsDesktopDriver();
  let stored = 'initial clipboard';
  driver.setNativeClipboardProvider({
    readText: () => stored,
    writeText: (text: string) => {
      stored = text;
    },
  });

  assert.equal(await driver.getClipboardText(), 'initial clipboard');
  await driver.setClipboardText('updated via electron');
  assert.equal(stored, 'updated via electron');
  assert.equal(await driver.getClipboardText(), 'updated via electron');
});

test('WindowsDesktopDriver uses native app launch provider without PowerShell', async () => {
  const driver = new WindowsDesktopDriver();
  const launched: string[] = [];
  driver.setNativeAppLaunchProvider(async (target: string) => {
    launched.push(target);
    return { ok: true, summary: `Launched ${target} natively` };
  });

  const res = await driver.performAction({ action: 'launch_app', text: 'notepad' });
  assert.equal(res.ok, true);
  assert.equal(res.action, 'launch_app');
  assert.deepEqual(launched, ['notepad']);
  assert.match(res.summary, /Launched notepad natively/);
});

test('isSyntheticAiInputIdle ignores AI input despite PowerShell startup latency while catching real human input', () => {
  // AI performed input at t=1000..1120; idle poll ran t=1130..1520 (390ms PowerShell startup) returning idleMs=380
  assert.equal(
    isSyntheticAiInputIdle({
      idleMs: 380,
      pollStartMs: 1130,
      pollEndMs: 1520,
      lastAiInputStartMs: 1000,
      lastAiInputEndMs: 1120,
    }),
    true,
  );

  // Genuine human click happened at t=2400 well after AI finished at t=1120 -> must NOT be filtered
  assert.equal(
    isSyntheticAiInputIdle({
      idleMs: 80,
      pollStartMs: 2420,
      pollEndMs: 2500,
      lastAiInputStartMs: 1000,
      lastAiInputEndMs: 1120,
    }),
    false,
  );

  // No prior AI input -> never synthetic
  assert.equal(
    isSyntheticAiInputIdle({
      idleMs: 0,
      pollStartMs: 2000,
      pollEndMs: 2100,
      lastAiInputStartMs: 0,
      lastAiInputEndMs: 0,
    }),
    false,
  );
});


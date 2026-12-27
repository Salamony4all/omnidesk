import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AndroidAdbDeviceInfo,
  AndroidAdbStatus,
  AndroidPhoneActionInput,
  AndroidPhoneActionResult,
  AndroidPhoneKey,
} from '../../shared/types.ts';

export type AdbExecResult = {
  stdout: Buffer;
  stderr: Buffer;
};

export type AdbExecFn = (
  binary: string,
  args: string[],
  timeoutMs: number,
) => Promise<AdbExecResult>;

const ALLOWED_ANDROID_KEYS: Record<AndroidPhoneKey, string> = {
  HOME: 'KEYCODE_HOME',
  BACK: 'KEYCODE_BACK',
  RECENTS: 'KEYCODE_APP_SWITCH',
  APP_SWITCH: 'KEYCODE_APP_SWITCH',
  NOTIFICATIONS: 'KEYCODE_NOTIFICATION',
  QUICK_SETTINGS: 'KEYCODE_SETTINGS',
  POWER_DIALOG: 'KEYCODE_POWER',
  LOCK_SCREEN: 'KEYCODE_SLEEP',
  TAKE_SCREENSHOT: 'KEYCODE_SYSRQ',
  ENTER: 'KEYCODE_ENTER',
  DEL: 'KEYCODE_DEL',
  VOLUME_UP: 'KEYCODE_VOLUME_UP',
  VOLUME_DOWN: 'KEYCODE_VOLUME_DOWN',
  VOLUME_MUTE: 'KEYCODE_VOLUME_MUTE',
  MEDIA_PLAY_PAUSE: 'KEYCODE_MEDIA_PLAY_PAUSE',
  MEDIA_PLAY: 'KEYCODE_MEDIA_PLAY',
  MEDIA_PAUSE: 'KEYCODE_MEDIA_PAUSE',
  MEDIA_NEXT: 'KEYCODE_MEDIA_NEXT',
  MEDIA_PREVIOUS: 'KEYCODE_MEDIA_PREVIOUS',
  MEDIA_STOP: 'KEYCODE_MEDIA_STOP',
  WAKEUP: 'KEYCODE_WAKEUP',
};

export function validateAdbHostPort(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 128) {
    return { ok: false, error: 'Host and port are required (e.g. 192.168.1.42:37123).' };
  }
  if (trimmed.startsWith('-') || /\s/.test(trimmed)) {
    return { ok: false, error: 'Invalid host:port format.' };
  }
  const match = /^([a-zA-Z0-9.-]+):(\d{1,5})$/.exec(trimmed);
  if (!match) {
    return { ok: false, error: 'Expected IPv4 or hostname followed by :port (e.g. 192.168.1.42:37123).' };
  }
  const host = match[1];
  const port = Number(match[2]);
  if (host.startsWith('.') || host.endsWith('.') || host.includes('..')) {
    return { ok: false, error: 'Invalid hostname in host:port.' };
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, error: 'Port must be between 1 and 65535.' };
  }
  return { ok: true, value: `${host}:${port}` };
}

export function validateAdbPairCode(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const digits = raw.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(digits)) {
    return { ok: false, error: 'Wireless Debugging pairing code must be exactly 6 digits.' };
  }
  return { ok: true, value: digits };
}

export const KNOWN_ANDROID_APPS: Readonly<Record<string, string>> = {
  chrome: 'com.android.chrome',
  browser: 'com.android.chrome',
  brave: 'com.brave.browser',
  'brave - beta': 'com.brave.browser_beta',
  'brave beta': 'com.brave.browser_beta',
  brave_beta: 'com.brave.browser_beta',
  'brave nightly': 'com.brave.browser_nightly',
  'chrome beta': 'com.chrome.beta',
  firefox: 'org.mozilla.firefox',
  'firefox beta': 'org.mozilla.firefox_beta',
  edge: 'com.microsoft.emmx',
  'edge beta': 'com.microsoft.emmx.beta',
  opera: 'com.opera.browser',
  'samsung internet': 'com.sec.android.app.sbrowser',
  whatsapp: 'com.whatsapp',
  messages: 'com.google.android.apps.messaging',
  sms: 'com.google.android.apps.messaging',
  youtube: 'com.google.android.youtube',
  settings: 'com.android.settings',
  spotify: 'com.spotify.music',
  maps: 'com.google.android.apps.maps',
  'google maps': 'com.google.android.apps.maps',
  gmail: 'com.google.android.gm',
  mail: 'com.google.android.gm',
  telegram: 'org.telegram.messenger',
  instagram: 'com.instagram.android',
  camera: 'com.android.camera2',
  clock: 'com.google.android.deskclock',
  alarm: 'com.google.android.deskclock',
  calculator: 'com.google.android.calculator',
  calendar: 'com.google.android.calendar',
  contacts: 'com.google.android.contacts',
  phone: 'com.google.android.dialer',
  dialer: 'com.google.android.dialer',
  photos: 'com.google.android.apps.photos',
  files: 'com.google.android.apps.nbu.files',
  notes: 'com.google.android.keep',
  keep: 'com.google.android.keep',
  'play store': 'com.android.vending',
  playstore: 'com.android.vending',
};

export function validateAndroidPackageName(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)+$/.test(trimmed) || trimmed.length > 128) {
    return { ok: false, error: 'Invalid Android package name (e.g. com.android.chrome).' };
  }
  return { ok: true, value: trimmed };
}

/**
 * Resolves either a common spoken app name (e.g. "WhatsApp", "YouTube", "Google Maps")
 * or an explicit Android package name (e.g. "com.whatsapp") into a validated package ID.
 */
export function resolveAndroidAppPackage(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'App name or package name is required.' };
  }
  const normalized = trimmed.toLowerCase().replace(/\s+/g, ' ');
  const mapped = KNOWN_ANDROID_APPS[normalized];
  if (mapped) {
    return { ok: true, value: mapped };
  }
  return validateAndroidPackageName(trimmed);
}

export function validateAndroidKeycode(raw: unknown): AndroidPhoneKey | null {
  if (typeof raw !== 'string') return null;
  const upper = raw.trim().toUpperCase() as AndroidPhoneKey;
  return upper in ALLOWED_ANDROID_KEYS ? upper : null;
}

/**
 * Sanitizes text for `adb shell input text` without allowing shell metacharacter execution.
 * Strips control characters, caps length at 300 chars, and keeps safe printable ASCII characters.
 */
export function sanitizeAndroidInputText(raw: string): string {
  const cleaned = raw
    .replace(/[\r\n\t\x00-\x1f\x7f]/g, ' ')
    .trim()
    .slice(0, 300);
  // Keep safe printable characters; escape spaces as %s and drop shell control tokens.
  return cleaned
    .replace(/[`$"\\;|&<>()!~*?#[\]{}']/g, '')
    .replace(/\s+/g, '%s');
}

export function parseAdbDevicesOutput(stdout: string): AndroidAdbDeviceInfo[] {
  const lines = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('List of devices') && !line.startsWith('* '));

  const devices: AndroidAdbDeviceInfo[] = [];
  for (const line of lines) {
    const parts = line.split(/\s+/);
    if (parts.length < 2) continue;
    const serial = parts[0];
    const rawState = parts[1];
    const state: AndroidAdbDeviceInfo['state'] =
      rawState === 'device' || rawState === 'unauthorized' || rawState === 'offline'
        ? rawState
        : 'unknown';

    const meta = parts.slice(2);
    const findProp = (prefix: string): string | null => {
      const hit = meta.find((item) => item.startsWith(`${prefix}:`));
      return hit ? hit.slice(prefix.length + 1).replace(/_/g, ' ') : null;
    };

    const isWireless =
      serial.includes(':') ||
      serial.includes('._adb-tls-connect.') ||
      serial.includes('._adb-tls-pairing.');

    devices.push({
      serial,
      state,
      transport: isWireless ? 'wireless' : 'usb',
      model: findProp('model'),
      product: findProp('product'),
    });
  }
  return devices;
}

export function parseWmSizeOutput(stdout: string): { width: number; height: number } | null {
  // Prefer Override size over Physical size if both are present
  const overrideMatch = /Override size:\s*(\d+)x(\d+)/i.exec(stdout);
  if (overrideMatch) {
    const width = Number(overrideMatch[1]);
    const height = Number(overrideMatch[2]);
    if (width > 0 && height > 0) return { width, height };
  }
  const physicalMatch = /Physical size:\s*(\d+)x(\d+)/i.exec(stdout);
  if (physicalMatch) {
    const width = Number(physicalMatch[1]);
    const height = Number(physicalMatch[2]);
    if (width > 0 && height > 0) return { width, height };
  }
  return null;
}

export function mapNormalizedToAndroidPixels(
  normX: number,
  normY: number,
  width: number,
  height: number,
): { x: number; y: number } {
  const clampedX = Math.max(0, Math.min(1000, Number.isFinite(normX) ? normX : 500));
  const clampedY = Math.max(0, Math.min(1000, Number.isFinite(normY) ? normY : 500));
  return {
    x: Math.round((clampedX / 1000) * Math.max(1, width - 1)),
    y: Math.round((clampedY / 1000) * Math.max(1, height - 1)),
  };
}

function defaultExecAdb(binary: string, args: string[], timeoutMs: number): Promise<AdbExecResult> {
  return new Promise((resolve, reject) => {
    execFile(
      binary,
      args,
      {
        shell: false,
        timeout: timeoutMs,
        encoding: 'buffer',
        maxBuffer: 20 * 1024 * 1024,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (error) {
          const stderrText = Buffer.isBuffer(stderr) ? stderr.toString('utf8').trim() : String(stderr ?? '').trim();
          const err = new Error(stderrText || error.message);
          (err as NodeJS.ErrnoException).code = (error as NodeJS.ErrnoException).code;
          reject(err);
          return;
        }
        resolve({
          stdout: Buffer.isBuffer(stdout) ? stdout : Buffer.from(String(stdout ?? '')),
          stderr: Buffer.isBuffer(stderr) ? stderr : Buffer.from(String(stderr ?? '')),
        });
      },
    );
  });
}

function detectAdbBinaryCandidates(): string[] {
  const candidates: string[] = [];
  if (process.env.OMNIDESK_ADB_PATH?.trim()) {
    candidates.push(process.env.OMNIDESK_ADB_PATH.trim());
  }
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    candidates.push(path.join(localAppData, 'Android', 'Sdk', 'platform-tools', 'adb.exe'));
    candidates.push('adb.exe');
  }
  candidates.push('adb');
  return candidates;
}

export class AndroidAdbDriver {
  private readonly execFn: AdbExecFn;
  private resolvedBinary: string | null = null;
  private cachedResolution: { serial: string; width: number; height: number } | null = null;
  private lastError: string | null = null;
  private lastStatus: AndroidAdbStatus;

  constructor(options?: { execFn?: AdbExecFn; binaryPath?: string }) {
    this.execFn = options?.execFn ?? defaultExecAdb;
    if (options?.binaryPath) {
      this.resolvedBinary = options.binaryPath;
    }
    this.lastStatus = {
      adbAvailable: false,
      adbPath: this.resolvedBinary,
      connected: false,
      activeSerial: null,
      deviceModel: null,
      transport: null,
      resolution: null,
      devices: [],
      lastError: null,
      checkedAt: new Date().toISOString(),
    };
  }

  getCachedStatus(): AndroidAdbStatus {
    return { ...this.lastStatus, devices: [...this.lastStatus.devices] };
  }

  private async resolveBinary(): Promise<string | null> {
    if (this.resolvedBinary) return this.resolvedBinary;
    for (const candidate of detectAdbBinaryCandidates()) {
      // If absolute path, check existence first to avoid unnecessary spawn
      if (path.isAbsolute(candidate) && !fs.existsSync(candidate)) {
        continue;
      }
      try {
        await this.execFn(candidate, ['version'], 3000);
        this.resolvedBinary = candidate;
        return candidate;
      } catch {
        // try next candidate
      }
    }
    return null;
  }

  async getStatus(): Promise<AndroidAdbStatus> {
    const now = new Date().toISOString();
    const binary = await this.resolveBinary();
    if (!binary) {
      this.lastStatus = {
        adbAvailable: false,
        adbPath: null,
        connected: false,
        activeSerial: null,
        deviceModel: null,
        transport: null,
        resolution: null,
        devices: [],
        lastError:
          'Android Platform-Tools (adb) not found on this PC. Install Android Platform-Tools or set OMNIDESK_ADB_PATH to enable autonomous Android Phone Self-Control.',
        checkedAt: now,
      };
      return this.getCachedStatus();
    }

    try {
      const { stdout } = await this.execFn(binary, ['devices', '-l'], 5000);
      const devices = parseAdbDevicesOutput(stdout.toString('utf8'));
      const active = devices.find((d) => d.state === 'device') ?? null;
      let resolution: { width: number; height: number } | null = null;

      if (active) {
        if (this.cachedResolution && this.cachedResolution.serial === active.serial) {
          resolution = { width: this.cachedResolution.width, height: this.cachedResolution.height };
        } else {
          try {
            const sizeRes = await this.execFn(binary, ['-s', active.serial, 'shell', 'wm', 'size'], 4000);
            const parsed = parseWmSizeOutput(sizeRes.stdout.toString('utf8'));
            if (parsed) {
              this.cachedResolution = { serial: active.serial, ...parsed };
              resolution = parsed;
            }
          } catch {
            // fallback to default modern phone dimensions if wm size is unavailable
            resolution = { width: 1080, height: 2400 };
          }
        }
      }

      this.lastStatus = {
        adbAvailable: true,
        adbPath: binary,
        connected: Boolean(active),
        activeSerial: active?.serial ?? null,
        deviceModel: active?.model ?? active?.product ?? null,
        transport: active?.transport ?? null,
        resolution,
        devices,
        lastError: active ? null : this.lastError,
        checkedAt: now,
      };
      return this.getCachedStatus();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to query adb devices.';
      this.lastError = msg;
      this.lastStatus = {
        adbAvailable: true,
        adbPath: binary,
        connected: false,
        activeSerial: null,
        deviceModel: null,
        transport: null,
        resolution: null,
        devices: [],
        lastError: msg,
        checkedAt: now,
      };
      return this.getCachedStatus();
    }
  }

  async pairWireless(hostPortRaw: string, pairCodeRaw: string): Promise<{ ok: boolean; message: string; status: AndroidAdbStatus }> {
    const hp = validateAdbHostPort(hostPortRaw);
    if (!hp.ok) {
      return { ok: false, message: hp.error, status: await this.getStatus() };
    }
    const code = validateAdbPairCode(pairCodeRaw);
    if (!code.ok) {
      return { ok: false, message: code.error, status: await this.getStatus() };
    }
    const binary = await this.resolveBinary();
    if (!binary) {
      const status = await this.getStatus();
      return { ok: false, message: status.lastError || 'adb not found.', status };
    }

    try {
      const { stdout, stderr } = await this.execFn(binary, ['pair', hp.value, code.value], 12_000);
      const output = `${stdout.toString('utf8')} ${stderr.toString('utf8')}`.trim();
      const succeeded = /successfully paired/i.test(output);
      if (!succeeded) {
        this.lastError = output || 'Wireless pairing did not succeed.';
        return { ok: false, message: this.lastError, status: await this.getStatus() };
      }
      this.lastError = null;
      return { ok: true, message: output, status: await this.getStatus() };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'adb pair failed.';
      this.lastError = msg;
      return { ok: false, message: msg, status: await this.getStatus() };
    }
  }

  async connectWireless(hostPortRaw: string): Promise<{ ok: boolean; message: string; status: AndroidAdbStatus }> {
    const hp = validateAdbHostPort(hostPortRaw);
    if (!hp.ok) {
      return { ok: false, message: hp.error, status: await this.getStatus() };
    }
    const binary = await this.resolveBinary();
    if (!binary) {
      const status = await this.getStatus();
      return { ok: false, message: status.lastError || 'adb not found.', status };
    }

    try {
      const { stdout, stderr } = await this.execFn(binary, ['connect', hp.value], 10_000);
      const output = `${stdout.toString('utf8')} ${stderr.toString('utf8')}`.trim();
      const succeeded = /connected to|already connected/i.test(output);
      if (!succeeded) {
        this.lastError = output || 'Unable to connect to Android wireless device.';
        return { ok: false, message: this.lastError, status: await this.getStatus() };
      }
      this.lastError = null;
      return { ok: true, message: output, status: await this.getStatus() };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'adb connect failed.';
      this.lastError = msg;
      return { ok: false, message: msg, status: await this.getStatus() };
    }
  }

  async disconnect(targetHostPort?: string): Promise<{ ok: boolean; message: string; status: AndroidAdbStatus }> {
    const binary = await this.resolveBinary();
    if (!binary) {
      const status = await this.getStatus();
      return { ok: false, message: status.lastError || 'adb not found.', status };
    }

    const args = ['disconnect'];
    if (targetHostPort?.trim()) {
      const hp = validateAdbHostPort(targetHostPort);
      if (!hp.ok) {
        return { ok: false, message: hp.error, status: await this.getStatus() };
      }
      args.push(hp.value);
    }

    try {
      const { stdout } = await this.execFn(binary, args, 5000);
      this.cachedResolution = null;
      this.lastError = null;
      return {
        ok: true,
        message: stdout.toString('utf8').trim() || 'Disconnected wireless Android devices.',
        status: await this.getStatus(),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'adb disconnect failed.';
      this.lastError = msg;
      return { ok: false, message: msg, status: await this.getStatus() };
    }
  }

  async captureScreenPng(): Promise<{ ok: true; png: Buffer; width: number; height: number } | { ok: false; error: string }> {
    const status = await this.getStatus();
    if (!status.adbAvailable || !status.adbPath) {
      return { ok: false, error: status.lastError || 'adb not found on this PC.' };
    }
    if (!status.connected || !status.activeSerial) {
      return { ok: false, error: 'No Android device connected. Connect via USB or Wireless Debugging first.' };
    }

    try {
      const { stdout } = await this.execFn(
        status.adbPath,
        ['-s', status.activeSerial, 'exec-out', 'screencap', '-p'],
        8000,
      );
      if (!stdout || stdout.length < 32) {
        return { ok: false, error: 'Android screencap returned an empty frame.' };
      }
      const res = status.resolution ?? { width: 1080, height: 2400 };
      return { ok: true, png: stdout, width: res.width, height: res.height };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to capture Android screen.';
      this.lastError = msg;
      return { ok: false, error: msg };
    }
  }

  async dumpUiXml(): Promise<{ ok: true; xml: string } | { ok: false; error: string }> {
    const status = await this.getStatus();
    if (!status.adbAvailable || !status.adbPath) {
      return { ok: false, error: status.lastError || 'adb not found on this PC.' };
    }
    if (!status.connected || !status.activeSerial) {
      return { ok: false, error: 'No Android device connected. Connect via USB or Wireless Debugging first.' };
    }
    const serial = status.activeSerial;
    const dumpPath = '/data/local/tmp/omnidesk-ui.xml';
    try {
      await this.execFn(status.adbPath, ['-s', serial, 'shell', 'uiautomator', 'dump', dumpPath], 8000);
      const { stdout } = await this.execFn(status.adbPath, ['-s', serial, 'exec-out', 'cat', dumpPath], 8000);
      const xml = stdout.toString('utf8');
      if (!xml.includes('<node')) return { ok: false, error: 'Android UI dump returned no controls.' };
      return { ok: true, xml };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to read the Android UI tree.';
      this.lastError = msg;
      return { ok: false, error: msg };
    }
  }

  async executeAction(input: AndroidPhoneActionInput): Promise<AndroidPhoneActionResult> {
    const status = await this.getStatus();
    if (!status.adbAvailable || !status.adbPath) {
      return {
        ok: false,
        action: input.action,
        summary: 'ADB unavailable',
        error: status.lastError || 'adb not found on this PC.',
      };
    }
    if (!status.connected || !status.activeSerial) {
      return {
        ok: false,
        action: input.action,
        summary: 'No Android device connected',
        error: 'Connect your Android phone via USB or Wireless Debugging first.',
      };
    }

    const serial = status.activeSerial;
    const res = status.resolution ?? { width: 1080, height: 2400 };

    try {
      switch (input.action) {
        case 'tap': {
          const pt = mapNormalizedToAndroidPixels(input.x ?? 500, input.y ?? 500, res.width, res.height);
          await this.execFn(status.adbPath, ['-s', serial, 'shell', 'input', 'tap', String(pt.x), String(pt.y)], 5000);
          return { ok: true, action: 'tap', serial, summary: `Tapped Android (${pt.x}, ${pt.y})` };
        }
        case 'long_press': {
          const pt = mapNormalizedToAndroidPixels(input.x ?? 500, input.y ?? 500, res.width, res.height);
          const ms = Math.max(300, Math.min(3000, Math.round(input.durationMs ?? 700)));
          await this.execFn(
            status.adbPath,
            ['-s', serial, 'shell', 'input', 'swipe', String(pt.x), String(pt.y), String(pt.x), String(pt.y), String(ms)],
            6000,
          );
          return { ok: true, action: 'long_press', serial, summary: `Long-pressed Android (${pt.x}, ${pt.y})` };
        }
        case 'swipe': {
          const start = mapNormalizedToAndroidPixels(input.x ?? 500, input.y ?? 700, res.width, res.height);
          const end = mapNormalizedToAndroidPixels(input.toX ?? 500, input.toY ?? 300, res.width, res.height);
          const ms = Math.max(80, Math.min(2000, Math.round(input.durationMs ?? 280)));
          await this.execFn(
            status.adbPath,
            ['-s', serial, 'shell', 'input', 'swipe', String(start.x), String(start.y), String(end.x), String(end.y), String(ms)],
            6000,
          );
          return {
            ok: true,
            action: 'swipe',
            serial,
            summary: `Swiped Android (${start.x},${start.y}) -> (${end.x},${end.y})`,
          };
        }
        case 'key': {
          const key = validateAndroidKeycode(input.key);
          if (!key) {
            return {
              ok: false,
              action: 'key',
              summary: 'Invalid Android key',
              error: `Unsupported Android key. Allowed: ${Object.keys(ALLOWED_ANDROID_KEYS).join(', ')}`,
            };
          }
          await this.execFn(
            status.adbPath,
            ['-s', serial, 'shell', 'input', 'keyevent', ALLOWED_ANDROID_KEYS[key]],
            5000,
          );
          return { ok: true, action: 'key', serial, summary: `Sent Android key ${key}` };
        }
        case 'type': {
          const sanitized = sanitizeAndroidInputText(input.text ?? '');
          if (!sanitized) {
            return { ok: false, action: 'type', summary: 'Empty text', error: 'Text cannot be empty.' };
          }
          await this.execFn(status.adbPath, ['-s', serial, 'shell', 'input', 'text', sanitized], 6000);
          return { ok: true, action: 'type', serial, summary: `Typed text on Android (${sanitized.length} chars)` };
        }
        case 'launch_app': {
          const pkg = resolveAndroidAppPackage(input.packageName ?? input.text ?? '');
          if (!pkg.ok) {
            return { ok: false, action: 'launch_app', summary: 'Invalid app or package name', error: pkg.error };
          }
          await this.execFn(
            status.adbPath,
            ['-s', serial, 'shell', 'monkey', '-p', pkg.value, '-c', 'android.intent.category.LAUNCHER', '1'],
            8000,
          );
          return { ok: true, action: 'launch_app', serial, summary: `Launched ${pkg.value} on Android` };
        }
        case 'scroll': {
          const dir = input.direction || 'down';
          const coords =
            dir === 'up'
              ? { x: 500, y: 300, toX: 500, toY: 750 }
              : dir === 'left'
                ? { x: 200, y: 500, toX: 800, toY: 500 }
                : dir === 'right'
                  ? { x: 800, y: 500, toX: 200, toY: 500 }
                  : { x: 500, y: 750, toX: 500, toY: 300 };
          const start = mapNormalizedToAndroidPixels(coords.x, coords.y, res.width, res.height);
          const end = mapNormalizedToAndroidPixels(coords.toX, coords.toY, res.width, res.height);
          await this.execFn(
            status.adbPath,
            ['-s', serial, 'shell', 'input', 'swipe', String(start.x), String(start.y), String(end.x), String(end.y), '280'],
            6000,
          );
          return { ok: true, action: 'scroll', serial, summary: `Scrolled Android ${dir}` };
        }
        case 'wake': {
          await this.execFn(status.adbPath, ['-s', serial, 'shell', 'input', 'keyevent', 'KEYCODE_WAKEUP'], 5000);
          return { ok: true, action: 'wake', serial, summary: 'Woke Android screen' };
        }
        case 'open_url': {
          const rawUrl = (input.url ?? input.text ?? '').trim();
          if (!rawUrl || !/^(https?|tel|mailto|geo):/i.test(rawUrl)) {
            return {
              ok: false,
              action: 'open_url',
              summary: 'Invalid URL',
              error: 'URL must start with http://, https://, tel:, mailto:, or geo:.',
            };
          }
          const amArgs = ['-s', serial, 'shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', rawUrl];
          const browserHint = input.browser?.trim();
          let usedBrowser = '';
          if (browserHint && browserHint.toLowerCase() !== 'default' && /^https?:/i.test(rawUrl)) {
            const resolved = resolveAndroidAppPackage(browserHint);
            if (resolved.ok) {
              amArgs.push('-p', resolved.value);
              usedBrowser = browserHint;
            }
          }
          await this.execFn(status.adbPath, amArgs, 6000);
          return {
            ok: true,
            action: 'open_url',
            serial,
            summary: `Opened ${rawUrl}${usedBrowser ? ` in ${usedBrowser}` : ''} on Android`,
          };
        }
        case 'clipboard_read':
        case 'clipboard_write':
        case 'list_apps':
          return {
            ok: false,
            action: input.action,
            summary: `${input.action} requires the OmniDesk Phone bridge`,
            error: 'Open OmniDesk Phone to use clipboard sync and installed-app discovery.',
          };
        default:
          return { ok: false, action: input.action, summary: 'Unsupported action', error: 'Unsupported Android action.' };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Android action failed.';
      this.lastError = msg;
      return { ok: false, action: input.action, serial, summary: 'Android action failed', error: msg };
    }
  }
}

import { setTimeout as delay } from 'node:timers/promises';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  DesktopSnapshot,
  InstalledBrowserOption,
  OcrTextBlock,
  RuntimeMode,
  WindowInfo,
} from '../../shared/types.ts';
import { detectRuntimeMode, sanitizeChildEnv } from '../core/env-sanitizer.ts';
import {
  filterIgnoredOverlayWindows,
  isIgnoredSystemOverlayWindow,
  isVisionDisabled,
  sanitizeUiNodesForPasswords,
  wrapUntrustedScreenData,
} from '../core/safety.ts';
import {
  resolveDesktopCoordinates,
  type DesktopCoordSpace,
} from '../agent/computer-use.ts';
import { PersistentWindowsWorker } from './windows-worker.ts';
import { computeFrameHash } from './vision-optimizer.ts';

const execFileAsync = promisify(execFile);

function desktopBrowserCandidates(): ReadonlyArray<{ id: string; label: string; paths: string[] }> {
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const localApp = process.env.LOCALAPPDATA || '';
  return [
    {
      id: 'brave',
      label: 'Brave',
      paths: [
        path.join(pf, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
        path.join(pf86, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
        localApp ? path.join(localApp, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe') : '',
      ],
    },
    {
      id: 'brave_beta',
      label: 'Brave - Beta',
      paths: [
        path.join(pf, 'BraveSoftware', 'Brave-Browser-Beta', 'Application', 'brave.exe'),
        path.join(pf86, 'BraveSoftware', 'Brave-Browser-Beta', 'Application', 'brave.exe'),
        localApp ? path.join(localApp, 'BraveSoftware', 'Brave-Browser-Beta', 'Application', 'brave.exe') : '',
      ],
    },
    {
      id: 'chrome',
      label: 'Chrome',
      paths: [
        path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        localApp ? path.join(localApp, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
      ],
    },
    {
      id: 'chrome_beta',
      label: 'Chrome Beta',
      paths: [
        path.join(pf, 'Google', 'Chrome Beta', 'Application', 'chrome.exe'),
        path.join(pf86, 'Google', 'Chrome Beta', 'Application', 'chrome.exe'),
        localApp ? path.join(localApp, 'Google', 'Chrome Beta', 'Application', 'chrome.exe') : '',
      ],
    },
    {
      id: 'edge',
      label: 'Edge',
      paths: [
        path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      ],
    },
    {
      id: 'edge_beta',
      label: 'Edge Beta',
      paths: [
        path.join(pf86, 'Microsoft', 'Edge Beta', 'Application', 'msedge.exe'),
        path.join(pf, 'Microsoft', 'Edge Beta', 'Application', 'msedge.exe'),
      ],
    },
    {
      id: 'firefox',
      label: 'Firefox',
      paths: [
        path.join(pf, 'Mozilla Firefox', 'firefox.exe'),
        path.join(pf86, 'Mozilla Firefox', 'firefox.exe'),
        localApp ? path.join(localApp, 'Mozilla Firefox', 'firefox.exe') : '',
      ],
    },
  ];
}

/**
 * Lists desktop browsers installed on this Windows host.
 */
export function listInstalledDesktopBrowsers(): InstalledBrowserOption[] {
  if (process.platform !== 'win32') return [];
  const found: InstalledBrowserOption[] = [];
  for (const entry of desktopBrowserCandidates()) {
    if (entry.paths.some((candidate) => candidate && fs.existsSync(candidate))) {
      found.push({ id: entry.id, label: entry.label, source: 'installed' });
    }
  }
  return found;
}

/**
 * Resolves a desktop browser executable path on Windows for safe direct launching.
 */
export function resolveDesktopBrowserBinary(browser: string): string | null {
  const clean = browser.trim().toLowerCase();
  if (!clean || clean === 'default') return null;
  if (process.platform !== 'win32') return null;

  const norm = clean.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  const byId = new Map(desktopBrowserCandidates().map((entry) => [entry.id, entry.paths]));

  let lookupOrder: string[] = [];
  if (norm === 'brave beta') {
    lookupOrder = ['brave_beta', 'brave'];
  } else if (norm.includes('brave')) {
    lookupOrder = ['brave', 'brave_beta'];
  } else if (norm === 'chrome beta') {
    lookupOrder = ['chrome_beta', 'chrome'];
  } else if (norm.includes('chrome')) {
    lookupOrder = ['chrome', 'chrome_beta'];
  } else if (norm === 'edge beta') {
    lookupOrder = ['edge_beta', 'edge'];
  } else if (norm.includes('edge')) {
    lookupOrder = ['edge', 'edge_beta'];
  } else if (norm.includes('firefox')) {
    lookupOrder = ['firefox'];
  }

  for (const key of lookupOrder) {
    for (const candidate of byId.get(key) ?? []) {
      if (candidate && fs.existsSync(candidate)) {
        return candidate;
      }
    }
  }
  return null;
}

export interface NativeDesktopCaptureResult {
  activeWindow: string;
  windows: WindowInfo[];
  screenshotDataUrl?: string;
  screenshotSize?: { width: number; height: number };
  resolution: { width: number; height: number };
  virtualBounds?: { x: number; y: number; width: number; height: number };
}

export type NativeDesktopCaptureProvider = (options: {
  includeScreenshot: boolean;
  includeWindows?: boolean;
  windowTitle?: string;
  maxWidth?: number;
  jpegQuality?: number;
  imageFormat?: 'jpeg' | 'png';
}) => Promise<NativeDesktopCaptureResult>;

export interface NativeClipboardProvider {
  readText: () => Promise<string> | string;
  writeText: (text: string) => Promise<void> | void;
}

export type NativeAppLaunchProvider = (
  target: string,
) => Promise<{ ok: boolean; summary: string }>;

export interface DesktopStateArgs {
  window_title?: string;
  include_ui_tree?: boolean;
  include_screenshot?: boolean;
  include_windows?: boolean;
  max_width?: number;
  jpeg_quality?: number;
  image_format?: 'jpeg' | 'png';
  no_vision?: boolean;
}

export interface DesktopActionArgs {
  action:
    | 'move'
    | 'hover'
    | 'click'
    | 'double_click'
    | 'right_click'
    | 'middle_click'
    | 'drag'
    | 'scroll'
    | 'type'
    | 'hotkey'
    | 'focus_window'
    | 'minimize_window'
    | 'maximize_window'
    | 'launch_app'
    | 'list_apps'
    | 'open_url'
    | 'set_value'
    | 'wait';
  x?: number;
  y?: number;
  to_x?: number;
  to_y?: number;
  coord_space?: DesktopCoordSpace;
  delta?: number;
  delta_x?: number;
  delta_y?: number;
  wait_ms?: number;
  element_ref?: string;
  element_id?: string;
  text?: string;
  url?: string;
  browser?: string;
  query?: string;
  keys?: string;
  window_title?: string;
  restore_cursor?: boolean;
}

/**
 * Determines whether a Windows GetLastInputInfo() idle reading was triggered
 * by OmniDesk's own synthetic mouse/keyboard injection (including cursor restore)
 * rather than genuine human mouse/keyboard activity.
 */
export function isSyntheticAiInputIdle(params: {
  idleMs: number;
  pollStartMs: number;
  pollEndMs: number;
  lastAiInputStartMs: number;
  lastAiInputEndMs: number;
}): boolean {
  if (params.lastAiInputEndMs <= 0) return false;
  // Because idle-time.ps1 runs asynchronously between pollStartMs and pollEndMs,
  // the actual OS last-input timestamp lies within [pollStartMs - idleMs, pollEndMs - idleMs].
  const osInputMin = params.pollStartMs - params.idleMs;
  const osInputMax = params.pollEndMs - params.idleMs;
  const aiWindowStart = params.lastAiInputStartMs - 150;
  const aiWindowEnd = params.lastAiInputEndMs + 450;

  // If the OS input timestamp window overlaps OmniDesk's own synthetic injection window,
  // it is our own synthetic click/key/restore rather than human interruption.
  return osInputMax >= aiWindowStart && osInputMin <= aiWindowEnd;
}

export function formatPowershellError(err: unknown, scriptName: string): Error {
  const raw = err instanceof Error ? err.message : String(err);
  const stderr =
    err && typeof err === 'object' && 'stderr' in err && typeof (err as { stderr?: unknown }).stderr === 'string'
      ? (err as { stderr: string }).stderr
      : '';
  const combined = `${raw}\n${stderr}`;

  if (
    combined.includes('ScriptContainedMaliciousContent') ||
    /blocked by your antivirus software/i.test(combined)
  ) {
    return new Error(
      `Windows Security (Defender AMSI) blocked the local automation helper (${scriptName}). To enable Windows UIAutomation and mouse/keyboard control, open Windows Security -> Virus & threat protection -> Manage settings -> Exclusions and add the OmniDesk MCP install folder (%LOCALAPPDATA%\\Programs\\OmniDesk MCP).`,
    );
  }
  return err instanceof Error ? err : new Error(raw);
}

export function resolvePowershellScriptPath(
  scriptName: string,
  options?: {
    env?: NodeJS.ProcessEnv;
    resourcesPath?: string;
    cwd?: string;
  },
): string {
  const env = options?.env ?? process.env;
  const resourcesDir =
    env.OMNIDESK_RESOURCES_DIR?.trim() ||
    (env.OMNIDESK_PACKAGED === '1'
      ? (options?.resourcesPath ?? (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath)
      : undefined);

  if (resourcesDir) {
    return path.join(resourcesDir, 'server', 'drivers', 'powershell', scriptName);
  }

  return path.resolve(
    options?.cwd ?? process.cwd(),
    'server',
    'drivers',
    'powershell',
    scriptName,
  );
}

export class WindowsDesktopDriver {
  private readonly runtimeMode: RuntimeMode;
  private lastSnapshot: DesktopSnapshot | null = null;
  private explicitlyFocusedWindow: string | null = null;
  private nativeCaptureProvider: NativeDesktopCaptureProvider | null = null;
  private nativeClipboardProvider: NativeClipboardProvider | null = null;
  private nativeAppLaunchProvider: NativeAppLaunchProvider | null = null;
  private lastAiInputStartMs = 0;
  private lastAiInputEndMs = 0;
  private persistentWorker: PersistentWindowsWorker | null = null;
  private workerCooldownUntil = 0;
  private lastRemoteFrameCache: {
    capturedAtMs: number;
    maxWidth: number;
    jpegQuality: number;
    frame: {
      base64: string;
      mimeType: string;
      hash: string;
      width: number;
      height: number;
      activeWindow: string;
      timestamp: string;
    };
  } | null = null;
  private cachedQuickApps: { items: string[]; updatedAt: number } | null = null;

  constructor() {
    this.runtimeMode = detectRuntimeMode();
  }

  private getPersistentWorker(): PersistentWindowsWorker | null {
    if (this.runtimeMode === 'unix-host') return null;
    if (process.env.OMNIDESK_DISABLE_PERSISTENT_WORKER === '1') return null;
    if (Date.now() < this.workerCooldownUntil) return null;
    if (!this.persistentWorker) {
      this.persistentWorker = new PersistentWindowsWorker({
        scriptPath: resolvePowershellScriptPath('persistent-worker.ps1'),
      });
    }
    return this.persistentWorker;
  }

  private async tryWorkerCall<T>(
    op: 'idle_ms' | 'get_foreground' | 'desktop_inspect' | 'desktop_action' | 'winrt_ocr' | 'uia_action',
    payload: Record<string, unknown>,
    timeoutMs: number,
  ): Promise<T | null> {
    const worker = this.getPersistentWorker();
    if (!worker) return null;
    try {
      return await worker.call<T>(op, payload, timeoutMs);
    } catch {
      // Cool down briefly before retrying persistent worker so fallback scripts run immediately
      this.workerCooldownUntil = Date.now() + 60_000;
      return null;
    }
  }

  dispose(): void {
    this.persistentWorker?.dispose();
    this.persistentWorker = null;
  }

  /**
   * Registers Electron's native C++ `desktopCapturer` provider so live screen
   * screenshots and window enumeration work natively without spawning PowerShell
   * (avoiding Windows Defender AMSI false positives completely for screen vision).
   */
  setNativeCaptureProvider(provider: NativeDesktopCaptureProvider | null): void {
    this.nativeCaptureProvider = provider;
  }

  hasNativeCaptureProvider(): boolean {
    return Boolean(this.nativeCaptureProvider);
  }

  /**
   * Registers Electron's native `clipboard` provider so clipboard reads and writes
   * run directly in-process without PowerShell.
   */
  setNativeClipboardProvider(provider: NativeClipboardProvider | null): void {
    this.nativeClipboardProvider = provider;
  }

  /**
   * Registers Electron/Node native app launcher so `desktop_action(launch_app)`
   * launches applications cleanly without spawning PowerShell.
   */
  setNativeAppLaunchProvider(provider: NativeAppLaunchProvider | null): void {
    this.nativeAppLaunchProvider = provider;
  }

  getRuntimeMode(): RuntimeMode {
    return this.runtimeMode;
  }

  getLastSnapshot(): DesktopSnapshot | null {
    return this.lastSnapshot;
  }

  getActiveWindowTitle(): string {
    return this.lastSnapshot?.activeWindow ?? '';
  }

  /**
   * Queries the live OS foreground window title on Windows so safety guards
   * (such as the AI Assistant Window Guard) never rely solely on stale snapshots.
   */
  async getLiveActiveWindowTitle(): Promise<string> {
    if (this.runtimeMode === 'unix-host') {
      return this.lastSnapshot?.activeWindow ?? '';
    }
    const fast = await this.tryWorkerCall<{ data?: string }>('get_foreground', {}, 3_500);
    if (fast && typeof fast.data === 'string' && fast.data.trim()) {
      return fast.data.trim();
    }
    const scriptPath = resolvePowershellScriptPath('desktop-action.ps1');
    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
        {
          env: {
            ...sanitizeChildEnv(),
            OMNIDESK_PAYLOAD_JSON: JSON.stringify({ action: 'get_foreground' }),
          },
          windowsHide: true,
          timeout: 3_500,
        },
      );
      const parsed = JSON.parse(stdout.trim());
      if (typeof parsed.data === 'string' && parsed.data.trim()) {
        return parsed.data.trim();
      }
    } catch {
      // Fall back to last known active window if PowerShell is unavailable
    }
    return this.lastSnapshot?.activeWindow ?? '';
  }

  /**
   * Releases any potentially held keyboard modifier keys (Ctrl, Shift, Alt, Win)
   * and mouse buttons on emergency abort / kill-switch trigger. Safe no-op on Unix.
   */
  async releaseModifierKeys(): Promise<void> {
    if (this.runtimeMode === 'unix-host') return;
    const fast = await this.tryWorkerCall(
      'desktop_action',
      { action: 'release_modifiers' },
      3_000,
    );
    if (fast) return;
    const scriptPath = resolvePowershellScriptPath('desktop-action.ps1');
    try {
      await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
        {
          env: {
            ...sanitizeChildEnv(),
            OMNIDESK_PAYLOAD_JSON: JSON.stringify({ action: 'release_modifiers' }),
          },
          windowsHide: true,
          timeout: 3_000,
        },
      );
    } catch {
      // Best-effort safety release; never throw during emergency abort
    }
  }

  /**
   * Captures a single fast JPEG frame for diff-gated Gemini Live screen streaming.
   * Uses Electron's native C++ desktopCapturer when available (640px for low-token ~66 tok/frame,
   * 1280px for high-res ~258 tok/frame). Returns null when unavailable or when NO_VISION is active.
   */
  async captureLiveFrame(options: {
    resolution: 'low' | 'high';
    noVision?: boolean;
  }): Promise<{
    base64Jpeg: string;
    width: number;
    height: number;
    activeWindow: string;
  } | null> {
    if (isVisionDisabled(Boolean(options.noVision))) {
      return null;
    }
    const maxWidth = options.resolution === 'high' ? 1280 : 640;
    const jpegQuality = options.resolution === 'high' ? 68 : 54;

    if (this.nativeCaptureProvider) {
      const native = await this.nativeCaptureProvider({
        includeScreenshot: true,
        maxWidth,
        jpegQuality,
      });
      if (!native.screenshotDataUrl) return null;
      const screenshotSize = native.screenshotSize ?? {
        width: maxWidth,
        height: Math.round((maxWidth * 9) / 16),
      };
      this.lastSnapshot = {
        timestamp: new Date().toISOString(),
        environment: this.runtimeMode,
        activeWindow: native.activeWindow || this.lastSnapshot?.activeWindow || 'Desktop',
        activeWindowWrapped: wrapUntrustedScreenData(
          native.activeWindow || this.lastSnapshot?.activeWindow || 'Desktop',
        ),
        windows: native.windows.length > 0 ? native.windows : (this.lastSnapshot?.windows ?? []),
        uiTree: this.lastSnapshot?.uiTree ?? [],
        resolution: native.resolution || this.lastSnapshot?.resolution || { width: 1920, height: 1080 },
        virtualBounds: native.virtualBounds ?? this.lastSnapshot?.virtualBounds,
        screenshotSize,
      };
      const base64Jpeg = native.screenshotDataUrl.replace(/^data:image\/[^;]+;base64,/i, '');
      return {
        base64Jpeg,
        width: screenshotSize.width,
        height: screenshotSize.height,
        activeWindow: native.activeWindow || 'Desktop',
      };
    }

    if (this.runtimeMode === 'unix-host') {
      return null;
    }

    const snap = await this.getDesktopState({
      include_ui_tree: false,
      include_screenshot: true,
      no_vision: options.noVision,
    });
    if (!snap.screenshotDataUrl) return null;
    return {
      base64Jpeg: snap.screenshotDataUrl.replace(/^data:image\/[^;]+;base64,/i, ''),
      width: snap.screenshotSize?.width ?? snap.resolution.width,
      height: snap.screenshotSize?.height ?? snap.resolution.height,
      activeWindow: snap.activeWindow,
    };
  }

  /**
   * Captures a lightweight, ETag-hashable screen frame for Phone Remote Control.
   * Reuses a cached frame within 350ms to prevent redundant OS captures when
   * multiple requests overlap, and returns a stable frame hash so unchanged
   * frames return 304 Not Modified with zero payload bytes.
   */
  async captureRemoteFrame(options?: {
    maxWidth?: number;
    jpegQuality?: number;
    noVision?: boolean;
    minCacheAgeMs?: number;
  }): Promise<{
    base64: string;
    mimeType: string;
    hash: string;
    width: number;
    height: number;
    activeWindow: string;
    timestamp: string;
    cacheHit: boolean;
  } | null> {
    if (isVisionDisabled(Boolean(options?.noVision))) {
      return null;
    }
    const maxWidth = Math.min(Math.max(Math.round(options?.maxWidth ?? 960), 480), 1440);
    const jpegQuality = Math.min(Math.max(Math.round(options?.jpegQuality ?? 58), 35), 85);
    const cacheWindowMs = Math.min(
      Math.max(Math.round(options?.minCacheAgeMs ?? 450), 30),
      1500,
    );
    const now = Date.now();

    if (
      this.lastRemoteFrameCache &&
      now - this.lastRemoteFrameCache.capturedAtMs < cacheWindowMs &&
      this.lastRemoteFrameCache.maxWidth === maxWidth &&
      this.lastRemoteFrameCache.jpegQuality === jpegQuality
    ) {
      return { ...this.lastRemoteFrameCache.frame, cacheHit: true };
    }

    // If an active Computer Use step just captured a JPEG desktop snapshot within the cache window,
    // reuse it directly instead of contending on a duplicate capture call.
    if (this.lastSnapshot?.screenshotDataUrl) {
      const snapAgeMs = now - Date.parse(this.lastSnapshot.timestamp || '');
      if (Number.isFinite(snapAgeMs) && snapAgeMs >= 0 && snapAgeMs < cacheWindowMs) {
        const snapMatch = this.lastSnapshot.screenshotDataUrl.match(
          /^data:(image\/jpeg);base64,(.+)$/i,
        );
        if (snapMatch) {
          const frame = {
            base64: snapMatch[2],
            mimeType: 'image/jpeg',
            hash: computeFrameHash(snapMatch[2]),
            width: this.lastSnapshot.screenshotSize?.width ?? this.lastSnapshot.resolution.width,
            height: this.lastSnapshot.screenshotSize?.height ?? this.lastSnapshot.resolution.height,
            activeWindow: this.lastSnapshot.activeWindow || 'Desktop',
            timestamp: this.lastSnapshot.timestamp,
          };
          this.lastRemoteFrameCache = { capturedAtMs: now, maxWidth, jpegQuality, frame };
          return { ...frame, cacheHit: true };
        }
      }
    }

    if (this.nativeCaptureProvider) {
      const native = await this.nativeCaptureProvider({
        includeScreenshot: true,
        includeWindows: false,
        maxWidth,
        jpegQuality,
        imageFormat: 'jpeg',
      });
      if (!native.screenshotDataUrl) return null;
      const match = native.screenshotDataUrl.match(/^data:(image\/[^;]+);base64,(.+)$/i);
      const mimeType = match?.[1]?.toLowerCase() || 'image/jpeg';
      const base64 = match?.[2] || native.screenshotDataUrl;
      const frame = {
        base64,
        mimeType,
        hash: computeFrameHash(base64),
        width: native.screenshotSize?.width ?? maxWidth,
        height: native.screenshotSize?.height ?? Math.round((maxWidth * 9) / 16),
        activeWindow: native.activeWindow || this.lastSnapshot?.activeWindow || 'Desktop',
        timestamp: new Date().toISOString(),
      };
      this.lastRemoteFrameCache = { capturedAtMs: now, maxWidth, jpegQuality, frame };
      return { ...frame, cacheHit: false };
    }

    if (this.runtimeMode === 'unix-host') {
      // In preview/Unix host mode, fall back to last cached snapshot if one exists
      if (this.lastSnapshot?.screenshotDataUrl) {
        const match = this.lastSnapshot.screenshotDataUrl.match(/^data:(image\/[^;]+);base64,(.+)$/i);
        if (match) {
          const frame = {
            base64: match[2],
            mimeType: match[1].toLowerCase(),
            hash: computeFrameHash(match[2]),
            width: this.lastSnapshot.screenshotSize?.width ?? this.lastSnapshot.resolution.width,
            height: this.lastSnapshot.screenshotSize?.height ?? this.lastSnapshot.resolution.height,
            activeWindow: this.lastSnapshot.activeWindow || 'Desktop',
            timestamp: this.lastSnapshot.timestamp,
          };
          return { ...frame, cacheHit: true };
        }
      }
      return null;
    }

    const snap = await this.getDesktopState({
      include_ui_tree: false,
      include_screenshot: true,
      include_windows: false,
      max_width: maxWidth,
      jpeg_quality: jpegQuality,
      image_format: 'jpeg',
      no_vision: options?.noVision,
    });
    if (!snap.screenshotDataUrl) return null;
    const match = snap.screenshotDataUrl.match(/^data:(image\/[^;]+);base64,(.+)$/i);
    const mimeType = match?.[1]?.toLowerCase() || 'image/jpeg';
    const base64 = match?.[2] || snap.screenshotDataUrl;
    const frame = {
      base64,
      mimeType,
      hash: computeFrameHash(base64),
      width: snap.screenshotSize?.width ?? snap.resolution.width,
      height: snap.screenshotSize?.height ?? snap.resolution.height,
      activeWindow: snap.activeWindow || 'Desktop',
      timestamp: snap.timestamp,
    };
    this.lastRemoteFrameCache = { capturedAtMs: now, maxWidth, jpegQuality, frame };
    return { ...frame, cacheHit: false };
  }

  async getClipboardText(): Promise<string> {
    if (this.nativeClipboardProvider) {
      const value = await this.nativeClipboardProvider.readText();
      return typeof value === 'string' ? value : '';
    }
    if (this.runtimeMode === 'unix-host') {
      if (process.platform === 'darwin') {
        const { stdout } = await execFileAsync('pbpaste', [], { timeout: 5_000 });
        return stdout;
      }
      try {
        const { stdout } = await execFileAsync('xclip', ['-selection', 'clipboard', '-o'], {
          timeout: 5_000,
        });
        return stdout;
      } catch {
        throw new Error(
          'Clipboard read requires Windows or xclip/pbpaste on Unix hosts.',
        );
      }
    }
    const scriptPath = resolvePowershellScriptPath('desktop-action.ps1');
    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
        {
          env: {
            ...sanitizeChildEnv(),
            OMNIDESK_PAYLOAD_JSON: JSON.stringify({ action: 'clipboard_get' }),
          },
          windowsHide: true,
          timeout: 8_000,
        },
      );
      const parsed = JSON.parse(stdout.trim());
      return typeof parsed.data === 'string' ? parsed.data : '';
    } catch (err) {
      throw formatPowershellError(err, 'desktop-action.ps1');
    }
  }

  async setClipboardText(text: string): Promise<{ ok: boolean; length: number }> {
    if (this.nativeClipboardProvider) {
      await this.nativeClipboardProvider.writeText(text);
      return { ok: true, length: text.length };
    }
    if (this.runtimeMode === 'unix-host') {
      throw new Error(
        `Clipboard write requires a native Windows 10/11 host (current platform: ${process.platform}).`,
      );
    }
    const scriptPath = resolvePowershellScriptPath('desktop-action.ps1');
    try {
      await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
        {
          env: {
            ...sanitizeChildEnv(),
            OMNIDESK_PAYLOAD_JSON: JSON.stringify({ action: 'clipboard_set', text }),
          },
          windowsHide: true,
          timeout: 8_000,
        },
      );
      return { ok: true, length: text.length };
    } catch (err) {
      throw formatPowershellError(err, 'desktop-action.ps1');
    }
  }

  getExplicitlyFocusedWindow(): string | null {
    return this.explicitlyFocusedWindow;
  }

  private assertWindowsHost(capability: string): void {
    if (this.runtimeMode === 'unix-host') {
      throw new Error(
        `${capability} requires a native Windows 10/11 host (current platform: ${process.platform}). Install or run OmniDesk MCP on Windows to execute native UI Automation, WinRT OCR, and user32.dll actions.`,
      );
    }
  }

  /**
   * Returns human idle time in milliseconds using Windows user32.dll GetLastInputInfo,
   * automatically filtering out synthetic input injected by OmniDesk itself.
   */
  async getHumanIdleMs(): Promise<number> {
    if (this.runtimeMode === 'unix-host') {
      return Number.MAX_SAFE_INTEGER;
    }

    const pollStartMs = Date.now();
    const fast = await this.tryWorkerCall<{ idleMs?: number }>('idle_ms', {}, 4_000);
    if (fast && typeof fast.idleMs === 'number') {
      const pollEndMs = Date.now();
      if (
        isSyntheticAiInputIdle({
          idleMs: fast.idleMs,
          pollStartMs,
          pollEndMs,
          lastAiInputStartMs: this.lastAiInputStartMs,
          lastAiInputEndMs: this.lastAiInputEndMs,
        })
      ) {
        return 1500;
      }
      return fast.idleMs;
    }

    const scriptPath = resolvePowershellScriptPath('idle-time.ps1');
    const fallbackStartMs = Date.now();
    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
        {
          env: sanitizeChildEnv(),
          windowsHide: true,
          timeout: 5_000,
        },
      );
      const pollEndMs = Date.now();
      const parsed = JSON.parse(stdout.trim());
      const idleMs = typeof parsed.idleMs === 'number' ? parsed.idleMs : 1500;
      if (
        isSyntheticAiInputIdle({
          idleMs,
          pollStartMs: fallbackStartMs,
          pollEndMs,
          lastAiInputStartMs: this.lastAiInputStartMs,
          lastAiInputEndMs: this.lastAiInputEndMs,
        })
      ) {
        return 1500;
      }
      return idleMs;
    } catch {
      return 1500;
    }
  }

  /**
   * Runs built-in Windows WinRT OCR (`Windows.Media.Ocr`) via the warm persistent
   * PowerShell worker (falling back to standalone winrt-ocr.ps1 if needed).
   */
  async runWinrtOcr(windowTitle?: string): Promise<OcrTextBlock[]> {
    this.assertWindowsHost('Windows WinRT OCR');

    const fast = await this.tryWorkerCall<{ blocks?: OcrTextBlock[] }>(
      'winrt_ocr',
      { window_title: windowTitle ?? null },
      15_000,
    );
    if (fast && Array.isArray(fast.blocks)) {
      return fast.blocks;
    }

    const scriptPath = resolvePowershellScriptPath('winrt-ocr.ps1');
    const payloadJson = JSON.stringify({ window_title: windowTitle ?? null });

    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
        {
          env: {
            ...sanitizeChildEnv(),
            OMNIDESK_PAYLOAD_JSON: payloadJson,
          },
          windowsHide: true,
          timeout: 15_000,
        },
      );
      const parsed = JSON.parse(stdout.trim());
      return Array.isArray(parsed.blocks) ? parsed.blocks : [];
    } catch (err) {
      throw formatPowershellError(err, 'winrt-ocr.ps1');
    }
  }

  async performUiAction(args: {
    action: 'invoke' | 'toggle' | 'set_value';
    windowTitle: string;
    name: string;
    controlType: string;
    x: number;
    y: number;
    text?: string;
  }): Promise<{ ok: boolean; action: string; summary: string }> {
    this.assertWindowsHost('UI Automation action');
    const payload = {
      action: args.action,
      window_title: args.windowTitle,
      name: args.name,
      control_type: args.controlType,
      x: Math.round(args.x),
      y: Math.round(args.y),
      text: args.text ?? '',
    };
    const fast = await this.tryWorkerCall<Record<string, unknown>>('uia_action', payload, 12_000);
    if (fast) {
      return {
        ok: Boolean(fast.ok),
        action: args.action,
        summary: typeof fast.summary === 'string' ? fast.summary : `UI Automation ${args.action}`,
      };
    }
    const scriptPath = resolvePowershellScriptPath('uia-action.ps1');
    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
        {
          env: {
            ...sanitizeChildEnv(),
            OMNIDESK_PAYLOAD_JSON: JSON.stringify(payload),
          },
          windowsHide: true,
          timeout: 12_000,
        },
      );
      const parsed = JSON.parse(stdout.trim()) as Record<string, unknown>;
      return {
        ok: Boolean(parsed.ok),
        action: args.action,
        summary: typeof parsed.summary === 'string' ? parsed.summary : `UI Automation ${args.action}`,
      };
    } catch (err) {
      throw formatPowershellError(err, 'uia-action.ps1');
    }
  }

  async getDesktopState(args: DesktopStateArgs = {}): Promise<DesktopSnapshot> {
    if (args.include_screenshot === true && isVisionDisabled(Boolean(args.no_vision))) {
      throw new Error(
        'VISION_DISABLED: Screenshot capture is disabled by NO_VISION setting or OMNIDESK_DISABLE_VISION=1.',
      );
    }

    const includeScreenshot = args.include_screenshot === true;
    const includeUiTree = args.include_ui_tree !== false;

    // Native Electron capture path (zero PowerShell, zero Defender AMSI triggers)
    if (this.nativeCaptureProvider) {
      const native = await this.nativeCaptureProvider({
        includeScreenshot,
        includeWindows: args.include_windows,
        windowTitle: args.window_title,
        maxWidth: args.max_width,
        jpegQuality: args.jpeg_quality,
        imageFormat: args.image_format,
      });

      let uiTree: DesktopSnapshot['uiTree'] = [];
      let windows = native.windows;
      let activeWindow = native.activeWindow || 'Desktop';
      let taskbarApps: string[] | undefined;

      // Native desktopCapturer omits minimized windows. Refresh the Win32 window
      // list whenever windows are requested, and load the UI tree only when asked.
      // PowerShell failures keep the native screenshot and native window list.
      const includeWindows = args.include_windows !== false;
      if ((includeUiTree || includeWindows) && this.runtimeMode !== 'unix-host') {
        try {
          const inspectPayload = {
            window_title: args.window_title ?? null,
            include_ui_tree: includeUiTree,
            include_screenshot: false,
          };
          let parsed = await this.tryWorkerCall<Record<string, unknown>>(
            'desktop_inspect',
            inspectPayload,
            12_000,
          );
          if (!parsed) {
            const scriptPath = resolvePowershellScriptPath('desktop-inspect.ps1');
            const { stdout } = await execFileAsync(
              'powershell.exe',
              ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
              {
                env: {
                  ...sanitizeChildEnv(),
                  OMNIDESK_PAYLOAD_JSON: JSON.stringify(inspectPayload),
                },
                windowsHide: true,
                maxBuffer: 8 * 1024 * 1024,
                timeout: 12_000,
              },
            );
            parsed = JSON.parse(stdout.trim()) as Record<string, unknown>;
          }
          if (includeUiTree) {
            uiTree = sanitizeUiNodesForPasswords(
              Array.isArray(parsed.uiTree) ? (parsed.uiTree as DesktopSnapshot['uiTree']) : [],
            );
          }
          if (includeWindows && Array.isArray(parsed.windows) && parsed.windows.length > 0) {
            windows = parsed.windows as WindowInfo[];
          }
          if (Array.isArray(parsed.taskbarApps)) {
            taskbarApps = parsed.taskbarApps.map((x) => String(x)).filter(Boolean);
          }
          if (typeof parsed.activeWindow === 'string' && parsed.activeWindow.trim()) {
            activeWindow = parsed.activeWindow;
          }
        } catch {
          // Graceful degradation: native screenshot + native windows remain intact if the Win32 inspector is blocked
        }
      }

      windows = filterIgnoredOverlayWindows(windows);
      if (isIgnoredSystemOverlayWindow({ title: activeWindow })) {
        activeWindow =
          windows.find((w) => !/OmniDesk/i.test(w.title))?.title ||
          windows[0]?.title ||
          'Desktop';
      }

      const snapshot: DesktopSnapshot = {
        timestamp: new Date().toISOString(),
        environment: this.runtimeMode,
        activeWindow,
        activeWindowWrapped: wrapUntrustedScreenData(activeWindow),
        windows,
        ...(taskbarApps && taskbarApps.length > 0 ? { taskbarApps } : {}),
        uiTree,
        screenshotDataUrl: includeScreenshot ? native.screenshotDataUrl : undefined,
        screenshotSize: includeScreenshot ? native.screenshotSize : undefined,
        resolution: native.resolution ?? { width: 1920, height: 1080 },
        virtualBounds: native.virtualBounds,
      };
      this.lastSnapshot = snapshot;
      return snapshot;
    }

    this.assertWindowsHost('Desktop inspection');

    const inspectPayload = {
      window_title: args.window_title ?? null,
      include_ui_tree: includeUiTree,
      include_screenshot: includeScreenshot,
      image_format: args.image_format ?? 'jpeg',
    };

    let parsed = await this.tryWorkerCall<Record<string, unknown>>(
      'desktop_inspect',
      inspectPayload,
      25_000,
    );

    if (!parsed) {
      const scriptPath = resolvePowershellScriptPath('desktop-inspect.ps1');
      let stdout: string;
      try {
        const res = await execFileAsync(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
          {
            env: {
              ...sanitizeChildEnv(),
              OMNIDESK_PAYLOAD_JSON: JSON.stringify(inspectPayload),
            },
            windowsHide: true,
            maxBuffer: 12 * 1024 * 1024,
            timeout: 25_000,
          },
        );
        stdout = res.stdout;
      } catch (err) {
        throw formatPowershellError(err, 'desktop-inspect.ps1');
      }
      parsed = JSON.parse(stdout.trim()) as Record<string, unknown>;
    }

    const sanitizedTree = sanitizeUiNodesForPasswords(
      Array.isArray(parsed.uiTree) ? (parsed.uiTree as DesktopSnapshot['uiTree']) : [],
    );
    const filteredWindows = filterIgnoredOverlayWindows(
      Array.isArray(parsed.windows) ? (parsed.windows as WindowInfo[]) : [],
    );
    let activeWindow = typeof parsed.activeWindow === 'string' ? parsed.activeWindow : 'Unknown';
    if (isIgnoredSystemOverlayWindow({ title: activeWindow })) {
      activeWindow =
        filteredWindows.find((w) => !/OmniDesk/i.test(w.title))?.title ||
        filteredWindows[0]?.title ||
        'Desktop';
    }
    const taskbarApps = Array.isArray(parsed.taskbarApps)
      ? parsed.taskbarApps.map((x) => String(x)).filter(Boolean)
      : [];
    const snapshot: DesktopSnapshot = {
      timestamp: typeof parsed.timestamp === 'string' ? parsed.timestamp : new Date().toISOString(),
      environment: this.runtimeMode,
      activeWindow,
      activeWindowWrapped: wrapUntrustedScreenData(activeWindow),
      windows: filteredWindows,
      ...(taskbarApps.length > 0 ? { taskbarApps } : {}),
      uiTree: sanitizedTree,
      screenshotDataUrl: typeof parsed.screenshotDataUrl === 'string' ? parsed.screenshotDataUrl : undefined,
      screenshotSize: (parsed.screenshotSize as DesktopSnapshot['screenshotSize']) ?? undefined,
      resolution: (parsed.resolution as DesktopSnapshot['resolution']) ?? { width: 1920, height: 1080 },
      virtualBounds: (parsed.virtualBounds as DesktopSnapshot['virtualBounds']) ?? undefined,
    };
    this.lastSnapshot = snapshot;
    return snapshot;
  }

  /**
   * Returns a fast, 15s-cached list of Taskbar-pinned and Desktop shortcut names
   * without spawning PowerShell so pre-turn chat context is instant.
   */
  getQuickPinnedAndDesktopApps(): string[] {
    if (process.platform !== 'win32') return [];
    const now = Date.now();
    if (this.cachedQuickApps && now - this.cachedQuickApps.updatedAt < 15_000) {
      return this.cachedQuickApps.items;
    }
    const seen = new Set<string>();
    const items: string[] = [];
    const addName = (raw: string) => {
      const name = raw.replace(/\.(lnk|url)$/i, '').trim();
      if (!name || /omnidesk/i.test(name)) return;
      const key = name.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        items.push(name);
      }
    };
    const appData = process.env.APPDATA || '';
    const userProfile = process.env.USERPROFILE || '';
    const oneDrive = process.env.OneDrive || '';
    const publicDir = process.env.PUBLIC || 'C:\\Users\\Public';
    const dirs = [
      appData
        ? path.join(appData, 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned', 'TaskBar')
        : '',
      userProfile ? path.join(userProfile, 'Desktop') : '',
      oneDrive ? path.join(oneDrive, 'Desktop') : '',
      path.join(publicDir, 'Desktop'),
    ].filter(Boolean);
    for (const dir of dirs) {
      try {
        if (!fs.existsSync(dir)) continue;
        for (const entry of fs.readdirSync(dir)) {
          if (/\.(lnk|url)$/i.test(entry)) addName(entry);
        }
      } catch {
        // ignore unreadable shortcut dirs
      }
    }
    for (const tb of this.lastSnapshot?.taskbarApps ?? []) {
      addName(tb.replace(/\s*\(running\)$/i, ''));
    }
    this.cachedQuickApps = { items: items.slice(0, 40), updatedAt: now };
    return this.cachedQuickApps.items;
  }

  private listAppsFallback(query?: string): Array<{ name: string; source: string; idOrPath: string }> {
    const priority: Record<string, number> = { taskbar: 1, running: 2, desktop: 3, installed: 4 };
    const byKey = new Map<string, { name: string; source: string; idOrPath: string }>();
    const add = (rawName: string, source: string, idOrPath: string) => {
      const name = rawName.replace(/\.(lnk|url)$/i, '').trim();
      if (!name || /omnidesk/i.test(name)) return;
      const key = name.toLowerCase();
      const existing = byKey.get(key);
      if (!existing || (priority[source] ?? 9) < (priority[existing.source] ?? 9)) {
        byKey.set(key, { name, source, idOrPath });
      }
    };
    for (const tb of this.lastSnapshot?.taskbarApps ?? []) {
      add(tb.replace(/\s*\(running\)$/i, ''), 'taskbar', tb);
    }
    for (const win of this.lastSnapshot?.windows ?? []) {
      add(win.processName || win.title, 'running', win.title);
    }
    for (const browser of listInstalledDesktopBrowsers()) {
      add(browser.label, 'installed', browser.id);
    }
    const appData = process.env.APPDATA || '';
    const localApp = process.env.LOCALAPPDATA || '';
    const programData = process.env.ProgramData || 'C:\\ProgramData';
    const userProfile = process.env.USERPROFILE || '';
    const oneDrive = process.env.OneDrive || '';
    const publicDir = process.env.PUBLIC || 'C:\\Users\\Public';
    const scanDirs: Array<{ dir: string; source: string; recurse?: boolean }> = [
      {
        dir: appData
          ? path.join(appData, 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned', 'TaskBar')
          : '',
        source: 'taskbar',
      },
      { dir: userProfile ? path.join(userProfile, 'Desktop') : '', source: 'desktop' },
      { dir: oneDrive ? path.join(oneDrive, 'Desktop') : '', source: 'desktop' },
      { dir: path.join(publicDir, 'Desktop'), source: 'desktop' },
      {
        dir: appData ? path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs') : '',
        source: 'installed',
        recurse: true,
      },
      {
        dir: path.join(programData, 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
        source: 'installed',
        recurse: true,
      },
    ];
    const visit = (dir: string, source: string, depth: number) => {
      if (!dir || depth > 2) return;
      try {
        if (!fs.existsSync(dir)) return;
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, ent.name);
          if (ent.isDirectory() && depth > 0) {
            visit(full, source, depth - 1);
          } else if (/\.(lnk|url)$/i.test(ent.name)) {
            add(ent.name, source, full);
          }
        }
      } catch {
        // ignore
      }
    };
    for (const s of scanDirs) {
      visit(s.dir, s.source, s.recurse ? 2 : 0);
    }
    if (localApp) {
      try {
        const progs = path.join(localApp, 'Programs');
        if (fs.existsSync(progs)) {
          for (const ent of fs.readdirSync(progs, { withFileTypes: true })) {
            if (ent.isDirectory()) add(ent.name, 'installed', path.join(progs, ent.name));
          }
        }
      } catch {
        // ignore
      }
    }
    let items = Array.from(byKey.values());
    const q = (query || '').trim().toLowerCase();
    if (q) {
      const tokens = q.split(/\s+/).filter(Boolean);
      items = items.filter((item) => {
        const hay = `${item.name} ${item.idOrPath}`.toLowerCase();
        return hay.includes(q) || tokens.every((t) => hay.includes(t));
      });
    }
    items.sort(
      (a, b) => (priority[a.source] ?? 9) - (priority[b.source] ?? 9) || a.name.localeCompare(b.name),
    );
    return items.slice(0, 80);
  }

  async performAction(args: DesktopActionArgs, signal?: AbortSignal): Promise<{
    ok: boolean;
    action: string;
    summary: string;
    windowTitle?: string;
    notFound?: boolean;
    availableWindows?: string[];
    apps?: Array<{ name: string; source: string; idOrPath: string }>;
    count?: number;
    browserUsed?: string;
    error?: string;
    resolvedCoordinates?: { x: number; y: number };
  }> {
    signal?.throwIfAborted();
    if (args.action === 'wait') {
      const waitMs = Math.min(Math.max(Math.round(Number(args.wait_ms) || 1000), 10), 10_000);
      await delay(waitMs, undefined, { signal });
      return {
        ok: true,
        action: 'wait',
        summary: `Waited ${waitMs}ms`,
      };
    }

    if (args.action === 'open_url') {
      const targetUrl = String(args.url || args.text || '').trim();
      const opened = await this.openUrlInBrowser(targetUrl, args.browser);
      return {
        ok: opened.ok,
        action: 'open_url',
        summary: opened.summary,
        browserUsed: opened.browserUsed,
        ...(opened.error ? { error: opened.error } : {}),
      };
    }

    if (args.action === 'list_apps') {
      const query = String(args.query || args.text || '').trim();
      if (this.runtimeMode === 'unix-host') {
        return {
          ok: true,
          action: 'list_apps',
          summary: 'Listed 0 PC apps (unix-host)',
          apps: [],
          count: 0,
        };
      }
      const listPayload = { action: 'list_apps', query, text: query };
      let parsed = await this.tryWorkerCall<Record<string, unknown>>(
        'desktop_action',
        listPayload,
        15_000,
      );
      if (!parsed) {
        try {
          const scriptPath = resolvePowershellScriptPath('desktop-action.ps1');
          const res = await execFileAsync(
            'powershell.exe',
            ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
            {
              env: {
                ...sanitizeChildEnv(),
                OMNIDESK_PAYLOAD_JSON: JSON.stringify(listPayload),
              },
              windowsHide: true,
              maxBuffer: 4 * 1024 * 1024,
              timeout: 15_000,
            },
          );
          parsed = JSON.parse(res.stdout.trim()) as Record<string, unknown>;
        } catch {
          const fallbackApps = this.listAppsFallback(query);
          return {
            ok: true,
            action: 'list_apps',
            summary: query
              ? `Found ${fallbackApps.length} PC app(s) matching '${query}'`
              : `Listed ${fallbackApps.length} PC apps (taskbar, running, desktop, and installed)`,
            apps: fallbackApps,
            count: fallbackApps.length,
          };
        }
      }
      const dataObj =
        parsed.data && typeof parsed.data === 'object'
          ? (parsed.data as Record<string, unknown>)
          : null;
      const apps = Array.isArray(dataObj?.apps)
        ? (dataObj.apps as Array<{ name: string; source: string; idOrPath: string }>)
        : this.listAppsFallback(query);
      return {
        ok: true,
        action: 'list_apps',
        summary:
          typeof parsed.summary === 'string'
            ? parsed.summary
            : `Listed ${apps.length} PC apps`,
        apps,
        count: apps.length,
      };
    }

    if (args.action === 'launch_app' && this.nativeAppLaunchProvider) {
      const target = String(args.text || args.window_title || '').trim();
      if (!target || target.includes('\0')) {
        throw new Error('Application name or executable path is required for launch_app.');
      }
      try {
        const launched = await this.nativeAppLaunchProvider(target);
        if (launched.ok) {
          this.explicitlyFocusedWindow = target;
          return {
            ok: true,
            action: 'launch_app',
            summary: launched.summary || `Launched application '${target}'`,
          };
        }
        if (this.runtimeMode === 'unix-host') {
          return {
            ok: false,
            action: 'launch_app',
            summary: launched.summary || `Could not launch '${target}'`,
          };
        }
      } catch (err) {
        if (this.runtimeMode === 'unix-host') {
          throw err;
        }
        // On Windows, fall through to desktop-action.ps1 Get-StartApps / Start Menu / App Paths resolver
      }
    }

    this.assertWindowsHost(`Desktop action "${args.action}"`);

    let x = args.x;
    let y = args.y;
    let toX = args.to_x;
    let toY = args.to_y;
    const refId = args.element_id || args.element_ref;

    if (refId && this.lastSnapshot) {
      const node = this.lastSnapshot.uiTree.find((n) => n.ref === refId);
      if (node) {
        x = Math.round(node.bounds.x + node.bounds.width / 2);
        y = Math.round(node.bounds.y + node.bounds.height / 2);
      }
    } else if (typeof x === 'number' && typeof y === 'number' && args.coord_space) {
      const resolved = resolveDesktopCoordinates({
        x,
        y,
        coordSpace: args.coord_space,
        resolution: this.lastSnapshot?.resolution,
        virtualBounds: this.lastSnapshot?.virtualBounds,
        screenshotSize: this.lastSnapshot?.screenshotSize,
      });
      x = resolved.x;
      y = resolved.y;
    }

    if (typeof toX === 'number' && typeof toY === 'number' && args.coord_space) {
      const resolvedTo = resolveDesktopCoordinates({
        x: toX,
        y: toY,
        coordSpace: args.coord_space,
        resolution: this.lastSnapshot?.resolution,
        virtualBounds: this.lastSnapshot?.virtualBounds,
        screenshotSize: this.lastSnapshot?.screenshotSize,
      });
      toX = resolvedTo.x;
      toY = resolvedTo.y;
    }

    if (args.action === 'focus_window') this.explicitlyFocusedWindow = null;

    const normalizedDelta =
      typeof args.delta === 'number'
        ? args.delta
        : typeof args.delta_y === 'number'
          ? args.delta_y
          : undefined;
    const normalizedDeltaX = typeof args.delta_x === 'number' ? args.delta_x : undefined;
    const actionPayload = {
      ...args,
      delta: normalizedDelta,
      delta_x: normalizedDeltaX,
      x,
      y,
      to_x: toX,
      to_y: toY,
    };

    const inputStartMs = Date.now();
    let parsed = await this.tryWorkerCall<Record<string, unknown>>(
      'desktop_action',
      actionPayload,
      20_000,
    );

    if (!parsed) {
      const scriptPath = resolvePowershellScriptPath('desktop-action.ps1');
      let stdout: string;
      try {
        const res = await execFileAsync(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
          {
            env: {
              ...sanitizeChildEnv(),
              OMNIDESK_PAYLOAD_JSON: JSON.stringify(actionPayload),
            },
            windowsHide: true,
            timeout: 20_000,
          },
        );
        stdout = res.stdout;
      } catch (err) {
        throw formatPowershellError(err, 'desktop-action.ps1');
      }
      parsed = JSON.parse(stdout.trim()) as Record<string, unknown>;
    }

    if (
      (args.action === 'focus_window' || args.action === 'launch_app') &&
      parsed.ok
    ) {
      if (typeof parsed.windowTitle === 'string' && parsed.windowTitle.trim()) {
        this.explicitlyFocusedWindow = parsed.windowTitle.trim();
      } else if (args.action === 'launch_app') {
        const fallbackTitle = String(args.text || args.window_title || '').trim();
        if (fallbackTitle) this.explicitlyFocusedWindow = fallbackTitle;
      }
    }
    this.lastAiInputStartMs = inputStartMs;
    this.lastAiInputEndMs = Date.now();
    return {
      ok: Boolean(parsed.ok),
      action: args.action,
      summary: typeof parsed.summary === 'string' ? parsed.summary : `Executed ${args.action}`,
      ...(typeof parsed.windowTitle === 'string' ? { windowTitle: parsed.windowTitle } : {}),
      ...(parsed.notFound ? { notFound: true } : {}),
      ...(Array.isArray(parsed.availableWindows)
        ? { availableWindows: parsed.availableWindows as string[] }
        : {}),
      resolvedCoordinates: typeof x === 'number' && typeof y === 'number' ? { x, y } : undefined,
    };
  }

  /**
   * Opens an http/https URL on the desktop using a specific browser binary when available,
   * falling back safely to the OS default browser handler.
   */
  async openUrlInBrowser(
    rawUrl: string,
    browser?: string,
  ): Promise<{ ok: boolean; summary: string; browserUsed: string; error?: string }> {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl.trim());
    } catch {
      return {
        ok: false,
        summary: 'Invalid URL',
        browserUsed: 'none',
        error: `Invalid URL "${rawUrl}".`,
      };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {
        ok: false,
        summary: 'Unsupported URL scheme',
        browserUsed: 'none',
        error: `Only http:// and https:// URLs are allowed (got "${parsed.protocol}").`,
      };
    }

    const safeUrl = parsed.toString();
    const browserHint = browser?.trim() || 'default';

    if (this.runtimeMode === 'unix-host') {
      return {
        ok: false,
        summary: 'Desktop URL launch requires Windows host',
        browserUsed: 'none',
        error: 'pc_open_url requires a Windows desktop host.',
      };
    }

    try {
      const exePath = browserHint !== 'default' ? resolveDesktopBrowserBinary(browserHint) : null;
      if (exePath) {
        const child = spawn(exePath, [safeUrl], {
          detached: true,
          stdio: 'ignore',
          windowsHide: false,
        });
        child.unref();
        return {
          ok: true,
          summary: `Opened ${safeUrl} in ${browserHint} on PC`,
          browserUsed: browserHint,
        };
      }

      await execFileAsync('rundll32.exe', ['url.dll,FileProtocolHandler', safeUrl], {
        timeout: 6_000,
        windowsHide: true,
      });
      return {
        ok: true,
        summary: `Opened ${safeUrl} in default browser on PC`,
        browserUsed: 'default',
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        summary: `Could not open ${safeUrl}`,
        browserUsed: browserHint,
        error: msg,
      };
    }
  }
}

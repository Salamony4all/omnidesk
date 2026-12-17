import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  DesktopSnapshot,
  OcrTextBlock,
  RuntimeMode,
  WindowInfo,
} from '../../shared/types.ts';
import { detectRuntimeMode, sanitizeChildEnv } from '../core/env-sanitizer.ts';
import {
  isVisionDisabled,
  sanitizeUiNodesForPasswords,
  wrapUntrustedScreenData,
} from '../core/safety.ts';

const execFileAsync = promisify(execFile);

export interface NativeDesktopCaptureResult {
  activeWindow: string;
  windows: WindowInfo[];
  screenshotDataUrl?: string;
  resolution: { width: number; height: number };
}

export type NativeDesktopCaptureProvider = (options: {
  includeScreenshot: boolean;
  windowTitle?: string;
}) => Promise<NativeDesktopCaptureResult>;

export interface DesktopStateArgs {
  window_title?: string;
  include_ui_tree?: boolean;
  include_screenshot?: boolean;
  no_vision?: boolean;
}

export interface DesktopActionArgs {
  action:
    | 'click'
    | 'double_click'
    | 'right_click'
    | 'drag'
    | 'scroll'
    | 'type'
    | 'hotkey'
    | 'focus_window'
    | 'minimize_window'
    | 'maximize_window'
    | 'launch_app';
  x?: number;
  y?: number;
  to_x?: number;
  to_y?: number;
  delta?: number;
  element_ref?: string;
  element_id?: string;
  text?: string;
  keys?: string;
  window_title?: string;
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

  constructor() {
    this.runtimeMode = detectRuntimeMode();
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

  getRuntimeMode(): RuntimeMode {
    return this.runtimeMode;
  }

  getLastSnapshot(): DesktopSnapshot | null {
    return this.lastSnapshot;
  }

  getActiveWindowTitle(): string {
    return this.lastSnapshot?.activeWindow ?? '';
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
   * Returns human idle time in milliseconds using Windows user32.dll GetLastInputInfo.
   */
  async getHumanIdleMs(): Promise<number> {
    if (this.runtimeMode === 'unix-host') {
      return Number.MAX_SAFE_INTEGER;
    }

    const scriptPath = resolvePowershellScriptPath('idle-time.ps1');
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
      const parsed = JSON.parse(stdout.trim());
      return typeof parsed.idleMs === 'number' ? parsed.idleMs : 1500;
    } catch {
      return 1500;
    }
  }

  /**
   * Runs built-in Windows WinRT OCR (`Windows.Media.Ocr`) via PowerShell without
   * any native C++ npm dependencies.
   */
  async runWinrtOcr(windowTitle?: string): Promise<OcrTextBlock[]> {
    this.assertWindowsHost('Windows WinRT OCR');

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
        windowTitle: args.window_title,
      });

      let uiTree: DesktopSnapshot['uiTree'] = [];
      let windows = native.windows;
      let activeWindow = native.activeWindow || 'Desktop';

      // Optionally enrich with Windows UIAutomation tree if requested on Windows,
      // but never fail live screen observation if Defender blocks PowerShell.
      if (includeUiTree && this.runtimeMode !== 'unix-host') {
        try {
          const scriptPath = resolvePowershellScriptPath('desktop-inspect.ps1');
          const payloadJson = JSON.stringify({
            window_title: args.window_title ?? null,
            include_ui_tree: true,
            include_screenshot: false,
          });
          const { stdout } = await execFileAsync(
            'powershell.exe',
            ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
            {
              env: {
                ...sanitizeChildEnv(),
                OMNIDESK_PAYLOAD_JSON: payloadJson,
              },
              windowsHide: true,
              maxBuffer: 8 * 1024 * 1024,
              timeout: 12_000,
            },
          );
          const parsed = JSON.parse(stdout.trim());
          uiTree = sanitizeUiNodesForPasswords(
            Array.isArray(parsed.uiTree) ? parsed.uiTree : [],
          );
          if (Array.isArray(parsed.windows) && parsed.windows.length > 0) {
            windows = parsed.windows;
          }
          if (typeof parsed.activeWindow === 'string' && parsed.activeWindow.trim()) {
            activeWindow = parsed.activeWindow;
          }
        } catch {
          // Graceful degradation: native screenshot + open windows remain intact even if PowerShell UIA is blocked
        }
      }

      const snapshot: DesktopSnapshot = {
        timestamp: new Date().toISOString(),
        environment: this.runtimeMode,
        activeWindow,
        activeWindowWrapped: wrapUntrustedScreenData(activeWindow),
        windows,
        uiTree,
        screenshotDataUrl: includeScreenshot ? native.screenshotDataUrl : undefined,
        resolution: native.resolution ?? { width: 1920, height: 1080 },
      };
      this.lastSnapshot = snapshot;
      return snapshot;
    }

    this.assertWindowsHost('Desktop inspection');

    const scriptPath = resolvePowershellScriptPath('desktop-inspect.ps1');
    const payloadJson = JSON.stringify({
      window_title: args.window_title ?? null,
      include_ui_tree: includeUiTree,
      include_screenshot: includeScreenshot,
    });

    let stdout: string;
    try {
      const res = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
        {
          env: {
            ...sanitizeChildEnv(),
            OMNIDESK_PAYLOAD_JSON: payloadJson,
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

    const parsed = JSON.parse(stdout.trim());
    const sanitizedTree = sanitizeUiNodesForPasswords(
      Array.isArray(parsed.uiTree) ? parsed.uiTree : [],
    );
    const activeWindow = parsed.activeWindow ?? 'Unknown';
    const snapshot: DesktopSnapshot = {
      timestamp: parsed.timestamp ?? new Date().toISOString(),
      environment: this.runtimeMode,
      activeWindow,
      activeWindowWrapped: wrapUntrustedScreenData(activeWindow),
      windows: Array.isArray(parsed.windows) ? parsed.windows : [],
      uiTree: sanitizedTree,
      screenshotDataUrl: parsed.screenshotDataUrl ?? undefined,
      resolution: parsed.resolution ?? { width: 1920, height: 1080 },
    };
    this.lastSnapshot = snapshot;
    return snapshot;
  }

  async performAction(args: DesktopActionArgs): Promise<{
    ok: boolean;
    action: string;
    summary: string;
    resolvedCoordinates?: { x: number; y: number };
  }> {
    this.assertWindowsHost(`Desktop action "${args.action}"`);

    let x = args.x;
    let y = args.y;
    const refId = args.element_id || args.element_ref;

    if (refId && this.lastSnapshot) {
      const node = this.lastSnapshot.uiTree.find((n) => n.ref === refId);
      if (node) {
        x = Math.round(node.bounds.x + node.bounds.width / 2);
        y = Math.round(node.bounds.y + node.bounds.height / 2);
      }
    }

    if (args.action === 'focus_window' && args.window_title) {
      this.explicitlyFocusedWindow = args.window_title;
    }

    const scriptPath = resolvePowershellScriptPath('desktop-action.ps1');
    const payloadJson = JSON.stringify({
      ...args,
      x,
      y,
    });

    let stdout: string;
    try {
      const res = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
        {
          env: {
            ...sanitizeChildEnv(),
            OMNIDESK_PAYLOAD_JSON: payloadJson,
          },
          windowsHide: true,
          timeout: 20_000,
        },
      );
      stdout = res.stdout;
    } catch (err) {
      throw formatPowershellError(err, 'desktop-action.ps1');
    }

    const parsed = JSON.parse(stdout.trim());
    return {
      ok: Boolean(parsed.ok),
      action: args.action,
      summary: parsed.summary ?? `Executed ${args.action}`,
      resolvedCoordinates: typeof x === 'number' && typeof y === 'number' ? { x, y } : undefined,
    };
  }
}

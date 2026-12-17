import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  DesktopSnapshot,
  OcrTextBlock,
  RuntimeMode,
} from '../../shared/types.ts';
import { detectRuntimeMode, sanitizeChildEnv } from '../core/env-sanitizer.ts';
import {
  isVisionDisabled,
  sanitizeUiNodesForPasswords,
  wrapUntrustedScreenData,
} from '../core/safety.ts';

const execFileAsync = promisify(execFile);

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

  constructor() {
    this.runtimeMode = detectRuntimeMode();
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
    const payloadB64 = Buffer.from(
      JSON.stringify({ window_title: windowTitle ?? null }),
      'utf8',
    ).toString('base64');

    const { stdout } = await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        scriptPath,
        '-PayloadBase64',
        payloadB64,
      ],
      {
        env: sanitizeChildEnv(),
        windowsHide: true,
        timeout: 15_000,
      },
    );
    const parsed = JSON.parse(stdout.trim());
    return Array.isArray(parsed.blocks) ? parsed.blocks : [];
  }

  async getDesktopState(args: DesktopStateArgs = {}): Promise<DesktopSnapshot> {
    if (args.include_screenshot === true && isVisionDisabled(Boolean(args.no_vision))) {
      throw new Error(
        'VISION_DISABLED: Screenshot capture is disabled by NO_VISION setting or OMNIDESK_DISABLE_VISION=1.',
      );
    }

    this.assertWindowsHost('Desktop inspection');

    const scriptPath = resolvePowershellScriptPath('desktop-inspect.ps1');
    const payloadB64 = Buffer.from(
      JSON.stringify({
        window_title: args.window_title ?? null,
        include_ui_tree: args.include_ui_tree !== false,
        include_screenshot: args.include_screenshot === true,
      }),
      'utf8',
    ).toString('base64');

    const { stdout } = await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        scriptPath,
        '-PayloadBase64',
        payloadB64,
      ],
      {
        env: sanitizeChildEnv(),
        windowsHide: true,
        maxBuffer: 12 * 1024 * 1024,
        timeout: 25_000,
      },
    );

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
    const payloadB64 = Buffer.from(
      JSON.stringify({
        ...args,
        x,
        y,
      }),
      'utf8',
    ).toString('base64');

    const { stdout } = await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        scriptPath,
        '-PayloadBase64',
        payloadB64,
      ],
      {
        env: sanitizeChildEnv(),
        windowsHide: true,
        timeout: 20_000,
      },
    );

    const parsed = JSON.parse(stdout.trim());
    return {
      ok: Boolean(parsed.ok),
      action: args.action,
      summary: parsed.summary ?? `Executed ${args.action}`,
      resolvedCoordinates: typeof x === 'number' && typeof y === 'number' ? { x, y } : undefined,
    };
  }
}

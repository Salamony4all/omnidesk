import type {
  AndroidPhoneActionInput,
  AndroidPhoneActionResult,
} from '../../shared/types.ts';
import { resolveAndroidAppPackage } from './android-adb-driver.ts';
import { getPhoneBridge, getPhoneBridgeRelay } from '../remote/phone-bridge-registry.ts';

interface BridgeStatus {
  ok: boolean;
  accessibility: boolean;
  width?: number;
  height?: number;
  activeApp?: string | null;
}

interface BridgeUi {
  ok: boolean;
  tree?: string;
  activeApp?: string | null;
  error?: string;
}

export class AndroidBridgeDriver {
  private parseBody<T>(text: string, status: number, ok: boolean): T {
    let body: any = {};
    try { body = text ? JSON.parse(text) : {}; } catch { body = { raw: text }; }
    if (!ok) {
      throw new Error(body.error || `Phone bridge HTTP ${status}`);
    }
    return body as T;
  }

  private async call<T>(path: string, init?: RequestInit): Promise<T> {
    const bridge = getPhoneBridge();
    if (!bridge) throw new Error('No phone bridge registered.');
    const method = (init?.method || 'GET').toUpperCase();
    const payload = typeof init?.body === 'string' ? init.body : undefined;
    try {
      const response = await fetch(new URL(path, bridge.url), {
        ...init,
        signal: init?.signal ?? AbortSignal.timeout(1500),
        headers: {
          Authorization: `Bearer ${bridge.token}`,
          'Content-Type': 'application/json',
          ...(init?.headers || {}),
        },
      });
      return this.parseBody<T>(await response.text(), response.status, response.ok);
    } catch (directError) {
      const relay = getPhoneBridgeRelay();
      if (!relay) throw directError;
      const relayed = await relay(path, method, payload);
      return this.parseBody<T>(relayed.body, relayed.status, relayed.status >= 200 && relayed.status < 300);
    }
  }

  async status(): Promise<BridgeStatus> {
    return this.call<BridgeStatus>('/status');
  }

  async captureUi(): Promise<
    | { ok: true; tree: string; activeApp: string | null; width: number; height: number }
    | { ok: false; error: string }
  > {
    const bridge = getPhoneBridge();
    if (!bridge) {
      return { ok: false, error: 'The OmniDesk phone bridge is not running yet. Open OmniDesk on the phone.' };
    }

    let status: BridgeStatus;
    try {
      status = await this.status();
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Phone bridge unavailable.',
      };
    }
    if (!status.accessibility) {
      return {
        ok: false,
        error: 'Turn on OmniDesk Accessibility on the phone so Omni can see what is on screen.',
      };
    }

    try {
      const ui = await this.call<BridgeUi>('/ui');
      const tree = typeof ui.tree === 'string' ? ui.tree : '';
      const activeApp =
        (typeof ui.activeApp === 'string' && ui.activeApp) ||
        (typeof status.activeApp === 'string' && status.activeApp) ||
        tree.match(/\bpkg=([^\s]+)/)?.[1] ||
        null;
      return {
        ok: true,
        tree,
        activeApp,
        width: status.width ?? 1080,
        height: status.height ?? 2400,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to read the phone screen.',
      };
    }
  }

  async executeAction(input: AndroidPhoneActionInput): Promise<AndroidPhoneActionResult> {
    const bridge = getPhoneBridge();
    if (!bridge) return { ok: false, action: input.action, summary: 'No phone bridge registered', error: 'Start the phone bridge and register it with this PC first.' };

    let status: BridgeStatus;
    try {
      status = await this.status();
    } catch (err) {
      return {
        ok: false,
        action: input.action,
        summary: 'Phone bridge unavailable',
        error: err instanceof Error ? err.message : String(err),
      };
    }
    if (!status.accessibility) {
      return {
        ok: false,
        action: input.action,
        summary: 'Phone accessibility service not enabled',
        error: 'Enable OmniDesk under Accessibility on the phone, then restart the bridge.',
      };
    }

    const width = status.width ?? 1080;
    const height = status.height ?? 2400;
    const mapX = (v: number | undefined, fallback: number) => Math.round(((v ?? fallback) / 1000) * width);
    const mapY = (v: number | undefined, fallback: number) => Math.round(((v ?? fallback) / 1000) * height);

    try {
      switch (input.action) {
        case 'tap': {
          const x = mapX(input.x, 500);
          const y = mapY(input.y, 500);
          await this.call('/tap', { method: 'POST', body: JSON.stringify({ x, y }) });
          return { ok: true, action: 'tap', summary: `Tapped phone at (${x}, ${y})` };
        }
        case 'long_press': {
          const x = mapX(input.x, 500);
          const y = mapY(input.y, 500);
          await this.call('/long_press', { method: 'POST', body: JSON.stringify({ x, y }) });
          return { ok: true, action: 'long_press', summary: `Long-pressed phone at (${x}, ${y})` };
        }
        case 'swipe': {
          const x1 = mapX(input.x, 500);
          const y1 = mapY(input.y, 700);
          const x2 = mapX(input.toX, 500);
          const y2 = mapY(input.toY, 300);
          const durationMs = Math.max(80, Math.min(3000, Math.round(input.durationMs ?? 280)));
          await this.call('/swipe', {
            method: 'POST',
            body: JSON.stringify({ x: x1, y: y1, toX: x2, toY: y2, durationMs }),
          });
          return { ok: true, action: 'swipe', summary: `Swiped phone (${x1},${y1}) -> (${x2},${y2})` };
        }
        case 'type': {
          const text = input.text ?? '';
          if (!text.trim()) return { ok: false, action: 'type', summary: 'Empty text', error: 'Text cannot be empty.' };
          await this.call('/type', { method: 'POST', body: JSON.stringify({ text }) });
          return { ok: true, action: 'type', summary: `Typed ${text.length} characters on phone` };
        }
        case 'launch_app': {
          const pkg = resolveAndroidAppPackage(input.packageName ?? input.text ?? '');
          if (!pkg.ok) return { ok: false, action: 'launch_app', summary: 'Invalid app or package name', error: pkg.error };
          await this.call('/launch', { method: 'POST', body: JSON.stringify({ package: pkg.value }) });
          return { ok: true, action: 'launch_app', summary: `Launched ${pkg.value} on phone` };
        }
        case 'key':
          return {
            ok: false,
            action: 'key',
            summary: 'Key events are not available on the accessibility bridge yet',
            error: 'Use tap, swipe, type, or launch_app; key events need a separate input path.',
          };
        default:
          return { ok: false, action: input.action, summary: 'Unsupported action', error: 'Unsupported Android action.' };
      }
    } catch (err) {
      return {
        ok: false,
        action: input.action,
        summary: 'Phone bridge action failed',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
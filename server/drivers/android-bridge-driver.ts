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
  nodes?: unknown;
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
    const method = (init?.method || 'GET').toUpperCase();
    const payload = typeof init?.body === 'string' ? init.body : undefined;
    if (bridge) {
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
    const relay = getPhoneBridgeRelay();
    if (!relay) throw new Error('No phone bridge registered.');
    const relayed = await relay(path, method, payload);
    return this.parseBody<T>(relayed.body, relayed.status, relayed.status >= 200 && relayed.status < 300);
  }

  async status(): Promise<BridgeStatus> {
    return this.call<BridgeStatus>('/status');
  }

  async captureUi(): Promise<
    | { ok: true; tree: string; nodes?: unknown; activeApp: string | null; width: number; height: number }
    | { ok: false; error: string }
  > {
    const bridge = getPhoneBridge();
    if (!bridge && !getPhoneBridgeRelay()) {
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
        nodes: ui.nodes,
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
    if (!bridge && !getPhoneBridgeRelay()) return { ok: false, action: input.action, summary: 'No phone bridge registered', error: 'Start the phone bridge and register it with this PC first.' };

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
          const tapped = await this.call<{ result?: string }>('/tap', { method: 'POST', body: JSON.stringify({ x, y }) });
          if (tapped.result && tapped.result !== 'touched') {
            return { ok: false, action: 'tap', summary: 'Phone tap did not complete', error: tapped.result };
          }
          return { ok: true, action: 'tap', summary: `Tapped phone at (${x}, ${y})` };
        }
        case 'long_press': {
          const x = mapX(input.x, 500);
          const y = mapY(input.y, 500);
          const pressed = await this.call<{ result?: string }>('/long_press', {
            method: 'POST',
            body: JSON.stringify({ x, y }),
          });
          if (pressed.result && pressed.result !== 'touched') {
            return { ok: false, action: 'long_press', summary: 'Phone long-press did not complete', error: pressed.result };
          }
          return { ok: true, action: 'long_press', summary: `Long-pressed phone at (${x}, ${y})` };
        }
        case 'swipe': {
          const x1 = mapX(input.x, 500);
          const y1 = mapY(input.y, 700);
          const x2 = mapX(input.toX, 500);
          const y2 = mapY(input.toY, 300);
          const durationMs = Math.max(80, Math.min(3000, Math.round(input.durationMs ?? 280)));
          const swiped = await this.call<{ result?: string }>('/swipe', {
            method: 'POST',
            body: JSON.stringify({ x: x1, y: y1, toX: x2, toY: y2, durationMs }),
          });
          if (swiped.result && swiped.result !== 'touched') {
            return { ok: false, action: 'swipe', summary: 'Phone swipe did not complete', error: swiped.result };
          }
          return { ok: true, action: 'swipe', summary: `Swiped phone (${x1},${y1}) -> (${x2},${y2})` };
        }
        case 'type': {
          const text = input.text ?? '';
          if (!text.trim()) return { ok: false, action: 'type', summary: 'Empty text', error: 'Text cannot be empty.' };
          const typed = await this.call<{ result?: string }>('/type', { method: 'POST', body: JSON.stringify({ text }) });
          if (typed.result && typed.result !== 'typed') {
            return { ok: false, action: 'type', summary: 'Phone typing did not complete', error: typed.result };
          }
          return { ok: true, action: 'type', summary: `Typed ${text.length} characters on phone` };
        }
        case 'launch_app': {
          const pkg = resolveAndroidAppPackage(input.packageName ?? input.text ?? '');
          if (!pkg.ok) return { ok: false, action: 'launch_app', summary: 'Invalid app or package name', error: pkg.error };
          const launched = await this.call<{ ok?: boolean; result?: string; error?: string }>('/launch', {
            method: 'POST',
            body: JSON.stringify({ package: pkg.value }),
          });
          if (launched.ok === false || (launched.result && launched.result.startsWith('launch_failed'))) {
            return {
              ok: false,
              action: 'launch_app',
              summary: `Could not launch ${pkg.value} on phone`,
              error: launched.error || launched.result || 'App launch failed.',
            };
          }
          return { ok: true, action: 'launch_app', summary: `Launched ${pkg.value} on phone` };
        }
        case 'key': {
          const keyName = String(input.key ?? '').toUpperCase().replace(/^KEYCODE_/, '');
          if (!['HOME', 'BACK', 'RECENTS', 'APP_SWITCH', 'NOTIFICATIONS'].includes(keyName)) {
            return {
              ok: false,
              action: 'key',
              summary: `Unsupported phone key "${input.key ?? ''}"`,
              error: 'Supported keys: HOME, BACK, RECENTS, NOTIFICATIONS.',
            };
          }
          try {
            const sent = await this.call<{ result?: string }>('/key', {
              method: 'POST',
              body: JSON.stringify({ key: keyName }),
            });
            if (sent.result && sent.result !== 'key_sent') {
              return { ok: false, action: 'key', summary: 'Phone key press did not complete', error: sent.result };
            }
            return { ok: true, action: 'key', summary: `Pressed ${keyName} on phone` };
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            const oldApp = /unknown endpoint|Unsupported phone bridge path|HTTP 404/i.test(message);
            return {
              ok: false,
              action: 'key',
              summary: 'Phone key press failed',
              error: oldApp ? 'Update the OmniDesk Phone app to the latest version to use HOME/BACK/RECENTS.' : message,
            };
          }
        }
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

  async performNodeAction(args: {
    action: 'click' | 'long_press' | 'set_value';
    name: string;
    className: string;
    x: number;
    y: number;
    text?: string;
  }): Promise<{ ok: boolean; summary: string; unsupported?: boolean }> {
    try {
      const result = await this.call<{ ok?: boolean; result?: string; error?: string }>('/node_action', {
        method: 'POST',
        body: JSON.stringify({
          action: args.action,
          name: args.name,
          class_name: args.className,
          x: Math.round(args.x),
          y: Math.round(args.y),
          text: args.text ?? '',
        }),
      });
      const detail = result.result || result.error || '';
      if (result.ok === false) return { ok: false, summary: detail || 'Phone node action failed' };
      if (detail && !['clicked', 'long_clicked', 'typed'].includes(detail)) {
        return { ok: false, summary: detail };
      }
      return { ok: true, summary: `Phone Accessibility ${args.action} on "${args.name}".` };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const unsupported = /unknown endpoint|Unsupported phone bridge path|HTTP 404/i.test(message);
      return { ok: false, summary: message, unsupported };
    }
  }
}
import type {
  AndroidPhoneActionInput,
  AndroidPhoneActionResult,
  InstalledBrowserOption,
} from '../../shared/types.ts';
import { resolveAndroidAppPackage } from './android-adb-driver.ts';
import {
  clearPhoneBridgeDirectBackoff,
  getPhoneBridge,
  getPhoneBridgeRelay,
  isPhoneBridgeDirectBackedOff,
  markPhoneBridgeDirectUnreachable,
} from '../remote/phone-bridge-registry.ts';

interface BridgeStatus {
  ok: boolean;
  accessibility: boolean;
  width?: number;
  height?: number;
  activeApp?: string | null;
  launcherApp?: string | null;
  screenOn?: boolean;
  locked?: boolean;
  wsConnected?: boolean;
  batteryOptimizationIgnored?: boolean;
}

interface BridgeUi {
  ok: boolean;
  tree?: string;
  nodes?: unknown;
  activeApp?: string | null;
  launcherApp?: string | null;
  error?: string;
}

interface BridgeScreenshot {
  ok: boolean;
  mimeType?: string;
  width?: number;
  height?: number;
  data?: string;
  error?: string;
}

const ALLOWED_BRIDGE_KEYS = new Set([
  'HOME',
  'BACK',
  'RECENTS',
  'APP_SWITCH',
  'NOTIFICATIONS',
  'QUICK_SETTINGS',
  'POWER_DIALOG',
  'LOCK_SCREEN',
  'TAKE_SCREENSHOT',
  'WAKEUP',
  'ENTER',
  'DEL',
  'BACKSPACE',
  'VOLUME_UP',
  'VOLUME_DOWN',
  'VOLUME_MUTE',
  'MEDIA_PLAY_PAUSE',
  'MEDIA_PLAY',
  'MEDIA_PAUSE',
  'MEDIA_NEXT',
  'MEDIA_PREVIOUS',
  'MEDIA_STOP',
]);

function combineSignals(caller: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timer = AbortSignal.timeout(timeoutMs);
  if (!caller) return timer;
  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any([caller, timer]);
  }
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort(caller.reason);
  if (caller.aborted) {
    ctrl.abort(caller.reason);
    return ctrl.signal;
  }
  caller.addEventListener('abort', onAbort, { once: true });
  timer.addEventListener('abort', () => ctrl.abort(timer.reason), { once: true });
  return ctrl.signal;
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

  private async call<T>(
    path: string,
    init?: RequestInit & { timeoutMs?: number },
  ): Promise<T> {
    const bridge = getPhoneBridge();
    const relay = getPhoneBridgeRelay();
    const method = (init?.method || 'GET').toUpperCase();
    const payload = typeof init?.body === 'string' ? init.body : undefined;
    const timeoutMs = init?.timeoutMs ?? 1500;
    const callerSignal = init?.signal ?? undefined;

    if (bridge && (!relay || !isPhoneBridgeDirectBackedOff())) {
      try {
        const response = await fetch(new URL(path, bridge.url), {
          method,
          body: init?.body,
          signal: combineSignals(callerSignal, timeoutMs),
          headers: {
            Authorization: `Bearer ${bridge.token}`,
            'Content-Type': 'application/json',
            ...(init?.headers || {}),
          },
        });
        clearPhoneBridgeDirectBackoff();
        return this.parseBody<T>(await response.text(), response.status, response.ok);
      } catch (directError) {
        if (callerSignal?.aborted || !relay) {
          throw directError;
        }
        markPhoneBridgeDirectUnreachable(30_000);
        const relayed = await relay(path, method, payload);
        return this.parseBody<T>(relayed.body, relayed.status, relayed.status >= 200 && relayed.status < 300);
      }
    }
    if (!relay) throw new Error('No phone bridge registered.');
    if (callerSignal?.aborted) throw new Error('Phone bridge request aborted.');
    const relayed = await relay(path, method, payload);
    return this.parseBody<T>(relayed.body, relayed.status, relayed.status >= 200 && relayed.status < 300);
  }

  async status(signal?: AbortSignal): Promise<BridgeStatus> {
    return this.call<BridgeStatus>('/status', { signal });
  }

  async stop(): Promise<void> {
    if (!getPhoneBridge() && !getPhoneBridgeRelay()) return;
    try {
      await this.call('/stop', { method: 'POST', body: '{}', timeoutMs: 1500 });
    } catch {
      // Best-effort abort; never block PC abort/hard-stop.
    }
  }

  async captureScreenshot(
    signal?: AbortSignal,
  ): Promise<
    | { ok: true; mimeType: string; data: string; width: number; height: number }
    | { ok: false; error: string }
  > {
    if (!getPhoneBridge() && !getPhoneBridgeRelay()) {
      return { ok: false, error: 'No phone bridge registered.' };
    }
    try {
      const shot = await this.call<BridgeScreenshot>('/screenshot', { signal, timeoutMs: 10_000 });
      if (!shot?.ok || !shot.data) {
        return { ok: false, error: shot?.error || 'Phone screenshot unavailable.' };
      }
      return {
        ok: true,
        mimeType: shot.mimeType || 'image/jpeg',
        data: shot.data,
        width: shot.width ?? 1080,
        height: shot.height ?? 2400,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to capture phone screenshot.',
      };
    }
  }

  async listApps(
    signal?: AbortSignal,
  ): Promise<{ ok: true; apps: Array<{ label: string; packageName: string }> } | { ok: false; error: string }> {
    try {
      const res = await this.call<{ ok?: boolean; apps?: Array<{ label: string; packageName: string }>; error?: string }>(
        '/apps',
        { signal, timeoutMs: 5000 },
      );
      if (res.ok === false || !Array.isArray(res.apps)) {
        return { ok: false, error: res.error || 'Could not list installed phone apps.' };
      }
      return { ok: true, apps: res.apps };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async listBrowsers(
    signal?: AbortSignal,
  ): Promise<{ ok: true; browsers: InstalledBrowserOption[] } | { ok: false; error: string }> {
    const normalizeBrowserList = (items: Array<{ label?: string; packageName?: string }>): InstalledBrowserOption[] => {
      const seen = new Set<string>();
      const out: InstalledBrowserOption[] = [];
      for (const item of items) {
        const pkg = String(item.packageName ?? '').trim();
        if (!pkg || seen.has(pkg.toLowerCase())) continue;
        seen.add(pkg.toLowerCase());
        const label = String(item.label ?? '').trim() || pkg;
        out.push({ id: pkg, label, packageName: pkg, source: 'installed' });
      }
      return out.sort((a, b) => a.label.localeCompare(b.label));
    };

    try {
      const res = await this.call<{
        ok?: boolean;
        browsers?: Array<{ label?: string; packageName?: string }>;
        error?: string;
      }>('/browsers', { signal, timeoutMs: 5000 });
      if (res.ok !== false && Array.isArray(res.browsers)) {
        return { ok: true, browsers: normalizeBrowserList(res.browsers) };
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!/HTTP 404|unsupported path|unknown endpoint|Unsupported phone bridge path|HTTP 400/i.test(message)) {
        return { ok: false, error: message };
      }
    }

    // Fallback for older 0.5.18 / 0.5.19 APKs without GET /browsers
    const apps = await this.listApps(signal);
    if (!apps.ok) {
      return apps;
    }
    const browserPkgRe =
      /^(com\.brave\.browser|com\.android\.chrome|com\.chrome\.|org\.mozilla\.(firefox|fenix|focus)|com\.microsoft\.emmx|com\.opera\.|com\.sec\.android\.app\.sbrowser|com\.vivaldi\.browser|com\.duckduckgo\.mobile\.android|com\.kiwibrowser\.|com\.yandex\.browser|com\.UCMobile|com\.heytap\.browser|com\.mi\.globalbrowser|com\.android\.browser|org\.bromite\.|org\.cromite\.|com\.ecosia\.|app\.vanadium|com\.ghostery\.)/i;
    const browserLabelRe = /\b(browser|brave|chrome|firefox|edge|opera|safari|vivaldi|duckduckgo|samsung internet|kiwi|bromite|cromite|ecosia|fenix)\b/i;
    const filtered = apps.apps.filter(
      (a) => browserPkgRe.test(a.packageName) || browserLabelRe.test(a.label),
    );
    return { ok: true, browsers: normalizeBrowserList(filtered) };
  }

  private resolveBrowserHintFromList(hint: string, browsers: InstalledBrowserOption[]): string | null {
    const clean = hint.trim().toLowerCase();
    if (!clean || clean === 'default') return null;
    const norm = clean.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
    const pkgList = browsers.map((b) => (b.packageName || b.id).toLowerCase());
    const findPkg = (candidate: string) => {
      const idx = pkgList.indexOf(candidate.toLowerCase());
      return idx >= 0 ? browsers[idx].packageName || browsers[idx].id : null;
    };

    const candidateMap: Record<string, string[]> = {
      'brave beta': ['com.brave.browser_beta', 'com.brave.browser', 'com.brave.browser_nightly'],
      'brave nightly': ['com.brave.browser_nightly', 'com.brave.browser_beta', 'com.brave.browser'],
      brave: ['com.brave.browser', 'com.brave.browser_beta', 'com.brave.browser_nightly'],
      'chrome beta': ['com.chrome.beta', 'com.android.chrome', 'com.chrome.dev', 'com.chrome.canary'],
      chrome: ['com.android.chrome', 'com.chrome.beta', 'com.chrome.dev', 'com.chrome.canary'],
      'google chrome': ['com.android.chrome', 'com.chrome.beta', 'com.chrome.dev', 'com.chrome.canary'],
      'firefox beta': ['org.mozilla.firefox_beta', 'org.mozilla.firefox'],
      firefox: ['org.mozilla.firefox', 'org.mozilla.firefox_beta', 'org.mozilla.fenix'],
      'mozilla firefox': ['org.mozilla.firefox', 'org.mozilla.firefox_beta', 'org.mozilla.fenix'],
      'edge beta': ['com.microsoft.emmx.beta', 'com.microsoft.emmx'],
      edge: ['com.microsoft.emmx', 'com.microsoft.emmx.beta', 'com.microsoft.emmx.canary'],
      'microsoft edge': ['com.microsoft.emmx', 'com.microsoft.emmx.beta', 'com.microsoft.emmx.canary'],
      opera: ['com.opera.browser', 'com.opera.mini.native', 'com.opera.gx'],
      samsung: ['com.sec.android.app.sbrowser', 'com.sec.android.app.sbrowser.beta'],
      'samsung internet': ['com.sec.android.app.sbrowser', 'com.sec.android.app.sbrowser.beta'],
      vivaldi: ['com.vivaldi.browser', 'com.vivaldi.browser.snapshot'],
      duckduckgo: ['com.duckduckgo.mobile.android'],
    };

    for (const candidate of candidateMap[norm] ?? []) {
      const hit = findPkg(candidate);
      if (hit) return hit;
    }

    const exact = browsers.find((b) => {
      const lbl = b.label.trim().toLowerCase();
      const lblNorm = lbl.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
      const pkg = (b.packageName || b.id).toLowerCase();
      return pkg === clean || lbl === clean || lblNorm === norm;
    });
    if (exact) return exact.packageName || exact.id;

    const prefix = browsers.find((b) => {
      const lblNorm = b.label.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
      return lblNorm.startsWith(norm);
    });
    if (prefix) return prefix.packageName || prefix.id;

    const contains = browsers.find((b) => {
      const lblNorm = b.label.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
      return lblNorm.includes(norm);
    });
    return contains ? contains.packageName || contains.id : null;
  }

  async wake(signal?: AbortSignal): Promise<{ ok: boolean; result?: string; error?: string }> {
    try {
      const res = await this.call<{ ok?: boolean; result?: string; error?: string }>('/wake', {
        method: 'POST',
        body: '{}',
        signal,
        timeoutMs: 4000,
      });
      return { ok: res.ok !== false, result: res.result, error: res.error };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async openUrl(
    url: string,
    browser?: string,
    signal?: AbortSignal,
  ): Promise<{ ok: boolean; result?: string; error?: string }> {
    try {
      const payload: Record<string, string> = { url };
      const cleanBrowser = browser?.trim();
      if (cleanBrowser && cleanBrowser.toLowerCase() !== 'default') {
        let resolvedBrowser = cleanBrowser;
        if (!cleanBrowser.includes('.')) {
          const detected = await this.listBrowsers(signal).catch(() => null);
          if (detected?.ok && detected.browsers.length > 0) {
            const match = this.resolveBrowserHintFromList(cleanBrowser, detected.browsers);
            if (match) resolvedBrowser = match;
          }
        }
        payload.browser = resolvedBrowser;
      }
      const res = await this.call<{ ok?: boolean; result?: string; error?: string }>('/open_url', {
        method: 'POST',
        body: JSON.stringify(payload),
        signal,
        timeoutMs: 5000,
      });
      return { ok: res.ok !== false, result: res.result, error: res.error };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async readClipboard(signal?: AbortSignal): Promise<{ ok: boolean; text?: string; error?: string }> {
    try {
      const res = await this.call<{ ok?: boolean; text?: string; error?: string }>('/clipboard', {
        signal,
        timeoutMs: 3000,
      });
      if (res.ok === false) return { ok: false, error: res.error || 'Could not read phone clipboard.' };
      return { ok: true, text: typeof res.text === 'string' ? res.text : '' };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async writeClipboard(text: string, signal?: AbortSignal): Promise<{ ok: boolean; error?: string }> {
    try {
      const res = await this.call<{ ok?: boolean; error?: string }>('/clipboard', {
        method: 'POST',
        body: JSON.stringify({ text }),
        signal,
        timeoutMs: 3000,
      });
      return { ok: res.ok !== false, error: res.error };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async captureUi(signal?: AbortSignal): Promise<
    | {
        ok: true;
        tree: string;
        nodes?: unknown;
        activeApp: string | null;
        launcherApp?: string | null;
        width: number;
        height: number;
      }
    | { ok: false; error: string }
  > {
    if (!getPhoneBridge() && !getPhoneBridgeRelay()) {
      return { ok: false, error: 'The OmniDesk phone bridge is not running yet. Open OmniDesk on the phone.' };
    }

    let status: BridgeStatus;
    try {
      status = await this.status(signal);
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
      const ui = await this.call<BridgeUi>('/ui', { signal, timeoutMs: 4000 });
      const tree = typeof ui.tree === 'string' ? ui.tree : '';
      const activeApp =
        (typeof ui.activeApp === 'string' && ui.activeApp) ||
        (typeof status.activeApp === 'string' && status.activeApp) ||
        tree.match(/\bpkg=([^\s]+)/)?.[1] ||
        null;
      const launcherApp =
        (typeof ui.launcherApp === 'string' && ui.launcherApp) ||
        (typeof status.launcherApp === 'string' && status.launcherApp) ||
        null;
      return {
        ok: true,
        tree,
        nodes: ui.nodes,
        activeApp,
        launcherApp,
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

  async executeAction(
    input: AndroidPhoneActionInput,
    signal?: AbortSignal,
  ): Promise<AndroidPhoneActionResult> {
    if (!getPhoneBridge() && !getPhoneBridgeRelay()) {
      return {
        ok: false,
        action: input.action,
        summary: 'No phone bridge registered',
        error: 'Start the phone bridge and register it with this PC first.',
      };
    }

    let status: BridgeStatus;
    try {
      status = await this.status(signal);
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
          const tapped = await this.call<{ ok?: boolean; result?: string; error?: string }>('/tap', {
            method: 'POST',
            body: JSON.stringify({ x, y }),
            signal,
            timeoutMs: 5000,
          });
          if (tapped.ok === false || (tapped.result && tapped.result !== 'touched')) {
            return {
              ok: false,
              action: 'tap',
              summary: 'Phone tap did not complete',
              error: tapped.error || tapped.result,
            };
          }
          return { ok: true, action: 'tap', summary: `Tapped phone at (${x}, ${y})` };
        }
        case 'long_press': {
          const x = mapX(input.x, 500);
          const y = mapY(input.y, 500);
          const pressed = await this.call<{ ok?: boolean; result?: string; error?: string }>('/long_press', {
            method: 'POST',
            body: JSON.stringify({ x, y }),
            signal,
            timeoutMs: 5000,
          });
          if (pressed.ok === false || (pressed.result && pressed.result !== 'touched')) {
            return {
              ok: false,
              action: 'long_press',
              summary: 'Phone long-press did not complete',
              error: pressed.error || pressed.result,
            };
          }
          return { ok: true, action: 'long_press', summary: `Long-pressed phone at (${x}, ${y})` };
        }
        case 'swipe': {
          const x1 = mapX(input.x, 500);
          const y1 = mapY(input.y, 700);
          const x2 = mapX(input.toX, 500);
          const y2 = mapY(input.toY, 300);
          const durationMs = Math.max(80, Math.min(3000, Math.round(input.durationMs ?? 280)));
          const swiped = await this.call<{ ok?: boolean; result?: string; error?: string }>('/swipe', {
            method: 'POST',
            body: JSON.stringify({ x: x1, y: y1, toX: x2, toY: y2, durationMs }),
            signal,
            timeoutMs: 6000,
          });
          if (swiped.ok === false || (swiped.result && swiped.result !== 'touched')) {
            return {
              ok: false,
              action: 'swipe',
              summary: 'Phone swipe did not complete',
              error: swiped.error || swiped.result,
            };
          }
          return { ok: true, action: 'swipe', summary: `Swiped phone (${x1},${y1}) -> (${x2},${y2})` };
        }
        case 'scroll': {
          const direction = input.direction || 'down';
          const x = mapX(input.x, 500);
          const y = mapY(input.y, 500);
          const scrolled = await this.call<{ ok?: boolean; result?: string; error?: string }>('/scroll', {
            method: 'POST',
            body: JSON.stringify({ direction, x, y }),
            signal,
            timeoutMs: 5000,
          });
          if (scrolled.ok === false || (scrolled.result && !['scrolled', 'touched'].includes(scrolled.result))) {
            return {
              ok: false,
              action: 'scroll',
              summary: `Phone scroll ${direction} did not complete`,
              error: scrolled.error || scrolled.result,
            };
          }
          return { ok: true, action: 'scroll', summary: `Scrolled phone ${direction}` };
        }
        case 'type': {
          const text = input.text ?? '';
          if (!text && !input.pressEnter) {
            return { ok: false, action: 'type', summary: 'Empty text', error: 'Text cannot be empty.' };
          }
          const typed = await this.call<{ ok?: boolean; result?: string; error?: string }>('/type', {
            method: 'POST',
            body: JSON.stringify({
              text,
              press_enter: Boolean(input.pressEnter),
              append: Boolean(input.append),
            }),
            signal,
            timeoutMs: 5000,
          });
          if (typed.ok === false || (typed.result && typed.result !== 'typed')) {
            return {
              ok: false,
              action: 'type',
              summary: 'Phone typing did not complete',
              error: typed.error || typed.result,
            };
          }
          return {
            ok: true,
            action: 'type',
            summary: `Typed ${text.length} characters on phone${input.pressEnter ? ' and submitted' : ''}`,
          };
        }
        case 'launch_app': {
          const rawTarget = (input.packageName ?? input.text ?? '').trim();
          if (!rawTarget) {
            return {
              ok: false,
              action: 'launch_app',
              summary: 'Missing app name',
              error: 'App name or package name is required.',
            };
          }
          const resolved = resolveAndroidAppPackage(rawTarget);
          // Let the phone fuzzy-match installed launcher apps when no hardcoded alias exists
          const pkgOrName = resolved.ok ? resolved.value : rawTarget;
          const launched = await this.call<{ ok?: boolean; result?: string; confirmed?: boolean; error?: string }>(
            '/launch',
            {
              method: 'POST',
              body: JSON.stringify({ package: pkgOrName }),
              signal,
              timeoutMs: 6000,
            },
          );
          if (launched.ok === false || (launched.result && launched.result.startsWith('launch_failed'))) {
            return {
              ok: false,
              action: 'launch_app',
              summary: `Could not launch ${pkgOrName} on phone`,
              error: launched.error || launched.result || 'App launch failed.',
            };
          }
          return {
            ok: true,
            action: 'launch_app',
            summary:
              launched.result === 'launched_unconfirmed'
                ? `Launch sent for ${pkgOrName} on phone (foreground confirmation pending)`
                : `Launched ${pkgOrName} on phone`,
            data: launched.result ? { result: launched.result, confirmed: launched.confirmed !== false } : undefined,
          };
        }
        case 'open_url': {
          const url = (input.url ?? input.text ?? '').trim();
          if (!url) {
            return { ok: false, action: 'open_url', summary: 'Missing URL', error: 'URL is required.' };
          }
          const browser = input.browser?.trim() || undefined;
          const opened = await this.openUrl(url, browser, signal);
          if (!opened.ok) {
            return {
              ok: false,
              action: 'open_url',
              summary: `Could not open ${url} on phone`,
              error: opened.error || opened.result,
            };
          }
          const inBrowser = browser && browser.toLowerCase() !== 'default' ? ` in ${browser}` : '';
          return { ok: true, action: 'open_url', summary: `Opened ${url}${inBrowser} on phone` };
        }
        case 'wake': {
          const woke = await this.wake(signal);
          if (!woke.ok) {
            return { ok: false, action: 'wake', summary: 'Could not wake phone', error: woke.error };
          }
          return { ok: true, action: 'wake', summary: 'Woke phone screen' };
        }
        case 'list_apps': {
          const listed = await this.listApps(signal);
          if (!listed.ok) {
            return { ok: false, action: 'list_apps', summary: 'Could not list apps', error: listed.error };
          }
          const query = (input.text ?? input.packageName ?? '').trim().toLowerCase();
          const filtered = query
            ? listed.apps.filter(
                (a) =>
                  a.label.toLowerCase().includes(query) ||
                  a.packageName.toLowerCase().includes(query),
              )
            : listed.apps;
          return {
            ok: true,
            action: 'list_apps',
            summary: query
              ? `Found ${filtered.length} of ${listed.apps.length} apps matching "${query}"`
              : `Found ${listed.apps.length} launchable apps on phone`,
            data: {
              apps: filtered,
              totalApps: listed.apps.length,
              ...(query ? { query } : {}),
            },
          };
        }
        case 'clipboard_read': {
          const clip = await this.readClipboard(signal);
          if (!clip.ok) {
            return { ok: false, action: 'clipboard_read', summary: 'Could not read phone clipboard', error: clip.error };
          }
          return {
            ok: true,
            action: 'clipboard_read',
            summary: `Read ${(clip.text ?? '').length} characters from phone clipboard`,
            data: { text: clip.text ?? '' },
          };
        }
        case 'clipboard_write': {
          const text = input.text ?? '';
          const wrote = await this.writeClipboard(text, signal);
          if (!wrote.ok) {
            return { ok: false, action: 'clipboard_write', summary: 'Could not write phone clipboard', error: wrote.error };
          }
          return {
            ok: true,
            action: 'clipboard_write',
            summary: `Copied ${text.length} characters to phone clipboard`,
          };
        }
        case 'key': {
          const rawKey = String(input.key ?? '').toUpperCase().replace(/^KEYCODE_/, '');
          const keyAliases: Record<string, string> = {
            PLAY_PAUSE: 'MEDIA_PLAY_PAUSE',
            PLAY: 'MEDIA_PLAY',
            PAUSE: 'MEDIA_PAUSE',
            NEXT: 'MEDIA_NEXT',
            PREVIOUS: 'MEDIA_PREVIOUS',
            PREV: 'MEDIA_PREVIOUS',
            MUTE: 'VOLUME_MUTE',
          };
          const keyName = keyAliases[rawKey] ?? rawKey;
          if (!ALLOWED_BRIDGE_KEYS.has(keyName)) {
            return {
              ok: false,
              action: 'key',
              summary: `Unsupported phone key "${input.key ?? ''}"`,
              error: `Supported keys: ${Array.from(ALLOWED_BRIDGE_KEYS).join(', ')}.`,
            };
          }
          try {
            const sent = await this.call<{
              ok?: boolean;
              result?: string;
              error?: string;
              mediaPlaying?: boolean;
            }>('/key', {
              method: 'POST',
              body: JSON.stringify({ key: keyName }),
              signal,
              timeoutMs: 4000,
            });
            if (sent.ok === false || (sent.result && sent.result !== 'key_sent')) {
              return {
                ok: false,
                action: 'key',
                summary: 'Phone key press did not complete',
                error: sent.error || sent.result,
              };
            }
            return {
              ok: true,
              action: 'key',
              summary: `Pressed ${keyName} on phone`,
              ...(typeof sent.mediaPlaying === 'boolean'
                ? { data: { mediaPlaying: sent.mediaPlaying } }
                : {}),
            };
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            const oldApp = /unknown endpoint|Unsupported phone bridge path|HTTP 404/i.test(message);
            return {
              ok: false,
              action: 'key',
              summary: 'Phone key press failed',
              error: oldApp ? 'Update the OmniDesk Phone app to the latest version to use this key.' : message,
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

  async performNodeAction(
    args: {
      action: 'click' | 'long_press' | 'set_value';
      name: string;
      className: string;
      x: number;
      y: number;
      text?: string;
    },
    signal?: AbortSignal,
  ): Promise<{ ok: boolean; summary: string; unsupported?: boolean }> {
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
        signal,
        timeoutMs: 5000,
      });
      const detail = result.result || result.error || '';
      if (result.ok === false) return { ok: false, summary: detail || 'Phone node action failed' };
      if (detail && !['clicked', 'long_clicked', 'typed', 'touched'].includes(detail)) {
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
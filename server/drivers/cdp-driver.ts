import { setTimeout as wait } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import { ensureDataDir, resolveDataDir, sanitizeChildEnv } from '../core/env-sanitizer.ts';
import { isVisionDisabled, wrapUntrustedScreenData } from '../core/safety.ts';

export interface BrowserCdpArgs {
  action:
    | 'navigate'
    | 'click'
    | 'fill'
    | 'read_dom'
    | 'evaluate'
    | 'get_console'
    | 'get_network'
    | 'screenshot'
    | 'list_tabs'
    | 'type'
    | 'eval'
    | 'eval_js'
    | 'attach';
  url?: string;
  selector?: string;
  text?: string;
  script?: string;
  capture_console?: boolean;
  capture_network?: boolean;
  no_vision?: boolean;
  signal?: AbortSignal;
}

export interface BrowserCdpResult {
  ok: boolean;
  controlAvailable?: boolean;
  action: string;
  url: string;
  title: string;
  titleWrapped?: string;
  domSnippet?: string;
  domSnippetWrapped?: string;
  evalResult?: unknown;
  tabs?: Array<{ id: string; title: string; url: string }>;
  consoleLogs?: Array<{ level: string; text: string; timestamp: string }>;
  networkRequests?: Array<{ method: string; url: string; status: number }>;
  screenshotDataUrl?: string;
}

export function normalizeCdpAction(
  action: BrowserCdpArgs['action'],
): Exclude<BrowserCdpArgs['action'], 'type' | 'eval' | 'eval_js' | 'attach'> {
  if (action === 'type') return 'fill';
  if (action === 'eval' || action === 'eval_js') return 'evaluate';
  if (action === 'attach') return 'read_dom';
  return action;
}

const CDP_HOSTS = ['127.0.0.1', 'localhost', '[::1]'] as const;

interface CdpTarget {
  id: string;
  title: string;
  url: string;
  webSocketDebuggerUrl?: string;
  /** Set when attached through the user's browser-level socket (flattened session). */
  browserTargetId?: string;
}
const READ_ONLY_CDP_ACTIONS = new Set(['read_dom', 'screenshot', 'get_console', 'get_network']);

export class BrowserCdpDriver {
  /** Port a user-run debuggable browser may already expose (checked second). */
  private readonly cdpPort: number;
  /** Port of the OmniDesk-owned isolated Chrome profile (checked first, spawned on demand). */
  private readonly ownedPort: number;
  private lastTargetId: string | null = null;
  private navigationTargetId: string | null = null;
  private launching: Promise<void> | null = null;

  constructor(cdpPort = 9222, ownedPort = Number(process.env.OMNIDESK_CDP_PORT) || 9333) {
    this.cdpPort = cdpPort;
    this.ownedPort = ownedPort === cdpPort ? cdpPort + 1 : ownedPort;
  }

  /**
   * Finds a working CDP HTTP base URL. Chrome may bind only IPv6 (::1) or only IPv4,
   * and an unrelated process may squat the port, so a listener alone is not enough:
   * the endpoint must answer /json/version with a webSocketDebuggerUrl.
   */
  private async resolveBaseUrl(): Promise<string | null> {
    for (const port of [this.ownedPort, this.cdpPort]) {
      for (const host of CDP_HOSTS) {
        const base = `http://${host}:${port}`;
        try {
          const res = await fetch(`${base}/json/version`, { signal: AbortSignal.timeout(1200) });
          if (!res.ok) continue;
          const info = (await res.json()) as { webSocketDebuggerUrl?: string };
          if (info?.webSocketDebuggerUrl) return base;
        } catch {
          // try next host/port
        }
      }
    }
    return null;
  }

  validateNavigationUrl(rawUrl: string): string {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`Blocked non-HTTP(S) browser URL protocol: ${parsed.protocol}`);
    }
    return parsed.toString();
  }

  async readCurrentPage(signal: AbortSignal): Promise<BrowserCdpResult> {
    if (!this.lastTargetId) throw new Error('No active browser tab to verify.');
    return this.execute({ action: 'read_dom', signal }, this.lastTargetId);
  }

  async execute(args: BrowserCdpArgs, expectedId?: string): Promise<BrowserCdpResult> {
    args.signal?.throwIfAborted();
    const normalizedAction = normalizeCdpAction(args.action);
    const normalizedArgs: BrowserCdpArgs = { ...args, action: normalizedAction };

    if (normalizedAction === 'screenshot' && isVisionDisabled(Boolean(args.no_vision))) {
      throw new Error(
        'VISION_DISABLED: Browser screenshot capture is disabled by NO_VISION setting or OMNIDESK_DISABLE_VISION=1.',
      );
    }

    if (normalizedAction === 'navigate' && !normalizedArgs.url)
      throw new Error('Navigation requires a URL.');
    if ((normalizedAction === 'click' || normalizedAction === 'fill') && !args.selector?.trim()) {
      throw new Error(`Browser ${normalizedAction} requires a selector.`);
    }
    if (normalizedAction === 'evaluate' && !args.script?.trim())
      throw new Error('Evaluation requires a script.');
    if (normalizedArgs.url) {
      normalizedArgs.url = this.validateNavigationUrl(normalizedArgs.url);
    }

    if (normalizedAction === 'list_tabs') {
      const target = await this.ensureCdpTarget(false);
      let rawTabs: Array<{ id: string; type: string; title: string; url: string }> = [];
      if (target.browserTargetId && target.webSocketDebuggerUrl) {
        const r = await this.browserRpc<{
          targetInfos: Array<{ targetId: string; type: string; title: string; url: string }>;
        }>(target.webSocketDebuggerUrl, 'Target.getTargets');
        rawTabs = r.targetInfos.map((t) => ({
          id: t.targetId,
          type: t.type,
          title: t.title,
          url: t.url,
        }));
      } else {
        const listRes = await fetch(
          `${(await this.resolveBaseUrl()) ?? `http://127.0.0.1:${this.ownedPort}`}/json/list`,
          { signal: AbortSignal.timeout(3000) },
        );
        rawTabs = listRes.ok ? ((await listRes.json()) as typeof rawTabs) : [];
      }
      const tabs = rawTabs
        .filter((t) => t.type === 'page')
        .map((t) => ({ id: t.id, title: t.title || '', url: t.url || '' }));
      return {
        ok: true,
        action: 'list_tabs',
        url: target.url,
        title: target.title,
        titleWrapped: wrapUntrustedScreenData(target.title),
        tabs,
      };
    }

    // Only `navigate` may need a fresh tab; never hijack a tab the user is working in.
    const forNavigate = normalizedAction === 'navigate';
    let target: CdpTarget;
    try {
      target = await this.ensureCdpTarget(forNavigate);
    } catch (err) {
      // No controllable session in the user's own browser: still honor navigation by opening
      // the URL in their default (signed-in) browser rather than a signed-out isolated one.
      if (
        forNavigate &&
        normalizedArgs.url &&
        String(err).includes('DEFAULT_BROWSER_CDP_UNAVAILABLE')
      ) {
        args.signal?.throwIfAborted();
        return this.openInDefaultBrowser(normalizedArgs.url);
      }
      throw err;
    }
    if (expectedId && target.id !== expectedId) {
      throw new Error('The original browser tab closed before verification.');
    }
    if (!target.webSocketDebuggerUrl) {
      throw new Error('Chrome CDP target did not expose webSocketDebuggerUrl.');
    }
    if (forNavigate) this.navigationTargetId = target.id;
    this.lastTargetId = target.id;

    let result: BrowserCdpResult;
    try {
      result = await this.runCdpOverWs(
        target.webSocketDebuggerUrl,
        target.url,
        target.title,
        normalizedArgs,
        target.browserTargetId,
      );
    } catch (err) {
      // Auto-reconnect once, but ONLY for read-only actions: replaying click/fill/navigate/
      // evaluate after a timeout could repeat side effects (double submit, double navigation).
      args.signal?.throwIfAborted();
      if (!READ_ONLY_CDP_ACTIONS.has(normalizedAction)) throw err;
      const previous = target;
      target = await this.ensureCdpTarget(false);
      if (target.id !== previous.id) throw err;
      if (!target.webSocketDebuggerUrl) {
        throw new Error('Chrome CDP target did not expose webSocketDebuggerUrl after reconnect.');
      }
      result = await this.runCdpOverWs(
        target.webSocketDebuggerUrl,
        target.url,
        target.title,
        normalizedArgs,
        target.browserTargetId,
      );
    }

    return {
      ...result,
      titleWrapped: wrapUntrustedScreenData(result.title),
      domSnippetWrapped: result.domSnippet ? wrapUntrustedScreenData(result.domSnippet) : undefined,
    };
  }

  private resolveChromeBinaryCandidates(): string[] {
    if (process.env.OMNIDESK_CHROME_PATH) {
      return [process.env.OMNIDESK_CHROME_PATH];
    }
    if (process.platform === 'win32') {
      const candidates = [
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
        path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
        path.join(
          process.env.LOCALAPPDATA || '',
          'BraveSoftware\\Brave-Browser\\Application\\brave.exe',
        ),
      ].filter(Boolean);
      const existing = candidates.filter((candidate) => fs.existsSync(candidate));
      return existing.length > 0 ? existing : [candidates[0]];
    }
    if (process.platform === 'darwin') {
      return ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
    }
    return ['google-chrome', 'chromium', 'chromium-browser'];
  }

  private getCdpProfileDir(): string {
    const dir = path.join(resolveDataDir(), 'chrome-cdp-profile');
    ensureDataDir(dir);
    return dir;
  }

  private async findOrCreatePageTarget(
    base: string,
    forNavigate: boolean,
  ): Promise<{
    id: string;
    title: string;
    url: string;
    webSocketDebuggerUrl?: string;
  } | null> {
    const listUrl = `${base}/json/list`;
    const res = await fetch(listUrl, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return null;
    const targets = (await res.json()) as Array<{
      id: string;
      type: string;
      title: string;
      url: string;
      webSocketDebuggerUrl?: string;
    }>;
    const pages = targets.filter((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    const isBlank = (u: string) => !u || u === 'about:blank' || /^chrome:\/\/newtab/i.test(u);
    if (forNavigate) {
      // Reuse our own previous tab or a blank tab; otherwise open a new tab instead of
      // replacing whatever page the user currently has open.
      const own =
        pages.find((t) => t.id === this.navigationTargetId) ?? pages.find((t) => isBlank(t.url));
      if (own) return own;
    } else if (pages.length > 0) {
      return pages.find((t) => t.id === this.lastTargetId) ?? pages[0];
    }

    // No suitable tab — open a fresh one
    for (const method of ['PUT', 'GET'] as const) {
      try {
        const newRes = await fetch(`${base}/json/new?about:blank`, {
          method,
          signal: AbortSignal.timeout(3000),
        });
        if (newRes.ok) {
          const created = (await newRes.json()) as {
            id: string;
            title?: string;
            url?: string;
            webSocketDebuggerUrl?: string;
          };
          if (created?.webSocketDebuggerUrl) {
            return {
              id: created.id,
              title: created.title || '',
              url: created.url || 'about:blank',
              webSocketDebuggerUrl: created.webSocketDebuggerUrl,
            };
          }
        }
      } catch {
        // try next method
      }
    }
    return null;
  }

  /** User-data dirs of the user's REAL browsers, in priority order. */
  private userBrowserDataDirs(): string[] {
    const local = process.env.LOCALAPPDATA || '';
    if (process.env.OMNIDESK_BROWSER_USER_DATA) return [process.env.OMNIDESK_BROWSER_USER_DATA];
    if (!local) return [];
    const dirs = [
      path.join(local, 'Google', 'Chrome', 'User Data'),
      path.join(local, 'Microsoft', 'Edge', 'User Data'),
      path.join(local, 'BraveSoftware', 'Brave-Browser', 'User Data'),
    ];
    return dirs.filter((d): d is string => Boolean(d));
  }

  private shared: SharedBrowserConnection | null = null;
  private readonly retryAfter = new Map<string, number>();

  /**
   * ONE long-lived browser-level connection, reused for every call. Chrome shows its
   * "Allow remote debugging?" prompt once per connection, so reconnecting per call
   * (as before) made the prompt reappear constantly.
   */
  private async getShared(wsUrl: string): Promise<SharedBrowserConnection> {
    if (this.shared && !this.shared.closed && this.shared.wsUrl === wsUrl) {
      const existing = this.shared;
      await existing.ready;
      return existing;
    }
    this.shared?.dispose();
    const conn = new SharedBrowserConnection(wsUrl);
    this.shared = conn;
    try {
      await conn.ready;
    } catch (err) {
      conn.dispose();
      if (this.shared === conn) this.shared = null;
      throw err;
    }
    return conn;
  }

  private async browserRpc<T>(
    wsUrl: string,
    method: string,
    params: Record<string, unknown> = {},
  ): Promise<T> {
    const conn = await this.getShared(wsUrl);
    return (await conn.send(method, params)) as T;
  }

  /**
   * Prefer the user's own signed-in browser: Chrome/Edge/Brave started normally with
   * remote debugging enabled (chrome://inspect/#remote-debugging) publish their browser
   * socket in `<User Data>/DevToolsActivePort`. Attach to it and reuse the real profile.
   */
  private async attachDefaultBrowser(forNavigate: boolean): Promise<CdpTarget | null> {
    // After a denied/ignored prompt, don't re-prompt on every call.
    for (const dir of this.userBrowserDataDirs()) {
      let wsUrl: string;
      try {
        const [port, wsPath] = fs
          .readFileSync(path.join(dir, 'DevToolsActivePort'), 'utf8')
          .split(/\r?\n/);
        if (!/^\d+$/.test(port ?? '') || !wsPath?.startsWith('/devtools/browser/')) continue;
        wsUrl = `ws://127.0.0.1:${port}${wsPath}`;
      } catch {
        continue; // no debugging session for this browser
      }
      if (Date.now() < (this.retryAfter.get(dir) ?? 0)) continue;
      let targets: { targetId: string; type: string; title: string; url: string }[];
      try {
        targets = (
          await this.browserRpc<{ targetInfos: typeof targets }>(wsUrl, 'Target.getTargets')
        ).targetInfos;
      } catch {
        this.retryAfter.set(dir, Date.now() + 60_000);
        continue;
      }
      const pages = targets.filter(
        (t) => t.type === 'page' && !/^(devtools|chrome-extension):/i.test(t.url),
      );
      let chosen = pages.find(
        (t) => t.targetId === (forNavigate ? this.navigationTargetId : this.lastTargetId),
      );
      if (!chosen && !forNavigate) {
        chosen =
          pages.find((t) => t.url && !/^(about:blank|chrome:\/\/newtab)/i.test(t.url)) ?? pages[0];
      }
      if (!chosen) {
        // A failed create may already have opened a tab. Never replay it in another browser.
        const { targetId } = await this.browserRpc<{ targetId: string }>(
          wsUrl,
          'Target.createTarget',
          { url: 'about:blank' },
        );
        chosen = { targetId, type: 'page', url: 'about:blank', title: '' };
      }
      return {
        id: chosen.targetId,
        title: chosen.title,
        url: chosen.url,
        webSocketDebuggerUrl: wsUrl,
        browserTargetId: chosen.targetId,
      };
    }
    return null;
  }

  private async openInDefaultBrowser(url: string): Promise<BrowserCdpResult> {
    const safe = this.validateNavigationUrl(url);
    const child =
      process.platform === 'win32'
        ? spawn('explorer.exe', [safe], {
            detached: true,
            stdio: 'ignore',
            env: sanitizeChildEnv(),
          })
        : spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [safe], {
            detached: true,
            stdio: 'ignore',
            env: sanitizeChildEnv(),
          });
    await new Promise<void>((resolve, reject) => {
      child.once('error', reject);
      child.once('spawn', resolve);
    });
    child.unref();
    const title =
      'Opened in your default browser. Page control is unavailable: enable remote debugging in your browser (chrome://inspect/#remote-debugging) to let OmniDesk read/click pages.';
    return {
      ok: true,
      controlAvailable: false,
      action: 'navigate',
      url: safe,
      title,
      titleWrapped: wrapUntrustedScreenData(title),
    };
  }

  private async ensureCdpTarget(forNavigate: boolean): Promise<CdpTarget> {
    // 1) The user's own signed-in browser always comes first.
    const mine = await this.attachDefaultBrowser(forNavigate);
    if (mine) return mine;

    const attach = async () => {
      const base = await this.resolveBaseUrl();
      return base ? this.findOrCreatePageTarget(base, forNavigate) : null;
    };
    try {
      const existing = await attach();
      if (existing) return existing;
    } catch {
      // no explicit-port debuggable browser running
    }

    // 3) Isolated signed-out profile is a last resort and strictly opt-in.
    if (process.env.OMNIDESK_ALLOW_ISOLATED_BROWSER !== '1') {
      throw new Error(
        'DEFAULT_BROWSER_CDP_UNAVAILABLE: no controllable session in your own browser. Do NOT retry browser_cdp_control — instead open URLs with desktop_action(action="open_url", url="...", browser="...") and interact with the browser window visually using observe_screen / compile_ui / smart_click / desktop_action (or enable chrome://inspect/#remote-debugging for DOM/CDP access).',
      );
    }

    // Single-flight launch: concurrent/failed calls must not each open another browser window.
    if (!this.launching) {
      this.launching = this.launchOwnedChrome()
        .then(async () => {
          for (let i = 0; i < 40; i++) {
            if (await this.resolveBaseUrl()) return;
            await new Promise((r) => setTimeout(r, 350));
          }
          throw new Error('Timed out waiting for the isolated browser to start.');
        })
        .finally(() => {
          this.launching = null;
        });
    }
    await this.launching;

    const page = await attach();
    if (page) return page;
    throw new Error(
      `Could not reach Chrome CDP (tried ports ${this.ownedPort} and ${this.cdpPort} on 127.0.0.1/localhost/[::1]). Set OMNIDESK_CHROME_PATH or OMNIDESK_CDP_PORT.`,
    );
  }

  private async launchOwnedChrome(): Promise<void> {
    const candidates = this.resolveChromeBinaryCandidates();
    const profileDir = this.getCdpProfileDir();
    let spawned = false;

    for (const chromePath of candidates) {
      try {
        const child = spawn(
          chromePath,
          [
            `--remote-debugging-port=${this.ownedPort}`,
            '--remote-debugging-address=127.0.0.1',
            `--user-data-dir=${profileDir}`,
            '--no-first-run',
            '--no-default-browser-check',
            'about:blank',
          ],
          {
            detached: true,
            stdio: 'ignore',
            env: sanitizeChildEnv(),
          },
        );
        await new Promise<void>((resolve, reject) => {
          child.once('error', reject);
          child.once('spawn', resolve);
        });
        child.unref();
        spawned = true;
        break;
      } catch {
        // Try next candidate browser binary
      }
    }

    if (!spawned) {
      throw new Error('No Chrome/Edge/Brave binary found. Set OMNIDESK_CHROME_PATH.');
    }
  }

  private async runCdpOverWs(
    wsUrl: string,
    currentUrl: string,
    currentTitle: string,
    args: BrowserCdpArgs,
    browserTargetId?: string,
  ): Promise<BrowserCdpResult> {
    if (browserTargetId) {
      // User's own browser: reuse the single approved connection, attach a flattened session.
      const conn = await this.getShared(wsUrl);
      const { sessionId } = (await conn.send('Target.attachToTarget', {
        targetId: browserTargetId,
        flatten: true,
      })) as { sessionId: string };
      const transport: CdpTransport = {
        send: (m, p) => conn.send(m, p, sessionId),
        onEvent: (cb) => conn.onEvent((msg) => msg.sessionId === sessionId && cb(msg)),
      };
      try {
        return await this.runCdpAction(transport, currentUrl, currentTitle, args);
      } finally {
        conn.send('Target.detachFromTarget', { sessionId }).catch(() => {});
      }
    }

    // Explicit-port tab socket (user started a browser with --remote-debugging-port)
    const conn = new SharedBrowserConnection(wsUrl, 15_000);
    try {
      await conn.ready;
      const transport: CdpTransport = {
        send: (m, p) => conn.send(m, p),
        onEvent: (cb) => conn.onEvent(cb),
      };
      return await this.runCdpAction(transport, currentUrl, currentTitle, args);
    } finally {
      conn.dispose();
    }
  }

  private async runCdpAction(
    t: CdpTransport,
    currentUrl: string,
    currentTitle: string,
    args: BrowserCdpArgs,
  ): Promise<BrowserCdpResult> {
    const consoleLogs: Array<{ level: string; text: string; timestamp: string }> = [];
    const networkRequests: Array<{ method: string; url: string; status: number }> = [];
    const off = t.onEvent((msg) => {
      if (msg.method === 'Runtime.consoleAPICalled') {
        const text = (msg.params?.args ?? [])
          .map((a: any) => a.value ?? a.description ?? '')
          .join(' ');
        consoleLogs.push({
          level: msg.params?.type ?? 'log',
          text,
          timestamp: new Date().toISOString(),
        });
      } else if (msg.method === 'Network.responseReceived') {
        networkRequests.push({
          method: 'GET',
          url: msg.params?.response?.url ?? '',
          status: msg.params?.response?.status ?? 0,
        });
      }
    });

    try {
      await t.send('Page.enable');
      await t.send('Runtime.enable');
      if (args.capture_network || args.action === 'get_network') await t.send('Network.enable');

      let domSnippet: string | undefined;
      let evalResult: unknown;
      let screenshotDataUrl: string | undefined;
      let finalUrl = currentUrl;
      let finalTitle = currentTitle;

      args.signal?.throwIfAborted();
      if (args.action === 'navigate' && args.url) {
        // Wait for the real load event (capped) instead of a fixed sleep, and surface
        // failures (DNS, refused, cert) instead of reporting an error page as success.
        let finish!: () => void;
        const loaded = new Promise<void>((resolve) => {
          finish = resolve;
        });
        const stop = t.onEvent((m) => {
          if (m.method === 'Page.loadEventFired') finish();
        });
        const timer = setTimeout(finish, 10_000);
        args.signal?.addEventListener('abort', finish, { once: true });
        try {
          const nav = await t.send('Page.navigate', { url: args.url });
          if (nav?.errorText) throw new Error(`Navigation failed: ${nav.errorText} (${args.url})`);
          // Same-document navigation has no loader or load event.
          if (nav?.loaderId) await loaded;
        } finally {
          clearTimeout(timer);
          args.signal?.removeEventListener('abort', finish);
          stop();
        }
        finalUrl = args.url;
      } else if (args.action === 'click' || args.action === 'fill') {
        // Dispatch the action at most once. A failed result requires a fresh observation.
        const selector = JSON.stringify(args.selector);
        const operation =
          args.action === 'click'
            ? "el.click(); return 'clicked';"
            : `
            const value = ${JSON.stringify(args.text ?? '')};
            if (el.readOnly) return 'read_only';
            if (el.isContentEditable) el.textContent = value;
            else {
              const proto = [HTMLInputElement, HTMLTextAreaElement, HTMLSelectElement]
                .find(ctor => el instanceof ctor)?.prototype;
              if (!proto || el.type === 'file') return 'unsupported_field';
              Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
            }
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
            const current = document.querySelector(${selector});
            return current && (current.isContentEditable ? current.textContent : current.value) === value
              ? 'filled' : 'value_not_retained';`;
        const expression = `(() => {
          const el = document.querySelector(${selector});
          if (!el) return 'not_found';
          if (el.matches(':disabled') || el.closest('[inert], [aria-disabled="true"]')) return 'disabled';
          ${operation}
        })()`;
        // Only retry when the script explicitly returned before the mutation.
        // A lost reply, exception or rejected value is never safe to replay.
        let r;
        for (const delay of [0, 100, 250, 450]) {
          if (delay) await wait(delay, undefined, { signal: args.signal });
          args.signal?.throwIfAborted();
          r = await t.send('Runtime.evaluate', { expression, returnByValue: true });
          evalResult = r?.result?.value;
          if (r?.exceptionDetails || (evalResult !== 'not_found' && evalResult !== 'disabled'))
            break;
        }
        if (
          r?.exceptionDetails ||
          evalResult !== (args.action === 'click' ? 'clicked' : 'filled')
        ) {
          throw new Error(
            `Browser ${args.action} failed: ${r?.exceptionDetails?.text ?? evalResult ?? 'no result'} (${args.selector}). Inspect the page before continuing.`,
          );
        }
      } else if (args.action === 'evaluate' && args.script) {
        const r = await t.send('Runtime.evaluate', {
          expression: args.script,
          returnByValue: true,
          awaitPromise: true,
        });
        if (r?.exceptionDetails)
          throw new Error(`Browser evaluation failed: ${r.exceptionDetails.text}`);
        evalResult = r?.result?.value;
      } else if (args.action === 'screenshot') {
        const cap = await t.send('Page.captureScreenshot', { format: 'jpeg', quality: 72 });
        if (!cap?.data) throw new Error('Browser returned an empty screenshot.');
        screenshotDataUrl = `data:image/jpeg;base64,${cap.data}`;
      }

      args.signal?.throwIfAborted();
      const metaRes = await t.send('Runtime.evaluate', {
        expression: `({ title: document.title, url: location.href, text: (document.body?.innerText || '').slice(0, 1400) })`,
        returnByValue: true,
      });
      if (metaRes?.result?.value) {
        finalTitle = metaRes.result.value.title || (args.action === 'navigate' ? '' : finalTitle);
        finalUrl = metaRes.result.value.url || finalUrl;
        domSnippet = metaRes.result.value.text;
      }

      return {
        ok: true,
        action: args.action,
        url: finalUrl,
        title: finalTitle,
        domSnippet,
        evalResult,
        consoleLogs:
          args.capture_console || args.action === 'get_console' ? consoleLogs : undefined,
        networkRequests:
          args.capture_network || args.action === 'get_network' ? networkRequests : undefined,
        screenshotDataUrl,
      };
    } finally {
      off();
    }
  }
}

interface CdpTransport {
  send(method: string, params?: Record<string, unknown>): Promise<any>;
  onEvent(cb: (msg: any) => void): () => void;
}

/** A single CDP websocket with request/response correlation and event fan-out. */
class SharedBrowserConnection {
  private readonly ws: WebSocket;
  private nextId = 1;
  private readonly pending = new Map<
    number,
    { resolve: (v: any) => void; reject: (e: Error) => void }
  >();
  private readonly listeners = new Set<(msg: any) => void>();
  readonly ready: Promise<void>;
  closed = false;

  constructor(
    readonly wsUrl: string,
    handshakeTimeout = 45_000,
  ) {
    this.ws = new WebSocket(wsUrl, { handshakeTimeout });
    this.ready = new Promise<void>((resolve, reject) => {
      this.ws.once('open', () => resolve());
      this.ws.once('error', (err) => reject(err));
    });
    this.ready.catch(() => {});
    this.ws.on('close', () => {
      this.closed = true;
      for (const p of this.pending.values()) p.reject(new Error('CDP connection closed'));
      this.pending.clear();
    });
    this.ws.on('error', () => {});
    this.ws.on('message', (raw) => {
      let msg: any;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (typeof msg.id === 'number' && this.pending.has(msg.id)) {
        const h = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        if (msg.error) h.reject(new Error(msg.error.message || 'CDP error'));
        else h.resolve(msg.result);
        return;
      }
      for (const l of [...this.listeners]) l(msg);
    });
  }

  send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<any> {
    if (this.closed || this.ws.readyState !== WebSocket.OPEN)
      return Promise.reject(new Error('CDP connection closed'));
    const id = this.nextId++;
    return new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP command timed out: ${method}`));
      }, 20_000);
      this.pending.set(id, {
        resolve(value) {
          clearTimeout(timer);
          resolve(value);
        },
        reject(error) {
          clearTimeout(timer);
          reject(error);
        },
      });
      this.ws.send(
        JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }),
      );
    });
  }

  onEvent(cb: (msg: any) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  dispose(): void {
    this.closed = true;
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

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
}

export interface BrowserCdpResult {
  ok: boolean;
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

export class BrowserCdpDriver {
  private readonly cdpPort: number;

  constructor(cdpPort = 9222) {
    this.cdpPort = cdpPort;
  }

  validateNavigationUrl(rawUrl: string): string {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`Blocked non-HTTP(S) browser URL protocol: ${parsed.protocol}`);
    }
    return parsed.toString();
  }

  async execute(args: BrowserCdpArgs): Promise<BrowserCdpResult> {
    const normalizedAction = normalizeCdpAction(args.action);
    const normalizedArgs: BrowserCdpArgs = { ...args, action: normalizedAction };

    if (normalizedAction === 'screenshot' && isVisionDisabled(Boolean(args.no_vision))) {
      throw new Error(
        'VISION_DISABLED: Browser screenshot capture is disabled by NO_VISION setting or OMNIDESK_DISABLE_VISION=1.',
      );
    }

    if (normalizedArgs.url) {
      this.validateNavigationUrl(normalizedArgs.url);
    }

    if (normalizedAction === 'list_tabs') {
      const target = await this.ensureCdpTarget();
      const listRes = await fetch(`http://127.0.0.1:${this.cdpPort}/json/list`);
      const rawTabs = listRes.ok
        ? ((await listRes.json()) as Array<{ id: string; type: string; title: string; url: string }>)
        : [];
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

    let target = await this.ensureCdpTarget();
    if (!target.webSocketDebuggerUrl) {
      throw new Error('Chrome CDP target did not expose webSocketDebuggerUrl.');
    }

    let result: BrowserCdpResult;
    try {
      result = await this.runCdpOverWs(
        target.webSocketDebuggerUrl,
        target.url,
        target.title,
        normalizedArgs,
      );
    } catch {
      // Auto-reconnect once if the active browser tab closed or disconnected mid-task
      target = await this.ensureCdpTarget();
      if (!target.webSocketDebuggerUrl) {
        throw new Error('Chrome CDP target did not expose webSocketDebuggerUrl after reconnect.');
      }
      result = await this.runCdpOverWs(
        target.webSocketDebuggerUrl,
        target.url,
        target.title,
        normalizedArgs,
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
        path.join(process.env.LOCALAPPDATA || '', 'BraveSoftware\\Brave-Browser\\Application\\brave.exe'),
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

  private async findOrCreatePageTarget(): Promise<{
    id: string;
    title: string;
    url: string;
    webSocketDebuggerUrl?: string;
  } | null> {
    const listUrl = `http://127.0.0.1:${this.cdpPort}/json/list`;
    const res = await fetch(listUrl);
    if (!res.ok) return null;
    const targets = (await res.json()) as Array<{
      id: string;
      type: string;
      title: string;
      url: string;
      webSocketDebuggerUrl?: string;
    }>;
    const existingPage = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    if (existingPage) return existingPage;

    // CDP endpoint is alive, but all page tabs were closed — auto-open a fresh tab
    for (const method of ['PUT', 'GET'] as const) {
      try {
        const newRes = await fetch(`http://127.0.0.1:${this.cdpPort}/json/new?about:blank`, {
          method,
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

  private async ensureCdpTarget(): Promise<{
    id: string;
    title: string;
    url: string;
    webSocketDebuggerUrl?: string;
  }> {
    try {
      const existing = await this.findOrCreatePageTarget();
      if (existing) return existing;
    } catch {
      // CDP port not listening yet — spawn Chrome/Edge with isolated profile below
    }

    const candidates = this.resolveChromeBinaryCandidates();
    const profileDir = this.getCdpProfileDir();
    let spawned = false;

    for (const chromePath of candidates) {
      try {
        const child = spawn(
          chromePath,
          [
            `--remote-debugging-port=${this.cdpPort}`,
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
        child.on('error', () => {
          // Handled cleanly when polling finishes
        });
        child.unref();
        spawned = true;
        break;
      } catch {
        // Try next candidate browser binary
      }
    }

    if (spawned) {
      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 350));
        try {
          const page = await this.findOrCreatePageTarget();
          if (page) return page;
        } catch {
          // Keep polling while browser boots
        }
      }
    }

    throw new Error(
      `Could not reach Chrome CDP on http://127.0.0.1:${this.cdpPort}. Start Chrome with --remote-debugging-port=${this.cdpPort} or set OMNIDESK_CHROME_PATH.`,
    );
  }

  private async runCdpOverWs(
    wsUrl: string,
    currentUrl: string,
    currentTitle: string,
    args: BrowserCdpArgs,
  ): Promise<BrowserCdpResult> {
    return new Promise<BrowserCdpResult>((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      let msgId = 1;
      const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
      const consoleLogs: Array<{ level: string; text: string; timestamp: string }> = [];
      const networkRequests: Array<{ method: string; url: string; status: number }> = [];

      const sendCdp = (method: string, params: Record<string, unknown> = {}) => {
        const id = msgId++;
        return new Promise<any>((res, rej) => {
          pending.set(id, { resolve: res, reject: rej });
          ws.send(JSON.stringify({ id, method, params }));
        });
      };

      const timeout = setTimeout(() => {
        ws.close();
        reject(new Error('CDP command timed out after 15s'));
      }, 15_000);

      ws.on('error', (err) => {
        clearTimeout(timeout);
        reject(err);
      });

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString());
          if (msg.id && pending.has(msg.id)) {
            const h = pending.get(msg.id)!;
            pending.delete(msg.id);
            if (msg.error) h.reject(new Error(msg.error.message || 'CDP error'));
            else h.resolve(msg.result);
          } else if (msg.method === 'Runtime.consoleAPICalled') {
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
        } catch {
          // Ignore malformed CDP packets
        }
      });

      ws.on('open', async () => {
        try {
          await sendCdp('Page.enable');
          await sendCdp('Runtime.enable');
          if (args.capture_network) await sendCdp('Network.enable');

          let domSnippet: string | undefined;
          let evalResult: unknown;
          let screenshotDataUrl: string | undefined;
          let finalUrl = currentUrl;
          let finalTitle = currentTitle;

          if (args.action === 'navigate' && args.url) {
            await sendCdp('Page.navigate', { url: args.url });
            await new Promise((r) => setTimeout(r, 900));
            finalUrl = args.url;
          } else if (args.action === 'click' && args.selector) {
            const expr = `(() => { const el = document.querySelector(${JSON.stringify(args.selector)}); if (!el) return 'not_found'; el.click(); return 'clicked'; })()`;
            const r = await sendCdp('Runtime.evaluate', { expression: expr, returnByValue: true });
            evalResult = r?.result?.value;
          } else if (args.action === 'fill' && args.selector) {
            const expr = `(() => { const el = document.querySelector(${JSON.stringify(args.selector)}); if (!el) return 'not_found'; el.value = ${JSON.stringify(args.text ?? '')}; el.dispatchEvent(new Event('input', { bubbles: true })); return 'filled'; })()`;
            const r = await sendCdp('Runtime.evaluate', { expression: expr, returnByValue: true });
            evalResult = r?.result?.value;
          } else if (args.action === 'evaluate' && args.script) {
            const r = await sendCdp('Runtime.evaluate', {
              expression: args.script,
              returnByValue: true,
              awaitPromise: true,
            });
            evalResult = r?.result?.value;
          } else if (args.action === 'screenshot') {
            const cap = await sendCdp('Page.captureScreenshot', { format: 'jpeg', quality: 72 });
            if (cap?.data) {
              screenshotDataUrl = `data:image/jpeg;base64,${cap.data}`;
            }
          }

          const metaRes = await sendCdp('Runtime.evaluate', {
            expression: `({ title: document.title, url: location.href, text: (document.body?.innerText || '').slice(0, 1400) })`,
            returnByValue: true,
          });
          if (metaRes?.result?.value) {
            finalTitle = metaRes.result.value.title || finalTitle;
            finalUrl = metaRes.result.value.url || finalUrl;
            domSnippet = metaRes.result.value.text;
          }

          clearTimeout(timeout);
          ws.close();
          resolve({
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
          });
        } catch (err) {
          clearTimeout(timeout);
          ws.close();
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      });
    });
  }
}

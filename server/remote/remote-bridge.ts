import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import type { OmniDeskRuntime } from '../core/runtime.ts';
import type { RemotePairingManager } from './remote-pairing.ts';
import { createRemoteControlRouter } from './remote-router.ts';
import { RemoteLiveStreamHub } from './live-stream-hub.ts';
import { RemoteLiveVoiceHub } from './remote-live-voice.ts';

/**
 * Isolated opt-in LAN HTTP server for Phone Remote Control.
 *
 * When enabled in desktop/production mode, binds `0.0.0.0:<bridgePort>` (default 3841)
 * and serves ONLY:
 *   1. `/api/remote/*` (strictly authenticated via pairing code / Bearer session token)
 *   2. `/api/remote/ws` (ticket-authenticated live binary desktop stream & instant input)
 *   3. `/api/remote/live` (ticket-authenticated Gemini Live voice for the paired phone)
 *   4. Static SPA frontend assets and `/remote` route for mobile browsers
 *
 * The primary OmniDesk MCP server (`127.0.0.1:3840`) — including `/mcp`,
 * `/api/providers`, `/api/settings`, and `/api/remote-admin/*` — stays strictly
 * loopback-only and is never exposed to the LAN.
 */
export class RemoteBridgeServer {
  private readonly runtime: OmniDeskRuntime;
  private readonly pairing: RemotePairingManager;
  private readonly distDir: string;
  private readonly getDevOrigin?: () => string | null;
  private server: http.Server | null = null;
  private liveStreamHub: RemoteLiveStreamHub | null = null;
  private liveVoiceHub: RemoteLiveVoiceHub | null = null;
  private startPromise: Promise<void> | null = null;

  constructor(options: {
    runtime: OmniDeskRuntime;
    pairing: RemotePairingManager;
    distDir?: string;
    getDevOrigin?: () => string | null;
  }) {
    this.runtime = options.runtime;
    this.pairing = options.pairing;
    this.distDir = options.distDir ?? path.resolve(process.cwd(), 'dist');
    this.getDevOrigin = options.getDevOrigin;
  }

  isRunning(): boolean {
    return Boolean(this.server && this.server.listening);
  }

  async start(): Promise<void> {
    if (this.isRunning()) {
      this.pairing.setBridgeStatus(true, null);
      return;
    }
    if (this.startPromise) return this.startPromise;

    this.startPromise = this.startInternal().finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  private async startInternal(): Promise<void> {
    const app = express();
    app.disable('x-powered-by');
    app.set('trust proxy', 'loopback');
    app.use(express.json({ limit: '512kb' }));

    // Mount ONLY the strictly authenticated remote API router
    app.use('/api/remote', createRemoteControlRouter(this.runtime, this.pairing));

    // Explicitly block MCP, admin APIs, desktop voice WS, and capsule overlay from ever being exposed or proxied on the LAN bridge
    app.use((req, res, next) => {
      const pathname = req.path || '/';
      if (
        pathname === '/mcp' ||
        pathname.startsWith('/mcp/') ||
        (pathname === '/api' || pathname.startsWith('/api/')) ||
        pathname === '/ws' ||
        pathname.startsWith('/ws/') ||
        pathname === '/capsule-overlay'
      ) {
        res.status(404).json({ ok: false, error: 'Not found on Phone Remote bridge.' });
        return;
      }
      next();
    });

    const devOrigin = this.getDevOrigin?.()?.trim() || null;

    const setNoStoreHeaders = (res: express.Response) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    };

    // Serve static frontend bundle (JS/CSS/icons/PWA manifest/service worker) when built dist exists
    if (!devOrigin && fs.existsSync(this.distDir)) {
      app.use(
        express.static(this.distDir, {
          index: false,
          setHeaders: (res, filePath) => {
            const norm = filePath.replace(/\\/g, '/');
            if (norm.endsWith('.webmanifest')) {
              res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
            }
            if (norm.endsWith('/sw.js')) {
              res.setHeader('Service-Worker-Allowed', '/');
            }
            if (
              norm.endsWith('/index.html') ||
              norm.endsWith('/sw.js') ||
              norm.endsWith('/registerSW.js') ||
              norm.endsWith('.webmanifest')
            ) {
              setNoStoreHeaders(res);
            } else if (norm.includes('/assets/')) {
              res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            }
          },
        }),
      );
    }

    // Redirect root of the LAN bridge directly to `/remote` (preserving ?pair=... query params)
    app.get('/', (req, res) => {
      const qIdx = req.originalUrl.indexOf('?');
      const qs = qIdx >= 0 ? req.originalUrl.slice(qIdx) : '';
      res.redirect(`/remote${qs}`);
    });

    if (devOrigin) {
      app.use((req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          next();
          return;
        }
        let target: URL;
        try {
          target = new URL(req.originalUrl, devOrigin);
        } catch {
          next();
          return;
        }
        const proxyReq = http.request(
          {
            hostname: target.hostname,
            port: target.port,
            path: `${target.pathname}${target.search}`,
            method: req.method,
            headers: {
              ...(req.headers.accept ? { accept: req.headers.accept } : {}),
              ...(req.headers['accept-encoding'] ? { 'accept-encoding': req.headers['accept-encoding'] } : {}),
              ...(req.headers['if-none-match'] ? { 'if-none-match': req.headers['if-none-match'] } : {}),
              ...(req.headers['if-modified-since'] ? { 'if-modified-since': req.headers['if-modified-since'] } : {}),
              ...(req.headers['user-agent'] ? { 'user-agent': req.headers['user-agent'] } : {}),
              host: target.host,
            },
          },
          (proxyRes) => {
            if (proxyRes.statusCode) {
              res.status(proxyRes.statusCode);
            }
            for (const [key, value] of Object.entries(proxyRes.headers)) {
              if (value === undefined) continue;
              const lower = key.toLowerCase();
              if (lower === 'connection' || lower === 'keep-alive' || lower === 'transfer-encoding') {
                continue;
              }
              res.setHeader(key, value);
            }
            proxyRes.pipe(res);
          },
        );
        proxyReq.on('error', () => {
          const indexPath = path.join(this.distDir, 'index.html');
          if (!res.headersSent && /^\/remote(?:\/.*)?$/.test(req.path) && fs.existsSync(indexPath)) {
            res.sendFile(indexPath);
            return;
          }
          if (!res.headersSent) {
            res.status(502).type('text/plain').send('OmniDesk dev UI is currently unavailable.');
          }
        });
        proxyReq.end();
      });
    } else {
      app.get(/^\/remote(?:\/.*)?$/, (_req, res) => {
        const indexPath = path.join(this.distDir, 'index.html');
        if (fs.existsSync(indexPath)) {
          setNoStoreHeaders(res);
          res.sendFile(indexPath);
        } else {
          res
            .status(503)
            .type('text/plain')
            .send('OmniDesk Phone Remote UI is only served on the LAN bridge in production builds.');
        }
      });
    }

    // Block all other routes (explicitly never expose /mcp or /api/* admin endpoints)
    app.use((_req, res) => {
      res.status(404).json({ ok: false, error: 'Not found on Phone Remote bridge.' });
    });

    const port = this.pairing.getBridgePort();
    const server = http.createServer(app);
    const liveStreamHub = new RemoteLiveStreamHub({
      runtime: this.runtime,
      pairing: this.pairing,
    });
    const liveVoiceHub = new RemoteLiveVoiceHub({
      runtime: this.runtime,
      pairing: this.pairing,
    });

    server.on('upgrade', (request, socket, head) => {
      const handled =
        liveStreamHub.handleUpgrade(request, socket, head) ||
        liveVoiceHub.handleUpgrade(request, socket, head);
      if (!handled) {
        socket.destroy();
      }
    });

    await new Promise<void>((resolve, reject) => {
      const onError = (err: NodeJS.ErrnoException) => {
        server.off('listening', onListening);
        void liveStreamHub.close().catch(() => {});
        void liveVoiceHub.close().catch(() => {});
        this.pairing.setBridgeStatus(
          false,
          err.code === 'EADDRINUSE'
            ? `Port ${port} is already in use.`
            : err.message || 'Unable to bind LAN bridge.',
        );
        reject(err);
      };
      const onListening = () => {
        server.off('error', onError);
        const addr = server.address();
        if (addr && typeof addr === 'object' && addr.port > 0) {
          this.pairing.setBridgePort(addr.port);
        }
        this.server = server;
        this.liveStreamHub = liveStreamHub;
        this.liveVoiceHub = liveVoiceHub;
        this.pairing.setBridgeStatus(true, null);
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, '0.0.0.0');
    });
  }

  async stop(): Promise<void> {
    const hub = this.liveStreamHub;
    const liveVoiceHub = this.liveVoiceHub;
    this.liveStreamHub = null;
    this.liveVoiceHub = null;
    if (hub) {
      await hub.close().catch(() => {});
    }
    if (liveVoiceHub) {
      await liveVoiceHub.close().catch(() => {});
    }
    const srv = this.server;
    this.server = null;
    this.pairing.setBridgeStatus(false, null);
    if (!srv) return;
    await new Promise<void>((resolve) => {
      srv.close(() => resolve());
    });
  }
}

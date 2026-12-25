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
  private server: http.Server | null = null;
  private liveStreamHub: RemoteLiveStreamHub | null = null;
  private liveVoiceHub: RemoteLiveVoiceHub | null = null;
  private startPromise: Promise<void> | null = null;

  constructor(options: {
    runtime: OmniDeskRuntime;
    pairing: RemotePairingManager;
    distDir?: string;
  }) {
    this.runtime = options.runtime;
    this.pairing = options.pairing;
    this.distDir = options.distDir ?? path.resolve(process.cwd(), 'dist');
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

    // Serve static frontend bundle (JS/CSS/icons/PWA manifest/service worker) when built dist exists
    if (fs.existsSync(this.distDir)) {
      app.use(
        express.static(this.distDir, {
          index: false,
          setHeaders: (res, filePath) => {
            if (filePath.endsWith('.webmanifest')) {
              res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
            }
            if (filePath.endsWith('sw.js')) {
              res.setHeader('Service-Worker-Allowed', '/');
              res.setHeader('Cache-Control', 'no-cache');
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

    app.get(/^\/remote(?:\/.*)?$/, (_req, res) => {
      const indexPath = path.join(this.distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res
          .status(503)
          .type('text/plain')
          .send('OmniDesk Phone Remote UI is only served on the LAN bridge in production builds.');
      }
    });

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

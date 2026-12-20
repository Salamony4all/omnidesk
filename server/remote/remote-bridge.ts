import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import type { OmniDeskRuntime } from '../core/runtime.ts';
import type { RemotePairingManager } from './remote-pairing.ts';
import { createRemoteControlRouter } from './remote-router.ts';

/**
 * Isolated opt-in LAN HTTP server for Phone Remote Control.
 *
 * When enabled in desktop/production mode, binds `0.0.0.0:<bridgePort>` (default 3841)
 * and serves ONLY:
 *   1. `/api/remote/*` (strictly authenticated via pairing code / Bearer session token)
 *   2. Static SPA frontend assets and `/remote` route for mobile browsers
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

    // Serve static frontend bundle (JS/CSS/icons) when built dist exists
    if (fs.existsSync(this.distDir)) {
      app.use(express.static(this.distDir, { index: false }));
    }

    // Redirect root of the LAN bridge directly to `/remote` so phones always land on the mobile console
    app.get('/', (_req, res) => {
      res.redirect('/remote');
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

    await new Promise<void>((resolve, reject) => {
      const onError = (err: NodeJS.ErrnoException) => {
        server.off('listening', onListening);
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
        this.server = server;
        this.pairing.setBridgeStatus(true, null);
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, '0.0.0.0');
    });
  }

  async stop(): Promise<void> {
    const srv = this.server;
    this.server = null;
    this.pairing.setBridgeStatus(false, null);
    if (!srv) return;
    await new Promise<void>((resolve) => {
      srv.close(() => resolve());
    });
  }
}

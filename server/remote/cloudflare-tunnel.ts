import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CloudflareTunnelStatus } from '../../shared/types.ts';

export interface CloudflaredReleaseAsset {
  localBinaryName: string;
  downloadUrl: string;
  binaryFormat: 'pe' | 'elf';
}

const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);

const TRYCLOUDFLARE_URL_RE = /https:\/\/[a-z0-9-]{4,80}\.trycloudflare\.com\b/i;

/**
 * Resolves the official GitHub Releases asset for `cloudflared` on Windows/Linux.
 * GitHub Releases is reachable even on networks where VPN websites are DNS-blocked.
 */
export function resolveCloudflaredReleaseAsset(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): CloudflaredReleaseAsset | null {
  if (platform === 'win32') {
    const asset =
      arch === 'ia32' ? 'cloudflared-windows-386.exe' : 'cloudflared-windows-amd64.exe';
    return {
      localBinaryName: 'cloudflared.exe',
      downloadUrl: `https://github.com/cloudflare/cloudflared/releases/latest/download/${asset}`,
      binaryFormat: 'pe',
    };
  }
  if (platform === 'linux') {
    const asset =
      arch === 'arm64'
        ? 'cloudflared-linux-arm64'
        : arch === 'arm'
          ? 'cloudflared-linux-arm'
          : 'cloudflared-linux-amd64';
    return {
      localBinaryName: 'cloudflared',
      downloadUrl: `https://github.com/cloudflare/cloudflared/releases/latest/download/${asset}`,
      binaryFormat: 'elf',
    };
  }
  return null;
}

/**
 * Strictly allowlists official HTTPS GitHub Releases hosts for `cloudflared` downloads.
 */
export function isAllowedCloudflaredDownloadUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    return ALLOWED_DOWNLOAD_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Validates downloaded `cloudflared` binary magic bytes and size bounds before execution.
 */
export function isValidCloudflaredBinaryBuffer(
  buf: Uint8Array,
  format: 'pe' | 'elf',
): boolean {
  if (buf.byteLength < 2_000_000 || buf.byteLength > 150_000_000) return false;
  if (format === 'pe') {
    return buf[0] === 0x4d && buf[1] === 0x5a; // 'MZ'
  }
  return buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46; // '\x7fELF'
}

/**
 * Extracts a validated `https://*.trycloudflare.com` quick tunnel origin from `cloudflared` output.
 */
export function extractTryCloudflareUrl(logChunk: string): string | null {
  const match = String(logChunk || '').match(TRYCLOUDFLARE_URL_RE);
  if (!match?.[0]) return null;
  try {
    const parsed = new URL(match[0]);
    if (parsed.protocol !== 'https:' || !parsed.hostname.endsWith('.trycloudflare.com')) {
      return null;
    }
    return `https://${parsed.hostname.toLowerCase()}`;
  } catch {
    return null;
  }
}

export interface CloudflareTunnelManagerOptions {
  dataDir?: string;
}

/**
 * Manages an opt-in, zero-account Cloudflare Quick Tunnel (`cloudflared`) targeting
 * ONLY OmniDesk's isolated local Phone Remote bridge (`127.0.0.1:<bridgePort>`).
 *
 * Security & network resilience:
 * - Forces `--protocol http2` (standard HTTPS TCP 443) so it works reliably even on
 *   networks/ISPs that block VPN domains or throttle UDP/QUIC.
 * - Never exposes `/mcp`, provider API keys, or desktop admin endpoints.
 * - Always terminates cleanly when Phone Remote is disabled or OmniDesk exits.
 */
export class CloudflareTunnelManager extends EventEmitter {
  private readonly binDir: string;
  private child: ChildProcess | null = null;
  private startPromise: Promise<CloudflareTunnelStatus> | null = null;
  private downloadAbortController: AbortController | null = null;
  private generation = 0;
  private status: CloudflareTunnelStatus;

  constructor(options: CloudflareTunnelManagerOptions = {}) {
    super();
    const baseDir = options.dataDir
      ? path.resolve(options.dataDir)
      : path.join(os.homedir(), '.omnidesk-mcp');
    this.binDir = path.resolve(baseDir, 'bin');
    this.status = {
      status: 'idle',
      binaryInstalled: Boolean(this.findExistingBinary()),
      publicUrl: null,
      downloadProgressPercent: 0,
      error: null,
      startedAt: null,
      updatedAt: new Date().toISOString(),
    };
  }

  getStatus(): CloudflareTunnelStatus {
    return {
      ...this.status,
      binaryInstalled: this.status.binaryInstalled || Boolean(this.findExistingBinary()),
    };
  }

  isRunning(): boolean {
    return Boolean(this.child && !this.child.killed && this.status.status === 'connected');
  }

  private updateStatus(patch: Partial<CloudflareTunnelStatus>): void {
    this.status = {
      ...this.status,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.emit('changed', this.getStatus());
  }

  private getManagedBinaryPath(): string | null {
    const asset = resolveCloudflaredReleaseAsset();
    if (!asset) return null;
    const resolved = path.resolve(this.binDir, asset.localBinaryName);
    if (!resolved.startsWith(this.binDir + path.sep)) {
      return null;
    }
    return resolved;
  }

  private findExistingBinary(): string | null {
    const managed = this.getManagedBinaryPath();
    if (managed && fs.existsSync(managed)) {
      return managed;
    }
    if (process.platform === 'win32') {
      const pf = process.env.ProgramFiles || 'C:\\Program Files';
      const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
      const candidates = [
        path.join(pf, 'cloudflared', 'cloudflared.exe'),
        path.join(pf86, 'cloudflared', 'cloudflared.exe'),
      ];
      for (const candidate of candidates) {
        if (fs.existsSync(candidate)) return candidate;
      }
    } else {
      for (const candidate of ['/usr/bin/cloudflared', '/usr/local/bin/cloudflared', '/opt/homebrew/bin/cloudflared']) {
        if (fs.existsSync(candidate)) return candidate;
      }
    }
    return null;
  }

  private async ensureBinary(myGeneration: number): Promise<string> {
    const existing = this.findExistingBinary();
    if (existing) {
      this.updateStatus({ binaryInstalled: true });
      return existing;
    }

    const asset = resolveCloudflaredReleaseAsset();
    const destPath = this.getManagedBinaryPath();
    if (!asset || !destPath) {
      throw new Error(
        'Automatic cloudflared download is supported on Windows and Linux. Install cloudflared manually on this platform.',
      );
    }

    this.updateStatus({
      status: 'downloading',
      downloadProgressPercent: 0,
      error: null,
    });

    await fs.promises.mkdir(this.binDir, { recursive: true });

    const abortController = new AbortController();
    this.downloadAbortController = abortController;
    const timeoutId = setTimeout(() => abortController.abort(), 90_000);

    try {
      let currentUrl = asset.downloadUrl;
      let response: Response | null = null;
      for (let hop = 0; hop < 6; hop += 1) {
        if (this.generation !== myGeneration) {
          throw new Error('Tunnel start cancelled.');
        }
        if (!isAllowedCloudflaredDownloadUrl(currentUrl)) {
          throw new Error('Blocked unexpected cloudflared download redirect host.');
        }
        const res = await fetch(currentUrl, {
          redirect: 'manual',
          signal: abortController.signal,
          headers: {
            'User-Agent': 'OmniDesk-MCP/1.4.14',
          },
        });
        if (res.status >= 300 && res.status < 400) {
          const location = res.headers.get('location');
          if (!location) {
            throw new Error(`cloudflared redirect missing Location header (${res.status}).`);
          }
          currentUrl = new URL(location, currentUrl).toString();
          continue;
        }
        response = res;
        break;
      }

      if (!response || !response.ok || !response.body) {
        throw new Error(`Failed to download cloudflared from GitHub (HTTP ${response?.status ?? 'error'}).`);
      }

      const totalBytes = Number(response.headers.get('content-length') || 0);
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let received = 0;
      let lastReportedPct = 0;

      while (true) {
        if (this.generation !== myGeneration) {
          await reader.cancel().catch(() => {});
          throw new Error('Tunnel start cancelled.');
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        chunks.push(value);
        received += value.byteLength;
        if (received > 150_000_000) {
          await reader.cancel().catch(() => {});
          throw new Error('cloudflared download exceeded maximum expected size.');
        }
        if (totalBytes > 0) {
          const pct = Math.min(99, Math.round((received / totalBytes) * 100));
          if (pct >= lastReportedPct + 5) {
            lastReportedPct = pct;
            this.updateStatus({ downloadProgressPercent: pct });
          }
        }
      }

      const combined = new Uint8Array(received);
      let offset = 0;
      for (const chunk of chunks) {
        combined.set(chunk, offset);
        offset += chunk.byteLength;
      }

      if (!isValidCloudflaredBinaryBuffer(combined, asset.binaryFormat)) {
        throw new Error('Downloaded cloudflared binary failed executable verification.');
      }

      const tmpPath = `${destPath}.${process.pid}.part`;
      await fs.promises.writeFile(tmpPath, combined);
      if (process.platform !== 'win32') {
        await fs.promises.chmod(tmpPath, 0o755);
      }
      await fs.promises.rename(tmpPath, destPath);

      this.updateStatus({
        binaryInstalled: true,
        downloadProgressPercent: 100,
      });
      return destPath;
    } finally {
      clearTimeout(timeoutId);
      if (this.downloadAbortController === abortController) {
        this.downloadAbortController = null;
      }
    }
  }

  async start(targetPort: number): Promise<CloudflareTunnelStatus> {
    if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
      throw new Error('Invalid local bridge port for Cloudflare Tunnel.');
    }
    if (this.isRunning() && this.status.publicUrl) {
      return this.getStatus();
    }
    if (this.startPromise) {
      return this.startPromise;
    }

    const myGeneration = ++this.generation;
    this.startPromise = this.startInternal(targetPort, myGeneration).finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  private async startInternal(
    targetPort: number,
    myGeneration: number,
  ): Promise<CloudflareTunnelStatus> {
    try {
      const binaryPath = await this.ensureBinary(myGeneration);
      if (this.generation !== myGeneration) {
        return this.getStatus();
      }
      await this.stopProcessOnly();
      if (this.generation !== myGeneration) {
        return this.getStatus();
      }

      this.updateStatus({
        status: 'starting',
        publicUrl: null,
        error: null,
      });

      const targetUrl = `http://127.0.0.1:${targetPort}`;
      const args = [
        'tunnel',
        '--no-autoupdate',
        '--protocol',
        'http2',
        '--url',
        targetUrl,
      ];

      const child = spawn(binaryPath, args, {
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      this.child = child;

      const publicUrl = await new Promise<string>((resolve, reject) => {
        let settled = false;
        let recentOutput = '';

        const finish = (err: Error | null, url?: string) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (err) reject(err);
          else if (url) resolve(url);
        };

        const timer = setTimeout(() => {
          finish(
            new Error(
              'Cloudflare Tunnel timed out waiting for a public HTTPS URL. Check internet access and try again.',
            ),
          );
        }, 25_000);

        const onChunk = (buf: Buffer) => {
          const text = buf.toString('utf8');
          recentOutput = (recentOutput + text).slice(-1200);
          const found = extractTryCloudflareUrl(text);
          if (found) {
            finish(null, found);
          }
        };

        child.stdout?.on('data', onChunk);
        child.stderr?.on('data', onChunk);

        child.once('error', (err) => {
          finish(new Error(`Unable to start cloudflared: ${err.message}`));
        });

        child.once('exit', (code) => {
          if (this.child === child) {
            this.child = null;
          }
          if (!settled) {
            const snippet = recentOutput
              .split(/\r?\n/)
              .map((l) => l.trim())
              .filter(Boolean)
              .slice(-2)
              .join(' ');
            finish(
              new Error(
                `Cloudflare Tunnel exited early (code ${code ?? 'unknown'})${snippet ? `: ${snippet.slice(0, 180)}` : '.'}`,
              ),
            );
          } else if (this.status.status === 'connected' && this.generation === myGeneration) {
            this.updateStatus({
              status: 'idle',
              publicUrl: null,
              startedAt: null,
              error: 'Cloudflare Tunnel disconnected. Click Start Anywhere Tunnel to reconnect.',
            });
          }
        });
      });

      if (this.generation !== myGeneration) {
        await this.stopProcessOnly();
        return this.getStatus();
      }

      this.updateStatus({
        status: 'connected',
        publicUrl,
        error: null,
        startedAt: new Date().toISOString(),
      });
      return this.getStatus();
    } catch (err) {
      await this.stopProcessOnly();
      if (this.generation !== myGeneration) {
        return this.getStatus();
      }
      const message =
        err instanceof Error ? err.message : 'Unable to start Cloudflare Tunnel.';
      this.updateStatus({
        status: 'error',
        publicUrl: null,
        startedAt: null,
        error: message,
      });
      return this.getStatus();
    }
  }

  private async stopProcessOnly(): Promise<void> {
    const proc = this.child;
    this.child = null;
    if (!proc || proc.killed) return;
    await new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(killTimer);
        resolve();
      };
      const killTimer = setTimeout(() => {
        try {
          proc.kill('SIGKILL');
        } catch {
          // Ignore already exited
        }
        finish();
      }, 1500);

      proc.once('exit', finish);
      try {
        proc.kill('SIGTERM');
      } catch {
        finish();
      }
    });
  }

  async stop(): Promise<CloudflareTunnelStatus> {
    this.generation += 1;
    try {
      this.downloadAbortController?.abort();
    } catch {
      // Ignore abort errors
    }
    this.downloadAbortController = null;
    await this.stopProcessOnly();
    this.updateStatus({
      status: 'idle',
      publicUrl: null,
      startedAt: null,
      error: null,
      downloadProgressPercent: this.status.binaryInstalled ? 100 : 0,
    });
    return this.getStatus();
  }
}

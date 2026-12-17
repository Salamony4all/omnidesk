import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import type { BackgroundServerInfo, RuntimeMode } from '../../shared/types.ts';
import { detectRuntimeMode, sanitizeChildEnv } from '../core/env-sanitizer.ts';

const execFileAsync = promisify(execFile);

export interface StartServerArgs {
  cwd: string;
  command: string;
  check_url?: string;
  timeout_sec?: number;
}

export class BackgroundProcessManager {
  private readonly runtimeMode: RuntimeMode;
  private readonly servers = new Map<number, BackgroundServerInfo>();
  private allowedPorts: number[];

  constructor(allowedPorts: number[] = [3000, 3840, 4173, 5173, 8000, 8080, 9222]) {
    this.runtimeMode = detectRuntimeMode();
    this.allowedPorts = allowedPorts;
  }

  setAllowedPorts(ports: number[]): void {
    this.allowedPorts = ports;
  }

  list(): BackgroundServerInfo[] {
    return Array.from(this.servers.values()).sort((a, b) =>
      b.startedAt.localeCompare(a.startedAt),
    );
  }

  validateCheckUrl(checkUrl: string): { valid: boolean; port?: number; reason?: string } {
    let parsed: URL;
    try {
      parsed = new URL(checkUrl);
    } catch {
      return { valid: false, reason: 'Invalid check_url format.' };
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { valid: false, reason: 'check_url must use http: or https: protocol.' };
    }

    const host = parsed.hostname.toLowerCase();
    if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1') {
      return {
        valid: false,
        reason: 'check_url must target localhost / 127.0.0.1 to prevent outbound SSRF.',
      };
    }

    const port = parsed.port
      ? Number(parsed.port)
      : parsed.protocol === 'https:'
        ? 443
        : 80;

    if (this.allowedPorts.length > 0 && !this.allowedPorts.includes(port)) {
      return {
        valid: false,
        port,
        reason: `Port ${port} is not in allowedLocalhostPorts (${this.allowedPorts.join(', ')}). Update allowed ports in Settings.`,
      };
    }

    return { valid: true, port };
  }

  async startBackgroundServer(args: StartServerArgs): Promise<BackgroundServerInfo> {
    let port: number | undefined;
    if (args.check_url) {
      const check = this.validateCheckUrl(args.check_url);
      if (!check.valid) {
        throw new Error(check.reason);
      }
      port = check.port;
    }

    const timeoutSec = Math.min(Math.max(args.timeout_sec ?? 20, 2), 120);
    let pid: number;

    if (this.runtimeMode !== 'unix-host') {
      // Launch detached, non-blocking PowerShell background process with sanitized env
      const psScript = `
        $payload = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($args[0])) | ConvertFrom-Json
        $proc = Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile', '-Command', $payload.command) -WorkingDirectory $payload.cwd -WindowStyle Hidden -PassThru
        [ordered]@{ pid = $proc.Id } | ConvertTo-Json -Compress
      `;
      const payloadB64 = Buffer.from(
        JSON.stringify({ cwd: args.cwd, command: args.command }),
        'utf8',
      ).toString('base64');

      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', psScript, payloadB64],
        {
          env: sanitizeChildEnv(),
          windowsHide: true,
          timeout: 15_000,
        },
      );

      const parsed = JSON.parse(stdout.trim());
      pid = Number(parsed.pid);
    } else {
      // Spawn a real detached process on Linux/macOS
      const child = spawn('sh', ['-c', args.command], {
        cwd: args.cwd,
        detached: true,
        stdio: 'ignore',
        env: sanitizeChildEnv(),
      });
      if (!child.pid) {
        throw new Error(`Failed to spawn background process for "${args.command}".`);
      }
      pid = child.pid;
      child.unref();
    }

    const info: BackgroundServerInfo = {
      pid,
      command: args.command,
      cwd: args.cwd,
      checkUrl: args.check_url,
      port,
      status: args.check_url ? 'starting' : 'running',
      startedAt: new Date().toISOString(),
    };
    this.servers.set(pid, info);

    if (args.check_url) {
      const ready = await this.pollUntilListening(args.check_url, timeoutSec * 1000);
      info.status = ready ? 'running' : 'error';
      info.lastCheckedAt = new Date().toISOString();
    }
    return { ...info };
  }

  async stopBackgroundServer(pid: number): Promise<{ ok: boolean; pid: number; message: string }> {
    const existing = this.servers.get(pid);
    if (!existing) {
      throw new Error(`PID ${pid} is not a tracked OmniDesk background server.`);
    }

    if (this.runtimeMode !== 'unix-host') {
      try {
        await execFileAsync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
          env: sanitizeChildEnv(),
          windowsHide: true,
          timeout: 10_000,
        });
      } catch {
        // Process may already have exited
      }
    } else {
      try {
        process.kill(-pid, 'SIGTERM');
      } catch {
        try {
          process.kill(pid, 'SIGTERM');
        } catch {
          // Process may already have exited
        }
      }
    }

    existing.status = 'stopped';
    existing.lastCheckedAt = new Date().toISOString();
    this.servers.set(pid, existing);

    return {
      ok: true,
      pid,
      message: `Terminated tracked background server PID ${pid} (${existing.command}).`,
    };
  }

  private async pollUntilListening(url: string, timeoutMs: number): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 1500);
        const res = await fetch(url, { signal: controller.signal });
        clearTimeout(timer);
        if (res.status < 500) {
          return true;
        }
      } catch {
        // Wait and retry
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    return false;
  }
}

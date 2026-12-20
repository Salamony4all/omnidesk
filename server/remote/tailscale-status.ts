import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { TailscaleStatusInfo } from '../../shared/types.ts';
import { detectLanInterfaces, isTailscaleIpv4 } from './remote-pairing.ts';

const execFileAsync = promisify(execFile);

export const TAILSCALE_DOWNLOAD_URL = 'https://tailscale.com/download/windows';

interface RawTailscaleStatusJson {
  BackendState?: unknown;
  AuthURL?: unknown;
  Self?: {
    TailscaleIPs?: unknown;
    DNSName?: unknown;
    Online?: unknown;
  };
  CurrentTailnet?: {
    Name?: unknown;
  };
}

/**
 * Pure parser for `tailscale status --json` output.
 * Extracts connection state, 100.x.x.x Tailscale IPv4, MagicDNS hostname,
 * tailnet name, and optional interactive sign-in URL.
 */
export function parseTailscaleStatusJson(
  rawJson: string,
): Omit<TailscaleStatusInfo, 'checkedAt' | 'downloadUrl'> {
  let parsed: RawTailscaleStatusJson;
  try {
    parsed = JSON.parse(rawJson) as RawTailscaleStatusJson;
  } catch {
    return {
      installed: true,
      running: false,
      connected: false,
      backendState: 'Unknown',
      tailscaleIp: null,
      magicDnsName: null,
      tailnetName: null,
      authUrl: null,
    };
  }

  const backendState =
    typeof parsed.BackendState === 'string' && parsed.BackendState.trim()
      ? parsed.BackendState.trim()
      : 'Stopped';

  const ips = Array.isArray(parsed.Self?.TailscaleIPs)
    ? parsed.Self!.TailscaleIPs.filter((ip): ip is string => typeof ip === 'string')
    : [];
  const ipv4 = ips.find((ip) => isTailscaleIpv4(ip)) ?? null;

  const rawDns = typeof parsed.Self?.DNSName === 'string' ? parsed.Self.DNSName.trim() : '';
  const magicDnsName = rawDns ? rawDns.replace(/\.+$/, '') : null;

  const tailnetName =
    typeof parsed.CurrentTailnet?.Name === 'string' && parsed.CurrentTailnet.Name.trim()
      ? parsed.CurrentTailnet.Name.trim()
      : null;

  const rawAuthUrl = typeof parsed.AuthURL === 'string' ? parsed.AuthURL.trim() : '';
  const authUrl = /^https:\/\/login\.tailscale\.com\//i.test(rawAuthUrl) ? rawAuthUrl : null;

  const running = backendState === 'Running';
  const connected = running && Boolean(ipv4);

  return {
    installed: true,
    running,
    connected,
    backendState,
    tailscaleIp: ipv4,
    magicDnsName,
    tailnetName,
    authUrl,
  };
}

function resolveTailscaleCliCandidates(): string[] {
  const candidates: string[] = [];
  if (process.platform === 'win32') {
    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    candidates.push(
      path.join(pf, 'Tailscale', 'tailscale.exe'),
      path.join(pf86, 'Tailscale', 'tailscale.exe'),
      'tailscale.exe',
    );
  } else {
    candidates.push(
      '/usr/bin/tailscale',
      '/usr/local/bin/tailscale',
      '/opt/homebrew/bin/tailscale',
      'tailscale',
    );
  }
  return candidates;
}

function findInstalledTailscaleBinary(): string | null {
  for (const candidate of resolveTailscaleCliCandidates()) {
    if (candidate.includes(path.sep) || candidate.includes('/')) {
      if (fs.existsSync(candidate)) return candidate;
    } else {
      return candidate;
    }
  }
  return null;
}

let cachedStatus: { fetchedAtMs: number; value: TailscaleStatusInfo } | null = null;

/**
 * Probes local Tailscale CLI & network adapters without blocking startup.
 * Caches results for 4 seconds unless `forceRefresh` is true.
 */
export async function probeTailscaleStatus(
  bridgePort: number,
  forceRefresh = false,
): Promise<TailscaleStatusInfo> {
  const now = Date.now();
  if (!forceRefresh && cachedStatus && now - cachedStatus.fetchedAtMs < 4_000) {
    return cachedStatus.value;
  }

  const checkedAt = new Date(now).toISOString();
  const binary = findInstalledTailscaleBinary();

  if (binary) {
    try {
      const { stdout } = await execFileAsync(binary, ['status', '--json'], {
        timeout: 2_500,
        windowsHide: true,
        maxBuffer: 1024 * 1024,
      });
      const parsed = parseTailscaleStatusJson(stdout);
      const value: TailscaleStatusInfo = {
        ...parsed,
        downloadUrl: TAILSCALE_DOWNLOAD_URL,
        checkedAt,
      };
      cachedStatus = { fetchedAtMs: now, value };
      return value;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== 'ENOENT') {
        // Binary exists, daemon may be stopped or logged out
        const fallbackIface = detectLanInterfaces(bridgePort).find((i) => i.kind === 'tailscale');
        const value: TailscaleStatusInfo = {
          installed: true,
          running: Boolean(fallbackIface),
          connected: Boolean(fallbackIface),
          backendState: fallbackIface ? 'Running' : 'Stopped',
          tailscaleIp: fallbackIface?.address ?? null,
          magicDnsName: null,
          tailnetName: null,
          authUrl: null,
          downloadUrl: TAILSCALE_DOWNLOAD_URL,
          checkedAt,
        };
        cachedStatus = { fetchedAtMs: now, value };
        return value;
      }
    }
  }

  // Fallback: inspect OS network adapters for an active 100.64.0.0/10 Tailscale interface
  const fallbackIface = detectLanInterfaces(bridgePort).find((i) => i.kind === 'tailscale');
  const value: TailscaleStatusInfo = {
    installed: Boolean(fallbackIface),
    running: Boolean(fallbackIface),
    connected: Boolean(fallbackIface),
    backendState: fallbackIface ? 'Running' : 'NotInstalled',
    tailscaleIp: fallbackIface?.address ?? null,
    magicDnsName: null,
    tailnetName: null,
    authUrl: null,
    downloadUrl: TAILSCALE_DOWNLOAD_URL,
    checkedAt,
  };
  cachedStatus = { fetchedAtMs: now, value };
  return value;
}

/**
 * Attempts to launch the local Tailscale tray app (Windows) or bring the tunnel up
 * via `tailscale up --timeout=3s`, returning fresh status.
 */
export async function connectTailscaleOnHost(bridgePort: number): Promise<{
  ok: boolean;
  message: string;
  status: TailscaleStatusInfo;
}> {
  const binary = findInstalledTailscaleBinary();
  if (process.platform === 'win32') {
    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    const guiExe = path.join(pf, 'Tailscale', 'tailscale-ipn.exe');
    if (fs.existsSync(guiExe)) {
      try {
        const child = spawn(guiExe, [], { detached: true, stdio: 'ignore', shell: false });
        child.unref();
      } catch {
        // Continue to CLI check
      }
    }
  }

  if (binary) {
    try {
      await execFileAsync(binary, ['up', '--timeout=3s'], {
        timeout: 4_000,
        windowsHide: true,
      });
    } catch {
      // May exit early waiting for browser sign-in; status probe below captures AuthURL
    }
  }

  const status = await probeTailscaleStatus(bridgePort, true);
  if (status.connected) {
    return {
      ok: true,
      message: `Tailscale connected (${status.tailscaleIp}).`,
      status,
    };
  }
  if (!status.installed) {
    return {
      ok: false,
      message: 'Tailscale is not installed on this PC yet.',
      status,
    };
  }
  return {
    ok: true,
    message: status.authUrl
      ? 'Sign in to Tailscale in your browser to finish connecting.'
      : 'Launched Tailscale. Sign in from the Windows system tray to connect.',
    status,
  };
}

/**
 * Installs Tailscale cleanly via Windows Package Manager (`winget`) without shell injection.
 */
export async function installTailscaleViaWinget(bridgePort: number): Promise<{
  ok: boolean;
  message: string;
  downloadUrl: string;
  status: TailscaleStatusInfo;
}> {
  if (process.platform !== 'win32') {
    const status = await probeTailscaleStatus(bridgePort, true);
    return {
      ok: false,
      message: 'Automatic winget installation is available on Windows PCs. Download Tailscale from tailscale.com.',
      downloadUrl: TAILSCALE_DOWNLOAD_URL,
      status,
    };
  }

  try {
    await execFileAsync(
      'winget',
      [
        'install',
        '--id',
        'Tailscale.Tailscale',
        '-e',
        '--accept-package-agreements',
        '--accept-source-agreements',
      ],
      {
        timeout: 120_000,
        windowsHide: true,
      },
    );
    const status = await probeTailscaleStatus(bridgePort, true);
    return {
      ok: true,
      message: 'Tailscale installed! Open Tailscale from the Windows tray to sign in.',
      downloadUrl: TAILSCALE_DOWNLOAD_URL,
      status,
    };
  } catch (err) {
    const status = await probeTailscaleStatus(bridgePort, true);
    return {
      ok: false,
      message:
        err instanceof Error
          ? `Could not run winget automatically (${err.message}). Use the direct Tailscale Windows installer instead.`
          : 'Could not run winget automatically. Use the direct Tailscale Windows installer instead.',
      downloadUrl: TAILSCALE_DOWNLOAD_URL,
      status,
    };
  }
}

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import QRCode from 'qrcode';
import type {
  PairedRemoteDevice,
  RemoteLanInterface,
  RemotePairingPublicState,
} from '../../shared/types.ts';

const PAIRING_TTL_MS = 5 * 60 * 1000; // 5 minutes
const SSE_TICKET_TTL_MS = 15 * 1000; // 15 seconds
const EXCHANGE_WINDOW_MS = 60 * 1000; // 1 minute
const EXCHANGE_MAX_ATTEMPTS_PER_IP = 10;
const SESSION_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

/** Adds primary LAN, secondary LAN fallbacks, and HTTPS tunnel endpoints to the pairing QR URL. */
export function appendPairingEndpoints(
  pairingUrl: string,
  lanUrl?: string,
  tunnelUrl?: string,
  extraLanUrls?: string[],
): string {
  const url = new URL(pairingUrl);
  if (lanUrl) url.searchParams.set('lan', lanUrl);
  if (extraLanUrls && extraLanUrls.length > 0) {
    const extras = extraLanUrls
      .filter((u) => Boolean(u) && u !== lanUrl && u !== url.origin)
      .slice(0, 2);
    if (extras.length > 0) {
      url.searchParams.set('lans', extras.join(','));
    }
  }
  if (tunnelUrl) url.searchParams.set('tunnel', tunnelUrl);
  return url.toString();
}

interface PendingPairingChallenge {
  qrToken: string;
  shortCode: string;
  expiresAtMs: number;
}

interface StoredRemoteSession {
  id: string;
  tokenHash: Buffer;
  sessionCode: string;
  sessionCodeHash: Buffer;
  label: string;
  userAgentSummary: string;
  pairedAt: string;
  lastSeenAt: string;
  remoteIp: string;
}

interface PendingSseTicket {
  ticketHash: Buffer;
  deviceId: string;
  expiresAtMs: number;
}

function sha256Buffer(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

function constantTimeStringEqual(a: string, b: string): boolean {
  const hashA = sha256Buffer(a);
  const hashB = sha256Buffer(b);
  return crypto.timingSafeEqual(hashA, hashB);
}

function normalizeSessionCode(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/[\s-]+/g, '')
    .toUpperCase();
}

function generateFormattedSessionCode(): string {
  let raw = '';
  for (let i = 0; i < 8; i += 1) {
    raw += SESSION_CODE_ALPHABET[crypto.randomInt(0, SESSION_CODE_ALPHABET.length)];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

export function isTailscaleIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  // CGNAT 100.64.0.0/10 used by Tailscale
  return parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127;
}

export function isPrivateLanIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  if (parts[0] === 10) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  return false;
}

function isLikelyVirtualAdapter(name: string): boolean {
  return /vethernet|hyper-v|wsl|docker|vbox|vmware|vmnet|virbr|loopback|teredo|isatap|bluetooth/i.test(name);
}

/**
 * Discovers reachable IPv4 LAN and Tailscale addresses on the host machine
 * for QR Phone Remote pairing. Filters out loopback and link-local addresses,
 * and prioritizes Wi-Fi/Ethernet LAN and Tailscale VPN interfaces.
 */
export function detectLanInterfaces(
  port: number,
  networkMap: NodeJS.Dict<os.NetworkInterfaceInfo[]> = os.networkInterfaces(),
): RemoteLanInterface[] {
  const candidates: Array<RemoteLanInterface & { score: number }> = [];

  for (const [name, infos] of Object.entries(networkMap)) {
    if (!infos) continue;
    for (const info of infos) {
      if (!info || info.internal) continue;
      const rawFamily = (info as { family?: string | number }).family;
      const family = String(rawFamily ?? '');
      if (family !== 'IPv4' && family !== '4') continue;
      const address = info.address;
      if (!address || address.startsWith('127.') || address.startsWith('169.254.')) continue;

      const tailscale = isTailscaleIpv4(address) || /tailscale/i.test(name);
      const privateLan = isPrivateLanIpv4(address);
      const virtual = !tailscale && isLikelyVirtualAdapter(name);

      let kind: RemoteLanInterface['kind'] = 'other';
      let score = 10;
      if (tailscale) {
        kind = 'tailscale';
        score = 85;
      } else if (privateLan) {
        kind = 'wifi_lan';
        score = virtual ? 25 : /wi-?fi|wlan|en0|eth|ethernet/i.test(name) ? 100 : 75;
      }

      candidates.push({
        name,
        address,
        kind,
        url: `http://${address}:${port}`,
        score,
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score || a.address.localeCompare(b.address));

  // Deduplicate by IP address
  const seen = new Set<string>();
  const result: RemoteLanInterface[] = [];
  for (const item of candidates) {
    if (seen.has(item.address)) continue;
    seen.add(item.address);
    result.push({
      name: item.name,
      address: item.address,
      kind: item.kind,
      url: item.url,
    });
  }
  return result;
}

export function summarizeUserAgent(ua: string | undefined): string {
  const raw = String(ua || '').trim();
  if (!raw) return 'Mobile Browser';
  if (/iPhone/i.test(raw)) return 'iPhone';
  if (/iPad/i.test(raw)) return 'iPad';
  if (/Android/i.test(raw)) {
    const modelMatch = raw.match(/Android [^;]+;\s*([^)]+)\)/i);
    const device = modelMatch?.[1]?.split('Build/')[0]?.trim();
    return device ? `Android (${device.slice(0, 28)})` : 'Android Phone';
  }
  if (/Macintosh/i.test(raw)) return 'Mac Browser';
  if (/Windows/i.test(raw)) return 'Windows Browser';
  if (/Linux/i.test(raw)) return 'Linux Browser';
  return 'Remote Browser';
}

export interface RemotePairingManagerOptions {
  bridgePort: number;
  previewOrigin?: string;
  now?: () => number;
  /**
   * When set, enabled state and paired sessions are persisted to
   * `<dataDir>/remote-sessions.json` and reloaded on restart. Pass a path or
   * omit to keep the old in-memory-only behavior.
   */
  dataDir?: string;
}

/**
 * Manages secure QR & 6-digit code pairing, revocable per-session reconnect codes,
 * Bearer session token hashing and timing-safe validation, per-IP rate limiting,
 * and single-use SSE/WS tickets for OmniDesk Phone Remote Control.
 */
export class RemotePairingManager extends EventEmitter {
  private bridgePort: number;
  private readonly nowFn: () => number;
  private enabled = false;
  private bridgeListening = false;
  private bridgeError: string | null = null;
  private selectedHost = '';
  private activeTunnelUrl: string | null = null;
  private challenge: PendingPairingChallenge | null = null;
  private qrSvgCache: { url: string; svg: string } | null = null;
  private sessions = new Map<string, StoredRemoteSession>();
    private sseTickets = new Map<string, PendingSseTicket>();
    private exchangeAttempts = new Map<string, number[]>();
    private dataDir: string | null = null;
    private sessionStorePath: string | null = null;

    constructor(options: RemotePairingManagerOptions) {
      super();
      this.bridgePort = options.bridgePort;
      this.nowFn = options.now ?? (() => Date.now());
      this.dataDir = options.dataDir ? path.resolve(options.dataDir) : null;
      if (this.dataDir) {
        this.sessionStorePath = path.join(this.dataDir, 'remote-sessions.json');
        this.loadPersistedState();
      }
    }

    private loadPersistedState(): void {
      try {
        const raw = fs.readFileSync(this.sessionStorePath!, 'utf8');
        const parsed = JSON.parse(raw) as {
          enabled?: boolean;
          selectedHost?: string;
          sessions?: Array<Record<string, unknown>>;
        };
        if (typeof parsed.selectedHost === 'string') this.selectedHost = parsed.selectedHost;
        if (parsed.sessions) {
          for (const item of parsed.sessions) {
            if (!item || typeof item.id !== 'string') continue;
            const session = item as unknown as StoredRemoteSession;
            if (!(session.tokenHash instanceof Buffer)) {
              session.tokenHash = Buffer.from(String(item.tokenHash ?? ''), 'hex');
            }
            if (!(session.sessionCodeHash instanceof Buffer)) {
              session.sessionCodeHash = Buffer.from(String(item.sessionCodeHash ?? ''), 'hex');
            }
            if (session.sessionCodeHash.length === 0 || session.tokenHash.length === 0) continue;
            this.sessions.set(session.id, session);
          }
        }
        if (typeof parsed.enabled === 'boolean') this.enabled = parsed.enabled;
      } catch {
        // No prior state, unreadable, or malformed; start clean rather than crash.
      }
    }

    private persistState(): void {
      if (!this.sessionStorePath) return;
      try {
        fs.mkdirSync(this.dataDir!, { recursive: true });
        const payload = {
          enabled: this.enabled,
          selectedHost: this.selectedHost,
          sessions: [...this.sessions.values()].map((session) => ({
            id: session.id,
            tokenHash: session.tokenHash.toString('hex'),
            sessionCode: session.sessionCode,
            sessionCodeHash: session.sessionCodeHash.toString('hex'),
            label: session.label,
            userAgentSummary: session.userAgentSummary,
            pairedAt: session.pairedAt,
            lastSeenAt: session.lastSeenAt,
            remoteIp: session.remoteIp,
          })),
        };
        const tmp = `${this.sessionStorePath}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
        fs.renameSync(tmp, this.sessionStorePath);
      } catch (error) {
        // Pairing data must not take down the host; log and continue.
        console.error('[remote-pairing] failed to persist session state:', error);
      }
    }

  getBridgePort(): number {
    return this.bridgePort;
  }

  setBridgePort(port: number): void {
    if (!Number.isInteger(port) || port <= 0 || port > 65535) return;
    if (this.bridgePort !== port) {
      this.bridgePort = port;
      this.qrSvgCache = null;
      this.emit('changed');
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setActiveTunnelUrl(url: string | null): void {
    const clean =
      typeof url === 'string' && /^https:\/\//i.test(url.trim())
        ? url.trim().replace(/\/+$/, '')
        : null;
    if (this.activeTunnelUrl !== clean) {
      this.activeTunnelUrl = clean;
      this.qrSvgCache = null;
    }
  }

  getEndpointUrls(): { lan: string | null; extraLans: string[]; tunnel: string | null } {
    const interfaces = detectLanInterfaces(this.bridgePort).filter(
      (item) => item.kind !== 'tunnel',
    );
    const selectedLan = this.selectedHost
      ? interfaces.find((item) => item.address === this.selectedHost)
      : undefined;
    const lanInterface = selectedLan ?? interfaces[0] ?? null;
    const extraLans = interfaces
      .filter((item) => item.url !== lanInterface?.url && !isLikelyVirtualAdapter(item.name))
      .map((item) => item.url)
      .slice(0, 3);
    return {
      lan: lanInterface?.url ?? null,
      extraLans,
      tunnel: this.activeTunnelUrl,
    };
  }

  setBridgeStatus(listening: boolean, error: string | null = null): void {
    this.bridgeListening = listening;
    this.bridgeError = error;
    this.emit('changed');
  }

  setSelectedHost(host: string): void {
    const trimmed = host.trim();
    if (!trimmed || /[\s/\\?#]/.test(trimmed)) return;
    this.selectedHost = trimmed;
    this.qrSvgCache = null;
    this.persistState();
    this.emit('changed');
  }

  clearSelectedHostIfMatches(host: string): void {
    if (!host) return;
    if (this.selectedHost.toLowerCase() === host.trim().toLowerCase()) {
      this.selectedHost = '';
      this.qrSvgCache = null;
      this.persistState();
      this.emit('changed');
    }
  }

  /** Drop a saved host that is no longer reachable, such as a stopped Cloudflare tunnel. */
  dropUnavailableSelectedHost(interfaces: RemoteLanInterface[], hasTailscaleInfo = false): void {
    if (!this.selectedHost) return;
    if (interfaces.some((item) => item.address === this.selectedHost)) return;
    // Preserve a user-selected Tailscale IP during calls that omit live Tailscale telemetry
    if (!hasTailscaleInfo && isTailscaleIpv4(this.selectedHost)) return;
    this.selectedHost = '';
    this.qrSvgCache = null;
    this.persistState();
    this.emit('changed');
  }

  /**
     * Enables Phone Remote and immediately mints a fresh 5-minute pairing code.
     */
    async enable(preferredHost?: string): Promise<RemotePairingPublicState> {
      this.enabled = true;
      if (preferredHost) {
        this.setSelectedHost(preferredHost);
      }
      this.rotatePairingChallenge();
      this.persistState();
      return this.getPublicState();
    }

    /**
     * Disables Phone Remote, invalidates active pairing codes and SSE tickets,
     * and optionally revokes all paired device sessions (default true).
     */
    disable(revokeAllSessions = true): void {
      this.enabled = false;
      this.challenge = null;
      this.qrSvgCache = null;
      this.sseTickets.clear();
      if (revokeAllSessions) {
        for (const id of this.sessions.keys()) {
          this.emit('device_revoked', id);
        }
        this.sessions.clear();
      }
      this.persistState();
      this.emit('changed');
    }

    /**
     * Generates a fresh 128-bit single-use QR pairing token and a 6-digit manual
     * backup code valid for 5 minutes.
     */
    rotatePairingChallenge(): { qrToken: string; shortCode: string; expiresAt: string } {
      const qrToken = crypto.randomBytes(16).toString('hex');
      const shortCode = String(crypto.randomInt(100000, 1000000));
      const expiresAtMs = this.nowFn() + PAIRING_TTL_MS;
      this.challenge = { qrToken, shortCode, expiresAtMs };
      this.qrSvgCache = null;
      this.emit('changed');
      return {
        qrToken,
        shortCode,
        expiresAt: new Date(expiresAtMs).toISOString(),
      };
    }

  private getActiveChallenge(): PendingPairingChallenge | null {
    if (!this.enabled || !this.challenge) return null;
    if (this.nowFn() > this.challenge.expiresAtMs) {
      this.challenge = null;
      this.qrSvgCache = null;
      return null;
    }
    return this.challenge;
  }

  private checkExchangeRateLimit(remoteIp: string): boolean {
    const key = remoteIp || 'unknown';
    const now = this.nowFn();
    const history = (this.exchangeAttempts.get(key) ?? []).filter(
      (ts) => now - ts < EXCHANGE_WINDOW_MS,
    );
    if (history.length >= EXCHANGE_MAX_ATTEMPTS_PER_IP) {
      this.exchangeAttempts.set(key, history);
      return false;
    }
    history.push(now);
    this.exchangeAttempts.set(key, history);
    return true;
  }

  private clearTicketsForDevice(deviceId: string): void {
    for (const [k, v] of this.sseTickets.entries()) {
      if (v.deviceId === deviceId) this.sseTickets.delete(k);
    }
  }

  private findSessionBySessionCode(rawCode: string): StoredRemoteSession | null {
    const normalized = normalizeSessionCode(rawCode);
    if (normalized.length !== 8) return null;
    const candidateHash = sha256Buffer(normalized);
    let matched: StoredRemoteSession | null = null;
    for (const session of this.sessions.values()) {
      if (
        session.sessionCodeHash.length === candidateHash.length &&
        crypto.timingSafeEqual(session.sessionCodeHash, candidateHash)
      ) {
        matched = session;
      }
    }
    return matched;
  }

  private rotateExistingSession(
    session: StoredRemoteSession,
    params?: { deviceLabel?: string; remoteIp?: string; userAgent?: string },
  ): { token: string; device: PairedRemoteDevice; wsTicket: { ticket: string; expiresAt: string } } {
    const rawToken = crypto.randomBytes(32).toString('hex');
    session.tokenHash = sha256Buffer(rawToken);
    session.lastSeenAt = new Date(this.nowFn()).toISOString();
    if (params?.remoteIp) {
      session.remoteIp = String(params.remoteIp).slice(0, 64);
    }
    const customLabel = String(params?.deviceLabel || '')
      .trim()
      .slice(0, 48);
    if (customLabel) {
      session.label = customLabel;
    }
    if (params?.userAgent) {
      session.userAgentSummary = summarizeUserAgent(params.userAgent);
    }

    // Revoke any stale pending tickets and signal live hubs to flush stale half-open sockets
        this.clearTicketsForDevice(session.id);
        this.emit('device_revived', session.id);
        this.emit('changed');
        this.persistState();

        const wsTicket = this.issueSseTicket(session.id)!;
    return {
      token: rawToken,
      device: this.toPublicDevice(session),
      wsTicket,
    };
  }

  /**
   * Exchanges a single-use QR token, 6-digit manual pairing code, OR an active
   * device's 8-character Session Code (`XXXX-XXXX`) for a fresh 256-bit Bearer
   * session token. Enforces per-IP rate limiting and single-use invalidation
   * for pairing challenges.
   */
  exchangePairingCode(params: {
    code: string;
    deviceLabel?: string;
    userAgent?: string;
    remoteIp?: string;
  }):
    | { ok: true; token: string; device: PairedRemoteDevice; revived?: boolean }
    | { ok: false; status: number; error: string } {
    if (!this.enabled) {
      return {
        ok: false,
        status: 403,
        error: 'Phone Remote is currently disabled on the host PC.',
      };
    }

    const remoteIp = String(params.remoteIp || 'local').slice(0, 64);
    if (!this.checkExchangeRateLimit(remoteIp)) {
      return {
        ok: false,
        status: 429,
        error: 'Too many pairing attempts. Wait one minute and try again.',
      };
    }

    const normalized = String(params.code || '')
      .trim()
      .replace(/[\s-]+/g, '');
    if (!normalized) {
      return {
        ok: false,
        status: 400,
        error: 'Enter the 6-digit pairing code, Session Code, or scan the QR code.',
      };
    }

    const active = this.getActiveChallenge();
    const matchedQr = active ? constantTimeStringEqual(normalized, active.qrToken) : false;
    const matchedShort = active ? constantTimeStringEqual(normalized, active.shortCode) : false;

    if (!matchedQr && !matchedShort) {
      // Allow seamless reconnect via an active paired device's 8-char Session Code
      // even when the 5-minute pairing code expired or the PC screen is off/locked.
      const existingSession = this.findSessionBySessionCode(normalized);
      if (existingSession) {
        const rotated = this.rotateExistingSession(existingSession, {
          deviceLabel: params.deviceLabel,
          remoteIp,
          userAgent: params.userAgent,
        });
        return {
          ok: true,
          token: rotated.token,
          device: rotated.device,
          revived: true,
        };
      }

      if (!active) {
        return {
          ok: false,
          status: 401,
          error:
            'Pairing code expired and no matching active Session Code was found. Generate a new QR code on your PC.',
        };
      }
      return {
        ok: false,
        status: 401,
        error: 'Invalid pairing or session code. Check the code and try again.',
      };
    }

    // Single-use: consume active challenge immediately so replay is impossible
    this.challenge = null;
    this.qrSvgCache = null;

    const rawToken = crypto.randomBytes(32).toString('hex');
    const id = `dev_${crypto.randomBytes(6).toString('hex')}`;
    const sessionCode = generateFormattedSessionCode();
    const nowIso = new Date(this.nowFn()).toISOString();
    const uaSummary = summarizeUserAgent(params.userAgent);
    const customLabel = String(params.deviceLabel || '')
      .trim()
      .slice(0, 48);
    const session: StoredRemoteSession = {
      id,
      tokenHash: sha256Buffer(rawToken),
      sessionCode,
      sessionCodeHash: sha256Buffer(normalizeSessionCode(sessionCode)),
      label: customLabel || uaSummary,
      userAgentSummary: uaSummary,
      pairedAt: nowIso,
      lastSeenAt: nowIso,
      remoteIp,
    };
    this.sessions.set(id, session);
        this.persistState();
        this.emit('changed');

    return {
      ok: true,
      token: rawToken,
      device: this.toPublicDevice(session),
    };
  }

  /**
   * 1-click revoke-and-revive for an authenticated paired phone: revokes the old
   * Bearer token and stale sockets, mints a fresh 256-bit Bearer token + WS ticket,
   * and keeps the phone connected even if the PC screen is off or locked.
   */
  reviveSessionByToken(
    rawToken: string | null | undefined,
    params?: { remoteIp?: string; userAgent?: string },
  ):
    | {
        ok: true;
        token: string;
        device: PairedRemoteDevice;
        wsTicket: { ticket: string; expiresAt: string };
      }
    | { ok: false; status: number; error: string } {
    if (!this.enabled) {
      return {
        ok: false,
        status: 403,
        error: 'Phone Remote is currently disabled on the host PC.',
      };
    }
    if (!rawToken || typeof rawToken !== 'string') {
      return { ok: false, status: 401, error: 'Missing session token.' };
    }
    const trimmed = rawToken.trim();
    if (trimmed.length < 32 || trimmed.length > 256) {
      return { ok: false, status: 401, error: 'Invalid session token.' };
    }
    const candidateHash = sha256Buffer(trimmed);
    for (const session of this.sessions.values()) {
      if (
        session.tokenHash.length === candidateHash.length &&
        crypto.timingSafeEqual(session.tokenHash, candidateHash)
      ) {
        const rotated = this.rotateExistingSession(session, params);
        return { ok: true, ...rotated };
      }
    }
    return {
      ok: false,
      status: 401,
      error: 'Session expired or revoked. Enter your Session Code or scan the QR code.',
    };
  }

  /**
   * 1-click revive using the phone's displayed 8-character Session Code (`XXXX-XXXX`).
   * Rate-limited per IP, timing-safe verified, and immediately invalidated when the
   * host PC revokes the device or disables Phone Remote.
   */
  reviveSessionByCode(params: {
    sessionCode: string;
    deviceLabel?: string;
    remoteIp?: string;
    userAgent?: string;
  }):
    | {
        ok: true;
        token: string;
        device: PairedRemoteDevice;
        wsTicket: { ticket: string; expiresAt: string };
      }
    | { ok: false; status: number; error: string } {
    if (!this.enabled) {
      return {
        ok: false,
        status: 403,
        error: 'Phone Remote is currently disabled on the host PC.',
      };
    }

    const remoteIp = String(params.remoteIp || 'local').slice(0, 64);
    if (!this.checkExchangeRateLimit(remoteIp)) {
      return {
        ok: false,
        status: 429,
        error: 'Too many reconnect attempts. Wait one minute and try again.',
      };
    }

    const matched = this.findSessionBySessionCode(params.sessionCode);
    if (!matched) {
      return {
        ok: false,
        status: 401,
        error: 'Session code not found or revoked by host PC.',
      };
    }

    const rotated = this.rotateExistingSession(matched, {
      deviceLabel: params.deviceLabel,
      remoteIp,
      userAgent: params.userAgent,
    });
    return { ok: true, ...rotated };
  }

  /**
   * Verifies a Bearer session token using constant-time hash comparison.
   */
  verifyBearerToken(rawToken: string | null | undefined): PairedRemoteDevice | null {
    if (!this.enabled || !rawToken || typeof rawToken !== 'string') return null;
    const trimmed = rawToken.trim();
    if (trimmed.length < 32 || trimmed.length > 256) return null;
    const candidateHash = sha256Buffer(trimmed);

    for (const session of this.sessions.values()) {
      if (
        session.tokenHash.length === candidateHash.length &&
        crypto.timingSafeEqual(session.tokenHash, candidateHash)
      ) {
        session.lastSeenAt = new Date(this.nowFn()).toISOString();
        return this.toPublicDevice(session);
      }
    }
    return null;
  }

  /**
   * Mints a 15-second single-use SSE ticket tied to an authenticated device
   * so EventSource never needs a long-lived Bearer token in the URL query string.
   */
  issueSseTicket(deviceId: string): { ticket: string; expiresAt: string } | null {
    if (!this.enabled || !this.sessions.has(deviceId)) return null;
    this.pruneExpiredSseTickets();
    const ticket = crypto.randomBytes(20).toString('hex');
    const expiresAtMs = this.nowFn() + SSE_TICKET_TTL_MS;
    this.sseTickets.set(ticket.slice(0, 12), {
      ticketHash: sha256Buffer(ticket),
      deviceId,
      expiresAtMs,
    });
    return {
      ticket,
      expiresAt: new Date(expiresAtMs).toISOString(),
    };
  }

  /**
   * Validates and immediately consumes a single-use SSE ticket.
   */
  consumeSseTicket(ticket: string | null | undefined): PairedRemoteDevice | null {
    if (!this.enabled || !ticket || typeof ticket !== 'string') return null;
    this.pruneExpiredSseTickets();
    const trimmed = ticket.trim();
    if (trimmed.length < 20) return null;
    const key = trimmed.slice(0, 12);
    const entry = this.sseTickets.get(key);
    if (!entry) return null;
    this.sseTickets.delete(key);

    if (this.nowFn() > entry.expiresAtMs) return null;
    const candidateHash = sha256Buffer(trimmed);
    if (
      entry.ticketHash.length !== candidateHash.length ||
      !crypto.timingSafeEqual(entry.ticketHash, candidateHash)
    ) {
      return null;
    }

    const session = this.sessions.get(entry.deviceId);
    if (!session) return null;
    session.lastSeenAt = new Date(this.nowFn()).toISOString();
    return this.toPublicDevice(session);
  }

  private pruneExpiredSseTickets(): void {
    const now = this.nowFn();
    for (const [k, v] of this.sseTickets.entries()) {
      if (now > v.expiresAtMs) {
        this.sseTickets.delete(k);
      }
    }
  }

  revokeDevice(deviceId: string): boolean {
    const existed = this.sessions.delete(deviceId);
    if (existed) {
          this.clearTicketsForDevice(deviceId);
          this.emit('device_revoked', deviceId);
          this.emit('changed');
          this.persistState();
        }
    return existed;
  }

  /**
   * 1-click PC-side Revoke & Re-pair: revokes the device's active session and
   * immediately mints a fresh single-use QR + 6-digit pairing code.
   */
  revokeDeviceAndRotateCode(deviceId: string): boolean {
    const existed = this.revokeDevice(deviceId);
    if (this.enabled) {
      this.rotatePairingChallenge();
    }
    return existed;
  }

  listDevices(): PairedRemoteDevice[] {
    return Array.from(this.sessions.values()).map((s) => this.toPublicDevice(s));
  }

  private toPublicDevice(session: StoredRemoteSession): PairedRemoteDevice {
    return {
      id: session.id,
      label: session.label,
      userAgentSummary: session.userAgentSummary,
      pairedAt: session.pairedAt,
      lastSeenAt: session.lastSeenAt,
      remoteIp: session.remoteIp,
      sessionCode: session.sessionCode,
    };
  }

  /**
   * Builds the public desktop admin state including the rendered SVG QR code
   * (never exposes session hashes or private tokens).
   */
  async getPublicState(
    requestOrigin?: string,
    tailscale?: import('../../shared/types.ts').TailscaleStatusInfo,
    tunnel?: import('../../shared/types.ts').CloudflareTunnelStatus,
  ): Promise<RemotePairingPublicState> {
    const interfaces = detectLanInterfaces(this.bridgePort);
    if (
      tailscale?.connected &&
      tailscale.tailscaleIp &&
      !interfaces.some((item) => item.address === tailscale.tailscaleIp)
    ) {
      interfaces.push({
        name: tailscale.magicDnsName ? `Tailscale (${tailscale.magicDnsName})` : 'Tailscale VPN',
        address: tailscale.tailscaleIp,
        kind: 'tailscale',
        url: `http://${tailscale.tailscaleIp}:${this.bridgePort}`,
      });
    }
    if (tunnel?.status === 'connected' && tunnel.publicUrl) {
      try {
        const parsed = new URL(tunnel.publicUrl);
        if (parsed.protocol === 'https:') {
          interfaces.unshift({
            name: 'Cloudflare HTTPS Tunnel (Anywhere)',
            address: parsed.hostname,
            kind: 'tunnel',
            url: `https://${parsed.hostname}`,
          });
        }
      } catch {
        // Ignore malformed tunnel URL
      }
    }
    this.dropUnavailableSelectedHost(interfaces, Boolean(tailscale));
    const active = this.getActiveChallenge();

    let hostUrl = '';
    if (this.selectedHost) {
      const matched = interfaces.find((item) => item.address === this.selectedHost);
      hostUrl = matched ? matched.url : `http://${this.selectedHost}:${this.bridgePort}`;
    } else if (interfaces.length > 0 && interfaces[0].kind === 'tunnel') {
      hostUrl = interfaces[0].url;
    } else if (this.bridgeListening && interfaces.length > 0) {
      hostUrl = interfaces[0].url;
    } else if (requestOrigin && /^https?:\/\//i.test(requestOrigin)) {
      hostUrl = requestOrigin.replace(/\/+$/, '');
    } else if (interfaces.length > 0) {
      hostUrl = interfaces[0].url;
    } else {
      hostUrl = `http://127.0.0.1:${this.bridgePort}`;
    }

    const lanInterfaces = interfaces.filter((item) => item.kind !== 'tunnel');
    const selectedLan = this.selectedHost
      ? lanInterfaces.find((item) => item.address === this.selectedHost)
      : undefined;
    const lanInterface = selectedLan ?? lanInterfaces[0];
    const extraLanUrls = lanInterfaces
      .filter((item) => item.url !== lanInterface?.url && !isLikelyVirtualAdapter(item.name))
      .map((item) => item.url);
    const tunnelInterface = interfaces.find((item) => item.kind === 'tunnel');
    const pairingUrl = active
      ? appendPairingEndpoints(
          `${hostUrl}/remote?pair=${encodeURIComponent(active.qrToken)}&code=${encodeURIComponent(active.shortCode)}`,
          lanInterface?.url,
          tunnelInterface?.url,
          extraLanUrls,
        )
      : null;

    let qrSvg: string | null = null;
    if (pairingUrl) {
      if (this.qrSvgCache && this.qrSvgCache.url === pairingUrl) {
        qrSvg = this.qrSvgCache.svg;
      } else {
        qrSvg = await QRCode.toString(pairingUrl, {
          type: 'svg',
          errorCorrectionLevel: 'M',
          margin: 2,
          width: 220,
          color: {
            dark: '#09090B',
            light: '#FFFFFF',
          },
        });
        this.qrSvgCache = { url: pairingUrl, svg: qrSvg };
      }
    }

    return {
      enabled: this.enabled,
      bridgePort: this.bridgePort,
      bridgeListening: this.bridgeListening,
      bridgeError: this.bridgeError,
      selectedHost: this.selectedHost || interfaces[0]?.address || '127.0.0.1',
      interfaces,
      pairingCode: active ? active.shortCode : null,
      pairingExpiresAt: active ? new Date(active.expiresAtMs).toISOString() : null,
      pairingUrl,
      qrSvg,
      devices: this.listDevices(),
      ...(tailscale ? { tailscale } : {}),
      ...(tunnel ? { tunnel } : {}),
      updatedAt: new Date(this.nowFn()).toISOString(),
    };
  }
}

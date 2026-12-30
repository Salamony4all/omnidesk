import crypto from 'node:crypto';
import type http from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, WebSocket, type RawData } from 'ws';
import type { OmniDeskRuntime } from '../core/runtime.ts';
import type { RemotePairingManager } from './remote-pairing.ts';
import type {
  PairedRemoteDevice,
  RemoteLiveFrameMeta,
  RemoteStreamMode,
} from '../../shared/types.ts';
import {
  computeByteSignatureDelta,
  computeFluidFrameIntervalMs,
  encodeLiveFramePacket,
  resolveFluidPacingProfile,
  updateMotionVelocity,
  validateRemoteWsInput,
} from '../../shared/live-stream-protocol.ts';
import {
  MAX_RTC_PEERS_TOTAL,
  validateRtcIceCandidate,
  validateRtcSdp,
  type RtcHostToServerMessage,
} from '../../shared/webrtc-protocol.ts';

import {
  RemotePointerGuard,
  normalizeControlTarget,
} from '../../shared/phone-control-guard.ts';
import { setPhoneBridgeRelay } from './phone-bridge-registry.ts';

interface LiveRemoteClient {
  ws: WebSocket;
  device: PairedRemoteDevice;
  role: 'ui' | 'phone_bridge';
  mode: RemoteStreamMode;
  paused: boolean;
  webrtcActive: boolean;
  rtcPeerId: string | null;
  fullscreen: boolean;
  zoom: number;
  rttMs: number;
  lastSentHash: string | null;
  forceNextFrame: boolean;
  inputTimestamps: number[];
  pendingMove: { x: number; y: number } | null;
  moveRunning: boolean;
  pointerGuard: RemotePointerGuard;
}

const MAX_WS_PAYLOAD_BYTES = 4 * 1024 * 1024;
const MAX_BUFFERED_BYTES_PER_CLIENT = 512_000;
const MAX_INPUT_EVENTS_PER_SEC = 28;
const PHONE_BRIDGE_PATHS = new Set([
  '/status',
  '/health',
  '/ui',
  '/screenshot',
  '/apps',
  '/browsers',
  '/tap',
  '/long_press',
  '/swipe',
  '/scroll',
  '/type',
  '/node_action',
  '/key',
  '/launch',
  '/open_url',
  '/wake',
  '/clipboard',
  '/stop',
]);

/**
 * Authenticated bidirectional WebSocket Live Stream & Instant Input Hub (`/api/remote/ws`).
 *
 * - Authenticates upgrades using single-use 15-second tickets (`POST /api/remote/sse-ticket`),
 *   so long-lived Bearer session tokens never appear in URLs.
 * - Runs a single shared adaptive capture loop ONLY while >= 1 unpaused phone client is
 *   connected (0% CPU when idle/disconnected).
 * - Pushes atomic binary JPEG frames ONLY when screen pixels actually change (0 bytes on static
 *   screens) and skips saturated sockets to prevent frame queueing lag.
 * - Accepts low-latency touch/mouse/drag/scroll/keyboard events and routes them through
 *   `runtime.executeTool('desktop_action', ...)` so safety policies & Hard Stop always apply.
 */
export class RemoteLiveStreamHub {
  private readonly runtime: OmniDeskRuntime;
  private readonly pairing: RemotePairingManager;
  private readonly wss: WebSocketServer;
  private readonly clients = new Set<LiveRemoteClient>();
  private readonly rtcPeersById = new Map<string, LiveRemoteClient>();
  private readonly pendingBridge = new Map<
    string,
    { resolve: (result: { status: number; body: string }) => void; timer: ReturnType<typeof setTimeout> }
  >();

  private loopTimer: ReturnType<typeof setTimeout> | null = null;
  private capturing = false;
  private frameSeq = 0;
  private lastImpulseMs = 0;
  private motionVelocity = 0;
  private unchangedStreak = 0;
  private lastCapturedBytes: Uint8Array | null = null;
  private lastCapturedHash: string | null = null;
  private disposed = false;

  private readonly onDeviceRevoked: (deviceId: string) => void;
  private readonly onDeviceRevived: (deviceId: string) => void;
  private readonly onRuntimeSse: (payload: { type: string; data: unknown }) => void;
  private readonly onHostRtcSignal: (signal: RtcHostToServerMessage) => void;

  constructor(options: { runtime: OmniDeskRuntime; pairing: RemotePairingManager }) {
    this.runtime = options.runtime;
    this.pairing = options.pairing;
    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: MAX_WS_PAYLOAD_BYTES,
    });
    setPhoneBridgeRelay((path, method, body) => this.relayPhoneBridge(path, method, body));

    this.onDeviceRevoked = (deviceId: string) => {
      for (const client of Array.from(this.clients)) {
        if (client.device.id === deviceId) {
          this.stopClientRtcPeer(client, 'revoked');
          this.sendJson(client.ws, { type: 'revoked', reason: 'Disconnected by host PC.' });
          try {
            client.ws.close(4001, 'Disconnected by host PC');
          } catch {
            // Ignore already closing
          }
          this.clients.delete(client);
        }
      }
      this.syncLoopState();
    };

    // Close stale half-open sockets with 4002 when a phone triggers 1-click Revive
    this.onDeviceRevived = (deviceId: string) => {
      for (const client of Array.from(this.clients)) {
        if (client.device.id === deviceId) {
          this.stopClientRtcPeer(client, 'revived');
          try {
            client.ws.close(4002, 'Session revived');
          } catch {
            // Ignore already closing
          }
          this.clients.delete(client);
        }
      }
      this.syncLoopState();
    };

    const forwardedEvents = new Set([
      'arbiter',
      'message',
      'actions',
      'action_event',
      'vision_stats',
      'screen_annotations',
      'ai_cursor',
      'control_target',
      'android_bridge',
      'phone_control',
      'task_lifecycle',
    ]);

    this.onRuntimeSse = ({ type, data }) => {
      if (type === 'settings' && data && typeof data === 'object') {
        const s = data as {
          noVision?: boolean;
          customAutomations?: unknown;
          voice?: { liveAutoDelegate?: unknown };
        };
        if (s.noVision) {
          for (const client of Array.from(this.clients)) {
            if (client.rtcPeerId) {
              this.stopClientRtcPeer(client, 'no_vision');
              this.sendJson(client.ws, {
                type: 'rtc_unavailable',
                reason: 'Screen preview is paused because No Vision mode is enabled on your PC.',
              });
            }
          }
        }
        if (this.clients.size > 0) {
          const payload = JSON.stringify({
            type: 'event',
            event: 'remote_settings',
            data: {
              noVision: Boolean(s.noVision),
              customAutomations: Array.isArray(s.customAutomations) ? s.customAutomations : [],
              liveAutoDelegate: Boolean(s.voice?.liveAutoDelegate),
            },
          });
          for (const client of this.clients) {
            if (client.ws.readyState === WebSocket.OPEN) {
              try {
                client.ws.send(payload);
              } catch {
                // Ignore transient send failure
              }
            }
          }
        }
        return;
      }
      if (type === 'providers' && data && typeof data === 'object' && this.clients.size > 0) {
        const pub = data as { activeModel?: unknown; activeProvider?: unknown };
        const payload = JSON.stringify({
          type: 'event',
          event: 'model',
          data: {
            activeModel: typeof pub.activeModel === 'string' ? pub.activeModel : '',
            activeProvider: typeof pub.activeProvider === 'string' ? pub.activeProvider : '',
          },
        });
        for (const client of this.clients) {
          if (client.ws.readyState === WebSocket.OPEN) {
            try {
              client.ws.send(payload);
            } catch {
              // Ignore transient send failure
            }
          }
        }
        return;
      }
      if (!forwardedEvents.has(type) || this.clients.size === 0) return;
      if (type === 'ai_cursor' || type === 'actions' || type === 'screen_annotations') {
        this.boostImpulse();
      }
      const payload = JSON.stringify({ type: 'event', event: type, data });
      for (const client of this.clients) {
        if (client.ws.readyState === WebSocket.OPEN) {
          try {
            client.ws.send(payload);
          } catch {
            // Ignore transient send failure
          }
        }
      }
    };

    this.onHostRtcSignal = (signal: RtcHostToServerMessage) => {
      const client = this.rtcPeersById.get(signal.peerId);
      if (!client || client.ws.readyState !== WebSocket.OPEN) return;

      if (signal.type === 'offer') {
        this.sendJson(client.ws, {
          type: 'rtc_offer',
          peerId: signal.peerId,
          sdp: signal.sdp,
        });
      } else if (signal.type === 'ice') {
        this.sendJson(client.ws, {
          type: 'rtc_ice',
          peerId: signal.peerId,
          candidate: signal.candidate,
        });
      } else if (signal.type === 'unavailable' || signal.type === 'closed') {
        client.webrtcActive = false;
        if (client.rtcPeerId === signal.peerId) {
          this.rtcPeersById.delete(signal.peerId);
          client.rtcPeerId = null;
        }
        client.forceNextFrame = true;
        this.sendJson(client.ws, {
          type: signal.type === 'unavailable' ? 'rtc_unavailable' : 'rtc_closed',
          peerId: signal.peerId,
          reason: signal.reason,
        });
        this.syncLoopState();
      }
    };

    this.pairing.on('device_revoked', this.onDeviceRevoked);
    this.pairing.on('device_revived', this.onDeviceRevived);
    this.runtime.on('sse', this.onRuntimeSse);
    this.runtime.on('rtc_host_signal', this.onHostRtcSignal);
  }

  /**
   * Handles an HTTP `upgrade` event for `/api/remote/ws?ticket=...`.
   * Returns `true` if this hub handled (or rejected) the upgrade path.
   */
  handleUpgrade(request: http.IncomingMessage, socket: Duplex, head: Buffer): boolean {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    } catch {
      return false;
    }

    if (parsedUrl.pathname !== '/api/remote/ws') {
      return false;
    }

    if (this.disposed || !this.pairing.isEnabled()) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return true;
    }

    const ticket = parsedUrl.searchParams.get('ticket') || '';
    const role: 'ui' | 'phone_bridge' =
      parsedUrl.searchParams.get('role') === 'phone_bridge' ? 'phone_bridge' : 'ui';
    const startPaused = role === 'phone_bridge' || parsedUrl.searchParams.get('paused') === '1';
    const device = this.pairing.consumeSseTicket(ticket);
    if (!device) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return true;
    }

    this.wss.handleUpgrade(request, socket, head, (ws) => {
      this.attachClient(ws, device, startPaused, role);
    });
    return true;
  }

  getClientCount(): number {
    return this.clients.size;
  }

  boostImpulse(): void {
    this.lastImpulseMs = Date.now();
    this.unchangedStreak = 0;
    if (this.getActiveStreamingClients().length > 0 && !this.capturing) {
      this.scheduleNextTick(35);
    }
  }

  private sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // Ignore send errors on closing socket
    }
  }

  private stopClientRtcPeer(client: LiveRemoteClient, reason = 'client_closed'): void {
    const peerId = client.rtcPeerId;
    client.webrtcActive = false;
    if (!peerId) return;
    client.rtcPeerId = null;
    this.rtcPeersById.delete(peerId);
    this.runtime.emit('sse', {
      type: 'rtc_signal',
      data: { type: 'peer_stop', peerId, reason },
    });
  }

  private attachClient(
    ws: WebSocket,
    device: PairedRemoteDevice,
    startPaused = false,
    role: 'ui' | 'phone_bridge' = 'ui',
  ): void {
    const client: LiveRemoteClient = {
      ws,
      device,
      role,
      mode: 'fluid',
      paused: role === 'phone_bridge' ? true : startPaused,
      webrtcActive: false,
      rtcPeerId: null,
      fullscreen: false,
      zoom: 1,
      rttMs: 0,
      lastSentHash: null,
      forceNextFrame: role !== 'phone_bridge' && !startPaused,
      inputTimestamps: [],
      pendingMove: null,
      moveRunning: false,
      pointerGuard: new RemotePointerGuard(),
    };

    this.clients.add(client);
    if (role === 'phone_bridge') {
      void this.runtime.refreshPhoneControlStatus();
    } else if (!startPaused) {
      this.boostImpulse();
    }

    this.sendJson(ws, {
      type: 'stream_hello',
      transport: 'ws',
      role,
      webrtcSupported: role !== 'phone_bridge',
      mode: client.mode,
      paused: client.paused,
      environment: this.runtime.windowsDriver.getRuntimeMode(),
      annotations: this.runtime.getActiveAnnotations(),
      controlTarget: this.runtime.getControlTargetState(),
      serverTimeMs: Date.now(),
    });

    ws.on('message', (raw: RawData, isBinary: boolean) => {
      if (isBinary) return;
      void this.handleClientMessage(client, raw.toString('utf8'));
    });

    const cleanupClient = (reason: string) => {
      if (client.pointerGuard.endDrag()) {
        void this.runtime.windowsDriver.releaseModifierKeys();
      }
      this.stopClientRtcPeer(client, reason);
      this.clients.delete(client);
      if (role === 'phone_bridge') {
        void this.runtime.refreshPhoneControlStatus();
      }
      this.syncLoopState();
    };

    ws.on('close', () => cleanupClient('ws_closed'));
    ws.on('error', () => cleanupClient('ws_error'));

    this.syncLoopState();
  }

  private checkInputRateLimit(client: LiveRemoteClient): boolean {
    const now = Date.now();
    client.inputTimestamps = client.inputTimestamps.filter((ts) => now - ts < 1000);
    if (client.inputTimestamps.length >= MAX_INPUT_EVENTS_PER_SEC) {
      return false;
    }
    client.inputTimestamps.push(now);
    return true;
  }

  private async handleClientMessage(client: LiveRemoteClient, text: string): Promise<void> {
    let msg: Record<string, unknown>;
    try {
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object') return;
      msg = parsed as Record<string, unknown>;
    } catch {
      return;
    }

    const type = typeof msg.type === 'string' ? msg.type : '';

    if (type === 'phone_bridge_response' && typeof msg.id === 'string') {
      const pending = this.pendingBridge.get(msg.id);
      if (!pending) return;
      this.pendingBridge.delete(msg.id);
      clearTimeout(pending.timer);
      pending.resolve({
        status: Number.isFinite(Number(msg.status)) ? Number(msg.status) : 502,
        body: typeof msg.body === 'string' ? msg.body : '',
      });
      return;
    }

    if (type === 'ping') {
      const clientTs = Number(msg.ts);
      if (Number.isFinite(msg.rttMs)) {
        client.rttMs = Math.max(0, Math.min(Number(msg.rttMs), 2000));
      }
      this.sendJson(client.ws, {
        type: 'pong',
        ts: Number.isFinite(clientTs) ? clientTs : Date.now(),
        serverTimeMs: Date.now(),
      });
      return;
    }

    if (type === 'stream_config') {
      const mode = msg.mode;
      if (mode === 'fluid' || mode === 'balanced' || mode === 'saver') {
        client.mode = mode;
      }
      if (typeof msg.paused === 'boolean') {
        client.paused = msg.paused;
      }
      if (typeof msg.webrtcActive === 'boolean') {
        client.webrtcActive = msg.webrtcActive;
        if (!msg.webrtcActive) {
          client.forceNextFrame = true;
          client.lastSentHash = null;
          this.boostImpulse();
        }
      }
      if (typeof msg.fullscreen === 'boolean') {
        if (msg.fullscreen !== client.fullscreen) {
          client.pointerGuard.markViewportChanged(Date.now());
        }
        client.fullscreen = msg.fullscreen;
      }
      if (typeof msg.zoom === 'number' && Number.isFinite(msg.zoom)) {
        const clampedZoom = Math.max(1, Math.min(msg.zoom, 4));
        if (Math.abs(clampedZoom - client.zoom) > 0.05) {
          client.pointerGuard.markViewportChanged(Date.now());
        }
        client.zoom = clampedZoom;
      }
      if (msg.forceFrame === true) {
        client.forceNextFrame = true;
        client.lastSentHash = null;
        this.boostImpulse();
      }
      this.syncLoopState();
      return;
    }

    if (type === 'cancel_drag') {
      client.pointerGuard.endDrag();
      await this.runtime.windowsDriver.releaseModifierKeys();
      this.sendJson(client.ws, { type: 'drag_canceled', ok: true });
      return;
    }

    if (type === 'swap_target') {
      const target = normalizeControlTarget(msg.target);
      if (target) {
        const state = this.runtime.setControlTarget(target, 'phone');
        this.sendJson(client.ws, { type: 'control_target', data: state });
      }
      return;
    }

    if (type === 'rtc_request') {
      const settings = this.runtime.getSettings();
      if (settings.noVision) {
        this.sendJson(client.ws, {
          type: 'rtc_unavailable',
          reason: 'Screen preview is paused because No Vision mode is enabled on your PC.',
        });
        return;
      }

      if (msg.mode === 'fluid' || msg.mode === 'balanced' || msg.mode === 'saver') {
        client.mode = msg.mode;
      }

      // Close any previous peer owned by this client before starting a new one
      if (client.rtcPeerId) {
        this.stopClientRtcPeer(client, 'renegotiate');
      }

      if (this.rtcPeersById.size >= MAX_RTC_PEERS_TOTAL) {
        this.sendJson(client.ws, {
          type: 'rtc_unavailable',
          reason: 'Maximum active WebRTC streams reached; using adaptive live canvas.',
        });
        return;
      }

      const peerId = `rtc_${crypto.randomBytes(9).toString('hex')}`;
      client.rtcPeerId = peerId;
      this.rtcPeersById.set(peerId, client);
      this.runtime.emit('sse', {
        type: 'rtc_signal',
        data: {
          type: 'peer_request',
          peerId,
          deviceLabel: client.device.label,
          mode: client.mode,
          rttMs: client.rttMs,
        },
      });
      return;
    }

    if (type === 'rtc_config') {
      if (msg.mode === 'fluid' || msg.mode === 'balanced' || msg.mode === 'saver') {
        client.mode = msg.mode;
        if (client.rtcPeerId) {
          this.runtime.emit('sse', {
            type: 'rtc_signal',
            data: {
              type: 'peer_config',
              peerId: client.rtcPeerId,
              mode: client.mode,
              rttMs: client.rttMs,
            },
          });
        }
      }
      return;
    }

    if (type === 'rtc_answer') {
      if (!client.rtcPeerId) return;
      const checked = validateRtcSdp(msg.sdp);
      if (!checked.ok) return;
      this.runtime.emit('sse', {
        type: 'rtc_signal',
        data: {
          type: 'peer_answer',
          peerId: client.rtcPeerId,
          sdp: checked.sdp,
        },
      });
      return;
    }

    if (type === 'rtc_ice') {
      if (!client.rtcPeerId) return;
      const checked = validateRtcIceCandidate(msg.candidate);
      if (!checked.ok) return;
      this.runtime.emit('sse', {
        type: 'rtc_signal',
        data: {
          type: 'peer_ice',
          peerId: client.rtcPeerId,
          candidate: checked.candidate,
        },
      });
      return;
    }

    if (type === 'rtc_stop') {
      this.stopClientRtcPeer(client, 'client_requested');
      client.forceNextFrame = true;
      this.syncLoopState();
      return;
    }

    if (type === 'input') {
      const seq = Number.isFinite(Number(msg.seq)) ? Number(msg.seq) : undefined;
      const validated = validateRemoteWsInput(msg);
      if (!validated.ok) {
        this.sendJson(client.ws, { type: 'input_ack', seq, ok: false, error: validated.error });
        return;
      }

      // Coalesce high-frequency pointer moves so we never pile up stale coordinates
      if (validated.input.action === 'move') {
        client.pendingMove = {
          x: Number(validated.input.args.x),
          y: Number(validated.input.args.y),
        };
        if (!client.moveRunning) {
          void this.drainPendingMove(client);
        }
        return;
      }

      if (
        validated.input.action === 'click' ||
        validated.input.action === 'double_click' ||
        validated.input.action === 'right_click'
      ) {
        const tapCheck = client.pointerGuard.shouldAcceptTap(Date.now());
        if (!tapCheck.allowed) {
          this.sendJson(client.ws, {
            type: 'input_ack',
            seq,
            ok: false,
            action: validated.input.action,
            error: tapCheck.reason,
          });
          return;
        }
      }

      if (!this.checkInputRateLimit(client)) {
        this.sendJson(client.ws, {
          type: 'input_ack',
          seq,
          ok: false,
          error: 'Too many remote input events per second.',
        });
        return;
      }

      const isDrag = validated.input.action === 'drag';
      if (isDrag) {
        client.pointerGuard.startDrag(Date.now());
      }

      this.boostImpulse();
      try {
        await this.runtime.executeTool('desktop_action', validated.input.args, {
          source: 'text_chat',
          hostName: `Phone Remote (${client.device.label})`,
        });
        if (isDrag) {
          client.pointerGuard.endDrag();
        }
        this.boostImpulse();
        this.sendJson(client.ws, {
          type: 'input_ack',
          seq,
          ok: true,
          action: validated.input.action,
        });
      } catch (err) {
        if (isDrag) {
          client.pointerGuard.endDrag();
          void this.runtime.windowsDriver.releaseModifierKeys();
        }
        this.sendJson(client.ws, {
          type: 'input_ack',
          seq,
          ok: false,
          action: validated.input.action,
          error: err instanceof Error ? err.message : 'Remote action blocked or failed.',
        });
      }
    }
  }

  private async drainPendingMove(client: LiveRemoteClient): Promise<void> {
    if (client.moveRunning) return;
    client.moveRunning = true;
    try {
      while (client.pendingMove && client.ws.readyState === WebSocket.OPEN) {
        const next = client.pendingMove;
        client.pendingMove = null;
        this.boostImpulse();
        try {
          await this.runtime.executeTool(
            'desktop_action',
            { action: 'move', x: next.x, y: next.y, coord_space: 'norm_1000' },
            {
              source: 'text_chat',
              hostName: `Phone Remote (${client.device.label})`,
            },
          );
        } catch {
          // Stop draining if blocked by policy or hard stop
          break;
        }
      }
    } finally {
      client.moveRunning = false;
    }
  }

  private getActiveStreamingClients(): LiveRemoteClient[] {
    const active: LiveRemoteClient[] = [];
    for (const c of this.clients) {
      if (c.ws.readyState === WebSocket.OPEN && !c.paused && !c.webrtcActive) {
        active.push(c);
      }
    }
    return active;
  }

  private resolveSharedCaptureParams(activeClients: LiveRemoteClient[]): {
    mode: RemoteStreamMode;
    maxWidth: number;
    jpegQuality: number;
    minRttMs: number;
  } {
    let bestMode: RemoteStreamMode = 'saver';
    let maxWidth = 800;
    let jpegQuality = 48;
    let minRttMs = Infinity;

    for (const c of activeClients) {
      if (c.mode === 'fluid') bestMode = 'fluid';
      else if (c.mode === 'balanced' && bestMode === 'saver') bestMode = 'balanced';

      const profile = resolveFluidPacingProfile(c.mode);
      const wantsHiRes = c.fullscreen || c.zoom > 1;
      const clientW = wantsHiRes ? Math.min(1280, profile.maxWidth + 160) : profile.maxWidth;
      const clientQ = wantsHiRes ? Math.min(72, profile.jpegQuality + 8) : profile.jpegQuality;
      maxWidth = Math.max(maxWidth, clientW);
      jpegQuality = Math.max(jpegQuality, clientQ);
      minRttMs = Math.min(minRttMs, c.rttMs);
    }

    return {
      mode: bestMode,
      maxWidth,
      jpegQuality,
      minRttMs: Number.isFinite(minRttMs) ? minRttMs : 0,
    };
  }

  private syncLoopState(): void {
    const active = this.getActiveStreamingClients();
    if (this.disposed || active.length === 0) {
      if (this.loopTimer) {
        clearTimeout(this.loopTimer);
        this.loopTimer = null;
      }
      return;
    }
    if (!this.loopTimer && !this.capturing) {
      this.scheduleNextTick(30);
    }
  }

  private scheduleNextTick(delayMs: number): void {
    if (this.disposed) return;
    if (this.loopTimer) {
      clearTimeout(this.loopTimer);
      this.loopTimer = null;
    }
    this.loopTimer = setTimeout(() => {
      this.loopTimer = null;
      void this.captureAndBroadcastTick();
    }, Math.max(25, Math.round(delayMs)));
  }

  private async captureAndBroadcastTick(): Promise<void> {
    if (this.disposed || this.capturing) return;
    const activeClients = this.getActiveStreamingClients();
    if (activeClients.length === 0) return;

    const settings = this.runtime.getSettings();
    if (settings.noVision) {
      for (const c of activeClients) {
        if (c.forceNextFrame) {
          c.forceNextFrame = false;
          this.sendJson(c.ws, {
            type: 'stream_notice',
            code: 'no_vision',
            message: 'Screen preview is paused because No Vision mode is enabled on your PC.',
          });
        }
      }
      this.scheduleNextTick(1500);
      return;
    }

    this.capturing = true;
    const shared = this.resolveSharedCaptureParams(activeClients);
    const profile = resolveFluidPacingProfile(shared.mode);

    try {
      const frame = await this.runtime.windowsDriver.captureRemoteFrame({
        maxWidth: shared.maxWidth,
        jpegQuality: shared.jpegQuality,
        noVision: settings.noVision,
        minCacheAgeMs: Math.max(40, Math.round(profile.minIntervalMs * 0.65)),
      });

      if (!frame) {
        this.unchangedStreak += 1;
        const locked = this.runtime.getSystemActivity().screenLocked;
        for (const c of activeClients) {
          if (c.forceNextFrame) {
            c.forceNextFrame = false;
            this.sendJson(c.ws, {
              type: 'stream_notice',
              code: locked ? 'screen_locked' : 'unavailable',
              message: locked
                ? 'PC screen is off or locked — chat and 1-click revive stay active until unlocked.'
                : 'Live screen preview is available when running on your Windows PC.',
            });
          }
        }
      } else {
        const hashChanged = frame.hash !== this.lastCapturedHash;
        let jpegBytes: Uint8Array | null = null;
        let deltaScore = 0;

        const anyForced = activeClients.some((c) => c.forceNextFrame || c.lastSentHash !== frame.hash);

        if (hashChanged || anyForced) {
          jpegBytes = Buffer.from(frame.base64, 'base64');
          deltaScore = hashChanged
            ? computeByteSignatureDelta(this.lastCapturedBytes, jpegBytes)
            : 0;
          this.lastCapturedBytes = jpegBytes;
          this.lastCapturedHash = frame.hash;
        }

        if (hashChanged && deltaScore > 0.005) {
          this.unchangedStreak = 0;
        } else {
          this.unchangedStreak += 1;
        }
        this.motionVelocity = updateMotionVelocity(this.motionVelocity, deltaScore);

        if (jpegBytes) {
          this.frameSeq += 1;
          const meta: RemoteLiveFrameMeta = {
            seq: this.frameSeq,
            width: frame.width,
            height: frame.height,
            activeWindow: frame.activeWindow,
            timestamp: frame.timestamp,
            hash: frame.hash,
            deltaScore: Number(deltaScore.toFixed(4)),
            mimeType: frame.mimeType,
          };
          const packet = encodeLiveFramePacket(meta, jpegBytes);

          for (const c of activeClients) {
            if (c.ws.readyState !== WebSocket.OPEN) continue;
            if (!c.forceNextFrame && c.lastSentHash === frame.hash) continue;
            if (c.ws.bufferedAmount > MAX_BUFFERED_BYTES_PER_CLIENT) {
              // Backpressure guard: drop stale frame rather than queuing lag
              continue;
            }
            try {
              c.ws.send(packet, { binary: true });
              c.lastSentHash = frame.hash;
              c.forceNextFrame = false;
            } catch {
              // Ignore transient send failure
            }
          }
        } else {
          // Track zero-byte skip in vision savings tracker
          this.runtime.visionTracker.recordCacheHit(
            this.lastCapturedBytes ? this.lastCapturedBytes.byteLength : 40_000,
          );
        }
      }
    } catch {
      this.unchangedStreak += 1;
    } finally {
      this.capturing = false;
      const stillActive = this.getActiveStreamingClients();
      if (!this.disposed && stillActive.length > 0) {
        const arbiter = this.runtime.arbiter.getState();
        const activeTask =
          arbiter.activeController === 'text_chat' ||
          arbiter.activeController === 'live_voice' ||
          arbiter.activeController === 'mcp_host';
        const nextDelay = computeFluidFrameIntervalMs({
          mode: shared.mode,
          motionVelocity: this.motionVelocity,
          msSinceLastImpulse: Date.now() - this.lastImpulseMs,
          unchangedStreak: this.unchangedStreak,
          rttMs: shared.minRttMs,
          activeTask,
        });
        this.scheduleNextTick(nextDelay);
      }
    }
  }

  private relayPhoneBridge(
    path: string,
    method: string,
    body?: string,
  ): Promise<{ status: number; body: string }> {
    if (!PHONE_BRIDGE_PATHS.has(path)) {
      return Promise.resolve({
        status: 400,
        body: JSON.stringify({ ok: false, error: 'Unsupported phone bridge path.' }),
      });
    }
    const openClients = Array.from(this.clients).filter((entry) => entry.ws.readyState === WebSocket.OPEN);
    // Prefer the persistent native background bridge WebSocket over the Activity WebView socket
    const client =
      openClients.find((entry) => entry.role === 'phone_bridge') ?? openClients[0];
    if (!client) {
      return Promise.resolve({
        status: 503,
        body: JSON.stringify({
          ok: false,
          error: 'Keep OmniDesk open on the phone so phone control can use the connected session.',
        }),
      });
    }
    const id = crypto.randomUUID();
    const timeoutMs = path === '/screenshot' ? 12_000 : 8_000;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pendingBridge.delete(id);
        resolve({
          status: 504,
          body: JSON.stringify({
            ok: false,
            error: 'The phone did not answer the control request. Keep OmniDesk open on the phone.',
          }),
        });
      }, timeoutMs);
      this.pendingBridge.set(id, { resolve, timer });
      this.sendJson(client.ws, {
        type: 'phone_bridge_request',
        id,
        path,
        method,
        body: body ?? '',
      });
    });
  }

  async close(): Promise<void> {
    this.disposed = true;
    setPhoneBridgeRelay(null);
    for (const pending of this.pendingBridge.values()) {
      clearTimeout(pending.timer);
      pending.resolve({
        status: 503,
        body: JSON.stringify({ ok: false, error: 'Phone Remote stopped.' }),
      });
    }
    this.pendingBridge.clear();
    if (this.loopTimer) {
      clearTimeout(this.loopTimer);
      this.loopTimer = null;
    }
    this.pairing.off('device_revoked', this.onDeviceRevoked);
    this.pairing.off('device_revived', this.onDeviceRevived);
    this.runtime.off('sse', this.onRuntimeSse);
    this.runtime.off('rtc_host_signal', this.onHostRtcSignal);

    for (const c of Array.from(this.clients)) {
      this.stopClientRtcPeer(c, 'server_shutdown');
      try {
        c.ws.close(1001, 'Server shutting down');
        c.ws.terminate();
      } catch {
        // Ignore
      }
    }
    this.clients.clear();
    this.rtcPeersById.clear();

    await new Promise<void>((resolve) => {
      this.wss.close(() => resolve());
    });
  }
}

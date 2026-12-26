import type http from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import type { OmniDeskRuntime } from '../core/runtime.ts';
import { attachLiveVoiceSession } from '../voice/live-voice-bridge.ts';
import type { RemotePairingManager } from './remote-pairing.ts';

const MAX_LIVE_PAYLOAD_BYTES = 512_000;

interface LiveRemoteSocket {
  ws: WebSocket;
  deviceId: string;
}

/**
 * Ticket-authenticated Gemini Live socket for the paired phone (`/api/remote/live`).
 * The desktop `/ws/live` route stays loopback-only. Phones present the same
 * single-use SSE ticket used by `/api/remote/ws`, so the session token never
 * appears in the WebSocket URL.
 */
export class RemoteLiveVoiceHub {
  private readonly runtime: OmniDeskRuntime;
  private readonly pairing: RemotePairingManager;
  private readonly wss: WebSocketServer;
  private readonly clients = new Set<LiveRemoteSocket>();
  private disposed = false;

  private readonly onDeviceRevoked: (deviceId: string) => void;
  private readonly onDeviceRevived: (deviceId: string) => void;

  constructor(options: { runtime: OmniDeskRuntime; pairing: RemotePairingManager }) {
    this.runtime = options.runtime;
    this.pairing = options.pairing;
    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: MAX_LIVE_PAYLOAD_BYTES,
    });
    this.onDeviceRevoked = (deviceId: string) => this.closeDevice(deviceId, 4001, 'Disconnected by host PC');
    this.onDeviceRevived = (deviceId: string) => this.closeDevice(deviceId, 4002, 'Session revived');
    this.pairing.on('device_revoked', this.onDeviceRevoked);
    this.pairing.on('device_revived', this.onDeviceRevived);
  }

  handleUpgrade(request: http.IncomingMessage, socket: Duplex, head: Buffer): boolean {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    } catch {
      return false;
    }

    if (parsedUrl.pathname !== '/api/remote/live') {
      return false;
    }

    if (this.disposed || !this.pairing.isEnabled()) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return true;
    }

    const ticket = parsedUrl.searchParams.get('ticket') || '';
    const device = this.pairing.consumeSseTicket(ticket);
    if (!device) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return true;
    }

    this.wss.handleUpgrade(request, socket, head, (ws) => {
      const client: LiveRemoteSocket = { ws, deviceId: device.id };
      this.clients.add(client);
      ws.once('close', () => {
        this.clients.delete(client);
      });
      void attachLiveVoiceSession(ws, this.runtime, undefined, { autoEnableVoice: true }).catch((err) => {
        if (ws.readyState === ws.OPEN) {
          ws.send(JSON.stringify({ type: 'error', message: err instanceof Error ? err.message : String(err) }));
          ws.close(1011, 'Voice bridge error');
        }
      });
    });
    return true;
  }

  getClientCount(): number {
    return this.clients.size;
  }

  async close(): Promise<void> {
    this.disposed = true;
    this.pairing.off('device_revoked', this.onDeviceRevoked);
    this.pairing.off('device_revived', this.onDeviceRevived);
    for (const client of Array.from(this.clients)) {
      try {
        client.ws.close(1001, 'Server shutting down');
        client.ws.terminate();
      } catch {
        // Ignore already closing sockets
      }
    }
    this.clients.clear();
    await new Promise<void>((resolve) => {
      this.wss.close(() => resolve());
    });
  }

  private closeDevice(deviceId: string, code: number, reason: string): void {
    for (const client of Array.from(this.clients)) {
      if (client.deviceId !== deviceId) continue;
      try {
        client.ws.close(code, reason);
      } catch {
        // Ignore already closing sockets
      }
      this.clients.delete(client);
    }
  }
}

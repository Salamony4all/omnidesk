import { useCallback, useEffect, useRef } from 'react';
import type { RemoteStreamMode } from '../../shared/types.ts';
import {
  buildDefaultRtcIceServers,
  resolveWebRtcEncodingParams,
  type WebRtcIceCandidatePayload,
} from '../../shared/webrtc-protocol.ts';

export interface HostRtcSignalEvent {
  type: 'peer_request' | 'peer_answer' | 'peer_ice' | 'peer_config' | 'peer_stop';
  peerId: string;
  deviceLabel?: string;
  mode?: RemoteStreamMode;
  rttMs?: number;
  sdp?: string;
  candidate?: WebRtcIceCandidatePayload;
  reason?: string;
}

interface ManagedPeer {
  pc: RTCPeerConnection;
  sender: RTCRtpSender | null;
  pendingIce: WebRtcIceCandidatePayload[];
}

async function postHostSignal(payload: Record<string, unknown>): Promise<void> {
  try {
    await fetch('/api/remote-admin/rtc-signal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    // Ignore transient network errors when server is shutting down
  }
}

async function applyEncodingParams(
  sender: RTCRtpSender | null,
  mode: RemoteStreamMode,
  rttMs = 0,
): Promise<void> {
  if (!sender || typeof sender.getParameters !== 'function') return;
  try {
    const profile = resolveWebRtcEncodingParams(mode, rttMs);
    const params = sender.getParameters();
    if (!params.encodings || params.encodings.length === 0) {
      params.encodings = [{}];
    }
    params.encodings[0].maxBitrate = profile.maxBitrateBps;
    params.encodings[0].maxFramerate = profile.maxFramerate;
    params.encodings[0].scaleResolutionDownBy = profile.scaleResolutionDownBy;
    (params as RTCRtpSendParameters & { degradationPreference?: string }).degradationPreference =
      profile.degradationPreference;
    await sender.setParameters(params);
  } catch {
    // Some browsers restrict subset of sender encoding parameters; keep default stream running
  }
}

/**
 * Host Desktop WebRTC Screen Broadcaster.
 *
 * Lazily opens ONE hardware-accelerated desktop MediaStream ONLY while >= 1 paired
 * phone requests live WebRTC video (0% GPU/CPU when idle), shares that stream across
 * peers, adapts bitrate/FPS mathematically per stream mode + RTT, and immediately
 * releases the capture stream when the last peer disconnects or NO_VISION is enabled.
 */
export function useHostWebRtcBroadcaster(options: { enabled: boolean; noVision: boolean }) {
  const { enabled, noVision } = options;
  const peersRef = useRef<Map<string, ManagedPeer>>(new Map());
  const sharedStreamRef = useRef<MediaStream | null>(null);
  const acquiringStreamRef = useRef<Promise<MediaStream> | null>(null);
  const enabledRef = useRef(enabled);
  const noVisionRef = useRef(noVision);

  enabledRef.current = enabled;
  noVisionRef.current = noVision;

  const stopSharedStreamIfIdle = useCallback(() => {
    if (peersRef.current.size > 0 || acquiringStreamRef.current) return;
    const stream = sharedStreamRef.current;
    sharedStreamRef.current = null;
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore
        }
      }
    }
  }, []);

  const teardownPeer = useCallback(
    (peerId: string, notifyRemote = false, reason?: string, keepSharedStream = false) => {
      const entry = peersRef.current.get(peerId);
      if (entry) {
        peersRef.current.delete(peerId);
        try {
          entry.pc.onicecandidate = null;
          entry.pc.onconnectionstatechange = null;
          entry.pc.close();
        } catch {
          // Ignore
        }
      }
      if (notifyRemote) {
        void postHostSignal({ type: 'closed', peerId, ...(reason ? { reason } : {}) });
      }
      if (!keepSharedStream) {
        stopSharedStreamIfIdle();
      }
    },
    [stopSharedStreamIfIdle],
  );

  const teardownAllPeers = useCallback(
    (reason: string) => {
      for (const peerId of Array.from(peersRef.current.keys())) {
        teardownPeer(peerId, true, reason);
      }
      stopSharedStreamIfIdle();
    },
    [teardownPeer, stopSharedStreamIfIdle],
  );

  useEffect(() => {
    if (!enabled || noVision) {
      teardownAllPeers(noVision ? 'No Vision mode enabled on host PC.' : 'Host broadcaster paused.');
    }
  }, [enabled, noVision, teardownAllPeers]);

  useEffect(() => {
    return () => {
      teardownAllPeers('Host console closed.');
    };
  }, [teardownAllPeers]);

  const acquireDesktopStream = useCallback(async (): Promise<MediaStream> => {
    const existing = sharedStreamRef.current;
    if (existing && existing.getVideoTracks().some((t) => t.readyState === 'live')) {
      return existing;
    }
    if (acquiringStreamRef.current) {
      return acquiringStreamRef.current;
    }

    const promise = (async () => {
      if (!navigator.mediaDevices?.getDisplayMedia) {
        throw new Error('Screen capture API is unavailable in this host runtime.');
      }
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: 30, max: 60 },
        },
        audio: false,
      });
      const [videoTrack] = stream.getVideoTracks();
      if (!videoTrack) {
        stream.getTracks().forEach((t) => t.stop());
        throw new Error('No video track returned by desktop capture.');
      }
      try {
        videoTrack.contentHint = 'detail';
      } catch {
        // Optional hint
      }
      videoTrack.onended = () => {
        sharedStreamRef.current = null;
        teardownAllPeers('Desktop screen capture ended.');
      };
      sharedStreamRef.current = stream;
      return stream;
    })().finally(() => {
      acquiringStreamRef.current = null;
    });

    acquiringStreamRef.current = promise;
    return promise;
  }, [teardownAllPeers]);

  const handleRtcSignal = useCallback(
    async (ev: HostRtcSignalEvent) => {
      if (!ev || typeof ev.peerId !== 'string') return;
      const { peerId } = ev;

      if (ev.type === 'peer_stop') {
        teardownPeer(peerId, false);
        return;
      }

      if (ev.type === 'peer_config') {
        const entry = peersRef.current.get(peerId);
        if (entry && ev.mode) {
          await applyEncodingParams(entry.sender, ev.mode, ev.rttMs ?? 0);
        }
        return;
      }

      if (ev.type === 'peer_answer') {
        const entry = peersRef.current.get(peerId);
        if (!entry || !ev.sdp) return;
        try {
          await entry.pc.setRemoteDescription({ type: 'answer', sdp: ev.sdp });
          const queued = entry.pendingIce.splice(0);
          for (const cand of queued) {
            await entry.pc.addIceCandidate(cand).catch(() => {});
          }
        } catch {
          teardownPeer(peerId, true, 'Invalid SDP answer from remote device.');
        }
        return;
      }

      if (ev.type === 'peer_ice') {
        const entry = peersRef.current.get(peerId);
        if (!entry || !ev.candidate) return;
        if (!entry.pc.remoteDescription) {
          entry.pendingIce.push(ev.candidate);
          return;
        }
        await entry.pc.addIceCandidate(ev.candidate).catch(() => {});
        return;
      }

      if (ev.type === 'peer_request') {
        if (!enabledRef.current || noVisionRef.current || typeof RTCPeerConnection === 'undefined') {
          await postHostSignal({
            type: 'unavailable',
            peerId,
            reason: noVisionRef.current
              ? 'No Vision privacy mode is enabled.'
              : 'Host WebRTC broadcaster is unavailable.',
          });
          return;
        }

        let stream: MediaStream;
        try {
          stream = await acquireDesktopStream();
        } catch {
          await postHostSignal({
            type: 'unavailable',
            peerId,
            reason: 'Desktop WebRTC capture unavailable; using adaptive live canvas.',
          });
          return;
        }

        // Replace any existing peer with the same ID without stopping the newly acquired stream
        if (peersRef.current.has(peerId)) {
          teardownPeer(peerId, false, undefined, true);
        }

        const pc = new RTCPeerConnection({
          iceServers: buildDefaultRtcIceServers(true),
        });
        const [videoTrack] = stream.getVideoTracks();
        const sender = videoTrack ? pc.addTrack(videoTrack, stream) : null;
        const entry: ManagedPeer = { pc, sender, pendingIce: [] };
        peersRef.current.set(peerId, entry);

        pc.onicecandidate = (iceEvent) => {
          if (iceEvent.candidate) {
            const json = iceEvent.candidate.toJSON();
            void postHostSignal({
              type: 'ice',
              peerId,
              candidate: {
                candidate: json.candidate ?? '',
                sdpMid: json.sdpMid ?? null,
                sdpMLineIndex: json.sdpMLineIndex ?? null,
                usernameFragment: json.usernameFragment ?? null,
              },
            });
          }
        };

        pc.onconnectionstatechange = () => {
          if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
            teardownPeer(peerId, true, 'WebRTC connection dropped.');
          }
        };

        try {
          await applyEncodingParams(sender, ev.mode ?? 'fluid', ev.rttMs ?? 0);
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          if (!offer.sdp) {
            throw new Error('Empty SDP offer.');
          }
          await postHostSignal({
            type: 'offer',
            peerId,
            sdp: offer.sdp,
          });
        } catch {
          teardownPeer(peerId, false);
          await postHostSignal({
            type: 'unavailable',
            peerId,
            reason: 'Unable to negotiate WebRTC offer.',
          });
        }
      }
    },
    [acquireDesktopStream, teardownPeer],
  );

  return { handleRtcSignal };
}

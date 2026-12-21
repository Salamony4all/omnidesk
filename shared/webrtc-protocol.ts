import type { RemoteStreamMode } from './types.ts';

export interface WebRtcEncodingProfile {
  maxBitrateBps: number;
  maxFramerate: number;
  scaleResolutionDownBy: number;
  maxWidth: number;
  maxHeight: number;
  degradationPreference: 'maintain-framerate' | 'balanced' | 'maintain-resolution';
}

export interface WebRtcIceCandidatePayload {
  candidate: string;
  sdpMid: string | null;
  sdpMLineIndex: number | null;
  usernameFragment?: string | null;
}

export type RtcClientToServerMessage =
  | { type: 'rtc_request'; mode?: RemoteStreamMode }
  | { type: 'rtc_config'; mode: RemoteStreamMode }
  | { type: 'rtc_answer'; peerId?: string; sdp: string }
  | { type: 'rtc_ice'; peerId?: string; candidate: WebRtcIceCandidatePayload }
  | { type: 'rtc_stop'; peerId?: string };

export type RtcHostToServerMessage =
  | { type: 'offer'; peerId: string; sdp: string }
  | { type: 'ice'; peerId: string; candidate: WebRtcIceCandidatePayload }
  | { type: 'unavailable'; peerId: string; reason?: string }
  | { type: 'closed'; peerId: string; reason?: string };

export const MAX_RTC_SDP_BYTES = 48_000;
export const MAX_RTC_ICE_CANDIDATE_BYTES = 2_048;
export const MAX_RTC_PEERS_TOTAL = 3;
export const RTC_CONNECT_TIMEOUT_MS = 4_500;

/**
 * Pure mathematical continuous bitrate & framerate adaptation for WebRTC screen video:
 *   - Uses smooth exponential decay on measured RTT so local LAN / Tailscale links
 *     enjoy crisp 45–60 FPS video while slower 4G/tunnel paths smoothly scale down
 *     bitrate without stalling or reconnecting.
 */
export function resolveWebRtcEncodingParams(
  mode: RemoteStreamMode,
  rttMs = 0,
): WebRtcEncodingProfile {
  const safeRtt = Math.max(0, Math.min(Number.isFinite(rttMs) ? rttMs : 0, 1200));
  // Smooth continuous congestion factor in [0.42, 1.0]: 1.0 on LAN (<30ms), decays smoothly on high RTT
  const congestionFactor =
    safeRtt <= 30 ? 1 : 0.42 + 0.58 * Math.exp(-(safeRtt - 30) / 260);

  if (mode === 'fluid') {
    const baseBitrate = 3_600_000;
    const baseFps = 45;
    return {
      maxBitrateBps: Math.round(baseBitrate * congestionFactor),
      maxFramerate: Math.max(24, Math.round(baseFps * Math.pow(congestionFactor, 0.45))),
      scaleResolutionDownBy: congestionFactor < 0.6 ? 1.25 : 1,
      maxWidth: 1600,
      maxHeight: 1080,
      degradationPreference: 'maintain-framerate',
    };
  }

  if (mode === 'saver') {
    const baseBitrate = 750_000;
    const baseFps = 18;
    return {
      maxBitrateBps: Math.round(baseBitrate * congestionFactor),
      maxFramerate: Math.max(10, Math.round(baseFps * Math.pow(congestionFactor, 0.4))),
      scaleResolutionDownBy: 1.5,
      maxWidth: 1024,
      maxHeight: 640,
      degradationPreference: 'balanced',
    };
  }

  // 'balanced'
  const baseBitrate = 1_900_000;
  const baseFps = 30;
  return {
    maxBitrateBps: Math.round(baseBitrate * congestionFactor),
    maxFramerate: Math.max(15, Math.round(baseFps * Math.pow(congestionFactor, 0.45))),
    scaleResolutionDownBy: congestionFactor < 0.55 ? 1.35 : 1.1,
    maxWidth: 1280,
    maxHeight: 800,
    degradationPreference: 'balanced',
  };
}

/**
 * Builds standard $0 WebRTC ICE configuration:
 * - On local loopback / private LAN / Tailscale links, host ICE candidates connect directly
 *   with zero external network calls; lightweight public STUN helps NAT traversal over 4G/5G.
 */
export function buildDefaultRtcIceServers(includePublicStun = true): RTCIceServer[] {
  if (!includePublicStun) return [];
  return [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
}

const PEER_ID_PATTERN = /^rtc_[a-zA-Z0-9_-]{8,48}$/;

export function isValidRtcPeerId(peerId: unknown): peerId is string {
  return typeof peerId === 'string' && PEER_ID_PATTERN.test(peerId);
}

export function validateRtcSdp(sdp: unknown): { ok: true; sdp: string } | { ok: false; error: string } {
  if (typeof sdp !== 'string') {
    return { ok: false, error: 'SDP payload must be a string.' };
  }
  if (sdp.length < 20 || sdp.length > MAX_RTC_SDP_BYTES) {
    return { ok: false, error: 'SDP payload length is out of bounds.' };
  }
  if (!sdp.trimStart().startsWith('v=0')) {
    return { ok: false, error: 'Invalid SDP header.' };
  }
  return { ok: true, sdp };
}

export function validateRtcIceCandidate(
  raw: unknown,
): { ok: true; candidate: WebRtcIceCandidatePayload } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'ICE candidate must be an object.' };
  }
  const obj = raw as Record<string, unknown>;
  const candidate = typeof obj.candidate === 'string' ? obj.candidate : '';
  if (candidate.length > MAX_RTC_ICE_CANDIDATE_BYTES) {
    return { ok: false, error: 'ICE candidate exceeds maximum length.' };
  }
  const sdpMid =
    obj.sdpMid === null || obj.sdpMid === undefined
      ? null
      : typeof obj.sdpMid === 'string' && obj.sdpMid.length <= 32
        ? obj.sdpMid
        : null;
  const sdpMLineIndex =
    obj.sdpMLineIndex === null || obj.sdpMLineIndex === undefined
      ? null
      : Number.isInteger(Number(obj.sdpMLineIndex)) &&
          Number(obj.sdpMLineIndex) >= 0 &&
          Number(obj.sdpMLineIndex) <= 16
        ? Number(obj.sdpMLineIndex)
        : null;
  const usernameFragment =
    typeof obj.usernameFragment === 'string' && obj.usernameFragment.length <= 64
      ? obj.usernameFragment
      : undefined;

  return {
    ok: true,
    candidate: {
      candidate,
      sdpMid,
      sdpMLineIndex,
      ...(usernameFragment !== undefined ? { usernameFragment } : {}),
    },
  };
}

export function validateHostRtcSignal(
  raw: unknown,
): { ok: true; signal: RtcHostToServerMessage } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Invalid WebRTC host signal payload.' };
  }
  const obj = raw as Record<string, unknown>;
  const type = typeof obj.type === 'string' ? obj.type : '';
  if (!isValidRtcPeerId(obj.peerId)) {
    return { ok: false, error: 'Invalid WebRTC peerId.' };
  }
  const peerId = obj.peerId;

  if (type === 'offer') {
    const sdpCheck = validateRtcSdp(obj.sdp);
    if (!sdpCheck.ok) return sdpCheck;
    return { ok: true, signal: { type: 'offer', peerId, sdp: sdpCheck.sdp } };
  }

  if (type === 'ice') {
    const iceCheck = validateRtcIceCandidate(obj.candidate);
    if (!iceCheck.ok) return iceCheck;
    return { ok: true, signal: { type: 'ice', peerId, candidate: iceCheck.candidate } };
  }

  if (type === 'unavailable' || type === 'closed') {
    const reason =
      typeof obj.reason === 'string'
        ? obj.reason.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 160)
        : undefined;
    return {
      ok: true,
      signal: { type, peerId, ...(reason ? { reason } : {}) },
    };
  }

  return { ok: false, error: `Unsupported host WebRTC signal type "${type}".` };
}

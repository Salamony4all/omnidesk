import crypto from 'node:crypto';

export type LiveScreenResolution = 'low' | 'high';

export const LIVE_VIDEO_TOKENS_PER_FRAME: Record<LiveScreenResolution, number> = {
  low: 66,
  high: 258,
};

export interface FrameGateConfig {
  /** Minimum milliseconds between transmitted frames (1000ms = 1 FPS Gemini Live cap). */
  minIntervalMs: number;
  /** Normalized L1 delta threshold in [0, 1] required to transmit a new frame. */
  changeThreshold: number;
  /** Resolution tier determining estimated token cost per transmitted frame. */
  resolution: LiveScreenResolution;
  /** Optional heartbeat refresh interval in ms (0 disables periodic unchanged refreshes). */
  heartbeatIntervalMs: number;
  /** Number of uniformly strided samples used to compute the algebraic L1 delta. */
  sampleCount: number;
}

export interface FrameGateDecision {
  shouldSend: boolean;
  reason: 'initial' | 'changed' | 'heartbeat' | 'throttled' | 'unchanged' | 'empty';
  deltaScore: number;
  stats: LiveScreenStats;
}

export interface LiveScreenStats {
  framesEvaluated: number;
  framesSent: number;
  framesSkipped: number;
  estimatedTokens: number;
  savedTokens: number;
  lastDelta: number;
  resolution: LiveScreenResolution;
}

export const DEFAULT_FRAME_GATE_CONFIG: FrameGateConfig = {
  minIntervalMs: 1000,
  changeThreshold: 0.025,
  resolution: 'low',
  heartbeatIntervalMs: 0,
  sampleCount: 1024,
};

/**
 * Extracts a fixed-length uniformly strided byte vector from a raw Buffer or base64 string.
 * Runs in O(sampleCount) time and zero image-decoder overhead.
 */
export function extractStridedVector(
  input: Buffer | Uint8Array | string,
  sampleCount = 1024,
): Uint8Array {
  const bytes =
    typeof input === 'string'
      ? Buffer.from(input.replace(/^data:[^;]+;base64,/, ''), 'base64')
      : input;
  if (bytes.length === 0) return new Uint8Array(0);

  const count = Math.max(16, Math.min(sampleCount, bytes.length));
  const out = new Uint8Array(count);
  // Skip small JPEG header preamble (~64 bytes) when buffer is large enough so we sample image payload
  const headerOffset = bytes.length > 512 ? 64 : 0;
  const usableLength = bytes.length - headerOffset;
  const step = usableLength / count;

  for (let i = 0; i < count; i++) {
    const idx = headerOffset + Math.min(usableLength - 1, Math.floor(i * step));
    out[i] = bytes[idx];
  }
  return out;
}

/**
 * Computes the normalized L1 distance between two equal-length byte vectors in [0, 1],
 * blending byte-magnitude difference with structural length ratio for variable-length JPEG frames.
 */
export function computeFrameDeltaScore(
  prevVec: Uint8Array,
  nextVec: Uint8Array,
  prevByteLength: number,
  nextByteLength: number,
): number {
  if (prevVec.length === 0 || nextVec.length === 0) return 1;
  const len = Math.min(prevVec.length, nextVec.length);
  let sumAbs = 0;
  for (let i = 0; i < len; i++) {
    sumAbs += Math.abs(prevVec[i] - nextVec[i]);
  }
  const l1Norm = sumAbs / (len * 255);
  const maxBytes = Math.max(prevByteLength, nextByteLength, 1);
  const sizeRatioDiff = Math.abs(prevByteLength - nextByteLength) / maxBytes;
  // Algebraic convex combination: 0.75 * L1_sample + 0.25 * size_delta
  return Math.min(1, Number((0.75 * l1Norm + 0.25 * sizeRatioDiff).toFixed(4)));
}

/**
 * Pure stateful diff-gating controller for Gemini Live video streaming.
 * Suppresses static/unchanged frames locally (0 tokens) and enforces the 1 FPS cap.
 */
export class AdaptiveFrameGate {
  private config: FrameGateConfig;
  private lastHash: string | null = null;
  private lastVector: Uint8Array | null = null;
  private lastByteLength = 0;
  private lastSentAtMs = 0;
  private framesEvaluated = 0;
  private framesSent = 0;
  private framesSkipped = 0;
  private lastDelta = 0;

  constructor(partial: Partial<FrameGateConfig> = {}) {
    this.config = {
      ...DEFAULT_FRAME_GATE_CONFIG,
      ...partial,
      minIntervalMs: Math.max(250, Number(partial.minIntervalMs ?? DEFAULT_FRAME_GATE_CONFIG.minIntervalMs)),
      changeThreshold: Math.min(
        Math.max(Number(partial.changeThreshold ?? DEFAULT_FRAME_GATE_CONFIG.changeThreshold), 0.001),
        0.5,
      ),
      heartbeatIntervalMs: Math.max(0, Number(partial.heartbeatIntervalMs ?? 0)),
      sampleCount: Math.max(32, Number(partial.sampleCount ?? DEFAULT_FRAME_GATE_CONFIG.sampleCount)),
    };
  }

  updateConfig(partial: Partial<FrameGateConfig>): void {
    this.config = {
      ...this.config,
      ...partial,
      minIntervalMs: Math.max(250, Number(partial.minIntervalMs ?? this.config.minIntervalMs)),
      changeThreshold: Math.min(
        Math.max(Number(partial.changeThreshold ?? this.config.changeThreshold), 0.001),
        0.5,
      ),
    };
  }

  reset(): void {
    this.lastHash = null;
    this.lastVector = null;
    this.lastByteLength = 0;
    this.lastSentAtMs = 0;
    this.framesEvaluated = 0;
    this.framesSent = 0;
    this.framesSkipped = 0;
    this.lastDelta = 0;
  }

  getStats(): LiveScreenStats {
    const tokensPerFrame = LIVE_VIDEO_TOKENS_PER_FRAME[this.config.resolution];
    return {
      framesEvaluated: this.framesEvaluated,
      framesSent: this.framesSent,
      framesSkipped: this.framesSkipped,
      estimatedTokens: this.framesSent * tokensPerFrame,
      savedTokens: this.framesSkipped * tokensPerFrame,
      lastDelta: this.lastDelta,
      resolution: this.config.resolution,
    };
  }

  evaluate(frameData: Buffer | Uint8Array | string, nowMs = Date.now()): FrameGateDecision {
    const rawBytes =
      typeof frameData === 'string'
        ? Buffer.from(frameData.replace(/^data:[^;]+;base64,/, ''), 'base64')
        : frameData;

    if (rawBytes.length === 0) {
      return {
        shouldSend: false,
        reason: 'empty',
        deltaScore: 0,
        stats: this.getStats(),
      };
    }

    this.framesEvaluated += 1;

    // Enforce 1 FPS (or configured minIntervalMs) ceiling
    if (this.lastSentAtMs > 0 && nowMs - this.lastSentAtMs < this.config.minIntervalMs) {
      this.framesSkipped += 1;
      return {
        shouldSend: false,
        reason: 'throttled',
        deltaScore: 0,
        stats: this.getStats(),
      };
    }

    const hash = crypto.createHash('sha1').update(rawBytes).digest('hex');

    // Fast path: bit-for-bit identical frame
    if (this.lastHash && hash === this.lastHash) {
      const heartbeatDue =
        this.config.heartbeatIntervalMs > 0 &&
        nowMs - this.lastSentAtMs >= this.config.heartbeatIntervalMs;
      if (heartbeatDue) {
        this.lastSentAtMs = nowMs;
        this.framesSent += 1;
        this.lastDelta = 0;
        return {
          shouldSend: true,
          reason: 'heartbeat',
          deltaScore: 0,
          stats: this.getStats(),
        };
      }
      this.framesSkipped += 1;
      this.lastDelta = 0;
      return {
        shouldSend: false,
        reason: 'unchanged',
        deltaScore: 0,
        stats: this.getStats(),
      };
    }

    const vec = extractStridedVector(rawBytes, this.config.sampleCount);

    // First frame always transmits immediately
    if (!this.lastVector) {
      this.lastHash = hash;
      this.lastVector = vec;
      this.lastByteLength = rawBytes.length;
      this.lastSentAtMs = nowMs;
      this.framesSent += 1;
      this.lastDelta = 1;
      return {
        shouldSend: true,
        reason: 'initial',
        deltaScore: 1,
        stats: this.getStats(),
      };
    }

    const deltaScore = computeFrameDeltaScore(
      this.lastVector,
      vec,
      this.lastByteLength,
      rawBytes.length,
    );
    this.lastDelta = deltaScore;

    if (deltaScore >= this.config.changeThreshold) {
      this.lastHash = hash;
      this.lastVector = vec;
      this.lastByteLength = rawBytes.length;
      this.lastSentAtMs = nowMs;
      this.framesSent += 1;
      return {
        shouldSend: true,
        reason: 'changed',
        deltaScore,
        stats: this.getStats(),
      };
    }

    const heartbeatDue =
      this.config.heartbeatIntervalMs > 0 &&
      nowMs - this.lastSentAtMs >= this.config.heartbeatIntervalMs;
    if (heartbeatDue) {
      this.lastHash = hash;
      this.lastVector = vec;
      this.lastByteLength = rawBytes.length;
      this.lastSentAtMs = nowMs;
      this.framesSent += 1;
      return {
        shouldSend: true,
        reason: 'heartbeat',
        deltaScore,
        stats: this.getStats(),
      };
    }

    this.framesSkipped += 1;
    return {
      shouldSend: false,
      reason: 'unchanged',
      deltaScore,
      stats: this.getStats(),
    };
  }
}

/**
 * Pure cubic Bezier parametric curve generator B(t) for smooth fluid mouse drags
 * and hover trajectories (prevents jarring coordinate teleports).
 */
export function computeCubicBezierTrajectory(params: {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  steps?: number;
  curvature?: number;
}): Array<{ x: number; y: number }> {
  const steps = Math.max(2, Math.min(48, Math.round(params.steps ?? 16)));
  const dx = params.endX - params.startX;
  const dy = params.endY - params.startY;
  const dist = Math.hypot(dx, dy);
  const curvature = params.curvature ?? 0.08;

  // Normal vector perpendicular to chord for gentle organic arc
  const nx = dist > 0 ? -dy / dist : 0;
  const ny = dist > 0 ? dx / dist : 0;
  const arcOffset = Math.min(40, dist * curvature);

  const p0x = params.startX;
  const p0y = params.startY;
  const p1x = p0x + dx * 0.33 + nx * arcOffset;
  const p1y = p0y + dy * 0.33 + ny * arcOffset;
  const p2x = p0x + dx * 0.67 + nx * arcOffset * 0.5;
  const p2y = p0y + dy * 0.67 + ny * arcOffset * 0.5;
  const p3x = params.endX;
  const p3y = params.endY;

  const points: Array<{ x: number; y: number }> = [];
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    // Smoothstep easing t = u^2 * (3 - 2u) for natural acceleration/deceleration
    const t = u * u * (3 - 2 * u);
    const mt = 1 - t;
    const x =
      mt * mt * mt * p0x +
      3 * mt * mt * t * p1x +
      3 * mt * t * t * p2x +
      t * t * t * p3x;
    const y =
      mt * mt * mt * p0y +
      3 * mt * mt * t * p1y +
      3 * mt * t * t * p2y +
      t * t * t * p3y;
    points.push({ x: Math.round(x), y: Math.round(y) });
  }
  return points;
}

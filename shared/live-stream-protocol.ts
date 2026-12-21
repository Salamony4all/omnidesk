import type {
  RemoteLiveFrameMeta,
  RemoteStreamMode,
  ScreenAnnotation,
  ScreenAnnotationKind,
} from './types.ts';

export interface FluidPacingInput {
  mode: RemoteStreamMode;
  /** Exponential moving average of normalized visual motion delta in [0, 1]. */
  motionVelocity: number;
  /** Milliseconds elapsed since the last user touch/key/AI action impulse. */
  msSinceLastImpulse: number;
  /** Consecutive unchanged frames observed. */
  unchangedStreak: number;
  /** Estimated round-trip latency in ms (0 when unknown/local). */
  rttMs: number;
  /** Whether an AI task is currently running. */
  activeTask: boolean;
}

export interface FluidPacingProfile {
  minIntervalMs: number;
  maxIntervalMs: number;
  tauImpulseMs: number;
  maxWidth: number;
  jpegQuality: number;
}

/**
 * Pure mathematical parameterization of each live stream quality profile.
 * Intervals interpolate continuously via exponential energy decay instead of
 * coarse hard-coded step tables.
 */
export function resolveFluidPacingProfile(mode: RemoteStreamMode): FluidPacingProfile {
  if (mode === 'fluid') {
    return {
      minIntervalMs: 70,
      maxIntervalMs: 900,
      tauImpulseMs: 2600,
      maxWidth: 1120,
      jpegQuality: 62,
    };
  }
  if (mode === 'saver') {
    return {
      minIntervalMs: 260,
      maxIntervalMs: 2200,
      tauImpulseMs: 1800,
      maxWidth: 800,
      jpegQuality: 48,
    };
  }
  return {
    minIntervalMs: 120,
    maxIntervalMs: 1400,
    tauImpulseMs: 2200,
    maxWidth: 960,
    jpegQuality: 58,
  };
}

/**
 * Updates exponential moving motion velocity:
 *   v_t = alpha * clamp(delta, 0, 1) + (1 - alpha) * v_{t-1}
 */
export function updateMotionVelocity(
  prevVelocity: number,
  frameDelta: number,
  alpha = 0.45,
): number {
  const a = Math.min(Math.max(alpha, 0.05), 0.95);
  const d = Math.min(Math.max(Number.isFinite(frameDelta) ? frameDelta : 0, 0), 1);
  const prev = Math.min(Math.max(Number.isFinite(prevVelocity) ? prevVelocity : 0, 0), 1);
  return a * d + (1 - a) * prev;
}

/**
 * Continuous exponential-energy frame pacing formula:
 *   E_impulse = exp(-msSinceLastImpulse / tau)
 *   E_motion  = min(1, motionVelocity * 4)
 *   E_task    = activeTask ? 0.55 : 0
 *   E_idle    = exp(-unchangedStreak / 3.5)
 *   activity  = clamp(max(E_impulse, E_motion, E_task) * 0.8 + E_idle * 0.2, 0, 1)
 *   interval  = minMs + (maxMs - minMs) * (1 - activity)^1.5 + rttBackpressure
 */
export function computeFluidFrameIntervalMs(input: FluidPacingInput): number {
  const profile = resolveFluidPacingProfile(input.mode);
  const dt = Math.max(0, Number.isFinite(input.msSinceLastImpulse) ? input.msSinceLastImpulse : 1e9);
  const impulseEnergy = Math.exp(-dt / profile.tauImpulseMs);
  const motionEnergy = Math.min(
    1,
    Math.max(0, (Number.isFinite(input.motionVelocity) ? input.motionVelocity : 0) * 4),
  );
  const taskEnergy = input.activeTask ? 0.55 : 0;
  const streak = Math.max(0, Number.isFinite(input.unchangedStreak) ? input.unchangedStreak : 0);
  const idleDecay = Math.exp(-streak / 3.5);

  const combined = Math.min(
    1,
    Math.max(0, Math.max(impulseEnergy, motionEnergy, taskEnergy) * 0.82 + idleDecay * 0.18),
  );

  const rawInterval =
    profile.minIntervalMs +
    (profile.maxIntervalMs - profile.minIntervalMs) * Math.pow(1 - combined, 1.5);

  // Smooth RTT backpressure so high-latency mobile/tunnel links never build a stale frame queue
  const safeRtt = Math.max(0, Math.min(Number.isFinite(input.rttMs) ? input.rttMs : 0, 1200));
  const rttFloor = safeRtt > 80 ? safeRtt * 0.65 : 0;

  return Math.round(Math.min(profile.maxIntervalMs, Math.max(profile.minIntervalMs, rawInterval, rttFloor)));
}

/**
 * Computes a fast normalized byte-signature delta in [0, 1] between two frames
 * by sampling evenly spaced points across the payload buffers (O(K), K=64).
 * Returns 0 for identical buffers, > 0 proportional to visual/encoded change.
 */
export function computeByteSignatureDelta(
  prev: Uint8Array | null,
  next: Uint8Array,
  sampleCount = 64,
): number {
  if (!prev || prev.byteLength === 0 || next.byteLength === 0) return 1;
  const lenRatio =
    Math.abs(prev.byteLength - next.byteLength) / Math.max(prev.byteLength, next.byteLength);
  if (lenRatio >= 0.35) return Math.min(1, 0.5 + lenRatio * 0.5);

  const k = Math.max(8, Math.min(sampleCount, Math.min(prev.byteLength, next.byteLength)));
  let acc = 0;
  for (let i = 0; i < k; i += 1) {
    const idxPrev = Math.floor((i * (prev.byteLength - 1)) / Math.max(1, k - 1));
    const idxNext = Math.floor((i * (next.byteLength - 1)) / Math.max(1, k - 1));
    acc += Math.abs(prev[idxPrev] - next[idxNext]) / 255;
  }
  const meanByteDiff = acc / k;
  return Math.min(1, meanByteDiff * 0.75 + lenRatio * 0.5);
}

export interface PixelSettleState {
  sawVisualChange: boolean;
  stableSamples: number;
  lastHash: string | null;
  elapsedMs: number;
}

export interface PixelSettleDecision {
  settled: boolean;
  reason: 'visual_settled' | 'max_wait_reached' | 'still_animating' | 'awaiting_change';
  nextState: PixelSettleState;
}

/**
 * Pure pixel-settle state machine used to replace blind post-click sleeps:
 * once a visual change appears (hash differs from initial), waits for
 * `requiredStableSamples` consecutive identical/sub-threshold frames, then
 * immediately reports `settled = true`.
 */
export function evaluatePixelSettleStep(params: {
  state: PixelSettleState;
  currentHash: string;
  deltaScore: number;
  stepElapsedMs: number;
  maxWaitMs: number;
  minWaitMs?: number;
  requiredStableSamples?: number;
  settleDeltaThreshold?: number;
}): PixelSettleDecision {
  const minWaitMs = params.minWaitMs ?? 60;
  const requiredStable = params.requiredStableSamples ?? 2;
  const threshold = params.settleDeltaThreshold ?? 0.015;
  const elapsedMs = Math.max(0, params.stepElapsedMs);

  const hashChanged =
    params.state.lastHash !== null && params.currentHash !== params.state.lastHash;
  const sawVisualChange =
    params.state.sawVisualChange || hashChanged || params.deltaScore >= threshold;

  const isCurrentlyStable = !hashChanged || params.deltaScore < threshold;
  const stableSamples = sawVisualChange
    ? isCurrentlyStable
      ? params.state.stableSamples + 1
      : 0
    : params.state.stableSamples;

  const nextState: PixelSettleState = {
    sawVisualChange,
    stableSamples,
    lastHash: params.currentHash,
    elapsedMs,
  };

  if (sawVisualChange && stableSamples >= requiredStable && elapsedMs >= minWaitMs) {
    return { settled: true, reason: 'visual_settled', nextState };
  }

  if (elapsedMs >= params.maxWaitMs) {
    return { settled: true, reason: 'max_wait_reached', nextState };
  }

  return {
    settled: false,
    reason: sawVisualChange ? 'still_animating' : 'awaiting_change',
    nextState,
  };
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/**
 * Packs frame metadata + raw JPEG bytes into one atomic binary WebSocket frame:
 *   [4-byte big-endian uint32 headerByteLength][UTF-8 JSON header][raw JPEG bytes]
 */
export function encodeLiveFramePacket(
  meta: RemoteLiveFrameMeta,
  jpegBytes: Uint8Array,
): Uint8Array {
  const headerBytes = textEncoder.encode(JSON.stringify(meta));
  const packet = new Uint8Array(4 + headerBytes.byteLength + jpegBytes.byteLength);
  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  view.setUint32(0, headerBytes.byteLength, false);
  packet.set(headerBytes, 4);
  packet.set(jpegBytes, 4 + headerBytes.byteLength);
  return packet;
}

/**
 * Decodes an atomic binary WebSocket frame back into `{ meta, jpegBytes }`.
 * Returns `null` if the packet is truncated or malformed.
 */
export function decodeLiveFramePacket(
  buffer: ArrayBuffer | Uint8Array,
): { meta: RemoteLiveFrameMeta; jpegBytes: Uint8Array } | null {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.byteLength < 8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerLen = view.getUint32(0, false);
  if (headerLen === 0 || headerLen > 16_384 || 4 + headerLen >= bytes.byteLength) {
    return null;
  }
  try {
    const headerSlice = bytes.subarray(4, 4 + headerLen);
    const meta = JSON.parse(textDecoder.decode(headerSlice)) as RemoteLiveFrameMeta;
    if (!meta || typeof meta.seq !== 'number' || typeof meta.width !== 'number') {
      return null;
    }
    const jpegBytes = bytes.subarray(4 + headerLen);
    return { meta, jpegBytes };
  } catch {
    return null;
  }
}

export type RemoteWsInputAction =
  | 'click'
  | 'double_click'
  | 'right_click'
  | 'move'
  | 'drag'
  | 'scroll'
  | 'type'
  | 'hotkey';

export interface ValidatedRemoteWsInput {
  action: RemoteWsInputAction;
  args: Record<string, unknown>;
}

const ALLOWED_WS_INPUT_ACTIONS = new Set<RemoteWsInputAction>([
  'click',
  'double_click',
  'right_click',
  'move',
  'drag',
  'scroll',
  'type',
  'hotkey',
]);

/**
 * Strictly validates and bounds an untrusted WebSocket input payload before
 * dispatching it to `runtime.executeTool('desktop_action', ...)`.
 */
export function validateRemoteWsInput(
  raw: Record<string, unknown>,
): { ok: true; input: ValidatedRemoteWsInput } | { ok: false; error: string } {
  const action = typeof raw.action === 'string' ? (raw.action as RemoteWsInputAction) : null;
  if (!action || !ALLOWED_WS_INPUT_ACTIONS.has(action)) {
    return { ok: false, error: `Unsupported remote input action "${String(raw.action || '')}".` };
  }

  const args: Record<string, unknown> = { action };

  if (
    action === 'click' ||
    action === 'double_click' ||
    action === 'right_click' ||
    action === 'move'
  ) {
    const x = Number(raw.x);
    const y = Number(raw.y);
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1000 || y < 0 || y > 1000) {
      return { ok: false, error: 'Coordinates must be normalized between 0 and 1000.' };
    }
    args.x = Math.round(x);
    args.y = Math.round(y);
    args.coord_space = 'norm_1000';
  } else if (action === 'drag') {
    const x = Number(raw.x);
    const y = Number(raw.y);
    const toX = Number(raw.toX ?? raw.to_x);
    const toY = Number(raw.toY ?? raw.to_y);
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(toX) ||
      !Number.isFinite(toY) ||
      x < 0 ||
      x > 1000 ||
      y < 0 ||
      y > 1000 ||
      toX < 0 ||
      toX > 1000 ||
      toY < 0 ||
      toY > 1000
    ) {
      return { ok: false, error: 'Drag coordinates must be normalized between 0 and 1000.' };
    }
    args.x = Math.round(x);
    args.y = Math.round(y);
    args.to_x = Math.round(toX);
    args.to_y = Math.round(toY);
    args.coord_space = 'norm_1000';
  } else if (action === 'scroll') {
    const delta = Number(raw.delta ?? -3);
    if (!Number.isFinite(delta)) {
      return { ok: false, error: 'Invalid scroll delta.' };
    }
    args.delta = Math.min(Math.max(Math.round(delta), -10), 10);
    if (raw.x !== undefined && raw.y !== undefined) {
      const x = Number(raw.x);
      const y = Number(raw.y);
      if (Number.isFinite(x) && Number.isFinite(y) && x >= 0 && x <= 1000 && y >= 0 && y <= 1000) {
        args.x = Math.round(x);
        args.y = Math.round(y);
        args.coord_space = 'norm_1000';
      }
    }
  } else if (action === 'type') {
    const text = typeof raw.text === 'string' ? raw.text : '';
    if (!text || text.length > 500) {
      return { ok: false, error: 'Text must be between 1 and 500 characters.' };
    }
    args.text = text;
  } else if (action === 'hotkey') {
    const keys = typeof raw.keys === 'string' ? raw.keys.trim() : '';
    if (!keys || keys.length > 40) {
      return { ok: false, error: 'Invalid hotkey.' };
    }
    args.keys = keys;
  }

  return { ok: true, input: { action, args } };
}

const ALLOWED_ANNOTATION_KINDS = new Set<ScreenAnnotationKind>([
  'circle',
  'box',
  'arrow',
  'callout',
]);
const ALLOWED_ANNOTATION_COLORS = new Set(['indigo', 'emerald', 'amber', 'rose', 'sky']);

/**
 * Sanitizes and bounds visual screen annotations (Skydive Guide Mode / callouts)
 * so untrusted coordinates, HTML strings, or runaway durations are never rendered.
 */
export function sanitizeScreenAnnotations(
  rawList: unknown,
  nowMs = Date.now(),
): ScreenAnnotation[] {
  if (!Array.isArray(rawList)) return [];
  const out: ScreenAnnotation[] = [];

  for (let i = 0; i < Math.min(rawList.length, 8); i += 1) {
    const item = rawList[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const kind =
      typeof obj.kind === 'string' && ALLOWED_ANNOTATION_KINDS.has(obj.kind as ScreenAnnotationKind)
        ? (obj.kind as ScreenAnnotationKind)
        : 'circle';

    const x = Number(obj.x);
    const y = Number(obj.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const clampedX = Math.round(Math.min(Math.max(x, 0), 1000));
    const clampedY = Math.round(Math.min(Math.max(y, 0), 1000));

    const width =
      obj.width !== undefined && Number.isFinite(Number(obj.width))
        ? Math.round(Math.min(Math.max(Number(obj.width), 16), 1000))
        : undefined;
    const height =
      obj.height !== undefined && Number.isFinite(Number(obj.height))
        ? Math.round(Math.min(Math.max(Number(obj.height), 16), 1000))
        : undefined;
    const toX =
      obj.toX !== undefined || obj.to_x !== undefined
        ? Number(obj.toX ?? obj.to_x)
        : undefined;
    const toY =
      obj.toY !== undefined || obj.to_y !== undefined
        ? Number(obj.toY ?? obj.to_y)
        : undefined;

    const cleanLabel =
      typeof obj.label === 'string'
        ? obj.label.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 80)
        : undefined;

    const rawColor = typeof obj.color === 'string' ? obj.color.toLowerCase() : 'indigo';
    const color = (
      ALLOWED_ANNOTATION_COLORS.has(rawColor) ? rawColor : 'indigo'
    ) as ScreenAnnotation['color'];

    const rawDur = Number(obj.durationMs ?? obj.duration_ms ?? 4500);
    const durationMs = Number.isFinite(rawDur)
      ? Math.round(Math.min(Math.max(rawDur, 600), 15_000))
      : 4500;

    out.push({
      id: `ann_${nowMs}_${i}`,
      kind,
      x: clampedX,
      y: clampedY,
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
      ...(toX !== undefined && Number.isFinite(toX)
        ? { toX: Math.round(Math.min(Math.max(toX, 0), 1000)) }
        : {}),
      ...(toY !== undefined && Number.isFinite(toY)
        ? { toY: Math.round(Math.min(Math.max(toY, 0), 1000)) }
        : {}),
      ...(cleanLabel ? { label: cleanLabel } : {}),
      color,
      durationMs,
      createdAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(nowMs + durationMs).toISOString(),
    });
  }

  return out;
}

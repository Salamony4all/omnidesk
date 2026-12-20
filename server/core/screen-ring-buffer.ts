import type { DesktopSnapshot, WindowInfo } from '../../shared/types.ts';
import { AdaptiveFrameGate } from '../voice/frame-diff-gate.ts';

export interface RollingScreenFrame {
  id: string;
  capturedAt: string;
  capturedAtMs: number;
  activeWindow: string;
  windows: WindowInfo[];
  resolution: { width: number; height: number };
  virtualBounds?: { x: number; y: number; width: number; height: number };
  screenshotDataUrl: string;
  screenshotSize?: { width: number; height: number };
  deltaScore: number;
}

export interface ScreenRingBufferConfig {
  /** Max changed keyframes held in RAM at once (default 4, clamped 2..8). */
  maxFrames: number;
  /** Max frame age in ms before automatic RAM eviction (default 45s). */
  maxAgeMs: number;
  /** Minimum diff score required to retain a new keyframe (0 idle tokens). */
  changeThreshold: number;
  /** Minimum interval in ms between retained frames. */
  minIntervalMs: number;
}

export interface ScreenBufferStatus {
  frameCount: number;
  maxFrames: number;
  lastCapturedAt: string | null;
  framesEvaluated: number;
  framesSkippedIdle: number;
  estimatedMemoryKb: number;
}

export interface PromptScreenContextSelection {
  /** Latest frame (if fresh/available), always at most 1 for normal prompts. */
  latestFrame: RollingScreenFrame | null;
  /** Older changed keyframes (0 for normal prompts, up to 2 for temporal history prompts). */
  priorFrames: RollingScreenFrame[];
  /** True if temporal history phrasing triggered multi-frame recall. */
  usedTemporalHistory: boolean;
  /** Concise chronological window timeline text (safe for untrusted screen data). */
  timelineText: string;
}

const DEFAULT_BUFFER_CONFIG: ScreenRingBufferConfig = {
  maxFrames: 4,
  maxAgeMs: 45_000,
  changeThreshold: 0.03,
  minIntervalMs: 1500,
};

const TEMPORAL_HISTORY_PATTERNS: RegExp[] = [
  /\bwhat\s+just\s+(happened|popped|flashed|appeared|closed|crashed|changed|showed)/i,
  /\b(just\s+now|a\s+second\s+ago|few\s+seconds\s+ago|moments?\s+ago|just\s+saw|just\s+disappeared|just\s+flashed)\b/i,
  /\b(previous|prior|earlier|before\s+this|before\s+that|last)\s+(screen|window|error|popup|dialog|tab|toast|message|frame)\b/i,
  /\b(compare|diff|difference|changed)\b.*\b(before|earlier|previous|screen|window)\b/i,
  /\b(missed\s+that|too\s+fast|disappeared\s+before|went\s+away)\b/i,
];

/**
 * Pure heuristic detecting whether a user prompt explicitly asks about
 * recent screen history / something that changed or flashed moments ago.
 * Normal prompts return false so OmniDesk spends zero extra image tokens.
 */
export function wantsTemporalScreenHistory(prompt: string): boolean {
  const clean = (prompt ?? '').trim();
  if (!clean) return false;
  return TEMPORAL_HISTORY_PATTERNS.some((re) => re.test(clean));
}

export interface ScreenBufferScheduleInput {
  systemIdleSeconds?: number;
  screenLocked?: boolean;
  systemSuspended?: boolean;
  consecutiveUnchangedTicks: number;
  activeController: string;
}

export interface ScreenBufferScheduleDecision {
  shouldCapture: boolean;
  nextDelayMs: number;
  shouldClearRam: boolean;
  reason: 'locked_or_suspended' | 'user_idle' | 'controller_busy' | 'active' | 'backoff_mild' | 'backoff_deep';
}

/**
 * Pure adaptive cadence controller for the local rolling screen buffer:
 * - Pauses completely (0 captures) and wipes RAM when screen is locked or laptop sleeps.
 * - Pauses completely (0 captures) when the user has been idle for >= 90s.
 * - Backs off from 3s -> 6s -> 10s when the screen stays static to keep CPU & RAM near zero.
 */
export function computeScreenBufferSchedule(
  input: ScreenBufferScheduleInput,
): ScreenBufferScheduleDecision {
  if (input.screenLocked || input.systemSuspended) {
    return {
      shouldCapture: false,
      nextDelayMs: 15_000,
      shouldClearRam: true,
      reason: 'locked_or_suspended',
    };
  }
  if (typeof input.systemIdleSeconds === 'number' && input.systemIdleSeconds >= 90) {
    return {
      shouldCapture: false,
      nextDelayMs: 10_000,
      shouldClearRam: false,
      reason: 'user_idle',
    };
  }
  if (input.activeController !== 'idle') {
    return {
      shouldCapture: false,
      nextDelayMs: 3_000,
      shouldClearRam: false,
      reason: 'controller_busy',
    };
  }
  const unchanged = Math.max(0, Math.floor(input.consecutiveUnchangedTicks));
  if (unchanged >= 6) {
    return {
      shouldCapture: true,
      nextDelayMs: 10_000,
      shouldClearRam: false,
      reason: 'backoff_deep',
    };
  }
  if (unchanged >= 3) {
    return {
      shouldCapture: true,
      nextDelayMs: 6_000,
      shouldClearRam: false,
      reason: 'backoff_mild',
    };
  }
  return {
    shouldCapture: true,
    nextDelayMs: 3_000,
    shouldClearRam: false,
    reason: 'active',
  };
}

function formatAgeSeconds(ageMs: number): string {
  const sec = Math.max(0, Math.round(ageMs / 1000));
  if (sec <= 1) return 'just now';
  return `${sec}s ago`;
}

/**
 * RAM-only rolling screen ring buffer (0 idle API tokens, never writes to disk).
 * Uses local Algebraic L1 diff-gating (`AdaptiveFrameGate`) to retain only the
 * latest `maxFrames` meaningfully changed keyframes within `maxAgeMs`.
 */
export class ScreenRingBuffer {
  private config: ScreenRingBufferConfig;
  private gate: AdaptiveFrameGate;
  private frames: RollingScreenFrame[] = [];
  private seq = 0;

  constructor(partial: Partial<ScreenRingBufferConfig> = {}) {
    this.config = {
      ...DEFAULT_BUFFER_CONFIG,
      ...partial,
      maxFrames: Math.min(Math.max(Math.round(partial.maxFrames ?? DEFAULT_BUFFER_CONFIG.maxFrames), 2), 8),
      maxAgeMs: Math.min(Math.max(Math.round(partial.maxAgeMs ?? DEFAULT_BUFFER_CONFIG.maxAgeMs), 10_000), 180_000),
      changeThreshold: Math.min(
        Math.max(Number(partial.changeThreshold ?? DEFAULT_BUFFER_CONFIG.changeThreshold), 0.005),
        0.5,
      ),
      minIntervalMs: Math.max(500, Math.round(partial.minIntervalMs ?? DEFAULT_BUFFER_CONFIG.minIntervalMs)),
    };
    this.gate = new AdaptiveFrameGate({
      minIntervalMs: this.config.minIntervalMs,
      changeThreshold: this.config.changeThreshold,
      resolution: 'low',
      heartbeatIntervalMs: 0,
    });
  }

  updateConfig(partial: Partial<ScreenRingBufferConfig>): void {
    if (typeof partial.maxFrames === 'number') {
      this.config.maxFrames = Math.min(Math.max(Math.round(partial.maxFrames), 2), 8);
    }
    if (typeof partial.maxAgeMs === 'number') {
      this.config.maxAgeMs = Math.min(Math.max(Math.round(partial.maxAgeMs), 10_000), 180_000);
    }
    if (typeof partial.changeThreshold === 'number') {
      this.config.changeThreshold = Math.min(Math.max(partial.changeThreshold, 0.005), 0.5);
    }
    if (typeof partial.minIntervalMs === 'number') {
      this.config.minIntervalMs = Math.max(500, Math.round(partial.minIntervalMs));
    }
    this.gate.updateConfig({
      minIntervalMs: this.config.minIntervalMs,
      changeThreshold: this.config.changeThreshold,
    });
    if (this.frames.length > this.config.maxFrames) {
      this.frames = this.frames.slice(this.frames.length - this.config.maxFrames);
    }
  }

  /** Immediately wipes all screenshots from RAM. */
  clear(): void {
    this.frames = [];
    this.gate.reset();
  }

  /** Evicts expired frames older than `maxAgeMs`. */
  pruneExpired(nowMs = Date.now()): number {
    const cutoff = nowMs - this.config.maxAgeMs;
    const before = this.frames.length;
    this.frames = this.frames.filter((f) => f.capturedAtMs >= cutoff);
    return before - this.frames.length;
  }

  /**
   * Evaluates a captured desktop snapshot locally (0 API tokens).
   * Retains it in RAM only if the screen meaningfully changed (or `force` is true).
   */
  ingest(
    snapshot: DesktopSnapshot | null | undefined,
    options: { nowMs?: number; force?: boolean } = {},
  ): { stored: boolean; reason: string; frame?: RollingScreenFrame } {
    const nowMs = options.nowMs ?? Date.now();
    this.pruneExpired(nowMs);

    if (!snapshot?.screenshotDataUrl) {
      return { stored: false, reason: 'no_screenshot' };
    }

    const decision = this.gate.evaluate(snapshot.screenshotDataUrl, nowMs);
    const windowChanged =
      this.frames.length > 0 &&
      this.frames[this.frames.length - 1].activeWindow !== snapshot.activeWindow;

    if (!options.force && !decision.shouldSend && !windowChanged) {
      return { stored: false, reason: decision.reason };
    }

    this.seq += 1;
    const frame: RollingScreenFrame = {
      id: `rb_${this.seq}_${nowMs}`,
      capturedAt: new Date(nowMs).toISOString(),
      capturedAtMs: nowMs,
      activeWindow: snapshot.activeWindow || 'Desktop',
      windows: (snapshot.windows ?? []).slice(0, 12),
      resolution: snapshot.resolution ?? { width: 1920, height: 1080 },
      virtualBounds: snapshot.virtualBounds,
      screenshotDataUrl: snapshot.screenshotDataUrl,
      screenshotSize: snapshot.screenshotSize,
      deltaScore: decision.deltaScore,
    };

    this.frames.push(frame);
    if (this.frames.length > this.config.maxFrames) {
      this.frames.splice(0, this.frames.length - this.config.maxFrames);
    }

    return {
      stored: true,
      reason: options.force ? 'forced' : windowChanged && !decision.shouldSend ? 'window_changed' : decision.reason,
      frame,
    };
  }

  /** Returns the newest buffered frame if within `maxFreshAgeMs` (e.g. instant 0ms chat grab). */
  getFreshLatest(maxFreshAgeMs = 3000, nowMs = Date.now()): RollingScreenFrame | null {
    this.pruneExpired(nowMs);
    if (this.frames.length === 0) return null;
    const latest = this.frames[this.frames.length - 1];
    if (nowMs - latest.capturedAtMs > maxFreshAgeMs) return null;
    return latest;
  }

  /**
   * Selects optimal frames for a user chat turn:
   * - Normal prompts: ONLY latest frame (zero extra tokens).
   * - Temporal history prompts ("what just flashed?"): up to 2 prior changed frames + latest (max 3 total).
   */
  selectContextForPrompt(prompt: string, nowMs = Date.now()): PromptScreenContextSelection {
    this.pruneExpired(nowMs);
    if (this.frames.length === 0) {
      return {
        latestFrame: null,
        priorFrames: [],
        usedTemporalHistory: false,
        timelineText: '',
      };
    }

    const latestFrame = this.frames[this.frames.length - 1];
    const wantsHistory = wantsTemporalScreenHistory(prompt);
    const priorFrames =
      wantsHistory && this.frames.length > 1
        ? this.frames.slice(Math.max(0, this.frames.length - 3), this.frames.length - 1)
        : [];

    const timelineEntries = this.frames.map((f) => {
      const age = formatAgeSeconds(nowMs - f.capturedAtMs);
      return `${age}: ${f.activeWindow}`;
    });
    const timelineText =
      timelineEntries.length > 1
        ? `Recent local screen timeline (RAM-only): ${timelineEntries.join(' -> ')}`
        : '';

    return {
      latestFrame,
      priorFrames,
      usedTemporalHistory: wantsHistory && priorFrames.length > 0,
      timelineText,
    };
  }

  getStatus(nowMs = Date.now()): ScreenBufferStatus {
    this.pruneExpired(nowMs);
    const gateStats = this.gate.getStats();
    let totalChars = 0;
    for (const f of this.frames) {
      totalChars += f.screenshotDataUrl.length;
    }
    return {
      frameCount: this.frames.length,
      maxFrames: this.config.maxFrames,
      lastCapturedAt:
        this.frames.length > 0 ? this.frames[this.frames.length - 1].capturedAt : null,
      framesEvaluated: gateStats.framesEvaluated,
      framesSkippedIdle: gateStats.framesSkipped,
      estimatedMemoryKb: Math.round((totalChars * 0.75) / 1024),
    };
  }
}

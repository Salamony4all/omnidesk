import type { ControlTarget } from './types.ts';

/**
 * Pure control-safety guards combining the best interaction patterns from
 * Skydive-Mobile (TalkPress dead-man heartbeat, 300ms post-zoom stale-tap guard,
 * auto cancel_drag release) and skydive-ios (bidirectional PC <-> Phone target swap).
 */

export const DEFAULT_PTT_HEARTBEAT_TIMEOUT_MS = 350;
export const DEFAULT_STALE_TAP_GUARD_MS = 300;
export const DEFAULT_MAX_DRAG_IDLE_MS = 4000;

export function normalizeControlTarget(value: unknown): ControlTarget | null {
  if (value === 'pc' || value === 'phone') return value;
  return null;
}

export function swapControlTarget(current: ControlTarget): ControlTarget {
  return current === 'pc' ? 'phone' : 'pc';
}

export function getControlTargetLabel(target: ControlTarget): string {
  return target === 'pc' ? 'Controlling PC' : 'Controlling Phone';
}

/**
 * Dead-man heartbeat guard for Hold-to-Talk voice controls (from Skydive-Mobile TalkPress).
 * Ensures the microphone never stays stuck open if a touch gesture drops or the network stalls.
 */
export class TalkPressGuard {
  private active = false;
  private lastHeartbeatAt = 0;
  private readonly timeoutMs: number;

  constructor(timeoutMs = DEFAULT_PTT_HEARTBEAT_TIMEOUT_MS) {
    this.timeoutMs = Math.max(150, Math.min(5000, Math.round(timeoutMs)));
  }

  press(nowMs: number): boolean {
    this.active = true;
    this.lastHeartbeatAt = nowMs;
    return true;
  }

  heartbeat(nowMs: number): boolean {
    if (!this.active) return false;
    if (nowMs - this.lastHeartbeatAt > this.timeoutMs) {
      this.active = false;
      return false;
    }
    this.lastHeartbeatAt = nowMs;
    return true;
  }

  release(): boolean {
    const wasActive = this.active;
    this.active = false;
    this.lastHeartbeatAt = 0;
    return wasActive;
  }

  /**
   * Returns true if the hold timed out and had to be force-released.
   */
  checkExpired(nowMs: number): boolean {
    if (!this.active) return false;
    if (nowMs - this.lastHeartbeatAt > this.timeoutMs) {
      this.active = false;
      this.lastHeartbeatAt = 0;
      return true;
    }
    return false;
  }

  isActive(): boolean {
    return this.active;
  }

  getTimeoutMs(): number {
    return this.timeoutMs;
  }
}

/**
 * Stale-tap & stuck-drag guard for phone touch-to-desktop input (from Skydive-Mobile relay.py).
 * - Rejects taps arriving within 300ms after a viewport zoom/crop/mode change.
 * - Tracks active drag state so disconnect or idle timeout triggers an automatic cancel_drag.
 */
export class RemotePointerGuard {
  private lastViewportChangeAt = -Infinity;
  private dragging = false;
  private lastDragAt = 0;
  private readonly staleTapGuardMs: number;
  private readonly maxDragIdleMs: number;

  constructor(options?: { staleTapGuardMs?: number; maxDragIdleMs?: number }) {
    this.staleTapGuardMs = Math.max(
      0,
      Math.min(2000, Math.round(options?.staleTapGuardMs ?? DEFAULT_STALE_TAP_GUARD_MS)),
    );
    this.maxDragIdleMs = Math.max(
      500,
      Math.min(30_000, Math.round(options?.maxDragIdleMs ?? DEFAULT_MAX_DRAG_IDLE_MS)),
    );
  }

  markViewportChanged(nowMs: number): void {
    this.lastViewportChangeAt = nowMs;
  }

  shouldAcceptTap(nowMs: number): { allowed: boolean; reason?: string } {
    const elapsed = nowMs - this.lastViewportChangeAt;
    if (elapsed >= 0 && elapsed < this.staleTapGuardMs) {
      return {
        allowed: false,
        reason: `Ignored stale tap ${Math.round(elapsed)}ms after viewport change (guard: ${this.staleTapGuardMs}ms).`,
      };
    }
    return { allowed: true };
  }

  startDrag(nowMs: number): void {
    this.dragging = true;
    this.lastDragAt = nowMs;
  }

  updateDrag(nowMs: number): void {
    if (this.dragging) {
      this.lastDragAt = nowMs;
    }
  }

  endDrag(): boolean {
    const wasDragging = this.dragging;
    this.dragging = false;
    this.lastDragAt = 0;
    return wasDragging;
  }

  /**
   * Returns true if a drag was still active past maxDragIdleMs and was automatically canceled.
   */
  checkDragExpired(nowMs: number): boolean {
    if (!this.dragging) return false;
    if (nowMs - this.lastDragAt > this.maxDragIdleMs) {
      this.dragging = false;
      this.lastDragAt = 0;
      return true;
    }
    return false;
  }

  isDragging(): boolean {
    return this.dragging;
  }
}

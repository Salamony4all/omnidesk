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

const PC_CONTROL_TOOLS = new Set([
  'desktop_action',
  'smart_click',
  'browser_cdp_control',
  'run_command',
  'start_background_server',
  'stop_background_server',
  'clipboard_control',
  'file_system',
  'run_steps',
  'run_plan',
  'observe_screen',
  'get_desktop_state',
  'compile_ui',
  'find_element',
  'inspect_element',
  'annotate_screen',
  'delegate_desktop_task',
  'delegate_browser_task',
]);

export function isPcControlTool(toolName: string): boolean {
  return PC_CONTROL_TOOLS.has(toolName);
}

export interface PhoneControlPhrase {
  switchTo: 'pc' | 'phone' | null;
  remainder: string;
  explicitDevice?: 'pc' | 'phone' | null;
  isSwitchOnly?: boolean;
}

/**
 * Parses wake, switch, and explicit device-targeting phrases between PC and Phone.
 * - Never maps "Hey Omni" to Phone (keeps it neutral).
 * - Never strips trailing/inline "on my PC" or "on my phone" from `remainder`,
 *   so chat text and device intent are never deducted from the user's message.
 */
export function parsePhoneControlPhrase(raw: string): PhoneControlPhrase {
  const original = raw.trim();
  if (!original) {
    return { switchTo: null, remainder: '', explicitDevice: null, isSwitchOnly: false };
  }

  // Strip optional neutral wake prefix ("Hey Omni, ...") without forcing a device switch.
  const wakePrefix = /^(?:(?:hey|ok|okay)\s+)?(?:omni|omnidesk)\b[,:;\-\s]*/i.exec(original);
  const text = wakePrefix ? original.slice(wakePrefix[0].length).trim() : original;
  if (!text) {
    return { switchTo: null, remainder: '', explicitDevice: null, isSwitchOnly: false };
  }

  const stripConnector = (value: string) =>
    value
      .replace(/^[,:;\-\s]+/, '')
      .replace(/^(?:and|then|to)\s+/i, '')
      .trim();

  // Leading explicit switch phrases (e.g. "switch to PC and open Chrome", "PC control")
  const pcLeading =
    /^(?:(?:please|can you|could you)\s+)?(?:switch|swap|change|go|move|back)(?:\s+back)?\s+to\s+(?:the\s+|my\s+)?(?:pc|computer|desktop|windows|laptop)\b/i.exec(text) ||
    /^(?:(?:please|can you|could you)\s+)?(?:control|use)\s+(?:the\s+|this\s+|my\s+)?(?:pc|computer|desktop|windows|laptop)\b/i.exec(text) ||
    /^on\s+(?:the\s+|my\s+)?(?:pc|computer|desktop|windows|laptop)\b/i.exec(text) ||
    /^pc\s+control\b/i.exec(text);
  if (pcLeading) {
    const rest = stripConnector(text.slice(pcLeading[0].length)).replace(/^[.!?]+$/, '').trim();
    const isSwitchOnly = rest.length === 0;
    return {
      switchTo: 'pc',
      remainder: isSwitchOnly ? '' : rest,
      explicitDevice: 'pc',
      isSwitchOnly,
    };
  }

  const phoneLeading =
    /^(?:(?:please|can you|could you)\s+)?(?:switch|swap|change|go|move|back)(?:\s+back)?\s+to\s+(?:the\s+|this\s+|my\s+)?(?:phone|android|mobile)\b/i.exec(text) ||
    /^(?:(?:please|can you|could you)\s+)?(?:control|use)\s+(?:the\s+|this\s+|my\s+)?(?:phone|android|mobile)\b/i.exec(text) ||
    /^on\s+(?:the\s+|this\s+|my\s+)?(?:phone|android|mobile)\b/i.exec(text) ||
    /^phone\s+control\b/i.exec(text);
  if (phoneLeading) {
    const rest = stripConnector(text.slice(phoneLeading[0].length)).replace(/^[.!?]+$/, '').trim();
    const isSwitchOnly = rest.length === 0;
    return {
      switchTo: 'phone',
      remainder: isSwitchOnly ? '' : rest,
      explicitDevice: 'phone',
      isSwitchOnly,
    };
  }

  // Trailing or inline device targeting — ALWAYS preserve the full original text
  const mentionsPc =
    /\b(?:on|for|to|in|from|check|see|inspect)\s+(?:the\s+|this\s+|my\s+)?(?:pc|computer|desktop|windows|laptop)\b/i.test(
      text,
    ) || /\bmy\s+(?:pc|computer|desktop|windows|laptop)\b/i.test(text);
  const mentionsPhone =
    /\b(?:on|for|to|in|from|check|see|inspect)\s+(?:the\s+|this\s+|my\s+)?(?:phone|android|mobile)\b/i.test(
      text,
    ) || /\bmy\s+(?:phone|android|mobile)\b/i.test(text);

  if (mentionsPc && !mentionsPhone) {
    return { switchTo: 'pc', remainder: original, explicitDevice: 'pc', isSwitchOnly: false };
  }
  if (mentionsPhone && !mentionsPc) {
    return { switchTo: 'phone', remainder: original, explicitDevice: 'phone', isSwitchOnly: false };
  }

  return { switchTo: null, remainder: original, explicitDevice: null, isSwitchOnly: false };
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

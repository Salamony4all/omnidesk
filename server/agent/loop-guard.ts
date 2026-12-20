export interface LoopGuardRecordInput {
  toolName: string;
  args: Record<string, unknown>;
  ok: boolean;
  error?: string;
  exitCode?: number;
}

export interface LoopGuardVerdict {
  action: 'allow' | 'warn' | 'break';
  reason?: string;
  hint?: string;
}

export const DEFAULT_MAX_AUTONOMOUS_STEPS = 50;
export const MAX_AUTONOMOUS_STEPS_CEILING = 200;

/**
 * Resolves the effective autonomous step budget.
 * Passing `0` enables unlimited (loop-guarded) execution up to the safety ceiling (200).
 */
export function resolveEffectiveMaxSteps(
  requested?: number,
  settingsMax?: number,
  fallback = DEFAULT_MAX_AUTONOMOUS_STEPS,
): { limit: number; unlimited: boolean } {
  const raw =
    typeof requested === 'number' && Number.isFinite(requested)
      ? Math.round(requested)
      : typeof settingsMax === 'number' && Number.isFinite(settingsMax)
        ? Math.round(settingsMax)
        : fallback;

  if (raw === 0) {
    return { limit: MAX_AUTONOMOUS_STEPS_CEILING, unlimited: true };
  }
  return {
    limit: Math.min(Math.max(raw || fallback, 1), MAX_AUTONOMOUS_STEPS_CEILING),
    unlimited: false,
  };
}

function quantizeCoord(val: unknown, bucket = 24): unknown {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return Math.round(val / bucket) * bucket;
  }
  return val;
}

/**
 * Produces a deterministic action signature where nearby click/pointer coordinates
 * (within ~24px) normalize to the same bucket so jittery repeat clicks are caught.
 */
export function buildToolCallSignature(
  toolName: string,
  args: Record<string, unknown>,
): string {
  const normalized: Record<string, unknown> = {};
  const keys = Object.keys(args || {}).sort();
  for (const key of keys) {
    if (key === 'restore_cursor' || key === 'no_vision' || key === 'expect') continue;
    const raw = args[key];
    if (key === 'x' || key === 'y' || key === 'to_x' || key === 'to_y') {
      normalized[key] = quantizeCoord(raw, 24);
    } else if (typeof raw === 'string') {
      normalized[key] = raw.trim().toLowerCase().slice(0, 140);
    } else {
      normalized[key] = raw;
    }
  }
  return `${toolName}:${JSON.stringify(normalized)}`;
}

function isScrollAction(toolName: string, args: Record<string, unknown>): boolean {
  return (
    (toolName === 'desktop_action' && args.action === 'scroll') ||
    toolName === 'scroll_document' ||
    toolName === 'scroll_at'
  );
}

function suggestAlternativeHint(toolName: string, args: Record<string, unknown>): string {
  if (toolName === 'desktop_action') {
    const act = String(args.action || '');
    if (act === 'click' || act === 'double_click') {
      return 'Do not keep clicking the same spot or taskbar icon. Use desktop_action(action="focus_window", window_title=...) or desktop_action(action="launch_app", text=...) to switch/open apps, or use smart_click with visible text.';
    }
    if (act === 'focus_window') {
      return 'If the window is not open yet, use desktop_action(action="launch_app", text=...) or inspect open windows with observe_screen.';
    }
  }
  if (toolName === 'run_command') {
    return 'Read stderr before retrying and do not guess missing CLIs (like python/openpyxl). For formatted Office/Excel files or multi-line scripts on Windows, write a clean .ps1 script via file_system (e.g. Excel COM with Visible=$true) or switch to desktop_action(focus_window / launch_app), smart_click, or report the blocker clearly.';
  }
  if (toolName === 'observe_screen' || toolName === 'get_desktop_state') {
    return 'Stop polling the screen repeatedly without taking a different concrete action or answering the user.';
  }
  return 'Stop repeating the same action; try a different tool or strategy, or explain the blocker to the user.';
}

interface RecordedStep {
  toolName: string;
  signature: string;
  failed: boolean;
  isScroll: boolean;
}

/**
 * Monitors autonomous tool calls for infinite loops, 2-step oscillations
 * (e.g., click -> observe -> click -> observe), and consecutive tool failures.
 */
export class StepLoopGuard {
  private readonly history: RecordedStep[] = [];
  private consecutiveFailures = 0;
  private sameToolFailureStreak = 0;
  private lastFailedTool: string | null = null;

  record(input: LoopGuardRecordInput): LoopGuardVerdict {
    const signature = buildToolCallSignature(input.toolName, input.args);
    const isScroll = isScrollAction(input.toolName, input.args);
    const failed =
      !input.ok ||
      (input.toolName === 'run_command' &&
        typeof input.exitCode === 'number' &&
        input.exitCode !== 0);

    this.history.push({
      toolName: input.toolName,
      signature,
      failed,
      isScroll,
    });
    if (this.history.length > 30) {
      this.history.shift();
    }

    if (failed) {
      this.consecutiveFailures += 1;
      if (this.lastFailedTool === input.toolName) {
        this.sameToolFailureStreak += 1;
      } else {
        this.lastFailedTool = input.toolName;
        this.sameToolFailureStreak = 1;
      }
    } else {
      this.consecutiveFailures = 0;
      this.sameToolFailureStreak = 0;
      this.lastFailedTool = null;
    }

    const hint = suggestAlternativeHint(input.toolName, input.args);

    // 1. Consecutive identical tool call streak
    let sameSigStreak = 0;
    for (let i = this.history.length - 1; i >= 0; i -= 1) {
      if (this.history[i].signature === signature) {
        sameSigStreak += 1;
      } else {
        break;
      }
    }
    const repeatBreakThreshold = isScroll ? 6 : 3;
    const repeatWarnThreshold = isScroll ? 4 : 2;
    if (sameSigStreak >= repeatBreakThreshold) {
      return {
        action: 'break',
        reason: `Repeated "${input.toolName}" with the same target ${sameSigStreak} times in a row without progress.`,
        hint,
      };
    }

    // 2. Two-step oscillation cycle: A -> B -> A -> B -> A -> B
    const n = this.history.length;
    if (n >= 6) {
      const a = this.history[n - 2].signature;
      const b = this.history[n - 1].signature;
      if (
        a !== b &&
        this.history[n - 4].signature === a &&
        this.history[n - 3].signature === b &&
        this.history[n - 6].signature === a &&
        this.history[n - 5].signature === b
      ) {
        return {
          action: 'break',
          reason: `Detected repeating 2-step oscillation (${this.history[n - 2].toolName} <-> ${this.history[n - 1].toolName}) 3 times without progress.`,
          hint,
        };
      }
    }

    // 3. Consecutive failures / stagnation
    if (this.sameToolFailureStreak >= 4 || this.consecutiveFailures >= 5) {
      return {
        action: 'break',
        reason: `Stopped after ${this.consecutiveFailures} consecutive failing tool steps (${input.toolName}${input.error ? `: ${input.error.slice(0, 120)}` : ''}).`,
        hint,
      };
    }

    // Early warnings so the model self-corrects before hitting a hard break
    if (sameSigStreak >= repeatWarnThreshold) {
      return {
        action: 'warn',
        reason: `You have called "${input.toolName}" on the same target ${sameSigStreak} times in a row.`,
        hint,
      };
    }

    if (n >= 4) {
      const a = this.history[n - 2].signature;
      const b = this.history[n - 1].signature;
      if (
        a !== b &&
        this.history[n - 4].signature === a &&
        this.history[n - 3].signature === b
      ) {
        return {
          action: 'warn',
          reason: `You are oscillating between ${this.history[n - 2].toolName} and ${this.history[n - 1].toolName}.`,
          hint,
        };
      }
    }

    if (
      (this.sameToolFailureStreak === 2 && input.toolName === 'run_command') ||
      this.sameToolFailureStreak === 3 ||
      this.consecutiveFailures === 3
    ) {
      return {
        action: 'warn',
        reason: `${this.consecutiveFailures} consecutive tool calls failed${input.error ? ` (${input.error.slice(0, 120)})` : ''}.`,
        hint,
      };
    }

    return { action: 'allow' };
  }
}

import type { ChatStreamItem, LiveActionStep } from './types.ts';

export interface StepErrorDetail {
  stepId: string;
  toolName: string;
  summary: string;
  command?: string;
  exitCode?: number;
  stderr?: string;
  stdout?: string;
  error?: string;
}

export type TimelineBlock =
  | {
      kind: 'message';
      id: string;
      item: ChatStreamItem;
    }
  | {
      kind: 'step_group';
      id: string;
      items: ChatStreamItem[];
      totalDurationMs: number;
      hasError: boolean;
      hasDeviation: boolean;
      failedStepCount: number;
      latestError: StepErrorDetail | null;
      startedAt: string;
      endedAt: string;
      latestSummary: string;
    };

/**
 * Formats a tool invocation into a clean, human-readable active phrase
 * suitable for the collapsed thinking bar and floating capsule live stream.
 */
export function formatLiveActionLabel(
  toolName: string,
  args: Record<string, unknown> = {},
): string {
  switch (toolName) {
    case 'observe_screen':
    case 'get_desktop_state': {
      const win = typeof args.window_title === 'string' && args.window_title.trim();
      return win ? `Inspecting "${truncate(String(args.window_title), 28)}"` : 'Inspecting screen';
    }
    case 'compile_ui': {
      const win = typeof args.window_title === 'string' && args.window_title.trim();
      return win ? `Scanning UI in "${truncate(String(args.window_title), 24)}"` : 'Scanning UI elements';
    }
    case 'find_element': {
      const q = typeof args.query === 'string' ? args.query.trim() : '';
      return q ? `Finding "${truncate(q, 28)}"` : 'Finding UI element';
    }
    case 'smart_click': {
      const lbl = typeof args.label === 'string' ? args.label.trim() : '';
      return lbl ? `Clicking "${truncate(lbl, 28)}"` : 'Smart clicking element';
    }
    case 'desktop_action': {
      const action = String(args.action || '');
      const coords =
        typeof args.x === 'number' && typeof args.y === 'number'
          ? `(${Math.round(args.x)}, ${Math.round(args.y)})`
          : '';
      switch (action) {
        case 'click':
          return coords ? `Clicking ${coords}` : 'Clicking';
        case 'double_click':
          return coords ? `Double-clicking ${coords}` : 'Double-clicking';
        case 'right_click':
          return coords ? `Right-clicking ${coords}` : 'Right-clicking';
        case 'middle_click':
          return coords ? `Middle-clicking ${coords}` : 'Middle-clicking';
        case 'move':
          return coords ? `Moving pointer to ${coords}` : 'Moving pointer';
        case 'hover':
          return coords ? `Hovering ${coords}` : 'Hovering';
        case 'drag':
          return coords ? `Dragging from ${coords}` : 'Dragging';
        case 'scroll': {
          const delta = typeof args.delta === 'number' ? args.delta : typeof args.delta_y === 'number' ? args.delta_y : -360;
          return delta > 0 ? 'Scrolling up' : 'Scrolling down';
        }
        case 'type': {
          const txt = typeof args.text === 'string' ? args.text : '';
          return txt ? `Typing "${truncate(txt, 24)}"` : 'Typing text';
        }
        case 'hotkey': {
          const keys = typeof args.keys === 'string' ? args.keys : '';
          return keys ? `Pressing ${keys}` : 'Sending hotkey';
        }
        case 'focus_window': {
          const wt = typeof args.window_title === 'string' ? args.window_title : '';
          return wt ? `Focusing "${truncate(wt, 26)}"` : 'Focusing window';
        }
        case 'minimize_window': {
          const wt = typeof args.window_title === 'string' ? args.window_title : '';
          return wt ? `Minimizing "${truncate(wt, 24)}"` : 'Minimizing window';
        }
        case 'maximize_window': {
          const wt = typeof args.window_title === 'string' ? args.window_title : '';
          return wt ? `Maximizing "${truncate(wt, 24)}"` : 'Maximizing window';
        }
        case 'launch_app': {
          const target = String(args.text || args.window_title || '').trim();
          return target ? `Launching "${truncate(target, 26)}"` : 'Launching app';
        }
        case 'list_apps': {
          const q = String(args.query || args.text || '').trim();
          return q ? `Checking apps matching "${truncate(q, 22)}"` : 'Checking installed PC apps';
        }
        case 'open_url': {
          const u = typeof args.url === 'string' ? args.url.trim() : '';
          return u ? `Opening ${truncate(u.replace(/^https?:\/\//i, ''), 26)}` : 'Opening URL in browser';
        }
        case 'wait': {
          const ms = Number(args.wait_ms) || 1000;
          return ms >= 1000 ? `Waiting ${(ms / 1000).toFixed(ms % 1000 === 0 ? 0 : 1)}s` : `Waiting ${ms}ms`;
        }
        default:
          return action ? `Desktop ${action}` : 'Desktop action';
      }
    }
    case 'browser_cdp_control': {
      const action = String(args.action || 'control');
      if (action === 'navigate' && typeof args.url === 'string') {
        return `Navigating to ${truncate(args.url.replace(/^https?:\/\//i, ''), 28)}`;
      }
      return `Browser ${action.replace(/_/g, ' ')}`;
    }
    case 'run_command': {
      const cmd = typeof args.command === 'string' ? args.command.trim() : '';
      return cmd ? `Running ${truncate(cmd, 28)}` : 'Running shell command';
    }
    case 'clipboard_control':
      return args.action === 'write' ? 'Writing clipboard' : 'Reading clipboard';
    case 'file_system': {
      const fsAct = String(args.action || 'access');
      return `File ${fsAct}`;
    }
    case 'start_background_server':
      return 'Starting background server';
    case 'stop_background_server':
      return 'Stopping background server';
    case 'pause_for_user':
      return 'Waiting for your input';
    case 'run_steps': {
      const count = Array.isArray(args.steps) ? args.steps.length : 0;
      return count > 0
        ? `Running ${count} batched ${count === 1 ? 'step' : 'steps'}`
        : 'Running batched steps';
    }
    case 'delegate_desktop_task':
      return 'Delegating desktop task';
    case 'delegate_browser_task':
      return 'Delegating browser task';
    case 'delegate_phone_task':
      return 'Delegating phone task';
    case 'android_phone_screen':
      return 'Inspecting phone screen';
    case 'android_phone_action': {
      const act = String(args.action || '');
      switch (act) {
        case 'launch_app': {
          const app = String(args.package_name || args.packageName || args.text || '').trim();
          return app ? `Opening "${truncate(app, 24)}"` : 'Opening phone app';
        }
        case 'tap':
          return typeof args.label === 'string' && args.label.trim()
            ? `Tapping "${truncate(args.label.trim(), 24)}"`
            : 'Tapping phone screen';
        case 'long_press':
          return 'Long-pressing phone screen';
        case 'swipe':
          return 'Swiping phone screen';
        case 'scroll':
          return `Scrolling phone ${String(args.direction || 'down')}`;
        case 'type':
        case 'set_value': {
          const txt = typeof args.text === 'string' ? args.text : '';
          return txt ? `Typing "${truncate(txt, 22)}"` : 'Typing on phone';
        }
        case 'key':
          return args.key ? `Pressing ${String(args.key).toUpperCase()}` : 'Pressing phone key';
        case 'open_url':
          return typeof args.url === 'string' && args.url.trim()
            ? `Opening ${truncate(args.url.trim().replace(/^https?:\/\//i, ''), 26)}`
            : 'Opening URL on phone';
        case 'wake':
          return 'Waking phone screen';
        case 'list_apps':
          return 'Listing phone apps';
        case 'clipboard_read':
          return 'Reading phone clipboard';
        case 'clipboard_write':
          return 'Writing phone clipboard';
        default:
          return act ? `Phone ${act}` : 'Phone action';
      }
    }
    case 'switch_control_target':
      return args.target === 'phone' ? 'Switching to Phone' : 'Switching to PC';
    case 'model_fallback': {
      const toModel = typeof args.toModel === 'string' ? args.toModel.trim() : '';
      return toModel ? `Switching to ${truncate(toModel, 26)}` : 'Switching fallback model';
    }
    default:
      return toolName.replace(/_/g, ' ');
  }
}

/**
 * Formats a duration in ms into a compact human string (e.g. "420ms", "3.4s").
 */
export function formatDurationCompact(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '0ms';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const sec = ms / 1000;
  return sec >= 10 ? `${sec.toFixed(1)}s` : `${sec.toFixed(1)}s`;
}

/**
 * Determines whether a desktop pointer action should save the user's current
 * OS mouse position before acting and restore it immediately after, keeping
 * the user's real cursor undisturbed during co-support mode.
 */
export function shouldRestoreUserCursor(action: string, coSupportEnabled: boolean): boolean {
  if (!coSupportEnabled) return false;
  return (
    action === 'click' ||
    action === 'double_click' ||
    action === 'right_click' ||
    action === 'middle_click' ||
    action === 'scroll'
  );
}

/**
 * Extracts structured error diagnostics (command, exitCode, stderr/stdout, error text)
 * from a failed or deviated tool step for clean inline rendering in the Console UI.
 */
export function extractStepErrorDetail(item: ChatStreamItem): StepErrorDetail | null {
  const tc = item.toolCall;
  if (!tc) return null;
  const res = tc.result && typeof tc.result === 'object' ? (tc.result as Record<string, unknown>) : null;
  const exitCode = typeof res?.exitCode === 'number' ? res.exitCode : undefined;
  const isFailure =
    tc.status === 'error' ||
    tc.status === 'blocked' ||
    tc.status === 'deviation' ||
    res?.ok === false ||
    (typeof exitCode === 'number' && exitCode !== 0);
  if (!isFailure) return null;

  const command =
    typeof tc.args?.command === 'string' && tc.args.command.trim()
      ? tc.args.command.trim()
      : undefined;
  const stderr =
    typeof res?.stderr === 'string' && res.stderr.trim() ? res.stderr.trim() : undefined;
  const stdout =
    typeof res?.stdout === 'string' && res.stdout.trim() ? res.stdout.trim() : undefined;
  const error =
    typeof res?.error === 'string' && res.error.trim()
      ? res.error.trim()
      : stderr
        ? stderr.split(/\r?\n/).find((l) => l.trim().length > 0)?.trim()
        : undefined;

  return {
    stepId: item.id,
    toolName: tc.name,
    summary: item.text || formatLiveActionLabel(tc.name, tc.args),
    ...(command ? { command } : {}),
    ...(typeof exitCode === 'number' ? { exitCode } : {}),
    ...(stderr ? { stderr } : {}),
    ...(stdout ? { stdout } : {}),
    ...(error ? { error } : {}),
  };
}

/**
 * Returns true when an assistant/system message represents a recoverable task failure,
 * loop-guard halt, API glitch, or step-budget pause where one-click Retry / Continue helps.
 */
export function isRecoverableFailureMessage(item: ChatStreamItem): boolean {
  if (item.role !== 'assistant' && item.role !== 'system') return false;
  if (item.toolCall) return false;
  const text = (item.text ?? '').trim();
  if (!text) return false;
  return /stopped automatically to prevent an infinite loop|stopped automatically to prevent duplicate file generation|missing a thought_signature|temporary google api connection error|unexpected http client error|typeerror:\s*unusable|model timed out|reached the maximum of \d+ autonomous steps|paused after \d+ autonomous steps|rate.?limit|quota|high demand|\b50[0234]\b|\b429\b|request failed|failed to contact/i.test(
    text,
  );
}

const GENERIC_CONTINUE_RE = /^(continue|retry|try again|go on|keep going|proceed)\.?$/i;

/**
 * Finds the best user prompt to re-run when clicking Retry on a failed step group
 * or error reply. If the immediately preceding user turn was just "continue" or "retry",
 * looks back for the original substantive task prompt in the session.
 */
export function findRetryPromptForBlock(
  blocks: TimelineBlock[],
  blockIndex: number,
): string | null {
  let fallbackPrompt: string | null = null;
  for (let i = blockIndex - 1; i >= 0; i -= 1) {
    const b = blocks[i];
    if (b.kind !== 'message' || b.item.role !== 'user') continue;
    const text = b.item.text.trim();
    if (!text) continue;
    if (!fallbackPrompt) fallbackPrompt = text;
    if (!GENERIC_CONTINUE_RE.test(text)) {
      return text;
    }
  }
  return fallbackPrompt;
}

/**
 * Groups consecutive intermediate tool/step entries into compact collapsible
 * step_group blocks while keeping user messages and final assistant replies crisp.
 */
export function groupTimelineMessages(messages: ChatStreamItem[]): TimelineBlock[] {
  const blocks: TimelineBlock[] = [];
  let pendingSteps: ChatStreamItem[] = [];

  const flushSteps = () => {
    if (pendingSteps.length === 0) return;
    const first = pendingSteps[0];
    const last = pendingSteps[pendingSteps.length - 1];
    let totalDurationMs = 0;
    let hasError = false;
    let hasDeviation = false;
    let failedStepCount = 0;
    let latestError: StepErrorDetail | null = null;

    for (const step of pendingSteps) {
      if (typeof step.toolCall?.durationMs === 'number') {
        totalDurationMs += step.toolCall.durationMs;
      }
      if (step.toolCall?.status === 'error' || step.toolCall?.status === 'blocked') {
        hasError = true;
        failedStepCount += 1;
      }
      if (step.toolCall?.status === 'deviation') {
        hasDeviation = true;
      }
      const errDetail = extractStepErrorDetail(step);
      if (errDetail) {
        latestError = errDetail;
      }
    }

    blocks.push({
      kind: 'step_group',
      id: `steps_${first.id}`,
      items: pendingSteps,
      totalDurationMs,
      hasError,
      hasDeviation,
      failedStepCount,
      latestError,
      startedAt: first.timestamp,
      endedAt: last.timestamp,
      latestSummary: last.text || (last.toolCall ? formatLiveActionLabel(last.toolCall.name, last.toolCall.args) : 'Step completed'),
    });
    pendingSteps = [];
  };

  for (const item of messages) {
    const isToolStep = Boolean(item.toolCall);
    const isYieldNotice =
      item.role === 'system' && /Human mouse\/keyboard activity detected/i.test(item.text);

    if (isToolStep || (isYieldNotice && pendingSteps.length > 0)) {
      pendingSteps.push(item);
      continue;
    }

    flushSteps();
    blocks.push({
      kind: 'message',
      id: item.id,
      item,
    });
  }

  flushSteps();
  return blocks;
}

/**
 * Upserts a live action step in a bounded sequential history buffer.
 */
export function upsertLiveAction(
  existing: LiveActionStep[],
  next: LiveActionStep,
  maxItems = 12,
): LiveActionStep[] {
  const idx = existing.findIndex((a) => a.id === next.id);
  const copy = [...existing];
  if (idx >= 0) {
    copy[idx] = { ...copy[idx], ...next };
  } else {
    copy.push(next);
  }
  return copy.length > maxItems ? copy.slice(copy.length - maxItems) : copy;
}

function truncate(val: string, maxLen: number): string {
  if (val.length <= maxLen) return val;
  return `${val.slice(0, maxLen - 1)}…`;
}

/**
 * Formats a chat session's messages (including user prompts, tool step outcomes,
 * failed command stderr, and assistant replies) into a clean, paste-ready transcript.
 */
export function formatChatTranscriptForCopy(
  messages: ChatStreamItem[],
  sessionTitle?: string,
): string {
  const lines: string[] = [];
  if (sessionTitle?.trim()) {
    lines.push(`# ${sessionTitle.trim()}`, '');
  }

  for (const item of messages) {
    const time = item.timestamp ? item.timestamp.slice(11, 19) : '';
    if (item.toolCall) {
      const errDetail = extractStepErrorDetail(item);
      const statusTag = errDetail ? 'FAILED' : item.toolCall.status.toUpperCase();
      lines.push(`[${time}] Step (${item.toolCall.name} · ${statusTag}): ${item.text}`);
      if (errDetail?.command) {
        lines.push(`  Command: ${errDetail.command}`);
      }
      if (errDetail?.stderr || errDetail?.error) {
        lines.push(`  Error: ${errDetail.stderr || errDetail.error}`);
      }
      continue;
    }

    const speaker =
      item.role === 'user'
        ? 'You'
        : item.role === 'mcp_host'
          ? item.hostName || 'MCP Host'
          : item.role === 'voice_transcript'
            ? item.hostName || 'Voice'
            : 'OmniDesk';

    const header = time ? `${speaker} (${time}):` : `${speaker}:`;
    lines.push(header);
    if (item.text?.trim()) {
      lines.push(item.text.trim());
    }
    if (item.attachments && item.attachments.length > 0) {
      lines.push(`[${item.attachments.length} image attachment(s)]`);
    }
    lines.push('');
  }

  return lines.join('\n').trim();
}

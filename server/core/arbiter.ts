import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import type {
  ArbiterState,
  ControllerSource,
  ExpectationSpec,
  HostOperatingMode,
  OverlayVisualState,
  PauseForUserState,
  PendingConfirmation,
  SafetyPolicy,
} from '../../shared/types.ts';
import { isBlockedSystemHotkey } from './safety.ts';

export interface LockAcquireRequest {
  source: Exclude<ControllerSource, 'idle'>;
  hostName?: string;
  taskGoal: string;
  requiresForeground?: boolean;
  silentOverlay?: boolean;
  allowDuringPauseForUser?: boolean;
  parentTaskId?: string;
  device?: 'pc' | 'phone';
}

export interface LockHandle {
  taskId: string;
  signal: AbortSignal;
  release: () => void;
}

export interface SafetyEvaluation {
  allowed: boolean;
  requiresConfirmation: boolean;
  modeAction?: 'guide' | 'dry_run';
  reason?: string;
}

export interface PauseForUserResponse {
  resumed: boolean;
  resolvedBy: 'user_resume' | 'user_choice' | 'user_reply' | 'done_when' | 'aborted';
  choice?: string;
  reply?: string;
}

const PRIORITY_RANK: Record<ControllerSource, number> = {
  mcp_host: 3,
  text_chat: 2,
  live_voice: 1,
  idle: 0,
};

const READ_ONLY_SAFE_TOOLS = new Set([
  'get_desktop_state',
  'compile_ui',
  'find_element',
  'abort_active_task',
  'pause_for_user',
  'annotate_screen',
]);

const READ_ONLY_CDP_ACTIONS = new Set([
  'read_dom',
  'get_console',
  'get_network',
  'screenshot',
  'list_tabs',
]);

const READ_ONLY_FS_ACTIONS = new Set(['read', 'list', 'exists']);

const RISKY_TEXT_PATTERN =
  /\b(rm\s+-rf|rmdir|del\s+\/|erase\s+|format\s+[a-z]:|format-volume|clear-disk|remove-item|wipe|drop\s+table|shutdown|restart-computer|reg\s+delete|bcdedit|diskpart|net\s+user|taskkill|stop-process|invoke-expression|\biex\b|pay|checkout|purchase|wire\s+transfer|send\s+email|delete\s+all)\b/i;

const RISKY_HOTKEY_PATTERN = /\b(alt\+f4|shift\+delete)\b/i;

export class PriorityArbiter extends EventEmitter {
  private state: ArbiterState;
  private activeAbortController: AbortController | null = null;
  private phoneAbortController: AbortController | null = null;
  private pendingConfirmResolver: ((approved: boolean) => void) | null = null;
  private pauseForUserResolver: ((res: PauseForUserResponse) => void) | null = null;
  private pauseDoneWhenTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    initialPolicy: SafetyPolicy = 'confirm_risky',
    initialHostMode: HostOperatingMode = 'direct',
    initialHardStopped = false,
  ) {
    super();
    this.state = {
      activeController: 'idle',
      activeHostName: null,
      lastConnectedHost: null,
      hostMode: initialHostMode,
      hostPausedByUser: initialHardStopped,
      hardStopped: initialHardStopped,
      humanIdleYielding: false,
      overlayState: 'idle',
      safetyPolicy: initialPolicy,
      activeTaskId: null,
      activeTaskGoal: null,
      activePhoneController: 'idle',
      activePhoneTaskId: null,
      activePhoneTaskGoal: null,
      pendingConfirmation: null,
      pauseForUser: null,
      voiceSuspendedByMcp: false,
      liveVoiceActive: false,
      updatedAt: new Date().toISOString(),
    };
  }

  getState(): ArbiterState {
    return {
      ...this.state,
      pendingConfirmation: this.state.pendingConfirmation
        ? { ...this.state.pendingConfirmation }
        : null,
      pauseForUser: this.state.pauseForUser ? { ...this.state.pauseForUser } : null,
    };
  }

  isBusyWithHost(): boolean {
    return this.state.activeController === 'mcp_host';
  }

  setSafetyPolicy(policy: SafetyPolicy): ArbiterState {
    this.state.safetyPolicy = policy;
    this.touch();
    return this.getState();
  }

  setHostMode(mode: HostOperatingMode): ArbiterState {
    this.state.hostMode = mode;
    this.touch();
    return this.getState();
  }

  setOverlayState(overlayState: OverlayVisualState): ArbiterState {
    if (this.state.overlayState !== overlayState) {
      this.state.overlayState = overlayState;
      this.touch();
    }
    return this.getState();
  }

  setLiveVoiceActive(active: boolean): ArbiterState {
    if (active && this.state.hardStopped) {
      this.state.liveVoiceActive = false;
      this.state.voiceSuspendedByMcp = false;
    } else if (active && this.state.activeController === 'mcp_host') {
      this.state.voiceSuspendedByMcp = true;
      this.state.liveVoiceActive = false;
      this.emit('voice_yield', {
        reason: `Paused while Priority 1 MCP host (${this.state.activeHostName ?? 'MCP Client'}) holds control.`,
      });
    } else {
      this.state.liveVoiceActive = active;
      if (!active) {
        this.state.voiceSuspendedByMcp = false;
      }
    }
    this.touch();
    return this.getState();
  }

  forcePauseHost(paused: boolean): ArbiterState {
    this.state.hostPausedByUser = paused;
    if (!paused) {
      this.state.hardStopped = false;
    }
    if (paused && this.state.activeController === 'mcp_host') {
      this.abortActive('MCP host paused by console user', true);
    } else {
      this.touch();
    }
    return this.getState();
  }

  /**
   * Hard Stop (triggered via double-clicking Floating Pill or emergency control).
   * Persists across restarts until explicitly resumed via resumeFromHardStop().
   */
  triggerHardStop(reason = 'Hard Stop activated via Floating Pill'): ArbiterState {
    this.state.hardStopped = true;
    this.state.hostPausedByUser = true;
    return this.abortActive(reason);
  }

  resumeFromHardStop(): ArbiterState {
    this.state.hardStopped = false;
    this.state.hostPausedByUser = false;
    this.touch();
    return this.getState();
  }

  /**
   * Acquires exclusive execution lock following strict priority rules:
   * Priority 1 (mcp_host) > Priority 2 (text_chat) > Priority 3 (live_voice).
   * Blocks all automation while hardStopped or while pause_for_user is awaiting human input.
   */
  acquire(req: LockAcquireRequest): LockHandle {
    if (this.state.hardStopped) {
      throw new Error(
        'HARD_STOPPED: OmniDesk automation was hard-stopped by the user. Click Resume on the Floating Pill or Console to re-enable.',
      );
    }

    if (this.state.pauseForUser && !req.allowDuringPauseForUser) {
      throw new Error(
        `PAUSED_FOR_USER: All automation is blocked until the user responds to "${this.state.pauseForUser.message}" or the done_when condition is met.`,
      );
    }

    const lane: 'pc' | 'phone' = req.device === 'phone' ? 'phone' : 'pc';

    if (req.source === 'mcp_host' && lane === 'pc' && this.state.hostPausedByUser) {
      throw new Error(
        'External MCP host execution is currently paused by the user ("Force Pause Host"). Resume host access in the OmniDesk Console to continue.',
      );
    }

    // Allow re-entrant child tool execution within the currently active parent task on EITHER lane
    // so a PC task can smoothly invoke phone tools and a phone task can smoothly invoke PC tools.
    if (req.parentTaskId) {
      const pcParentMatch =
        this.state.activeTaskId === req.parentTaskId &&
        this.state.activeController === req.source &&
        this.activeAbortController;
      const phoneParentMatch =
        this.state.activePhoneTaskId === req.parentTaskId &&
        (this.state.activePhoneController ?? 'idle') === req.source &&
        this.phoneAbortController;
      const matchedController = pcParentMatch
        ? this.activeAbortController!
        : phoneParentMatch
          ? this.phoneAbortController!
          : null;
      if (matchedController) {
        const previousOverlay = this.state.overlayState;
        if (lane === 'pc' && !this.state.pauseForUser) {
          this.state.overlayState = req.requiresForeground ? 'foreground' : 'background';
          this.touch();
        }
        let released = false;
        return {
          taskId: req.parentTaskId,
          signal: matchedController.signal,
          release: () => {
            if (released) return;
            released = true;
            if (lane === 'pc' && this.state.activeTaskId === req.parentTaskId && !this.state.pauseForUser) {
              this.state.overlayState = previousOverlay;
              this.state.humanIdleYielding = false;
              this.touch();
            }
          },
        };
      }
      throw new Error('Parent task is no longer active. The requested step was cancelled.');
    }

    if (lane === 'phone') {
      const currentPhone = this.state.activePhoneController ?? 'idle';
      const incomingRank = PRIORITY_RANK[req.source];
      const currentRank = PRIORITY_RANK[currentPhone];

      if (currentPhone !== 'idle') {
        if (incomingRank < currentRank) {
          throw new Error(
            `Phone control lock held by higher-priority controller (${currentPhone}).`,
          );
        }
        if (incomingRank === currentRank) {
          throw new Error(
            `Another ${req.source === 'mcp_host' ? 'MCP host' : req.source === 'text_chat' ? 'chat' : 'voice'} phone task is already running. Wait for completion or abort it first.`,
          );
        }
        if (incomingRank > currentRank && this.phoneAbortController) {
          this.phoneAbortController.abort(new Error(`Preempted by ${req.source}`));
          this.phoneAbortController = null;
        }
      }

      const taskId = `ptask_${crypto.randomUUID().slice(0, 8)}`;
      const controller = new AbortController();
      this.phoneAbortController = controller;
      this.state.activePhoneController = req.source;
      this.state.activePhoneTaskId = taskId;
      this.state.activePhoneTaskGoal = req.taskGoal;
      this.touch();

      let released = false;
      return {
        taskId,
        signal: controller.signal,
        release: () => {
          if (released) return;
          released = true;
          if (this.state.activePhoneTaskId === taskId) {
            this.phoneAbortController = null;
            this.state.activePhoneController = 'idle';
            this.state.activePhoneTaskId = null;
            this.state.activePhoneTaskGoal = null;
            this.touch();
            if (this.state.activeController === 'idle') {
              this.emit('idle');
            }
          }
        },
      };
    }

    const incomingRank = PRIORITY_RANK[req.source];
    const currentRank = PRIORITY_RANK[this.state.activeController];

    if (this.state.activeController !== 'idle') {
      if (incomingRank < currentRank) {
        throw new Error(
          `Control lock held by higher-priority controller (${this.state.activeController}${
            this.state.activeHostName ? `: ${this.state.activeHostName}` : ''
          }).`,
        );
      }

      if (incomingRank === currentRank) {
        throw new Error(
          `Another ${req.source === 'mcp_host' ? 'MCP host' : req.source === 'text_chat' ? 'chat' : 'voice'} task is already running. Wait for completion or abort it first.`,
        );
      }

      if (incomingRank > currentRank) {
        this.preemptCurrent(`Preempted by Priority 1 controller (${req.hostName ?? req.source})`);
      }
    }

    if (req.source === 'mcp_host' && this.state.liveVoiceActive) {
      this.state.liveVoiceActive = false;
      this.state.voiceSuspendedByMcp = true;
      this.emit('voice_yield', {
        reason: `Auto-muted Live Voice because ${req.hostName ?? 'MCP Host'} acquired Priority 1 control.`,
      });
    }

    const taskId = `task_${crypto.randomUUID().slice(0, 8)}`;
    const controller = new AbortController();
    this.activeAbortController = controller;

    this.state.activeController = req.source;
    this.state.activeHostName = req.source === 'mcp_host' ? req.hostName || 'External MCP Host' : null;
    if (req.source === 'mcp_host') {
      this.state.lastConnectedHost = this.state.activeHostName;
    }
    this.state.activeTaskId = taskId;
    this.state.activeTaskGoal = req.taskGoal;
    this.state.overlayState = this.state.pauseForUser
      ? 'waiting_for_user'
      : req.silentOverlay
        ? 'idle'
        : req.requiresForeground
          ? 'foreground'
          : 'background';
    this.touch();

    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      if (this.state.activeTaskId === taskId) {
        this.activeAbortController = null;
        this.state.activeController = 'idle';
        this.state.activeHostName = null;
        this.state.activeTaskId = null;
        this.state.activeTaskGoal = null;
        this.state.humanIdleYielding = false;
        this.state.overlayState = this.state.pauseForUser ? 'waiting_for_user' : 'idle';
        this.touch();
        this.emit('idle');
      }
    };

    return {
      taskId,
      signal: controller.signal,
      release,
    };
  }

  /**
   * 1-second Human-Idle Yield: before sending any foreground mouse or keyboard
   * event, waits until the human user has been idle for >= thresholdMs (default 1000ms).
   * If the user grabs mouse/keyboard mid-task, automatically pauses foreground input
   * and resumes once idle again (no Resume click needed).
   */
  async waitForHumanIdle(options: {
    getIdleMs: () => Promise<number>;
    thresholdMs?: number;
    pollIntervalMs?: number;
    maxWaitMs?: number;
    signal?: AbortSignal;
  }): Promise<{ waitedMs: number; yielded: boolean }> {
    const thresholdMs = options.thresholdMs ?? 1000;
    const pollIntervalMs = options.pollIntervalMs ?? 150;
    const maxWaitMs = options.maxWaitMs ?? 30_000;
    const startedAt = Date.now();
    let yielded = false;

    while (true) {
      if (options.signal?.aborted) {
        this.state.humanIdleYielding = false;
        this.touch();
        throw new Error('Foreground action aborted while yielding to human input.');
      }

      const idleMs = await options.getIdleMs();
      if (idleMs >= thresholdMs) {
        if (this.state.humanIdleYielding) {
          this.state.humanIdleYielding = false;
          this.touch();
        }
        return { waitedMs: Date.now() - startedAt, yielded };
      }

      if (!yielded) {
        yielded = true;
        this.state.humanIdleYielding = true;
        this.touch();
        this.emit('human_idle_yield', { idleMs, thresholdMs });
      }

      if (Date.now() - startedAt >= maxWaitMs) {
        this.state.humanIdleYielding = false;
        this.touch();
        throw new Error(
          `Timed out waiting for human mouse/keyboard idle (>= ${thresholdMs}ms) after ${maxWaitMs}ms.`,
        );
      }

      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    }
  }

  /**
   * Roadblock handoff (`pause_for_user`): blocks all other automation calls until
   * the human clicks Resume, selects a choice / submits a reply, or the `done_when`
   * screen condition becomes true.
   */
  async startPauseForUser(params: {
    source: Exclude<ControllerSource, 'idle'>;
    hostName?: string;
    message: string;
    choices?: string[];
    inputPlaceholder?: string;
    doneWhen?: ExpectationSpec;
    pollDoneWhen?: () => Promise<boolean>;
    pollIntervalMs?: number;
    timeoutMs?: number;
  }): Promise<PauseForUserResponse> {
    if (this.pauseForUserResolver) {
      this.pauseForUserResolver({ resumed: false, resolvedBy: 'aborted' });
      this.pauseForUserResolver = null;
    }
    this.clearPauseTimer();

    const pauseState: PauseForUserState = {
      id: `pau_${crypto.randomUUID().slice(0, 8)}`,
      source: params.source,
      hostName: params.hostName,
      message: params.message,
      choices: params.choices,
      inputPlaceholder: params.inputPlaceholder,
      doneWhen: params.doneWhen,
      createdAt: new Date().toISOString(),
    };

    this.state.pauseForUser = pauseState;
    this.state.overlayState = 'waiting_for_user';
    this.touch();

    return new Promise<PauseForUserResponse>((resolve) => {
      const finish = (response: PauseForUserResponse) => {
        this.clearPauseTimer();
        clearTimeout(timeoutHandle);
        if (this.state.pauseForUser?.id === pauseState.id) {
          this.state.pauseForUser = null;
          this.state.overlayState =
            this.state.activeController === 'idle' ? 'idle' : 'background';
          this.pauseForUserResolver = null;
          this.touch();
        }
        resolve(response);
      };

      const timeoutHandle = setTimeout(() => {
        finish({ resumed: false, resolvedBy: 'aborted' });
      }, params.timeoutMs ?? 600_000);

      this.pauseForUserResolver = finish;

      if (params.doneWhen && params.pollDoneWhen) {
        this.pauseDoneWhenTimer = setInterval(async () => {
          try {
            const satisfied = await params.pollDoneWhen!();
            if (satisfied && this.state.pauseForUser?.id === pauseState.id) {
              finish({ resumed: true, resolvedBy: 'done_when' });
            }
          } catch {
            // Keep waiting on transient check error
          }
        }, params.pollIntervalMs ?? 1200);
      }
    });
  }

  resolvePauseForUser(
    pauseId: string,
    payload: { choice?: string; reply?: string } = {},
  ): boolean {
    if (!this.state.pauseForUser || this.state.pauseForUser.id !== pauseId) {
      return false;
    }
    const resolver = this.pauseForUserResolver;
    if (!resolver) return false;

    const resolvedBy: PauseForUserResponse['resolvedBy'] = payload.choice
      ? 'user_choice'
      : payload.reply
        ? 'user_reply'
        : 'user_resume';

    resolver({
      resumed: true,
      resolvedBy,
      choice: payload.choice,
      reply: payload.reply,
    });
    return true;
  }

  evaluateSafety(
    toolName: string,
    args: Record<string, unknown>,
    policyOverride?: SafetyPolicy,
  ): SafetyEvaluation {
    // Hard-coded OS safety check runs unconditionally BEFORE policy mode
    if (toolName === 'desktop_action' && typeof args.keys === 'string') {
      const hotkeyCheck = isBlockedSystemHotkey(args.keys);
      if (hotkeyCheck.blocked) {
        return {
          allowed: false,
          requiresConfirmation: false,
          reason: hotkeyCheck.reason,
        };
      }
    }

    const policy = policyOverride ?? this.state.safetyPolicy;

    const isReadOnlyAction =
      READ_ONLY_SAFE_TOOLS.has(toolName) ||
      (toolName === 'browser_cdp_control' &&
        typeof args.action === 'string' &&
        READ_ONLY_CDP_ACTIONS.has(args.action)) ||
      (toolName === 'clipboard_control' && args.action === 'read') ||
      (toolName === 'file_system' &&
        typeof args.action === 'string' &&
        READ_ONLY_FS_ACTIONS.has(args.action));

    if (policy === 'read_only') {
      if (isReadOnlyAction) {
        return { allowed: true, requiresConfirmation: false };
      }
      return {
        allowed: false,
        requiresConfirmation: false,
        reason: `Blocked by Read-Only safety policy (tool: ${toolName}).`,
      };
    }

    if (policy === 'guide') {
      if (
        isReadOnlyAction ||
        toolName === 'delegate_desktop_task' ||
        toolName === 'delegate_browser_task' ||
        toolName === 'delegate_phone_task'
      ) {
        return { allowed: true, requiresConfirmation: false };
      }
      return {
        allowed: true,
        requiresConfirmation: false,
        modeAction: 'guide',
        reason: `Guide Mode: highlight target on screen without touching mouse or keyboard (${toolName}).`,
      };
    }

    if (policy === 'dry_run') {
      if (
        isReadOnlyAction ||
        toolName === 'delegate_desktop_task' ||
        toolName === 'delegate_browser_task' ||
        toolName === 'delegate_phone_task'
      ) {
        return { allowed: true, requiresConfirmation: false };
      }
      return {
        allowed: true,
        requiresConfirmation: false,
        modeAction: 'dry_run',
        reason: `Dry Run Mode: simulate and annotate without executing OS, file, or shell mutations (${toolName}).`,
      };
    }

    if (policy === 'full') {
      return { allowed: true, requiresConfirmation: false };
    }

    if (READ_ONLY_SAFE_TOOLS.has(toolName)) {
      return { allowed: true, requiresConfirmation: false };
    }

    const serialized = JSON.stringify(args);

    if (toolName === 'stop_background_server') {
      return {
        allowed: true,
        requiresConfirmation: true,
        reason: 'Stopping a tracked background server terminates a local process.',
      };
    }

    if (toolName === 'file_system') {
      if (args.action === 'delete') {
        return {
          allowed: true,
          requiresConfirmation: true,
          reason: `Deleting local file or directory "${String(args.path ?? '')}" is destructive.`,
        };
      }
      if (typeof args.action === 'string' && READ_ONLY_FS_ACTIONS.has(args.action)) {
        return { allowed: true, requiresConfirmation: false };
      }
    }

    if (toolName === 'run_command') {
      const cmd = typeof args.command === 'string' ? args.command : '';
      if (RISKY_TEXT_PATTERN.test(cmd)) {
        return {
          allowed: true,
          requiresConfirmation: true,
          reason: 'Shell command contains a potentially destructive or privileged operation.',
        };
      }
    }

    if (toolName === 'desktop_action') {
      const keys = typeof args.keys === 'string' ? args.keys : '';
      const text = typeof args.text === 'string' ? args.text : '';
      const action = typeof args.action === 'string' ? args.action : '';
      if (RISKY_HOTKEY_PATTERN.test(keys)) {
        return {
          allowed: true,
          requiresConfirmation: true,
          reason: `System hotkey "${keys}" can close apps or delete items.`,
        };
      }
      if (RISKY_TEXT_PATTERN.test(text) || action === 'delete') {
        return {
          allowed: true,
          requiresConfirmation: true,
          reason: 'Action matches a destructive or outbound-send pattern.',
        };
      }
    }

    if (toolName === 'start_background_server') {
      const cmd = typeof args.command === 'string' ? args.command : '';
      if (RISKY_TEXT_PATTERN.test(cmd)) {
        return {
          allowed: true,
          requiresConfirmation: true,
          reason: 'Shell command contains a potentially destructive token.',
        };
      }
    }

    if (RISKY_TEXT_PATTERN.test(serialized)) {
      return {
        allowed: true,
        requiresConfirmation: true,
        reason: 'Parameters contain a destructive, payment, or message-sending keyword.',
      };
    }

    return { allowed: true, requiresConfirmation: false };
  }

  async requestConfirmation(params: {
    source: Exclude<ControllerSource, 'idle'>;
    hostName?: string;
    toolName: string;
    summary: string;
    args: Record<string, unknown>;
    riskReason: string;
    timeoutMs?: number;
  }): Promise<boolean> {
    if (this.pendingConfirmResolver) {
      this.pendingConfirmResolver(false);
      this.pendingConfirmResolver = null;
    }

    const confirmation: PendingConfirmation = {
      id: `cfm_${crypto.randomUUID().slice(0, 8)}`,
      source: params.source,
      hostName: params.hostName,
      toolName: params.toolName,
      summary: params.summary,
      args: params.args,
      riskReason: params.riskReason,
      createdAt: new Date().toISOString(),
    };

    this.state.pendingConfirmation = confirmation;
    this.touch();

    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        if (this.state.pendingConfirmation?.id === confirmation.id) {
          this.state.pendingConfirmation = null;
          this.pendingConfirmResolver = null;
          this.touch();
          resolve(false);
        }
      }, params.timeoutMs ?? 120_000);

      this.pendingConfirmResolver = (approved: boolean) => {
        clearTimeout(timer);
        this.state.pendingConfirmation = null;
        this.pendingConfirmResolver = null;
        this.touch();
        resolve(approved);
      };
    });
  }

  resolveConfirmation(confirmationId: string, approved: boolean): boolean {
    if (!this.state.pendingConfirmation || this.state.pendingConfirmation.id !== confirmationId) {
      return false;
    }
    const resolver = this.pendingConfirmResolver;
    if (resolver) {
      resolver(approved);
      return true;
    }
    return false;
  }

  abortActive(reason = 'Aborted by user', preserveObservation = false): ArbiterState {
    if (this.pendingConfirmResolver) {
      this.pendingConfirmResolver(false);
      this.pendingConfirmResolver = null;
    }
    if (this.pauseForUserResolver) {
      this.pauseForUserResolver({ resumed: false, resolvedBy: 'aborted' });
      this.pauseForUserResolver = null;
    }
    this.clearPauseTimer();

    if (this.activeAbortController) {
      this.activeAbortController.abort(new Error(reason));
      this.activeAbortController = null;
    }
    if (this.phoneAbortController) {
      this.phoneAbortController.abort(new Error(reason));
      this.phoneAbortController = null;
    }
    this.state.activeController = 'idle';
    this.state.activeHostName = null;
    this.state.activeTaskId = null;
    this.state.activeTaskGoal = null;
    this.state.activePhoneController = 'idle';
    this.state.activePhoneTaskId = null;
    this.state.activePhoneTaskGoal = null;
    this.state.pendingConfirmation = null;
    this.state.pauseForUser = null;
    this.state.humanIdleYielding = false;
    this.state.overlayState = 'idle';
    this.state.liveVoiceActive = false;
    this.state.voiceSuspendedByMcp = false;
    this.touch();
    this.emit('aborted', { reason, preserveObservation });
    return this.getState();
  }

  private clearPauseTimer(): void {
    if (this.pauseDoneWhenTimer) {
      clearInterval(this.pauseDoneWhenTimer);
      this.pauseDoneWhenTimer = null;
    }
  }

  private preemptCurrent(reason: string): void {
    if (this.pendingConfirmResolver) {
      this.pendingConfirmResolver(false);
      this.pendingConfirmResolver = null;
    }
    if (this.activeAbortController) {
      this.activeAbortController.abort(new Error(reason));
      this.activeAbortController = null;
    }
    this.emit('preempted', {
      previousController: this.state.activeController,
      reason,
    });
  }

  private touch(): void {
    this.state.updatedAt = new Date().toISOString();
    this.emit('state', this.getState());
  }
}

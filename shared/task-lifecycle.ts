export type TaskLifecyclePhase = 'idle' | 'running' | 'completed' | 'failed';

export interface TaskLifecycleEvent {
  phase: TaskLifecyclePhase;
  model: string;
  summary: string;
  autoRestore: boolean;
  phoneTouched?: boolean;
  timestamp: string;
}

export function shouldAutoRestoreConsoleOnTaskEnd(input: {
  phase: TaskLifecyclePhase;
  wasMinimizedForTask: boolean;
  userAborted?: boolean;
}): boolean {
  if (!input.wasMinimizedForTask) return false;
  if (input.userAborted) return false;
  return input.phase === 'completed' || input.phase === 'failed';
}

export function shouldReturnToPhoneAppOnTaskEnd(input: {
  phase: TaskLifecyclePhase;
  phoneActionRan: boolean;
  isActivityResumed: boolean;
  userAborted?: boolean;
}): boolean {
  if (!input.phoneActionRan) return false;
  if (input.isActivityResumed) return false;
  if (input.userAborted) return false;
  return input.phase === 'completed' || input.phase === 'failed';
}

export function resolveRunningModelLabel(input: {
  liveActive?: boolean;
  liveModel?: string | null;
  activeModel?: string | null;
  fallbackModel?: string | null;
}): string {
  const clean = (v: string | null | undefined): string => (typeof v === 'string' ? v.trim() : '');
  if (input.liveActive && clean(input.liveModel)) {
    return clean(input.liveModel);
  }
  return clean(input.activeModel) || clean(input.liveModel) || clean(input.fallbackModel) || 'gemini-2.5-flash';
}

/**
 * Enforces strict mutual exclusivity between the full console and the floating
 * micro-capsule: whenever the console is open the capsule stays hidden, and
 * whenever the console is minimized/hidden the capsule is shown.
 */
export function resolveConsoleCapsuleVisibility(consoleOpen: boolean): {
  showConsole: boolean;
  showCapsule: boolean;
} {
  return consoleOpen
    ? { showConsole: true, showCapsule: false }
    : { showConsole: false, showCapsule: true };
}


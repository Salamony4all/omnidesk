import type { UIElementNode } from '../../shared/types.ts';

export const REDACTED_PASSWORD_TOKEN = '[REDACTED_PASSWORD]';

const AI_ASSISTANT_WINDOW_PATTERNS = [
  /\bchatgpt\b/i,
  /\bcodex\b/i,
  /\bclaude\b/i,
  /\bantigravity\b/i,
  /\bomnidesk\b/i,
];

const SELF_OVERLAY_PATTERNS = [
  /\bomnidesk\b.*\b(pill|pause|overlay|waiting for you|status)\b/i,
  /\b(pause_for_user|resume automation|stop \/ release lock)\b/i,
];

/**
 * Unconditionally wraps untrusted screen text, OCR output, window titles,
 * element names, and clipboard contents to defend against prompt injection.
 */
export function wrapUntrustedScreenData(raw: string): string {
  const sanitized = String(raw ?? '').replace(/<\/?untrusted_screen_data>/gi, '');
  return `<untrusted_screen_data>${sanitized}</untrusted_screen_data>`;
}

/**
 * Unconditionally redacts values from Windows UIA password controls (IsPassword=true).
 */
export function redactPasswordValue(
  value: string | undefined,
  isPassword?: boolean,
  controlType?: string,
  name?: string,
): string | undefined {
  const looksLikePasswordField =
    Boolean(isPassword) ||
    (controlType?.toLowerCase() === 'edit' && /\b(password|passcode|pin|secret)\b/i.test(name ?? ''));

  if (looksLikePasswordField) {
    return REDACTED_PASSWORD_TOKEN;
  }
  return value;
}

export function sanitizeUiNodesForPasswords(nodes: UIElementNode[]): UIElementNode[] {
  return nodes.map((node) => {
    const isPwd =
      Boolean(node.isPassword) ||
      (node.controlType.toLowerCase() === 'edit' &&
        /\b(password|passcode|secret)\b/i.test(node.name));
    return {
      ...node,
      isPassword: isPwd,
      value: isPwd ? REDACTED_PASSWORD_TOKEN : node.value,
    };
  });
}

/**
 * Normalizes a hotkey string into canonical tokens and hard-blocks
 * OS lock / secure-attention sequences (Win+L and Ctrl+Alt+Del) unconditionally.
 */
export function isBlockedSystemHotkey(keys: string | undefined): {
  blocked: boolean;
  reason?: string;
} {
  if (!keys) return { blocked: false };

  const tokens = keys
    .toLowerCase()
    .split(/[+\-\s]+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => {
      if (t === 'windows' || t === 'meta' || t === 'super' || t === 'lwin' || t === 'rwin') {
        return 'win';
      }
      if (t === 'control') return 'ctrl';
      if (t === 'delete') return 'del';
      return t;
    });

  const tokenSet = new Set(tokens);

  if (tokenSet.has('win') && tokenSet.has('l')) {
    return {
      blocked: true,
      reason: 'Hard-coded OS safety guard: Win+L is permanently blocked.',
    };
  }

  if (tokenSet.has('ctrl') && tokenSet.has('alt') && tokenSet.has('del')) {
    return {
      blocked: true,
      reason: 'Hard-coded OS safety guard: Ctrl+Alt+Del is permanently blocked.',
    };
  }

  return { blocked: false };
}

/**
 * Refuses keyboard typing when the foreground window is an AI assistant
 * (ChatGPT, Claude, Antigravity, OmniDesk itself) unless the task explicitly
 * targeted and focused that window.
 */
export function checkAiAssistantWindowGuard(params: {
  action: string;
  activeWindow: string;
  explicitlyTargetedWindow?: string | null;
}): { blocked: boolean; reason?: string } {
  const keyboardActions = new Set(['type', 'hotkey']);
  if (!keyboardActions.has(params.action)) {
    return { blocked: false };
  }

  const fg = (params.activeWindow || '').trim();
  if (!fg) return { blocked: false };

  const matchedAi = AI_ASSISTANT_WINDOW_PATTERNS.some((pattern) => pattern.test(fg));
  if (!matchedAi) {
    return { blocked: false };
  }

  const explicit = (params.explicitlyTargetedWindow || '').trim().toLowerCase();
  if (explicit && fg.toLowerCase().includes(explicit)) {
    return { blocked: false };
  }

  return {
    blocked: true,
    reason: `AI Assistant Window Guard blocked keyboard input while foreground window is "${fg}". Explicitly target and focus this window first if intentional.`,
  };
}

/**
 * Prevents the AI from clicking or interacting with its own OmniDesk pause card
 * or Floating Status Pill so it can never self-dismiss pause_for_user.
 */
export function checkSelfPauseInteractionGuard(params: {
  action: string;
  activeWindow?: string;
  targetLabel?: string;
  windowTitle?: string;
}): { blocked: boolean; reason?: string } {
  const combined = `${params.activeWindow ?? ''} ${params.targetLabel ?? ''} ${params.windowTitle ?? ''}`;
  if (SELF_OVERLAY_PATTERNS.some((p) => p.test(combined))) {
    return {
      blocked: true,
      reason: 'Hard-coded safety guard: AI automation cannot click or dismiss OmniDesk pause cards or status pills.',
    };
  }
  return { blocked: false };
}

export function isVisionDisabled(settingsNoVision: boolean): boolean {
  return process.env.OMNIDESK_DISABLE_VISION === '1' || Boolean(settingsNoVision);
}

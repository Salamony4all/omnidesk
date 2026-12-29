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

const IGNORED_SYSTEM_OVERLAY_TITLE_PATTERNS = [
  /^OmniDesk (?:Capsule|Edge Glow)$/i,
  /^Program Manager$/i,
  /\b(?:nvidia\s+(?:geforce\s+)?overlay|geforce\s+overlay|nvidia\s+share|nvidia\s+app\s+overlay)\b/i,
  /\b(?:xbox\s+game\s+bar|game\s+bar)\b/i,
  /\b(?:amd\s+software.*overlay|radeon\s+software.*overlay)\b/i,
  /\b(?:rivatuner|rtss)\b/i,
  /^Windows Input Experience$/i,
];

const IGNORED_SYSTEM_OVERLAY_PROCESS_PATTERNS = [
  /^nvidia\s*(?:share|overlay)$/i,
  /^nv(?:display\.container|container|sphelper64|shadowplay)$/i,
  /^gamebar$/i,
  /^rtss(?:hooks)?$/i,
  /^textinputhost$/i,
];

const IGNORED_SYSTEM_OVERLAY_CLASS_PATTERNS = [
  /^CEF-OSC-WIDGET$/i,
];

/**
 * Identifies phantom/always-on-top GPU and OS HUD overlay windows (NVIDIA GeForce
 * Overlay, Xbox Game Bar, RTSS, Windows Input Experience, OmniDesk HUDs) that
 * report IsWindowVisible=true even when hidden or transient and should never be
 * exposed as active/open desktop windows or inspected by UI Automation.
 */
export function isIgnoredSystemOverlayWindow(win: {
  title?: string | null;
  processName?: string | null;
  className?: string | null;
}): boolean {
  const title = String(win.title ?? '').trim();
  const proc = String(win.processName ?? '').trim();
  const cls = String(win.className ?? '').trim();
  if (title && IGNORED_SYSTEM_OVERLAY_TITLE_PATTERNS.some((p) => p.test(title))) {
    return true;
  }
  if (proc && IGNORED_SYSTEM_OVERLAY_PROCESS_PATTERNS.some((p) => p.test(proc))) {
    return true;
  }
  if (cls && IGNORED_SYSTEM_OVERLAY_CLASS_PATTERNS.some((p) => p.test(cls))) {
    return true;
  }
  return false;
}

export function filterIgnoredOverlayWindows<
  T extends { title?: string | null; processName?: string | null; className?: string | null },
>(windows: T[]): T[] {
  return windows.filter((w) => !isIgnoredSystemOverlayWindow(w));
}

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
 * Refuses accidental keyboard typing when the foreground window is a native desktop
 * AI assistant app (ChatGPT Desktop, Claude Desktop, Antigravity, Codex, or OmniDesk's
 * own desktop console) unless the task explicitly targeted/focused that window or the
 * user's prompt named that app.
 *
 * Web browser tabs (e.g. ChatGPT, Claude, Gemini, or Google AI Studio in Chrome/Edge/
 * Firefox/Brave/Arc/Opera/Vivaldi) are NEVER blocked so OmniDesk can smoothly prompt
 * or collaborate with other AI models in the browser.
 */
export function checkAiAssistantWindowGuard(params: {
  action: string;
  activeWindow: string;
  explicitlyTargetedWindow?: string | null;
  userPrompt?: string | null;
}): { blocked: boolean; reason?: string } {
  const keyboardActions = new Set(['type', 'hotkey']);
  if (!keyboardActions.has(params.action)) {
    return { blocked: false };
  }

  const fg = (params.activeWindow || '').trim();
  if (!fg) return { blocked: false };

  const isBrowserTab =
    /[-—|]\s*(google chrome|microsoft edge|mozilla firefox|brave|opera|arc|vivaldi|chromium)\s*$/i.test(
      fg,
    );

  // Never block prompting or interacting with web AI models inside a browser tab
  if (isBrowserTab) {
    return { blocked: false };
  }

  const matchedPatterns = AI_ASSISTANT_WINDOW_PATTERNS.filter((pattern) => pattern.test(fg));

  if (matchedPatterns.length === 0) {
    return { blocked: false };
  }

  const explicit = (params.explicitlyTargetedWindow || '').trim().toLowerCase();
  if (explicit && fg.toLowerCase().includes(explicit)) {
    return { blocked: false };
  }

  const promptText = (params.userPrompt || '').trim();
  const isOwnOmniDeskWindow = /\bomnidesk\b/i.test(fg);
  if (promptText && !isOwnOmniDeskWindow) {
    // Allow native external AI apps when the user's prompt explicitly names that app
    // or generally asks to inspect/use installed AI apps/applications/tools/assistants.
    if (
      matchedPatterns.every((pattern) => pattern.test(promptText)) ||
      /\b(ai\s+apps?|ai\s+applications?|ai\s+tools?|ai\s+assistants?|installed\s+ai)\b/i.test(
        promptText,
      )
    ) {
      return { blocked: false };
    }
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

const EXPLICIT_CLOSE_INTENT_RE =
  /\b(close|exit|quit|shut\s*down|kill|terminate|dismiss)\b/i;

/**
 * Prevents accidental raw coordinate clicks on the top-right window Close (X)
 * button of a maximized browser/app when the user did NOT ask to close a window.
 * Guides the agent to use `maximize_window`, `minimize_window`, or `focus_window` instead.
 */
export function checkTitlebarCloseGuard(params: {
  action: string;
  x?: number;
  y?: number;
  resolution?: { width: number; height: number } | null;
  virtualBounds?: { x: number; y: number; width: number; height: number } | null;
  userPrompt?: string | null;
}): { blocked: boolean; reason?: string } {
  const clickActions = new Set(['click', 'double_click']);
  if (!clickActions.has(params.action)) {
    return { blocked: false };
  }
  if (typeof params.x !== 'number' || typeof params.y !== 'number') {
    return { blocked: false };
  }
  if (params.userPrompt && EXPLICIT_CLOSE_INTENT_RE.test(params.userPrompt)) {
    return { blocked: false };
  }

  const originX = params.virtualBounds?.x ?? 0;
  const originY = params.virtualBounds?.y ?? 0;
  const width = params.virtualBounds?.width || params.resolution?.width || 1920;

  const closeZoneLeft = originX + width - 64;
  const closeZoneBottom = originY + 48;

  if (
    params.x >= closeZoneLeft &&
    params.x <= originX + width + 4 &&
    params.y >= originY - 4 &&
    params.y <= closeZoneBottom
  ) {
    return {
      blocked: true,
      reason: `Titlebar Close Guard blocked raw click at (${Math.round(params.x)}, ${Math.round(params.y)}) in the top-right window Close (X) zone. Never click titlebar minimize/maximize/close icons by coordinates — call desktop_action(action="maximize_window" | "minimize_window" | "focus_window", window_title=...) instead.`,
    };
  }

  return { blocked: false };
}

export function isVisionDisabled(settingsNoVision: boolean): boolean {
  return process.env.OMNIDESK_DISABLE_VISION === '1' || Boolean(settingsNoVision);
}

/**
 * Validates that browser-originated mutations or WebSocket upgrades match the
 * server's Host / X-Forwarded-Host header (blocks CSRF, cross-site localhost
 * calls, and opaque `Origin: null` callers). Non-browser CLI/curl callers with
 * no Origin header remain allowed on loopback/authorized requests.
 */
export function isSameOriginRequest(headers: {
  origin?: string | string[];
  host?: string | string[];
  'x-forwarded-host'?: string | string[];
}): { allowed: boolean; reason?: string } {
  const rawOrigin = Array.isArray(headers.origin) ? headers.origin[0] : headers.origin;
  if (!rawOrigin) {
    return { allowed: true };
  }
  const origin = rawOrigin.trim();
  if (!origin || origin.toLowerCase() === 'null') {
    return {
      allowed: false,
      reason: 'Blocked request from opaque/null Origin.',
    };
  }

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    return {
      allowed: false,
      reason: 'Blocked request with malformed Origin header.',
    };
  }

  const forwardedHost = Array.isArray(headers['x-forwarded-host'])
    ? headers['x-forwarded-host'][0]
    : headers['x-forwarded-host'];
  const hostHeader = Array.isArray(headers.host) ? headers.host[0] : headers.host;
  const expectedHosts = new Set<string>();
  for (const h of [forwardedHost, hostHeader]) {
    if (typeof h === 'string' && h.trim()) {
      const first = h.split(',')[0].trim().toLowerCase();
      expectedHosts.add(first);
      // Treat 127.0.0.1:<port> and localhost:<port> as equivalent loopback hosts
      if (first.startsWith('127.0.0.1:')) {
        expectedHosts.add(`localhost:${first.slice('127.0.0.1:'.length)}`);
      } else if (first.startsWith('localhost:')) {
        expectedHosts.add(`127.0.0.1:${first.slice('localhost:'.length)}`);
      } else if (first === '127.0.0.1') {
        expectedHosts.add('localhost');
      } else if (first === 'localhost') {
        expectedHosts.add('127.0.0.1');
      }
    }
  }

  if (expectedHosts.size === 0) {
    return { allowed: false, reason: 'Missing Host header for origin verification.' };
  }

  const originHost = parsedOrigin.host.toLowerCase();
  if (!expectedHosts.has(originHost)) {
    return {
      allowed: false,
      reason: `Cross-origin request blocked (origin "${originHost}" does not match host).`,
    };
  }

  return { allowed: true };
}

/**
 * Restricts Electron shell.openExternal() links strictly to http(s) URLs.
 */
export function isAllowedExternalNavigationUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

const LOOPBACK_HOST_RE = /^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/i;

/**
 * Protects the local Streamable HTTP `/mcp` endpoint against cross-site browser
 * requests and DNS-rebinding attacks while keeping native MCP hosts (Hermes,
 * Codex, Claude Desktop, Antigravity, CLI tools) frictionless.
 */
export function isAllowedMcpRequest(
  headers: {
    origin?: string | string[];
    host?: string | string[];
    'x-forwarded-host'?: string | string[];
  },
  options: {
    hasBearerToken?: boolean;
    desktopLocalOnly?: boolean;
  } = {},
): { allowed: boolean; reason?: string } {
  const rawOrigin = Array.isArray(headers.origin) ? headers.origin[0] : headers.origin;
  if (typeof rawOrigin === 'string' && rawOrigin.trim().length > 0) {
    const originCheck = isSameOriginRequest(headers);
    if (!originCheck.allowed) {
      return {
        allowed: false,
        reason:
          originCheck.reason ||
          'Cross-origin browser request to /mcp blocked. Use a native MCP client or configure OMNIDESK_MCP_TOKEN.',
      };
    }
  }

  // Block DNS-rebinding hosts when bound locally in desktop mode (unless authenticated via Bearer token for tunnels)
  if (options.desktopLocalOnly && !options.hasBearerToken) {
    const rawHost = Array.isArray(headers.host) ? headers.host[0] : headers.host;
    if (typeof rawHost === 'string' && rawHost.trim().length > 0) {
      const host = rawHost.split(',')[0].trim();
      if (!LOOPBACK_HOST_RE.test(host)) {
        return {
          allowed: false,
          reason: `Blocked /mcp request with non-loopback Host header "${host}" (DNS-rebinding protection). Set OMNIDESK_MCP_TOKEN for tunneled remote access.`,
        };
      }
    }
  }

  return { allowed: true };
}

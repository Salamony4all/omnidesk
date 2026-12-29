export interface RemotePollCadenceInput {
  hidden: boolean;
  activeTask: boolean;
  recentInteraction: boolean;
  unchangedStreak: number;
}

/**
 * Computes the adaptive polling delay (ms) for Phone Remote live screen frames.
 * - Returns `null` when the phone tab is backgrounded (`hidden: true`) to save battery/CPU.
 * - Fast cadence (550ms) when an AI step is running or the user just tapped/typed.
 * - Medium cadence (1200ms) right after a screen change.
 * - Idle backoff (2200–2800ms) when the screen has not changed for several ticks.
 */
export function computeRemoteScreenPollMs(input: RemotePollCadenceInput): number | null {
  if (input.hidden) return null;
  if (input.recentInteraction) return 450;
  if (input.activeTask) return 600;
  if (input.unchangedStreak <= 1) return 1200;
  if (input.unchangedStreak <= 4) return 2000;
  return 2800;
}

export interface ZoomedTapInput {
  clientX: number;
  clientY: number;
  rectLeft: number;
  rectTop: number;
  rectWidth: number;
  rectHeight: number;
  zoom: number;
  panX: number;
  panY: number;
}

/**
 * Maps a tap/click inside a zoomed & panned screen viewport back to canonical
 * 0..1000 normalized desktop coordinates.
 *
 * The inner image is transformed via `translate(panX, panY) scale(zoom)` with
 * `transform-origin: center center`, where `panX`/`panY` are in viewport CSS pixels.
 */
export function computeZoomedTapNormCoords(input: ZoomedTapInput): {
  normX: number;
  normY: number;
  xPct: number;
  yPct: number;
} {
  const safeW = Math.max(1, input.rectWidth);
  const safeH = Math.max(1, input.rectHeight);
  const safeZoom = Math.max(1, input.zoom);

  // Offset from viewport center in CSS pixels
  const dxFromCenter = input.clientX - input.rectLeft - safeW / 2;
  const dyFromCenter = input.clientY - input.rectTop - safeH / 2;

  // Undo translate + scale around center to get unzoomed image coordinates
  const imgX = (dxFromCenter - input.panX) / safeZoom + safeW / 2;
  const imgY = (dyFromCenter - input.panY) / safeZoom + safeH / 2;

  const relX = Math.min(Math.max(imgX / safeW, 0), 1);
  const relY = Math.min(Math.max(imgY / safeH, 0), 1);

  return {
    normX: Math.round(relX * 1000),
    normY: Math.round(relY * 1000),
    xPct: relX * 100,
    yPct: relY * 100,
  };
}

/**
 * Clamps pan offsets so the zoomed desktop image never leaves empty black gaps
 * inside the viewport frame.
 */
export function clampPanOffset(params: {
  panX: number;
  panY: number;
  zoom: number;
  width: number;
  height: number;
}): { panX: number; panY: number } {
  const safeZoom = Math.max(1, params.zoom);
  if (safeZoom <= 1) return { panX: 0, panY: 0 };
  const maxPanX = Math.max(0, ((safeZoom - 1) * params.width) / 2);
  const maxPanY = Math.max(0, ((safeZoom - 1) * params.height) / 2);
  return {
    panX: Math.min(Math.max(params.panX, -maxPanX), maxPanX),
    panY: Math.min(Math.max(params.panY, -maxPanY), maxPanY),
  };
}

/**
 * Determines whether a user prompt is a hands-on desktop/app automation task
 * that benefits from minimizing OmniDesk immediately *before* taking the first
 * screenshot so the agent sees the real desktop unobstructed from step 0.
 *
 * Pure conversational/explanation questions return `false` so the console stays open.
 */
export function shouldProactivelyMinimizeForPrompt(prompt: string): boolean {
  const text = String(prompt || '').trim();
  if (!text) return false;

  // Purely informational / conversational questions should keep the console visible
  if (
    /^(?:what|why|how|who|when|where|explain|summarize|tell me|can you explain|help me understand)\b/i.test(
      text,
    ) &&
    !/\b(open|launch|click|type|create|make|build|edit|format|close|minimize|maximize|switch|go to|navigate|scroll|draw|design|move|run|check|inspect|excel|word|powerpoint|chrome|edge|brave|firefox|notepad|vscode|code|antigravity|cursor|claude|chatgpt|spotify|discord|telegram|whatsapp|youtube|figma|photoshop|blender|explorer|terminal)\b/i.test(
      text,
    )
  ) {
    return false;
  }

  return /\b(open|launch|start|click|tap|press|type|write|create|generate|make|build|edit|format|fill|save|export|close|switch|focus|go to|navigate|search|browse|scroll|drag|draw|design|check|inspect|excel|word|powerpoint|outlook|chrome|edge|brave|firefox|notepad|calc|calculator|vscode|vs code|antigravity|cursor|claude|chatgpt|spotify|discord|telegram|whatsapp|figma|photoshop|blender|explorer|folder|desktop|taskbar|window|windows|app|apps|application|applications|screen|table|spreadsheet|document|slide|presentation|email|gmail|youtube|github)\b/i.test(
    text,
  );
}

export interface RemoteQuickKey {
  id: string;
  label: string;
  keys: string;
  ariaLabel: string;
}

export const QUICK_REMOTE_HOTKEYS: RemoteQuickKey[] = [
  { id: 'esc', label: 'Esc', keys: 'Escape', ariaLabel: 'Press Escape' },
  { id: 'backspace', label: 'Bksp', keys: 'Backspace', ariaLabel: 'Press Backspace' },
  { id: 'tab', label: 'Tab', keys: 'Tab', ariaLabel: 'Press Tab' },
  { id: 'alttab', label: 'Alt+Tab', keys: 'Alt+Tab', ariaLabel: 'Switch Windows (Alt+Tab)' },
  { id: 'undo', label: 'Undo', keys: 'Ctrl+z', ariaLabel: 'Undo (Ctrl+Z)' },
  { id: 'save', label: 'Save', keys: 'Ctrl+s', ariaLabel: 'Save (Ctrl+S)' },
  { id: 'win', label: 'Win', keys: 'Win', ariaLabel: 'Press Windows key' },
];

export type RemotePortraitPane = 'split' | 'screen' | 'chat';

export interface RemoteTransportBadge {
  label: string;
  tone: 'emerald' | 'amber';
}

/**
 * Resolves a concise, mobile-visible connection/transport indicator so touch
 * users can immediately see whether they are on WebRTC video, live WebSocket
 * canvas, or HTTP/SSE fallback without relying on hover-only tooltips.
 */
export function resolveRemoteTransportBadge(input: {
  screenStreaming: boolean;
  rtcConnected: boolean;
  wsConnected: boolean;
  connectedSse: boolean;
}): RemoteTransportBadge {
  if (input.screenStreaming) {
    if (input.rtcConnected) return { label: 'Live Video', tone: 'emerald' };
    if (input.wsConnected) return { label: 'Live Stream', tone: 'emerald' };
    if (input.connectedSse) return { label: 'HTTP Fallback', tone: 'amber' };
    return { label: 'Reconnecting', tone: 'amber' };
  }
  if (input.wsConnected) return { label: 'Chat Ready', tone: 'emerald' };
  if (input.connectedSse) return { label: 'HTTP Fallback', tone: 'amber' };
  return { label: 'Connecting', tone: 'amber' };
}

/**
 * Computes the next Phone Remote layout state when toggling live PC screen
 * streaming ON (alongside chat) or OFF (returning to zero-capture chat-only mode).
 */
export function computeNextScreenToggleState(current: {
  screenStreaming: boolean;
}): {
  screenStreaming: boolean;
  portraitPane: RemotePortraitPane;
  fullscreenScreen: boolean;
} {
  if (!current.screenStreaming) {
    return {
      screenStreaming: true,
      portraitPane: 'split',
      fullscreenScreen: false,
    };
  }
  return {
    screenStreaming: false,
    portraitPane: 'chat',
    fullscreenScreen: false,
  };
}

/**
 * Strips whitespace/hyphens and uppercases a pairing or session reconnect code.
 */
export function normalizeRemoteCodeInput(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/[\s-]+/g, '')
    .toUpperCase();
}

/**
 * Formats an 8-character session reconnect code as `XXXX-XXXX` for display.
 */
export function formatRemoteSessionCode(raw: string): string {
  const cleaned = normalizeRemoteCodeInput(raw);
  if (cleaned.length !== 8) return cleaned;
  return `${cleaned.slice(0, 4)}-${cleaned.slice(4)}`;
}

/**
 * Classifies a user-entered Phone Remote code into a 6-digit pairing code,
 * an 8-character alphanumeric session reconnect code, a QR token, or empty.
 */
export function classifyRemoteCodeInput(
  raw: string,
): 'empty' | 'pairing_pin' | 'session_code' | 'qr_token' {
  const cleaned = normalizeRemoteCodeInput(raw);
  if (!cleaned) return 'empty';
  if (/^\d{6}$/.test(cleaned)) return 'pairing_pin';
  if (/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/.test(cleaned)) return 'session_code';
  return 'qr_token';
}

/** 256-bit bearer tokens are 64 hex characters. QR pairing tokens are 32 hex characters. */
export function isRemoteBearerToken(raw: string): boolean {
  return /^[0-9a-f]{64}$/i.test(String(raw || '').trim());
}

/**
 * Detects half-open WebSocket connections (common after a mobile screen locks
 * or switches Wi-Fi/cellular) when pings stop receiving pongs past `staleThresholdMs`.
 */
export function isRemoteSocketStale(input: {
  lastPingSentAtMs: number;
  lastPongReceivedAtMs: number;
  nowMs: number;
  staleThresholdMs?: number;
}): boolean {
  const threshold = input.staleThresholdMs ?? 8500;
  if (input.lastPingSentAtMs <= 0) return false;
  if (input.lastPongReceivedAtMs >= input.lastPingSentAtMs) return false;
  return input.nowMs - input.lastPingSentAtMs >= threshold;
}

/**
 * Determines whether a phone voice session should stay alive when the page or
 * Android companion app is minimized (`document.hidden === true`).
 *
 * - An active finger-press Hold-to-Talk (`pttHolding`) releases on hide so the
 *   mic is never stuck if the user's finger lifts off-screen.
 * - A Live Voice conversation (`liveActive` or `liveConnecting`) MUST stay
 *   connected so phone-wide actions (Home screen, launching YouTube Music,
 *   switching apps) continue seamlessly while the Floating Voice Orb takes over.
 */
export function shouldKeepPhoneLiveVoiceOnHide(input: {
  liveActive: boolean;
  liveConnecting: boolean;
  pttHolding: boolean;
  hasNativeHost: boolean;
}): boolean {
  if (input.pttHolding) return false;
  if (input.liveActive || input.liveConnecting) return true;
  return false;
}

export const REMOTE_SESSION_CODE_STORAGE_KEY = 'omnidesk_remote_session_code';

/** Returns true when `raw` matches an active 8-character session reconnect code. */
export function isValidRemoteSessionCode(raw: string | null | undefined): boolean {
  return classifyRemoteCodeInput(raw || '') === 'session_code';
}

/**
 * Classifies a `/api/remote/revive` failure so temporary network issues,
 * PC restarts, 5xx tunnel errors, or paused Phone Remote preserve the saved
 * session code for 1-tap Refresh — clearing it ONLY on a confirmed 401 revoke.
 */
export function classifyReviveFailure(input: {
  status: number | null;
  usedSessionCode: boolean;
  networkError?: boolean;
}): {
  keepSessionCode: boolean;
  confirmedRevoked: boolean;
  message: string;
} {
  if (
    input.networkError ||
    input.status === null ||
    input.status >= 500 ||
    input.status === 408 ||
    input.status === 429
  ) {
    return {
      keepSessionCode: true,
      confirmedRevoked: false,
      message: 'Unable to reach host PC right now. Check Wi-Fi/tunnel and tap Refresh.',
    };
  }
  if (input.status === 403) {
    return {
      keepSessionCode: true,
      confirmedRevoked: false,
      message: 'Phone Remote is paused on host PC. Enable it on PC and tap Refresh.',
    };
  }
  if (input.status === 401 && input.usedSessionCode) {
    return {
      keepSessionCode: false,
      confirmedRevoked: true,
      message: 'Session was revoked on host PC. Scan the QR code or enter a new code to pair.',
    };
  }
  if (input.status === 401 && !input.usedSessionCode) {
    return {
      keepSessionCode: true,
      confirmedRevoked: false,
      message: 'Session token expired. Tap Refresh to reconnect.',
    };
  }
  return {
    keepSessionCode: true,
    confirmedRevoked: false,
    message: 'Could not reconnect right now. Tap Refresh to try again.',
  };
}

/**
 * Formats a concise single-line status caption shared by the in-app
 * PhoneVoiceOrb and the system-wide Android Floating Voice Orb capsule.
 */
export function formatPhoneVoiceOrbCaption(input: {
  active: boolean;
  connecting: boolean;
  target: 'pc' | 'phone';
  toolHint?: string | null;
  transcript?: string | null;
  aiMuted?: boolean;
  aiLevel?: number;
}): string {
  const hint = typeof input.toolHint === 'string' ? input.toolHint.trim() : '';
  if (hint) {
    return hint.length > 52 ? `${hint.slice(0, 51)}…` : hint;
  }
  if (input.connecting && !input.active) {
    return 'Connecting voice…';
  }
  const spoken = typeof input.transcript === 'string' ? input.transcript.replace(/\s+/g, ' ').trim() : '';
  if (spoken) {
    return spoken.length > 52 ? `${spoken.slice(0, 51)}…` : spoken;
  }
  if (input.active) {
    if (!input.aiMuted && (input.aiLevel ?? 0) > 0.12) {
      return 'Speaking…';
    }
    return `Listening · ${input.target === 'phone' ? 'Phone' : 'PC'}`;
  }
  return '';
}

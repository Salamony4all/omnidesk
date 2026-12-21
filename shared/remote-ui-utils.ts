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
    !/\b(open|launch|click|type|create|make|build|edit|format|close|minimize|maximize|switch|go to|navigate|scroll|draw|design|move|run|excel|word|powerpoint|chrome|edge|notepad|vscode|code|figma|photoshop|blender|explorer|terminal)\b/i.test(
      text,
    )
  ) {
    return false;
  }

  return /\b(open|launch|start|click|tap|press|type|write|create|generate|make|build|edit|format|fill|save|export|close|switch|focus|go to|navigate|search|browse|scroll|drag|draw|design|excel|word|powerpoint|outlook|chrome|edge|firefox|notepad|calc|calculator|vscode|vs code|figma|photoshop|blender|explorer|folder|desktop|window|app|screen|table|spreadsheet|document|slide|presentation|email|gmail|youtube|github)\b/i.test(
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


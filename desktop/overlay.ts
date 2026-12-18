import path from 'node:path';
import { BrowserWindow, ipcMain, screen } from 'electron';

export interface OverlayProviderItem {
  id: string;
  badge: string;
  name: string;
  status: string;
  latencyMs: number | null;
  selectedModel: string;
  models: Array<{
    id: string;
    label: string;
    tags: string[];
  }>;
}

export interface OverlayProvidersSnapshot {
  activeProvider: string;
  activeModel: string;
  googleTierPreference: 'free' | 'billed' | 'auto';
  items: OverlayProviderItem[];
}

export interface OverlayChatMessage {
  id: string;
  role: string;
  text: string;
  timestamp: string;
  attachmentCount?: number;
}

export interface OverlayActionStep {
  id: string;
  toolName: string;
  label: string;
  status: string;
  startedAt: string;
  durationMs?: number;
}

export interface OverlayAiCursorEvent {
  x: number;
  y: number;
  toX?: number;
  toY?: number;
  action: string;
  label: string;
  timestamp: string;
}

export interface OverlaySyncState {
  overlayState: 'idle' | 'background' | 'foreground' | 'waiting_for_user';
  hardStopped: boolean;
  hostPausedByUser: boolean;
  humanIdleYielding: boolean;
  waitingMessage: string | null;
  hostMode?: 'direct' | 'delegate';
  chatBusy?: boolean;
  coSupportCursor?: boolean;
  lastAiCursor?: OverlayAiCursorEvent | null;
  recentMessages?: OverlayChatMessage[];
  recentActions?: OverlayActionStep[];
  providers?: OverlayProvidersSnapshot;
}

export interface DesktopOverlayController {
  update: (state: OverlaySyncState) => void;
  showAiCursor: (event: OverlayAiCursorEvent) => void;
  setPillVisible: (visible: boolean) => void;
  isPillVisible: () => boolean;
  destroy: () => void;
}

export interface DesktopOverlayOptions {
  onOpenProviderSettings?: () => void;
  onOpenConsole?: () => void;
  onPillVisibilityChanged?: (visible: boolean) => void;
}

function buildEdgeGlowHtml(): string {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>OmniDesk Edge Glow</title>
<style>
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: transparent !important;
    pointer-events: none;
  }
  #frame {
    box-sizing: border-box;
    width: 100vw;
    height: 100vh;
    transition: box-shadow 180ms ease, border-color 180ms ease;
    border: 0px solid transparent;
  }
  #frame.background {
    border: 3px solid rgba(59, 130, 246, 0.7);
    box-shadow: inset 0 0 28px rgba(59, 130, 246, 0.35);
  }
  #frame.foreground, #frame.waiting_for_user {
    border: 4px solid rgba(96, 165, 250, 0.98);
    animation: edgeGlow 2.2s ease-in-out infinite;
  }
  @keyframes edgeGlow {
    0%, 100% { box-shadow: inset 0 0 40px rgba(59, 130, 246, 0.55), inset 0 0 90px rgba(37, 99, 235, 0.3); }
    50% { box-shadow: inset 0 0 70px rgba(96, 165, 250, 0.85), inset 0 0 140px rgba(37, 99, 235, 0.5); }
  }
  #frame.hard_stopped {
    border: 3px solid rgba(239, 68, 68, 0.85);
    box-shadow: inset 0 0 24px rgba(239, 68, 68, 0.3);
  }
  #aiCursor {
    position: fixed;
    top: 0;
    left: 0;
    z-index: 20;
    opacity: 0;
    pointer-events: none;
    will-change: transform, opacity;
    transition: transform 220ms cubic-bezier(0.16, 1, 0.3, 1), opacity 200ms ease;
    display: flex;
    align-items: flex-start;
    gap: 6px;
  }
  #aiCursor.visible { opacity: 1; }
  .ai-pointer-wrap {
    position: relative;
    width: 24px;
    height: 24px;
    flex-shrink: 0;
  }
  .ai-pointer-halo {
    position: absolute;
    left: -5px;
    top: -5px;
    width: 14px;
    height: 14px;
    border-radius: 9999px;
    background: rgba(99, 102, 241, 0.32);
    box-shadow: 0 0 14px rgba(99, 102, 241, 0.85);
    animation: aiHaloPulse 1.4s ease-in-out infinite;
  }
  @keyframes aiHaloPulse {
    0%, 100% { transform: scale(0.85); opacity: 0.65; }
    50% { transform: scale(1.3); opacity: 1; }
  }
  .ai-arrow {
    position: relative;
    width: 24px;
    height: 24px;
    filter: drop-shadow(0 3px 8px rgba(15, 23, 42, 0.55));
    flex-shrink: 0;
  }
  .ai-badge {
    margin-top: 15px;
    padding: 4px 10px;
    border-radius: 9999px;
    background: rgba(15, 23, 42, 0.94);
    border: 1px solid rgba(129, 140, 248, 0.72);
    color: #F8FAFC;
    font-family: 'Segoe UI Variable', 'Segoe UI', system-ui, sans-serif;
    font-size: 11px;
    font-weight: 600;
    white-space: nowrap;
    max-width: 260px;
    overflow: hidden;
    text-overflow: ellipsis;
    box-shadow: 0 6px 18px rgba(15, 23, 42, 0.42);
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .ai-badge-dot {
    width: 6px;
    height: 6px;
    border-radius: 9999px;
    background: #818CF8;
    flex-shrink: 0;
  }
  .ai-badge-coords {
    font-family: ui-monospace, Consolas, monospace;
    font-size: 10px;
    font-weight: 500;
    color: #C7D2FE;
  }
  #aiRipple {
    position: fixed;
    top: 0;
    left: 0;
    width: 34px;
    height: 34px;
    margin-left: -17px;
    margin-top: -17px;
    border-radius: 9999px;
    border: 2px solid rgba(99, 102, 241, 0.95);
    background: rgba(99, 102, 241, 0.16);
    opacity: 0;
    pointer-events: none;
    z-index: 15;
  }
  #aiRipple.pulse {
    animation: aiClickPulse 480ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
  }
  @keyframes aiClickPulse {
    0% { opacity: 0.95; transform: translate3d(var(--rx, 0px), var(--ry, 0px), 0) scale(0.32); }
    100% { opacity: 0; transform: translate3d(var(--rx, 0px), var(--ry, 0px), 0) scale(1.75); }
  }
</style>
</head>
<body>
  <div id="frame"></div>
  <div id="aiRipple"></div>
  <div id="aiCursor">
    <span class="ai-pointer-wrap">
      <span class="ai-pointer-halo"></span>
      <svg class="ai-arrow" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M4.2 2.8L19.8 11.4L12.8 13.5L10.2 20.6L4.2 2.8Z" fill="#4F46E5" stroke="#FFFFFF" stroke-width="1.8" stroke-linejoin="round"/>
      </svg>
    </span>
    <span id="aiBadge" class="ai-badge">
      <span class="ai-badge-dot"></span>
      <span id="aiBadgeText">OmniDesk AI</span>
      <span id="aiBadgeCoords" class="ai-badge-coords"></span>
    </span>
  </div>
  <script>
    var cursorHideTimer = null;
    window.__setEdgeState = function(cls) {
      var el = document.getElementById('frame');
      if (el) el.className = cls || '';
    };
    window.__showAiCursor = function(ev) {
      var cur = document.getElementById('aiCursor');
      var badgeText = document.getElementById('aiBadgeText');
      var badgeCoords = document.getElementById('aiBadgeCoords');
      var ripple = document.getElementById('aiRipple');
      if (!cur || !ev) return;
      var x = Math.round(Number(ev.x) || 0);
      var y = Math.round(Number(ev.y) || 0);
      cur.style.transform = 'translate3d(' + x + 'px, ' + y + 'px, 0)';
      cur.classList.add('visible');
      if (badgeText) {
        badgeText.textContent = 'OmniDesk AI · ' + (ev.label || ev.action || 'Acting');
      }
      if (badgeCoords && typeof ev.physX === 'number' && typeof ev.physY === 'number') {
        badgeCoords.textContent = '(' + ev.physX + ', ' + ev.physY + ')';
      }
      if (ripple && (ev.action === 'click' || ev.action === 'double_click' || ev.action === 'right_click' || ev.action === 'middle_click' || ev.action === 'scroll' || ev.action === 'drag')) {
        ripple.style.setProperty('--rx', x + 'px');
        ripple.style.setProperty('--ry', y + 'px');
        ripple.classList.remove('pulse');
        void ripple.offsetWidth;
        ripple.classList.add('pulse');
      }
      if (cursorHideTimer) clearTimeout(cursorHideTimer);
      cursorHideTimer = setTimeout(function() {
        cur.classList.remove('visible');
      }, 2800);
    };
  </script>
</body>
</html>`;
}


export function createDesktopOverlayController(
  port: number,
  options: DesktopOverlayOptions = {},
): DesktopOverlayController {
  const display = screen.getPrimaryDisplay();
  const { x, y, width, height } = display.bounds;
  const workArea = display.workArea;

  // 1) Click-through frameless screen-edge glow overlay
  const edgeWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    transparent: true,
    backgroundColor: '#00000000',
    frame: false,
    thickFrame: false,
    autoHideMenuBar: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    show: false,
    title: 'OmniDesk Edge Glow',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  edgeWindow.setMenu(null);
  edgeWindow.setAlwaysOnTop(true, 'screen-saver');
  edgeWindow.setIgnoreMouseEvents(true, { forward: true });
  if (typeof edgeWindow.setContentProtection === 'function') {
    edgeWindow.setContentProtection(true);
  }
  // Windows can clamp new windows to the work area (leaving the taskbar strip uncovered); force full display bounds.
  const fitEdgeToScreen = () => {
    if (edgeWindow.isDestroyed()) return;
    const b = screen.getPrimaryDisplay().bounds;
    edgeWindow.setBounds({ x: b.x, y: b.y, width: b.width, height: b.height }, false);
  };
  fitEdgeToScreen();
  edgeWindow.on('show', fitEdgeToScreen);
  edgeWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(buildEdgeGlowHtml())}`);

  // 2) Frameless transparent always-on-top Floating Capsule (Light default + Dark toggle)
  const pillWidth = Math.min(720, workArea.width - 32);
  const compactWidth = 190;
  const collapsedHeight = 62;
  const actionsHeight = 286;
  const promptHeight = 440;
  const modelsHeight = 446;

  const pillWindow = new BrowserWindow({
    x: Math.round(workArea.x + (workArea.width - compactWidth) / 2),
    y: workArea.y + 8,
    width: compactWidth,
    height: collapsedHeight,
    transparent: true,
    backgroundColor: '#00000000',
    frame: false,
    thickFrame: false,
    autoHideMenuBar: true,
    roundedCorners: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    show: true,
    title: 'OmniDesk Capsule',
    webPreferences: {
      preload: path.join(__dirname, 'pill-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  pillWindow.setMenu(null);
  pillWindow.setAlwaysOnTop(true, 'screen-saver');
  if (typeof pillWindow.setContentProtection === 'function') {
    pillWindow.setContentProtection(true);
  }
  pillWindow.loadURL(`http://127.0.0.1:${port}/capsule-overlay`).catch(() => {});

  // Resize frameless transparent capsule cleanly upward (or downward near top screen edge)
  // while keeping the pill bar anchored at its exact screen Y so hover never flickers.
  let currentExpandDirection: 'up' | 'down' = 'down';

  const handlePillResize = (
    event: Electron.IpcMainEvent,
    mode: 'none' | 'models' | 'prompt' | 'actions' | boolean,
  ) => {
    if (pillWindow.isDestroyed() || event.sender !== pillWindow.webContents) return;
    const normalized = typeof mode === 'string' ? mode : mode ? 'models' : 'none';
    const bounds = pillWindow.getBounds();
    const activeWorkArea = screen.getDisplayMatching(bounds).workArea;
    const isCurrentlyExpanded = bounds.height > collapsedHeight + 4;
    const pillY =
      isCurrentlyExpanded && currentExpandDirection === 'up'
        ? bounds.y + bounds.height - collapsedHeight
        : bounds.y;

    let nextY: number;
    let targetHeight: number;
    let nextDirection: 'up' | 'down';

    if (normalized === 'none') {
      targetHeight = collapsedHeight;
      nextY = Math.min(
        Math.max(activeWorkArea.y + 8, pillY),
        activeWorkArea.y + activeWorkArea.height - collapsedHeight - 8,
      );
      nextDirection = 'up';
    } else {
      targetHeight =
        normalized === 'models'
          ? modelsHeight
          : normalized === 'actions'
            ? actionsHeight
            : promptHeight;
      const upY = pillY + collapsedHeight - targetHeight;
      if (upY >= activeWorkArea.y + 8) {
        nextY = upY;
        nextDirection = 'up';
      } else {
        const maxDownY = Math.max(
          activeWorkArea.y + 8,
          activeWorkArea.y + activeWorkArea.height - targetHeight - 8,
        );
        nextY = Math.min(Math.max(activeWorkArea.y + 8, pillY), maxDownY);
        nextDirection = 'down';
      }
    }

    currentExpandDirection = nextDirection;
    pillWindow.webContents
      .executeJavaScript(
        `window.__setExpandDirection && window.__setExpandDirection(${JSON.stringify(nextDirection)});`,
      )
      .catch(() => {});

    pillWindow.setBounds(
      {
        x: bounds.x,
        y: nextY,
        width: bounds.width,
        height: targetHeight,
      },
      false,
    );
  };

  const handleOpenSettings = (event: Electron.IpcMainEvent) => {
    if (pillWindow.isDestroyed() || event.sender !== pillWindow.webContents) return;
    options.onOpenProviderSettings?.();
  };

  const handleOpenConsole = (event: Electron.IpcMainEvent) => {
    if (pillWindow.isDestroyed() || event.sender !== pillWindow.webContents) return;
    options.onOpenConsole?.();
  };

  const handleHidePill = (event: Electron.IpcMainEvent) => {
    if (pillWindow.isDestroyed() || event.sender !== pillWindow.webContents) return;
    pillWindow.hide();
    options.onPillVisibilityChanged?.(false);
  };

  const handlePillCompact = (event: Electron.IpcMainEvent, compact: boolean) => {
    if (pillWindow.isDestroyed() || event.sender !== pillWindow.webContents) return;
    const bounds = pillWindow.getBounds();
    const width = compact ? compactWidth : pillWidth;
    const centerX = bounds.x + bounds.width / 2;
    const wa = screen.getDisplayMatching(bounds).workArea;
    const x = Math.min(Math.max(wa.x, Math.round(centerX - width / 2)), wa.x + wa.width - width);
    pillWindow.setBounds({ x, y: bounds.y, width, height: bounds.height }, false);
  };

  ipcMain.on('omnidesk:pill-compact', handlePillCompact);
  ipcMain.on('omnidesk:pill-resize', handlePillResize);
  ipcMain.on('omnidesk:open-provider-settings', handleOpenSettings);
  ipcMain.on('omnidesk:open-console', handleOpenConsole);
  ipcMain.on('omnidesk:hide-pill', handleHidePill);

  let lastState: OverlaySyncState = {
    overlayState: 'idle',
    hardStopped: false,
    hostPausedByUser: false,
    humanIdleYielding: false,
    waitingMessage: null,
    hostMode: 'direct',
  };

  let cursorActiveUntil = 0;
  let edgeHideTimer: ReturnType<typeof setTimeout> | null = null;

  const getEdgeClass = (state: OverlaySyncState): string =>
    state.hardStopped
      ? 'hard_stopped'
      : state.overlayState !== 'idle'
        ? state.overlayState
        : '';

  const applyToWindows = (state: OverlaySyncState) => {
    lastState = state;
    const edgeClass = getEdgeClass(state);

    if (!edgeWindow.isDestroyed()) {
      if (edgeClass) {
        if (!edgeWindow.isVisible()) edgeWindow.showInactive();
        edgeWindow.webContents
          .executeJavaScript(`window.__setEdgeState && window.__setEdgeState(${JSON.stringify(edgeClass)});`)
          .catch(() => {});
      } else {
        edgeWindow.webContents
          .executeJavaScript(`window.__setEdgeState && window.__setEdgeState("");`)
          .catch(() => {});
        if (Date.now() >= cursorActiveUntil) {
          edgeWindow.hide();
        }
      }
    }

    if (!pillWindow.isDestroyed()) {
      pillWindow.webContents
        .executeJavaScript(`window.__setPillState && window.__setPillState(${JSON.stringify(state)});`)
        .catch(() => {});
    }
  };

  const showAiCursor = (event: OverlayAiCursorEvent) => {
    if (edgeWindow.isDestroyed()) return;
    const dipPt =
      typeof screen.screenToDipPoint === 'function'
        ? screen.screenToDipPoint({ x: event.x, y: event.y })
        : { x: event.x, y: event.y };
    const edgeBounds = edgeWindow.getBounds();
    const localX = Math.round(dipPt.x - edgeBounds.x);
    const localY = Math.round(dipPt.y - edgeBounds.y);

    cursorActiveUntil = Date.now() + 2950;
    if (!edgeWindow.isVisible()) edgeWindow.showInactive();
    edgeWindow.webContents
      .executeJavaScript(
        `window.__showAiCursor && window.__showAiCursor(${JSON.stringify({
          x: localX,
          y: localY,
          physX: Math.round(event.x),
          physY: Math.round(event.y),
          action: event.action,
          label: event.label,
        })});`,
      )
      .catch(() => {});

    if (edgeHideTimer) clearTimeout(edgeHideTimer);
    edgeHideTimer = setTimeout(() => {
      edgeHideTimer = null;
      if (!edgeWindow.isDestroyed() && !getEdgeClass(lastState) && Date.now() >= cursorActiveUntil) {
        edgeWindow.hide();
      }
    }, 3000);
  };

  edgeWindow.webContents.once('did-finish-load', () => applyToWindows(lastState));
  pillWindow.webContents.once('did-finish-load', () => applyToWindows(lastState));

  return {
    update: applyToWindows,
    showAiCursor,
    setPillVisible: (visible: boolean) => {
      if (pillWindow.isDestroyed()) return;
      if (visible) {
        pillWindow.showInactive();
        pillWindow.webContents
          .executeJavaScript(`window.__animateCapsuleEnter && window.__animateCapsuleEnter();`)
          .catch(() => {});
      } else {
        pillWindow.hide();
      }
      options.onPillVisibilityChanged?.(visible);
    },
    isPillVisible: () => !pillWindow.isDestroyed() && pillWindow.isVisible(),
    destroy: () => {
      if (edgeHideTimer) clearTimeout(edgeHideTimer);
      ipcMain.removeListener('omnidesk:pill-compact', handlePillCompact);
      ipcMain.removeListener('omnidesk:pill-resize', handlePillResize);
      ipcMain.removeListener('omnidesk:open-provider-settings', handleOpenSettings);
      ipcMain.removeListener('omnidesk:open-console', handleOpenConsole);
      ipcMain.removeListener('omnidesk:hide-pill', handleHidePill);
      if (!edgeWindow.isDestroyed()) edgeWindow.destroy();
      if (!pillWindow.isDestroyed()) pillWindow.destroy();
    },
  };
}

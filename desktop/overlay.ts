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
  safetyPolicy?: 'full' | 'confirm_risky' | 'read_only';
  hostMode?: 'direct' | 'delegate';
  chatBusy?: boolean;
  isInAction?: boolean;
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
    opacity: 0;
    transition: opacity 380ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 380ms ease, border-color 380ms ease;
    border: 1px solid transparent;
  }
  #frame.background {
    opacity: 1;
    border: 1.5px solid rgba(56, 189, 248, 0.28);
    box-shadow: inset 0 0 22px rgba(56, 189, 248, 0.13), inset 0 0 46px rgba(59, 130, 246, 0.06);
  }
  #frame.foreground, #frame.waiting_for_user {
    opacity: 1;
    border: 2px solid rgba(56, 189, 248, 0.42);
    animation: edgeGlow 3.2s ease-in-out infinite;
  }
  @keyframes edgeGlow {
    0%, 100% {
      box-shadow: inset 0 0 24px rgba(56, 189, 248, 0.15), inset 0 0 54px rgba(59, 130, 246, 0.07);
    }
    50% {
      box-shadow: inset 0 0 36px rgba(56, 189, 248, 0.24), inset 0 0 74px rgba(59, 130, 246, 0.11);
    }
  }
  #frame.hard_stopped {
    opacity: 1;
    border: 2px solid rgba(239, 68, 68, 0.36);
    box-shadow: inset 0 0 22px rgba(239, 68, 68, 0.13);
  }
  @media (prefers-reduced-motion: reduce) {
    #frame.foreground, #frame.waiting_for_user {
      animation: none;
      box-shadow: inset 0 0 26px rgba(56, 189, 248, 0.18), inset 0 0 56px rgba(59, 130, 246, 0.08);
    }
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
  const workArea = display.workArea;

  // 1) Lazy click-through frameless screen-edge glow overlay.
  // Created on demand only while OmniDesk is actively running or showing the AI cursor,
  // and destroyed after 20s of idle so we do NOT hold a resident 1920x1080 transparent
  // Chromium GPU surface in RAM when the app is left open idle.
  let edgeWindow: BrowserWindow | null = null;
  let edgeReady = false;
  let edgeDestroyTimer: ReturnType<typeof setTimeout> | null = null;

  const fitEdgeToScreen = (win: BrowserWindow) => {
    if (win.isDestroyed()) return;
    const displays = typeof screen.getAllDisplays === 'function' ? screen.getAllDisplays() : [];
    if (displays.length > 0) {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const d of displays) {
        minX = Math.min(minX, d.bounds.x);
        minY = Math.min(minY, d.bounds.y);
        maxX = Math.max(maxX, d.bounds.x + d.bounds.width);
        maxY = Math.max(maxY, d.bounds.y + d.bounds.height);
      }
      win.setBounds({ x: minX, y: minY, width: maxX - minX, height: maxY - minY }, false);
      return;
    }
    const b = screen.getPrimaryDisplay().bounds;
    win.setBounds({ x: b.x, y: b.y, width: b.width, height: b.height }, false);
  };

  const ensureEdgeWindow = (): BrowserWindow => {
    if (edgeDestroyTimer) {
      clearTimeout(edgeDestroyTimer);
      edgeDestroyTimer = null;
    }
    if (edgeWindow && !edgeWindow.isDestroyed()) {
      return edgeWindow;
    }
    const b = screen.getPrimaryDisplay().bounds;
    edgeReady = false;
    const win = new BrowserWindow({
      x: b.x,
      y: b.y,
      width: b.width,
      height: b.height,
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
    win.setMenu(null);
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setIgnoreMouseEvents(true, { forward: true });
    if (typeof win.setContentProtection === 'function') {
      win.setContentProtection(true);
    }
    fitEdgeToScreen(win);
    win.on('show', () => fitEdgeToScreen(win));
    win.on('closed', () => {
      if (edgeWindow === win) {
        edgeWindow = null;
        edgeReady = false;
      }
    });
    win.webContents.once('did-finish-load', () => {
      edgeReady = true;
      if (edgeWindow === win && !win.isDestroyed()) {
        const cls = getEdgeClass(lastState);
        if (cls) {
          if (!win.isVisible()) win.showInactive();
          win.webContents
            .executeJavaScript(`window.__setEdgeState && window.__setEdgeState(${JSON.stringify(cls)});`)
            .catch(() => {});
        }
      }
    });
    win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(buildEdgeGlowHtml())}`);
    edgeWindow = win;
    return win;
  };

  const scheduleEdgeIdleDestroy = () => {
    if (edgeDestroyTimer) clearTimeout(edgeDestroyTimer);
    edgeDestroyTimer = setTimeout(() => {
      edgeDestroyTimer = null;
      if (edgeWindow && !edgeWindow.isDestroyed() && !getEdgeClass(lastState) && Date.now() >= cursorActiveUntil) {
        edgeWindow.destroy();
        edgeWindow = null;
        edgeReady = false;
      }
    }, 20_000);
  };

  // 2) Frameless transparent always-on-top Floating Capsule (Light default + Dark toggle)
  const pillWidth = Math.min(820, workArea.width - 32);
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
  let compactAnimTimer: ReturnType<typeof setInterval> | null = null;

  const stopCompactAnimation = () => {
    if (compactAnimTimer) {
      clearInterval(compactAnimTimer);
      compactAnimTimer = null;
    }
  };

  const handlePillResize = (
    event: Electron.IpcMainEvent,
    mode: 'none' | 'models' | 'prompt' | 'actions' | boolean,
  ) => {
    if (pillWindow.isDestroyed() || event.sender !== pillWindow.webContents) return;
    stopCompactAnimation();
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

    const nextWidth = normalized === 'none' ? bounds.width : Math.max(bounds.width, pillWidth);
    const centerX = bounds.x + bounds.width / 2;
    const nextX = Math.min(
      Math.max(activeWorkArea.x, Math.round(centerX - nextWidth / 2)),
      activeWorkArea.x + activeWorkArea.width - nextWidth,
    );

    currentExpandDirection = nextDirection;
    pillWindow.webContents
      .executeJavaScript(
        `window.__setExpandDirection && window.__setExpandDirection(${JSON.stringify(nextDirection)});`,
      )
      .catch(() => {});

    pillWindow.setBounds(
      {
        x: nextX,
        y: nextY,
        width: nextWidth,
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
    stopCompactAnimation();
    pillWindow.hide();
    options.onPillVisibilityChanged?.(false);
  };

  const handlePillCompact = (
    event: Electron.IpcMainEvent,
    compact: boolean,
    preferredCompactWidth?: number,
  ) => {
    if (pillWindow.isDestroyed() || event.sender !== pillWindow.webContents) return;
    stopCompactAnimation();
    const startBounds = pillWindow.getBounds();
    const clampedCompact =
      typeof preferredCompactWidth === 'number' && Number.isFinite(preferredCompactWidth)
        ? Math.min(Math.max(compactWidth, Math.round(preferredCompactWidth)), 360)
        : compactWidth;
    const targetWidth = compact ? clampedCompact : pillWidth;
    if (Math.abs(startBounds.width - targetWidth) <= 2) return;

    const centerX = startBounds.x + startBounds.width / 2;
    const wa = screen.getDisplayMatching(startBounds).workArea;
    const startWidth = startBounds.width;
    const totalFrames = 11;
    let frame = 0;

    compactAnimTimer = setInterval(() => {
      if (pillWindow.isDestroyed()) {
        stopCompactAnimation();
        return;
      }
      frame += 1;
      const t = Math.min(1, frame / totalFrames);
      // Cubic ease-out for organic small <-> big capsule glide
      const eased = 1 - Math.pow(1 - t, 3);
      const width = Math.round(startWidth + (targetWidth - startWidth) * eased);
      const cur = pillWindow.getBounds();
      const x = Math.min(
        Math.max(wa.x, Math.round(centerX - width / 2)),
        wa.x + wa.width - width,
      );
      pillWindow.setBounds({ x, y: cur.y, width, height: cur.height }, false);
      if (t >= 1) {
        stopCompactAnimation();
      }
    }, 14);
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

  const getEdgeClass = (state: OverlaySyncState): string => {
    if (state.hardStopped) return 'hard_stopped';
    if (state.overlayState !== 'idle') return state.overlayState;
    const hasRunning =
      Array.isArray(state.recentActions) &&
      state.recentActions.some((a) => a.status === 'running');
    if (hasRunning || state.isInAction) return 'foreground';
    if (state.chatBusy) return 'background';
    return '';
  };

  const applyToWindows = (state: OverlaySyncState) => {
    lastState = state;
    const edgeClass = getEdgeClass(state);

    if (edgeClass) {
      if (edgeHideTimer) {
        clearTimeout(edgeHideTimer);
        edgeHideTimer = null;
      }
      const win = ensureEdgeWindow();
      if (!win.isDestroyed()) {
        if (!win.isVisible()) win.showInactive();
        if (edgeReady) {
          win.webContents
            .executeJavaScript(`window.__setEdgeState && window.__setEdgeState(${JSON.stringify(edgeClass)});`)
            .catch(() => {});
        }
      }
    } else if (edgeWindow && !edgeWindow.isDestroyed()) {
      if (edgeReady) {
        edgeWindow.webContents
          .executeJavaScript(`window.__setEdgeState && window.__setEdgeState("");`)
          .catch(() => {});
      }
      if (Date.now() >= cursorActiveUntil) {
        if (edgeHideTimer) clearTimeout(edgeHideTimer);
        edgeHideTimer = setTimeout(() => {
          edgeHideTimer = null;
          if (edgeWindow && !edgeWindow.isDestroyed() && !getEdgeClass(lastState) && Date.now() >= cursorActiveUntil) {
            edgeWindow.hide();
            scheduleEdgeIdleDestroy();
          }
        }, 380);
      }
    }

    if (!pillWindow.isDestroyed()) {
      pillWindow.webContents
        .executeJavaScript(`window.__setPillState && window.__setPillState(${JSON.stringify(state)});`)
        .catch(() => {});
    }
  };

  const showAiCursor = (event: OverlayAiCursorEvent) => {
    const win = ensureEdgeWindow();
    if (win.isDestroyed()) return;
    const dipPt =
      typeof screen.screenToDipPoint === 'function'
        ? screen.screenToDipPoint({ x: event.x, y: event.y })
        : { x: event.x, y: event.y };
    const edgeBounds = win.getBounds();
    const localX = Math.round(dipPt.x - edgeBounds.x);
    const localY = Math.round(dipPt.y - edgeBounds.y);

    cursorActiveUntil = Date.now() + 2950;
    if (!win.isVisible()) win.showInactive();
    const dispatchCursor = () => {
      if (win.isDestroyed()) return;
      win.webContents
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
    };
    if (edgeReady) {
      dispatchCursor();
    } else {
      win.webContents.once('did-finish-load', dispatchCursor);
    }

    if (edgeHideTimer) clearTimeout(edgeHideTimer);
    edgeHideTimer = setTimeout(() => {
      edgeHideTimer = null;
      if (edgeWindow && !edgeWindow.isDestroyed() && !getEdgeClass(lastState) && Date.now() >= cursorActiveUntil) {
        edgeWindow.hide();
        scheduleEdgeIdleDestroy();
      }
    }, 3000);
  };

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
      stopCompactAnimation();
      if (edgeHideTimer) clearTimeout(edgeHideTimer);
      if (edgeDestroyTimer) clearTimeout(edgeDestroyTimer);
      ipcMain.removeListener('omnidesk:pill-compact', handlePillCompact);
      ipcMain.removeListener('omnidesk:pill-resize', handlePillResize);
      ipcMain.removeListener('omnidesk:open-provider-settings', handleOpenSettings);
      ipcMain.removeListener('omnidesk:open-console', handleOpenConsole);
      ipcMain.removeListener('omnidesk:hide-pill', handleHidePill);
      if (edgeWindow && !edgeWindow.isDestroyed()) edgeWindow.destroy();
      edgeWindow = null;
      if (!pillWindow.isDestroyed()) pillWindow.destroy();
    },
  };
}

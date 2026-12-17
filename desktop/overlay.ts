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
    border: 3px solid rgba(245, 158, 11, 0.78);
    box-shadow: inset 0 0 10px rgba(245, 158, 11, 0.25);
  }
  #frame.foreground {
    border: 4px solid rgba(251, 191, 36, 0.95);
    box-shadow: inset 0 0 42px rgba(245, 158, 11, 0.45);
  }
  #frame.waiting_for_user {
    border: 4px solid rgba(96, 165, 250, 0.95);
    box-shadow: inset 0 0 46px rgba(59, 130, 246, 0.5);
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
    transition: transform 190ms cubic-bezier(0.16, 1, 0.3, 1), opacity 180ms ease;
    display: flex;
    align-items: flex-start;
    gap: 5px;
  }
  #aiCursor.visible { opacity: 1; }
  .ai-arrow {
    width: 22px;
    height: 22px;
    filter: drop-shadow(0 2px 6px rgba(15, 23, 42, 0.45));
    flex-shrink: 0;
  }
  .ai-badge {
    margin-top: 14px;
    padding: 3px 8px;
    border-radius: 9999px;
    background: rgba(15, 23, 42, 0.92);
    border: 1px solid rgba(99, 102, 241, 0.65);
    color: #F8FAFC;
    font-family: 'Segoe UI Variable', 'Segoe UI', system-ui, sans-serif;
    font-size: 11px;
    font-weight: 600;
    white-space: nowrap;
    max-width: 220px;
    overflow: hidden;
    text-overflow: ellipsis;
    box-shadow: 0 4px 14px rgba(15, 23, 42, 0.35);
  }
  #aiRipple {
    position: fixed;
    top: 0;
    left: 0;
    width: 28px;
    height: 28px;
    margin-left: -14px;
    margin-top: -14px;
    border-radius: 9999px;
    border: 2px solid rgba(99, 102, 241, 0.95);
    background: rgba(99, 102, 241, 0.16);
    opacity: 0;
    pointer-events: none;
    z-index: 15;
  }
  #aiRipple.pulse {
    animation: aiClickPulse 420ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
  }
  @keyframes aiClickPulse {
    0% { opacity: 0.95; transform: translate3d(var(--rx, 0px), var(--ry, 0px), 0) scale(0.35); }
    100% { opacity: 0; transform: translate3d(var(--rx, 0px), var(--ry, 0px), 0) scale(1.65); }
  }
</style>
</head>
<body>
  <div id="frame"></div>
  <div id="aiRipple"></div>
  <div id="aiCursor">
    <svg class="ai-arrow" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M4.5 3.2L19.4 11.4L12.7 13.4L10.3 20.1L4.5 3.2Z" fill="#4F46E5" stroke="#FFFFFF" stroke-width="1.8" stroke-linejoin="round"/>
    </svg>
    <span id="aiBadge" class="ai-badge">AI</span>
  </div>
  <script>
    var cursorHideTimer = null;
    window.__setEdgeState = function(cls) {
      var el = document.getElementById('frame');
      if (el) el.className = cls || '';
    };
    window.__showAiCursor = function(ev) {
      var cur = document.getElementById('aiCursor');
      var badge = document.getElementById('aiBadge');
      var ripple = document.getElementById('aiRipple');
      if (!cur || !ev) return;
      var x = Math.round(Number(ev.x) || 0);
      var y = Math.round(Number(ev.y) || 0);
      cur.style.transform = 'translate3d(' + x + 'px, ' + y + 'px, 0)';
      cur.classList.add('visible');
      if (badge) {
        badge.textContent = 'AI · ' + (ev.label || ev.action || 'Acting');
      }
      if (ripple && (ev.action === 'click' || ev.action === 'double_click' || ev.action === 'right_click' || ev.action === 'middle_click' || ev.action === 'scroll')) {
        ripple.style.setProperty('--rx', x + 'px');
        ripple.style.setProperty('--ry', y + 'px');
        ripple.classList.remove('pulse');
        void ripple.offsetWidth;
        ripple.classList.add('pulse');
      }
      if (cursorHideTimer) clearTimeout(cursorHideTimer);
      cursorHideTimer = setTimeout(function() {
        cur.classList.remove('visible');
      }, 1800);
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
  edgeWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(buildEdgeGlowHtml())}`);

  // 2) Frameless transparent always-on-top Floating Capsule (Light default + Dark toggle)
  const pillWidth = 486;
  const collapsedHeight = 62;
  const actionsHeight = 232;
  const promptHeight = 320;
  const modelsHeight = 438;

  const pillWindow = new BrowserWindow({
    x: workArea.x + workArea.width - pillWidth - 16,
    y: workArea.y + workArea.height - collapsedHeight - 16,
    width: pillWidth,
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
  pillWindow.loadURL(`http://127.0.0.1:${port}/capsule-overlay`).catch(() => {});

  // Resize frameless transparent capsule cleanly upward (or downward near top screen edge)
  // while keeping the pill bar anchored at its exact screen Y so hover never flickers.
  let currentExpandDirection: 'up' | 'down' = 'up';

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
        width: pillWidth,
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

    cursorActiveUntil = Date.now() + 1950;
    if (!edgeWindow.isVisible()) edgeWindow.showInactive();
    edgeWindow.webContents
      .executeJavaScript(
        `window.__showAiCursor && window.__showAiCursor(${JSON.stringify({
          x: localX,
          y: localY,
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
    }, 2000);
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
      } else {
        pillWindow.hide();
      }
      options.onPillVisibilityChanged?.(visible);
    },
    isPillVisible: () => !pillWindow.isDestroyed() && pillWindow.isVisible(),
    destroy: () => {
      if (edgeHideTimer) clearTimeout(edgeHideTimer);
      ipcMain.removeListener('omnidesk:pill-resize', handlePillResize);
      ipcMain.removeListener('omnidesk:open-provider-settings', handleOpenSettings);
      ipcMain.removeListener('omnidesk:open-console', handleOpenConsole);
      ipcMain.removeListener('omnidesk:hide-pill', handleHidePill);
      if (!edgeWindow.isDestroyed()) edgeWindow.destroy();
      if (!pillWindow.isDestroyed()) pillWindow.destroy();
    },
  };
}

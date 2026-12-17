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

export interface OverlaySyncState {
  overlayState: 'idle' | 'background' | 'foreground' | 'waiting_for_user';
  hardStopped: boolean;
  hostPausedByUser: boolean;
  humanIdleYielding: boolean;
  waitingMessage: string | null;
  hostMode?: 'direct' | 'delegate';
  chatBusy?: boolean;
  recentMessages?: OverlayChatMessage[];
  providers?: OverlayProvidersSnapshot;
}

export interface DesktopOverlayController {
  update: (state: OverlaySyncState) => void;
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
</style>
</head>
<body>
  <div id="frame"></div>
  <script>
    window.__setEdgeState = function(cls) {
      var el = document.getElementById('frame');
      if (el) el.className = cls || '';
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
    mode: 'none' | 'models' | 'prompt' | boolean,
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
      targetHeight = normalized === 'models' ? modelsHeight : promptHeight;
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

  const applyToWindows = (state: OverlaySyncState) => {
    lastState = state;
    const edgeClass = state.hardStopped
      ? 'hard_stopped'
      : state.overlayState !== 'idle'
        ? state.overlayState
        : '';

    if (!edgeWindow.isDestroyed()) {
      if (edgeClass) {
        if (!edgeWindow.isVisible()) edgeWindow.showInactive();
        edgeWindow.webContents
          .executeJavaScript(`window.__setEdgeState && window.__setEdgeState(${JSON.stringify(edgeClass)});`)
          .catch(() => {});
      } else {
        edgeWindow.hide();
      }
    }

    if (!pillWindow.isDestroyed()) {
      pillWindow.webContents
        .executeJavaScript(`window.__setPillState && window.__setPillState(${JSON.stringify(state)});`)
        .catch(() => {});
    }
  };

  edgeWindow.webContents.once('did-finish-load', () => applyToWindows(lastState));
  pillWindow.webContents.once('did-finish-load', () => applyToWindows(lastState));

  return {
    update: applyToWindows,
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
      ipcMain.removeListener('omnidesk:pill-resize', handlePillResize);
      ipcMain.removeListener('omnidesk:open-provider-settings', handleOpenSettings);
      ipcMain.removeListener('omnidesk:open-console', handleOpenConsole);
      ipcMain.removeListener('omnidesk:hide-pill', handleHidePill);
      if (!edgeWindow.isDestroyed()) edgeWindow.destroy();
      if (!pillWindow.isDestroyed()) pillWindow.destroy();
    },
  };
}

import path from 'node:path';
import fs from 'node:fs';
import {
  app,
  BrowserWindow,
  Menu,
  Tray,
  globalShortcut,
  nativeImage,
  shell,
} from 'electron';
import { initDesktopAutoUpdater } from './updater';
import { createDesktopOverlayController, type DesktopOverlayController } from './overlay';

const DESKTOP_PORT = Number(process.env.PORT || 3840);
let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let overlayController: DesktopOverlayController | null = null;
let isQuitting = false;
let embeddedServer: {
  runtime: {
    arbiter: {
      isBusyWithHost: () => boolean;
      getState: () => {
        activeController: string;
        activeHostName: string | null;
        overlayState: 'idle' | 'background' | 'foreground' | 'waiting_for_user';
        hardStopped: boolean;
        hostPausedByUser: boolean;
        humanIdleYielding: boolean;
        pauseForUser: { message: string } | null;
      };
      abortActive: (reason?: string) => void;
      on: (ev: string, fn: () => void) => void;
    };
    resumeFromHardStop?: () => void;
    providerStore?: {
      getPublicState: () => {
        activeProvider: string;
        activeModel: string;
        activeTier: string;
        providers: Record<
          string,
          {
            id: string;
            badge: string;
            name: string;
            selectedModel: string;
            googleTierPreference?: 'free' | 'billed' | 'auto';
            verified: boolean;
            lastLatencyMs: number | null;
            models: Array<{ id: string; label: string; tags: string[] }>;
            slots?: Record<string, { verification?: { status?: string } }>;
          }
        >;
      };
    };
    getSettings: () => {
      hostMode: 'direct' | 'delegate';
      updates: { channel: 'stable' | 'beta'; launchAtStartup: boolean };
    };
    registerDesktopUpdateHandlers?: (handlers: {
      checkNow: () => Promise<void>;
      downloadNow: () => Promise<void>;
      installNow: () => Promise<void>;
      syncChannel?: () => void;
    }) => void;
    setUpdateState: (patch: Record<string, unknown>) => void;
    on: (ev: string, fn: () => void) => void;
  };
  close: () => Promise<void>;
} | null = null;

// Enforce single-instance lock so re-launching focuses existing window instead of duplicating servers
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

function loadUserAppDataEnv(): void {
  const dataDir = path.join(app.getPath('appData'), 'OmniDesk MCP');
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  process.env.OMNIDESK_DATA_DIR = dataDir;
  process.env.OMNIDESK_DESKTOP = '1';
  process.env.OMNIDESK_PACKAGED = app.isPackaged ? '1' : '0';
  if (app.isPackaged) {
    process.env.OMNIDESK_RESOURCES_DIR = process.resourcesPath;
  }
  process.env.PORT = String(DESKTOP_PORT);

  const envPath = path.join(dataDir, '.env');
  if (fs.existsSync(envPath)) {
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq === -1) continue;
      const key = line.slice(0, eq).trim();
      const val = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
      if (key && !(key in process.env)) {
        process.env[key] = val;
      }
    }
  }
}

function resolveEmbeddedPaths(): { serverEntry: string; webDistDir: string } {
  if (app.isPackaged) {
    return {
      serverEntry: path.join(process.resourcesPath, 'server', 'server.cjs'),
      webDistDir: path.join(process.resourcesPath, 'web'),
    };
  }
  const repoRoot = path.resolve(__dirname, '..', '..');
  return {
    serverEntry: path.join(repoRoot, 'dist-server', 'server.cjs'),
    webDistDir: path.join(repoRoot, 'dist'),
  };
}

function createMainWindow(startMinimized = false): void {
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    show: !startMinimized,
    backgroundColor: '#FFFFFF',
    title: 'OmniDesk MCP Console',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.loadURL(`http://127.0.0.1:${DESKTOP_PORT}`);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });

  // Minimize to Windows System Tray while keeping MCP Streamable HTTP server running
  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });
}

function buildTrayMenu(checkForUpdates: () => void): Menu {
  const state = embeddedServer?.runtime.arbiter.getState();
  const statusLabel = state?.hardStopped
    ? 'Status: Hard Stopped (Persisted)'
    : state?.pauseForUser
      ? 'Status: Waiting for You'
      : state?.activeController === 'mcp_host'
        ? `Status: MCP Host Active (${state.activeHostName ?? 'Host'})`
        : 'Status: Idle · Text Chat Ready';

  return Menu.buildFromTemplate([
    { label: 'OmniDesk MCP v1.2.0', enabled: false },
    { label: statusLabel, enabled: false },
    { type: 'separator' },
    {
      label: 'Open Console',
      click: () => {
        mainWindow?.show();
        mainWindow?.focus();
      },
    },
    ...(state?.hardStopped
      ? [
          {
            label: 'Resume from Hard Stop',
            click: () => {
              embeddedServer?.runtime.resumeFromHardStop?.();
            },
          },
        ]
      : []),
    {
      label: 'Check for Updates',
      click: () => checkForUpdates(),
    },
    {
      label: 'Stop All Automation',
      click: () => {
        embeddedServer?.runtime.arbiter.abortActive('Stopped from System Tray');
      },
    },
    { type: 'separator' },
    {
      label: 'Quit OmniDesk MCP',
      click: async () => {
        isQuitting = true;
        overlayController?.destroy();
        if (embeddedServer) {
          await embeddedServer.close().catch(() => {});
        }
        app.quit();
      },
    },
  ]);
}

function createTray(checkForUpdates: () => void): void {
  const iconDataUrl =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAWElEQVQ4T2NkYGD4z0ABYBw1gGE0DBgZGBj+MzIy/qek5P9Pbsn/n5qa/z85Of8/JSn/Pzk5/z+5Jf8/JSX/f0pK/v9kZPz/5OT8/+SW/P+UlPz/ycn5/6EBACjEGB8r9u8xAAAAAElFTkSuQmCC';
  tray = new Tray(nativeImage.createFromDataURL(iconDataUrl));
  tray.setToolTip('OmniDesk MCP v1.2.0 — Windows Computer Use Server (127.0.0.1:3840)');
  tray.setContextMenu(buildTrayMenu(checkForUpdates));
  tray.on('double-click', () => {
    mainWindow?.show();
    mainWindow?.focus();
  });
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

app.whenReady().then(async () => {
  loadUserAppDataEnv();
  const { serverEntry, webDistDir } = resolveEmbeddedPaths();

  // Start embedded Express + Streamable HTTP MCP backend on 127.0.0.1:3840
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const serverModule = require(serverEntry);
  embeddedServer = await serverModule.startOmniDeskServer({
    port: DESKTOP_PORT,
    host: '127.0.0.1',
    distDir: webDistDir,
  });

  // Sync Windows Launch-on-Login setting
  const syncStartup = () => {
    const launchAtStartup = Boolean(
      embeddedServer?.runtime.getSettings().updates.launchAtStartup,
    );
    if (process.platform === 'win32') {
      app.setLoginItemSettings({
        openAtLogin: launchAtStartup,
        args: ['--minimized'],
      });
    }
  };
  syncStartup();

  const updater = initDesktopAutoUpdater({
    isHostBusy: () => Boolean(embeddedServer?.runtime.arbiter.isBusyWithHost()),
    setUpdateState: (patch) => embeddedServer?.runtime.setUpdateState(patch),
    shutdownEmbeddedServer: async () => {
      isQuitting = true;
      overlayController?.destroy();
      const srv = embeddedServer;
      embeddedServer = null;
      if (srv) {
        await srv.close();
      }
    },
    onCheckRequested: (handler) => {
      embeddedServer?.runtime.on('check_update_requested', handler);
    },
    onDownloadRequested: (handler) => {
      embeddedServer?.runtime.on('download_update_requested', handler);
    },
    onInstallRequested: (handler) => {
      embeddedServer?.runtime.on('install_update_requested', handler);
    },
    getChannel: () => embeddedServer?.runtime.getSettings().updates.channel ?? 'stable',
  });

  embeddedServer?.runtime.registerDesktopUpdateHandlers?.(updater);

  const startMinimized = process.argv.includes('--minimized');
  createMainWindow(startMinimized);
  overlayController = createDesktopOverlayController(DESKTOP_PORT, {
    onOpenProviderSettings: () => {
      if (!mainWindow || mainWindow.isDestroyed()) {
        createMainWindow();
      }
      if (mainWindow) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.loadURL(`http://127.0.0.1:${DESKTOP_PORT}/?tab=settings`).catch(() => {});
        mainWindow.show();
        mainWindow.focus();
      }
    },
  });
  createTray(() => {
    updater.checkNow().catch(() => {});
  });

  const syncOverlayAndTray = () => {
    const state = embeddedServer?.runtime.arbiter.getState();
    const settings = embeddedServer?.runtime.getSettings();
    const publicProviders = embeddedServer?.runtime.providerStore?.getPublicState();
    const providerOrder = ['google', 'anthropic', 'ollama', 'openrouter', 'nvidia', 'openai'];

    if (state && overlayController) {
      overlayController.update({
        overlayState: state.overlayState,
        hardStopped: state.hardStopped,
        hostPausedByUser: state.hostPausedByUser,
        humanIdleYielding: state.humanIdleYielding,
        waitingMessage: state.pauseForUser?.message ?? null,
        hostMode: settings?.hostMode ?? 'direct',
        providers: publicProviders
          ? {
              activeProvider: publicProviders.activeProvider,
              activeModel: publicProviders.activeModel,
              googleTierPreference:
                publicProviders.providers.google?.googleTierPreference ?? 'auto',
              items: providerOrder
                .map((id) => publicProviders.providers[id])
                .filter(Boolean)
                .map((p) => {
                  const firstSlotStatus = p.slots
                    ? Object.values(p.slots).find((s) => s?.verification?.status && s.verification.status !== 'untested')
                        ?.verification?.status
                    : undefined;
                  return {
                    id: p.id,
                    badge: p.badge,
                    name: p.name,
                    status: p.verified ? 'verified' : firstSlotStatus ?? 'untested',
                    latencyMs: p.lastLatencyMs,
                    selectedModel: p.selectedModel,
                    models: p.models.map((m) => ({
                      id: m.id,
                      label: m.label,
                      tags: m.tags,
                    })),
                  };
                }),
            }
          : undefined,
      });
    }
    if (tray) {
      tray.setContextMenu(buildTrayMenu(() => updater.checkNow().catch(() => {})));
    }
  };

  syncOverlayAndTray();
  embeddedServer?.runtime.arbiter.on('state', syncOverlayAndTray);
  embeddedServer?.runtime.on('providers_changed', syncOverlayAndTray);
  embeddedServer?.runtime.on('settings_changed', () => {
    syncStartup();
    updater.syncChannel();
    syncOverlayAndTray();
  });

  // Global Windows emergency abort hotkey
  globalShortcut.register('CommandOrControl+Shift+Escape', () => {
    embeddedServer?.runtime.arbiter.abortActive('Global emergency hotkey (Ctrl+Shift+Esc)');
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  overlayController?.destroy();
});

app.on('before-quit', async () => {
  isQuitting = true;
  overlayController?.destroy();
  if (embeddedServer) {
    await embeddedServer.close().catch(() => {});
  }
});

import path from 'node:path';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import {
  app,
  BrowserWindow,
  clipboard,
  desktopCapturer,
  dialog,
  Menu,
  Tray,
  globalShortcut,
  nativeImage,
  nativeTheme,
  powerMonitor,
  safeStorage,
  screen,
  session,
  shell,
} from 'electron';
import { initDesktopAutoUpdater } from './updater.js';
import { createDesktopOverlayController, type DesktopOverlayController } from './overlay.js';
import {
  compositeBgraBitmaps,
  computeVirtualDesktopLayout,
  parseLaunchTarget,
  type BgraBitmapTile,
} from './desktop-helpers.js';

const DESKTOP_APP_VERSION = (() => {
  try {
    const pkgPath = path.join(__dirname, '..', 'package.json');
    const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
    return typeof parsed.version === 'string' && parsed.version.trim()
      ? parsed.version.trim()
      : '2.0.30';
  } catch {
    return '2.0.30';
  }
})();

function applyUpdateProofSidecar(): void {
  if (!app.isPackaged) return;
  const candidates = [
    path.join(path.dirname(process.execPath), 'omnidesk-update-proof.json'),
    path.join(app.getPath('userData'), 'omnidesk-update-proof.json'),
  ];
  const sidecar = candidates.find((candidate) => fs.existsSync(candidate));
  if (!sidecar) return;
  try {
    const cfg = JSON.parse(fs.readFileSync(sidecar, 'utf8')) as {
      port?: number;
      dataDir?: string;
      feedUrl?: string;
    };
    if (cfg.port) process.env.PORT = String(cfg.port);
    if (cfg.dataDir) process.env.OMNIDESK_DATA_DIR = cfg.dataDir;
    if (cfg.feedUrl) process.env.OMNIDESK_UPDATE_FEED_URL = cfg.feedUrl;
  } catch {
    // Ignore a bad proof sidecar and keep the normal desktop defaults.
  }
}

applyUpdateProofSidecar();

const DESKTOP_PORT = Number(process.env.PORT || 3840);
let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let overlayController: DesktopOverlayController | null = null;
let isQuitting = false;
let mainWindowRevealed = false;
let userHidCapsule = false;
let embeddedServer: {
  runtime: {
    arbiter: {
      isBusyWithHost: () => boolean;
      getState: () => {
        activeController: string;
        activeHostName: string | null;
        activePhoneController?: string;
        overlayState: 'idle' | 'background' | 'foreground' | 'waiting_for_user';
        safetyPolicy?: 'full' | 'confirm_risky' | 'guide' | 'dry_run' | 'read_only';
        hardStopped: boolean;
        hostPausedByUser: boolean;
        humanIdleYielding: boolean;
        pendingConfirmation?: { id: string } | null;
        pauseForUser: { message: string } | null;
      };
      abortActive: (reason?: string) => void;
      on: (ev: string, fn: () => void) => void;
    };
    triggerHardStop?: (reason?: string) => void;
    resumeFromHardStop?: () => void;
    providerStore?: {
      setNativeSecretProtector?: (protector: {
        isAvailable: () => boolean;
        encryptString: (plain: string) => string;
        decryptString: (cipherBase64: string) => string;
      } | null) => void;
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
      geminiModel?: string;
      safetyPolicy?: 'full' | 'confirm_risky' | 'guide' | 'dry_run' | 'read_only';
      calmPreClickGuard?: boolean;
      excludeOverlayFromCapture?: boolean;
      coSupportCursor?: boolean;
      noVision?: boolean;
      keyStatus?: { visionForcedDisabledByEnv?: boolean };
      voice?: {
        liveModel?: string;
        liveAutoDelegate?: boolean;
        liveOutputMuted?: boolean;
      };
      updates: {
        channel: 'stable' | 'beta';
        launchAtStartup: boolean;
        autoCheckOnStartup?: boolean;
        autoInstallUpdates?: boolean;
      };
    };
    getLastTaskLifecycle?: () => {
      phase: 'idle' | 'running' | 'completed' | 'failed';
      model: string;
      summary: string;
      autoRestore: boolean;
      phoneTouched?: boolean;
      timestamp: string;
    } | null;
    getRunningModelName?: () => string;
    getRecentMessages?: (limit?: number) => Array<{
      id: string;
      role: string;
      text: string;
      timestamp: string;
      attachmentCount?: number;
    }>;
    getRecentActions?: (limit?: number) => Array<{
      id: string;
      toolName: string;
      label: string;
      status: string;
      device?: 'pc' | 'phone';
      startedAt: string;
      durationMs?: number;
    }>;
    getControlTargetState?: () => {
      activeTarget: 'pc' | 'phone';
      androidConnected: boolean;
    };
    getPhoneControlStatus?: () => {
      paired: boolean;
      ready: boolean;
      accessibility: boolean;
      wsConnected?: boolean;
    };
    getLastAiCursor?: () => {
      x: number;
      y: number;
      toX?: number;
      toY?: number;
      action: string;
      label: string;
      timestamp: string;
    } | null;
    windowsDriver?: {
      setNativeCaptureProvider?: (
        provider: (options: {
          includeScreenshot: boolean;
          includeWindows?: boolean;
          windowTitle?: string;
          maxWidth?: number;
          jpegQuality?: number;
          imageFormat?: 'jpeg' | 'png';
        }) => Promise<{
          activeWindow: string;
          windows: Array<{
            title: string;
            processName: string;
            pid: number;
            handle: string;
            className: string;
            focused: boolean;
          }>;
          screenshotDataUrl?: string;
          screenshotSize?: { width: number; height: number };
          resolution: { width: number; height: number };
          virtualBounds?: { x: number; y: number; width: number; height: number };
        }>,
      ) => void;
      setNativeClipboardProvider?: (provider: {
        readText: () => Promise<string> | string;
        writeText: (text: string) => Promise<void> | void;
      }) => void;
      setNativeAppLaunchProvider?: (
        provider: (target: string) => Promise<{ ok: boolean; summary: string }>,
      ) => void;
    };
    setSystemActivityProvider?: (
      provider:
        | (() => { idleSeconds: number; screenLocked: boolean; systemSuspended: boolean })
        | null,
    ) => void;
    setProtectedUiBoundsProvider?: (
      provider:
        | (() => Array<{ x: number; y: number; width: number; height: number; label?: string }>)
        | null,
    ) => void;
    clearScreenRingBuffer?: () => void;
    requestOpenTab?: (tab: 'console' | 'connect' | 'settings') => void;
    registerDesktopUpdateHandlers?: (handlers: {
      checkNow: () => Promise<void>;
      downloadNow: () => Promise<void>;
      installNow: () => Promise<void>;
      syncChannel?: () => void;
    }) => void;
    getUpdateState?: () => {
      status: string;
      latestVersion: string | null;
      currentVersion: string;
    };
    setUpdateState: (patch: Record<string, unknown>) => void;
    on: (ev: string, fn: (...args: unknown[]) => void) => void;
  };
  close: () => Promise<void>;
} | null = null;

// Enforce single-instance lock so re-launching focuses existing window instead of duplicating servers
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

function loadUserAppDataEnv(): void {
  const dataDir = process.env.OMNIDESK_DATA_DIR || path.join(app.getPath('appData'), 'OmniDesk MCP');
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  process.env.OMNIDESK_DATA_DIR = dataDir;
  process.env.OMNIDESK_DESKTOP = '1';
  process.env.OMNIDESK_PACKAGED = app.isPackaged ? '1' : '0';
  process.env.OMNIDESK_APP_VERSION = app.getVersion();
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

const FALLBACK_TRAY_ICON_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAADIUlEQVR42s2XS08TURiG+QkNvdJyb8FUXGAhcomJBbzElbTQC3KrgbbMUGhrXIkmxQ2FSIguCIkuhagbE2Ni3EkJbJWELRj2mu415jPvWGTOnDOFRNrQ5M3k9Lz9nqczHchUVJy3VzQmGaIxyRuNSZkzDmYaToDLkWhMzvf7A1SKYDYYuvBAaJgaXW6qNNlLEswGg5OIxmVDNC7nFbjZXtKAARaYagGvzx8ko9leloAF5j+BWHw64xsIkdHsKEvAApMXsDhODE6hnEjRQvYpfc5tK0esWz0dp/o8oitgslTrptF1kV6tv6afv37rBvvoFZuD8AJTiYx/IKz7gWs9N2n/4LAo/Cjff+SVfjEBsMBkBQbDZLLWcHE2tShDTwNXS1xu6xLOQ8BiBOIFAbO1hsv7Dx85wP63Q1pYXKaRsQnliLW2s5nbFs4zFwTivMAQV/S0d/HXeeONcCje13a9vbd0BIY0AtJMZgACtlom2cVl/ltpOupgX91fXXsh7IEFJisQGCKLrZaJduD0zH2uo87o+CQnLOqBJRC4SxZbHROtwB1fkOuog31egO+BxQhMSbN/BarqmGzmdjQCIa6jDvZZgR1hDywwjwXk2cygIlDPZH3jLTMQa21HndW1l8otuLm1Q19293T7YIHJCgSHyVpVz2QsEuV+2f3+ENdDeq7fpuzSClmczWTu6SRzh0fYQ8ASC9gbuBwI7vHFpRVqu3JV2ccR64eP5skUuEGGd3Nk+DSvpPKZRFbXBW6mQCCpK9DvD5/qLx9AavhRTLJPRyB5LCApAiNkszcIM5N8UFQA19zS28XBj86Cdh5YEiMwncwEQiNkczTqZvxeTPd/wtfdPbJ2tgsFjNkJbhZYYKoEUicKIM3uVpp7/IRyW+ztiTX2K59LnIClr1tHIKUVGKUqh/O/Ymtyk0n2KyLG7CRZ+7qFPbDEAtXOsoQTkBMpbzAMAVdZAhaYKoG0QU6k8+4WD9mrXSUNGGCByTwbyIl0ZHh0gtyX2she4ypJMBsMsIRPR9iAXTA8RqVI4ZtHij4fFi6HV06kM2ccL3faz8PrD0PKb9Bc4VgDAAAAAElFTkSuQmCC';

function resolveEmbeddedPaths(): {
  serverEntry: string;
  webDistDir: string;
  windowIconPath: string;
  trayIconPath: string;
} {
  if (app.isPackaged) {
    return {
      serverEntry: path.join(process.resourcesPath, 'server', 'server.cjs'),
      webDistDir: path.join(process.resourcesPath, 'web'),
      windowIconPath: path.join(process.resourcesPath, 'assets', 'icon.ico'),
      trayIconPath: path.join(process.resourcesPath, 'assets', 'tray-icon.png'),
    };
  }
  const repoRoot = path.resolve(__dirname, '..', '..');
  const buildDir = path.resolve(__dirname, '..', 'build');
  return {
    serverEntry: path.join(repoRoot, 'dist-server', 'server.cjs'),
    webDistDir: path.join(repoRoot, 'dist'),
    windowIconPath: path.join(buildDir, 'icon.ico'),
    trayIconPath: path.join(buildDir, 'tray-icon.png'),
  };
}

function loadAppIcon(iconPath: string): Electron.NativeImage {
  if (fs.existsSync(iconPath)) {
    const loaded = nativeImage.createFromPath(iconPath);
    if (!loaded.isEmpty()) return loaded;
  }
  return nativeImage.createFromDataURL(FALLBACK_TRAY_ICON_DATA_URL);
}

function showMainConsole(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow(false);
  }
  if (mainWindow) {
    // A window can be left tiny if it was shrunk outside the normal controls
    // (or by an older build). Restore the console size on expand instead of
    // showing a broken 190x60 window on top of the screen.
    const bounds = mainWindow.getBounds();
    if (bounds.width < 920 || bounds.height < 620) {
      const work = screen.getPrimaryDisplay().workArea;
      const width = Math.min(1320, work.width);
      const height = Math.min(840, work.height);
      mainWindow.setBounds({
        x: work.x + Math.round((work.width - width) / 2),
        y: work.y + Math.round((work.height - height) / 2),
        width,
        height,
      });
    }
    if (mainWindow.isMinimized()) mainWindow.restore();
    userHidCapsule = false;
    mainWindowRevealed = true;
    mainWindow.show();
    mainWindow.focus();
    overlayController?.setPillVisible(false);
  }
}

function hideMainConsoleToCapsule(): void {
  userHidCapsule = false;
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (!mainWindow.isMinimized()) mainWindow.minimize();
    mainWindow.hide();
  }
  overlayController?.setPillVisible(true);
}

async function cleanOlderDesktopCachesOnUpgrade(): Promise<void> {
  const currentVer = app.getVersion() || DESKTOP_APP_VERSION;
  const dataDir = process.env.OMNIDESK_DATA_DIR || path.join(app.getPath('appData'), 'OmniDesk MCP');
  const markerPath = path.join(dataDir, 'last-cleaned-ui-version.txt');
  let previous = '';
  try {
    if (fs.existsSync(markerPath)) {
      previous = fs.readFileSync(markerPath, 'utf8').trim();
    }
  } catch {
    previous = '';
  }
  if (previous === currentVer) return;
  try {
    await session.defaultSession.clearCache();
    await session.defaultSession.clearStorageData({
      storages: ['serviceworkers', 'cachestorage', 'shadercache'],
    });
  } catch {
    // Non-fatal: continue startup cleanly
  }
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(markerPath, currentVer, 'utf8');
  } catch {
    // Ignore write failure in read-only dirs
  }
}

function createMainWindow(startMinimized = false): void {
  const { windowIconPath } = resolveEmbeddedPaths();
  const currentVer = app.getVersion() || DESKTOP_APP_VERSION;
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 920,
    minHeight: 620,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#09090B' : '#FFFFFF',
    autoHideMenuBar: true,
    icon: loadAppIcon(windowIconPath),
    title: 'OmniDesk MCP',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  mainWindow.setMenuBarVisibility(false);

  if (!startMinimized) {
    let shown = false;
    const revealOnce = () => {
      if (shown || !mainWindow || mainWindow.isDestroyed()) return;
      shown = true;
      mainWindowRevealed = true;
      mainWindow.show();
    };
    mainWindow.once('ready-to-show', revealOnce);
    setTimeout(revealOnce, 1500);
  } else {
    mainWindowRevealed = true;
  }

  let lastMainEscAt = 0;
  mainWindow.webContents.on('before-input-event', (_event, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape') {
      const now = Date.now();
      if (lastMainEscAt > 0 && now - lastMainEscAt <= 450) {
        lastMainEscAt = 0;
        embeddedServer?.runtime.triggerHardStop?.('Double-Escape instant stop');
      } else {
        lastMainEscAt = now;
      }
    }
  });

  let recoveryReloadAttempted = false;
  let mountWatchTimer: ReturnType<typeof setTimeout> | null = null;
  const triggerOneTimeCacheRecovery = async () => {
    if (recoveryReloadAttempted || !mainWindow || mainWindow.isDestroyed()) return;
    recoveryReloadAttempted = true;
    try {
      await session.defaultSession.clearCache();
      await session.defaultSession.clearStorageData({
        storages: ['serviceworkers', 'cachestorage'],
      });
    } catch {
      // Ignore storage clear errors
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.reloadIgnoringCache();
    }
  };
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, _desc, _url, isMainFrame) => {
    if (isMainFrame && errorCode !== -3) {
      void triggerOneTimeCacheRecovery();
    }
  });
  mainWindow.webContents.on('render-process-gone', () => {
    void triggerOneTimeCacheRecovery();
  });
  mainWindow.webContents.on('did-finish-load', () => {
    if (mountWatchTimer) clearTimeout(mountWatchTimer);
    mountWatchTimer = setTimeout(() => {
      mountWatchTimer = null;
      if (!mainWindow || mainWindow.isDestroyed()) return;
      mainWindow.webContents
        .executeJavaScript('Boolean(window.__OMNIDESK_MOUNTED__)')
        .then((mounted) => {
          if (!mounted) {
            void triggerOneTimeCacheRecovery();
          }
        })
        .catch(() => {
          void triggerOneTimeCacheRecovery();
        });
    }, 4500);
  });

  mainWindow.loadURL(
    `http://127.0.0.1:${DESKTOP_PORT}/?desktopConsole=1&v=${encodeURIComponent(currentVer)}`,
  );

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        shell.openExternal(parsed.toString()).catch(() => {});
      }
    } catch {
      // Ignore malformed external URLs
    }
    return { action: 'deny' };
  });

  // Keep the floating capsule visible while any PC or Phone command is actively executing;
  // otherwise show it only while the full console is not on screen.
  // Debounce briefly so rapid focus/minimize/hide sequences hand off cleanly without flicker.
  let capsuleSyncTimer: ReturnType<typeof setTimeout> | null = null;
  const syncCapsuleWithConsole = (consoleVisible: boolean) => {
    if (capsuleSyncTimer) clearTimeout(capsuleSyncTimer);
    capsuleSyncTimer = setTimeout(() => {
      capsuleSyncTimer = null;
      // Strict mutual exclusivity: hide capsule whenever console is open, show when closed/minimized
      overlayController?.setPillVisible(!consoleVisible);
    }, 45);
  };
  mainWindow.on('show', () => syncCapsuleWithConsole(true));
  mainWindow.on('restore', () => syncCapsuleWithConsole(true));
  mainWindow.on('focus', () => syncCapsuleWithConsole(true));
  mainWindow.on('hide', () => syncCapsuleWithConsole(false));
  mainWindow.on('minimize', () => syncCapsuleWithConsole(false));

  // Minimize to Windows System Tray while keeping MCP Streamable HTTP server running
  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });
}

interface TrayUpdateActions {
  checkNow: () => void;
  installNow: () => void;
  openUpdates: () => void;
}

function buildTrayMenu(updateActions: TrayUpdateActions): Menu {
  const state = embeddedServer?.runtime.arbiter.getState();
  const updateState = embeddedServer?.runtime.getUpdateState?.();
  const pillVisible = overlayController?.isPillVisible() ?? true;
  const statusLabel = state?.hardStopped
    ? 'Status: Hard Stopped'
    : state?.pauseForUser
      ? 'Status: Waiting for You'
      : state?.activeController === 'mcp_host'
        ? `Status: MCP Host Active (${state.activeHostName ?? 'Host'})`
        : 'Status: Ready · 127.0.0.1:3840';

  const updateMenuItem =
    updateState?.status === 'downloaded' || updateState?.status === 'deferred_busy'
      ? embeddedServer?.runtime.getSettings().updates.autoInstallUpdates !== false
        ? {
            label: `Installing v${updateState.latestVersion || 'Update'} automatically`,
            enabled: false,
          }
        : {
            label: `Restart & Install v${updateState.latestVersion || 'Update'}`,
            click: () => updateActions.installNow(),
          }
      : updateState?.status === 'available'
        ? {
            label: `Update Available (v${updateState.latestVersion || 'New'})`,
            click: () => updateActions.openUpdates(),
          }
        : {
            label: 'Check for Updates',
            click: () => updateActions.checkNow(),
          };

  return Menu.buildFromTemplate([
    { label: `OmniDesk MCP v${app.getVersion() || DESKTOP_APP_VERSION}`, enabled: false },
    { label: statusLabel, enabled: false },
    { type: 'separator' },
    {
      label: 'Open Console',
      click: () => showMainConsole(),
    },
    {
      label: pillVisible ? 'Open Console (Hide Capsule)' : 'Switch to Floating Capsule',
      click: () => {
        if (pillVisible) showMainConsole();
        else hideMainConsoleToCapsule();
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
    updateMenuItem,
    {
      label: 'Stop All Automation',
      click: () => {
        embeddedServer?.runtime.arbiter.abortActive('Stopped from System Tray');
      },
    },
    { type: 'separator' },
    {
      label: 'Quit OmniDesk MCP',
      click: () => {
        void quitApplication();
      },
    },
  ]);
}

async function quitApplication(): Promise<void> {
  if (isQuitting) return;
  isQuitting = true;

  try {
    globalShortcut.unregisterAll();
  } catch {
    // Ignore
  }

  try {
    embeddedServer?.runtime.arbiter.abortActive('Application quitting');
  } catch {
    // Ignore
  }

  if (tray && !tray.isDestroyed()) {
    tray.destroy();
  }
  tray = null;

  overlayController?.destroy();
  overlayController = null;

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.removeAllListeners('close');
    mainWindow.destroy();
  }
  mainWindow = null;

  const srv = embeddedServer;
  embeddedServer = null;
  if (srv) {
    await Promise.race([
      srv.close().catch(() => {}),
      new Promise<void>((resolve) => setTimeout(resolve, 1500)),
    ]);
  }

  app.exit(0);
}

function createTray(updateActions: TrayUpdateActions): void {
  const { trayIconPath } = resolveEmbeddedPaths();
  const trayIcon = loadAppIcon(trayIconPath).resize({ width: 16, height: 16 });
  tray = new Tray(trayIcon);
  tray.setToolTip(`OmniDesk MCP v${app.getVersion() || DESKTOP_APP_VERSION} — Click to open Console`);
  tray.setContextMenu(buildTrayMenu(updateActions));
  tray.on('click', () => showMainConsole());
  tray.on('double-click', () => showMainConsole());
}

async function startEmbeddedServerWithRetry(
  serverModule: {
    startOmniDeskServer: (opts: { port: number; host: string; distDir: string }) => Promise<typeof embeddedServer>;
  },
  webDistDir: string,
): Promise<typeof embeddedServer> {
  const maxAttempts = 6;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await serverModule.startOmniDeskServer({
        port: DESKTOP_PORT,
        host: '127.0.0.1',
        distDir: webDistDir,
      });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      const isAddrInUse =
        code === 'EADDRINUSE' ||
        (err instanceof Error && err.message.includes('EADDRINUSE'));
      if (isAddrInUse && attempt < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, 400));
        continue;
      }
      throw err;
    }
  }
  return null;
}

if (gotSingleInstanceLock) {
app.on('second-instance', () => {
  showMainConsole();
});

app.whenReady().then(async () => {
  loadUserAppDataEnv();
  const { serverEntry, webDistDir } = resolveEmbeddedPaths();

  // Start embedded Express + Streamable HTTP MCP backend on 127.0.0.1:3840
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const serverModule = require(serverEntry);
  try {
    embeddedServer = await startEmbeddedServerWithRetry(serverModule, webDistDir);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    const isAddrInUse =
      code === 'EADDRINUSE' ||
      (err instanceof Error && err.message.includes('EADDRINUSE'));
    dialog.showErrorBox(
      'OmniDesk MCP is already running',
      isAddrInUse
        ? `Port 127.0.0.1:${DESKTOP_PORT} is already in use by another OmniDesk MCP or local server process. Check your Windows system tray or close the other process and try again.`
        : `Failed to start the local OmniDesk MCP server: ${err instanceof Error ? err.message : String(err)}`,
    );
    app.exit(0);
    return;
  }

  // Bind ProviderStore secrets to Windows DPAPI / OS keychain via Electron safeStorage
  embeddedServer?.runtime.providerStore?.setNativeSecretProtector?.({
    isAvailable: () => safeStorage.isEncryptionAvailable(),
    encryptString: (plain: string) => safeStorage.encryptString(plain).toString('base64'),
    decryptString: (cipherBase64: string) =>
      safeStorage.decryptString(Buffer.from(cipherBase64, 'base64')),
  });

  // Grant silent hardware-accelerated screen capture ONLY to the trusted loopback OmniDesk Console
  // (never to external origins, and strictly blocked whenever NO_VISION privacy mode is enabled).
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    try {
      const frameUrl = request.frame?.url || '';
      const allowedOrigin = `http://127.0.0.1:${DESKTOP_PORT}/`;
      const settings = embeddedServer?.runtime.getSettings?.();
      const noVision = Boolean(
        process.env.OMNIDESK_DISABLE_VISION === '1' ||
          settings?.noVision ||
          settings?.keyStatus?.visionForcedDisabledByEnv,
      );
      if (!frameUrl.startsWith(allowedOrigin) || noVision) {
        callback({});
        return;
      }
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: 0, height: 0 },
        fetchWindowIcons: false,
      });
      const primary = sources[0];
      if (primary) {
        callback({ video: primary });
      } else {
        callback({});
      }
    } catch {
      callback({});
    }
  });

  // Register Electron's native C++ desktopCapturer so screen vision (including multi-monitor
  // stitching) & open-window listing work natively with zero PowerShell / zero Defender AMSI blocks.
  // IMPORTANT: Keep screen capture strictly separate from window enumeration (`thumbnailSize: 0x0`)
  // so Windows DWM NEVER allocates full-resolution bitmaps for every open desktop window.
  embeddedServer?.runtime.windowsDriver?.setNativeCaptureProvider?.(
    async ({
      includeScreenshot,
      includeWindows = true,
      windowTitle,
      maxWidth,
      jpegQuality,
      imageFormat = 'jpeg',
    }) => {
      const allDisplays = screen.getAllDisplays();
      const layout = computeVirtualDesktopLayout(allDisplays);
      const virtualBounds = layout.virtualBounds;
      const physWidth = virtualBounds.width;
      const physHeight = virtualBounds.height;

      const defaultMaxW = layout.displays.length > 1 ? 1600 : 1280;
      const maxCanvasWidth =
        typeof maxWidth === 'number' && maxWidth >= 320 && maxWidth <= 1920
          ? Math.round(maxWidth)
          : defaultMaxW;
      const quality =
        typeof jpegQuality === 'number' && jpegQuality >= 35 && jpegQuality <= 90
          ? Math.round(jpegQuality)
          : 68;
      const scale = Math.min(1, maxCanvasWidth / Math.max(1, physWidth));
      const canvasWidth = Math.max(1, Math.round(physWidth * scale));
      const canvasHeight = Math.max(1, Math.round(physHeight * scale));

      const maxDisplayPhysW = Math.max(...layout.displays.map((d) => d.width), 1);
      const maxDisplayPhysH = Math.max(...layout.displays.map((d) => d.height), 1);
      const thumbWidth = Math.max(1, Math.round(maxDisplayPhysW * scale));
      const thumbHeight = Math.max(1, Math.round(maxDisplayPhysH * scale));

      const [screenSources, rawWindowSources] = await Promise.all([
        includeScreenshot
          ? desktopCapturer.getSources({
              types: ['screen'],
              thumbnailSize: { width: thumbWidth, height: thumbHeight },
              fetchWindowIcons: false,
            })
          : Promise.resolve([] as Electron.DesktopCapturerSource[]),
        includeWindows
          ? desktopCapturer.getSources({
              types: ['window'],
              // 0x0 disables thumbnail bitmap allocation completely in Electron/Chromium
              // so enumerating open window titles allocates zero DWM GPU/RAM surfaces.
              thumbnailSize: { width: 0, height: 0 },
              fetchWindowIcons: false,
            })
          : Promise.resolve([] as Electron.DesktopCapturerSource[]),
      ]);

      const ignoredOverlayRe =
        /^(?:OmniDesk Capsule|OmniDesk Edge Glow|Program Manager|Windows Input Experience)$|\b(?:nvidia\s+(?:geforce\s+)?overlay|geforce\s+overlay|nvidia\s+share|nvidia\s+app\s+overlay|xbox\s+game\s+bar|game\s+bar|rivatuner|rtss)\b/i;

      const windowSources = rawWindowSources.filter(
        (s) =>
          s.id.startsWith('window:') &&
          Boolean(s.name?.trim()) &&
          !ignoredOverlayRe.test(s.name.trim()),
      );

      const windows = windowSources.slice(0, 20).map((s, idx) => ({
        title: s.name,
        processName: 'window',
        pid: 0,
        handle: s.id,
        className: 'ElectronDesktopSource',
        focused: idx === 0,
      }));

      let activeWindow =
        windows.find((w) => !/OmniDesk/i.test(w.title))?.title ||
        windows[0]?.title ||
        'Desktop';

      let screenshotDataUrl: string | undefined;
      let screenshotSize: { width: number; height: number } | undefined;
      if (includeScreenshot) {
        if (windowTitle) {
          const matchedWin = windowSources.find((s) =>
            s.name.toLowerCase().includes(windowTitle.toLowerCase()),
          );
          if (matchedWin) {
            activeWindow = matchedWin.name;
          }
        }

        // Always capture the full virtual desktop screen (never a cropped window thumbnail)
        // so normalized 0..1000 and pixel coordinates ALWAYS align 1:1 with virtualBounds.
        if (layout.displays.length > 1 && screenSources.length > 1) {
          const tiles: BgraBitmapTile[] = [];
          for (let idx = 0; idx < layout.displays.length; idx++) {
            const disp = layout.displays[idx];
            const matchedSource =
              screenSources.find((s) => String(s.display_id) === String(disp.id)) ??
              screenSources[idx];
            if (!matchedSource || matchedSource.thumbnail.isEmpty()) continue;
            const targetW = Math.max(1, Math.round(disp.width * scale));
            const targetH = Math.max(1, Math.round(disp.height * scale));
            const resized = matchedSource.thumbnail.resize({
              width: targetW,
              height: targetH,
              quality: 'good',
            });
            const sz = resized.getSize();
            tiles.push({
              bitmap: resized.toBitmap(),
              width: sz.width,
              height: sz.height,
              offsetX: Math.round((disp.x - virtualBounds.x) * scale),
              offsetY: Math.round((disp.y - virtualBounds.y) * scale),
            });
          }
          if (tiles.length > 0) {
            const stitched = compositeBgraBitmaps(tiles, canvasWidth, canvasHeight);
            const stitchedImg = nativeImage.createFromBitmap(Buffer.from(stitched), {
              width: canvasWidth,
              height: canvasHeight,
            });
            const imgBuf = imageFormat === 'png' ? stitchedImg.toPNG() : stitchedImg.toJPEG(quality);
            const mime = imageFormat === 'png' ? 'image/png' : 'image/jpeg';
            screenshotDataUrl = `data:${mime};base64,${imgBuf.toString('base64')}`;
            screenshotSize = { width: canvasWidth, height: canvasHeight };
          }
        }

        if (!screenshotDataUrl) {
          const primaryDisplayId = String(screen.getPrimaryDisplay().id);
          const primarySource =
            screenSources.find((s) => String(s.display_id) === primaryDisplayId) ??
            screenSources[0];
          if (primarySource && !primarySource.thumbnail.isEmpty()) {
            const sz = primarySource.thumbnail.getSize();
            const imgBuf =
              imageFormat === 'png'
                ? primarySource.thumbnail.toPNG()
                : primarySource.thumbnail.toJPEG(quality);
            const mime = imageFormat === 'png' ? 'image/png' : 'image/jpeg';
            screenshotDataUrl = `data:${mime};base64,${imgBuf.toString('base64')}`;
            screenshotSize = { width: sz.width, height: sz.height };
          }
        }
      }

      return {
        activeWindow,
        windows,
        screenshotDataUrl,
        screenshotSize,
        resolution: { width: physWidth, height: physHeight },
        virtualBounds,
      };
    },
  );

  // Wire OS power & idle monitoring so the background rolling screen buffer pauses
  // completely when the laptop sleeps, locks, or sits unattended (0 idle CPU/RAM churn).
  let systemScreenLocked = false;
  let systemSuspended = false;
  let updaterRef: ReturnType<typeof initDesktopAutoUpdater> | null = null;
  powerMonitor.on('lock-screen', () => {
    systemScreenLocked = true;
    embeddedServer?.runtime.clearScreenRingBuffer?.();
  });
  powerMonitor.on('unlock-screen', () => {
    systemScreenLocked = false;
  });
  powerMonitor.on('suspend', () => {
    systemSuspended = true;
    embeddedServer?.runtime.clearScreenRingBuffer?.();
  });
  powerMonitor.on('resume', () => {
    systemSuspended = false;
    updaterRef?.checkOnResumeIfStale();
  });
  embeddedServer?.runtime.setSystemActivityProvider?.(() => ({
    idleSeconds: powerMonitor.getSystemIdleTime(),
    screenLocked: systemScreenLocked,
    systemSuspended,
  }));

  // Register Electron's native in-process clipboard (zero PowerShell / zero Defender AMSI)
  embeddedServer?.runtime.windowsDriver?.setNativeClipboardProvider?.({
    readText: () => clipboard.readText(),
    writeText: (text: string) => {
      clipboard.writeText(text);
    },
  });

  // Register native app launcher via Electron shell / detached spawn (shell: false)
  // Supports HTTP/HTTPS URLs, safe Windows URI schemes (ms-settings:, calculator:, etc.),
  // existing files/shortcuts/executables, and executables with CLI arguments.
  embeddedServer?.runtime.windowsDriver?.setNativeAppLaunchProvider?.(async (rawTarget: string) => {
    const parsed = parseLaunchTarget(rawTarget, (candidate) => fs.existsSync(candidate));

    if (parsed.kind === 'uri') {
      await shell.openExternal(parsed.uri);
      return { ok: true, summary: `Opened URI '${parsed.uri}'` };
    }

    if (parsed.kind === 'path') {
      const openErr = await shell.openPath(parsed.targetPath);
      if (openErr) {
        throw new Error(`Failed to open '${parsed.targetPath}': ${openErr}`);
      }
      return { ok: true, summary: `Launched '${parsed.targetPath}'` };
    }

    // On Windows, defer friendly app names (e.g. "Claude", "Antigravity IDE", "YouTube Music")
    // to Resolve-AndLaunchNativeApp so they aren't split into executable + bogus CLI args.
    if (
      process.platform === 'win32' &&
      !fs.existsSync(parsed.executable) &&
      !/\.(exe|cmd|bat|com)$/i.test(parsed.executable)
    ) {
      return { ok: false, summary: 'Deferring friendly app name to Windows app resolver' };
    }

    // Launch executable with parsed argv directly without a shell
    await new Promise<void>((resolve, reject) => {
      const child = spawn(parsed.executable, parsed.args, {
        detached: true,
        stdio: 'ignore',
        shell: false,
      });
      child.once('error', (err) => reject(err));
      child.once('spawn', () => {
        child.unref();
        resolve();
      });
    });
    const suffix = parsed.args.length > 0 ? ` (${parsed.args.length} arg${parsed.args.length === 1 ? '' : 's'})` : '';
    return { ok: true, summary: `Launched application '${parsed.executable}'${suffix}` };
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
    shouldAutoCheckOnStartup: () =>
      embeddedServer?.runtime.getSettings().updates.autoCheckOnStartup !== false,
    shouldAutoInstallUpdates: () =>
      embeddedServer?.runtime.getSettings().updates.autoInstallUpdates !== false,
  });
  updaterRef = updater;

  const trayUpdateActions: TrayUpdateActions = {
    checkNow: () => {
      updater.checkNow().catch(() => {});
    },
    installNow: () => {
      updater.installNow().catch(() => {});
    },
    openUpdates: () => {
      showMainConsole();
      embeddedServer?.runtime.requestOpenTab?.('settings');
    },
  };

  embeddedServer?.runtime.registerDesktopUpdateHandlers?.(updater);

  await cleanOlderDesktopCachesOnUpgrade();
  const startMinimized = process.argv.includes('--minimized');
  createMainWindow(startMinimized);
  overlayController = createDesktopOverlayController(DESKTOP_PORT, {
    onOpenProviderSettings: () => {
      showMainConsole();
      embeddedServer?.runtime.requestOpenTab?.('settings');
    },
    onOpenConsole: () => {
      showMainConsole();
    },
    onPillVisibilityChanged: () => {
      if (tray) {
        tray.setContextMenu(buildTrayMenu(trayUpdateActions));
      }
    },
    onUserHidePill: () => {
      userHidCapsule = true;
    },
    onDoubleEscape: () => {
      embeddedServer?.runtime.triggerHardStop?.('Double-Escape instant stop');
    },
  });

  // Register Self-Click Proof protected UI bounds so synthetic clicks can never click
  // OmniDesk's own Confirm Card, Pause-for-User Card, or Floating Capsule.
  embeddedServer?.runtime.setProtectedUiBoundsProvider?.(() => {
    const rects: Array<{ x: number; y: number; width: number; height: number; label?: string }> = [];
    const pillBounds = overlayController?.getPillBounds();
    if (pillBounds) {
      rects.push({ ...pillBounds, label: 'OmniDesk Floating Capsule' });
    }
    const state = embeddedServer?.runtime.arbiter.getState();
    if (
      mainWindow &&
      !mainWindow.isDestroyed() &&
      mainWindow.isVisible() &&
      !mainWindow.isMinimized() &&
      (state?.pendingConfirmation || state?.pauseForUser)
    ) {
      rects.push({ ...mainWindow.getBounds(), label: 'OmniDesk Confirm / Control Card' });
    }
    return rects;
  });

  createTray(trayUpdateActions);
  // Console was created before the overlay existed, so its 'show' event was missed.
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized()) {
    overlayController.setPillVisible(false);
  }

  const syncOverlayAndTray = () => {
    const state = embeddedServer?.runtime.arbiter.getState();
    const settings = embeddedServer?.runtime.getSettings();
    const publicProviders = embeddedServer?.runtime.providerStore?.getPublicState();
    const providerOrder = ['google', 'anthropic', 'ollama', 'openrouter', 'nvidia', 'openai'];

    const excludeHud = settings?.excludeOverlayFromCapture !== false;
    overlayController?.setContentProtection(excludeHud);
    if (mainWindow && !mainWindow.isDestroyed() && typeof mainWindow.setContentProtection === 'function') {
      mainWindow.setContentProtection(excludeHud && Boolean(state?.pendingConfirmation));
    }

    if (state && overlayController) {
      const controlTargetState = embeddedServer?.runtime.getControlTargetState?.();
      const phoneControlState = embeddedServer?.runtime.getPhoneControlStatus?.();
      const recentActs = embeddedServer?.runtime.getRecentActions?.(8) ?? [];
      const runningPhoneAction = recentActs.some((a) => a.status === 'running' && a.device === 'phone');
      const phoneBusy = (state.activePhoneController ?? 'idle') !== 'idle' || runningPhoneAction;
      const pcBusy =
        state.activeController !== 'idle' ||
        state.overlayState !== 'idle' ||
        recentActs.some((a) => a.status === 'running' && a.device !== 'phone');
      const isInAction = pcBusy || phoneBusy;

      const lastLifecycle = embeddedServer?.runtime.getLastTaskLifecycle?.() ?? null;
      const runningModel =
        embeddedServer?.runtime.getRunningModelName?.() ||
        publicProviders?.activeModel ||
        settings?.geminiModel ||
        'gemini-2.5-flash';

      const googleModels = publicProviders?.providers?.google?.models ?? [];
      const liveIdRe = /(^|[-_/])live([-_/]|$)|native-audio/i;
      const liveExcludeRe =
        /(transcribe-live|live-translate|live-duplex|^gemini-2\.0-flash-live-001$|^gemini-live-2\.5-flash-preview$)/i;
      const curatedLiveDefaults: Array<{ id: string; label: string; tags: string[] }> = [
        { id: 'gemini-live-1', label: 'Gemini Live 1 (Highest Limits)', tags: ['Live', 'Vision', 'Fast'] },
        { id: 'gemini-4-live', label: 'Gemini 4 Live', tags: ['Live', 'Vision', 'Fast'] },
        {
          id: 'gemini-2.5-flash-native-audio-preview-12-2025',
          label: 'Gemini 2.5 Flash Live Audio',
          tags: ['Live', 'Vision', 'Fast'],
        },
      ];
      const liveModelsSeen = new Set<string>();
      const overlayLiveModels: Array<{ id: string; label: string; tags: string[] }> = [];
      for (const m of [...curatedLiveDefaults, ...googleModels]) {
        const key = m.id.trim().toLowerCase();
        if (!key || liveModelsSeen.has(key)) continue;
        if (!liveIdRe.test(key) || liveExcludeRe.test(key)) continue;
        liveModelsSeen.add(key);
        overlayLiveModels.push({ id: m.id, label: m.label || m.id, tags: m.tags ?? ['Live'] });
      }

      overlayController.update({
        overlayState: state.overlayState,
        hardStopped: state.hardStopped,
        hostPausedByUser: state.hostPausedByUser,
        humanIdleYielding: state.humanIdleYielding,
        waitingMessage: state.pauseForUser?.message ?? null,
        safetyPolicy: state.safetyPolicy ?? settings?.safetyPolicy,
        hostMode: settings?.hostMode ?? 'direct',
        chatBusy: state.activeController === 'text_chat',
        isInAction,
        targetDevice: controlTargetState?.activeTarget ?? 'pc',
        phoneReady: Boolean(phoneControlState?.ready),
        phoneBusy,
        coSupportCursor: settings?.coSupportCursor ?? true,
        runningModel,
        liveModel: settings?.voice?.liveModel || 'gemini-live-1',
        liveOnly: Boolean(settings?.voice?.liveAutoDelegate === false),
        liveModels: overlayLiveModels,
        taskPhase: isInAction ? 'running' : lastLifecycle?.phase ?? 'idle',
        taskSummary: lastLifecycle?.summary ?? null,
        lastAiCursor: embeddedServer?.runtime.getLastAiCursor?.() ?? null,
        recentMessages: embeddedServer?.runtime.getRecentMessages?.(8) ?? [],
        recentActions: recentActs,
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
      if (isInAction && userHidCapsule) {
        userHidCapsule = false;
      }
      const consoleOpen = Boolean(
        mainWindow &&
          !mainWindow.isDestroyed() &&
          mainWindow.isVisible() &&
          !mainWindow.isMinimized(),
      );
      if (consoleOpen && overlayController.isPillVisible()) {
        overlayController.setPillVisible(false);
      } else if (
        !consoleOpen &&
        !overlayController.isPillVisible() &&
        (mainWindowRevealed || startMinimized) &&
        (!userHidCapsule || isInAction)
      ) {
        overlayController.setPillVisible(true);
      }
    }
    if (tray) {
      const upd = embeddedServer?.runtime.getUpdateState?.();
      const baseVer = app.getVersion() || DESKTOP_APP_VERSION;
      if (upd?.status === 'downloaded') {
        tray.setToolTip(
          `OmniDesk MCP v${baseVer} — Update v${upd.latestVersion || ''} ready to install`,
        );
      } else if (upd?.status === 'available') {
        tray.setToolTip(
          `OmniDesk MCP v${baseVer} — Update v${upd.latestVersion || ''} available`,
        );
      } else {
        tray.setToolTip(`OmniDesk MCP v${baseVer} — Click to open Console`);
      }
      tray.setContextMenu(buildTrayMenu(trayUpdateActions));
    }
  };

  syncOverlayAndTray();
  embeddedServer?.runtime.arbiter.on('state', syncOverlayAndTray);
  embeddedServer?.runtime.on('providers_changed', syncOverlayAndTray);
  embeddedServer?.runtime.on('ai_cursor', (payload: unknown) => {
    const ev = payload as {
      x: number;
      y: number;
      toX?: number;
      toY?: number;
      action: string;
      label: string;
      timestamp: string;
    } | null;
    if (ev && typeof ev.x === 'number' && typeof ev.y === 'number') {
      overlayController?.showAiCursor(ev);
      syncOverlayAndTray();
    }
  });
  embeddedServer?.runtime.on('screen_annotations', (payload: unknown) => {
    if (Array.isArray(payload)) {
      overlayController?.showAnnotations(payload as Parameters<NonNullable<typeof overlayController>['showAnnotations']>[0]);
    }
  });
  embeddedServer?.runtime.on('sse', (payload: unknown) => {
    const ev = payload as { type?: string } | null;
    if (
      ev?.type === 'message' ||
      ev?.type === 'action_event' ||
      ev?.type === 'actions' ||
      ev?.type === 'control_target' ||
      ev?.type === 'phone_control' ||
      ev?.type === 'task_lifecycle' ||
      ev?.type === 'update'
    ) {
      syncOverlayAndTray();
    }
  });
  const transitionToCapsule = () => {
    hideMainConsoleToCapsule();
    syncOverlayAndTray();
  };
  embeddedServer?.runtime.on('window_minimize_capsule', transitionToCapsule);
  embeddedServer?.runtime.on('window_auto_minimize_capsule', transitionToCapsule);
  embeddedServer?.runtime.on('window_expand_console', () => {
    showMainConsole();
  });
  embeddedServer?.runtime.on('settings_changed', () => {
    syncStartup();
    updater.syncChannel();
    syncOverlayAndTray();
  });

  // Global Windows emergency abort hotkeys (also releases any held modifier keys via runtime abort hook)
  const registerKillShortcut = (accel: string, label: string) => {
    try {
      globalShortcut.register(accel, () => {
        embeddedServer?.runtime.arbiter.abortActive(`Global emergency hotkey (${label})`);
      });
    } catch {
      // Ignore if shortcut is already claimed by another desktop app
    }
  };
  registerKillShortcut('CommandOrControl+Shift+Escape', 'Ctrl+Shift+Esc');
  registerKillShortcut('CommandOrControl+Alt+Escape', 'Ctrl+Alt+Esc');
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (tray && !tray.isDestroyed()) {
    tray.destroy();
    tray = null;
  }
  overlayController?.destroy();
  overlayController = null;
});

app.on('before-quit', (event) => {
  if (isQuitting) return;
  event.preventDefault();
  void quitApplication();
});
}

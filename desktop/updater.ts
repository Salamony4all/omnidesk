import { autoUpdater, type UpdateInfo, type ProgressInfo } from 'electron-updater';
import { app } from 'electron';

export interface UpdaterRuntimeBridge {
  isHostBusy: () => boolean;
  setUpdateState: (patch: Record<string, unknown>) => void;
  shutdownEmbeddedServer: () => Promise<void>;
  onCheckRequested?: (handler: () => void) => void;
  onDownloadRequested?: (handler: () => void) => void;
  onInstallRequested: (handler: () => void) => void;
  getChannel: () => 'stable' | 'beta';
  shouldAutoCheckOnStartup?: () => boolean;
}

function normalizeReleaseNotes(
  notes: UpdateInfo['releaseNotes'],
  fallback: string,
): string {
  if (typeof notes === 'string') {
    const cleaned = notes.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    return cleaned || fallback;
  }
  if (Array.isArray(notes)) {
    const joined = notes
      .map((entry) => {
        const text = (entry?.note ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        if (!text) return '';
        return entry?.version ? `v${entry.version}: ${text}` : text;
      })
      .filter(Boolean)
      .join(' · ');
    return joined || fallback;
  }
  return fallback;
}

export function initDesktopAutoUpdater(bridge: UpdaterRuntimeBridge): {
  checkNow: () => Promise<void>;
  downloadNow: () => Promise<void>;
  installNow: () => Promise<void>;
  syncChannel: () => void;
  checkOnResumeIfStale: () => void;
} {
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;

  const owner = process.env.GH_OWNER || 'Salamony4all';
  const repo = process.env.GH_REPO || 'omnidesk';
  const releaseUrl = `https://github.com/${owner}/${repo}/releases`;
  const RECHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

  let checking = false;
  let downloading = false;
  let hasUpdateMetadata = false;
  let lastCheckedAtMs = 0;

  const syncChannel = () => {
    const isBeta = bridge.getChannel() === 'beta';
    autoUpdater.allowPrerelease = isBeta;
    autoUpdater.setFeedURL({
      provider: 'github',
      owner,
      repo,
      releaseType: isBeta ? 'prerelease' : 'release',
    });
  };

  syncChannel();

  autoUpdater.on('checking-for-update', () => {
    bridge.setUpdateState({
      status: 'checking',
      error: null,
      checkedAt: new Date().toISOString(),
    });
  });

  autoUpdater.on('update-available', (info: UpdateInfo) => {
    hasUpdateMetadata = true;
    bridge.setUpdateState({
      status: 'available',
      latestVersion: info.version,
      progressPercent: 0,
      releaseNotes: normalizeReleaseNotes(
        info.releaseNotes,
        `Version ${info.version} is available from GitHub Releases.`,
      ),
      releaseUrl,
      checkedAt: new Date().toISOString(),
      error: null,
    });
  });

  autoUpdater.on('update-not-available', (info: UpdateInfo) => {
    hasUpdateMetadata = false;
    bridge.setUpdateState({
      status: 'not-available',
      latestVersion: info.version || app.getVersion(),
      progressPercent: 0,
      releaseNotes: `OmniDesk MCP v${app.getVersion()} is up to date.`,
      releaseUrl,
      checkedAt: new Date().toISOString(),
      error: null,
    });
  });

  autoUpdater.on('download-progress', (progress: ProgressInfo) => {
    bridge.setUpdateState({
      status: 'downloading',
      progressPercent: Math.min(100, Math.max(0, Math.round(progress.percent))),
      error: null,
    });
  });

  autoUpdater.on('update-downloaded', (info: UpdateInfo) => {
    downloading = false;
    bridge.setUpdateState({
      status: 'downloaded',
      latestVersion: info.version,
      progressPercent: 100,
      releaseNotes: normalizeReleaseNotes(
        info.releaseNotes,
        `v${info.version} downloaded and ready to install.`,
      ),
      releaseUrl,
      error: null,
    });
  });

  autoUpdater.on('error', (err: Error) => {
    checking = false;
    downloading = false;
    bridge.setUpdateState({
      status: 'error',
      error: err.message,
      checkedAt: new Date().toISOString(),
    });
  });

  const checkNow = async () => {
    if (checking) return;
    checking = true;
    lastCheckedAtMs = Date.now();
    syncChannel();
    try {
      await autoUpdater.checkForUpdates();
    } catch (err) {
      bridge.setUpdateState({
        status: 'error',
        error: err instanceof Error ? err.message : String(err),
        checkedAt: new Date().toISOString(),
      });
    } finally {
      checking = false;
    }
  };

  const downloadNow = async () => {
    if (downloading) return;
    if (process.env.PORTABLE_EXECUTABLE_DIR) {
      bridge.setUpdateState({
        status: 'error',
        error: `Portable .exe builds do not self-patch in place. Download the latest Portable or Setup .exe directly from ${releaseUrl}.`,
      });
      return;
    }
    downloading = true;
    bridge.setUpdateState({
      status: 'downloading',
      progressPercent: 0,
      error: null,
    });
    try {
      if (!hasUpdateMetadata) {
        syncChannel();
        await autoUpdater.checkForUpdates();
      }
      await autoUpdater.downloadUpdate();
    } catch (err) {
      bridge.setUpdateState({
        status: 'error',
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      downloading = false;
    }
  };

  const installNow = async () => {
    // Respect Priority 1 Arbiter: defer install if an MCP host task is mid-flight
    if (bridge.isHostBusy()) {
      bridge.setUpdateState({
        status: 'deferred_busy',
        error:
          'Update install deferred because an external MCP host task is actively running. Abort or wait until idle.',
      });
      return;
    }

    // Release HTTP port 3840 cleanly so Windows file locks never hang NSIS installer
    await bridge.shutdownEmbeddedServer();
    // Preserves %APPDATA%\OmniDesk MCP\ (.env, settings.json, providers.json, audit.jsonl)
    autoUpdater.quitAndInstall(false, true);
  };

  bridge.onCheckRequested?.(() => {
    checkNow().catch(() => {});
  });

  bridge.onDownloadRequested?.(() => {
    downloadNow().catch(() => {});
  });

  bridge.onInstallRequested(() => {
    installNow().catch(() => {});
  });

  const isAutoCheckEnabled = () => bridge.shouldAutoCheckOnStartup?.() !== false;

  const checkOnResumeIfStale = () => {
    if (!app.isPackaged || !isAutoCheckEnabled()) return;
    if (Date.now() - lastCheckedAtMs >= RECHECK_INTERVAL_MS) {
      checkNow().catch(() => {});
    }
  };

  // Auto-check 3.5s after launch and every 4 hours (packaged builds only, when enabled)
  if (app.isPackaged) {
    const startupTimer = setTimeout(() => {
      if (isAutoCheckEnabled()) {
        checkNow().catch(() => {});
      }
    }, 3_500);
    startupTimer.unref?.();

    const periodicTimer = setInterval(() => {
      if (isAutoCheckEnabled()) {
        checkNow().catch(() => {});
      }
    }, RECHECK_INTERVAL_MS);
    periodicTimer.unref?.();
  }

  return { checkNow, downloadNow, installNow, syncChannel, checkOnResumeIfStale };
}

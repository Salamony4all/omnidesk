import { autoUpdater, type UpdateInfo, type ProgressInfo } from 'electron-updater';
import { app } from 'electron';

function decideAutomaticUpdate(options: {
  autoInstallUpdates: boolean;
  packaged: boolean;
  portable: boolean;
  hostBusy: boolean;
  status: string;
}): 'none' | 'download' | 'install' | 'wait' {
  if (!options.autoInstallUpdates || !options.packaged || options.portable) return 'none';
  if (options.status === 'available') return 'download';
  if (options.status === 'downloaded' || options.status === 'deferred_busy') {
    return options.hostBusy ? 'wait' : 'install';
  }
  return 'none';
}

export interface UpdaterRuntimeBridge {
  isHostBusy: () => boolean;
  setUpdateState: (patch: Record<string, unknown>) => void;
  shutdownEmbeddedServer: () => Promise<void>;
  onCheckRequested?: (handler: () => void) => void;
  onDownloadRequested?: (handler: () => void) => void;
  onInstallRequested: (handler: () => void) => void;
  getChannel: () => 'stable' | 'beta';
  shouldAutoCheckOnStartup?: () => boolean;
  shouldAutoInstallUpdates?: () => boolean;
}

function cleanInlineText(text: string): string {
  return text
    .replace(/<[^>]+>/g, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function notesWithLineBreaks(rawNotes: string): string {
  return rawNotes
    .replace(/\r\n/g, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|li|h[1-6]|div)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ');
}

function currentReleaseSection(rawNotes: string): string {
  const text = notesWithLineBreaks(rawNotes);
  const firstHeading = /^(?:#{1,6}\s+)?OmniDesk MCP v[^\n]*\n/i.exec(text);
  const start = firstHeading ? firstHeading[0].length : 0;
  const rest = text.slice(start);
  const cut = rest.search(
    /(?:^|\n)#{1,6}\s+(?:Included from\b|Update on Windows\b|OmniDesk MCP v)|(?:^|\n)Included from\b|(?:^|\n)Update on Windows\b/i,
  );
  return cut >= 0 ? rest.slice(0, cut) : rest;
}

function summarizeWhatsNew(rawNotes: string, fallback: string): string {
  const section = currentReleaseSection(rawNotes);
  const bullets: string[] = [];
  for (const line of section.split('\n')) {
    const match = /^\s*[-*]\s+(.+)$/.exec(line);
    if (!match) continue;
    const cleaned = cleanInlineText(match[1]);
    if (!cleaned) continue;
    bullets.push(cleaned.length <= 140 ? cleaned : `${cleaned.slice(0, 137).trimEnd()}...`);
    if (bullets.length >= 5) break;
  }
  if (bullets.length > 0) return bullets.map((bullet) => `• ${bullet}`).join('\n');
  const cleaned = cleanInlineText(section);
  if (!cleaned) return fallback;
  return cleaned.length <= 320 ? cleaned : `${cleaned.slice(0, 317).trimEnd()}...`;
}

function normalizeReleaseNotes(
  notes: UpdateInfo['releaseNotes'],
  fallback: string,
): string {
  if (typeof notes === 'string') {
    return summarizeWhatsNew(notes, fallback);
  }
  if (Array.isArray(notes)) {
    const latest = notes.find((entry) => (entry?.note ?? '').trim()) ?? notes[0];
    if (!latest) return fallback;
    return summarizeWhatsNew(latest.note ?? '', fallback);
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
  autoUpdater.autoInstallOnAppQuit = false;
  const dryRun = process.env.OMNIDESK_UPDATE_DRY_RUN === '1';

  const owner = process.env.GH_OWNER || 'Salamony4all';
  const repo = process.env.GH_REPO || 'omnidesk';
  const releaseUrl = `https://github.com/${owner}/${repo}/releases`;
  const RECHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

  let checking = false;
  let downloading = false;
  let hasUpdateMetadata = false;
  let lastCheckedAtMs = 0;
  let idleInstallTimer: ReturnType<typeof setInterval> | null = null;

  const autoInstallEnabled = () => bridge.shouldAutoInstallUpdates?.() !== false;

  const automaticAction = (status: string) =>
    decideAutomaticUpdate({
      autoInstallUpdates: autoInstallEnabled(),
      packaged: app.isPackaged,
      portable: Boolean(process.env.PORTABLE_EXECUTABLE_DIR),
      hostBusy: bridge.isHostBusy(),
      status,
    });

  const syncChannel = () => {
    const isBeta = bridge.getChannel() === 'beta';
    autoUpdater.allowPrerelease = isBeta;
    const feedUrl = process.env.OMNIDESK_UPDATE_FEED_URL;
    if (feedUrl) {
      autoUpdater.setFeedURL({ provider: 'generic', url: feedUrl });
      return;
    }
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
    if (automaticAction('available') === 'download') {
      downloadNow().catch(() => {});
    }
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
    const action = automaticAction('downloaded');
    if (action === 'install') {
      installNow().catch(() => {});
    } else if (action === 'wait') {
      bridge.setUpdateState({
        status: 'deferred_busy',
        error:
          'Update downloaded. Install waits until the current MCP host task finishes. Settings and API keys stay in place.',
      });
      scheduleIdleInstall();
    }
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

  const scheduleIdleInstall = () => {
    if (idleInstallTimer) return;
    idleInstallTimer = setInterval(() => {
      if (bridge.isHostBusy()) return;
      if (idleInstallTimer) {
        clearInterval(idleInstallTimer);
        idleInstallTimer = null;
      }
      installNow().catch(() => {});
    }, 15_000);
    idleInstallTimer.unref?.();
  };

  const installNow = async () => {
    // Respect Priority 1 Arbiter: defer install if an MCP host task is mid-flight
    if (bridge.isHostBusy()) {
      bridge.setUpdateState({
        status: 'deferred_busy',
        error:
          'Update install deferred because an external MCP host task is actively running. Abort or wait until idle.',
      });
      if (autoInstallEnabled()) scheduleIdleInstall();
      return;
    }

    if (dryRun) {
      bridge.setUpdateState({
        status: 'downloaded',
        error: null,
        releaseNotes:
          'Dry run: the packaged app would quit and silently install the downloaded update. Settings, pairing, and API keys stay in %APPDATA%\\OmniDesk MCP\\. No restart happened.',
      });
      return;
    }

    // Release HTTP port 3840 cleanly so Windows file locks never hang NSIS installer
    await bridge.shutdownEmbeddedServer();
    // Silent NSIS install. Preserves %APPDATA%\OmniDesk MCP\ (.env, settings.json, providers.json, audit.jsonl)
    autoUpdater.quitAndInstall(true, true);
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

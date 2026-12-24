import type { RuntimeMode, UpdateState } from './types.ts';

export interface UpdateBannerInfo {
  versionKey: string;
  headline: string;
  detail: string;
  tone: 'info' | 'ready' | 'warning';
  actionKind: 'download' | 'install' | 'release_link' | 'none';
  actionLabel: string;
}

export function shouldShowUpdateBanner(
  updateState: UpdateState | null | undefined,
  dismissedVersion: string | null,
): boolean {
  if (!updateState) return false;
  const visibleStatuses: UpdateState['status'][] = [
    'available',
    'downloading',
    'downloaded',
    'deferred_busy',
  ];
  if (!visibleStatuses.includes(updateState.status)) return false;

  const versionKey = updateState.latestVersion || updateState.status;
  // Always surface downloaded / deferred_busy even if the earlier "available" notice was dismissed
  if (
    (updateState.status === 'downloaded' || updateState.status === 'deferred_busy') &&
    dismissedVersion === versionKey
  ) {
    return false;
  }
  if (dismissedVersion && dismissedVersion === `${updateState.status}:${versionKey}`) {
    return false;
  }
  return true;
}

export function getUpdateBannerDismissKey(updateState: UpdateState): string {
  const versionKey = updateState.latestVersion || updateState.status;
  return `${updateState.status}:${versionKey}`;
}

export function getUpdateBannerInfo(
  updateState: UpdateState,
  environment: RuntimeMode,
  autoInstallUpdates = true,
): UpdateBannerInfo {
  const versionLabel = updateState.latestVersion ? `v${updateState.latestVersion}` : 'new version';
  const versionKey = getUpdateBannerDismissKey(updateState);

  if (updateState.status === 'downloaded') {
    const automatic = autoInstallUpdates;
    return {
      versionKey,
      headline: automatic
        ? `Installing OmniDesk ${versionLabel} automatically`
        : `Update ready: OmniDesk ${versionLabel}`,
      detail: automatic
        ? 'No Restart click is needed. Settings and API keys stay in place.'
        : 'Restart to install while preserving all settings and API keys.',
      tone: 'ready',
      actionKind: automatic ? 'none' : 'install',
      actionLabel: automatic ? '' : 'Restart & Install',
    };
  }

  if (updateState.status === 'deferred_busy') {
    const automatic = autoInstallUpdates;
    return {
      versionKey,
      headline: automatic
        ? `Installing OmniDesk ${versionLabel} after the current task`
        : `Update ready (${versionLabel}) — waiting for MCP task`,
      detail: updateState.error || 'Install will proceed once active host automation finishes.',
      tone: 'warning',
      actionKind: automatic ? 'none' : 'install',
      actionLabel: automatic ? '' : 'Retry Restart & Install',
    };
  }

  if (updateState.status === 'downloading') {
    return {
      versionKey,
      headline: `Downloading OmniDesk ${versionLabel} (${updateState.progressPercent}%)`,
      detail: 'You can keep working while the installer downloads in the background.',
      tone: 'info',
      actionKind: 'none',
      actionLabel: '',
    };
  }

  return {
    versionKey,
    headline: `Update available: OmniDesk ${versionLabel}`,
    detail: autoInstallUpdates
      ? 'Downloading and installing automatically. No Download or Restart click is needed.'
      : environment === 'packaged-exe'
        ? 'A newer release was detected automatically on startup.'
        : 'A newer release is available on GitHub Releases.',
    tone: 'info',
    actionKind: autoInstallUpdates
      ? 'none'
      : environment === 'packaged-exe'
        ? 'download'
        : 'release_link',
    actionLabel: autoInstallUpdates
      ? ''
      : environment === 'packaged-exe'
        ? 'Download Update'
        : 'View Release',
  };
}

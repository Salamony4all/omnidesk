import { Download, ExternalLink, RotateCcw, Sparkles, X } from 'lucide-react';
import type { RuntimeMode, UpdateState } from '../../shared/types.ts';
import { getUpdateBannerInfo, shouldShowUpdateBanner } from '../../shared/updater-ui.ts';

interface UpdateBannerProps {
  updateState: UpdateState;
  environment: RuntimeMode;
  autoInstallUpdates?: boolean;
  dismissedKey: string | null;
  onDismiss: (dismissKey: string) => void;
  onDownload: () => void;
  onInstall: () => void;
  onOpenSettings: () => void;
}

export function UpdateBanner({
  updateState,
  environment,
  autoInstallUpdates = true,
  dismissedKey,
  onDismiss,
  onDownload,
  onInstall,
  onOpenSettings,
}: UpdateBannerProps) {
  if (!shouldShowUpdateBanner(updateState, dismissedKey)) {
    return null;
  }

  const info = getUpdateBannerInfo(updateState, environment, autoInstallUpdates);
  const surfaceClass =
    info.tone === 'ready'
      ? 'bg-emerald-50/90 dark:bg-emerald-500/[0.1] border-emerald-200/80 dark:border-emerald-500/25 text-emerald-950 dark:text-emerald-100'
      : info.tone === 'warning'
        ? 'bg-amber-50/90 dark:bg-amber-500/[0.1] border-amber-200/80 dark:border-amber-500/25 text-amber-950 dark:text-amber-100'
        : 'bg-zinc-50 dark:bg-white/[0.04] border-zinc-200/80 dark:border-white/[0.09] text-zinc-900 dark:text-zinc-100';

  return (
    <div
      role="status"
      aria-live="polite"
      className={`shrink-0 border-b px-4 sm:px-5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs ${surfaceClass}`}
    >
      <div className="flex items-center gap-2 min-w-0">
        <Sparkles className="w-3.5 h-3.5 shrink-0 opacity-80" aria-hidden="true" />
        <span className="font-medium truncate">{info.headline}</span>
        <span className="hidden md:inline text-[11px] opacity-75 truncate">{info.detail}</span>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {info.actionKind === 'download' && (
          <button
            type="button"
            onClick={onDownload}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white transition-colors"
          >
            <Download className="w-3 h-3" aria-hidden="true" />
            {info.actionLabel}
          </button>
        )}

        {info.actionKind === 'install' && (
          <button
            type="button"
            onClick={onInstall}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-emerald-600 text-white hover:bg-emerald-500 dark:bg-emerald-400 dark:text-zinc-950 dark:hover:bg-emerald-300 transition-colors"
          >
            <RotateCcw className="w-3 h-3" aria-hidden="true" />
            {info.actionLabel}
          </button>
        )}

        {info.actionKind === 'release_link' && (
          <a
            href={updateState.releaseUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white transition-colors"
          >
            {info.actionLabel}
            <ExternalLink className="w-3 h-3" aria-hidden="true" />
          </a>
        )}

        <button
          type="button"
          onClick={onOpenSettings}
          className="px-2 py-1 rounded-md text-xs opacity-75 hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
        >
          Details
        </button>

        {updateState.status !== 'downloading' && (
          <button
            type="button"
            onClick={() => onDismiss(info.versionKey)}
            aria-label="Dismiss update notification"
            className="p-1 rounded-md opacity-60 hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}

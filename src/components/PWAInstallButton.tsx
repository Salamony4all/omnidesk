import React, { useState } from 'react';
import { Download, Share, PlusSquare, Check, X, Smartphone, MoreVertical } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
  className?: string;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  compact = false,
  className = '',
}) => {
  const { canPromptNativeInstall, isInstalled, isIOS, promptInstall } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    if (compact) return null;
    return (
      <span
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 ${className}`}
      >
        <Check className="w-3.5 h-3.5" />
        Installed App
      </span>
    );
  }

  const handleClick = async () => {
    if (canPromptNativeInstall) {
      const outcome = await promptInstall();
      if (outcome === 'unavailable') {
        setShowGuide(true);
      }
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={`inline-flex items-center justify-center gap-1.5 rounded-lg font-semibold transition-colors cursor-pointer ${
          compact
            ? 'min-h-[36px] px-2.5 py-1.5 text-[11px] bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 dark:bg-teal-500/15 dark:hover:bg-teal-500/25 dark:text-teal-300 dark:border-teal-500/30'
            : 'px-3.5 py-2 text-xs bg-teal-600 hover:bg-teal-500 text-white shadow-sm'
        } ${className}`}
        title="Install OmniDesk Remote onto your phone Home Screen"
        aria-label="Install OmniDesk Remote"
      >
        <Download className={compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
        <span className={compact ? 'hidden min-[420px]:inline' : undefined}>
          {compact ? 'Install' : 'Install on Phone'}
        </span>
      </button>

      {showGuide && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-xs p-4">
          <div className="w-full max-w-sm rounded-2xl border border-zinc-800 bg-zinc-950 p-5 text-zinc-100 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-teal-500/15 border border-teal-500/30 flex items-center justify-center text-teal-300 shrink-0">
                  <Smartphone className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-white">Install OmniDesk Remote</h3>
                  <p className="text-[11px] text-zinc-400">
                    Runs full-screen like a native app with 1-tap PC &amp; Phone swap.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-900"
                aria-label="Close install instructions"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="space-y-2.5 text-xs text-zinc-300">
                <li className="flex items-center gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-zinc-900 border border-zinc-700 text-[10px] font-semibold flex items-center justify-center text-teal-300 shrink-0">
                    1
                  </span>
                  <span className="flex items-center gap-1.5">
                    Tap the <Share className="w-3.5 h-3.5 text-teal-400 inline" /> <strong>Share</strong> button in Safari.
                  </span>
                </li>
                <li className="flex items-center gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-zinc-900 border border-zinc-700 text-[10px] font-semibold flex items-center justify-center text-teal-300 shrink-0">
                    2
                  </span>
                  <span className="flex items-center gap-1.5">
                    Choose <PlusSquare className="w-3.5 h-3.5 text-teal-400 inline" /> <strong>Add to Home Screen</strong>.
                  </span>
                </li>
                <li className="flex items-center gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-zinc-900 border border-zinc-700 text-[10px] font-semibold flex items-center justify-center text-teal-300 shrink-0">
                    3
                  </span>
                  <span>
                    Tap <strong>Add</strong>, then launch <strong>OmniDesk</strong> from your Home Screen.
                  </span>
                </li>
              </ol>
            ) : (
              <ol className="space-y-2.5 text-xs text-zinc-300">
                <li className="flex items-center gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-zinc-900 border border-zinc-700 text-[10px] font-semibold flex items-center justify-center text-teal-300 shrink-0">
                    1
                  </span>
                  <span className="flex items-center gap-1.5">
                    In Chrome on Android, tap <MoreVertical className="w-3.5 h-3.5 text-teal-400 inline" /> (top-right menu).
                  </span>
                </li>
                <li className="flex items-center gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-zinc-900 border border-zinc-700 text-[10px] font-semibold flex items-center justify-center text-teal-300 shrink-0">
                    2
                  </span>
                  <span>
                    Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.
                  </span>
                </li>
                <li className="flex items-center gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-zinc-900 border border-zinc-700 text-[10px] font-semibold flex items-center justify-center text-teal-300 shrink-0">
                    3
                  </span>
                  <span>
                    Tip: For 1-tap Android install prompt, open the HTTPS Cloudflare Tunnel QR link from OmniDesk on your PC.
                  </span>
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-white"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
};

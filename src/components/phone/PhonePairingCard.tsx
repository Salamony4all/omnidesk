import {
  KeyRound,
  Moon,
  RefreshCw,
  Smartphone,
  Sun,
} from 'lucide-react';
import { formatRemoteSessionCode } from '../../../shared/remote-ui-utils.ts';
import { OfflineIndicator } from '../OfflineIndicator.tsx';
import { PWAInstallButton } from '../PWAInstallButton.tsx';

export interface PhonePairingCardProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  remoteEnabledOnHost: boolean | null;
  pairingError: string | null;
  lastSessionCode: string | null;
  pairingCodeInput: string;
  onPairingCodeChange: (value: string) => void;
  deviceLabelInput: string;
  onDeviceLabelChange: (value: string) => void;
  reviving: boolean;
  pairingBusy: boolean;
  refreshingConnection: boolean;
  isNativePhoneApp: boolean;
  onRefreshConnection: () => void;
  onForgetSavedSession: () => void;
  onOpenNativePairing?: () => void;
  onUseStandalone?: () => void;
  onSubmitCode: () => void;
}

export function PhonePairingCard({
  theme,
  onToggleTheme,
  remoteEnabledOnHost,
  pairingError,
  lastSessionCode,
  pairingCodeInput,
  onPairingCodeChange,
  deviceLabelInput,
  onDeviceLabelChange,
  reviving,
  pairingBusy,
  refreshingConnection,
  isNativePhoneApp,
  onRefreshConnection,
  onForgetSavedSession,
  onOpenNativePairing,
  onUseStandalone,
  onSubmitCode,
}: PhonePairingCardProps) {
  const connectionBusy = reviving || pairingBusy || refreshingConnection;
  const showRecoveryCard =
    connectionBusy ||
    Boolean(lastSessionCode) ||
    Boolean(pairingError) ||
    remoteEnabledOnHost === false;

  return (
    <div className="min-h-[100dvh] w-full max-w-full overflow-x-hidden bg-zinc-50 dark:bg-[#09090B] text-zinc-900 dark:text-zinc-100 flex flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
      <OfflineIndicator />
      <div className="flex-1 flex flex-col items-center justify-center p-5 min-w-0">
        <div className="w-full max-w-sm min-w-0 bg-white dark:bg-[#111114] border border-zinc-200 dark:border-white/[0.08] rounded-2xl p-6 shadow-xs space-y-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 flex items-center justify-center shrink-0">
                <Smartphone className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h1 className="font-display text-base font-semibold tracking-tight truncate">
                  OmniDesk Phone
                </h1>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                data-testid="unpaired-refresh-btn"
                disabled={connectionBusy}
                onClick={onRefreshConnection}
                aria-label="Refresh connection"
                title="Refresh / reconnect without re-pairing"
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-zinc-500 hover:bg-zinc-100 dark:hover:bg-white/[0.06] disabled:opacity-60"
              >
                <RefreshCw
                  className={`w-4 h-4 ${connectionBusy ? 'animate-spin text-emerald-500' : ''}`}
                />
              </button>
              <button
                type="button"
                onClick={onToggleTheme}
                aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-zinc-500 hover:bg-zinc-100 dark:hover:bg-white/[0.06]"
              >
                {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {remoteEnabledOnHost === false && (
            <div className="rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200/80 dark:border-amber-500/25 p-3 text-xs text-amber-800 dark:text-amber-300">
              Phone Remote is paused on your PC. Enable it under{' '}
              <span className="font-medium">Connect → Phone Remote</span>, then tap Refresh.
            </div>
          )}

          {pairingError && (
            <div className="rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200/80 dark:border-red-500/25 p-3 text-xs text-red-700 dark:text-red-300">
              {pairingError}
            </div>
          )}

          {showRecoveryCard && (
            <div className="rounded-xl bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.1] p-3.5 space-y-2.5">
              {lastSessionCode && (
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200">
                    <KeyRound className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>Saved Session</span>
                  </div>
                  <span
                    data-testid="unpaired-session-code"
                    className="font-mono text-sm font-semibold tracking-wider text-zinc-950 dark:text-zinc-50"
                  >
                    {formatRemoteSessionCode(lastSessionCode)}
                  </span>
                </div>
              )}
              <button
                type="button"
                data-testid="unpaired-reconnect-btn"
                disabled={connectionBusy}
                onClick={onRefreshConnection}
                className={`w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl text-xs font-semibold transition-colors disabled:opacity-60 ${
                  lastSessionCode
                    ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                    : 'bg-zinc-200 text-zinc-900 hover:bg-zinc-300 dark:bg-white/[0.1] dark:text-zinc-100 dark:hover:bg-white/[0.15]'
                }`}
              >
                <RefreshCw className={`w-4 h-4 ${connectionBusy ? 'animate-spin' : ''}`} />
                {connectionBusy
                  ? 'Reconnecting to PC…'
                  : lastSessionCode
                    ? `Reconnect Session (${formatRemoteSessionCode(lastSessionCode)})`
                    : 'Refresh Connection'}
              </button>
              {(lastSessionCode || (isNativePhoneApp && onOpenNativePairing) || onUseStandalone) && (
                <div className="flex flex-wrap items-center justify-center gap-3 pt-0.5 text-[11px]">
                  {lastSessionCode && (
                    <button
                      type="button"
                      data-testid="unpaired-forget-session-btn"
                      disabled={connectionBusy}
                      onClick={onForgetSavedSession}
                      className="text-zinc-500 hover:text-red-500 dark:hover:text-red-400 transition-colors disabled:opacity-40"
                    >
                      Revoke Saved Session
                    </button>
                  )}
                  {isNativePhoneApp && onOpenNativePairing && (
                    <button
                      type="button"
                      disabled={connectionBusy}
                      onClick={onOpenNativePairing}
                      className="text-teal-600 dark:text-teal-400 hover:underline transition-colors disabled:opacity-40"
                    >
                      Scan QR / Switch PC
                    </button>
                  )}
                  {onUseStandalone && (
                    <button
                      type="button"
                      data-testid="unpaired-recovery-standalone-btn"
                      onClick={onUseStandalone}
                      className="text-zinc-700 dark:text-zinc-200 font-medium hover:underline transition-colors"
                    >
                      Use Phone Only
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              onSubmitCode();
            }}
            className="space-y-4"
          >
            <div className="space-y-1.5">
              <label
                htmlFor="remote-pair-code"
                className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
              >
                Pairing or Session Code
              </label>
              <input
                id="remote-pair-code"
                type="text"
                inputMode="text"
                autoCapitalize="characters"
                autoCorrect="off"
                autoComplete="one-time-code"
                placeholder="123456 or ABCD-EFGH"
                value={pairingCodeInput}
                onChange={(e) => onPairingCodeChange(e.target.value.toUpperCase())}
                className="w-full min-w-0 max-w-full min-h-[48px] px-3 py-2.5 text-center font-mono text-base tracking-[0.08em] uppercase rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.04] focus:outline-none focus:border-zinc-900 dark:focus:border-white/40"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="remote-device-label"
                className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
              >
                Device Name (optional)
              </label>
              <input
                id="remote-device-label"
                type="text"
                maxLength={40}
                placeholder="My Phone"
                value={deviceLabelInput}
                onChange={(e) => onDeviceLabelChange(e.target.value)}
                className="w-full min-w-0 max-w-full min-h-[44px] px-3.5 py-2 text-base rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.04] focus:outline-none focus:border-zinc-900 dark:focus:border-white/40"
              />
            </div>

            <button
              type="submit"
              disabled={connectionBusy || !pairingCodeInput.trim()}
              className="w-full min-h-[46px] py-2.5 px-4 rounded-xl text-sm font-medium bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white disabled:opacity-40 transition-colors inline-flex items-center justify-center gap-2"
            >
              {pairingBusy && <RefreshCw className="w-4 h-4 animate-spin" />}
              {pairingBusy ? 'Connecting...' : 'Connect to PC'}
            </button>
          </form>

          {onUseStandalone && (
            <button
              type="button"
              data-testid="unpaired-use-standalone-btn"
              onClick={onUseStandalone}
              className="w-full min-h-[44px] py-2 px-4 rounded-xl text-xs font-semibold border border-teal-300/80 dark:border-teal-500/35 bg-teal-50/70 dark:bg-teal-500/10 text-teal-800 dark:text-teal-200 hover:bg-teal-100/80 dark:hover:bg-teal-500/20 transition-colors inline-flex items-center justify-center gap-2"
            >
              <Smartphone className="w-4 h-4 shrink-0" />
              Use Phone Only (No PC)
            </button>
          )}

          {!isNativePhoneApp && (
            <div className="flex flex-col items-center gap-2 pt-1">
              <PWAInstallButton className="w-full min-h-[42px] rounded-xl" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

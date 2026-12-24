import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Smartphone,
  Unplug,
  Wifi,
} from 'lucide-react';
import type { AndroidAdbStatus, ControlTarget, PhoneControlStatus } from '../../shared/types.ts';

interface AndroidPhonePanelProps {
  androidBridge?: AndroidAdbStatus | null;
  phoneControl?: PhoneControlStatus | null;
  paired?: boolean;
  activeTarget: ControlTarget;
  compact?: boolean;
  onSwapTarget: (target: ControlTarget) => void;
  onBridgeStatusChange?: (status: AndroidAdbStatus) => void;
}

/**
 * Main phone self-control card. OmniDesk's own phone bridge is the default path.
 * Wireless Debugging stays available as an explicit ADB fallback.
 */
export const AndroidPhonePanel: React.FC<AndroidPhonePanelProps> = ({
  androidBridge: initialBridge,
  phoneControl: initialPhoneControl,
  paired = false,
  activeTarget,
  compact = true,
  onSwapTarget,
  onBridgeStatusChange,
}) => {
  const [status, setStatus] = useState<AndroidAdbStatus | null>(initialBridge ?? null);
  const [phoneControl, setPhoneControl] = useState<PhoneControlStatus | null>(
    initialPhoneControl ?? null,
  );
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [setupOpen, setSetupOpen] = useState(false);
  const [pairHostPort, setPairHostPort] = useState('');
  const [pairCode, setPairCode] = useState('');
  const [connectHostPort, setConnectHostPort] = useState('');

  const onBridgeStatusChangeRef = useRef(onBridgeStatusChange);
  onBridgeStatusChangeRef.current = onBridgeStatusChange;

  useEffect(() => {
    if (initialBridge) {
      setStatus(initialBridge);
    }
  }, [initialBridge]);

  useEffect(() => {
    if (initialPhoneControl) {
      setPhoneControl(initialPhoneControl);
    }
  }, [initialPhoneControl]);

  const refreshStatus = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/remote-admin/phone-bridge/status');
      const data = await res.json();
      if (data?.androidBridge) {
        setStatus(data.androidBridge);
        onBridgeStatusChangeRef.current?.(data.androidBridge);
      }
      if (data?.phoneControl) {
        setPhoneControl(data.phoneControl);
      }
    } catch {
      setError('Unable to refresh phone control status.');
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  const handlePairWireless = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch('/api/remote-admin/phone-bridge/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hostPort: pairHostPort, pairCode }),
      });
      const data = await res.json();
      if (data?.androidBridge) {
        setStatus(data.androidBridge);
        onBridgeStatusChange?.(data.androidBridge);
      }
      if (!res.ok || !data?.ok) {
        setError(data?.message || 'Wireless pair failed.');
      } else {
        setFeedback(data.message || 'Phone paired via Wireless Debugging.');
      }
    } catch {
      setError('Network error pairing Android phone.');
    } finally {
      setBusy(false);
    }
  };

  const handleConnectWireless = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch('/api/remote-admin/phone-bridge/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hostPort: connectHostPort }),
      });
      const data = await res.json();
      if (data?.androidBridge) {
        setStatus(data.androidBridge);
        onBridgeStatusChange?.(data.androidBridge);
      }
      if (!res.ok || !data?.ok) {
        setError(data?.message || 'Wireless connect failed.');
      } else {
        setFeedback(data.message || 'Android Phone Self-Control bridge connected.');
        setSetupOpen(false);
      }
    } catch {
      setError('Network error connecting to Android phone.');
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/remote-admin/phone-bridge/disconnect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (data?.androidBridge) {
        setStatus(data.androidBridge);
        onBridgeStatusChange?.(data.androidBridge);
      }
      setFeedback(data?.message || 'Disconnected Android bridge.');
    } catch {
      setError('Unable to disconnect Android bridge.');
    } finally {
      setBusy(false);
    }
  };

  const ready = Boolean(phoneControl?.ready || status?.connected);
  const pairedNow = Boolean(paired || phoneControl?.paired);
  const nextMessage =
    phoneControl?.message ||
    (pairedNow
      ? 'The phone is paired. Open OmniDesk on the phone. If it asks, turn on Accessibility there.'
      : 'Install OmniDesk Phone and scan the pairing QR above.');

  return (
    <section
      data-testid="android-phone-panel"
      aria-label="Phone self-control"
      className={
        compact
          ? 'rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#111114] p-4 space-y-3'
          : 'rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/90 dark:bg-[#0D0D10] p-4 space-y-3'
      }
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-teal-500/15 border border-teal-500/30 text-teal-600 dark:text-teal-300 flex items-center justify-center shrink-0">
            <Smartphone className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
              Phone self-control
            </div>
            <div className="text-[11px] text-zinc-500 truncate">
              {ready
                ? phoneControl?.activeApp
                  ? `Ready · ${phoneControl.activeApp}`
                  : status?.connected
                    ? `${status.deviceModel || status.activeSerial} · ADB fallback ready`
                    : 'Ready through the OmniDesk phone bridge'
                : pairedNow
                  ? 'Phone is paired. One step remains on the phone.'
                  : 'Pair the phone app first. No developer options required.'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={busy}
            onClick={() => void refreshStatus()}
            aria-label="Refresh phone control status"
            title="Refresh phone control status"
            className="p-1.5 rounded-lg border border-zinc-200 dark:border-white/[0.1] text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
          </button>

          {status?.connected && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleDisconnect()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-500/10"
            >
              <Unplug className="w-3 h-3" />
              Disconnect ADB
            </button>
          )}
        </div>
      </div>

      <div
        data-testid="phone-control-next-step"
        className={`rounded-lg border px-3 py-2 text-[11px] leading-relaxed ${
          ready
            ? 'border-emerald-200 dark:border-emerald-500/25 bg-emerald-50/80 dark:bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
            : 'border-amber-200 dark:border-amber-500/25 bg-amber-50/80 dark:bg-amber-500/10 text-amber-900 dark:text-amber-100'
        }`}
      >
        {ready ? 'Phone control is ready. Ask Omni what is on the phone, or switch the target to Phone.' : nextMessage}
      </div>

      <div className="flex items-center justify-between gap-2 rounded-lg border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/70 dark:bg-white/[0.03] px-3 py-2 text-[11px]">
        <span className="text-zinc-600 dark:text-zinc-300">
          AI &amp; voice target:{' '}
          <strong
            className={
              activeTarget === 'phone'
                ? 'text-teal-600 dark:text-teal-300'
                : 'text-zinc-900 dark:text-white'
            }
          >
            {activeTarget === 'phone' ? 'Phone Self-Control' : 'Windows PC'}
          </strong>
        </span>
        <button
          type="button"
          data-testid="panel-swap-target-btn"
          onClick={() => onSwapTarget(activeTarget === 'pc' ? 'phone' : 'pc')}
          className="inline-flex items-center gap-1 font-medium text-teal-600 dark:text-teal-400 hover:underline"
        >
          <ArrowLeftRight className="w-3 h-3" />
          Switch to {activeTarget === 'pc' ? 'Phone' : 'PC'}
        </button>
      </div>

      {error && (
        <div className="rounded-lg bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/25 px-3 py-2 text-[11px] text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {feedback && (
        <div className="rounded-lg bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/25 px-3 py-2 text-[11px] text-emerald-700 dark:text-emerald-300">
          {feedback}
        </div>
      )}

      <div className="rounded-lg border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/50 dark:bg-white/[0.02] overflow-hidden">
        <button
          type="button"
          aria-expanded={setupOpen}
          onClick={() => setSetupOpen((o) => !o)}
          className="w-full px-3 py-2 flex items-center justify-between text-xs font-medium text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100/70 dark:hover:bg-white/[0.04]"
        >
          <span className="inline-flex items-center gap-1.5">
            <Wifi className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
            Fallback: Android Wireless Debugging
          </span>
          {setupOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>

        {setupOpen && (
          <div className="px-3 pb-3 pt-2 space-y-3 border-t border-zinc-200/60 dark:border-white/[0.06]">
            <p className="text-[11px] text-zinc-500 leading-relaxed">
              Optional ADB path. On the phone, open Settings → Developer options → Wireless debugging only if you choose this fallback. OmniDesk phone control does not require it.
            </p>
            {status?.lastError && !status.adbAvailable && (
              <p className="text-[11px] text-amber-700 dark:text-amber-300">{status.lastError}</p>
            )}

            <form onSubmit={handlePairWireless} className="space-y-1.5">
              <div className="text-[11px] font-medium text-zinc-600 dark:text-zinc-300">
                1. Pair new phone (one-time)
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="text"
                  aria-label="Android wireless pairing IP and port"
                  value={pairHostPort}
                  onChange={(e) => setPairHostPort(e.target.value)}
                  placeholder="192.168.1.42:37123"
                  className="px-2.5 py-1.5 text-xs font-mono rounded-md border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-white/[0.04]"
                />
                <input
                  type="text"
                  aria-label="Android wireless 6-digit pairing code"
                  value={pairCode}
                  onChange={(e) => setPairCode(e.target.value)}
                  placeholder="6-digit code"
                  maxLength={6}
                  className="px-2.5 py-1.5 text-xs font-mono rounded-md border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-white/[0.04]"
                />
              </div>
              <button
                type="submit"
                disabled={busy || !pairHostPort.trim() || !pairCode.trim()}
                className="w-full py-1.5 rounded-md text-xs font-medium border border-zinc-300 dark:border-white/[0.12] hover:bg-zinc-100 dark:hover:bg-white/[0.08] disabled:opacity-40"
              >
                Pair Android Wirelessly
              </button>
            </form>

            <form onSubmit={handleConnectWireless} className="space-y-1.5">
              <div className="text-[11px] font-medium text-zinc-600 dark:text-zinc-300">
                2. Connect paired phone
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  aria-label="Android wireless connect IP and port"
                  value={connectHostPort}
                  onChange={(e) => setConnectHostPort(e.target.value)}
                  placeholder="192.168.1.42:41234"
                  className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono rounded-md border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-white/[0.04]"
                />
                <button
                  type="submit"
                  disabled={busy || !connectHostPort.trim()}
                  className="px-3 py-1.5 rounded-md text-xs font-semibold bg-teal-600 hover:bg-teal-500 text-white disabled:opacity-40 shrink-0"
                >
                  Connect
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </section>
  );
};

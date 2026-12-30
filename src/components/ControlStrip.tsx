import { useEffect, useRef } from 'react';
import type {
  ArbiterState,
  ControlTarget,
  ControlTargetState,
  LiveVoiceQuotaSnapshot,
  SafetyPolicy,
} from '../../shared/types.ts';
import { controlLabel } from '../../shared/control-status.ts';

export interface LiveControls {
  voice: boolean;
  voicePending: boolean;
  voiceMode?: 'live' | 'local_asr';
  screenPending: boolean;
  screen: boolean;
  outputMuted?: boolean;
  liveOnly?: boolean;
  watchMode?: boolean;
  noVision: boolean;
  tools: boolean;
  toggleVoice: () => void;
  toggleScreen: () => void;
  toggleOutputMute?: () => void;
  toggleLiveOnly?: () => void;
  toggleWatchMode?: () => void;
  setup: string | null;
  openSettings: () => void;
  dismiss: () => void;
}

/**
 * Minimal contextual status strip + desktop BroadcastChannel sync.
 * Stays completely invisible (0px height) during normal idle chat so the PC
 * console stays pure modern AI chat, and only appears as a thin 1-line notice
 * when Live Voice/Screen, an active task, hard stop, or setup notice needs attention.
 */
export function ControlStrip({
  arbiter,
  live,
}: {
  arbiter: ArbiterState;
  live: LiveControls;
  compact?: boolean;
  controlTarget?: ControlTargetState;
  liveQuota?: LiveVoiceQuotaSnapshot | null;
  onOpenVoiceSettings?: () => void;
  onSwapControlTarget?: (target: ControlTarget) => void;
  onChangeSafetyPolicy?: (policy: SafetyPolicy) => void;
}) {
  const policy = {
    full: 'Full',
    confirm_risky: 'Confirm risky',
    guide: 'Guide only',
    dry_run: 'Dry run',
    read_only: 'Read only',
  }[arbiter.safetyPolicy];
  const busy = arbiter.activeController !== 'idle';
  const blocked = arbiter.hardStopped || arbiter.activeController === 'mcp_host';
  const observing = live.screen && (!live.voice || !live.tools || blocked);

  const liveRef = useRef(live);
  liveRef.current = live;
  const channel = useRef<BroadcastChannel | null>(null);
  const snapshot = JSON.stringify({
    voice: live.voice,
    voicePending: live.voicePending,
    screenPending: live.screenPending,
    screen: live.screen,
    outputMuted: Boolean(live.outputMuted),
    observing,
    policy,
    policyValue: arbiter.safetyPolicy,
    owner: controlLabel(arbiter),
    blockVoice: blocked,
    blockScreen: live.noVision || arbiter.hardStopped,
    setup: live.setup,
  });
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('desktopConsole') !== '1') return;
    const bus = new BroadcastChannel('omni-desktop-controls');
    channel.current = bus;
    bus.onmessage = ({ data }) => {
      if (data === 'sync') bus.postMessage(JSON.parse(snapshotRef.current));
      if (data === 'voice') liveRef.current.toggleVoice();
      if (data === 'screen') liveRef.current.toggleScreen();
      if (data === 'output_mute') liveRef.current.toggleOutputMute?.();
    };
    return () => {
      bus.close();
      channel.current = null;
    };
  }, []);

  useEffect(() => {
    channel.current?.postMessage(JSON.parse(snapshot));
  }, [snapshot]);

  const showContextualNotice = Boolean(
    live.setup || arbiter.hardStopped || arbiter.hostPausedByUser || live.voice || live.screen || busy,
  );

  if (!showContextualNotice) return null;

  return (
    <div
      role="status"
      className="flex shrink-0 items-center justify-between gap-3 border-b border-zinc-200/60 dark:border-white/[0.06] bg-zinc-50/70 dark:bg-white/[0.02] px-4 sm:px-6 py-1 text-xs text-zinc-600 dark:text-zinc-300"
    >
      <div className="flex items-center gap-2 min-w-0">
        <span
          className={
            'size-1.5 rounded-full shrink-0 ' +
            (arbiter.hardStopped
              ? 'bg-red-500'
              : arbiter.pendingConfirmation || arbiter.pauseForUser || arbiter.hostPausedByUser
                ? 'bg-amber-500'
                : busy
                  ? 'bg-sky-500 animate-pulse'
                  : 'bg-emerald-500 animate-pulse')
          }
        />
        <span className="truncate font-medium text-zinc-700 dark:text-zinc-200">
          {arbiter.hardStopped
            ? 'Automation stopped'
            : arbiter.hostPausedByUser
              ? 'AI paused'
              : live.voice && live.screen
                ? 'Live Voice & Screen active'
                : live.voice
                  ? 'Live Voice active'
                  : live.screen
                    ? 'Screen sharing active'
                    : arbiter.activeTaskGoal?.split('(')[0]?.replaceAll('_', ' ') ||
                      controlLabel(arbiter)}
        </span>
        {observing && (
          <span className="text-[11px] text-emerald-700 dark:text-emerald-400">· View only</span>
        )}
      </div>

      {live.setup && (
        <div role="alert" className="flex items-center gap-2 shrink-0">
          <span>{live.setup} needs a Google AI key.</span>
          <button type="button" className="font-medium underline" onClick={live.openSettings}>
            Settings
          </button>
          <button
            type="button"
            aria-label="Dismiss setup notice"
            className="text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
            onClick={live.dismiss}
          >
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
}

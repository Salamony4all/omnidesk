import { useEffect, useRef } from 'react';
import { AudioLines, Eye, Monitor, ShieldCheck, Smartphone, Volume2, VolumeX, Zap } from 'lucide-react';
import type { ArbiterState, ControlTarget, ControlTargetState, SafetyPolicy } from '../../shared/types.ts';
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

export function ControlStrip({
  arbiter,
  live,
  compact = false,
  controlTarget,
  onSwapControlTarget,
  onChangeSafetyPolicy,
}: {
  arbiter: ArbiterState;
  live: LiveControls;
  compact?: boolean;
  controlTarget?: ControlTargetState;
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
  const isLocalAsr = live.voiceMode === 'local_asr';
  // The desktop pill is a separate renderer. Keep media ownership in the main console.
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
  return (
    <div
      className={
        'flex shrink-0 items-center flex-wrap gap-x-2.5 gap-y-1 text-xs text-zinc-600 dark:text-zinc-300 ' +
        (compact
          ? 'w-full justify-center text-[11px] text-zinc-500 dark:text-zinc-400'
          : 'border-b border-zinc-200/70 bg-zinc-50/80 px-4 py-1 dark:bg-zinc-900/70 dark:border-white/[0.08] sm:px-6')
      }
    >
      <div role="status" className="flex min-w-0 items-center gap-1.5">
        <span
          className={
            'size-1.5 rounded-full shrink-0 ' +
            (arbiter.hardStopped
              ? 'bg-red-500'
              : arbiter.pendingConfirmation || arbiter.pauseForUser
                ? 'bg-amber-500'
                : busy
                  ? 'bg-sky-500'
                  : 'bg-emerald-500/80')
          }
        />
        <span className="truncate max-w-44 font-medium text-zinc-700 dark:text-zinc-200">
          {controlLabel(arbiter)}
          {!busy && !arbiter.hardStopped && !arbiter.hostPausedByUser ? ' in control' : ''}
        </span>
      </div>
      <span className="text-zinc-300 dark:text-zinc-700" aria-hidden="true">
        ·
      </span>
      <span className="inline-flex items-center gap-1" title="Automation safety policy">
        <ShieldCheck size={12} className="text-zinc-400 dark:text-zinc-500 shrink-0" />
        {onChangeSafetyPolicy ? (
          <select
            aria-label="Automation safety policy"
            data-testid="control-strip-policy-select"
            value={arbiter.safetyPolicy}
            onChange={(e) => onChangeSafetyPolicy(e.target.value as SafetyPolicy)}
            className="cursor-pointer rounded-md bg-transparent px-1 py-0.5 font-medium text-zinc-700 hover:bg-zinc-200/60 dark:text-zinc-200 dark:hover:bg-white/[0.08] transition-colors focus:outline-none focus:ring-1 focus:ring-zinc-300 dark:focus:ring-white/20"
          >
            <option value="full" className="bg-white text-zinc-900 dark:bg-[#111114] dark:text-zinc-100">
              Full access
            </option>
            <option value="confirm_risky" className="bg-white text-zinc-900 dark:bg-[#111114] dark:text-zinc-100">
              Confirm risky
            </option>
            <option value="guide" className="bg-white text-zinc-900 dark:bg-[#111114] dark:text-zinc-100">
              Guide only
            </option>
            <option value="dry_run" className="bg-white text-zinc-900 dark:bg-[#111114] dark:text-zinc-100">
              Dry run
            </option>
            <option value="read_only" className="bg-white text-zinc-900 dark:bg-[#111114] dark:text-zinc-100">
              Read only
            </option>
          </select>
        ) : (
          policy
        )}
      </span>
      {!compact && (
        <span className="flex-1 truncate text-zinc-400 dark:text-zinc-500">
          {arbiter.activeController === 'text_chat'
            ? 'Working on your request'
            : arbiter.activeTaskGoal?.split('(')[0]?.replaceAll('_', ' ')}
        </span>
      )}
      {live.setup ? (
        <div role="alert" className="flex items-center gap-2 flex-wrap">
          <span>{live.setup} needs a Google AI key.</span>
          <button className="font-medium underline" onClick={live.openSettings}>
            Open Settings
          </button>
          <button aria-label="Dismiss setup notice" onClick={live.dismiss}>
            Dismiss
          </button>
        </div>
      ) : null}
      {observing && (
        <span className="text-emerald-700 dark:text-emerald-400 font-medium">View only</span>
      )}
      {onSwapControlTarget && !compact && (
        <div
          role="group"
          aria-label="Active control target"
          data-testid="control-target-switcher"
          className="inline-flex items-center rounded-full border border-zinc-200/80 dark:border-white/[0.1] bg-white/80 dark:bg-white/[0.04] p-0.5 text-[11px]"
        >
          <button
            type="button"
            data-testid="target-pc-btn"
            aria-pressed={(controlTarget?.activeTarget ?? 'pc') === 'pc'}
            onClick={() => onSwapControlTarget('pc')}
            title="Control Windows PC"
            className={
              'inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium transition-colors ' +
              ((controlTarget?.activeTarget ?? 'pc') === 'pc'
                ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white')
            }
          >
            <Monitor size={11} />
            <span>PC</span>
          </button>
          <button
            type="button"
            data-testid="target-phone-btn"
            aria-pressed={controlTarget?.activeTarget === 'phone'}
            onClick={() => onSwapControlTarget('phone')}
            title={
              controlTarget?.androidConnected
                ? `AI & voice target: Phone self-control (${controlTarget.androidDeviceModel || 'Connected'})`
                : 'Switch AI & voice target to Phone self-control'
            }
            className={
              'inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium transition-colors ' +
              (controlTarget?.activeTarget === 'phone'
                ? 'bg-teal-600 text-white'
                : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white')
            }
          >
            <Smartphone size={11} />
            <span>Phone</span>
          </button>
        </div>
      )}
      <div className="inline-flex items-center gap-1">
        {[
          {
            name: 'Screen',
            Icon: Monitor,
            active: live.screen,
            pending: live.screenPending,
            toggle: live.toggleScreen,
            disabled: live.noVision || arbiter.hardStopped,
            reason: live.noVision ? 'Vision disabled' : 'Hard stop active',
            title: (live.screen ? 'Stop ' : 'Start ') + 'Live Screen',
          },
          {
            name: isLocalAsr ? 'Local Voice' : 'Voice',
            Icon: AudioLines,
            active: live.voice,
            pending: live.voicePending,
            toggle: live.toggleVoice,
            disabled: blocked,
            reason: arbiter.hardStopped ? 'Hard stop active' : 'MCP host has control',
            title: isLocalAsr
              ? live.voice
                ? 'Stop listening and run command (Local ASR)'
                : 'Speak a command using Local ASR (works with any provider)'
              : (live.voice ? 'Stop ' : 'Start ') + 'Live Voice',
          },
        ].map(({ name, Icon, active, pending, toggle, disabled, reason, title }) => (
          <button
            key={name}
            type="button"
            aria-pressed={active}
            disabled={!active && disabled}
            title={!active && disabled ? reason : title}
            onClick={toggle}
            className={
              'inline-flex items-center gap-1 rounded-full px-2 py-1 font-medium transition-colors disabled:opacity-45 ' +
              (active
                ? 'bg-emerald-100/90 text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-300'
                : 'hover:bg-zinc-200/70 dark:hover:bg-white/[0.08]')
            }
          >
            <Icon size={13} />
            <span>
              {name} {pending ? '…' : active ? 'on' : 'off'}
            </span>
          </button>
        ))}
        {live.screen && live.toggleWatchMode && !isLocalAsr && (
          <button
            type="button"
            data-testid="control-strip-watch-toggle"
            aria-pressed={Boolean(live.watchMode)}
            title={
              live.watchMode
                ? 'Proactive Watch ON — Omni speaks up when something important changes on screen'
                : 'Enable Proactive Watch (let Omni alert you when changes or errors appear on screen)'
            }
            onClick={live.toggleWatchMode}
            className={
              'inline-flex items-center gap-1 rounded-full px-2 py-1 font-medium transition-colors ' +
              (live.watchMode
                ? 'bg-violet-100/90 text-violet-800 dark:bg-violet-950/70 dark:text-violet-300'
                : 'hover:bg-zinc-200/70 dark:hover:bg-white/[0.08]')
            }
          >
            <Eye size={12} />
            <span>Watch</span>
          </button>
        )}
        {live.toggleLiveOnly && !isLocalAsr && (
          <button
            type="button"
            data-testid="control-strip-live-only-toggle"
            aria-pressed={Boolean(live.liveOnly)}
            title={
              live.liveOnly
                ? 'Gemini Live Only ON — direct fast execution without delegating to the picked model (click for Hybrid)'
                : 'Enable Gemini Live Only mode (skip background model delegation for fastest actions)'
            }
            onClick={live.toggleLiveOnly}
            className={
              'inline-flex items-center gap-1 rounded-full px-2 py-1 font-medium transition-colors ' +
              (live.liveOnly
                ? 'bg-sky-100/90 text-sky-800 dark:bg-sky-950/70 dark:text-sky-300'
                : 'hover:bg-zinc-200/70 dark:hover:bg-white/[0.08]')
            }
          >
            <Zap size={12} />
            <span>{live.liveOnly ? 'Live only' : 'Hybrid'}</span>
          </button>
        )}
        {live.toggleOutputMute && !isLocalAsr && (
          <button
            type="button"
            data-testid="ai-voice-mute-toggle"
            aria-pressed={Boolean(live.outputMuted)}
            aria-label={live.outputMuted ? 'Unmute AI voice output' : 'Mute AI voice output'}
            title={
              live.outputMuted
                ? 'AI voice muted — listening and control stay active (click to unmute)'
                : 'Mute AI voice output while keeping listening and control active'
            }
            onClick={live.toggleOutputMute}
            className={
              'inline-flex items-center gap-1 rounded-full px-2 py-1 font-medium transition-colors ' +
              (live.outputMuted
                ? 'bg-amber-100/90 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                : 'hover:bg-zinc-200/70 dark:hover:bg-white/[0.08]')
            }
          >
            {live.outputMuted ? <VolumeX size={13} /> : <Volume2 size={13} />}
            <span>{live.outputMuted ? 'AI muted' : 'AI voice'}</span>
          </button>
        )}
      </div>
    </div>
  );
}

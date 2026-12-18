import { useEffect, useRef } from 'react';
import { AudioLines, Monitor, ShieldCheck } from 'lucide-react';
import type { ArbiterState, SafetyPolicy } from '../../shared/types.ts';
import { controlLabel } from '../../shared/control-status.ts';

export interface LiveControls {
  voice: boolean;
  voicePending: boolean;
  screenPending: boolean;
  screen: boolean;
  noVision: boolean;
  tools: boolean;
  toggleVoice: () => void;
  toggleScreen: () => void;
  setup: string | null;
  openSettings: () => void;
  dismiss: () => void;
}

export function ControlStrip({
  arbiter,
  live,
  compact = false,
  onChangeSafetyPolicy,
}: {
  arbiter: ArbiterState;
  live: LiveControls;
  compact?: boolean;
  onChangeSafetyPolicy?: (policy: SafetyPolicy) => void;
}) {
  const policy = { full: 'Full', confirm_risky: 'Confirm risky', read_only: 'Read only' }[
    arbiter.safetyPolicy
  ];
  const busy = arbiter.activeController !== 'idle';
  const blocked = arbiter.hardStopped || arbiter.activeController === 'mcp_host';
  const observing = live.screen && (!live.voice || !live.tools || blocked);
  // The desktop pill is a separate renderer. Keep media ownership in the main console.
  const liveRef = useRef(live);
  liveRef.current = live;
  const channel = useRef<BroadcastChannel | null>(null);
  const snapshot = JSON.stringify({
    voice: live.voice,
    voicePending: live.voicePending,
    screenPending: live.screenPending,
    screen: live.screen,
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
        'flex shrink-0 items-center flex-wrap gap-x-3 gap-y-1 text-xs text-zinc-600 dark:text-zinc-300 ' +
        (compact
          ? 'w-full justify-center'
          : 'border-b border-zinc-200/70 bg-zinc-50 px-4 py-1 dark:bg-zinc-900 dark:border-white/10 sm:px-6')
      }
    >
      <div role="status" className="flex min-w-0 items-center gap-2">
        <span
          className={
            'size-2 rounded-full shrink-0 ' +
            (arbiter.hardStopped
              ? 'bg-red-500'
              : arbiter.pendingConfirmation || arbiter.pauseForUser
                ? 'bg-amber-500'
                : busy
                  ? 'bg-sky-500'
                  : 'bg-zinc-400')
          }
        />
        <span className="truncate max-w-44 font-medium">
          {controlLabel(arbiter)}
          {!busy && !arbiter.hardStopped && !arbiter.hostPausedByUser ? ' in control' : ''}
        </span>
      </div>
      <span className="inline-flex items-center gap-1" title="Automation safety policy">
        <ShieldCheck size={13} />
        {onChangeSafetyPolicy ? (
          <select
            aria-label="Automation safety policy"
            value={arbiter.safetyPolicy}
            onChange={(e) => onChangeSafetyPolicy(e.target.value as SafetyPolicy)}
            className="cursor-pointer bg-transparent font-medium focus:outline-none"
          >
            <option value="full">Full access (no confirmations)</option>
            <option value="confirm_risky">Confirm risky</option>
            <option value="read_only">Read only</option>
          </select>
        ) : (
          policy
        )}
      </span>
      {!compact && (
        <span className="flex-1 truncate text-zinc-500">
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
      {observing && <span className="text-emerald-700 dark:text-emerald-400">View only</span>}
      {[
        {
          name: 'Screen',
          Icon: Monitor,
          active: live.screen,
          pending: live.screenPending,
          toggle: live.toggleScreen,
          disabled: live.noVision || arbiter.hardStopped,
          reason: live.noVision ? 'Vision disabled' : 'Hard stop active',
        },
        {
          name: 'Voice',
          Icon: AudioLines,
          active: live.voice,
          pending: live.voicePending,
          toggle: live.toggleVoice,
          disabled: blocked,
          reason: arbiter.hardStopped ? 'Hard stop active' : 'MCP host has control',
        },
      ].map(({ name, Icon, active, pending, toggle, disabled, reason }) => (
        <button
          key={name}
          type="button"
          aria-pressed={active}
          disabled={!active && disabled}
          title={!active && disabled ? reason : (active ? 'Stop ' : 'Start ') + 'Live ' + name}
          onClick={toggle}
          className={
            'inline-flex items-center gap-1 rounded-full px-2 py-1.5 font-medium disabled:opacity-50 ' +
            (active
              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
              : 'hover:bg-zinc-200 dark:hover:bg-white/10')
          }
        >
          <Icon size={14} />
          {name} {pending ? 'starting…' : active ? 'on' : 'off'}
        </button>
      ))}
    </div>
  );
}

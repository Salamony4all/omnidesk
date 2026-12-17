import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Mic,
  MicOff,
  PanelRight,
  Plus,
  Radio,
  ShieldAlert,
} from 'lucide-react';
import type {
  ArbiterState,
  ChatStreamItem,
  HostOperatingMode,
  SafetyPolicy,
} from '../../shared/types.ts';
import { FloatingStatusPill } from './FloatingStatusPill.tsx';
import { PauseForUserCard } from './PauseForUserCard.tsx';

interface ConsoleViewProps {
  messages: ChatStreamItem[];
  arbiter: ArbiterState;
  sending: boolean;
  inspectorOpen: boolean;
  onToggleInspector: () => void;
  onSendMessage: (text: string) => Promise<void>;
  onResolveConfirmation: (id: string, approved: boolean) => Promise<void>;
  onRespondPauseUser: (id: string, payload: { choice?: string; reply?: string }) => Promise<void>;
  onTogglePauseHost: () => void;
  onAbortAll: () => void;
  onHardStop: () => void;
  onResumeHardStop: () => void;
  onToggleHostMode: (nextMode: HostOperatingMode) => void;
  onChangeSafetyPolicy: (policy: SafetyPolicy) => void;
  onOpenProviderSettings: () => void;
  pttActive: boolean;
  liveActive: boolean;
  liveStatus: string | null;
  idleRemainingSec: number;
  onTogglePtt: () => void;
  onToggleLiveVoice: () => void;
  composerValue: string;
  onComposerChange: (val: string) => void;
}

const SLASH_COMMANDS = [
  { cmd: '/compile', label: '/compile', desc: 'Compile stable UI elements' },
  { cmd: '/click Run Build Task', label: '/click', desc: 'Smart-click element by label' },
  { cmd: '/expect Deployed', label: '/expect', desc: 'Verify UI state expectation' },
  { cmd: '/pause', label: '/pause', desc: 'Pause for human handoff' },
  { cmd: '/inspect', label: '/inspect', desc: 'Capture desktop state' },
  { cmd: '/server', label: '/server', desc: 'Start background dev server' },
  { cmd: '/cdp http://127.0.0.1:5173', label: '/cdp', desc: 'Control Chrome via CDP' },
  { cmd: '/abort', label: '/abort', desc: 'Stop active automation' },
];

export function ConsoleView({
  messages,
  arbiter,
  sending,
  inspectorOpen,
  onToggleInspector,
  onSendMessage,
  onResolveConfirmation,
  onRespondPauseUser,
  onTogglePauseHost,
  onAbortAll,
  onHardStop,
  onResumeHardStop,
  onToggleHostMode,
  onChangeSafetyPolicy,
  onOpenProviderSettings,
  pttActive,
  liveActive,
  liveStatus,
  idleRemainingSec,
  onTogglePtt,
  onToggleLiveVoice,
  composerValue,
  onComposerChange,
}: ConsoleViewProps) {
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [slashMenuOpen, setSlashMenuOpen] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const slashMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, arbiter.pendingConfirmation?.id, arbiter.pauseForUser?.id]);

  useEffect(() => {
    if (!slashMenuOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (slashMenuRef.current && !slashMenuRef.current.contains(ev.target as Node)) {
        setSlashMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [slashMenuOpen]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = composerValue.trim();
    if (!trimmed || sending) return;
    setSlashMenuOpen(false);
    onComposerChange('');
    await onSendMessage(trimmed);
  };

  const toggleExpand = (id: string) => {
    setExpandedTools((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  // Show serene empty greeting when only the initial boot system message exists
  const isFreshWelcome = messages.length <= 1 && messages[0]?.role === 'system';

  const edgeGlowClass = arbiter.hardStopped
    ? 'ring-2 ring-inset ring-red-500/75'
    : arbiter.pauseForUser || arbiter.overlayState === 'waiting_for_user'
      ? 'ring-2 ring-inset ring-sky-500/75'
      : arbiter.overlayState === 'foreground'
        ? 'ring-2 ring-inset ring-amber-500/75'
        : arbiter.overlayState === 'background'
          ? 'ring-1 ring-inset ring-amber-500/50'
          : '';

  return (
    <section
      data-overlay-state={arbiter.hardStopped ? 'hard_stopped' : arbiter.overlayState}
      className={`flex-1 flex flex-col min-w-0 h-full bg-white dark:bg-[#09090B] transition-shadow duration-200 ${edgeGlowClass}`}
    >
      {/* Main Serene Canvas */}
      <div className="relative flex-1 min-h-0 flex flex-col">
        {isFreshWelcome ? (
          <div className="flex-1 flex flex-col items-center justify-center px-6 text-center">
            <div className="max-w-md space-y-4">
              <h1 className="font-display text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
                Ready when you are.
              </h1>
              <p className="text-sm text-zinc-500 dark:text-zinc-400">
                Type an instruction, run a slash command, or let a connected MCP host take control.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                {(
                  [
                    { label: 'Compile UI', cmd: '/compile' },
                    { label: 'Inspect Desktop', cmd: '/inspect' },
                    { label: 'Launch Server', cmd: '/server' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.cmd}
                    type="button"
                    onClick={() => onSendMessage(item.cmd)}
                    className="px-3.5 py-1.5 rounded-full border border-zinc-200 dark:border-white/[0.1] text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 hover:text-zinc-900 dark:hover:bg-white/[0.06] dark:hover:text-white transition-colors"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto px-5 sm:px-8 py-6 pb-16">
            <div className="max-w-2xl mx-auto divide-y divide-zinc-100 dark:divide-white/[0.06]">
              {messages.map((item) => {
                const isUser = item.role === 'user';
                const isMcpHost = item.role === 'mcp_host';
                const isVoice = item.role === 'voice_transcript';
                const expanded = Boolean(expandedTools[item.id]);
                const verification = item.toolCall?.verification;

                const speakerLabel = isUser
                  ? 'You'
                  : isMcpHost
                    ? item.hostName || 'MCP Host'
                    : isVoice
                      ? item.hostName || 'Voice'
                      : 'OmniDesk';

                return (
                  <article key={item.id} className="py-4 first:pt-1">
                    <div className="flex items-center justify-between gap-2 text-xs mb-1.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`font-medium truncate ${
                            isMcpHost
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : isUser
                                ? 'text-zinc-900 dark:text-zinc-100'
                                : isVoice
                                  ? 'text-sky-600 dark:text-sky-400'
                                  : 'text-zinc-500 dark:text-zinc-400'
                          }`}
                        >
                          {speakerLabel}
                        </span>
                        {verification && verification.status !== 'SKIPPED' && (
                          <>
                            <span className="text-zinc-300 dark:text-zinc-700" aria-hidden="true">
                              ·
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 font-mono text-[11px] font-medium ${
                                verification.status === 'VERIFIED'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-amber-600 dark:text-amber-400'
                              }`}
                            >
                              {verification.status === 'VERIFIED' ? (
                                <CheckCircle2 className="w-3 h-3" />
                              ) : (
                                <AlertTriangle className="w-3 h-3" />
                              )}
                              {verification.status}
                            </span>
                          </>
                        )}
                      </div>
                      <time className="font-mono text-[11px] text-zinc-400 dark:text-zinc-600 tabular-nums shrink-0">
                        {item.timestamp.slice(11, 19)}
                      </time>
                    </div>

                    <p
                      className={`text-sm leading-relaxed whitespace-pre-wrap break-words ${
                        isUser
                          ? 'text-zinc-900 dark:text-white bg-zinc-100 dark:bg-white/[0.06] rounded-2xl px-4 py-2 inline-block max-w-full'
                          : 'text-zinc-700 dark:text-zinc-200'
                      }`}
                    >
                      {item.text}
                    </p>

                    {verification && verification.status === 'DEVIATION' && (
                      <div className="mt-2.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                        <span className="font-medium">Observed ({verification.checkedVia}): </span>
                        {verification.observed.summary}
                      </div>
                    )}

                    {item.toolCall && (
                      <div className="mt-2">
                        <button
                          type="button"
                          onClick={() => toggleExpand(item.id)}
                          aria-expanded={expanded}
                          className="inline-flex items-center gap-1.5 text-xs text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 transition-colors py-1"
                        >
                          {expanded ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" />
                          )}
                          <span className="font-mono text-zinc-700 dark:text-zinc-300">
                            {item.toolCall.name}
                          </span>
                          <span className="text-zinc-300 dark:text-zinc-700">·</span>
                          <span
                            className={`font-mono text-[11px] tabular-nums ${
                              item.toolCall.status === 'deviation'
                                ? 'text-amber-600 dark:text-amber-400'
                                : item.toolCall.status === 'error' || item.toolCall.status === 'blocked'
                                  ? 'text-red-600 dark:text-red-400'
                                  : 'text-zinc-400 dark:text-zinc-500'
                            }`}
                          >
                            {item.toolCall.status}
                            {typeof item.toolCall.durationMs === 'number'
                              ? ` · ${item.toolCall.durationMs}ms`
                              : ''}
                          </span>
                        </button>

                        {expanded && (
                          <div className="mt-2 space-y-2 pl-4 border-l border-zinc-200 dark:border-white/[0.08]">
                            <div>
                              <div className="text-[11px] text-zinc-400 mb-1">Arguments</div>
                              <pre className="text-[11px] font-mono bg-zinc-50 dark:bg-white/[0.03] rounded-lg p-3 overflow-x-auto text-zinc-700 dark:text-zinc-300">
                                {JSON.stringify(item.toolCall.args, null, 2)}
                              </pre>
                            </div>
                            {item.toolCall.result !== undefined && (
                              <div>
                                <div className="text-[11px] text-zinc-400 mb-1">Result</div>
                                <pre className="text-[11px] font-mono bg-zinc-50 dark:bg-white/[0.03] rounded-lg p-3 overflow-x-auto text-zinc-700 dark:text-zinc-300">
                                  {JSON.stringify(item.toolCall.result, null, 2)}
                                </pre>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
              <div ref={endRef} />
            </div>
          </div>
        )}

        {/* Whisper-Quiet Collapsed Floating Capsule (bottom-right) */}
        <div className="pointer-events-none absolute bottom-3 right-5 z-20 flex justify-end">
          <div className="pointer-events-auto">
            <FloatingStatusPill
              arbiter={arbiter}
              onTogglePauseHost={onTogglePauseHost}
              onAbortAll={onAbortAll}
              onHardStop={onHardStop}
              onResumeHardStop={onResumeHardStop}
              onToggleHostMode={onToggleHostMode}
              onChangeSafetyPolicy={onChangeSafetyPolicy}
              onOpenProviderSettings={onOpenProviderSettings}
            />
          </div>
        </div>
      </div>

      {/* Interactive Roadblock Handoff Card */}
      {arbiter.pauseForUser && (
        <PauseForUserCard pauseState={arbiter.pauseForUser} onRespond={onRespondPauseUser} />
      )}

      {/* Interactive Confirmation Bar */}
      {arbiter.pendingConfirmation && (
        <div
          role="alertdialog"
          aria-label="Confirm risky desktop action"
          className="border-t border-amber-200 dark:border-amber-500/35 bg-amber-50/90 dark:bg-amber-950/25 px-5 py-3.5"
        >
          <div className="max-w-2xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5 min-w-0">
              <div className="flex items-center gap-2 text-xs font-medium text-amber-800 dark:text-amber-300">
                <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Confirm · {arbiter.pendingConfirmation.hostName || arbiter.pendingConfirmation.source}
                </span>
              </div>
              <p className="text-xs text-zinc-900 dark:text-zinc-100 font-mono truncate">
                {arbiter.pendingConfirmation.summary}
              </p>
              <p className="text-xs text-amber-700 dark:text-amber-200/75">
                {arbiter.pendingConfirmation.riskReason}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => onResolveConfirmation(arbiter.pendingConfirmation!.id, false)}
                className="px-3 py-1.5 text-xs font-medium rounded-lg text-zinc-600 hover:bg-black/5 dark:text-zinc-300 dark:hover:bg-white/[0.08] transition-colors"
              >
                Reject
              </button>
              <button
                type="button"
                onClick={() => onResolveConfirmation(arbiter.pendingConfirmation!.id, true)}
                className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-amber-500 text-white hover:bg-amber-600 transition-colors"
              >
                Approve
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Absolute-Simplicity Single Rounded Composer */}
      <div className="px-5 sm:px-8 pt-2 pb-5 bg-white dark:bg-[#09090B]">
        <div ref={slashMenuRef} className="relative max-w-2xl mx-auto">
          {slashMenuOpen && (
            <div
              data-testid="slash-command-menu"
              className="absolute bottom-full left-0 mb-2 w-72 rounded-2xl border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-[#111114] shadow-xl overflow-hidden py-1.5 z-30"
            >
              {SLASH_COMMANDS.map((item) => (
                <button
                  key={item.cmd}
                  type="button"
                  onClick={() => {
                    onComposerChange(item.cmd);
                    setSlashMenuOpen(false);
                    inputRef.current?.focus();
                  }}
                  className="w-full px-3.5 py-2 text-left flex items-center justify-between gap-3 hover:bg-zinc-50 dark:hover:bg-white/[0.05] transition-colors"
                >
                  <span className="font-mono text-xs text-zinc-900 dark:text-zinc-100">
                    {item.label}
                  </span>
                  <span className="text-[11px] text-zinc-400 dark:text-zinc-500 truncate">
                    {item.desc}
                  </span>
                </button>
              ))}
            </div>
          )}

          {liveStatus && liveActive && (
            <p className="text-[11px] text-sky-600 dark:text-sky-400 px-2 pb-1.5">{liveStatus}</p>
          )}

          <form
            onSubmit={handleSubmit}
            className="flex items-center gap-1.5 rounded-2xl bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200/90 dark:border-white/[0.09] focus-within:border-zinc-400 dark:focus-within:border-white/[0.22] px-2.5 py-2 shadow-xs transition-colors"
          >
            <button
              type="button"
              onClick={() => setSlashMenuOpen((v) => !v)}
              aria-label="Slash commands"
              aria-expanded={slashMenuOpen}
              title="Insert slash command"
              className={`w-8 h-8 rounded-full inline-flex items-center justify-center transition-colors shrink-0 ${
                slashMenuOpen
                  ? 'bg-zinc-200 text-zinc-900 dark:bg-white/[0.12] dark:text-white'
                  : 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/60 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-white/[0.06]'
              }`}
            >
              <Plus className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onToggleInspector}
              aria-label="Toggle Inspector"
              aria-expanded={inspectorOpen}
              title="Toggle Desktop & Server Inspector (Ctrl+I)"
              className={`w-8 h-8 rounded-full inline-flex items-center justify-center transition-colors shrink-0 ${
                inspectorOpen
                  ? 'bg-zinc-900 text-white dark:bg-white/[0.14] dark:text-white'
                  : 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/60 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-white/[0.06]'
              }`}
            >
              <PanelRight className="w-4 h-4" />
            </button>

            <label htmlFor="console-prompt-input" className="sr-only">
              Type a command or prompt
            </label>
            <input
              ref={inputRef}
              id="console-prompt-input"
              type="text"
              value={composerValue}
              onChange={(e) => {
                const v = e.target.value;
                onComposerChange(v);
                if (v === '/') setSlashMenuOpen(true);
                else if (slashMenuOpen && !v.startsWith('/')) setSlashMenuOpen(false);
              }}
              placeholder="Ask OmniDesk or type / for commands..."
              className="flex-1 min-w-0 bg-transparent px-1.5 py-1 text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none"
            />

            <button
              type="button"
              onClick={onTogglePtt}
              aria-label={pttActive ? 'Stop push-to-talk dictation' : 'Push-to-talk voice dictation'}
              aria-pressed={pttActive}
              title="Push-to-Talk dictation"
              className={`w-8 h-8 rounded-full inline-flex items-center justify-center transition-colors shrink-0 ${
                pttActive
                  ? 'bg-sky-500/15 text-sky-600 dark:text-sky-400'
                  : 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/60 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-white/[0.06]'
              }`}
            >
              {pttActive ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={onToggleLiveVoice}
              aria-label={liveActive ? 'Stop Live Voice session' : 'Start Live Voice session'}
              aria-pressed={liveActive}
              title={
                liveActive
                  ? `Live Voice ON (${idleRemainingSec}s)`
                  : 'Opt-in Live Voice session'
              }
              className={`h-8 px-2 rounded-full inline-flex items-center gap-1 text-xs font-medium transition-colors shrink-0 ${
                liveActive
                  ? 'bg-sky-500/15 text-sky-600 dark:text-sky-400'
                  : 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/60 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-white/[0.06]'
              }`}
            >
              <Radio className="w-4 h-4" />
              {liveActive && <span className="font-mono text-[11px]">{idleRemainingSec}s</span>}
            </button>

            <button
              type="submit"
              disabled={sending || !composerValue.trim()}
              aria-label={sending ? 'Running command' : 'Send'}
              className="w-8 h-8 rounded-full bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white disabled:opacity-25 disabled:cursor-not-allowed inline-flex items-center justify-center transition-colors shrink-0"
            >
              <ArrowUp className="w-4 h-4" />
            </button>
          </form>
        </div>
      </div>
    </section>
  );
}

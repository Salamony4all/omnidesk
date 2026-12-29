import { ControlStrip, type LiveControls } from './ControlStrip.tsx';
import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  ImagePlus,
  Loader2,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  Moon,
  MousePointer2,
  OctagonX,
  Pause,
  Pin,
  Play,
  RefreshCw,
  Search,
  Settings,
  Square,
  Sun,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AiCursorEvent,
  ArbiterState,
  ChatImageAttachment,
  ChatStreamItem,
  GoogleTierPreference,
  HostOperatingMode,
  LiveActionStep,
  ProviderId,
  SafetyPolicy,
} from '../../shared/types.ts';
import { formatDurationCompact } from '../../shared/action-stream.ts';
import {
  applyComposerNewline,
  detectTextDirection,
  isComposerNewlineKey,
  MAX_CHAT_ATTACHMENTS,
} from '../../shared/composer-utils.ts';
import {
  extractClipboardImageFiles,
  readImageFilesToAttachments,
} from '../utils/image-attachments.ts';
import { partitionGoogleModels } from '../../shared/google-models.ts';
import { useProviders } from '../context/ProviderContext.tsx';
import type { ThemeMode } from './TopBar.tsx';
import { PauseForUserCard } from './PauseForUserCard.tsx';

const PROVIDER_ORDER: ProviderId[] = [
  'google',
  'anthropic',
  'ollama',
  'openrouter',
  'nvidia',
  'openai',
];

const BADGE_TEXT_TONES: Record<ProviderId, string> = {
  google: 'text-sky-600 dark:text-sky-400',
  anthropic: 'text-amber-600 dark:text-amber-400',
  ollama: 'text-emerald-600 dark:text-emerald-400',
  openrouter: 'text-violet-600 dark:text-violet-400',
  nvidia: 'text-lime-700 dark:text-lime-400',
  openai: 'text-cyan-700 dark:text-cyan-400',
};

interface MinimizedCapsuleProps {
  live: LiveControls;
  arbiter: ArbiterState;
  messages: ChatStreamItem[];
  recentActions: LiveActionStep[];
  lastAiCursor?: AiCursorEvent | null;
  coSupportCursor?: boolean;
  sending: boolean;
  theme: ThemeMode;
  composerValue: string;
  onComposerChange: (val: string) => void;
  onSendMessage: (text: string, attachments?: ChatImageAttachment[]) => Promise<void>;
  onToggleTheme: () => void;
  onExpandConsole: () => void;
  onOpenSettings: () => void;
  onTogglePauseHost: () => void;
  onAbortAll: () => void;
  onHardStop: () => void;
  onResumeHardStop: () => void;
  onToggleHostMode: (nextMode: HostOperatingMode) => void;
  onChangeSafetyPolicy: (policy: SafetyPolicy) => void;
  onResolveConfirmation: (id: string, approved: boolean) => Promise<void>;
  onRespondPauseUser: (id: string, payload: { choice?: string; reply?: string }) => Promise<void>;
}

export function MinimizedCapsule({
  live,
  arbiter,
  messages,
  recentActions,
  lastAiCursor = null,
  coSupportCursor = true,
  sending,
  theme,
  composerValue,
  onComposerChange,
  onSendMessage,
  onToggleTheme,
  onExpandConsole,
  onOpenSettings,
  onTogglePauseHost,
  onAbortAll,
  onHardStop,
  onResumeHardStop,
  onToggleHostMode,
  onChangeSafetyPolicy,
  onResolveConfirmation,
  onRespondPauseUser,
}: MinimizedCapsuleProps) {
  const {
    state: providerState,
    busyKey,
    liveModel,
    selectProvider,
    selectModel,
    selectLiveModel,
    setGoogleTier,
    refreshActiveModels,
  } = useProviders();

  const [menuOpen, setMenuOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [hoverInRange, setHoverInRange] = useState(false);
  const [previewPinned, setPreviewPinned] = useState(false);
  const [actionsExpanded, setActionsExpanded] = useState(true);
  const [inputFocused, setInputFocused] = useState(false);
  const [attachments, setAttachments] = useState<ChatImageAttachment[]>([]);
  const [attachmentNotice, setAttachmentNotice] = useState<string | null>(null);
  const capsuleRef = useRef<HTMLDivElement | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const actionsScrollRef = useRef<HTMLDivElement | null>(null);
  const previewTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const hoverLeaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Exclude system status noise & raw tool logs so Chat Preview stays clean
  const visibleMessages = messages.filter(
    (m) =>
      m.role !== 'system' &&
      !m.toolCall &&
      (Boolean(m.text && m.text.trim()) || Boolean(m.attachments && m.attachments.length > 0)),
  );
  const streamedActions = recentActions.slice(-6);
  const hasRunningAction = streamedActions.some((a) => a.status === 'running');
  const isControlling =
    !arbiter.hardStopped &&
    (sending ||
      arbiter.activeController !== 'idle' ||
      hasRunningAction);
  const showActionStream = !menuOpen && isControlling && streamedActions.length > 0;
  const previewOpen =
    !menuOpen &&
    !showActionStream &&
    (previewPinned ||
      sending ||
      attachments.length > 0 ||
      ((hoverInRange || inputFocused) && visibleMessages.length > 0));

  useEffect(() => {
    if (!showActionStream || !actionsScrollRef.current) return;
    actionsScrollRef.current.scrollTop = actionsScrollRef.current.scrollHeight;
  }, [showActionStream, streamedActions.length]);

  useEffect(() => {
    if (!previewOpen || !chatScrollRef.current) return;
    chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
  }, [previewOpen, visibleMessages.length, sending]);

  useEffect(() => {
    return () => {
      if (hoverLeaveTimerRef.current) clearTimeout(hoverLeaveTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (capsuleRef.current && !capsuleRef.current.contains(ev.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [menuOpen]);

  const activeProvider = providerState.providers[providerState.activeProvider];
  const isGoogle = activeProvider.id === 'google';
  const googlePartition = isGoogle
    ? partitionGoogleModels(activeProvider.models, { includeSpecializedDefaults: true })
    : null;
  const matchesModelSearch = (m: { id: string; label: string; tags: string[] }) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      m.id.toLowerCase().includes(q) ||
      m.label.toLowerCase().includes(q) ||
      m.tags.some((t) => t.toLowerCase().includes(q))
    );
  };
  const filteredModels = (googlePartition ? googlePartition.agentModels : activeProvider.models).filter(
    matchesModelSearch,
  );
  const filteredLiveModels = (googlePartition ? googlePartition.liveModels : []).filter(
    matchesModelSearch,
  );

  const isHardStopped = arbiter.hardStopped;
  const isWaiting = Boolean(arbiter.pauseForUser) || arbiter.overlayState === 'waiting_for_user';
  const isPaused = isHardStopped || arbiter.hostPausedByUser;

  const statusDot = isHardStopped
    ? 'bg-red-500'
    : isWaiting
      ? 'bg-sky-500'
      : arbiter.activeController !== 'idle' || arbiter.hostPausedByUser
        ? 'bg-amber-500'
        : 'bg-emerald-500';

  const appendImageFiles = async (files: File[]) => {
    if (files.length === 0) return;
    const { added, warning } = await readImageFilesToAttachments(files, attachments.length);
    if (added.length > 0) {
      setAttachments((prev) => [...prev, ...added].slice(0, MAX_CHAT_ATTACHMENTS));
      setPreviewPinned(true);
    }
    if (warning) {
      setAttachmentNotice(warning);
    }
  };

  useEffect(() => {
    if (!attachmentNotice) return;
    const t = window.setTimeout(() => setAttachmentNotice(null), 4000);
    return () => window.clearTimeout(t);
  }, [attachmentNotice]);

  useEffect(() => {
    const el = previewTextareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [composerValue, previewOpen]);

  const submitCurrentPrompt = async () => {
    const trimmed = composerValue.trim();
    if ((!trimmed && attachments.length === 0) || sending) return;
    const outgoing = attachments.length > 0 ? [...attachments] : undefined;
    onComposerChange('');
    setAttachments([]);
    setAttachmentNotice(null);
    await onSendMessage(trimmed, outgoing);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitCurrentPrompt();
  };

  const composerDir = detectTextDirection(composerValue);

  const handlePreviewKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Enter') return;
    if (e.nativeEvent.isComposing) return;
    if (
      isComposerNewlineKey({
        key: e.key,
        altKey: e.altKey,
        shiftKey: e.shiftKey,
        isComposing: e.nativeEvent.isComposing,
      })
    ) {
      e.preventDefault();
      const el = e.currentTarget;
      const next = applyComposerNewline(
        composerValue,
        el.selectionStart ?? composerValue.length,
        el.selectionEnd ?? composerValue.length,
      );
      onComposerChange(next.value);
      requestAnimationFrame(() => {
        if (!previewTextareaRef.current) return;
        previewTextareaRef.current.setSelectionRange(next.selectionStart, next.selectionEnd);
      });
      return;
    }
    e.preventDefault();
    void submitCurrentPrompt();
  };

  const handleInlineInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (
      isComposerNewlineKey({
        key: e.key,
        altKey: e.altKey,
        shiftKey: e.shiftKey,
        isComposing: e.nativeEvent.isComposing,
      })
    ) {
      e.preventDefault();
      const el = e.currentTarget;
      const next = applyComposerNewline(
        composerValue,
        el.selectionStart ?? composerValue.length,
        el.selectionEnd ?? composerValue.length,
      );
      onComposerChange(next.value);
      setPreviewPinned(true);
      requestAnimationFrame(() => {
        if (!previewTextareaRef.current) return;
        previewTextareaRef.current.focus();
        previewTextareaRef.current.setSelectionRange(next.selectionStart, next.selectionEnd);
      });
    }
  };

  const handleQuickRefresh = async () => {
    await refreshActiveModels();
  };

  const handleCapsuleMouseEnter = () => {
    if (hoverLeaveTimerRef.current) {
      clearTimeout(hoverLeaveTimerRef.current);
      hoverLeaveTimerRef.current = null;
    }
    setHoverInRange(true);
  };

  const handleCapsuleMouseLeave = () => {
    if (hoverLeaveTimerRef.current) clearTimeout(hoverLeaveTimerRef.current);
    hoverLeaveTimerRef.current = setTimeout(() => {
      setHoverInRange(false);
    }, 280);
  };

  const isCapsuleInAction =
    !isHardStopped &&
    (sending ||
      arbiter.overlayState !== 'idle' ||
      arbiter.activeController !== 'idle' ||
      recentActions.some((a) => a.status === 'running'));

  const capsuleEdgeGlowClass = isHardStopped
    ? 'omnidesk-action-glow-stopped'
    : isCapsuleInAction
      ? 'omnidesk-action-glow-active'
      : 'opacity-0';

  return (
    <div
      data-testid="minimized-capsule-shell"
      data-in-action={isCapsuleInAction ? 'true' : 'false'}
      className="relative h-screen w-screen bg-zinc-50 dark:bg-[#09090B] text-zinc-900 dark:text-zinc-100 flex flex-col items-center justify-center p-4 select-none"
    >
      {/* Very subtle ambient edge glow when OmniDesk is actively controlling */}
      <div
        aria-hidden="true"
        data-testid="capsule-action-glow"
        className={`omnidesk-action-glow absolute inset-0 z-0 ${capsuleEdgeGlowClass}`}
      />
      <div
        ref={capsuleRef}
        onMouseEnter={handleCapsuleMouseEnter}
        onMouseLeave={handleCapsuleMouseLeave}
        className="relative z-10 w-full max-w-[600px] flex flex-col items-center gap-2.5 p-3 -m-3 animate-capsule-enter"
      >
        <input
          ref={fileInputRef}
          data-testid="capsule-screenshot-input"
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          multiple
          className="hidden"
          onChange={async (e) => {
            const selected = Array.from(e.target.files ?? []);
            e.target.value = '';
            await appendImageFiles(selected);
          }}
        />

        {/* Main Floating Capsule Bar */}
        <div
          onDoubleClick={(e) => {
            if ((e.target as HTMLElement).closest('button, input, textarea')) return;
            onHardStop();
          }}
          title="OmniDesk Capsule — hover for interactive chat preview · double-click edge for Hard Stop"
          className={`w-full flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white dark:bg-[#111114] border transition-all duration-300 ${
            isHardStopped
              ? 'border-red-400/50 dark:border-red-500/40 shadow-[0_8px_28px_rgba(239,68,68,0.12)]'
              : isCapsuleInAction
                ? 'border-sky-400/40 dark:border-sky-400/35 omnidesk-capsule-glow-active'
                : 'border-zinc-200 dark:border-white/[0.1] shadow-[0_8px_30px_rgba(0,0,0,0.08)] dark:shadow-[0_12px_40px_rgba(0,0,0,0.55)]'
          }`}
        >
          {/* Status Dot + Quick Switcher Trigger */}
          <button
            type="button"
            data-testid="capsule-model-trigger"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 pl-1.5 pr-2 py-1 rounded-full hover:bg-zinc-100 dark:hover:bg-white/[0.06] text-xs transition-colors shrink-0 max-w-[165px]"
          >
            <span className={`w-2 h-2 rounded-full shrink-0 ${statusDot}`} aria-hidden="true" />
            <span className={`font-mono text-[11px] font-semibold shrink-0 ${BADGE_TEXT_TONES[activeProvider.id]}`}>
              {activeProvider.badge}
            </span>
            <span className="font-mono text-[11px] text-zinc-700 dark:text-zinc-200 truncate">
              {isGoogle && live.liveOnly
                ? liveModel || activeProvider.selectedModel || 'gemini-4-live'
                : activeProvider.selectedModel || 'Model'}
            </span>
            <ChevronDown className="w-3 h-3 text-zinc-400 shrink-0" />
          </button>

          <span className="h-4 w-px bg-zinc-200 dark:bg-white/[0.08] shrink-0" aria-hidden="true" />

          {/* Inline Prompt Input */}
          <form onSubmit={handleSubmit} className="flex-1 flex items-center gap-1 min-w-0">
            <label htmlFor="capsule-prompt-input" className="sr-only">
              Ask OmniDesk anything
            </label>
            {composerValue.includes('\n') ? (
              <button
                type="button"
                onClick={() => {
                  setPreviewPinned(true);
                  requestAnimationFrame(() => previewTextareaRef.current?.focus());
                }}
                className="flex-1 min-w-0 text-left px-2 py-1.5 text-xs text-zinc-500 dark:text-zinc-400 truncate hover:text-zinc-800 dark:hover:text-zinc-200 transition-colors"
              >
                {composerValue.split('\n').filter((l) => l.trim()).length} lines · editing in Chat Preview
              </button>
            ) : (
              <input
                id="capsule-prompt-input"
                type="text"
                dir={composerDir}
                value={composerValue}
                onFocus={() => setInputFocused(true)}
                onBlur={() => setInputFocused(false)}
                onChange={(e) => onComposerChange(e.target.value)}
                onKeyDown={handleInlineInputKeyDown}
                onPaste={async (e) => {
                  const imgs = extractClipboardImageFiles(e.clipboardData);
                  if (imgs.length > 0) {
                    e.preventDefault();
                    await appendImageFiles(imgs);
                  }
                }}
                placeholder="Ask OmniDesk anything..."
                className="flex-1 min-w-0 bg-transparent px-2 py-1.5 text-xs sm:text-sm text-start [unicode-bidi:plaintext] text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none"
              />
            )}
            {sending ? (
              <button
                type="button"
                onClick={onAbortAll}
                aria-label="Stop generating"
                title="Stop generating"
                className="w-7 h-7 rounded-full bg-red-600 text-white hover:bg-red-700 inline-flex items-center justify-center shrink-0 transition-colors"
              >
                <Square className="w-3 h-3 fill-current" />
              </button>
            ) : (
              (composerValue.trim() || attachments.length > 0) && (
                <button
                  type="submit"
                  aria-label="Send command"
                  className="w-7 h-7 rounded-full bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white inline-flex items-center justify-center shrink-0 transition-colors"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
              )
            )}
          </form>

          {/* Compact Capsule Controls */}
          <button
            type="button"
            data-testid="capsule-chat-preview-toggle"
            onClick={() => {
              setMenuOpen(false);
              setPreviewPinned((p) => !p);
            }}
            aria-label={previewPinned ? 'Unpin chat preview' : 'Toggle chat preview'}
            title={previewPinned ? 'Unpin chat preview' : 'Pin chat preview'}
            className={`p-1.5 rounded-full transition-colors shrink-0 ${
              previewPinned || previewOpen
                ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                : 'text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 dark:hover:text-zinc-100 dark:hover:bg-white/[0.06]'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={live.toggleVoice}
            disabled={!live.voice && (arbiter.hardStopped || arbiter.activeController === 'mcp_host')}
            aria-label={live.voice ? 'Stop Live Voice' : 'Start Live Voice'}
            aria-pressed={live.voice}
            title={
              live.voice
                ? 'Stop Live Voice session'
                : live.outputMuted
                  ? 'Start Live Voice (AI voice muted by default)'
                  : 'Start Live Voice session'
            }
            className={`p-1.5 rounded-full transition-colors shrink-0 disabled:opacity-35 ${
              live.voice
                ? 'bg-sky-500/15 text-sky-600 dark:text-sky-400'
                : 'text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 dark:hover:text-zinc-100 dark:hover:bg-white/[0.06]'
            }`}
          >
            {live.voice ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={isHardStopped ? onResumeHardStop : onTogglePauseHost}
            aria-label={isHardStopped ? 'Clear hard stop' : isPaused ? 'Resume MCP host' : 'Pause MCP host'}
            title={isHardStopped ? 'Clear hard stop' : isPaused ? 'Resume MCP host' : 'Pause MCP host'}
            className={`p-1.5 rounded-full transition-colors shrink-0 ${
              isPaused
                ? 'text-emerald-600 bg-emerald-50 dark:text-emerald-400 dark:bg-emerald-500/15'
                : 'text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 dark:hover:text-zinc-100 dark:hover:bg-white/[0.06]'
            }`}
          >
            {isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={onAbortAll}
            aria-label="Stop all automation"
            title="Stop (double-click capsule for Hard Stop)"
            className="p-1.5 rounded-full text-red-500 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/15 transition-colors shrink-0"
          >
            <OctagonX className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={onExpandConsole}
            data-testid="expand-console-btn"
            aria-label="Expand full console"
            title="Expand full console (Ctrl+M)"
            className="p-1.5 rounded-full text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-white/[0.06] transition-colors shrink-0"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Expanded Quick-Switcher Popover directly beneath capsule */}
        {menuOpen && (
          <div
            data-testid="capsule-switcher-popover"
            className="w-full max-w-[380px] self-start rounded-2xl border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-[#111114] shadow-xl overflow-hidden text-xs animate-panel-rise"
          >
            <div className="p-2 border-b border-zinc-100 dark:border-white/[0.07] grid grid-cols-6 gap-1">
              {PROVIDER_ORDER.map((id) => {
                const p = providerState.providers[id];
                const selected = id === activeProvider.id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => selectProvider(id)}
                    className={`relative py-1.5 rounded-lg font-mono text-[11px] font-semibold transition-colors ${
                      selected
                        ? 'bg-zinc-900 text-white dark:bg-white/[0.14] dark:text-white'
                        : 'text-zinc-500 hover:bg-zinc-100 dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    {p.badge}
                    {p.verified && (
                      <span className="w-1 h-1 rounded-full bg-emerald-500 absolute top-1 right-1" />
                    )}
                  </button>
                );
              })}
            </div>

            {activeProvider.id === 'google' && (
              <div className="px-3 py-2 border-b border-zinc-100 dark:border-white/[0.07] flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-0.5 bg-zinc-100 dark:bg-white/[0.05] p-0.5 rounded-lg">
                  {(
                    [
                      { id: 'free', label: 'Free' },
                      { id: 'billed', label: 'Billed' },
                      { id: 'auto', label: 'Auto' },
                    ] as Array<{ id: GoogleTierPreference; label: string }>
                  ).map((t) => {
                    const active = (activeProvider.googleTierPreference ?? 'auto') === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setGoogleTier(t.id)}
                        className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors ${
                          active
                            ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-100 dark:text-zinc-950'
                            : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                        }`}
                      >
                        {t.label}
                      </button>
                    );
                  })}
                </div>
                <span className="font-mono text-[10px] text-zinc-400">
                  {activeProvider.verified
                    ? `${activeProvider.lastLatencyMs ?? 0}ms`
                    : 'unverified'}
                </span>
              </div>
            )}

            <div className="px-2.5 py-2 border-b border-zinc-100 dark:border-white/[0.06]">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={`Filter ${activeProvider.name} models...`}
                  className="w-full bg-zinc-50 dark:bg-white/[0.04] rounded-lg pl-8 pr-2.5 py-1.5 text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none"
                />
              </div>
            </div>

            <div className="max-h-52 overflow-y-auto border-b border-zinc-100 dark:border-white/[0.07]">
              {filteredModels.length === 0 && filteredLiveModels.length === 0 ? (
                <div className="p-3 text-center space-y-1.5">
                  <p className="text-[11px] text-zinc-500">
                    {search.trim()
                      ? 'No matching models.'
                      : `No live models loaded for ${activeProvider.name}.`}
                  </p>
                  {!search.trim() && (
                    <button
                      type="button"
                      onClick={() => {
                        if (activeProvider.id === 'ollama') {
                          refreshActiveModels();
                        } else {
                          setMenuOpen(false);
                          onOpenSettings();
                        }
                      }}
                      className="px-2.5 py-1 text-[11px] font-medium rounded-md bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-white/[0.1] dark:text-zinc-100"
                    >
                      {activeProvider.id === 'ollama' ? 'Scan Local Models' : 'Configure API Key'}
                    </button>
                  )}
                </div>
              ) : (
                <>
                  {filteredModels.length > 0 && (
                    <div className="divide-y divide-zinc-100 dark:divide-white/[0.05]">
                      {filteredModels.map((model) => {
                        const selected = model.id === activeProvider.selectedModel;
                        const isCU = model.tags.includes('Computer Use');
                        return (
                          <button
                            key={model.id}
                            type="button"
                            onClick={() => selectModel(model.id, activeProvider.id)}
                            className={`w-full px-3 py-1.5 text-left flex items-center justify-between gap-2 transition-colors ${
                              selected
                                ? 'bg-zinc-100 text-zinc-950 dark:bg-white/[0.08] dark:text-white'
                                : 'text-zinc-700 hover:bg-zinc-50 dark:text-zinc-300 dark:hover:bg-white/[0.04]'
                            }`}
                          >
                            <div className="min-w-0 flex items-center gap-1.5">
                              <span className="w-3.5 shrink-0">{selected && <Check className="w-3.5 h-3.5" />}</span>
                              <span className="font-mono text-[11px] truncate">{model.id}</span>
                            </div>
                            {model.tags.length > 0 && (
                              <span
                                className={`text-[10px] font-mono shrink-0 ${
                                  isCU ? 'text-sky-600 dark:text-sky-400' : 'text-zinc-400'
                                }`}
                              >
                                {isCU
                                  ? [
                                      'Computer Use',
                                      ...model.tags.filter((t) => t !== 'Computer Use' && t !== 'Vision'),
                                    ]
                                      .slice(0, 2)
                                      .join(' · ')
                                  : model.tags.slice(0, 2).join(' · ')}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {isGoogle && filteredLiveModels.length > 0 && (
                    <div className="border-t border-zinc-200/80 dark:border-white/[0.08]">
                      <div className="px-3 py-1 bg-zinc-50/80 dark:bg-white/[0.02] text-[10px] font-medium uppercase tracking-wider text-zinc-400 dark:text-zinc-500 flex items-center justify-between">
                        <span>Live API · Voice &amp; Screen</span>
                        <span className="normal-case tracking-normal font-mono text-emerald-600 dark:text-emerald-400">
                          {liveModel}
                        </span>
                      </div>
                      <div className="divide-y divide-zinc-100 dark:divide-white/[0.05]">
                        {filteredLiveModels.map((model) => {
                          const isActiveLive = model.id === liveModel;
                          return (
                            <button
                              key={model.id}
                              type="button"
                              onClick={() => selectLiveModel(model.id)}
                              className={`w-full px-3 py-1.5 text-left flex items-center justify-between gap-2 transition-colors ${
                                isActiveLive
                                  ? 'bg-emerald-50/70 text-zinc-950 dark:bg-emerald-500/[0.08] dark:text-white'
                                  : 'text-zinc-700 hover:bg-zinc-50 dark:text-zinc-300 dark:hover:bg-white/[0.04]'
                              }`}
                            >
                              <div className="min-w-0 flex items-center gap-1.5">
                                <span className="w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400">
                                  {isActiveLive && <Check className="w-3.5 h-3.5" />}
                                </span>
                                <span className="font-mono text-[11px] truncate">{model.id}</span>
                              </div>
                              <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400 shrink-0">
                                Live API
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="px-3 py-2 flex items-center justify-between gap-2 text-[11px]">
              <button
                type="button"
                disabled={Boolean(busyKey)}
                onClick={handleQuickRefresh}
                className="inline-flex items-center gap-1 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
              >
                <RefreshCw className={`w-3 h-3 ${busyKey ? 'animate-spin' : ''}`} />
                Refresh
              </button>

              <button
                type="button"
                onClick={() =>
                  onToggleHostMode(arbiter.hostMode === 'direct' ? 'delegate' : 'direct')
                }
                className="text-zinc-600 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white font-medium"
              >
                {arbiter.hostMode === 'direct' ? 'Direct MCP' : 'Worker'}
              </button>

              <select
                aria-label="Safety Policy"
                value={arbiter.safetyPolicy}
                onChange={(e) => onChangeSafetyPolicy(e.target.value as SafetyPolicy)}
                className="bg-transparent text-zinc-600 dark:text-zinc-300 font-medium focus:outline-none cursor-pointer"
              >
                <option value="full" className="bg-white dark:bg-[#111114]">Full</option>
                <option value="confirm_risky" className="bg-white dark:bg-[#111114]">Confirm</option>
                <option value="guide" className="bg-white dark:bg-[#111114]">Guide</option>
                <option value="dry_run" className="bg-white dark:bg-[#111114]">Dry Run</option>
                <option value="read_only" className="bg-white dark:bg-[#111114]">Read-Only</option>
              </select>

              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenSettings();
                }}
                className="inline-flex items-center gap-1 text-zinc-600 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white"
              >
                <Settings className="w-3 h-3" />
                Keys
              </button>
            </div>
          </div>
        )}

        {/* Live Sequential Action Stream while controlling the computer */}
        {showActionStream && (
          <div
            data-testid="capsule-action-stream"
            className="w-full rounded-2xl bg-white dark:bg-[#111114] border border-zinc-200 dark:border-white/[0.1] shadow-[0_12px_36px_rgba(0,0,0,0.08)] dark:shadow-[0_14px_42px_rgba(0,0,0,0.5)] overflow-hidden animate-panel-rise"
          >
            <button
              type="button"
              onClick={() => setActionsExpanded((v) => !v)}
              aria-expanded={actionsExpanded}
              className="w-full px-3.5 py-2 border-b border-zinc-100 dark:border-white/[0.07] flex items-center justify-between text-[11px] hover:bg-zinc-50 dark:hover:bg-white/[0.03] transition-colors"
            >
              <span className="inline-flex items-center gap-1.5 font-medium text-zinc-700 dark:text-zinc-200 min-w-0">
                {actionsExpanded ? (
                  <ChevronDown className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                )}
                <Loader2 className="w-3 h-3 text-amber-500 animate-spin shrink-0" />
                <span className="truncate">
                  {arbiter.humanIdleYielding
                    ? 'Yielding to your mouse'
                    : streamedActions[streamedActions.length - 1]?.label || 'Running actions'}
                </span>
              </span>
              <span className="font-mono text-[10.5px] text-zinc-400 tabular-nums shrink-0 ml-2">
                {streamedActions.length} {streamedActions.length === 1 ? 'step' : 'steps'}
              </span>
            </button>

            {/* Separate OmniDesk AI Controller Cursor Co-Support Indicator */}
            <div
              data-testid="capsule-ai-cursor-strip"
              className="px-3.5 py-1.5 border-b border-zinc-100 dark:border-white/[0.06] bg-indigo-50/50 dark:bg-indigo-500/[0.07] flex items-center justify-between gap-2 text-[11px]"
            >
              <span className="inline-flex items-center gap-1.5 text-indigo-700 dark:text-indigo-300 font-medium min-w-0 truncate">
                <MousePointer2 className="w-3 h-3 shrink-0" />
                <span className="truncate">
                  {lastAiCursor
                    ? `AI Cursor · ${lastAiCursor.label || lastAiCursor.action} (${lastAiCursor.x}, ${lastAiCursor.y})`
                    : 'AI Controller Cursor · separate pointer active'}
                </span>
              </span>
              {coSupportCursor && (
                <span className="font-mono text-[10px] text-indigo-600/80 dark:text-indigo-300/80 shrink-0">
                  Your mouse stays free
                </span>
              )}
            </div>

            {actionsExpanded && (
              <div
                ref={actionsScrollRef}
                className="max-h-40 overflow-y-auto px-2.5 py-2 space-y-1 text-xs"
              >
                {streamedActions.map((act, idx) => (
                  <div
                    key={act.id}
                    className={`flex items-center gap-2 px-2 py-1 rounded-lg transition-colors ${
                      act.status === 'running'
                        ? 'bg-zinc-100/90 dark:bg-white/[0.06] text-zinc-900 dark:text-zinc-100 font-medium'
                        : 'text-zinc-500 dark:text-zinc-400'
                    }`}
                  >
                    <span className="font-mono text-[10px] text-zinc-400 dark:text-zinc-600 tabular-nums w-4 shrink-0">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    {act.status === 'running' ? (
                      <Loader2 className="w-3 h-3 text-amber-500 animate-spin shrink-0" />
                    ) : act.status === 'error' || act.status === 'blocked' || act.status === 'aborted' ? (
                      <XCircle className="w-3 h-3 text-red-500 shrink-0" />
                    ) : act.status === 'deviation' ? (
                      <AlertTriangle className="w-3 h-3 text-amber-500 shrink-0" />
                    ) : (
                      <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    )}
                    <span className="flex-1 min-w-0 truncate">{act.label}</span>
                    <span className="font-mono text-[10px] text-zinc-400 tabular-nums shrink-0">
                      {act.status === 'running'
                        ? 'live'
                        : typeof act.durationMs === 'number'
                          ? formatDurationCompact(act.durationMs)
                          : ''}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Interactive Mouse-in-Range / Pinned Mini Chat Preview */}
        {previewOpen && (
          <div
            data-testid="capsule-chat-preview"
            className="w-full rounded-2xl bg-white dark:bg-[#111114] border border-zinc-200 dark:border-white/[0.1] shadow-[0_12px_36px_rgba(0,0,0,0.08)] dark:shadow-[0_14px_42px_rgba(0,0,0,0.5)] overflow-hidden flex flex-col max-h-[420px] animate-panel-rise"
          >
            <div className="shrink-0 px-3.5 py-2 border-b border-zinc-100 dark:border-white/[0.07] flex items-center justify-between text-[11px]">
              <span className="font-medium text-zinc-800 dark:text-zinc-200">
                Chat Preview
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPreviewPinned((p) => !p)}
                  aria-label={previewPinned ? 'Unpin preview' : 'Pin preview'}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md transition-colors ${
                    previewPinned
                      ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                      : 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-white/[0.06]'
                  }`}
                >
                  <Pin className="w-3 h-3" />
                  {previewPinned ? 'Pinned' : 'Pin'}
                </button>
                <button
                  type="button"
                  onClick={onExpandConsole}
                  className="text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 transition-colors"
                >
                  Full Console ↗
                </button>
              </div>
            </div>

            <div
              ref={chatScrollRef}
              className="flex-1 min-h-0 overflow-y-auto px-3.5 py-3 space-y-3 text-xs select-text"
            >
              {visibleMessages.length === 0 && !sending ? (
                <p className="text-zinc-400 dark:text-zinc-500 text-center py-4">
                  No messages yet. Type below or attach a screenshot to start.
                </p>
              ) : (
                visibleMessages.map((msg) => {
                  const isUser = msg.role === 'user';
                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col gap-1 ${isUser ? 'items-end' : 'items-start'}`}
                    >
                      <span className="text-[10px] font-medium text-zinc-400 dark:text-zinc-500 px-1">
                        {isUser ? 'You' : 'OmniDesk'}
                      </span>
                      {msg.attachments && msg.attachments.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {msg.attachments.map((att) => (
                            <img
                              key={att.id}
                              src={att.dataUrl}
                              alt={att.name}
                              className="h-14 w-auto max-w-[120px] rounded-lg object-cover border border-zinc-200 dark:border-white/[0.12]"
                            />
                          ))}
                        </div>
                      )}
                      {msg.text && (
                        <div
                          dir={detectTextDirection(msg.text)}
                          className={`whitespace-pre-wrap break-words leading-relaxed text-start [unicode-bidi:plaintext] ${
                            isUser
                              ? 'max-w-[88%] rounded-2xl bg-zinc-100 dark:bg-white/[0.08] px-3 py-2 text-zinc-900 dark:text-zinc-100'
                              : 'max-w-full text-zinc-800 dark:text-zinc-200 px-1'
                          }`}
                        >
                          {msg.text}
                        </div>
                      )}
                    </div>
                  );
                })
              )}

              {sending && (
                <div className="flex items-center gap-2 text-zinc-500 dark:text-zinc-400 py-1 px-1">
                  <Loader2 className="w-3 h-3 text-sky-500 animate-spin" />
                  <span>
                    Working… ·{' '}
                    <span className="font-mono">
                      {isGoogle && live.liveOnly
                        ? liveModel || 'gemini-4-live'
                        : activeProvider.selectedModel || 'AI'}
                    </span>
                  </span>
                </div>
              )}
            </div>

            {/* Pinned Multi-line & Screenshot Composer inside Chat Preview */}
            <form
              onSubmit={handleSubmit}
              className="shrink-0 border-t border-zinc-100 dark:border-white/[0.07] bg-zinc-50/70 dark:bg-white/[0.02] px-3 py-2 space-y-1.5"
            >
              {attachmentNotice && (
                <p className="text-[10.5px] text-amber-600 dark:text-amber-400">{attachmentNotice}</p>
              )}

              {attachments.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {attachments.map((att) => (
                    <div
                      key={att.id}
                      className="inline-flex items-center gap-1.5 pr-1.5 rounded-lg border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#111114] overflow-hidden"
                    >
                      <img src={att.dataUrl} alt={att.name} className="w-8 h-8 object-cover block" />
                      <span className="text-[10.5px] text-zinc-600 dark:text-zinc-300 max-w-[96px] truncate">
                        {att.name}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setAttachments((prev) => prev.filter((item) => item.id !== att.id))
                        }
                        aria-label={`Remove ${att.name}`}
                        className="text-zinc-400 hover:text-zinc-900 dark:hover:text-white"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <textarea
                ref={previewTextareaRef}
                data-testid="capsule-preview-textarea"
                dir={composerDir}
                rows={1}
                value={composerValue}
                onFocus={() => setInputFocused(true)}
                onBlur={() => setInputFocused(false)}
                onChange={(e) => onComposerChange(e.target.value)}
                onKeyDown={handlePreviewKeyDown}
                onPaste={async (e) => {
                  const imgs = extractClipboardImageFiles(e.clipboardData);
                  if (imgs.length > 0) {
                    e.preventDefault();
                    await appendImageFiles(imgs);
                  }
                }}
                placeholder="Ask OmniDesk... (Alt+Enter or Shift+Enter for new line)"
                className="w-full resize-none bg-transparent text-xs leading-relaxed text-start [unicode-bidi:plaintext] text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none max-h-28 overflow-y-auto"
              />

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={attachments.length >= MAX_CHAT_ATTACHMENTS}
                    title="Attach screenshot (or Ctrl+V)"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/60 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-white/[0.06] disabled:opacity-35 transition-colors"
                  >
                    <ImagePlus className="w-3.5 h-3.5" />
                    <span>Image</span>
                  </button>
                </div>

                {sending ? (
                  <button
                    type="button"
                    onClick={onAbortAll}
                    className="px-2.5 py-1 rounded-lg bg-red-600 text-white text-[11px] font-medium hover:bg-red-700 transition-colors"
                  >
                    Stop
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={!composerValue.trim() && attachments.length === 0}
                    className="px-3 py-1 rounded-lg bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 text-[11px] font-medium hover:opacity-90 disabled:opacity-30 transition-opacity"
                  >
                    Send
                  </button>
                )}
              </div>
            </form>
          </div>
        )}

        {/* Live Roadblock / Confirmation Cards in Capsule Mode */}
        {arbiter.pauseForUser && (
          <div className="w-full rounded-2xl overflow-hidden border border-sky-300 dark:border-sky-500/40 shadow-lg">
            <PauseForUserCard pauseState={arbiter.pauseForUser} onRespond={onRespondPauseUser} />
          </div>
        )}

        {arbiter.pendingConfirmation && (
          <div className="w-full rounded-2xl border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-950/30 p-3.5 flex items-center justify-between gap-3 text-xs">
            <div className="min-w-0">
              <div className="font-medium text-amber-800 dark:text-amber-300 truncate">
                {arbiter.pendingConfirmation.summary}
              </div>
              <div className="text-amber-700/80 dark:text-amber-200/75 truncate">
                {arbiter.pendingConfirmation.riskReason}
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => onResolveConfirmation(arbiter.pendingConfirmation!.id, false)}
                className="px-2.5 py-1 rounded-md text-zinc-600 dark:text-zinc-300 hover:bg-black/5 dark:hover:bg-white/10"
              >
                Reject
              </button>
              <button
                type="button"
                onClick={() => onResolveConfirmation(arbiter.pendingConfirmation!.id, true)}
                className="px-2.5 py-1 rounded-md bg-amber-500 text-white font-medium hover:bg-amber-600"
              >
                Approve
              </button>
            </div>
          </div>
        )}

        {/* Quiet status + live toggles below the capsule */}
        <div className="w-full flex flex-col items-center gap-1.5 pt-0.5">
          <ControlStrip
            arbiter={arbiter}
            live={live}
            compact
            onChangeSafetyPolicy={onChangeSafetyPolicy}
          />
          <div className="flex items-center gap-2.5 text-[11px] text-zinc-400 dark:text-zinc-500">
            <button
              type="button"
              onClick={onExpandConsole}
              className="hover:text-zinc-700 dark:hover:text-zinc-200 transition-colors"
            >
              Open Console
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={onToggleTheme}
              className="inline-flex items-center gap-1 hover:text-zinc-700 dark:hover:text-zinc-200 transition-colors"
            >
              {theme === 'light' ? <Moon className="w-3 h-3" /> : <Sun className="w-3 h-3" />}
              {theme === 'light' ? 'Dark' : 'Light'}
            </button>
            <span aria-hidden="true">·</span>
            <span>Ctrl+M</span>
          </div>
        </div>
      </div>
    </div>
  );
}

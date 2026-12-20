import { useProviders } from '../context/ProviderContext.tsx';
import { modelSetup } from '../../shared/control-status.ts';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  ImagePlus,
  Loader2,
  Mic,
  MicOff,
  Minimize2,
  Monitor,
  MonitorOff,
  PanelRight,
  Play,
  Plus,
  RotateCcw,
  ShieldAlert,
  Square,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from 'lucide-react';
import type {
  ArbiterState,
  ChatImageAttachment,
  ChatSessionSummary,
  ChatStreamItem,
  HostOperatingMode,
  LiveActionStep,
  LiveScreenStats,
  SafetyPolicy,
} from '../../shared/types.ts';
import {
  extractStepErrorDetail,
  findRetryPromptForBlock,
  formatChatTranscriptForCopy,
  formatDurationCompact,
  groupTimelineMessages,
  isRecoverableFailureMessage,
} from '../../shared/action-stream.ts';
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
import { FloatingStatusPill } from './FloatingStatusPill.tsx';
import { PauseForUserCard } from './PauseForUserCard.tsx';

interface ConsoleViewProps {
  messages: ChatStreamItem[];
  recentActions: LiveActionStep[];
  arbiter: ArbiterState;
  sending: boolean;
  activeModel?: string;
  inspectorOpen: boolean;
  onToggleInspector: () => void;
  onSendMessage: (text: string, attachments?: ChatImageAttachment[]) => Promise<void>;
  onResolveConfirmation: (id: string, approved: boolean) => Promise<void>;
  onRespondPauseUser: (id: string, payload: { choice?: string; reply?: string }) => Promise<void>;
  onTogglePauseHost: () => void;
  onAbortAll: () => void;
  onHardStop: () => void;
  onResumeHardStop: () => void;
  onToggleHostMode: (nextMode: HostOperatingMode) => void;
  onChangeSafetyPolicy: (policy: SafetyPolicy) => void;
  onOpenProviderSettings: () => void;
  liveActive: boolean;
  voiceMode?: 'live' | 'local_asr';
  voicePending?: boolean;
  outputMuted?: boolean;
  liveStatus: string | null;
  idleRemainingSec: number;
  liveScreenActive?: boolean;
  screenStats?: LiveScreenStats | null;
  liveToolStatus?: string | null;
  noVision?: boolean;
  onToggleLiveVoice: () => void;
  onToggleOutputMute?: () => void;
  onToggleLiveScreen?: () => void;
  composerValue: string;
  onComposerChange: (val: string) => void;
  showFloatingPill?: boolean;
  activeSession?: ChatSessionSummary | null;
  compactingSession?: boolean;
  autoCompactSessions?: boolean;
  onOpenSessions?: () => void;
  onNewSession?: () => void;
  onCompactSession?: () => void;
}

function renderInlineFormatting(line: string, keyPrefix: string) {
  const tokens = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((token, idx) => {
    if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      return (
        <strong key={`${keyPrefix}-${idx}`} className="font-semibold text-zinc-900 dark:text-zinc-100">
          {token.slice(2, -2)}
        </strong>
      );
    }
    if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
      return (
        <code
          key={`${keyPrefix}-${idx}`}
          dir="ltr"
          className="font-mono text-[12px] px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-white/[0.08] text-zinc-800 dark:text-zinc-200 inline-block"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    return <span key={`${keyPrefix}-${idx}`}>{token}</span>;
  });
}

function FormattedMessageText({ text }: { text: string }) {
  const blocks = text.split(/(```[\s\S]*?```)/g);
  return (
    <div className="space-y-2 text-sm leading-relaxed text-zinc-700 dark:text-zinc-200 break-words">
      {blocks.map((block, bIdx) => {
        if (block.startsWith('```') && block.endsWith('```')) {
          const inner = block.slice(3, -3).replace(/^[a-zA-Z0-9_-]+\n/, '');
          return (
            <pre
              key={`code-${bIdx}`}
              dir="ltr"
              className="text-xs font-mono text-left bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200/80 dark:border-white/[0.08] rounded-xl p-3 overflow-x-auto text-zinc-800 dark:text-zinc-200"
            >
              {inner.trim()}
            </pre>
          );
        }
        const lines = block.split('\n');
        return (
          <div key={`txt-${bIdx}`} className="space-y-1">
            {lines.map((rawLine, lIdx) => {
              const trimmed = rawLine.trim();
              if (!trimmed) return <div key={`sp-${lIdx}`} className="h-1" />;
              if (/^-{3,}$/.test(trimmed)) {
                return <hr key={`hr-${lIdx}`} className="border-zinc-200 dark:border-white/[0.08] my-2" />;
              }
              const lineDir = detectTextDirection(trimmed);
              const headingMatch = trimmed.match(/^#{1,3}\s+(.+)$/);
              if (headingMatch) {
                return (
                  <div
                    key={`h-${lIdx}`}
                    dir={lineDir}
                    className="font-medium text-zinc-900 dark:text-zinc-100 pt-1 text-start [unicode-bidi:plaintext]"
                  >
                    {renderInlineFormatting(headingMatch[1], `h-${bIdx}-${lIdx}`)}
                  </div>
                );
              }
              const bulletMatch = trimmed.match(/^[-*•]\s+(.+)$/);
              if (bulletMatch) {
                return (
                  <div
                    key={`li-${lIdx}`}
                    dir={lineDir}
                    className="flex items-start gap-2 ps-1 text-start"
                  >
                    <span className="text-zinc-400 select-none">•</span>
                    <span className="flex-1 [unicode-bidi:plaintext]">
                      {renderInlineFormatting(bulletMatch[1], `li-${bIdx}-${lIdx}`)}
                    </span>
                  </div>
                );
              }
              const numMatch = trimmed.match(/^(\d+)\.\s+(.+)$/);
              if (numMatch) {
                return (
                  <div
                    key={`ol-${lIdx}`}
                    dir={lineDir}
                    className="flex items-start gap-2 ps-1 text-start"
                  >
                    <span className="text-zinc-400 font-mono text-xs pt-0.5 select-none">
                      {numMatch[1]}.
                    </span>
                    <span className="flex-1 [unicode-bidi:plaintext]">
                      {renderInlineFormatting(numMatch[2], `ol-${bIdx}-${lIdx}`)}
                    </span>
                  </div>
                );
              }
              return (
                <p
                  key={`p-${lIdx}`}
                  dir={lineDir}
                  className="whitespace-pre-wrap text-start [unicode-bidi:plaintext]"
                >
                  {renderInlineFormatting(rawLine, `p-${bIdx}-${lIdx}`)}
                </p>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

function UserMessageText({ text }: { text: string }) {
  const lines = text.split('\n');
  const blockDir = detectTextDirection(text);
  return (
    <div
      dir={blockDir}
      className="space-y-1 text-sm leading-relaxed text-zinc-900 dark:text-white break-words text-start"
    >
      {lines.map((rawLine, idx) => {
        const trimmed = rawLine.trim();
        if (!trimmed) return <div key={`u-sp-${idx}`} className="h-1.5" />;
        const lineDir = detectTextDirection(trimmed);
        const bulletMatch = rawLine.match(/^(\s*)[-*•]\s+(.+)$/);
        if (bulletMatch) {
          return (
            <div key={`u-li-${idx}`} dir={lineDir} className="flex items-start gap-2 text-start">
              <span className="text-zinc-400 dark:text-zinc-400 select-none">•</span>
              <span className="flex-1 whitespace-pre-wrap [unicode-bidi:plaintext]">
                {bulletMatch[2]}
              </span>
            </div>
          );
        }
        const numMatch = rawLine.match(/^(\s*)(\d+)\.\s+(.+)$/);
        if (numMatch) {
          return (
            <div key={`u-ol-${idx}`} dir={lineDir} className="flex items-start gap-2 text-start">
              <span className="font-mono text-xs text-zinc-500 dark:text-zinc-400 pt-0.5 select-none">
                {numMatch[2]}.
              </span>
              <span className="flex-1 whitespace-pre-wrap [unicode-bidi:plaintext]">
                {numMatch[3]}
              </span>
            </div>
          );
        }
        return (
          <p
            key={`u-p-${idx}`}
            dir={lineDir}
            className="whitespace-pre-wrap text-start [unicode-bidi:plaintext]"
          >
            {rawLine}
          </p>
        );
      })}
    </div>
  );
}

export function ConsoleView({
  messages,
  recentActions,
  arbiter,
  sending,
  activeModel,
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
  liveActive,
  voiceMode = 'live',
  voicePending = false,
  outputMuted = true,
  liveStatus,
  idleRemainingSec,
  liveScreenActive = false,
  screenStats = null,
  liveToolStatus = null,
  noVision = false,
  onToggleLiveVoice,
  onToggleOutputMute,
  onToggleLiveScreen,
  composerValue,
  onComposerChange,
  showFloatingPill = true,
  activeSession = null,
  compactingSession = false,
  autoCompactSessions = true,
  onOpenSessions,
  onNewSession,
  onCompactSession,
}: ConsoleViewProps) {
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [liveExpanded, setLiveExpanded] = useState(false);
  const [thinkingSec, setThinkingSec] = useState(0);
  const [attachments, setAttachments] = useState<ChatImageAttachment[]>([]);
  const [attachmentNotice, setAttachmentNotice] = useState<string | null>(null);
  const [dragOverComposer, setDragOverComposer] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<ChatImageAttachment | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const timelineBlocks = useMemo(() => groupTimelineMessages(messages), [messages]);
  const runningActions = useMemo(
    () => recentActions.filter((a) => a.status === 'running'),
    [recentActions],
  );
  const activeAction = runningActions[runningActions.length - 1] ?? null;
  const { state: providers } = useProviders();
  const setup = modelSetup(providers);
  const isActivelyWorking = sending || arbiter.activeController !== 'idle';

  // Auto-resize multi-line composer textarea cleanly up to 176px
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 176)}px`;
  }, [composerValue]);

  useEffect(() => {
    if (!attachmentNotice) return;
    const t = window.setTimeout(() => setAttachmentNotice(null), 4000);
    return () => window.clearTimeout(t);
  }, [attachmentNotice]);

  useEffect(() => {
    if (!lightboxImage) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setLightboxImage(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxImage]);

  useEffect(() => {
    if (!isActivelyWorking) {
      setThinkingSec(0);
      setLiveExpanded(false);
      return;
    }
    const started = Date.now();
    const timer = window.setInterval(() => {
      setThinkingSec(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isActivelyWorking]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [
    messages.length,
    recentActions.length,
    sending,
    arbiter.pendingConfirmation?.id,
    arbiter.pauseForUser?.id,
  ]);

  const appendImageFiles = async (files: File[]) => {
    if (files.length === 0) return;
    const { added, warning } = await readImageFilesToAttachments(files, attachments.length);
    if (added.length > 0) {
      setAttachments((prev) => [...prev, ...added].slice(0, MAX_CHAT_ATTACHMENTS));
    }
    if (warning) {
      setAttachmentNotice(warning);
    }
  };

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(e.target.files ?? []);
    e.target.value = '';
    await appendImageFiles(selected);
  };

  const handleComposerPaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const imageFiles = extractClipboardImageFiles(e.clipboardData);
    if (imageFiles.length > 0) {
      e.preventDefault();
      await appendImageFiles(imageFiles);
    }
  };

  const handleComposerDrop = async (e: React.DragEvent<HTMLFormElement>) => {
    e.preventDefault();
    setDragOverComposer(false);
    const files = Array.from(e.dataTransfer.files ?? []).filter((f) =>
      f.type.startsWith('image/'),
    );
    if (files.length > 0) {
      await appendImageFiles(files);
    }
  };

  const composerDir = useMemo(() => detectTextDirection(composerValue), [composerValue]);

  const submitCurrentPrompt = async () => {
    const trimmed = composerValue.trim();
    if ((!trimmed && attachments.length === 0) || sending) return;
    const outgoingAttachments = attachments.length > 0 ? [...attachments] : undefined;
    onComposerChange('');
    setAttachments([]);
    setAttachmentNotice(null);
    await onSendMessage(trimmed, outgoingAttachments);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitCurrentPrompt();
  };

  const handleComposerKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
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
        if (!textareaRef.current) return;
        textareaRef.current.setSelectionRange(next.selectionStart, next.selectionEnd);
      });
      return;
    }
    e.preventDefault();
    void submitCurrentPrompt();
  };

  const toggleGroup = (id: string) => {
    setExpandedGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleExpand = (id: string) => {
    setExpandedTools((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const copyTextToClipboard = async (id: string, text: string) => {
    const payload = text.trim();
    if (!payload) return;
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(payload);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      try {
        const ta = document.createElement('textarea');
        ta.value = payload;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        ta.style.top = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        copied = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        copied = false;
      }
    }
    if (copied) {
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 1800);
    }
  };

  const lastBlock = timelineBlocks[timelineBlocks.length - 1];
  const trailingLiveStepGroupId =
    isActivelyWorking && lastBlock?.kind === 'step_group' ? lastBlock.id : null;

  const isFreshWelcome = messages.length === 0 && !sending;

  const isInForegroundAction =
    isActivelyWorking ||
    Boolean(arbiter.pauseForUser) ||
    arbiter.overlayState === 'foreground' ||
    arbiter.overlayState === 'waiting_for_user' ||
    Boolean(liveToolStatus);

  const isInAmbientAction =
    !isInForegroundAction &&
    (arbiter.overlayState === 'background' || arbiter.activeController !== 'idle');

  const overlayDataState = arbiter.hardStopped
    ? 'hard_stopped'
    : arbiter.overlayState !== 'idle'
      ? arbiter.overlayState
      : isInForegroundAction
        ? 'foreground'
        : isInAmbientAction
          ? 'background'
          : 'idle';

  const glowLayerClass = arbiter.hardStopped
    ? 'omnidesk-action-glow-stopped'
    : isInForegroundAction
      ? 'omnidesk-action-glow-active'
      : isInAmbientAction
        ? 'omnidesk-action-glow-ambient'
        : 'opacity-0';

  return (
    <section
      data-overlay-state={overlayDataState}
      className="relative flex-1 flex flex-col min-w-0 h-full bg-white dark:bg-[#09090B]"
    >
      {/* Very subtle edge glow when OmniDesk is actively working or controlling */}
      <div
        aria-hidden="true"
        data-testid="console-action-glow"
        className={`omnidesk-action-glow absolute inset-0 z-10 ${glowLayerClass}`}
      />
      {/* Main Serene Canvas */}
      <div className="relative flex-1 min-h-0 flex flex-col">
        {isFreshWelcome ? (
          <div className="flex-1 flex flex-col items-center justify-center px-6 text-center">
            <div className="max-w-md space-y-2.5">
              <h1 className="font-display text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
                {setup || 'What would you like Omni to do?'}
              </h1>
              <p className="text-sm text-zinc-500 dark:text-zinc-400">
                {setup ? 'Set up a model for chat and desktop tasks. Connected MCP hosts can work independently.' :
                  'Describe a task on your PC or browser. You can stop automation at any time.'}
              </p>
              {setup && <button onClick={onOpenProviderSettings} className="mt-2 rounded-lg bg-zinc-900 px-4 py-2 text-sm font-medium text-white dark:bg-white dark:text-zinc-900">Open provider settings</button>}
            </div>
          </div>
        ) : (
          <>
            {activeSession && (
              <div
                data-testid="session-context-strip"
                className="shrink-0 border-b border-zinc-100 dark:border-white/[0.06] px-5 sm:px-8 py-1.5"
              >
                <div className="max-w-2xl mx-auto flex items-center justify-between gap-3 text-[11px]">
                  <button
                    type="button"
                    onClick={onOpenSessions}
                    className="truncate text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100 font-medium transition-colors text-left"
                    title="Switch or manage sessions (Ctrl+B)"
                  >
                    {activeSession.title}
                  </button>

                  <div className="flex items-center gap-2.5 shrink-0 text-zinc-400 dark:text-zinc-500">
                    <span
                      className={`font-mono tabular-nums ${
                        activeSession.contextStats.utilizationPercent >= 75
                          ? 'text-amber-600 dark:text-amber-400'
                          : ''
                      }`}
                      title={`Estimated active model context (~${activeSession.contextStats.estimatedTokens} / ${activeSession.contextStats.budgetTokens} tokens)`}
                    >
                      ~
                      {activeSession.contextStats.estimatedTokens >= 1000
                        ? `${(activeSession.contextStats.estimatedTokens / 1000).toFixed(1).replace(/\.0$/, '')}k`
                        : activeSession.contextStats.estimatedTokens}{' '}
                      tok
                      {activeSession.contextStats.savedTokens > 0
                        ? ` · saved ~${
                            activeSession.contextStats.savedTokens >= 1000
                              ? `${(activeSession.contextStats.savedTokens / 1000).toFixed(1).replace(/\.0$/, '')}k`
                              : activeSession.contextStats.savedTokens
                          }`
                        : autoCompactSessions
                          ? ' · auto'
                          : ''}
                    </span>

                    {messages.length > 0 && (
                      <button
                        type="button"
                        data-testid="copy-chat-btn"
                        onClick={() =>
                          void copyTextToClipboard(
                            'copy-full-chat',
                            formatChatTranscriptForCopy(messages, activeSession?.title),
                          )
                        }
                        title="Copy entire chat transcript"
                        className="inline-flex items-center gap-1 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 transition-colors"
                      >
                        {copiedId === 'copy-full-chat' ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                            <span className="text-emerald-600 dark:text-emerald-400">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span>Copy chat</span>
                          </>
                        )}
                      </button>
                    )}

                    {onCompactSession && activeSession.contextStats.activeTurns >= 2 && (
                      <button
                        type="button"
                        data-testid="inline-compact-btn"
                        disabled={compactingSession}
                        onClick={onCompactSession}
                        title="Compact older turns into rolling memory to reduce token usage"
                        className="inline-flex items-center gap-1 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 disabled:opacity-40 transition-colors"
                      >
                        <Minimize2 className="w-3 h-3" />
                        <span>{compactingSession ? 'Compacting' : 'Compact'}</span>
                      </button>
                    )}

                    {onNewSession && (
                      <button
                        type="button"
                        onClick={onNewSession}
                        title="Start a fresh session"
                        className="inline-flex items-center gap-0.5 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 transition-colors"
                      >
                        <Plus className="w-3 h-3" />
                        <span>New</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
            <div className="flex-1 overflow-y-auto px-5 sm:px-8 py-6 pb-16">
              <div className="max-w-2xl mx-auto divide-y divide-zinc-100 dark:divide-white/[0.06]">
              {timelineBlocks.map((block, blockIdx) => {
                const isLastBlock = blockIdx === timelineBlocks.length - 1;
                if (block.kind === 'step_group') {
                  const isGroupExpanded = Boolean(expandedGroups[block.id]);
                  const isLiveGroup = block.id === trailingLiveStepGroupId;
                  const stepCount = block.items.length + (isLiveGroup && activeAction ? 1 : 0);
                  const livePreviewItems = isLiveGroup && !isGroupExpanded ? block.items.slice(-3) : [];
                  const retryPrompt =
                    block.hasError && isLastBlock && !isActivelyWorking
                      ? findRetryPromptForBlock(timelineBlocks, blockIdx)
                      : null;

                  return (
                    <div
                      key={block.id}
                      data-testid="collapsed-step-group"
                      className="py-2.5"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => toggleGroup(block.id)}
                          aria-expanded={isGroupExpanded}
                          data-testid="step-group-toggle"
                          className="group inline-flex items-center gap-2 text-xs text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 transition-colors py-1 min-w-0 text-left"
                        >
                          {isGroupExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5 shrink-0 text-zinc-400 group-hover:text-zinc-700 dark:group-hover:text-zinc-200" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 shrink-0 text-zinc-400 group-hover:text-zinc-700 dark:group-hover:text-zinc-200" />
                          )}

                          {isLiveGroup ? (
                            <Loader2 className="w-3.5 h-3.5 shrink-0 text-amber-500 animate-spin" />
                          ) : block.hasError ? (
                            <XCircle className="w-3.5 h-3.5 shrink-0 text-red-500" />
                          ) : block.hasDeviation ? (
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-500" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                          )}

                          <span className="font-medium text-zinc-700 dark:text-zinc-200 truncate">
                            {isLiveGroup
                              ? activeAction?.label || 'Working...'
                              : block.hasError
                                ? `Completed ${stepCount} ${stepCount === 1 ? 'step' : 'steps'} (${block.failedStepCount} failed)`
                                : `Completed ${stepCount} ${stepCount === 1 ? 'step' : 'steps'}`}
                          </span>

                          <span className="text-zinc-300 dark:text-zinc-700" aria-hidden="true">
                            ·
                          </span>

                          <span className="font-mono text-[11px] text-zinc-400 dark:text-zinc-500 tabular-nums shrink-0">
                            {isLiveGroup
                              ? `${stepCount} ${stepCount === 1 ? 'step' : 'steps'}${thinkingSec >= 1 ? ` · ${thinkingSec}s` : ''}`
                              : formatDurationCompact(block.totalDurationMs)}
                          </span>

                          {!isLiveGroup && !isGroupExpanded && !block.hasError && block.latestSummary && (
                            <span className="hidden sm:inline text-[11px] text-zinc-400 dark:text-zinc-500 truncate max-w-[230px]">
                              — {block.latestSummary}
                            </span>
                          )}
                        </button>

                        {isLiveGroup ? (
                          <button
                            type="button"
                            onClick={onAbortAll}
                            className="text-[11px] text-zinc-400 hover:text-red-600 dark:hover:text-red-400 transition-colors shrink-0"
                          >
                            Cancel
                          </button>
                        ) : (
                          <time className="font-mono text-[11px] text-zinc-400 dark:text-zinc-600 tabular-nums shrink-0">
                            {block.endedAt.slice(11, 19)}
                          </time>
                        )}
                      </div>

                      {/* Automatic live step progress trail while a multi-step task is running */}
                      {isLiveGroup && !isGroupExpanded && (livePreviewItems.length > 0 || activeAction) && (
                        <div
                          data-testid="live-step-progress"
                          className="mt-1.5 ml-2 pl-3.5 border-l border-amber-300/70 dark:border-amber-500/30 space-y-1"
                        >
                          {block.items.length > livePreviewItems.length && (
                            <div className="text-[11px] text-zinc-400 dark:text-zinc-500">
                              +{block.items.length - livePreviewItems.length} earlier{' '}
                              {block.items.length - livePreviewItems.length === 1 ? 'step' : 'steps'}
                            </div>
                          )}
                          {livePreviewItems.map((step, i) => {
                            const stepNum = block.items.length - livePreviewItems.length + i + 1;
                            const st = step.toolCall?.status;
                            return (
                              <div key={step.id} className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                                <span className="font-mono text-[10.5px] text-zinc-400 dark:text-zinc-600 tabular-nums shrink-0">
                                  {String(stepNum).padStart(2, '0')}
                                </span>
                                {st === 'error' || st === 'blocked' ? (
                                  <XCircle className="w-3 h-3 text-red-500 shrink-0" />
                                ) : st === 'deviation' ? (
                                  <AlertTriangle className="w-3 h-3 text-amber-500 shrink-0" />
                                ) : (
                                  <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                )}
                                <span className="truncate">{step.text}</span>
                              </div>
                            );
                          })}
                          {activeAction && (
                            <div className="flex items-center gap-2 text-xs text-zinc-800 dark:text-zinc-100">
                              <span className="font-mono text-[10.5px] text-amber-600 dark:text-amber-400 tabular-nums shrink-0">
                                {String(block.items.length + 1).padStart(2, '0')}
                              </span>
                              <Loader2 className="w-3 h-3 text-amber-500 animate-spin shrink-0" />
                              <span className="truncate font-medium">{activeAction.label}</span>
                              <span className="font-mono text-[10.5px] text-zinc-400 dark:text-zinc-500 shrink-0">
                                {activeAction.toolName}
                              </span>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Inline error summary when a collapsed step group encountered failures */}
                      {!isLiveGroup && !isGroupExpanded && block.hasError && block.latestError && (
                        <div
                          data-testid="step-group-error-summary"
                          className="mt-1.5 ml-2 pl-3.5 border-l-2 border-red-400/75 dark:border-red-500/50 space-y-1.5"
                        >
                          <div className="flex items-baseline justify-between gap-2 text-xs">
                            <span className="font-mono text-[11px] text-red-600 dark:text-red-400">
                              {block.latestError.toolName}
                              {typeof block.latestError.exitCode === 'number'
                                ? ` · exit ${block.latestError.exitCode}`
                                : ''}
                            </span>
                            <div className="flex items-center gap-2.5 shrink-0">
                              <button
                                type="button"
                                data-testid="copy-error-btn"
                                onClick={() => {
                                  const err = block.latestError!;
                                  const parts = [
                                    `${err.toolName}${typeof err.exitCode === 'number' ? ` (exit ${err.exitCode})` : ''}`,
                                    err.command ? `Command: ${err.command}` : '',
                                    err.stderr || err.error || err.summary,
                                  ].filter(Boolean);
                                  void copyTextToClipboard(`err-${block.id}`, parts.join('\n'));
                                }}
                                className="inline-flex items-center gap-1 text-[11px] text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 transition-colors"
                              >
                                {copiedId === `err-${block.id}` ? (
                                  <>
                                    <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                                    <span className="text-emerald-600 dark:text-emerald-400">Copied</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3 h-3" />
                                    <span>Copy</span>
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setExpandedGroups((prev) => ({ ...prev, [block.id]: true }));
                                  setExpandedTools((prev) => ({
                                    ...prev,
                                    [block.latestError!.stepId]: true,
                                  }));
                                }}
                                className="text-[11px] text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 transition-colors"
                              >
                                Inspect error
                              </button>
                            </div>
                          </div>
                          <p className="font-mono text-[11.5px] text-red-700/90 dark:text-red-300/90 whitespace-pre-wrap break-words line-clamp-3">
                            {block.latestError.error || block.latestError.stderr || block.latestError.summary}
                          </p>
                          {retryPrompt && (
                            <div className="flex flex-wrap items-center gap-2 pt-0.5">
                              <button
                                type="button"
                                data-testid="retry-task-btn"
                                onClick={() => void onSendMessage(retryPrompt)}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-zinc-900 text-white hover:bg-zinc-700 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200 transition-colors"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>Retry task</span>
                              </button>
                              <button
                                type="button"
                                data-testid="continue-task-btn"
                                onClick={() =>
                                  void onSendMessage(
                                    'Continue from where you left off, diagnosing the previous error and switching strategy.',
                                  )
                                }
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border border-zinc-200 dark:border-white/[0.12] text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/[0.06] transition-colors"
                              >
                                <Play className="w-3 h-3" />
                                <span>Continue differently</span>
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      {isGroupExpanded && (
                        <div
                          data-testid="step-group-details"
                          className="mt-2 ml-2 pl-4 border-l border-zinc-200/80 dark:border-white/[0.08] space-y-1.5"
                        >
                          {block.items.map((step, idx) => {
                            const expanded = Boolean(expandedTools[step.id]);
                            const status = step.toolCall?.status;
                            const verification = step.toolCall?.verification;
                            const stepErr = extractStepErrorDetail(step);

                            return (
                              <div key={step.id} className="text-xs py-0.5">
                                <div className="flex items-start justify-between gap-2">
                                  <div className="flex items-start gap-2 min-w-0">
                                    <span className="font-mono text-[10.5px] text-zinc-400 dark:text-zinc-600 tabular-nums pt-0.5 shrink-0">
                                      {String(idx + 1).padStart(2, '0')}
                                    </span>
                                    <div className="min-w-0 space-y-0.5">
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        {status === 'error' || status === 'blocked' ? (
                                          <XCircle className="w-3 h-3 text-red-500 shrink-0" />
                                        ) : status === 'deviation' ? (
                                          <AlertTriangle className="w-3 h-3 text-amber-500 shrink-0" />
                                        ) : (
                                          <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                        )}
                                        <span
                                          className={`break-words ${
                                            status === 'error' || status === 'blocked'
                                              ? 'text-red-700 dark:text-red-300'
                                              : 'text-zinc-700 dark:text-zinc-200'
                                          }`}
                                        >
                                          {step.text}
                                        </span>
                                      </div>

                                      {step.toolCall && (
                                        <button
                                          type="button"
                                          onClick={() => toggleExpand(step.id)}
                                          aria-expanded={expanded}
                                          className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-zinc-700 dark:text-zinc-500 dark:hover:text-zinc-200 transition-colors"
                                        >
                                          {expanded ? (
                                            <ChevronDown className="w-3 h-3" />
                                          ) : (
                                            <ChevronRight className="w-3 h-3" />
                                          )}
                                          <span className="font-mono">{step.toolCall.name}</span>
                                          {typeof step.toolCall.durationMs === 'number' && (
                                            <span className="font-mono tabular-nums">
                                              · {formatDurationCompact(step.toolCall.durationMs)}
                                            </span>
                                          )}
                                          {verification && verification.status !== 'SKIPPED' && (
                                            <span
                                              className={`font-mono ${
                                                verification.status === 'VERIFIED'
                                                  ? 'text-emerald-600 dark:text-emerald-400'
                                                  : 'text-amber-600 dark:text-amber-400'
                                              }`}
                                            >
                                              · {verification.status}
                                            </span>
                                          )}
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                  <time className="font-mono text-[10.5px] text-zinc-400 dark:text-zinc-600 tabular-nums shrink-0 pt-0.5">
                                    {step.timestamp.slice(11, 19)}
                                  </time>
                                </div>

                                {step.toolCall && expanded && (
                                  <div className="mt-1.5 ml-6 space-y-2">
                                    {stepErr?.command && (
                                      <div>
                                        <div className="text-[10.5px] text-zinc-400 mb-0.5">Command</div>
                                        <pre
                                          dir="ltr"
                                          className="text-[11px] font-mono bg-zinc-50 dark:bg-white/[0.03] border border-zinc-200/70 dark:border-white/[0.06] rounded-lg p-2.5 overflow-x-auto whitespace-pre-wrap text-zinc-700 dark:text-zinc-300"
                                        >
                                          {stepErr.command}
                                        </pre>
                                      </div>
                                    )}
                                    {stepErr?.stderr && (
                                      <div>
                                        <div className="text-[10.5px] text-red-500 dark:text-red-400 mb-0.5">
                                          Error Output (stderr)
                                        </div>
                                        <pre
                                          dir="ltr"
                                          className="text-[11px] font-mono bg-red-50/70 dark:bg-red-950/25 border border-red-200/80 dark:border-red-500/30 rounded-lg p-2.5 overflow-x-auto whitespace-pre-wrap text-red-800 dark:text-red-200"
                                        >
                                          {stepErr.stderr}
                                        </pre>
                                      </div>
                                    )}
                                    {stepErr?.stdout && (
                                      <div>
                                        <div className="text-[10.5px] text-zinc-400 mb-0.5">
                                          Output (stdout)
                                        </div>
                                        <pre
                                          dir="ltr"
                                          className="text-[11px] font-mono bg-zinc-50 dark:bg-white/[0.03] border border-zinc-200/70 dark:border-white/[0.06] rounded-lg p-2.5 overflow-x-auto whitespace-pre-wrap text-zinc-700 dark:text-zinc-300"
                                        >
                                          {stepErr.stdout}
                                        </pre>
                                      </div>
                                    )}
                                    {!stepErr?.command && (
                                      <div>
                                        <div className="text-[10.5px] text-zinc-400 mb-0.5">Arguments</div>
                                        <pre
                                          dir="ltr"
                                          className="text-[11px] font-mono bg-zinc-50 dark:bg-white/[0.03] border border-zinc-200/70 dark:border-white/[0.06] rounded-lg p-2.5 overflow-x-auto text-zinc-700 dark:text-zinc-300"
                                        >
                                          {JSON.stringify(step.toolCall.args, null, 2)}
                                        </pre>
                                      </div>
                                    )}
                                    {step.toolCall.result !== undefined && !stepErr?.stderr && (
                                      <div>
                                        <div className="text-[10.5px] text-zinc-400 mb-0.5">Result</div>
                                        <pre
                                          dir="ltr"
                                          className="text-[11px] font-mono bg-zinc-50 dark:bg-white/[0.03] border border-zinc-200/70 dark:border-white/[0.06] rounded-lg p-2.5 overflow-x-auto text-zinc-700 dark:text-zinc-300"
                                        >
                                          {JSON.stringify(step.toolCall.result, null, 2)}
                                        </pre>
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })}

                          {isLiveGroup && activeAction && (
                            <div className="flex items-center gap-2 text-xs py-1 text-zinc-600 dark:text-zinc-300">
                              <span className="font-mono text-[10.5px] text-zinc-400 tabular-nums">
                                {String(block.items.length + 1).padStart(2, '0')}
                              </span>
                              <Loader2 className="w-3 h-3 text-amber-500 animate-spin shrink-0" />
                              <span className="truncate">{activeAction.label}</span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                }

                const item = block.item;
                const isUser = item.role === 'user';
                const isMcpHost = item.role === 'mcp_host';
                const isVoice = item.role === 'voice_transcript';
                const canRetryMessage =
                  isLastBlock && !isActivelyWorking && isRecoverableFailureMessage(item);
                const retryPrompt = canRetryMessage
                  ? findRetryPromptForBlock(timelineBlocks, blockIdx)
                  : null;

                const speakerLabel = isUser
                  ? 'You'
                  : isMcpHost
                    ? item.hostName || 'MCP Host'
                    : isVoice
                      ? item.hostName || 'Voice'
                      : 'OmniDesk';

                return (
                  <article key={item.id} className="group/msg py-4 first:pt-1">
                    <div className="flex items-center justify-between gap-2 text-xs mb-1.5">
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
                      <div className="flex items-center gap-2 shrink-0">
                        {item.text?.trim() && (
                          <button
                            type="button"
                            data-testid="copy-message-btn"
                            onClick={() => void copyTextToClipboard(`msg-${item.id}`, item.text)}
                            title="Copy message"
                            aria-label="Copy message"
                            className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-zinc-900 dark:text-zinc-500 dark:hover:text-zinc-100 transition-colors"
                          >
                            {copiedId === `msg-${item.id}` ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                                <span className="text-emerald-600 dark:text-emerald-400">Copied</span>
                              </>
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                          </button>
                        )}
                        <time className="font-mono text-[11px] text-zinc-400 dark:text-zinc-600 tabular-nums">
                          {item.timestamp.slice(11, 19)}
                        </time>
                      </div>
                    </div>

                    {isUser ? (
                      <div
                        className={`space-y-2 max-w-full flex flex-col ${
                          detectTextDirection(item.text) === 'rtl' ? 'items-end' : 'items-start'
                        }`}
                      >
                        {item.attachments && item.attachments.length > 0 && (
                          <div className="flex flex-wrap gap-2">
                            {item.attachments.map((att) => (
                              <button
                                key={att.id}
                                type="button"
                                onClick={() => setLightboxImage(att)}
                                className="group relative rounded-xl overflow-hidden border border-zinc-200 dark:border-white/[0.12] bg-zinc-50 dark:bg-white/[0.04] hover:border-zinc-400 dark:hover:border-white/[0.28] transition-colors"
                                title={`Inspect ${att.name}`}
                              >
                                <img
                                  src={att.dataUrl}
                                  alt={att.name}
                                  className="h-24 w-auto max-w-[200px] object-cover block"
                                />
                              </button>
                            ))}
                          </div>
                        )}
                        {item.text && (
                          <div className="bg-zinc-100 dark:bg-white/[0.06] rounded-2xl px-4 py-2.5 inline-block max-w-full">
                            <UserMessageText text={item.text} />
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        <FormattedMessageText text={item.text} />
                        {canRetryMessage && (
                          <div
                            data-testid="message-recovery-actions"
                            className="flex flex-wrap items-center gap-2 pt-0.5"
                          >
                            {retryPrompt && (
                              <button
                                type="button"
                                data-testid="retry-task-btn"
                                onClick={() => void onSendMessage(retryPrompt)}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-zinc-900 text-white hover:bg-zinc-700 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200 transition-colors"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>Retry</span>
                              </button>
                            )}
                            <button
                              type="button"
                              data-testid="continue-task-btn"
                              onClick={() =>
                                void onSendMessage(
                                  'Continue from where you left off, using a different approach if the previous step failed.',
                                )
                              }
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-zinc-200 dark:border-white/[0.12] text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/[0.06] transition-colors"
                            >
                              <Play className="w-3 h-3" />
                              <span>Continue differently</span>
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}

              {isActivelyWorking && !trailingLiveStepGroupId && (
                <div className="py-2.5" aria-live="polite" data-testid="chat-thinking-indicator">
                  <div className="flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => setLiveExpanded((v) => !v)}
                      aria-expanded={liveExpanded}
                      className="inline-flex items-center gap-2 text-xs text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 transition-colors py-1 min-w-0 text-left"
                    >
                      {liveExpanded ? (
                        <ChevronDown className="w-3.5 h-3.5 shrink-0 text-zinc-400" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 shrink-0 text-zinc-400" />
                      )}
                      <Loader2 className="w-3.5 h-3.5 shrink-0 text-amber-500 animate-spin" />
                      <span className="font-medium text-zinc-700 dark:text-zinc-200 truncate">
                        {activeAction ? activeAction.label : 'Thinking...'}
                      </span>
                      <span className="text-zinc-300 dark:text-zinc-700" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono text-[11px] text-zinc-400 dark:text-zinc-500 tabular-nums shrink-0">
                        {activeModel || 'Model'}
                        {thinkingSec >= 1 ? ` · ${thinkingSec}s` : ''}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={onAbortAll}
                      className="text-[11px] text-zinc-400 hover:text-red-600 dark:hover:text-red-400 transition-colors shrink-0"
                    >
                      Cancel
                    </button>
                  </div>

                  {liveExpanded && (
                    <div className="mt-2 ml-2 pl-4 border-l border-zinc-200/80 dark:border-white/[0.08] space-y-1 text-xs text-zinc-500 dark:text-zinc-400">
                      {runningActions.length > 0 ? (
                        runningActions.map((act) => (
                          <div key={act.id} className="flex items-center gap-2 py-0.5">
                            <Loader2 className="w-3 h-3 text-amber-500 animate-spin shrink-0" />
                            <span>{act.label}</span>
                            <span className="font-mono text-[11px] text-zinc-400">
                              {act.toolName}
                            </span>
                          </div>
                        ))
                      ) : (
                        <div className="py-0.5">
                          Planning next step with {activeModel || 'active model'}...
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
              <div ref={endRef} />
            </div>
          </div>
          </>
        )}

        {/* Whisper-Quiet Collapsed Floating Capsule (hidden when native OS capsule is active) */}
        {showFloatingPill && (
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
        )}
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

      {/* Multi-line + Screenshot Rounded Composer */}
      <div className="px-5 sm:px-8 pt-2 pb-5 bg-white dark:bg-[#09090B]">
        <div className="relative max-w-2xl mx-auto">
          {(liveScreenActive || (liveActive && (liveStatus || liveToolStatus))) && (
            <div
              data-testid="live-session-status-line"
              className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-sky-600 dark:text-sky-400 px-2 pb-1.5"
            >
              {liveStatus && <span>{liveStatus}</span>}
              {liveScreenActive && (
                <span className="font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
                  {screenStats
                    ? `Live Screen (${screenStats.resolution}) · ${screenStats.framesSent} sent / ${screenStats.framesSkipped} skipped${screenStats.savedTokens > 0 ? ` · ~${screenStats.savedTokens} tok saved` : ''}`
                    : 'Waiting for the first screen frame…'}
                </span>
              )}
              {liveToolStatus && (
                <span className="font-mono text-amber-600 dark:text-amber-400">
                  {liveToolStatus}
                </span>
              )}
            </div>
          )}
          {attachmentNotice && (
            <p className="text-[11px] text-amber-600 dark:text-amber-400 px-2 pb-1.5">
              {attachmentNotice}
            </p>
          )}

          <input
            ref={fileInputRef}
            data-testid="console-screenshot-input"
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            multiple
            className="hidden"
            onChange={handleFileInputChange}
          />

          <form
            onSubmit={handleSubmit}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOverComposer(true);
            }}
            onDragLeave={() => setDragOverComposer(false)}
            onDrop={handleComposerDrop}
            className={`rounded-2xl bg-zinc-50 dark:bg-white/[0.04] border px-3 pt-2.5 pb-2 shadow-xs transition-colors ${
              dragOverComposer
                ? 'border-indigo-500/80 bg-indigo-50/40 dark:bg-indigo-500/10'
                : 'border-zinc-200/90 dark:border-white/[0.09] focus-within:border-zinc-400 dark:focus-within:border-white/[0.22]'
            }`}
          >
            {attachments.length > 0 && (
              <div
                data-testid="composer-attachments-strip"
                className="flex flex-wrap items-center gap-2 pb-2 mb-1.5 border-b border-zinc-200/70 dark:border-white/[0.07]"
              >
                {attachments.map((att) => (
                  <div
                    key={att.id}
                    className="group relative flex items-center gap-2 pr-2 rounded-xl border border-zinc-200/90 dark:border-white/[0.12] bg-white dark:bg-[#111114] overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => setLightboxImage(att)}
                      className="block shrink-0"
                      title={`Preview ${att.name}`}
                    >
                      <img
                        src={att.dataUrl}
                        alt={att.name}
                        className="w-11 h-11 object-cover block"
                      />
                    </button>
                    <span className="text-[11px] text-zinc-600 dark:text-zinc-300 max-w-[120px] truncate">
                      {att.name}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setAttachments((prev) => prev.filter((item) => item.id !== att.id))
                      }
                      aria-label={`Remove ${att.name}`}
                      className="p-0.5 rounded-full text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 dark:hover:text-white dark:hover:bg-white/10 transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <label htmlFor="console-prompt-input" className="sr-only">
              Ask OmniDesk anything
            </label>
            <textarea
              ref={textareaRef}
              id="console-prompt-input"
              dir={composerDir}
              rows={1}
              value={composerValue}
              onChange={(e) => onComposerChange(e.target.value)}
              onKeyDown={handleComposerKeyDown}
              onPaste={handleComposerPaste}
              placeholder="Ask OmniDesk anything... (Alt+Enter or Shift+Enter for new line, paste or drop screenshots)"
              className="w-full resize-none bg-transparent px-1 py-0.5 text-sm leading-relaxed text-start [unicode-bidi:plaintext] text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none max-h-44 overflow-y-auto"
            />

            <div className="flex items-center justify-between gap-2 pt-1.5 mt-1 border-t border-zinc-200/50 dark:border-white/[0.06]">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={onToggleInspector}
                  aria-label="Toggle Inspector"
                  aria-expanded={inspectorOpen}
                  title="Toggle Desktop & Server Inspector (Ctrl+I)"
                  className={`w-7 h-7 rounded-full inline-flex items-center justify-center transition-colors shrink-0 ${
                    inspectorOpen
                      ? 'bg-zinc-900 text-white dark:bg-white/[0.14] dark:text-white'
                      : 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/60 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-white/[0.06]'
                  }`}
                >
                  <PanelRight className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  data-testid="console-attach-screenshot-btn"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={attachments.length >= MAX_CHAT_ATTACHMENTS}
                  aria-label="Upload screenshot"
                  title="Upload screenshot (or paste with Ctrl+V / drag & drop)"
                  className="h-7 px-2 rounded-full inline-flex items-center gap-1 text-[11px] font-medium text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/60 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-white/[0.06] disabled:opacity-35 transition-colors shrink-0"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Screenshot</span>
                </button>
              </div>

              <div className="flex items-center gap-1">
                <span className="hidden md:inline text-[10.5px] text-zinc-400 dark:text-zinc-500 pr-1.5 select-none">
                  Alt+Enter · new line
                </span>

                <button
                  type="button"
                  data-testid="composer-voice-toggle"
                  onClick={onToggleLiveVoice}
                  disabled={!liveActive && (arbiter.hardStopped || arbiter.activeController === 'mcp_host')}
                  aria-label={
                    liveActive
                      ? voiceMode === 'local_asr'
                        ? 'Stop local voice command'
                        : 'Stop Live Voice session'
                      : voiceMode === 'local_asr'
                        ? 'Start local voice command'
                        : 'Start Live Voice session (AI muted by default)'
                  }
                  aria-pressed={liveActive}
                  title={
                    liveActive
                      ? voiceMode === 'local_asr'
                        ? 'Local voice listening (click to transcribe)'
                        : `Live Voice ON (${idleRemainingSec}s · ${outputMuted ? 'AI muted' : 'AI voice on'})`
                      : voiceMode === 'local_asr'
                        ? 'Start local Whisper voice command'
                        : outputMuted
                          ? 'Start Live Voice (AI voice muted by default — click to talk)'
                          : 'Start Live Voice session'
                  }
                  className={`h-7 rounded-full inline-flex items-center justify-center gap-1 text-xs font-medium transition-colors shrink-0 disabled:opacity-35 disabled:cursor-not-allowed ${
                    liveActive
                      ? 'px-2 bg-sky-500/15 text-sky-600 dark:text-sky-400'
                      : 'w-7 text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/60 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-white/[0.06]'
                  }`}
                >
                  {voicePending ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : liveActive ? (
                    <MicOff className="w-3.5 h-3.5" />
                  ) : (
                    <Mic className="w-3.5 h-3.5" />
                  )}
                  {liveActive && voiceMode !== 'local_asr' && (
                    <span className="font-mono text-[11px]">{idleRemainingSec}s</span>
                  )}
                </button>

                {liveActive && onToggleOutputMute && (
                  <button
                    type="button"
                    data-testid="composer-ai-mute-toggle"
                    onClick={onToggleOutputMute}
                    aria-label={outputMuted ? 'Unmute AI voice output' : 'Mute AI voice output'}
                    aria-pressed={Boolean(outputMuted)}
                    title={
                      outputMuted
                        ? 'AI voice muted — listening and control stay active (click to unmute)'
                        : 'Mute AI voice output while keeping Live Voice running'
                    }
                    className={`w-7 h-7 rounded-full inline-flex items-center justify-center transition-colors shrink-0 ${
                      outputMuted
                        ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                        : 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/60 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    {outputMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                  </button>
                )}

                {onToggleLiveScreen && (
                  <button
                    type="button"
                    data-testid="live-screen-toggle"
                    onClick={onToggleLiveScreen}
                    disabled={!liveScreenActive && (noVision || arbiter.hardStopped)}
                    aria-label={
                      liveScreenActive
                        ? 'Stop diff-gated Live Screen stream'
                        : 'Start diff-gated Live Screen stream'
                    }
                    aria-pressed={liveScreenActive}
                    title={
                      noVision
                        ? 'Live Screen disabled (NO_VISION privacy mode active)'
                        : liveScreenActive
                          ? 'Live Screen ON — diff-gated 1 FPS (click to stop)'
                          : 'Start Live Screen (diff-gated 1 FPS · 0 tokens on unchanged frames)'
                    }
                    className={`w-7 h-7 rounded-full inline-flex items-center justify-center transition-colors shrink-0 disabled:opacity-35 disabled:cursor-not-allowed ${
                      liveScreenActive
                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                        : 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/60 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    {liveScreenActive ? (
                      <MonitorOff className="w-3.5 h-3.5" />
                    ) : (
                      <Monitor className="w-3.5 h-3.5" />
                    )}
                  </button>
                )}

                {sending ? (
                  <button
                    type="button"
                    onClick={onAbortAll}
                    aria-label="Stop response"
                    title="Stop current response"
                    className="w-7 h-7 rounded-full bg-red-600 text-white hover:bg-red-500 inline-flex items-center justify-center transition-colors shrink-0"
                  >
                    <Square className="w-3 h-3 fill-current" />
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={!composerValue.trim() && attachments.length === 0}
                    aria-label="Send"
                    className="w-7 h-7 rounded-full bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white disabled:opacity-25 disabled:cursor-not-allowed inline-flex items-center justify-center transition-colors shrink-0"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          </form>
        </div>
      </div>

      {/* Screenshot Lightbox Modal */}
      {lightboxImage && (
        <div
          role="dialog"
          aria-label={`Screenshot preview ${lightboxImage.name}`}
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-6"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-4xl max-h-[85vh] rounded-2xl overflow-hidden bg-zinc-950 border border-white/15 shadow-2xl flex flex-col"
          >
            <div className="flex items-center justify-between gap-4 px-4 py-2.5 border-b border-white/10 text-xs text-zinc-200">
              <span className="truncate font-mono">{lightboxImage.name}</span>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                aria-label="Close preview"
                className="p-1 rounded-full text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={lightboxImage.dataUrl}
              alt={lightboxImage.name}
              className="max-h-[75vh] w-auto object-contain block"
            />
          </div>
        </div>
      )}
    </section>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  Check,
  ChevronDown,
  Compass,
  ImagePlus,
  Loader2,
  Maximize2,
  Mic,
  MicOff,
  Monitor,
  Moon,
  Pause,
  Play,
  Radio,
  Search,
  Settings,
  SlidersHorizontal,
  Smartphone,
  Square,
  Sun,
  Volume2,
  VolumeX,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import type {
  AiCursorEvent,
  ArbiterState,
  ChatImageAttachment,
  ChatStreamItem,
  ControlTarget,
  ControlTargetState,
  HostOperatingMode,
  LiveActionStep,
  ProviderId,
  SafetyPolicy,
} from '../../shared/types.ts';
import { formatDurationCompact } from '../../shared/action-stream.ts';
import {
  chooseBestCapsulePosition,
  clampCapsulePosition,
  snapDraggedPosition,
  type CapsulePoint,
  type CapsuleRect,
} from '../../shared/capsule-placement.ts';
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
import { resolveRunningModelLabel } from '../../shared/task-lifecycle.ts';
import {
  DEFAULT_GOOGLE_LIVE_MODEL,
  partitionGoogleModels,
} from '../../shared/google-models.ts';
import { useProviders } from '../context/ProviderContext.tsx';
import type { LiveControls } from './ControlStrip.tsx';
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

const MICRO_WIDTH = 360;
const MICRO_HEIGHT = 40;
const MARGIN = { top: 14, right: 14, bottom: 14, left: 14 };

interface MinimizedCapsuleProps {
  live: LiveControls;
  arbiter: ArbiterState;
  messages: ChatStreamItem[];
  recentActions: LiveActionStep[];
  lastAiCursor?: AiCursorEvent | null;
  coSupportCursor?: boolean;
  controlTarget?: ControlTargetState;
  liveModel?: string;
  liveStatus?: string | null;
  sending: boolean;
  theme: ThemeMode;
  composerValue: string;
  onComposerChange: (val: string) => void;
  onSendMessage: (text: string, attachments?: ChatImageAttachment[]) => Promise<void>;
  onSwapControlTarget?: (target: ControlTarget) => void;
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

function collectDomObstacles(selfNode: HTMLElement | null): CapsuleRect[] {
  if (typeof document === 'undefined') return [];
  const selectors = [
    'header',
    'footer',
    'textarea',
    '[data-testid="chat-composer"]',
    '[data-testid="session-context-strip"]',
    '[role="dialog"]',
  ];
  const rects: CapsuleRect[] = [];
  for (const sel of selectors) {
    const els = document.querySelectorAll<HTMLElement>(sel);
    for (const el of els) {
      if (selfNode && selfNode.contains(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 16 || r.height < 16) continue;
      rects.push({ x: r.left, y: r.top, width: r.width, height: r.height });
    }
  }
  return rects;
}

/**
 * Ultra-compact, draggable, smart empty-area floating micro-capsule.
 *
 * - Default state is a 36px-tall single-row live activity ticker showing the
 *   exact action happening right now with a kinetic indicator.
 * - Automatically scans viewport obstacles & active AI cursor focus points and
 *   glides smoothly (compositor translate3d) into the emptiest area on screen.
 * - Freely draggable anywhere with gentle edge snapping; clicking expands a
 *   compact inline voice/chat & controls drawer without leaving the page.
 */
export function MinimizedCapsule({
  live,
  arbiter,
  messages,
  recentActions,
  lastAiCursor,
  controlTarget,
  liveModel,
  liveStatus,
  sending,
  theme,
  composerValue,
  onComposerChange,
  onSendMessage,
  onSwapControlTarget,
  onToggleTheme,
  onExpandConsole,
  onOpenSettings,
  onTogglePauseHost,
  onAbortAll,
  onHardStop,
  onResumeHardStop,
  onChangeSafetyPolicy,
  onResolveConfirmation,
  onRespondPauseUser,
}: MinimizedCapsuleProps) {
  const {
    state: providerState,
    liveOnly,
    selectModel,
    selectLiveModel,
    setLiveOnly,
  } = useProviders();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [openMenu, setOpenMenu] = useState<'none' | 'models' | 'controls'>('none');
  const [modelQuery, setModelQuery] = useState('');
  const [attachments, setAttachments] = useState<ChatImageAttachment[]>([]);
  const [dragging, setDragging] = useState(false);
  const [userPinned, setUserPinned] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const pillRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);

  const [pos, setPos] = useState<CapsulePoint>(() => {
    if (typeof window === 'undefined') return { x: 16, y: 68 };
    const width = Math.min(MICRO_WIDTH, window.innerWidth - 28);
    return {
      x: Math.max(MARGIN.left, window.innerWidth - width - MARGIN.right),
      y: 68,
    };
  });
  const posRef = useRef(pos);
  posRef.current = pos;

  const getCapsuleSize = useCallback(() => {
    const rect = pillRef.current?.getBoundingClientRect();
    const w = rect && rect.width > 80 ? Math.round(rect.width) : Math.min(MICRO_WIDTH, (typeof window !== 'undefined' ? window.innerWidth : 1280) - 24);
    const h = rect && rect.height > 20 ? Math.round(rect.height) : MICRO_HEIGHT;
    return { width: w, height: h };
  }, []);

  const recomputeEmptySpot = useCallback(
    (forceUnpin = false) => {
      if (typeof window === 'undefined') return;
      const workArea: CapsuleRect = {
        x: 0,
        y: 0,
        width: window.innerWidth,
        height: window.innerHeight,
      };
      const capsuleSize = getCapsuleSize();
      const obstacles = collectDomObstacles(rootRef.current);
      const focusPoints: CapsulePoint[] = [];
      if (lastAiCursor && typeof lastAiCursor.x === 'number' && typeof lastAiCursor.y === 'number') {
        // Map cursor coordinates cleanly into current viewport if in range
        if (
          lastAiCursor.x >= 0 &&
          lastAiCursor.x <= window.innerWidth &&
          lastAiCursor.y >= 0 &&
          lastAiCursor.y <= window.innerHeight
        ) {
          focusPoints.push({ x: lastAiCursor.x, y: lastAiCursor.y });
        }
      }

      const next = chooseBestCapsulePosition({
        workArea,
        capsuleSize,
        margin: MARGIN,
        currentPos: posRef.current,
        userPinned: forceUnpin ? false : userPinned,
        obstacles,
        focusPoints,
        focusClearance: 132,
      });

      if (forceUnpin) {
        setUserPinned(false);
      }
      setPos({ x: next.x, y: next.y });
    },
    [getCapsuleSize, lastAiCursor, userPinned],
  );

  // Initial empty-area float & responsive viewport tracking
  useEffect(() => {
    const raf = window.requestAnimationFrame(() => recomputeEmptySpot(false));
    const onResize = () => {
      setPos((prev) =>
        clampCapsulePosition(
          prev,
          { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight },
          getCapsuleSize(),
          MARGIN,
        ),
      );
      if (!userPinned) {
        recomputeEmptySpot(false);
      }
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
    };
  }, [getCapsuleSize, recomputeEmptySpot, userPinned]);

  // Smoothly dodge whenever AI cursor moves near the floating capsule
  useEffect(() => {
    if (!lastAiCursor || dragging) return;
    recomputeEmptySpot(false);
  }, [lastAiCursor, dragging, recomputeEmptySpot]);

  // Close expanded drawer/popover on outside click
  useEffect(() => {
    const onDocDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpenMenu('none');
        setDrawerOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, []);

  const isBusy =
    sending ||
    arbiter.activeController !== 'idle' ||
    arbiter.overlayState !== 'idle' ||
    recentActions.some((a) => a.status === 'running');

  const activeTarget = controlTarget?.activeTarget ?? 'pc';
  const effectiveLiveModel = liveModel || DEFAULT_GOOGLE_LIVE_MODEL;
  const isGoogleActive = providerState?.activeProvider === 'google';
  const isLiveBadgeVisible = Boolean(
    isGoogleActive && (live.voice || live.voicePending || liveOnly || live.liveOnly),
  );
  const runningModel = resolveRunningModelLabel({
    liveActive: isLiveBadgeVisible,
    liveModel: effectiveLiveModel,
    activeModel: providerState?.activeModel,
    fallbackModel: 'gemini-2.5-flash',
  });

  const latestSteps = recentActions.slice(-3);
  const activeStep = useMemo(() => {
    const running = [...recentActions].reverse().find((a) => a.status === 'running');
    if (running) return running;
    return recentActions.length > 0 ? recentActions[recentActions.length - 1] : null;
  }, [recentActions]);

  const lastAssistant = useMemo(
    () =>
      [...messages]
        .reverse()
        .find((m) => m.role === 'assistant' && m.text.trim()),
    [messages],
  );

  // Real-time ultra-concise live ticker caption (only while actively running, listening, confirming, or stopped)
  const liveTicker = useMemo(() => {
    if (arbiter.hardStopped) {
      return { key: 'stopped', text: 'Stopped', meta: '' };
    }
    if (arbiter.pendingConfirmation) {
      return { key: `confirm-${arbiter.pendingConfirmation.id}`, text: 'Confirm action…', meta: '' };
    }
    if (isBusy) {
      if (activeStep && activeStep.status === 'running' && activeStep.toolName !== 'model_fallback') {
        return {
          key: `${activeStep.id}-${activeStep.status}`,
          text: activeStep.label || activeStep.toolName,
          meta:
            typeof activeStep.durationMs === 'number'
              ? formatDurationCompact(activeStep.durationMs)
              : '',
        };
      }
      return { key: 'working', text: 'Working…', meta: '' };
    }
    if (live.voicePending) {
      return { key: 'voice-conn', text: 'Connecting…', meta: '' };
    }
    if (live.voice) {
      return {
        key: `voice-${liveStatus || 'listen'}`,
        text: liveStatus || 'Listening…',
        meta: '',
      };
    }
    return null;
  }, [
    activeStep,
    arbiter.hardStopped,
    arbiter.pendingConfirmation,
    isBusy,
    live.voice,
    live.voicePending,
    liveStatus,
  ]);

  const handleSubmit = async () => {
    const trimmed = composerValue.trim();
    if ((!trimmed && attachments.length === 0) || isBusy) return;
    const toSend = attachments;
    setAttachments([]);
    await onSendMessage(trimmed, toSend.length > 0 ? toSend : undefined);
  };

  const handleAddFiles = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (list.length === 0) return;
    const { added } = await readImageFilesToAttachments(list, attachments.length);
    if (added.length > 0) {
      setAttachments((prev) => [...prev, ...added].slice(0, MAX_CHAT_ATTACHMENTS));
    }
  };

  // Drag handlers on the micro-capsule body
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, input, textarea, select')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      originX: posRef.current.x,
      originY: posRef.current.y,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;
    if (!drag.moved && Math.hypot(dx, dy) > 5) {
      drag.moved = true;
      setDragging(true);
    }
    if (!drag.moved) return;
    const clamped = clampCapsulePosition(
      { x: drag.originX + dx, y: drag.originY + dy },
      { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight },
      getCapsuleSize(),
      MARGIN,
    );
    setPos(clamped);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragStateRef.current = null;
    if (drag.moved) {
      setDragging(false);
      setUserPinned(true);
      const snapped = snapDraggedPosition(
        posRef.current,
        { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight },
        getCapsuleSize(),
        MARGIN,
        24,
      );
      setPos(snapped);
    } else {
      // Clean click on capsule body toggles the compact inline drawer
      setDrawerOpen((open) => {
        if (open) setOpenMenu('none');
        return !open;
      });
    }
  };

  // Auto-choose whether drawer opens below or above based on vertical half of screen
  const viewportH = typeof window !== 'undefined' ? window.innerHeight : 900;
  const viewportW = typeof window !== 'undefined' ? window.innerWidth : 1440;
  const openUpward = pos.y > viewportH * 0.52;
  const alignRight = pos.x + MICRO_WIDTH / 2 > viewportW / 2;

  const hasUrgentCard = Boolean(arbiter.pendingConfirmation || arbiter.pauseForUser);

  return (
    <div
      ref={rootRef}
      data-testid="minimized-capsule-shell"
      data-dragging={dragging ? 'true' : 'false'}
      data-pinned={userPinned ? 'true' : 'false'}
      style={{
        transform: `translate3d(${pos.x}px, ${pos.y}px, 0)`,
        transition: dragging
          ? 'none'
          : 'transform 420ms cubic-bezier(0.22, 1, 0.36, 1)',
      }}
      className="fixed top-0 left-0 z-50 pointer-events-auto select-none will-change-transform"
    >
      <div className="relative flex flex-col">
        {/* Ultra-Small Single-Row Live Activity Micro-Capsule */}
        <div
          ref={pillRef}
          data-testid="minimal-voice-chat-box"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          title={`Drag to move · Click for voice/chat · ${runningModel}`}
          className={`h-10 w-[360px] max-w-[calc(100vw-24px)] rounded-full border bg-white/95 dark:bg-[#111317]/95 backdrop-blur-xl shadow-[0_8px_24px_rgba(0,0,0,0.12)] dark:shadow-[0_10px_28px_rgba(0,0,0,0.48)] pl-2.5 pr-1.5 flex items-center gap-2 touch-none ${
            dragging ? 'cursor-grabbing scale-[1.02]' : 'cursor-grab'
          } ${
            arbiter.hardStopped
              ? 'border-rose-500/45'
              : isBusy || live.voice
                ? 'border-sky-500/40 omnidesk-capsule-glow-active'
                : 'border-zinc-200/90 dark:border-zinc-800/90'
          } transition-[box-shadow,border-color,transform] duration-150`}
        >
          {/* Real-Time Kinetic Activity Indicator */}
          <div className="w-4 h-4 flex items-center justify-center shrink-0" aria-hidden="true">
            {arbiter.hardStopped ? (
              <XCircle className="w-3.5 h-3.5 text-rose-500" />
            ) : isBusy ? (
              <Loader2 className="w-3.5 h-3.5 text-sky-500 animate-spin" />
            ) : live.voice || live.voicePending ? (
              <span className="inline-flex items-end gap-[2px] h-3">
                <span className="w-[2px] h-3 rounded-full bg-emerald-500 origin-bottom animate-wave-bar-1" />
                <span className="w-[2px] h-3 rounded-full bg-emerald-500 origin-bottom animate-wave-bar-2" />
                <span className="w-[2px] h-3 rounded-full bg-emerald-500 origin-bottom animate-wave-bar-3" />
              </span>
            ) : (
              <span className="w-2 h-2 rounded-full bg-zinc-400 dark:bg-zinc-500" />
            )}
          </div>

          {/* Direct Inline Text Chat (no expand required) */}
          <div
            data-testid="voice-box-activity-stream"
            className="flex-1 min-w-0 flex items-center gap-1.5 overflow-hidden"
          >
            {liveTicker && !composerValue.trim() ? (
              <span
                key={liveTicker.key}
                className="text-[12px] font-medium text-zinc-900 dark:text-zinc-100 truncate animate-ticker-in flex-1"
              >
                {liveTicker.text}
                {liveTicker.meta ? (
                  <span className="ml-1.5 text-[10px] font-mono tabular-nums text-zinc-400 dark:text-zinc-500">
                    {liveTicker.meta}
                  </span>
                ) : null}
              </span>
            ) : (
              <input
                type="text"
                value={composerValue}
                onChange={(e) => onComposerChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSubmit();
                  }
                }}
                placeholder="Ask OmniDesk…"
                aria-label="Ask OmniDesk"
                className="w-full min-w-0 bg-transparent border-0 outline-none text-[12px] text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500"
              />
            )}
          </div>

          {/* Contextual Micro Action Buttons (Stop / Send / Mic + Controls + Expand) */}
          <div className="flex items-center gap-0.5 shrink-0">
            {isBusy ? (
              <button
                type="button"
                onClick={onAbortAll}
                aria-label="Stop active task"
                title="Stop active task"
                className="w-6 h-6 rounded-full bg-rose-500 text-white flex items-center justify-center hover:bg-rose-600 transition-colors"
              >
                <Square className="w-2.5 h-2.5 fill-current" />
              </button>
            ) : composerValue.trim() ? (
              <button
                type="button"
                onClick={() => void handleSubmit()}
                aria-label="Send message"
                title="Send message"
                className="w-6 h-6 rounded-full bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 flex items-center justify-center hover:opacity-90 transition-opacity"
              >
                <ArrowUp className="w-3 h-3" />
              </button>
            ) : (
              <button
                type="button"
                onClick={live.toggleVoice}
                aria-label={live.voice ? 'Stop voice' : 'Start voice'}
                title={live.voice ? 'Stop Live Voice' : 'Start Live Voice'}
                className={`w-6 h-6 rounded-full flex items-center justify-center transition-colors ${
                  live.voice || live.voicePending
                    ? 'bg-rose-500 text-white'
                    : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                }`}
              >
                {live.voice ? <MicOff className="w-3 h-3" /> : <Mic className="w-3 h-3" />}
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                setDrawerOpen((open) => {
                  if (open) {
                    setOpenMenu('none');
                    return false;
                  }
                  if (latestSteps.length === 0 && !isBusy) {
                    setOpenMenu('models');
                  }
                  return true;
                })
              }
              aria-label="Capsule activity and controls"
              title="Activity & Controls"
              className="w-6 h-6 rounded-full flex items-center justify-center text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
            >
              <ChevronDown className="w-3 h-3" />
            </button>
            <button
              type="button"
              data-testid="expand-console-btn"
              onClick={onExpandConsole}
              aria-label="Maximize to full console"
              title="Maximize to full console"
              className="w-6 h-6 rounded-full flex items-center justify-center text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
            >
              <Maximize2 className="w-3 h-3" />
            </button>
            <button
              type="button"
              data-testid="close-capsule-btn"
              onClick={() => {
                setOpenMenu('none');
                setDrawerOpen(false);
                onExpandConsole();
              }}
              aria-label="Close capsule"
              title="Close capsule"
              className="w-6 h-6 rounded-full flex items-center justify-center text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        </div>

        {/* Floating Expandable Mini-Drawer (Opens cleanly above or below capsule) */}
        {(drawerOpen || hasUrgentCard) && (
          <div
            data-testid="capsule-expanded-drawer"
            className={`absolute ${openUpward ? 'bottom-full mb-2' : 'top-full mt-2'} ${
              alignRight ? 'right-0' : 'left-0'
            } w-[296px] max-w-[calc(100vw-24px)] flex flex-col gap-1.5 animate-panel-rise`}
          >
            {/* Pending Confirmation / Pause-for-User prompt */}
            {arbiter.pendingConfirmation && (
              <div className="rounded-2xl border border-amber-500/30 bg-white/98 dark:bg-[#14161b]/98 p-3 shadow-xl">
                <p className="text-xs font-medium text-zinc-900 dark:text-zinc-100">
                  {arbiter.pendingConfirmation.summary || arbiter.pendingConfirmation.riskReason}
                </p>
                <div className="mt-2 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => onResolveConfirmation(arbiter.pendingConfirmation!.id, false)}
                    className="px-2.5 py-1 rounded-lg text-xs text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  >
                    Deny
                  </button>
                  <button
                    type="button"
                    onClick={() => onResolveConfirmation(arbiter.pendingConfirmation!.id, true)}
                    className="px-2.5 py-1 rounded-lg text-xs font-medium bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                  >
                    Approve
                  </button>
                </div>
              </div>
            )}

            {arbiter.pauseForUser && (
              <PauseForUserCard
                pauseState={arbiter.pauseForUser}
                onRespond={onRespondPauseUser}
              />
            )}

            {drawerOpen && (
              <div className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800/90 bg-white/98 dark:bg-[#111317]/98 shadow-2xl backdrop-blur-xl overflow-hidden">
                {/* Compact Header: Model + Target + Auto-Float + Controls */}
                <div className="flex items-center justify-between gap-1.5 px-2.5 py-1.5 border-b border-zinc-100 dark:border-zinc-800/80">
                  <div className="flex items-center gap-1 min-w-0">
                    <button
                      type="button"
                      data-testid="voice-box-running-model"
                      onClick={() => setOpenMenu((m) => (m === 'models' ? 'none' : 'models'))}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-900 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 px-1.5 py-0.5 rounded-lg truncate max-w-[168px] transition-colors"
                      title={`Current model: ${runningModel}`}
                    >
                      {isLiveBadgeVisible && (
                        <Zap className="w-3 h-3 text-emerald-500 shrink-0" />
                      )}
                      <span className="truncate">{runningModel}</span>
                      <ChevronDown className="w-3 h-3 text-zinc-400 shrink-0" />
                    </button>
                    {onSwapControlTarget && (
                      <button
                        type="button"
                        onClick={() =>
                          onSwapControlTarget(activeTarget === 'phone' ? 'pc' : 'phone')
                        }
                        className={`text-[11px] font-medium px-1.5 py-0.5 rounded-md transition-colors ${
                          activeTarget === 'phone'
                            ? 'text-teal-600 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/30'
                            : 'text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                        }`}
                        title="Switch target device"
                      >
                        {activeTarget === 'phone' ? 'Phone' : 'PC'}
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-0.5 shrink-0">
                    {userPinned && (
                      <button
                        type="button"
                        data-testid="capsule-auto-float-btn"
                        onClick={() => recomputeEmptySpot(true)}
                        aria-label="Float to empty area"
                        title="Float to empty area"
                        className="p-1 rounded-lg text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
                      >
                        <Compass className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setOpenMenu((m) => (m === 'controls' ? 'none' : 'controls'))}
                      aria-label="Quick controls"
                      title="Quick controls"
                      className={`p-1 rounded-lg transition-colors ${
                        openMenu === 'controls'
                          ? 'bg-zinc-100 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100'
                          : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                      }`}
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setOpenMenu('none');
                        setDrawerOpen(false);
                      }}
                      aria-label="Collapse capsule"
                      title="Collapse"
                      className="p-1 rounded-lg text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Inline Quick Model Switcher */}
                {openMenu === 'models' && providerState && (() => {
                  const q = modelQuery.trim().toLowerCase();
                  const matches = (id: string, label: string, extra = '') =>
                    !q ||
                    id.toLowerCase().includes(q) ||
                    label.toLowerCase().includes(q) ||
                    extra.toLowerCase().includes(q);
                  const googleProv = providerState.providers.google;
                  const googlePartition = googleProv
                    ? partitionGoogleModels(googleProv.models, {
                        includeSpecializedDefaults: true,
                      })
                    : null;
                  const filteredLiveModels = (googlePartition?.liveModels ?? []).filter((m) =>
                    matches(m.id, m.label, `${m.tags.join(' ')} live api voice`),
                  );
                  const orderedProviders = [...PROVIDER_ORDER].sort((a, b) => {
                    if (a === providerState.activeProvider && b !== providerState.activeProvider)
                      return -1;
                    if (b === providerState.activeProvider && a !== providerState.activeProvider)
                      return 1;
                    return 0;
                  });
                  const agentRows = orderedProviders.flatMap((pid) => {
                    const prov = providerState.providers[pid];
                    if (!prov) return [];
                    const sourceModels =
                      pid === 'google' && googlePartition
                        ? googlePartition.agentModels
                        : prov.models;
                    const filtered = sourceModels.filter((m) =>
                      matches(m.id, m.label, `${m.tags.join(' ')} ${prov.name} ${prov.badge}`),
                    );
                    const cap = q ? filtered.length : 16;
                    return filtered.slice(0, cap).map((m) => ({ pid, prov, model: m }));
                  });
                  const showLiveSection =
                    Boolean(googleProv) &&
                    (!q ||
                      filteredLiveModels.length > 0 ||
                      matches('gemini live only', 'live', 'auto failover'));

                  return (
                    <div className="border-b border-zinc-100 dark:border-zinc-800/80">
                      <div className="px-2 py-1.5 border-b border-zinc-100 dark:border-zinc-800/70 flex items-center gap-1.5">
                        <div className="relative flex-1 min-w-0">
                          <Search className="w-3 h-3 text-zinc-400 absolute left-2 top-1.5" />
                          <input
                            type="text"
                            value={modelQuery}
                            onChange={(e) => setModelQuery(e.target.value)}
                            placeholder="Filter models…"
                            aria-label="Filter capsule models"
                            className="w-full rounded-md bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 pl-6 pr-2 py-1 text-[11px] text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 outline-none focus:border-sky-500/60"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setOpenMenu('none');
                            setDrawerOpen(false);
                            onOpenSettings();
                          }}
                          title="Model settings"
                          aria-label="Model settings"
                          className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 shrink-0"
                        >
                          <Settings className="w-3 h-3" />
                        </button>
                      </div>

                      <div className="px-2 py-1.5 max-h-56 overflow-y-auto space-y-0.5">
                        {showLiveSection && (
                          <div className="pb-1">
                            <div className="px-1.5 py-1 flex items-center justify-between text-[9.5px] font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                              <span className="inline-flex items-center gap-1">
                                <Radio className="w-2.5 h-2.5" />
                                Live API
                              </span>
                              <span>{liveOnly ? 'ON' : 'OFF'}</span>
                            </div>
                            {(!q || matches('gemini live only', 'live', 'auto failover')) && (
                              <button
                                type="button"
                                aria-pressed={liveOnly}
                                onClick={() => void setLiveOnly(!liveOnly)}
                                className={`w-full mb-0.5 px-2 py-1 rounded-lg border text-[11px] flex items-center justify-between gap-2 transition-colors ${
                                  liveOnly
                                    ? 'border-sky-500/40 bg-sky-50/80 dark:bg-sky-950/35 text-zinc-900 dark:text-zinc-100'
                                    : 'border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-900/50 text-zinc-700 dark:text-zinc-300'
                                }`}
                              >
                                <span className="inline-flex items-center gap-1 font-medium">
                                  <Zap
                                    className={`w-3 h-3 ${
                                      liveOnly
                                        ? 'text-sky-600 dark:text-sky-400'
                                        : 'text-zinc-400'
                                    }`}
                                  />
                                  Gemini Live Only
                                </span>
                                <span
                                  className={`rounded-full px-1.5 py-0.5 text-[9.5px] font-semibold ${
                                    liveOnly
                                      ? 'bg-sky-600 text-white'
                                      : 'bg-zinc-200/80 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300'
                                  }`}
                                >
                                  {liveOnly ? 'ON' : 'OFF'}
                                </span>
                              </button>
                            )}
                            {filteredLiveModels.map((m) => {
                              const isCurrent = m.id === effectiveLiveModel;
                              return (
                                <button
                                  key={`live:${m.id}`}
                                  type="button"
                                  onClick={async () => {
                                    await selectLiveModel(m.id);
                                    if (!liveOnly) await setLiveOnly(true);
                                    setOpenMenu('none');
                                  }}
                                  className={`w-full flex items-center justify-between gap-2 px-2 py-1 rounded-lg text-left text-xs transition-colors ${
                                    isCurrent
                                      ? 'bg-emerald-50/80 dark:bg-emerald-500/[0.1] text-zinc-900 dark:text-zinc-100 font-medium'
                                      : 'text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/60'
                                  }`}
                                >
                                  <span className="flex items-center gap-1.5 min-w-0">
                                    <span className="w-3 shrink-0 text-emerald-600 dark:text-emerald-400">
                                      {isCurrent && <Check className="w-3 h-3" />}
                                    </span>
                                    <span className="truncate text-[11px]">{m.label || m.id}</span>
                                  </span>
                                  <span className="text-[10px] text-emerald-600 dark:text-emerald-400 shrink-0">
                                    Live
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {agentRows.length > 0 && (
                          <div>
                            <div className="px-1.5 py-1 text-[9.5px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
                              Chat &amp; Computer Use
                            </div>
                            {agentRows.map(({ pid, prov, model: m }) => {
                              const isCurrent =
                                providerState.activeProvider === pid &&
                                providerState.activeModel === m.id;
                              return (
                                <button
                                  key={`${pid}:${m.id}`}
                                  type="button"
                                  onClick={async () => {
                                    await selectModel(m.id, pid);
                                    if (pid === 'google' && liveOnly) {
                                      await setLiveOnly(false);
                                    }
                                    setOpenMenu('none');
                                  }}
                                  className={`w-full flex items-center justify-between gap-2 px-2 py-1 rounded-lg text-left text-xs transition-colors ${
                                    isCurrent
                                      ? 'bg-zinc-100 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 font-medium'
                                      : 'text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/60'
                                  }`}
                                >
                                  <span className="flex items-center gap-1.5 min-w-0">
                                    <span className="w-3 shrink-0 text-zinc-900 dark:text-zinc-100">
                                      {isCurrent && <Check className="w-3 h-3" />}
                                    </span>
                                    <span className="truncate text-[11px]">{m.label || m.id}</span>
                                  </span>
                                  <span className="text-[10px] text-zinc-400 shrink-0">
                                    {prov.badge}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {!showLiveSection && agentRows.length === 0 && (
                          <div className="px-2 py-3 text-center text-[11px] text-zinc-400">
                            No matching models.
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {/* Inline Quick Controls */}
                {openMenu === 'controls' && (
                  <div className="px-2.5 py-2 border-b border-zinc-100 dark:border-zinc-800/80 space-y-2">
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={live.toggleScreen}
                        disabled={!live.screen && (live.noVision || arbiter.hardStopped)}
                        className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 text-[11px] text-zinc-800 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800/70 disabled:opacity-40"
                      >
                        <Monitor className="w-3 h-3" />
                        <span>{live.screen ? 'Stop Screen' : 'Share Screen'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={onToggleTheme}
                        className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 text-[11px] text-zinc-800 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800/70"
                      >
                        {theme === 'dark' ? (
                          <Sun className="w-3 h-3" />
                        ) : (
                          <Moon className="w-3 h-3" />
                        )}
                        <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={onTogglePauseHost}
                        className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 text-[11px] text-zinc-800 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800/70"
                      >
                        {arbiter.hostPausedByUser ? (
                          <Play className="w-3 h-3" />
                        ) : (
                          <Pause className="w-3 h-3" />
                        )}
                        <span>{arbiter.hostPausedByUser ? 'Resume AI' : 'Pause AI'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (arbiter.hardStopped) onResumeHardStop();
                          else onHardStop();
                          setOpenMenu('none');
                        }}
                        className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg border border-rose-500/30 text-[11px] text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                      >
                        <Square className="w-3 h-3" />
                        <span>{arbiter.hardStopped ? 'Resume Stop' : 'Hard Stop'}</span>
                      </button>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-zinc-500 dark:text-zinc-400">Safety</span>
                      <select
                        value={arbiter.safetyPolicy}
                        onChange={(e) => onChangeSafetyPolicy(e.target.value as SafetyPolicy)}
                        aria-label="Safety policy"
                        className="text-[11px] rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 px-2 py-1 text-zinc-800 dark:text-zinc-200 outline-none"
                      >
                        <option value="full">Full Auto</option>
                        <option value="confirm_risky">Confirm Risky</option>
                        <option value="guide">Guide Only</option>
                        <option value="read_only">Read Only</option>
                      </select>
                    </div>
                  </div>
                )}

                {/* Recent Real-Time Activity Stream (up to 3 steps) */}
                {latestSteps.length > 0 && openMenu === 'none' && (
                  <div className="px-3 py-2 border-b border-zinc-100 dark:border-zinc-800/80 space-y-1">
                    {latestSteps.map((step) => (
                      <div key={step.id} className="flex items-center gap-1.5 text-[11px] min-w-0">
                        {step.status === 'running' ? (
                          <Loader2 className="w-3 h-3 text-sky-500 animate-spin shrink-0" />
                        ) : step.status === 'error' ? (
                          <XCircle className="w-3 h-3 text-rose-500 shrink-0" />
                        ) : (
                          <Check className="w-3 h-3 text-emerald-500 shrink-0" />
                        )}
                        <span
                          className={`truncate flex-1 ${
                            step.status === 'running'
                              ? 'text-zinc-900 dark:text-zinc-100 font-medium'
                              : 'text-zinc-500 dark:text-zinc-400'
                          }`}
                        >
                          {step.label || step.toolName}
                        </span>
                        {typeof step.durationMs === 'number' && (
                          <span className="text-[10px] font-mono tabular-nums text-zinc-400 shrink-0">
                            {formatDurationCompact(step.durationMs)}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Attachments */}
                {attachments.length > 0 && (
                  <div className="px-2.5 pt-1.5 flex items-center gap-1 flex-wrap">
                    {attachments.map((att, idx) => (
                      <span
                        key={`${att.name}-${idx}`}
                        className="inline-flex items-center gap-1 text-[10.5px] bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 px-1.5 py-0.5 rounded-md"
                      >
                        <span className="truncate max-w-[96px]">{att.name || 'image'}</span>
                        <button
                          type="button"
                          aria-label="Remove image"
                          onClick={() => setAttachments((p) => p.filter((_, i) => i !== idx))}
                        >
                          <X className="w-2.5 h-2.5" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                {/* Compact Voice + Text Input */}
                <div className="flex items-center gap-1 px-2 py-1.5">
                  {live.voice && live.toggleOutputMute && (
                    <button
                      type="button"
                      onClick={live.toggleOutputMute}
                      aria-label={live.outputMuted ? 'Unmute AI voice' : 'Mute AI voice'}
                      className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    >
                      {live.outputMuted ? (
                        <VolumeX className="w-3.5 h-3.5 text-amber-500" />
                      ) : (
                        <Volume2 className="w-3.5 h-3.5" />
                      )}
                    </button>
                  )}

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files) void handleAddFiles(e.target.files);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    aria-label="Attach image"
                    className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  >
                    <ImagePlus className="w-3.5 h-3.5" />
                  </button>

                  <textarea
                    rows={1}
                    value={composerValue}
                    dir={detectTextDirection(composerValue)}
                    onChange={(e) => onComposerChange(e.target.value)}
                    onPaste={(e) => {
                      const files = extractClipboardImageFiles(e.clipboardData);
                      if (files.length > 0) {
                        e.preventDefault();
                        void handleAddFiles(files);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (isComposerNewlineKey(e)) {
                        e.preventDefault();
                        const next = applyComposerNewline(
                          composerValue,
                          e.currentTarget.selectionStart,
                          e.currentTarget.selectionEnd,
                        );
                        onComposerChange(next.value);
                        return;
                      }
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void handleSubmit();
                      }
                    }}
                    placeholder="Ask OmniDesk…"
                    className="flex-1 min-w-0 resize-none bg-transparent text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 outline-none py-1 px-1 max-h-16"
                  />

                  <button
                    type="button"
                    onClick={() => void handleSubmit()}
                    disabled={!composerValue.trim() && attachments.length === 0}
                    aria-label="Send message"
                    className="w-7 h-7 rounded-full bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 flex items-center justify-center shrink-0 disabled:opacity-30 transition-opacity"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

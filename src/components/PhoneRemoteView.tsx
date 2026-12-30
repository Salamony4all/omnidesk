import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ImagePlus,
  Link2,
  MessageSquare,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  Moon,
  OctagonX,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Settings,
  ShieldAlert,
  Smartphone,
  SplitSquareHorizontal,
  Sun,
  X,
  Zap,
} from 'lucide-react';
import type {
  AndroidAdbStatus,
  AndroidPhoneKey,
  ChatImageAttachment,
  ChatSessionSummary,
  PhoneControlStatus,
  ArbiterState,
  ChatStreamItem,
  ControlTarget,
  ControlTargetState,
  CustomAutomation,
  GoogleTierPreference,
  HostOperatingMode,
  LiveActionStep,
  LiveThinkingLevel,
  MediaControlAction,
  PairedRemoteDevice,
  ProviderId,
  RemoteStreamMode,
  RuntimeMode,
  SafetyPolicy,
  ScreenAnnotation,
  VisionSavingsStats,
} from '../../shared/types.ts';
import type { PhoneRemoteProviderSummary } from './phone/PhoneControlsDrawer.tsx';
import {
  extractClipboardImageFiles,
  readImageFilesToAttachments,
} from '../utils/image-attachments.ts';
import { MAX_CHAT_ATTACHMENTS } from '../../shared/composer-utils.ts';
import {
  TalkPressGuard,
  swapControlTarget,
} from '../../shared/phone-control-guard.ts';
import {
  findEmbeddedPlayMusicAutomation,
  mapMediaActionToAndroidKey,
} from '../../shared/custom-automations.ts';
import { OfflineIndicator } from './OfflineIndicator.tsx';
import { decodeLiveFramePacket } from '../../shared/live-stream-protocol.ts';
import {
  buildDefaultRtcIceServers,
  RTC_CONNECT_TIMEOUT_MS,
  type WebRtcIceCandidatePayload,
} from '../../shared/webrtc-protocol.ts';
import {
  classifyReviveFailure,
  computeNextScreenToggleState,
  computeRemoteScreenPollMs,
  formatRemoteSessionCode,
  isRemoteBearerToken,
  isRemoteSocketStale,
  isValidRemoteSessionCode,
  REMOTE_SESSION_CODE_STORAGE_KEY,
  resolveRemoteTransportBadge,
  shouldKeepPhoneLiveVoiceOnHide,
  type RemotePortraitPane,
} from '../../shared/remote-ui-utils.ts';
import type {
  RemoteAiCursorState,
  ScreenFrameState,
} from './RemoteScreenStage.tsx';
import { PhoneVoiceOrb } from './PhoneVoiceOrb.tsx';
import { StartupSplash } from './StartupSplash.tsx';
import {
  ChatCompletedStepsCard,
  ChatWorkingCard,
  type ChatWorkingStepItem,
} from './ChatWorkingCard.tsx';
import { usePhoneLiveVoice, type NativePhoneHost } from '../hooks/usePhoneLiveVoice.ts';
import { upsertLiveAction } from '../../shared/action-stream.ts';
import { resolveKeepMountedPanel } from '../../shared/startup-state.ts';
import {
  createOptimisticUserMessage,
  isRecoverableRemotePromptError,
  mergeIncomingMessage,
  removeOptimisticMessage,
  resolveRestoredDraft,
} from '../../shared/seamless-prompt.ts';
import {
  reconcileSyncedTheme,
  REMOTE_REALTIME_FORWARDED_EVENTS,
} from '../../shared/remote-sync.ts';

const loadRemoteScreenStage = () =>
  import('./RemoteScreenStage.tsx').then((m) => ({ default: m.RemoteScreenStage }));
const loadPhonePairingCard = () =>
  import('./phone/PhonePairingCard.tsx').then((m) => ({ default: m.PhonePairingCard }));
const loadPhoneControlsDrawer = () =>
  import('./phone/PhoneControlsDrawer.tsx').then((m) => ({ default: m.PhoneControlsDrawer }));

const RemoteScreenStage = lazy(loadRemoteScreenStage);
const PhonePairingCard = lazy(loadPhonePairingCard);
const PhoneControlsDrawer = lazy(loadPhoneControlsDrawer);
import {
  buildLiveModelFallbackChain,
  DEFAULT_GOOGLE_LIVE_MODEL,
} from '../../shared/google-models.ts';
import {
  clearStandaloneMessages,
  getAvailableStandaloneLiveModels,
  getStandaloneLiveQuotaSnapshot,
  loadStandaloneApiKey,
  loadStandaloneMessages,
  loadStandaloneSettings,
  maskApiKey,
  resetStandaloneLiveQuota,
  saveStandaloneApiKey,
  saveStandaloneMessages,
  saveStandaloneSettings,
  type StandalonePhoneSettings,
} from '../lib/standalone-storage.ts';
import { shouldUseSilentLiveForTypedChat } from '../../shared/live-quota.ts';
import { detectTextDirection } from '../../shared/composer-utils.ts';
import {
  executeLocalPhoneAction,
  getLocalPhoneStatus,
  listLocalPhoneBrowsers,
  readNativeTheme,
  returnToOmniPhoneApp,
  runLocalCustomAutomation,
  stopLocalPhoneGesture,
  syncNativeTaskOverlay,
  syncNativeTheme,
} from '../lib/standalone-phone-bridge.ts';
import {
  fetchStandaloneGoogleModels,
  runStandaloneGeminiChat,
} from '../lib/standalone-gemini-chat.ts';
import { runStandaloneGeminiLiveTextTurn } from '../lib/standalone-gemini-live.ts';

interface RemoteBootstrapPayload {
  ok: boolean;
  device: PairedRemoteDevice;
  version: string;
  environment: RuntimeMode;
  activeModel: string;
  activeProvider: string;
  activeTier?: 'free' | 'billed' | 'auto';
  noVision: boolean;
  pcScreenLocked?: boolean;
  pcSuspended?: boolean;
  safetyPolicy: string;
  hostMode?: HostOperatingMode;
  coSupportCursor?: boolean;
  autoCompactSessions?: boolean;
  uiTheme?: 'light' | 'dark';
  arbiter: ArbiterState;
  activeSessionId?: string;
  activeSessionTitle: string;
  sessions?: ChatSessionSummary[];
  messages: ChatStreamItem[];
  recentActions: LiveActionStep[];
  visionStats: VisionSavingsStats;
  controlTarget?: ControlTargetState;
  androidBridge?: AndroidAdbStatus;
  phoneControl?: PhoneControlStatus;
  customAutomations?: CustomAutomation[];
  liveModel?: string;
  liveAutoDelegate?: boolean;
  liveOutputMuted?: boolean;
  liveThinkingLevel?: LiveThinkingLevel;
  liveGoogleSearch?: boolean;
  liveProactiveVideo?: boolean;
  freshSessionPerTask?: boolean;
  liveQuota?: import('../../shared/types.ts').LiveVoiceQuotaSnapshot;
  mediaPlayingByTarget?: { pc: boolean; phone: boolean };
  endpoints?: { lan: string | null; extraLans: string[]; tunnel: string | null };
}

type RemoteTheme = 'light' | 'dark';

const REMOTE_THEME_KEY = 'omnidesk_remote_theme';
const REMOTE_STREAM_MODE_KEY = 'omnidesk_remote_stream_mode';
const EMPTY_ACTIONS: LiveActionStep[] = [];

function detectInitialRemoteTheme(): RemoteTheme {
  const nativeTheme = readNativeTheme();
  if (nativeTheme) return nativeTheme;
  try {
    const saved = window.localStorage.getItem(REMOTE_THEME_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // Ignore
  }
  return 'light';
}

function detectInitialStreamMode(): RemoteStreamMode {
  try {
    const saved = window.localStorage.getItem(REMOTE_STREAM_MODE_KEY);
    if (saved === 'fluid' || saved === 'balanced' || saved === 'saver') return saved;
  } catch {
    // Ignore
  }
  return 'fluid';
}

function getNativePhoneHost(): NativePhoneHost | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as Window & { OmniPhoneLiveNative?: NativePhoneHost }).OmniPhoneLiveNative;
}

function readPersistedSessionCode(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const nativeCode = (
      window as Window & { __omnideskNativeSession?: { token?: string; sessionCode?: string } }
    ).__omnideskNativeSession?.sessionCode;
    if (isValidRemoteSessionCode(nativeCode)) {
      return formatRemoteSessionCode(String(nativeCode));
    }
  } catch {
    // Ignore
  }
  for (const store of [
    () => window.sessionStorage,
    () => window.localStorage,
  ]) {
    try {
      const saved = store().getItem(REMOTE_SESSION_CODE_STORAGE_KEY);
      if (isValidRemoteSessionCode(saved)) {
        return formatRemoteSessionCode(String(saved));
      }
    } catch {
      // Ignore storage access restrictions
    }
  }
  return null;
}

function persistSessionCode(code: string | null): void {
  if (typeof window === 'undefined') return;
  const formatted = code && isValidRemoteSessionCode(code) ? formatRemoteSessionCode(code) : null;
  for (const store of [
    () => window.sessionStorage,
    () => window.localStorage,
  ]) {
    try {
      if (formatted) {
        store().setItem(REMOTE_SESSION_CODE_STORAGE_KEY, formatted);
      } else {
        store().removeItem(REMOTE_SESSION_CODE_STORAGE_KEY);
      }
    } catch {
      // Ignore storage access restrictions
    }
  }
}

function syncNativeSession(nextToken: string | null, nextCode?: string | null): void {
  if (typeof window === 'undefined') return;
  const host = window as Window & {
    __omnideskNativeSession?: { token?: string; sessionCode?: string };
    OmniPhoneLiveNative?: NativePhoneHost;
  };
  if (nextToken) {
    const formattedCode =
      nextCode && isValidRemoteSessionCode(nextCode) ? formatRemoteSessionCode(nextCode) : '';
    host.__omnideskNativeSession = { token: nextToken, sessionCode: formattedCode };
    try {
      host.OmniPhoneLiveNative?.onSessionUpdated?.(nextToken, formattedCode);
    } catch {
      // Ignore older APKs without onSessionUpdated
    }
  } else {
    delete host.__omnideskNativeSession;
  }
}

function syncNativeEndpoints(
  endpoints?: { lan?: string | null; extraLans?: string[]; tunnel?: string | null } | null,
): void {
  if (!endpoints || typeof window === 'undefined') return;
  try {
    getNativePhoneHost()?.updateEndpoints?.(JSON.stringify(endpoints));
  } catch {
    // Ignore older APKs without updateEndpoints
  }
}

function detectInitialStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.location.hostname === 'omnidesk.local') return true;
  const params = new URLSearchParams(window.location.search);
  if (params.get('standalone') === '1') return true;
  // Standalone-first inside the native Android shell unless paired or exchanging a QR token
  const host = window as Window & {
    OmniPhoneLiveNative?: NativePhoneHost;
    __omnideskNativeSession?: { token?: string };
  };
  if (host.OmniPhoneLiveNative && !params.get('pair') && !host.__omnideskNativeSession?.token) {
    return true;
  }
  return false;
}

function renderPhoneInlineFormatting(line: string, keyPrefix: string) {
  const tokens = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((token, idx) => {
    if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      return (
        <strong key={`${keyPrefix}-${idx}`} className="font-semibold text-zinc-950 dark:text-white">
          {token.slice(2, -2)}
        </strong>
      );
    }
    if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
      return (
        <code
          key={`${keyPrefix}-${idx}`}
          dir="ltr"
          className="font-mono text-[12px] px-1 py-0.5 rounded bg-zinc-100 dark:bg-white/[0.08] text-zinc-800 dark:text-zinc-200"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    return <span key={`${keyPrefix}-${idx}`}>{token}</span>;
  });
}

function PhoneFormattedText({ text }: { text: string }) {
  const blocks = text.split(/(```[\s\S]*?```)/g);
  return (
    <div className="space-y-1.5 text-sm leading-relaxed break-words">
      {blocks.map((block, bIdx) => {
        if (block.startsWith('```') && block.endsWith('```')) {
          const inner = block.slice(3, -3).replace(/^[a-zA-Z0-9_-]+\n/, '');
          return (
            <pre
              key={`code-${bIdx}`}
              dir="ltr"
              className="text-xs font-mono text-left bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200/80 dark:border-white/[0.08] rounded-xl p-2.5 overflow-x-auto text-zinc-800 dark:text-zinc-200"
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
              const lineDir = detectTextDirection(trimmed);
              const bulletMatch = trimmed.match(/^[-*•]\s+(.+)$/);
              if (bulletMatch) {
                return (
                  <div key={`li-${lIdx}`} dir={lineDir} className="flex items-start gap-1.5 text-start">
                    <span className="text-zinc-400 select-none">•</span>
                    <span className="flex-1 [unicode-bidi:plaintext]">
                      {renderPhoneInlineFormatting(bulletMatch[1], `li-${bIdx}-${lIdx}`)}
                    </span>
                  </div>
                );
              }
              return (
                <p key={`p-${lIdx}`} dir={lineDir} className="whitespace-pre-wrap text-start [unicode-bidi:plaintext]">
                  {renderPhoneInlineFormatting(rawLine, `p-${bIdx}-${lIdx}`)}
                </p>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

export function PhoneRemoteView() {
  // Bearer session token stays strictly in JS/React memory (never persisted in browser storage)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [standaloneMode, setStandaloneMode] = useState<boolean>(detectInitialStandaloneMode);
  const [standaloneApiKey, setStandaloneApiKey] = useState<string>(() => loadStandaloneApiKey());
  const [standaloneSettings, setStandaloneSettings] = useState<StandalonePhoneSettings>(() =>
    loadStandaloneSettings(),
  );
  const [standaloneMessages, setStandaloneMessages] = useState<ChatStreamItem[]>(() =>
    loadStandaloneMessages(),
  );
  const [standaloneKeyBusy, setStandaloneKeyBusy] = useState(false);
  const [standaloneKeyFeedback, setStandaloneKeyFeedback] = useState<string | null>(null);
  const [standaloneBridgeReady, setStandaloneBridgeReady] = useState<boolean | null>(null);
  const [standaloneRunningLabel, setStandaloneRunningLabel] = useState<string | null>(null);
  const standaloneAbortRef = useRef<AbortController | null>(null);
  const standaloneModeRef = useRef<boolean>(standaloneMode);
  standaloneModeRef.current = standaloneMode;
  const [device, setDevice] = useState<PairedRemoteDevice | null>(null);
  const [lastSessionCode, setLastSessionCode] = useState<string | null>(() =>
    readPersistedSessionCode(),
  );
  const [reviving, setReviving] = useState(false);
  const [refreshingConnection, setRefreshingConnection] = useState(false);
  const [reviveFeedback, setReviveFeedback] = useState<string | null>(null);
  const [copiedSessionCode, setCopiedSessionCode] = useState(false);
  const [wsReviveNonce, setWsReviveNonce] = useState(0);

  const [theme, setTheme] = useState<RemoteTheme>(detectInitialRemoteTheme);
  const [streamMode, setStreamMode] = useState<RemoteStreamMode>(detectInitialStreamMode);
  const [pairingCodeInput, setPairingCodeInput] = useState('');
  const [deviceLabelInput, setDeviceLabelInput] = useState('');
  const [pairingBusy, setPairingBusy] = useState(false);
  const [pairingError, setPairingError] = useState<string | null>(null);
  const [remoteEnabledOnHost, setRemoteEnabledOnHost] = useState<boolean | null>(null);

  const [boot, setBoot] = useState<RemoteBootstrapPayload | null>(null);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [controlsMounted, setControlsMounted] = useState(false);
  const [controlsTab, setControlsTab] = useState<'quick' | 'automations' | 'session'>('quick');
  const [mediaFeedback, setMediaFeedback] = useState<string | null>(null);
  const [mediaBusy, setMediaBusy] = useState(false);
  const [mediaPlayingByTarget, setMediaPlayingByTarget] = useState<{ pc: boolean; phone: boolean }>({
    pc: false,
    phone: false,
  });
  const [remoteModels, setRemoteModels] = useState<
    Array<{ id: string; label: string; tags: string[] }>
  >([]);
  const [remoteLiveModels, setRemoteLiveModels] = useState<
    Array<{ id: string; label: string; tags: string[] }>
  >([]);
  const [remoteProviders, setRemoteProviders] = useState<PhoneRemoteProviderSummary[]>([]);
  const [activeLiveModel, setActiveLiveModel] = useState(DEFAULT_GOOGLE_LIVE_MODEL);
  const [composerAttachments, setComposerAttachments] = useState<ChatImageAttachment[]>([]);
  const composerFileInputRef = useRef<HTMLInputElement | null>(null);
  const lastSyncedThemeRef = useRef<RemoteTheme | null>(null);
  const standaloneContextBoundaryRef = useRef<number>(0);
  const phoneLiveStopRef = useRef<(() => void) | null>(null);
  const [modelProviderName, setModelProviderName] = useState('');
  const [modelBusy, setModelBusy] = useState(false);
  const [modelLoading, setModelLoading] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [wsFallbackActive, setWsFallbackActive] = useState(false);
  const [connectedSse, setConnectedSse] = useState(false);
  const [rtcStream, setRtcStream] = useState<MediaStream | null>(null);
  const [rtcConnected, setRtcConnected] = useState(false);
  const [isWideLayout, setIsWideLayout] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 768px)').matches
      : false,
  );
  const [portraitPane, setPortraitPane] = useState<RemotePortraitPane>('chat');
  const [fullscreenScreen, setFullscreenScreen] = useState(false);
  const [screenStreaming, setScreenStreaming] = useState(false);
  const [screenZoom, setScreenZoom] = useState(1);
  const [screenFrame, setScreenFrame] = useState<ScreenFrameState | null>(null);
  const [screenNotice, setScreenNotice] = useState<string | null>(null);
  const [annotations, setAnnotations] = useState<ScreenAnnotation[]>([]);
  const [aiCursor, setAiCursor] = useState<RemoteAiCursorState | null>(null);
  const [touchBusy, setTouchBusy] = useState(false);
  const [touchFeedback, setTouchFeedback] = useState<string | null>(null);

  const [promptInput, setPromptInput] = useState('');
  const [sendingPrompt, setSendingPrompt] = useState(false);
  const [pauseReplyInput, setPauseReplyInput] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [swappingTarget, setSwappingTarget] = useState(false);
  const [refreshingPhoneBridge, setRefreshingPhoneBridge] = useState(false);
  const [nativeResumeTick, setNativeResumeTick] = useState(0);
  const [accessibilityStuckSince, setAccessibilityStuckSince] = useState<number | null>(null);
  const [accessibilityNow, setAccessibilityNow] = useState(0);
  const [voiceMode, setVoiceMode] = useState<'ptt' | 'live'>('ptt');
  const [pttActive, setPttActive] = useState(false);
  const [liveMicActive, setLiveMicActive] = useState(false);
  const [pttTranscript, setPttTranscript] = useState('');
  const [pttStatus, setPttStatus] = useState<string | null>(null);
  const [micTesting, setMicTesting] = useState(false);
  const [micTestLevel, setMicTestLevel] = useState(0);
  const [micTestNote, setMicTestNote] = useState<string | null>(null);

  const pttGuardRef = useRef(new TalkPressGuard(350));
  const pttHeartbeatTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const liveMicActiveRef = useRef<boolean>(false);
  const micTestCleanupRef = useRef<(() => void) | null>(null);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);

  const tokenRef = useRef<string | null>(authToken);
  const sessionCodeRef = useRef<string | null>(lastSessionCode);
  const pendingWsTicketRef = useRef<string | null>(null);
  const revivingRef = useRef<boolean>(false);
  const autoRevivePromiseRef = useRef<Promise<string | null> | null>(null);
  const lastPingSentAtRef = useRef<number>(0);
  const lastPongReceivedAtRef = useRef<number>(0);
  const wsRef = useRef<WebSocket | null>(null);
  const rtcPcRef = useRef<RTCPeerConnection | null>(null);
  const rtcPeerIdRef = useRef<string | null>(null);
  const rtcPendingIceRef = useRef<WebRtcIceCandidatePayload[]>([]);
  const rtcConnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rtcConnectedRef = useRef<boolean>(false);
  const rttMsRef = useRef<number>(0);
  const inputSeqRef = useRef<number>(0);
  const aiCursorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastScreenEtagRef = useRef<string | null>(null);
  const lastObjectUrlRef = useRef<string | null>(null);
  const unchangedStreakRef = useRef<number>(0);
  const recentInteractionUntilRef = useRef<number>(0);
  const activeTaskRef = useRef<boolean>(false);
  const wasStreamingRef = useRef<boolean>(false);
  const streamConfigRef = useRef({
    mode: streamMode,
    paused: !screenStreaming,
    fullscreen: fullscreenScreen,
    zoom: screenZoom,
  });
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const shouldStickToBottomRef = useRef<boolean>(true);
  const mediaFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    tokenRef.current = authToken;
  }, [authToken]);

  useEffect(() => {
    sessionCodeRef.current = device?.sessionCode || lastSessionCode;
  }, [device?.sessionCode, lastSessionCode]);

  useEffect(() => {
    rtcConnectedRef.current = rtcConnected;
  }, [rtcConnected]);

  const teardownRtc = useCallback((notifyServer: boolean) => {
    if (rtcConnectTimerRef.current) {
      clearTimeout(rtcConnectTimerRef.current);
      rtcConnectTimerRef.current = null;
    }
    const pc = rtcPcRef.current;
    rtcPcRef.current = null;
    rtcPeerIdRef.current = null;
    rtcPendingIceRef.current = [];
    if (pc) {
      try {
        pc.ontrack = null;
        pc.onicecandidate = null;
        pc.oniceconnectionstatechange = null;
        pc.onconnectionstatechange = null;
        pc.close();
      } catch {
        // Ignore
      }
    }
    setRtcStream(null);
    setRtcConnected(false);
    const ws = wsRef.current;
    if (notifyServer && ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'rtc_stop' }));
      ws.send(JSON.stringify({ type: 'stream_config', webrtcActive: false, forceFrame: true }));
    }
  }, []);

  const requestWebRtc = useCallback(
    (socket: WebSocket | null) => {
      if (
        !socket ||
        socket.readyState !== WebSocket.OPEN ||
        typeof RTCPeerConnection === 'undefined' ||
        streamConfigRef.current.paused ||
        (typeof document !== 'undefined' && document.hidden)
      ) {
        return;
      }
      teardownRtc(false);
      socket.send(
        JSON.stringify({
          type: 'rtc_request',
          mode: streamConfigRef.current.mode,
        }),
      );
      rtcConnectTimerRef.current = setTimeout(() => {
        if (!rtcConnectedRef.current) {
          teardownRtc(true);
        }
      }, RTC_CONNECT_TIMEOUT_MS);
    },
    [teardownRtc],
  );

  useEffect(() => {
    const justStartedStreaming = screenStreaming && !wasStreamingRef.current;
    wasStreamingRef.current = screenStreaming;
    streamConfigRef.current = {
      mode: streamMode,
      paused: !screenStreaming,
      fullscreen: fullscreenScreen,
      zoom: screenZoom,
    };
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(
        JSON.stringify({
          type: 'stream_config',
          mode: streamMode,
          paused: !screenStreaming || Boolean(document.hidden),
          fullscreen: fullscreenScreen,
          zoom: screenZoom,
          webrtcActive: rtcConnectedRef.current && screenStreaming,
          ...(justStartedStreaming ? { forceFrame: true } : {}),
        }),
      );
      if (!screenStreaming) {
        teardownRtc(true);
      } else if (justStartedStreaming && !rtcConnectedRef.current) {
        requestWebRtc(ws);
      } else if (rtcConnectedRef.current) {
        ws.send(JSON.stringify({ type: 'rtc_config', mode: streamMode }));
      }
    }
  }, [streamMode, screenStreaming, fullscreenScreen, screenZoom, teardownRtc, requestWebRtc]);

  useEffect(() => {
    try {
      window.localStorage.setItem(REMOTE_STREAM_MODE_KEY, streamMode);
    } catch {
      // Ignore
    }
  }, [streamMode]);

  useEffect(() => {
    const isDark = theme === 'dark';
    document.documentElement.classList.toggle('dark', isDark);
    document.documentElement.style.colorScheme = isDark ? 'dark' : 'light';
    document.documentElement.style.backgroundColor = isDark ? '#09090B' : '#FFFFFF';
    document.documentElement.style.color = isDark ? '#F4F4F5' : '#18181B';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', isDark ? '#09090B' : '#FFFFFF');
    syncNativeTheme(theme);
    try {
      window.localStorage.setItem(REMOTE_THEME_KEY, theme);
    } catch {
      // Ignore
    }
  }, [theme]);

  useEffect(() => {
    if (controlsOpen && !controlsMounted) {
      setControlsMounted(true);
    }
    if (controlsOpen && getNativePhoneHost()) {
      void getLocalPhoneStatus()
        .then((st) => {
          if (st.ok && typeof st.mediaPlaying === 'boolean') {
            setMediaPlayingByTarget((prev) => ({ ...prev, phone: Boolean(st.mediaPlaying) }));
          }
        })
        .catch(() => {});
    }
  }, [controlsOpen, controlsMounted]);

  // Preload PhoneControlsDrawer on idle (and RemoteScreenStage when PC-paired)
  // so Android cold boot stays lean while opening Settings or Screen is instant.
  useEffect(() => {
    const warm = () => {
      void loadPhoneControlsDrawer();
      if (!standaloneMode && authToken) {
        void loadRemoteScreenStage();
      }
    };
    const win = window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === 'function') {
      const id = win.requestIdleCallback(warm, { timeout: 600 });
      return () => win.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(warm, 250);
    return () => window.clearTimeout(timer);
  }, [standaloneMode, authToken]);

  // Track portrait vs. landscape viewport cleanly so only ONE RemoteScreenStage
  // (<video>/<canvas> decoder) is ever mounted at a time.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 768px)');
    const onChange = (ev: MediaQueryListEvent) => setIsWideLayout(ev.matches);
    setIsWideLayout(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Revoke previous Blob object URL & cursor timer on unmount
  useEffect(() => {
    return () => {
      if (lastObjectUrlRef.current) {
        URL.revokeObjectURL(lastObjectUrlRef.current);
        lastObjectUrlRef.current = null;
      }
      if (aiCursorTimerRef.current) {
        clearTimeout(aiCursorTimerRef.current);
        aiCursorTimerRef.current = null;
      }
      if (mediaFeedbackTimerRef.current) {
        clearTimeout(mediaFeedbackTimerRef.current);
        mediaFeedbackTimerRef.current = null;
      }
    };
  }, []);

  const clearAuthSession = useCallback(
    (reason?: string, keepSessionCode = false) => {
      teardownRtc(false);
      pendingWsTicketRef.current = null;
      lastSyncedThemeRef.current = null;
      if (!keepSessionCode) {
        persistSessionCode(null);
        setLastSessionCode(null);
      }
      setAuthToken(null);
      setBoot(null);
      setDevice(null);
      setAnnotations([]);
      setAiCursor(null);
      setWsConnected(false);
      setWsFallbackActive(false);
      setScreenStreaming(false);
      setPortraitPane('chat');
      setFullscreenScreen(false);
      setScreenFrame(null);
      setScreenNotice(null);
      if (reason) setPairingError(reason);
    },
    [teardownRtc],
  );

  const exchangeCode = useCallback(async (rawCode: string, label?: string) => {
    const cleaned = rawCode.trim();
    if (!cleaned) return;
    setPairingBusy(true);
    setPairingError(null);
    try {
      const res = await fetch('/api/remote/pair/exchange', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: cleaned,
          deviceLabel: label?.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok || !data.token) {
        setPairingError(
          data.error || 'Pairing failed. Check your Session Code or generate a new QR code on your PC.',
        );
        return;
      }
      const tokenStr = String(data.token);
      const nextCode = data.device?.sessionCode
        ? String(data.device.sessionCode)
        : data.sessionCode
          ? String(data.sessionCode)
          : null;
      standaloneAbortRef.current?.abort();
      standaloneAbortRef.current = null;
      phoneLiveStopRef.current?.();
      setStandaloneMode(false);
      tokenRef.current = tokenStr;
      setAuthToken(tokenStr);
      setDevice(data.device);
      if (nextCode) {
        persistSessionCode(nextCode);
        setLastSessionCode(nextCode);
        sessionCodeRef.current = nextCode;
      }
      syncNativeSession(tokenStr, nextCode);
      setPairingCodeInput('');
      if (data.revived) {
        setReviveFeedback('Session reconnected');
        setTimeout(() => setReviveFeedback((prev) => (prev === 'Session reconnected' ? null : prev)), 2200);
      }
    } catch {
      setPairingError(
        'Unable to reach your PC. Make sure both devices are on the same Wi-Fi, Tailscale, or tunnel.',
      );
    } finally {
      setPairingBusy(false);
    }
  }, []);

  /**
   * 1-click Revoke & Revive: revokes the old Bearer token and stale half-open sockets
   * on the PC, rotates a fresh session token + WS ticket, syncs the rotated token back
   * to Android Keystore, and preserves `lastSessionCode` on transient errors.
   */
  const reviveConnection = useCallback(
    async (options?: {
      silent?: boolean;
      explicitSessionCode?: string;
      explicitToken?: string;
    }): Promise<string | null> => {
      if (revivingRef.current && autoRevivePromiseRef.current) {
        return autoRevivePromiseRef.current;
      }
      const bearer = options?.explicitToken ?? tokenRef.current;
      const codeToUse =
        options?.explicitSessionCode?.trim() ||
        sessionCodeRef.current ||
        readPersistedSessionCode() ||
        '';
      if (!bearer && !codeToUse) return null;

      revivingRef.current = true;
      setReviving(true);
      if (!options?.silent) {
        setActionError(null);
        setPairingError(null);
      }
      const task = (async (): Promise<string | null> => {
        try {
          const headers: Record<string, string> = { 'Content-Type': 'application/json' };
          if (bearer) {
            headers.Authorization = `Bearer ${bearer}`;
          }
          const res = await fetch('/api/remote/revive', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              ...(codeToUse ? { sessionCode: codeToUse } : {}),
              ...(deviceLabelInput.trim() ? { deviceLabel: deviceLabelInput.trim() } : {}),
            }),
          });
          let data: Record<string, any> = {};
          try {
            data = (await res.json()) as Record<string, any>;
          } catch {
            data = {};
          }
          if (!res.ok || !data.ok || !data.token) {
            const verdict = classifyReviveFailure({
              status: res.status,
              usedSessionCode: Boolean(codeToUse),
            });
            const msg = typeof data.error === 'string' && data.error.trim()
              ? data.error.trim()
              : verdict.message;
            if (verdict.confirmedRevoked) {
              clearAuthSession(msg, false);
              return null;
            }
            if (codeToUse && verdict.keepSessionCode) {
              persistSessionCode(codeToUse);
              setLastSessionCode(formatRemoteSessionCode(codeToUse));
              sessionCodeRef.current = formatRemoteSessionCode(codeToUse);
            }
            if (!options?.silent) {
              if (bearer && tokenRef.current) setActionError(msg);
              else setPairingError(msg);
            }
            return null;
          }

          const freshToken = String(data.token);
          const nextCode = data.device?.sessionCode
            ? String(data.device.sessionCode)
            : codeToUse || null;
          teardownRtc(false);
          if (data.wsTicket?.ticket) {
            pendingWsTicketRef.current = String(data.wsTicket.ticket);
          }
          tokenRef.current = freshToken;
          setAuthToken(freshToken);
          setPairingError(null);
          if (data.device) {
            setDevice(data.device as PairedRemoteDevice);
          }
          if (nextCode) {
            const formatted = formatRemoteSessionCode(nextCode);
            persistSessionCode(formatted);
            setLastSessionCode(formatted);
            sessionCodeRef.current = formatted;
          }
          syncNativeSession(freshToken, nextCode);
          if (data.endpoints) {
            syncNativeEndpoints(data.endpoints);
          }
          setBoot((prev) =>
            prev
              ? {
                  ...prev,
                  pcScreenLocked: Boolean(data.pcScreenLocked),
                  pcSuspended: Boolean(data.pcSuspended),
                }
              : prev,
          );
          setWsReviveNonce((n) => n + 1);
          if (!options?.silent) {
            const notice = data.pcScreenLocked ? 'Revived (PC locked)' : 'Connection revived';
            setReviveFeedback(notice);
            setTimeout(() => setReviveFeedback((prev) => (prev === notice ? null : prev)), 2400);
          }
          return freshToken;
        } catch {
          const verdict = classifyReviveFailure({
            status: null,
            usedSessionCode: Boolean(codeToUse),
            networkError: true,
          });
          if (codeToUse) {
            persistSessionCode(codeToUse);
            setLastSessionCode(formatRemoteSessionCode(codeToUse));
            sessionCodeRef.current = formatRemoteSessionCode(codeToUse);
          }
          if (!options?.silent) {
            if (bearer && tokenRef.current) setActionError(verdict.message);
            else setPairingError(verdict.message);
          }
          const nativeHost = getNativePhoneHost();
          if (nativeHost?.reconnectSession) {
            try {
              nativeHost.reconnectSession();
            } catch {
              // Ignore
            }
          }
          return null;
        } finally {
          revivingRef.current = false;
          autoRevivePromiseRef.current = null;
          setReviving(false);
        }
      })();
      autoRevivePromiseRef.current = task;
      return task;
    },
    [clearAuthSession, deviceLabelInput, teardownRtc],
  );

  const adoptNativeSession = useCallback((nextToken: string, nextSessionCode?: string) => {
    const token = String(nextToken || '').trim();
    if (!isRemoteBearerToken(token)) return;
    const rawCode = String(nextSessionCode || '').trim() || readPersistedSessionCode() || '';
    const formattedCode = isValidRemoteSessionCode(rawCode)
      ? formatRemoteSessionCode(rawCode)
      : null;
    standaloneAbortRef.current?.abort();
    standaloneAbortRef.current = null;
    phoneLiveStopRef.current?.();
    setStandaloneMode(false);
    tokenRef.current = token;
    setAuthToken(token);
    if (formattedCode) {
      persistSessionCode(formattedCode);
      setLastSessionCode(formattedCode);
      sessionCodeRef.current = formattedCode;
    }
    syncNativeSession(token, formattedCode);
    setPairingError(null);
  }, []);

  useEffect(() => {
    const host = window as Window & {
      omnideskAdoptNativeSession?: (token: string, sessionCode?: string) => void;
      __omnideskNativeSession?: { token?: string; sessionCode?: string };
    };
    host.omnideskAdoptNativeSession = adoptNativeSession;
    const pending = host.__omnideskNativeSession;
    if (pending?.token) adoptNativeSession(pending.token, pending.sessionCode);
    return () => {
      if (host.omnideskAdoptNativeSession === adoptNativeSession) {
        delete host.omnideskAdoptNativeSession;
      }
    };
  }, [adoptNativeSession]);

  // Auto-exchange one-time QR pairing token from URL on mount and immediately strip from history
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const pairParam = params.get('pair');
    if (pairParam) {
      const cleanPath = window.location.pathname.startsWith('/remote') ? '/remote' : '/?remote=1';
      window.history.replaceState({}, '', cleanPath);
      // The native phone app already exchanged the QR token. It may hand the
      // bearer token back through ?pair= so the chat view can continue without
      // asking for the session code. Adopting it must not rotate the session.
      if (isRemoteBearerToken(pairParam)) {
        adoptNativeSession(pairParam);
        return;
      }
      void exchangeCode(pairParam);
      return;
    }

    if (!tokenRef.current && !standaloneMode) {
      fetch('/api/remote/status')
        .then((r) => r.json())
        .then((data) => {
          setRemoteEnabledOnHost(Boolean(data.enabled));
        })
        .catch(() => {
          setRemoteEnabledOnHost(false);
        });
    }
  }, [exchangeCode, adoptNativeSession, standaloneMode]);

  const remoteFetch = useCallback(
    async (url: string, init?: RequestInit) => {
      const token = tokenRef.current;
      if (!token) throw new Error('Not paired.');
      const headers = new Headers(init?.headers);
      headers.set('Authorization', `Bearer ${token}`);
      if (init?.body && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      const res = await fetch(url, { ...init, headers });
      if (res.status === 401) {
        const currentToken = tokenRef.current;
        if (currentToken && currentToken !== token) {
          const retryHeaders = new Headers(init?.headers);
          retryHeaders.set('Authorization', `Bearer ${currentToken}`);
          if (init?.body && !retryHeaders.has('Content-Type')) {
            retryHeaders.set('Content-Type', 'application/json');
          }
          return fetch(url, { ...init, headers: retryHeaders });
        }
        const savedCode = sessionCodeRef.current || readPersistedSessionCode();
        if (savedCode) {
          const freshToken = await (autoRevivePromiseRef.current ??
            reviveConnection({ silent: true, explicitSessionCode: savedCode }));
          if (freshToken) {
            const retryHeaders = new Headers(init?.headers);
            retryHeaders.set('Authorization', `Bearer ${freshToken}`);
            if (init?.body && !retryHeaders.has('Content-Type')) {
              retryHeaders.set('Content-Type', 'application/json');
            }
            return fetch(url, { ...init, headers: retryHeaders });
          }
          throw new Error('Unauthorized');
        }
        if (tokenRef.current === token && !revivingRef.current) {
          clearAuthSession('Session disconnected or revoked by host PC.', false);
        }
        throw new Error('Unauthorized');
      }
      return res;
    },
    [clearAuthSession, reviveConnection],
  );

  const loadBootstrap = useCallback(async () => {
    if (!tokenRef.current) return;
    try {
      const res = await remoteFetch('/api/remote/bootstrap');
      const data = (await res.json()) as RemoteBootstrapPayload;
      if (data.ok) {
        const bootTheme = reconcileSyncedTheme({
          incoming: data.uiTheme,
          lastSynced: lastSyncedThemeRef.current,
          forceOnBootstrap: true,
        });
        lastSyncedThemeRef.current = bootTheme.nextLastSynced;
        if (bootTheme.shouldApply && bootTheme.nextTheme) {
          setTheme(bootTheme.nextTheme);
        }
        if (typeof data.liveModel === 'string' && data.liveModel) {
          setActiveLiveModel(data.liveModel);
        }
        if (data.mediaPlayingByTarget) {
          setMediaPlayingByTarget({
            pc: Boolean(data.mediaPlayingByTarget.pc),
            phone: Boolean(data.mediaPlayingByTarget.phone),
          });
        }
        if (data.endpoints) {
          syncNativeEndpoints(data.endpoints);
        }
        setBoot(data);
        if (data.device) {
          setDevice(data.device);
          if (data.device.sessionCode) {
            const formatted = formatRemoteSessionCode(data.device.sessionCode);
            persistSessionCode(formatted);
            setLastSessionCode(formatted);
            sessionCodeRef.current = formatted;
            if (tokenRef.current) {
              syncNativeSession(tokenRef.current, formatted);
            }
          }
        }
      }
    } catch {
      // 401 handled in remoteFetch
    }
  }, [remoteFetch]);

  const refreshPhoneBridgeStatus = useCallback(async () => {
    if (standaloneModeRef.current) {
      setRefreshingPhoneBridge(true);
      try {
        const status = await getLocalPhoneStatus();
        const nativeRunning = Boolean(getNativePhoneHost()?.isAccessibilityRunning?.());
        setStandaloneBridgeReady(Boolean(status.accessibility || nativeRunning));
      } finally {
        setRefreshingPhoneBridge(false);
      }
      return;
    }
    if (!tokenRef.current) return;
    setRefreshingPhoneBridge(true);
    try {
      const res = await remoteFetch('/api/remote/phone-bridge/refresh', { method: 'POST' });
      const data = (await res.json()) as {
        ok?: boolean;
        phoneControl?: PhoneControlStatus;
        controlTarget?: ControlTargetState;
      };
      if (data.ok) {
        setBoot((prev) =>
          prev
            ? {
                ...prev,
                ...(data.phoneControl ? { phoneControl: data.phoneControl } : {}),
                ...(data.controlTarget ? { controlTarget: data.controlTarget } : {}),
              }
            : prev,
        );
      }
    } catch {
      // Ignore transient refresh failures
    } finally {
      setRefreshingPhoneBridge(false);
    }
  }, [remoteFetch]);

  useEffect(() => {
    if (!authToken || !wsConnected) return;
    // Immediately probe phone bridge readiness once the WebSocket relay channel is open
    void refreshPhoneBridgeStatus();
  }, [authToken, wsConnected, refreshPhoneBridgeStatus]);

  useEffect(() => {
    saveStandaloneMessages(standaloneMessages);
  }, [standaloneMessages]);

  const [standaloneLiveQuota, setStandaloneLiveQuota] = useState(() =>
    getStandaloneLiveQuotaSnapshot(standaloneSettings.liveModel, standaloneSettings.googleTier),
  );

  useEffect(() => {
    setStandaloneLiveQuota(
      getStandaloneLiveQuotaSnapshot(standaloneSettings.liveModel, standaloneSettings.googleTier),
    );
  }, [standaloneSettings.liveModel, standaloneSettings.googleTier]);

  const handleClearStandaloneChat = useCallback(() => {
    standaloneAbortRef.current?.abort();
    standaloneAbortRef.current = null;
    phoneLiveStopRef.current?.();
    clearStandaloneMessages();
    standaloneContextBoundaryRef.current = 0;
    setStandaloneMessages([]);
    setActionError(null);
  }, []);

  const handleClearChat = useCallback(async () => {
    if (standaloneModeRef.current) {
      handleClearStandaloneChat();
      return;
    }
    try {
      const res = await remoteFetch('/api/remote/chat/clear', { method: 'POST' });
      if (res.ok) {
        setBoot((prev) => (prev ? { ...prev, messages: [], recentActions: [] } : prev));
      }
    } catch {
      setActionError('Unable to reach PC to clear chat.');
    }
  }, [handleClearStandaloneChat, remoteFetch]);

  const handleResetLiveQuota = useCallback(async () => {
    if (standaloneModeRef.current) {
      setStandaloneLiveQuota(
        resetStandaloneLiveQuota(standaloneSettings.liveModel, standaloneSettings.googleTier),
      );
      return;
    }
    try {
      const res = await remoteFetch('/api/remote/live-quota/reset', { method: 'POST' });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.liveQuota) {
        setBoot((prev) => (prev ? { ...prev, liveQuota: data.liveQuota } : prev));
      }
    } catch {
      setActionError('Unable to reach PC to reset Live 4 meter.');
    }
  }, [remoteFetch, standaloneSettings.liveModel, standaloneSettings.googleTier]);

  const handlePatchRemoteSettings = useCallback(
    async (patch: Record<string, unknown>) => {
      try {
        const res = await remoteFetch('/api/remote/settings', {
          method: 'PATCH',
          body: JSON.stringify(patch),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.ok) {
          setActionError(data?.error || 'Could not update PC settings.');
          return;
        }
        const s = data.settings;
        if (s && typeof s === 'object') {
          setBoot((prev) =>
            prev
              ? {
                  ...prev,
                  noVision: typeof s.noVision === 'boolean' ? s.noVision : prev.noVision,
                  safetyPolicy: typeof s.safetyPolicy === 'string' ? s.safetyPolicy : prev.safetyPolicy,
                  hostMode: s.hostMode === 'direct' || s.hostMode === 'delegate' ? s.hostMode : prev.hostMode,
                  autoCompactSessions:
                    typeof s.autoCompactSessions === 'boolean'
                      ? s.autoCompactSessions
                      : prev.autoCompactSessions,
                  freshSessionPerTask:
                    typeof s.freshSessionPerTask === 'boolean'
                      ? s.freshSessionPerTask
                      : prev.freshSessionPerTask,
                  uiTheme: s.uiTheme === 'light' || s.uiTheme === 'dark' ? s.uiTheme : prev.uiTheme,
                  liveAutoDelegate:
                    typeof s.voice?.liveAutoDelegate === 'boolean'
                      ? s.voice.liveAutoDelegate
                      : prev.liveAutoDelegate,
                  liveOutputMuted:
                    typeof s.voice?.liveOutputMuted === 'boolean'
                      ? s.voice.liveOutputMuted
                      : prev.liveOutputMuted,
                  liveThinkingLevel: s.voice?.liveThinkingLevel ?? prev.liveThinkingLevel,
                  liveGoogleSearch:
                    typeof s.voice?.liveGoogleSearch === 'boolean'
                      ? s.voice.liveGoogleSearch
                      : prev.liveGoogleSearch,
                  liveProactiveVideo:
                    typeof s.voice?.liveProactiveVideo === 'boolean'
                      ? s.voice.liveProactiveVideo
                      : prev.liveProactiveVideo,
                }
              : prev,
          );
        }
      } catch {
        setActionError('Unable to reach PC to update settings.');
      }
    },
    [remoteFetch],
  );

  const handleToggleThemeSynced = useCallback(() => {
    setTheme((prev) => {
      const next: RemoteTheme = prev === 'dark' ? 'light' : 'dark';
      lastSyncedThemeRef.current = next;
      if (!standaloneModeRef.current && tokenRef.current) {
        void handlePatchRemoteSettings({ uiTheme: next });
      }
      return next;
    });
  }, [handlePatchRemoteSettings]);

  const handleToggleFreshSessionPerTask = useCallback(
    async (nextVal: boolean) => {
      if (standaloneModeRef.current) {
        setStandaloneSettings((prev) =>
          saveStandaloneSettings({ ...prev, freshSessionPerTask: nextVal }),
        );
        return;
      }
      await handlePatchRemoteSettings({ freshSessionPerTask: nextVal });
    },
    [handlePatchRemoteSettings],
  );

  useEffect(() => {
    if (!standaloneMode || authToken) return;
    let cancelled = false;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const checkBridge = async () => {
      if (cancelled) return;
      await refreshPhoneBridgeStatus();
      const nativeHost = getNativePhoneHost();
      const listed = Boolean(nativeHost?.isAccessibilityListed?.());
      const running = Boolean(nativeHost?.isAccessibilityRunning?.());
      // During cold start after process termination, Android can take 1-3s to bind Accessibility
      if (listed && !running && attempts < 7 && !cancelled) {
        attempts += 1;
        timer = setTimeout(() => void checkBridge(), 500);
      }
    };
    void checkBridge();

    return () => {
          cancelled = true;
          if (timer) clearTimeout(timer);
        };
      }, [standaloneMode, authToken, refreshPhoneBridgeStatus]);

      useEffect(() => {
        let cancelled = false;
        const tick = () => {
          if (cancelled) return;
          const host = getNativePhoneHost();
          const listed = Boolean(host?.isAccessibilityListed?.());
          const running = Boolean(host?.isAccessibilityRunning?.());
          if (listed && !running) {
                  setAccessibilityStuckSince((prev) => prev ?? Date.now());
                  setAccessibilityNow(Date.now());
                } else {
                  setAccessibilityStuckSince(null);
                }
                setTimeout(tick, 4000);
        };
        tick();
        return () => {
          cancelled = true;
        };
      }, [nativeResumeTick]);

  useEffect(() => {
    const host = window as Window & {
      omnideskOnAccessibilityChanged?: (connected: boolean) => void;
    };
    const onChanged = (connected: boolean) => {
      setStandaloneBridgeReady(Boolean(connected));
      setNativeResumeTick((n) => n + 1);
      if (tokenRef.current || standaloneModeRef.current) {
        void refreshPhoneBridgeStatus();
      }
    };
    host.omnideskOnAccessibilityChanged = onChanged;
    return () => {
      if (host.omnideskOnAccessibilityChanged === onChanged) {
        delete host.omnideskOnAccessibilityChanged;
      }
    };
  }, [refreshPhoneBridgeStatus]);

  useEffect(() => {
    const host = window as Window & { omnideskOnNativeResume?: () => void };
    const onNativeResume = () => {
      setNativeResumeTick((n) => n + 1);
      if (tokenRef.current || standaloneModeRef.current) {
        void refreshPhoneBridgeStatus();
      }
    };
    host.omnideskOnNativeResume = onNativeResume;
    return () => {
      if (host.omnideskOnNativeResume === onNativeResume) {
        delete host.omnideskOnNativeResume;
      }
    };
  }, [refreshPhoneBridgeStatus]);

  const applyRuntimeEvent = useCallback((eventName: string, data: unknown) => {
    if (eventName === 'arbiter') {
      const arbiter = data as ArbiterState;
      setBoot((prev) =>
        prev
          ? {
              ...prev,
              arbiter,
              ...(typeof arbiter?.safetyPolicy === 'string'
                ? { safetyPolicy: arbiter.safetyPolicy }
                : {}),
            }
          : prev,
      );
    } else if (eventName === 'message') {
      const msg = data as ChatStreamItem;
      setBoot((prev) => {
        if (!prev) return prev;
        const nextMessages = mergeIncomingMessage(prev.messages, msg, 80);
        if (nextMessages === prev.messages) return prev;
        return { ...prev, messages: nextMessages };
      });
    } else if (eventName === 'actions') {
      const recentActions = data as LiveActionStep[];
      setBoot((prev) => (prev ? { ...prev, recentActions } : prev));
    } else if (eventName === 'action_event' && data && typeof data === 'object') {
      const step = data as LiveActionStep;
      setBoot((prev) =>
        prev ? { ...prev, recentActions: upsertLiveAction(prev.recentActions ?? [], step, 12) } : prev,
      );
    } else if (eventName === 'vision_stats') {
      const visionStats = data as VisionSavingsStats;
      setBoot((prev) => (prev ? { ...prev, visionStats } : prev));
    } else if (eventName === 'screen_annotations') {
      setAnnotations(Array.isArray(data) ? (data as ScreenAnnotation[]) : []);
    } else if (eventName === 'control_target' && data && typeof data === 'object') {
      const controlTarget = data as ControlTargetState;
      setBoot((prev) => (prev ? { ...prev, controlTarget } : prev));
    } else if (eventName === 'android_bridge' && data && typeof data === 'object') {
      const androidBridge = data as AndroidAdbStatus;
      setBoot((prev) => (prev ? { ...prev, androidBridge } : prev));
    } else if (eventName === 'phone_control' && data && typeof data === 'object') {
      const phoneControl = data as PhoneControlStatus;
      setBoot((prev) => (prev ? { ...prev, phoneControl } : prev));
    } else if (eventName === 'messages_replaced' && Array.isArray(data)) {
      const messages = data as ChatStreamItem[];
      setBoot((prev) => (prev ? { ...prev, messages: messages.slice(-60) } : prev));
    } else if (eventName === 'chat_cleared') {
      setBoot((prev) => (prev ? { ...prev, messages: [], recentActions: [] } : prev));
    } else if (eventName === 'sessions' && data && typeof data === 'object') {
      const payload = data as {
        activeSessionId?: string;
        sessions?: ChatSessionSummary[];
      };
      setBoot((prev) => {
        if (!prev) return prev;
        const nextSessions = Array.isArray(payload.sessions) ? payload.sessions : prev.sessions;
        const nextActiveId =
          typeof payload.activeSessionId === 'string'
            ? payload.activeSessionId
            : prev.activeSessionId;
        const activeTitle =
          nextSessions?.find((s) => s.id === nextActiveId)?.title ?? prev.activeSessionTitle;
        return {
          ...prev,
          activeSessionId: nextActiveId,
          activeSessionTitle: activeTitle,
          sessions: nextSessions,
        };
      });
    } else if (eventName === 'live_quota' && data && typeof data === 'object') {
      const liveQuota = data as import('../../shared/types.ts').LiveVoiceQuotaSnapshot;
      setBoot((prev) => (prev ? { ...prev, liveQuota } : prev));
    } else if (eventName === 'remote_endpoints' && data && typeof data === 'object') {
      syncNativeEndpoints(
        data as { lan?: string | null; extraLans?: string[]; tunnel?: string | null },
      );
    } else if (eventName === 'remote_settings' && data && typeof data === 'object') {
      const next = data as {
        noVision?: boolean;
        safetyPolicy?: string;
        hostMode?: HostOperatingMode;
        autoCompactSessions?: boolean;
        freshSessionPerTask?: boolean;
        coSupportCursor?: boolean;
        uiTheme?: 'light' | 'dark';
        customAutomations?: CustomAutomation[];
        liveModel?: string;
        liveAutoDelegate?: boolean;
        liveOutputMuted?: boolean;
        liveThinkingLevel?: LiveThinkingLevel;
        liveGoogleSearch?: boolean;
        liveProactiveVideo?: boolean;
      };
      const syncedTheme = reconcileSyncedTheme({
        incoming: next.uiTheme,
        lastSynced: lastSyncedThemeRef.current,
      });
      lastSyncedThemeRef.current = syncedTheme.nextLastSynced;
      if (syncedTheme.shouldApply && syncedTheme.nextTheme) {
        setTheme(syncedTheme.nextTheme);
      }
      if (typeof next.liveModel === 'string' && next.liveModel) {
        setActiveLiveModel(next.liveModel);
      }
      setBoot((prev) =>
        prev
          ? {
              ...prev,
              ...(typeof next.noVision === 'boolean' ? { noVision: next.noVision } : {}),
              ...(typeof next.safetyPolicy === 'string' ? { safetyPolicy: next.safetyPolicy } : {}),
              ...(next.hostMode === 'direct' || next.hostMode === 'delegate'
                ? { hostMode: next.hostMode }
                : {}),
              ...(typeof next.autoCompactSessions === 'boolean'
                ? { autoCompactSessions: next.autoCompactSessions }
                : {}),
              ...(typeof next.freshSessionPerTask === 'boolean'
                ? { freshSessionPerTask: next.freshSessionPerTask }
                : {}),
              ...(typeof next.coSupportCursor === 'boolean'
                ? { coSupportCursor: next.coSupportCursor }
                : {}),
              ...(next.uiTheme === 'light' || next.uiTheme === 'dark'
                ? { uiTheme: next.uiTheme }
                : {}),
              ...(Array.isArray(next.customAutomations)
                ? { customAutomations: next.customAutomations }
                : {}),
              ...(typeof next.liveModel === 'string' ? { liveModel: next.liveModel } : {}),
              ...(typeof next.liveAutoDelegate === 'boolean'
                ? { liveAutoDelegate: next.liveAutoDelegate }
                : {}),
              ...(typeof next.liveOutputMuted === 'boolean'
                ? { liveOutputMuted: next.liveOutputMuted }
                : {}),
              ...(next.liveThinkingLevel ? { liveThinkingLevel: next.liveThinkingLevel } : {}),
              ...(typeof next.liveGoogleSearch === 'boolean'
                ? { liveGoogleSearch: next.liveGoogleSearch }
                : {}),
              ...(typeof next.liveProactiveVideo === 'boolean'
                ? { liveProactiveVideo: next.liveProactiveVideo }
                : {}),
            }
          : prev,
      );
    } else if (eventName === 'model' && data && typeof data === 'object') {
      const next = data as { activeModel?: unknown; activeProvider?: unknown; activeTier?: unknown };
      setBoot((prev) =>
        prev
          ? {
              ...prev,
              activeModel: typeof next.activeModel === 'string' ? next.activeModel : prev.activeModel,
              activeProvider:
                typeof next.activeProvider === 'string' ? next.activeProvider : prev.activeProvider,
              ...(next.activeTier === 'free' || next.activeTier === 'billed' || next.activeTier === 'auto'
                ? { activeTier: next.activeTier }
                : {}),
            }
          : prev,
      );
    } else if (eventName === 'ai_cursor' && data && typeof data === 'object') {
      const cursorObj = data as { x?: number; y?: number; action?: string };
      if (typeof cursorObj.x === 'number' && typeof cursorObj.y === 'number') {
        setAiCursor({ x: cursorObj.x, y: cursorObj.y, action: cursorObj.action });
        if (aiCursorTimerRef.current) clearTimeout(aiCursorTimerRef.current);
        aiCursorTimerRef.current = setTimeout(() => setAiCursor(null), 2200);
      }
    }
  }, []);

  // HTTP fallback binary JPEG + ETag 304 zero-byte screen fetch (used only when WS is unavailable)
  const fetchScreenFrame = useCallback(
    async (force = false) => {
      if (!tokenRef.current) return;
      try {
        const headers: Record<string, string> = { Accept: 'image/jpeg' };
        if (!force && lastScreenEtagRef.current) {
          headers['If-None-Match'] = lastScreenEtagRef.current;
        }
        const width = fullscreenScreen || screenZoom > 1 ? 1280 : 960;
        const quality = fullscreenScreen || screenZoom > 1 ? 70 : 58;
        const res = await remoteFetch(
          `/api/remote/screen?w=${width}&q=${quality}&format=binary`,
          { headers },
        );
        if (res.status === 304) {
          unchangedStreakRef.current += 1;
          setScreenNotice(null);
          return;
        }
        if (res.status === 204) {
          unchangedStreakRef.current += 1;
          const locked = res.headers.get('x-omnidesk-screen-state') === 'locked';
          setScreenNotice(
            locked
              ? 'PC screen is off or locked — chat and 1-click revive stay active until unlocked.'
              : 'Live screen preview is available when running on your Windows PC.',
          );
          return;
        }
        if (res.status === 403) {
          setScreenNotice('Screen preview is paused because No Vision mode is enabled on your PC.');
          return;
        }
        if (!res.ok) return;

        unchangedStreakRef.current = 0;
        const etag = res.headers.get('etag');
        if (etag) lastScreenEtagRef.current = etag;

        const blob = await res.blob();
        const objectUrl = URL.createObjectURL(blob);
        if (lastObjectUrlRef.current) {
          URL.revokeObjectURL(lastObjectUrlRef.current);
        }
        lastObjectUrlRef.current = objectUrl;

        const rawWindow = res.headers.get('x-omnidesk-window');
        let activeWindow = 'Desktop';
        if (rawWindow) {
          try {
            activeWindow = decodeURIComponent(rawWindow);
          } catch {
            activeWindow = rawWindow;
          }
        }

        setScreenFrame({
          objectUrl,
          width: Number(res.headers.get('x-omnidesk-width')) || width,
          height: Number(res.headers.get('x-omnidesk-height')) || Math.round((width * 9) / 16),
          activeWindow,
          timestamp: res.headers.get('x-omnidesk-timestamp') || new Date().toISOString(),
          hash: res.headers.get('x-omnidesk-hash') || etag || '',
        });
        setScreenNotice(null);
      } catch {
        // Handled by remoteFetch
      }
    },
    [remoteFetch, fullscreenScreen, screenZoom],
  );

  // Track whether an AI task is currently active
    const recentActions = boot?.recentActions ?? EMPTY_ACTIONS;
    const runningSteps = recentActions.filter((a) => a.status === 'running');
    const taskRunning =
      boot?.arbiter?.activeController === 'text_chat' ||
      boot?.arbiter?.activeController === 'live_voice' ||
      runningSteps.length > 0;
    useEffect(() => {
      activeTaskRef.current = taskRunning;
    }, [taskRunning]);

    // Throttle the visible action history to ~4 Hz so rapid tool events do not
    // flood the phone screen; the live running line still reflects the latest step.
    const [throttledActions, setThrottledActions] = useState<LiveActionStep[]>(recentActions);
    useEffect(() => {
      if (!recentActions.length) {
        setThrottledActions((prev) => (prev.length === 0 ? prev : EMPTY_ACTIONS));
        return;
      }
      const id = window.setInterval(() => {
        setThrottledActions((prev) => (prev === recentActions ? prev : recentActions));
      }, 250);
      return () => window.clearInterval(id);
    }, [recentActions]);

  // Primary bidirectional WebSocket stream (`/api/remote/ws?ticket=...`)
  // Delivers binary JPEG frames, low-latency input, RTT measurement, wake/lock auto-revive,
  // dead-socket pong watchdog, and all live runtime events.
  useEffect(() => {
    if (!authToken) return;
    let cancelled = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;

    const cleanupTimers = () => {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
    };

    const connectWs = async (resyncAfterConnect: boolean) => {
      if (cancelled || !tokenRef.current) return;
      try {
        let ticket = pendingWsTicketRef.current;
        pendingWsTicketRef.current = null;
        if (!ticket) {
          const ticketRes = await remoteFetch('/api/remote/sse-ticket', { method: 'POST' });
          const ticketData = await ticketRes.json();
          if (cancelled || !ticketData.ok || !ticketData.ticket) {
            if (!cancelled) setWsFallbackActive(true);
            return;
          }
          ticket = String(ticketData.ticket);
        }

        const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const startPaused = streamConfigRef.current.paused || Boolean(document.hidden);
        const socket = new WebSocket(
          `${wsProto}//${window.location.host}/api/remote/ws?ticket=${encodeURIComponent(ticket)}${startPaused ? '&paused=1' : ''}`,
        );
        socket.binaryType = 'arraybuffer';
        ws = socket;
        wsRef.current = socket;

        socket.onopen = () => {
          if (cancelled) {
            socket.close();
            return;
          }
          const nowMs = Date.now();
          lastPingSentAtRef.current = nowMs;
          lastPongReceivedAtRef.current = nowMs;
          setWsConnected(true);
          setWsFallbackActive(false);
          const cfg = streamConfigRef.current;
          const pausedNow = cfg.paused || Boolean(document.hidden);
          socket.send(
            JSON.stringify({
              type: 'stream_config',
              mode: cfg.mode,
              paused: pausedNow,
              fullscreen: cfg.fullscreen,
              zoom: cfg.zoom,
              forceFrame: !pausedNow,
            }),
          );
          if (resyncAfterConnect) {
            void loadBootstrap();
          }
          pingTimer = setInterval(() => {
            if (socket.readyState !== WebSocket.OPEN) return;
            const now = Date.now();
            // Half-open socket watchdog (catches mobile sleep/lock dead TCP connections)
            if (
              isRemoteSocketStale({
                lastPingSentAtMs: lastPingSentAtRef.current,
                lastPongReceivedAtMs: lastPongReceivedAtRef.current,
                nowMs: now,
                staleThresholdMs: 8500,
              })
            ) {
              try {
                socket.close(4003, 'Stale socket watchdog');
              } catch {
                // Ignore
              }
              return;
            }
            lastPingSentAtRef.current = now;
            socket.send(
              JSON.stringify({
                type: 'ping',
                ts: now,
                rttMs: rttMsRef.current,
              }),
            );
          }, 4000);
        };

        socket.onmessage = (ev) => {
          if (cancelled) return;
          lastPongReceivedAtRef.current = Date.now();
          if (ev.data instanceof ArrayBuffer) {
            const decoded = decodeLiveFramePacket(ev.data);
            if (!decoded) return;
            setScreenFrame({
              seq: decoded.meta.seq,
              bytes: decoded.jpegBytes,
              mimeType: decoded.meta.mimeType,
              width: decoded.meta.width,
              height: decoded.meta.height,
              activeWindow: decoded.meta.activeWindow,
              timestamp: decoded.meta.timestamp,
              hash: decoded.meta.hash,
            });
            setScreenNotice(null);
            return;
          }

          if (typeof ev.data !== 'string') return;
          try {
            const msg = JSON.parse(ev.data) as Record<string, unknown>;
            if (msg.type === 'stream_hello') {
              if (Array.isArray(msg.annotations)) {
                setAnnotations(msg.annotations as ScreenAnnotation[]);
              }
              if (msg.controlTarget && typeof msg.controlTarget === 'object') {
                const ct = msg.controlTarget as ControlTargetState;
                setBoot((prev) => (prev ? { ...prev, controlTarget: ct } : prev));
              }
              if (msg.webrtcSupported === true && !streamConfigRef.current.paused) {
                requestWebRtc(socket);
              }
            } else if (msg.type === 'control_target' && msg.data && typeof msg.data === 'object') {
              const ct = msg.data as ControlTargetState;
              setBoot((prev) => (prev ? { ...prev, controlTarget: ct } : prev));
            } else if (msg.type === 'rtc_offer' && typeof msg.sdp === 'string' && typeof msg.peerId === 'string') {
              const peerId = msg.peerId;
              const offerSdp = msg.sdp;
              void (async () => {
                if (typeof RTCPeerConnection === 'undefined') return;
                teardownRtc(false);
                rtcConnectTimerRef.current = setTimeout(() => {
                  if (!rtcConnectedRef.current) {
                    teardownRtc(true);
                  }
                }, RTC_CONNECT_TIMEOUT_MS);
                const pc = new RTCPeerConnection({
                  iceServers: buildDefaultRtcIceServers(true),
                });
                rtcPcRef.current = pc;
                rtcPeerIdRef.current = peerId;

                const markRtcLive = () => {
                  if (rtcConnectTimerRef.current) {
                    clearTimeout(rtcConnectTimerRef.current);
                    rtcConnectTimerRef.current = null;
                  }
                  setRtcConnected(true);
                  setScreenNotice(null);
                  if (socket.readyState === WebSocket.OPEN) {
                    socket.send(JSON.stringify({ type: 'stream_config', webrtcActive: true }));
                  }
                };

                pc.ontrack = (trackEv) => {
                  const incomingStream =
                    trackEv.streams && trackEv.streams[0]
                      ? trackEv.streams[0]
                      : new MediaStream([trackEv.track]);
                  setRtcStream(incomingStream);
                  setScreenNotice(null);
                  if (
                    pc.connectionState === 'connected' ||
                    pc.iceConnectionState === 'connected' ||
                    pc.iceConnectionState === 'completed'
                  ) {
                    markRtcLive();
                  }
                };

                pc.onicecandidate = (iceEv) => {
                  if (iceEv.candidate && socket.readyState === WebSocket.OPEN) {
                    const json = iceEv.candidate.toJSON();
                    socket.send(
                      JSON.stringify({
                        type: 'rtc_ice',
                        peerId,
                        candidate: {
                          candidate: json.candidate ?? '',
                          sdpMid: json.sdpMid ?? null,
                          sdpMLineIndex: json.sdpMLineIndex ?? null,
                          usernameFragment: json.usernameFragment ?? null,
                        },
                      }),
                    );
                  }
                };

                pc.oniceconnectionstatechange = () => {
                  if (
                    pc.iceConnectionState === 'connected' ||
                    pc.iceConnectionState === 'completed'
                  ) {
                    markRtcLive();
                  } else if (pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'closed') {
                    teardownRtc(true);
                  }
                };

                pc.onconnectionstatechange = () => {
                  if (pc.connectionState === 'connected') {
                    markRtcLive();
                  } else if (
                    pc.connectionState === 'failed' ||
                    pc.connectionState === 'closed' ||
                    pc.connectionState === 'disconnected'
                  ) {
                    teardownRtc(true);
                  }
                };

                try {
                  await pc.setRemoteDescription({ type: 'offer', sdp: offerSdp });
                  const queued = rtcPendingIceRef.current.splice(0);
                  for (const cand of queued) {
                    await pc.addIceCandidate(cand).catch(() => {});
                  }
                  const answer = await pc.createAnswer();
                  await pc.setLocalDescription(answer);
                  if (answer.sdp && socket.readyState === WebSocket.OPEN) {
                    socket.send(
                      JSON.stringify({
                        type: 'rtc_answer',
                        peerId,
                        sdp: answer.sdp,
                      }),
                    );
                  }
                } catch {
                  teardownRtc(true);
                }
              })();
            } else if (msg.type === 'rtc_ice' && msg.candidate && typeof msg.candidate === 'object') {
              const cand = msg.candidate as WebRtcIceCandidatePayload;
              const pc = rtcPcRef.current;
              if (!pc || !pc.remoteDescription) {
                rtcPendingIceRef.current.push(cand);
              } else {
                void pc.addIceCandidate(cand).catch(() => {});
              }
            } else if (msg.type === 'rtc_unavailable' || msg.type === 'rtc_closed') {
              teardownRtc(false);
              if (socket.readyState === WebSocket.OPEN) {
                socket.send(
                  JSON.stringify({ type: 'stream_config', webrtcActive: false, forceFrame: true }),
                );
              }
            } else if (msg.type === 'pong') {
              const sentTs = Number(msg.ts);
              if (Number.isFinite(sentTs)) {
                rttMsRef.current = Math.max(1, Math.min(2000, Date.now() - sentTs));
              }
            } else if (msg.type === 'stream_notice') {
              setScreenNotice(String(msg.message || ''));
            } else if (msg.type === 'event' && typeof msg.event === 'string') {
              applyRuntimeEvent(msg.event, msg.data);
            } else if (msg.type === 'phone_bridge_request' && typeof msg.id === 'string') {
              const requestId = msg.id;
              const path = typeof msg.path === 'string' ? msg.path : '/status';
              const method = typeof msg.method === 'string' ? msg.method : 'GET';
              const body = typeof msg.body === 'string' ? msg.body : '';
              const bridge = (window as Window & {
                OmniPhoneBridge?: { call?: (path: string, method: string, body: string) => string };
              }).OmniPhoneBridge;
              let status = 503;
              let responseBody = JSON.stringify({
                ok: false,
                error: 'Update OmniDesk Phone so phone control can use the connected session.',
              });
              if (bridge && typeof bridge.call === 'function') {
                try {
                  const raw = bridge.call(path, method, body);
                  const parsed = JSON.parse(raw) as { status?: number; body?: string };
                  status = typeof parsed.status === 'number' ? parsed.status : 200;
                  responseBody = typeof parsed.body === 'string' ? parsed.body : raw;
                } catch (err) {
                  status = 502;
                  responseBody = JSON.stringify({
                    ok: false,
                    error: err instanceof Error ? err.message : 'Phone bridge call failed.',
                  });
                }
              }
              if (socket.readyState === WebSocket.OPEN) {
                socket.send(
                  JSON.stringify({
                    type: 'phone_bridge_response',
                    id: requestId,
                    status,
                    body: responseBody,
                  }),
                );
              }
            } else if (msg.type === 'input_ack') {
              if (msg.ok === false && typeof msg.error === 'string') {
                setActionError(msg.error);
              }
            } else if (msg.type === 'revoked') {
              teardownRtc(false);
              socket.close();
              clearAuthSession('Disconnected by host PC.', false);
            }
          } catch {
            // Ignore malformed JSON control frames
          }
        };

        socket.onclose = (ev) => {
          if (wsRef.current === socket) {
            wsRef.current = null;
          }
          if (pingTimer) {
            clearInterval(pingTimer);
            pingTimer = null;
          }
          teardownRtc(false);
          if (cancelled) return;
          setWsConnected(false);
          if (ev.code === 4001) {
            clearAuthSession('Disconnected by host PC.', false);
            return;
          }
          // 4002 means this old socket was intentionally flushed by a 1-click Revive
          if (ev.code === 4002) {
            return;
          }
          setWsFallbackActive(true);
          reconnectTimer = setTimeout(() => {
            void connectWs(true);
          }, 2500);
        };

        socket.onerror = () => {
          // Let onclose handle cleanup, fallback activation, and retry
        };
      } catch {
        if (!cancelled) {
          setWsConnected(false);
          setWsFallbackActive(true);
          reconnectTimer = setTimeout(() => {
            void connectWs(true);
          }, 3000);
        }
      }
    };

    const wakeAndSyncConnection = () => {
      if (cancelled || !tokenRef.current) return;
      const socket = wsRef.current;
      const stale = isRemoteSocketStale({
        lastPingSentAtMs: lastPingSentAtRef.current,
        lastPongReceivedAtMs: lastPongReceivedAtRef.current,
        nowMs: Date.now(),
        staleThresholdMs: 6500,
      });
      if (!socket || socket.readyState !== WebSocket.OPEN || stale) {
        if (socket && socket.readyState === WebSocket.OPEN) {
          try {
            socket.close(4003, 'Phone wake revive');
          } catch {
            // Ignore
          }
        }
        void reviveConnection({ silent: true });
        return;
      }
      const cfg = streamConfigRef.current;
      socket.send(
        JSON.stringify({
          type: 'stream_config',
          paused: cfg.paused || Boolean(document.hidden),
          forceFrame: !document.hidden && !rtcConnectedRef.current && !cfg.paused,
        }),
      );
      if (!cfg.paused && !rtcConnectedRef.current) {
        requestWebRtc(socket);
      }
      void loadBootstrap();
    };

    const onVisibilityChange = () => {
      if (cancelled || !tokenRef.current) return;
      if (document.hidden) {
        const socket = wsRef.current;
        if (socket && socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: 'stream_config', paused: true }));
        }
        teardownRtc(true);
        return;
      }
      wakeAndSyncConnection();
    };

    const onOnlineOrFocus = () => {
      if (!document.hidden) {
        wakeAndSyncConnection();
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('online', onOnlineOrFocus);
    window.addEventListener('focus', onOnlineOrFocus);
    window.addEventListener('pageshow', onOnlineOrFocus);
    void loadBootstrap();
    void connectWs(false);

    return () => {
      cancelled = true;
      cleanupTimers();
      teardownRtc(false);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('online', onOnlineOrFocus);
      window.removeEventListener('focus', onOnlineOrFocus);
      window.removeEventListener('pageshow', onOnlineOrFocus);
      setWsConnected(false);
      if (ws) {
        ws.onclose = null;
        ws.close();
      }
      if (wsRef.current === ws) {
        wsRef.current = null;
      }
    };
  }, [
    authToken,
    wsReviveNonce,
    remoteFetch,
    loadBootstrap,
    applyRuntimeEvent,
    clearAuthSession,
    teardownRtc,
    requestWebRtc,
    reviveConnection,
  ]);

  // Fallback SSE stream (activates ONLY when WebSocket is unavailable)
  useEffect(() => {
    if (!authToken || wsConnected || !wsFallbackActive) {
      setConnectedSse(false);
      return;
    }
    let cancelled = false;
    let es: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connectSse = async () => {
      if (cancelled || !tokenRef.current) return;
      try {
        const ticketRes = await remoteFetch('/api/remote/sse-ticket', { method: 'POST' });
        const ticketData = await ticketRes.json();
        if (cancelled || !ticketData.ok || !ticketData.ticket) return;

        es = new EventSource(
          `/api/remote/events?ticket=${encodeURIComponent(String(ticketData.ticket))}`,
        );

        es.onopen = () => {
          if (!cancelled) setConnectedSse(true);
        };

        for (const evName of [
          ...REMOTE_REALTIME_FORWARDED_EVENTS,
          'remote_settings',
          'model',
        ]) {
          es.addEventListener(evName, (ev) => {
            try {
              applyRuntimeEvent(evName, JSON.parse((ev as MessageEvent).data));
            } catch {
              // Ignore malformed payload
            }
          });
        }

        es.addEventListener('revoked', () => {
          es?.close();
          clearAuthSession('Disconnected by host PC.');
        });

        es.onerror = () => {
          if (cancelled) return;
          setConnectedSse(false);
          es?.close();
          es = null;
          reconnectTimer = setTimeout(() => {
            void connectSse();
          }, 2500);
        };
      } catch {
        if (!cancelled) setConnectedSse(false);
      }
    };

    void connectSse();

    return () => {
      cancelled = true;
      setConnectedSse(false);
      es?.close();
      if (reconnectTimer) clearTimeout(reconnectTimer);
    };
  }, [authToken, wsConnected, wsFallbackActive, remoteFetch, applyRuntimeEvent, clearAuthSession]);

  // Fallback adaptive HTTP screen polling (activates ONLY when WebSocket is unavailable)
  useEffect(() => {
    if (!authToken || !screenStreaming || boot?.noVision || wsConnected || !wsFallbackActive) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const scheduleNext = () => {
      if (!active) return;
      const delayMs = computeRemoteScreenPollMs({
        hidden: typeof document !== 'undefined' && document.hidden,
        activeTask: activeTaskRef.current,
        recentInteraction: Date.now() < recentInteractionUntilRef.current,
        unchangedStreak: unchangedStreakRef.current,
      });
      if (delayMs === null) return;
      timer = setTimeout(() => {
        void tick();
      }, delayMs);
    };

    const tick = async () => {
      if (!active) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      await fetchScreenFrame(false);
      scheduleNext();
    };

    const onVisible = () => {
      if (!document.hidden && active) {
        if (timer) clearTimeout(timer);
        void tick();
      }
    };

    document.addEventListener('visibilitychange', onVisible);
    void tick();

    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVisible);
      if (timer) clearTimeout(timer);
    };
  }, [authToken, screenStreaming, boot?.noVision, wsConnected, wsFallbackActive, fetchScreenFrame]);

  const scrollChatToBottom = useCallback((behavior: ScrollBehavior = 'auto') => {
    const el = chatScrollRef.current;
    if (!el) return;
    if (behavior === 'smooth' && typeof el.scrollTo === 'function') {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    } else {
      el.scrollTop = el.scrollHeight;
    }
  }, []);

  const handleChatScroll = useCallback(() => {
    const el = chatScrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    shouldStickToBottomRef.current = distanceFromBottom < 96;
  }, []);

  const isStandalone = !authToken && standaloneMode;
  const lastMessageSource = isStandalone ? standaloneMessages : (boot?.messages ?? []);
  const lastMessage = lastMessageSource.length ? lastMessageSource[lastMessageSource.length - 1] : null;
  const latestChatSignature = `${lastMessageSource.length}:${lastMessage?.id ?? ''}:${lastMessage?.text?.length ?? 0}:${lastMessage?.toolCall?.status ?? ''}:${runningSteps.length}:${recentActions.length}:${sendingPrompt ? 1 : 0}:${standaloneRunningLabel ?? ''}`;

  // Scroll ONLY the chat pane to the latest entry (never scrollIntoView, which drags the frozen split screen)
  useEffect(() => {
    if (!latestChatSignature) return;
    shouldStickToBottomRef.current = true;
    const raf = window.requestAnimationFrame(() => scrollChatToBottom('smooth'));
    return () => window.cancelAnimationFrame(raf);
  }, [latestChatSignature, scrollChatToBottom]);

  // Snap chat to bottom whenever layout mode or split pane changes
  useEffect(() => {
    shouldStickToBottomRef.current = true;
    const raf = window.requestAnimationFrame(() => scrollChatToBottom('auto'));
    return () => window.cancelAnimationFrame(raf);
  }, [portraitPane, screenStreaming, isWideLayout, scrollChatToBottom]);

  // Keep chat pinned to latest message when the viewport resizes (mobile keyboard / split frame load)
  useEffect(() => {
    const el = chatScrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (shouldStickToBottomRef.current) {
        scrollChatToBottom('auto');
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [portraitPane, screenStreaming, isWideLayout, scrollChatToBottom]);

  const sendPointerMove = useCallback((x: number, y: number) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'input', action: 'move', x, y }));
    }
  }, []);

  const sendCancelDrag = useCallback(() => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'cancel_drag' }));
    }
  }, []);

  const handleRefreshFrame = useCallback(() => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'stream_config', forceFrame: true }));
      return;
    }
    void fetchScreenFrame(true);
  }, [fetchScreenFrame]);

  const sendTouchAction = useCallback(
    async (payload: Record<string, unknown>, label: string) => {
      setActionError(null);
      recentInteractionUntilRef.current = Date.now() + 3500;
      unchangedStreakRef.current = 0;

      // Instant bidirectional WebSocket input path (<30ms, zero HTTP overhead)
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        inputSeqRef.current += 1;
        ws.send(
          JSON.stringify({
            type: 'input',
            seq: inputSeqRef.current,
            ...payload,
          }),
        );
        setTouchFeedback(label);
        setTimeout(() => setTouchFeedback((prev) => (prev === label ? null : prev)), 1400);
        return;
      }

      // Automatic HTTP fallback when WebSocket is disconnected
      setTouchBusy(true);
      try {
        const res = await remoteFetch('/api/remote/touch', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          setActionError(data.error || 'Action blocked by PC safety policy.');
          return;
        }
        setTouchFeedback(label);
        setTimeout(() => setTouchFeedback((prev) => (prev === label ? null : prev)), 1500);
        setTimeout(() => void fetchScreenFrame(true), 240);
      } catch (err) {
        if (err instanceof Error && err.message !== 'Unauthorized') {
          setActionError(err.message);
        }
      } finally {
        setTouchBusy(false);
      }
    },
    [remoteFetch, fetchScreenFrame],
  );

  const loadRemoteModels = useCallback(async () => {
    setModelError(null);
    setModelLoading(true);
    try {
      if (standaloneModeRef.current) {
        if (!standaloneApiKey.trim()) {
          setRemoteModels([]);
          setRemoteLiveModels([]);
          setModelProviderName('Google Gemini');
          setModelError('Save your Gemini API key above to load models.');
          return;
        }
        const res = await fetchStandaloneGoogleModels(standaloneApiKey);
        if (!res.ok) {
          setModelError(res.error || 'Could not load Gemini models.');
          return;
        }
        setRemoteModels(res.agentModels);
        setRemoteLiveModels(res.liveModels);
        setActiveLiveModel(standaloneSettings.liveModel);
        setModelProviderName('Google Gemini');
        return;
      }
      const res = await remoteFetch('/api/remote/models');
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setModelError(data.error || 'Could not load models from the PC.');
        return;
      }
      setRemoteModels(Array.isArray(data.models) ? data.models : []);
      setRemoteLiveModels(Array.isArray(data.liveModels) ? data.liveModels : []);
      if (Array.isArray(data.providers)) {
        setRemoteProviders(data.providers);
      }
      if (typeof data.activeLiveModel === 'string' && data.activeLiveModel) {
        setActiveLiveModel(data.activeLiveModel);
      }
      setModelProviderName(typeof data.activeProviderName === 'string' ? data.activeProviderName : '');
      if (typeof data.activeModel === 'string') {
        setBoot((prev) =>
          prev
            ? {
                ...prev,
                activeModel: data.activeModel,
                activeProvider:
                  typeof data.activeProvider === 'string' ? data.activeProvider : prev.activeProvider,
                ...(data.activeTier === 'free' || data.activeTier === 'billed' || data.activeTier === 'auto'
                  ? { activeTier: data.activeTier }
                  : {}),
              }
            : prev,
        );
      }
    } catch (err) {
      if (err instanceof Error && err.message !== 'Unauthorized') {
        setModelError(err.message);
      }
    } finally {
      setModelLoading(false);
    }
  }, [remoteFetch, standaloneApiKey, standaloneSettings.liveModel]);

  const handleSaveStandaloneApiKey = useCallback(async (nextKey: string) => {
    const clean = nextKey.trim();
    setStandaloneKeyBusy(true);
    setStandaloneKeyFeedback(null);
    saveStandaloneApiKey(clean);
    setStandaloneApiKey(clean);
    try {
      if (!clean) {
        setStandaloneKeyFeedback('Key cleared.');
        return;
      }
      const models = await fetchStandaloneGoogleModels(clean);
      if (models.ok) {
        setRemoteModels(models.agentModels);
        setRemoteLiveModels(models.liveModels);
        setStandaloneKeyFeedback(`Saved · ${maskApiKey(clean)} (${models.agentModels.length} models)`);
      } else {
        setStandaloneKeyFeedback(models.error || 'Saved, but could not verify key.');
      }
    } finally {
      setStandaloneKeyBusy(false);
    }
  }, []);

  const handleConnectPcFromStandalone = useCallback(() => {
    setControlsOpen(false);
    setActionError(null);
    const nativeHost = getNativePhoneHost();
    if (nativeHost?.openPairing) {
      nativeHost.openPairing();
      return;
    }
    void loadPhonePairingCard();
    setStandaloneMode(false);
  }, []);

  const handleSelectRemoteProvider = async (providerId: ProviderId) => {
    if (modelBusy || isStandalone) return;
    setModelBusy(true);
    setModelError(null);
    try {
      const res = await remoteFetch('/api/remote/provider', {
        method: 'POST',
        body: JSON.stringify({ activeProvider: providerId }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setModelError(data.error || 'Could not switch provider.');
        return;
      }
      setRemoteModels(Array.isArray(data.models) ? data.models : []);
      setRemoteLiveModels(Array.isArray(data.liveModels) ? data.liveModels : []);
      if (Array.isArray(data.providers)) setRemoteProviders(data.providers);
      if (typeof data.activeLiveModel === 'string') setActiveLiveModel(data.activeLiveModel);
      setBoot((prev) =>
        prev
          ? {
              ...prev,
              activeProvider: data.activeProvider ?? prev.activeProvider,
              activeModel: data.activeModel ?? prev.activeModel,
              activeTier: data.activeTier ?? prev.activeTier,
            }
          : prev,
      );
    } catch (err) {
      if (err instanceof Error && err.message !== 'Unauthorized') {
        setModelError(err.message);
      }
    } finally {
      setModelBusy(false);
    }
  };

  const handleSelectRemoteGoogleTier = async (tier: GoogleTierPreference) => {
    if (modelBusy || isStandalone) return;
    setModelBusy(true);
    setModelError(null);
    try {
      const res = await remoteFetch('/api/remote/provider', {
        method: 'POST',
        body: JSON.stringify({ googleTierPreference: tier }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setModelError(data.error || 'Could not switch Gemini tier.');
        return;
      }
      setRemoteModels(Array.isArray(data.models) ? data.models : []);
      setRemoteLiveModels(Array.isArray(data.liveModels) ? data.liveModels : []);
      if (Array.isArray(data.providers)) setRemoteProviders(data.providers);
      setBoot((prev) =>
        prev
          ? {
              ...prev,
              activeModel: data.activeModel ?? prev.activeModel,
              activeTier: data.activeTier ?? prev.activeTier,
            }
          : prev,
      );
    } catch (err) {
      if (err instanceof Error && err.message !== 'Unauthorized') {
        setModelError(err.message);
      }
    } finally {
      setModelBusy(false);
    }
  };

  const handleSelectRemoteModel = async (modelId: string) => {
    if (!modelId || modelBusy) return;
    if (isStandalone) {
      standaloneAbortRef.current?.abort();
      standaloneAbortRef.current = null;
      phoneLiveStopRef.current?.();
      standaloneContextBoundaryRef.current = standaloneMessages.length;
      const saved = saveStandaloneSettings({ ...standaloneSettings, chatModel: modelId });
      setStandaloneSettings(saved);
      setModelMenuOpen(false);
      return;
    }
    setModelBusy(true);
    setModelError(null);
    try {
      const res = await remoteFetch('/api/remote/model', {
        method: 'POST',
        body: JSON.stringify({ selectedModel: modelId }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setModelError(data.error || 'Could not change the model.');
        return;
      }
      setRemoteModels(Array.isArray(data.models) ? data.models : remoteModels);
      setRemoteLiveModels(Array.isArray(data.liveModels) ? data.liveModels : remoteLiveModels);
      if (typeof data.activeLiveModel === 'string' && data.activeLiveModel) {
        setActiveLiveModel(data.activeLiveModel);
      }
      setBoot((prev) =>
        prev
          ? {
              ...prev,
              activeModel: typeof data.activeModel === 'string' ? data.activeModel : modelId,
              activeProvider:
                typeof data.activeProvider === 'string' ? data.activeProvider : prev.activeProvider,
            }
          : prev,
      );
      setModelMenuOpen(false);
    } catch (err) {
      if (err instanceof Error && err.message !== 'Unauthorized') {
        setModelError(err.message);
      }
    } finally {
      setModelBusy(false);
    }
  };

  const handleSelectRemoteLiveModel = async (modelId: string) => {
    if (!modelId || modelBusy) return;
    if (isStandalone) {
      standaloneAbortRef.current?.abort();
      standaloneAbortRef.current = null;
      phoneLiveStopRef.current?.();
      standaloneContextBoundaryRef.current = standaloneMessages.length;
      const saved = saveStandaloneSettings({ ...standaloneSettings, liveModel: modelId });
      setStandaloneSettings(saved);
      setActiveLiveModel(modelId);
      setModelMenuOpen(false);
      return;
    }
    setModelBusy(true);
    setModelError(null);
    try {
      const res = await remoteFetch('/api/remote/live-model', {
        method: 'POST',
        body: JSON.stringify({ selectedLiveModel: modelId }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setModelError(data.error || 'Could not change the Live model.');
        return;
      }
      setRemoteModels(Array.isArray(data.models) ? data.models : remoteModels);
      setRemoteLiveModels(Array.isArray(data.liveModels) ? data.liveModels : remoteLiveModels);
      setActiveLiveModel(typeof data.activeLiveModel === 'string' ? data.activeLiveModel : modelId);
      setModelMenuOpen(false);
    } catch (err) {
      if (err instanceof Error && err.message !== 'Unauthorized') {
        setModelError(err.message);
      }
    } finally {
      setModelBusy(false);
    }
  };

  const handleCreateRemoteSession = useCallback(async () => {
    if (standaloneModeRef.current) {
      handleClearStandaloneChat();
      return;
    }
    try {
      const res = await remoteFetch('/api/remote/sessions', { method: 'POST', body: JSON.stringify({}) });
      const data = await res.json();
      if (res.ok && data?.ok) {
        setBoot((prev) =>
          prev
            ? {
                ...prev,
                activeSessionId: data.activeSessionId ?? prev.activeSessionId,
                sessions: data.sessions ?? prev.sessions,
                messages: [],
                recentActions: [],
              }
            : prev,
        );
      }
    } catch {
      setActionError('Unable to create session.');
    }
  }, [handleClearStandaloneChat, remoteFetch]);

  const handleSwitchRemoteSession = useCallback(
    async (id: string) => {
      try {
        const res = await remoteFetch(`/api/remote/sessions/${encodeURIComponent(id)}/activate`, {
          method: 'POST',
        });
        const data = await res.json();
        if (res.ok && data?.ok) {
          setBoot((prev) =>
            prev
              ? {
                  ...prev,
                  activeSessionId: data.activeSessionId ?? id,
                  sessions: data.sessions ?? prev.sessions,
                  messages: Array.isArray(data.messages) ? data.messages.slice(-60) : prev.messages,
                }
              : prev,
          );
        }
      } catch {
        setActionError('Unable to switch session.');
      }
    },
    [remoteFetch],
  );

  const handleCompactRemoteSession = useCallback(
    async (id: string) => {
      try {
        const res = await remoteFetch(`/api/remote/sessions/${encodeURIComponent(id)}/compact`, {
          method: 'POST',
        });
        if (res.ok) showQuickFeedback('Session compacted');
      } catch {
        setActionError('Unable to compact session.');
      }
    },
    [remoteFetch],
  );

  const handleDeleteRemoteSession = useCallback(
    async (id: string) => {
      try {
        const res = await remoteFetch(`/api/remote/sessions/${encodeURIComponent(id)}`, {
          method: 'DELETE',
        });
        const data = await res.json();
        if (res.ok && data?.ok) {
          setBoot((prev) =>
            prev
              ? {
                  ...prev,
                  activeSessionId: data.activeSessionId ?? prev.activeSessionId,
                  sessions: data.sessions ?? prev.sessions,
                  messages: Array.isArray(data.messages) ? data.messages.slice(-60) : prev.messages,
                }
              : prev,
          );
        }
      } catch {
        setActionError('Unable to delete session.');
      }
    },
    [remoteFetch],
  );

  const handleAppendComposerImages = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      const { added, warning } = await readImageFilesToAttachments(files, composerAttachments.length);
      if (added.length > 0) {
        setComposerAttachments((prev) => [...prev, ...added].slice(0, MAX_CHAT_ATTACHMENTS));
      }
      if (warning) setActionError(warning);
    },
    [composerAttachments.length],
  );

  const handleSendPrompt = async (customPrompt?: string) => {
    const text = (customPrompt ?? promptInput).trim();
    const outgoingAttachments = customPrompt ? [] : composerAttachments;
    if ((!text && outgoingAttachments.length === 0) || sendingPrompt) return;
    setSendingPrompt(true);
    setActionError(null);
    recentInteractionUntilRef.current = Date.now() + 5000;
    if (!customPrompt) {
      setPromptInput('');
      setComposerAttachments([]);
    }

    if (isStandalone) {
      const userItem: ChatStreamItem = {
        id: `sa_u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toISOString(),
        role: 'user',
        text,
        ...(outgoingAttachments.length > 0 ? { attachments: outgoingAttachments } : {}),
      };
      const boundedHistory = standaloneMessages.slice(standaloneContextBoundaryRef.current);
      const freshPerTask = standaloneSettings.freshSessionPerTask !== false;
      const priorHistory = boundedHistory;
      setStandaloneMessages((prev) => [...prev.slice(-79), userItem]);
      setStandaloneRunningLabel('Thinking…');
      const controller = new AbortController();
      standaloneAbortRef.current = controller;
      let phoneToolRan = false;
      let taskSucceeded = false;
      let activeModelName = standaloneSettings.chatModel;
      try {
        const liveChain = buildLiveModelFallbackChain(
          standaloneSettings.liveModel,
          remoteLiveModels.map((m) => m.id),
        );
        const hasFallbackModelAvailable =
          getAvailableStandaloneLiveModels(liveChain, standaloneSettings.googleTier).available
            .length > 0;
        const latestQuota = getStandaloneLiveQuotaSnapshot(
          standaloneSettings.liveModel,
          standaloneSettings.googleTier,
          liveChain,
        );
        const useLiveText = shouldUseSilentLiveForTypedChat({
          quota: latestQuota,
          liveOnlyEnabled: standaloneSettings.liveOnly,
          hasActiveVoiceSession: phoneLive.active,
          hasFallbackModelAvailable,
        });
        activeModelName = useLiveText ? standaloneSettings.liveModel : standaloneSettings.chatModel;
        const onToolEvent = (ev: { name: string; status: 'running' | 'completed' | 'error'; summary: string }) => {
          phoneToolRan = true;
          syncNativeTaskOverlay({
            model: activeModelName,
            caption: ev.summary || ev.name,
            running: ev.status === 'running',
            target: 'phone',
          });
          if (ev.status === 'running') {
            setStandaloneRunningLabel(ev.summary);
            return;
          }
          setStandaloneMessages((prev) => [
            ...prev.slice(-79),
            {
              id: `sa_t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              timestamp: new Date().toISOString(),
              role: 'system',
              text: ev.summary,
              toolCall: {
                name: ev.name,
                args: {},
                status: ev.status === 'completed' ? 'completed' : 'error',
              },
            },
          ]);
          setStandaloneRunningLabel('Finishing…');
        };
        const result = useLiveText
          ? await runStandaloneGeminiLiveTextTurn({
              prompt: text,
              attachments: outgoingAttachments,
              apiKey: standaloneApiKey,
              liveModel: standaloneSettings.liveModel,
              discoveredLiveModels: remoteLiveModels.map((m) => m.id),
              googleTier: standaloneSettings.googleTier,
              chatModel: standaloneSettings.chatModel,
              liveOnly: standaloneSettings.liveOnly,
              freshSessionPerTask: freshPerTask,
              thinkingLevel: standaloneSettings.liveThinkingLevel,
              googleSearch: standaloneSettings.liveGoogleSearch,
              history: priorHistory,
              customAutomations: standaloneSettings.customAutomations,
              activeSession: phoneLive.getStandaloneSession(),
              signal: controller.signal,
              onToolEvent,
            })
          : await runStandaloneGeminiChat({
              prompt: text,
              attachments: outgoingAttachments,
              apiKey: standaloneApiKey,
              model: standaloneSettings.chatModel,
              history: priorHistory,
              freshSessionPerTask: freshPerTask,
              customAutomations: standaloneSettings.customAutomations,
              includeScreenshot: standaloneSettings.includeScreenshotInChat,
              signal: controller.signal,
              onToolEvent,
            });
        taskSucceeded = Boolean(result.ok);
        setStandaloneLiveQuota(
          getStandaloneLiveQuotaSnapshot(
            standaloneSettings.liveModel,
            standaloneSettings.googleTier,
          ),
        );
        if (!result.ok && result.error && result.error !== 'Stopped') {
          setActionError(result.error);
        }
        if (result.reply) {
          setStandaloneMessages((prev) => [
            ...prev.slice(-79),
            {
              id: `sa_a_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              timestamp: new Date().toISOString(),
              role: 'assistant',
              text: result.reply,
            },
          ]);
        }
      } finally {
        if (standaloneAbortRef.current === controller) {
          standaloneAbortRef.current = null;
        }
        setStandaloneRunningLabel(null);
        setSendingPrompt(false);
        if (phoneToolRan && !controller.signal.aborted) {
          syncNativeTaskOverlay({
            model: activeModelName,
            caption: taskSucceeded ? 'Done' : 'Task failed',
            running: false,
            target: 'phone',
          });
          window.setTimeout(() => {
            returnToOmniPhoneApp();
          }, 450);
        }
      }
      return;
    }

    const optimistic = createOptimisticUserMessage(
      text,
      outgoingAttachments.length > 0 ? outgoingAttachments : undefined,
    );
    setBoot((prev) =>
      prev ? { ...prev, messages: [...prev.messages.slice(-79), optimistic] } : prev,
    );

    const dispatchPairedPrompt = async (): Promise<{
      ok: boolean;
      status: number;
      error?: string;
    }> => {
      const res = await remoteFetch('/api/remote/chat', {
        method: 'POST',
        body: JSON.stringify({
          prompt: text,
          ...(outgoingAttachments.length > 0 ? { attachments: outgoingAttachments } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      return {
        ok: Boolean(res.ok && data?.ok !== false),
        status: res.status,
        error: typeof data?.error === 'string' ? data.error : undefined,
      };
    };

    try {
      let outcome = await dispatchPairedPrompt();
      if (!outcome.ok && isRecoverableRemotePromptError(outcome.status, outcome.error)) {
        const revivedToken = await reviveConnection({ silent: true });
        if (revivedToken) {
          outcome = await dispatchPairedPrompt();
        }
      }
      if (!outcome.ok) {
        setBoot((prev) =>
          prev
            ? { ...prev, messages: removeOptimisticMessage(prev.messages, optimistic.id) }
            : prev,
        );
        if (!customPrompt) {
          setPromptInput((cur) => resolveRestoredDraft(cur, text));
        }
        setActionError(outcome.error || 'Could not send task.');
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err || '');
      let recovered = false;
      if (isRecoverableRemotePromptError(null, errMsg)) {
        try {
          const revivedToken = await reviveConnection({ silent: true });
          if (revivedToken) {
            const retryOutcome = await dispatchPairedPrompt();
            if (retryOutcome.ok) {
              recovered = true;
            }
          }
        } catch {
          // Fall through to clean failure restoration
        }
      }
      if (!recovered) {
        setBoot((prev) =>
          prev
            ? { ...prev, messages: removeOptimisticMessage(prev.messages, optimistic.id) }
            : prev,
        );
        if (!customPrompt) {
          setPromptInput((cur) => resolveRestoredDraft(cur, text));
        }
        if (errMsg && errMsg !== 'Unauthorized') {
          setActionError(errMsg);
        } else if (errMsg === 'Unauthorized') {
          setActionError('Session reconnecting—please tap send again.');
        }
      }
    } finally {
      setSendingPrompt(false);
    }
  };

  const handleAbort = async () => {
    setActionError(null);
    if (isStandalone) {
      standaloneAbortRef.current?.abort();
      standaloneAbortRef.current = null;
      stopLocalPhoneGesture();
      setStandaloneRunningLabel(null);
      setSendingPrompt(false);
      phoneLive.stop(false, phoneLive.handsFree);
      return;
    }
    try {
      await remoteFetch('/api/remote/abort', {
        method: 'POST',
        body: JSON.stringify({ hardStop: false }),
      });
    } catch {
      // Handled
    }
  };

  const handleResume = async () => {
    setActionError(null);
    try {
      await remoteFetch('/api/remote/resume', { method: 'POST' });
    } catch {
      // Handled
    }
  };

  const handleResolveConfirmation = async (id: string, approved: boolean) => {
    try {
      await remoteFetch('/api/remote/approve', {
        method: 'POST',
        body: JSON.stringify({ kind: 'confirmation', id, approved }),
      });
    } catch {
      // Handled
    }
  };

  const handleResolvePause = async (
    id: string,
    payload: { choice?: string; reply?: string; cancelled?: boolean },
  ) => {
    try {
      await remoteFetch('/api/remote/approve', {
        method: 'POST',
        body: JSON.stringify({ kind: 'pause', id, ...payload }),
      });
      setPauseReplyInput('');
    } catch {
      // Handled
    }
  };

  const handleDisconnect = async () => {
    setControlsOpen(false);
    setActionError(null);
    setPairingError(null);
    const activeBearer = tokenRef.current;
    tokenRef.current = null;
    if (activeBearer) {
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 2500);
      try {
        await fetch('/api/remote/disconnect', {
          method: 'POST',
          headers: { Authorization: `Bearer ${activeBearer}` },
          signal: controller.signal,
        });
      } catch {
        // Ignore network errors or timeout on disconnect
      } finally {
        window.clearTimeout(timeoutId);
      }
    }
    syncNativeSession(null);
    persistSessionCode(null);
    clearAuthSession(undefined, false);
    const nativeHost = getNativePhoneHost();
    nativeHost?.clearSavedSession?.();
    if (nativeHost?.openStandaloneMode) {
      setStandaloneMode(true);
      nativeHost.openStandaloneMode();
    }
  };

  const handleRefreshConnection = async () => {
    if (revivingRef.current || refreshingConnection || pairingBusy) return;
    setRefreshingConnection(true);
    setPairingError(null);
    let statusNetworkError = false;
    let hostEnabled = remoteEnabledOnHost;
    try {
      const statusRes = await fetch('/api/remote/status', { cache: 'no-store' });
      const statusData = (await statusRes.json()) as { enabled?: boolean };
      hostEnabled = Boolean(statusData.enabled);
      setRemoteEnabledOnHost(hostEnabled);
    } catch {
      statusNetworkError = true;
    }

    try {
      const savedCode = lastSessionCode || readPersistedSessionCode();
      const nativeToken = (
        window as Window & { __omnideskNativeSession?: { token?: string; sessionCode?: string } }
      ).__omnideskNativeSession?.token;
      const validNativeToken = nativeToken && isRemoteBearerToken(nativeToken) ? nativeToken : undefined;

      if ((savedCode || validNativeToken) && hostEnabled !== false) {
        const revived = await reviveConnection({
          silent: false,
          explicitSessionCode: savedCode || undefined,
          explicitToken: validNativeToken,
        });
        if (revived) return;
        if (statusNetworkError) {
          setPairingError('Unable to reach your PC. Check Wi-Fi or HTTPS tunnel, then tap Refresh.');
        }
        return;
      }

      if (pairingCodeInput.trim()) {
        await exchangeCode(pairingCodeInput, deviceLabelInput);
        return;
      }

      const nativeHost = getNativePhoneHost();
      if (nativeHost?.reconnectSession) {
        nativeHost.reconnectSession();
        return;
      }

      if (statusNetworkError) {
        setPairingError('Unable to reach your PC. Check Wi-Fi or HTTPS tunnel, then tap Refresh.');
      }
    } finally {
      setRefreshingConnection(false);
    }
  };

  const handleForgetSavedSession = () => {
    persistSessionCode(null);
    syncNativeSession(null);
    clearAuthSession(undefined, false);
    setPairingError(null);
  };

  const handleCopySessionCode = async (code: string) => {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      // Fallback for restricted clipboard contexts
    }
    setCopiedSessionCode(true);
    setTimeout(() => setCopiedSessionCode(false), 1800);
  };

  // Screen Wake Lock while streaming so Android/iOS doesn't dim or sleep mid-control
  useEffect(() => {
    if (!authToken || !screenStreaming) {
      if (wakeLockRef.current) {
        void wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
      }
      return;
    }
    let active = true;
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    };
    const acquire = async () => {
      if (!active || document.hidden || !nav.wakeLock) return;
      try {
        wakeLockRef.current = await nav.wakeLock.request('screen');
      } catch {
        // Ignore browser wake lock denial
      }
    };
    void acquire();
    const onVis = () => {
      if (!document.hidden && active) void acquire();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVis);
      if (wakeLockRef.current) {
        void wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
      }
    };
  }, [authToken, screenStreaming]);

  const activeControlTarget: ControlTarget = isStandalone
    ? 'phone'
    : (boot?.controlTarget?.activeTarget ?? 'pc');
  const savedAutomations = isStandalone
    ? standaloneSettings.customAutomations
    : (boot?.customAutomations ?? []);
  const enabledAutomations = savedAutomations.filter((a) => a.enabled);
  const embeddedPlayAutomation = useMemo(
    () => findEmbeddedPlayMusicAutomation(savedAutomations, activeControlTarget),
    [savedAutomations, activeControlTarget],
  );
  const liveAutoDelegate = isStandalone ? !standaloneSettings.liveOnly : Boolean(boot?.liveAutoDelegate);
  const liveOnly = !liveAutoDelegate;

  const showQuickFeedback = useCallback((text: string) => {
    setMediaFeedback(text);
    if (mediaFeedbackTimerRef.current) clearTimeout(mediaFeedbackTimerRef.current);
    mediaFeedbackTimerRef.current = setTimeout(() => {
      setMediaFeedback((prev) => (prev === text ? null : prev));
    }, 1700);
  }, []);

  const handleSaveRemoteAutomations = useCallback(
    async (next: CustomAutomation[]) => {
      if (standaloneModeRef.current) {
        setStandaloneSettings((prev) =>
          saveStandaloneSettings({ ...prev, customAutomations: next }),
        );
        return;
      }
      const res = await remoteFetch('/api/remote/automations', {
        method: 'PUT',
        body: JSON.stringify({ customAutomations: next }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Could not save custom actions.');
      }
      setBoot((prev) =>
        prev
          ? {
              ...prev,
              customAutomations: Array.isArray(data.customAutomations)
                ? data.customAutomations
                : next,
              liveAutoDelegate:
                typeof data.liveAutoDelegate === 'boolean'
                  ? data.liveAutoDelegate
                  : prev.liveAutoDelegate,
            }
          : prev,
      );
    },
    [remoteFetch],
  );

  const handleToggleRemoteAutoDelegate = useCallback(
    async (nextVal: boolean) => {
      setActionError(null);
      if (standaloneModeRef.current) {
        setStandaloneSettings((prev) =>
          saveStandaloneSettings({ ...prev, liveOnly: !nextVal }),
        );
        return;
      }
      try {
        const res = await remoteFetch('/api/remote/automations', {
          method: 'PUT',
          body: JSON.stringify({ liveAutoDelegate: nextVal }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          setActionError(data.error || 'Could not update Live delegation mode.');
          return;
        }
        setBoot((prev) => (prev ? { ...prev, liveAutoDelegate: nextVal } : prev));
      } catch {
        setActionError('Unable to reach PC to update setting.');
      }
    },
    [remoteFetch],
  );

  const handleFetchRemoteBrowsers = useCallback(async () => {
    if (standaloneModeRef.current) {
      const res = await listLocalPhoneBrowsers();
      return { phoneBrowsers: res.ok ? res.browsers : [], pcBrowsers: [] };
    }
    const res = await remoteFetch('/api/remote/browsers');
    const data = await res.json();
    if (!res.ok || !data?.ok) {
      return { phoneBrowsers: [], pcBrowsers: [] };
    }
    return {
      phoneBrowsers: Array.isArray(data.phoneBrowsers) ? data.phoneBrowsers : [],
      pcBrowsers: Array.isArray(data.pcBrowsers) ? data.pcBrowsers : [],
    };
  }, [remoteFetch]);

  const handleRunRemoteAutomation = useCallback(
    async (id: string): Promise<{ ok: boolean; message: string }> => {
      setActionError(null);
      if (standaloneModeRef.current) {
        const auto = standaloneSettings.customAutomations.find((a) => a.id === id);
        if (!auto) {
          return { ok: false, message: 'Custom action not found.' };
        }
        const activeModel = standaloneSettings.liveOnly
          ? standaloneSettings.liveModel
          : standaloneSettings.chatModel;
        setStandaloneRunningLabel(`Running ${auto.name}…`);
        syncNativeTaskOverlay({
          model: activeModel,
          caption: `Running ${auto.name}…`,
          running: true,
          target: 'phone',
        });
        let succeeded = false;
        try {
          const res = await runLocalCustomAutomation(auto);
          succeeded = res.ok;
          showQuickFeedback(res.summary);
          if (!res.ok) setActionError(res.summary);
          return { ok: res.ok, message: res.summary };
        } finally {
          setStandaloneRunningLabel(null);
          syncNativeTaskOverlay({
            model: activeModel,
            caption: succeeded ? `${auto.name} done` : `${auto.name} failed`,
            running: false,
            target: 'phone',
          });
          window.setTimeout(() => {
            returnToOmniPhoneApp();
          }, 450);
        }
      }
      try {
        const res = await remoteFetch(`/api/remote/automations/${encodeURIComponent(id)}/run`, {
          method: 'POST',
        });
        const data = await res.json();
        const message = String(
          data?.result?.summary || data?.error || (data?.ok ? 'Done.' : 'Failed.'),
        );
        showQuickFeedback(message);
        if (!data?.ok) setActionError(message);
        return { ok: Boolean(data?.ok), message };
      } catch {
        const message = 'Unable to reach PC to run custom action.';
        setActionError(message);
        return { ok: false, message };
      }
    },
    [remoteFetch, showQuickFeedback, standaloneSettings.customAutomations],
  );

  const handleSendMediaAction = useCallback(
    async (action: MediaControlAction, label: string) => {
      if (mediaBusy) return;
      const computeNext = (prev: boolean) => {
        if (action === 'play' || action === 'next' || action === 'previous') return true;
        if (action === 'pause' || action === 'stop') return false;
        if (action === 'play_pause') return !prev;
        return prev;
      };
      if (standaloneModeRef.current) {
        setMediaBusy(true);
        setActionError(null);
        if (
          embeddedPlayAutomation &&
          (action === 'play' || (action === 'play_pause' && !mediaPlayingByTarget.phone))
        ) {
          try {
            const autoRes = await runLocalCustomAutomation(embeddedPlayAutomation);
            if (!autoRes.ok) {
              setActionError(autoRes.error || autoRes.summary);
              return;
            }
            setMediaPlayingByTarget((prev) => ({ ...prev, phone: true }));
            showQuickFeedback(`Playing: ${embeddedPlayAutomation.name}`);
          } finally {
            setMediaBusy(false);
          }
          return;
        }
        const optimistic = computeNext(mediaPlayingByTarget.phone);
        if (action === 'play_pause' || action === 'play' || action === 'pause' || action === 'stop' || action === 'next' || action === 'previous') {
          setMediaPlayingByTarget((prev) => ({ ...prev, phone: optimistic }));
        }
        try {
          const res = await executeLocalPhoneAction({
            action: 'key',
            key: mapMediaActionToAndroidKey(action),
          });
          if (!res.ok) {
            setMediaPlayingByTarget((prev) => ({ ...prev, phone: !optimistic }));
            setActionError(res.error || `Could not send ${label}.`);
            return;
          }
          const finalPlaying =
            res.data && typeof res.data.mediaPlaying === 'boolean'
              ? res.data.mediaPlaying
              : optimistic;
          if (action === 'play_pause' || action === 'play' || action === 'pause' || action === 'stop' || action === 'next' || action === 'previous') {
            setMediaPlayingByTarget((prev) => ({ ...prev, phone: finalPlaying }));
          }
          const feedbackLabel =
            action === 'play_pause' ? (finalPlaying ? 'Playing' : 'Paused') : label;
          showQuickFeedback(`Phone: ${feedbackLabel}`);
        } finally {
          setMediaBusy(false);
        }
        return;
      }
      if (!tokenRef.current) return;
      setMediaBusy(true);
      setActionError(null);
      const targetKey = activeControlTarget === 'phone' ? 'phone' : 'pc';
      const prevPlaying = mediaPlayingByTarget[targetKey];
      const optimistic = computeNext(prevPlaying);
      if (action === 'play_pause' || action === 'play' || action === 'pause' || action === 'stop' || action === 'next' || action === 'previous') {
        setMediaPlayingByTarget((prev) => ({ ...prev, [targetKey]: optimistic }));
      }
      try {
        const res = await remoteFetch('/api/remote/media', {
          method: 'POST',
          body: JSON.stringify({ action, target: activeControlTarget }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          setMediaPlayingByTarget((prev) => ({ ...prev, [targetKey]: prevPlaying }));
          setActionError(data.error || `Could not send ${label}.`);
          return;
        }
        const finalPlaying =
          typeof data.mediaPlaying === 'boolean' ? data.mediaPlaying : optimistic;
        if (action === 'play_pause' || action === 'play' || action === 'pause' || action === 'stop' || action === 'next' || action === 'previous') {
          setMediaPlayingByTarget((prev) => ({ ...prev, [targetKey]: finalPlaying }));
        }
        const feedbackLabel =
          action === 'play_pause' ? (finalPlaying ? 'Playing' : 'Paused') : label;
        showQuickFeedback(`${activeControlTarget === 'phone' ? 'Phone' : 'PC'}: ${feedbackLabel}`);
      } catch {
        setMediaPlayingByTarget((prev) => ({ ...prev, [targetKey]: prevPlaying }));
        setActionError(`Unable to send ${label}.`);
      } finally {
        setMediaBusy(false);
      }
    },
    [activeControlTarget, embeddedPlayAutomation, mediaBusy, mediaPlayingByTarget, remoteFetch, showQuickFeedback],
  );

  const handleQuickPhoneKey = useCallback(
    async (key: AndroidPhoneKey, label: string) => {
      if (mediaBusy) return;
      if (standaloneModeRef.current) {
        setMediaBusy(true);
        setActionError(null);
        try {
          const res = await executeLocalPhoneAction({ action: 'key', key });
          if (!res.ok) {
            setActionError(res.error || `Could not press ${label}.`);
            return;
          }
          showQuickFeedback(`Phone: ${label}`);
        } finally {
          setMediaBusy(false);
        }
        return;
      }
      if (!tokenRef.current) return;
      setMediaBusy(true);
      setActionError(null);
      try {
        const res = await remoteFetch('/api/remote/touch', {
          method: 'POST',
          body: JSON.stringify({ action: 'hotkey', keys: key, target: 'phone' }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          setActionError(data.error || `Could not press ${label}.`);
          return;
        }
        showQuickFeedback(`Phone: ${label}`);
      } catch {
        setActionError(`Unable to press ${label}.`);
      } finally {
        setMediaBusy(false);
      }
    },
    [mediaBusy, remoteFetch, showQuickFeedback],
  );

  const handleSelectTarget = async (next: ControlTarget) => {
    if (swappingTarget || !tokenRef.current || next === activeControlTarget) return;
    setSwappingTarget(true);
    setActionError(null);
    try {
      const res = await remoteFetch('/api/remote/target', {
        method: 'POST',
        body: JSON.stringify({ target: next }),
      });
      const data = await res.json();
      if (res.ok && data?.controlTarget) {
        setBoot((prev) => (prev ? { ...prev, controlTarget: data.controlTarget } : prev));
      } else {
        setActionError(data?.error || 'Could not switch PC / Phone target.');
      }
    } catch {
      setActionError('Unable to reach PC to switch target.');
    } finally {
      setSwappingTarget(false);
    }
  };

  const handleSwapTarget = async () => {
    await handleSelectTarget(swapControlTarget(activeControlTarget));
  };

  const handleLiveControlTarget = useCallback((nextTarget: ControlTargetState) => {
    setBoot((prev) => (prev ? { ...prev, controlTarget: nextTarget } : prev));
  }, []);

  const handleStandaloneTranscript = useCallback((role: 'user' | 'assistant', text: string) => {
    const clean = text.trim();
    if (!clean) return;
    setStandaloneMessages((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.role === role && last.id.startsWith('sa_live_')) {
        return [...prev.slice(0, -1), { ...last, text: clean }];
      }
      return [
        ...prev.slice(-79),
        {
          id: `sa_live_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          timestamp: new Date().toISOString(),
          role,
          text: clean,
        },
      ];
    });
  }, []);

  const handleStandaloneToolMessage = useCallback(
    (name: string, status: 'completed' | 'error', text: string) => {
      setStandaloneMessages((prev) => [
        ...prev.slice(-79),
        {
          id: `sa_lt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          timestamp: new Date().toISOString(),
          role: 'system',
          text,
          toolCall: { name, args: {}, status },
        },
      ]);
    },
    [],
  );

  const phoneLive = usePhoneLiveVoice({
    remoteFetch,
    activeTarget: activeControlTarget,
    enabled: (Boolean(authToken) && !boot?.arbiter?.hardStopped) || isStandalone,
    onStatus: setPttStatus,
    onError: setActionError,
    onControlTarget: handleLiveControlTarget,
    standalone: isStandalone
      ? {
          enabled: true,
          apiKey: standaloneApiKey,
          liveModel: standaloneSettings.liveModel,
          discoveredLiveModels: remoteLiveModels.map((m) => m.id),
          googleTier: standaloneSettings.googleTier,
          chatModel: standaloneSettings.chatModel,
          liveOnly: standaloneSettings.liveOnly,
          thinkingLevel: standaloneSettings.liveThinkingLevel,
          googleSearch: standaloneSettings.liveGoogleSearch,
          proactiveVideo: standaloneSettings.liveProactiveVideo,
          history:
            standaloneSettings.freshSessionPerTask !== false
              ? []
              : standaloneMessages
                  .slice(standaloneContextBoundaryRef.current)
                  .filter(
                    (m): m is ChatStreamItem & { role: 'user' | 'assistant' } =>
                      (m.role === 'user' || m.role === 'assistant') &&
                      !m.toolCall &&
                      Boolean(m.text.trim()),
                  )
                  .slice(-4)
                  .map((m) => ({ role: m.role, text: m.text })),
          customAutomations: standaloneSettings.customAutomations,
          onTranscriptMessage: handleStandaloneTranscript,
          onToolMessage: handleStandaloneToolMessage,
          onQuotaChange: setStandaloneLiveQuota,
        }
      : undefined,
  });

  const stopLiveMic = useCallback(() => {
    liveMicActiveRef.current = false;
    setLiveMicActive(false);
    setPttActive(false);
    phoneLive.stop();
    setPttTranscript('');
  }, [phoneLive.stop]);
  phoneLiveStopRef.current = stopLiveMic;

  const stopPttAndDispatch = useCallback(
    async (_dispatchTranscript: boolean) => {
      if (pttHeartbeatTimerRef.current) {
        clearInterval(pttHeartbeatTimerRef.current);
        pttHeartbeatTimerRef.current = null;
      }
      pttGuardRef.current.release();
      setPttActive(false);
      phoneLive.stop();
      setPttTranscript('');
    },
    [phoneLive.stop],
  );

  const startHoldToTalk = () => {
    if (pttActive || liveMicActive || (!tokenRef.current && !standaloneModeRef.current)) return;
    setActionError(null);
    pttGuardRef.current.press(Date.now());
    setPttActive(true);
    setPttStatus('Gemini Live is listening. Release to stop.');
    void phoneLive.start();

    if (pttHeartbeatTimerRef.current) clearInterval(pttHeartbeatTimerRef.current);
    pttHeartbeatTimerRef.current = setInterval(() => {
      if (document.hidden || !pttGuardRef.current.heartbeat(Date.now())) {
        void stopPttAndDispatch(true);
      }
    }, 150);
  };

  const toggleLiveMic = () => {
    if (liveMicActiveRef.current || phoneLive.activeRef.current) {
      stopLiveMic();
      return;
    }
    if (!tokenRef.current && !standaloneModeRef.current) return;
    setActionError(null);
    liveMicActiveRef.current = true;
    setLiveMicActive(true);
    setPttTranscript('');
    setPttStatus('Starting Gemini Live…');
    void phoneLive.start();
  };

  const handleTestMic = async () => {
    if (micTesting) {
      micTestCleanupRef.current?.();
      return;
    }
    setActionError(null);
    setMicTestNote(null);
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      setMicTestNote('Mic check needs HTTPS (Start Anywhere Tunnel QR) or localhost.');
      setTimeout(() => setMicTestNote(null), 3500);
      return;
    }
    setMicTesting(true);
    setMicTestLevel(0);
    let stream: MediaStream | null = null;
    let audioCtx: AudioContext | null = null;
    let rafId = 0;
    let stopTimer: ReturnType<typeof setTimeout> | null = null;
    let peak = 0;

    const cleanup = (finishNote?: string) => {
      if (rafId) cancelAnimationFrame(rafId);
      if (stopTimer) clearTimeout(stopTimer);
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
        stream = null;
      }
      if (audioCtx) {
        void audioCtx.close().catch(() => {});
        audioCtx = null;
      }
      micTestCleanupRef.current = null;
      setMicTesting(false);
      setMicTestLevel(0);
      if (finishNote) {
        setMicTestNote(finishNote);
        setTimeout(() => setMicTestNote((prev) => (prev === finishNote ? null : prev)), 3000);
      }
    };
    micTestCleanupRef.current = () => cleanup();

    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const AudioCtxCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (typeof AudioCtxCtor === 'function') {
        audioCtx = new AudioCtxCtor();
        const source = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        const buf = new Uint8Array(analyser.frequencyBinCount);
        const sample = () => {
          analyser.getByteTimeDomainData(buf);
          let sum = 0;
          for (let i = 0; i < buf.length; i += 1) {
            const v = (buf[i] - 128) / 128;
            sum += v * v;
          }
          const rms = Math.sqrt(sum / buf.length);
          const pct = Math.min(100, Math.round(rms * 320));
          if (pct > peak) peak = pct;
          setMicTestLevel(pct);
          rafId = requestAnimationFrame(sample);
        };
        rafId = requestAnimationFrame(sample);
      }
      stopTimer = setTimeout(() => {
        cleanup(peak >= 8 ? 'Mic looks good' : 'Mic active (speak louder to test)');
      }, 2400);
    } catch {
      cleanup('Mic permission blocked or unavailable.');
    }
  };

  useEffect(() => {
    liveMicActiveRef.current = phoneLive.active && voiceMode === 'live';
    setLiveMicActive(liveMicActiveRef.current);
    if (!phoneLive.active) setPttActive(false);
    if (phoneLive.transcript) setPttTranscript(phoneLive.transcript);
  }, [phoneLive.active, phoneLive.transcript, voiceMode]);

  useEffect(() => {
    const api = {
      start: () => {
        if (!tokenRef.current && !standaloneModeRef.current) return 'unpaired';
        setVoiceMode('live');
        liveMicActiveRef.current = true;
        setLiveMicActive(true);
        void phoneLive.start();
        return 'ok';
      },
      stop: () => {
        stopLiveMic();
        return 'ok';
      },
      toggle: () => {
        if (phoneLive.activeRef.current) {
          stopLiveMic();
          return 'stopped';
        }
        if (!tokenRef.current && !standaloneModeRef.current) return 'unpaired';
        setVoiceMode('live');
        liveMicActiveRef.current = true;
        setLiveMicActive(true);
        void phoneLive.start();
        return 'started';
      },
      toggleAiMute: () => {
        phoneLive.toggleAiMute();
        return phoneLive.aiMuted ? 'unmuted' : 'muted';
      },
    };
    (window as unknown as { OmniPhoneLive?: typeof api }).OmniPhoneLive = api;
    return () => {
      delete (window as unknown as { OmniPhoneLive?: typeof api }).OmniPhoneLive;
    };
  }, [phoneLive.activeRef, phoneLive.aiMuted, phoneLive.start, phoneLive.toggleAiMute, stopLiveMic]);

  // Keep Live Voice conversations running when OmniDesk Phone is minimized
  // (e.g., during phone-wide actions like Home / opening YouTube Music) so the
  // floating Voice Orb capsule stays live; only release finger-press Hold-to-Talk.
  useEffect(() => {
    const onVis = () => {
      if (!document.hidden) return;
      const hasNativeHost = Boolean(
        (window as unknown as { OmniPhoneLiveNative?: NativePhoneHost }).OmniPhoneLiveNative,
      );
      const pttHolding = pttGuardRef.current.isActive();
      const keepAlive = shouldKeepPhoneLiveVoiceOnHide({
        liveActive: phoneLive.activeRef.current,
        liveConnecting: phoneLive.connectingRef.current,
        pttHolding,
        hasNativeHost,
      });
      if (!keepAlive && (liveMicActiveRef.current || phoneLive.activeRef.current || pttHolding)) {
        if (pttHolding) {
          void stopPttAndDispatch(true);
        } else {
          stopLiveMic();
        }
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      micTestCleanupRef.current?.();
      if (pttHeartbeatTimerRef.current) clearInterval(pttHeartbeatTimerRef.current);
    };
  }, [phoneLive.activeRef, phoneLive.connectingRef, stopLiveMic, stopPttAndDispatch]);

  useEffect(() => {
    if (boot?.arbiter?.hardStopped && (liveMicActiveRef.current || phoneLive.activeRef.current)) {
      stopLiveMic();
    }
  }, [boot?.arbiter?.hardStopped, phoneLive.activeRef, stopLiveMic]);

  const activeSessionCode = device?.sessionCode
    ? formatRemoteSessionCode(device.sessionCode)
    : lastSessionCode
      ? formatRemoteSessionCode(lastSessionCode)
      : null;

  const [mobileWorkingSec, setMobileWorkingSec] = useState(0);
  const standaloneBusy = isStandalone && (sendingPrompt || Boolean(standaloneRunningLabel));
  const anyTaskActive = taskRunning || runningSteps.length > 0 || standaloneBusy;
  const activeTaskLabel = isStandalone
    ? standaloneRunningLabel || (sendingPrompt ? 'Working…' : null)
    : runningSteps.length > 0
      ? runningSteps[runningSteps.length - 1].label
      : taskRunning
        ? 'Working…'
        : null;

  useEffect(() => {
    if (!anyTaskActive) {
      setMobileWorkingSec(0);
      return;
    }
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setMobileWorkingSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [anyTaskActive]);

  const standaloneLiveChain = useMemo(
    () =>
      isStandalone
        ? buildLiveModelFallbackChain(
            standaloneSettings.liveModel,
            remoteLiveModels.map((m) => m.id),
          )
        : [],
    [isStandalone, standaloneSettings.liveModel, remoteLiveModels],
  );

  // Unpaired state (when user explicitly chooses PC pairing): render extracted PhonePairingCard
  if (!authToken && !standaloneMode) {
    const nativeHost = getNativePhoneHost();
    return (
      <Suspense fallback={<StartupSplash />}>
        <PhonePairingCard
          theme={theme}
          onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          remoteEnabledOnHost={remoteEnabledOnHost}
          pairingError={pairingError}
          lastSessionCode={lastSessionCode}
          pairingCodeInput={pairingCodeInput}
          onPairingCodeChange={setPairingCodeInput}
          deviceLabelInput={deviceLabelInput}
          onDeviceLabelChange={setDeviceLabelInput}
          reviving={reviving}
          pairingBusy={pairingBusy}
          refreshingConnection={refreshingConnection}
          isNativePhoneApp={Boolean(nativeHost)}
          onRefreshConnection={() => void handleRefreshConnection()}
          onForgetSavedSession={handleForgetSavedSession}
          onOpenNativePairing={nativeHost?.openPairing ? () => nativeHost.openPairing?.() : undefined}
          onUseStandalone={() => {
            setStandaloneMode(true);
            if (nativeHost?.openStandaloneMode) {
              nativeHost.openStandaloneMode();
            }
          }}
          onSubmitCode={() => void exchangeCode(pairingCodeInput, deviceLabelInput)}
        />
      </Suspense>
    );
  }

  const arbiter = boot?.arbiter;
  const hardStopped = Boolean(arbiter?.hardStopped);
  const streamTransport: 'webrtc' | 'ws' | 'http' = rtcConnected
    ? 'webrtc'
    : wsConnected
      ? 'ws'
      : 'http';
  const transportBadge = resolveRemoteTransportBadge({
    screenStreaming,
    rtcConnected,
    wsConnected,
    connectedSse,
  });
  const visibleMessages = (isStandalone ? standaloneMessages : (boot?.messages ?? [])).filter(
    (m) => m.text?.trim() || m.toolCall,
  );

  const handleToggleScreenStreaming = () => {
    const next = computeNextScreenToggleState({ screenStreaming });
    setScreenStreaming(next.screenStreaming);
    setPortraitPane(next.portraitPane);
    setFullscreenScreen(next.fullscreenScreen);
    if (!next.screenStreaming) {
      setScreenNotice(null);
    }
  };

  const screenSection = screenStreaming ? (
    <Suspense
      fallback={
        <div className="flex-1 min-h-[200px] bg-zinc-950 text-zinc-400 flex items-center justify-center text-xs">
          Connecting screen…
        </div>
      }
    >
      <RemoteScreenStage
        screenFrame={screenFrame}
        rtcStream={rtcStream}
        screenNotice={screenNotice}
        screenStreaming={screenStreaming}
        disconnected={!wsConnected && !connectedSse}
        streamMode={streamMode}
        streamTransport={streamTransport}
        transportBadge={transportBadge}
        compactLandscape={isWideLayout}
        compactSplit={!isWideLayout && portraitPane === 'split'}
        annotations={annotations}
        aiCursor={aiCursor}
        touchBusy={touchBusy}
        touchFeedback={touchFeedback}
        fullscreen={fullscreenScreen}
        onToggleFullscreen={setFullscreenScreen}
        onToggleStreaming={handleToggleScreenStreaming}
        onChangeStreamMode={setStreamMode}
        onRefreshFrame={() => {
          if (!rtcConnected && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
            requestWebRtc(wsRef.current);
          }
          handleRefreshFrame();
        }}
        onReconnect={() => void reviveConnection({ silent: false })}
        onCancelDrag={sendCancelDrag}
        onZoomChange={setScreenZoom}
        onSendPointerMove={sendPointerMove}
        onSendTouchAction={sendTouchAction}
      />
    </Suspense>
  ) : null;

  const activeLiveQuota = isStandalone ? standaloneLiveQuota : (boot?.liveQuota ?? null);
  const isGoogleRemote = isStandalone || boot?.activeProvider === 'google';
  const fallbackPhoneQuota = {
    dateKey: new Date().toISOString().slice(0, 10),
    tier:
      (isStandalone ? standaloneSettings.googleTier : boot?.activeTier) === 'billed'
        ? ('billed' as const)
        : ('free' as const),
    activeModel: activeLiveModel || standaloneSettings.liveModel || 'gemini-4-live',
    dailyMinuteLimit: 15,
    dailySessionLimit: 20,
    usedMinutes: 0,
    remainingMinutes: 15,
    sessionsToday: 0,
    usedPercent: 0,
    remainingPercent: 100,
    modelExhausted: false,
    cooldownRemainingSec: 0,
    status: 'ok' as const,
    statusLabel: '',
    lastError: null,
    updatedAt: new Date().toISOString(),
  };
  const standaloneHasLiveFallback = isStandalone
    ? getAvailableStandaloneLiveModels(standaloneLiveChain, standaloneSettings.googleTier).available
        .length > 0
    : true;
  const isPhoneLiveExecution =
    isGoogleRemote &&
    shouldUseSilentLiveForTypedChat({
      quota: activeLiveQuota ?? fallbackPhoneQuota,
      liveOnlyEnabled: liveOnly,
      hasActiveVoiceSession: phoneLive.active,
      hasFallbackModelAvailable: standaloneHasLiveFallback,
    });
  const effectiveWorkingModel = isPhoneLiveExecution
    ? activeLiveModel || (isStandalone ? standaloneSettings.liveModel : DEFAULT_GOOGLE_LIVE_MODEL)
    : isStandalone
      ? standaloneSettings.chatModel
      : boot?.activeModel || 'AI';

  type MobileTimelineEntry =
    | { kind: 'message'; item: ChatStreamItem }
    | { kind: 'step_group'; id: string; items: ChatStreamItem[] };
  const mobileSlice = visibleMessages.slice(-36);
  const mobileEntries: MobileTimelineEntry[] = [];
  for (const msg of mobileSlice) {
    if (msg.toolCall) {
      const prev = mobileEntries[mobileEntries.length - 1];
      if (prev && prev.kind === 'step_group') {
        prev.items.push(msg);
      } else {
        mobileEntries.push({ kind: 'step_group', id: `mg_${msg.id}`, items: [msg] });
      }
    } else {
      mobileEntries.push({ kind: 'message', item: msg });
    }
  }
  const lastMobileEntry = mobileEntries[mobileEntries.length - 1];
  const trailingMobileStepGroupId =
    anyTaskActive && lastMobileEntry?.kind === 'step_group' ? lastMobileEntry.id : null;
  const trailingMobileStepItems =
    trailingMobileStepGroupId && lastMobileEntry?.kind === 'step_group'
      ? lastMobileEntry.items
      : [];

  const mobileWorkingSteps: ChatWorkingStepItem[] = [];
  for (const m of trailingMobileStepItems) {
    const tc = m.toolCall;
    mobileWorkingSteps.push({
      id: m.id,
      label: m.text || tc?.name || 'Step',
      toolName: tc?.name,
      status:
        tc?.status === 'error' ||
        tc?.status === 'blocked' ||
        tc?.status === 'deviation' ||
        tc?.status === 'running'
          ? tc.status
          : 'completed',
      durationMs: tc?.durationMs,
      timestamp: m.timestamp,
    });
  }
  const existingMobileKeys = new Set(
    mobileWorkingSteps.map((s) => `${s.toolName ?? ''}:${s.label}`),
  );
  for (const a of throttledActions.slice(-8)) {
    const k = `${a.toolName}:${a.label}`;
    if (existingMobileKeys.has(k)) continue;
    mobileWorkingSteps.push({
      id: a.id,
      label: a.label,
      toolName: a.toolName,
      status:
        a.status === 'running' ||
        a.status === 'completed' ||
        a.status === 'error' ||
        a.status === 'blocked' ||
        a.status === 'deviation' ||
        a.status === 'aborted'
          ? a.status
          : 'running',
      durationMs: a.durationMs,
      timestamp: a.startedAt,
    });
  }
  if (isStandalone && standaloneRunningLabel) {
    const k = `:${standaloneRunningLabel}`;
    if (!existingMobileKeys.has(k) && !mobileWorkingSteps.some((s) => s.label === standaloneRunningLabel)) {
      mobileWorkingSteps.push({
        id: 'sa_active_step',
        label: standaloneRunningLabel,
        status: 'running',
      });
    }
  }

  const approvalsAndChat = (
    <div className="space-y-3">

      {/* Pending Risky Confirmation Card */}
      {arbiter?.pendingConfirmation && (
        <div className="bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded-2xl p-3.5 space-y-2.5">
          <div className="flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                Approval Required: {arbiter.pendingConfirmation.toolName}
              </div>
              <p className="text-xs text-amber-800/90 dark:text-amber-300/90 mt-0.5 break-words">
                {arbiter.pendingConfirmation.summary}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleResolveConfirmation(arbiter.pendingConfirmation!.id, true)}
              className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl text-xs font-semibold bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950"
            >
              <Check className="w-4 h-4" />
              Approve
            </button>
            <button
              type="button"
              onClick={() => void handleResolveConfirmation(arbiter.pendingConfirmation!.id, false)}
              className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl text-xs font-semibold border border-zinc-300 dark:border-white/[0.15] bg-white dark:bg-transparent text-zinc-700 dark:text-zinc-200"
            >
              <X className="w-4 h-4" />
              Reject
            </button>
          </div>
        </div>
      )}

      {/* Pause For User Handoff Card */}
      {arbiter?.pauseForUser && (
        <div className="bg-white dark:bg-[#111114] border border-zinc-300 dark:border-white/[0.14] rounded-2xl p-3.5 space-y-2.5">
          <div className="text-xs font-semibold">OmniDesk needs your input</div>
          <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
            {arbiter.pauseForUser.message}
          </p>
          {arbiter.pauseForUser.choices && arbiter.pauseForUser.choices.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {arbiter.pauseForUser.choices.map((choice) => (
                <button
                  key={choice}
                  type="button"
                  onClick={() => void handleResolvePause(arbiter.pauseForUser!.id, { choice })}
                  className="min-h-[40px] px-3.5 rounded-xl text-xs font-medium bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950"
                >
                  {choice}
                </button>
              ))}
            </div>
          )}
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={pauseReplyInput}
              onChange={(e) => setPauseReplyInput(e.target.value)}
              placeholder={arbiter.pauseForUser.inputPlaceholder || 'Reply or continue...'}
              className="flex-1 min-w-0 min-h-[42px] px-3 text-base rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-zinc-50 dark:bg-white/[0.04]"
            />
            <button
              type="button"
              onClick={() =>
                void handleResolvePause(arbiter.pauseForUser!.id, {
                  reply: pauseReplyInput.trim() || 'Continue',
                })
              }
              className="min-h-[42px] px-3.5 rounded-xl text-xs font-semibold bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 shrink-0"
            >
              Continue
            </button>
          </div>
        </div>
      )}

      {actionError && (
        <div className="rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200/80 dark:border-red-500/25 px-3 py-2 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
          <span className="min-w-0 break-words flex-1">{actionError}</span>
          {!isStandalone && (!wsConnected || !connectedSse) && (
            <button
              type="button"
              data-testid="phone-error-disconnect-btn"
              onClick={() => void handleDisconnect()}
              className="shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-red-300 dark:border-red-500/40 bg-white/85 dark:bg-red-500/15 hover:bg-white dark:hover:bg-red-500/25"
            >
              Disconnect
            </button>
          )}
          <button
            type="button"
            onClick={() => setActionError(null)}
            aria-label="Dismiss error"
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Compact Phone Accessibility Hint only when Phone is selected and Accessibility is not enabled yet */}
      {(() => {
        void nativeResumeTick;
        const nativeHost = (window as unknown as { OmniPhoneLiveNative?: NativePhoneHost }).OmniPhoneLiveNative;
        const nativeRunning = Boolean(nativeHost?.isAccessibilityRunning?.());
        const nativeListed = Boolean(nativeHost?.isAccessibilityListed?.());
        const phoneReady = isStandalone
          ? Boolean(nativeRunning || standaloneBridgeReady)
          : Boolean(boot?.phoneControl?.ready || boot?.controlTarget?.androidConnected || nativeRunning);
        if (activeControlTarget !== 'phone' || phoneReady) return null;
        if (isStandalone && !nativeHost && standaloneBridgeReady === null) return null;
        const checkingAccessibility = nativeListed && !nativeRunning && accessibilityStuckSince === null;
                const stuckTooLong = nativeListed && !nativeRunning && accessibilityStuckSince !== null
                  && accessibilityNow - accessibilityStuckSince > 30000;
                const needsToggleReset = stuckTooLong;
                return (
          <div
            data-testid="phone-self-control-banner"
            className="rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-white/80 dark:bg-[#111114]/80 px-3 py-2 text-[11px] text-zinc-600 dark:text-zinc-300 flex items-center justify-between gap-2"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Smartphone className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
              <span className="leading-snug truncate">
                {checkingAccessibility
                  ? 'Checking accessibility…'
                  : needsToggleReset
                    ? 'Toggle OmniDesk Accessibility off/on after update.'
                    : 'Enable Accessibility for on-device control'}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {nativeHost?.openAccessibilitySettings && (
                <button
                  type="button"
                  data-testid="phone-open-accessibility-btn"
                  onClick={() => nativeHost.openAccessibilitySettings?.()}
                  className="min-h-[30px] px-2.5 rounded-lg text-[11px] font-medium bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 hover:opacity-90 transition-opacity"
                >
                  Enable
                </button>
              )}
              <button
                type="button"
                data-testid="phone-recheck-accessibility-btn"
                disabled={refreshingPhoneBridge}
                onClick={() => void refreshPhoneBridgeStatus()}
                className="min-h-[30px] inline-flex items-center gap-1 px-2 rounded-lg text-[11px] font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06] disabled:opacity-50 transition-colors"
              >
                <RefreshCw className={`w-3 h-3 ${refreshingPhoneBridge ? 'animate-spin' : ''}`} />
                {refreshingPhoneBridge ? 'Checking…' : 'Recheck'}
              </button>
            </div>
          </div>
        );
      })()}

      {/* Chat Stream */}
      <div className="space-y-2.5 pb-2">
        {visibleMessages.length === 0 && !anyTaskActive ? (
          <div className="min-h-[54vh] py-10 px-2 flex flex-col items-center justify-center gap-4 text-center">
            <div className="space-y-1.5 max-w-[280px]">
              <h1 className="text-xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
                {activeControlTarget === 'phone'
                  ? 'What can I do on your phone?'
                  : 'What can I help with?'}
              </h1>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                {isStandalone
                  ? 'Standalone · On-device control'
                  : activeControlTarget === 'phone'
                    ? 'Paired · Controlling phone'
                    : 'Paired · Controlling PC'}
              </p>
            </div>
            {(enabledAutomations.length > 0 || (isStandalone && !standaloneApiKey)) && (
              <div className="flex flex-wrap items-center justify-center gap-1.5 max-w-[340px]">
                {enabledAutomations.slice(0, 6).map((auto) => (
                  <button
                    key={auto.id}
                    type="button"
                    onClick={() => void handleRunRemoteAutomation(auto.id)}
                    className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-white dark:bg-[#111114] border border-zinc-200/90 dark:border-white/[0.09] text-zinc-800 dark:text-zinc-200 hover:border-zinc-400 dark:hover:border-white/25 transition-colors"
                  >
                    <Zap className="w-3 h-3 text-amber-500 shrink-0" />
                    <span className="truncate max-w-[160px]">{auto.name}</span>
                  </button>
                ))}
                {isStandalone && !standaloneApiKey && (
                  <button
                    type="button"
                    data-testid="standalone-add-key-chip"
                    onClick={() => {
                      setControlsOpen(true);
                      setControlsTab('session');
                    }}
                    className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-medium bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 hover:opacity-90 transition-opacity"
                  >
                    Add Gemini Key
                  </button>
                )}
              </div>
            )}
          </div>
        ) : (
          mobileEntries.map((entry) => {
            if (entry.kind === 'step_group') {
              if (entry.id === trailingMobileStepGroupId) {
                return null;
              }
              const groupSteps: ChatWorkingStepItem[] = entry.items.map((m) => {
                const tc = m.toolCall;
                return {
                  id: m.id,
                  label: m.text || tc?.name || 'Step',
                  toolName: tc?.name,
                  status:
                    tc?.status === 'error' ||
                    tc?.status === 'blocked' ||
                    tc?.status === 'deviation' ||
                    tc?.status === 'running'
                      ? tc.status
                      : 'completed',
                  durationMs: tc?.durationMs,
                  timestamp: m.timestamp,
                };
              });
              const totalMs = groupSteps.reduce((acc, s) => acc + (s.durationMs ?? 0), 0);
              const failedStep = groupSteps.find(
                (s) => s.status === 'error' || s.status === 'blocked',
              );
              const lastOkStep = [...groupSteps]
                .reverse()
                .find((s) => s.status === 'completed');
              return (
                <ChatCompletedStepsCard
                  key={entry.id}
                  steps={groupSteps}
                  durationMs={totalMs}
                  latestSummary={lastOkStep?.label}
                  latestErrorText={failedStep?.label}
                  onRetry={
                    failedStep
                      ? () =>
                          void handleSendPrompt(
                            `Retry the failed step (${failedStep.toolName || failedStep.label}) using a safer approach.`,
                          )
                      : undefined
                  }
                />
              );
            }

            const msg = entry.item;
            const isUser = msg.role === 'user';
            return (
              <div key={msg.id} className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed break-words ${
                    isUser
                      ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 whitespace-pre-wrap'
                      : 'bg-white dark:bg-[#111114] border border-zinc-200/80 dark:border-white/[0.08] text-zinc-800 dark:text-zinc-200'
                  }`}
                >
                  {isUser ? msg.text : <PhoneFormattedText text={msg.text} />}
                </div>
              </div>
            );
          })
        )}
        {anyTaskActive && (
          <ChatWorkingCard
            compact
            dataTestId="remote-task-throbber"
            label={activeTaskLabel || 'Working…'}
            model={effectiveWorkingModel}
            isLiveModel={isPhoneLiveExecution}
            elapsedSec={mobileWorkingSec}
            steps={mobileWorkingSteps}
            onStop={() => void handleAbort()}
          />
        )}
        <div ref={chatEndRef} />
      </div>
    </div>
  );

  const composerForm = (
    <div className="shrink-0 bg-white dark:bg-[#111114] border-t border-zinc-200/80 dark:border-white/[0.08]">
      {(phoneLive.active || phoneLive.handsFree || pttStatus) && (
        <div className="px-3.5 pt-1.5 flex items-center justify-between gap-2 text-[11px] text-teal-700 dark:text-teal-300">
          <span className="truncate font-medium">
            {phoneLive.toolHint
              ? phoneLive.toolHint
              : pttTranscript
                ? `"${pttTranscript}"`
                : pttStatus || (phoneLive.handsFree ? 'Voice wake active — speak anytime' : '')}
          </span>
          {(phoneLive.active || phoneLive.handsFree) && (
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                data-testid="phone-composer-live-only-pill"
                aria-pressed={liveOnly}
                onClick={() => void handleToggleRemoteAutoDelegate(liveOnly)}
                className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                  liveOnly
                    ? 'bg-sky-100 text-sky-800 dark:bg-sky-950/80 dark:text-sky-300'
                    : 'bg-zinc-100 text-zinc-600 dark:bg-white/[0.08] dark:text-zinc-300'
                }`}
              >
                <Zap className="w-2.5 h-2.5" />
                {liveOnly ? 'Live Only' : 'Hybrid'}
              </button>
              <button
                type="button"
                data-testid="phone-auto-wake-toggle"
                aria-pressed={phoneLive.handsFree}
                onClick={() => void phoneLive.enableHandsFree()}
                className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                  phoneLive.active
                    ? 'text-teal-700 dark:text-teal-300'
                    : phoneLive.handsFree
                      ? 'bg-teal-100 text-teal-800 dark:bg-teal-950/80 dark:text-teal-300'
                      : 'text-zinc-500 dark:text-zinc-400'
                }`}
              >
                {phoneLive.active ? 'Voice Live' : phoneLive.handsFree ? 'Auto Wake ON' : 'Auto Wake'}
              </button>
            </div>
          )}
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSendPrompt();
        }}
        className="px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] space-y-1.5"
      >
        {composerAttachments.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {composerAttachments.map((att) => (
              <div
                key={att.id}
                className="relative shrink-0 rounded-xl border border-zinc-200 dark:border-white/[0.12] overflow-hidden bg-white dark:bg-[#111114]"
              >
                <img src={att.dataUrl} alt={att.name} className="w-12 h-12 object-cover block" />
                <button
                  type="button"
                  aria-label={`Remove ${att.name}`}
                  onClick={() =>
                    setComposerAttachments((prev) => prev.filter((item) => item.id !== att.id))
                  }
                  className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-zinc-950/80 text-white flex items-center justify-center"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              </div>
            ))}
          </div>
        )}
        <input
          ref={composerFileInputRef}
          data-testid="phone-attach-file-input"
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          multiple
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = '';
            void handleAppendComposerImages(files);
          }}
        />
        <div className="flex items-center gap-1 rounded-2xl border border-zinc-200/90 dark:border-white/[0.12] bg-zinc-50/90 dark:bg-white/[0.04] p-1 focus-within:border-zinc-400 dark:focus-within:border-white/25 transition-colors">
          <button
            type="button"
            data-testid="phone-attach-image-btn"
            disabled={composerAttachments.length >= MAX_CHAT_ATTACHMENTS || hardStopped}
            onClick={() => composerFileInputRef.current?.click()}
            aria-label="Attach screenshot or image"
            className="min-h-[42px] min-w-[38px] inline-flex items-center justify-center rounded-xl text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white disabled:opacity-35 transition-colors shrink-0"
          >
            <ImagePlus className="w-4 h-4" />
          </button>
          <button
            type="button"
            data-testid="phone-live-mic-btn"
            disabled={hardStopped}
            aria-pressed={phoneLive.active || phoneLive.connecting}
            onClick={() => {
              if (phoneLive.active || phoneLive.connecting) {
                stopLiveMic();
              } else {
                setActionError(null);
                setVoiceMode('live');
                liveMicActiveRef.current = true;
                setLiveMicActive(true);
                setPttTranscript('');
                void phoneLive.start();
              }
            }}
            aria-label={
              phoneLive.active || phoneLive.connecting
                ? 'Stop live voice'
                : 'Start live voice'
            }
            title={
              phoneLive.active || phoneLive.connecting
                ? 'Stop live voice session'
                : 'Start live voice immediately (no text required)'
            }
            className={`min-h-[42px] min-w-[42px] inline-flex items-center justify-center rounded-xl transition-colors shrink-0 ${
              phoneLive.active
                ? 'bg-rose-600 text-white'
                : phoneLive.connecting
                  ? 'bg-amber-500 text-white'
                  : phoneLive.handsFree
                    ? 'bg-teal-600/15 text-teal-700 dark:text-teal-300 hover:bg-teal-600/25'
                    : 'text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200/70 dark:hover:bg-white/[0.08]'
            } disabled:opacity-40`}
          >
            {phoneLive.active || phoneLive.connecting ? (
              <MicOff className="w-4 h-4" />
            ) : (
              <Mic className="w-4 h-4" />
            )}
          </button>
          <input
            type="text"
            value={promptInput}
            onChange={(e) => setPromptInput(e.target.value)}
            onPaste={(e) => {
              const imgs = extractClipboardImageFiles(e.clipboardData);
              if (imgs.length > 0) {
                e.preventDefault();
                void handleAppendComposerImages(imgs);
              }
            }}
            placeholder={
              activeControlTarget === 'phone' ? 'Ask anything…' : 'Message PC…'
            }
            aria-label={
              activeControlTarget === 'phone' ? 'Send a task to your phone' : 'Send a task to your PC'
            }
            disabled={sendingPrompt || hardStopped}
            className="flex-1 min-w-0 min-h-[42px] px-2 py-2 text-base bg-transparent text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none disabled:opacity-50"
          />
          {sendingPrompt || standaloneBusy ? (
            <button
              type="button"
              disabled={hardStopped}
              onClick={() => void handleAbort()}
              aria-label="Stop running task"
              className="min-h-[42px] min-w-[42px] inline-flex items-center justify-center rounded-xl bg-red-600 text-white hover:bg-red-700 disabled:opacity-40 transition-colors shrink-0"
            >
              <RefreshCw className="w-4 h-4 animate-spin" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={sendingPrompt || hardStopped || (!promptInput.trim() && composerAttachments.length === 0)}
              aria-label="Send task"
              className="min-h-[42px] min-w-[42px] inline-flex items-center justify-center rounded-xl bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white disabled:opacity-30 transition-colors shrink-0"
            >
              <Send className="w-4 h-4" />
            </button>
          )}
        </div>
      </form>
    </div>
  );

  return (
    <div
      data-testid="phone-remote-root"
      data-stream-transport={streamTransport}
      data-screen-streaming={screenStreaming ? 'on' : 'off'}
      className="h-[100dvh] w-full max-w-full flex flex-col bg-zinc-50 dark:bg-[#09090B] text-zinc-900 dark:text-zinc-100 overflow-hidden pt-[env(safe-area-inset-top)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]"
    >
      <OfflineIndicator />
      {/* Minimal Modern AI Chat Header */}
      <header className="shrink-0 bg-white/95 dark:bg-[#09090B]/95 backdrop-blur-md px-3.5 h-12 flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          {(hardStopped || (!isStandalone && !wsConnected)) && (
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                hardStopped ? 'bg-red-500' : 'bg-amber-500'
              }`}
              aria-hidden="true"
            />
          )}
          {isStandalone ? (
            <button
              type="button"
              data-testid="standalone-header-model-btn"
              onClick={() => {
                setControlsOpen((open) => !open);
                setControlsTab('session');
              }}
              className="min-h-[40px] flex items-center gap-1.5 min-w-0 text-left rounded-lg px-1.5 hover:bg-zinc-100 dark:hover:bg-white/[0.06] transition-colors"
              title="Open settings & model"
            >
              <span className="text-sm font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 shrink-0">
                Omni
              </span>
              <span className="text-[11px] text-zinc-400 dark:text-zinc-500 truncate max-w-[160px]">
                {effectiveWorkingModel}
              </span>
            </button>
          ) : (
            <div
              role="group"
              aria-label="Control target"
              className="inline-flex items-center rounded-xl bg-zinc-100 dark:bg-white/[0.07] p-0.5 shrink-0"
            >
              <button
                type="button"
                data-testid="phone-target-pc-btn"
                disabled={swappingTarget}
                aria-pressed={activeControlTarget === 'pc'}
                onClick={() => void handleSelectTarget('pc')}
                className={`min-h-[32px] px-2.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  activeControlTarget === 'pc'
                    ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                }`}
              >
                PC
              </button>
              <button
                type="button"
                data-testid="phone-target-phone-btn"
                disabled={swappingTarget}
                aria-pressed={activeControlTarget === 'phone'}
                onClick={() => void handleSelectTarget('phone')}
                className={`min-h-[32px] px-2.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  activeControlTarget === 'phone'
                    ? 'bg-teal-600 text-white shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                }`}
              >
                Phone
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {!isStandalone && (
            <button
              type="button"
              data-testid="toggle-screen-stream-btn"
              aria-pressed={screenStreaming}
              aria-label={screenStreaming ? 'Stop live PC screen' : 'Show live PC screen'}
              onClick={handleToggleScreenStreaming}
              className={`min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl transition-colors ${
                screenStreaming
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                  : 'text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/[0.06]'
              }`}
            >
              {screenStreaming ? <MonitorOff className="w-4 h-4" /> : <Monitor className="w-4 h-4" />}
            </button>
          )}

          {hardStopped && !isStandalone ? (
            <button
              type="button"
              onClick={() => void handleResume()}
              className="min-h-[38px] inline-flex items-center gap-1 px-2.5 rounded-xl text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 transition-colors whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              Resume
            </button>
          ) : (anyTaskActive || phoneLive.active) ? (
            <button
              type="button"
              onClick={() => void handleAbort()}
              aria-label="Stop active task"
              className="min-h-[38px] inline-flex items-center gap-1 px-2.5 rounded-xl text-xs font-semibold bg-red-600 text-white hover:bg-red-500 transition-colors whitespace-nowrap"
            >
              <OctagonX className="w-3.5 h-3.5" />
              <span>Stop</span>
            </button>
          ) : null}

          <button
            type="button"
            data-testid="phone-header-theme-btn"
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            onClick={handleToggleThemeSynced}
            className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/[0.06] transition-colors"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          {(!isStandalone || standaloneMessages.length > 0) && (
            <button
              type="button"
              data-testid="phone-header-new-chat-btn"
              aria-label="New chat"
              title="New chat"
              onClick={() => void handleCreateRemoteSession()}
              className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/[0.06] transition-colors"
            >
              <Plus className="w-4 h-4" />
            </button>
          )}

          <button
            type="button"
            data-testid="phone-controls-btn"
            aria-expanded={controlsOpen}
            aria-label="Settings"
            onMouseEnter={() => void loadPhoneControlsDrawer()}
            onFocus={() => void loadPhoneControlsDrawer()}
            onClick={() => {
              void loadPhoneControlsDrawer();
              setControlsOpen((open) => {
                const next = !open;
                if (next && remoteModels.length === 0 && !modelLoading) {
                  void loadRemoteModels();
                }
                return next;
              });
            }}
            className={`min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl transition-colors ${
              controlsOpen
                ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                : 'text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06]'
            }`}
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Slim In-Chat Reconnecting Throbber Strip (PC-paired mode only) */}
      {!isStandalone && !wsConnected && !connectedSse && (
        <div
          data-testid="phone-reconnecting-bar"
          className="shrink-0 flex items-center justify-between gap-2 px-3.5 py-1.5 border-b border-amber-200/80 dark:border-amber-500/25 bg-amber-50/90 dark:bg-amber-950/35 text-[11px] text-amber-900 dark:text-amber-200"
        >
          <span className="inline-flex items-center gap-2 min-w-0 truncate">
            <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0 text-amber-600 dark:text-amber-400" />
            <span className="truncate font-medium">
              {reviving ? 'Reviving session…' : 'Reconnecting to PC…'}
            </span>
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-testid="phone-reconnecting-disconnect-btn"
              onClick={() => void handleDisconnect()}
              className="shrink-0 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border border-red-300 dark:border-red-500/40 bg-white/85 dark:bg-red-500/15 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-500/25"
            >
              Disconnect
            </button>
            <button
              type="button"
              disabled={reviving}
              onClick={() => void reviveConnection({ silent: false })}
              className="shrink-0 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border border-amber-300 dark:border-amber-500/40 bg-white/80 dark:bg-amber-500/15 hover:bg-white dark:hover:bg-amber-500/25 disabled:opacity-50"
            >
              Refresh
            </button>
          </div>
        </div>
      )}

      {/* Extracted Tabbed Controls Drawer (Quick / Actions / AI) — kept mounted after first open for instant toggling */}
      {(() => {
        const drawerPanel = resolveKeepMountedPanel(controlsOpen, controlsMounted);
        if (!drawerPanel.shouldRender) return null;
        return (
          <div
            data-testid="phone-controls-drawer-wrap"
            className={drawerPanel.isVisible ? 'shrink-0' : 'hidden'}
          >
            <Suspense
              fallback={
                <div className="px-4 py-3 text-xs text-zinc-400 border-b border-zinc-200/70 dark:border-white/[0.06] bg-white dark:bg-[#111114]">
                  Opening settings…
                </div>
              }
            >
              <PhoneControlsDrawer
                controlsTab={controlsTab}
                onSelectTab={(tabId) => {
                  setControlsTab(tabId);
                  if (tabId === 'session' && remoteModels.length === 0) {
                    void loadRemoteModels();
                  }
                }}
                activeControlTarget={activeControlTarget}
                activeModel={isStandalone ? standaloneSettings.chatModel : (boot?.activeModel || '')}
                hasBoot={isStandalone || Boolean(boot)}
                activeLiveModel={isStandalone ? standaloneSettings.liveModel : activeLiveModel}
                liveOnly={liveOnly}
                onToggleLiveOnly={(nextAutoDelegate) => void handleToggleRemoteAutoDelegate(nextAutoDelegate)}
                mediaBusy={mediaBusy}
                mediaPlaying={
                  isStandalone || activeControlTarget === 'phone'
                    ? mediaPlayingByTarget.phone
                    : mediaPlayingByTarget.pc
                }
                embeddedPlayAutomationName={embeddedPlayAutomation?.name ?? null}
                hardStopped={!isStandalone && hardStopped}
                mediaFeedback={mediaFeedback}
                onSendMediaAction={(action, label) => void handleSendMediaAction(action, label)}
                onQuickPhoneKey={(key, label) => void handleQuickPhoneKey(key, label)}
                savedAutomations={savedAutomations}
                enabledAutomations={enabledAutomations}
                onSaveAutomations={handleSaveRemoteAutomations}
                onRunAutomation={handleRunRemoteAutomation}
                onFetchBrowsers={handleFetchRemoteBrowsers}
                modelMenuOpen={modelMenuOpen}
                onToggleModelMenu={() => {
                  setModelMenuOpen((open) => {
                    const next = !open;
                    if (next) void loadRemoteModels();
                    return next;
                  });
                }}
                onOpenModelsFromQuick={() => {
                  setControlsTab('session');
                  setModelMenuOpen(true);
                  if (remoteModels.length === 0) void loadRemoteModels();
                }}
                remoteModels={remoteModels}
                remoteLiveModels={remoteLiveModels}
                modelLoading={modelLoading}
                modelBusy={modelBusy}
                modelError={modelError}
                onSelectRemoteModel={(id) => void handleSelectRemoteModel(id)}
                onSelectRemoteLiveModel={(id) => void handleSelectRemoteLiveModel(id)}
                activeSessionCode={activeSessionCode}
                copiedSessionCode={copiedSessionCode}
                onCopySessionCode={(code) => void handleCopySessionCode(code)}
                transportLabel={transportBadge.label}
                isNativePhoneApp={Boolean(getNativePhoneHost())}
                onOpenNativeScreen={
                  getNativePhoneHost()?.openNativeScreen
                    ? () => getNativePhoneHost()?.openNativeScreen?.()
                    : undefined
                }
                reviving={reviving}
                reviveFeedback={reviveFeedback}
                onRevive={() => void reviveConnection({ silent: false })}
                theme={theme}
                onToggleTheme={handleToggleThemeSynced}
                onDisconnect={() => void handleDisconnect()}
                standaloneMode={isStandalone}
                standaloneApiKey={standaloneApiKey}
                standaloneKeyBusy={standaloneKeyBusy}
                standaloneKeyFeedback={standaloneKeyFeedback}
                onSaveStandaloneApiKey={handleSaveStandaloneApiKey}
                standaloneThinkingLevel={
                  isStandalone
                    ? standaloneSettings.liveThinkingLevel
                    : (boot?.liveThinkingLevel ?? 'minimal')
                }
                onChangeStandaloneThinkingLevel={(level) => {
                  if (isStandalone) {
                    setStandaloneSettings((prev) =>
                      saveStandaloneSettings({ ...prev, liveThinkingLevel: level }),
                    );
                  } else {
                    void handlePatchRemoteSettings({ voice: { liveThinkingLevel: level } });
                  }
                }}
                standaloneGoogleSearch={
                  isStandalone
                    ? standaloneSettings.liveGoogleSearch
                    : (boot?.liveGoogleSearch ?? true)
                }
                onToggleStandaloneGoogleSearch={(next) => {
                  if (isStandalone) {
                    setStandaloneSettings((prev) =>
                      saveStandaloneSettings({ ...prev, liveGoogleSearch: next }),
                    );
                  } else {
                    void handlePatchRemoteSettings({ voice: { liveGoogleSearch: next } });
                  }
                }}
                standaloneProactiveVideo={
                  isStandalone
                    ? standaloneSettings.liveProactiveVideo
                    : Boolean(boot?.liveProactiveVideo)
                }
                onToggleStandaloneProactiveVideo={(next) => {
                  if (isStandalone) {
                    setStandaloneSettings((prev) =>
                      saveStandaloneSettings({ ...prev, liveProactiveVideo: next }),
                    );
                  } else {
                    void handlePatchRemoteSettings({ voice: { liveProactiveVideo: next } });
                  }
                }}
                onConnectPc={handleConnectPcFromStandalone}
                canClearChat={
                  isStandalone
                    ? standaloneMessages.length > 0
                    : (boot?.messages?.length ?? 0) > 0
                }
                onClearChat={() => void handleClearChat()}
                freshSessionPerTask={
                  isStandalone
                    ? standaloneSettings.freshSessionPerTask !== false
                    : boot?.freshSessionPerTask !== false
                }
                onToggleFreshSessionPerTask={(next) => void handleToggleFreshSessionPerTask(next)}
                liveQuota={activeLiveQuota}
                onResetLiveQuota={() => void handleResetLiveQuota()}
                displayedModel={effectiveWorkingModel}
                googleTierStandalone={standaloneSettings.googleTier}
                onChangeStandaloneTier={(tier) => {
                  setStandaloneSettings((prev) =>
                    saveStandaloneSettings({ ...prev, googleTier: tier }),
                  );
                }}
                activeProvider={boot?.activeProvider}
                activeTier={boot?.activeTier}
                remoteProviders={remoteProviders}
                onSelectProvider={(p) => void handleSelectRemoteProvider(p)}
                onSelectGoogleTier={(t) => void handleSelectRemoteGoogleTier(t)}
                liveOutputMuted={
                  isStandalone ? phoneLive.aiMuted : Boolean(boot?.liveOutputMuted)
                }
                onToggleLiveOutputMuted={(next) => {
                  if (isStandalone) {
                    if (phoneLive.aiMuted !== next) phoneLive.toggleAiMute();
                  } else {
                    void handlePatchRemoteSettings({ voice: { liveOutputMuted: next } });
                  }
                }}
                autoCompactSessions={boot?.autoCompactSessions !== false}
                onToggleAutoCompactSessions={(next) =>
                  void handlePatchRemoteSettings({ autoCompactSessions: next })
                }
                safetyPolicy={
                  (boot?.safetyPolicy ?? boot?.arbiter?.safetyPolicy ?? 'confirm_risky') as SafetyPolicy
                }
                onChangeSafetyPolicy={(policy) =>
                  void handlePatchRemoteSettings({ safetyPolicy: policy })
                }
                hostPaused={Boolean(boot?.arbiter?.hostPausedByUser)}
                onTogglePauseHost={() => {
                  void remoteFetch('/api/remote/pause-host', {
                    method: 'POST',
                    body: JSON.stringify({ paused: !boot?.arbiter?.hostPausedByUser }),
                  });
                }}
                onHardStop={() => {
                  void remoteFetch('/api/remote/abort', {
                    method: 'POST',
                    body: JSON.stringify({ hardStop: true }),
                  });
                }}
                onResumeHardStop={() => void handleResume()}
                noVision={Boolean(boot?.noVision)}
                onToggleNoVision={(next) => void handlePatchRemoteSettings({ noVision: next })}
                sessions={boot?.sessions ?? []}
                activeSessionId={boot?.activeSessionId ?? ''}
                onCreateSession={() => void handleCreateRemoteSession()}
                onSwitchSession={(id) => void handleSwitchRemoteSession(id)}
                onCompactSession={(id) => void handleCompactRemoteSession(id)}
                onDeleteSession={(id) => void handleDeleteRemoteSession(id)}
              />
            </Suspense>
          </div>
        );
      })()}

      {/* Portrait Split/Screen/Chat Focus Switcher only while screen streaming */}
      {!isWideLayout && screenStreaming && (
        <nav
          aria-label="Remote layout view"
          className="shrink-0 bg-white dark:bg-[#111114] border-b border-zinc-200/70 dark:border-white/[0.06] px-3 py-1.5"
        >
          <div className="grid grid-cols-3 gap-1 p-0.5 rounded-xl bg-zinc-100 dark:bg-white/[0.05]">
            {(
              [
                ['split', 'Split', SplitSquareHorizontal],
                ['screen', 'Screen', Monitor],
                ['chat', 'Chat', MessageSquare],
              ] as const
            ).map(([id, label, Icon]) => {
              const active = portraitPane === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setPortraitPane(id)}
                  className={`min-h-[32px] inline-flex items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors ${
                    active
                      ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-100 dark:text-zinc-950'
                      : 'text-zinc-600 dark:text-zinc-400'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {label}
                </button>
              );
            })}
          </div>
        </nav>
      )}

      {isWideLayout ? (
        screenStreaming ? (
          <div className="grid grid-cols-12 flex-1 min-h-0 overflow-hidden">
            <div className="col-span-7 flex flex-col min-h-0 overflow-hidden p-2 border-r border-zinc-200/80 dark:border-white/[0.08]">
              {screenSection}
            </div>
            <div className="col-span-5 flex flex-col min-h-0 overflow-hidden">
              <div
                ref={chatScrollRef}
                onScroll={handleChatScroll}
                data-testid="phone-chat-scroll-pane"
                className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3"
              >
                {approvalsAndChat}
              </div>
              {composerForm}
            </div>
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col w-full max-w-2xl mx-auto overflow-hidden">
            <div
              ref={chatScrollRef}
              onScroll={handleChatScroll}
              data-testid="phone-chat-scroll-pane"
              className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-3"
            >
              {approvalsAndChat}
            </div>
            {composerForm}
          </div>
        )
      ) : (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {screenStreaming && portraitPane === 'split' ? (
            <>
              <div
                data-testid="phone-split-frozen-screen"
                className="shrink-0 px-2.5 pt-2 pb-1.5 bg-zinc-50 dark:bg-[#09090B] border-b border-zinc-200/80 dark:border-white/[0.08] max-h-[45dvh] overflow-y-auto overscroll-contain"
              >
                {screenSection}
              </div>
              <div
                ref={chatScrollRef}
                onScroll={handleChatScroll}
                data-testid="phone-chat-scroll-pane"
                className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3.5 py-2.5"
              >
                {approvalsAndChat}
              </div>
            </>
          ) : screenStreaming && portraitPane === 'screen' ? (
            <div
              data-testid="phone-screen-only-pane"
              className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 py-2.5"
            >
              {screenSection}
            </div>
          ) : (
            <div
              ref={chatScrollRef}
              onScroll={handleChatScroll}
              data-testid="phone-chat-scroll-pane"
              className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3.5 py-3"
            >
              {approvalsAndChat}
            </div>
          )}
          {composerForm}
        </div>
      )}

      {/* Floating micro-capsule stays hidden in native Android app (OS overlay owns background), active for mobile browser/PWA */}
      <PhoneVoiceOrb
        visible={
          !getNativePhoneHost() &&
          (phoneLive.active || phoneLive.connecting || phoneLive.handsFree || anyTaskActive)
        }
        active={phoneLive.active}
        connecting={phoneLive.connecting}
        handsFree={phoneLive.handsFree}
        speechDetected={phoneLive.speechDetected}
        taskRunning={anyTaskActive}
        activityHint={
          standaloneRunningLabel ||
          runningSteps[runningSteps.length - 1]?.label ||
          runningSteps[runningSteps.length - 1]?.toolName ||
          null
        }
        activeTarget={activeControlTarget}
        userLevel={phoneLive.userLevel}
        aiLevel={phoneLive.aiLevel}
        aiMuted={phoneLive.aiMuted}
        transcript={phoneLive.transcript}
        toolHint={phoneLive.toolHint}
        onActivate={() => void phoneLive.start()}
        onStop={() => phoneLive.stop(false, phoneLive.handsFree)}
        onStopTask={() => void handleAbort()}
        onToggleAiMute={phoneLive.toggleAiMute}
      />
    </div>
  );
}

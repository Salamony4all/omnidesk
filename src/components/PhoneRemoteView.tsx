import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  ChevronDown,
  Copy,
  Home,
  KeyRound,
  LayoutGrid,
  Lock,
  LogOut,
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
  ShieldAlert,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Smartphone,
  SplitSquareHorizontal,
  Sun,
  Undo2,
  Volume1,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import type {
  AndroidAdbStatus,
  AndroidPhoneKey,
  PhoneControlStatus,
  ArbiterState,
  ChatStreamItem,
  ControlTarget,
  ControlTargetState,
  CustomAutomation,
  LiveActionStep,
  MediaControlAction,
  PairedRemoteDevice,
  RemoteStreamMode,
  RuntimeMode,
  ScreenAnnotation,
  VisionSavingsStats,
} from '../../shared/types.ts';
import {
  TalkPressGuard,
  swapControlTarget,
} from '../../shared/phone-control-guard.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';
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
import {
  RemoteScreenStage,
  type RemoteAiCursorState,
  type ScreenFrameState,
} from './RemoteScreenStage.tsx';
import { PhoneVoiceOrb } from './PhoneVoiceOrb.tsx';
import { CustomAutomationsPanel } from './CustomAutomationsPanel.tsx';
import { usePhoneLiveVoice, type NativePhoneHost } from '../hooks/usePhoneLiveVoice.ts';
import { upsertLiveAction } from '../../shared/action-stream.ts';

interface RemoteBootstrapPayload {
  ok: boolean;
  device: PairedRemoteDevice;
  version: string;
  environment: RuntimeMode;
  activeModel: string;
  activeProvider: string;
  noVision: boolean;
  pcScreenLocked?: boolean;
  pcSuspended?: boolean;
  safetyPolicy: string;
  arbiter: ArbiterState;
  activeSessionTitle: string;
  messages: ChatStreamItem[];
  recentActions: LiveActionStep[];
  visionStats: VisionSavingsStats;
  controlTarget?: ControlTargetState;
  androidBridge?: AndroidAdbStatus;
  phoneControl?: PhoneControlStatus;
  customAutomations?: CustomAutomation[];
  liveAutoDelegate?: boolean;
}

type RemoteTheme = 'light' | 'dark';

const REMOTE_THEME_KEY = 'omnidesk_remote_theme';
const REMOTE_STREAM_MODE_KEY = 'omnidesk_remote_stream_mode';
const EMPTY_ACTIONS: LiveActionStep[] = [];

function detectInitialRemoteTheme(): RemoteTheme {
  try {
    const saved = window.localStorage.getItem(REMOTE_THEME_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // Ignore
  }
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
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

export function PhoneRemoteView() {
  // Bearer session token stays strictly in JS/React memory (never persisted in browser storage)
  const [authToken, setAuthToken] = useState<string | null>(null);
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
  const [controlsTab, setControlsTab] = useState<'quick' | 'automations' | 'session'>('quick');
  const [mediaFeedback, setMediaFeedback] = useState<string | null>(null);
  const [mediaBusy, setMediaBusy] = useState(false);
  const [remoteModels, setRemoteModels] = useState<
    Array<{ id: string; label: string; tags: string[] }>
  >([]);
  const [remoteLiveModels, setRemoteLiveModels] = useState<
    Array<{ id: string; label: string; tags: string[] }>
  >([]);
  const [activeLiveModel, setActiveLiveModel] = useState('gemini-4-live');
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
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      window.localStorage.setItem(REMOTE_THEME_KEY, theme);
    } catch {
      // Ignore
    }
  }, [theme]);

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

    if (!tokenRef.current) {
      fetch('/api/remote/status')
        .then((r) => r.json())
        .then((data) => {
          setRemoteEnabledOnHost(Boolean(data.enabled));
        })
        .catch(() => {
          setRemoteEnabledOnHost(false);
        });
    }
  }, [exchangeCode, adoptNativeSession]);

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
    const host = window as Window & { omnideskOnNativeResume?: () => void };
    const onNativeResume = () => {
      setNativeResumeTick((n) => n + 1);
      if (tokenRef.current) {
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
      setBoot((prev) => (prev ? { ...prev, arbiter } : prev));
    } else if (eventName === 'message') {
      const msg = data as ChatStreamItem;
      setBoot((prev) => {
        if (!prev) return prev;
        if (prev.messages.some((m) => m.id === msg.id)) return prev;
        return { ...prev, messages: [...prev.messages.slice(-79), msg] };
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
    } else if (eventName === 'remote_settings' && data && typeof data === 'object') {
      const next = data as {
        noVision?: boolean;
        customAutomations?: CustomAutomation[];
        liveAutoDelegate?: boolean;
      };
      setBoot((prev) =>
        prev
          ? {
              ...prev,
              ...(typeof next.noVision === 'boolean' ? { noVision: next.noVision } : {}),
              ...(Array.isArray(next.customAutomations)
                ? { customAutomations: next.customAutomations }
                : {}),
              ...(typeof next.liveAutoDelegate === 'boolean'
                ? { liveAutoDelegate: next.liveAutoDelegate }
                : {}),
            }
          : prev,
      );
    } else if (eventName === 'model' && data && typeof data === 'object') {
      const next = data as { activeModel?: unknown; activeProvider?: unknown };
      setBoot((prev) =>
        prev
          ? {
              ...prev,
              activeModel: typeof next.activeModel === 'string' ? next.activeModel : prev.activeModel,
              activeProvider:
                typeof next.activeProvider === 'string' ? next.activeProvider : prev.activeProvider,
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
          'arbiter',
          'message',
          'actions',
          'vision_stats',
          'screen_annotations',
          'ai_cursor',
          'control_target',
          'android_bridge',
          'phone_control',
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

  const lastMessage = boot?.messages?.length ? boot.messages[boot.messages.length - 1] : null;
  const latestChatSignature = `${boot?.messages?.length ?? 0}:${lastMessage?.id ?? ''}:${lastMessage?.text?.length ?? 0}:${lastMessage?.toolCall?.status ?? ''}:${runningSteps.length}`;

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
      const res = await remoteFetch('/api/remote/models');
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setModelError(data.error || 'Could not load models from the PC.');
        return;
      }
      setRemoteModels(Array.isArray(data.models) ? data.models : []);
      setRemoteLiveModels(Array.isArray(data.liveModels) ? data.liveModels : []);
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
  }, [remoteFetch]);

  const handleSelectRemoteModel = async (modelId: string) => {
    if (!modelId || modelBusy) return;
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

  const handleSendPrompt = async (customPrompt?: string) => {
    const text = (customPrompt ?? promptInput).trim();
    if (!text || sendingPrompt) return;
    setSendingPrompt(true);
    setActionError(null);
    recentInteractionUntilRef.current = Date.now() + 5000;
    if (!customPrompt) setPromptInput('');
    try {
      const res = await remoteFetch('/api/remote/chat', {
        method: 'POST',
        body: JSON.stringify({ prompt: text }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setActionError(data.error || 'Could not send task.');
      }
    } catch (err) {
      if (err instanceof Error && err.message !== 'Unauthorized') {
        setActionError(err.message);
      }
    } finally {
      setSendingPrompt(false);
    }
  };

  const handleAbort = async () => {
    setActionError(null);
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
    try {
      await remoteFetch('/api/remote/disconnect', { method: 'POST' });
    } catch {
      // Ignore network errors on sign-out
    }
    syncNativeSession(null);
    persistSessionCode(null);
    clearAuthSession(undefined, false);
    getNativePhoneHost()?.clearSavedSession?.();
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

  const activeControlTarget: ControlTarget = boot?.controlTarget?.activeTarget ?? 'pc';
  const savedAutomations = boot?.customAutomations ?? [];
  const enabledAutomations = savedAutomations.filter((a) => a.enabled);
  const liveAutoDelegate = boot?.liveAutoDelegate !== false;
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
    [remoteFetch, showQuickFeedback],
  );

  const handleSendMediaAction = useCallback(
    async (action: MediaControlAction, label: string) => {
      if (mediaBusy || !tokenRef.current) return;
      setMediaBusy(true);
      setActionError(null);
      try {
        const res = await remoteFetch('/api/remote/media', {
          method: 'POST',
          body: JSON.stringify({ action, target: activeControlTarget }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          setActionError(data.error || `Could not send ${label}.`);
          return;
        }
        showQuickFeedback(`${activeControlTarget === 'phone' ? 'Phone' : 'PC'}: ${label}`);
      } catch {
        setActionError(`Unable to send ${label}.`);
      } finally {
        setMediaBusy(false);
      }
    },
    [activeControlTarget, mediaBusy, remoteFetch, showQuickFeedback],
  );

  const handleQuickPhoneKey = useCallback(
    async (key: AndroidPhoneKey, label: string) => {
      if (mediaBusy || !tokenRef.current) return;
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

  const phoneLive = usePhoneLiveVoice({
    remoteFetch,
    activeTarget: activeControlTarget,
    enabled: Boolean(authToken) && !boot?.arbiter?.hardStopped,
    onStatus: setPttStatus,
    onError: setActionError,
    onControlTarget: handleLiveControlTarget,
  });

  const stopLiveMic = useCallback(() => {
    liveMicActiveRef.current = false;
    setLiveMicActive(false);
    setPttActive(false);
    phoneLive.stop();
    setPttTranscript('');
  }, [phoneLive.stop]);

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
    if (pttActive || liveMicActive || !tokenRef.current) return;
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
    if (!tokenRef.current) return;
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
        if (!tokenRef.current) return 'unpaired';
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

  // Unpaired state: clean mobile pairing & session reconnect screen with 16px non-zooming inputs
  if (!authToken) {
    const nativeHost = getNativePhoneHost();
    const isNativePhoneApp = Boolean(nativeHost);
    const connectionBusy = reviving || pairingBusy || refreshingConnection;
    const showRecoveryCard =
      connectionBusy || Boolean(lastSessionCode) || Boolean(pairingError) || remoteEnabledOnHost === false;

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
                  OmniDesk Phone Remote
                </h1>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                data-testid="unpaired-refresh-btn"
                disabled={connectionBusy}
                onClick={() => void handleRefreshConnection()}
                aria-label="Refresh connection"
                title="Refresh / reconnect without re-pairing"
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-zinc-500 hover:bg-zinc-100 dark:hover:bg-white/[0.06] disabled:opacity-60"
              >
                <RefreshCw className={`w-4 h-4 ${connectionBusy ? 'animate-spin text-emerald-500' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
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
                onClick={() => void handleRefreshConnection()}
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
              {(lastSessionCode || (isNativePhoneApp && nativeHost?.openPairing)) && (
                <div className="flex items-center justify-center gap-3 pt-0.5 text-[11px]">
                  {lastSessionCode && (
                    <button
                      type="button"
                      data-testid="unpaired-forget-session-btn"
                      disabled={connectionBusy}
                      onClick={handleForgetSavedSession}
                      className="text-zinc-500 hover:text-red-500 dark:hover:text-red-400 transition-colors disabled:opacity-40"
                    >
                      Revoke Saved Session
                    </button>
                  )}
                  {isNativePhoneApp && nativeHost?.openPairing && (
                    <button
                      type="button"
                      disabled={connectionBusy}
                      onClick={() => nativeHost.openPairing?.()}
                      className="text-teal-600 dark:text-teal-400 hover:underline transition-colors disabled:opacity-40"
                    >
                      Scan QR / Switch PC
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void exchangeCode(pairingCodeInput, deviceLabelInput);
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
                onChange={(e) => setPairingCodeInput(e.target.value.toUpperCase())}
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
                onChange={(e) => setDeviceLabelInput(e.target.value)}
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
  const visibleMessages = (boot?.messages ?? []).filter((m) => m.text?.trim() || m.toolCall);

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
  ) : null;

  const approvalsAndChat = (
    <div className="space-y-3">
      {(taskRunning || runningSteps.length > 0) && (
        <div
          data-testid="remote-task-throbber"
          className="sticky top-0 z-10 bg-white dark:bg-[#111114] border border-emerald-200/80 dark:border-emerald-500/25 rounded-xl px-3.5 py-2.5 space-y-2 text-xs"
        >
          <div className="flex items-center gap-2">
            <span
              className="h-4 w-4 shrink-0 rounded-full border-2 border-emerald-500/25 border-t-emerald-500 animate-spin"
              aria-hidden="true"
            />
            <span className="truncate font-medium">
              {runningSteps.length > 0
                ? runningSteps[runningSteps.length - 1].label
                : activeControlTarget === 'phone'
                  ? 'Working on your phone...'
                  : 'Working on your PC...'}
            </span>
            <span className="ml-auto shrink-0 text-[10px] text-emerald-600 dark:text-emerald-400">running</span>
          </div>
          {recentActions.length > 0 && (
            <div className="space-y-1" data-testid="remote-action-stream">
              {throttledActions.slice(-2).map((a) => {
                const running = a.status === 'running';
                const done = a.status === 'completed';
                const bad = a.status === 'blocked' || a.status === 'aborted' || a.status === 'error' || a.status === 'deviation';
                return (
                  <div key={a.id} className="flex items-center gap-2 text-[11px] text-zinc-600 dark:text-zinc-300">
                    <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${running ? 'bg-emerald-500 animate-pulse' : done ? 'bg-emerald-500' : bad ? 'bg-amber-500' : 'bg-zinc-400'}`} />
                    <span className="truncate">{a.label}</span>
                    {a.durationMs != null && (
                      <span className="ml-auto shrink-0 text-[10px] opacity-60">
                        {Math.round(a.durationMs / 100) / 10}s
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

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
          <span className="min-w-0 break-words">{actionError}</span>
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
        const phoneReady = Boolean(boot?.phoneControl?.ready || boot?.controlTarget?.androidConnected || nativeRunning);
        if (activeControlTarget !== 'phone' || phoneReady) return null;
        const needsToggleReset = nativeListed && !nativeRunning;
        return (
          <div
            data-testid="phone-self-control-banner"
            className="rounded-xl border border-teal-200/80 dark:border-teal-500/30 bg-teal-50/70 dark:bg-teal-500/10 px-3 py-2.5 text-xs text-teal-900 dark:text-teal-200 flex flex-col gap-2"
          >
            <div className="flex items-start gap-2">
              <Smartphone className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="leading-snug">
                {needsToggleReset
                  ? 'OmniDesk Accessibility is turned on in Android Settings but needs a quick off/on toggle after updating.'
                  : boot?.phoneControl?.message ||
                    'Turn on OmniDesk Accessibility on this phone to enable direct phone control.'}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {nativeHost?.openAccessibilitySettings && (
                <button
                  type="button"
                  data-testid="phone-open-accessibility-btn"
                  onClick={() => nativeHost.openAccessibilitySettings?.()}
                  className="min-h-[36px] px-3 rounded-lg text-xs font-semibold bg-teal-600 text-white hover:bg-teal-700 transition-colors"
                >
                  Open Accessibility
                </button>
              )}
              <button
                type="button"
                data-testid="phone-recheck-accessibility-btn"
                disabled={refreshingPhoneBridge}
                onClick={() => void refreshPhoneBridgeStatus()}
                className="min-h-[36px] inline-flex items-center gap-1.5 px-3 rounded-lg text-xs font-medium border border-teal-300/80 dark:border-teal-400/30 text-teal-900 dark:text-teal-100 hover:bg-teal-100/70 dark:hover:bg-teal-500/20 disabled:opacity-50 transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshingPhoneBridge ? 'animate-spin' : ''}`} />
                {refreshingPhoneBridge ? 'Checking…' : 'Recheck'}
              </button>
            </div>
          </div>
        );
      })()}

      {/* Chat Stream */}
      <div className="space-y-2.5 pb-2">
        {visibleMessages.length === 0 ? (
          <div className="py-10 flex flex-col items-center justify-center gap-3 text-center">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-zinc-200/70 dark:bg-white/[0.06] text-zinc-600 dark:text-zinc-300">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  activeControlTarget === 'phone' ? 'bg-teal-500' : 'bg-emerald-500'
                }`}
              />
              {activeControlTarget === 'phone' ? 'Phone ready' : 'PC ready'}
            </span>
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              {enabledAutomations.slice(0, 6).map((auto) => (
                <button
                  key={auto.id}
                  type="button"
                  onClick={() => void handleRunRemoteAutomation(auto.id)}
                  className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-white dark:bg-[#111114] border border-zinc-200 dark:border-white/[0.1] text-zinc-800 dark:text-zinc-200 hover:border-teal-400 dark:hover:border-teal-500/50 transition-colors"
                >
                  <Zap className="w-3 h-3 text-amber-500 shrink-0" />
                  <span className="truncate max-w-[160px]">{auto.name}</span>
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setControlsOpen(true);
                  setControlsTab('automations');
                }}
                className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs text-zinc-500 hover:text-zinc-900 dark:hover:text-white border border-dashed border-zinc-300 dark:border-white/[0.15] transition-colors"
              >
                <Plus className="w-3 h-3" />
                Action
              </button>
            </div>
          </div>
        ) : (
          visibleMessages.slice(-28).map((msg) => {
            if (msg.toolCall) {
              const isError =
                msg.toolCall.status === 'error' || msg.toolCall.status === 'blocked';
              if (!isError) {
                return (
                  <div
                    key={msg.id}
                    className="flex items-center gap-1.5 px-1.5 py-0.5 text-[11px] text-zinc-500 dark:text-zinc-400 min-w-0"
                  >
                    <span className="w-1 h-1 rounded-full bg-emerald-500/80 shrink-0" />
                    <span className="font-mono shrink-0">{msg.toolCall.name}</span>
                    {msg.text && (
                      <span className="truncate opacity-80">· {msg.text}</span>
                    )}
                  </div>
                );
              }
              return (
                <div
                  key={msg.id}
                  className="rounded-xl px-3 py-2 text-xs border bg-red-50/70 dark:bg-red-500/10 border-red-200/80 dark:border-red-500/25 text-red-800 dark:text-red-200"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] truncate">{msg.toolCall.name}</span>
                    <span className="text-[10px] uppercase tracking-wider shrink-0">
                      {msg.toolCall.status}
                    </span>
                  </div>
                  {msg.text && (
                    <p className="mt-0.5 text-[11px] leading-snug break-words">{msg.text}</p>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      void handleSendPrompt(
                        `Retry the failed step (${msg.toolCall?.name}) using a safer approach.`,
                      )
                    }
                    className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-red-700 dark:text-red-300 underline underline-offset-2"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Retry
                  </button>
                </div>
              );
            }

            const isUser = msg.role === 'user';
            return (
              <div key={msg.id} className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words ${
                    isUser
                      ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                      : 'bg-white dark:bg-[#111114] border border-zinc-200/80 dark:border-white/[0.08] text-zinc-800 dark:text-zinc-200'
                  }`}
                >
                  {msg.text}
                </div>
              </div>
            );
          })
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
              <span className="shrink-0 text-[10px] font-medium text-teal-600 dark:text-teal-400">
                {phoneLive.active ? 'Voice Live' : 'Auto Wake'}
              </span>
            </div>
          )}
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSendPrompt();
        }}
        className="px-3 pt-2 pb-[max(0.625rem,env(safe-area-inset-bottom))] flex items-center gap-2"
      >
        <button
          type="button"
          data-testid="phone-live-mic-btn"
          disabled={hardStopped}
          aria-pressed={phoneLive.handsFree || phoneLive.active}
          onClick={() => {
            if (phoneLive.active) {
              stopLiveMic();
            } else {
              void phoneLive.enableHandsFree();
            }
          }}
          aria-label={
            phoneLive.active
              ? 'Stop live voice'
              : phoneLive.handsFree
                ? 'Disable hands-free voice wake'
                : 'Enable hands-free voice wake (speak directly to activate orb)'
          }
          title={
            phoneLive.handsFree
              ? 'Hands-free voice wake ON — just speak to activate the orb'
              : 'Turn on hands-free voice wake so speaking directly activates the orb'
          }
          className={`min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border transition-colors shrink-0 ${
            phoneLive.active
              ? 'bg-rose-600 text-white border-rose-500'
              : phoneLive.handsFree
                ? 'bg-teal-600 text-white border-teal-500'
                : 'bg-zinc-100 dark:bg-white/[0.06] text-zinc-700 dark:text-zinc-200 border-zinc-200 dark:border-white/[0.12] hover:bg-zinc-200/80 dark:hover:bg-white/[0.12]'
          } disabled:opacity-40`}
        >
          {phoneLive.active || phoneLive.handsFree ? (
            <Mic className="w-4 h-4" />
          ) : (
            <MicOff className="w-4 h-4" />
          )}
        </button>
        <input
          type="text"
          value={promptInput}
          onChange={(e) => setPromptInput(e.target.value)}
          placeholder={
            activeControlTarget === 'phone' ? 'Message Phone…' : 'Message PC…'
          }
          aria-label={
            activeControlTarget === 'phone' ? 'Send a task to your phone' : 'Send a task to your PC'
          }
          disabled={sendingPrompt || hardStopped}
          className="flex-1 min-w-0 min-h-[44px] px-3.5 py-2 text-base rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-zinc-50 dark:bg-white/[0.04] focus:outline-none focus:border-zinc-900 dark:focus:border-white/30 disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={sendingPrompt || hardStopped || !promptInput.trim()}
          aria-label="Send task"
          className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white disabled:opacity-40 transition-colors shrink-0"
        >
          <Send className="w-4 h-4" />
        </button>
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
      {/* Minimal Single-Row Header: Status + Direct [ PC | Phone ] Switch + Stream + Stop + Settings */}
      <header className="shrink-0 bg-white dark:bg-[#111114] border-b border-zinc-200/80 dark:border-white/[0.08] px-3 py-2 flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              hardStopped
                ? 'bg-red-500'
                : wsConnected
                  ? 'bg-emerald-500'
                  : 'bg-amber-500'
            }`}
            aria-hidden="true"
          />
          {/* Direct 1-Tap PC / Phone Segmented Switcher */}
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
              className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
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
              className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                activeControlTarget === 'phone'
                  ? 'bg-teal-600 text-white shadow-xs'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
              }`}
            >
              Phone
            </button>
          </div>
          {isWideLayout && (
            <span
              data-testid="remote-header-transport"
              className={`text-[11px] font-medium shrink-0 truncate ${
                transportBadge.tone === 'amber'
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-emerald-600 dark:text-emerald-400'
              }`}
            >
              {transportBadge.label}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            data-testid="toggle-screen-stream-btn"
            aria-pressed={screenStreaming}
            aria-label={screenStreaming ? 'Stop live PC screen' : 'Show live PC screen'}
            onClick={handleToggleScreenStreaming}
            className={`min-h-[38px] inline-flex items-center gap-1.5 px-2.5 rounded-xl text-xs font-medium border transition-colors whitespace-nowrap ${
              screenStreaming
                ? 'bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700'
                : 'border-zinc-200 dark:border-white/[0.12] bg-zinc-50 dark:bg-white/[0.04] text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/[0.08]'
            }`}
          >
            {screenStreaming ? <MonitorOff className="w-3.5 h-3.5" /> : <Monitor className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{screenStreaming ? 'Hide Screen' : 'Screen'}</span>
          </button>

          {hardStopped ? (
            <button
              type="button"
              onClick={() => void handleResume()}
              className="min-h-[38px] inline-flex items-center gap-1 px-2.5 rounded-xl text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 transition-colors whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              Resume
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleAbort()}
              aria-label="Stop active task"
              className="min-h-[38px] inline-flex items-center gap-1 px-2.5 rounded-xl text-xs font-semibold bg-red-50 text-red-700 border border-red-200 dark:bg-red-500/15 dark:text-red-300 dark:border-red-500/30 hover:bg-red-100 dark:hover:bg-red-500/25 transition-colors whitespace-nowrap"
            >
              <OctagonX className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Stop</span>
            </button>
          )}

          <button
            type="button"
            data-testid="phone-controls-btn"
            aria-expanded={controlsOpen}
            aria-label="Connection, models, and settings"
            onClick={() => setControlsOpen((open) => !open)}
            className={`min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl border transition-colors ${
              controlsOpen
                ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                : 'border-zinc-200 dark:border-white/[0.12] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06]'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Slim In-Chat Reconnecting Throbber Strip */}
      {!wsConnected && !connectedSse && (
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
          <button
            type="button"
            disabled={reviving}
            onClick={() => void reviveConnection({ silent: false })}
            className="shrink-0 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border border-amber-300 dark:border-amber-500/40 bg-white/80 dark:bg-amber-500/15 hover:bg-white dark:hover:bg-amber-500/25 disabled:opacity-50"
          >
            Refresh
          </button>
        </div>
      )}

      {/* Minimalist Tabbed Controls Drawer (Quick / Automations / Session) */}
      {controlsOpen && (
        <div
          data-testid="phone-session-bar"
          className="shrink-0 max-h-[72dvh] overflow-y-auto overscroll-contain border-b border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/95 dark:bg-[#0E0E11] px-3.5 py-2.5 space-y-3 text-xs"
        >
          <div
            role="tablist"
            aria-label="Phone remote controls"
            className="grid grid-cols-3 gap-1 p-0.5 rounded-xl bg-zinc-200/70 dark:bg-white/[0.06]"
          >
            {(
              [
                ['quick', 'Quick'],
                ['automations', 'Actions'],
                ['session', 'AI'],
              ] as const
            ).map(([tabId, label]) => {
              const active = controlsTab === tabId;
              return (
                <button
                  key={tabId}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`phone-controls-tab-${tabId}`}
                  onClick={() => {
                    setControlsTab(tabId);
                    if (tabId === 'session' && remoteModels.length === 0) {
                      void loadRemoteModels();
                    }
                  }}
                  className={`min-h-[32px] rounded-lg text-xs font-medium transition-colors ${
                    active
                      ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-100 dark:text-zinc-950'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          {controlsTab === 'quick' && (
            <div className="space-y-3">
              {/* Compact Model + Live Only Switch Bar */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setControlsTab('session');
                    setModelMenuOpen(true);
                    if (remoteModels.length === 0) void loadRemoteModels();
                  }}
                  className="flex-1 min-w-0 min-h-[36px] inline-flex items-center justify-between gap-2 rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-[#141418] px-2.5 text-left"
                >
                  <span className="font-mono text-[11px] font-medium text-zinc-900 dark:text-zinc-100 truncate">
                    {boot?.activeModel || 'AI Model'}
                  </span>
                  <ChevronDown className="w-3.5 h-3.5 shrink-0 text-zinc-400" />
                </button>
                <button
                  type="button"
                  data-testid="phone-quick-live-only-toggle"
                  aria-pressed={liveOnly}
                  onClick={() => void handleToggleRemoteAutoDelegate(liveOnly)}
                  className={`min-h-[36px] inline-flex items-center gap-1 rounded-xl border px-3 text-[11px] font-semibold shrink-0 transition-colors ${
                    liveOnly
                      ? 'border-sky-300/80 bg-sky-600 text-white dark:border-sky-500/50'
                      : 'border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-[#141418] text-zinc-600 dark:text-zinc-300'
                  }`}
                >
                  <Zap className="w-3 h-3 shrink-0" />
                  <span>{liveOnly ? 'Live Only' : 'Hybrid'}</span>
                </button>
              </div>

              {/* Media Transport Bar */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">
                    {activeControlTarget === 'phone' ? 'Phone Media' : 'PC Media'}
                  </span>
                  {mediaFeedback && (
                    <span className="text-[11px] text-emerald-600 dark:text-emerald-400 truncate">
                      {mediaFeedback}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-6 gap-1.5">
                  <button
                    type="button"
                    disabled={mediaBusy || hardStopped}
                    onClick={() => void handleSendMediaAction('previous', 'Previous')}
                    aria-label="Previous track"
                    className="min-h-[40px] inline-flex items-center justify-center rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-[#141418] text-zinc-700 dark:text-zinc-200 active:scale-95 disabled:opacity-40 transition-all"
                  >
                    <SkipBack className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={mediaBusy || hardStopped}
                    onClick={() => void handleSendMediaAction('play_pause', 'Play / Pause')}
                    aria-label="Play or pause media"
                    className="min-h-[40px] inline-flex items-center justify-center rounded-xl bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 active:scale-95 disabled:opacity-40 transition-all"
                  >
                    <Play className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={mediaBusy || hardStopped}
                    onClick={() => void handleSendMediaAction('next', 'Next')}
                    aria-label="Next track"
                    className="min-h-[40px] inline-flex items-center justify-center rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-[#141418] text-zinc-700 dark:text-zinc-200 active:scale-95 disabled:opacity-40 transition-all"
                  >
                    <SkipForward className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={mediaBusy || hardStopped}
                    onClick={() => void handleSendMediaAction('volume_mute', 'Mute')}
                    aria-label="Toggle mute"
                    className="min-h-[40px] inline-flex items-center justify-center rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-[#141418] text-zinc-700 dark:text-zinc-200 active:scale-95 disabled:opacity-40 transition-all"
                  >
                    <VolumeX className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={mediaBusy || hardStopped}
                    onClick={() => void handleSendMediaAction('volume_down', 'Volume Down')}
                    aria-label="Volume down"
                    className="min-h-[40px] inline-flex items-center justify-center rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-[#141418] text-zinc-700 dark:text-zinc-200 active:scale-95 disabled:opacity-40 transition-all"
                  >
                    <Volume1 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={mediaBusy || hardStopped}
                    onClick={() => void handleSendMediaAction('volume_up', 'Volume Up')}
                    aria-label="Volume up"
                    className="min-h-[40px] inline-flex items-center justify-center rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-[#141418] text-zinc-700 dark:text-zinc-200 active:scale-95 disabled:opacity-40 transition-all"
                  >
                    <Volume2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Phone Navigation Quick Keys when Phone is active */}
              {activeControlTarget === 'phone' && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">
                    Phone Keys
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {(
                      [
                        ['HOME', 'Home', Home],
                        ['BACK', 'Back', Undo2],
                        ['RECENTS', 'Recents', LayoutGrid],
                        ['WAKEUP', 'Wake', Sun],
                      ] as const
                    ).map(([keyCode, label, Icon]) => (
                      <button
                        key={keyCode}
                        type="button"
                        disabled={mediaBusy || hardStopped}
                        onClick={() => void handleQuickPhoneKey(keyCode, label)}
                        className="min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-[#141418] text-[11px] font-medium text-zinc-700 dark:text-zinc-200 disabled:opacity-40"
                      >
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* 1-Tap Saved Actions */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">
                    Actions
                  </span>
                  <button
                    type="button"
                    onClick={() => setControlsTab('automations')}
                    className="text-[11px] font-medium text-teal-700 dark:text-teal-400 hover:underline"
                  >
                    Edit
                  </button>
                </div>
                {enabledAutomations.length === 0 ? (
                  <button
                    type="button"
                    onClick={() => setControlsTab('automations')}
                    className="w-full min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-dashed border-zinc-300 dark:border-white/[0.15] text-xs text-zinc-600 dark:text-zinc-300 hover:bg-white dark:hover:bg-white/[0.04]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Action
                  </button>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {enabledAutomations.map((auto) => (
                      <button
                        key={auto.id}
                        type="button"
                        disabled={hardStopped}
                        onClick={() => void handleRunRemoteAutomation(auto.id)}
                        className="min-h-[34px] inline-flex items-center gap-1.5 px-3 rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-[#141418] text-xs font-medium text-zinc-800 dark:text-zinc-100 hover:border-teal-400 dark:hover:border-teal-500/50 disabled:opacity-40"
                      >
                        <Play className="w-3 h-3 text-teal-600 dark:text-teal-400 shrink-0" />
                        <span className="truncate max-w-[180px]">{auto.name}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {controlsTab === 'automations' && (
            <CustomAutomationsPanel
              compact
              automations={savedAutomations}
              onChange={handleSaveRemoteAutomations}
              onRunAutomation={handleRunRemoteAutomation}
              onFetchBrowsers={handleFetchRemoteBrowsers}
            />
          )}

          {controlsTab === 'session' && (
            <div className="space-y-2.5">
              {/* 1. Gemini Live Only single-line row */}
              <label
                htmlFor="remote-live-auto-delegate"
                className="flex items-center justify-between gap-2 rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#141418] px-3 py-2 cursor-pointer"
              >
                <div className="inline-flex items-center gap-2 min-w-0">
                  <Zap className={`w-3.5 h-3.5 shrink-0 ${liveOnly ? 'text-sky-600 dark:text-sky-400' : 'text-zinc-400'}`} />
                  <span className="text-xs font-medium text-zinc-900 dark:text-zinc-100 truncate">
                    Gemini Live Only
                  </span>
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold shrink-0 ${
                      liveOnly
                        ? 'bg-sky-100 text-sky-800 dark:bg-sky-950/80 dark:text-sky-300'
                        : 'bg-zinc-100 text-zinc-600 dark:bg-white/[0.08] dark:text-zinc-300'
                    }`}
                  >
                    {liveOnly ? 'Direct' : 'Hybrid'}
                  </span>
                </div>
                <input
                  id="remote-live-auto-delegate"
                  type="checkbox"
                  checked={liveOnly}
                  onChange={(e) => void handleToggleRemoteAutoDelegate(!e.target.checked)}
                  className="w-4 h-4 accent-sky-600 shrink-0"
                />
              </label>

              {/* 2. Agent Model selector + collapsible list */}
              <button
                type="button"
                data-testid="remote-model-btn"
                aria-expanded={modelMenuOpen}
                aria-haspopup="listbox"
                disabled={!boot}
                onClick={() => {
                  setModelMenuOpen((open) => {
                    const next = !open;
                    if (next) void loadRemoteModels();
                    return next;
                  });
                }}
                className="w-full min-h-[38px] inline-flex items-center justify-between gap-2 rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-[#141418] px-3 text-left disabled:opacity-60"
              >
                <span className="min-w-0 truncate flex items-center gap-2">
                  <span className="text-[11px] text-zinc-500 shrink-0">Agent</span>
                  <span className="font-mono text-xs text-zinc-900 dark:text-zinc-100 truncate">
                    {boot ? boot.activeModel || 'Choose model' : 'Connecting…'}
                  </span>
                </span>
                <ChevronDown className={`w-3.5 h-3.5 shrink-0 text-zinc-400 transition-transform ${modelMenuOpen ? 'rotate-180' : ''}`} />
              </button>

              {modelMenuOpen && (
                <div
                  data-testid="remote-model-menu"
                  className="rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#141418] max-h-[34vh] overflow-y-auto"
                >
                  {modelError && (
                    <div className="px-3 py-2 text-[11px] text-red-600 dark:text-red-400">{modelError}</div>
                  )}
                  {modelLoading ? (
                    <div className="px-3 py-2.5 text-xs text-zinc-500">Loading models…</div>
                  ) : (
                    <div className="divide-y divide-zinc-100 dark:divide-white/[0.05]" role="listbox">
                      {remoteModels.map((model) => {
                        const selected = model.id === boot?.activeModel;
                        return (
                          <button
                            key={model.id}
                            type="button"
                            role="option"
                            aria-selected={selected}
                            data-testid={`remote-model-option-${model.id}`}
                            disabled={modelBusy}
                            onClick={() => void handleSelectRemoteModel(model.id)}
                            className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 ${
                              selected
                                ? 'bg-zinc-100 text-zinc-950 dark:bg-white/[0.08] dark:text-white'
                                : 'text-zinc-700 hover:bg-zinc-50 dark:text-zinc-300 dark:hover:bg-white/[0.04]'
                            }`}
                          >
                            <span className="font-mono text-[11px] truncate">{model.id}</span>
                            {selected && <Check className="w-3.5 h-3.5 shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* 3. Live Voice Model clean section */}
              {remoteLiveModels.length > 0 && (
                <div
                  data-testid="remote-live-models-section"
                  className="rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#141418] overflow-hidden"
                >
                  <div className="px-3 py-1.5 text-[10px] font-medium uppercase tracking-wider text-emerald-700 dark:text-emerald-400 border-b border-zinc-100 dark:border-white/[0.06] flex items-center justify-between gap-2">
                    <span>Live Voice</span>
                    <span className="font-mono normal-case text-zinc-500 truncate">{activeLiveModel}</span>
                  </div>
                  <div className="divide-y divide-zinc-100 dark:divide-white/[0.05]" role="listbox">
                    {remoteLiveModels.map((model) => {
                      const selected = model.id === activeLiveModel;
                      return (
                        <button
                          key={model.id}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          data-testid={`remote-live-model-${model.id}`}
                          disabled={modelBusy}
                          onClick={() => void handleSelectRemoteLiveModel(model.id)}
                          className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 ${
                            selected
                              ? 'bg-emerald-50 text-zinc-950 dark:bg-emerald-500/[0.08] dark:text-white'
                              : 'text-zinc-700 hover:bg-zinc-50 dark:text-zinc-300 dark:hover:bg-white/[0.04]'
                          }`}
                        >
                          <span className="font-mono text-[11px] truncate">{model.id}</span>
                          {selected && <Check className="w-3.5 h-3.5 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 4. Compact Connection & App Row */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <KeyRound className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                  <span
                    data-testid="phone-session-code"
                    className="font-mono text-xs font-semibold tracking-wider text-zinc-900 dark:text-zinc-100"
                  >
                    {activeSessionCode || '—'}
                  </span>
                  {activeSessionCode && (
                    <button
                      type="button"
                      onClick={() => void handleCopySessionCode(activeSessionCode)}
                      aria-label="Copy session code"
                      className="p-1 rounded-md text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
                    >
                      {copiedSessionCode ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  )}
                  <span className="text-[11px] text-zinc-500">· {transportBadge.label}</span>
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  {!getNativePhoneHost() && <PWAInstallButton compact />}
                  {(window as unknown as { OmniPhoneLiveNative?: NativePhoneHost }).OmniPhoneLiveNative
                    ?.openNativeScreen && (
                    <button
                      type="button"
                      data-testid="phone-native-screen-btn"
                      onClick={() =>
                        (
                          window as unknown as { OmniPhoneLiveNative?: NativePhoneHost }
                        ).OmniPhoneLiveNative?.openNativeScreen?.()
                      }
                      className="min-h-[32px] inline-flex items-center gap-1 px-2.5 rounded-lg border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-white/[0.05] text-[11px] font-medium"
                    >
                      <Monitor className="w-3 h-3" />
                      Native
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="phone-revive-btn"
                    disabled={reviving}
                    onClick={() => void reviveConnection({ silent: false })}
                    className="min-h-[32px] inline-flex items-center gap-1 px-2.5 rounded-lg border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-white/[0.05] text-[11px] font-medium disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${reviving ? 'animate-spin' : ''}`} />
                    {reviving ? 'Reviving…' : reviveFeedback || 'Reconnect'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
                    aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                    className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-lg border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-white/[0.05] text-zinc-600 dark:text-zinc-300"
                  >
                    {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDisconnect()}
                    aria-label="Disconnect phone remote"
                    className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-lg border border-red-200/80 dark:border-red-500/30 text-red-600 dark:text-red-400"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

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

      {/* Persistent Interactive Speech-Activated Voice Orb */}
      <PhoneVoiceOrb
        visible={Boolean(authToken) && !hardStopped}
        active={phoneLive.active}
        connecting={phoneLive.connecting}
        handsFree={phoneLive.handsFree}
        speechDetected={phoneLive.speechDetected}
        activeTarget={activeControlTarget}
        userLevel={phoneLive.userLevel}
        aiLevel={phoneLive.aiLevel}
        aiMuted={phoneLive.aiMuted}
        transcript={phoneLive.transcript}
        toolHint={phoneLive.toolHint}
        onActivate={() => void phoneLive.start()}
        onStop={() => phoneLive.stop(false, phoneLive.handsFree)}
        onToggleAiMute={phoneLive.toggleAiMute}
      />
    </div>
  );
}

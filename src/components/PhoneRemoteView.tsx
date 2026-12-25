import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  ChevronDown,
  Copy,
  KeyRound,
  Lock,
  LogOut,
  MessageSquare,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  Moon,
  MousePointerClick,
  OctagonX,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  Smartphone,
  SplitSquareHorizontal,
  Sun,
  X,
} from 'lucide-react';
import type {
  AndroidAdbStatus,
  PhoneControlStatus,
  ArbiterState,
  ChatStreamItem,
  ControlTarget,
  ControlTargetState,
  LiveActionStep,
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
  computeNextScreenToggleState,
  computeRemoteScreenPollMs,
  formatRemoteSessionCode,
  isRemoteBearerToken,
  isRemoteSocketStale,
  resolveRemoteTransportBadge,
  type RemotePortraitPane,
} from '../../shared/remote-ui-utils.ts';
import {
  RemoteScreenStage,
  type RemoteAiCursorState,
  type ScreenFrameState,
} from './RemoteScreenStage.tsx';
import { PhoneVoiceOrb } from './PhoneVoiceOrb.tsx';
import { usePhoneLiveVoice } from '../hooks/usePhoneLiveVoice.ts';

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
}

type RemoteTheme = 'light' | 'dark';

const REMOTE_THEME_KEY = 'omnidesk_remote_theme';
const REMOTE_STREAM_MODE_KEY = 'omnidesk_remote_stream_mode';

const QUICK_PROMPTS = [
  "What's on my screen right now?",
  'Check active windows and summarize progress',
  'Pause and wait for my next instruction',
];

const PHONE_QUICK_PROMPTS = [
  'Open WhatsApp',
  'Open YouTube',
  "What's on my phone screen right now?",
  'Go home',
];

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

export function PhoneRemoteView() {
  // Bearer session token stays strictly in JS/React memory (never persisted in browser storage)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [device, setDevice] = useState<PairedRemoteDevice | null>(null);
  const [lastSessionCode, setLastSessionCode] = useState<string | null>(null);
  const [reviving, setReviving] = useState(false);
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
  const [actionsOpen, setActionsOpen] = useState(false);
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
  const sessionCodeRef = useRef<string | null>(null);
  const pendingWsTicketRef = useRef<string | null>(null);
  const revivingRef = useRef<boolean>(false);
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
    };
  }, []);

  const clearAuthSession = useCallback(
    (reason?: string, keepSessionCode = false) => {
      teardownRtc(false);
      pendingWsTicketRef.current = null;
      if (!keepSessionCode) {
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
      tokenRef.current = tokenStr;
      setAuthToken(tokenStr);
      setDevice(data.device);
      if (data.device?.sessionCode) {
        setLastSessionCode(String(data.device.sessionCode));
      }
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
   * on the PC, rotates a fresh session token + WS ticket, and reconnects cleanly —
   * works even when the PC or phone screen was off or locked.
   */
  const reviveConnection = useCallback(
    async (options?: { silent?: boolean; explicitSessionCode?: string }) => {
      if (revivingRef.current) return;
      const bearer = tokenRef.current;
      const codeToUse = options?.explicitSessionCode?.trim() || sessionCodeRef.current || '';
      if (!bearer && !codeToUse) return;

      revivingRef.current = true;
      setReviving(true);
      if (!options?.silent) {
        setActionError(null);
        setPairingError(null);
      }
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
        const data = await res.json();
        if (res.status === 401 || res.status === 403) {
          clearAuthSession(
            data.error || 'Session revoked on host PC. Scan the QR code on your PC to pair again.',
            false,
          );
          return;
        }
        if (!res.ok || !data.ok || !data.token) {
          const msg = data.error || 'Could not revive connection. Try again in a moment.';
          if (bearer) setActionError(msg);
          else setPairingError(msg);
          return;
        }

        const freshToken = String(data.token);
        teardownRtc(false);
        if (data.wsTicket?.ticket) {
          pendingWsTicketRef.current = String(data.wsTicket.ticket);
        }
        tokenRef.current = freshToken;
        setAuthToken(freshToken);
        if (data.device) {
          setDevice(data.device as PairedRemoteDevice);
          if (data.device.sessionCode) {
            setLastSessionCode(String(data.device.sessionCode));
          }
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
      } catch {
        if (!options?.silent) {
          const msg =
            'Unable to reach your PC right now. Check Wi-Fi/tunnel and tap Revive again.';
          if (bearer) setActionError(msg);
          else setPairingError(msg);
        }
      } finally {
        revivingRef.current = false;
        setReviving(false);
      }
    },
    [clearAuthSession, deviceLabelInput, teardownRtc],
  );

  const adoptNativeSession = useCallback((nextToken: string, nextSessionCode?: string) => {
    const token = String(nextToken || '').trim();
    if (!isRemoteBearerToken(token)) return;
    tokenRef.current = token;
    setAuthToken(token);
    if (nextSessionCode && String(nextSessionCode).trim()) {
      setLastSessionCode(String(nextSessionCode).trim());
    }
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
        if (tokenRef.current === token && !revivingRef.current) {
          clearAuthSession('Session disconnected or revoked by host PC.', false);
        }
        throw new Error('Unauthorized');
      }
      return res;
    },
    [clearAuthSession],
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
            setLastSessionCode(data.device.sessionCode);
          }
        }
      }
    } catch {
      // 401 handled in remoteFetch
    }
  }, [remoteFetch]);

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
    const recentActions = boot?.recentActions ?? [];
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
    const [throttledActions, setThrottledActions] = useState<LiveActionStep[]>(boot?.recentActions ?? []);
    useEffect(() => {
      if (!recentActions.length) {
        setThrottledActions(recentActions);
        return;
      }
      const id = window.setInterval(() => setThrottledActions(recentActions), 250);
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

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [boot?.messages.length]);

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
    clearAuthSession(undefined, false);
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

  const handleSwapTarget = async () => {
    if (swappingTarget || !tokenRef.current) return;
    const next = swapControlTarget(activeControlTarget);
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
        setActionError(data?.error || 'Could not swap PC / Phone control target.');
      }
    } catch {
      setActionError('Unable to reach PC to swap target.');
    } finally {
      setSwappingTarget(false);
    }
  };

  const phoneLive = usePhoneLiveVoice({
    remoteFetch,
    onStatus: setPttStatus,
    onError: setActionError,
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

  // Auto-mute Live Mic when tab hides or session is hard-stopped/disconnected
  useEffect(() => {
    const onVis = () => {
      if (document.hidden && (liveMicActiveRef.current || phoneLive.activeRef.current)) {
        stopLiveMic();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      micTestCleanupRef.current?.();
      if (pttHeartbeatTimerRef.current) clearInterval(pttHeartbeatTimerRef.current);
    };
  }, [phoneLive.activeRef, stopLiveMic]);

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
    return (
      <div className="min-h-[100dvh] w-full max-w-full overflow-x-hidden bg-zinc-50 dark:bg-[#09090B] text-zinc-900 dark:text-zinc-100 flex flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
        <OfflineIndicator />
        <div className="flex-1 flex flex-col items-center justify-center p-5 min-w-0">
        <div className="w-full max-w-sm min-w-0 bg-white dark:bg-[#111114] border border-zinc-200 dark:border-white/[0.08] rounded-2xl p-6 shadow-xs space-y-5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 flex items-center justify-center shrink-0">
                <Smartphone className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h1 className="font-display text-base font-semibold tracking-tight truncate">
                  OmniDesk Phone Remote
                </h1>
                <p className="text-xs text-zinc-500 leading-snug">
                  Wi-Fi, Tailscale, or HTTPS tunnel
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-zinc-500 hover:bg-zinc-100 dark:hover:bg-white/[0.06] shrink-0"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>

          {remoteEnabledOnHost === false && (
            <div className="rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200/80 dark:border-amber-500/25 p-3 text-xs text-amber-800 dark:text-amber-300">
              Phone Remote is turned off on your PC. Open OmniDesk →{' '}
              <span className="font-medium">Connect → Phone Remote</span> to enable it and scan the
              QR code.
            </div>
          )}

          {pairingError && (
            <div className="rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200/80 dark:border-red-500/25 p-3 text-xs text-red-700 dark:text-red-300">
              {pairingError}
            </div>
          )}

          {lastSessionCode && (
            <div className="rounded-xl bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.1] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200">
                  <KeyRound className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Session Code Ready</span>
                </div>
                <span
                  data-testid="unpaired-session-code"
                  className="font-mono text-sm font-semibold tracking-wider text-zinc-950 dark:text-zinc-50"
                >
                  {formatRemoteSessionCode(lastSessionCode)}
                </span>
              </div>
              <button
                type="button"
                disabled={reviving}
                onClick={() => void reviveConnection({ explicitSessionCode: lastSessionCode })}
                className="w-full min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${reviving ? 'animate-spin' : ''}`} />
                {reviving ? 'Reviving Session...' : '1-Click Revive Connection'}
              </button>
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
                6-Digit Pairing Code or Session Code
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
              disabled={pairingBusy || !pairingCodeInput.trim()}
              className="w-full min-h-[46px] py-2.5 px-4 rounded-xl text-sm font-medium bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white disabled:opacity-40 transition-colors"
            >
              {pairingBusy ? 'Connecting...' : 'Connect to PC'}
            </button>
          </form>

          <div className="flex flex-col items-center gap-2 pt-1">
            <PWAInstallButton className="w-full min-h-[42px] rounded-xl" />
            <p className="text-[11px] text-zinc-500 text-center leading-relaxed">
              Install as an Android/iPhone app for full-screen control, Hold-to-Talk voice, and 1-tap PC ⇄ Phone swap.
            </p>
          </div>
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

      {/* Throttled live action stream */}
            {!taskRunning && recentActions.length > 0 && (
              <div className="bg-white dark:bg-[#111114] border border-emerald-200/80 dark:border-emerald-500/25 rounded-xl px-3.5 py-2 space-y-2 text-xs">
                <button
                  type="button"
                  onClick={() => setActionsOpen((open) => !open)}
                  aria-expanded={actionsOpen}
                  className="w-full flex items-center gap-2 text-left"
                >
                  <MousePointerClick className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span className="truncate font-medium">Recent actions</span>
                  <span className="ml-auto shrink-0 text-[10px] text-zinc-500">{actionsOpen ? 'Hide' : `${recentActions.length}`}</span>
                  <ChevronDown className={`w-3.5 h-3.5 shrink-0 text-zinc-400 ${actionsOpen ? 'rotate-180' : ''}`} />
                </button>
                {actionsOpen && (
                  <div className="space-y-1">
                    {throttledActions.slice(-5).map((a) => {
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

      {/* Phone Self-Control Status Strip when Target = Phone */}
      {activeControlTarget === 'phone' && (
        <div
          data-testid="phone-self-control-banner"
          className="rounded-xl border border-teal-200/80 dark:border-teal-500/30 bg-teal-50/70 dark:bg-teal-500/10 px-3.5 py-2.5 text-xs space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-teal-900 dark:text-teal-200">
              <Smartphone className="w-3.5 h-3.5 shrink-0" />
              <span>Phone Self-Control Active</span>
            </div>
            <span className="text-[11px] font-mono text-teal-700 dark:text-teal-300">
              {boot?.phoneControl?.ready || boot?.controlTarget?.androidConnected
                ? boot.phoneControl?.activeApp || boot.androidBridge?.deviceModel || 'Phone control ready'
                : 'One step left on this phone'}
            </span>
          </div>
          {!(boot?.phoneControl?.ready || boot?.controlTarget?.androidConnected) && (
            <p className="text-[11px] text-teal-800/90 dark:text-teal-200/80 leading-snug">
              {boot?.phoneControl?.message ||
                'This phone is paired. Turn on OmniDesk Accessibility if the app asks, so AI can see and control this phone.'}
            </p>
          )}
        </div>
      )}

      {/* Chat Stream */}
      <div className="space-y-2.5 pb-2">
        {visibleMessages.length === 0 ? (
          <div className="py-4 text-center space-y-2.5">
            <p className="text-xs text-zinc-500">
              {activeControlTarget === 'phone'
                ? 'Tell OmniDesk what to do on this phone, or use voice below.'
                : screenStreaming
                  ? 'Send a task to your PC or control it directly on the live screen.'
                  : 'Send a task to your PC, or tap Stream Screen to view and control your desktop live.'}
            </p>
            <div className="flex flex-col gap-2">
              {(activeControlTarget === 'phone' ? PHONE_QUICK_PROMPTS : QUICK_PROMPTS).map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void handleSendPrompt(q)}
                  className="text-left min-h-[44px] px-3.5 py-2.5 rounded-xl text-xs bg-white dark:bg-[#111114] border border-zinc-200/80 dark:border-white/[0.08] text-zinc-700 dark:text-zinc-300 hover:border-zinc-400 dark:hover:border-white/20 transition-colors"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        ) : (
          visibleMessages.slice(-28).map((msg) => {
            if (msg.toolCall) {
              const isError =
                msg.toolCall.status === 'error' || msg.toolCall.status === 'blocked';
              return (
                <div
                  key={msg.id}
                  className={`rounded-xl px-3 py-2 text-xs border ${
                    isError
                      ? 'bg-red-50/70 dark:bg-red-500/10 border-red-200/80 dark:border-red-500/25 text-red-800 dark:text-red-200'
                      : 'bg-zinc-100/80 dark:bg-white/[0.03] border-zinc-200/70 dark:border-white/[0.06] text-zinc-600 dark:text-zinc-400'
                  }`}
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
                  {isError && (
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
                      Retry differently
                    </button>
                  )}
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
      {/* Voice Mode Bar: Hold-to-Talk vs. Continuous Live Mic + Test Mic */}
      <div className="px-3 pt-2 flex items-center justify-between gap-2 text-[11px]">
        <div className="inline-flex items-center rounded-lg bg-zinc-100 dark:bg-white/[0.06] p-0.5 shrink-0">
          <button
            type="button"
            data-testid="voice-mode-ptt-btn"
            aria-pressed={voiceMode === 'ptt'}
            onClick={() => {
              if (liveMicActiveRef.current || phoneLive.active) stopLiveMic();
              setVoiceMode('ptt');
            }}
            className={`px-2 py-0.5 rounded-md font-medium transition-colors ${
              voiceMode === 'ptt'
                ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-100 dark:text-zinc-950'
                : 'text-zinc-500 dark:text-zinc-400'
            }`}
          >
            Hold to Talk
          </button>
          <button
            type="button"
            data-testid="voice-mode-live-btn"
            aria-pressed={voiceMode === 'live'}
            onClick={() => {
              if (pttActive) void stopPttAndDispatch(false);
              setVoiceMode('live');
            }}
            className={`px-2 py-0.5 rounded-md font-medium transition-colors ${
              voiceMode === 'live'
                ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-100 dark:text-zinc-950'
                : 'text-zinc-500 dark:text-zinc-400'
            }`}
          >
            Live Mic
          </button>
        </div>

        <div className="flex items-center gap-2 min-w-0">
          {micTesting ? (
            <div className="flex items-center gap-1.5 min-w-0">
              <div className="w-16 h-1.5 rounded-full bg-zinc-200 dark:bg-white/10 overflow-hidden">
                <div
                  className="h-full bg-emerald-500 transition-all duration-75"
                  style={{ width: `${Math.max(8, micTestLevel)}%` }}
                />
              </div>
              <button
                type="button"
                onClick={() => void handleTestMic()}
                className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400 shrink-0"
              >
                Stop
              </button>
            </div>
          ) : micTestNote ? (
            <span className="text-[11px] text-emerald-700 dark:text-emerald-300 truncate">
              {micTestNote}
            </span>
          ) : (
            <button
              type="button"
              data-testid="phone-test-mic-btn"
              onClick={() => void handleTestMic()}
              className="text-[11px] font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 shrink-0"
            >
              Test Mic
            </button>
          )}
        </div>
      </div>

      {(pttActive || liveMicActive || pttStatus) && (
        <div className="px-3.5 pt-1.5 flex items-center justify-between gap-2 text-[11px] text-teal-700 dark:text-teal-300">
          <span className="truncate font-medium">
            {pttTranscript ? `"${pttTranscript}"` : pttStatus}
          </span>
          {(pttActive || liveMicActive) && (
            <span className="shrink-0 font-mono text-[10px] uppercase tracking-wider text-rose-500 animate-pulse">
              {liveMicActive ? 'Mic Live' : 'PTT Live'}
            </span>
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
        {voiceMode === 'ptt' ? (
          <button
            type="button"
            data-testid="phone-ptt-btn"
            disabled={hardStopped}
            onPointerDown={(e) => {
              e.preventDefault();
              startHoldToTalk();
            }}
            onPointerUp={() => void stopPttAndDispatch(true)}
            onPointerCancel={() => void stopPttAndDispatch(false)}
            onPointerLeave={() => {
              if (pttActive) void stopPttAndDispatch(true);
            }}
            aria-label="Hold to talk with Gemini Live"
            title="Hold to talk. Gemini Live speaks and controls while the mic is held."
            className={`min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border transition-colors shrink-0 select-none touch-none ${
              pttActive
                ? 'bg-rose-600 text-white border-rose-500 scale-95'
                : 'bg-zinc-100 dark:bg-white/[0.06] text-zinc-700 dark:text-zinc-200 border-zinc-200 dark:border-white/[0.12] hover:bg-zinc-200/80 dark:hover:bg-white/[0.12]'
            } disabled:opacity-40`}
          >
            <Mic className="w-4 h-4" />
          </button>
        ) : (
          <button
            type="button"
            data-testid="phone-live-mic-btn"
            disabled={hardStopped}
            aria-pressed={liveMicActive}
            onClick={toggleLiveMic}
            aria-label={liveMicActive ? 'Stop Gemini Live microphone' : 'Start Gemini Live microphone'}
            title={liveMicActive ? 'Tap to stop Gemini Live' : 'Tap to start Gemini Live with spoken replies'}
            className={`min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border transition-colors shrink-0 ${
              liveMicActive
                ? 'bg-rose-600 text-white border-rose-500'
                : 'bg-zinc-100 dark:bg-white/[0.06] text-zinc-700 dark:text-zinc-200 border-zinc-200 dark:border-white/[0.12] hover:bg-zinc-200/80 dark:hover:bg-white/[0.12]'
            } disabled:opacity-40`}
          >
            {liveMicActive ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
          </button>
        )}
        <input
          type="text"
          value={promptInput}
          onChange={(e) => setPromptInput(e.target.value)}
          placeholder={
            activeControlTarget === 'phone'
              ? 'Tell your phone what to do...'
              : 'Tell your PC what to do...'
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
      {/* Compact Sticky Mobile Header */}
      <header className="shrink-0 bg-white dark:bg-[#111114] border-b border-zinc-200/80 dark:border-white/[0.08] px-3.5 py-2 flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <span
            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
              hardStopped
                ? 'bg-red-500'
                : wsConnected
                  ? 'bg-emerald-500'
                  : 'bg-amber-500'
            }`}
            aria-hidden="true"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-xs font-semibold whitespace-nowrap">OmniDesk Remote</span>
              {isWideLayout && (
                <span
                  data-testid="remote-header-transport"
                  className={`text-[11px] font-medium shrink-0 ${
                    transportBadge.tone === 'amber'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {transportBadge.label}
                </span>
              )}
            </div>
            <div className="text-[11px] text-zinc-500 font-mono truncate">
              {device?.label || 'Phone'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <PWAInstallButton compact />
          {isWideLayout && (
            <button
              type="button"
              data-testid="toggle-screen-stream-btn"
              aria-pressed={screenStreaming}
              aria-label={
                screenStreaming ? 'Stop live PC screen stream' : 'Start live PC screen stream'
              }
              onClick={handleToggleScreenStreaming}
              className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 rounded-xl text-xs font-semibold border transition-colors ${
                screenStreaming
                  ? 'bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700'
                  : 'bg-zinc-900 text-white border-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:border-zinc-100 dark:hover:bg-white'
              }`}
            >
              {screenStreaming ? (
                <>
                  <MonitorOff className="w-3.5 h-3.5" />
                  Stop Screen
                </>
              ) : (
                <>
                  <Monitor className="w-3.5 h-3.5" />
                  Stream Screen
                </>
              )}
            </button>
          )}
          {hardStopped ? (
            <button
              type="button"
              onClick={() => void handleResume()}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 rounded-xl text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 transition-colors"
            >
              <Play className="w-3.5 h-3.5" />
              Resume
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleAbort()}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 rounded-xl text-xs font-semibold bg-red-50 text-red-700 border border-red-200 dark:bg-red-500/15 dark:text-red-300 dark:border-red-500/30 hover:bg-red-100 dark:hover:bg-red-500/25 transition-colors"
            >
              <OctagonX className="w-3.5 h-3.5" />
              Stop
            </button>
          )}
          <button
            type="button"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:hover:text-white dark:hover:bg-white/[0.06] transition-colors"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => void handleDisconnect()}
            aria-label="Disconnect phone remote"
            title="Disconnect"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:hover:text-white dark:hover:bg-white/[0.06] transition-colors"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      {!isWideLayout && (
        <div className="shrink-0 border-b border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#111114] px-3 py-1.5">
          <button
            type="button"
            data-testid="phone-controls-btn"
            aria-expanded={controlsOpen}
            onClick={() => setControlsOpen((open) => !open)}
            className="w-full min-h-[40px] inline-flex items-center justify-between gap-2 rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.03] px-3 text-left"
          >
            <span className="min-w-0 truncate text-xs font-medium">
              {boot?.activeModel || 'Controls'}
              {activeSessionCode ? ` · ${activeSessionCode}` : ''}
            </span>
            <ChevronDown className={`w-3.5 h-3.5 shrink-0 text-zinc-400 ${controlsOpen ? 'rotate-180' : ''}`} />
          </button>
        </div>
      )}

      <div className={`shrink-0 border-b border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#111114] px-3.5 py-1.5 ${!isWideLayout && !controlsOpen ? 'hidden' : ''}`}>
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
          className="w-full min-h-[40px] inline-flex items-center justify-between gap-2 rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.03] px-3 text-left disabled:opacity-60"
        >
          <span className="min-w-0">
            <span className="block text-[10px] uppercase tracking-wider text-zinc-400">PC model</span>
            <span className="block font-mono text-xs text-zinc-900 dark:text-zinc-100 truncate">
              {boot ? boot.activeModel || 'Choose model' : 'Connecting...'}
            </span>
            <span className="block font-mono text-[10px] text-emerald-700 dark:text-emerald-400 truncate">
              Live {activeLiveModel}
            </span>
          </span>
          <ChevronDown className="w-3.5 h-3.5 shrink-0 text-zinc-400" />
        </button>
      </div>

      {modelMenuOpen && (
        <div
          data-testid="remote-model-menu"
          className="shrink-0 border-b border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#111114] max-h-[46vh] overflow-y-auto"
        >
          <div className="px-3.5 py-2 flex items-center justify-between gap-2 border-b border-zinc-100 dark:border-white/[0.06]">
            <span className="text-xs font-medium text-zinc-900 dark:text-zinc-100 truncate">
              {modelProviderName || 'PC model'}
            </span>
            <button
              type="button"
              onClick={() => setModelMenuOpen(false)}
              className="text-[11px] font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
            >
              Close
            </button>
          </div>
          {modelError && (
            <div className="px-3.5 py-2 text-[11px] text-red-600 dark:text-red-400">{modelError}</div>
          )}
          {modelLoading ? (
            <div className="px-3.5 py-3 text-xs text-zinc-500">Loading models from the PC...</div>
          ) : remoteModels.length === 0 && remoteLiveModels.length === 0 && !modelError ? (
            <div className="px-3.5 py-3 text-xs text-zinc-500">
              No models loaded on the PC for this provider.
            </div>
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
                    className={`w-full px-3.5 py-2.5 text-left text-xs flex items-center justify-between gap-2 ${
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
          {remoteLiveModels.length > 0 && (
            <div data-testid="remote-live-models-section">
              <div className="px-3.5 py-2 text-[10px] font-medium uppercase tracking-wider text-emerald-700 dark:text-emerald-400 border-y border-zinc-100 dark:border-white/[0.06]">
                Live API · Voice and Screen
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
                      className={`w-full px-3.5 py-2.5 text-left text-xs flex items-center justify-between gap-2 ${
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
        </div>
      )}

      {/* Compact Session Code & 1-Click Revive Bar (survives locked/off screens) */}
      <div
        data-testid="phone-session-bar"
        className={`${!isWideLayout && !controlsOpen ? 'hidden' : ''} shrink-0 border-b px-3.5 py-1.5 flex items-center justify-between gap-2 text-xs ${
          !wsConnected && !connectedSse
            ? 'bg-amber-50/90 dark:bg-amber-500/10 border-amber-200/80 dark:border-amber-500/25'
            : 'bg-zinc-50/90 dark:bg-[#0D0D10] border-zinc-200/70 dark:border-white/[0.06]'
        }`}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <KeyRound className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
          <span className="text-[11px] text-zinc-500 shrink-0">Session</span>
          <span
            data-testid="phone-session-code"
            className="font-mono text-xs font-semibold tracking-wider text-zinc-900 dark:text-zinc-100 truncate"
          >
            {activeSessionCode || '—'}
          </span>
          {activeSessionCode && (
            <button
              type="button"
              onClick={() => void handleCopySessionCode(activeSessionCode)}
              aria-label="Copy session code"
              title="Copy session code to reconnect later"
              className="min-h-[30px] min-w-[30px] inline-flex items-center justify-center rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/70 dark:hover:text-white dark:hover:bg-white/[0.08] transition-colors shrink-0"
            >
              {copiedSessionCode ? (
                <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>
          )}
          {boot?.pcScreenLocked && (
            <span
              data-testid="pc-locked-indicator"
              className="hidden sm:inline-flex items-center gap-1 text-[11px] text-amber-700 dark:text-amber-300 shrink-0"
            >
              <Lock className="w-3 h-3" />
              PC locked
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            data-testid="phone-target-swap-btn"
            disabled={swappingTarget}
            onClick={() => void handleSwapTarget()}
            aria-label={`Swap control target (currently ${activeControlTarget === 'pc' ? 'PC' : 'Phone'})`}
            title="Tap to swap control between Windows PC and Android Phone"
            className={`min-h-[32px] inline-flex items-center gap-1 px-2.5 rounded-lg text-[11px] font-semibold transition-colors shrink-0 ${
              activeControlTarget === 'phone'
                ? 'bg-teal-600 text-white hover:bg-teal-500'
                : 'border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-white/[0.06] text-zinc-800 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-white/[0.1]'
            }`}
          >
            <ArrowLeftRight className="w-3 h-3" />
            <span>{activeControlTarget === 'phone' ? 'Phone' : 'PC'}</span>
          </button>

          <button
            type="button"
            data-testid="phone-revive-btn"
            disabled={reviving}
            onClick={() => void reviveConnection({ silent: false })}
            aria-label="Revoke stale socket and revive connection"
            title="Revoke stale connection & revive immediately (works even when screen is off or locked)"
            className={`min-h-[32px] inline-flex items-center gap-1.5 px-2.5 rounded-lg text-[11px] font-semibold transition-colors shrink-0 ${
              reviveFeedback
                ? 'bg-emerald-600 text-white'
                : !wsConnected && !connectedSse
                  ? 'bg-amber-600 text-white hover:bg-amber-700'
                  : 'border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-white/[0.05] text-zinc-800 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-white/[0.1]'
            } disabled:opacity-50`}
          >
            <RefreshCw className={`w-3 h-3 ${reviving ? 'animate-spin' : ''}`} />
            {reviving ? 'Reviving...' : reviveFeedback || 'Revive'}
          </button>
        </div>
      </div>

      {/* Subtle PC-Locked Notice on Narrow Portrait Screens */}
      {boot?.pcScreenLocked && !isWideLayout && (
        <div className="shrink-0 bg-amber-50/70 dark:bg-amber-500/10 border-b border-amber-200/70 dark:border-amber-500/20 px-3.5 py-1 flex items-center gap-1.5 text-[11px] text-amber-800 dark:text-amber-300">
          <Lock className="w-3 h-3 shrink-0" />
          <span className="truncate">PC screen is off or locked · Chat &amp; 1-click revive stay active</span>
        </div>
      )}

      {/* Portrait Stream Toggle & Focus Mode Bar (hidden on wide/landscape layout) */}
      {!isWideLayout && (controlsOpen || screenStreaming) && (
        <nav
          aria-label="Remote layout view"
          className="shrink-0 bg-white dark:bg-[#111114] border-b border-zinc-200/70 dark:border-white/[0.06] px-3.5 py-1.5"
        >
          {!screenStreaming ? (
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0 text-xs">
                <span className="font-medium text-zinc-700 dark:text-zinc-200 truncate">
                  Chat only
                </span>
                <span
                  data-testid="remote-header-transport"
                  className={`text-[11px] font-medium shrink-0 ${
                    transportBadge.tone === 'amber'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  · {transportBadge.label}
                </span>
              </div>
              <button
                type="button"
                data-testid="toggle-screen-stream-btn"
                aria-pressed={false}
                aria-label="Start live PC screen stream"
                onClick={handleToggleScreenStreaming}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 rounded-xl text-xs font-semibold bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white transition-colors shrink-0"
              >
                <Monitor className="w-3.5 h-3.5" />
                Stream Screen
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <div className="flex-1 grid grid-cols-3 gap-1 p-1 rounded-xl bg-zinc-100 dark:bg-white/[0.05]">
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
                      className={`min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors ${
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
              <button
                type="button"
                data-testid="toggle-screen-stream-btn"
                aria-pressed={true}
                aria-label="Stop live PC screen stream"
                onClick={handleToggleScreenStreaming}
                className="min-h-[42px] px-2.5 inline-flex items-center justify-center gap-1 rounded-xl text-xs font-semibold border border-emerald-600/30 bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 transition-colors shrink-0"
              >
                <MonitorOff className="w-3.5 h-3.5" />
                Off
              </button>
            </div>
          )}
        </nav>
      )}

      {isWideLayout ? (
        screenStreaming ? (
          /* Landscape / Tablet Layout (>= md) with Live Screen Active: Side-by-Side Split Pane */
          <div className="grid grid-cols-12 flex-1 min-h-0 overflow-hidden">
            <div className="col-span-7 flex flex-col min-h-0 overflow-y-auto p-2 border-r border-zinc-200/80 dark:border-white/[0.08]">
              {screenSection}
            </div>
            <div className="col-span-5 flex flex-col min-h-0">
              <div className="flex-1 overflow-y-auto p-3">{approvalsAndChat}</div>
              {composerForm}
            </div>
          </div>
        ) : (
          /* Landscape / Tablet Layout (>= md) Chat-Only Default */
          <div className="flex-1 min-h-0 flex flex-col w-full max-w-2xl mx-auto">
            <div className="flex-1 overflow-y-auto px-4 py-3">{approvalsAndChat}</div>
            {composerForm}
          </div>
        )
      ) : (
        /* Portrait Layout (< md): Chat-only by default, or Split/Screen/Chat when streaming */
        <div className="flex-1 min-h-0 flex flex-col">
          <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3">
            {screenStreaming && portraitPane !== 'chat' && screenSection}
            {(!screenStreaming || portraitPane !== 'screen') && approvalsAndChat}
          </div>
          {composerForm}
        </div>
      )}
      <PhoneVoiceOrb
        visible={phoneLive.active || phoneLive.connecting}
        userLevel={phoneLive.userLevel}
        aiLevel={phoneLive.aiLevel}
        aiMuted={phoneLive.aiMuted}
        connecting={phoneLive.connecting}
        onToggleAiMute={phoneLive.toggleAiMute}
      />
    </div>
  );
}

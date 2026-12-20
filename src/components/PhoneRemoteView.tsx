import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  LogOut,
  MessageSquare,
  Monitor,
  Moon,
  MousePointerClick,
  OctagonX,
  Play,
  RotateCcw,
  Send,
  ShieldAlert,
  Smartphone,
  SplitSquareHorizontal,
  Sun,
  X,
} from 'lucide-react';
import type {
  ArbiterState,
  ChatStreamItem,
  LiveActionStep,
  PairedRemoteDevice,
  RuntimeMode,
  VisionSavingsStats,
} from '../../shared/types.ts';
import { computeRemoteScreenPollMs } from '../../shared/remote-ui-utils.ts';
import { RemoteScreenStage, type ScreenFrameState } from './RemoteScreenStage.tsx';

interface RemoteBootstrapPayload {
  ok: boolean;
  device: PairedRemoteDevice;
  version: string;
  environment: RuntimeMode;
  activeModel: string;
  activeProvider: string;
  noVision: boolean;
  safetyPolicy: string;
  arbiter: ArbiterState;
  activeSessionTitle: string;
  messages: ChatStreamItem[];
  recentActions: LiveActionStep[];
  visionStats: VisionSavingsStats;
}

type PortraitPane = 'split' | 'screen' | 'chat';
type RemoteTheme = 'light' | 'dark';

const REMOTE_SESSION_KEY = 'omnidesk_remote_tab_session_v1';
const REMOTE_THEME_KEY = 'omnidesk_remote_theme';

const QUICK_PROMPTS = [
  "What's on my screen right now?",
  'Check active windows and summarize progress',
  'Pause and wait for my next instruction',
];

function readTabSession(): { token: string; device: PairedRemoteDevice } | null {
  try {
    const raw = window.sessionStorage.getItem(REMOTE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { token?: unknown; device?: PairedRemoteDevice };
    if (typeof parsed.token === 'string' && parsed.token.length >= 32 && parsed.device) {
      return { token: parsed.token, device: parsed.device };
    }
  } catch {
    // Ignore storage access errors in private browsing
  }
  return null;
}

function writeTabSession(token: string, device: PairedRemoteDevice): void {
  try {
    window.sessionStorage.setItem(REMOTE_SESSION_KEY, JSON.stringify({ token, device }));
  } catch {
    // Ignore storage quota errors
  }
}

function clearTabSession(): void {
  try {
    window.sessionStorage.removeItem(REMOTE_SESSION_KEY);
  } catch {
    // Ignore
  }
}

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

export function PhoneRemoteView() {
  const initialSession = typeof window !== 'undefined' ? readTabSession() : null;

  // Session token stays strictly tab-scoped (sessionStorage + React memory, cleared on tab close or disconnect)
  const [authToken, setAuthToken] = useState<string | null>(initialSession?.token ?? null);
  const [device, setDevice] = useState<PairedRemoteDevice | null>(initialSession?.device ?? null);
  const [theme, setTheme] = useState<RemoteTheme>(detectInitialRemoteTheme);
  const [pairingCodeInput, setPairingCodeInput] = useState('');
  const [deviceLabelInput, setDeviceLabelInput] = useState('');
  const [pairingBusy, setPairingBusy] = useState(false);
  const [pairingError, setPairingError] = useState<string | null>(null);
  const [remoteEnabledOnHost, setRemoteEnabledOnHost] = useState<boolean | null>(null);

  const [boot, setBoot] = useState<RemoteBootstrapPayload | null>(null);
  const [connectedSse, setConnectedSse] = useState(false);
  const [portraitPane, setPortraitPane] = useState<PortraitPane>('split');
  const [fullscreenScreen, setFullscreenScreen] = useState(false);
  const [screenStreaming, setScreenStreaming] = useState(true);
  const [screenZoom, setScreenZoom] = useState(1);
  const [screenFrame, setScreenFrame] = useState<ScreenFrameState | null>(null);
  const [screenNotice, setScreenNotice] = useState<string | null>(null);
  const [touchBusy, setTouchBusy] = useState(false);
  const [touchFeedback, setTouchFeedback] = useState<string | null>(null);

  const [promptInput, setPromptInput] = useState('');
  const [sendingPrompt, setSendingPrompt] = useState(false);
  const [pauseReplyInput, setPauseReplyInput] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);

  const tokenRef = useRef<string | null>(authToken);
  const lastScreenEtagRef = useRef<string | null>(null);
  const lastObjectUrlRef = useRef<string | null>(null);
  const unchangedStreakRef = useRef<number>(0);
  const recentInteractionUntilRef = useRef<number>(0);
  const activeTaskRef = useRef<boolean>(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    tokenRef.current = authToken;
  }, [authToken]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      window.localStorage.setItem(REMOTE_THEME_KEY, theme);
    } catch {
      // Ignore
    }
  }, [theme]);

  // Revoke previous Blob object URL on unmount so mobile browsers never leak frame memory
  useEffect(() => {
    return () => {
      if (lastObjectUrlRef.current) {
        URL.revokeObjectURL(lastObjectUrlRef.current);
        lastObjectUrlRef.current = null;
      }
    };
  }, []);

  const clearAuthSession = useCallback((reason?: string) => {
    clearTabSession();
    setAuthToken(null);
    setBoot(null);
    setDevice(null);
    setFullscreenScreen(false);
    if (reason) setPairingError(reason);
  }, []);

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
        setPairingError(data.error || 'Pairing failed. Generate a new QR code on your PC.');
        return;
      }
      const tokenStr = String(data.token);
      writeTabSession(tokenStr, data.device);
      setAuthToken(tokenStr);
      setDevice(data.device);
      setPairingCodeInput('');
    } catch {
      setPairingError(
        'Unable to reach your PC. Make sure both devices are on the same Wi-Fi or Tailscale.',
      );
    } finally {
      setPairingBusy(false);
    }
  }, []);

  // Auto-exchange one-time QR pairing token from URL on mount and immediately strip from history
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const pairParam = params.get('pair');
    if (pairParam) {
      const cleanPath = window.location.pathname.startsWith('/remote') ? '/remote' : '/?remote=1';
      window.history.replaceState({}, '', cleanPath);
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
  }, [exchangeCode]);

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
        clearAuthSession('Session disconnected or revoked by host PC.');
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
        if (data.device) setDevice(data.device);
      }
    } catch {
      // 401 handled in remoteFetch
    }
  }, [remoteFetch]);

  // Binary JPEG + ETag 304 zero-byte screen fetch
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
          setScreenNotice('Live screen preview is available when running on your Windows PC.');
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

  // Track whether an AI task is currently active so adaptive polling speeds up automatically
  const runningSteps = (boot?.recentActions ?? []).filter((a) => a.status === 'running');
  const taskRunning =
    boot?.arbiter?.activeController === 'text_chat' ||
    boot?.arbiter?.activeController === 'live_voice' ||
    runningSteps.length > 0;
  useEffect(() => {
    activeTaskRef.current = taskRunning;
  }, [taskRunning]);

  // Scoped bootstrap + SSE stream with automatic state resync on reconnect & phone tab wake
  useEffect(() => {
    if (!authToken) return;
    let cancelled = false;
    let es: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connectSse = async (resyncAfterConnect: boolean) => {
      if (cancelled || !tokenRef.current) return;
      try {
        const ticketRes = await remoteFetch('/api/remote/sse-ticket', { method: 'POST' });
        const ticketData = await ticketRes.json();
        if (cancelled || !ticketData.ok || !ticketData.ticket) return;

        es = new EventSource(
          `/api/remote/events?ticket=${encodeURIComponent(String(ticketData.ticket))}`,
        );

        es.onopen = () => {
          if (cancelled) return;
          setConnectedSse(true);
          if (resyncAfterConnect) {
            void loadBootstrap();
          }
        };

        es.addEventListener('arbiter', (ev) => {
          const arbiter = JSON.parse((ev as MessageEvent).data) as ArbiterState;
          setBoot((prev) => (prev ? { ...prev, arbiter } : prev));
        });

        es.addEventListener('message', (ev) => {
          const msg = JSON.parse((ev as MessageEvent).data) as ChatStreamItem;
          setBoot((prev) => {
            if (!prev) return prev;
            if (prev.messages.some((m) => m.id === msg.id)) return prev;
            return { ...prev, messages: [...prev.messages.slice(-79), msg] };
          });
        });

        es.addEventListener('actions', (ev) => {
          const recentActions = JSON.parse((ev as MessageEvent).data) as LiveActionStep[];
          setBoot((prev) => (prev ? { ...prev, recentActions } : prev));
        });

        es.addEventListener('vision_stats', (ev) => {
          const visionStats = JSON.parse((ev as MessageEvent).data) as VisionSavingsStats;
          setBoot((prev) => (prev ? { ...prev, visionStats } : prev));
        });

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
            void connectSse(true);
          }, 2500);
        };
      } catch {
        if (!cancelled) {
          setConnectedSse(false);
        }
      }
    };

    const onVisibilityChange = () => {
      if (!document.hidden && !cancelled && tokenRef.current) {
        void loadBootstrap();
        void fetchScreenFrame(false);
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    void loadBootstrap();
    void connectSse(false);

    return () => {
      cancelled = true;
      setConnectedSse(false);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      es?.close();
      if (reconnectTimer) clearTimeout(reconnectTimer);
    };
  }, [authToken, remoteFetch, loadBootstrap, fetchScreenFrame, clearAuthSession]);

  // Adaptive live screen polling (pauses completely when phone tab is hidden)
  useEffect(() => {
    if (!authToken || !screenStreaming || boot?.noVision) return;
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
  }, [authToken, screenStreaming, boot?.noVision, fetchScreenFrame]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [boot?.messages.length]);

  const sendTouchAction = useCallback(
    async (payload: Record<string, unknown>, label: string) => {
      setTouchBusy(true);
      setActionError(null);
      recentInteractionUntilRef.current = Date.now() + 3500;
      unchangedStreakRef.current = 0;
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
        setTimeout(() => void fetchScreenFrame(true), 280);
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
    clearAuthSession();
  };

  // Unpaired state: clean mobile pairing screen with 16px non-zooming inputs
  if (!authToken) {
    return (
      <div className="min-h-[100dvh] bg-zinc-50 dark:bg-[#09090B] text-zinc-900 dark:text-zinc-100 flex flex-col items-center justify-center p-5">
        <div className="w-full max-w-sm bg-white dark:bg-[#111114] border border-zinc-200 dark:border-white/[0.08] rounded-2xl p-6 shadow-xs space-y-5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 flex items-center justify-center shrink-0">
                <Smartphone className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h1 className="font-display text-base font-semibold tracking-tight truncate">
                  OmniDesk Phone Remote
                </h1>
                <p className="text-xs text-zinc-500 truncate">
                  Pair over local Wi-Fi or Tailscale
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
                6-Digit Pairing Code
              </label>
              <input
                id="remote-pair-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="123456"
                value={pairingCodeInput}
                onChange={(e) => setPairingCodeInput(e.target.value)}
                className="w-full min-h-[48px] px-3.5 py-2.5 text-center font-mono text-xl tracking-[0.3em] rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.04] focus:outline-none focus:border-zinc-900 dark:focus:border-white/40"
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
                className="w-full min-h-[44px] px-3.5 py-2 text-base rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.04] focus:outline-none focus:border-zinc-900 dark:focus:border-white/40"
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

          <p className="text-[11px] text-zinc-500 text-center leading-relaxed">
            Session clears automatically when you close this tab or tap Disconnect.
          </p>
        </div>
      </div>
    );
  }

  const arbiter = boot?.arbiter;
  const hardStopped = Boolean(arbiter?.hardStopped);
  const visibleMessages = (boot?.messages ?? []).filter((m) => m.text?.trim() || m.toolCall);

  const screenSection = (
    <RemoteScreenStage
      screenFrame={screenFrame}
      screenNotice={screenNotice}
      screenStreaming={screenStreaming}
      touchBusy={touchBusy}
      touchFeedback={touchFeedback}
      fullscreen={fullscreenScreen}
      onToggleFullscreen={setFullscreenScreen}
      onToggleStreaming={() => setScreenStreaming((v) => !v)}
      onRefreshFrame={() => void fetchScreenFrame(true)}
      onZoomChange={setScreenZoom}
      onSendTouchAction={sendTouchAction}
    />
  );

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

      {/* Live Step Progress Strip */}
      {(runningSteps.length > 0 || taskRunning) && (
        <div className="bg-white dark:bg-[#111114] border border-emerald-200/80 dark:border-emerald-500/25 rounded-xl px-3.5 py-2.5 flex items-center gap-2 text-xs">
          <MousePointerClick className="w-4 h-4 text-emerald-600 dark:text-emerald-400 animate-pulse shrink-0" />
          <span className="truncate font-medium">
            {runningSteps.length > 0
              ? runningSteps[runningSteps.length - 1].label
              : 'Working on your PC...'}
          </span>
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

      {/* Chat Stream */}
      <div className="space-y-2.5 pb-2">
        {visibleMessages.length === 0 ? (
          <div className="py-4 text-center space-y-2.5">
            <p className="text-xs text-zinc-500">
              Send a task to your PC or control it directly on the live screen.
            </p>
            <div className="flex flex-col gap-2">
              {QUICK_PROMPTS.map((q) => (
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
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void handleSendPrompt();
      }}
      className="shrink-0 bg-white dark:bg-[#111114] border-t border-zinc-200/80 dark:border-white/[0.08] px-3 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] flex items-center gap-2"
    >
      <input
        type="text"
        value={promptInput}
        onChange={(e) => setPromptInput(e.target.value)}
        placeholder="Tell your PC what to do..."
        aria-label="Send a task to your PC"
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
  );

  return (
    <div className="h-[100dvh] flex flex-col bg-zinc-50 dark:bg-[#09090B] text-zinc-900 dark:text-zinc-100 overflow-hidden">
      {/* Compact Sticky Mobile Header */}
      <header className="shrink-0 bg-white dark:bg-[#111114] border-b border-zinc-200/80 dark:border-white/[0.08] px-3.5 py-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
              hardStopped
                ? 'bg-red-500'
                : connectedSse
                  ? 'bg-emerald-500'
                  : 'bg-amber-500'
            }`}
            aria-hidden="true"
          />
          <div className="min-w-0">
            <div className="text-xs font-semibold truncate">OmniDesk Remote</div>
            <div className="text-[11px] text-zinc-500 font-mono truncate">
              {boot ? boot.activeModel || 'Connected' : 'Connecting...'} · {device?.label || 'Phone'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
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

      {/* Portrait Focus Mode Switcher (hidden on landscape/wide split view) */}
      <nav
        aria-label="Remote layout view"
        className="md:hidden shrink-0 bg-white dark:bg-[#111114] border-b border-zinc-200/70 dark:border-white/[0.06] px-3.5 py-1.5"
      >
        <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-zinc-100 dark:bg-white/[0.05]">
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
      </nav>

      {/* Portrait Layout (< md): Scrollable selected pane(s) + Sticky Composer */}
      <div className="flex-1 min-h-0 flex flex-col md:hidden">
        <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3">
          {portraitPane !== 'chat' && screenSection}
          {portraitPane !== 'screen' && approvalsAndChat}
        </div>
        {composerForm}
      </div>

      {/* Landscape / Tablet Layout (>= md): Side-by-Side Split Pane (Screen Left, Chat+Composer Right) */}
      <div className="hidden md:grid md:grid-cols-12 flex-1 min-h-0 overflow-hidden">
        <div className="col-span-7 overflow-y-auto p-3 border-r border-zinc-200/80 dark:border-white/[0.08]">
          {screenSection}
        </div>
        <div className="col-span-5 flex flex-col min-h-0">
          <div className="flex-1 overflow-y-auto p-3">{approvalsAndChat}</div>
          {composerForm}
        </div>
      </div>
    </div>
  );
}

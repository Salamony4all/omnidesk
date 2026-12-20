import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  CornerDownLeft,
  Keyboard,
  LogOut,
  Monitor,
  MousePointerClick,
  OctagonX,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  Smartphone,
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

interface ScreenFrameState {
  dataUrl: string;
  width: number;
  height: number;
  activeWindow: string;
  timestamp: string;
  hash: string;
}

type TapMode = 'click' | 'double_click' | 'right_click';

const QUICK_PROMPTS = [
  "What's on my screen right now?",
  'Check active windows and summarize progress',
  'Pause and wait for my next instruction',
];

export function PhoneRemoteView() {
  // Bearer session token stays strictly in React memory (never localStorage or sessionStorage)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [device, setDevice] = useState<PairedRemoteDevice | null>(null);
  const [pairingCodeInput, setPairingCodeInput] = useState('');
  const [deviceLabelInput, setDeviceLabelInput] = useState('');
  const [pairingBusy, setPairingBusy] = useState(false);
  const [pairingError, setPairingError] = useState<string | null>(null);
  const [remoteEnabledOnHost, setRemoteEnabledOnHost] = useState<boolean | null>(null);

  const [boot, setBoot] = useState<RemoteBootstrapPayload | null>(null);
  const [connectedSse, setConnectedSse] = useState(false);
  const [screenExpanded, setScreenExpanded] = useState(true);
  const [screenStreaming, setScreenStreaming] = useState(true);
  const [screenFrame, setScreenFrame] = useState<ScreenFrameState | null>(null);
  const [screenNotice, setScreenNotice] = useState<string | null>(null);
  const [tapMode, setTapMode] = useState<TapMode>('click');
  const [tapRipple, setTapRipple] = useState<{ xPct: number; yPct: number; id: number } | null>(
    null,
  );
  const [showKeyboardBar, setShowKeyboardBar] = useState(false);
  const [remoteTypeText, setRemoteTypeText] = useState('');
  const [touchBusy, setTouchBusy] = useState(false);
  const [touchFeedback, setTouchFeedback] = useState<string | null>(null);

  const [promptInput, setPromptInput] = useState('');
  const [sendingPrompt, setSendingPrompt] = useState(false);
  const [pauseReplyInput, setPauseReplyInput] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);

  const tokenRef = useRef<string | null>(null);
  const lastScreenEtagRef = useRef<string | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const screenImgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    tokenRef.current = authToken;
  }, [authToken]);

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
      setAuthToken(String(data.token));
      setDevice(data.device);
      setPairingCodeInput('');
    } catch {
      setPairingError('Unable to reach your PC. Make sure both devices are on the same Wi-Fi or Tailscale.');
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

    fetch('/api/remote/status')
      .then((r) => r.json())
      .then((data) => {
        setRemoteEnabledOnHost(Boolean(data.enabled));
      })
      .catch(() => {
        setRemoteEnabledOnHost(false);
      });
  }, [exchangeCode]);

  const remoteFetch = useCallback(async (url: string, init?: RequestInit) => {
    const token = tokenRef.current;
    if (!token) throw new Error('Not paired.');
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${token}`);
    if (init?.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    const res = await fetch(url, { ...init, headers });
    if (res.status === 401) {
      setAuthToken(null);
      setBoot(null);
      setDevice(null);
      setPairingError('Session disconnected or revoked by host PC.');
      throw new Error('Unauthorized');
    }
    return res;
  }, []);

  // Load scoped bootstrap & open ticket-authenticated SSE stream once paired
  useEffect(() => {
    if (!authToken) return;
    let cancelled = false;
    let es: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const loadBootstrap = async () => {
      try {
        const res = await remoteFetch('/api/remote/bootstrap');
        const data = (await res.json()) as RemoteBootstrapPayload;
        if (!cancelled && data.ok) {
          setBoot(data);
        }
      } catch {
        // 401 handled in remoteFetch
      }
    };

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
          setAuthToken(null);
          setBoot(null);
          setDevice(null);
          setPairingError('Disconnected by host PC.');
        });

        es.onerror = () => {
          if (cancelled) return;
          setConnectedSse(false);
          es?.close();
          es = null;
          reconnectTimer = setTimeout(() => {
            void connectSse();
          }, 3000);
        };
      } catch {
        if (!cancelled) {
          setConnectedSse(false);
        }
      }
    };

    void loadBootstrap();
    void connectSse();

    return () => {
      cancelled = true;
      setConnectedSse(false);
      es?.close();
      if (reconnectTimer) clearTimeout(reconnectTimer);
    };
  }, [authToken, remoteFetch]);

  // ETag-optimized live PC screen polling (zero payload bytes when unchanged!)
  const fetchScreenFrame = useCallback(
    async (force = false) => {
      if (!tokenRef.current) return;
      try {
        const headers: Record<string, string> = {};
        if (!force && lastScreenEtagRef.current) {
          headers['If-None-Match'] = lastScreenEtagRef.current;
        }
        const res = await remoteFetch('/api/remote/screen?w=960&q=58', { headers });
        if (res.status === 304) {
          setScreenNotice(null);
          return;
        }
        if (res.status === 204) {
          setScreenNotice('Live screen preview is available when running on your Windows PC.');
          return;
        }
        if (res.status === 403) {
          setScreenNotice('Screen preview is paused because No Vision mode is enabled on your PC.');
          return;
        }
        if (!res.ok) return;
        const etag = res.headers.get('etag');
        if (etag) lastScreenEtagRef.current = etag;
        const data = await res.json();
        if (data.ok && data.dataUrl) {
          setScreenFrame({
            dataUrl: data.dataUrl,
            width: data.width,
            height: data.height,
            activeWindow: data.activeWindow,
            timestamp: data.timestamp,
            hash: data.hash,
          });
          setScreenNotice(null);
        }
      } catch {
        // Handled by remoteFetch
      }
    },
    [remoteFetch],
  );

  useEffect(() => {
    if (!authToken || !screenExpanded || !screenStreaming || boot?.noVision) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const tick = async () => {
      if (!active) return;
      await fetchScreenFrame(false);
      if (active) {
        timer = setTimeout(tick, 1400);
      }
    };
    void tick();

    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [authToken, screenExpanded, screenStreaming, boot?.noVision, fetchScreenFrame]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [boot?.messages.length]);

  const sendTouchAction = async (payload: Record<string, unknown>, label: string) => {
    setTouchBusy(true);
    setActionError(null);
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
      setTimeout(() => void fetchScreenFrame(true), 350);
    } catch (err) {
      if (err instanceof Error && err.message !== 'Unauthorized') {
        setActionError(err.message);
      }
    } finally {
      setTouchBusy(false);
    }
  };

  const handleScreenTap = (e: React.MouseEvent<HTMLImageElement>) => {
    const img = screenImgRef.current;
    if (!img || touchBusy) return;
    const rect = img.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const relX = Math.min(Math.max((e.clientX - rect.left) / rect.width, 0), 1);
    const relY = Math.min(Math.max((e.clientY - rect.top) / rect.height, 0), 1);
    const normX = Math.round(relX * 1000);
    const normY = Math.round(relY * 1000);
    const rippleId = Date.now();
    setTapRipple({ xPct: relX * 100, yPct: relY * 100, id: rippleId });
    setTimeout(() => setTapRipple((prev) => (prev?.id === rippleId ? null : prev)), 650);

    const actionLabel =
      tapMode === 'double_click'
        ? `Double-clicked (${normX}, ${normY})`
        : tapMode === 'right_click'
          ? `Right-clicked (${normX}, ${normY})`
          : `Clicked (${normX}, ${normY})`;
    void sendTouchAction({ action: tapMode, x: normX, y: normY }, actionLabel);
  };

  const handleSendTypeText = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = remoteTypeText.trim();
    if (!text) return;
    await sendTouchAction({ action: 'type', text }, `Typed "${text.slice(0, 18)}"`);
    setRemoteTypeText('');
  };

  const handleSendPrompt = async (customPrompt?: string) => {
    const text = (customPrompt ?? promptInput).trim();
    if (!text || sendingPrompt) return;
    setSendingPrompt(true);
    setActionError(null);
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
    setAuthToken(null);
    setBoot(null);
    setDevice(null);
  };

  // Unpaired state: clean mobile pairing screen
  if (!authToken) {
    return (
      <div className="min-h-screen bg-zinc-50 dark:bg-[#09090B] text-zinc-900 dark:text-zinc-100 flex flex-col items-center justify-center p-5">
        <div className="w-full max-w-sm bg-white dark:bg-[#111114] border border-zinc-200 dark:border-white/[0.08] rounded-2xl p-6 shadow-xs space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="font-display text-base font-semibold tracking-tight">
                OmniDesk Phone Remote
              </h1>
              <p className="text-xs text-zinc-500">
                Pair over local Wi-Fi or Tailscale
              </p>
            </div>
          </div>

          {remoteEnabledOnHost === false && (
            <div className="rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200/80 dark:border-amber-500/25 p-3 text-xs text-amber-800 dark:text-amber-300">
              Phone Remote is turned off on your PC. Open OmniDesk →{' '}
              <span className="font-medium">Connect → Phone Remote</span> to enable it and scan the QR code.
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
                className="w-full px-3.5 py-2.5 text-center font-mono text-xl tracking-[0.3em] rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.04] focus:outline-none focus:border-zinc-900 dark:focus:border-white/40"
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
                className="w-full px-3.5 py-2 text-sm rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.04] focus:outline-none focus:border-zinc-900 dark:focus:border-white/40"
              />
            </div>

            <button
              type="submit"
              disabled={pairingBusy || !pairingCodeInput.trim()}
              className="w-full py-2.5 px-4 rounded-xl text-sm font-medium bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white disabled:opacity-40 transition-colors"
            >
              {pairingBusy ? 'Connecting...' : 'Connect to PC'}
            </button>
          </form>

          <p className="text-[11px] text-zinc-500 text-center leading-relaxed">
            Session stays in memory only. Scan a fresh QR code anytime to reconnect.
          </p>
        </div>
      </div>
    );
  }

  const arbiter = boot?.arbiter;
  const hardStopped = Boolean(arbiter?.hardStopped);
  const runningSteps = (boot?.recentActions ?? []).filter((a) => a.status === 'running');
  const visibleMessages = (boot?.messages ?? []).filter((m) => m.text?.trim() || m.toolCall);

  return (
    <div className="h-[100dvh] flex flex-col bg-zinc-50 dark:bg-[#09090B] text-zinc-900 dark:text-zinc-100 overflow-hidden">
      {/* Compact Sticky Mobile Header */}
      <header className="shrink-0 bg-white dark:bg-[#111114] border-b border-zinc-200/80 dark:border-white/[0.08] px-3.5 py-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              hardStopped
                ? 'bg-red-500'
                : connectedSse
                  ? 'bg-emerald-500'
                  : 'bg-amber-500'
            }`}
            aria-hidden="true"
          />
          <div className="min-w-0">
            <div className="text-xs font-semibold truncate">
              OmniDesk Remote
            </div>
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
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 text-white hover:bg-emerald-700 transition-colors"
            >
              <Play className="w-3.5 h-3.5" />
              Resume
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleAbort()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-red-50 text-red-700 border border-red-200 dark:bg-red-500/15 dark:text-red-300 dark:border-red-500/30 hover:bg-red-100 dark:hover:bg-red-500/25 transition-colors"
            >
              <OctagonX className="w-3.5 h-3.5" />
              Stop
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleDisconnect()}
            aria-label="Disconnect phone remote"
            title="Disconnect"
            className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:hover:text-white dark:hover:bg-white/[0.06] transition-colors"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Scrollable Feed */}
      <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3">
        {/* Live PC Screen Preview + Direct Touch Control */}
        <section className="bg-white dark:bg-[#111114] border border-zinc-200/80 dark:border-white/[0.08] rounded-xl overflow-hidden">
          <button
            type="button"
            onClick={() => setScreenExpanded((v) => !v)}
            className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-zinc-50 dark:hover:bg-white/[0.02] transition-colors"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Monitor className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
              <span className="text-xs font-medium truncate">
                {screenFrame?.activeWindow ? screenFrame.activeWindow : 'PC Live Screen'}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0 text-[11px] text-zinc-500">
              {touchFeedback && (
                <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                  {touchFeedback}
                </span>
              )}
              {screenExpanded ? (
                <ChevronUp className="w-4 h-4" />
              ) : (
                <ChevronDown className="w-4 h-4" />
              )}
            </div>
          </button>

          {screenExpanded && (
            <div className="border-t border-zinc-200/70 dark:border-white/[0.06] p-2.5 space-y-2.5">
              {screenFrame ? (
                <div className="relative rounded-lg overflow-hidden bg-zinc-950 border border-zinc-200/60 dark:border-white/[0.08] select-none">
                  <img
                    ref={screenImgRef}
                    src={screenFrame.dataUrl}
                    alt="Live PC screen — tap to click"
                    onClick={handleScreenTap}
                    className="w-full h-auto block cursor-crosshair"
                  />
                  {tapRipple && (
                    <span
                      style={{ left: `${tapRipple.xPct}%`, top: `${tapRipple.yPct}%` }}
                      className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 w-7 h-7 rounded-full border-2 border-emerald-400 bg-emerald-400/20 animate-ping"
                    />
                  )}
                </div>
              ) : (
                <div className="rounded-lg bg-zinc-50 dark:bg-white/[0.03] border border-dashed border-zinc-200 dark:border-white/[0.08] px-3 py-5 text-center text-xs text-zinc-500">
                  {screenNotice || 'Waiting for PC screen frame...'}
                </div>
              )}

              {/* Direct Touch & Scroll Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="inline-flex items-center rounded-lg bg-zinc-100 dark:bg-white/[0.05] p-0.5 text-[11px]">
                  {(
                    [
                      ['click', 'Tap'],
                      ['double_click', '2×'],
                      ['right_click', 'Right'],
                    ] as const
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setTapMode(mode)}
                      className={`px-2 py-1 rounded-md font-medium transition-colors ${
                        tapMode === mode
                          ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-100 dark:text-zinc-950'
                          : 'text-zinc-600 dark:text-zinc-400'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={touchBusy}
                    onClick={() => void sendTouchAction({ action: 'scroll', delta: 4 }, 'Scrolled up')}
                    aria-label="Scroll up"
                    className="p-1.5 rounded-lg border border-zinc-200 dark:border-white/[0.08] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06]"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={touchBusy}
                    onClick={() => void sendTouchAction({ action: 'scroll', delta: -4 }, 'Scrolled down')}
                    aria-label="Scroll down"
                    className="p-1.5 rounded-lg border border-zinc-200 dark:border-white/[0.08] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06]"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowKeyboardBar((v) => !v)}
                    aria-label="Type text on PC"
                    className={`p-1.5 rounded-lg border transition-colors ${
                      showKeyboardBar
                        ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                        : 'border-zinc-200 dark:border-white/[0.08] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    <Keyboard className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setScreenStreaming((v) => !v)}
                    aria-label={screenStreaming ? 'Pause live feed' : 'Resume live feed'}
                    className="p-1.5 rounded-lg border border-zinc-200 dark:border-white/[0.08] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06]"
                  >
                    {screenStreaming ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => void fetchScreenFrame(true)}
                    aria-label="Refresh screen"
                    className="p-1.5 rounded-lg border border-zinc-200 dark:border-white/[0.08] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06]"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {showKeyboardBar && (
                <form onSubmit={handleSendTypeText} className="flex items-center gap-1.5 pt-0.5">
                  <input
                    type="text"
                    value={remoteTypeText}
                    onChange={(e) => setRemoteTypeText(e.target.value)}
                    placeholder="Type directly on PC..."
                    className="flex-1 min-w-0 px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.04] focus:outline-none focus:border-zinc-400"
                  />
                  <button
                    type="submit"
                    disabled={touchBusy || !remoteTypeText.trim()}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 disabled:opacity-40"
                  >
                    Type
                  </button>
                  <button
                    type="button"
                    disabled={touchBusy}
                    onClick={() => void sendTouchAction({ action: 'hotkey', keys: 'Enter' }, 'Pressed Enter')}
                    title="Press Enter"
                    className="p-1.5 rounded-lg border border-zinc-200 dark:border-white/[0.08] text-zinc-700 dark:text-zinc-200"
                  >
                    <CornerDownLeft className="w-3.5 h-3.5" />
                  </button>
                </form>
              )}
            </div>
          )}
        </section>

        {/* Pending Risky Confirmation Card */}
        {arbiter?.pendingConfirmation && (
          <div className="bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded-xl p-3.5 space-y-2.5">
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
                className="flex-1 inline-flex items-center justify-center gap-1 py-2 rounded-lg text-xs font-medium bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950"
              >
                <Check className="w-3.5 h-3.5" />
                Approve
              </button>
              <button
                type="button"
                onClick={() => void handleResolveConfirmation(arbiter.pendingConfirmation!.id, false)}
                className="flex-1 inline-flex items-center justify-center gap-1 py-2 rounded-lg text-xs font-medium border border-zinc-300 dark:border-white/[0.15] bg-white dark:bg-transparent text-zinc-700 dark:text-zinc-200"
              >
                <X className="w-3.5 h-3.5" />
                Reject
              </button>
            </div>
          </div>
        )}

        {/* Pause For User Handoff Card */}
        {arbiter?.pauseForUser && (
          <div className="bg-white dark:bg-[#111114] border border-zinc-300 dark:border-white/[0.14] rounded-xl p-3.5 space-y-2.5">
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
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950"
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
                className="flex-1 min-w-0 px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.04]"
              />
              <button
                type="button"
                onClick={() =>
                  void handleResolvePause(arbiter.pauseForUser!.id, {
                    reply: pauseReplyInput.trim() || 'Continue',
                  })
                }
                className="px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950"
              >
                Continue
              </button>
            </div>
          </div>
        )}

        {/* Live Step Progress Strip */}
        {runningSteps.length > 0 && (
          <div className="bg-white dark:bg-[#111114] border border-zinc-200/80 dark:border-white/[0.08] rounded-xl px-3 py-2 flex items-center gap-2 text-xs">
            <MousePointerClick className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 animate-pulse shrink-0" />
            <span className="truncate font-medium">
              {runningSteps[runningSteps.length - 1].label}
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
              className="shrink-0 p-0.5"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Chat Stream */}
        <div className="space-y-2.5 pb-2">
          {visibleMessages.length === 0 ? (
            <div className="py-6 text-center space-y-3">
              <p className="text-xs text-zinc-500">
                Send a task to your PC or tap the screen preview above.
              </p>
              <div className="flex flex-col gap-1.5">
                {QUICK_PROMPTS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => void handleSendPrompt(q)}
                    className="text-left px-3 py-2 rounded-xl text-xs bg-white dark:bg-[#111114] border border-zinc-200/80 dark:border-white/[0.08] text-zinc-700 dark:text-zinc-300 hover:border-zinc-400 dark:hover:border-white/20 transition-colors"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            visibleMessages.slice(-24).map((msg) => {
              if (msg.toolCall) {
                const isError = msg.toolCall.status === 'error' || msg.toolCall.status === 'blocked';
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
                        className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-red-700 dark:text-red-300 underline underline-offset-2"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Retry differently
                      </button>
                    )}
                  </div>
                );
              }

              const isUser = msg.role === 'user';
              return (
                <div
                  key={msg.id}
                  className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[88%] rounded-2xl px-3.5 py-2 text-xs leading-relaxed whitespace-pre-wrap break-words ${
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

      {/* Sticky Mobile Task Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSendPrompt();
        }}
        className="shrink-0 bg-white dark:bg-[#111114] border-t border-zinc-200/80 dark:border-white/[0.08] px-3 py-2.5 flex items-center gap-2"
      >
        <input
          type="text"
          value={promptInput}
          onChange={(e) => setPromptInput(e.target.value)}
          placeholder="Tell your PC what to do..."
          disabled={sendingPrompt || hardStopped}
          className="flex-1 min-w-0 px-3.5 py-2 text-sm rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.04] focus:outline-none focus:border-zinc-900 dark:focus:border-white/30 disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={sendingPrompt || hardStopped || !promptInput.trim()}
          aria-label="Send task"
          className="p-2.5 rounded-xl bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white disabled:opacity-40 transition-colors shrink-0"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </div>
  );
}

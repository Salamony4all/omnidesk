import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import type {
  AiCursorEvent,
  AndroidAdbStatus,
  ArbiterState,
  AuditLogEntry,
  BackgroundServerInfo,
  ChatImageAttachment,
  ChatSessionSummary,
  ChatStreamItem,
  CompiledUiSnapshot,
  ConsoleBootstrapState,
  ControlTarget,
  ControlTargetState,
  DesktopSnapshot,
  HostOperatingMode,
  LiveActionStep,
  LiveVoiceQuotaSnapshot,
  LocalAsrModelId,
  LocalAsrState,
  ProvidersPublicState,
  SafetyPolicy,
  UpdateState,
  VerificationOutcome,
  VisionSavingsStats,
  WorkerSettings,
} from '../shared/types.ts';
import { upsertLiveAction } from '../shared/action-stream.ts';
import { DoubleEscapeDetector } from '../shared/safety-guards.ts';
import { resolveKeepMountedPanel } from '../shared/startup-state.ts';
import { shouldUseSilentLiveForTypedChat } from '../shared/live-quota.ts';
import {
  createOptimisticUserMessage,
  mergeIncomingMessage,
  removeOptimisticMessage,
  resolveRestoredDraft,
} from '../shared/seamless-prompt.ts';
import { reconcileSyncedTheme } from '../shared/remote-sync.ts';
import { TopBar, type ConsoleTab, type ThemeMode } from './components/TopBar.tsx';
import { ConsoleView } from './components/ConsoleView.tsx';
import { ControlStrip, type LiveControls } from './components/ControlStrip.tsx';
import { UpdateBanner } from './components/UpdateBanner.tsx';
import { StartupSplash } from './components/StartupSplash.tsx';
import type { SettingsSection } from './components/SettingsView.tsx';

const loadMinimizedCapsule = () =>
  import('./components/MinimizedCapsule.tsx').then((m) => ({ default: m.MinimizedCapsule }));
const loadInspectorDrawer = () =>
  import('./components/InspectorDrawer.tsx').then((m) => ({ default: m.InspectorDrawer }));
const loadSessionsDrawer = () =>
  import('./components/SessionsDrawer.tsx').then((m) => ({ default: m.SessionsDrawer }));
const loadSettingsView = () =>
  import('./components/SettingsView.tsx').then((m) => ({ default: m.SettingsView }));
const loadConnectModelsView = () =>
  import('./components/ConnectModelsView.tsx').then((m) => ({ default: m.ConnectModelsView }));

let settingsPrefetched = false;
function prefetchSettingsChunks(): void {
  if (settingsPrefetched) return;
  settingsPrefetched = true;
  void loadSettingsView();
  void loadConnectModelsView();
}

const MinimizedCapsule = lazy(loadMinimizedCapsule);
const InspectorDrawer = lazy(loadInspectorDrawer);
const SessionsDrawer = lazy(loadSessionsDrawer);
const SettingsView = lazy(loadSettingsView);
import { ProviderStoreProvider } from './context/ProviderContext.tsx';
import { useVoice } from './hooks/useVoice.ts';
import {
  useHostWebRtcBroadcaster,
  type HostRtcSignalEvent,
} from './hooks/useHostWebRtcBroadcaster.ts';

const THEME_STORAGE_KEY = 'omnidesk_theme';

export default function DesktopConsoleApp() {
  const [bootstrap, setBootstrap] = useState<ConsoleBootstrapState | null>(null);
  const [liveSetup, setLiveSetup] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ConsoleTab>(() => {
    if (typeof window !== 'undefined') {
      const tab = new URLSearchParams(window.location.search).get('tab');
      if (tab === 'settings' || tab === 'connect' || tab === 'console') return tab;
    }
    return 'console';
  });
  const [theme, setTheme] = useState<ThemeMode>(() => {
    if (typeof window !== 'undefined') {
      const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === 'dark') return 'dark';
    }
    return 'light';
  });
  const [capsuleMode, setCapsuleMode] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return new URLSearchParams(window.location.search).get('capsule') === '1';
    }
    return false;
  });
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const [compactingSession, setCompactingSession] = useState(false);
  const [sending, setSending] = useState(false);
  const [composerValue, setComposerValue] = useState('');
  const [dismissedUpdateKey, setDismissedUpdateKey] = useState<string | null>(null);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('general');
  const [settingsMounted, setSettingsMounted] = useState<boolean>(
    () => activeTab === 'settings' || activeTab === 'connect',
  );
  const chatAbortRef = useRef<AbortController | null>(null);
  const activeModelKeyRef = useRef<string>('');
  const lastRemoteUiThemeRef = useRef<ThemeMode | null>(null);
  const sendMessageRef = useRef<(prompt: string) => void>(() => {});

  useEffect(() => {
    const isDark = theme === 'dark';
    document.documentElement.classList.toggle('dark', isDark);
    document.documentElement.style.colorScheme = isDark ? 'dark' : 'light';
    document.documentElement.style.backgroundColor = isDark ? '#09090B' : '#FFFFFF';
    document.documentElement.style.color = isDark ? '#F4F4F5' : '#18181B';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', isDark ? '#09090B' : '#FFFFFF');
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }, [theme]);

  useEffect(() => {
    if ((activeTab === 'settings' || activeTab === 'connect') && !settingsMounted) {
      setSettingsMounted(true);
    }
  }, [activeTab, settingsMounted]);

  // Warm the Settings chunk during idle right after initial hydration so first switch is instant.
  useEffect(() => {
    if (!bootstrap) return;
    const win = window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === 'function') {
      const id = win.requestIdleCallback(() => prefetchSettingsChunks(), { timeout: 600 });
      return () => win.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(() => prefetchSettingsChunks(), 250);
    return () => window.clearTimeout(timer);
  }, [bootstrap]);

  useEffect(() => {
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === THEME_STORAGE_KEY && (ev.newValue === 'dark' || ev.newValue === 'light')) {
        setTheme(ev.newValue);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next: ThemeMode = prev === 'light' ? 'dark' : 'light';
      lastRemoteUiThemeRef.current = next;
      void fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uiTheme: next }),
      }).catch(() => {});
      return next;
    });
  }, []);

  const appendLocalNotice = useCallback((text: string) => {
    setBootstrap((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        messages: [
          ...prev.messages,
          {
            id: `local_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            timestamp: new Date().toISOString(),
            role: 'system',
            text,
          },
        ],
      };
    });
  }, []);

  const visionDisabled = Boolean(
    bootstrap?.settings.noVision || bootstrap?.settings.keyStatus.visionForcedDisabledByEnv,
  );

  const localAsrEnabled = Boolean(bootstrap?.settings.voice.localAsrEnabled);
  const selectedLocalAsrModelId =
    bootstrap?.settings.voice.localAsrModelId ??
    bootstrap?.localAsr?.selectedModelId ??
    'whisper-tiny-en';
  const selectedLocalAsrModel = bootstrap?.localAsr?.models.find(
    (m) => m.id === selectedLocalAsrModelId,
  );

  const voice = useVoice({
    idleTimeoutSec: bootstrap?.settings.voice.idleTimeoutSec ?? 60,
    liveScreenDefault: Boolean(bootstrap?.settings.voice.liveScreenEnabled),
    liveScreenResolution: bootstrap?.settings.voice.liveScreenResolution ?? 'low',
    liveOutputMutedDefault: bootstrap?.settings.voice.liveOutputMuted ?? false,
    noVision: visionDisabled,
    localAsrEnabled,
    localAsrModelId: selectedLocalAsrModelId,
    localAsrModelInstalled: selectedLocalAsrModel?.status === 'installed',
    localAsrNativeAvailable: Boolean(bootstrap?.localAsr?.nativeEngineAvailable),
    localAsrAutoExecute: bootstrap?.settings.voice.localAsrAutoExecute !== false,
    onDictationText: (text) => setComposerValue(text),
    onVoiceCommand: (text) => {
      setComposerValue('');
      sendMessageRef.current(text);
    },
    onStatusMessage: appendLocalNotice,
    onOutputMutedChange: (muted) => {
      const currentVoice = bootstrap?.settings.voice;
      if (!currentVoice) return;
      void fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ voice: { ...currentVoice, liveOutputMuted: muted } }),
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data?.settings) {
            setBootstrap((prev) => (prev ? { ...prev, settings: data.settings } : prev));
          }
        })
        .catch(() => {});
    },
    onControlTargetChange: (controlTarget) => {
      setBootstrap((prev) => (prev ? { ...prev, controlTarget } : prev));
    },
  });

  const { handleRtcSignal } = useHostWebRtcBroadcaster({
    enabled: !capsuleMode,
    noVision: visionDisabled,
  });
  const handleRtcSignalRef = useRef(handleRtcSignal);
  handleRtcSignalRef.current = handleRtcSignal;

  const handleAbortAll = useCallback(async () => {
    voice.stopLiveVoice(true);
    chatAbortRef.current?.abort();
    chatAbortRef.current = null;
    setSending(false);
    try {
      await fetch('/api/arbiter/abort', { method: 'POST' });
    } catch {
      appendLocalNotice('Failed to contact server for abort.');
    }
  }, [voice, appendLocalNotice]);

  // Immediately clear any in-flight chat request if the user swaps model, provider, or tier
  const currentModelKey = bootstrap
    ? `${bootstrap.providers.activeProvider}:${bootstrap.providers.activeModel}:${bootstrap.providers.activeTier}`
    : '';
  useEffect(() => {
    if (!currentModelKey) return;
    if (activeModelKeyRef.current && activeModelKeyRef.current !== currentModelKey) {
      if (chatAbortRef.current) {
        chatAbortRef.current.abort();
        chatAbortRef.current = null;
        setSending(false);
      }
    }
    activeModelKeyRef.current = currentModelKey;
  }, [currentModelKey]);

  const handleMinimizeToCapsule = useCallback(() => {
    if (bootstrap?.environment === 'packaged-exe') {
      fetch('/api/window/minimize-to-capsule', { method: 'POST' }).catch(() => {});
      return;
    }
    setCapsuleMode((c) => !c);
  }, [bootstrap?.environment]);

  // Ctrl/Cmd+B sessions + Ctrl/Cmd+I inspector + Ctrl/Cmd+M capsule toggle
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setSessionsOpen((o) => !o);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        setInspectorOpen((o) => !o);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        handleMinimizeToCapsule();
        return;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleMinimizeToCapsule]);

  // Initial hydration + live SSE subscription
  useEffect(() => {
    let active = true;

    const win = window as unknown as {
      __OMNIDESK_BOOTSTRAP_PROMISE__?: Promise<ConsoleBootstrapState> | null;
    };
    const prefetched = win.__OMNIDESK_BOOTSTRAP_PROMISE__;
    win.__OMNIDESK_BOOTSTRAP_PROMISE__ = null;

    const bootstrapPromise =
      prefetched ??
      fetch('/api/bootstrap').then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<ConsoleBootstrapState>;
      });

    bootstrapPromise
      .then((data: ConsoleBootstrapState) => {
        if (!active) return;
        const bootTheme = reconcileSyncedTheme({
          incoming: data.settings?.uiTheme,
          lastSynced: lastRemoteUiThemeRef.current,
          forceOnBootstrap: true,
        });
        lastRemoteUiThemeRef.current = bootTheme.nextLastSynced;
        if (bootTheme.shouldApply && bootTheme.nextTheme) {
          setTheme(bootTheme.nextTheme);
        }
        setBootstrap(data);
      })
      .catch((err) => {
        if (active) setLoadError(err instanceof Error ? err.message : String(err));
      });

    const sse = new EventSource('/api/events');

    sse.addEventListener('arbiter', (ev) => {
      const arbiter = JSON.parse((ev as MessageEvent).data) as ArbiterState;
      setBootstrap((prev) => (prev ? { ...prev, arbiter } : prev));
    });

    sse.addEventListener('message', (ev) => {
      const msg = JSON.parse((ev as MessageEvent).data) as ChatStreamItem;
      setBootstrap((prev) => {
        if (!prev) return prev;
        const nextMessages = mergeIncomingMessage(prev.messages, msg);
        if (nextMessages === prev.messages) return prev;
        return { ...prev, messages: nextMessages };
      });
    });

    sse.addEventListener('snapshot', (ev) => {
      const lastSnapshot = JSON.parse((ev as MessageEvent).data) as DesktopSnapshot;
      setBootstrap((prev) => (prev ? { ...prev, lastSnapshot } : prev));
    });

    sse.addEventListener('compiledUi', (ev) => {
      const lastCompiledUi = JSON.parse((ev as MessageEvent).data) as CompiledUiSnapshot;
      setBootstrap((prev) => (prev ? { ...prev, lastCompiledUi } : prev));
    });

    sse.addEventListener('verification', (ev) => {
      const lastVerification = JSON.parse((ev as MessageEvent).data) as VerificationOutcome;
      setBootstrap((prev) => (prev ? { ...prev, lastVerification } : prev));
    });

    sse.addEventListener('servers', (ev) => {
      const servers = JSON.parse((ev as MessageEvent).data) as BackgroundServerInfo[];
      setBootstrap((prev) => (prev ? { ...prev, servers } : prev));
    });

    sse.addEventListener('audit', (ev) => {
      const auditLogs = JSON.parse((ev as MessageEvent).data) as AuditLogEntry[];
      setBootstrap((prev) => (prev ? { ...prev, auditLogs } : prev));
    });

    sse.addEventListener('task_lifecycle', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data) as {
          phase?: string;
          autoRestore?: boolean;
        };
        if (
          data?.autoRestore &&
          (data.phase === 'completed' || data.phase === 'failed')
        ) {
          window.setTimeout(() => {
            setCapsuleMode(false);
          }, 650);
        }
      } catch {
        // Ignore malformed event
      }
    });

    sse.addEventListener('settings', (ev) => {
      const settings = JSON.parse((ev as MessageEvent).data) as WorkerSettings;
      const syncedTheme = reconcileSyncedTheme({
        incoming: settings.uiTheme,
        lastSynced: lastRemoteUiThemeRef.current,
      });
      lastRemoteUiThemeRef.current = syncedTheme.nextLastSynced;
      if (syncedTheme.shouldApply && syncedTheme.nextTheme) {
        setTheme(syncedTheme.nextTheme);
      }
      setBootstrap((prev) => (prev ? { ...prev, settings } : prev));
    });

    sse.addEventListener('providers', (ev) => {
      const providers = JSON.parse((ev as MessageEvent).data) as ProvidersPublicState;
      setBootstrap((prev) => (prev ? { ...prev, providers } : prev));
    });

    sse.addEventListener('vision_stats', (ev) => {
      const visionStats = JSON.parse((ev as MessageEvent).data) as VisionSavingsStats;
      setBootstrap((prev) => (prev ? { ...prev, visionStats } : prev));
    });

    sse.addEventListener('update', (ev) => {
      const updateState = JSON.parse((ev as MessageEvent).data) as UpdateState;
      setBootstrap((prev) => (prev ? { ...prev, updateState } : prev));
    });

    sse.addEventListener('local_asr', (ev) => {
      const localAsr = JSON.parse((ev as MessageEvent).data) as LocalAsrState;
      setBootstrap((prev) => (prev ? { ...prev, localAsr } : prev));
    });

    sse.addEventListener('action_event', (ev) => {
      const step = JSON.parse((ev as MessageEvent).data) as LiveActionStep;
      setBootstrap((prev) =>
        prev
          ? { ...prev, recentActions: upsertLiveAction(prev.recentActions ?? [], step, 12) }
          : prev,
      );
    });

    sse.addEventListener('actions', (ev) => {
      const recentActions = JSON.parse((ev as MessageEvent).data) as LiveActionStep[];
      setBootstrap((prev) => (prev ? { ...prev, recentActions } : prev));
    });

    sse.addEventListener('ai_cursor', (ev) => {
      const lastAiCursor = JSON.parse((ev as MessageEvent).data) as AiCursorEvent;
      setBootstrap((prev) => (prev ? { ...prev, lastAiCursor } : prev));
    });

    sse.addEventListener('sessions', (ev) => {
      const payload = JSON.parse((ev as MessageEvent).data) as {
        activeSessionId: string;
        sessions: ChatSessionSummary[];
      };
      setBootstrap((prev) =>
        prev
          ? {
              ...prev,
              activeSessionId: payload.activeSessionId,
              sessions: payload.sessions,
            }
          : prev,
      );
    });

    sse.addEventListener('messages_replaced', (ev) => {
      const messages = JSON.parse((ev as MessageEvent).data) as ChatStreamItem[];
      if (chatAbortRef.current) {
        chatAbortRef.current.abort();
        chatAbortRef.current = null;
        setSending(false);
      }
      setBootstrap((prev) => (prev ? { ...prev, messages } : prev));
    });

    sse.addEventListener('chat_cleared', () => {
      if (chatAbortRef.current) {
        chatAbortRef.current.abort();
        chatAbortRef.current = null;
        setSending(false);
      }
      setBootstrap((prev) => (prev ? { ...prev, messages: [], recentActions: [] } : prev));
    });

    sse.addEventListener('live_quota', (ev) => {
      try {
        const liveQuota = JSON.parse((ev as MessageEvent).data) as LiveVoiceQuotaSnapshot;
        setBootstrap((prev) => (prev ? { ...prev, liveQuota } : prev));
      } catch {
        // Ignore malformed event
      }
    });

    sse.addEventListener('navigate', (ev) => {
      const payload = JSON.parse((ev as MessageEvent).data) as { tab?: ConsoleTab };
      if (
        payload?.tab === 'console' ||
        payload?.tab === 'connect' ||
        payload?.tab === 'settings'
      ) {
        setCapsuleMode(false);
        setActiveTab(payload.tab);
      }
    });

    sse.addEventListener('rtc_signal', (ev) => {
      try {
        const signal = JSON.parse((ev as MessageEvent).data) as HostRtcSignalEvent;
        void handleRtcSignalRef.current(signal);
      } catch {
        // Ignore malformed rtc_signal event
      }
    });

    sse.addEventListener('control_target', (ev) => {
      try {
        const controlTarget = JSON.parse((ev as MessageEvent).data) as ControlTargetState;
        setBootstrap((prev) => (prev ? { ...prev, controlTarget } : prev));
      } catch {
        // Ignore malformed event
      }
    });

    sse.addEventListener('android_bridge', (ev) => {
      try {
        const androidBridge = JSON.parse((ev as MessageEvent).data) as AndroidAdbStatus;
        setBootstrap((prev) => (prev ? { ...prev, androidBridge } : prev));
      } catch {
        // Ignore malformed event
      }
    });

    sse.addEventListener('phone_control', (ev) => {
      try {
        const phoneControl = JSON.parse((ev as MessageEvent).data);
        setBootstrap((prev) => (prev ? { ...prev, phoneControl } : prev));
      } catch {
        // Ignore malformed event
      }
    });

    return () => {
      active = false;
      sse.close();
    };
  }, []);

  const handleSendMessage = async (prompt: string, attachments?: ChatImageAttachment[]) => {
    const trimmed = prompt.trim();
    if (!trimmed && (!attachments || attachments.length === 0)) return;
    chatAbortRef.current?.abort();
    const controller = new AbortController();
    chatAbortRef.current = controller;
    setSending(true);
    if (activeTab !== 'console') {
      setActiveTab('console');
    }
    const optimistic = trimmed ? createOptimisticUserMessage(trimmed, attachments) : null;
    if (optimistic) {
      setBootstrap((prev) =>
        prev ? { ...prev, messages: [...prev.messages, optimistic] } : prev,
      );
    }
    try {
      const payload: { prompt: string; attachments?: ChatImageAttachment[] } = { prompt };
      if (attachments && attachments.length > 0) {
        payload.attachments = attachments;
      }
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        if (optimistic) {
          setBootstrap((prev) =>
            prev
              ? { ...prev, messages: removeOptimisticMessage(prev.messages, optimistic.id) }
              : prev,
          );
          setComposerValue((cur) => resolveRestoredDraft(cur, prompt));
        }
        appendLocalNotice(errData.error || `Request failed (${res.status}).`);
      } else {
        const data = await res.json().catch(() => ({}));
        if (data?.blocked && data?.reason) {
          appendLocalNotice(data.reason);
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      if (optimistic) {
        setBootstrap((prev) =>
          prev
            ? { ...prev, messages: removeOptimisticMessage(prev.messages, optimistic.id) }
            : prev,
        );
        setComposerValue((cur) => resolveRestoredDraft(cur, prompt));
      }
      appendLocalNotice(err instanceof Error ? err.message : 'Network error sending prompt.');
    } finally {
      if (chatAbortRef.current === controller) {
        chatAbortRef.current = null;
        setSending(false);
      }
    }
  };

  const handleRunInspectorTool = async (
    toolName: 'get_desktop_state' | 'compile_ui' | 'start_background_server',
    args: Record<string, unknown> = {},
  ) => {
    setInspectorOpen(true);
    setSending(true);
    try {
      const res = await fetch('/api/tools/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toolName, args }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        appendLocalNotice(errData.error || `Tool request failed (${res.status}).`);
      }
    } catch (err) {
      appendLocalNotice(err instanceof Error ? err.message : 'Network error running tool.');
    } finally {
      setSending(false);
    }
  };

  const handleSaveSettings = async (patch: Partial<WorkerSettings>) => {
    const res = await fetch('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      const data = await res.json();
      setBootstrap((prev) => (prev ? { ...prev, settings: data.settings } : prev));
    }
  };

  const handleChangeSafetyPolicy = async (safetyPolicy: SafetyPolicy) => {
    await handleSaveSettings({ safetyPolicy });
  };

  const handleSwapControlTarget = async (target: ControlTarget) => {
    try {
      const res = await fetch('/api/remote-admin/target', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.controlTarget) {
          setBootstrap((prev) => (prev ? { ...prev, controlTarget: data.controlTarget } : prev));
        }
      }
    } catch {
      appendLocalNotice('Unable to swap PC / Phone control target.');
    }
  };

  const handleTogglePauseHost = async () => {
    if (!bootstrap) return;
    await fetch('/api/arbiter/pause-host', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paused: !bootstrap.arbiter.hostPausedByUser }),
    });
  };

  const handleHardStop = useCallback(
    async (reason = 'Persisted Hard Stop triggered by user') => {
      voice.stopLiveVoice(true);
      await fetch('/api/arbiter/hard-stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason }),
      });
    },
    [voice],
  );

  // Double-Escape instant Hard Stop anywhere in the Console or Floating Capsule
  useEffect(() => {
    const detector = new DoubleEscapeDetector(450);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat) return;
      if (detector.recordKey(event.key)) {
        event.preventDefault();
        void handleHardStop('Double-Escape instant stop');
        appendLocalNotice('Double-Escape detected — Hard Stop engaged.');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleHardStop, appendLocalNotice]);

  const handleResumeHardStop = async () => {
    await fetch('/api/arbiter/resume', { method: 'POST' });
  };

  const handleRespondPauseUser = async (
    id: string,
    payload: { choice?: string; reply?: string },
  ) => {
    await fetch('/api/arbiter/pause-user/respond', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, ...payload }),
    });
  };

  const handleResolveConfirmation = async (id: string, approved: boolean) => {
    await fetch('/api/arbiter/confirm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, approved }),
    });
  };

  const handleStopServer = async (pid: number) => {
    await fetch('/api/servers/stop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pid }),
    });
  };

  const handleCheckUpdates = async () => {
    const res = await fetch('/api/updates/check', { method: 'POST' });
    if (res.ok) {
      const data = await res.json();
      setBootstrap((prev) => (prev ? { ...prev, updateState: data.updateState } : prev));
    }
  };

  const handleDownloadUpdate = async () => {
    const res = await fetch('/api/updates/download', { method: 'POST' });
    if (res.ok) {
      const data = await res.json();
      setBootstrap((prev) => (prev ? { ...prev, updateState: data.updateState } : prev));
    }
  };

  const handleInstallUpdate = async () => {
    const res = await fetch('/api/updates/install', { method: 'POST' });
    if (res.ok) {
      const data = await res.json();
      setBootstrap((prev) => (prev ? { ...prev, updateState: data.updateState } : prev));
    }
  };

  const handleCreateSession = async (title?: string) => {
    chatAbortRef.current?.abort();
    chatAbortRef.current = null;
    setSending(false);
    const res = await fetch('/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(title ? { title } : {}),
    });
    if (res.ok) {
      const data = await res.json();
      setActiveTab('console');
      setBootstrap((prev) =>
        prev
          ? {
              ...prev,
              activeSessionId: data.activeSessionId,
              sessions: data.sessions,
              messages: data.messages ?? [],
              recentActions: [],
            }
          : prev,
      );
    }
  };

  const handleSwitchSession = async (sessionId: string) => {
    chatAbortRef.current?.abort();
    chatAbortRef.current = null;
    setSending(false);
    const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/activate`, {
      method: 'POST',
    });
    if (res.ok) {
      const data = await res.json();
      setActiveTab('console');
      setBootstrap((prev) =>
        prev
          ? {
              ...prev,
              activeSessionId: data.activeSessionId,
              sessions: data.sessions,
              messages: data.messages ?? [],
              recentActions: [],
            }
          : prev,
      );
    }
  };

  const handleRenameSession = async (sessionId: string, title: string) => {
    const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title }),
    });
    if (res.ok) {
      const data = await res.json();
      setBootstrap((prev) =>
        prev
          ? { ...prev, activeSessionId: data.activeSessionId, sessions: data.sessions }
          : prev,
      );
    }
  };

  const handleCompactSession = async (sessionId?: string) => {
    const targetId = sessionId || bootstrap?.activeSessionId;
    if (!targetId) return;
    setCompactingSession(true);
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(targetId)}/compact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force: true }),
      });
      if (res.ok) {
        const data = await res.json();
        setBootstrap((prev) =>
          prev
            ? { ...prev, activeSessionId: data.activeSessionId, sessions: data.sessions }
            : prev,
        );
      }
    } finally {
      setCompactingSession(false);
    }
  };

  const handleDeleteSession = async (sessionId: string) => {
    const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      const data = await res.json();
      setBootstrap((prev) =>
        prev
          ? {
              ...prev,
              activeSessionId: data.activeSessionId,
              sessions: data.sessions,
              messages: data.messages ?? prev.messages,
            }
          : prev,
      );
    }
  };

  const handleClearChat = async () => {
    chatAbortRef.current?.abort();
    chatAbortRef.current = null;
    setSending(false);
    const res = await fetch('/api/chat/clear', { method: 'POST' });
    if (res.ok) {
      const data = await res.json();
      setBootstrap((prev) =>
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
  };

  const handleResetLiveQuota = async () => {
    const res = await fetch('/api/live-quota/reset', { method: 'POST' });
    if (res.ok) {
      const data = await res.json();
      if (data?.liveQuota) {
        setBootstrap((prev) => (prev ? { ...prev, liveQuota: data.liveQuota } : prev));
      }
    }
  };

  const handleDownloadLocalAsr = async (modelId: LocalAsrModelId) => {
    const res = await fetch('/api/voice/local-asr/download', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ modelId }),
    });
    const data = await res.json().catch(() => ({}));
    if (data?.localAsr) {
      setBootstrap((prev) => (prev ? { ...prev, localAsr: data.localAsr } : prev));
    } else if (data?.error) {
      appendLocalNotice(data.error);
    }
  };

  const handleCancelLocalAsr = async () => {
    const res = await fetch('/api/voice/local-asr/cancel', { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    if (data?.localAsr) {
      setBootstrap((prev) => (prev ? { ...prev, localAsr: data.localAsr } : prev));
    }
  };

  const handleDeleteLocalAsr = async (modelId: LocalAsrModelId) => {
    const res = await fetch(`/api/voice/local-asr/${encodeURIComponent(modelId)}`, {
      method: 'DELETE',
    });
    const data = await res.json().catch(() => ({}));
    if (data?.localAsr) {
      setBootstrap((prev) => (prev ? { ...prev, localAsr: data.localAsr } : prev));
    }
  };

  const handleSelectLocalAsr = async (modelId: LocalAsrModelId) => {
    const res = await fetch('/api/voice/local-asr/select', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ modelId }),
    });
    const data = await res.json().catch(() => ({}));
    if (data?.localAsr) {
      setBootstrap((prev) => (prev ? { ...prev, localAsr: data.localAsr } : prev));
    }
  };

  sendMessageRef.current = (prompt: string) => {
    void handleSendMessage(prompt);
  };

  if (loadError) {
    return (
      <div className="min-h-screen bg-white dark:bg-[#09090B] text-zinc-900 dark:text-zinc-200 flex items-center justify-center p-6">
        <div className="max-w-sm w-full space-y-3 border-t border-red-500/40 pt-4">
          <h1 className="font-display text-base font-semibold text-zinc-950 dark:text-white">
            Unable to connect to OmniDesk MCP
          </h1>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">{loadError}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-3.5 py-1.5 text-xs font-medium rounded-md bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white transition-colors"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  if (!bootstrap) {
    return <StartupSplash />;
  }

  const googleConfigured =
    bootstrap.settings.keyStatus.geminiConfigured ||
    Object.values(bootstrap.providers.providers.google.slots).some((slot) => slot?.configured);
  const toggleLive = (screen: boolean) => {
    if (!screen && localAsrEnabled) {
      if (!voice.localVoiceActive && (bootstrap.arbiter.hardStopped || bootstrap.arbiter.activeController === 'mcp_host')) {
        return;
      }
      setLiveSetup(null);
      void voice.toggleLocalVoice();
      return;
    }
    const starting = screen ? !voice.liveScreenActive : !voice.liveActive;
    if (starting && (bootstrap.arbiter.hardStopped || (screen ? visionDisabled : bootstrap.arbiter.activeController === 'mcp_host'))) return;
    if (starting && !googleConfigured && !voice.liveActive && !voice.liveScreenActive) {
      setLiveSetup(screen ? 'Live Screen' : 'Live Voice');
      return;
    }
    setLiveSetup(null);
    void (screen ? voice.toggleLiveScreen() : voice.toggleLiveVoice());
  };
  const liveOnly = !Boolean(bootstrap.settings.voice.liveAutoDelegate);
  const watchMode = Boolean(bootstrap.settings.voice.liveProactiveVideo);
  const handleSetLiveOnly = async (enabled: boolean) => {
    await handleSaveSettings({
      voice: {
        ...bootstrap.settings.voice,
        liveAutoDelegate: !enabled,
      },
    });
  };
  const handleToggleWatchMode = async () => {
    await handleSaveSettings({
      voice: {
        ...bootstrap.settings.voice,
        liveProactiveVideo: !watchMode,
      },
    });
  };
  const liveControls: LiveControls = {
    voice: localAsrEnabled ? voice.localVoiceActive : voice.liveActive,
    voiceMode: localAsrEnabled ? 'local_asr' : 'live',
    screen: voice.liveScreenActive,
    noVision: visionDisabled,
    outputMuted: voice.outputMuted,
    liveOnly,
    watchMode,
    voicePending: localAsrEnabled
      ? voice.localVoiceTranscribing
      : voice.liveActive && !voice.voiceReady,
    screenPending: voice.liveScreenActive && !voice.screenStats,
    tools: bootstrap.settings.voice.liveToolControl !== false,
    toggleVoice: () => toggleLive(false),
    toggleScreen: () => toggleLive(true),
    toggleOutputMute: voice.toggleOutputMute,
    toggleLiveOnly: () => void handleSetLiveOnly(!liveOnly),
    toggleWatchMode: () => void handleToggleWatchMode(),
    setup: googleConfigured ? null : liveSetup,
    dismiss: () => setLiveSetup(null),
    openSettings: () => {
      setLiveSetup(null);
      setCapsuleMode(false);
      setActiveTab('settings');
    },
  };

  const handleToggleHostMode = async (hostMode: HostOperatingMode) => {
    await handleSaveSettings({ hostMode });
  };

  const activeSession =
    (bootstrap.sessions ?? []).find((s) => s.id === bootstrap.activeSessionId) ??
    bootstrap.sessions?.[0] ??
    null;

  const isGoogleProvider = bootstrap.providers.activeProvider === 'google';
  const activeConnectedLiveModel =
    voice.activeLiveModel || bootstrap.settings.voice.liveModel || 'gemini-live-1';
  const fallbackQuota = {
    dateKey: new Date().toISOString().slice(0, 10),
    tier: bootstrap.providers.activeTier === 'billed' ? ('billed' as const) : ('free' as const),
    activeModel: activeConnectedLiveModel,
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
  const liveTypedChatActive =
    isGoogleProvider &&
    !localAsrEnabled &&
    shouldUseSilentLiveForTypedChat({
      quota: bootstrap.liveQuota ?? fallbackQuota,
      liveOnlyEnabled: liveOnly,
      hasActiveVoiceSession: voice.liveActive,
    });
  const isLiveExecutionActive = liveTypedChatActive;
  const effectiveActiveModel = isLiveExecutionActive
    ? activeConnectedLiveModel
    : bootstrap.providers.activeModel;

  return (
    <ProviderStoreProvider
      initialState={bootstrap.providers}
      externalState={bootstrap.providers}
      environment={bootstrap.environment}
      liveModel={activeConnectedLiveModel}
      liveOnly={liveOnly}
      liveTypedChatActive={liveTypedChatActive}
      onSetLiveOnly={handleSetLiveOnly}
      onSelectLiveModel={async (modelId) => {
        await handleSaveSettings({
          voice: {
            ...bootstrap.settings.voice,
            liveModel: modelId,
          },
        });
      }}
    >
      {capsuleMode ? (
        <div
          data-testid="capsule-only-stage"
          className="h-screen w-screen bg-transparent overflow-hidden"
        >
          <Suspense fallback={null}>
            <MinimizedCapsule
              live={liveControls}
              arbiter={bootstrap.arbiter}
              messages={bootstrap.messages.slice(-12)}
              recentActions={bootstrap.recentActions ?? []}
              lastAiCursor={bootstrap.lastAiCursor ?? null}
              coSupportCursor={bootstrap.settings.coSupportCursor !== false}
              controlTarget={bootstrap.controlTarget}
              liveModel={activeConnectedLiveModel}
              liveStatus={voice.liveStatus}
              sending={sending}
              theme={theme}
              composerValue={composerValue}
              onComposerChange={setComposerValue}
              onSendMessage={handleSendMessage}
              onSwapControlTarget={handleSwapControlTarget}
              onToggleTheme={handleToggleTheme}
              onExpandConsole={() => setCapsuleMode(false)}
              onOpenSettings={() => {
                setCapsuleMode(false);
                setActiveTab('settings');
              }}
              onTogglePauseHost={handleTogglePauseHost}
              onAbortAll={handleAbortAll}
              onHardStop={handleHardStop}
              onResumeHardStop={handleResumeHardStop}
              onToggleHostMode={handleToggleHostMode}
              onChangeSafetyPolicy={handleChangeSafetyPolicy}
              onResolveConfirmation={handleResolveConfirmation}
              onRespondPauseUser={handleRespondPauseUser}
            />
          </Suspense>
        </div>
      ) : (
        <div className="h-screen flex flex-col bg-white dark:bg-[#09090B] text-zinc-900 dark:text-zinc-100 overflow-hidden animate-console-enter">
          <TopBar
            activeTab={activeTab}
            onSelectTab={(tab) => {
              if (tab === 'connect') {
                setSettingsSection('connect');
                setActiveTab('settings');
                return;
              }
              setActiveTab(tab);
            }}
            theme={theme}
            onToggleTheme={handleToggleTheme}
            controlTarget={bootstrap.controlTarget}
            phonePaired={Boolean(bootstrap.phoneControl?.paired)}
            onSwapControlTarget={handleSwapControlTarget}
            onOpenSettings={() => {
              setSettingsSection('general');
              setActiveTab('settings');
            }}
            onPrefetchSettings={prefetchSettingsChunks}
            onEnterCapsuleMode={handleMinimizeToCapsule}
            sessionsOpen={sessionsOpen}
            onToggleSessions={() => setSessionsOpen((o) => !o)}
            onNewSession={() => handleCreateSession()}
            environment={bootstrap.environment}
            version={bootstrap.version}
            arbiter={bootstrap.arbiter}
            updateState={bootstrap.updateState}
            onAbortAll={handleAbortAll}
          />

          <ControlStrip
            arbiter={bootstrap.arbiter}
            live={liveControls}
          />
          <UpdateBanner
            updateState={bootstrap.updateState}
            environment={bootstrap.environment}
            autoInstallUpdates={bootstrap.settings.updates.autoInstallUpdates !== false}
            dismissedKey={dismissedUpdateKey}
            onDismiss={setDismissedUpdateKey}
            onDownload={() => void handleDownloadUpdate()}
            onInstall={() => void handleInstallUpdate()}
            onOpenSettings={() => {
              setSettingsSection('updates');
              setActiveTab('settings');
            }}
          />
          <Suspense fallback={null}><SessionsDrawer
            open={sessionsOpen}
            onClose={() => setSessionsOpen(false)}
            sessions={bootstrap.sessions ?? []}
            activeSessionId={bootstrap.activeSessionId}
            compacting={compactingSession}
            autoCompact={bootstrap.settings.autoCompactSessions !== false}
            freshSessionPerTask={bootstrap.settings.freshSessionPerTask !== false}
            onToggleAutoCompact={(enabled) => handleSaveSettings({ autoCompactSessions: enabled })}
            onToggleFreshSessionPerTask={(enabled) =>
              handleSaveSettings({ freshSessionPerTask: enabled })
            }
            onClearChat={handleClearChat}
            onCreateSession={handleCreateSession}
            onSwitchSession={handleSwitchSession}
            onRenameSession={handleRenameSession}
            onCompactSession={handleCompactSession}
            onDeleteSession={handleDeleteSession}
          /></Suspense>

          <main className="flex-1 flex min-h-0 overflow-hidden">
            {(() => {
              const inSettings = activeTab === 'settings' || activeTab === 'connect';
              const settingsPanel = resolveKeepMountedPanel(inSettings, settingsMounted);
              return (
                <>
                  <div
                    data-testid="console-tab-panel"
                    className={
                      activeTab === 'console'
                        ? 'flex-1 flex min-h-0 overflow-hidden'
                        : 'hidden'
                    }
                  >
                    <ConsoleView
                      messages={bootstrap.messages}
                      recentActions={bootstrap.recentActions ?? []}
                      arbiter={bootstrap.arbiter}
                      sending={sending}
                      activeModel={effectiveActiveModel}
                      isLiveModel={isLiveExecutionActive}
                      inspectorOpen={inspectorOpen}
                      onToggleInspector={() => setInspectorOpen((o) => !o)}
                      onSendMessage={handleSendMessage}
                      onResolveConfirmation={handleResolveConfirmation}
                      onRespondPauseUser={handleRespondPauseUser}
                      onTogglePauseHost={handleTogglePauseHost}
                      onAbortAll={handleAbortAll}
                      onHardStop={handleHardStop}
                      onResumeHardStop={handleResumeHardStop}
                      onToggleHostMode={handleToggleHostMode}
                      onChangeSafetyPolicy={handleChangeSafetyPolicy}
                      onOpenProviderSettings={() => setActiveTab('settings')}
                      liveActive={liveControls.voice}
                      voiceMode={liveControls.voiceMode}
                      voicePending={liveControls.voicePending}
                      outputMuted={voice.outputMuted}
                      liveStatus={voice.liveStatus}
                      idleRemainingSec={voice.idleRemainingSec}
                      liveScreenActive={voice.liveScreenActive}
                      screenStats={voice.screenStats}
                      liveToolStatus={voice.liveToolStatus}
                      noVision={visionDisabled}
                      onToggleLiveVoice={liveControls.toggleVoice}
                      onToggleOutputMute={voice.toggleOutputMute}
                      onToggleLiveScreen={liveControls.toggleScreen}
                      composerValue={composerValue}
                      onComposerChange={setComposerValue}
                      showFloatingPill={bootstrap.environment !== 'packaged-exe'}
                      activeSession={activeSession}
                      compactingSession={compactingSession}
                      autoCompactSessions={bootstrap.settings.autoCompactSessions !== false}
                      freshSessionPerTask={bootstrap.settings.freshSessionPerTask !== false}
                      onToggleFreshSessionPerTask={(enabled) =>
                        void handleSaveSettings({ freshSessionPerTask: enabled })
                      }
                      onOpenSessions={() => setSessionsOpen(true)}
                      onNewSession={() => handleCreateSession()}
                      onClearChat={() => void handleClearChat()}
                      onCompactSession={() => handleCompactSession()}
                    />
                    <Suspense fallback={null}>
                      <InspectorDrawer
                        open={inspectorOpen}
                        onClose={() => setInspectorOpen(false)}
                        servers={bootstrap.servers}
                        snapshot={bootstrap.lastSnapshot}
                        compiledUi={bootstrap.lastCompiledUi}
                        lastVerification={bootstrap.lastVerification}
                        noVision={
                          bootstrap.settings.noVision ||
                          bootstrap.settings.keyStatus.visionForcedDisabledByEnv
                        }
                        auditLogs={bootstrap.auditLogs}
                        onRefreshSnapshot={() =>
                          handleRunInspectorTool('get_desktop_state', {
                            include_ui_tree: true,
                            include_screenshot: !bootstrap.settings.noVision,
                          })
                        }
                        onCompileUi={() => handleRunInspectorTool('compile_ui', { force_ocr: true })}
                        onStartServer={() =>
                          handleRunInspectorTool('start_background_server', {
                            command: 'npm run dev -- --port 5173',
                            check_url: 'http://127.0.0.1:5173',
                            timeout_sec: 15,
                          })
                        }
                        onStopServer={handleStopServer}
                      />
                    </Suspense>
                  </div>

                  {settingsPanel.shouldRender && (
                    <div
                      data-testid="settings-tab-panel"
                      className={
                        settingsPanel.isVisible
                          ? 'flex-1 flex min-h-0 overflow-hidden'
                          : 'hidden'
                      }
                    >
                      <Suspense
                        fallback={
                          <div className="flex-1 bg-white dark:bg-[#09090B] flex items-center justify-center text-xs text-zinc-400">
                            Opening settings…
                          </div>
                        }
                      >
                        <SettingsView
                          settings={bootstrap.settings}
                          updateState={bootstrap.updateState}
                          localAsr={bootstrap.localAsr}
                          visionStats={bootstrap.visionStats}
                          liveQuota={bootstrap.liveQuota}
                          onResetLiveQuota={handleResetLiveQuota}
                          repoUrl={bootstrap.repoUrl}
                          initialSection={activeTab === 'connect' ? 'connect' : settingsSection}
                          environment={bootstrap.environment}
                          httpPort={bootstrap.httpPort}
                          theme={theme}
                          onToggleTheme={handleToggleTheme}
                          arbiter={bootstrap.arbiter}
                          live={liveControls}
                          controlTarget={bootstrap.controlTarget}
                          inspectorOpen={inspectorOpen}
                          onToggleInspector={() => setInspectorOpen((o) => !o)}
                          onClearChat={() => void handleClearChat()}
                          onSwapControlTarget={handleSwapControlTarget}
                          onChangeSafetyPolicy={handleChangeSafetyPolicy}
                          onCloseSettings={() => setActiveTab('console')}
                          onSaveSettings={handleSaveSettings}
                          onCheckUpdates={handleCheckUpdates}
                          onDownloadUpdate={handleDownloadUpdate}
                          onInstallUpdate={handleInstallUpdate}
                          onDownloadLocalAsr={handleDownloadLocalAsr}
                          onCancelLocalAsr={handleCancelLocalAsr}
                          onDeleteLocalAsr={handleDeleteLocalAsr}
                          onSelectLocalAsr={handleSelectLocalAsr}
                        />
                      </Suspense>
                    </div>
                  )}
                </>
              );
            })()}
          </main>
        </div>
      )}
    </ProviderStoreProvider>
  );
}

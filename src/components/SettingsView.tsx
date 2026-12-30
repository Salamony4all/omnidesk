import { lazy, Suspense, useEffect, useState } from 'react';
import {
  AudioLines,
  Check,
  Download,
  ExternalLink,
  Eye,
  Gauge,
  Monitor,
  Moon,
  PanelRight,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Sun,
  Trash2,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import type {
  ArbiterState,
  ControlTarget,
  ControlTargetState,
  LiveScreenResolution,
  LiveThinkingLevel,
  LiveVoiceQuotaSnapshot,
  LocalAsrModelId,
  LocalAsrState,
  RuntimeMode,
  SafetyPolicy,
  UpdateState,
  VisionSavingsStats,
  WorkerSettings,
} from '../../shared/types.ts';
import { partitionGoogleModels } from '../../shared/google-models.ts';
import { useProviders } from '../context/ProviderContext.tsx';
import type { LiveControls } from './ControlStrip.tsx';
import type { ThemeMode } from './TopBar.tsx';
import { ProviderSettings } from './ProviderSettings.tsx';
import { CustomAutomationsPanel } from './CustomAutomationsPanel.tsx';

const loadConnectModelsView = () =>
  import('./ConnectModelsView.tsx').then((m) => ({ default: m.ConnectModelsView }));

const ConnectModelsView = lazy(loadConnectModelsView);

interface SettingsViewProps {
  settings: WorkerSettings;
  updateState: UpdateState;
  localAsr: LocalAsrState;
  visionStats?: VisionSavingsStats;
  liveQuota?: LiveVoiceQuotaSnapshot | null;
  onResetLiveQuota?: () => Promise<void>;
  repoUrl: string;
  onSaveSettings: (patch: Partial<WorkerSettings>) => Promise<void>;
  onCheckUpdates: () => Promise<void>;
  onDownloadUpdate: () => Promise<void>;
  onInstallUpdate: () => Promise<void>;
  onDownloadLocalAsr: (modelId: LocalAsrModelId) => Promise<void>;
  onCancelLocalAsr: () => Promise<void>;
  onDeleteLocalAsr: (modelId: LocalAsrModelId) => Promise<void>;
  onSelectLocalAsr: (modelId: LocalAsrModelId) => Promise<void>;
  initialSection?: SettingsSection;
  // Unified controls & connectivity props
  environment?: RuntimeMode;
  httpPort?: number;
  theme?: ThemeMode;
  onToggleTheme?: () => void;
  arbiter?: ArbiterState;
  live?: LiveControls;
  controlTarget?: ControlTargetState;
  inspectorOpen?: boolean;
  onToggleInspector?: () => void;
  onClearChat?: () => void;
  onSwapControlTarget?: (target: ControlTarget) => void;
  onChangeSafetyPolicy?: (policy: SafetyPolicy) => void;
  onCloseSettings?: () => void;
}

export type SettingsSection =
  | 'general'
  | 'providers'
  | 'connect'
  | 'voice'
  | 'automation'
  | 'routines'
  | 'updates';

const SECTIONS: Array<{ id: SettingsSection; label: string }> = [
  { id: 'general', label: 'General' },
  { id: 'providers', label: 'Models & Providers' },
  { id: 'connect', label: 'Connect & Devices' },
  { id: 'voice', label: 'Voice & Live' },
  { id: 'automation', label: 'Automation & Safety' },
  { id: 'routines', label: 'Custom Actions' },
  { id: 'updates', label: 'Updates & Shell' },
];

export function SettingsView({
  settings,
  updateState,
  localAsr,
  visionStats,
  liveQuota,
  onResetLiveQuota,
  repoUrl,
  onSaveSettings,
  onCheckUpdates,
  onDownloadUpdate,
  onInstallUpdate,
  onDownloadLocalAsr,
  onCancelLocalAsr,
  onDeleteLocalAsr,
  onSelectLocalAsr,
  initialSection = 'general',
  environment = 'unix-host',
  httpPort = 3840,
  theme = 'light',
  onToggleTheme,
  arbiter,
  live,
  controlTarget,
  inspectorOpen = false,
  onToggleInspector,
  onClearChat,
  onSwapControlTarget,
  onChangeSafetyPolicy,
  onCloseSettings,
}: SettingsViewProps) {
  const [section, setSection] = useState<SettingsSection>(initialSection);
  const { state: providerState } = useProviders();
  const discoveredLiveModels = partitionGoogleModels(providerState.providers.google.models, {
    includeSpecializedDefaults: true,
  }).liveModels;

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    void loadConnectModelsView();
  }, []);
  const [hostMode, setHostMode] = useState(settings.hostMode);
  const [maxSteps, setMaxSteps] = useState(String(settings.maxSteps));
  const [portsText, setPortsText] = useState(settings.allowedLocalhostPorts.join(', '));
  const [voiceDefaultMode, setVoiceDefaultMode] = useState(settings.voice.defaultMode);
  const [liveModel, setLiveModel] = useState(settings.voice.liveModel);
  const [idleTimeoutSec, setIdleTimeoutSec] = useState(String(settings.voice.idleTimeoutSec));
  const [voiceName, setVoiceName] = useState(settings.voice.voiceName);
  const [liveScreenResolution, setLiveScreenResolution] = useState<LiveScreenResolution>(
    settings.voice.liveScreenResolution === 'high' ? 'high' : 'low',
  );
  const [liveScreenDiffThreshold, setLiveScreenDiffThreshold] = useState(
    String(settings.voice.liveScreenDiffThreshold ?? 0.025),
  );
  const [liveScreenEnabled, setLiveScreenEnabled] = useState(
    Boolean(settings.voice.liveScreenEnabled),
  );
  const [liveToolControl, setLiveToolControl] = useState(settings.voice.liveToolControl !== false);
  const [liveAutoDelegate, setLiveAutoDelegate] = useState(Boolean(settings.voice.liveAutoDelegate));
  const [liveThinkingLevel, setLiveThinkingLevel] = useState<LiveThinkingLevel>(
    settings.voice.liveThinkingLevel ?? 'minimal',
  );
  const [liveGoogleSearch, setLiveGoogleSearch] = useState(settings.voice.liveGoogleSearch !== false);
  const [liveProactiveVideo, setLiveProactiveVideo] = useState(
    Boolean(settings.voice.liveProactiveVideo),
  );
  const [liveHistorySeeding, setLiveHistorySeeding] = useState(
    settings.voice.liveHistorySeeding !== false,
  );
  const [liveOutputMuted, setLiveOutputMuted] = useState(Boolean(settings.voice.liveOutputMuted));
  const [localAsrEnabled, setLocalAsrEnabled] = useState(Boolean(settings.voice.localAsrEnabled));
  const [localAsrAutoExecute, setLocalAsrAutoExecute] = useState(
    settings.voice.localAsrAutoExecute !== false,
  );
  const [localAsrModelId, setLocalAsrModelId] = useState<LocalAsrModelId>(
    settings.voice.localAsrModelId ?? 'whisper-tiny-en',
  );
  const [channel, setChannel] = useState(settings.updates.channel);
  const [launchAtStartup, setLaunchAtStartup] = useState(settings.updates.launchAtStartup);
  const [autoCheckOnStartup, setAutoCheckOnStartup] = useState(
    settings.updates.autoCheckOnStartup !== false,
  );
  const [autoInstallUpdates, setAutoInstallUpdates] = useState(
    settings.updates.autoInstallUpdates !== false,
  );
  const [autoObserveScreen, setAutoObserveScreen] = useState(settings.autoObserveScreen !== false);
  const [smartVisionDelta, setSmartVisionDelta] = useState(settings.smartVisionDelta !== false);
  const [localScreenBufferEnabled, setLocalScreenBufferEnabled] = useState(
    Boolean(settings.localScreenBufferEnabled),
  );
  const [screenVerifyBusy, setScreenVerifyBusy] = useState(false);
  const [screenVerifyResult, setScreenVerifyResult] = useState<{ ok: boolean; message: string } | null>(
    null,
  );
  const [coSupportCursor, setCoSupportCursor] = useState(settings.coSupportCursor !== false);
  const [calmPreClickGuard, setCalmPreClickGuard] = useState(settings.calmPreClickGuard !== false);
  const [excludeOverlayFromCapture, setExcludeOverlayFromCapture] = useState(
    settings.excludeOverlayFromCapture !== false,
  );
  const [fastVerifierModel, setFastVerifierModel] = useState(settings.fastVerifierModel || '');
  const [autoCompactSessions, setAutoCompactSessions] = useState(
    settings.autoCompactSessions !== false,
  );
  const [freshSessionPerTask, setFreshSessionPerTask] = useState(
    settings.freshSessionPerTask !== false,
  );
  const [noVision, setNoVision] = useState(settings.noVision);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  useEffect(() => {
    setHostMode(settings.hostMode);
    setMaxSteps(String(settings.maxSteps));
    setPortsText(settings.allowedLocalhostPorts.join(', '));
    setVoiceDefaultMode(settings.voice.defaultMode);
    setLiveModel(settings.voice.liveModel);
    setIdleTimeoutSec(String(settings.voice.idleTimeoutSec));
    setVoiceName(settings.voice.voiceName);
    setLiveScreenResolution(settings.voice.liveScreenResolution === 'high' ? 'high' : 'low');
    setLiveScreenDiffThreshold(String(settings.voice.liveScreenDiffThreshold ?? 0.025));
    setLiveScreenEnabled(Boolean(settings.voice.liveScreenEnabled));
    setLiveToolControl(settings.voice.liveToolControl !== false);
    setLiveAutoDelegate(Boolean(settings.voice.liveAutoDelegate));
    setLiveThinkingLevel(settings.voice.liveThinkingLevel ?? 'minimal');
    setLiveGoogleSearch(settings.voice.liveGoogleSearch !== false);
    setLiveProactiveVideo(Boolean(settings.voice.liveProactiveVideo));
    setLiveHistorySeeding(settings.voice.liveHistorySeeding !== false);
    setLiveOutputMuted(Boolean(settings.voice.liveOutputMuted));
    setLocalAsrEnabled(Boolean(settings.voice.localAsrEnabled));
    setLocalAsrAutoExecute(settings.voice.localAsrAutoExecute !== false);
    setLocalAsrModelId(settings.voice.localAsrModelId ?? 'whisper-tiny-en');
    setChannel(settings.updates.channel);
    setLaunchAtStartup(settings.updates.launchAtStartup);
    setAutoCheckOnStartup(settings.updates.autoCheckOnStartup !== false);
    setAutoInstallUpdates(settings.updates.autoInstallUpdates !== false);
    setAutoObserveScreen(settings.autoObserveScreen !== false);
    setSmartVisionDelta(settings.smartVisionDelta !== false);
    setLocalScreenBufferEnabled(Boolean(settings.localScreenBufferEnabled));
    setCoSupportCursor(settings.coSupportCursor !== false);
    setCalmPreClickGuard(settings.calmPreClickGuard !== false);
    setExcludeOverlayFromCapture(settings.excludeOverlayFromCapture !== false);
    setFastVerifierModel(settings.fastVerifierModel || '');
    setAutoCompactSessions(settings.autoCompactSessions !== false);
    setFreshSessionPerTask(settings.freshSessionPerTask !== false);
    setNoVision(settings.noVision);
  }, [settings]);

  const handleVerifyScreenPermission = async () => {
    setScreenVerifyBusy(true);
    setScreenVerifyResult(null);
    try {
      const res = await fetch('/api/screen-buffer/verify', { method: 'POST' });
      const data = await res.json();
      setScreenVerifyResult({
        ok: Boolean(data.ok),
        message: String(data.message || (data.ok ? 'Screen capture verified.' : 'Verification failed.')),
      });
    } catch {
      setScreenVerifyResult({
        ok: false,
        message: 'Unable to reach local OmniDesk server to verify screen capture.',
      });
    } finally {
      setScreenVerifyBusy(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedPorts = portsText
      .split(/[,\s]+/)
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0 && n <= 65535);
    const parsedDiffThreshold = Number(liveScreenDiffThreshold);
    const clampedDiffThreshold = Number.isFinite(parsedDiffThreshold)
      ? Math.min(Math.max(parsedDiffThreshold, 0.005), 0.25)
      : 0.025;

    await onSaveSettings({
      hostMode,
      autoObserveScreen,
      smartVisionDelta,
      localScreenBufferEnabled: noVision ? false : localScreenBufferEnabled,
      coSupportCursor,
      calmPreClickGuard,
      excludeOverlayFromCapture,
      fastVerifierModel: fastVerifierModel.trim(),
      autoCompactSessions,
      freshSessionPerTask,
      noVision,
      maxSteps:
        maxSteps.trim() === '0'
          ? 0
          : Math.min(Math.max(Number(maxSteps) || 50, 1), 200),
      allowedLocalhostPorts: parsedPorts.length > 0 ? parsedPorts : [3000, 3840, 5173],
      voice: {
        defaultMode: voiceDefaultMode,
        liveModel,
        idleTimeoutSec: Math.min(Math.max(Number(idleTimeoutSec) || 60, 15), 600),
        voiceName: voiceName.trim() || 'Zephyr',
        liveScreenResolution,
        liveScreenDiffThreshold: clampedDiffThreshold,
        liveScreenEnabled,
        liveToolControl,
        liveAutoDelegate,
        liveThinkingLevel,
        liveGoogleSearch,
        liveProactiveVideo,
        liveHistorySeeding,
        liveOutputMuted,
        localAsrEnabled,
        localAsrAutoExecute,
        localAsrModelId,
      },
      updates: {
        channel,
        launchAtStartup,
        autoCheckOnStartup,
        autoInstallUpdates,
      },
    });
    setSavedNotice('Settings saved and applied live.');
    setTimeout(() => setSavedNotice(null), 3000);
  };

  return (
    <div className="flex-1 overflow-y-auto bg-white dark:bg-[#09090B]">
      <div className="max-w-5xl mx-auto px-5 sm:px-8 py-8 flex flex-col md:flex-row gap-8 md:gap-12">
        {/* Minimal Left Section Rail */}
        <aside className="md:w-48 shrink-0">
          <h1 className="font-display text-lg font-semibold text-zinc-900 dark:text-zinc-100 mb-4">
            Settings
          </h1>
          <nav
            aria-label="Settings sections"
            className="flex md:flex-col gap-1 overflow-x-auto pb-2 md:pb-0"
          >
            {SECTIONS.map((item) => {
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`text-left px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-zinc-100 text-zinc-950 dark:bg-white/[0.08] dark:text-white'
                      : 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-50 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-white/[0.03]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Focused Active Section Content */}
        <div
          className={`flex-1 min-w-0 ${section === 'connect' ? 'max-w-3xl' : 'max-w-2xl'}`}
          data-testid="unified-settings-content"
        >
          {section === 'general' && (
            <div className="space-y-6">
              <div>
                <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  General
                </h2>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Core controls, appearance, active device target, and session management.
                </p>
              </div>

              <div className="divide-y divide-zinc-200/80 dark:divide-white/[0.07] border-y border-zinc-200/80 dark:border-white/[0.07] text-xs">
                {/* Appearance */}
                {onToggleTheme && (
                  <div className="py-3.5 flex items-center justify-between gap-4">
                    <div>
                      <div className="font-medium text-zinc-900 dark:text-zinc-100">Appearance</div>
                      <p className="text-zinc-500 mt-0.5">Switch between light and dark interface.</p>
                    </div>
                    <div
                      role="group"
                      aria-label="Theme appearance"
                      data-testid="theme-toggle-btn"
                      className="inline-flex items-center rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.04] p-0.5 shrink-0"
                    >
                      <button
                        type="button"
                        data-testid="theme-light-btn"
                        aria-pressed={theme === 'light'}
                        onClick={() => {
                          if (theme !== 'light') onToggleTheme();
                        }}
                        className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                          theme === 'light'
                            ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                            : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white'
                        }`}
                      >
                        <Sun className="w-3.5 h-3.5" />
                        <span>Light</span>
                      </button>
                      <button
                        type="button"
                        data-testid="theme-dark-btn"
                        aria-pressed={theme === 'dark'}
                        onClick={() => {
                          if (theme !== 'dark') onToggleTheme();
                        }}
                        className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                          theme === 'dark'
                            ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                            : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white'
                        }`}
                      >
                        <Moon className="w-3.5 h-3.5" />
                        <span>Dark</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Control Target */}
                {onSwapControlTarget && (
                  <div className="py-3.5 flex items-center justify-between gap-4">
                    <div>
                      <div className="font-medium text-zinc-900 dark:text-zinc-100">Active Target</div>
                      <p className="text-zinc-500 mt-0.5">Choose whether tasks control this PC or a paired phone.</p>
                    </div>
                    <div
                      role="group"
                      aria-label="Active control target"
                      data-testid="control-target-switcher"
                      className="inline-flex items-center rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.04] p-0.5 shrink-0"
                    >
                      <button
                        type="button"
                        data-testid="target-pc-btn"
                        aria-pressed={(controlTarget?.activeTarget ?? 'pc') === 'pc'}
                        onClick={() => onSwapControlTarget('pc')}
                        className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                          (controlTarget?.activeTarget ?? 'pc') === 'pc'
                            ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                            : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white'
                        }`}
                      >
                        <Monitor className="w-3.5 h-3.5" />
                        PC
                      </button>
                      <button
                        type="button"
                        data-testid="target-phone-btn"
                        aria-pressed={controlTarget?.activeTarget === 'phone'}
                        onClick={() => onSwapControlTarget('phone')}
                        className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                          controlTarget?.activeTarget === 'phone'
                            ? 'bg-teal-600 text-white'
                            : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white'
                        }`}
                      >
                        <Smartphone className="w-3.5 h-3.5" />
                        Phone
                      </button>
                    </div>
                  </div>
                )}

                {/* Safety Policy */}
                {arbiter && onChangeSafetyPolicy && (
                  <div className="py-3.5 flex items-center justify-between gap-4">
                    <div>
                      <div className="font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                        <ShieldCheck className="w-3.5 h-3.5 text-zinc-500" />
                        Safety Policy
                      </div>
                      <p className="text-zinc-500 mt-0.5">Control confirmation prompts before risky desktop actions.</p>
                    </div>
                    <select
                      aria-label="Automation safety policy"
                      data-testid="control-strip-policy-select"
                      value={arbiter.safetyPolicy}
                      onChange={(e) => onChangeSafetyPolicy(e.target.value as SafetyPolicy)}
                      className="rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.04] px-2.5 py-1.5 text-xs font-medium text-zinc-900 dark:text-zinc-100 outline-none shrink-0"
                    >
                      <option value="full" className="bg-white dark:bg-[#111114]">Full access</option>
                      <option value="confirm_risky" className="bg-white dark:bg-[#111114]">Confirm risky</option>
                      <option value="guide" className="bg-white dark:bg-[#111114]">Guide only</option>
                      <option value="dry_run" className="bg-white dark:bg-[#111114]">Dry run</option>
                      <option value="read_only" className="bg-white dark:bg-[#111114]">Read only</option>
                    </select>
                  </div>
                )}

                {/* Live Voice & Screen Quick Controls */}
                {live && (
                  <div className="py-3.5 space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="font-medium text-zinc-900 dark:text-zinc-100">Live Voice &amp; Screen</div>
                        <p className="text-zinc-500 mt-0.5">Toggle live voice, screen observation, and audio output.</p>
                      </div>
                      {liveQuota && live.voiceMode !== 'local_asr' && (
                        <div
                          data-testid="live-quota-meter"
                          className="inline-flex items-center gap-1.5 text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400"
                        >
                          <Gauge className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {liveQuota.modelExhausted
                              ? 'Live 4 limit reached'
                              : liveQuota.tier === 'billed'
                                ? `${liveQuota.usedMinutes}m used`
                                : `${liveQuota.remainingMinutes}/${liveQuota.dailyMinuteLimit}m left`}
                          </span>
                          {onResetLiveQuota && (
                            <button
                              type="button"
                              onClick={() => void onResetLiveQuota()}
                              title="Reset Live 4 meter"
                              className="p-1 rounded hover:bg-zinc-100 dark:hover:bg-white/[0.08]"
                            >
                              <RotateCcw className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <button
                        type="button"
                        aria-pressed={live.voice}
                        onClick={live.toggleVoice}
                        className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border text-xs transition-colors ${
                          live.voice
                            ? 'border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-medium'
                            : 'border-zinc-200 dark:border-white/[0.1] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-white/[0.05]'
                        }`}
                      >
                        <AudioLines className="w-3.5 h-3.5 shrink-0" />
                        <span>{live.voiceMode === 'local_asr' ? 'Local Voice' : 'Live Voice'}</span>
                      </button>
                      <button
                        type="button"
                        aria-pressed={live.screen}
                        onClick={live.toggleScreen}
                        className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border text-xs transition-colors ${
                          live.screen
                            ? 'border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-medium'
                            : 'border-zinc-200 dark:border-white/[0.1] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-white/[0.05]'
                        }`}
                      >
                        <Monitor className="w-3.5 h-3.5 shrink-0" />
                        <span>Live Screen</span>
                      </button>
                      {live.toggleLiveOnly && live.voiceMode !== 'local_asr' && (
                        <button
                          type="button"
                          data-testid="control-strip-live-only-toggle"
                          aria-pressed={Boolean(live.liveOnly)}
                          onClick={live.toggleLiveOnly}
                          className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border text-xs transition-colors ${
                            live.liveOnly
                              ? 'border-sky-500/40 bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 font-medium'
                              : 'border-zinc-200 dark:border-white/[0.1] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-white/[0.05]'
                          }`}
                        >
                          <Zap className="w-3.5 h-3.5 shrink-0" />
                          <span>{live.liveOnly ? 'Live Only' : 'Hybrid'}</span>
                        </button>
                      )}
                      {live.toggleOutputMute && live.voiceMode !== 'local_asr' && (
                        <button
                          type="button"
                          data-testid="ai-voice-mute-toggle"
                          aria-pressed={Boolean(live.outputMuted)}
                          onClick={live.toggleOutputMute}
                          className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border text-xs transition-colors ${
                            live.outputMuted
                              ? 'border-amber-500/40 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 font-medium'
                              : 'border-zinc-200 dark:border-white/[0.1] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-white/[0.05]'
                          }`}
                        >
                          {live.outputMuted ? (
                            <VolumeX className="w-3.5 h-3.5 shrink-0" />
                          ) : (
                            <Volume2 className="w-3.5 h-3.5 shrink-0" />
                          )}
                          <span>{live.outputMuted ? 'AI Muted' : 'AI Voice'}</span>
                        </button>
                      )}
                      {live.screen && live.toggleWatchMode && live.voiceMode !== 'local_asr' && (
                        <button
                          type="button"
                          data-testid="control-strip-watch-toggle"
                          aria-pressed={Boolean(live.watchMode)}
                          onClick={live.toggleWatchMode}
                          className={`col-span-2 sm:col-span-4 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border text-xs transition-colors ${
                            live.watchMode
                              ? 'border-violet-500/40 bg-violet-50 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300 font-medium'
                              : 'border-zinc-200 dark:border-white/[0.1] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-white/[0.05]'
                          }`}
                        >
                          <Eye className="w-3.5 h-3.5 shrink-0" />
                          <span>Proactive Watch {live.watchMode ? 'On' : 'Off'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Fresh Session Per Task */}
                <div className="py-3.5 flex items-center justify-between gap-4">
                  <div>
                    <div className="font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-emerald-500" />
                      Fresh Session per Task
                    </div>
                    <p className="text-zinc-500 mt-0.5">
                      Start each independent task with clean context while keeping brief follow-ups working.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    aria-label="Fresh session per task"
                    checked={freshSessionPerTask}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setFreshSessionPerTask(next);
                      void onSaveSettings({ freshSessionPerTask: next });
                    }}
                    className="w-4 h-4 accent-zinc-900 dark:accent-zinc-100 shrink-0"
                  />
                </div>

                {/* Desktop Inspector */}
                {onToggleInspector && (
                  <div className="py-3.5 flex items-center justify-between gap-4">
                    <div>
                      <div className="font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                        <PanelRight className="w-3.5 h-3.5 text-zinc-500" />
                        Desktop &amp; Server Inspector
                      </div>
                      <p className="text-zinc-500 mt-0.5">Inspect live UI trees, screenshots, and audit logs (Ctrl+I).</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onToggleInspector();
                        onCloseSettings?.();
                      }}
                      className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.04] text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/[0.08] transition-colors shrink-0"
                    >
                      {inspectorOpen ? 'Close Inspector' : 'Open Inspector'}
                    </button>
                  </div>
                )}

                {/* Clear Chat History */}
                {onClearChat && (
                  <div className="py-3.5 flex items-center justify-between gap-4">
                    <div>
                      <div className="font-medium text-zinc-900 dark:text-zinc-100">Chat History</div>
                      <p className="text-zinc-500 mt-0.5">Clear messages in the active session across PC and paired phones.</p>
                    </div>
                    <button
                      type="button"
                      data-testid="settings-clear-chat-btn"
                      onClick={() => {
                        onClearChat();
                        onCloseSettings?.();
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-200 dark:border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Clear Chat
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {section === 'providers' && <ProviderSettings />}

          {section === 'connect' && (
            <Suspense fallback={<div className="text-xs text-zinc-500 py-6">Loading connections…</div>}>
              <ConnectModelsView embedded environment={environment} httpPort={httpPort} />
            </Suspense>
          )}

          {section === 'routines' && (
            <CustomAutomationsPanel
              automations={settings.customAutomations ?? []}
              onChange={async (next) => {
                await onSaveSettings({ customAutomations: next });
              }}
            />
          )}

          {section !== 'general' &&
            section !== 'providers' &&
            section !== 'connect' &&
            section !== 'routines' && (
            <form onSubmit={handleSave} className="space-y-6">
              {section === 'automation' && (
                <div className="space-y-6">
                  <div>
                    <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
                      Automation & Safety
                    </h2>
                    <p className="text-xs text-zinc-500 mt-0.5">
                      Control MCP host delegation, localhost scope, and vision privacy.
                    </p>
                  </div>

                  <div className="divide-y divide-zinc-200/80 dark:divide-white/[0.07] border-y border-zinc-200/80 dark:border-white/[0.07]">
                    <div className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <label
                          htmlFor="host-operating-mode"
                          className="text-xs font-medium text-zinc-800 dark:text-zinc-200"
                        >
                          Default MCP Host Mode
                        </label>
                        <p className="text-xs text-zinc-500 mt-0.5">
                          Direct passes tools straight to the MCP host; Delegated runs loops locally.
                        </p>
                      </div>
                      <select
                        id="host-operating-mode"
                        value={hostMode}
                        onChange={(e) => setHostMode(e.target.value as 'direct' | 'delegate')}
                        className="bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.09] rounded-lg px-3 py-1.5 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-zinc-400 dark:focus:border-white/25 sm:w-56"
                      >
                        <option value="direct" className="bg-white dark:bg-[#111114]">
                          Direct Host Control
                        </option>
                        <option value="delegate" className="bg-white dark:bg-[#111114]">
                          Delegated Worker (Quota-Saver)
                        </option>
                      </select>
                    </div>

                    <div className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <label
                          htmlFor="max-steps"
                          className="text-xs font-medium text-zinc-800 dark:text-zinc-200"
                        >
                          Autonomous Max Steps
                        </label>
                        <p className="text-xs text-zinc-500 mt-0.5">
                          Step budget per autonomous run (1–200, or 0 for unlimited with dynamic infinite-loop protection).
                        </p>
                      </div>
                      <input
                        id="max-steps"
                        type="number"
                        min={0}
                        max={200}
                        value={maxSteps}
                        onChange={(e) => setMaxSteps(e.target.value)}
                        className="bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.09] rounded-lg px-3 py-1.5 text-xs font-mono text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-zinc-400 dark:focus:border-white/25 sm:w-28"
                      />
                    </div>

                    <div className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <label
                          htmlFor="allowed-ports"
                          className="text-xs font-medium text-zinc-800 dark:text-zinc-200"
                        >
                          Allowed Localhost Ports
                        </label>
                        <p className="text-xs text-zinc-500 mt-0.5">
                          Comma-separated ports permitted for background dev servers.
                        </p>
                      </div>
                      <input
                        id="allowed-ports"
                        type="text"
                        value={portsText}
                        onChange={(e) => setPortsText(e.target.value)}
                        className="bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.09] rounded-lg px-3 py-1.5 text-xs font-mono text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-zinc-400 dark:focus:border-white/25 sm:w-56"
                      />
                    </div>

                    <label
                      htmlFor="auto-observe-toggle"
                      className="py-4 flex items-start justify-between gap-4 cursor-pointer"
                    >
                      <div className="space-y-0.5">
                        <div className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                          Auto-Observe Screen on Chat
                        </div>
                        <p className="text-xs text-zinc-500">
                          Automatically see your active window, UI elements, and screen whenever you send a chat message on Windows.
                        </p>
                      </div>
                      <input
                        id="auto-observe-toggle"
                        type="checkbox"
                        checked={autoObserveScreen}
                        onChange={(e) => setAutoObserveScreen(e.target.checked)}
                        className="mt-1 w-4 h-4 rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-zinc-100 shrink-0"
                      />
                    </label>

                    <label
                      htmlFor="smart-vision-delta-toggle"
                      className="py-4 flex items-start justify-between gap-4 cursor-pointer"
                    >
                      <div className="space-y-0.5">
                        <div className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                          Smart Vision Delta (Skip Unchanged Frames)
                        </div>
                        <p className="text-xs text-zinc-500">
                          Hashes consecutive desktop screenshots across multi-step runs and skips re-uploading identical frames — cutting vision token cost and speeding up shell, file, and Office workflows.
                        </p>
                        {visionStats && (visionStats.framesDeduplicated > 0 || visionStats.cacheHits > 0) && (
                          <div className="pt-1 text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                            Session saved: {visionStats.framesDeduplicated} duplicate frames (~{visionStats.estimatedTokensSaved.toLocaleString()} vision tok · {Math.round(visionStats.bytesSaved / 1024)} KB)
                          </div>
                        )}
                      </div>
                      <input
                        id="smart-vision-delta-toggle"
                        type="checkbox"
                        checked={smartVisionDelta}
                        onChange={(e) => setSmartVisionDelta(e.target.checked)}
                        className="mt-1 w-4 h-4 rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-zinc-100 shrink-0"
                      />
                    </label>

                    <div className="py-4 space-y-2.5">
                      <label
                        htmlFor="local-screen-buffer-toggle"
                        className="flex items-start justify-between gap-4 cursor-pointer"
                      >
                        <div className="space-y-0.5">
                          <div className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                            Local Rolling Screen Buffer (RAM-Only · 0 Idle Tokens)
                          </div>
                          <p className="text-xs text-zinc-500">
                            Watches your screen locally in RAM (adaptive 3–10s, pauses automatically when idle or locked, keeping only the last 4 changed frames for 45s — never written to disk, zero API tokens while idle). Gives instant capture and lets you ask “what just happened?” with 1–3 frames sent only when you ask.
                          </p>
                        </div>
                        <input
                          id="local-screen-buffer-toggle"
                          type="checkbox"
                          checked={
                            localScreenBufferEnabled &&
                            !(noVision || settings.keyStatus.visionForcedDisabledByEnv)
                          }
                          disabled={noVision || settings.keyStatus.visionForcedDisabledByEnv}
                          onChange={(e) => setLocalScreenBufferEnabled(e.target.checked)}
                          className="mt-1 w-4 h-4 rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-zinc-100 disabled:opacity-60 shrink-0"
                        />
                      </label>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          disabled={
                            screenVerifyBusy ||
                            noVision ||
                            settings.keyStatus.visionForcedDisabledByEnv
                          }
                          onClick={handleVerifyScreenPermission}
                          className="px-2.5 py-1 text-xs font-medium rounded-md border border-zinc-200 dark:border-white/[0.1] text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-white/[0.05] disabled:opacity-50 transition-colors"
                        >
                          {screenVerifyBusy ? 'Checking...' : 'Verify Screen Permission'}
                        </button>
                        {screenVerifyResult && (
                          <span
                            className={`text-xs ${
                              screenVerifyResult.ok
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            {screenVerifyResult.message}
                          </span>
                        )}
                      </div>
                    </div>

                    <label
                      htmlFor="co-support-cursor-toggle"
                      className="py-4 flex items-start justify-between gap-4 cursor-pointer"
                    >
                      <div className="space-y-0.5">
                        <div className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                          Separate AI Controller Mouse (Co-Support)
                        </div>
                        <p className="text-xs text-zinc-500">
                          Shows a distinct virtual AI pointer overlay on Windows and immediately restores your real mouse cursor after AI clicks and scrolls so your cursor stays where you left it.
                        </p>
                      </div>
                      <input
                        id="co-support-cursor-toggle"
                        type="checkbox"
                        checked={coSupportCursor}
                        onChange={(e) => setCoSupportCursor(e.target.checked)}
                        className="mt-1 w-4 h-4 rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-zinc-100 shrink-0"
                      />
                    </label>

                    <label
                      htmlFor="calm-pre-click-guard-toggle"
                      className="py-4 flex items-start justify-between gap-4 cursor-pointer"
                    >
                      <div className="space-y-0.5">
                        <div className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                          Calm 300ms Pre-Click Guard &amp; Physical Takeover
                        </div>
                        <p className="text-xs text-zinc-500">
                          Settles for 300ms before desktop clicks and immediately aborts automation if you physically move your mouse or press a key. Tap <span className="font-mono text-zinc-700 dark:text-zinc-300">Esc</span> twice anytime for instant Hard Stop.
                        </p>
                      </div>
                      <input
                        id="calm-pre-click-guard-toggle"
                        type="checkbox"
                        checked={calmPreClickGuard}
                        onChange={(e) => setCalmPreClickGuard(e.target.checked)}
                        className="mt-1 w-4 h-4 rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-zinc-100 shrink-0"
                      />
                    </label>

                    <label
                      htmlFor="exclude-overlay-capture-toggle"
                      className="py-4 flex items-start justify-between gap-4 cursor-pointer"
                    >
                      <div className="space-y-0.5">
                        <div className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                          Exclude HUD &amp; Confirm Cards from Screenshots
                        </div>
                        <p className="text-xs text-zinc-500">
                          Hides OmniDesk&apos;s Floating Capsule, Edge Glow, and active Confirm dialogs from screen capture while blocking synthetic clicks inside protected UI bounds.
                        </p>
                      </div>
                      <input
                        id="exclude-overlay-capture-toggle"
                        type="checkbox"
                        checked={excludeOverlayFromCapture}
                        onChange={(e) => setExcludeOverlayFromCapture(e.target.checked)}
                        className="mt-1 w-4 h-4 rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-zinc-100 shrink-0"
                      />
                    </label>

                    <div className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <label
                          htmlFor="fast-verifier-model"
                          className="text-xs font-medium text-zinc-800 dark:text-zinc-200"
                        >
                          Fast Verifier Model (Optional)
                        </label>
                        <p className="text-xs text-zinc-500 mt-0.5">
                          Lightweight model ID for fast browser &amp; verification checks while your primary Brain model plans. Leave blank to inherit the active model.
                        </p>
                      </div>
                      <input
                        id="fast-verifier-model"
                        type="text"
                        placeholder="Inherit active Brain model"
                        value={fastVerifierModel}
                        onChange={(e) => setFastVerifierModel(e.target.value)}
                        className="bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.09] rounded-lg px-3 py-1.5 text-xs font-mono text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-zinc-400 dark:focus:border-white/25 sm:w-56"
                      />
                    </div>

                    <label
                      htmlFor="auto-compact-sessions-toggle"
                      className="py-4 flex items-start justify-between gap-4 cursor-pointer"
                    >
                      <div className="space-y-0.5">
                        <div className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                          Auto-Compact Long Sessions
                        </div>
                        <p className="text-xs text-zinc-500">
                          Automatically folds older chat turns and tool logs into compact rolling memory whenever a session passes 70% token budget or 8 turns, keeping the latest 4 turns verbatim.
                        </p>
                      </div>
                      <input
                        id="auto-compact-sessions-toggle"
                        type="checkbox"
                        checked={autoCompactSessions}
                        onChange={(e) => setAutoCompactSessions(e.target.checked)}
                        className="mt-1 w-4 h-4 rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-zinc-100 shrink-0"
                      />
                    </label>

                    <label
                      htmlFor="fresh-session-per-task-settings-toggle"
                      className="py-4 flex items-start justify-between gap-4 cursor-pointer"
                    >
                      <div className="space-y-0.5">
                        <div className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                          Fresh Session Context per Task
                        </div>
                        <p className="text-xs text-zinc-500">
                          Starts each new independent task with clean model context while keeping your visible chat history intact — prevents stale screenshots, safety blocks, or failed clicks from leaking into new requests.
                        </p>
                      </div>
                      <input
                        id="fresh-session-per-task-settings-toggle"
                        type="checkbox"
                        checked={freshSessionPerTask}
                        onChange={(e) => setFreshSessionPerTask(e.target.checked)}
                        className="mt-1 w-4 h-4 rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-zinc-100 shrink-0"
                      />
                    </label>

                    <label
                      htmlFor="no-vision-toggle"
                      className="py-4 flex items-start justify-between gap-4 cursor-pointer"
                    >
                      <div className="space-y-0.5">
                        <div className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                          NO_VISION — Disable Screenshots
                          {settings.keyStatus.visionForcedDisabledByEnv && (
                            <span className="ml-2 font-mono text-amber-600 dark:text-amber-400">
                              (Forced by env)
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-zinc-500">
                          Refuses screenshots with VISION_DISABLED; uses UIA tree, Chrome CDP, and WinRT OCR only.
                        </p>
                      </div>
                      <input
                        id="no-vision-toggle"
                        type="checkbox"
                        checked={noVision || settings.keyStatus.visionForcedDisabledByEnv}
                        disabled={settings.keyStatus.visionForcedDisabledByEnv}
                        onChange={(e) => setNoVision(e.target.checked)}
                        className="mt-1 w-4 h-4 rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-zinc-100 disabled:opacity-60 shrink-0"
                      />
                    </label>
                  </div>

                  {/* Quiet Always-On OS Safeguards Summary */}
                  <div className="space-y-2">
                    <div className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                      Always-On OS Safeguards
                    </div>
                    <ul className="space-y-1.5 text-xs text-zinc-500">
                      <li>
                        · Password fields (
                        <span className="font-mono text-zinc-700 dark:text-zinc-400">
                          IsPassword=true
                        </span>
                        ) are unconditionally redacted.
                      </li>
                      <li>
                        ·{' '}
                        <span className="font-mono text-zinc-700 dark:text-zinc-400">Win+L</span>{' '}
                        and{' '}
                        <span className="font-mono text-zinc-700 dark:text-zinc-400">
                          Ctrl+Alt+Del
                        </span>{' '}
                        are hard-blocked.
                      </li>
                      <li>
                        · AI Assistant Window Guard blocks typing into assistant apps unless explicitly targeted.
                      </li>
                      <li>
                        · Foreground actions yield for 1s on human mouse/keyboard activity and wrap screen text as untrusted data.
                      </li>
                    </ul>
                  </div>
                </div>
              )}

              {section === 'voice' && (
                <div className="space-y-6">
                  <div>
                    <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
                      Optional Voice
                    </h2>
                    <p className="text-xs text-zinc-500 mt-0.5">
                      Voice stops when an MCP host takes control. Screen sharing stays on in view-only mode until you stop it or the session ends.
                    </p>
                  </div>

                  <div className="divide-y divide-zinc-200/80 dark:divide-white/[0.07] border-y border-zinc-200/80 dark:border-white/[0.07]">
                    {liveQuota && (
                      <div
                        data-testid="settings-live-quota-card"
                        className="py-4 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <div className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                              Live 4 Voice Credit Meter ({liveQuota.tier === 'billed' ? 'Billed Tier' : 'Free Tier'})
                            </div>
                            <p className="text-xs text-zinc-500 mt-0.5">
                              {liveQuota.modelExhausted
                                ? `Quota limit reached${liveQuota.cooldownRemainingSec > 0 ? ` · cooldown ${Math.ceil(liveQuota.cooldownRemainingSec / 60)}m` : ''}. Typed chat automatically uses standard Gemini models.`
                                : liveQuota.tier === 'billed'
                                  ? `${liveQuota.usedMinutes}m used today across ${liveQuota.sessionsToday} Live sessions.`
                                  : `${liveQuota.remainingMinutes} of ${liveQuota.dailyMinuteLimit} free-tier voice min remaining today (${liveQuota.sessionsToday} sessions). Typed text chat stays on standard models to save Live 4 credits.`}
                            </p>
                          </div>
                          {onResetLiveQuota && (
                            <button
                              type="button"
                              data-testid="settings-reset-live-quota-btn"
                              onClick={() => void onResetLiveQuota()}
                              className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 dark:border-white/[0.1] px-2.5 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-white/[0.06] shrink-0 transition-colors"
                            >
                              <RotateCcw className="w-3 h-3" />
                              Reset Meter
                            </button>
                          )}
                        </div>
                        <div className="h-2 w-full rounded-full bg-zinc-200/80 dark:bg-white/[0.08] overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${
                              liveQuota.modelExhausted || liveQuota.usedPercent >= 90
                                ? 'bg-red-500'
                                : liveQuota.usedPercent >= 70
                                  ? 'bg-amber-500'
                                  : 'bg-emerald-500'
                            }`}
                            style={{ width: `${Math.max(liveQuota.usedPercent > 0 ? 4 : 0, Math.min(100, liveQuota.usedPercent))}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-[11px] font-mono text-zinc-500 tabular-nums">
                          <span>Used: {liveQuota.usedMinutes} min ({liveQuota.usedPercent}%)</span>
                          <span>Daily limit: {liveQuota.dailyMinuteLimit} min · Resets {liveQuota.dateKey} UTC</span>
                        </div>
                      </div>
                    )}

                    <div className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <label
                        htmlFor="voice-default-mode"
                        className="text-xs font-medium text-zinc-800 dark:text-zinc-200"
                      >
                        Preferred Mode
                      </label>
                      <select
                        id="voice-default-mode"
                        value={voiceDefaultMode}
                        onChange={(e) => setVoiceDefaultMode(e.target.value as 'ptt' | 'live')}
                        className="bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.09] rounded-lg px-3 py-1.5 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-zinc-400 dark:focus:border-white/25 sm:w-60"
                      >
                        <option value="live" className="bg-white dark:bg-[#111114]">
                          Gemini Live Voice (Default · AI Muted)
                        </option>
                        <option value="ptt" className="bg-white dark:bg-[#111114]">
                          Local ASR / Command Capture
                        </option>
                      </select>
                    </div>

                    <div className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <label
                          htmlFor="voice-live-model"
                          className="text-xs font-medium text-zinc-800 dark:text-zinc-200"
                        >
                          Live API Model (Voice &amp; Screen)
                        </label>
                        <p className="text-xs text-zinc-500 mt-0.5">
                          Real-time bidirectional WebSocket model used for Live Voice &amp; Live Screen.
                        </p>
                      </div>
                      <select
                        id="voice-live-model"
                        value={liveModel}
                        onChange={(e) => setLiveModel(e.target.value)}
                        className="bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.09] rounded-lg px-3 py-1.5 text-xs font-mono text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-zinc-400 dark:focus:border-white/25 sm:w-64 shrink-0"
                      >
                        {!discoveredLiveModels.some((m) => m.id === liveModel) && liveModel && (
                          <option value={liveModel} className="bg-white dark:bg-[#111114]">
                            {liveModel}
                          </option>
                        )}
                        {discoveredLiveModels.map((m) => (
                          <option
                            key={m.id}
                            value={m.id}
                            className="bg-white dark:bg-[#111114]"
                          >
                            {m.id === 'gemini-4-live'
                              ? 'gemini-4-live (Recommended)'
                              : m.label && m.label !== m.id
                                ? `${m.id} · ${m.label}`
                                : m.id}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <label
                        htmlFor="voice-idle-timeout"
                        className="text-xs font-medium text-zinc-800 dark:text-zinc-200"
                      >
                        Auto-Idle Silence Timeout (sec)
                      </label>
                      <input
                        id="voice-idle-timeout"
                        type="number"
                        min={15}
                        max={600}
                        value={idleTimeoutSec}
                        onChange={(e) => setIdleTimeoutSec(e.target.value)}
                        className="bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.09] rounded-lg px-3 py-1.5 text-xs font-mono text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-zinc-400 dark:focus:border-white/25 sm:w-28"
                      />
                    </div>

                    <div className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <label
                        htmlFor="voice-preset"
                        className="text-xs font-medium text-zinc-800 dark:text-zinc-200"
                      >
                        Gemini Live Voice Preset
                      </label>
                      <input
                        id="voice-preset"
                        type="text"
                        value={voiceName}
                        onChange={(e) => setVoiceName(e.target.value)}
                        className="bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.09] rounded-lg px-3 py-1.5 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-zinc-400 dark:focus:border-white/25 sm:w-44"
                      />
                    </div>

                    <div className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <label
                          htmlFor="voice-screen-resolution"
                          className="text-xs font-medium text-zinc-800 dark:text-zinc-200"
                        >
                          Live Screen Default Resolution
                        </label>
                        <p className="text-xs text-zinc-500 mt-0.5">
                          Low uses ~66 tokens per changed frame; High uses ~258 tokens for dense text.
                        </p>
                      </div>
                      <select
                        id="voice-screen-resolution"
                        value={liveScreenResolution}
                        onChange={(e) =>
                          setLiveScreenResolution(e.target.value as LiveScreenResolution)
                        }
                        className="bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.09] rounded-lg px-3 py-1.5 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-zinc-400 dark:focus:border-white/25 sm:w-64 shrink-0"
                      >
                        <option value="low" className="bg-white dark:bg-[#111114]">
                          Low (~66 tok/frame · Default)
                        </option>
                        <option value="high" className="bg-white dark:bg-[#111114]">
                          High (~258 tok/frame · Sharp)
                        </option>
                      </select>
                    </div>

                    <div className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <label
                          htmlFor="voice-diff-threshold"
                          className="text-xs font-medium text-zinc-800 dark:text-zinc-200"
                        >
                          Diff-Gate Sensitivity (L1 Delta)
                        </label>
                        <p className="text-xs text-zinc-500 mt-0.5">
                          Static frames below this threshold are skipped locally for 0 tokens (0.005–0.25).
                        </p>
                      </div>
                      <input
                        id="voice-diff-threshold"
                        type="number"
                        step="0.005"
                        min={0.005}
                        max={0.25}
                        value={liveScreenDiffThreshold}
                        onChange={(e) => setLiveScreenDiffThreshold(e.target.value)}
                        className="bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.09] rounded-lg px-3 py-1.5 text-xs font-mono text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-zinc-400 dark:focus:border-white/25 sm:w-28"
                      />
                    </div>

                    <label
                      htmlFor="voice-live-screen-default"
                      className="py-4 flex items-start justify-between gap-4 cursor-pointer"
                    >
                      <div className="space-y-0.5">
                        <div className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                          Start Diff-Gated Live Screen with Live Voice
                        </div>
                        <p className="text-xs text-zinc-500">
                          Streams changed screen frames (max 1 FPS) automatically when starting a voice session. You can also toggle Screen independently at any time. Respects NO_VISION.
                        </p>
                      </div>
                      <input
                        id="voice-live-screen-default"
                        type="checkbox"
                        checked={liveScreenEnabled}
                        onChange={(e) => setLiveScreenEnabled(e.target.checked)}
                        className="mt-1 w-4 h-4 rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-zinc-100 shrink-0"
                      />
                    </label>

                    <label
                      htmlFor="voice-live-tool-control"
                      className="py-4 flex items-start justify-between gap-4 cursor-pointer"
                    >
                      <div className="space-y-0.5">
                        <div className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                          Non-Blocking Live Voice Tool Control
                        </div>
                        <p className="text-xs text-zinc-500">
                          Lets Gemini Live execute desktop, browser CDP, shell, clipboard, and batched run_steps actions asynchronously while you continue speaking.
                        </p>
                      </div>
                      <input
                        id="voice-live-tool-control"
                        type="checkbox"
                        checked={liveToolControl}
                        onChange={(e) => setLiveToolControl(e.target.checked)}
                        className="mt-1 w-4 h-4 rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-zinc-100 shrink-0"
                      />
                    </label>

                    <label
                      htmlFor="voice-live-auto-delegate"
                      className="py-4 flex items-start justify-between gap-4 cursor-pointer"
                    >
                      <div className="space-y-0.5">
                        <div className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                          Gemini Live Only Mode (Default · Direct Voice &amp; Silent Text Chat)
                        </div>
                        <p className="text-xs text-zinc-500">
                          On by default: executes Voice and silent Text Chat directly through Gemini Live (AI voice stays muted for typed text turns) with lowest latency. Uncheck to enable Hybrid mode and allow delegating complex or failed steps to your picked reasoning model.
                        </p>
                      </div>
                      <input
                        id="voice-live-auto-delegate"
                        type="checkbox"
                        checked={!liveAutoDelegate}
                        onChange={(e) => setLiveAutoDelegate(!e.target.checked)}
                        className="mt-1 w-4 h-4 rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-zinc-100 shrink-0"
                      />
                    </label>

                    <div className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <label
                          htmlFor="voice-live-thinking-level"
                          className="text-xs font-medium text-zinc-800 dark:text-zinc-200"
                        >
                          Gemini Live Thinking Depth (gemini-4-live / gemini-live-1)
                        </label>
                        <p className="text-xs text-zinc-500 mt-0.5">
                          Low/Medium/High unlock real background reasoning inside Live Only (tool scheduling is omitted automatically to avoid 1007 errors).
                        </p>
                      </div>
                      <select
                        id="voice-live-thinking-level"
                        value={liveThinkingLevel}
                        onChange={(e) =>
                          setLiveThinkingLevel(e.target.value as LiveThinkingLevel)
                        }
                        className="bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.09] rounded-lg px-3 py-1.5 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-zinc-400 dark:focus:border-white/25 sm:w-64 shrink-0"
                      >
                        <option value="minimal" className="bg-white dark:bg-[#111114]">
                          Minimal · Fastest &lt;1s (Default)
                        </option>
                        <option value="low" className="bg-white dark:bg-[#111114]">
                          Low · Smart Direct Planning
                        </option>
                        <option value="medium" className="bg-white dark:bg-[#111114]">
                          Medium · Balanced Reasoning
                        </option>
                        <option value="high" className="bg-white dark:bg-[#111114]">
                          High · Deep Multi-Step Reasoning
                        </option>
                      </select>
                    </div>

                    <label
                      htmlFor="voice-live-google-search"
                      className="py-4 flex items-start justify-between gap-4 cursor-pointer"
                    >
                      <div className="space-y-0.5">
                        <div className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                          Live Google Search Grounding
                        </div>
                        <p className="text-xs text-zinc-500">
                          Answers live web facts, news, weather, prices, and docs natively in voice without opening a browser.
                        </p>
                      </div>
                      <input
                        id="voice-live-google-search"
                        type="checkbox"
                        checked={liveGoogleSearch}
                        onChange={(e) => setLiveGoogleSearch(e.target.checked)}
                        className="mt-1 w-4 h-4 rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-zinc-100 shrink-0"
                      />
                    </label>

                    <label
                      htmlFor="voice-live-proactive-video"
                      className="py-4 flex items-start justify-between gap-4 cursor-pointer"
                    >
                      <div className="space-y-0.5">
                        <div className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                          Proactive Screen Watch Mode (Co-Pilot)
                        </div>
                        <p className="text-xs text-zinc-500">
                          Off by default. Continuously sends Live Screen frames to Google (~258 tokens/frame, higher cost and privacy exposure) and speaks up proactively when an error, completion, or meaningful change appears.
                        </p>
                      </div>
                      <input
                        id="voice-live-proactive-video"
                        type="checkbox"
                        checked={liveProactiveVideo}
                        onChange={(e) => setLiveProactiveVideo(e.target.checked)}
                        className="mt-1 w-4 h-4 rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-zinc-100 shrink-0"
                      />
                    </label>

                    <label
                      htmlFor="voice-live-history-seeding"
                      className="py-4 flex items-start justify-between gap-4 cursor-pointer"
                    >
                      <div className="space-y-0.5">
                        <div className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                          Sync Chat History into Live Voice (gemini-4-live)
                        </div>
                        <p className="text-xs text-zinc-500">
                          Seeds your recent chat turns when opening the mic so voice and text share one continuous memory.
                        </p>
                      </div>
                      <input
                        id="voice-live-history-seeding"
                        type="checkbox"
                        checked={liveHistorySeeding}
                        onChange={(e) => setLiveHistorySeeding(e.target.checked)}
                        className="mt-1 w-4 h-4 rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-zinc-100 shrink-0"
                      />
                    </label>

                    <label
                      htmlFor="voice-live-output-muted"
                      className="py-4 flex items-start justify-between gap-4 cursor-pointer"
                    >
                      <div className="space-y-0.5">
                        <div className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                          Mute AI Voice Output (Silent Mode · Default)
                        </div>
                        <p className="text-xs text-zinc-500">
                          On by default: mutes the model&apos;s spoken audio replies while keeping Live listening, screen observation, text transcripts, and desktop control active. Uncheck or click AI muted in the top bar anytime to hear spoken replies.
                        </p>
                      </div>
                      <input
                        id="voice-live-output-muted"
                        type="checkbox"
                        checked={liveOutputMuted}
                        onChange={(e) => setLiveOutputMuted(e.target.checked)}
                        className="mt-1 w-4 h-4 rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-zinc-100 shrink-0"
                      />
                    </label>
                  </div>

                  {/* Optional Post-Install Local ASR (Offline Voice Commands) */}
                  <div
                    data-testid="local-asr-section"
                    className="space-y-4 pt-2"
                  >
                    <div>
                      <h3 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                        Optional Local Speech Recognition (Post-Install)
                      </h3>
                      <p className="text-xs text-zinc-500 mt-0.5">
                        Not bundled in the installer (0 MB upfront). Download an optional quantized Whisper model to speak desktop commands with any provider (Ollama, Claude, OpenAI, or Gemini) without cloud voice streaming.
                      </p>
                    </div>

                    <div className="divide-y divide-zinc-200/80 dark:divide-white/[0.07] border-y border-zinc-200/80 dark:border-white/[0.07]">
                      <label
                        htmlFor="voice-local-asr-enabled"
                        className="py-3.5 flex items-start justify-between gap-4 cursor-pointer"
                      >
                        <div className="space-y-0.5">
                          <div className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                            Use Local ASR for Voice Commands
                          </div>
                          <p className="text-xs text-zinc-500">
                            Switches the Voice button to local speech-to-command so it works with any active model, no Google AI key required.
                          </p>
                        </div>
                        <input
                          id="voice-local-asr-enabled"
                          data-testid="local-asr-enabled-toggle"
                          type="checkbox"
                          checked={localAsrEnabled}
                          onChange={(e) => setLocalAsrEnabled(e.target.checked)}
                          className="mt-1 w-4 h-4 rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-zinc-100 shrink-0"
                        />
                      </label>

                      <label
                        htmlFor="voice-local-asr-auto-execute"
                        className="py-3.5 flex items-start justify-between gap-4 cursor-pointer"
                      >
                        <div className="space-y-0.5">
                          <div className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                            Auto-Run Spoken Commands
                          </div>
                          <p className="text-xs text-zinc-500">
                            Automatically sends transcribed speech to OmniDesk so it executes actions immediately. Turn off to review text in the composer first.
                          </p>
                        </div>
                        <input
                          id="voice-local-asr-auto-execute"
                          type="checkbox"
                          checked={localAsrAutoExecute}
                          onChange={(e) => setLocalAsrAutoExecute(e.target.checked)}
                          className="mt-1 w-4 h-4 rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-zinc-100 shrink-0"
                        />
                      </label>
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-[11px] text-zinc-500">
                        <span className="font-medium text-zinc-700 dark:text-zinc-300">
                          Downloadable Local Models
                        </span>
                        <span className="font-mono">
                          {localAsr.nativeEngineAvailable
                            ? `Engine: ${localAsr.nativeEngineBinary}`
                            : 'Browser speech fallback ready (install whisper-cli for 100% offline decoding)'}
                        </span>
                      </div>

                      <div className="divide-y divide-zinc-200/80 dark:divide-white/[0.07] border border-zinc-200/80 dark:border-white/[0.08] rounded-xl overflow-hidden bg-zinc-50/40 dark:bg-white/[0.015]">
                        {localAsr.models.map((model) => {
                          const isSelected = localAsr.selectedModelId === model.id;
                          const isDownloading = model.status === 'downloading';
                          const isInstalled = model.status === 'installed';
                          const anotherDownloading =
                            Boolean(localAsr.activeDownloadId) &&
                            localAsr.activeDownloadId !== model.id;

                          return (
                            <div
                              key={model.id}
                              data-testid={`local-asr-model-${model.id}`}
                              className="px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                            >
                              <div className="min-w-0 space-y-1">
                                <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 text-xs">
                                  <span className="font-medium text-zinc-900 dark:text-zinc-100">
                                    {model.name}
                                  </span>
                                  <span className="font-mono text-[11px] text-zinc-500">
                                    ~{model.sizeMb} MB · {model.language}
                                  </span>
                                  {isInstalled && (
                                    <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                                      · Installed{isSelected ? ' (Selected)' : ''}
                                    </span>
                                  )}
                                  {isDownloading && (
                                    <span className="font-mono text-[11px] text-sky-600 dark:text-sky-400">
                                      · Downloading {model.progressPercent}%
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11.5px] text-zinc-500">
                                  {model.description}
                                </p>
                                {model.error && (
                                  <p className="text-[11px] text-red-600 dark:text-red-400">
                                    {model.error}
                                  </p>
                                )}
                                {isDownloading && (
                                  <div className="w-full max-w-xs h-1.5 rounded-full bg-zinc-200 dark:bg-white/[0.08] overflow-hidden mt-1">
                                    <div
                                      className="h-full bg-sky-500 transition-all duration-150"
                                      style={{ width: `${Math.max(4, model.progressPercent)}%` }}
                                    />
                                  </div>
                                )}
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                {isDownloading ? (
                                  <button
                                    type="button"
                                    onClick={() => void onCancelLocalAsr()}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-white/[0.12] text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/[0.06] transition-colors"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                    Cancel
                                  </button>
                                ) : isInstalled ? (
                                  <>
                                    {!isSelected && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setLocalAsrModelId(model.id);
                                          void onSelectLocalAsr(model.id);
                                        }}
                                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-white/[0.12] text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/[0.06] transition-colors"
                                      >
                                        <Check className="w-3.5 h-3.5" />
                                        Use
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => void onDeleteLocalAsr(model.id)}
                                      aria-label={`Remove ${model.name}`}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                      Remove
                                    </button>
                                  </>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={anotherDownloading}
                                    onClick={() => void onDownloadLocalAsr(model.id)}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white text-xs font-medium disabled:opacity-40 transition-colors"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                    Download
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {section === 'updates' && (
                <div className="space-y-6">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
                        Updates & Windows Shell
                      </h2>
                      <div className="text-xs text-zinc-500 mt-0.5 flex items-center gap-2">
                        <span className="font-mono text-zinc-700 dark:text-zinc-300">
                          v{updateState.currentVersion}
                        </span>
                        <span aria-hidden="true">·</span>
                        <a
                          href={repoUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 transition-colors"
                        >
                          {repoUrl.replace(/^https?:\/\/github\.com\//i, '')}
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={onCheckUpdates}
                        disabled={updateState.status === 'checking'}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-zinc-100 text-zinc-800 hover:bg-zinc-200 dark:bg-white/[0.06] dark:text-zinc-200 dark:hover:bg-white/[0.12] transition-colors"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${updateState.status === 'checking' ? 'animate-spin' : ''}`}
                        />
                        Check Updates
                      </button>
                      {updateState.status === 'available' && !autoInstallUpdates && (
                        <button
                          type="button"
                          onClick={onDownloadUpdate}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white transition-colors"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Download
                        </button>
                      )}
                      {(updateState.status === 'downloaded' ||
                        updateState.status === 'deferred_busy') &&
                        !autoInstallUpdates && (
                        <button
                          type="button"
                          onClick={onInstallUpdate}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 dark:bg-emerald-400 dark:text-zinc-950 dark:hover:bg-emerald-300 transition-colors"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          {updateState.status === 'deferred_busy'
                            ? 'Retry Restart & Install'
                            : 'Restart & Install'}
                        </button>
                      )}
                    </div>
                  </div>

                  {updateState.status === 'downloading' && (
                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs text-zinc-500 dark:text-zinc-400 font-mono">
                        <span>Downloading release...</span>
                        <span>{updateState.progressPercent}%</span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-zinc-200 dark:bg-white/[0.08] overflow-hidden">
                        <div
                          className="h-full bg-zinc-900 dark:bg-zinc-100 transition-all"
                          style={{ width: `${updateState.progressPercent}%` }}
                        />
                      </div>
                    </div>
                  )}

                  <div className="divide-y divide-zinc-200/80 dark:divide-white/[0.07] border-y border-zinc-200/80 dark:border-white/[0.07]">
                    <div className="py-4 space-y-1 text-xs">
                      <div className="flex items-center justify-between text-zinc-500 dark:text-zinc-400">
                        <span>
                          Status:{' '}
                          <span className="font-mono text-zinc-800 dark:text-zinc-200">
                            {updateState.status}
                          </span>
                        </span>
                        {updateState.checkedAt && (
                          <span className="font-mono text-[11px] text-zinc-400 dark:text-zinc-500">
                            {updateState.checkedAt.slice(11, 19)} UTC
                          </span>
                        )}
                      </div>
                      {autoInstallUpdates &&
                      (updateState.status === 'available' ||
                        updateState.status === 'downloading' ||
                        updateState.status === 'downloaded' ||
                        updateState.status === 'deferred_busy') ? (
                        <p className="text-zinc-600 dark:text-zinc-300 leading-relaxed">
                          Installing automatically. No Download or Restart click is needed.
                        </p>
                      ) : null}
                      {updateState.error ? (
                        <p className="text-zinc-500 leading-relaxed">{updateState.error}</p>
                      ) : updateState.status === 'available' ||
                        updateState.status === 'downloaded' ||
                        updateState.status === 'deferred_busy' ? (
                        <div className="space-y-2">
                          <p className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                            What&apos;s new
                          </p>
                          <ul className="list-disc pl-4 space-y-1 text-zinc-600 dark:text-zinc-300 leading-relaxed">
                            {updateState.releaseNotes
                              .split('\n')
                              .map((line) => line.replace(/^[•\-*]\s*/, '').trim())
                              .filter(Boolean)
                              .map((line) => (
                                <li key={line}>{line}</li>
                              ))}
                          </ul>
                          {updateState.releaseUrl && (
                            <a
                              href={updateState.releaseUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                            >
                              Full release notes
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                      ) : (
                        <p className="text-zinc-500 leading-relaxed">{updateState.releaseNotes}</p>
                      )}
                    </div>

                    <div className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <label
                        htmlFor="release-channel"
                        className="text-xs font-medium text-zinc-800 dark:text-zinc-200"
                      >
                        Release Channel
                      </label>
                      <select
                        id="release-channel"
                        value={channel}
                        onChange={(e) => setChannel(e.target.value as 'stable' | 'beta')}
                        className="bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.09] rounded-lg px-3 py-1.5 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-zinc-400 dark:focus:border-white/25 sm:w-48"
                      >
                        <option value="stable" className="bg-white dark:bg-[#111114]">
                          Stable Releases
                        </option>
                        <option value="beta" className="bg-white dark:bg-[#111114]">
                          Beta Pre-Releases
                        </option>
                      </select>
                    </div>

                    <label className="py-4 flex items-center justify-between gap-4 cursor-pointer">
                      <div>
                        <span className="text-xs font-medium text-zinc-800 dark:text-zinc-200 block">
                          Check for Updates Automatically on Startup
                        </span>
                        <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          Detects new GitHub Releases at launch and notifies you in the console and tray without interrupting active tasks.
                        </span>
                      </div>
                      <input
                        type="checkbox"
                        checked={autoCheckOnStartup}
                        onChange={(e) => setAutoCheckOnStartup(e.target.checked)}
                        className="w-4 h-4 rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-zinc-100 shrink-0"
                      />
                    </label>

                    <label className="py-4 flex items-center justify-between gap-4 cursor-pointer">
                      <div>
                        <span className="text-xs font-medium text-zinc-800 dark:text-zinc-200 block">
                          Download and Install Updates Automatically
                        </span>
                        <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          When a newer Setup release is found, the packaged PC app downloads it and installs it without Download or Restart. Settings, pairing, and API keys stay in place. A running MCP task finishes first.
                        </span>
                      </div>
                      <input
                        type="checkbox"
                        checked={autoInstallUpdates}
                        onChange={(e) => setAutoInstallUpdates(e.target.checked)}
                        className="w-4 h-4 rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-zinc-100 shrink-0"
                      />
                    </label>

                    <label className="py-4 flex items-center justify-between gap-4 cursor-pointer">
                      <span className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                        Launch in System Tray at Windows Startup
                      </span>
                      <input
                        type="checkbox"
                        checked={launchAtStartup}
                        onChange={(e) => setLaunchAtStartup(e.target.checked)}
                        className="w-4 h-4 rounded border-zinc-300 dark:border-zinc-600 accent-zinc-900 dark:accent-zinc-100 shrink-0"
                      />
                    </label>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between gap-4 pt-2">
                <div className="text-xs text-emerald-600 dark:text-emerald-400">
                  {savedNotice ?? ''}
                </div>
                <button
                  type="submit"
                  className="px-4 py-1.5 text-xs font-medium rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white transition-colors"
                >
                  Save Settings
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

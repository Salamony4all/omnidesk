import { useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  Copy,
  EyeOff,
  Gauge,
  Home,
  KeyRound,
  LayoutGrid,
  Link2,
  LogOut,
  Minimize2,
  Monitor,
  Moon,
  OctagonX,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SkipBack,
  SkipForward,
  Smartphone,
  Sparkles,
  Sun,
  Trash2,
  Undo2,
  Volume1,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import type {
  AndroidPhoneKey,
  ChatSessionSummary,
  ControlTarget,
  CustomAutomation,
  GoogleTierPreference,
  InstalledBrowserOption,
  LiveThinkingLevel,
  LiveVoiceQuotaSnapshot,
  MediaControlAction,
  ProviderId,
  SafetyPolicy,
} from '../../../shared/types.ts';
import { maskApiKey } from '../../lib/standalone-storage.ts';
import { CustomAutomationsPanel } from '../CustomAutomationsPanel.tsx';
import { PWAInstallButton } from '../PWAInstallButton.tsx';

export interface PhoneRemoteModelOption {
  id: string;
  label: string;
  tags: string[];
}

export interface PhoneRemoteProviderSummary {
  id: ProviderId;
  name: string;
  badge: string;
  verified: boolean;
  configured: boolean;
  selectedModel: string;
  googleTierPreference?: GoogleTierPreference;
}

export interface PhoneControlsDrawerProps {
  controlsTab: 'quick' | 'automations' | 'session';
  onSelectTab: (tab: 'quick' | 'automations' | 'session') => void;
  activeControlTarget: ControlTarget;
  activeModel: string;
  hasBoot: boolean;
  activeLiveModel: string;
  liveOnly: boolean;
  onToggleLiveOnly: (nextAutoDelegate: boolean) => void;
  mediaBusy: boolean;
  mediaPlaying?: boolean;
  hardStopped: boolean;
  mediaFeedback: string | null;
  onSendMediaAction: (action: MediaControlAction, label: string) => void;
  onQuickPhoneKey: (key: AndroidPhoneKey, label: string) => void;
  onSwitchToPhoneOnly?: () => void;
  savedAutomations: CustomAutomation[];
  enabledAutomations: CustomAutomation[];
  onSaveAutomations: (next: CustomAutomation[]) => Promise<void>;
  onRunAutomation: (id: string) => Promise<{ ok: boolean; message: string }>;
  onFetchBrowsers: () => Promise<{
    phoneBrowsers: InstalledBrowserOption[];
    pcBrowsers: InstalledBrowserOption[];
  }>;
  modelMenuOpen: boolean;
  onToggleModelMenu: () => void;
  onOpenModelsFromQuick: () => void;
  remoteModels: PhoneRemoteModelOption[];
  remoteLiveModels: PhoneRemoteModelOption[];
  modelLoading: boolean;
  modelBusy: boolean;
  modelError: string | null;
  onSelectRemoteModel: (modelId: string) => void;
  onSelectRemoteLiveModel: (modelId: string) => void;
  activeSessionCode: string | null;
  copiedSessionCode: boolean;
  onCopySessionCode: (code: string) => void;
  transportLabel: string;
  isNativePhoneApp: boolean;
  onOpenNativeScreen?: () => void;
  reviving: boolean;
  reviveFeedback: string | null;
  onRevive: () => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onDisconnect: () => void;
  standaloneMode?: boolean;
  standaloneApiKey?: string;
  standaloneKeyBusy?: boolean;
  standaloneKeyFeedback?: string | null;
  onSaveStandaloneApiKey?: (key: string) => Promise<void>;
  standaloneThinkingLevel?: LiveThinkingLevel;
  onChangeStandaloneThinkingLevel?: (level: LiveThinkingLevel) => void;
  standaloneGoogleSearch?: boolean;
  onToggleStandaloneGoogleSearch?: (next: boolean) => void;
  standaloneProactiveVideo?: boolean;
  onToggleStandaloneProactiveVideo?: (next: boolean) => void;
  onConnectPc?: () => void;
  canClearChat?: boolean;
  onClearChat?: () => void;
  freshSessionPerTask?: boolean;
  onToggleFreshSessionPerTask?: (next: boolean) => void;
  liveQuota?: LiveVoiceQuotaSnapshot | null;
  onResetLiveQuota?: () => void;
  // Full PC parity controls
  activeProvider?: string;
  activeTier?: 'free' | 'billed' | 'auto';
  remoteProviders?: PhoneRemoteProviderSummary[];
  onSelectProvider?: (provider: ProviderId) => void;
  onSelectGoogleTier?: (tier: GoogleTierPreference) => void;
  liveOutputMuted?: boolean;
  onToggleLiveOutputMuted?: (next: boolean) => void;
  autoCompactSessions?: boolean;
  onToggleAutoCompactSessions?: (next: boolean) => void;
  safetyPolicy?: SafetyPolicy;
  onChangeSafetyPolicy?: (policy: SafetyPolicy) => void;
  hostPaused?: boolean;
  onTogglePauseHost?: () => void;
  onHardStop?: () => void;
  onResumeHardStop?: () => void;
  noVision?: boolean;
  onToggleNoVision?: (next: boolean) => void;
  sessions?: ChatSessionSummary[];
  activeSessionId?: string;
  onCreateSession?: () => void;
  onSwitchSession?: (id: string) => void;
  onCompactSession?: (id: string) => void;
  onDeleteSession?: (id: string) => void;
  displayedModel?: string;
  googleTierStandalone?: 'free' | 'billed';
  onChangeStandaloneTier?: (tier: 'free' | 'billed') => void;
}

export function PhoneControlsDrawer({
  controlsTab,
  onSelectTab,
  activeControlTarget,
  activeModel,
  hasBoot,
  activeLiveModel,
  liveOnly,
  onToggleLiveOnly,
  mediaBusy,
  mediaPlaying = false,
  hardStopped,
  mediaFeedback,
  onSendMediaAction,
  onQuickPhoneKey,
  onSwitchToPhoneOnly,
  savedAutomations,
  enabledAutomations,
  onSaveAutomations,
  onRunAutomation,
  onFetchBrowsers,
  modelMenuOpen,
  onToggleModelMenu,
  remoteModels,
  remoteLiveModels,
  modelLoading,
  modelBusy,
  modelError,
  onSelectRemoteModel,
  onSelectRemoteLiveModel,
  activeSessionCode,
  copiedSessionCode,
  onCopySessionCode,
  transportLabel,
  isNativePhoneApp,
  onOpenNativeScreen,
  reviving,
  reviveFeedback,
  onRevive,
  theme,
  onToggleTheme,
  onDisconnect,
  standaloneMode = false,
  standaloneApiKey = '',
  standaloneKeyBusy = false,
  standaloneKeyFeedback = null,
  onSaveStandaloneApiKey,
  standaloneThinkingLevel = 'minimal',
  onChangeStandaloneThinkingLevel,
  standaloneGoogleSearch = true,
  onToggleStandaloneGoogleSearch,
  standaloneProactiveVideo = false,
  onToggleStandaloneProactiveVideo,
  onConnectPc,
  canClearChat = false,
  onClearChat,
  freshSessionPerTask = true,
  onToggleFreshSessionPerTask,
  liveQuota = null,
  onResetLiveQuota,
  activeProvider,
  activeTier = 'free',
  remoteProviders = [],
  onSelectProvider,
  onSelectGoogleTier,
  liveOutputMuted = false,
  onToggleLiveOutputMuted,
  autoCompactSessions = true,
  onToggleAutoCompactSessions,
  safetyPolicy = 'confirm_risky',
  onChangeSafetyPolicy,
  hostPaused = false,
  onTogglePauseHost,
  onHardStop,
  onResumeHardStop,
  noVision = false,
  onToggleNoVision,
  sessions = [],
  activeSessionId = '',
  onCreateSession,
  onSwitchSession,
  onCompactSession,
  onDeleteSession,
  displayedModel,
  googleTierStandalone = 'free',
  onChangeStandaloneTier,
}: PhoneControlsDrawerProps) {
  const [keyDraft, setKeyDraft] = useState(standaloneApiKey);
  const [editingActions, setEditingActions] = useState(controlsTab === 'automations');

  useEffect(() => {
    setKeyDraft(standaloneApiKey);
  }, [standaloneApiKey]);

  useEffect(() => {
    if (controlsTab === 'automations') setEditingActions(true);
  }, [controlsTab]);

  return (
    <div
      data-testid="phone-session-bar"
      className="shrink-0 max-h-[76dvh] overflow-y-auto overscroll-contain border-b border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#0D0D10] px-4 py-3.5 text-xs"
    >
      <div className="divide-y divide-zinc-200/75 dark:divide-white/[0.07]">
        {/* Section 1: AI & Models */}
        <section className="pb-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              AI &amp; Models
            </h2>
            {liveQuota && (
              <div
                data-testid="phone-live-quota-meter"
                className={`inline-flex items-center gap-1.5 text-[11px] tabular-nums ${
                  liveQuota.modelExhausted || liveQuota.usedPercent >= 90
                    ? 'text-red-600 dark:text-red-400'
                    : liveQuota.usedPercent >= 70
                      ? 'text-amber-700 dark:text-amber-300'
                      : 'text-zinc-500 dark:text-zinc-400'
                }`}
              >
                <Gauge className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {liveQuota.modelExhausted
                    ? 'Live 4 limit reached'
                    : `Live 4 · ${liveQuota.remainingMinutes}/${liveQuota.dailyMinuteLimit}m`}
                </span>
                {onResetLiveQuota && (
                  <button
                    type="button"
                    data-testid="phone-reset-live-quota-btn"
                    onClick={onResetLiveQuota}
                    aria-label="Reset Live 4 credit meter"
                    title="Reset Live 4 credit meter"
                    className="p-1 rounded hover:bg-zinc-100 dark:hover:bg-white/[0.08]"
                  >
                    <RotateCcw className="w-3 h-3" />
                  </button>
                )}
              </div>
            )}
          </div>

          {standaloneMode && onSaveStandaloneApiKey && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void onSaveStandaloneApiKey(keyDraft);
              }}
              className="space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="standalone-gemini-key"
                  className="inline-flex items-center gap-1.5 text-[11px] font-medium text-zinc-700 dark:text-zinc-300"
                >
                  <KeyRound className="w-3.5 h-3.5 text-zinc-500" />
                  <span>Gemini API Key</span>
                </label>
                {standaloneApiKey && (
                  <span className="font-mono text-[10px] text-emerald-600 dark:text-emerald-400">
                    {maskApiKey(standaloneApiKey)}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  id="standalone-gemini-key"
                  data-testid="standalone-api-key-input"
                  type="password"
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  placeholder="AIza…"
                  value={keyDraft}
                  onChange={(e) => setKeyDraft(e.target.value)}
                  className="flex-1 min-w-0 min-h-[40px] px-3 rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.04] font-mono text-base sm:text-xs focus:outline-none focus:border-zinc-400 dark:focus:border-white/25"
                />
                <button
                  type="submit"
                  data-testid="standalone-api-key-save-btn"
                  disabled={standaloneKeyBusy}
                  className="min-h-[40px] px-3.5 rounded-xl bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 text-xs font-medium disabled:opacity-50 inline-flex items-center gap-1.5 shrink-0"
                >
                  {standaloneKeyBusy && <RefreshCw className="w-3 h-3 animate-spin" />}
                  Save
                </button>
              </div>
              {standaloneKeyFeedback && (
                <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  {standaloneKeyFeedback}
                </div>
              )}
            </form>
          )}

          {/* Provider Switcher Pills (paired) */}
          {!standaloneMode && remoteProviders.length > 0 && onSelectProvider && (
            <div
              data-testid="phone-provider-switcher"
              className="grid grid-cols-6 gap-1"
            >
              {remoteProviders.map((prov) => {
                const selected = prov.id === activeProvider;
                return (
                  <button
                    key={prov.id}
                    type="button"
                    disabled={modelBusy}
                    aria-pressed={selected}
                    title={prov.name}
                    onClick={() => onSelectProvider(prov.id)}
                    className={`relative min-h-[32px] rounded-lg font-mono text-[10.5px] font-semibold border transition-colors ${
                      selected
                        ? 'bg-zinc-900 text-white border-zinc-900 dark:bg-zinc-100 dark:text-zinc-950 dark:border-zinc-100'
                        : 'border-zinc-200/80 dark:border-white/[0.1] bg-zinc-50/70 dark:bg-white/[0.03] text-zinc-600 dark:text-zinc-300'
                    }`}
                  >
                    {prov.badge}
                    {prov.configured && (
                      <span
                        className="absolute top-1 right-1 w-1 h-1 rounded-full bg-emerald-500"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {/* Google Tier Toggle (Free / Billed) */}
          {(standaloneMode ? Boolean(onChangeStandaloneTier) : activeProvider === 'google' && Boolean(onSelectGoogleTier)) && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Gemini Tier
              </span>
              <div
                role="group"
                aria-label="Gemini billing tier"
                data-testid="phone-google-tier-toggle"
                className="inline-flex items-center rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.04] p-0.5"
              >
                {(['free', 'billed'] as const).map((tier) => {
                  const active = standaloneMode
                    ? googleTierStandalone === tier
                    : activeTier === tier;
                  return (
                    <button
                      key={tier}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        if (standaloneMode) onChangeStandaloneTier?.(tier);
                        else onSelectGoogleTier?.(tier);
                      }}
                      className={`min-h-[28px] px-2.5 rounded-md text-[11px] font-medium capitalize transition-colors ${
                        active
                          ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                          : 'text-zinc-500 dark:text-zinc-400'
                      }`}
                    >
                      {tier}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Unified Agent Model + Live Only Toggle */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="remote-model-btn"
              aria-expanded={modelMenuOpen}
              aria-haspopup="listbox"
              disabled={!hasBoot}
              onClick={onToggleModelMenu}
              className="flex-1 min-w-0 min-h-[40px] inline-flex items-center justify-between gap-2 rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-zinc-50/70 dark:bg-white/[0.03] px-3 text-left disabled:opacity-60"
            >
              <span className="font-mono text-xs text-zinc-900 dark:text-zinc-100 truncate">
                {hasBoot
                  ? displayedModel || activeModel || (liveOnly ? activeLiveModel : 'Choose model')
                  : 'Connecting…'}
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 shrink-0 text-zinc-400 transition-transform ${
                  modelMenuOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            <button
              type="button"
              data-testid="phone-quick-live-only-toggle"
              aria-pressed={liveOnly}
              aria-label="Gemini Live Only"
              onClick={() => onToggleLiveOnly(liveOnly)}
              className={`min-h-[40px] inline-flex items-center gap-1 rounded-xl border px-3 text-xs font-medium shrink-0 transition-colors ${
                liveOnly
                  ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                  : 'border-zinc-200 dark:border-white/[0.1] bg-zinc-50/70 dark:bg-white/[0.03] text-zinc-700 dark:text-zinc-300'
              }`}
            >
              <Zap className="w-3.5 h-3.5 shrink-0" />
              <span>{liveOnly ? 'Live Only' : 'Hybrid'}</span>
            </button>
          </div>

          {modelMenuOpen && (
            <div
              data-testid="remote-model-menu"
              className="rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/60 dark:bg-[#141418] max-h-[30vh] overflow-y-auto"
            >
              {modelError && (
                <div className="px-3 py-2 text-[11px] text-red-600 dark:text-red-400">
                  {modelError}
                </div>
              )}
              {modelLoading ? (
                <div className="px-3 py-2.5 text-xs text-zinc-500">Loading models…</div>
              ) : (
                <div className="divide-y divide-zinc-100 dark:divide-white/[0.05]" role="listbox">
                  {remoteModels.map((model) => {
                    const selected = model.id === activeModel;
                    return (
                      <button
                        key={model.id}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        data-testid={`remote-model-option-${model.id}`}
                        disabled={modelBusy}
                        onClick={() => onSelectRemoteModel(model.id)}
                        className={`w-full min-h-[38px] px-3 py-2 text-left text-xs flex items-center justify-between gap-2 ${
                          selected
                            ? 'bg-zinc-200/70 text-zinc-950 dark:bg-white/[0.1] dark:text-white font-medium'
                            : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-white/[0.05]'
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

          {remoteLiveModels.length > 0 && (
            <div
              data-testid="remote-live-models-section"
              className="rounded-xl border border-zinc-200/75 dark:border-white/[0.08] overflow-hidden"
            >
              <div className="px-3 py-1.5 text-[11px] font-medium text-zinc-500 dark:text-zinc-400 border-b border-zinc-100 dark:border-white/[0.06] flex items-center justify-between gap-2">
                <span>Live Voice Model</span>
                <span className="font-mono text-zinc-700 dark:text-zinc-300 truncate">
                  {activeLiveModel}
                </span>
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
                      onClick={() => onSelectRemoteLiveModel(model.id)}
                      className={`w-full min-h-[36px] px-3 py-1.5 text-left text-xs flex items-center justify-between gap-2 ${
                        selected
                          ? 'bg-zinc-100 text-zinc-950 dark:bg-white/[0.08] dark:text-white font-medium'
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

          {/* Session & Live Intelligence Toggles (Paired & Standalone) */}
          <div className="space-y-1.5 pt-0.5">
            {onToggleFreshSessionPerTask && (
              <label
                htmlFor="phone-fresh-session-per-task"
                className="flex items-center justify-between gap-2 py-1 cursor-pointer"
              >
                <span className="inline-flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300">
                  <Sparkles className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                  Fresh session per task
                </span>
                <input
                  id="phone-fresh-session-per-task"
                  data-testid="phone-fresh-session-toggle"
                  type="checkbox"
                  checked={freshSessionPerTask}
                  onChange={(e) => onToggleFreshSessionPerTask(e.target.checked)}
                  className="w-4 h-4 accent-zinc-900 dark:accent-zinc-100 shrink-0"
                />
              </label>
            )}

            {!standaloneMode && onToggleAutoCompactSessions && (
              <label
                htmlFor="phone-auto-compact-sessions"
                className="flex items-center justify-between gap-2 py-1 cursor-pointer"
              >
                <span className="inline-flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300">
                  <Minimize2 className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                  Auto-compact sessions
                </span>
                <input
                  id="phone-auto-compact-sessions"
                  type="checkbox"
                  checked={autoCompactSessions}
                  onChange={(e) => onToggleAutoCompactSessions(e.target.checked)}
                  className="w-4 h-4 accent-zinc-900 dark:accent-zinc-100 shrink-0"
                />
              </label>
            )}

            {onToggleLiveOutputMuted && (
              <label
                htmlFor="phone-live-output-muted"
                className="flex items-center justify-between gap-2 py-1 cursor-pointer"
              >
                <span className="inline-flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300">
                  {liveOutputMuted ? (
                    <VolumeX className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  ) : (
                    <Volume2 className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                  )}
                  Mute AI voice output
                </span>
                <input
                  id="phone-live-output-muted"
                  type="checkbox"
                  checked={liveOutputMuted}
                  onChange={(e) => onToggleLiveOutputMuted(e.target.checked)}
                  className="w-4 h-4 accent-zinc-900 dark:accent-zinc-100 shrink-0"
                />
              </label>
            )}

            {(onChangeStandaloneThinkingLevel || onToggleStandaloneGoogleSearch || onToggleStandaloneProactiveVideo) && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                {onChangeStandaloneThinkingLevel && (
                  <div className="flex items-center gap-2">
                    <label
                      htmlFor="standalone-live-thinking"
                      className="text-[11px] text-zinc-500 dark:text-zinc-400"
                    >
                      Thinking
                    </label>
                    <select
                      id="standalone-live-thinking"
                      value={standaloneThinkingLevel}
                      onChange={(e) =>
                        onChangeStandaloneThinkingLevel(e.target.value as LiveThinkingLevel)
                      }
                      className="rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.04] px-2 py-1 text-[11px] text-zinc-900 dark:text-zinc-100"
                    >
                      <option value="minimal">Minimal</option>
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                    </select>
                  </div>
                )}
                <div className="flex items-center gap-3">
                  {onToggleStandaloneGoogleSearch && (
                    <label
                      htmlFor="standalone-live-search"
                      className="inline-flex items-center gap-1.5 text-[11px] text-zinc-700 dark:text-zinc-300 cursor-pointer"
                    >
                      <input
                        id="standalone-live-search"
                        type="checkbox"
                        checked={standaloneGoogleSearch}
                        onChange={(e) => onToggleStandaloneGoogleSearch(e.target.checked)}
                        className="w-3.5 h-3.5 accent-zinc-900 dark:accent-zinc-100"
                      />
                      Web Search
                    </label>
                  )}
                  {onToggleStandaloneProactiveVideo && (
                    <label
                      htmlFor="standalone-live-watch"
                      className="inline-flex items-center gap-1.5 text-[11px] text-zinc-700 dark:text-zinc-300 cursor-pointer"
                    >
                      <input
                        id="standalone-live-watch"
                        type="checkbox"
                        checked={standaloneProactiveVideo}
                        onChange={(e) => onToggleStandaloneProactiveVideo(e.target.checked)}
                        className="w-3.5 h-3.5 accent-zinc-900 dark:accent-zinc-100"
                      />
                      Watch
                    </label>
                  )}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Synced Sessions Section (Paired Mode) */}
        {!standaloneMode && onCreateSession && (
          <section data-testid="phone-sessions-section" className="py-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                Sessions
              </h2>
              <div className="flex items-center gap-1">
                {onCompactSession && activeSessionId && (
                  <button
                    type="button"
                    onClick={() => onCompactSession(activeSessionId)}
                    className="min-h-[28px] inline-flex items-center gap-1 px-2 rounded-lg border border-zinc-200 dark:border-white/[0.1] text-[11px] text-zinc-600 dark:text-zinc-300"
                  >
                    <Minimize2 className="w-3 h-3" />
                    Compact
                  </button>
                )}
                <button
                  type="button"
                  data-testid="phone-new-session-btn"
                  onClick={onCreateSession}
                  className="min-h-[28px] inline-flex items-center gap-1 px-2 rounded-lg bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 text-[11px] font-medium"
                >
                  <Plus className="w-3 h-3" />
                  New
                </button>
              </div>
            </div>
            {sessions.length > 0 && (
              <div className="max-h-28 overflow-y-auto space-y-1 pr-0.5">
                {sessions.slice(0, 8).map((s) => {
                  const isActive = s.id === activeSessionId;
                  return (
                    <div
                      key={s.id}
                      className={`flex items-center justify-between gap-1.5 rounded-lg px-2 py-1 text-[11px] ${
                        isActive
                          ? 'bg-zinc-100 dark:bg-white/[0.08] font-medium text-zinc-950 dark:text-white'
                          : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-50 dark:hover:bg-white/[0.04]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSwitchSession?.(s.id)}
                        className="flex-1 min-w-0 text-left truncate"
                      >
                        {s.title}
                      </button>
                      <span className="text-[10px] font-mono opacity-60 shrink-0">
                        {s.messageCount}
                      </span>
                      {sessions.length > 1 && onDeleteSession && (
                        <button
                          type="button"
                          aria-label={`Delete ${s.title}`}
                          onClick={() => onDeleteSession(s.id)}
                          className="p-0.5 text-zinc-400 hover:text-red-500 shrink-0"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* Safety & PC Controls (Paired Mode) */}
        {!standaloneMode && onChangeSafetyPolicy && (
          <section data-testid="phone-safety-section" className="py-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 inline-flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-zinc-500" />
                Safety &amp; Control
              </h2>
              <select
                aria-label="Automation safety policy"
                data-testid="phone-safety-policy-select"
                value={safetyPolicy}
                onChange={(e) => onChangeSafetyPolicy(e.target.value as SafetyPolicy)}
                className="rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.04] px-2 py-1 text-[11px] font-medium text-zinc-900 dark:text-zinc-100 outline-none"
              >
                <option value="full" className="bg-white dark:bg-[#111114]">Full access</option>
                <option value="confirm_risky" className="bg-white dark:bg-[#111114]">Confirm risky</option>
                <option value="guide" className="bg-white dark:bg-[#111114]">Guide only</option>
                <option value="dry_run" className="bg-white dark:bg-[#111114]">Dry run</option>
                <option value="read_only" className="bg-white dark:bg-[#111114]">Read only</option>
              </select>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {onTogglePauseHost && (
                <button
                  type="button"
                  data-testid="phone-pause-host-btn"
                  onClick={onTogglePauseHost}
                  className={`min-h-[36px] inline-flex items-center justify-center gap-1 rounded-xl border text-[11px] font-medium ${
                    hostPaused
                      ? 'border-amber-400/50 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200'
                      : 'border-zinc-200 dark:border-white/[0.1] bg-zinc-50/70 dark:bg-white/[0.03] text-zinc-700 dark:text-zinc-200'
                  }`}
                >
                  {hostPaused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                  {hostPaused ? 'Resume AI' : 'Pause AI'}
                </button>
              )}
              {(onHardStop || onResumeHardStop) && (
                <button
                  type="button"
                  data-testid="phone-hard-stop-btn"
                  onClick={() => {
                    if (hardStopped) onResumeHardStop?.();
                    else onHardStop?.();
                  }}
                  className={`min-h-[36px] inline-flex items-center justify-center gap-1 rounded-xl border text-[11px] font-medium ${
                    hardStopped
                      ? 'border-emerald-500/40 bg-emerald-600 text-white'
                      : 'border-red-200 dark:border-red-500/30 text-red-600 dark:text-red-400'
                  }`}
                >
                  {hardStopped ? <Play className="w-3 h-3" /> : <OctagonX className="w-3 h-3" />}
                  {hardStopped ? 'Clear Stop' : 'Hard Stop'}
                </button>
              )}
              {onToggleNoVision && (
                <button
                  type="button"
                  aria-pressed={noVision}
                  onClick={() => onToggleNoVision(!noVision)}
                  className={`min-h-[36px] inline-flex items-center justify-center gap-1 rounded-xl border text-[11px] font-medium ${
                    noVision
                      ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                      : 'border-zinc-200 dark:border-white/[0.1] bg-zinc-50/70 dark:bg-white/[0.03] text-zinc-700 dark:text-zinc-200'
                  }`}
                >
                  <EyeOff className="w-3 h-3" />
                  {noVision ? 'Blind On' : 'No Vision'}
                </button>
              )}
            </div>
          </section>
        )}

        {/* Section 2: Quick Device Controls (Media & Phone Keys) */}
        <section className="py-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              {activeControlTarget === 'phone' ? 'Phone Controls' : 'PC Media'}
            </h2>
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
              onClick={() => onSendMediaAction('previous', 'Previous')}
              aria-label="Previous track"
              className="min-h-[40px] inline-flex items-center justify-center rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-zinc-50/70 dark:bg-white/[0.03] text-zinc-700 dark:text-zinc-200 active:scale-95 disabled:opacity-40 transition-all"
            >
              <SkipBack className="w-4 h-4" />
            </button>
            <button
              type="button"
              data-testid="phone-media-play-pause-btn"
              data-playing={mediaPlaying ? 'true' : 'false'}
              aria-pressed={Boolean(mediaPlaying)}
              disabled={mediaBusy || hardStopped}
              onClick={() => onSendMediaAction('play_pause', mediaPlaying ? 'Pause' : 'Play')}
              aria-label={mediaPlaying ? 'Pause media' : 'Play media'}
              className="min-h-[40px] inline-flex items-center justify-center rounded-xl bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 active:scale-95 disabled:opacity-40 transition-all"
            >
              {mediaPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            </button>
            <button
              type="button"
              disabled={mediaBusy || hardStopped}
              onClick={() => onSendMediaAction('next', 'Next')}
              aria-label="Next track"
              className="min-h-[40px] inline-flex items-center justify-center rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-zinc-50/70 dark:bg-white/[0.03] text-zinc-700 dark:text-zinc-200 active:scale-95 disabled:opacity-40 transition-all"
            >
              <SkipForward className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={mediaBusy || hardStopped}
              onClick={() => onSendMediaAction('volume_mute', 'Mute')}
              aria-label="Toggle mute"
              className="min-h-[40px] inline-flex items-center justify-center rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-zinc-50/70 dark:bg-white/[0.03] text-zinc-700 dark:text-zinc-200 active:scale-95 disabled:opacity-40 transition-all"
            >
              <VolumeX className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={mediaBusy || hardStopped}
              onClick={() => onSendMediaAction('volume_down', 'Volume Down')}
              aria-label="Volume down"
              className="min-h-[40px] inline-flex items-center justify-center rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-zinc-50/70 dark:bg-white/[0.03] text-zinc-700 dark:text-zinc-200 active:scale-95 disabled:opacity-40 transition-all"
            >
              <Volume1 className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={mediaBusy || hardStopped}
              onClick={() => onSendMediaAction('volume_up', 'Volume Up')}
              aria-label="Volume up"
              className="min-h-[40px] inline-flex items-center justify-center rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-zinc-50/70 dark:bg-white/[0.03] text-zinc-700 dark:text-zinc-200 active:scale-95 disabled:opacity-40 transition-all"
            >
              <Volume2 className="w-4 h-4" />
            </button>
          </div>

          {activeControlTarget === 'phone' && (
            <div aria-label="Phone Keys" className="grid grid-cols-4 gap-1.5">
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
                  onClick={() => onQuickPhoneKey(keyCode, label)}
                  className="min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-zinc-50/70 dark:bg-white/[0.03] text-[11px] font-medium text-zinc-700 dark:text-zinc-200 disabled:opacity-40"
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  {label}
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Section 3: Custom Actions */}
        <section className="py-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              Custom Actions
            </h2>
            <button
              type="button"
              onClick={() => {
                const next = !editingActions;
                setEditingActions(next);
                onSelectTab(next ? 'automations' : 'quick');
              }}
              className="text-[11px] font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-white"
            >
              {editingActions ? 'Done' : 'Manage'}
            </button>
          </div>

          {editingActions ? (
            <CustomAutomationsPanel
              compact
              phoneOnly={standaloneMode}
              automations={savedAutomations}
              onChange={onSaveAutomations}
              onRunAutomation={onRunAutomation}
              onFetchBrowsers={onFetchBrowsers}
            />
          ) : enabledAutomations.length === 0 ? (
            <button
              type="button"
              onClick={() => setEditingActions(true)}
              className="w-full min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-dashed border-zinc-300 dark:border-white/[0.15] text-xs text-zinc-500 hover:text-zinc-900 dark:hover:text-white transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Custom Action
            </button>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {enabledAutomations.map((auto) => (
                <button
                  key={auto.id}
                  type="button"
                  disabled={hardStopped}
                  onClick={() => void onRunAutomation(auto.id)}
                  className="min-h-[36px] inline-flex items-center gap-1.5 px-3 rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-zinc-50/70 dark:bg-white/[0.03] text-xs font-medium text-zinc-800 dark:text-zinc-100 disabled:opacity-40"
                >
                  <Play className="w-3 h-3 text-zinc-500 shrink-0" />
                  <span className="truncate max-w-[180px]">{auto.name}</span>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Section 4: Connection & App */}
        <section className="pt-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {standaloneMode ? (
              <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Standalone · PC optional
              </span>
            ) : (
              <div className="flex items-center gap-1.5 min-w-0">
                <KeyRound className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                <span
                  data-testid="phone-session-code"
                  className="font-mono text-xs font-semibold tracking-wider text-zinc-900 dark:text-zinc-100"
                >
                  {activeSessionCode || '—'}
                </span>
                {activeSessionCode && (
                  <button
                    type="button"
                    onClick={() => onCopySessionCode(activeSessionCode)}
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
                <span className="text-[11px] text-zinc-500">· {transportLabel}</span>
              </div>
            )}

            <div className="flex items-center gap-1.5 flex-wrap">
              {!isNativePhoneApp && <PWAInstallButton compact />}

              {canClearChat && onClearChat && (
                <button
                  type="button"
                  data-testid={
                    standaloneMode ? 'standalone-clear-chat-btn' : 'phone-quick-clear-chat-btn'
                  }
                  onClick={onClearChat}
                  className="min-h-[34px] inline-flex items-center gap-1 px-2.5 rounded-lg border border-zinc-200 dark:border-white/[0.1] text-[11px] font-medium text-zinc-700 hover:text-red-600 dark:text-zinc-300 dark:hover:text-red-400"
                >
                  <Trash2 className="w-3 h-3" />
                  Clear Chat
                </button>
              )}

              {standaloneMode && onConnectPc && (
                <button
                  type="button"
                  data-testid="standalone-connect-pc-btn"
                  onClick={onConnectPc}
                  className="min-h-[34px] inline-flex items-center gap-1 px-2.5 rounded-lg border border-zinc-200 dark:border-white/[0.1] text-[11px] font-medium text-zinc-800 dark:text-zinc-200"
                >
                  <Link2 className="w-3 h-3" />
                  Connect PC
                </button>
              )}

              {!standaloneMode && onOpenNativeScreen && (
                <button
                  type="button"
                  data-testid="phone-native-screen-btn"
                  onClick={onOpenNativeScreen}
                  className="min-h-[34px] inline-flex items-center gap-1 px-2.5 rounded-lg border border-zinc-200 dark:border-white/[0.1] text-[11px] font-medium"
                >
                  <Monitor className="w-3 h-3" />
                  Native
                </button>
              )}

              {!standaloneMode && onSwitchToPhoneOnly && (
                <button
                  type="button"
                  data-testid="phone-drawer-standalone-btn"
                  onClick={onSwitchToPhoneOnly}
                  className="min-h-[34px] inline-flex items-center gap-1 px-2.5 rounded-lg border border-teal-300/80 dark:border-teal-500/35 bg-teal-50/70 dark:bg-teal-500/10 text-[11px] font-medium text-teal-800 dark:text-teal-200"
                >
                  <Smartphone className="w-3 h-3" />
                  Phone Only
                </button>
              )}

              {!standaloneMode && (
                <button
                  type="button"
                  data-testid="phone-revive-btn"
                  disabled={reviving}
                  onClick={onRevive}
                  className="min-h-[34px] inline-flex items-center gap-1 px-2.5 rounded-lg border border-zinc-200 dark:border-white/[0.1] text-[11px] font-medium disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${reviving ? 'animate-spin' : ''}`} />
                  {reviving ? 'Reviving…' : reviveFeedback || 'Reconnect'}
                </button>
              )}

              <div
                role="group"
                aria-label="Theme appearance"
                className="inline-flex items-center rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.04] p-0.5"
              >
                <button
                  type="button"
                  aria-pressed={theme === 'light'}
                  aria-label="Light mode"
                  onClick={() => {
                    if (theme !== 'light') onToggleTheme();
                  }}
                  className={`min-h-[30px] inline-flex items-center gap-1 px-2 rounded-md text-[11px] font-medium transition-colors ${
                    theme === 'light'
                      ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                      : 'text-zinc-500 dark:text-zinc-400'
                  }`}
                >
                  <Sun className="w-3 h-3" />
                  <span>Light</span>
                </button>
                <button
                  type="button"
                  aria-pressed={theme === 'dark'}
                  aria-label="Dark mode"
                  onClick={() => {
                    if (theme !== 'dark') onToggleTheme();
                  }}
                  className={`min-h-[30px] inline-flex items-center gap-1 px-2 rounded-md text-[11px] font-medium transition-colors ${
                    theme === 'dark'
                      ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                      : 'text-zinc-500 dark:text-zinc-400'
                  }`}
                >
                  <Moon className="w-3 h-3" />
                  <span>Dark</span>
                </button>
              </div>

              {!standaloneMode && (
                <button
                  type="button"
                  onClick={onDisconnect}
                  aria-label="Disconnect phone remote"
                  className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg border border-red-200/80 dark:border-red-500/30 text-red-600 dark:text-red-400"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

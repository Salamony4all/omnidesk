import { useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  Copy,
  Home,
  KeyRound,
  LayoutGrid,
  Link2,
  LogOut,
  Monitor,
  Moon,
  Play,
  Plus,
  RefreshCw,
  SkipBack,
  SkipForward,
  Sun,
  Undo2,
  Volume1,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import type {
  AndroidPhoneKey,
  ControlTarget,
  CustomAutomation,
  InstalledBrowserOption,
  LiveThinkingLevel,
  MediaControlAction,
} from '../../../shared/types.ts';
import { maskApiKey } from '../../lib/standalone-storage.ts';
import { CustomAutomationsPanel } from '../CustomAutomationsPanel.tsx';
import { PWAInstallButton } from '../PWAInstallButton.tsx';

export interface PhoneRemoteModelOption {
  id: string;
  label: string;
  tags: string[];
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
  hardStopped: boolean;
  mediaFeedback: string | null;
  onSendMediaAction: (action: MediaControlAction, label: string) => void;
  onQuickPhoneKey: (key: AndroidPhoneKey, label: string) => void;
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
  hardStopped,
  mediaFeedback,
  onSendMediaAction,
  onQuickPhoneKey,
  savedAutomations,
  enabledAutomations,
  onSaveAutomations,
  onRunAutomation,
  onFetchBrowsers,
  modelMenuOpen,
  onToggleModelMenu,
  onOpenModelsFromQuick,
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
}: PhoneControlsDrawerProps) {
  const [keyDraft, setKeyDraft] = useState(standaloneApiKey);
  useEffect(() => {
    setKeyDraft(standaloneApiKey);
  }, [standaloneApiKey]);
  return (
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
              onClick={() => onSelectTab(tabId)}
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
              onClick={onOpenModelsFromQuick}
              className="flex-1 min-w-0 min-h-[36px] inline-flex items-center justify-between gap-2 rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-[#141418] px-2.5 text-left"
            >
              <span className="font-mono text-[11px] font-medium text-zinc-900 dark:text-zinc-100 truncate">
                {liveOnly
                  ? activeLiveModel || activeModel || 'gemini-4-live'
                  : activeModel || 'AI Model'}
              </span>
              <ChevronDown className="w-3.5 h-3.5 shrink-0 text-zinc-400" />
            </button>
            <button
              type="button"
              data-testid="phone-quick-live-only-toggle"
              aria-pressed={liveOnly}
              onClick={() => onToggleLiveOnly(liveOnly)}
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
                onClick={() => onSendMediaAction('previous', 'Previous')}
                aria-label="Previous track"
                className="min-h-[40px] inline-flex items-center justify-center rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-[#141418] text-zinc-700 dark:text-zinc-200 active:scale-95 disabled:opacity-40 transition-all"
              >
                <SkipBack className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={mediaBusy || hardStopped}
                onClick={() => onSendMediaAction('play_pause', 'Play / Pause')}
                aria-label="Play or pause media"
                className="min-h-[40px] inline-flex items-center justify-center rounded-xl bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 active:scale-95 disabled:opacity-40 transition-all"
              >
                <Play className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={mediaBusy || hardStopped}
                onClick={() => onSendMediaAction('next', 'Next')}
                aria-label="Next track"
                className="min-h-[40px] inline-flex items-center justify-center rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-[#141418] text-zinc-700 dark:text-zinc-200 active:scale-95 disabled:opacity-40 transition-all"
              >
                <SkipForward className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={mediaBusy || hardStopped}
                onClick={() => onSendMediaAction('volume_mute', 'Mute')}
                aria-label="Toggle mute"
                className="min-h-[40px] inline-flex items-center justify-center rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-[#141418] text-zinc-700 dark:text-zinc-200 active:scale-95 disabled:opacity-40 transition-all"
              >
                <VolumeX className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={mediaBusy || hardStopped}
                onClick={() => onSendMediaAction('volume_down', 'Volume Down')}
                aria-label="Volume down"
                className="min-h-[40px] inline-flex items-center justify-center rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-[#141418] text-zinc-700 dark:text-zinc-200 active:scale-95 disabled:opacity-40 transition-all"
              >
                <Volume1 className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={mediaBusy || hardStopped}
                onClick={() => onSendMediaAction('volume_up', 'Volume Up')}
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
                    onClick={() => onQuickPhoneKey(keyCode, label)}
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
                onClick={() => onSelectTab('automations')}
                className="text-[11px] font-medium text-teal-700 dark:text-teal-400 hover:underline"
              >
                Edit
              </button>
            </div>
            {enabledAutomations.length === 0 ? (
              <button
                type="button"
                onClick={() => onSelectTab('automations')}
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
                    onClick={() => void onRunAutomation(auto.id)}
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
          phoneOnly={standaloneMode}
          automations={savedAutomations}
          onChange={onSaveAutomations}
          onRunAutomation={onRunAutomation}
          onFetchBrowsers={onFetchBrowsers}
        />
      )}

      {controlsTab === 'session' && (
        <div className="space-y-2.5">
          {standaloneMode && onSaveStandaloneApiKey && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void onSaveStandaloneApiKey(keyDraft);
              }}
              className="rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#141418] p-2.5 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="standalone-gemini-key"
                  className="inline-flex items-center gap-1.5 text-[11px] font-medium text-zinc-800 dark:text-zinc-200"
                >
                  <KeyRound className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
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
                  className="flex-1 min-w-0 min-h-[38px] px-2.5 rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.04] font-mono text-base sm:text-xs focus:outline-none focus:border-teal-500"
                />
                <button
                  type="submit"
                  data-testid="standalone-api-key-save-btn"
                  disabled={standaloneKeyBusy}
                  className="min-h-[38px] px-3 rounded-lg bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 text-xs font-semibold disabled:opacity-50 inline-flex items-center gap-1.5 shrink-0"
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
          <label
            htmlFor="remote-live-auto-delegate"
            className="flex items-center justify-between gap-2 rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#141418] px-3 py-2 cursor-pointer"
          >
            <div className="inline-flex items-center gap-2 min-w-0">
              <Zap
                className={`w-3.5 h-3.5 shrink-0 ${
                  liveOnly ? 'text-sky-600 dark:text-sky-400' : 'text-zinc-400'
                }`}
              />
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
              onChange={(e) => onToggleLiveOnly(!e.target.checked)}
              className="w-4 h-4 accent-sky-600 shrink-0"
            />
          </label>

          {standaloneMode && (
            <div className="rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#141418] px-3 py-2 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="standalone-live-thinking"
                  className="text-xs font-medium text-zinc-800 dark:text-zinc-200"
                >
                  Live Thinking
                </label>
                <select
                  id="standalone-live-thinking"
                  value={standaloneThinkingLevel}
                  onChange={(e) =>
                    onChangeStandaloneThinkingLevel?.(e.target.value as LiveThinkingLevel)
                  }
                  className="rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-[#0B0B0D] px-2 py-1 text-[11px] text-zinc-900 dark:text-zinc-100"
                >
                  <option value="minimal">Minimal (&lt;1s)</option>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                </select>
              </div>
              <div className="flex items-center justify-between gap-3 pt-1 border-t border-zinc-100 dark:border-white/[0.06]">
                <label
                  htmlFor="standalone-live-search"
                  className="inline-flex items-center gap-1.5 text-[11px] text-zinc-700 dark:text-zinc-300 cursor-pointer"
                >
                  <input
                    id="standalone-live-search"
                    type="checkbox"
                    checked={standaloneGoogleSearch}
                    onChange={(e) => onToggleStandaloneGoogleSearch?.(e.target.checked)}
                    className="w-3.5 h-3.5 accent-sky-600"
                  />
                  Live Web Search
                </label>
                <label
                  htmlFor="standalone-live-watch"
                  className="inline-flex items-center gap-1.5 text-[11px] text-zinc-700 dark:text-zinc-300 cursor-pointer"
                >
                  <input
                    id="standalone-live-watch"
                    type="checkbox"
                    checked={standaloneProactiveVideo}
                    onChange={(e) => onToggleStandaloneProactiveVideo?.(e.target.checked)}
                    className="w-3.5 h-3.5 accent-violet-600"
                  />
                  Proactive Watch
                </label>
              </div>
            </div>
          )}

          {/* 2. Agent Model selector + collapsible list */}
          <button
            type="button"
            data-testid="remote-model-btn"
            aria-expanded={modelMenuOpen}
            aria-haspopup="listbox"
            disabled={!hasBoot}
            onClick={onToggleModelMenu}
            className="w-full min-h-[38px] inline-flex items-center justify-between gap-2 rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-[#141418] px-3 text-left disabled:opacity-60"
          >
            <span className="min-w-0 truncate flex items-center gap-2">
              <span className="text-[11px] text-zinc-500 shrink-0">Agent</span>
              <span className="font-mono text-xs text-zinc-900 dark:text-zinc-100 truncate">
                {hasBoot ? activeModel || 'Choose model' : 'Connecting…'}
              </span>
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 shrink-0 text-zinc-400 transition-transform ${
                modelMenuOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {modelMenuOpen && (
            <div
              data-testid="remote-model-menu"
              className="rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#141418] max-h-[34vh] overflow-y-auto"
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
                <span className="font-mono normal-case text-zinc-500 truncate">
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
          {standaloneMode ? (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <div className="flex items-center gap-1.5 min-w-0 text-[11px] text-zinc-500">
                <span className="w-1.5 h-1.5 rounded-full bg-teal-500 shrink-0" />
                <span>Standalone · PC optional</span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {!isNativePhoneApp && <PWAInstallButton compact />}
                {canClearChat && onClearChat && (
                  <button
                    type="button"
                    data-testid="standalone-clear-chat-btn"
                    onClick={onClearChat}
                    className="min-h-[32px] inline-flex items-center gap-1 px-2.5 rounded-lg border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-white/[0.05] text-[11px] font-medium text-zinc-700 dark:text-zinc-300"
                  >
                    Clear Chat
                  </button>
                )}
                {onConnectPc && (
                  <button
                    type="button"
                    data-testid="standalone-connect-pc-btn"
                    onClick={onConnectPc}
                    className="min-h-[32px] inline-flex items-center gap-1 px-2.5 rounded-lg border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-white/[0.05] text-[11px] font-medium"
                  >
                    <Link2 className="w-3 h-3" />
                    Connect PC
                  </button>
                )}
                <button
                  type="button"
                  onClick={onToggleTheme}
                  aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                  className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-lg border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-white/[0.05] text-zinc-600 dark:text-zinc-300"
                >
                  {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
          ) : (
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

              <div className="flex items-center gap-1.5 flex-wrap">
                {!isNativePhoneApp && <PWAInstallButton compact />}
                {onOpenNativeScreen && (
                  <button
                    type="button"
                    data-testid="phone-native-screen-btn"
                    onClick={onOpenNativeScreen}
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
                  onClick={onRevive}
                  className="min-h-[32px] inline-flex items-center gap-1 px-2.5 rounded-lg border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-white/[0.05] text-[11px] font-medium disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${reviving ? 'animate-spin' : ''}`} />
                  {reviving ? 'Reviving…' : reviveFeedback || 'Reconnect'}
                </button>
                <button
                  type="button"
                  onClick={onToggleTheme}
                  aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                  className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-lg border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-white/[0.05] text-zinc-600 dark:text-zinc-300"
                >
                  {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={onDisconnect}
                  aria-label="Disconnect phone remote"
                  className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-lg border border-red-200/80 dark:border-red-500/30 text-red-600 dark:text-red-400"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

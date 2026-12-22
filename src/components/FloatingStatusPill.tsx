import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronUp,
  OctagonX,
  Pause,
  Play,
  RefreshCw,
  Search,
  Settings,
} from 'lucide-react';
import type {
  ArbiterState,
  GoogleTierPreference,
  HostOperatingMode,
  ProviderId,
  SafetyPolicy,
} from '../../shared/types.ts';
import { modelSetup } from '../../shared/control-status.ts';
import { partitionGoogleModels } from '../../shared/google-models.ts';
import { useProviders } from '../context/ProviderContext.tsx';

const PROVIDER_ORDER: ProviderId[] = [
  'google',
  'anthropic',
  'ollama',
  'openrouter',
  'nvidia',
  'openai',
];

interface FloatingStatusPillProps {
  arbiter: ArbiterState;
  onTogglePauseHost: () => void;
  onAbortAll: () => void;
  onHardStop: () => void;
  onResumeHardStop: () => void;
  onToggleHostMode: (nextMode: HostOperatingMode) => void;
  onChangeSafetyPolicy: (policy: SafetyPolicy) => void;
  onOpenProviderSettings: () => void;
}

export function FloatingStatusPill({
  arbiter,
  onTogglePauseHost,
  onAbortAll,
  onHardStop,
  onResumeHardStop,
  onToggleHostMode,
  onChangeSafetyPolicy,
  onOpenProviderSettings,
}: FloatingStatusPillProps) {
  const {
    state: providerState,
    busyKey,
    liveModel,
    selectProvider,
    selectModel,
    selectLiveModel,
    setGoogleTier,
    refreshActiveModels,
  } = useProviders();

  const [popoverOpen, setPopoverOpen] = useState(false);
  const [search, setSearch] = useState('');
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!popoverOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(ev.target as Node)) {
        setPopoverOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [popoverOpen]);

  const activeProvider = providerState.providers[providerState.activeProvider];
  const isGoogle = activeProvider.id === 'google';
  const googlePartition = isGoogle
    ? partitionGoogleModels(activeProvider.models, { includeSpecializedDefaults: true })
    : null;
  const matchesModelSearch = (m: { id: string; label: string; tags: string[] }) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      m.id.toLowerCase().includes(q) ||
      m.label.toLowerCase().includes(q) ||
      m.tags.some((t) => t.toLowerCase().includes(q))
    );
  };
  const filteredModels = (googlePartition ? googlePartition.agentModels : activeProvider.models).filter(
    matchesModelSearch,
  );
  const filteredLiveModels = (googlePartition ? googlePartition.liveModels : []).filter(
    matchesModelSearch,
  );

  const isWaiting = Boolean(arbiter.pauseForUser) || arbiter.overlayState === 'waiting_for_user';
  const isHardStopped = arbiter.hardStopped;
  const isForeground = arbiter.overlayState === 'foreground';
  const isBackground = arbiter.overlayState === 'background';
  const isPaused = isHardStopped || arbiter.hostPausedByUser;

  const modeText = isHardStopped
    ? 'Hard Stopped'
    : isWaiting
      ? 'Waiting'
      : arbiter.humanIdleYielding
        ? 'Yielding'
        : isForeground
          ? 'Foreground'
          : isBackground
            ? 'Background'
            : arbiter.hostPausedByUser
              ? 'Host paused'
              : modelSetup(providerState) ? 'Setup' : 'Ready';

  const dotClass = isHardStopped
    ? 'bg-red-500'
    : isWaiting
      ? 'bg-sky-500'
      : arbiter.humanIdleYielding || isForeground || isBackground || arbiter.hostPausedByUser || modelSetup(providerState)
        ? 'bg-amber-500'
        : 'bg-emerald-500';

  const handlePauseOrResume = () => {
    if (isHardStopped) {
      onResumeHardStop();
      return;
    }
    onTogglePauseHost();
  };

  const handleQuickRefresh = async () => {
    await refreshActiveModels();
  };

  return (
    <div ref={wrapperRef} className="relative flex flex-col items-end">
      {/* Expanded Quick-Switcher & Runtime Control Popover */}
      {popoverOpen && (
        <div
          data-testid="floating-pill-popover"
          className="mb-2 w-[328px] max-w-[calc(100vw-2rem)] rounded-2xl border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-[#111114] shadow-2xl overflow-hidden text-xs animate-panel-rise"
        >
          {/* Live Status + Pause / Stop Controls */}
          <div className="px-3 py-2.5 border-b border-zinc-100 dark:border-white/[0.07] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className={`w-2 h-2 rounded-full shrink-0 ${dotClass}`} aria-hidden="true" />
              <span className="font-medium text-zinc-900 dark:text-zinc-100 truncate">
                {modeText}
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={handlePauseOrResume}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors ${
                  isPaused
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                    : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-white/[0.06]'
                }`}
              >
                {isPaused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                {isHardStopped ? 'Clear hard stop' : isPaused ? 'Resume host' : 'Pause host'}
              </button>
              <button
                type="button"
                onClick={onAbortAll}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/15 transition-colors"
              >
                <OctagonX className="w-3 h-3" />
                Stop
              </button>
            </div>
          </div>

          {/* 1. One-click Provider Strip */}
          <div className="p-2 border-b border-zinc-100 dark:border-white/[0.07] grid grid-cols-6 gap-1">
            {PROVIDER_ORDER.map((id) => {
              const p = providerState.providers[id];
              const isSelected = id === activeProvider.id;
              return (
                <button
                  key={id}
                  type="button"
                  title={`${p.name}${p.verified ? ' (Verified)' : ''}`}
                  data-testid={`pill-provider-${id}`}
                  onClick={() => selectProvider(id)}
                  className={`relative flex items-center justify-center py-1.5 rounded-lg font-mono text-[11px] font-semibold transition-colors ${
                    isSelected
                      ? 'bg-zinc-900 text-white dark:bg-white/[0.14] dark:text-white'
                      : 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-white/[0.06]'
                  }`}
                >
                  {p.badge}
                  {p.verified && (
                    <span
                      className="w-1 h-1 rounded-full bg-emerald-500 absolute top-1 right-1"
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </div>

          {/* 2. Google AI Tier Toggle + Telemetry */}
          {activeProvider.id === 'google' && (
            <div className="px-3 py-2 border-b border-zinc-100 dark:border-white/[0.07] flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-0.5 bg-zinc-100 dark:bg-white/[0.05] p-0.5 rounded-lg">
                {(
                  [
                    { id: 'free', label: 'Free' },
                    { id: 'billed', label: 'Billed' },
                    { id: 'auto', label: 'Auto' },
                  ] as Array<{ id: GoogleTierPreference; label: string }>
                ).map((t) => {
                  const active = (activeProvider.googleTierPreference ?? 'auto') === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setGoogleTier(t.id)}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors ${
                        active
                          ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-100 dark:text-zinc-950'
                          : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                      }`}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </div>
              <span className="font-mono text-[10px] text-zinc-400 truncate">
                {activeProvider.verified
                  ? `verified${activeProvider.lastLatencyMs ? ` · ${activeProvider.lastLatencyMs}ms` : ''}`
                  : 'unverified'}
              </span>
            </div>
          )}

          {/* 3. Dynamic Model List */}
          <div className="px-2.5 py-2 border-b border-zinc-100 dark:border-white/[0.06]">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={`Filter ${activeProvider.name} models...`}
                aria-label="Search Floating Pill models"
                className="w-full bg-zinc-50 dark:bg-white/[0.04] rounded-lg pl-8 pr-2.5 py-1.5 text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="max-h-52 overflow-y-auto border-b border-zinc-100 dark:border-white/[0.07]">
            {filteredModels.length === 0 && filteredLiveModels.length === 0 ? (
              <div className="p-3.5 text-center space-y-2">
                <p className="text-[11px] text-zinc-500">
                  {search.trim()
                    ? 'No matching models.'
                    : `No live models loaded for ${activeProvider.name}.`}
                </p>
                {!search.trim() && (
                  <button
                    type="button"
                    onClick={() => {
                      if (activeProvider.id === 'ollama') {
                        refreshActiveModels();
                      } else {
                        setPopoverOpen(false);
                        onOpenProviderSettings();
                      }
                    }}
                    className="px-2.5 py-1 text-[11px] font-medium rounded-md bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-white/[0.1] dark:text-zinc-100 transition-colors"
                  >
                    {activeProvider.id === 'ollama' ? 'Scan Local Models' : 'Configure API Key'}
                  </button>
                )}
              </div>
            ) : (
              <>
                {filteredModels.length > 0 && (
                  <div className="divide-y divide-zinc-100 dark:divide-white/[0.05]">
                    {filteredModels.map((model) => {
                      const isSelected = model.id === activeProvider.selectedModel;
                      const isCU = model.tags.includes('Computer Use');
                      return (
                        <button
                          key={model.id}
                          type="button"
                          onClick={async () => {
                            await selectModel(model.id, activeProvider.id);
                          }}
                          className={`w-full px-3 py-1.5 text-left flex items-center justify-between gap-2 transition-colors ${
                            isSelected
                              ? 'bg-zinc-100 text-zinc-950 dark:bg-white/[0.08] dark:text-white'
                              : 'text-zinc-700 hover:bg-zinc-50 dark:text-zinc-300 dark:hover:bg-white/[0.04]'
                          }`}
                        >
                          <div className="min-w-0 flex items-center gap-1.5">
                            <span className="w-3.5 shrink-0">
                              {isSelected && <Check className="w-3.5 h-3.5" />}
                            </span>
                            <span className="font-mono text-[11px] truncate">{model.id}</span>
                          </div>
                          {model.tags.length > 0 && (
                            <span
                              className={`text-[10px] font-mono shrink-0 ${
                                isCU ? 'text-sky-600 dark:text-sky-400' : 'text-zinc-400'
                              }`}
                            >
                              {isCU
                                ? [
                                    'Computer Use',
                                    ...model.tags.filter((t) => t !== 'Computer Use' && t !== 'Vision'),
                                  ]
                                    .slice(0, 2)
                                    .join(' · ')
                                : model.tags.slice(0, 2).join(' · ')}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}

                {isGoogle && filteredLiveModels.length > 0 && (
                  <div className="border-t border-zinc-200/80 dark:border-white/[0.08]">
                    <div className="px-3 py-1 bg-zinc-50/80 dark:bg-white/[0.02] text-[10px] font-medium uppercase tracking-wider text-zinc-400 dark:text-zinc-500 flex items-center justify-between">
                      <span>Live API · Voice &amp; Screen</span>
                      <span className="normal-case tracking-normal font-mono text-emerald-600 dark:text-emerald-400">
                        {liveModel}
                      </span>
                    </div>
                    <div className="divide-y divide-zinc-100 dark:divide-white/[0.05]">
                      {filteredLiveModels.map((model) => {
                        const isActiveLive = model.id === liveModel;
                        return (
                          <button
                            key={model.id}
                            type="button"
                            onClick={() => selectLiveModel(model.id)}
                            className={`w-full px-3 py-1.5 text-left flex items-center justify-between gap-2 transition-colors ${
                              isActiveLive
                                ? 'bg-emerald-50/70 text-zinc-950 dark:bg-emerald-500/[0.08] dark:text-white'
                                : 'text-zinc-700 hover:bg-zinc-50 dark:text-zinc-300 dark:hover:bg-white/[0.04]'
                            }`}
                          >
                            <div className="min-w-0 flex items-center gap-1.5">
                              <span className="w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400">
                                {isActiveLive && <Check className="w-3.5 h-3.5" />}
                              </span>
                              <span className="font-mono text-[11px] truncate">{model.id}</span>
                            </div>
                            <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400 shrink-0">
                              Live API
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          {/* 4. Quick Runtime Footer: Safety, Host Mode, Refresh, Keys */}
          <div className="px-3 py-2 flex items-center justify-between gap-2 text-[11px]">
            <button
              type="button"
              disabled={Boolean(busyKey)}
              onClick={handleQuickRefresh}
              title="Refresh Live Models"
              className="inline-flex items-center gap-1 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white transition-colors"
            >
              <RefreshCw className={`w-3 h-3 ${busyKey ? 'animate-spin' : ''}`} />
              Refresh
            </button>

            <button
              type="button"
              onClick={() =>
                onToggleHostMode(arbiter.hostMode === 'direct' ? 'delegate' : 'direct')
              }
              title="Switch MCP operating mode"
              className="font-medium text-zinc-700 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white transition-colors"
            >
              {arbiter.hostMode === 'direct' ? 'Direct MCP' : 'Worker'}
            </button>

            <select
              aria-label="Safety Policy"
              value={arbiter.safetyPolicy}
              onChange={(e) => onChangeSafetyPolicy(e.target.value as SafetyPolicy)}
              className="bg-transparent text-zinc-600 dark:text-zinc-300 font-medium focus:outline-none cursor-pointer"
            >
              <option value="full" className="bg-white dark:bg-[#111114]">Full</option>
              <option value="confirm_risky" className="bg-white dark:bg-[#111114]">Confirm</option>
              <option value="guide" className="bg-white dark:bg-[#111114]">Guide</option>
              <option value="dry_run" className="bg-white dark:bg-[#111114]">Dry Run</option>
              <option value="read_only" className="bg-white dark:bg-[#111114]">Read-Only</option>
            </select>

            <button
              type="button"
              onClick={() => {
                setPopoverOpen(false);
                onOpenProviderSettings();
              }}
              title="Manage Provider Keys"
              className="inline-flex items-center gap-1 text-zinc-700 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white transition-colors"
            >
              <Settings className="w-3 h-3" />
              Keys
            </button>
          </div>
        </div>
      )}

      {/* Ultra-Minimal Collapsed Capsule Trigger (expands on click, double-click = Hard Stop) */}
      <button
        type="button"
        data-testid="floating-pill-model-chip"
        aria-expanded={popoverOpen}
        onClick={() => setPopoverOpen((v) => !v)}
        onDoubleClick={(e) => {
          e.stopPropagation();
          onHardStop();
        }}
        title="Quick controls & model switcher · Double-click for persisted Hard Stop"
        className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/95 dark:bg-[#111114]/95 backdrop-blur-md border border-zinc-200 dark:border-white/[0.1] shadow-sm hover:shadow-md text-xs text-zinc-700 dark:text-zinc-200 transition-all duration-200 ease-out active:scale-[0.98] select-none"
      >
        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass}`} aria-hidden="true" />
        <span className="font-medium whitespace-nowrap">{modeText}</span>
        <ChevronUp
          className={`w-3 h-3 text-zinc-400 transition-transform duration-200 ease-out ${popoverOpen ? 'rotate-180' : ''}`}
        />
      </button>
    </div>
  );
}

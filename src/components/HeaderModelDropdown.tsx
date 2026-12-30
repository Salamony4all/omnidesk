import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Monitor, Radio, RefreshCw, Search, Settings2, Zap } from 'lucide-react';
import type { DiscoveredModel, ProviderId } from '../../shared/types.ts';
import { partitionGoogleModels } from '../../shared/google-models.ts';
import { useProviders } from '../context/ProviderContext.tsx';

const BADGE_TEXT_TONES: Record<ProviderId, string> = {
  google: 'text-sky-600 dark:text-sky-400',
  anthropic: 'text-amber-600 dark:text-amber-400',
  ollama: 'text-emerald-600 dark:text-emerald-400',
  openrouter: 'text-violet-600 dark:text-violet-400',
  nvidia: 'text-lime-700 dark:text-lime-400',
  openai: 'text-cyan-700 dark:text-cyan-400',
};

interface HeaderModelDropdownProps {
  onOpenProviderSettings: () => void;
}

function matchesQuery(m: DiscoveredModel, rawQuery: string): boolean {
  if (!rawQuery.trim()) return true;
  const q = rawQuery.toLowerCase();
  return (
    m.id.toLowerCase().includes(q) ||
    m.label.toLowerCase().includes(q) ||
    m.tags.some((t) => t.toLowerCase().includes(q))
  );
}

export function HeaderModelDropdown({ onOpenProviderSettings }: HeaderModelDropdownProps) {
  const {
    state,
    busyKey,
    liveModel,
    liveOnly,
    liveTypedChatActive,
    selectModel,
    selectLiveModel,
    setLiveOnly,
    refreshActiveModels,
  } = useProviders();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement | null>(null);

  const activeProvider = state.providers[state.activeProvider];
  const isGoogle = activeProvider.id === 'google';
  const googlePartition = isGoogle
    ? partitionGoogleModels(activeProvider.models, { includeSpecializedDefaults: true })
    : null;

  const agentModels = (googlePartition ? googlePartition.agentModels : activeProvider.models).filter(
    (m) => matchesQuery(m, query),
  );
  const liveModels = (googlePartition ? googlePartition.liveModels : []).filter((m) =>
    matchesQuery(m, query),
  );

  const totalMatches = agentModels.length + liveModels.length;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  const tierLabel =
    state.activeProvider === 'google'
      ? state.activeTier === 'billed'
        ? 'Billed'
        : state.activeTier === 'free'
          ? 'Free'
          : 'Auto'
      : state.activeProvider === 'ollama'
        ? 'Local'
        : 'Key';

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        data-testid="header-model-dropdown-btn"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-xs text-zinc-500 hover:text-zinc-950 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-white/[0.06] transition-colors max-w-[270px]"
      >
        <span className="truncate font-medium">
          {isGoogle && liveTypedChatActive
            ? liveModel || state.activeModel || 'gemini-live-1'
            : state.activeModel || 'Model'}
        </span>
        {isGoogle && liveTypedChatActive && (
          <span
            data-testid="header-live-badge"
            className="inline-flex items-center gap-0.5 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 px-1.5 py-0.5 text-[10px] font-semibold leading-none shrink-0"
          >
            <Zap className="w-2.5 h-2.5" />
            Live
          </span>
        )}
        <ChevronDown className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
      </button>

      {open && (
        <div
          data-testid="header-model-dropdown-menu"
          className="absolute left-0 mt-2 w-[23rem] max-w-[calc(100vw-2rem)] rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-[#111114] shadow-xl z-50 overflow-hidden"
        >
          <div className="px-3 py-2.5 border-b border-zinc-100 dark:border-white/[0.07] flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-zinc-900 dark:text-zinc-200 truncate">
              {activeProvider.name}
            </span>
            <span className="text-[11px] font-mono text-zinc-400 dark:text-zinc-500 shrink-0">
              {tierLabel}
            </span>
          </div>

          <div className="px-2.5 py-2 border-b border-zinc-100 dark:border-white/[0.06]">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={isGoogle ? 'Filter chat, computer-use, live...' : 'Filter models...'}
                aria-label="Search active provider models"
                className="w-full bg-zinc-50 dark:bg-white/[0.04] rounded-md pl-8 pr-2.5 py-1.5 text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-1 focus:ring-zinc-300 dark:focus:ring-white/20"
              />
            </div>
          </div>

          <div className="max-h-72 overflow-y-auto">
            {totalMatches === 0 ? (
              <div className="p-4 text-center space-y-2">
                <p className="text-xs text-zinc-500">
                  {query.trim()
                    ? 'No matching models.'
                    : `No live models loaded for ${activeProvider.name}.`}
                </p>
                {!query.trim() && (
                  <button
                    type="button"
                    onClick={() => {
                      if (activeProvider.id === 'ollama') {
                        refreshActiveModels();
                      } else {
                        setOpen(false);
                        onOpenProviderSettings();
                      }
                    }}
                    className="px-2.5 py-1 text-xs font-medium rounded-md bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-white/[0.1] dark:text-zinc-100 dark:hover:bg-white/[0.16] transition-colors"
                  >
                    {activeProvider.id === 'ollama' ? 'Scan Local Models' : 'Configure API Key'}
                  </button>
                )}
              </div>
            ) : (
              <>
                {agentModels.length > 0 && (
                  <div>
                    {isGoogle && (
                      <div className="px-3 py-1.5 bg-zinc-50/80 dark:bg-white/[0.02] border-b border-zinc-100 dark:border-white/[0.05] flex items-center justify-between gap-2 text-[10px] font-medium uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
                        <span className="inline-flex items-center gap-1">
                          <Monitor className="w-3 h-3" />
                          Chat &amp; Computer Use
                        </span>
                        {activeProvider.models.length === 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setOpen(false);
                              onOpenProviderSettings();
                            }}
                            className="normal-case tracking-normal text-sky-600 dark:text-sky-400 hover:underline"
                          >
                            Test key for full list
                          </button>
                        )}
                      </div>
                    )}
                    <div className="divide-y divide-zinc-100 dark:divide-white/[0.05]">
                      {agentModels.map((model) => {
                        const isSelected = model.id === state.activeModel;
                        const isCU = model.tags.includes('Computer Use');
                        return (
                          <button
                            key={model.id}
                            type="button"
                            onClick={async () => {
                              await selectModel(model.id, activeProvider.id);
                              setOpen(false);
                            }}
                            className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors ${
                              isSelected
                                ? 'bg-zinc-100 text-zinc-950 dark:bg-white/[0.08] dark:text-white'
                                : 'text-zinc-700 hover:bg-zinc-50 dark:text-zinc-300 dark:hover:bg-white/[0.04]'
                            }`}
                          >
                            <div className="min-w-0 flex items-center gap-2">
                              <span className="w-3.5 shrink-0 text-zinc-900 dark:text-zinc-100">
                                {isSelected && <Check className="w-3.5 h-3.5" />}
                              </span>
                              <span className="font-mono text-[11px] truncate">{model.id}</span>
                            </div>
                            {model.tags.length > 0 && (
                              <span
                                className={`text-[10px] font-mono shrink-0 ${
                                  isCU
                                    ? 'text-sky-600 dark:text-sky-400'
                                    : 'text-zinc-400 dark:text-zinc-500'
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
                  </div>
                )}

                {isGoogle && liveModels.length > 0 && (
                  <div
                    data-testid="header-live-models-section"
                    className="border-t border-zinc-200/80 dark:border-white/[0.08]"
                  >
                    <div className="px-3 py-1.5 bg-zinc-50/80 dark:bg-white/[0.02] border-b border-zinc-100 dark:border-white/[0.05] flex items-center justify-between gap-2 text-[10px] font-medium uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
                      <span className="inline-flex items-center gap-1">
                        <Radio className="w-3 h-3 text-emerald-500" />
                        Live API · Voice &amp; Screen
                      </span>
                      <span className="normal-case tracking-normal font-mono text-[10px] text-emerald-600 dark:text-emerald-400 truncate">
                        {liveModel}
                      </span>
                    </div>
                    <button
                      type="button"
                      data-testid="header-live-only-toggle"
                      aria-pressed={liveOnly}
                      onClick={() => void setLiveOnly(!liveOnly)}
                      className={`w-full px-3 py-2 text-left text-xs border-b border-zinc-100 dark:border-white/[0.06] flex items-center justify-between gap-2 transition-colors ${
                        liveOnly
                          ? 'bg-sky-50/80 dark:bg-sky-950/35'
                          : 'hover:bg-zinc-50 dark:hover:bg-white/[0.04]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="inline-flex items-center gap-1.5 font-medium text-zinc-900 dark:text-zinc-100">
                          <Zap className={`w-3.5 h-3.5 ${liveOnly ? 'text-sky-600 dark:text-sky-400' : 'text-zinc-400'}`} />
                          <span>Gemini Live Only</span>
                        </div>
                        <div className="text-[10px] text-zinc-500">
                          {liveOnly
                            ? 'Live-first voice & text · auto failover across Live models'
                            : 'Hybrid · Live voice + standard model delegation'}
                        </div>
                      </div>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold shrink-0 ${
                          liveOnly
                            ? 'bg-sky-600 text-white'
                            : 'bg-zinc-200/80 text-zinc-600 dark:bg-white/[0.1] dark:text-zinc-300'
                        }`}
                      >
                        {liveOnly ? 'ON' : 'OFF'}
                      </span>
                    </button>
                    <div className="divide-y divide-zinc-100 dark:divide-white/[0.05]">
                      {liveModels.map((model) => {
                        const isActiveLive = model.id === liveModel;
                        return (
                          <button
                            key={model.id}
                            type="button"
                            data-testid={`header-live-model-${model.id}`}
                            onClick={async () => {
                              await selectLiveModel(model.id);
                              setOpen(false);
                            }}
                            className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors ${
                              isActiveLive
                                ? 'bg-emerald-50/70 text-zinc-950 dark:bg-emerald-500/[0.08] dark:text-white'
                                : 'text-zinc-700 hover:bg-zinc-50 dark:text-zinc-300 dark:hover:bg-white/[0.04]'
                            }`}
                          >
                            <div className="min-w-0 flex items-center gap-2">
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

          <div className="px-2.5 py-2 border-t border-zinc-100 dark:border-white/[0.07] flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={Boolean(busyKey)}
              onClick={() => refreshActiveModels()}
              className="inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 rounded hover:bg-zinc-100 dark:hover:bg-white/[0.06] transition-colors"
            >
              <RefreshCw className={`w-3 h-3 ${busyKey ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenProviderSettings();
              }}
              className="inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-medium text-zinc-700 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white rounded hover:bg-zinc-100 dark:hover:bg-white/[0.06] transition-colors"
            >
              <Settings2 className="w-3 h-3" />
              Keys
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

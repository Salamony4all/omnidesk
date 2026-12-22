import { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Monitor,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  DiscoveredModel,
  GoogleTierPreference,
  KeySlotId,
  ProviderId,
  ProviderKeySlotPublic,
} from '../../shared/types.ts';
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

const BADGE_STYLES: Record<ProviderId, string> = {
  google: 'text-sky-700 bg-sky-500/10 dark:text-sky-400',
  anthropic: 'text-amber-700 bg-amber-500/10 dark:text-amber-400',
  ollama: 'text-emerald-700 bg-emerald-500/10 dark:text-emerald-400',
  openrouter: 'text-violet-700 bg-violet-500/10 dark:text-violet-400',
  nvidia: 'text-lime-700 bg-lime-500/10 dark:text-lime-400',
  openai: 'text-cyan-700 bg-cyan-500/10 dark:text-cyan-400',
};

interface KeySlotRowProps {
  provider: ProviderId;
  slot: KeySlotId;
  title: string;
  placeholder: string;
  slotState?: ProviderKeySlotPublic;
  testButtonLabel?: string;
  baseUrl?: string;
}

function KeySlotRow({
  provider,
  slot,
  title,
  placeholder,
  slotState,
  testButtonLabel = 'Test',
  baseUrl,
}: KeySlotRowProps) {
  const { busyKey, saveKeySlot, clearKeySlot, testProvider } = useProviders();
  const [editing, setEditing] = useState(false);
  const [draftKey, setDraftKey] = useState('');

  const configured = Boolean(slotState?.configured);
  const verification = slotState?.verification;
  const isTesting = busyKey === `${provider}:${slot}:test`;
  const isSaving = busyKey === `${provider}:${slot}:save`;

  const handleSave = async () => {
    if (!draftKey.trim()) return;
    await saveKeySlot(provider, slot, draftKey.trim());
    setDraftKey('');
    setEditing(false);
  };

  const handleTest = async () => {
    const keyToSubmit = draftKey.trim() || undefined;
    await testProvider({
      provider,
      slot,
      apiKey: keyToSubmit,
      baseUrl,
    });
    if (keyToSubmit) {
      setDraftKey('');
      setEditing(false);
    }
  };

  return (
    <div className="py-4 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-medium text-zinc-800 dark:text-zinc-200">{title}</span>
          {slotState?.source === 'env' && (
            <span className="text-[11px] font-mono text-zinc-500">.env fallback</span>
          )}
        </div>

        {verification && verification.status !== 'untested' && (
          <span
            data-testid={`telemetry-${provider}-${slot}`}
            className={`inline-flex items-center gap-1 text-[11px] font-mono ${
              verification.status === 'verified'
                ? 'text-emerald-600 dark:text-emerald-400'
                : verification.status === 'rate_limited'
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-red-600 dark:text-red-400'
            }`}
          >
            {verification.status === 'verified' ? (
              <CheckCircle2 className="w-3 h-3" />
            ) : (
              <XCircle className="w-3 h-3" />
            )}
            {verification.status}
            {verification.latencyMs > 0 ? ` · ${verification.latencyMs}ms` : ''}
            {verification.modelCount > 0 ? ` · ${verification.modelCount} models` : ''}
          </span>
        )}
      </div>

      {configured && !editing ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-xs text-zinc-700 dark:text-zinc-300 bg-zinc-100 dark:bg-white/[0.04] rounded-md px-3 py-1.5">
            {slotState?.maskedPreview || '••••...••••'}
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="px-2.5 py-1 text-xs font-medium rounded-md text-zinc-600 hover:text-zinc-950 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:text-white dark:hover:bg-white/[0.06] transition-colors"
            >
              Change
            </button>
            <button
              type="button"
              disabled={isTesting}
              onClick={handleTest}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md bg-zinc-100 text-zinc-900 hover:bg-zinc-200 dark:bg-white/[0.08] dark:text-zinc-100 dark:hover:bg-white/[0.14] disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`w-3 h-3 ${isTesting ? 'animate-spin' : ''}`} />
              {testButtonLabel}
            </button>
            <button
              type="button"
              onClick={() => clearKeySlot(provider, slot)}
              aria-label={`Clear ${title}`}
              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md text-zinc-500 hover:text-red-600 hover:bg-red-50 dark:hover:text-red-400 dark:hover:bg-red-500/10 transition-colors"
            >
              <Trash2 className="w-3 h-3" />
              Clear
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <input
            type="password"
            autoComplete="off"
            value={draftKey}
            onChange={(e) => setDraftKey(e.target.value)}
            placeholder={placeholder}
            aria-label={title}
            className="flex-1 min-w-0 bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.09] rounded-lg px-3 py-1.5 text-xs font-mono text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-zinc-400 dark:focus:border-white/25"
          />
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={!draftKey.trim() || isSaving}
              onClick={handleSave}
              className="px-3 py-1.5 text-xs font-medium rounded-lg text-zinc-600 hover:text-zinc-950 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:text-white dark:hover:bg-white/[0.08] disabled:opacity-35 transition-colors"
            >
              Save
            </button>
            <button
              type="button"
              disabled={isTesting}
              onClick={handleTest}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`w-3 h-3 ${isTesting ? 'animate-spin' : ''}`} />
              {testButtonLabel}
            </button>
            {editing && (
              <button
                type="button"
                onClick={() => {
                  setEditing(false);
                  setDraftKey('');
                }}
                className="px-2 py-1.5 text-xs text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
              >
                Cancel
              </button>
            )}
          </div>
        </div>
      )}

      {verification?.error && !verification.ok && (
        <p className="text-[11px] text-red-600 dark:text-red-400/90 leading-snug">
          {verification.error}
        </p>
      )}
    </div>
  );
}

export function ProviderSettings() {
  const {
    state,
    busyKey,
    lastError,
    liveModel,
    selectProvider,
    selectModel,
    selectLiveModel,
    setGoogleTier,
    updateBaseUrl,
    testProvider,
    resetAllProviders,
  } = useProviders();

  const activeProvider = state.activeProvider;
  const activeConfig = state.providers[activeProvider];
  const [urlDraft, setUrlDraft] = useState(activeConfig.baseUrl);
  const [modelSearch, setModelSearch] = useState('');
  const [googleModelFilter, setGoogleModelFilter] = useState<'all' | 'computer_use' | 'live'>('all');
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setUrlDraft(activeConfig.baseUrl);
    setModelSearch('');
    setGoogleModelFilter('all');
  }, [activeProvider, activeConfig.baseUrl]);

  const isGoogle = activeProvider === 'google';
  const googlePartition = isGoogle
    ? partitionGoogleModels(activeConfig.models, { includeSpecializedDefaults: true })
    : null;

  const matchesSearch = (m: DiscoveredModel) => {
    if (!modelSearch.trim()) return true;
    const q = modelSearch.toLowerCase();
    return (
      m.id.toLowerCase().includes(q) ||
      m.label.toLowerCase().includes(q) ||
      m.tags.some((t) => t.toLowerCase().includes(q))
    );
  };

  const filteredModels = (googlePartition ? googlePartition.agentModels : activeConfig.models).filter(
    (m) => {
      if (!matchesSearch(m)) return false;
      if (isGoogle && googleModelFilter === 'computer_use') {
        return m.tags.includes('Computer Use');
      }
      if (isGoogle && googleModelFilter === 'live') {
        return false;
      }
      return true;
    },
  );

  const filteredLiveModels = (googlePartition ? googlePartition.liveModels : []).filter((m) => {
    if (googleModelFilter === 'computer_use') return false;
    return matchesSearch(m);
  });

  const handleSaveProviderSection = async () => {
    if (activeProvider === 'openai' || activeProvider === 'ollama') {
      await updateBaseUrl(activeProvider, urlDraft);
    }
    setNotice(
      `Saved ${activeConfig.name} (${activeConfig.selectedModel || 'awaiting live fetch'}).`,
    );
    setTimeout(() => setNotice(null), 3000);
  };

  const isScanningOllama = busyKey === 'ollama:primary:test';

  return (
    <section data-testid="provider-settings-section" className="space-y-6">
      <div>
        <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
          AI Providers & Models
        </h2>
        <p className="text-xs text-zinc-500 mt-0.5">
          Keys stay encrypted locally and mirror live verified models across Settings, Top Bar, and Capsule.
        </p>
      </div>

      {/* 6-Card Minimalist Provider Grid */}
      <div
        role="radiogroup"
        aria-label="Primary AI Provider"
        className="grid grid-cols-2 sm:grid-cols-3 gap-2.5"
      >
        {PROVIDER_ORDER.map((id) => {
          const item = state.providers[id];
          const selected = id === activeProvider;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={selected}
              data-testid={`provider-card-${id}`}
              onClick={() => selectProvider(id)}
              className={`text-left rounded-xl border px-3.5 py-3 transition-colors flex items-center gap-3 ${
                selected
                  ? 'border-zinc-900 bg-zinc-50 dark:border-white/30 dark:bg-white/[0.06]'
                  : 'border-zinc-200 bg-white hover:border-zinc-300 hover:bg-zinc-50/70 dark:border-white/[0.07] dark:bg-transparent dark:hover:border-white/[0.15] dark:hover:bg-white/[0.02]'
              }`}
            >
              <span
                className={`w-8 h-8 rounded-lg font-mono text-xs font-semibold flex items-center justify-center shrink-0 ${BADGE_STYLES[id]}`}
              >
                {item.badge}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                    {item.name}
                  </span>
                  {item.verified && (
                    <span
                      className="w-1.5 h-1.5 rounded-full bg-emerald-500 dark:bg-emerald-400 shrink-0"
                      title="Verified"
                    />
                  )}
                </div>
                <div className="mt-0.5 text-[11px] font-mono text-zinc-500 truncate">
                  {item.models.length > 0
                    ? `${item.models.length} models${item.lastLatencyMs !== null ? ` · ${item.lastLatencyMs}ms` : ''}`
                    : item.subtitle}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Flat Hairline Credential Rows */}
      <div className="divide-y divide-zinc-200/80 dark:divide-white/[0.07] border-y border-zinc-200/80 dark:border-white/[0.07]">
        {activeProvider === 'google' && (
          <>
            <KeySlotRow
              provider="google"
              slot="free"
              title="Free Tier API Key (AI Studio / Vertex)"
              placeholder="Paste AIza... Free Tier API Key"
              slotState={activeConfig.slots.free}
              testButtonLabel="Test"
            />
            <KeySlotRow
              provider="google"
              slot="billed"
              title="Billed Tier API Key (Production / High RPM)"
              placeholder="Paste AIza... Billed Tier API Key"
              slotState={activeConfig.slots.billed}
              testButtonLabel="Test"
            />

            <div className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                  Active Tier Preference
                </div>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Free Tier prioritizes high-limit fast models first and falls back down to top limited models on 429/503; Auto-Fallback switches to Billed Tier if all Free models hit limits.
                </p>
              </div>
              <div className="inline-flex items-center gap-0.5 bg-zinc-100 dark:bg-white/[0.04] p-0.5 rounded-lg shrink-0 self-start">
                {(
                  [
                    { id: 'free', label: 'Free Tier Key' },
                    { id: 'billed', label: 'Billed Tier Key' },
                    { id: 'auto', label: 'Auto-Fallback' },
                  ] as Array<{ id: GoogleTierPreference; label: string }>
                ).map((opt) => {
                  const active = (activeConfig.googleTierPreference ?? 'auto') === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setGoogleTier(opt.id)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-100 dark:text-zinc-950'
                          : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        )}

        {(activeProvider === 'anthropic' ||
          activeProvider === 'openrouter' ||
          activeProvider === 'nvidia' ||
          activeProvider === 'openai') && (
          <>
            {activeProvider === 'openai' && (
              <div className="py-4 space-y-1.5">
                <label
                  htmlFor="provider-custom-base-url"
                  className="block text-xs font-medium text-zinc-800 dark:text-zinc-200"
                >
                  OpenAI-Compatible Base URL (HTTPS)
                </label>
                <input
                  id="provider-custom-base-url"
                  type="url"
                  value={urlDraft}
                  onChange={(e) => setUrlDraft(e.target.value)}
                  placeholder="https://api.openai.com/v1"
                  className="w-full bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.09] rounded-lg px-3 py-1.5 text-xs font-mono text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-zinc-400 dark:focus:border-white/25"
                />
              </div>
            )}

            <KeySlotRow
              provider={activeProvider}
              slot="primary"
              title={`${activeConfig.name} Primary API Key`}
              placeholder={`Paste ${activeConfig.name} API Key`}
              slotState={activeConfig.slots.primary}
              testButtonLabel="Test & Fetch Models"
              baseUrl={activeProvider === 'openai' ? urlDraft : undefined}
            />

            <KeySlotRow
              provider={activeProvider}
              slot="fallback"
              title="Secondary Fallback Key (Optional)"
              placeholder="Backup key used on HTTP 429 rate limits"
              slotState={activeConfig.slots.fallback}
              testButtonLabel="Test"
              baseUrl={activeProvider === 'openai' ? urlDraft : undefined}
            />
          </>
        )}

        {activeProvider === 'ollama' && (
          <div className="py-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="ollama-endpoint-url"
                className="text-xs font-medium text-zinc-800 dark:text-zinc-200"
              >
                Local Ollama Endpoint (127.0.0.1 / localhost)
              </label>
              {activeConfig.slots.primary?.verification.status !== 'untested' && (
                <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                  {activeConfig.slots.primary?.verification.status} ·{' '}
                  {activeConfig.slots.primary?.verification.latencyMs}ms ·{' '}
                  {activeConfig.slots.primary?.verification.modelCount} models
                </span>
              )}
            </div>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <input
                id="ollama-endpoint-url"
                type="url"
                value={urlDraft}
                onChange={(e) => setUrlDraft(e.target.value)}
                placeholder="http://127.0.0.1:11434"
                className="flex-1 min-w-0 bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.09] rounded-lg px-3 py-1.5 text-xs font-mono text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-zinc-400 dark:focus:border-white/25"
              />
              <button
                type="button"
                disabled={isScanningOllama}
                onClick={async () => {
                  await updateBaseUrl('ollama', urlDraft);
                  await testProvider({ provider: 'ollama', baseUrl: urlDraft });
                }}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isScanningOllama ? 'animate-spin' : ''}`} />
                Scan Local Models
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Flat Live Model Picker */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
            {isGoogle ? 'Google AI Models (Chat, Computer Use & Live API)' : `${activeConfig.name} Live Models`}
          </span>
          <div className="flex flex-wrap items-center gap-3 text-xs font-mono text-zinc-500">
            <span>
              Chat:{' '}
              <span className="text-zinc-900 dark:text-zinc-100">
                {activeConfig.selectedModel || 'None'}
              </span>
            </span>
            {isGoogle && (
              <span>
                Live:{' '}
                <span className="text-emerald-600 dark:text-emerald-400">
                  {liveModel || 'gemini-4-live'}
                </span>
              </span>
            )}
          </div>
        </div>

        {!isGoogle && activeConfig.models.length === 0 ? (
          <p className="text-xs text-zinc-500 py-2">
            {activeProvider === 'ollama'
              ? 'No local models discovered yet. Click Scan Local Models to query your local Ollama daemon.'
              : `No live models loaded yet. Enter your ${activeConfig.name} API key above and click Test to fetch models directly from the provider.`}
          </p>
        ) : (
          <div className="space-y-2.5">
            {isGoogle && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-0.5 bg-zinc-100 dark:bg-white/[0.04] p-0.5 rounded-lg">
                  {(
                    [
                      { id: 'all', label: 'All Models' },
                      {
                        id: 'computer_use',
                        label: `Computer Use (${googlePartition?.computerUseCount ?? 0})`,
                      },
                      {
                        id: 'live',
                        label: `Live API (${googlePartition?.liveModels.length ?? 0})`,
                      },
                    ] as const
                  ).map((tab) => {
                    const active = googleModelFilter === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        data-testid={`google-model-filter-${tab.id}`}
                        onClick={() => setGoogleModelFilter(tab.id)}
                        className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-100 dark:text-zinc-950'
                            : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100'
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
                {activeConfig.models.length === 0 && (
                  <span className="text-[11px] text-zinc-500">
                    Specialized models ready · click Test above to fetch your full project catalog.
                  </span>
                )}
              </div>
            )}

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500 absolute left-3 top-2.5" />
              <input
                type="text"
                value={modelSearch}
                onChange={(e) => setModelSearch(e.target.value)}
                placeholder={
                  isGoogle
                    ? 'Filter Gemini, Computer Use, or Live API models...'
                    : `Filter ${activeConfig.models.length} models...`
                }
                aria-label="Filter live discovered models"
                className="w-full bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.08] rounded-lg pl-9 pr-3 py-2 text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-zinc-400 dark:focus:border-white/25"
              />
            </div>

            {filteredModels.length > 0 && (
              <div className="space-y-1">
                {isGoogle && (
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-500 dark:text-zinc-400 pt-1">
                    <Monitor className="w-3 h-3" />
                    <span>Chat &amp; Computer Use Models</span>
                  </div>
                )}
                <div className="max-h-56 overflow-y-auto divide-y divide-zinc-100 dark:divide-white/[0.05] border-y border-zinc-200/80 dark:border-white/[0.07]">
                  {filteredModels.map((model) => {
                    const isActive = model.id === activeConfig.selectedModel;
                    const isCU = model.tags.includes('Computer Use');
                    return (
                      <button
                        key={model.id}
                        type="button"
                        data-testid={`provider-model-${model.id}`}
                        onClick={() => selectModel(model.id, activeProvider)}
                        className={`w-full px-2.5 py-2 text-left text-xs flex items-center justify-between gap-3 transition-colors ${
                          isActive
                            ? 'bg-zinc-100 text-zinc-950 dark:bg-white/[0.06] dark:text-white'
                            : 'text-zinc-700 hover:bg-zinc-50 dark:text-zinc-300 dark:hover:bg-white/[0.03]'
                        }`}
                      >
                        <div className="min-w-0 flex items-center gap-2">
                          <span className="w-3.5 shrink-0 text-zinc-900 dark:text-zinc-100">
                            {isActive && <Check className="w-3.5 h-3.5" />}
                          </span>
                          <span className="font-mono truncate">{model.id}</span>
                        </div>
                        {model.tags.length > 0 && (
                          <span
                            className={`text-[11px] font-mono shrink-0 ${
                              isCU
                                ? 'text-sky-600 dark:text-sky-400'
                                : 'text-zinc-400 dark:text-zinc-500'
                            }`}
                          >
                            {model.tags.join(' · ')}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {isGoogle && filteredLiveModels.length > 0 && (
              <div data-testid="provider-live-models-section" className="space-y-1 pt-1">
                <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  <span className="inline-flex items-center gap-1.5">
                    <Radio className="w-3 h-3 text-emerald-500" />
                    <span>Google Live API · Real-Time Voice &amp; Screen</span>
                  </span>
                  <span className="text-[10.5px] text-zinc-400 dark:text-zinc-500">
                    Used by Live Voice &amp; Live Screen
                  </span>
                </div>
                <div className="divide-y divide-zinc-100 dark:divide-white/[0.05] border-y border-zinc-200/80 dark:border-white/[0.07]">
                  {filteredLiveModels.map((model) => {
                    const isActiveLive = model.id === liveModel;
                    return (
                      <button
                        key={model.id}
                        type="button"
                        data-testid={`provider-live-model-${model.id}`}
                        onClick={() => selectLiveModel(model.id)}
                        className={`w-full px-2.5 py-2 text-left text-xs flex items-center justify-between gap-3 transition-colors ${
                          isActiveLive
                            ? 'bg-emerald-50/70 text-zinc-950 dark:bg-emerald-500/[0.08] dark:text-white'
                            : 'text-zinc-700 hover:bg-zinc-50 dark:text-zinc-300 dark:hover:bg-white/[0.03]'
                        }`}
                      >
                        <div className="min-w-0 flex items-center gap-2">
                          <span className="w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400">
                            {isActiveLive && <Check className="w-3.5 h-3.5" />}
                          </span>
                          <span className="font-mono truncate">{model.id}</span>
                          {model.label && model.label !== model.id && (
                            <span className="text-[11px] text-zinc-400 dark:text-zinc-500 truncate hidden sm:inline">
                              {model.label}
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 shrink-0">
                          {model.tags.join(' · ') || 'Live API'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {filteredModels.length === 0 && filteredLiveModels.length === 0 && (
              <p className="text-xs text-zinc-500 py-2">No matching models.</p>
            )}
          </div>
        )}
      </div>

      {lastError && <p className="text-xs text-red-600 dark:text-red-400">{lastError}</p>}

      {/* Minimal Footer Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <div className="text-xs text-emerald-600 dark:text-emerald-400">{notice ?? ''}</div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={resetAllProviders}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-white/[0.06] transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset All
          </button>
          <button
            type="button"
            onClick={handleSaveProviderSection}
            className="px-4 py-1.5 text-xs font-medium rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white transition-colors"
          >
            Save Provider Config
          </button>
        </div>
      </div>
    </section>
  );
}

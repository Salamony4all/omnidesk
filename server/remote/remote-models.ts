import type { DiscoveredModel, GoogleTierPreference, ProviderId } from '../../shared/types.ts';
import { partitionGoogleModels } from '../../shared/google-models.ts';
import type { OmniDeskRuntime } from '../core/runtime.ts';

const ALL_PROVIDER_ORDER: ProviderId[] = [
  'google',
  'anthropic',
  'ollama',
  'openrouter',
  'nvidia',
  'openai',
];

export interface RemoteModelOption {
  id: string;
  label: string;
  tags: string[];
}

export interface RemoteProviderSummary {
  id: ProviderId;
  name: string;
  badge: string;
  verified: boolean;
  configured: boolean;
  selectedModel: string;
  googleTierPreference?: GoogleTierPreference;
}

export interface RemoteModelList {
  activeProvider: ProviderId;
  activeProviderName: string;
  activeTier: 'free' | 'billed' | 'auto';
  activeModel: string;
  activeLiveModel: string;
  providers: RemoteProviderSummary[];
  models: RemoteModelOption[];
  liveModels: RemoteModelOption[];
}

function toOption(model: DiscoveredModel): RemoteModelOption {
  return {
    id: model.id,
    label: model.label || model.id,
    tags: [...(model.tags ?? [])],
  };
}

/** Same agent-model list the desktop header dropdown uses for the active provider. */
export function listRemoteAgentModels(runtime: OmniDeskRuntime): RemoteModelList {
  const pub = runtime.providerStore.getPublicState();
  const provider = pub.providers[pub.activeProvider];
  const partitioned =
    pub.activeProvider === 'google'
      ? partitionGoogleModels(provider.models, { includeSpecializedDefaults: true })
      : null;
  const source = partitioned ? partitioned.agentModels : provider.models;
  const liveSource = partitioned ? partitioned.liveModels : [];

  const models = source.map(toOption);
  if (pub.activeModel && !models.some((model) => model.id === pub.activeModel)) {
    models.unshift({
      id: pub.activeModel,
      label: pub.activeModel,
      tags: [],
    });
  }

  const liveModels = liveSource.map(toOption);
  const activeLiveModel = runtime.getSettings().voice.liveModel || 'gemini-live-1';
  if (activeLiveModel && !liveModels.some((model) => model.id === activeLiveModel)) {
    liveModels.unshift({
      id: activeLiveModel,
      label: activeLiveModel,
      tags: ['Live'],
    });
  }

  const providers: RemoteProviderSummary[] = ALL_PROVIDER_ORDER
    .map((id) => pub.providers[id])
    .filter((p): p is NonNullable<typeof p> => Boolean(p))
    .map((p) => ({
      id: p.id,
      name: p.name,
      badge: p.badge,
      verified: Boolean(p.verified),
      configured: Boolean(
        p.verified ||
          (p.slots && Object.values(p.slots).some((s) => Boolean(s?.configured))) ||
          p.id === 'ollama',
      ),
      selectedModel: p.selectedModel,
      ...(p.googleTierPreference ? { googleTierPreference: p.googleTierPreference } : {}),
    }));

  const activeTier: 'free' | 'billed' | 'auto' =
    pub.activeTier === 'billed' ? 'billed' : pub.activeTier === 'auto' ? 'auto' : 'free';

  return {
    activeProvider: pub.activeProvider,
    activeProviderName: provider.name,
    activeTier,
    activeModel: pub.activeModel,
    activeLiveModel,
    providers,
    models,
    liveModels,
  };
}

export function selectRemoteProvider(
  runtime: OmniDeskRuntime,
  params: { activeProvider?: unknown; googleTierPreference?: unknown },
): RemoteModelList {
  const activeProvider =
    typeof params.activeProvider === 'string' &&
    ALL_PROVIDER_ORDER.includes(params.activeProvider as ProviderId)
      ? (params.activeProvider as ProviderId)
      : undefined;
  const googleTierPreference =
    params.googleTierPreference === 'free' ||
    params.googleTierPreference === 'billed' ||
    params.googleTierPreference === 'auto'
      ? (params.googleTierPreference as GoogleTierPreference)
      : undefined;

  if (!activeProvider && !googleTierPreference) {
    throw new Error('Provide activeProvider or googleTierPreference.');
  }

  runtime.providerStore.updateConfig({
    ...(activeProvider ? { activeProvider, provider: activeProvider } : {}),
    ...(googleTierPreference ? { provider: 'google', googleTierPreference } : {}),
  });
  runtime.notifyProvidersChanged();
  return listRemoteAgentModels(runtime);
}

export function selectRemoteAgentModel(runtime: OmniDeskRuntime, rawModelId: unknown): RemoteModelList {
  const selectedModel = typeof rawModelId === 'string' ? rawModelId.trim() : '';
  if (!selectedModel) {
    throw new Error('selectedModel is required.');
  }
  if (selectedModel.length > 200) {
    throw new Error('selectedModel is too long.');
  }

  const current = listRemoteAgentModels(runtime);
  if (!current.models.some((model) => model.id === selectedModel)) {
    throw new Error('That model is not in the current PC model list.');
  }

  runtime.providerStore.updateConfig({ selectedModel });
  runtime.notifyProvidersChanged();
  return listRemoteAgentModels(runtime);
}

export function selectRemoteLiveModel(runtime: OmniDeskRuntime, rawModelId: unknown): RemoteModelList {
  const selectedModel = typeof rawModelId === 'string' ? rawModelId.trim() : '';
  if (!selectedModel) {
    throw new Error('selectedLiveModel is required.');
  }
  if (selectedModel.length > 200) {
    throw new Error('selectedLiveModel is too long.');
  }
  const current = listRemoteAgentModels(runtime);
  if (current.activeProvider !== 'google') {
    throw new Error('Gemini Live models are available when the PC provider is Google AI.');
  }
  if (!current.liveModels.some((model) => model.id === selectedModel)) {
    throw new Error('That Live model is not in the current PC Live model list.');
  }

  const settings = runtime.getSettings();
  runtime.updateSettings({
    voice: {
      ...settings.voice,
      liveModel: selectedModel,
    },
  });
  return listRemoteAgentModels(runtime);
}

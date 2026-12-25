import type { DiscoveredModel, ProviderId } from '../../shared/types.ts';
import { partitionGoogleModels } from '../../shared/google-models.ts';
import type { OmniDeskRuntime } from '../core/runtime.ts';

export interface RemoteModelOption {
  id: string;
  label: string;
  tags: string[];
}

export interface RemoteModelList {
  activeProvider: ProviderId;
  activeProviderName: string;
  activeModel: string;
  activeLiveModel: string;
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
  const activeLiveModel = runtime.getSettings().voice.liveModel || 'gemini-4-live';
  if (activeLiveModel && !liveModels.some((model) => model.id === activeLiveModel)) {
    liveModels.unshift({
      id: activeLiveModel,
      label: activeLiveModel,
      tags: ['Live'],
    });
  }

  return {
    activeProvider: pub.activeProvider,
    activeProviderName: provider.name,
    activeModel: pub.activeModel,
    activeLiveModel,
    models,
    liveModels,
  };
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

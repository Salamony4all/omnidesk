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
  models: RemoteModelOption[];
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
  const source =
    pub.activeProvider === 'google'
      ? partitionGoogleModels(provider.models, { includeSpecializedDefaults: true }).agentModels
      : provider.models;

  const models = source.map(toOption);
  if (pub.activeModel && !models.some((model) => model.id === pub.activeModel)) {
    models.unshift({
      id: pub.activeModel,
      label: pub.activeModel,
      tags: [],
    });
  }

  return {
    activeProvider: pub.activeProvider,
    activeProviderName: provider.name,
    activeModel: pub.activeModel,
    models,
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

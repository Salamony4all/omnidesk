import test from 'node:test';
import assert from 'node:assert/strict';
import {
  listRemoteAgentModels,
  selectRemoteLiveModel,
  selectRemoteProvider,
} from './remote-models.ts';
import type { OmniDeskRuntime } from '../core/runtime.ts';

function stubRuntime(liveModel = 'gemini-4-live'): OmniDeskRuntime {
  let currentLive = liveModel;
  let activeProvider = 'google';
  let activeTier: 'free' | 'billed' | 'auto' = 'free';
  return {
    getSettings: () => ({ voice: { liveModel: currentLive } }),
    updateSettings: (patch: { voice?: { liveModel?: string } }) => {
      if (patch.voice?.liveModel) currentLive = patch.voice.liveModel;
      return { voice: { liveModel: currentLive } };
    },
    providerStore: {
      getPublicState: () => ({
        activeProvider,
        activeTier,
        activeModel: activeProvider === 'google' ? 'gemini-4-helium' : 'claude-sonnet-4',
        providers: {
          google: {
            id: 'google',
            name: 'Google AI',
            badge: 'G',
            verified: true,
            selectedModel: 'gemini-4-helium',
            googleTierPreference: activeTier,
            slots: { free: { configured: true } },
            models: [
              { id: 'gemini-4-helium', label: 'Helium', provider: 'google', tags: [] },
              { id: 'gemini-4-live', label: 'Gemini 4 Live', provider: 'google', tags: ['Live'] },
              { id: 'gemini-live-1', label: 'Gemini Live 1', provider: 'google', tags: ['Live'] },
            ],
          },
          anthropic: {
            id: 'anthropic',
            name: 'Anthropic',
            badge: 'A',
            verified: false,
            selectedModel: 'claude-sonnet-4',
            slots: {},
            models: [
              { id: 'claude-sonnet-4', label: 'Claude Sonnet 4', provider: 'anthropic', tags: [] },
            ],
          },
        },
      }),
      updateConfig: (patch: { activeProvider?: string; googleTierPreference?: 'free' | 'billed' | 'auto' }) => {
        if (patch.activeProvider) activeProvider = patch.activeProvider;
        if (patch.googleTierPreference) activeTier = patch.googleTierPreference;
      },
    },
    notifyProvidersChanged: () => undefined,
  } as unknown as OmniDeskRuntime;
}

test('phone model list includes Gemini Live models separately from chat models', () => {
  const listed = listRemoteAgentModels(stubRuntime());
  assert.equal(listed.activeModel, 'gemini-4-helium');
  assert.equal(listed.activeLiveModel, 'gemini-4-live');
  assert.ok(listed.models.some((model) => model.id === 'gemini-4-helium'));
  assert.ok(!listed.models.some((model) => model.id === 'gemini-4-live'));
  assert.ok(listed.liveModels.some((model) => model.id === 'gemini-4-live'));
  assert.ok(listed.liveModels.some((model) => model.id === 'gemini-live-1'));
});

test('phone can select a Gemini Live model without changing the chat model', () => {
  const runtime = stubRuntime();
  const listed = selectRemoteLiveModel(runtime, 'gemini-live-1');
  assert.equal(listed.activeLiveModel, 'gemini-live-1');
  assert.equal(listed.activeModel, 'gemini-4-helium');
  assert.throws(() => selectRemoteLiveModel(runtime, 'gemini-4-helium'), /not in the current PC Live model list/);
});

test('phone model list includes providers summary and can switch provider and Google tier', () => {
  const runtime = stubRuntime();
  const initial = listRemoteAgentModels(runtime);
  assert.equal(initial.activeTier, 'free');
  assert.equal(initial.providers.length, 2);
  assert.equal(initial.providers[0].id, 'google');
  assert.equal(initial.providers[0].configured, true);

  const billed = selectRemoteProvider(runtime, { googleTierPreference: 'billed' });
  assert.equal(billed.activeTier, 'billed');

  const anthropic = selectRemoteProvider(runtime, { activeProvider: 'anthropic' });
  assert.equal(anthropic.activeProvider, 'anthropic');
  assert.equal(anthropic.activeModel, 'claude-sonnet-4');
});

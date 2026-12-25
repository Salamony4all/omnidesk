import test from 'node:test';
import assert from 'node:assert/strict';
import { listRemoteAgentModels, selectRemoteLiveModel } from './remote-models.ts';
import type { OmniDeskRuntime } from '../core/runtime.ts';

function stubRuntime(liveModel = 'gemini-4-live'): OmniDeskRuntime {
  let currentLive = liveModel;
  return {
    getSettings: () => ({ voice: { liveModel: currentLive } }),
    updateSettings: (patch: { voice?: { liveModel?: string } }) => {
      if (patch.voice?.liveModel) currentLive = patch.voice.liveModel;
      return { voice: { liveModel: currentLive } };
    },
    providerStore: {
      getPublicState: () => ({
        activeProvider: 'google',
        activeModel: 'gemini-4-helium',
        providers: {
          google: {
            name: 'Google AI',
            models: [
              { id: 'gemini-4-helium', label: 'Helium', provider: 'google', tags: [] },
              { id: 'gemini-4-live', label: 'Gemini 4 Live', provider: 'google', tags: ['Live'] },
              { id: 'gemini-live-1', label: 'Gemini Live 1', provider: 'google', tags: ['Live'] },
            ],
          },
        },
      }),
      updateConfig: () => undefined,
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

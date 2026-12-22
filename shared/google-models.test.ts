import test from 'node:test';
import assert from 'node:assert/strict';
import type { DiscoveredModel } from './types.ts';
import {
  isDedicatedGoogleComputerUseId,
  isGoogleLiveModelId,
  isInteractiveGoogleLiveModelId,
  isNativeGoogleComputerUseId,
  mergeGoogleSpecializedModels,
  partitionGoogleModels,
} from './google-models.ts';

test('identifies Google Live API, dedicated Computer Use, and native Computer Use model IDs', () => {
  assert.equal(isGoogleLiveModelId('gemini-4-live'), true);
  assert.equal(isGoogleLiveModelId('gemini-live-1'), true);
  assert.equal(isGoogleLiveModelId('gemini-2.5-flash-native-audio-preview'), true);
  assert.equal(isGoogleLiveModelId('gemini-3.5-flash-lite'), false);

  assert.equal(isInteractiveGoogleLiveModelId('gemini-4-live'), true);
  assert.equal(isInteractiveGoogleLiveModelId('gemini-live-1'), true);
  assert.equal(isInteractiveGoogleLiveModelId('gemini-3.5-transcribe-live'), false);
  assert.equal(isInteractiveGoogleLiveModelId('gemini-4-live-translate'), false);

  assert.equal(isDedicatedGoogleComputerUseId('computer-use-preview'), true);
  assert.equal(isDedicatedGoogleComputerUseId('gemini-2.5-computer-use-preview-10-2025'), true);
  assert.equal(isDedicatedGoogleComputerUseId('gemini-3.5-flash-lite'), false);

  assert.equal(isNativeGoogleComputerUseId('gemini-3.5-flash-lite'), true);
  assert.equal(isNativeGoogleComputerUseId('gemini-4-hydrogen'), true);
  assert.equal(isNativeGoogleComputerUseId('gemini-4-neon'), true);
  assert.equal(isNativeGoogleComputerUseId('gemini-4-carbon'), true);
  assert.equal(isNativeGoogleComputerUseId('gemini-3.8-flash'), true);
  assert.equal(isNativeGoogleComputerUseId('gemini-3-flash-preview'), true);
  assert.equal(isNativeGoogleComputerUseId('gemini-4-live'), false);
  assert.equal(isNativeGoogleComputerUseId('gemma-4-27b-it'), false);
});

test('mergeGoogleSpecializedModels adds Computer Use Preview and Live API models without duplicating discovered IDs', () => {
  const discovered: DiscoveredModel[] = [
    { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', provider: 'google', tags: ['Vision'] },
    { id: 'gemini-4-live', label: 'Gemini 4 Live (Discovered)', provider: 'google', tags: ['Live'] },
  ];

  const merged = mergeGoogleSpecializedModels(discovered);
  const ids = merged.map((m) => m.id);

  assert.equal(ids.filter((id) => id === 'gemini-4-live').length, 1);
  assert.ok(ids.includes('computer-use-preview'));
  assert.ok(ids.includes('gemini-live-1'));

  const flashLite = merged.find((m) => m.id === 'gemini-3.5-flash-lite');
  assert.ok(flashLite?.tags.includes('Computer Use'));

  const live4 = merged.find((m) => m.id === 'gemini-4-live');
  assert.equal(live4?.label, 'Gemini 4 Live (Discovered)');
  assert.ok(live4?.tags.includes('Live'));
  assert.ok(live4?.tags.includes('Vision'));
});

test('partitionGoogleModels separates Chat/Computer Use models from interactive Live API models in priority order', () => {
  const input: DiscoveredModel[] = [
    { id: 'gemini-3.5-flash-lite', label: '3.5 Flash-Lite', provider: 'google', tags: ['Vision'] },
    { id: 'gemini-helium', label: 'Helium', provider: 'google', tags: ['Vision'] },
    { id: 'gemini-live-1', label: 'Gemini Live 1', provider: 'google', tags: ['Live'] },
    { id: 'gemini-3.5-transcribe-live', label: 'Transcribe Live', provider: 'google', tags: ['Live'] },
  ];

  const part = partitionGoogleModels(input, { includeSpecializedDefaults: true });

  assert.ok(part.agentModels.some((m) => m.id === 'gemini-3.5-flash-lite'));
  assert.ok(part.agentModels.some((m) => m.id === 'computer-use-preview'));
  assert.ok(!part.agentModels.some((m) => m.id === 'gemini-4-live'));
  assert.ok(!part.agentModels.some((m) => m.id === 'gemini-live-1'));

  assert.deepEqual(
    part.liveModels.map((m) => m.id),
    ['gemini-4-live', 'gemini-live-1'],
  );
  // Both gemini-3.5-flash-lite (native) and computer-use-preview (dedicated) count as Computer Use
  assert.equal(part.computerUseCount, 2);
});

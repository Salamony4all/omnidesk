import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DiscoveredModel, WorkerSettings } from '../../shared/types.ts';
import {
  buildGoogleFallbackChain,
  classifyGoogleModel,
  GoogleModelCooldownTracker,
  isGoogleFallbackableError,
  pickBestGoogleModelForTier,
  rankGoogleModelsByTier,
  resolveGoogleThinkingLevel,
} from './google-model-priority.ts';
import { WorkerBrain } from './worker-brain.ts';
import { ProviderStore } from '../core/provider-store.ts';
import { parseGoogleModels } from '../api/providers.ts';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'omnidesk-google-priority-'));
}

const BASE_SETTINGS: WorkerSettings = {
  provider: 'gemini',
  geminiModel: 'gemini-3.5-flash-lite',
  fastVerifierModel: '',
  openaiBaseUrl: 'https://api.openai.com/v1',
  openaiModel: 'gpt-4.1-mini',
  ollamaBaseUrl: 'http://127.0.0.1:11434',
  ollamaModel: 'qwen3-vl',
  safetyPolicy: 'full',
  calmPreClickGuard: true,
  excludeOverlayFromCapture: true,
  hostMode: 'direct',
  noVision: true,
  smartVisionDelta: true,
  autoObserveScreen: false,
  localScreenBufferEnabled: false,
  localScreenBufferMaxFrames: 4,
  coSupportCursor: false,
  autoCompactSessions: true,
  hardStopped: false,
  maxSteps: 6,
  allowedLocalhostPorts: [3000],
  voice: {
    defaultMode: 'ptt',
    liveModel: 'gemini-4-live',
    idleTimeoutSec: 30,
    voiceName: 'Kore',
  },
  updates: {
    channel: 'stable',
    launchAtStartup: false,
  },
  keyStatus: {
    geminiConfigured: true,
    openaiConfigured: false,
    mcpTokenConfigured: false,
    visionForcedDisabledByEnv: false,
  },
};

test('free-tier ranking places high-free-limit fast models first and top strictly-limited models at the end', () => {
  const models: DiscoveredModel[] = [
    { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', provider: 'google', tags: ['Vision'] },
    { id: 'gemini-4-neon', label: 'Gemini 4 Neon', provider: 'google', tags: ['Vision'] },
    { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', provider: 'google', tags: ['Vision'] },
    { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', provider: 'google', tags: ['Vision'] },
    { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash', provider: 'google', tags: ['Vision'] },
    { id: 'gemini-helium', label: 'Gemini Helium', provider: 'google', tags: ['Vision'] },
    { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', provider: 'google', tags: ['Vision'] },
    { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', provider: 'google', tags: ['Vision'] },
    { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite', provider: 'google', tags: ['Vision'] },
    { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', provider: 'google', tags: ['Vision'] },
    { id: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro Preview', provider: 'google', tags: ['Vision'] },
    { id: 'computer-use-preview', label: 'Computer Use', provider: 'google', tags: ['Computer Use', 'Vision'] },
    { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash', provider: 'google', tags: ['Vision'] },
    { id: 'gemini-1.5-pro', label: 'Gemini 1.5 Pro', provider: 'google', tags: ['Vision'] },
    { id: 'gemini-4-live', label: 'Gemini 4 Live', provider: 'google', tags: ['Live', 'Vision'] },
    { id: 'gemini-3.5-flash-tts', label: 'Gemini TTS', provider: 'google', tags: [] },
  ];

  const ranked = rankGoogleModelsByTier(models, 'free');
  const ids = ranked.map((m) => m.id);

  assert.equal(pickBestGoogleModelForTier(models, 'free'), 'gemini-3.5-flash-lite');
  assert.equal(ids[0], 'gemini-3.5-flash-lite');
  assert.equal(ids[1], 'gemini-2.5-flash-lite');
  assert.equal(ids[2], 'gemini-helium');

  // Verify progressive ordering: Flash-Lite -> Balanced Flash -> Strict Limited Pro/Flagship at the end
  assert.ok(ids.indexOf('gemini-2.5-flash-lite') < ids.indexOf('gemini-helium'));
  assert.ok(ids.indexOf('gemini-helium') < ids.indexOf('gemini-3.5-flash'));
  assert.ok(ids.indexOf('gemini-3.5-flash') < ids.indexOf('gemini-2.5-flash'));
  assert.ok(ids.indexOf('gemini-2.5-flash') < ids.indexOf('gemini-3.8-flash'));
  assert.ok(ids.indexOf('gemini-3.8-flash') < ids.indexOf('gemini-4-hydrogen'));
  assert.ok(ids.indexOf('gemini-4-hydrogen') < ids.indexOf('gemini-2.5-pro'));
  assert.ok(ids.indexOf('gemini-2.5-pro') < ids.indexOf('gemini-3.1-pro-preview'));
  assert.ok(ids.indexOf('gemini-3.1-pro-preview') < ids.indexOf('gemini-4-neon'));
  assert.ok(ids.indexOf('gemini-4-neon') < ids.indexOf('gemini-4-carbon'));

  // Billed-only CU and deprecated models sit below active free-tier models
  assert.ok(ids.indexOf('gemini-4-carbon') < ids.indexOf('computer-use-preview'));
  assert.ok(ids.indexOf('computer-use-preview') < ids.indexOf('gemini-2.0-flash'));
});

test('buildGoogleFallbackChain walks from selected model through high-free-limit down to top limited models and excludes non-chat/deprecated', () => {
  const discovered: DiscoveredModel[] = [
    { id: 'gemini-4-carbon', label: 'Carbon', provider: 'google', tags: [] },
    { id: 'gemini-4-neon', label: 'Neon', provider: 'google', tags: [] },
    { id: 'gemini-4-hydrogen', label: 'Hydrogen', provider: 'google', tags: [] },
    { id: 'gemini-3.8-flash', label: '3.8 Flash', provider: 'google', tags: [] },
    { id: 'gemini-3.5-flash-lite', label: '3.5 Flash-Lite', provider: 'google', tags: [] },
    { id: 'gemini-2.5-flash-lite', label: '2.5 Flash-Lite', provider: 'google', tags: [] },
    { id: 'gemini-2.5-pro', label: '2.5 Pro', provider: 'google', tags: [] },
    { id: 'computer-use-preview', label: 'CU', provider: 'google', tags: [] },
    { id: 'gemini-2.0-flash', label: '2.0 Flash', provider: 'google', tags: [] },
    { id: 'gemini-4-live', label: 'Live', provider: 'google', tags: [] },
    { id: 'gemini-4-image', label: 'Image', provider: 'google', tags: [] },
  ];

  const chain = buildGoogleFallbackChain({
    selectedModel: 'gemini-3.8-flash',
    availableModels: discovered,
    keySlot: 'free',
  });

  // Starts with user's selected model, then walks high-limit fast -> balanced -> top limited at the end
  assert.deepEqual(chain, [
    'gemini-3.8-flash',
    'gemini-3.5-flash-lite',
    'gemini-2.5-flash-lite',
    'gemini-4-hydrogen',
    'gemini-2.5-pro',
    'gemini-4-neon',
    'gemini-4-carbon',
  ]);
  assert.ok(!chain.includes('computer-use-preview'));
  assert.ok(!chain.includes('gemini-2.0-flash'));
  assert.ok(!chain.includes('gemini-4-live'));
  assert.ok(!chain.includes('gemini-4-image'));
});

test('GoogleModelCooldownTracker skips recently failed models and recovers after expiry without deadlocking', () => {
  const tracker = new GoogleModelCooldownTracker();
  const discovered: DiscoveredModel[] = [
    { id: 'gemini-3.5-flash-lite', label: 'Lite', provider: 'google', tags: [] },
    { id: 'gemini-helium', label: 'Helium', provider: 'google', tags: [] },
    { id: 'gemini-4-carbon', label: 'Carbon', provider: 'google', tags: [] },
  ];

  const t0 = 1_000_000;
  tracker.markFailed('free', 'gemini-3.5-flash-lite', 60_000, 'high_demand', t0);

  const chain1 = buildGoogleFallbackChain({
    selectedModel: 'gemini-3.5-flash-lite',
    availableModels: discovered,
    keySlot: 'free',
    cooldownTracker: tracker,
    now: t0 + 5_000,
  });
  assert.equal(chain1[0], 'gemini-helium');
  assert.equal(chain1[1], 'gemini-4-carbon');
  assert.equal(chain1[2], 'gemini-3.5-flash-lite');

  // After cooldown expires, gemini-3.5-flash-lite returns to the front
  const chainAfter = buildGoogleFallbackChain({
    selectedModel: 'gemini-3.5-flash-lite',
    availableModels: discovered,
    keySlot: 'free',
    cooldownTracker: tracker,
    now: t0 + 61_000,
  });
  assert.equal(chainAfter[0], 'gemini-3.5-flash-lite');

  // Even if ALL models are cooled down, earliest-expiring model is tried first (never empty)
  tracker.markFailed('free', 'gemini-3.5-flash-lite', 90_000, 'rate_limit', t0);
  tracker.markFailed('free', 'gemini-helium', 30_000, 'high_demand', t0);
  tracker.markFailed('free', 'gemini-4-carbon', 120_000, 'quota', t0);
  const allCooled = buildGoogleFallbackChain({
    selectedModel: 'gemini-3.5-flash-lite',
    availableModels: discovered,
    keySlot: 'free',
    cooldownTracker: tracker,
    now: t0 + 1_000,
  });
  assert.equal(allCooled[0], 'gemini-helium');
});

test('resolveGoogleThinkingLevel optimizes fast interactive latency per model safely', () => {
  assert.equal(resolveGoogleThinkingLevel('gemini-3.5-flash-lite'), 'minimal');
  assert.equal(resolveGoogleThinkingLevel('gemini-helium'), 'minimal');
  assert.equal(resolveGoogleThinkingLevel('gemini-3.8-flash'), 'low');
  assert.equal(resolveGoogleThinkingLevel('gemini-3.5-flash'), 'low');
  assert.equal(resolveGoogleThinkingLevel('gemini-4-hydrogen'), 'low');
  assert.equal(resolveGoogleThinkingLevel('gemini-4-neon'), 'low');
  assert.equal(resolveGoogleThinkingLevel('gemini-4-carbon'), 'low');
  assert.equal(resolveGoogleThinkingLevel('gemini-2.5-flash-lite'), null);
  assert.equal(resolveGoogleThinkingLevel('gemini-2.5-pro'), null);
  assert.equal(resolveGoogleThinkingLevel('gemma-4-27b-it'), null);
  assert.equal(resolveGoogleThinkingLevel('computer-use-preview'), null);
});

test('isGoogleFallbackableError distinguishes recoverable rate/overload/timeout/404 from abort and bad API key', () => {
  assert.equal(
    isGoogleFallbackableError(new Error('503 gemini-4-hydrogen is currently experiencing high demand')).fallbackable,
    true,
  );
  assert.equal(
    isGoogleFallbackableError(new Error('429 RESOURCE_EXHAUSTED: quota exceeded')).fallbackable,
    true,
  );
  assert.equal(
    isGoogleFallbackableError(new Error('Model timed out after 35s')).fallbackable,
    true,
  );
  assert.equal(
    isGoogleFallbackableError(new Error('404 models/foo is not found')).fallbackable,
    true,
  );
  const unusableErr = isGoogleFallbackableError(
    new Error('Unexpected HTTP client error: TypeError: unusable'),
  );
  assert.equal(unusableErr.fallbackable, true);
  assert.equal(unusableErr.reason, 'http_client_error');
  const causeErr = isGoogleFallbackableError(
    new Error('Unexpected HTTP client error', { cause: new TypeError('unusable') }),
  );
  assert.equal(causeErr.fallbackable, true);
  assert.equal(causeErr.reason, 'http_client_error');
  assert.equal(isGoogleFallbackableError(new Error('Task aborted.')).fallbackable, false);
  assert.equal(isGoogleFallbackableError(new Error('401 API_KEY_INVALID')).fallbackable, false);
});

test('WorkerBrain automatically falls back across Free Google models all the way to the top limited model at the end', async () => {
  const dir = makeTempDir();
  try {
    const store = new ProviderStore(dir);
    store.setSlotKey('google', 'free', 'AIzaSyTESTFREEKEY0000001234');
    store.updateConfig({ activeProvider: 'google', provider: 'google', googleTierPreference: 'free' });
    store.recordVerification({
      provider: 'google',
      slot: 'free',
      telemetry: {
        ok: true,
        status: 'verified',
        latencyMs: 50,
        modelCount: 4,
        checkedAt: new Date().toISOString(),
      },
      models: parseGoogleModels({
        models: [
          { name: 'models/gemini-4-carbon', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-4-hydrogen', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-helium', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
        ],
      }),
    });

    // Free key auto-selected the highest free-limit fast model
    assert.equal(store.getPublicState().providers.google.selectedModel, 'gemini-3.5-flash-lite');

    const attempted: string[] = [];
    const fallbackEvents: Array<{ fromModel: string; toModel: string; reason: string }> = [];

    const mockClient = {
      interactions: {
        create: async (req: { model: string }) => {
          attempted.push(req.model);
          if (req.model === 'gemini-3.5-flash-lite') {
            throw new Error('429 RESOURCE_EXHAUSTED: free tier RPM quota exceeded');
          }
          if (req.model === 'gemini-helium') {
            throw new Error('503 gemini-helium is currently experiencing high demand');
          }
          if (req.model === 'gemini-4-hydrogen') {
            throw new Error('Model timed out after 35s.');
          }
          // Reached top strictly-limited model at the very end of the fallback chain!
          return {
            steps: [],
            output_text: `Answered cleanly by ${req.model}`,
          };
        },
      },
    };

    const brain = new WorkerBrain({
      createGoogleClient: () => mockClient as any,
    });

    const res1 = await brain.generateText({
      prompt: 'hi',
      systemInstruction: 'Be concise.',
      settings: BASE_SETTINGS,
      providerStore: store,
      onModelFallback: (info) =>
        fallbackEvents.push({
          fromModel: info.fromModel,
          toModel: info.toModel,
          reason: info.reason,
        }),
    });

    assert.deepEqual(attempted, [
      'gemini-3.5-flash-lite',
      'gemini-helium',
      'gemini-4-hydrogen',
      'gemini-4-carbon',
    ]);
    assert.equal(res1.modelUsed, 'gemini-4-carbon');
    assert.equal(res1.fallbackUsed, true);
    assert.equal(res1.fallbackFrom, 'gemini-3.5-flash-lite');
    assert.equal(res1.text, 'Answered cleanly by gemini-4-carbon');
    assert.equal(fallbackEvents.length, 3);

    // Second turn immediately skips the 3 freshly cooled-down models and hits gemini-4-carbon directly!
    attempted.length = 0;
    const res2 = await brain.generateText({
      prompt: 'second turn',
      systemInstruction: 'Be concise.',
      settings: BASE_SETTINGS,
      providerStore: store,
    });
    assert.deepEqual(attempted, ['gemini-4-carbon']);
    assert.equal(res2.modelUsed, 'gemini-4-carbon');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('WorkerBrain recovers from a mid-loop 503 after step 1 tool execution without repeating the tool call', async () => {
  const dir = makeTempDir();
  try {
    const store = new ProviderStore(dir);
    store.setSlotKey('google', 'free', 'AIzaSyTESTFREEKEY0000009999');
    store.recordVerification({
      provider: 'google',
      slot: 'free',
      telemetry: {
        ok: true,
        status: 'verified',
        latencyMs: 30,
        modelCount: 2,
        checkedAt: new Date().toISOString(),
      },
      models: [
        { id: 'gemini-3.5-flash-lite', label: 'Lite', provider: 'google', tags: ['Vision'] },
        { id: 'gemini-helium', label: 'Helium', provider: 'google', tags: ['Vision'] },
      ],
    });

    let toolCalls = 0;
    let callCount = 0;
    const seenModels: string[] = [];

    const mockClient = {
      interactions: {
        create: async (req: { model: string; input: Array<Record<string, unknown>> }) => {
          callCount += 1;
          seenModels.push(req.model);
          if (callCount === 1) {
            return {
              steps: [
                { type: 'thought', text: 'internal thought', thought_signature: 'opaque_sig_123' },
                { type: 'function_call', id: 'c1', name: 'clipboard_control', arguments: { action: 'read' } },
              ],
            };
          }
          if (callCount === 2 && req.model === 'gemini-3.5-flash-lite') {
            throw new Error('503 Service Unavailable — high demand');
          }
          // Verify opaque thought signature AND unsigned function_call steps were compacted into clean handoff text
          assert.ok(
            !req.input.some(
              (s) =>
                s.type === 'thought' ||
                s.type === 'function_call' ||
                s.type === 'function_result' ||
                'thought_signature' in s,
            ),
            'Thought artifacts and unsigned function_call steps must be compacted into text handoff when switching models mid-loop',
          );
          return {
            steps: [],
            output_text: 'Recovered mid-loop with clipboard result.',
          };
        },
      },
    };

    const brain = new WorkerBrain({
      createGoogleClient: () => mockClient as any,
    });

    const res = await brain.generateText({
      prompt: 'Read my clipboard',
      systemInstruction: 'Be concise.',
      settings: BASE_SETTINGS,
      providerStore: store,
      onExecuteTool: async () => {
        toolCalls += 1;
        return { ok: true, summary: 'Clipboard read', data: { text: 'hello' } };
      },
    });

    assert.equal(toolCalls, 1, 'Tool from step 1 must NOT be repeated on mid-loop fallback');
    assert.deepEqual(seenModels, ['gemini-3.5-flash-lite', 'gemini-3.5-flash-lite', 'gemini-helium']);
    assert.equal(res.modelUsed, 'gemini-helium');
    assert.equal(res.fallbackUsed, true);
    assert.equal(res.text, 'Recovered mid-loop with clipboard result.');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('WorkerBrain self-heals on 400 missing thought_signature mid-loop by compacting tool history', async () => {
  const dir = makeTempDir();
  try {
    const store = new ProviderStore(dir);
    store.setSlotKey('google', 'free', 'AIzaSyTESTFREEKEY0000008888');
    store.recordVerification({
      provider: 'google',
      slot: 'free',
      telemetry: {
        ok: true,
        status: 'verified',
        latencyMs: 25,
        modelCount: 1,
        checkedAt: new Date().toISOString(),
      },
      models: [{ id: 'gemini-3.5-flash-lite', label: 'Lite', provider: 'google', tags: ['Vision'] }],
    });

    let callCount = 0;
    const mockClient = {
      interactions: {
        create: async (req: { model: string; input: Array<Record<string, unknown>> }) => {
          callCount += 1;
          if (callCount === 1) {
            return {
              steps: [
                {
                  type: 'function_call',
                  id: 'c1',
                  name: 'run_command',
                  arguments: { command: 'echo ok' },
                },
              ],
            };
          }
          if (callCount === 2) {
            throw new Error(
              '400 Function call is missing a thought_signature in functionCall parts. Additional data, function call default_api:run_command , position 2.',
            );
          }
          assert.ok(
            !req.input.some((s) => s.type === 'function_call' || s.type === 'function_result'),
            'Self-healing retry must compact unsigned function_call steps into text handoff',
          );
          return {
            steps: [],
            output_text: 'Self-healed after thought_signature 400.',
          };
        },
      },
    };

    const brain = new WorkerBrain({
      createGoogleClient: () => mockClient as any,
    });

    const res = await brain.generateText({
      prompt: 'Create budget sheet',
      systemInstruction: 'Be concise.',
      settings: BASE_SETTINGS,
      providerStore: store,
      onExecuteTool: async () => ({ ok: true, summary: 'Done', data: { stdout: 'ok' } }),
    });

    assert.equal(callCount, 3);
    assert.equal(res.text, 'Self-healed after thought_signature 400.');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ProviderStore re-ranks Google models when switching between Free and Billed tier preferences', () => {
  const dir = makeTempDir();
  try {
    const store = new ProviderStore(dir);
    store.setSlotKey('google', 'free', 'AIzaSyTESTFREE1111111111');
    store.setSlotKey('google', 'billed', 'AIzaSyTESTBILL2222222222');
    store.recordVerification({
      provider: 'google',
      slot: 'free',
      telemetry: {
        ok: true,
        status: 'verified',
        latencyMs: 40,
        modelCount: 3,
        checkedAt: new Date().toISOString(),
      },
      models: [
        { id: 'gemini-4-hydrogen', label: 'Hydrogen', provider: 'google', tags: ['Vision'] },
        { id: 'gemini-4-carbon', label: 'Carbon', provider: 'google', tags: ['Vision'] },
        { id: 'gemini-3.5-flash-lite', label: 'Flash-Lite', provider: 'google', tags: ['Vision'] },
      ],
    });

    // Under default Auto (Free-first), high-limit Flash-Lite is ranked #1 and tagged High Limit / Fast
    let google = store.getPublicState().providers.google;
    assert.equal(google.models[0].id, 'gemini-3.5-flash-lite');
    assert.ok(google.models[0].tags.includes('High Limit'));
    assert.ok(google.models[0].tags.includes('Fast'));
    assert.equal(classifyGoogleModel('gemini-4-carbon').bucket, 'strict_limited_pro');

    // Switching to Billed re-ranks flagship gemini-4-hydrogen to #1
    store.updateConfig({ provider: 'google', googleTierPreference: 'billed' });
    google = store.getPublicState().providers.google;
    assert.equal(google.models[0].id, 'gemini-4-hydrogen');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('WorkerBrain disables SDK internal retries and recovers from "Unexpected HTTP client error: TypeError: unusable" via fresh client retry and model fallback', async () => {
  const dir = makeTempDir();
  try {
    const store = new ProviderStore(dir);
    store.setSlotKey('google', 'free', 'AIzaSyTESTFREEUNUSABLE0001');
    store.updateConfig({ activeProvider: 'google', provider: 'google', googleTierPreference: 'free' });
    store.recordVerification({
      provider: 'google',
      slot: 'free',
      telemetry: {
        ok: true,
        status: 'verified',
        latencyMs: 30,
        modelCount: 2,
        checkedAt: new Date().toISOString(),
      },
      models: [
        { id: 'gemini-3.5-flash', label: '3.5 Flash', provider: 'google', tags: ['Vision'] },
        { id: 'gemini-2.5-flash', label: '2.5 Flash', provider: 'google', tags: ['Vision'] },
      ],
    });
    store.updateConfig({ provider: 'google', selectedModel: 'gemini-3.5-flash' });

    // Case 1: Single transient TypeError: unusable recovers on the SAME model using a fresh client
    let clientsCreated = 0;
    let calls = 0;
    const seenRetriesStrategies: Array<string | undefined> = [];
    const brain1 = new WorkerBrain({
      createGoogleClient: () => {
        clientsCreated += 1;
        const clientId = clientsCreated;
        return {
          interactions: {
            create: async (req: { model: string }, opts?: { retries?: { strategy?: string } }) => {
              calls += 1;
              seenRetriesStrategies.push(opts?.retries?.strategy);
              if (calls === 1) {
                assert.equal(clientId, 1);
                throw new Error('Unexpected HTTP client error: TypeError: unusable');
              }
              assert.equal(clientId, 2, 'Retry must recreate a fresh GoogleGenAI client');
              return { steps: [], output_text: `Recovered on ${req.model}` };
            },
          },
        } as any;
      },
    });

    const res1 = await brain1.generateText({
      prompt: 'open excel',
      systemInstruction: 'Be concise.',
      settings: BASE_SETTINGS,
      providerStore: store,
    });
    assert.equal(res1.modelUsed, 'gemini-3.5-flash');
    assert.equal(res1.text, 'Recovered on gemini-3.5-flash');
    assert.equal(clientsCreated, 2);
    assert.deepEqual(seenRetriesStrategies, ['none', 'none']);

    // Case 2: Persistent TypeError: unusable on primary model retries once then falls back cleanly
    const attemptedModels: string[] = [];
    const brain2 = new WorkerBrain({
      createGoogleClient: () =>
        ({
          interactions: {
            create: async (req: { model: string }) => {
              attemptedModels.push(req.model);
              if (req.model === 'gemini-3.5-flash') {
                throw new Error('Unexpected HTTP client error: TypeError: unusable');
              }
              return { steps: [], output_text: `Fallback succeeded on ${req.model}` };
            },
          },
        }) as any,
    });

    const res2 = await brain2.generateText({
      prompt: 'open excel',
      systemInstruction: 'Be concise.',
      settings: BASE_SETTINGS,
      providerStore: store,
    });
    assert.deepEqual(attemptedModels, [
      'gemini-3.5-flash',
      'gemini-3.5-flash',
      'gemini-2.5-flash',
    ]);
    assert.equal(res2.modelUsed, 'gemini-2.5-flash');
    assert.equal(res2.fallbackUsed, true);
    assert.equal(res2.fallbackReason, 'http_client_error');
    assert.equal(res2.text, 'Fallback succeeded on gemini-2.5-flash');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Google Live API models classify as live_realtime, stay out of REST fallback chains, and computer-use-preview gets Computer Use tag & high billed priority', () => {
  const live4 = classifyGoogleModel('gemini-4-live');
  const live1 = classifyGoogleModel('gemini-live-1');
  const cu = classifyGoogleModel('computer-use-preview');

  assert.equal(live4.bucket, 'live_realtime');
  assert.equal(live4.agentEligible, false);
  assert.ok(live4.tierTags.includes('Live'));

  assert.equal(live1.bucket, 'live_realtime');
  assert.equal(live1.agentEligible, false);
  assert.ok(live1.tierTags.includes('Live'));

  assert.equal(cu.bucket, 'billed_only_cu');
  assert.equal(cu.billedPriority, 92);
  assert.ok(cu.tierTags.includes('Computer Use'));

  const discovered: DiscoveredModel[] = [
    { id: 'gemini-4-live', label: 'Gemini 4 Live', provider: 'google', tags: ['Live', 'Vision'] },
    { id: 'gemini-live-1', label: 'Gemini Live 1', provider: 'google', tags: ['Live', 'Vision'] },
    { id: 'computer-use-preview', label: 'Computer Use Preview', provider: 'google', tags: ['Computer Use', 'Vision'] },
    { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', provider: 'google', tags: ['Vision'] },
    { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', provider: 'google', tags: ['Vision'] },
  ];

  // Even if a Live model ID is accidentally passed as selectedModel, REST fallback skips it cleanly
  const chainFromLive = buildGoogleFallbackChain({
    selectedModel: 'gemini-live-1',
    availableModels: discovered,
    keySlot: 'free',
  });
  assert.ok(!chainFromLive.includes('gemini-live-1'));
  assert.ok(!chainFromLive.includes('gemini-4-live'));
  assert.equal(chainFromLive[0], 'gemini-3.5-flash-lite');

  // On Billed tier, computer-use-preview ranks directly below flagship Gemini 4 Hydrogen
  const billedRanked = rankGoogleModelsByTier(discovered, 'billed').map((m) => m.id);
  assert.equal(billedRanked[0], 'gemini-4-hydrogen');
  assert.equal(billedRanked[1], 'computer-use-preview');
});


import assert from 'node:assert/strict';
import test from 'node:test';
import type { CustomAutomation } from '../../shared/types.ts';
import {
  clearRetainedLocalSnapshots,
  executeLocalPhoneAction,
  executeStandalonePhoneTool,
  listLocalPhoneBrowsers,
  runLocalCustomAutomation,
  stopLocalPhoneGesture,
  tryInstantLocalPhoneCommand,
  type StandaloneBridgeCaller,
} from './standalone-phone-bridge.ts';
import {
  clearStandaloneMessages,
  DEFAULT_STANDALONE_SETTINGS,
  loadStandaloneApiKey,
  loadStandaloneMessages,
  saveStandaloneApiKey,
  saveStandaloneMessages,
  STANDALONE_API_KEY_STORAGE,
} from './standalone-storage.ts';
import {
  formatStandaloneToolRunningLabel,
  runStandaloneGeminiChat,
} from './standalone-gemini-chat.ts';
import {
  buildStandaloneLiveAudioMessage,
  buildStandaloneLiveSetupMessage,
  buildStandaloneLiveTextTurnMessage,
  buildStandaloneLiveToolResponseMessage,
  parseStandaloneLiveServerMessages,
  runStandaloneGeminiLiveTextTurn,
  StandaloneGeminiLiveSession,
} from './standalone-gemini-live.ts';

function createMockBridge(
  handler: (path: string, method: string, body: Record<string, unknown>) => {
    status?: number;
    body: Record<string, unknown>;
  },
): { caller: StandaloneBridgeCaller; calls: Array<{ path: string; method: string; body: Record<string, unknown> }> } {
  const calls: Array<{ path: string; method: string; body: Record<string, unknown> }> = [];
  const caller: StandaloneBridgeCaller = {
    call: (path, method, rawBody) => {
      const parsed = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
      calls.push({ path, method, body: parsed });
      const res = handler(path, method, parsed);
      return JSON.stringify({
        status: res.status ?? 200,
        body: JSON.stringify(res.body),
      });
    },
  };
  return { caller, calls };
}

test('listLocalPhoneBrowsers falls back to /apps and detects Brave - Beta', async () => {
  const { caller } = createMockBridge((path) => {
    if (path === '/browsers') return { status: 400, body: { ok: false, error: 'unsupported path' } };
    if (path === '/apps') {
      return {
        body: {
          ok: true,
          apps: [
            { label: 'Calculator', packageName: 'com.google.android.calculator' },
            { label: 'Brave - Beta', packageName: 'com.brave.browser_beta' },
            { label: 'Chrome', packageName: 'com.android.chrome' },
          ],
        },
      };
    }
    return { status: 404, body: { ok: false } };
  });

  const res = await listLocalPhoneBrowsers(caller);
  assert.equal(res.ok, true);
  assert.deepEqual(
    res.browsers.map((b) => b.packageName),
    ['com.brave.browser_beta', 'com.android.chrome'],
  );
});

test('executeLocalPhoneAction resolves Brave - Beta package on open_url and normalizes tap coords', async () => {
  clearRetainedLocalSnapshots();
  const { caller, calls } = createMockBridge((path) => {
    if (path === '/status') {
      return { body: { ok: true, accessibility: true, width: 1000, height: 2000, screenOn: true } };
    }
    if (path === '/browsers') {
      return {
        body: {
          ok: true,
          browsers: [{ label: 'Brave - Beta', packageName: 'com.brave.browser_beta' }],
        },
      };
    }
    if (path === '/open_url') return { body: { ok: true, result: 'opened' } };
    if (path === '/tap') return { body: { ok: true, result: 'touched' } };
    return { body: { ok: true } };
  });

  const openRes = await executeLocalPhoneAction(
    { action: 'open_url', url: 'https://music.youtube.com', browser: 'brave_beta' },
    { caller },
  );
  assert.equal(openRes.ok, true);
  const openCall = calls.find((c) => c.path === '/open_url');
  assert.equal(openCall?.body.browser, 'com.brave.browser_beta');

  const tapRes = await executeLocalPhoneAction({ action: 'tap', x: 500, y: 250 }, { caller });
  assert.equal(tapRes.ok, true);
  const tapCall = calls.find((c) => c.path === '/tap');
  assert.deepEqual(tapCall?.body, { x: 500, y: 500 });
});

test('runLocalCustomAutomation rejects PC steps and runs phone media steps locally', async () => {
  const { caller, calls } = createMockBridge((path) => {
    if (path === '/status') {
      return { body: { ok: true, accessibility: true, width: 1080, height: 2400, screenOn: true } };
    }
    if (path === '/key') return { body: { ok: true, result: 'key_sent' } };
    return { body: { ok: true } };
  });

  const phoneAuto: CustomAutomation = {
    id: 'p1',
    name: 'Next Track',
    enabled: true,
    triggers: ['next track'],
    steps: [{ id: 's1', kind: 'phone_media', value: 'next' }],
  };
  const okRes = await runLocalCustomAutomation(phoneAuto, { caller });
  assert.equal(okRes.ok, true);
  assert.deepEqual(calls.find((c) => c.path === '/key')?.body, { key: 'MEDIA_NEXT' });

  const pcAuto: CustomAutomation = {
    id: 'pc1',
    name: 'PC Task',
    enabled: true,
    triggers: ['pc task'],
    steps: [{ id: 's1', kind: 'pc_open_url', url: 'https://example.com' }],
  };
  const pcRes = await runLocalCustomAutomation(pcAuto, { caller });
  assert.equal(pcRes.ok, false);
  assert.match(pcRes.error || '', /Pair with your PC/i);
});

test('tryInstantLocalPhoneCommand handles offline media and navigation with zero API key', async () => {
  const { caller, calls } = createMockBridge((path) => {
    if (path === '/status') {
      return { body: { ok: true, accessibility: true, width: 1080, height: 2400, screenOn: true } };
    }
    if (path === '/key') return { body: { ok: true, result: 'key_sent' } };
    return { body: { ok: true } };
  });

  const hit = await tryInstantLocalPhoneCommand('skip song', [], { caller });
  assert.equal(hit.matched, true);
  assert.equal(hit.ok, true);
  assert.deepEqual(calls.find((c) => c.path === '/key')?.body, { key: 'MEDIA_NEXT' });

  calls.length = 0;
  const playHit = await tryInstantLocalPhoneCommand('play music', [], { caller });
  assert.equal(playHit.matched, false);
  assert.equal(calls.length, 0);

  // Explicit PC command must NOT be hijacked by local phone media control
  calls.length = 0;
  const pcSkip = await tryInstantLocalPhoneCommand('play music on my PC', [], { caller });
  assert.equal(pcSkip.matched, false);
  assert.equal(calls.length, 0);
});

test('executeStandalonePhoneTool runs embedded Play Music automation on MEDIA_PLAY when idle', async () => {
  const { caller, calls } = createMockBridge((path) => {
    if (path === '/status') {
      return {
        body: { ok: true, accessibility: true, width: 1080, height: 2400, screenOn: true, mediaPlaying: false },
      };
    }
    if (path === '/open_url') return { body: { ok: true, result: 'opened' } };
    return { body: { ok: true } };
  });

  const embedded: CustomAutomation[] = [
    {
      id: 'yt_music',
      name: 'Play YT Music',
      enabled: true,
      triggers: ['play yt music'],
      steps: [{ id: 's1', kind: 'phone_open_url', url: 'https://music.youtube.com', browser: 'brave' }],
    },
  ];
  const res = await executeStandalonePhoneTool(
    'android_phone_action',
    { action: 'key', key: 'MEDIA_PLAY' },
    embedded,
    { caller },
  );
  assert.equal(res.ok, true);
  assert.match(res.summary, /Play YT Music/);
  assert.equal(calls.some((c) => c.path === '/open_url'), true);
});

test('runStandaloneGeminiChat guides setup when API key is empty and executes functionCall loop when keyed', async () => {
  const { caller, calls } = createMockBridge((path) => {
    if (path === '/status') {
      return { body: { ok: true, accessibility: true, width: 1080, height: 2400, screenOn: true } };
    }
    if (path === '/key') return { body: { ok: true, result: 'key_sent' } };
    return { body: { ok: true } };
  });

  const noKey = await runStandaloneGeminiChat({
    prompt: 'Summarize what I should do today',
    apiKey: '',
    model: 'gemini-2.5-flash',
    history: [],
    customAutomations: [],
    caller,
  });
  assert.equal(noKey.ok, true);
  assert.match(noKey.reply, /Gemini API key/i);

  let fetchTurn = 0;
  const mockFetch = (async () => {
    fetchTurn += 1;
    if (fetchTurn === 1) {
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [
                  {
                    functionCall: {
                      name: 'android_phone_action',
                      args: { action: 'key', key: 'HOME' },
                    },
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{ text: 'Went to your Home screen.' }],
            },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as unknown as typeof fetch;

  const toolSteps: string[] = [];
  const res = await runStandaloneGeminiChat({
    prompt: 'Take me back to the launcher please',
    apiKey: 'AIzaTestKey',
    model: 'gemini-2.5-flash',
    history: [],
    customAutomations: [],
    caller,
    fetchImpl: mockFetch,
    onToolEvent: (ev) => toolSteps.push(`${ev.name}:${ev.status}`),
  });

  assert.equal(res.ok, true);
  assert.equal(res.reply, 'Went to your Home screen.');
  assert.equal(fetchTurn, 2);
  assert.deepEqual(calls.find((c) => c.path === '/key')?.body, { key: 'HOME' });
  assert.deepEqual(toolSteps, ['android_phone_action:running', 'android_phone_action:completed']);
});

test('standalone Gemini Live wire protocol builders and parser follow v1beta schema', () => {
  const setup = buildStandaloneLiveSetupMessage({ model: 'gemini-4-live', liveOnly: false }) as {
    setup: {
      model: string;
      generationConfig: { responseModalities: string[]; thinkingConfig?: unknown };
      realtimeInputConfig?: {
        automaticActivityDetection?: {
          startOfSpeechSensitivity?: string;
          endOfSpeechSensitivity?: string;
          prefixPaddingMs?: number;
          silenceDurationMs?: number;
        };
      };
      contextWindowCompression?: { slidingWindow?: unknown };
      tools: Array<{ functionDeclarations: Array<{ behavior: string; name: string }> }>;
    };
  };
  assert.equal(setup.setup.model, 'models/gemini-4-live');
  assert.deepEqual(setup.setup.generationConfig.responseModalities, ['AUDIO']);
  assert.equal(setup.setup.generationConfig.thinkingConfig, undefined);
  assert.equal(setup.setup.realtimeInputConfig?.automaticActivityDetection?.startOfSpeechSensitivity, 'START_SENSITIVITY_HIGH');
  assert.equal(setup.setup.realtimeInputConfig?.automaticActivityDetection?.endOfSpeechSensitivity, 'END_SENSITIVITY_LOW');
  assert.equal(setup.setup.realtimeInputConfig?.automaticActivityDetection?.prefixPaddingMs, 300);
  assert.equal(setup.setup.realtimeInputConfig?.automaticActivityDetection?.silenceDurationMs, 1000);
  assert.ok(setup.setup.contextWindowCompression?.slidingWindow !== undefined);
  assert.ok(setup.setup.tools[0].functionDeclarations.every((d) => d.behavior === 'NON_BLOCKING'));
  assert.ok(setup.setup.tools[0].functionDeclarations.some((d) => d.name === 'run_steps'));
  assert.ok(setup.setup.tools[0].functionDeclarations.some((d) => d.name === 'delegate_phone_task'));

  const liveOnlySetup = buildStandaloneLiveSetupMessage({ model: 'gemini-4-live', liveOnly: true }) as {
    setup: { tools: Array<{ functionDeclarations: Array<{ name: string }> }> };
  };
  assert.ok(!liveOnlySetup.setup.tools[0].functionDeclarations.some((d) => d.name === 'delegate_phone_task'));

  const audioMsg = buildStandaloneLiveAudioMessage('AQID') as {
    realtimeInput: { audio: { mimeType: string; data: string } };
  };
  assert.equal(audioMsg.realtimeInput.audio.mimeType, 'audio/pcm;rate=16000');
  assert.equal(audioMsg.realtimeInput.audio.data, 'AQID');

  const toolResMsg = buildStandaloneLiveToolResponseMessage([
    { id: 'call_1', name: 'android_phone_action', response: { ok: true } },
  ]) as { toolResponse: { functionResponses: Array<{ id: string; name: string; scheduling?: string }> } };
  assert.equal(toolResMsg.toolResponse.functionResponses[0].id, 'call_1');
  assert.equal(toolResMsg.toolResponse.functionResponses[0].scheduling, 'WHEN_IDLE');

  const noSchedMsg = buildStandaloneLiveToolResponseMessage(
    [{ id: 'call_2', name: 'android_phone_action', response: { ok: true } }],
    { omitScheduling: true },
  ) as { toolResponse: { functionResponses: Array<Record<string, unknown>> } };
  assert.equal('scheduling' in noSchedMsg.toolResponse.functionResponses[0], false);

  const advancedSetup = buildStandaloneLiveSetupMessage({
    model: 'gemini-4-live',
    liveOnly: false,
    thinkingLevel: 'low',
    googleSearch: true,
    proactiveVideo: true,
    customVocabulary: ['OmniDesk', 'YT Music'],
    resumptionHandle: 'res_xyz',
  }) as {
    setup: {
      generationConfig: { thinkingConfig?: { thinkingLevel: string } };
      proactivity?: { proactiveAudio?: boolean; proactiveVideo?: boolean };
      realtimeInputConfig?: { turnCoverage?: string };
      sessionResumption?: { handle?: string };
      inputAudioTranscription?: { customVocabulary?: string[] };
      systemInstruction: { parts: Array<{ text: string }> };
      tools: Array<Record<string, unknown>>;
    };
  };
  assert.deepEqual(advancedSetup.setup.generationConfig.thinkingConfig, { thinkingLevel: 'LOW' });
  assert.deepEqual(advancedSetup.setup.proactivity, { proactiveAudio: true, proactiveVideo: true });
  assert.equal(
    advancedSetup.setup.realtimeInputConfig?.turnCoverage,
    'TURN_INCLUDES_AUDIO_ACTIVITY_AND_ALL_VIDEO',
  );
  assert.deepEqual(advancedSetup.setup.sessionResumption, { handle: 'res_xyz' });
  assert.deepEqual(advancedSetup.setup.inputAudioTranscription, {});
  assert.match(advancedSetup.setup.systemInstruction.parts[0].text, /YT Music/);
  assert.deepEqual(advancedSetup.setup.tools[1], { googleSearch: {} });

  const transcribeSetup = buildStandaloneLiveSetupMessage({
    model: 'gemini-transcribe-live-1',
    customVocabulary: ['OmniDesk'],
  }) as { setup: { inputAudioTranscription?: { customVocabulary?: string[] } } };
  assert.deepEqual(transcribeSetup.setup.inputAudioTranscription?.customVocabulary, ['OmniDesk']);

  const extraParsed = parseStandaloneLiveServerMessages(
    JSON.stringify({
      sessionResumptionUpdate: { resumable: true, newHandle: 'h_99' },
      serverContent: { interactionStatus: 'IDLE' },
    }),
  );
  assert.ok(
    extraParsed.some(
      (e) => e.type === 'sessionResumptionUpdate' && e.resumable === true && e.newHandle === 'h_99',
    ),
  );
  assert.ok(extraParsed.some((e) => e.type === 'interactionStatus' && e.status === 'IDLE'));

  const parsed = parseStandaloneLiveServerMessages(
    JSON.stringify({
      serverContent: {
        interrupted: true,
        inputTranscription: { text: 'Play music' },
        outputTranscription: { text: 'Playing now' },
        modelTurn: {
          parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: 'AAAA' } }],
        },
      },
      toolCall: {
        functionCalls: [{ id: 'c1', name: 'run_custom_automation', args: { name: 'YT Music' } }],
      },
    }),
  );
  assert.ok(parsed.some((e) => e.type === 'interrupted'));
  assert.ok(parsed.some((e) => e.type === 'inputTranscript' && e.text === 'Play music'));
  assert.ok(parsed.some((e) => e.type === 'outputTranscript' && e.text === 'Playing now'));
  assert.ok(parsed.some((e) => e.type === 'audio' && e.data === 'AAAA'));
  assert.ok(parsed.some((e) => e.type === 'toolCall' && e.calls[0].name === 'run_custom_automation'));
});

test('executeStandalonePhoneTool supports batched run_steps sequences', async () => {
  const { caller, calls } = createMockBridge((path) => {
    if (path === '/status') {
      return { body: { ok: true, accessibility: true, width: 1080, height: 2400, screenOn: true } };
    }
    if (path === '/key') return { body: { ok: true, result: 'key_sent' } };
    if (path === '/scroll') return { body: { ok: true, result: 'scrolled' } };
    return { body: { ok: true } };
  });

  const batch = await executeStandalonePhoneTool(
    'run_steps',
    {
      steps: [
        { tool: 'android_phone_action', args: { action: 'key', key: 'HOME' } },
        { tool: 'android_phone_action', args: { action: 'scroll', direction: 'left' } },
      ],
    },
    [],
    { caller },
  );
  assert.equal(batch.ok, true);
  assert.equal(batch.response.executed, 2);
  assert.equal(calls.filter((c) => c.path === '/key').length, 1);
  assert.equal(calls.filter((c) => c.path === '/scroll').length, 1);
});

test('standalone storage isolates API key in native keystore and persists chat history', () => {
  const prevWindow = (globalThis as { window?: unknown }).window;
  const ls = new Map<string, string>();
  let nativeKey = '';
  let nativeChat = '';

  // Seed legacy plaintext key in localStorage to verify one-time migration & scrub
  ls.set(STANDALONE_API_KEY_STORAGE, 'AIzaLegacyPlaintext');
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (k: string) => ls.get(k) ?? null,
      setItem: (k: string, v: string) => {
        ls.set(k, v);
      },
      removeItem: (k: string) => {
        ls.delete(k);
      },
    },
    OmniPhoneLiveNative: {
      getStandaloneApiKey: () => nativeKey,
      saveStandaloneApiKey: (k: string) => {
        nativeKey = k;
      },
      getStandaloneChatJson: () => nativeChat,
      saveStandaloneChatJson: (json: string) => {
        nativeChat = json;
      },
    },
  };

  try {
    // Migration moves legacy key to Keystore and deletes localStorage copy
    assert.equal(loadStandaloneApiKey(), 'AIzaLegacyPlaintext');
    assert.equal(nativeKey, 'AIzaLegacyPlaintext');
    assert.equal(ls.has(STANDALONE_API_KEY_STORAGE), false);

    // Saving a new key never writes plaintext into localStorage
    saveStandaloneApiKey('AIzaNewKey9999');
    assert.equal(nativeKey, 'AIzaNewKey9999');
    assert.equal(ls.has(STANDALONE_API_KEY_STORAGE), false);

    // Chat history round-trips through native storage and clears cleanly
    saveStandaloneMessages([
      { id: 'm1', role: 'user', text: 'Play music', timestamp: '2026-12-28T00:00:00.000Z' },
      { id: 'm2', role: 'assistant', text: 'Playing now.', timestamp: '2026-12-28T00:00:01.000Z' },
    ]);
    assert.equal(loadStandaloneMessages().length, 2);
    clearStandaloneMessages();
    assert.equal(loadStandaloneMessages().length, 0);
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  }
});

test('stopLocalPhoneGesture dispatches POST /stop and tool captions stay human-friendly', () => {
  const { caller, calls } = createMockBridge(() => ({ body: { ok: true, result: 'stopped' } }));
  const res = stopLocalPhoneGesture(caller);
  assert.equal(res.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, '/stop');
  assert.equal(calls[0].method, 'POST');

  assert.equal(formatStandaloneToolRunningLabel('android_phone_screen'), 'Reading phone screen…');
  assert.equal(
    formatStandaloneToolRunningLabel('android_phone_action', { action: 'tap', label: 'Play' }),
    'Tapping "Play"…',
  );
  assert.equal(
    formatStandaloneToolRunningLabel('android_phone_action', { action: 'scroll', direction: 'down' }),
    'Scrolling down…',
  );
  assert.equal(
    formatStandaloneToolRunningLabel('android_phone_action', { action: 'launch_app', package_name: 'Spotify' }),
    'Opening Spotify…',
  );
  assert.equal(
    formatStandaloneToolRunningLabel('run_custom_automation', { name: 'YT Music' }),
    'Running YT Music…',
  );
  assert.equal(formatStandaloneToolRunningLabel('run_steps'), 'Running phone steps…');
  assert.equal(formatStandaloneToolRunningLabel('delegate_phone_task'), 'Completing phone task…');
});

test('StandaloneGeminiLiveSession.updateConfig updates liveOnly, chatModel, and customAutomations mid-session', () => {
  const prevWebSocket = (globalThis as { WebSocket?: unknown }).WebSocket;
  class FakeWebSocket {
    static OPEN = 1;
    readyState = 1;
    binaryType = 'arraybuffer';
    onopen: (() => void) | null = null;
    onmessage: ((ev: { data: unknown }) => void) | null = null;
    onerror: (() => void) | null = null;
    onclose: ((ev: { code: number; reason: string }) => void) | null = null;
    send() {}
    close() {
      this.readyState = 3;
    }
  }
  (globalThis as { WebSocket?: unknown }).WebSocket = FakeWebSocket;
  try {
    const session = new StandaloneGeminiLiveSession({
      apiKey: 'AIzaTest',
      model: 'gemini-4-live',
      chatModel: 'gemini-2.5-flash',
      liveOnly: true,
      customAutomations: [],
      callbacks: {
        onReady() {},
        onAudio() {},
        onInputTranscript() {},
        onOutputTranscript() {},
        onInterrupted() {},
        onToolStatus() {},
        onError() {},
        onClose() {},
      },
    });
    const nextAutos: CustomAutomation[] = [
      {
        id: 'a1',
        name: 'Play Music',
        enabled: true,
        triggers: ['music'],
        steps: [{ id: 's1', kind: 'phone_media', value: 'play_pause' }],
      },
    ];
    session.updateConfig({
      chatModel: 'gemini-2.5-pro',
      liveOnly: false,
      customAutomations: nextAutos,
    });
    const internal = session as unknown as {
      chatModel: string;
      liveOnly: boolean;
      customAutomations: readonly CustomAutomation[];
    };
    assert.equal(internal.chatModel, 'gemini-2.5-pro');
    assert.equal(internal.liveOnly, false);
    assert.equal(internal.customAutomations.length, 1);
    session.close();
  } finally {
    if (prevWebSocket === undefined) {
      delete (globalThis as { WebSocket?: unknown }).WebSocket;
    } else {
      (globalThis as { WebSocket?: unknown }).WebSocket = prevWebSocket;
    }
  }
});

test('DEFAULT_STANDALONE_SETTINGS defaults liveOnly to true and liveModel to gemini-live-1', async () => {
  assert.equal(DEFAULT_STANDALONE_SETTINGS.liveOnly, true);
  assert.equal(DEFAULT_STANDALONE_SETTINGS.liveModel, 'gemini-live-1');
  assert.deepEqual(buildStandaloneLiveTextTurnMessage('Hi', true), {
    clientContent: { turns: [{ role: 'user', parts: [{ text: 'Hi' }] }], turnComplete: true },
  });
  assert.deepEqual(buildStandaloneLiveTextTurnMessage('Hi', false), {
    realtimeInput: { text: 'Hi' },
  });

  const prevWebSocket = (globalThis as { WebSocket?: unknown }).WebSocket;
  const audioChunks: string[] = [];
  let wsInstance: { onmessage?: ((ev: { data: unknown }) => void) | null } | null = null;
  const getWs = () => wsInstance;
  const setWs = (w: { onmessage?: ((ev: { data: unknown }) => void) | null }) => {
    wsInstance = w;
  };
  class FakeTextWs {
    static OPEN = 1;
    readyState = 1;
    binaryType = 'arraybuffer';
    onopen: (() => void) | null = null;
    onmessage: ((ev: { data: unknown }) => void) | null = null;
    onerror: (() => void) | null = null;
    onclose: ((ev: { code: number; reason: string }) => void) | null = null;
    sent: string[] = [];
    constructor() {
      setWs(this);
      setTimeout(() => {
        this.onopen?.();
        setTimeout(() => {
          this.onmessage?.({ data: JSON.stringify({ setupComplete: {} }) });
        }, 2);
      }, 2);
    }
    send(payload: string) {
      this.sent.push(payload);
      const parsed = JSON.parse(payload) as {
        clientContent?: { turnComplete?: boolean };
        toolResponse?: unknown;
      };
      if (parsed.clientContent?.turnComplete === true) {
        setTimeout(() => {
          this.onmessage?.({
            data: JSON.stringify({
              toolCall: {
                functionCalls: [{ id: 'p1', name: 'android_phone_action', args: { action: 'press_key', key: 'HOME' } }],
              },
            }),
          });
        }, 2);
      } else if (parsed.toolResponse) {
        setTimeout(() => {
          this.onmessage?.({
            data: JSON.stringify({
              serverContent: {
                modelTurn: { parts: [{ inlineData: { data: 'MUTED', mimeType: 'audio/pcm' } }] },
                outputTranscription: { text: 'Returned to phone Home screen.' },
                turnComplete: true,
              },
            }),
          });
        }, 2);
      }
    }
    close() {
      this.readyState = 3;
      this.onclose?.({ code: 1000, reason: '' });
    }
  }
  (globalThis as { WebSocket?: unknown }).WebSocket = FakeTextWs;
  const { caller } = createMockBridge(() => ({ body: { ok: true, result: 'HOME pressed' } }));

  try {
    const res = await runStandaloneGeminiLiveTextTurn({
      prompt: 'Check what is on my phone home screen',
      apiKey: 'AIzaTest',
      liveModel: 'gemini-4-live',
      liveOnly: true,
      history: [],
      customAutomations: [],
      caller,
    });
    assert.equal(res.ok, true);
    assert.equal(res.reply, 'Returned to phone Home screen.');
    assert.equal(res.toolSteps.length, 1);
    assert.equal(audioChunks.length, 0);
    assert.ok(wsInstance !== null);

    // With an API key configured, "play music" routes through Live instead of pre-LLM "Paused media" hijack
    const playMusicRes = await runStandaloneGeminiLiveTextTurn({
      prompt: 'play music',
      apiKey: 'AIzaTest',
      liveModel: 'gemini-4-live',
      liveOnly: true,
      history: [],
      customAutomations: [],
      caller,
    });
    assert.equal(playMusicRes.ok, true);
    assert.doesNotMatch(playMusicRes.reply, /Paused media/i);
    assert.equal(playMusicRes.reply, 'Returned to phone Home screen.');

    // Also verify reusing an already-open interactive session mutes audio only during the text turn
    let resolveReady!: () => void;
    const sessionReady = new Promise<void>((resolve) => {
      resolveReady = resolve;
    });
    const session = new StandaloneGeminiLiveSession({
      apiKey: 'AIzaTest',
      model: 'gemini-4-live',
      liveOnly: true,
      customAutomations: [],
      caller,
      callbacks: {
        onReady() {
          resolveReady();
        },
        onAudio(chunk) {
          audioChunks.push(chunk);
        },
        onInputTranscript() {},
        onOutputTranscript() {},
        onInterrupted() {},
        onToolStatus() {},
        onError() {},
        onClose() {},
      },
    });
    await sessionReady;
    const reusedRes = await runStandaloneGeminiLiveTextTurn({
      prompt: 'Check my phone home screen again',
      apiKey: 'AIzaTest',
      liveModel: 'gemini-4-live',
      liveOnly: true,
      history: [],
      customAutomations: [],
      caller,
      activeSession: session,
    });
    assert.equal(reusedRes.ok, true);
    assert.equal(reusedRes.reply, 'Returned to phone Home screen.');
    assert.equal(audioChunks.length, 0);
    // Subsequent voice audio flows normally
    getWs()?.onmessage?.({
      data: JSON.stringify({
        serverContent: {
          modelTurn: { parts: [{ inlineData: { data: 'VOICE_OK', mimeType: 'audio/pcm' } }] },
        },
      }),
    });
    assert.deepEqual(audioChunks, ['VOICE_OK']);
    session.close();

    // Verify quota (1011) on primary model cascades cleanly to the next Live model instead of failing
    const prevLs = (globalThis as { window?: unknown }).window;
    const quotaMap = new Map<string, string>();
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => quotaMap.get(k) ?? null,
        setItem: (k: string, v: string) => quotaMap.set(k, v),
        removeItem: (k: string) => quotaMap.delete(k),
      },
    };
    const attemptedModels: string[] = [];
    class FallbackWs {
      static OPEN = 1;
      readyState = 1;
      binaryType = 'arraybuffer';
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: unknown }) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: ((ev: { code: number; reason: string }) => void) | null = null;
      constructor() {
        setTimeout(() => this.onopen?.(), 2);
      }
      send(payload: string) {
        const parsed = JSON.parse(payload) as {
          setup?: { model?: string };
          clientContent?: { turnComplete?: boolean };
          realtimeInput?: { text?: string };
        };
        if (parsed.setup?.model) {
          attemptedModels.push(parsed.setup.model);
          if (parsed.setup.model === 'models/gemini-live-1') {
            setTimeout(() => {
              this.readyState = 3;
              this.onclose?.({ code: 1011, reason: 'You exceeded your current quota' });
            }, 2);
          } else {
            setTimeout(() => {
              this.onmessage?.({ data: JSON.stringify({ setupComplete: {} }) });
            }, 2);
          }
        } else if (parsed.clientContent?.turnComplete || parsed.realtimeInput?.text) {
          setTimeout(() => {
            this.onmessage?.({
              data: JSON.stringify({
                serverContent: {
                  outputTranscription: { text: 'Answered by fallback Live model.' },
                  turnComplete: true,
                },
              }),
            });
          }, 2);
        }
      }
      close() {
        this.readyState = 3;
      }
    }
    (globalThis as { WebSocket?: unknown }).WebSocket = FallbackWs;
    try {
      const fbRes = await runStandaloneGeminiLiveTextTurn({
        prompt: 'hello',
        apiKey: 'AIzaTest',
        liveModel: 'gemini-live-1',
        liveOnly: true,
        history: [],
        customAutomations: [],
        caller,
      });
      assert.equal(fbRes.ok, true);
      assert.equal(fbRes.reply, 'Answered by fallback Live model.');
      assert.deepEqual(attemptedModels, ['models/gemini-live-1', 'models/gemini-4-live']);
    } finally {
      if (prevLs === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = prevLs;
    }
  } finally {
    if (prevWebSocket === undefined) {
      delete (globalThis as { WebSocket?: unknown }).WebSocket;
    } else {
      (globalThis as { WebSocket?: unknown }).WebSocket = prevWebSocket;
    }
  }
});

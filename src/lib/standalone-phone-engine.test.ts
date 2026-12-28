import assert from 'node:assert/strict';
import test from 'node:test';
import type { CustomAutomation } from '../../shared/types.ts';
import {
  clearRetainedLocalSnapshots,
  executeLocalPhoneAction,
  listLocalPhoneBrowsers,
  runLocalCustomAutomation,
  tryInstantLocalPhoneCommand,
  type StandaloneBridgeCaller,
} from './standalone-phone-bridge.ts';
import { runStandaloneGeminiChat } from './standalone-gemini-chat.ts';
import {
  buildStandaloneLiveAudioMessage,
  buildStandaloneLiveSetupMessage,
  buildStandaloneLiveToolResponseMessage,
  parseStandaloneLiveServerMessages,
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
  const setup = buildStandaloneLiveSetupMessage({ model: 'gemini-4-live' }) as {
    setup: {
      model: string;
      generationConfig: { responseModalities: string[]; thinkingConfig?: unknown };
      tools: Array<{ functionDeclarations: Array<{ behavior: string; name: string }> }>;
    };
  };
  assert.equal(setup.setup.model, 'models/gemini-4-live');
  assert.deepEqual(setup.setup.generationConfig.responseModalities, ['AUDIO']);
  assert.equal(setup.setup.generationConfig.thinkingConfig, undefined);
  assert.ok(setup.setup.tools[0].functionDeclarations.every((d) => d.behavior === 'NON_BLOCKING'));

  const audioMsg = buildStandaloneLiveAudioMessage('AQID') as {
    realtimeInput: { audio: { mimeType: string; data: string } };
  };
  assert.equal(audioMsg.realtimeInput.audio.mimeType, 'audio/pcm;rate=16000');
  assert.equal(audioMsg.realtimeInput.audio.data, 'AQID');

  const toolResMsg = buildStandaloneLiveToolResponseMessage([
    { id: 'call_1', name: 'android_phone_action', response: { ok: true } },
  ]) as { toolResponse: { functionResponses: Array<{ id: string; name: string }> } };
  assert.equal(toolResMsg.toolResponse.functionResponses[0].id, 'call_1');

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

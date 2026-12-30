import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { WebSocket } from 'ws';
import type { GoogleGenAI, LiveServerMessage } from '@google/genai';
import type { OmniDeskRuntime } from '../core/runtime.ts';
import { PriorityArbiter } from '../core/arbiter.ts';
import {
  attachLiveVoiceSession,
  buildLiveFunctionDeclarations,
  buildLiveSystemInstruction,
  resolveLiveSessionModel,
  runActiveLiveTextTurn,
  runSilentLiveChatTurn,
  summarizeLiveToolOutput,
  supportsLiveCustomVocabulary,
  supportsLiveThinkingConfig,
} from './live-voice-bridge.ts';

test('screen sharing stays passive across host takeover and closes on emergency stop', async (t) => {
  const arbiter = new PriorityArbiter('confirm_risky', 'direct');
  const sent: { type: string }[] = [];
  const socket = Object.assign(new EventEmitter(), {
    OPEN: 1,
    readyState: 1,
    send(data: string) {
      sent.push(JSON.parse(data));
    },
    close() {
      this.readyState = 3;
      socket.emit('close');
    },
  });
  t.after(() => socket.close());
  const transcripts: string[] = [];
  let invoke!: (message: Pick<LiveServerMessage, 'toolCall' | 'serverContent'>) => void;
  let actions = 0,
    audio = 0,
    frames = 0;
  const runtime = {
    arbiter,
    getSettings: () => ({
      voice: { liveModel: 'test', idleTimeoutSec: 60, liveToolControl: true },
    }),
    windowsDriver: { getRuntimeMode: () => 'unix-host', hasNativeCaptureProvider: () => false },
    pushSystemMessage() {},
    pushVoiceTranscript(from: string, text: string) {
      transcripts.push(from + ' ' + text);
    },
    executeTool: async () => {
      actions++;
      return { ok: true };
    },
  } as unknown as OmniDeskRuntime;
  const ai = {
    live: {
      connect: async ({ callbacks }: any) => {
        invoke = callbacks.onmessage;
        return {
          close() {},
          sendToolResponse() {},
          sendRealtimeInput(input: any) {
            if (input.audio) audio++;
            if (input.video) frames++;
          },
        };
      },
    },
  } as unknown as GoogleGenAI;
  const message = (data: unknown) => socket.emit('message', JSON.stringify(data));
  const call = () =>
    invoke({ toolCall: { functionCalls: [{ id: 'test', name: 'get_desktop_state', args: {} }] } });
  const host = () => arbiter.acquire({ source: 'mcp_host', taskGoal: 'Check desktop' });
  const lock = host();
  await attachLiveVoiceSession(socket as unknown as WebSocket, runtime, ai);
  message({ type: 'live_screen', enabled: true });
  assert.equal(socket.readyState, 1);
  lock.release();
  message({ audio: 'test' });
  call();
  assert.equal(actions, 0);
  assert.equal(audio, 0);
  assert.equal(arbiter.getState().liveVoiceActive, false);
  message({ type: 'voice', enabled: true });
  message({ audio: 'test' });
  call();
  assert.equal(actions, 1);
  assert.equal(audio, 1);
  invoke({ serverContent: { inputTranscription: { text: 'Hello' } } });
  invoke({ serverContent: { outputTranscription: { text: 'Good ' } } });
  invoke({ serverContent: { outputTranscription: { text: 'morning.' }, turnComplete: true } });
  assert.deepEqual(transcripts, ['user Hello', 'assistant Good morning.']);
  invoke({ serverContent: { outputTranscription: { text: 'Partial reply' } } });
  const takeover = host();
  assert.equal(transcripts.at(-1), 'assistant Partial reply');
  assert.ok(sent.some((m) => m.type === 'yielded'));
  arbiter.forcePauseHost(true);
  assert.equal(socket.readyState, 1);
  takeover.release();
  arbiter.forcePauseHost(false);
  message({ audio: 'test' });
  message({ video: Buffer.alloc(256, 25).toString('base64') });
  call();
  assert.equal(audio, 1);
  assert.equal(actions, 1);
  assert.equal(frames, 1);
  assert.equal(socket.readyState, 1);
  arbiter.abortActive('stop');
  assert.equal(socket.readyState, 3);
  assert.equal(arbiter.listenerCount('voice_yield'), 0);
});

test('Live system instruction switches to phone self-control when the phone is the target', () => {
  const phone = buildLiveSystemInstruction('phone');
  assert.match(phone, /ACTIVE TARGET IS PHONE/);
  assert.match(phone, /android_phone_screen/);
  assert.match(phone, /android_phone_action/);
  assert.match(phone, /Do not call desktop_action/);

  const pc = buildLiveSystemInstruction('pc');
  assert.match(pc, /android_phone_screen/);
  assert.match(pc, /desktop_action/);
  assert.match(pc, /NVIDIA GeForce Overlay/i);
  assert.match(pc, /INSTALLED APPS FIRST/i);
  assert.match(pc, /PHONE HOME SCREEN/i);
  assert.doesNotMatch(pc, /over clicking taskbar\/titlebar icons/i);
  assert.doesNotMatch(pc, /ACTIVE TARGET IS PHONE/);
});

test('Live function declarations expose full control surface with aligned schemas', () => {
  const decls = buildLiveFunctionDeclarations();
  const names = new Set(decls.map((d) => d.name));
  for (const required of [
    'get_desktop_state',
    'compile_ui',
    'find_element',
    'smart_click',
    'desktop_action',
    'run_steps',
    'run_plan',
    'browser_cdp_control',
    'run_command',
    'clipboard_control',
    'file_system',
    'pause_for_user',
    'switch_control_target',
    'android_phone_screen',
    'android_phone_action',
  ]) {
    assert.ok(names.has(required), `Missing tool declaration: ${required}`);
  }
  const desktop = decls.find((d) => d.name === 'desktop_action');
  assert.match(String(desktop?.parameters?.properties?.coord_space?.description), /norm_1000/);
  assert.doesNotMatch(String(desktop?.parameters?.properties?.coord_space?.description), /normalized_1000/);
  assert.match(String(desktop?.parameters?.properties?.action?.description), /\blist_apps\b/);
  assert.match(String(desktop?.parameters?.properties?.action?.description), /\bopen_url\b/);
  const fsDecl = decls.find((d) => d.name === 'file_system');
  assert.match(String(fsDecl?.parameters?.properties?.action?.description), /\bmkdir\b/);
  assert.ok(fsDecl?.parameters?.properties?.append);
  const cdp = decls.find((d) => d.name === 'browser_cdp_control');
  assert.match(String(cdp?.parameters?.properties?.action?.description), /\bfill\b/);
  assert.match(String(cdp?.parameters?.properties?.action?.description), /\bevaluate\b/);
  assert.ok(cdp?.parameters?.properties?.script);

  const runSteps = decls.find((d) => d.name === 'run_steps');
  assert.match(String(runSteps?.description), /\bswitch_control_target\b/);
  assert.match(String(runSteps?.description), /\bfile_system\b/);
  const stepArgsProps = (
    runSteps?.parameters?.properties?.steps as {
      items?: { properties?: { args?: { properties?: Record<string, unknown> } } };
    }
  )?.items?.properties?.args?.properties;
  assert.ok(
    stepArgsProps && Object.keys(stepArgsProps).length > 0,
    'run_steps.steps[].args must define non-empty properties for Gemini schema validation',
  );
  const runPlan = decls.find((d) => d.name === 'run_plan');
  const planArgsProps = (
    runPlan?.parameters?.properties?.steps as {
      items?: { properties?: { args?: { properties?: Record<string, unknown> } } };
    }
  )?.items?.properties?.args?.properties;
  assert.ok(
    planArgsProps && Object.keys(planArgsProps).length > 0,
    'run_plan.steps[].args must define non-empty properties for Gemini schema validation',
  );
});

test('output_mute silences AI audio output while keeping mic input, transcripts, and tool control active', async (t) => {
  const arbiter = new PriorityArbiter('confirm_risky', 'direct');
  const sent: Array<{ type: string; data?: string; muted?: boolean; active?: boolean }> = [];
  const socket = Object.assign(new EventEmitter(), {
    OPEN: 1,
    readyState: 1,
    send(data: string) {
      sent.push(JSON.parse(data));
    },
    close() {
      this.readyState = 3;
      socket.emit('close');
    },
  });
  t.after(() => socket.close());
  const transcripts: string[] = [];
  let invoke!: (message: Pick<LiveServerMessage, 'toolCall' | 'serverContent'>) => void;
  let actions = 0;
  let audioIn = 0;
  const runtime = {
    arbiter,
    getSettings: () => ({
      voice: { liveModel: 'test', idleTimeoutSec: 60, liveToolControl: true, liveOutputMuted: false },
    }),
    windowsDriver: { getRuntimeMode: () => 'unix-host', hasNativeCaptureProvider: () => false },
    pushSystemMessage() {},
    pushVoiceTranscript(from: string, text: string) {
      transcripts.push(`${from}:${text}`);
    },
    executeTool: async () => {
      actions++;
      return { ok: true };
    },
  } as unknown as OmniDeskRuntime;
  const ai = {
    live: {
      connect: async ({ callbacks }: any) => {
        invoke = callbacks.onmessage;
        return {
          close() {},
          sendToolResponse() {},
          sendRealtimeInput(input: any) {
            if (input.audio) audioIn++;
          },
        };
      },
    },
  } as unknown as GoogleGenAI;

  await attachLiveVoiceSession(socket as unknown as WebSocket, runtime, ai);
  const send = (payload: unknown) => socket.emit('message', JSON.stringify(payload));
  const emitAudioAndText = (chunk: string, text: string) =>
    invoke({
      serverContent: {
        modelTurn: { parts: [{ inlineData: { data: chunk } }] },
        outputTranscription: { text },
        turnComplete: true,
      },
    });

  send({ type: 'voice', enabled: true });
  send({ type: 'output_mute', muted: true });
  assert.equal(sent.at(-1)?.type, 'output_mute_status');
  assert.equal(sent.at(-1)?.muted, true);

  // While muted, mic audio still streams, tools still execute, transcripts still save,
  // and spoken audio chunks are NOT forwarded to the client.
  send({ audio: 'mic_chunk_1' });
  invoke({ toolCall: { functionCalls: [{ id: 'c1', name: 'smart_click', args: { label: 'OK' } }] } });
  emitAudioAndText('audio_muted', 'Clicked OK.');
  assert.equal(audioIn, 1);
  assert.equal(actions, 1);
  assert.deepEqual(transcripts, ['assistant:Clicked OK.']);
  assert.equal(sent.filter((m) => m.type === 'audio').length, 0);

  // Unmuting resumes spoken audio forwarding seamlessly without reconnecting.
  send({ type: 'output_mute', muted: false });
  emitAudioAndText('audio_unmuted', 'All done.');
  assert.equal(sent.filter((m) => m.type === 'audio').length, 1);
  assert.equal(sent.filter((m) => m.type === 'audio')[0]?.data, 'audio_unmuted');

  // Hard stop blocks voice activation cleanly.
  arbiter.triggerHardStop('stop');
  assert.equal(socket.readyState, 3);
});

test('multi-tool turns execute sequentially without colliding and propagate spoken userPrompt', async (t) => {
  const arbiter = new PriorityArbiter('confirm_risky', 'direct');
  const socket = Object.assign(new EventEmitter(), {
    OPEN: 1,
    readyState: 1,
    send() {},
    close() {
      this.readyState = 3;
      socket.emit('close');
    },
  });
  t.after(() => socket.close());

  const executionOrder: string[] = [];
  const promptsSeen: Array<string | undefined> = [];
  let inFlight = 0;
  let maxConcurrent = 0;
  const toolResponses: Array<{ id: string; ok: boolean }> = [];
  let invoke!: (message: Pick<LiveServerMessage, 'toolCall' | 'serverContent'>) => void;

  const runtime = {
    arbiter,
    getSettings: () => ({
      voice: { liveModel: 'test', idleTimeoutSec: 60, liveToolControl: true },
    }),
    windowsDriver: { getRuntimeMode: () => 'unix-host', hasNativeCaptureProvider: () => false },
    pushSystemMessage() {},
    pushVoiceTranscript() {},
    executeTool: async (name: string, _args: Record<string, unknown>, ctx: { userPrompt?: string }) => {
      inFlight++;
      maxConcurrent = Math.max(maxConcurrent, inFlight);
      executionOrder.push(`start:${name}`);
      promptsSeen.push(ctx.userPrompt);
      await new Promise((r) => setTimeout(r, 15));
      executionOrder.push(`end:${name}`);
      inFlight--;
      return { ok: true };
    },
  } as unknown as OmniDeskRuntime;

  const ai = {
    live: {
      connect: async ({ callbacks }: any) => {
        invoke = callbacks.onmessage;
        return {
          close() {},
          sendToolResponse(payload: any) {
            for (const resp of payload.functionResponses ?? []) {
              toolResponses.push({ id: resp.id, ok: Boolean(resp.response?.ok) });
            }
          },
          sendRealtimeInput() {},
        };
      },
    },
  } as unknown as GoogleGenAI;

  await attachLiveVoiceSession(socket as unknown as WebSocket, runtime, ai);
  socket.emit('message', JSON.stringify({ type: 'voice', enabled: true }));

  // User speaks a command, then Gemini Live returns two tool calls in a single turn.
  invoke({ serverContent: { inputTranscription: { text: 'Close Notepad and save' } } });
  invoke({
    toolCall: {
      functionCalls: [
        { id: 't1', name: 'compile_ui', args: {} },
        { id: 't2', name: 'smart_click', args: { label: 'Save' } },
      ],
    },
  });

  await new Promise((r) => setTimeout(r, 80));

  assert.equal(maxConcurrent, 1, 'Live tool calls in a single turn must run sequentially');
  assert.deepEqual(executionOrder, [
    'start:compile_ui',
    'end:compile_ui',
    'start:smart_click',
    'end:smart_click',
  ]);
  assert.deepEqual(promptsSeen, ['Close Notepad and save', 'Close Notepad and save']);
  assert.deepEqual(toolResponses, [
    { id: 't1', ok: true },
    { id: 't2', ok: true },
  ]);
});

test('resolveLiveSessionModel migrates legacy gemini-3.8-live to gemini-live-1 and connects in fast default mode (no thinkingConfig) for reliable tool calling', async (t) => {
  assert.equal(resolveLiveSessionModel(''), 'gemini-live-1');
  assert.equal(resolveLiveSessionModel('gemini-3.8-live'), 'gemini-live-1');
  assert.equal(resolveLiveSessionModel('gemini-4-live'), 'gemini-4-live');
  assert.equal(resolveLiveSessionModel('gemini-live-1'), 'gemini-live-1');

  assert.equal(supportsLiveThinkingConfig('gemini-4-live'), true);
  assert.equal(supportsLiveThinkingConfig('gemini-4-live-preview'), true);
  assert.equal(supportsLiveThinkingConfig('gemini-live-1'), true);
  assert.equal(supportsLiveThinkingConfig('gemini-2.5-flash-native-audio-preview'), false);

  const capturedConfigs: Array<{ model: string; hasThinking: boolean }> = [];

  for (const liveModel of ['gemini-4-live', 'gemini-live-1']) {
    const arbiter = new PriorityArbiter('confirm_risky', 'direct');
    const socket = Object.assign(new EventEmitter(), {
      OPEN: 1,
      readyState: 1,
      send() {},
      close() {
        this.readyState = 3;
        socket.emit('close');
      },
    });
    t.after(() => socket.close());

    const runtime = {
      arbiter,
      getSettings: () => ({
        voice: { liveModel, idleTimeoutSec: 60, liveToolControl: true },
      }),
      windowsDriver: { getRuntimeMode: () => 'unix-host', hasNativeCaptureProvider: () => false },
      pushSystemMessage() {},
      pushVoiceTranscript() {},
      executeTool: async () => ({ ok: true }),
    } as unknown as OmniDeskRuntime;

    const ai = {
      live: {
        connect: async ({ model, config }: any) => {
          capturedConfigs.push({
            model,
            hasThinking: Boolean(config?.thinkingConfig),
          });
          return {
            close() {},
            sendToolResponse() {},
            sendRealtimeInput() {},
          };
        },
      },
    } as unknown as GoogleGenAI;

    await attachLiveVoiceSession(socket as unknown as WebSocket, runtime, ai);
    socket.close();
  }

  assert.deepEqual(capturedConfigs, [
    { model: 'gemini-4-live', hasThinking: false },
    { model: 'gemini-live-1', hasThinking: false },
  ]);
});

test('batched tool calls send single WHEN_IDLE response, forward desktop screenshots, and sync mid-session PC/Phone switches via sendContextUpdate', async (t) => {
  const arbiter = new PriorityArbiter('confirm_risky', 'direct');
  const runtimeEmitter = new EventEmitter();
  const sentClient: Array<Record<string, unknown>> = [];
  const socket = Object.assign(new EventEmitter(), {
    OPEN: 1,
    readyState: 1,
    send(data: string) {
      sentClient.push(JSON.parse(data));
    },
    close() {
      this.readyState = 3;
      socket.emit('close');
    },
  });
  t.after(() => socket.close());

  let activeTarget: 'pc' | 'phone' = 'phone';
  let invoke!: (message: Pick<LiveServerMessage, 'toolCall' | 'serverContent'>) => void;
  const toolPayloads: any[] = [];
  const contextUpdates: any[] = [];
  const videoFrames: Array<{ data: string; mimeType: string }> = [];

  const runtime = Object.assign(runtimeEmitter, {
    arbiter,
    getSettings: () => ({
      noVision: false,
      voice: { liveModel: 'gemini-4-live', idleTimeoutSec: 60, liveToolControl: true },
    }),
    windowsDriver: { getRuntimeMode: () => 'unix-host', hasNativeCaptureProvider: () => false },
    getControlTargetState: () => ({
      activeTarget,
      swappedAt: new Date().toISOString(),
      swappedBy: 'system',
      androidConnected: true,
      androidDeviceModel: 'Pixel',
    }),
    setControlTarget: (next: 'pc' | 'phone') => {
      activeTarget = next;
      const state = {
        activeTarget,
        swappedAt: new Date().toISOString(),
        swappedBy: 'phone',
        androidConnected: true,
        androidDeviceModel: 'Pixel',
      };
      runtimeEmitter.emit('sse', { type: 'control_target', data: state });
      return state;
    },
    pushSystemMessage() {},
    pushVoiceTranscript() {},
    executeTool: async (name: string) => {
      if (name === 'switch_control_target') {
        activeTarget = 'pc';
        return { ok: true, activeTarget: 'pc' };
      }
      if (name === 'get_desktop_state') {
        return {
          ok: true,
          activeWindow: 'VS Code',
          screenshotDataUrl: 'data:image/jpeg;base64,AAAA',
        };
      }
      return { ok: true };
    },
  }) as unknown as OmniDeskRuntime;

  const ai = {
    live: {
      connect: async ({ callbacks }: any) => {
        invoke = callbacks.onmessage;
        return {
          close() {},
          sendToolResponse(payload: any) {
            toolPayloads.push(payload);
          },
          sendContextUpdate(payload: any) {
            contextUpdates.push(payload);
          },
          sendRealtimeInput(input: any) {
            if (input.video) videoFrames.push(input.video);
          },
        };
      },
    },
  } as unknown as GoogleGenAI;

  await attachLiveVoiceSession(socket as unknown as WebSocket, runtime, ai);
  socket.emit('message', JSON.stringify({ type: 'voice', enabled: true }));

  // Streaming split user transcript mentioning desktop triggers PC target switch + sendContextUpdate
  invoke({ serverContent: { inputTranscription: { text: 'Can you tell me ' } } });
  invoke({ serverContent: { inputTranscription: { text: 'what is on my desktop right now?' } } });
  assert.equal(activeTarget, 'pc');
  assert.equal(contextUpdates.length, 1);
  assert.doesNotMatch(String(contextUpdates[0].systemInstruction), /ACTIVE TARGET IS PHONE/);

  // External UI swap back to phone propagates via runtime SSE -> sendContextUpdate
  runtimeEmitter.emit('sse', {
    type: 'control_target',
    data: { activeTarget: 'phone', swappedBy: 'pc' },
  });
  assert.equal(contextUpdates.length, 2);
  assert.match(String(contextUpdates[1].systemInstruction), /ACTIVE TARGET IS PHONE/);

  // Batched tool call sends a single functionResponses array with WHEN_IDLE scheduling and forwards JPEG frame
  invoke({
    toolCall: {
      functionCalls: [
        { id: 'b1', name: 'switch_control_target', args: { target: 'pc' } },
        { id: 'b2', name: 'get_desktop_state', args: { include_screenshot: true } },
      ],
    },
  });
  await new Promise((r) => setTimeout(r, 40));

  assert.equal(toolPayloads.length, 1, 'Batched toolCall should send one combined sendToolResponse');
  assert.equal(toolPayloads[0].functionResponses.length, 2);
  assert.equal(toolPayloads[0].functionResponses[0].scheduling, 'WHEN_IDLE');
  assert.equal(toolPayloads[0].functionResponses[1].scheduling, 'WHEN_IDLE');
  assert.deepEqual(videoFrames, [{ data: 'AAAA', mimeType: 'image/jpeg' }]);
});

test('Live session config uses breathing-room VAD (LOW sensitivity + 1100ms silence)', async (t) => {
  const arbiter = new PriorityArbiter('confirm_risky', 'direct');
  const socket = Object.assign(new EventEmitter(), {
    OPEN: 1,
    readyState: 1,
    send() {},
    close() {
      this.readyState = 3;
      socket.emit('close');
    },
  });
  t.after(() => socket.close());
  let capturedConfig: any = null;
  const runtime = {
    arbiter,
    getSettings: () => ({
      voice: { liveModel: 'gemini-4-live', idleTimeoutSec: 60, liveToolControl: true },
    }),
    windowsDriver: { getRuntimeMode: () => 'unix-host', hasNativeCaptureProvider: () => false },
    pushSystemMessage() {},
    pushVoiceTranscript() {},
  } as unknown as OmniDeskRuntime;
  const ai = {
    live: {
      connect: async ({ config }: any) => {
        capturedConfig = config;
        return {
          close() {},
          sendToolResponse() {},
          sendRealtimeInput() {},
        };
      },
    },
  } as unknown as GoogleGenAI;

  await attachLiveVoiceSession(socket as unknown as WebSocket, runtime, ai);
  const vad = capturedConfig?.realtimeInputConfig?.automaticActivityDetection;
  assert.equal(vad?.startOfSpeechSensitivity, 'START_SENSITIVITY_HIGH');
  assert.equal(vad?.endOfSpeechSensitivity, 'END_SENSITIVITY_LOW');
  assert.equal(vad?.prefixPaddingMs, 300);
  assert.equal(vad?.silenceDurationMs, 1000);
});

test('live voice exposes non-blocking hybrid delegation tools and streams sub-step progress labels for both PC and Phone', async (t) => {
  const decls = buildLiveFunctionDeclarations();
  for (const name of ['delegate_desktop_task', 'delegate_browser_task', 'delegate_phone_task']) {
    const decl = decls.find((d) => d.name === name);
    assert.ok(decl, `missing live delegation tool ${name}`);
    assert.equal(decl.behavior, 'NON_BLOCKING', `${name} must be NON_BLOCKING`);
  }

  const pcPrompt = buildLiveSystemInstruction('pc', 'gemini-3.5-pro');
  assert.match(pcPrompt, /delegate_desktop_task/);
  assert.match(pcPrompt, /delegate_phone_task/);
  assert.match(pcPrompt, /gemini-3\.5-pro/);

  const phonePrompt = buildLiveSystemInstruction('phone', 'gemini-3.5-pro');
  assert.match(phonePrompt, /delegate_phone_task/);
  assert.match(phonePrompt, /delegate_desktop_task/);
  assert.match(phonePrompt, /gemini-3\.5-pro/);

  const arbiter = new PriorityArbiter('full', 'direct');
  const sent: Array<Record<string, unknown>> = [];
  const socket = Object.assign(new EventEmitter(), {
    OPEN: 1,
    readyState: 1,
    send(data: string) {
      sent.push(JSON.parse(data));
    },
    close() {
      this.readyState = 3;
      socket.emit('close');
    },
  });
  t.after(() => socket.close());

  const runtimeEmitter = new EventEmitter();
  let invoke!: (message: Pick<LiveServerMessage, 'toolCall' | 'serverContent'>) => void;
  const toolPayloads: any[] = [];

  const runtime = Object.assign(runtimeEmitter, {
    arbiter,
    providerStore: {
      getPublicState: () => ({ activeProvider: 'google', activeModel: 'gemini-3.5-pro' }),
    },
    getSettings: () => ({
      geminiModel: 'gemini-3.5-pro',
      voice: { liveModel: 'gemini-4-live', idleTimeoutSec: 60, liveToolControl: true },
    }),
    getControlTargetState: () => ({ activeTarget: 'phone' as const, androidConnected: true }),
    windowsDriver: { getRuntimeMode: () => 'windows-native', hasNativeCaptureProvider: () => true },
    pushSystemMessage() {},
    pushVoiceTranscript() {},
    executeTool: async (name: string) => {
      if (name === 'delegate_phone_task') {
        runtimeEmitter.emit('sse', {
          type: 'live_action',
          data: { status: 'running', toolName: 'android_phone_action', label: 'Launching WhatsApp' },
        });
        await new Promise((r) => setTimeout(r, 15));
        return {
          ok: true,
          mode: 'delegate',
          target: 'phone',
          model: 'gemini-3.5-pro',
          report: 'Opened WhatsApp and sent the message.',
        };
      }
      return { ok: true };
    },
  }) as unknown as OmniDeskRuntime;

  const ai = {
    live: {
      connect: async ({ callbacks }: any) => {
        invoke = callbacks.onmessage;
        return {
          close() {},
          sendToolResponse(payload: any) {
            toolPayloads.push(payload);
          },
          sendRealtimeInput() {},
        };
      },
    },
  } as unknown as GoogleGenAI;

  await attachLiveVoiceSession(socket as unknown as WebSocket, runtime, ai);
  socket.emit('message', JSON.stringify({ type: 'voice', enabled: true }));

  invoke({
    toolCall: {
      functionCalls: [{ id: 'del1', name: 'delegate_phone_task', args: { goal: 'Send hello on WhatsApp' } }],
    },
  });
  await new Promise((r) => setTimeout(r, 50));

  const toolEvents = sent.filter((m) => m.type === 'tool_status');
  assert.ok(
    toolEvents.some((e) => e.status === 'running' && /Delegating phone task \(gemini-3\.5-pro\)/.test(String(e.label))),
    'initial running tool_status should display delegated target and picked model',
  );
  assert.ok(
    toolEvents.some((e) => e.status === 'running' && e.label === 'Launching WhatsApp'),
    'sub-step live_action SSE events should forward as tool_status progress labels',
  );
  assert.ok(toolEvents.some((e) => e.status === 'completed' && e.name === 'delegate_phone_task'));
  assert.equal(toolPayloads.length, 1);
  assert.equal(toolPayloads[0].functionResponses[0].response.output.report, 'Opened WhatsApp and sent the message.');
});

test('summarizeLiveToolOutput preserves snapshot_id, compact elements, and compact apps list under large payloads', () => {
  const screenResult = {
    ok: true,
    snapshot_id: 'psnap_1234',
    activeApp: 'com.google.android.apps.nexuslauncher',
    summary: 'Read 50 phone controls (psnap_1234).',
    uiTree: 'node '.repeat(2000),
    elements: Array.from({ length: 50 }, (_, i) => ({
      element_id: `ph_${String(i + 1).padStart(2, '0')}`,
      name: i === 4 ? 'YT Music' : `Item ${i + 1}`,
      rawName: i === 4 ? 'YT Music' : `Item ${i + 1}`,
      x: 100 + i,
      y: 200 + i,
      actions: ['click'],
      className: 'android.widget.TextView',
      bounds: { x: 10, y: 20, width: 100, height: 100 },
    })),
    screenshotDataUrl: 'data:image/jpeg;base64,AAAA',
  };
  const screenOut = summarizeLiveToolOutput(screenResult);
  assert.equal(screenOut.snapshot_id, 'psnap_1234');
  assert.equal(screenOut.uiTree, undefined);
  assert.equal(screenOut.screenshotDataUrl, undefined);
  assert.ok(Array.isArray(screenOut.elements));
  assert.equal((screenOut.elements as Array<{ name?: string }>)[4].name, 'YT Music');
  assert.equal((screenOut.elements as Array<unknown>).length, 45);

  const appsResult = {
    ok: true,
    action: 'list_apps',
    summary: 'Found 317 launchable apps on phone',
    data: {
      apps: Array.from({ length: 317 }, (_, i) => ({
        label: i === 12 ? 'YT Music' : `App ${i}`,
        packageName: i === 12 ? 'com.brave.webapp.ytmusic' : `com.example.app${i}`,
      })),
    },
  };
  const appsOut = summarizeLiveToolOutput(appsResult);
  const data = appsOut.data as { apps: string[]; totalApps: number; filterHint?: string };
  assert.equal(data.totalApps, 317);
  assert.equal(data.apps.length, 80);
  assert.equal(data.apps[12], 'YT Music (com.brave.webapp.ytmusic)');
  assert.ok(data.filterHint);
});

test('live voice auto-escalates package_missing and repeated blind taps to delegate_phone_task', async () => {
  const arbiter = new PriorityArbiter('full', 'direct');
  const sent: Array<Record<string, unknown>> = [];
  const toolPayloads: any[] = [];
  const executedTools: Array<{ name: string; args: Record<string, unknown> }> = [];
  const socket = Object.assign(new EventEmitter(), {
    readyState: 1,
    OPEN: 1,
    send(data: string) {
      sent.push(JSON.parse(data));
    },
    close() {},
  });
  let invoke: (msg: LiveServerMessage) => void = () => {};

  const runtime = Object.assign(new EventEmitter(), {
    arbiter,
    windowsDriver: { getRuntimeMode: () => 'windows-host' },
    getSettings: () => ({
      noVision: false,
      voice: {
        liveModel: 'gemini-4-live',
        liveToolControl: true,
        idleTimeoutSec: 60,
        voiceName: 'Zephyr',
      },
    }),
    providerStore: {
      getPublicState: () => ({ activeProvider: 'google', activeModel: 'gemini-4-helium' }),
    },
    getControlTargetState: () => ({ activeTarget: 'phone', androidConnected: true }),
    pushSystemMessage() {},
    pushVoiceTranscript() {},
    async executeTool(name: string, args: Record<string, unknown>) {
      executedTools.push({ name, args });
      if (name === 'android_phone_action' && args.action === 'launch_app') {
        return { ok: false, error: 'package_missing' };
      }
      if (name === 'android_phone_action' && args.action === 'tap') {
        return { ok: true, summary: 'Tapped phone' };
      }
      if (name === 'delegate_phone_task') {
        return {
          ok: true,
          mode: 'delegate',
          target: 'phone',
          model: 'gemini-4-helium',
          report: 'Tapped the YT Music shortcut on the home screen.',
        };
      }
      return { ok: true };
    },
  }) as unknown as OmniDeskRuntime;

  const ai = {
    live: {
      connect: async ({ callbacks }: any) => {
        invoke = callbacks.onmessage;
        return {
          close() {},
          sendToolResponse(payload: any) {
            toolPayloads.push(payload);
          },
          sendRealtimeInput() {},
        };
      },
    },
  } as unknown as GoogleGenAI;

  await attachLiveVoiceSession(socket as unknown as WebSocket, runtime, ai);
  socket.emit('message', JSON.stringify({ type: 'voice', enabled: true }));

  // Turn 1: package_missing auto-escalates immediately to delegate_phone_task
  socket.emit('message', JSON.stringify({ type: 'text', text: 'Open YT Music' }));
  invoke({
    toolCall: {
      functionCalls: [{ id: 'p1', name: 'android_phone_action', args: { action: 'launch_app', package_name: 'YT Music' } }],
    },
  } as unknown as LiveServerMessage);
  await new Promise((r) => setTimeout(r, 40));

  assert.ok(executedTools.some((t) => t.name === 'delegate_phone_task'));
  assert.equal(toolPayloads[0].functionResponses[0].response.escalatedTo, 'delegate_phone_task');
  assert.equal(toolPayloads[0].functionResponses[0].response.report, 'Tapped the YT Music shortcut on the home screen.');

  // Turn 2: two identical blind taps auto-escalate to delegate_phone_task
  executedTools.length = 0;
  socket.emit('message', JSON.stringify({ type: 'text', text: 'Tap YT Music icon' }));
  invoke({
    toolCall: {
      functionCalls: [{ id: 't1', name: 'android_phone_action', args: { action: 'tap', x: 258, y: 529 } }],
    },
  } as unknown as LiveServerMessage);
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(executedTools.filter((t) => t.name === 'delegate_phone_task').length, 0);

  invoke({
    toolCall: {
      functionCalls: [{ id: 't2', name: 'android_phone_action', args: { action: 'tap', x: 260, y: 530 } }],
    },
  } as unknown as LiveServerMessage);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(executedTools.filter((t) => t.name === 'delegate_phone_task').length, 1);
  assert.equal(toolPayloads[2].functionResponses[0].response.escalatedTo, 'delegate_phone_task');
});

test('Direct Live Only mode disables auto-escalation and custom automations trigger immediately', async (t) => {
  const decls = buildLiveFunctionDeclarations();
  const names = new Set(decls.map((d) => d.name));
  assert.ok(names.has('run_custom_automation'));
  const phoneDecl = decls.find((d) => d.name === 'android_phone_action');
  assert.ok(phoneDecl?.parameters?.properties?.browser);

  const instruction = buildLiveSystemInstruction('phone', 'gemini-4-helium', {
    autoDelegate: false,
    customAutomations: [
      {
        id: 'yt_music',
        name: 'Play YT Music',
        enabled: true,
        triggers: ['play music'],
        steps: [{ id: 's1', kind: 'phone_tap_shortcut', value: 'YT Music', browser: 'brave' }],
      },
    ],
  });
  assert.match(instruction, /DIRECT LIVE ONLY/i);
  assert.match(instruction, /DO NOT call delegate_phone_task/i);
  assert.match(instruction, /Play YT Music/);

  const arbiter = new PriorityArbiter('confirm_risky', 'direct');
  const socket = Object.assign(new EventEmitter(), {
    OPEN: 1,
    readyState: 1,
    send() {},
    close() {
      this.readyState = 3;
      socket.emit('close');
    },
  });
  t.after(() => socket.close());

  const executedTools: Array<{ name: string; args: Record<string, unknown> }> = [];
  const toolPayloads: any[] = [];
  const sentTexts: string[] = [];
  let invoke!: (message: LiveServerMessage) => void;

  const runtime = {
    arbiter,
    getControlTargetState: () => ({
      activeTarget: 'phone' as const,
      swappedAt: new Date().toISOString(),
      swappedBy: 'phone' as const,
      androidConnected: true,
    }),
    getSettings: () => ({
      voice: {
        liveModel: 'test',
        idleTimeoutSec: 60,
        liveToolControl: true,
        liveAutoDelegate: false,
        liveOutputMuted: true,
      },
      customAutomations: [
        {
          id: 'yt_music',
          name: 'Play YT Music',
          enabled: true,
          triggers: ['play music'],
          steps: [{ id: 's1', kind: 'phone_tap_shortcut', value: 'YT Music', browser: 'brave' }],
        },
      ],
    }),
    windowsDriver: { getRuntimeMode: () => 'windows-host', hasNativeCaptureProvider: () => false },
    pushSystemMessage() {},
    pushVoiceTranscript() {},
    executeTool: async (name: string, args: Record<string, unknown>) => {
      executedTools.push({ name, args });
      if (name === 'android_phone_action') {
        return { ok: false, error: 'package_missing' };
      }
      if (name === 'run_custom_automation') {
        return { ok: true, summary: 'Opened home-screen shortcut "YT Music"' };
      }
      return { ok: true };
    },
  } as unknown as OmniDeskRuntime;

  const ai = {
    live: {
      connect: async ({ callbacks }: any) => {
        invoke = callbacks.onmessage;
        return {
          close() {},
          sendToolResponse(payload: any) {
            toolPayloads.push(payload);
          },
          sendRealtimeInput(input: any) {
            if (typeof input?.text === 'string') sentTexts.push(input.text);
          },
        };
      },
    },
  } as unknown as GoogleGenAI;

  await attachLiveVoiceSession(socket as unknown as WebSocket, runtime, ai);
  socket.emit('message', JSON.stringify({ type: 'voice', enabled: true }));

  // Custom automation fires immediately when user text matches trigger phrase
  socket.emit('message', JSON.stringify({ type: 'text', text: 'Hey Omni, play music' }));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(executedTools.filter((e) => e.name === 'run_custom_automation').length, 1);
  assert.ok(sentTexts.some((txt) => /already executed/i.test(txt)));

  // Switch target to PC: Phone-only automation must NOT fire for "Hey Omni, play music" or "Play music on my PC"
  const pcRuntime = {
    ...runtime,
    getControlTargetState: () => ({
      activeTarget: 'pc' as const,
      swappedAt: new Date().toISOString(),
      swappedBy: 'pc' as const,
      androidConnected: true,
    }),
  } as unknown as OmniDeskRuntime;
  const pcSocket = Object.assign(new EventEmitter(), {
    OPEN: 1,
    readyState: 1,
    send() {},
    close() {
      this.readyState = 3;
      pcSocket.emit('close');
    },
  });
  t.after(() => pcSocket.close());
  executedTools.length = 0;
  await attachLiveVoiceSession(pcSocket as unknown as WebSocket, pcRuntime, ai);
  pcSocket.emit('message', JSON.stringify({ type: 'voice', enabled: true }));
  pcSocket.emit('message', JSON.stringify({ type: 'text', text: 'Hey Omni, play music' }));
  pcSocket.emit('message', JSON.stringify({ type: 'text', text: 'Play music on my PC' }));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(executedTools.filter((e) => e.name === 'run_custom_automation').length, 0);

  // With liveAutoDelegate=false, package_missing does NOT escalate to delegate_phone_task
  executedTools.length = 0;
  socket.emit('message', JSON.stringify({ type: 'text', text: 'Open Missing App' }));
  invoke({
    toolCall: {
      functionCalls: [{ id: 'p_direct', name: 'android_phone_action', args: { action: 'launch_app', package_name: 'Missing App' } }],
    },
  } as unknown as LiveServerMessage);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(executedTools.filter((e) => e.name === 'delegate_phone_task').length, 0);
  assert.equal(toolPayloads[0].functionResponses[0].response.ok, false);
  assert.equal(toolPayloads[0].functionResponses[0].response.escalatedTo, undefined);
});

test('toggling liveAutoDelegate mid-session pushes updated systemInstruction via sendContextUpdate', async (t) => {
  const arbiter = new PriorityArbiter('confirm_risky', 'direct');
  const runtimeBus = new EventEmitter();
  const socket = Object.assign(new EventEmitter(), {
    OPEN: 1,
    readyState: 1,
    send() {},
    close() {
      this.readyState = 3;
      socket.emit('close');
    },
  });
  t.after(() => socket.close());

  let autoDelegate = true;
  const contextUpdates: string[] = [];

  const runtime = Object.assign(runtimeBus, {
    arbiter,
    getSettings: () => ({
      voice: {
        liveModel: 'test',
        idleTimeoutSec: 60,
        liveToolControl: true,
        liveAutoDelegate: autoDelegate,
        liveOutputMuted: true,
      },
      customAutomations: [],
    }),
    windowsDriver: { getRuntimeMode: () => 'windows-host', hasNativeCaptureProvider: () => false },
    pushSystemMessage() {},
    pushVoiceTranscript() {},
    executeTool: async () => ({ ok: true }),
  }) as unknown as OmniDeskRuntime;

  const ai = {
    live: {
      connect: async () => ({
        close() {},
        sendToolResponse() {},
        sendRealtimeInput() {},
        sendContextUpdate(payload: { systemInstruction?: string }) {
          if (payload?.systemInstruction) contextUpdates.push(payload.systemInstruction);
        },
      }),
    },
  } as unknown as GoogleGenAI;

  await attachLiveVoiceSession(socket as unknown as WebSocket, runtime, ai);

  // Flip to Live Only mode mid-session
  autoDelegate = false;
  runtimeBus.emit('sse', { type: 'settings', data: {} });
  assert.equal(contextUpdates.length, 1);
  assert.match(contextUpdates[0], /DIRECT LIVE ONLY/i);

  // Unchanged settings emit does not spam duplicate updates
  runtimeBus.emit('sse', { type: 'settings', data: {} });
  assert.equal(contextUpdates.length, 1);

  // Flip back to Hybrid mode mid-session
  autoDelegate = true;
  runtimeBus.emit('sse', { type: 'settings', data: {} });
  assert.equal(contextUpdates.length, 2);
  assert.doesNotMatch(contextUpdates[1], /DIRECT LIVE ONLY/i);
});

test('Live Only mode omits delegation tools when requested and blocks unprompted delegate calls at runtime', async (t) => {
  const directOnlyDecls = buildLiveFunctionDeclarations({ includeDelegation: false });
  const directNames = new Set(directOnlyDecls.map((d) => d.name));
  assert.equal(directNames.has('delegate_desktop_task'), false);
  assert.equal(directNames.has('delegate_browser_task'), false);
  assert.equal(directNames.has('delegate_phone_task'), false);
  for (const kept of [
    'desktop_action',
    'file_system',
    'run_steps',
    'run_plan',
    'switch_control_target',
    'android_phone_action',
  ]) {
    assert.ok(directNames.has(kept), `Expected direct declaration: ${kept}`);
  }

  const hybridPrompt = buildLiveSystemInstruction('pc', 'gemini-2.5-pro', { autoDelegate: true });
  assert.match(hybridPrompt, /DIRECT vs DELEGATION GUIDE/);
  assert.match(hybridPrompt, /run_steps/);
  assert.match(hybridPrompt, /run_plan/);
  assert.match(hybridPrompt, /file_system/);
  assert.match(hybridPrompt, /list_apps/);
  assert.match(hybridPrompt, /open_url/);

  const arbiter = new PriorityArbiter('confirm_risky', 'direct');
  const sent: Array<Record<string, unknown>> = [];
  const toolResponses: Array<{ functionResponses?: Array<{ name?: string; response?: Record<string, unknown> }> }> = [];
  const executedTools: string[] = [];
  const socket = Object.assign(new EventEmitter(), {
    OPEN: 1,
    readyState: 1,
    send(data: string) {
      sent.push(JSON.parse(data));
    },
    close() {
      this.readyState = 3;
      socket.emit('close');
    },
  });
  t.after(() => socket.close());

  let invoke!: (message: Pick<LiveServerMessage, 'toolCall' | 'serverContent'>) => void;
  const runtime = {
    arbiter,
    getSettings: () => ({
      voice: {
        liveModel: 'test',
        idleTimeoutSec: 60,
        liveToolControl: true,
        liveAutoDelegate: false,
      },
      customAutomations: [],
    }),
    windowsDriver: { getRuntimeMode: () => 'windows-host', hasNativeCaptureProvider: () => false },
    pushSystemMessage() {},
    pushVoiceTranscript() {},
    executeTool: async (name: string) => {
      executedTools.push(name);
      return { ok: true };
    },
  } as unknown as OmniDeskRuntime;

  const ai = {
    live: {
      connect: async ({ callbacks }: any) => {
        invoke = callbacks.onmessage;
        return {
          close() {},
          sendToolResponse(resp: { functionResponses?: Array<{ name?: string; response?: Record<string, unknown> }> }) {
            toolResponses.push(resp);
          },
          sendRealtimeInput() {},
        };
      },
    },
  } as unknown as GoogleGenAI;

  await attachLiveVoiceSession(socket as unknown as WebSocket, runtime, ai);
  socket.emit('message', JSON.stringify({ type: 'voice', enabled: true }));
  invoke({
    serverContent: { inputTranscription: { text: 'check my installed apps' } },
    toolCall: {
      functionCalls: [{ id: 'del_1', name: 'delegate_desktop_task', args: { goal: 'check apps' } }],
    },
  });
  await new Promise((r) => setTimeout(r, 20));

  assert.deepEqual(executedTools, []);
  const delResp = toolResponses[0]?.functionResponses?.[0];
  assert.equal(delResp?.name, 'delegate_desktop_task');
  assert.equal(delResp?.response?.ok, false);
  assert.equal(delResp?.response?.liveOnly, true);
  assert.ok(sent.some((m) => m.type === 'tool_status' && m.label === 'Live Only: direct mode'));
});

test('gemini-4-live unlocks history seeding, thinkingLevel without scheduling, googleSearch, proactiveVideo, and GoAway resumption', async (t) => {
  const arbiter = new PriorityArbiter('confirm_risky', 'direct');
  const sentClient: Array<Record<string, unknown>> = [];
  const connectCalls: Array<{
    config: Record<string, unknown>;
    onmessage: (m: LiveServerMessage) => void;
    close: () => void;
    seedCalls: Array<Record<string, unknown>>;
    toolResponses: Array<{ functionResponses?: Array<Record<string, unknown>> }>;
  }> = [];

  const socket = Object.assign(new EventEmitter(), {
    OPEN: 1,
    readyState: 1,
    send(data: string) {
      sentClient.push(JSON.parse(data));
    },
    close() {
      this.readyState = 3;
      socket.emit('close');
    },
  });
  t.after(() => socket.close());

  const transcripts: string[] = [];
  const runtime = {
    arbiter,
    sessionStore: {
      prepareModelContext: () => ({
        history: [
          { role: 'user' as const, text: 'Remember project code alpha-7' },
          { role: 'assistant' as const, text: 'Got it, project code is alpha-7.' },
        ],
        memoryBlock: 'Earlier summary: user prefers Brave.',
      }),
    },
    getSettings: () => ({
      voice: {
        liveModel: 'gemini-4-live',
        idleTimeoutSec: 60,
        liveToolControl: true,
        liveAutoDelegate: false,
        liveThinkingLevel: 'low',
        liveGoogleSearch: true,
        liveProactiveVideo: true,
        liveHistorySeeding: true,
      },
      customAutomations: [{ id: 'a1', name: 'Open YT Music', enabled: true, triggers: ['play yt'], steps: [] }],
    }),
    windowsDriver: {
      getRuntimeMode: () => 'windows-host',
      hasNativeCaptureProvider: () => false,
      getQuickPinnedAndDesktopApps: () => ['Antigravity IDE', 'Spotify'],
    },
    pushSystemMessage() {},
    pushVoiceTranscript(from: string, text: string) {
      transcripts.push(`${from}:${text}`);
    },
    executeTool: async () => ({ ok: true }),
  } as unknown as OmniDeskRuntime;

  const ai = {
    live: {
      connect: async ({ config, callbacks }: any) => {
        const record = {
          config,
          onmessage: callbacks.onmessage,
          close() {
            callbacks.onclose?.();
          },
          seedCalls: [] as Array<Record<string, unknown>>,
          toolResponses: [] as Array<{ functionResponses?: Array<Record<string, unknown>> }>,
        };
        connectCalls.push(record);
        return {
          close: () => record.close(),
          sendClientContent: (payload: Record<string, unknown>) => record.seedCalls.push(payload),
          sendToolResponse: (resp: { functionResponses?: Array<Record<string, unknown>> }) =>
            record.toolResponses.push(resp),
          sendRealtimeInput() {},
        };
      },
    },
  } as unknown as GoogleGenAI;

  await attachLiveVoiceSession(socket as unknown as WebSocket, runtime, ai);
  socket.emit('message', JSON.stringify({ type: 'voice', enabled: true }));

  assert.equal(connectCalls.length, 1);
  const cfg = connectCalls[0].config;
  assert.deepEqual(cfg.thinkingConfig, { thinkingLevel: 'LOW' });
  assert.deepEqual(cfg.proactivity, { proactiveAudio: true, proactiveVideo: true });
  assert.equal(
    (cfg.realtimeInputConfig as Record<string, unknown>)?.turnCoverage,
    'TURN_INCLUDES_AUDIO_ACTIVITY_AND_ALL_VIDEO',
  );
  const tools = cfg.tools as Array<Record<string, unknown>>;
  assert.ok(Array.isArray(tools[0].functionDeclarations));
  assert.deepEqual(tools[1], { googleSearch: {} });
  // Conversational models reject inputAudioTranscription.customVocabulary with 1007;
  // phrases are placed into systemInstruction instead.
  assert.deepEqual(cfg.inputAudioTranscription, {});
  assert.equal(supportsLiveCustomVocabulary('gemini-4-live'), false);
  assert.equal(supportsLiveCustomVocabulary('gemini-live-1'), false);
  assert.equal(supportsLiveCustomVocabulary('gemini-transcribe-live-1'), true);
  assert.match(String(cfg.systemInstruction), /Antigravity IDE/);
  assert.match(String(cfg.systemInstruction), /Open YT Music/);

  // History seeded cleanly on gemini-4-live
  assert.equal(connectCalls[0].seedCalls.length, 1);
  assert.equal(connectCalls[0].seedCalls[0].turnComplete, false);
  const seedTurns = connectCalls[0].seedCalls[0].turns as Array<{ role: string; parts: Array<{ text: string }> }>;
  assert.equal(seedTurns[0].role, 'user');
  assert.match(seedTurns[0].parts[0].text, /alpha-7/);
  assert.equal(seedTurns[1].role, 'model');

  // Tool response omits `scheduling` under thinkingLevel='LOW'
  connectCalls[0].onmessage({
    toolCall: {
      functionCalls: [{ id: 'tc_1', name: 'desktop_action', args: { action: 'list_apps' } }],
    },
  } as unknown as LiveServerMessage);
  await new Promise((r) => setTimeout(r, 25));
  const fr = connectCalls[0].toolResponses[0]?.functionResponses?.[0];
  assert.equal(fr?.id, 'tc_1');
  assert.equal('scheduling' in (fr ?? {}), false);

  // Under thinking, wait for interactionStatus === 'IDLE' rather than intermediate turnComplete
  connectCalls[0].onmessage({
    serverContent: {
      interactionStatus: 'IN_PROGRESS',
      outputTranscription: { text: 'Thinking… ' },
      turnComplete: true,
    },
  } as unknown as LiveServerMessage);
  assert.equal(transcripts.length, 0);
  connectCalls[0].onmessage({
    serverContent: {
      interactionStatus: 'IDLE',
      outputTranscription: { text: 'Done.' },
    },
  } as unknown as LiveServerMessage);
  assert.deepEqual(transcripts, ['assistant:Thinking… Done.']);

  // GoAway rotates upstream using the latest resumable handle without closing client socket
  connectCalls[0].onmessage({
    sessionResumptionUpdate: { resumable: true, newHandle: 'handle_abc123' },
  } as unknown as LiveServerMessage);
  connectCalls[0].onmessage({
    goAway: { timeLeft: '45s' },
  } as unknown as LiveServerMessage);
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(connectCalls.length, 2);
  assert.deepEqual(connectCalls[1].config.sessionResumption, { handle: 'handle_abc123' });
  assert.equal(socket.readyState, 1);
  assert.ok(sentClient.some((m) => m.type === 'session_resumed' && m.timeLeft === '45s'));
});

test('runSilentLiveChatTurn executes tools under text_chat parentTaskId, seeds history once, emits zero audio, and returns final text', async () => {
  const arbiter = new PriorityArbiter('confirm_risky', 'direct');
  const lock = arbiter.acquire({
    source: 'text_chat',
    taskGoal: 'check apps',
    device: 'pc',
  });
  const seedCalls: Array<Record<string, unknown>> = [];
  const clientCalls: Array<Record<string, unknown>> = [];
  const execContexts: Array<Record<string, unknown>> = [];
  const transcripts: string[] = [];

  const runtime = Object.assign(new EventEmitter(), {
    arbiter,
    getSettings: () => ({
      noVision: false,
      geminiModel: 'gemini-4-hydrogen',
      customAutomations: [],
      voice: {
        liveModel: 'gemini-4-live',
        liveToolControl: true,
        liveAutoDelegate: false,
        liveOutputMuted: false,
        liveHistorySeeding: true,
        idleTimeoutSec: 60,
        voiceName: 'Zephyr',
      },
    }),
    providerStore: {
      getPublicState: () => ({ activeProvider: 'google', activeModel: 'gemini-4-hydrogen' }),
    },
    getControlTargetState: () => ({ activeTarget: 'pc' as const, androidConnected: false }),
    windowsDriver: {
      getRuntimeMode: () => 'windows-host',
      hasNativeCaptureProvider: () => false,
      getQuickPinnedAndDesktopApps: () => ['Spotify'],
    },
    pushSystemMessage() {},
    pushVoiceTranscript(role: string, text: string) {
      transcripts.push(`${role}:${text}`);
    },
    async executeTool(_name: string, _args: Record<string, unknown>, ctx: Record<string, unknown>) {
      execContexts.push(ctx);
      return { ok: true, summary: 'Found Spotify.' };
    },
  }) as unknown as OmniDeskRuntime;

  let onMsg!: (m: LiveServerMessage) => void;
  const ai = {
    live: {
      connect: async ({ callbacks }: any) => {
        onMsg = callbacks.onmessage;
        return {
          close() {},
          sendToolResponse() {
            setTimeout(() => {
              onMsg({
                serverContent: {
                  modelTurn: { parts: [{ inlineData: { data: 'AAAA', mimeType: 'audio/pcm' } }] },
                  outputTranscription: { text: 'Spotify is installed.' },
                  turnComplete: true,
                },
              } as unknown as LiveServerMessage);
            }, 5);
          },
          sendRealtimeInput() {},
          sendClientContent(payload: Record<string, unknown>) {
            if (payload.turnComplete === false) {
              seedCalls.push(payload);
            } else {
              clientCalls.push(payload);
              setTimeout(() => {
                onMsg({
                  toolCall: {
                    functionCalls: [{ id: 't1', name: 'desktop_action', args: { action: 'list_apps' } }],
                  },
                } as unknown as LiveServerMessage);
              }, 5);
            }
          },
        };
      },
    },
  } as unknown as GoogleGenAI;

  try {
    const result = await runSilentLiveChatTurn(
      runtime,
      {
        prompt: 'Is Spotify installed?',
        parentTaskId: lock.taskId,
        seededContext: {
          history: [
            { role: 'user', text: 'Hi' },
            { role: 'assistant', text: 'Hello!' },
          ],
          memoryBlock: '',
        },
        signal: lock.signal,
      },
      ai,
    );
    assert.equal(result.text, 'Spotify is installed.');
    assert.equal(result.toolsExecuted, 1);
    assert.equal(seedCalls.length, 1);
    assert.equal(clientCalls.length, 1);
    assert.equal(execContexts.length, 1);
    assert.equal(execContexts[0].source, 'text_chat');
    assert.equal(execContexts[0].parentTaskId, lock.taskId);
    assert.deepEqual(transcripts, []);
  } finally {
    lock.release();
  }
});

test('runActiveLiveTextTurn mutes audio packets during text turn and resumes audio on next spoken turn', async (t) => {
  const arbiter = new PriorityArbiter('confirm_risky', 'direct');
  const sent: Array<Record<string, unknown>> = [];
  const socket = Object.assign(new EventEmitter(), {
    OPEN: 1,
    readyState: 1,
    send(data: string) {
      sent.push(JSON.parse(data));
    },
    close() {
      this.readyState = 3;
      socket.emit('close');
    },
  });
  t.after(() => socket.close());

  const runtime = Object.assign(new EventEmitter(), {
    arbiter,
    getSettings: () => ({
      noVision: false,
      customAutomations: [],
      voice: {
        liveModel: 'gemini-4-live',
        liveToolControl: true,
        liveAutoDelegate: false,
        liveOutputMuted: false,
        idleTimeoutSec: 60,
        voiceName: 'Zephyr',
      },
    }),
    providerStore: {
      getPublicState: () => ({ activeProvider: 'google', activeModel: 'gemini-4-hydrogen' }),
    },
    getControlTargetState: () => ({ activeTarget: 'pc' as const, androidConnected: false }),
    windowsDriver: {
      getRuntimeMode: () => 'windows-host',
      hasNativeCaptureProvider: () => false,
    },
    pushSystemMessage() {},
    pushVoiceTranscript() {},
    async executeTool() {
      return { ok: true };
    },
  }) as unknown as OmniDeskRuntime;

  let onMsg!: (m: LiveServerMessage) => void;
  const ai = {
    live: {
      connect: async ({ callbacks }: any) => {
        onMsg = callbacks.onmessage;
        return {
          close() {},
          sendToolResponse() {},
          sendRealtimeInput() {},
          sendClientContent() {
            setTimeout(() => {
              onMsg({
                serverContent: {
                  modelTurn: { parts: [{ inlineData: { data: 'MUTED_PCM', mimeType: 'audio/pcm' } }] },
                  outputTranscription: { text: 'Silent reply.' },
                  turnComplete: true,
                },
              } as unknown as LiveServerMessage);
            }, 5);
          },
        };
      },
    },
  } as unknown as GoogleGenAI;

  await attachLiveVoiceSession(socket as unknown as WebSocket, runtime, ai, { autoEnableVoice: true });
  const textRes = await runActiveLiveTextTurn(runtime, { prompt: 'Hello via text' });
  assert.equal(textRes.text, 'Silent reply.');
  assert.equal(sent.filter((m) => m.type === 'audio').length, 0);

  // Subsequent spoken voice turn resumes audio normally because outputMuted stayed false
  onMsg({
    serverContent: {
      modelTurn: { parts: [{ inlineData: { data: 'SPOKEN_PCM', mimeType: 'audio/pcm' } }] },
      outputTranscription: { text: 'Spoken reply.' },
      turnComplete: true,
    },
  } as unknown as LiveServerMessage);
  const audioPackets = sent.filter((m) => m.type === 'audio');
  assert.equal(audioPackets.length, 1);
  assert.equal(audioPackets[0].data, 'SPOKEN_PCM');
});

test('attachLiveVoiceSession escapes hanging SDK connect() on early 1007 onclose and falls back cleanly', async (t) => {
  const arbiter = new PriorityArbiter('confirm_risky', 'direct');
  const sent: Array<Record<string, unknown>> = [];
  const socket = Object.assign(new EventEmitter(), {
    OPEN: 1,
    readyState: 1,
    send(data: string) {
      sent.push(JSON.parse(data));
    },
    close() {
      this.readyState = 3;
      socket.emit('close');
    },
  });
  t.after(() => socket.close());

  const attempts: string[] = [];
  const runtime = Object.assign(new EventEmitter(), {
    arbiter,
    getSettings: () => ({
      noVision: false,
      customAutomations: [],
      voice: {
        liveModel: 'gemini-4-live',
        liveToolControl: true,
        liveAutoDelegate: false,
        liveOutputMuted: true,
        idleTimeoutSec: 60,
        voiceName: 'Zephyr',
      },
    }),
    providerStore: {
      getPublicState: () => ({ activeProvider: 'google', activeModel: 'gemini-4-neon' }),
    },
    getControlTargetState: () => ({ activeTarget: 'pc' as const, androidConnected: false }),
    windowsDriver: {
      getRuntimeMode: () => 'windows-host',
      hasNativeCaptureProvider: () => false,
    },
    pushSystemMessage() {},
    pushVoiceTranscript() {},
    async executeTool() {
      return { ok: true };
    },
  }) as unknown as OmniDeskRuntime;

  const ai = {
    live: {
      connect: ({ model, callbacks }: any) => {
        attempts.push(String(model));
        if (attempts.length === 1) {
          // Simulate @google/genai 2.4.0 bug: onclose fires with 1007 while connect() promise never resolves
          setTimeout(() => {
            callbacks.onclose?.({ code: 1007, reason: 'Invalid setup argument' });
          }, 5);
          return new Promise(() => {});
        }
        return Promise.resolve({
          close() {},
          sendToolResponse() {},
          sendRealtimeInput() {},
        });
      },
    },
  } as unknown as GoogleGenAI;

  const startedAt = Date.now();
  await attachLiveVoiceSession(socket as unknown as WebSocket, runtime, ai, { autoEnableVoice: true });
  const elapsedMs = Date.now() - startedAt;
  assert.ok(elapsedMs < 2000, `expected fast fallback, took ${elapsedMs}ms`);
  assert.equal(attempts.length, 2);
  assert.equal(socket.readyState, 1);
  assert.ok(sent.some((m) => m.type === 'status' && m.connected === true));
});

test('attachLiveVoiceSession skips seeding old text chat when freshSessionPerTask is true and seeds when false', async (t) => {
  const runCase = async (freshSessionPerTask: boolean) => {
    const arbiter = new PriorityArbiter('confirm_risky', 'direct');
    const seedCalls: Array<Record<string, unknown>> = [];
    const socket = Object.assign(new EventEmitter(), {
      OPEN: 1,
      readyState: 1,
      send() {},
      close() {
        this.readyState = 3;
        socket.emit('close');
      },
    });
    t.after(() => socket.close());

    const runtime = {
      arbiter,
      sessionStore: {
        prepareModelContext: () => ({
          history: [
            { role: 'user' as const, text: 'Old task request' },
            { role: 'assistant' as const, text: 'Old task answer' },
          ],
          memoryBlock: 'Earlier summary: old task.',
        }),
      },
      getSettings: () => ({
        freshSessionPerTask,
        voice: {
          liveModel: 'gemini-4-live',
          idleTimeoutSec: 60,
          liveToolControl: true,
          liveAutoDelegate: false,
          liveHistorySeeding: true,
        },
      }),
      windowsDriver: {
        getRuntimeMode: () => 'windows-host',
        hasNativeCaptureProvider: () => false,
      },
      pushSystemMessage() {},
      pushVoiceTranscript() {},
      executeTool: async () => ({ ok: true }),
    } as unknown as OmniDeskRuntime;

    const ai = {
      live: {
        connect: async () => ({
          close() {},
          sendClientContent: (payload: Record<string, unknown>) => seedCalls.push(payload),
          sendToolResponse() {},
          sendRealtimeInput() {},
        }),
      },
    } as unknown as GoogleGenAI;

    await attachLiveVoiceSession(socket as unknown as WebSocket, runtime, ai);
    socket.emit('message', JSON.stringify({ type: 'voice', enabled: true }));
    await new Promise((r) => setTimeout(r, 15));
    return seedCalls;
  };

  const freshSeeds = await runCase(true);
  assert.equal(freshSeeds.length, 0);

  const persistentSeeds = await runCase(false);
  assert.equal(persistentSeeds.length, 1);
  assert.equal(persistentSeeds[0].turnComplete, false);
});

test('attachLiveVoiceSession buffers early voice/mute/audio messages sent before connect() resolves', async (t) => {
  const arbiter = new PriorityArbiter('confirm_risky', 'direct');
  const sent: Array<Record<string, unknown>> = [];
  const audioForwarded: string[] = [];
  const socket = Object.assign(new EventEmitter(), {
    OPEN: 1,
    readyState: 1,
    send(data: string) {
      sent.push(JSON.parse(data));
    },
    close() {
      this.readyState = 3;
      socket.emit('close');
    },
  });
  t.after(() => socket.close());

  let resolveConnect!: (session: any) => void;
  const ai = {
    live: {
      connect: () =>
        new Promise((resolve) => {
          resolveConnect = resolve;
        }),
    },
  } as unknown as GoogleGenAI;

  const runtime = {
    arbiter,
    getSettings: () => ({
      noVision: false,
      voice: {
        liveModel: 'gemini-live-1',
        idleTimeoutSec: 60,
        liveToolControl: true,
        liveOutputMuted: true,
      },
    }),
    windowsDriver: { getRuntimeMode: () => 'unix-host', hasNativeCaptureProvider: () => false },
    pushSystemMessage() {},
    pushVoiceTranscript() {},
  } as unknown as OmniDeskRuntime;

  const attachPromise = attachLiveVoiceSession(socket as unknown as WebSocket, runtime, ai);
  // Emit messages immediately while upstream Gemini handshake is still pending
  socket.emit('message', JSON.stringify({ type: 'voice', enabled: true }));
  socket.emit('message', JSON.stringify({ type: 'output_mute', muted: false }));
  socket.emit('message', JSON.stringify({ audio: 'EARLY_PCM_1' }));
  socket.emit('message', JSON.stringify({ audio: 'EARLY_PCM_2' }));

  resolveConnect({
    close() {},
    sendToolResponse() {},
    sendRealtimeInput(input: any) {
      if (input.audio?.data) audioForwarded.push(input.audio.data);
    },
  });

  await attachPromise;
  assert.deepEqual(audioForwarded, ['EARLY_PCM_1', 'EARLY_PCM_2']);
  const statusMsg = sent.find((m) => m.type === 'status');
  assert.ok(statusMsg);
  assert.equal(statusMsg.outputMuted, false);
});

test('attachLiveVoiceSession cascades across Live models on startup 1011 quota errors and mid-session failover', async (t) => {
  const arbiter = new PriorityArbiter('confirm_risky', 'direct');
  const sent: Array<Record<string, unknown>> = [];
  const attempts: string[] = [];
  const exhausted: string[] = [];
  const callbacksByModel = new Map<string, any>();
  const socket = Object.assign(new EventEmitter(), {
    OPEN: 1,
    readyState: 1,
    send(data: string) {
      sent.push(JSON.parse(data));
    },
    close() {
      this.readyState = 3;
      socket.emit('close');
    },
  });
  t.after(() => socket.close());

  const runtime = {
    arbiter,
    getSettings: () => ({
      noVision: false,
      voice: {
        liveModel: 'gemini-live-1',
        idleTimeoutSec: 60,
        liveToolControl: true,
        liveOutputMuted: false,
      },
    }),
    getAvailableLiveModels: (candidates: readonly string[]) => {
      const avail = candidates.filter((c) => !exhausted.includes(c.toLowerCase()));
      return {
        available: avail,
        skippedExhausted: candidates.filter((c) => exhausted.includes(c.toLowerCase())),
        allExhausted: avail.length === 0,
      };
    },
    markLiveQuotaExhausted: (model: string) => {
      exhausted.push(model.toLowerCase());
    },
    recordLiveSessionStart() {},
    windowsDriver: { getRuntimeMode: () => 'unix-host', hasNativeCaptureProvider: () => false },
    pushSystemMessage() {},
    pushVoiceTranscript() {},
  } as unknown as OmniDeskRuntime;

  const ai = {
    live: {
      connect: async ({ model, callbacks }: any) => {
        attempts.push(String(model));
        callbacksByModel.set(String(model), callbacks);
        if (model === 'gemini-live-1') {
          throw new Error('Gemini Live setup closed (1011): You exceeded your current quota');
        }
        return {
          close() {},
          sendToolResponse() {},
          sendRealtimeInput() {},
        };
      },
    },
  } as unknown as GoogleGenAI;

  await attachLiveVoiceSession(socket as unknown as WebSocket, runtime, ai, { autoEnableVoice: true });
  assert.deepEqual(attempts, ['gemini-live-1', 'gemini-4-live']);
  assert.ok(exhausted.includes('gemini-live-1'));
  const firstStatus = sent.find((m) => m.type === 'status');
  assert.equal(firstStatus?.model, 'gemini-4-live');
  assert.equal(firstStatus?.fallbackFrom, 'gemini-live-1');

  // Now simulate mid-session 1011 quota disconnect on gemini-4-live -> seamless failover to 2.5 native audio
  callbacksByModel.get('gemini-4-live').onclose({ code: 1011, reason: 'quota exceeded' });
  await new Promise((r) => setTimeout(r, 30));

  assert.equal(socket.readyState, 1);
  assert.deepEqual(attempts, [
    'gemini-live-1',
    'gemini-4-live',
    'gemini-2.5-flash-native-audio-preview-12-2025',
  ]);
  const lastStatus = [...sent].reverse().find((m) => m.type === 'status');
  assert.equal(lastStatus?.model, 'gemini-2.5-flash-native-audio-preview-12-2025');
  assert.equal(lastStatus?.fallbackFrom, 'gemini-4-live');
});



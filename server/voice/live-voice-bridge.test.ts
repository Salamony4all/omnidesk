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
  const cdp = decls.find((d) => d.name === 'browser_cdp_control');
  assert.match(String(cdp?.parameters?.properties?.action?.description), /\bfill\b/);
  assert.match(String(cdp?.parameters?.properties?.action?.description), /\bevaluate\b/);
  assert.ok(cdp?.parameters?.properties?.script);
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

test('resolveLiveSessionModel migrates legacy gemini-3.8-live, preserves gemini-live-1, and scopes thinkingConfig to gemini-4-live', async (t) => {
  assert.equal(resolveLiveSessionModel(''), 'gemini-4-live');
  assert.equal(resolveLiveSessionModel('gemini-3.8-live'), 'gemini-4-live');
  assert.equal(resolveLiveSessionModel('gemini-4-live'), 'gemini-4-live');
  assert.equal(resolveLiveSessionModel('gemini-live-1'), 'gemini-live-1');

  assert.equal(supportsLiveThinkingConfig('gemini-4-live'), true);
  assert.equal(supportsLiveThinkingConfig('gemini-4-live-preview'), true);
  assert.equal(supportsLiveThinkingConfig('gemini-live-1'), false);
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
    { model: 'gemini-4-live', hasThinking: true },
    { model: 'gemini-live-1', hasThinking: false },
  ]);
});



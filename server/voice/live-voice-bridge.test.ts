import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { WebSocket } from 'ws';
import type { GoogleGenAI, LiveServerMessage } from '@google/genai';
import type { OmniDeskRuntime } from '../core/runtime.ts';
import { PriorityArbiter } from '../core/arbiter.ts';
import { attachLiveVoiceSession } from './live-voice-bridge.ts';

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

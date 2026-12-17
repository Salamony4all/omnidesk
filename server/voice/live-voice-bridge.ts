import { GoogleGenAI, Modality, type LiveServerMessage } from '@google/genai';
import type { WebSocket } from 'ws';
import type { OmniDeskRuntime } from '../core/runtime.ts';

// Dedicated module-scope v1beta client required for Gemini Live API (BidiGenerateContent)
let liveAiClient: GoogleGenAI | null = null;
let cachedLiveKey: string | undefined;

function getLiveAiClient(runtime: OmniDeskRuntime): GoogleGenAI | null {
  const providerKey = runtime.providerStore.resolveExecutionKeys('google')[0]?.key;
  const envKey = process.env.GEMINI_API_KEY;
  const apiKey =
    providerKey || (envKey && envKey !== 'MY_GEMINI_API_KEY' ? envKey.trim() : undefined);

  if (!apiKey) {
    return null;
  }
  if (!liveAiClient || cachedLiveKey !== apiKey) {
    liveAiClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'OmniDesk-MCP/1.2.2',
        },
      },
    });
    cachedLiveKey = apiKey;
  }
  return liveAiClient;
}

export async function attachLiveVoiceSession(
  clientWs: WebSocket,
  runtime: OmniDeskRuntime,
): Promise<void> {
  const settings = runtime.getSettings();
  const arbiterState = runtime.arbiter.getState();

  if (arbiterState.activeController === 'mcp_host') {
    clientWs.send(
      JSON.stringify({
        type: 'yielded',
        reason: `Priority 1 MCP host (${arbiterState.activeHostName ?? 'MCP Client'}) currently holds control.`,
      }),
    );
    clientWs.close(1000, 'Yielded to MCP host');
    return;
  }

  const liveAi = getLiveAiClient(runtime);
  if (!liveAi) {
    clientWs.send(
      JSON.stringify({
        type: 'error',
        message:
          'Google AI API key is required for Gemini Live Voice. Configure a key in Settings or set GEMINI_API_KEY.',
      }),
    );
    clientWs.close(1008, 'Google AI API key required');
    return;
  }

  runtime.arbiter.setLiveVoiceActive(true);
  runtime.pushSystemMessage(
    `Live Voice session opened (${settings.voice.liveModel} · idle timeout ${settings.voice.idleTimeoutSec}s). Yields immediately to any Priority 1 MCP host.`,
  );

  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let geminiSession: Awaited<ReturnType<GoogleGenAI['live']['connect']>> | null = null;

  const resetIdleTimer = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (clientWs.readyState === clientWs.OPEN) {
        clientWs.send(
          JSON.stringify({
            type: 'idle_timeout',
            reason: `Live Voice auto-disconnected after ${settings.voice.idleTimeoutSec}s of silence.`,
          }),
        );
        clientWs.close(1000, 'Idle timeout');
      }
    }, settings.voice.idleTimeoutSec * 1000);
  };

  const cleanup = (reason?: string) => {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    if (geminiSession) {
      try {
        geminiSession.close();
      } catch {
        // ignore close errors
      }
      geminiSession = null;
    }
    runtime.arbiter.off('voice_yield', onYield);
    runtime.arbiter.off('aborted', onAbort);
    runtime.arbiter.setLiveVoiceActive(false);
    if (reason) {
      runtime.pushSystemMessage(reason);
    }
  };

  const onYield = (payload: { reason: string }) => {
    if (clientWs.readyState === clientWs.OPEN) {
      clientWs.send(JSON.stringify({ type: 'yielded', reason: payload.reason }));
      clientWs.close(1000, 'Yielded to MCP host');
    }
    cleanup(payload.reason);
  };

  const onAbort = () => {
    if (clientWs.readyState === clientWs.OPEN) {
      clientWs.send(JSON.stringify({ type: 'aborted', reason: 'Emergency stop triggered.' }));
      clientWs.close(1000, 'Aborted');
    }
    cleanup();
  };

  runtime.arbiter.on('voice_yield', onYield);
  runtime.arbiter.on('aborted', onAbort);
  resetIdleTimer();

  try {
    const targetModel =
      settings.voice.liveModel === 'gemini-3.8-live' ? 'gemini-4-live' : settings.voice.liveModel;

    geminiSession = await liveAi.live.connect({
      model: targetModel,
      config: {
        responseModalities: [Modality.AUDIO],
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: settings.voice.voiceName || 'Zephyr' },
          },
        },
        systemInstruction:
          'You are OmniDesk MCP voice operator. Be concise, technical, and acknowledge that external MCP hosts always hold higher priority.',
      },
      callbacks: {
        onmessage: (message: LiveServerMessage) => {
          if (clientWs.readyState !== clientWs.OPEN) return;
          const content = message.serverContent;
          if (content?.inputTranscription?.text) {
            runtime.pushVoiceTranscript('user', content.inputTranscription.text);
            clientWs.send(
              JSON.stringify({
                type: 'input_transcript',
                text: content.inputTranscription.text,
              }),
            );
          }
          if (content?.outputTranscription?.text) {
            runtime.pushVoiceTranscript('assistant', content.outputTranscription.text);
            clientWs.send(
              JSON.stringify({
                type: 'output_transcript',
                text: content.outputTranscription.text,
              }),
            );
          }
          for (const part of content?.modelTurn?.parts ?? []) {
            if (part.inlineData?.data) {
              clientWs.send(JSON.stringify({ type: 'audio', data: part.inlineData.data }));
            }
          }
          if (content?.interrupted) {
            clientWs.send(JSON.stringify({ type: 'interrupted' }));
          }
        },
        onerror: (err: unknown) => {
          if (clientWs.readyState === clientWs.OPEN) {
            clientWs.send(
              JSON.stringify({
                type: 'error',
                message: err instanceof Error ? err.message : 'Gemini Live stream error',
              }),
            );
          }
        },
        onclose: () => {
          cleanup();
        },
      },
    });

    clientWs.send(
      JSON.stringify({
        type: 'status',
        connected: true,
        model: targetModel,
        message: `Connected to ${targetModel} (16kHz in / 24kHz out).`,
      }),
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    clientWs.send(JSON.stringify({ type: 'error', message: msg }));
    cleanup(`Live Voice failed to connect: ${msg}`);
    clientWs.close(1011, 'Gemini Live error');
    return;
  }

  clientWs.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString()) as {
        type?: string;
        audio?: string;
        video?: string;
        text?: string;
      };
      if (msg.type === 'ping') return;
      resetIdleTimer();

      if (msg.audio && geminiSession) {
        geminiSession.sendRealtimeInput({
          audio: { data: msg.audio, mimeType: 'audio/pcm;rate=16000' },
        });
      } else if (msg.video && geminiSession) {
        geminiSession.sendRealtimeInput({
          video: { data: msg.video, mimeType: 'image/jpeg' },
        });
      } else if (msg.text && geminiSession) {
        runtime.pushVoiceTranscript('user', msg.text);
        geminiSession.sendRealtimeInput({ text: msg.text });
      }
    } catch {
      // Ignore malformed frames
    }
  });

  clientWs.on('close', () => {
    cleanup('Live Voice session closed.');
  });
}

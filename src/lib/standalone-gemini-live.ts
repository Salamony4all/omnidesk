import type { CustomAutomation } from '../../shared/types.ts';
import {
  buildStandalonePhoneToolDeclarations,
  buildStandaloneSystemInstruction,
  formatStandaloneToolRunningLabel,
  runStandaloneGeminiChat,
} from './standalone-gemini-chat.ts';
import {
  executeStandalonePhoneTool,
  stopLocalPhoneGesture,
  type StandaloneBridgeCaller,
} from './standalone-phone-bridge.ts';

export const GEMINI_LIVE_WS_ENDPOINT =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';

export interface StandaloneLiveFunctionCall {
  id?: string;
  name: string;
  args: Record<string, unknown>;
}

export type ParsedLiveServerMessage =
  | { type: 'setupComplete' }
  | { type: 'audio'; data: string }
  | { type: 'inputTranscript'; text: string }
  | { type: 'outputTranscript'; text: string }
  | { type: 'interrupted' }
  | { type: 'turnComplete' }
  | { type: 'toolCall'; calls: StandaloneLiveFunctionCall[] }
  | { type: 'toolCallCancellation'; ids: string[] }
  | { type: 'goAway'; timeLeft?: string }
  | { type: 'unknown' };

export function buildStandaloneLiveSetupMessage(options: {
  model: string;
  systemInstruction?: string;
  customAutomations?: readonly CustomAutomation[];
  voiceName?: string;
  liveOnly?: boolean;
  chatModel?: string;
}): Record<string, unknown> {
  const cleanModel = (options.model || 'gemini-4-live').replace(/^models\//, '').trim();
  const includeDelegation = options.liveOnly === false;
  const instructionText =
    options.systemInstruction ??
    buildStandaloneSystemInstruction(options.customAutomations ?? [], {
      liveVoice: true,
      liveOnly: options.liveOnly ?? true,
      workerModel: options.chatModel,
    });
  // Note: intentionally omit thinkingConfig to prevent WebSocket 1007 closes on native-audio models
  return {
    setup: {
      model: `models/${cleanModel}`,
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: options.voiceName || 'Aoede',
            },
          },
        },
      },
      realtimeInputConfig: {
        automaticActivityDetection: {
          startOfSpeechSensitivity: 'START_SENSITIVITY_LOW',
          endOfSpeechSensitivity: 'END_SENSITIVITY_LOW',
          prefixPaddingMs: 300,
          silenceDurationMs: 1100,
        },
      },
      contextWindowCompression: {
        slidingWindow: {},
      },
      systemInstruction: {
        parts: [{ text: instructionText }],
      },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      tools: [
        {
          functionDeclarations: buildStandalonePhoneToolDeclarations({
            nonBlocking: true,
            includeDelegation,
          }),
        },
      ],
    },
  };
}

export function buildStandaloneLiveAudioMessage(base64Pcm16: string): Record<string, unknown> {
  return {
    realtimeInput: {
      audio: {
        mimeType: 'audio/pcm;rate=16000',
        data: base64Pcm16,
      },
    },
  };
}

export function buildStandaloneLiveImageMessage(
  base64Data: string,
  mimeType = 'image/jpeg',
): Record<string, unknown> {
  return {
    realtimeInput: {
      video: {
        mimeType,
        data: base64Data,
      },
    },
  };
}

export function buildStandaloneLiveToolResponseMessage(
  responses: Array<{
    id?: string;
    name: string;
    response: Record<string, unknown>;
    scheduling?: 'WHEN_IDLE' | 'INTERRUPT' | 'SILENT';
  }>,
): Record<string, unknown> {
  return {
    toolResponse: {
      functionResponses: responses.map((r) => ({
        ...(r.id ? { id: r.id } : {}),
        name: r.name,
        scheduling: r.scheduling ?? 'WHEN_IDLE',
        response: r.response,
      })),
    },
  };
}

export function parseStandaloneLiveServerMessages(rawText: string): ParsedLiveServerMessage[] {
  let msg: Record<string, unknown>;
  try {
    msg = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    return [{ type: 'unknown' }];
  }

  const out: ParsedLiveServerMessage[] = [];

  if (msg.setupComplete !== undefined) {
    out.push({ type: 'setupComplete' });
  }

  if (msg.goAway && typeof msg.goAway === 'object') {
    const ga = msg.goAway as { timeLeft?: string };
    out.push({ type: 'goAway', timeLeft: ga.timeLeft });
  }

  if (msg.toolCallCancellation && typeof msg.toolCallCancellation === 'object') {
    const cancel = msg.toolCallCancellation as { ids?: unknown };
    if (Array.isArray(cancel.ids)) {
      out.push({ type: 'toolCallCancellation', ids: cancel.ids.map(String) });
    }
  }

  if (msg.toolCall && typeof msg.toolCall === 'object') {
    const tc = msg.toolCall as { functionCalls?: unknown };
    if (Array.isArray(tc.functionCalls) && tc.functionCalls.length > 0) {
      const calls: StandaloneLiveFunctionCall[] = [];
      for (const fc of tc.functionCalls) {
        if (!fc || typeof fc !== 'object') continue;
        const item = fc as { id?: unknown; name?: unknown; args?: unknown };
        if (typeof item.name !== 'string' || !item.name.trim()) continue;
        calls.push({
          id: typeof item.id === 'string' ? item.id : undefined,
          name: item.name.trim(),
          args: item.args && typeof item.args === 'object' ? (item.args as Record<string, unknown>) : {},
        });
      }
      if (calls.length > 0) {
        out.push({ type: 'toolCall', calls });
      }
    }
  }

  if (msg.serverContent && typeof msg.serverContent === 'object') {
    const sc = msg.serverContent as {
      interrupted?: boolean;
      turnComplete?: boolean;
      inputTranscription?: { text?: string };
      outputTranscription?: { text?: string };
      modelTurn?: {
        parts?: Array<{
          inlineData?: { mimeType?: string; data?: string };
        }>;
      };
    };
    if (sc.interrupted) out.push({ type: 'interrupted' });
    if (sc.inputTranscription?.text) {
      out.push({ type: 'inputTranscript', text: sc.inputTranscription.text });
    }
    if (sc.outputTranscription?.text) {
      out.push({ type: 'outputTranscript', text: sc.outputTranscription.text });
    }
    if (Array.isArray(sc.modelTurn?.parts)) {
      for (const part of sc.modelTurn.parts) {
        if (part.inlineData?.data && (!part.inlineData.mimeType || part.inlineData.mimeType.includes('pcm'))) {
          out.push({ type: 'audio', data: part.inlineData.data });
        }
      }
    }
    if (sc.turnComplete) out.push({ type: 'turnComplete' });
  }

  return out.length > 0 ? out : [{ type: 'unknown' }];
}

export interface StandaloneGeminiLiveCallbacks {
  onReady: () => void;
  onAudio: (base64Pcm24: string) => void;
  onInputTranscript: (text: string) => void;
  onOutputTranscript: (text: string) => void;
  onInterrupted: () => void;
  onToolStatus: (name: string, status: 'running' | 'completed' | 'error', label: string) => void;
  onError: (message: string) => void;
  onClose: (code: number, reason: string) => void;
}

export class StandaloneGeminiLiveSession {
  private ws: WebSocket | null = null;
  private ready = false;
  private closed = false;
  private pendingAudio: string[] = [];
  private activeToolAbort: AbortController | null = null;
  private lastUserTranscript = '';
  private consecutiveActionFailures = 0;
  private readonly apiKey: string;
  private chatModel: string;
  private liveOnly: boolean;
  private readonly fetchImpl?: typeof fetch;
  private readonly callbacks: StandaloneGeminiLiveCallbacks;
  private customAutomations: readonly CustomAutomation[];
  private readonly caller?: StandaloneBridgeCaller;

  constructor(options: {
    apiKey: string;
    model: string;
    chatModel?: string;
    liveOnly?: boolean;
    customAutomations: readonly CustomAutomation[];
    callbacks: StandaloneGeminiLiveCallbacks;
    caller?: StandaloneBridgeCaller;
    fetchImpl?: typeof fetch;
  }) {
    this.apiKey = options.apiKey.trim();
    this.chatModel = options.chatModel || 'gemini-2.5-flash';
    this.liveOnly = options.liveOnly !== false;
    this.fetchImpl = options.fetchImpl;
    this.callbacks = options.callbacks;
    this.customAutomations = options.customAutomations;
    this.caller = options.caller;

    const url = `${GEMINI_LIVE_WS_ENDPOINT}?key=${encodeURIComponent(this.apiKey)}`;
    const ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;

    ws.onopen = () => {
      if (this.closed || this.ws !== ws) return;
      const setup = buildStandaloneLiveSetupMessage({
        model: options.model,
        customAutomations: options.customAutomations,
        liveOnly: this.liveOnly,
        chatModel: this.chatModel,
      });
      ws.send(JSON.stringify(setup));
    };

    ws.onmessage = (event) => {
      if (this.closed || this.ws !== ws) return;
      void this.handleIncoming(event.data);
    };

    ws.onerror = () => {
      if (this.closed || this.ws !== ws) return;
      this.callbacks.onError('Gemini Live connection error.');
    };

    ws.onclose = (ev) => {
      if (this.ws === ws) this.ws = null;
      this.ready = false;
      if (this.closed) return;
      this.closed = true;
      this.callbacks.onClose(ev.code, ev.reason || '');
    };
  }

  private async handleIncoming(raw: unknown): Promise<void> {
    let text = '';
    if (typeof raw === 'string') {
      text = raw;
    } else if (raw instanceof ArrayBuffer) {
      text = new TextDecoder().decode(raw);
    } else if (typeof Blob !== 'undefined' && raw instanceof Blob) {
      text = await raw.text();
    } else {
      return;
    }
    const events = parseStandaloneLiveServerMessages(text);
    for (const ev of events) {
      switch (ev.type) {
        case 'setupComplete':
          this.ready = true;
          this.callbacks.onReady();
          this.flushPendingAudio();
          break;
        case 'audio':
          this.callbacks.onAudio(ev.data);
          break;
        case 'inputTranscript':
          if (ev.text.trim()) {
            this.lastUserTranscript = ev.text.trim();
            this.consecutiveActionFailures = 0;
          }
          this.callbacks.onInputTranscript(ev.text);
          break;
        case 'outputTranscript':
          this.callbacks.onOutputTranscript(ev.text);
          break;
        case 'interrupted':
          this.callbacks.onInterrupted();
          break;
        case 'toolCallCancellation':
          if (this.activeToolAbort) {
            this.activeToolAbort.abort();
            this.activeToolAbort = null;
            stopLocalPhoneGesture(this.caller);
          }
          break;
        case 'toolCall':
          void this.handleToolCalls(ev.calls);
          break;
        case 'goAway':
          this.callbacks.onError('Live voice session expiring — reconnecting…');
          break;
        default:
          break;
      }
    }
  }

  private async handleToolCalls(calls: StandaloneLiveFunctionCall[]): Promise<void> {
    const controller = new AbortController();
    this.activeToolAbort = controller;
    const responses: Array<{
      id?: string;
      name: string;
      response: Record<string, unknown>;
      scheduling?: 'WHEN_IDLE' | 'INTERRUPT' | 'SILENT';
    }> = [];
    try {
      for (const call of calls) {
        if (this.closed || controller.signal.aborted) return;

        if (call.name === 'delegate_phone_task') {
          const goal = String(call.args.goal ?? this.lastUserTranscript ?? '').trim();
          this.callbacks.onToolStatus(call.name, 'running', `Delegating (${this.chatModel})…`);
          const del = await runStandaloneGeminiChat({
            prompt: goal,
            apiKey: this.apiKey,
            model: this.chatModel,
            history: [],
            customAutomations: this.customAutomations,
            caller: this.caller,
            fetchImpl: this.fetchImpl,
            signal: controller.signal,
            onToolEvent: (ev) => {
              if (ev.status === 'running') {
                this.callbacks.onToolStatus(call.name, 'running', ev.summary);
              }
            },
          });
          this.callbacks.onToolStatus(
            call.name,
            del.ok ? 'completed' : 'error',
            del.reply || del.error || 'Delegation finished.',
          );
          responses.push({
            id: call.id,
            name: call.name,
            scheduling: 'WHEN_IDLE',
            response: {
              ok: del.ok,
              model: this.chatModel,
              report: del.reply,
              steps: del.toolSteps.length,
              ...(del.error ? { error: del.error } : {}),
            },
          });
          continue;
        }

        this.callbacks.onToolStatus(
          call.name,
          'running',
          formatStandaloneToolRunningLabel(call.name, call.args),
        );
        const res = await executeStandalonePhoneTool(
          call.name,
          call.args,
          this.customAutomations,
          { caller: this.caller, signal: controller.signal },
        );
        if (this.closed || controller.signal.aborted) return;

        let escalated: Record<string, unknown> | null = null;
        if (call.name === 'android_phone_action') {
          if (res.ok) {
            this.consecutiveActionFailures = 0;
          } else {
            this.consecutiveActionFailures += 1;
            const errStr = String(res.response.error ?? res.summary ?? '');
            const shouldEscalate =
              !this.liveOnly &&
              Boolean(this.lastUserTranscript) &&
              (/package_missing/i.test(errStr) || this.consecutiveActionFailures >= 2);
            if (shouldEscalate) {
              this.consecutiveActionFailures = 0;
              this.callbacks.onToolStatus(
                'delegate_phone_task',
                'running',
                `Delegating (${this.chatModel})…`,
              );
              const del = await runStandaloneGeminiChat({
                prompt: `${this.lastUserTranscript}\n(Previous direct action "${call.name}" failed: ${errStr}. Inspect the screen and finish the goal.)`,
                apiKey: this.apiKey,
                model: this.chatModel,
                history: [],
                customAutomations: this.customAutomations,
                caller: this.caller,
                fetchImpl: this.fetchImpl,
                signal: controller.signal,
              });
              escalated = {
                ok: del.ok,
                escalatedTo: 'delegate_phone_task',
                model: this.chatModel,
                report: del.reply,
                ...(del.error ? { error: del.error } : {}),
              };
            }
          }
        }

        this.callbacks.onToolStatus(call.name, res.ok ? 'completed' : 'error', res.summary);
        responses.push({
          id: call.id,
          name: call.name,
          scheduling: 'WHEN_IDLE',
          response: escalated ?? res.response,
        });
        if (res.screenshotBase64 && this.ws?.readyState === WebSocket.OPEN) {
          this.ws.send(
            JSON.stringify(
              buildStandaloneLiveImageMessage(res.screenshotBase64, res.screenshotMimeType),
            ),
          );
        }
      }
      if (!this.closed && !controller.signal.aborted && this.ws?.readyState === WebSocket.OPEN && responses.length > 0) {
        this.ws.send(JSON.stringify(buildStandaloneLiveToolResponseMessage(responses)));
      }
    } finally {
      if (this.activeToolAbort === controller) {
        this.activeToolAbort = null;
      }
    }
  }

  private flushPendingAudio(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.ready) return;
    const queued = this.pendingAudio.splice(0, this.pendingAudio.length);
    for (const chunk of queued) {
      this.ws.send(JSON.stringify(buildStandaloneLiveAudioMessage(chunk)));
    }
  }

  updateConfig(next: {
    chatModel?: string;
    liveOnly?: boolean;
    customAutomations?: readonly CustomAutomation[];
  }): void {
    if (typeof next.chatModel === 'string' && next.chatModel.trim()) {
      this.chatModel = next.chatModel.trim();
    }
    if (typeof next.liveOnly === 'boolean') {
      this.liveOnly = next.liveOnly;
    }
    if (next.customAutomations) {
      this.customAutomations = next.customAutomations;
    }
  }

  isReady(): boolean {
    return this.ready && !this.closed && this.ws?.readyState === WebSocket.OPEN;
  }

  sendAudio(base64Pcm16: string): void {
    if (this.closed) return;
    if (!this.ready || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.pendingAudio.push(base64Pcm16);
      if (this.pendingAudio.length > 12) this.pendingAudio.shift();
      return;
    }
    this.ws.send(JSON.stringify(buildStandaloneLiveAudioMessage(base64Pcm16)));
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.ready = false;
    this.pendingAudio = [];
    if (this.activeToolAbort) {
      this.activeToolAbort.abort();
      this.activeToolAbort = null;
      stopLocalPhoneGesture(this.caller);
    }
    const ws = this.ws;
    this.ws = null;
    if (ws && ws.readyState <= WebSocket.OPEN) {
      try {
        ws.close(1000, 'Standalone live voice stopped');
      } catch {
        // ignore
      }
    }
  }
}

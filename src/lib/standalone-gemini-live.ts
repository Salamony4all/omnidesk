import { detectExplicitUtteranceDevice } from '../../shared/custom-automations.ts';
import type {
  ChatImageAttachment,
  ChatStreamItem,
  CustomAutomation,
  LiveThinkingLevel,
} from '../../shared/types.ts';
import { createSilentPcm16Base64 } from '../../shared/voice-audio.ts';
import {
  buildStandalonePhoneToolDeclarations,
  buildStandaloneSystemInstruction,
  formatStandaloneToolRunningLabel,
  runStandaloneGeminiChat,
  type StandaloneGeminiChatResult,
  type StandaloneToolEvent,
} from './standalone-gemini-chat.ts';
import {
  executeStandalonePhoneTool,
  stopLocalPhoneGesture,
  tryInstantLocalPhoneCommand,
  type StandaloneBridgeCaller,
} from './standalone-phone-bridge.ts';
import { formatLiveQuotaErrorMessage, isLiveQuotaError } from '../../shared/live-quota.ts';
import {
  formatFreshLiveTurnPrompt,
  sanitizeHistoryForModel,
  selectTaskHistory,
} from '../../shared/task-context-utils.ts';
import {
  buildLiveModelFallbackChain,
  DEFAULT_GOOGLE_LIVE_MODEL,
} from '../../shared/google-models.ts';
import {
  getAvailableStandaloneLiveModels,
  markStandaloneLiveExhausted,
  recordStandaloneLiveStart,
  recordStandaloneLiveUsage,
} from './standalone-storage.ts';

const SILENT_KEEPALIVE_PCM16 = createSilentPcm16Base64(1600);
const MEDIA_KEEPALIVE_CHECK_MS = 25_000;
const MEDIA_KEEPALIVE_IDLE_MS = 85_000;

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
  | { type: 'sessionResumptionUpdate'; newHandle?: string; resumable?: boolean }
  | { type: 'interactionStatus'; status: string }
  | { type: 'unknown' };

function supportsStandaloneThinking(modelId: string): boolean {
  const id = modelId.trim().toLowerCase();
  return (
    id === 'gemini-4-live' ||
    id.startsWith('gemini-4-live-') ||
    id === 'gemini-live-1' ||
    id.startsWith('gemini-live-1-') ||
    id.startsWith('gemini-3.8-live-extended-thinking') ||
    id.startsWith('gemini-3.1-flash-live')
  );
}

export function buildStandaloneLiveTextTurnMessage(
  text: string,
  useClientContent: boolean,
): Record<string, unknown> {
  if (useClientContent) {
    return {
      clientContent: {
        turns: [{ role: 'user', parts: [{ text }] }],
        turnComplete: true,
      },
    };
  }
  return {
    realtimeInput: { text },
  };
}

export function buildStandaloneLiveHistorySeedMessage(
  turns: ReadonlyArray<{ role: 'user' | 'model'; text: string }>,
): Record<string, unknown> {
  return {
    clientContent: {
      turns: turns.map((t) => ({
        role: t.role,
        parts: [{ text: t.text }],
      })),
      turnComplete: false,
    },
  };
}

export function buildStandaloneLiveSetupMessage(options: {
  model: string;
  systemInstruction?: string;
  customAutomations?: readonly CustomAutomation[];
  voiceName?: string;
  liveOnly?: boolean;
  chatModel?: string;
  thinkingLevel?: LiveThinkingLevel;
  googleSearch?: boolean;
  proactiveVideo?: boolean;
  customVocabulary?: string[];
  enableSessionResumption?: boolean;
  resumptionHandle?: string;
  recentSessionSummary?: string;
  minimalFallback?: boolean;
}): Record<string, unknown> {
  const cleanModel = (options.model || DEFAULT_GOOGLE_LIVE_MODEL).replace(/^models\//, '').trim();
  const minimal = Boolean(options.minimalFallback);
  const includeDelegation = options.liveOnly === false;
  const activeThinkingLevel =
    !minimal &&
    supportsStandaloneThinking(cleanModel) &&
    (options.thinkingLevel === 'low' ||
      options.thinkingLevel === 'medium' ||
      options.thinkingLevel === 'high')
      ? options.thinkingLevel.toUpperCase()
      : null;
  const cleanVocab = (options.customVocabulary ?? [])
    .map((v) => v.trim())
    .filter((v) => v.length >= 2 && v.length <= 40)
    .slice(0, 50);
  const supportsCustomVocab = !minimal && cleanModel.toLowerCase().startsWith('gemini-transcribe-live');
  const instructionText =
    options.systemInstruction ??
    buildStandaloneSystemInstruction(options.customAutomations ?? [], {
      liveVoice: true,
      liveOnly: options.liveOnly ?? true,
      workerModel: options.chatModel,
      googleSearch: options.googleSearch,
      proactiveVideo: options.proactiveVideo,
      recentSessionSummary: options.recentSessionSummary,
      customVocabulary: cleanVocab,
    });
  const tools: Array<Record<string, unknown>> = [
    {
      functionDeclarations: buildStandalonePhoneToolDeclarations({
        nonBlocking: true,
        includeDelegation,
      }),
    },
  ];
  if (options.googleSearch && !minimal) {
    tools.push({ googleSearch: {} });
  }
  const generationConfig: Record<string, unknown> = {
    responseModalities: ['AUDIO'],
    ...(!minimal
      ? {
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: options.voiceName || 'Aoede',
              },
            },
          },
        }
      : {}),
    ...(activeThinkingLevel ? { thinkingConfig: { thinkingLevel: activeThinkingLevel } } : {}),
  };
  const setup: Record<string, unknown> = {
    model: `models/${cleanModel}`,
    generationConfig,
    realtimeInputConfig: {
      automaticActivityDetection: {
        startOfSpeechSensitivity: 'START_SENSITIVITY_HIGH',
        endOfSpeechSensitivity: 'END_SENSITIVITY_LOW',
        prefixPaddingMs: 300,
        silenceDurationMs: 1000,
      },
      ...(options.proactiveVideo && !minimal
        ? { turnCoverage: 'TURN_INCLUDES_AUDIO_ACTIVITY_AND_ALL_VIDEO' }
        : {}),
    },
    contextWindowCompression: {
      slidingWindow: {},
    },
    ...(options.proactiveVideo && !minimal
      ? { proactivity: { proactiveAudio: true, proactiveVideo: true } }
      : {}),
    ...(!minimal && (options.enableSessionResumption || options.resumptionHandle)
      ? {
          sessionResumption: options.resumptionHandle
            ? { handle: options.resumptionHandle }
            : {},
        }
      : {}),
    systemInstruction: {
      parts: [{ text: instructionText }],
    },
    inputAudioTranscription:
      supportsCustomVocab && cleanVocab.length > 0 ? { customVocabulary: cleanVocab } : {},
    outputAudioTranscription: {},
    tools,
  };
  return { setup };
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
  options?: { omitScheduling?: boolean },
): Record<string, unknown> {
  return {
    toolResponse: {
      functionResponses: responses.map((r) => ({
        ...(r.id ? { id: r.id } : {}),
        name: r.name,
        ...(options?.omitScheduling ? {} : { scheduling: r.scheduling ?? 'WHEN_IDLE' }),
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

  if (msg.sessionResumptionUpdate && typeof msg.sessionResumptionUpdate === 'object') {
    const sru = msg.sessionResumptionUpdate as { newHandle?: unknown; resumable?: unknown };
    out.push({
      type: 'sessionResumptionUpdate',
      newHandle: typeof sru.newHandle === 'string' ? sru.newHandle : undefined,
      resumable: typeof sru.resumable === 'boolean' ? sru.resumable : undefined,
    });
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
      interactionStatus?: string;
      inputTranscription?: { text?: string };
      outputTranscription?: { text?: string };
      modelTurn?: {
        parts?: Array<{
          inlineData?: { mimeType?: string; data?: string };
        }>;
      };
    };
    if (sc.interactionStatus) {
      out.push({ type: 'interactionStatus', status: String(sc.interactionStatus) });
    }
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
  private sawInteractionStatus = false;
  private toolCallInFlight = false;
  private activeTextTurn: {
    resolve: (res: StandaloneGeminiChatResult) => void;
    buffer: string;
    toolSteps: StandaloneToolEvent[];
    timer: ReturnType<typeof setTimeout>;
    onToolEvent?: (ev: StandaloneToolEvent) => void;
    cleanupAbort?: () => void;
  } | null = null;
  private readonly apiKey: string;
  private readonly model: string;
  private chatModel: string;
  private liveOnly: boolean;
  private thinkingLevel: LiveThinkingLevel;
  private googleSearch: boolean;
  private proactiveVideo: boolean;
  private readonly minimalFallback: boolean;
  private readonly history: ReadonlyArray<{ role: 'user' | 'assistant'; text: string }>;
  private seededHistory = false;
  private resumptionHandle: string | undefined;
  private rotating = false;
  private lastMediaSentAt = Date.now();
  private keepAliveTimer: ReturnType<typeof setInterval> | null = null;
  private readonly fetchImpl?: typeof fetch;
  private readonly callbacks: StandaloneGeminiLiveCallbacks;
  private customAutomations: readonly CustomAutomation[];
  private readonly caller?: StandaloneBridgeCaller;

  constructor(options: {
    apiKey: string;
    model: string;
    chatModel?: string;
    liveOnly?: boolean;
    thinkingLevel?: LiveThinkingLevel;
    googleSearch?: boolean;
    proactiveVideo?: boolean;
    minimalFallback?: boolean;
    history?: ReadonlyArray<{ role: 'user' | 'assistant'; text: string }>;
    customAutomations: readonly CustomAutomation[];
    callbacks: StandaloneGeminiLiveCallbacks;
    caller?: StandaloneBridgeCaller;
    fetchImpl?: typeof fetch;
  }) {
    this.apiKey = options.apiKey.trim();
    this.model = (options.model || DEFAULT_GOOGLE_LIVE_MODEL).replace(/^models\//, '').trim();
    this.chatModel = options.chatModel || 'gemini-2.5-flash';
    this.liveOnly = options.liveOnly !== false;
    this.thinkingLevel = options.thinkingLevel ?? 'minimal';
    this.googleSearch = options.googleSearch !== false;
    this.proactiveVideo = Boolean(options.proactiveVideo);
    this.minimalFallback = Boolean(options.minimalFallback);
    this.history = sanitizeHistoryForModel(options.history ?? []);
    this.fetchImpl = options.fetchImpl;
    this.callbacks = options.callbacks;
    this.customAutomations = options.customAutomations;
    this.caller = options.caller;

    this.openSocket();
    this.keepAliveTimer = setInterval(() => {
      if (this.closed || !this.ready || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      if (Date.now() - this.lastMediaSentAt < MEDIA_KEEPALIVE_IDLE_MS) return;
      this.lastMediaSentAt = Date.now();
      try {
        this.ws.send(JSON.stringify(buildStandaloneLiveAudioMessage(SILENT_KEEPALIVE_PCM16)));
      } catch {
        // ignore transient keepalive errors
      }
    }, MEDIA_KEEPALIVE_CHECK_MS);
    (this.keepAliveTimer as { unref?: () => void }).unref?.();
  }

  private getCustomVocabulary(): string[] {
    const out = new Set<string>(['OmniDesk', 'YouTube Music', 'WhatsApp', 'Telegram', 'Brave']);
    for (const auto of this.customAutomations) {
      if (!auto?.enabled) continue;
      if (auto.name?.trim()) out.add(auto.name.trim());
      for (const trig of auto.triggers ?? []) {
        if (trig?.trim() && trig.trim().length <= 36) out.add(trig.trim());
      }
    }
    return Array.from(out).slice(0, 50);
  }

  private isThinkingEnabled(): boolean {
    return (
      supportsStandaloneThinking(this.model) &&
      (this.thinkingLevel === 'low' ||
        this.thinkingLevel === 'medium' ||
        this.thinkingLevel === 'high')
    );
  }

  private openSocket(resumeHandle?: string): void {
    const url = `${GEMINI_LIVE_WS_ENDPOINT}?key=${encodeURIComponent(this.apiKey)}`;
    const ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    const prevWs = this.ws;
    this.ws = ws;
    if (prevWs && prevWs !== ws && prevWs.readyState <= WebSocket.OPEN) {
      try {
        prevWs.close(1000, 'Rotating live session');
      } catch {
        // ignore
      }
    }

    ws.onopen = () => {
      if (this.closed || this.ws !== ws) return;
      const summaryTail = this.history
        .slice(-4)
        .map((t) => `${t.role === 'assistant' ? 'Assistant' : 'User'}: ${t.text.slice(0, 120)}`)
        .join(' | ');
      const setup = buildStandaloneLiveSetupMessage({
        model: this.model,
        customAutomations: this.customAutomations,
        liveOnly: this.liveOnly,
        chatModel: this.chatModel,
        thinkingLevel: this.thinkingLevel,
        googleSearch: this.googleSearch,
        proactiveVideo: this.proactiveVideo,
        minimalFallback: this.minimalFallback,
        customVocabulary: this.getCustomVocabulary(),
        enableSessionResumption: true,
        resumptionHandle: resumeHandle,
        recentSessionSummary: summaryTail || undefined,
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
      if (this.ws !== ws) return;
      this.ws = null;
      this.ready = false;
      if (this.activeTextTurn) {
        this.finishActiveTextTurn(false, ev.reason || 'Gemini Live connection closed.');
      }
      if (this.closed) return;
      this.closed = true;
      this.callbacks.onClose(ev.code, ev.reason || '');
    };
  }

  private reconnectWithResumption(): void {
    if (this.closed || this.rotating) return;
    this.rotating = true;
    this.ready = false;
    try {
      this.openSocket(this.resumptionHandle);
    } finally {
      this.rotating = false;
    }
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
          this.lastMediaSentAt = Date.now();
          if (
            !this.seededHistory &&
            !this.resumptionHandle &&
            this.model.toLowerCase().startsWith('gemini-4-live') &&
            this.history.length > 0 &&
            this.ws?.readyState === WebSocket.OPEN
          ) {
            this.seededHistory = true;
            const turns = this.history
              .filter((t) => t.text.trim())
              .slice(-8)
              .map((t) => ({
                role: (t.role === 'assistant' ? 'model' : 'user') as 'user' | 'model',
                text: t.text.trim().slice(0, 600),
              }));
            if (turns.length > 0 && turns[0].role !== 'user') {
              turns.unshift({ role: 'user', text: '[Continuing previous chat session]' });
            }
            if (turns.length > 0) {
              try {
                this.ws.send(JSON.stringify(buildStandaloneLiveHistorySeedMessage(turns)));
              } catch {
                // ignore optional seeding errors
              }
            }
          }
          this.callbacks.onReady();
          this.flushPendingAudio();
          break;
        case 'sessionResumptionUpdate':
          if (ev.resumable && ev.newHandle) {
            this.resumptionHandle = ev.newHandle;
          }
          break;
        case 'interactionStatus':
          this.sawInteractionStatus = true;
          if (
            this.activeTextTurn &&
            this.isThinkingEnabled() &&
            ev.status === 'IDLE' &&
            !this.toolCallInFlight
          ) {
            this.finishActiveTextTurn(true);
          }
          break;
        case 'audio':
          if (!this.activeTextTurn) {
            this.callbacks.onAudio(ev.data);
          }
          break;
        case 'inputTranscript':
          if (ev.text.trim()) {
            this.lastUserTranscript = ev.text.trim();
            this.consecutiveActionFailures = 0;
          }
          this.callbacks.onInputTranscript(ev.text);
          break;
        case 'outputTranscript':
          if (this.activeTextTurn) {
            this.activeTextTurn.buffer += ev.text;
            this.resetActiveTextTurnTimer();
          } else {
            this.callbacks.onOutputTranscript(ev.text);
          }
          break;
        case 'turnComplete':
          if (
            this.activeTextTurn &&
            (!this.isThinkingEnabled() || !this.sawInteractionStatus) &&
            !this.toolCallInFlight
          ) {
            this.finishActiveTextTurn(true);
          }
          break;
        case 'interrupted':
          this.callbacks.onInterrupted();
          if (this.activeTextTurn) {
            this.finishActiveTextTurn(true);
          }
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
          this.reconnectWithResumption();
          break;
        default:
          break;
      }
    }
  }

  private async handleToolCalls(calls: StandaloneLiveFunctionCall[]): Promise<void> {
    const controller = new AbortController();
    this.activeToolAbort = controller;
    this.toolCallInFlight = true;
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
          const delLabel = `Delegating (${this.chatModel})…`;
          this.callbacks.onToolStatus(call.name, 'running', delLabel);
          this.activeTextTurn?.onToolEvent?.({ name: call.name, status: 'running', summary: delLabel });
          this.resetActiveTextTurnTimer();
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
                this.activeTextTurn?.onToolEvent?.(ev);
                this.resetActiveTextTurnTimer();
              }
            },
          });
          const delEv: StandaloneToolEvent = {
            name: call.name,
            status: del.ok ? 'completed' : 'error',
            summary: del.reply || del.error || 'Delegation finished.',
          };
          this.callbacks.onToolStatus(call.name, delEv.status, delEv.summary);
          this.activeTextTurn?.toolSteps.push(delEv);
          this.activeTextTurn?.onToolEvent?.(delEv);
          this.resetActiveTextTurnTimer();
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

        const runLabel = formatStandaloneToolRunningLabel(call.name, call.args);
        this.callbacks.onToolStatus(call.name, 'running', runLabel);
        this.activeTextTurn?.onToolEvent?.({ name: call.name, status: 'running', summary: runLabel });
        this.resetActiveTextTurnTimer();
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

        const doneEv: StandaloneToolEvent = {
          name: call.name,
          status: res.ok ? 'completed' : 'error',
          summary: res.summary,
        };
        this.callbacks.onToolStatus(call.name, doneEv.status, doneEv.summary);
        this.activeTextTurn?.toolSteps.push(doneEv);
        this.activeTextTurn?.onToolEvent?.(doneEv);
        this.resetActiveTextTurnTimer();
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
        this.ws.send(
          JSON.stringify(
            buildStandaloneLiveToolResponseMessage(responses, {
              omitScheduling: this.isThinkingEnabled(),
            }),
          ),
        );
      }
    } finally {
      this.toolCallInFlight = false;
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
    thinkingLevel?: LiveThinkingLevel;
    googleSearch?: boolean;
    proactiveVideo?: boolean;
    customAutomations?: readonly CustomAutomation[];
  }): void {
    if (typeof next.chatModel === 'string' && next.chatModel.trim()) {
      this.chatModel = next.chatModel.trim();
    }
    if (typeof next.liveOnly === 'boolean') {
      this.liveOnly = next.liveOnly;
    }
    if (next.thinkingLevel) {
      this.thinkingLevel = next.thinkingLevel;
    }
    if (typeof next.googleSearch === 'boolean') {
      this.googleSearch = next.googleSearch;
    }
    if (typeof next.proactiveVideo === 'boolean') {
      this.proactiveVideo = next.proactiveVideo;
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
    this.lastMediaSentAt = Date.now();
    this.ws.send(JSON.stringify(buildStandaloneLiveAudioMessage(base64Pcm16)));
  }

  private resetActiveTextTurnTimer(): void {
    if (!this.activeTextTurn) return;
    clearTimeout(this.activeTextTurn.timer);
    this.activeTextTurn.timer = setTimeout(() => {
      this.finishActiveTextTurn(
        Boolean(this.activeTextTurn?.buffer.trim() || this.activeTextTurn?.toolSteps.length),
        'Gemini Live text turn timed out.',
      );
    }, 90_000);
  }

  private finishActiveTextTurn(ok: boolean, error?: string): void {
    if (!this.activeTextTurn) return;
    const turn = this.activeTextTurn;
    this.activeTextTurn = null;
    clearTimeout(turn.timer);
    turn.cleanupAbort?.();
    const replyText =
      turn.buffer.trim() ||
      (turn.toolSteps.length > 0 ? turn.toolSteps[turn.toolSteps.length - 1].summary : '') ||
      (ok ? 'Done.' : '');
    turn.resolve({
      ok: ok || Boolean(replyText),
      reply: replyText,
      toolSteps: turn.toolSteps,
      ...(ok || Boolean(replyText) ? {} : { error: error || 'Gemini Live text turn failed.' }),
    });
  }

  executeSilentTextTurn(
    prompt: string,
    options?: {
      attachments?: readonly ChatImageAttachment[];
      freshTaskBoundary?: boolean;
      signal?: AbortSignal;
      onToolEvent?: (ev: StandaloneToolEvent) => void;
    },
  ): Promise<StandaloneGeminiChatResult> {
    const cleanPrompt = prompt.trim();
    const attachments = options?.attachments ?? [];
    if (!cleanPrompt && attachments.length === 0) {
      return Promise.resolve({ ok: false, reply: '', toolSteps: [], error: 'Message is empty.' });
    }
    if (!this.ready || this.closed || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.resolve({
        ok: false,
        reply: '',
        toolSteps: [],
        error: 'Gemini Live session is not ready.',
      });
    }
    if (this.activeTextTurn) {
      return Promise.resolve({
        ok: false,
        reply: '',
        toolSteps: [],
        error: 'Another text turn is already running in Gemini Live.',
      });
    }
    if (options?.signal?.aborted) {
      return Promise.resolve({ ok: false, reply: '', toolSteps: [], error: 'Stopped' });
    }

    this.lastUserTranscript = cleanPrompt || 'Analyze the attached image.';
    this.consecutiveActionFailures = 0;
    this.lastMediaSentAt = Date.now();

    return new Promise<StandaloneGeminiChatResult>((resolve) => {
      const timer = setTimeout(() => {
        this.finishActiveTextTurn(
          Boolean(this.activeTextTurn?.buffer.trim() || this.activeTextTurn?.toolSteps.length),
          'Gemini Live text turn timed out.',
        );
      }, 90_000);

      let cleanupAbort: (() => void) | undefined;
      if (options?.signal) {
        const onAbort = () => {
          if (this.activeToolAbort) {
            this.activeToolAbort.abort();
            this.activeToolAbort = null;
            stopLocalPhoneGesture(this.caller);
          }
          this.finishActiveTextTurn(false, 'Stopped');
        };
        options.signal.addEventListener('abort', onAbort, { once: true });
        cleanupAbort = () => options.signal?.removeEventListener('abort', onAbort);
      }

      this.activeTextTurn = {
        resolve,
        buffer: '',
        toolSteps: [],
        timer,
        onToolEvent: options?.onToolEvent,
        cleanupAbort,
      };

      const useClientContent = this.model.toLowerCase().startsWith('gemini-4-live');
      try {
        for (const att of attachments) {
          const dataUrl = att.dataUrl || '';
          const commaIdx = dataUrl.indexOf(',');
          const rawBase64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
          if (rawBase64) {
            this.ws!.send(
              JSON.stringify(
                buildStandaloneLiveImageMessage(rawBase64, att.mimeType || 'image/jpeg'),
              ),
            );
          }
        }
        const outboundText = formatFreshLiveTurnPrompt(
          cleanPrompt || 'Analyze the attached image.',
          Boolean(options?.freshTaskBoundary),
        );
        this.ws!.send(
          JSON.stringify(
            buildStandaloneLiveTextTurnMessage(
              outboundText,
              useClientContent,
            ),
          ),
        );
      } catch (err) {
        this.finishActiveTextTurn(
          false,
          err instanceof Error ? err.message : 'Failed to send text turn to Gemini Live.',
        );
      }
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.ready = false;
    this.pendingAudio = [];
    if (this.activeTextTurn) {
      this.finishActiveTextTurn(false, 'Stopped');
    }
    if (this.keepAliveTimer) {
      clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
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

export async function runStandaloneGeminiLiveTextTurn(options: {
  prompt: string;
  attachments?: readonly ChatImageAttachment[];
  apiKey: string;
  liveModel: string;
  discoveredLiveModels?: readonly string[];
  googleTier?: 'free' | 'billed';
  chatModel?: string;
  liveOnly?: boolean;
  freshSessionPerTask?: boolean;
  thinkingLevel?: LiveThinkingLevel;
  googleSearch?: boolean;
  history: readonly ChatStreamItem[];
  customAutomations: readonly CustomAutomation[];
  activeSession?: StandaloneGeminiLiveSession | null;
  onToolEvent?: (event: StandaloneToolEvent) => void;
  caller?: StandaloneBridgeCaller;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<StandaloneGeminiChatResult> {
  const prompt = options.prompt.trim();
  const attachments = options.attachments ?? [];
  if (!prompt && attachments.length === 0) {
    return { ok: false, reply: '', toolSteps: [], error: 'Message is empty.' };
  }

  if (detectExplicitUtteranceDevice(prompt) === 'pc') {
    return {
      ok: true,
      reply:
        'Your PC is not connected right now (Standalone Phone mode is active). Tap Connect PC to pair and run tasks on your Windows PC.',
      toolSteps: [],
    };
  }

  // 1. Offline instant local dispatch ONLY when no Gemini API key is configured.
  // When a key is present, typed text routes through Live first so the AI handles
  // natural requests (e.g. "play music") instead of blind pre-LLM hijacking.
  const cleanKey = options.apiKey.trim();
  if (!cleanKey) {
    if (attachments.length === 0) {
      const instant = await tryInstantLocalPhoneCommand(prompt, options.customAutomations, {
        caller: options.caller,
        signal: options.signal,
      });
      if (instant.matched) {
        const step: StandaloneToolEvent = {
          name: instant.kind === 'automation' ? 'run_custom_automation' : 'android_phone_action',
          status: instant.ok ? 'completed' : 'error',
          summary: instant.summary,
        };
        options.onToolEvent?.(step);
        return {
          ok: instant.ok,
          reply: instant.summary,
          toolSteps: [step],
          ...(instant.ok ? {} : { error: instant.summary }),
        };
      }
    }
    return {
      ok: true,
      reply:
        'Add your Gemini API key under Settings (⚙) → AI to chat and use Live Voice directly on this phone. Instant Actions, media controls, and basic "open <app>" commands already work without a key.',
      toolSteps: [],
    };
  }

  // 2. Compute fresh-task isolation once for both active and ephemeral Live turns
  const rawHistory = options.history
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && !m.toolCall && m.text?.trim())
    .slice(-12)
    .map((m) => ({
      role: (m.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
      text: m.text.trim(),
    }));
  const freshPerTask = options.freshSessionPerTask !== false;
  const isolatedTask = selectTaskHistory({
    history: rawHistory,
    memoryBlock: '',
    prompt,
    freshSessionPerTask: freshPerTask,
  });
  const mappedHistory = isolatedTask.history;

  // 3. Reuse active interactive Live Voice session with AI voice muted for this text turn
  if (options.activeSession?.isReady()) {
    return options.activeSession.executeSilentTextTurn(prompt, {
      attachments,
      freshTaskBoundary: freshPerTask && isolatedTask.isolated,
      signal: options.signal,
      onToolEvent: options.onToolEvent,
    });
  }

  // 4. Open a silent ephemeral Gemini Live session (retrying gemini-live-1 if primary setup fails,
  // unless quota is exhausted — in which case we fall back cleanly to REST chat immediately)

  const tryEphemeralLiveTurn = async (
    candidateModel: string,
    minimalFallback = false,
  ): Promise<StandaloneGeminiChatResult> => {
    let readyResolve!: () => void;
    let readyReject!: (err: Error) => void;
    const readyPromise = new Promise<void>((resolve, reject) => {
      readyResolve = resolve;
      readyReject = reject;
    });

    const readyTimer = setTimeout(() => {
      readyReject(new Error(`Gemini Live setup timed out for ${candidateModel}.`));
    }, 8_000);

    const onSetupAbort = () => {
      clearTimeout(readyTimer);
      readyReject(new Error('Stopped'));
    };
    options.signal?.addEventListener('abort', onSetupAbort, { once: true });

    let session: StandaloneGeminiLiveSession | null = null;
    let readySettled = false;
    let connectedAt: number | null = null;
    try {
      session = new StandaloneGeminiLiveSession({
        apiKey: cleanKey,
        model: candidateModel,
        chatModel: options.chatModel,
        liveOnly: options.liveOnly ?? true,
        thinkingLevel: options.thinkingLevel ?? 'minimal',
        googleSearch: options.googleSearch !== false,
        minimalFallback,
        history: mappedHistory,
        customAutomations: options.customAutomations,
        caller: options.caller,
        fetchImpl: options.fetchImpl,
        callbacks: {
          onReady: () => {
            if (readySettled) return;
            readySettled = true;
            connectedAt = Date.now();
            recordStandaloneLiveStart(candidateModel, options.googleTier);
            clearTimeout(readyTimer);
            readyResolve();
          },
          onAudio: () => {
            // Intentionally muted for text-chat turns
          },
          onInputTranscript: () => {},
          onOutputTranscript: () => {},
          onInterrupted: () => {},
          onToolStatus: () => {},
          onError: (msg) => {
            if (isLiveQuotaError(msg)) {
              markStandaloneLiveExhausted(candidateModel, msg, options.googleTier);
            }
            if (readySettled) return;
            readySettled = true;
            clearTimeout(readyTimer);
            readyReject(
              new Error(
                isLiveQuotaError(msg)
                  ? formatLiveQuotaErrorMessage(candidateModel, msg, options.googleTier)
                  : msg,
              ),
            );
          },
          onClose: (_code, reason) => {
            if (reason && isLiveQuotaError(reason)) {
              markStandaloneLiveExhausted(candidateModel, reason, options.googleTier);
            }
            if (readySettled) return;
            readySettled = true;
            clearTimeout(readyTimer);
            const rawReason = reason || 'Gemini Live closed before setup completed.';
            readyReject(
              new Error(
                isLiveQuotaError(rawReason)
                  ? formatLiveQuotaErrorMessage(candidateModel, rawReason, options.googleTier)
                  : rawReason,
              ),
            );
          },
        },
      });

      await readyPromise;
      options.signal?.throwIfAborted();
      return await session.executeSilentTextTurn(prompt, {
        attachments,
        signal: options.signal,
        onToolEvent: options.onToolEvent,
      });
    } finally {
      clearTimeout(readyTimer);
      options.signal?.removeEventListener('abort', onSetupAbort);
      if (connectedAt !== null) {
        recordStandaloneLiveUsage(
          candidateModel,
          Math.max(1, Math.round((Date.now() - connectedAt) / 1000)),
          options.googleTier,
        );
      }
      session?.close();
    }
  };

  const chain = buildLiveModelFallbackChain(options.liveModel, options.discoveredLiveModels);
  const { available } = getAvailableStandaloneLiveModels(chain, options.googleTier);

  for (const candidate of available) {
    try {
      return await tryEphemeralLiveTurn(candidate, false);
    } catch (err) {
      if (options.signal?.aborted) {
        return { ok: false, reply: '', toolSteps: [], error: 'Stopped' };
      }
      const errText = err instanceof Error ? err.message : String(err);
      if (isLiveQuotaError(errText)) {
        markStandaloneLiveExhausted(candidate, errText, options.googleTier);
        // Continue cascading across independent Live API model quota buckets
        continue;
      }
      if (/1007|INVALID_ARGUMENT|unknown field|unsupported/i.test(errText)) {
        try {
          return await tryEphemeralLiveTurn(candidate, true);
        } catch (minErr) {
          if (options.signal?.aborted) {
            return { ok: false, reply: '', toolSteps: [], error: 'Stopped' };
          }
          const minText = minErr instanceof Error ? minErr.message : String(minErr);
          if (isLiveQuotaError(minText)) {
            markStandaloneLiveExhausted(candidate, minText, options.googleTier);
          }
        }
      }
    }
  }

  // Fallback to REST Gemini chat only when Live setup failed across all Live candidates
  return runStandaloneGeminiChat({
    prompt,
    attachments: attachments.length > 0 ? [...attachments] : undefined,
    apiKey: cleanKey,
    model: options.chatModel || 'gemini-2.5-flash',
    history: options.history,
    customAutomations: options.customAutomations,
    caller: options.caller,
    fetchImpl: options.fetchImpl,
    signal: options.signal,
    onToolEvent: options.onToolEvent,
  });
}

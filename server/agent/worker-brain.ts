import { GoogleGenAI } from '@google/genai';
import type {
  ChatImageAttachment,
  DesktopSnapshot,
  ProviderId,
  WorkerSettings,
} from '../../shared/types.ts';
import { PROVIDER_CATALOG, type ProviderStore } from '../core/provider-store.ts';
import {
  assertExternalUrlDnsSafe,
  validateExternalOpenAiUrl,
  validateOllamaUrl,
} from '../api/providers.ts';
import {
  buildAnthropicTools,
  buildGoogleComputerUseTools,
  buildGoogleInteractionTools,
  buildGoogleInteractionComputerUseTool,
  NATIVE_COMPUTER_USE_ACTIONS,
  buildOpenAiTools,
  supportsNativeComputerUse,
  isDedicatedComputerUseModel,
  mapComputerUseCallToOmniDeskAction,
} from './computer-use.ts';
import {
  buildGoogleFallbackChain,
  GoogleModelCooldownTracker,
  isGoogleFallbackableError,
  resolveGoogleThinkingLevel,
  type GoogleThinkingLevel,
} from './google-model-priority.ts';
import {
  StepLoopGuard,
  resolveEffectiveMaxSteps,
  shouldDeferRemainingCallsInTurn,
} from './loop-guard.ts';
import { computeFrameHash, type VisionDeltaTracker } from '../drivers/vision-optimizer.ts';
import { isSafetyBlockError } from '../../shared/task-context-utils.ts';

export interface ConversationTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface AgentToolExecutionResult {
  ok: boolean;
  summary: string;
  data: Record<string, unknown>;
  snapshot?: DesktopSnapshot | null;
}

export type AgentToolExecutor = (
  toolName: string,
  args: Record<string, unknown>,
) => Promise<AgentToolExecutionResult>;

export interface WorkerPromptInput {
  prompt: string;
  systemInstruction: string;
  settings: WorkerSettings;
  providerStore?: ProviderStore;
  snapshot?: DesktopSnapshot | null;
  priorScreenDataUrls?: string[];
  userAttachments?: ChatImageAttachment[];
  history?: ConversationTurn[];
  sessionMemory?: string;
  screenContextText?: string;
  onExecuteTool?: AgentToolExecutor;
  onModelFallback?: (info: {
    fromModel: string;
    toModel: string;
    reason: string;
    keySlot: string;
  }) => void;
  visionTracker?: VisionDeltaTracker;
  onVisionStatsUpdated?: () => void;
  signal?: AbortSignal;
  maxSteps?: number;
  modelOverride?: string;
}

export interface WorkerResponse {
  text: string;
  providerUsed: string;
  modelUsed: string;
  tierUsed?: string;
  fallbackUsed?: boolean;
  fallbackFrom?: string;
  fallbackReason?: string;
  stepsExecuted?: number;
}

function isRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /\b429\b|rate.?limit|quota|resource.?exhausted/i.test(msg);
}

const CLOUD_STEP_TIMEOUT_MS = 90_000;
const FREE_FALLBACK_STEP0_TIMEOUT_MS = 35_000;
const LOCAL_STEP_TIMEOUT_MS = 90_000;

function extractTextFromInteractionContent(content: unknown): string {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const item of content) {
    if (!item || typeof item !== 'object') continue;
    const block = item as Record<string, unknown>;
    if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
      parts.push(block.text.trim());
    }
  }
  return parts.join('\n').trim();
}

function extractLatestImageBlock(
  steps: Array<Record<string, unknown>>,
): Record<string, unknown> | null {
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    const step = steps[i];
    if (!step || typeof step !== 'object') continue;
    const candidates = Array.isArray(step.result)
      ? step.result
      : Array.isArray(step.content)
        ? step.content
        : [];
    for (let j = candidates.length - 1; j >= 0; j -= 1) {
      const b = candidates[j] as Record<string, unknown> | null;
      if (
        b &&
        b.type === 'image' &&
        typeof b.data === 'string' &&
        b.data.length > 200 &&
        b.data !== PRUNED_COMPUTER_USE_PNG_BASE64
      ) {
        return {
          type: 'image',
          mime_type: typeof b.mime_type === 'string' ? b.mime_type : 'image/jpeg',
          data: b.data,
        };
      }
    }
  }
  return null;
}

/**
 * Compacts prior Interactions API steps when switching to a different fallback Gemini
 * model mid-loop (or recovering from a `thought_signature` 400 error).
 *
 * Gemini 3.x / 3.5 / 4 thinking models strictly reject unsigned `function_call` steps
 * from another model family (e.g. `gemini-2.5-flash -> gemini-3.5-flash-lite`) with:
 * `400 Function call is missing a thought_signature in functionCall parts`.
 *
 * Converting completed `function_call` + `function_result` pairs into a structured
 * plain-text handoff inside `user_input` (plus the latest screenshot) preserves full
 * progress and prevents repeating succeeded steps or regenerating created files.
 */
export function compactTranscriptForModelSwitch(
  steps: Array<Record<string, unknown>>,
  createdFiles: string[] = [],
): Array<Record<string, unknown>> {
  const preserved: Array<Record<string, unknown>> = [];
  const callMetaById = new Map<string, { name: string; argsPreview: string }>();
  const toolLogLines: string[] = [];

  for (const step of steps) {
    if (!step || typeof step !== 'object') continue;
    const stepType = step.type;
    if (stepType === 'thought') continue;

    if (stepType === 'function_call') {
      const id = typeof step.id === 'string' ? step.id : '';
      const name = typeof step.name === 'string' ? step.name : 'tool';
      let argsPreview = '';
      if (step.arguments && typeof step.arguments === 'object') {
        try {
          argsPreview = JSON.stringify(step.arguments).slice(0, 260);
        } catch {
          argsPreview = '';
        }
      }
      if (id) callMetaById.set(id, { name, argsPreview });
      continue;
    }

    if (stepType === 'function_result') {
      const callId = typeof step.call_id === 'string' ? step.call_id : '';
      const meta = callId ? callMetaById.get(callId) : undefined;
      const name = typeof step.name === 'string' ? step.name : meta?.name || 'tool';
      const rawResult =
        typeof step.result === 'string'
          ? step.result
          : extractTextFromInteractionContent(step.result);
      const compactResult = rawResult.replace(/\s+/g, ' ').trim().slice(0, 420);
      const argPart = meta?.argsPreview ? ` args=${meta.argsPreview}` : '';
      toolLogLines.push(
        `- ${name}${argPart} => ${compactResult || '(completed)'}`,
      );
      continue;
    }

    if (stepType === 'user_input' || stepType === 'model_output') {
      const copy: Record<string, unknown> = { ...step };
      if ('thought_signature' in copy) delete copy.thought_signature;
      if ('signature' in copy) delete copy.signature;
      if (Array.isArray(copy.content)) {
        copy.content = (copy.content as Array<Record<string, unknown>>).filter(
          (b) => b && b.type !== 'thought',
        );
        if ((copy.content as unknown[]).length === 0) continue;
      }
      preserved.push(copy);
    }
  }

  if (toolLogLines.length > 0) {
    const fileNote =
      createdFiles.length > 0
        ? `\nAlready created files on disk (DO NOT regenerate or duplicate these): ${createdFiles.join(', ')}\n`
        : '';
    const handoffText =
      `[Model handoff summary — steps already executed in this task]\n` +
      `${toolLogLines.slice(-16).join('\n')}${fileNote}\n` +
      `Continue cleanly from this state. Do NOT repeat succeeded steps or recreate files that already exist; if the user's goal is already satisfied, verify briefly or report completion clearly.`;

    const handoffBlocks: Array<Record<string, unknown>> = [];
    const latestImg = extractLatestImageBlock(steps);
    if (latestImg) {
      handoffBlocks.push(latestImg);
    }
    handoffBlocks.push({ type: 'text', text: handoffText });

    const last = preserved[preserved.length - 1];
    if (last && last.type === 'user_input' && Array.isArray(last.content)) {
      last.content = [...(last.content as Array<Record<string, unknown>>), ...handoffBlocks];
    } else {
      preserved.push({
        type: 'user_input',
        content: handoffBlocks,
      });
    }
  }

  return preserved;
}

/**
 * Runs an async model request with immediate cancellation when `parentSignal`
 * aborts (Stop button or model swap) plus a hard per-step timeout so chat
 * can never hang indefinitely.
 */
export async function runWithAbortAndTimeout<T>(
  parentSignal: AbortSignal | undefined,
  timeoutMs: number,
  fn: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  if (parentSignal?.aborted) {
    throw new Error('Task aborted.');
  }

  const controller = new AbortController();
  let timedOut = false;

  const onParentAbort = () => {
    controller.abort(parentSignal?.reason ?? new Error('Task aborted.'));
  };
  parentSignal?.addEventListener('abort', onParentAbort, { once: true });

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error(`Model request timed out after ${Math.round(timeoutMs / 1000)}s.`));
  }, timeoutMs);

  const abortPromise = new Promise<never>((_resolve, reject) => {
    const onAbort = () => {
      reject(
        timedOut
          ? new Error(
              `Model timed out after ${Math.round(timeoutMs / 1000)}s. Free tier may be rate-limited or congested — try sending again or switching models.`,
            )
          : new Error('Task aborted.'),
      );
    };
    if (controller.signal.aborted) {
      onAbort();
    } else {
      controller.signal.addEventListener('abort', onAbort, { once: true });
    }
  });

  try {
    return await Promise.race([fn(controller.signal), abortPromise]);
  } finally {
    clearTimeout(timer);
    parentSignal?.removeEventListener('abort', onParentAbort);
  }
}

function parseScreenshotDataUrl(
  dataUrl: string | undefined | null,
): { mimeType: string; base64: string } | null {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const match = dataUrl.match(/^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,(.+)$/i);
  if (!match) return null;
  return {
    mimeType: match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase(),
    base64: match[2],
  };
}

function collectInitialImages(input: WorkerPromptInput): Array<{ mimeType: string; base64: string }> {
  const imgs: Array<{ mimeType: string; base64: string }> = [];
  for (const att of input.userAttachments ?? []) {
    const parsed = parseScreenshotDataUrl(att?.dataUrl);
    if (parsed) imgs.push(parsed);
  }
  for (const priorUrl of input.priorScreenDataUrls ?? []) {
    const parsed = parseScreenshotDataUrl(priorUrl);
    if (parsed) imgs.push(parsed);
  }
  const liveSnap = parseScreenshotDataUrl(input.snapshot?.screenshotDataUrl);
  if (liveSnap) imgs.push(liveSnap);
  return imgs;
}

function composeUserPromptWithContext(prompt: string, screenContextText?: string): string {
  if (!screenContextText?.trim()) return prompt;
  return `${screenContextText.trim()}\n\nUser request:\n${prompt}`;
}

function composeSystemInstruction(base: string, sessionMemory?: string): string {
  if (!sessionMemory?.trim()) return base;
  return `${base}\n\n${sessionMemory.trim()}`;
}

/**
 * Valid 1x1 transparent PNG (68 bytes). Used when pruning historical native
 * Computer Use function responses (or when vision is disabled / capture fails)
 * because Google's Computer Use validator strictly requires every Computer Use
 * function response to contain an `image/png` image part.
 */
export const PRUNED_COMPUTER_USE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

/**
 * Keeps only the most recent `maxImages` base64 screenshots in Google Interactions
 * transcript steps so multi-step desktop runs do not re-upload 15+ stale images per call.
 * For native Computer Use `function_result` entries, replaces pruned images with a
 * 1x1 `image/png` placeholder so Google's Computer Use validator never rejects older turns.
 */
export function pruneGoogleInteractionImages(
  steps: Array<Record<string, unknown>>,
  maxImages = 2,
): void {
  const refs: Array<{
    container: Array<Record<string, unknown>>;
    index: number;
    preservePngStub: boolean;
  }> = [];
  for (const step of steps) {
    const isCuResult =
      step.type === 'function_result' &&
      typeof step.name === 'string' &&
      NATIVE_COMPUTER_USE_ACTIONS.has(step.name);
    const arr = Array.isArray(step.content)
      ? (step.content as Array<Record<string, unknown>>)
      : Array.isArray(step.result)
        ? (step.result as Array<Record<string, unknown>>)
        : null;
    if (!arr) continue;
    for (let i = 0; i < arr.length; i += 1) {
      if (arr[i] && arr[i].type === 'image') {
        refs.push({ container: arr, index: i, preservePngStub: isCuResult });
      }
    }
  }
  const toDrop = refs.length - Math.max(0, maxImages);
  if (toDrop <= 0) return;
  for (let i = toDrop - 1; i >= 0; i -= 1) {
    const ref = refs[i];
    if (ref.preservePngStub) {
      ref.container[ref.index] = {
        type: 'image',
        mime_type: 'image/png',
        data: PRUNED_COMPUTER_USE_PNG_BASE64,
      };
    } else {
      ref.container.splice(ref.index, 1);
    }
  }
}

export function pruneGoogleComputerUseImages(
  contents: Array<Record<string, unknown>>,
  maxImages = 2,
): void {
  const refs: Array<{
    container: Array<Record<string, unknown>>;
    index: number;
    preservePngStub: boolean;
  }> = [];
  for (const item of contents) {
    const parts = Array.isArray(item.parts) ? (item.parts as Array<Record<string, unknown>>) : null;
    if (!parts) continue;
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i];
      if (!part) continue;
      if (part.inlineData) {
        refs.push({ container: parts, index: i, preservePngStub: false });
      } else if (
        part.functionResponse &&
        typeof part.functionResponse === 'object' &&
        Array.isArray((part.functionResponse as Record<string, unknown>).parts)
      ) {
        const fnParts = (part.functionResponse as Record<string, unknown>).parts as Array<
          Record<string, unknown>
        >;
        for (let j = 0; j < fnParts.length; j += 1) {
          if (fnParts[j]?.inlineData) {
            refs.push({ container: fnParts, index: j, preservePngStub: true });
          }
        }
      }
    }
  }
  const toDrop = refs.length - Math.max(0, maxImages);
  if (toDrop <= 0) return;
  for (let i = toDrop - 1; i >= 0; i -= 1) {
    const ref = refs[i];
    if (ref.preservePngStub) {
      ref.container[ref.index] = {
        inlineData: {
          mimeType: 'image/png',
          data: PRUNED_COMPUTER_USE_PNG_BASE64,
        },
      };
    } else {
      ref.container.splice(ref.index, 1);
    }
  }
}

export function pruneAnthropicImages(
  messages: Array<Record<string, unknown>>,
  maxImages = 2,
): void {
  const refs: Array<{ container: Array<Record<string, unknown>>; index: number }> = [];
  for (const msg of messages) {
    if (!Array.isArray(msg.content)) continue;
    const blocks = msg.content as Array<Record<string, unknown>>;
    for (let i = 0; i < blocks.length; i += 1) {
      const block = blocks[i];
      if (!block) continue;
      if (block.type === 'image') {
        refs.push({ container: blocks, index: i });
      } else if (block.type === 'tool_result' && Array.isArray(block.content)) {
        const nested = block.content as Array<Record<string, unknown>>;
        for (let j = 0; j < nested.length; j += 1) {
          if (nested[j]?.type === 'image') {
            refs.push({ container: nested, index: j });
          }
        }
      }
    }
  }
  const toDrop = refs.length - Math.max(0, maxImages);
  if (toDrop <= 0) return;
  for (let i = toDrop - 1; i >= 0; i -= 1) {
    const ref = refs[i];
    ref.container.splice(ref.index, 1);
  }
}

export function pruneOpenAiImages(
  messages: Array<Record<string, unknown>>,
  maxImages = 2,
): void {
  const refs: Array<{ container: Array<Record<string, unknown>>; index: number }> = [];
  for (const msg of messages) {
    if (!Array.isArray(msg.content)) continue;
    const parts = msg.content as Array<Record<string, unknown>>;
    for (let i = 0; i < parts.length; i += 1) {
      if (parts[i]?.type === 'image_url') {
        refs.push({ container: parts, index: i });
      }
    }
  }
  const toDrop = refs.length - Math.max(0, maxImages);
  if (toDrop <= 0) return;
  for (let i = toDrop - 1; i >= 0; i -= 1) {
    const ref = refs[i];
    ref.container.splice(ref.index, 1);
  }
}

export function pruneOllamaImages(
  messages: Array<Record<string, unknown>>,
  maxImages = 2,
): void {
  const imgMsgs = messages.filter((m) => Array.isArray(m.images) && m.images.length > 0);
  const toDrop = imgMsgs.length - Math.max(0, maxImages);
  if (toDrop <= 0) return;
  for (let i = 0; i < toDrop; i += 1) {
    delete imgMsgs[i].images;
  }
}

function buildCompactToolPayload(
  res: AgentToolExecutionResult,
  loopHint?: string,
): Record<string, unknown> {
  const safeData: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(res.data ?? {})) {
    if (k === 'screenshotDataUrl') continue;
    safeData[k] = v;
  }
  return {
    ok: res.ok,
    summary: res.summary,
    ...safeData,
    ...(loopHint ? { _loopWarning: loopHint } : {}),
  };
}

function formatGoogleErrorMessage(
  err: unknown,
  model: string,
  tierUsed: string,
  attemptedModels?: string[],
): Error {
  const raw = err instanceof Error ? err.message : String(err);
  const triedSuffix =
    attemptedModels && attemptedModels.length > 1
      ? ` (tried fallback chain: ${attemptedModels.join(' -> ')})`
      : '';
  if (isDedicatedComputerUseModel(model) && isRateLimitError(err)) {
    return new Error(
      `Google's dedicated Computer Use model (${model}) has 0 free-tier quota on the "${tierUsed}" key${triedSuffix}. Switch Google Tier to Billed (or Auto with a Billed key saved in Settings -> Providers & Models), or switch to gemini-3.5-flash-lite / gemini-helium.`,
    );
  }
  if (/\b404\b|no longer available/i.test(raw)) {
    return new Error(
      `Model "${model}" is not available on this API key${triedSuffix} (${raw.slice(0, 180)}).`,
    );
  }
  if (/unexpected http client error|typeerror:\s*unusable|body is unusable/i.test(raw)) {
    return new Error(
      `Temporary Google API connection error on "${model}"${triedSuffix}. Please try again or switch models.`,
    );
  }
  if (triedSuffix && !raw.includes('tried fallback chain:')) {
    return new Error(`${raw}${triedSuffix}`);
  }
  return err instanceof Error ? err : new Error(raw);
}

export interface WorkerBrainOptions {
  googleCooldowns?: GoogleModelCooldownTracker;
  createGoogleClient?: (apiKey: string) => GoogleGenAI;
  freeStep0TimeoutMs?: number;
}

export class WorkerBrain {
  private readonly googleCooldowns: GoogleModelCooldownTracker;
  private readonly createGoogleClient: (apiKey: string) => GoogleGenAI;
  private readonly freeStep0TimeoutMs: number;

  constructor(options?: WorkerBrainOptions) {
    this.googleCooldowns = options?.googleCooldowns ?? new GoogleModelCooldownTracker();
    this.freeStep0TimeoutMs = options?.freeStep0TimeoutMs ?? FREE_FALLBACK_STEP0_TIMEOUT_MS;
    this.createGoogleClient =
      options?.createGoogleClient ??
      ((apiKey: string) =>
        new GoogleGenAI({
          apiKey,
          httpOptions: {
            headers: { 'User-Agent': 'OmniDesk-MCP/2.0.19' },
            timeout: CLOUD_STEP_TIMEOUT_MS,
          },
        }));
  }

  getGoogleCooldownTracker(): GoogleModelCooldownTracker {
    return this.googleCooldowns;
  }

  async generateText(input: WorkerPromptInput): Promise<WorkerResponse> {
    const modelOverride = input.modelOverride?.trim() || '';
    if (input.providerStore) {
      const pub = input.providerStore.getPublicState();
      const activeProvider = pub.activeProvider;
      const entry = pub.providers[activeProvider];
      const activeModel =
        modelOverride || entry.selectedModel || input.settings.geminiModel || 'gemini-3.5-flash-lite';

      switch (activeProvider) {
        case 'google':
          return this.callGoogleWithTierFallback(input, activeModel);
        case 'anthropic':
          return this.callAnthropic(input, activeModel);
        case 'openrouter':
        case 'nvidia':
        case 'openai':
          return this.callOpenAiStyleProvider(
            input,
            activeProvider,
            entry.baseUrl,
            activeModel,
          );
        case 'ollama':
          return this.callOllama(input, entry.baseUrl, activeModel);
      }
    }

    if (input.settings.provider === 'gemini') {
      return this.callGoogleWithTierFallback(
        input,
        modelOverride || input.settings.geminiModel || 'gemini-3.5-flash-lite',
      );
    }
    if (input.settings.provider === 'openai-compatible') {
      return this.callOpenAiStyleProvider(
        input,
        'openai',
        input.settings.openaiBaseUrl,
        modelOverride || input.settings.openaiModel || 'gpt-4.1-mini',
      );
    }
    return this.callOllama(
      input,
      input.settings.ollamaBaseUrl,
      modelOverride || input.settings.ollamaModel || 'qwen3-vl',
    );
  }

  private async callGoogleWithTierFallback(
    input: WorkerPromptInput,
    requestedModel: string,
  ): Promise<WorkerResponse> {
    const candidates = input.providerStore
      ? input.providerStore.resolveExecutionKeys('google')
      : process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
        ? [{ slot: 'free' as const, key: process.env.GEMINI_API_KEY }]
        : [];

    if (candidates.length === 0) {
      throw new Error(
        'No Google AI API key configured. Add a Free or Billed API key under Settings -> Providers & Models.',
      );
    }

    const discoveredGoogleModels = input.providerStore?.getPublicState().providers.google.models;
    const allAttemptedModels: string[] = [];
    let lastErr: unknown = null;

    for (let i = 0; i < candidates.length; i += 1) {
      const candidate = candidates[i];
      const keySlot: 'free' | 'billed' = candidate.slot === 'billed' ? 'billed' : 'free';
      const fallbackChain = buildGoogleFallbackChain({
        selectedModel: requestedModel,
        availableModels: discoveredGoogleModels,
        keySlot,
        cooldownTracker: this.googleCooldowns,
      });

      const ai = this.createGoogleClient(candidate.key);
      let chainToRun = [...fallbackChain];

      // If the leading model is a dedicated Computer Use model (generateContent protocol),
      // try it first and fall back to general Interactions models if it hits 0-free-quota/429/503.
      if (chainToRun.length > 0 && isDedicatedComputerUseModel(chainToRun[0])) {
        const cuModel = chainToRun[0];
        allAttemptedModels.push(cuModel);
        try {
          const result = await this.runGoogleComputerUseLoop(ai, cuModel, input);
          this.googleCooldowns.markSucceeded(keySlot, cuModel);
          return {
            ...result,
            providerUsed: 'google',
            modelUsed: cuModel,
            tierUsed: keySlot,
            fallbackUsed: i > 0 || cuModel !== requestedModel,
          };
        } catch (err) {
          if (input.signal?.aborted) {
            throw new Error('Task aborted.');
          }
          const classification = isGoogleFallbackableError(err);
          lastErr = formatGoogleErrorMessage(err, cuModel, keySlot, allAttemptedModels);
          if (!classification.fallbackable) {
            throw lastErr;
          }
          this.googleCooldowns.markFailed(
            keySlot,
            cuModel,
            classification.cooldownMs,
            classification.reason,
          );
          chainToRun = chainToRun.slice(1).filter((m) => !isDedicatedComputerUseModel(m));
          if (chainToRun.length > 0) {
            input.onModelFallback?.({
              fromModel: cuModel,
              toModel: chainToRun[0],
              reason: classification.reason,
              keySlot,
            });
          } else if (i < candidates.length - 1) {
            continue;
          } else {
            throw lastErr;
          }
        }
      }

      const interactionChain = chainToRun.filter((m) => !isDedicatedComputerUseModel(m));
      if (interactionChain.length === 0) {
        continue;
      }

      try {
        const result = await this.runGoogleInteractionsLoop(
          ai,
          () => this.createGoogleClient(candidate.key),
          interactionChain,
          keySlot,
          input,
          allAttemptedModels,
        );
        this.googleCooldowns.markSucceeded(keySlot, result.modelUsed);
        const switchedModel = result.modelUsed !== requestedModel;
        return {
          text: result.text,
          stepsExecuted: result.stepsExecuted,
          providerUsed: 'google',
          modelUsed: result.modelUsed,
          tierUsed: keySlot,
          fallbackUsed: i > 0 || switchedModel,
          ...(switchedModel ? { fallbackFrom: requestedModel } : {}),
          ...(result.fallbackReason ? { fallbackReason: result.fallbackReason } : {}),
        };
      } catch (err) {
        if (input.signal?.aborted) {
          throw new Error('Task aborted.');
        }
        const classification = isGoogleFallbackableError(err);
        lastErr = formatGoogleErrorMessage(
          err,
          allAttemptedModels[allAttemptedModels.length - 1] ?? requestedModel,
          keySlot,
          allAttemptedModels,
        );
        if (i < candidates.length - 1 && classification.fallbackable) {
          continue;
        }
        throw lastErr;
      }
    }

    throw lastErr instanceof Error ? lastErr : new Error('Google AI request failed.');
  }

  /**
   * Standard Gemini 2.5 / 3 / 3.5 / 4 multi-step agent loop via `ai.interactions.create`
   * with full multimodal vision input, native OmniDesk tool calling, and automatic
   * prioritized model fallback (high-free-limit fast models -> balanced -> top limited models).
   */
  private async runGoogleInteractionsLoop(
    ai: GoogleGenAI,
    recreateClient: () => GoogleGenAI,
    modelChain: string[],
    keySlot: 'free' | 'billed',
    input: WorkerPromptInput,
    attemptedTracker?: string[],
  ): Promise<{
    text: string;
    stepsExecuted: number;
    modelUsed: string;
    fallbackReason?: string;
  }> {
    let activeAi = ai;
    const retriedHttpErrorKeys = new Set<string>();
    const compactedThoughtSigSteps = new Set<string>();
    let modelIndex = 0;
    let currentModel = modelChain[0] || 'gemini-3.5-flash-lite';
    if (attemptedTracker && !attemptedTracker.includes(currentModel)) {
      attemptedTracker.push(currentModel);
    }

    let useNativeCU = Boolean(input.onExecuteTool) && supportsNativeComputerUse(currentModel);
    const buildTools = () =>
      input.onExecuteTool
        ? [
            ...buildGoogleInteractionTools(),
            ...(useNativeCU ? [buildGoogleInteractionComputerUseTool()] : []),
          ]
        : undefined;
    let tools = buildTools();
    let latestSnapshot: DesktopSnapshot | null | undefined = input.snapshot;
    const { limit: maxSteps, unlimited } = resolveEffectiveMaxSteps(
      input.maxSteps,
      input.settings.maxSteps,
    );
    const loopGuard = new StepLoopGuard();

    const historySteps: Array<Record<string, unknown>> = [];
    for (const turn of (input.history ?? []).slice(-10)) {
      if (turn.role === 'user') {
        historySteps.push({
          type: 'user_input',
          content: [{ type: 'text', text: turn.text }],
        });
      } else {
        historySteps.push({
          type: 'model_output',
          content: [{ type: 'text', text: turn.text }],
        });
      }
    }

    const initialImages = collectInitialImages(input);
    const buildCurrentUserBlocks = (includeImage: boolean): Array<Record<string, unknown>> => {
      const blocks: Array<Record<string, unknown>> = [];
      if (includeImage) {
        for (const img of initialImages) {
          blocks.push({
            type: 'image',
            mime_type: img.mimeType,
            data: img.base64,
          });
        }
      }
      blocks.push({
        type: 'text',
        text: composeUserPromptWithContext(input.prompt, input.screenContextText),
      });
      return blocks;
    };

    let useTools = Boolean(tools);
    let useImage = initialImages.length > 0;
    let thinkingLevel: GoogleThinkingLevel = resolveGoogleThinkingLevel(currentModel);
    let lastFallbackReason: string | undefined;
    const safetyRetryStage = new Map<string, number>();

    let transcriptSteps: Array<Record<string, unknown>> = [
      ...historySteps,
      { type: 'user_input', content: buildCurrentUserBlocks(useImage) },
    ];

    let stepsExecuted = 0;
    let lastUploadedFrameHash: string | null =
      initialImages.length > 0
        ? computeFrameHash(initialImages[initialImages.length - 1].base64)
        : null;
    const smartVisionDelta = input.settings.smartVisionDelta !== false;

    const effectiveSystemInstruction = composeSystemInstruction(
      input.systemInstruction,
      input.sessionMemory,
    );

    for (let step = 0; step < maxSteps; step += 1) {
      if (input.signal?.aborted) {
        throw new Error('Task aborted.');
      }

      pruneGoogleInteractionImages(transcriptSteps, 2);

      const hasMoreFallbacks = modelIndex < modelChain.length - 1;
      const stepTimeoutMs =
        step === 0 && keySlot === 'free' && hasMoreFallbacks
          ? this.freeStep0TimeoutMs
          : CLOUD_STEP_TIMEOUT_MS;

      let interaction: any;
      try {
        interaction = await runWithAbortAndTimeout(
          input.signal,
          stepTimeoutMs,
          (sig) =>
            activeAi.interactions.create(
              {
                model: currentModel,
                input: transcriptSteps as any,
                system_instruction: effectiveSystemInstruction,
                ...(useTools && tools ? { tools: tools as any } : {}),
                ...(thinkingLevel ? { generation_config: { thinking_level: thinkingLevel } } : {}),
                store: false,
              },
              // Disable SDK's internal retry loop (`request.clone()` in Node/Electron undici
              // throws `TypeError: unusable` on retried POST bodies, and retrying a 429/503
              // model for 30s delays our prioritized model fallback).
              { signal: sig, retries: { strategy: 'none' } } as any,
            ),
        );
      } catch (err) {
        if (input.signal?.aborted) {
          throw new Error('Task aborted.');
        }
        const msg = err instanceof Error ? err.message : String(err);
        if (
          step > 0 &&
          /\b400\b|INVALID_ARGUMENT/i.test(msg) &&
          /thought[_ ]?signature/i.test(msg)
        ) {
          const compactKey = `${currentModel}:${step}`;
          if (!compactedThoughtSigSteps.has(compactKey)) {
            compactedThoughtSigSteps.add(compactKey);
            transcriptSteps = compactTranscriptForModelSwitch(
              transcriptSteps,
              loopGuard.getCreatedFiles(),
            );
            step -= 1;
            continue;
          }
        }
        if (step === 0 && /\b400\b|INVALID_ARGUMENT/i.test(msg)) {
          if (thinkingLevel && /thinking/i.test(msg)) {
            thinkingLevel = thinkingLevel === 'minimal' ? 'low' : null;
            step -= 1;
            continue;
          }
          if (useNativeCU && /computer[_ ]?use|environment/i.test(msg)) {
            // Model/API rejected the native computer_use tool: keep OmniDesk's own tools.
            useNativeCU = false;
            tools = buildTools();
            step -= 1;
            continue;
          }
          if (useTools && /tool|function/i.test(msg)) {
            useTools = false;
            step -= 1;
            continue;
          }
          if (useImage && /image|vision|mime|multimodal/i.test(msg)) {
            useImage = false;
            transcriptSteps = [
              ...historySteps,
              { type: 'user_input', content: buildCurrentUserBlocks(false) },
            ];
            step -= 1;
            continue;
          }
          if (isSafetyBlockError(err)) {
            const stage = safetyRetryStage.get(currentModel) ?? 0;
            const hasUserAttachments = (input.userAttachments?.length ?? 0) > 0;
            if (stage === 0 && historySteps.length > 0) {
              // Retry once with clean task-isolated history (drop any earlier turns that tripped safety)
              safetyRetryStage.set(currentModel, 1);
              transcriptSteps = [
                { type: 'user_input', content: buildCurrentUserBlocks(useImage) },
              ];
              step -= 1;
              continue;
            }
            if (stage < 2 && useImage && !hasUserAttachments) {
              // Auto-captured desktop screenshot can occasionally trip false-positive safety filters on benign prompts
              safetyRetryStage.set(currentModel, 2);
              useImage = false;
              transcriptSteps = [
                { type: 'user_input', content: buildCurrentUserBlocks(false) },
              ];
              step -= 1;
              continue;
            }
          }
        }

        // Automatic retry & prioritized model fallback on 429 / 503 / high demand / timeout / 404 / quota / HTTP client errors
        const fallbackCheck = isGoogleFallbackableError(err);
        if (fallbackCheck.fallbackable) {
          // On a transient HTTP client / undici glitch, retry ONCE on the same model with a fresh client
          // before marking cooldown or switching models.
          const httpRetryKey = `${currentModel}:${step}`;
          if (
            fallbackCheck.reason === 'http_client_error' &&
            !retriedHttpErrorKeys.has(httpRetryKey)
          ) {
            retriedHttpErrorKeys.add(httpRetryKey);
            activeAi = recreateClient();
            await new Promise<void>((resolve) => {
              const t = setTimeout(resolve, 250);
              input.signal?.addEventListener(
                'abort',
                () => {
                  clearTimeout(t);
                  resolve();
                },
                { once: true },
              );
            });
            if (input.signal?.aborted) {
              throw new Error('Task aborted.');
            }
            step -= 1;
            continue;
          }

          this.googleCooldowns.markFailed(
            keySlot,
            currentModel,
            fallbackCheck.cooldownMs,
            fallbackCheck.reason,
          );
          if (modelIndex < modelChain.length - 1) {
            const failedModel = currentModel;
            modelIndex += 1;
            currentModel = modelChain[modelIndex];
            lastFallbackReason = fallbackCheck.reason;
            if (attemptedTracker && !attemptedTracker.includes(currentModel)) {
              attemptedTracker.push(currentModel);
            }
            if (fallbackCheck.reason === 'http_client_error') {
              activeAi = recreateClient();
            }

            // Re-evaluate per-model capabilities for the fallback model
            thinkingLevel = resolveGoogleThinkingLevel(currentModel);
            useNativeCU = Boolean(input.onExecuteTool) && supportsNativeComputerUse(currentModel);
            tools = buildTools();
            useTools = Boolean(tools);
            if (step > 0) {
              transcriptSteps = compactTranscriptForModelSwitch(
                transcriptSteps,
                loopGuard.getCreatedFiles(),
              );
            } else {
              useImage = initialImages.length > 0;
              transcriptSteps = [
                ...historySteps,
                { type: 'user_input', content: buildCurrentUserBlocks(useImage) },
              ];
            }

            input.onModelFallback?.({
              fromModel: failedModel,
              toModel: currentModel,
              reason: fallbackCheck.reason,
              keySlot,
            });
            step -= 1;
            continue;
          }
        }

        throw err;
      }

      const returnedSteps = Array.isArray(interaction.steps) ? interaction.steps : [];
      const functionCalls = returnedSteps.filter(
        (s: any) => s && s.type === 'function_call' && typeof s.name === 'string',
      ) as Array<{ id: string; name: string; arguments?: Record<string, unknown> }>;

      if (functionCalls.length === 0 || !input.onExecuteTool) {
        const text = interaction.output_text?.trim() || 'Done.';
        return {
          text,
          stepsExecuted,
          modelUsed: currentModel,
          fallbackReason: lastFallbackReason,
        };
      }

      // Preserve prior model steps (including thought signatures & tool calls)
      transcriptSteps.push(...(returnedSteps as Array<Record<string, unknown>>));

      let deferRemainingInTurn = false;
      for (const call of functionCalls) {
        if (input.signal?.aborted) throw new Error('Task aborted.');
        const callArgs =
          call.arguments && typeof call.arguments === 'object' ? call.arguments : {};
        const isNativeCuCall = useNativeCU && NATIVE_COMPUTER_USE_ACTIONS.has(call.name);

        if (deferRemainingInTurn) {
          const deferredPayload = JSON.stringify({
            ok: true,
            deferred: true,
            summary:
              'Step-by-step mode: executed the previous action first. Inspect the updated screen/result and issue the next single step.',
          });
          if (isNativeCuCall) {
            transcriptSteps.push({
              type: 'function_result',
              call_id: call.id,
              name: call.name,
              result: [
                { type: 'text', text: deferredPayload },
                { type: 'image', mime_type: 'image/png', data: PRUNED_COMPUTER_USE_PNG_BASE64 },
              ],
            });
          } else {
            transcriptSteps.push({
              type: 'function_result',
              call_id: call.id,
              name: call.name,
              result: deferredPayload,
            });
          }
          continue;
        }

        stepsExecuted += 1;

        let execRes: AgentToolExecutionResult;
        let mappedCU: ReturnType<typeof mapComputerUseCallToOmniDeskAction> = null;
        let safetyAck = false;
        try {
          const sd = (callArgs as { safety_decision?: { decision?: string; explanation?: string } })
            .safety_decision;
          const decision = String(sd?.decision ?? '').toLowerCase();
          if (isNativeCuCall) {
            if (decision === 'block' || decision === 'blocked') {
              throw new Error(`Blocked by Gemini safety system: ${sd?.explanation ?? 'action not allowed'}`);
            }
            if (decision === 'require_confirmation') {
              if (input.settings.safetyPolicy !== 'full') {
                const ask = await input.onExecuteTool('pause_for_user', {
                  message: `Gemini asks you to confirm: ${sd?.explanation ?? call.name}`,
                });
                if (!ask.ok) throw new Error('User did not confirm the flagged action.');
              }
              safetyAck = true;
            }
            mappedCU = mapComputerUseCallToOmniDeskAction(
              call.name,
              callArgs,
              latestSnapshot?.resolution ?? { width: 1920, height: 1080 },
              latestSnapshot?.virtualBounds,
            );
          }

          const preCheckTool = mappedCU ? mappedCU.toolName : call.name;
          const preCheckArgs = mappedCU ? mappedCU.args : callArgs;
          const preVerdict = loopGuard.checkBeforeExecute(preCheckTool, preCheckArgs);
          if (preVerdict.action === 'break') {
            return {
              text: `Stopped automatically to prevent duplicate file generation: ${preVerdict.reason} ${preVerdict.hint ?? ''}`.trim(),
              stepsExecuted,
              modelUsed: currentModel,
              fallbackReason: lastFallbackReason,
            };
          }

          if (mappedCU) {
            execRes = await input.onExecuteTool(mappedCU.toolName, mappedCU.args);
            if (execRes.ok && mappedCU.followUpActions?.length) {
              for (const nextAct of mappedCU.followUpActions) {
                execRes = await input.onExecuteTool(nextAct.toolName, nextAct.args);
                if (!execRes.ok) break;
              }
            }
          } else {
            execRes = await input.onExecuteTool(call.name, callArgs);
          }
        } catch (err) {
          execRes = {
            ok: false,
            summary: err instanceof Error ? err.message : String(err),
            data: { error: err instanceof Error ? err.message : String(err) },
          };
        }
        if (execRes.snapshot) latestSnapshot = execRes.snapshot;

        const executedToolName = mappedCU ? mappedCU.toolName : call.name;
        const executedToolArgs = mappedCU ? mappedCU.args : callArgs;
        const toolErrorText =
          typeof execRes.data?.error === 'string' && execRes.data.error.trim()
            ? execRes.data.error.trim()
            : typeof execRes.data?.stderr === 'string' && execRes.data.stderr.trim()
              ? execRes.data.stderr.trim()
              : undefined;
        const verdict = loopGuard.record({
          toolName: executedToolName,
          args: executedToolArgs,
          ok: execRes.ok,
          error: toolErrorText,
          exitCode: typeof execRes.data?.exitCode === 'number' ? execRes.data.exitCode : undefined,
        });
        if (verdict.action === 'break') {
          return {
            text: `Stopped automatically to prevent an infinite loop: ${verdict.reason} ${verdict.hint ?? ''}`.trim(),
            stepsExecuted,
            modelUsed: currentModel,
            fallbackReason: lastFallbackReason,
          };
        }

        if (shouldDeferRemainingCallsInTurn(executedToolName, executedToolArgs, execRes.ok)) {
          deferRemainingInTurn = true;
        }
        let postImg = parseScreenshotDataUrl(execRes.snapshot?.screenshotDataUrl);
        let screenshotFallback = false;
        let screenUnchanged = false;

        if (isNativeCuCall) {
          // Google's native Computer Use protocol strictly requires an `image/png`
          // screenshot in every Computer Use function_result.
          if ((!postImg || postImg.mimeType !== 'image/png') && !input.settings.noVision) {
            try {
              const pngObs = await input.onExecuteTool('observe_screen', {
                include_screenshot: true,
                include_ui_tree: false,
                image_format: 'png',
              });
              if (pngObs.snapshot) {
                latestSnapshot = pngObs.snapshot;
              }
              const freshPng = parseScreenshotDataUrl(pngObs.snapshot?.screenshotDataUrl);
              if (freshPng && freshPng.mimeType === 'image/png') {
                postImg = freshPng;
              }
            } catch {
              // Fall back to 1x1 PNG stub below if capture is blocked or unavailable
            }
          }
          if (!postImg || postImg.mimeType !== 'image/png') {
            postImg = { mimeType: 'image/png', base64: PRUNED_COMPUTER_USE_PNG_BASE64 };
            screenshotFallback = true;
          }
        }

        if (postImg && !screenshotFallback && input.visionTracker) {
          const decision = input.visionTracker.evaluateStepFrame({
            base64: postImg.base64,
            previousHash: lastUploadedFrameHash,
            enabled: smartVisionDelta,
          });
          if (decision.frameHash) {
            lastUploadedFrameHash = decision.frameHash;
          }
          if (!decision.shouldUpload) {
            screenUnchanged = true;
            if (isNativeCuCall) {
              postImg = { mimeType: 'image/png', base64: PRUNED_COMPUTER_USE_PNG_BASE64 };
            } else {
              postImg = null;
            }
          }
          input.onVisionStatsUpdated?.();
        }

        const resultJson = JSON.stringify({
          ...buildCompactToolPayload(
            execRes,
            verdict.action === 'warn' ? `${verdict.reason} ${verdict.hint ?? ''}`.trim() : undefined,
          ),
          ...(safetyAck && execRes.ok ? { safety_acknowledgement: true } : {}),
          ...(screenshotFallback ? { screenshotUnavailable: true } : {}),
          ...(screenUnchanged ? { screenUnchanged: true } : {}),
        });

        if (postImg) {
          transcriptSteps.push({
            type: 'function_result',
            call_id: call.id,
            name: call.name,
            result: [
              { type: 'text', text: resultJson },
              { type: 'image', mime_type: postImg.mimeType, data: postImg.base64 },
            ],
          });
        } else {
          transcriptSteps.push({
            type: 'function_result',
            call_id: call.id,
            name: call.name,
            result: resultJson,
          });
        }
      }
    }

    return {
      text: unlimited
        ? `Paused after ${maxSteps} autonomous steps (safety ceiling reached). Let me know if you want me to continue.`
        : `Reached the maximum of ${maxSteps} autonomous steps for this request. Let me know if you want me to continue.`,
      stepsExecuted,
      modelUsed: currentModel,
      fallbackReason: lastFallbackReason,
    };
  }

  /**
   * Dedicated Gemini Computer Use loop for `computer-use-preview` /
   * `gemini-*-computer-use*` models using Google's required `computerUse` tool
   * declaration, normalized 0-999 coordinate denormalization, and screenshot feedback.
   */
  private async runGoogleComputerUseLoop(
    ai: GoogleGenAI,
    model: string,
    input: WorkerPromptInput,
  ): Promise<{ text: string; stepsExecuted: number }> {
    const { limit: maxSteps } = resolveEffectiveMaxSteps(
      input.maxSteps,
      input.settings.maxSteps,
    );
    const loopGuard = new StepLoopGuard();
    let latestSnapshot: DesktopSnapshot | null | undefined = input.snapshot;
    const tools = buildGoogleComputerUseTools();

    const contents: Array<Record<string, unknown>> = [];
    for (const turn of (input.history ?? []).slice(-6)) {
      contents.push({
        role: turn.role === 'user' ? 'user' : 'model',
        parts: [{ text: turn.text }],
      });
    }

    const firstParts: Array<Record<string, unknown>> = [
      { text: composeUserPromptWithContext(input.prompt, input.screenContextText) },
    ];
    for (const img of collectInitialImages(input)) {
      firstParts.push({
        inlineData: {
          mimeType: img.mimeType,
          data: img.base64,
        },
      });
    }
    contents.push({ role: 'user', parts: firstParts });

    let stepsExecuted = 0;

    const effectiveSystemInstruction = composeSystemInstruction(
      input.systemInstruction,
      input.sessionMemory,
    );

    for (let step = 0; step < maxSteps; step += 1) {
      if (input.signal?.aborted) throw new Error('Task aborted.');

      pruneGoogleComputerUseImages(contents, 2);

      const response = await runWithAbortAndTimeout(
        input.signal,
        CLOUD_STEP_TIMEOUT_MS,
        (sig) =>
          ai.models.generateContent({
            model,
            contents: contents as any,
            config: {
              systemInstruction: effectiveSystemInstruction,
              tools: tools as any,
              abortSignal: sig,
            },
          }),
      );

      const candidate = response.candidates?.[0];
      const parts = (candidate?.content?.parts ?? []) as Array<Record<string, unknown>>;
      const functionCalls = parts
        .map((p) => p.functionCall as { name?: string; args?: Record<string, unknown> } | undefined)
        .filter((fc): fc is { name: string; args?: Record<string, unknown> } =>
          Boolean(fc && typeof fc.name === 'string'),
        );

      const textOut = parts
        .filter((p) => typeof p.text === 'string' && !p.thought)
        .map((p) => String(p.text))
        .join('\n')
        .trim();

      if (functionCalls.length === 0 || !input.onExecuteTool) {
        return { text: textOut || 'Done.', stepsExecuted };
      }

      contents.push({ role: 'model', parts });

      const responseParts: Array<Record<string, unknown>> = [];

      for (const fc of functionCalls) {
        if (input.signal?.aborted) throw new Error('Task aborted.');
        stepsExecuted += 1;
        const callArgs = fc.args && typeof fc.args === 'object' ? fc.args : {};
        const resolution = latestSnapshot?.resolution ?? { width: 1920, height: 1080 };
        const sd = (callArgs as { safety_decision?: { decision?: string; explanation?: string } })
          .safety_decision;
        const decision = String(sd?.decision ?? '').toLowerCase();
        let safetyAck = false;

        const mapped = mapComputerUseCallToOmniDeskAction(
          fc.name,
          callArgs,
          resolution,
          latestSnapshot?.virtualBounds,
        );

        let execRes: AgentToolExecutionResult;
        try {
          if (decision === 'block' || decision === 'blocked') {
            throw new Error(
              `Blocked by Gemini Computer Use safety system: ${sd?.explanation ?? 'action not allowed'}`,
            );
          }
          if (decision === 'require_confirmation') {
            if (input.settings.safetyPolicy !== 'full') {
              const ask = await input.onExecuteTool('pause_for_user', {
                message: `Gemini Computer Use asks you to confirm: ${sd?.explanation ?? fc.name}`,
              });
              if (!ask.ok) throw new Error('User did not confirm the flagged Computer Use action.');
            }
            safetyAck = true;
          }

          if (mapped) {
            execRes = await input.onExecuteTool(mapped.toolName, mapped.args);
            if (execRes.ok && mapped.followUpActions?.length) {
              for (const nextAct of mapped.followUpActions) {
                execRes = await input.onExecuteTool(nextAct.toolName, nextAct.args);
                if (!execRes.ok) break;
              }
            }
          } else {
            execRes = await input.onExecuteTool(fc.name, callArgs);
          }
        } catch (err) {
          execRes = {
            ok: false,
            summary: err instanceof Error ? err.message : String(err),
            data: { error: err instanceof Error ? err.message : String(err) },
          };
        }

        if (execRes.snapshot) {
          latestSnapshot = execRes.snapshot;
        }

        const currentUrl =
          typeof execRes.data?.url === 'string'
            ? execRes.data.url
            : latestSnapshot?.activeWindow
              ? `desktop://${encodeURIComponent(latestSnapshot.activeWindow)}`
              : 'desktop://windows';

        const verdict = loopGuard.record({
          toolName: mapped ? mapped.toolName : fc.name,
          args: mapped ? mapped.args : callArgs,
          ok: execRes.ok,
          error: typeof execRes.data?.error === 'string' ? execRes.data.error : undefined,
          exitCode: typeof execRes.data?.exitCode === 'number' ? execRes.data.exitCode : undefined,
        });
        if (verdict.action === 'break') {
          return {
            text: `Stopped automatically to prevent an infinite loop: ${verdict.reason} ${verdict.hint ?? ''}`.trim(),
            stepsExecuted,
          };
        }

        let postImg = parseScreenshotDataUrl(execRes.snapshot?.screenshotDataUrl);
        let screenshotFallback = false;
        if ((!postImg || postImg.mimeType !== 'image/png') && !input.settings.noVision) {
          try {
            const pngObs = await input.onExecuteTool('observe_screen', {
              include_screenshot: true,
              include_ui_tree: false,
              image_format: 'png',
            });
            if (pngObs.snapshot) {
              latestSnapshot = pngObs.snapshot;
            }
            const freshPng = parseScreenshotDataUrl(pngObs.snapshot?.screenshotDataUrl);
            if (freshPng && freshPng.mimeType === 'image/png') {
              postImg = freshPng;
            }
          } catch {
            // Fall back to minimal PNG stub below
          }
        }
        if (!postImg || postImg.mimeType !== 'image/png') {
          postImg = { mimeType: 'image/png', base64: PRUNED_COMPUTER_USE_PNG_BASE64 };
          screenshotFallback = true;
        }

        const fnRespPayload: Record<string, unknown> = {
          url: currentUrl,
          activeWindow: latestSnapshot?.activeWindow ?? '',
          ...buildCompactToolPayload(
            execRes,
            verdict.action === 'warn' ? `${verdict.reason} ${verdict.hint ?? ''}`.trim() : undefined,
          ),
          ...(safetyAck && execRes.ok ? { safety_acknowledgement: true } : {}),
          ...(screenshotFallback ? { screenshotUnavailable: true } : {}),
        };

        responseParts.push({
          functionResponse: {
            name: fc.name,
            response: fnRespPayload,
            parts: [
              {
                inlineData: {
                  mimeType: 'image/png',
                  data: postImg.base64,
                },
              },
            ],
          },
        });
      }

      contents.push({ role: 'user', parts: responseParts });
    }

    return {
      text: `Reached the maximum of ${maxSteps} computer-use steps. Let me know if you want me to continue.`,
      stepsExecuted,
    };
  }

  private async callAnthropic(
    input: WorkerPromptInput,
    model: string,
  ): Promise<WorkerResponse> {
    const candidates = input.providerStore
      ? input.providerStore.resolveExecutionKeys('anthropic')
      : [];

    if (candidates.length === 0) {
      throw new Error(
        'No Anthropic Claude API key configured. Add your key in Settings -> Providers & Models.',
      );
    }

    const { limit: maxSteps } = resolveEffectiveMaxSteps(
      input.maxSteps,
      input.settings.maxSteps,
    );
    const tools = input.onExecuteTool ? buildAnthropicTools() : undefined;

    let lastErr: unknown = null;
    for (let i = 0; i < candidates.length; i += 1) {
      const candidate = candidates[i];
      try {
        const messages: Array<Record<string, unknown>> = [];
        for (const turn of (input.history ?? []).slice(-10)) {
          messages.push({ role: turn.role, content: turn.text });
        }

        const userBlocks: Array<Record<string, unknown>> = [];
        const initialAnthropicImages = collectInitialImages(input);
        for (const img of initialAnthropicImages) {
          userBlocks.push({
            type: 'image',
            source: {
              type: 'base64',
              media_type: img.mimeType,
              data: img.base64,
            },
          });
        }
        userBlocks.push({
          type: 'text',
          text: composeUserPromptWithContext(input.prompt, input.screenContextText),
        });
        messages.push({ role: 'user', content: userBlocks });

        let stepsExecuted = 0;
        const loopGuard = new StepLoopGuard();

        const effectiveSystemInstruction = composeSystemInstruction(
          input.systemInstruction,
          input.sessionMemory,
        );

        let lastAnthropicFrameHash: string | null =
          initialAnthropicImages.length > 0
            ? computeFrameHash(initialAnthropicImages[initialAnthropicImages.length - 1].base64)
            : null;
        const smartVisionDeltaAnthropic = input.settings.smartVisionDelta !== false;

        for (let step = 0; step < maxSteps; step += 1) {
          if (input.signal?.aborted) throw new Error('Task aborted.');

          pruneAnthropicImages(messages, 2);

          const res = await runWithAbortAndTimeout(input.signal, CLOUD_STEP_TIMEOUT_MS, (sig) =>
            fetch('https://api.anthropic.com/v1/messages', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-api-key': candidate.key,
                'anthropic-version': '2023-06-01',
              },
              body: JSON.stringify({
                model: model || 'claude-sonnet-4-6',
                max_tokens: 2048,
                system: effectiveSystemInstruction,
                ...(tools ? { tools } : {}),
                messages,
              }),
              signal: sig,
            }),
          );

          if (!res.ok) {
            const body = await res.text().catch(() => '');
            const err = new Error(`Anthropic returned ${res.status}: ${body.slice(0, 220)}`);
            if (res.status === 429 && i < candidates.length - 1) throw err;
            throw err;
          }

          const data = (await res.json()) as {
            content?: Array<{
              type?: string;
              text?: string;
              id?: string;
              name?: string;
              input?: Record<string, unknown>;
            }>;
          };

          const contentBlocks = data.content ?? [];
          const toolUses = contentBlocks.filter(
            (b) => b.type === 'tool_use' && typeof b.id === 'string' && typeof b.name === 'string',
          );

          if (toolUses.length === 0 || !input.onExecuteTool) {
            const text =
              contentBlocks
                .filter((c) => c.type === 'text' && typeof c.text === 'string')
                .map((c) => c.text)
                .join('\n')
                .trim() || 'Done.';
            return {
              text,
              providerUsed: 'anthropic',
              modelUsed: model,
              tierUsed: candidate.slot,
              fallbackUsed: i > 0,
              stepsExecuted,
            };
          }

          messages.push({ role: 'assistant', content: contentBlocks });

          const toolResultBlocks: Array<Record<string, unknown>> = [];
          let deferAnthropicTurn = false;
          for (const use of toolUses) {
            if (input.signal?.aborted) throw new Error('Task aborted.');
            const useArgs = use.input ?? {};
            if (deferAnthropicTurn) {
              toolResultBlocks.push({
                type: 'tool_result',
                tool_use_id: use.id,
                content: [
                  {
                    type: 'text',
                    text: JSON.stringify({
                      ok: true,
                      deferred: true,
                      summary:
                        'Step-by-step mode: executed the previous action first. Inspect the updated screen/result and issue the next single step.',
                    }),
                  },
                ],
                is_error: false,
              });
              continue;
            }

            const preVerdict = loopGuard.checkBeforeExecute(use.name!, useArgs);
            if (preVerdict.action === 'break') {
              return {
                text: `Stopped automatically to prevent duplicate file generation: ${preVerdict.reason} ${preVerdict.hint ?? ''}`.trim(),
                providerUsed: 'anthropic',
                modelUsed: model,
                tierUsed: candidate.slot,
                fallbackUsed: i > 0,
                stepsExecuted,
              };
            }

            stepsExecuted += 1;
            let execRes: AgentToolExecutionResult;
            try {
              execRes = await input.onExecuteTool(use.name!, useArgs);
            } catch (err) {
              execRes = {
                ok: false,
                summary: err instanceof Error ? err.message : String(err),
                data: { error: err instanceof Error ? err.message : String(err) },
              };
            }

            const verdict = loopGuard.record({
              toolName: use.name!,
              args: useArgs,
              ok: execRes.ok,
              error: typeof execRes.data?.error === 'string' ? execRes.data.error : undefined,
              exitCode:
                typeof execRes.data?.exitCode === 'number' ? execRes.data.exitCode : undefined,
            });
            if (verdict.action === 'break') {
              return {
                text: `Stopped automatically to prevent an infinite loop: ${verdict.reason} ${verdict.hint ?? ''}`.trim(),
                providerUsed: 'anthropic',
                modelUsed: model,
                tierUsed: candidate.slot,
                fallbackUsed: i > 0,
                stepsExecuted,
              };
            }
            if (shouldDeferRemainingCallsInTurn(use.name!, useArgs, execRes.ok)) {
              deferAnthropicTurn = true;
            }

            let postImg = parseScreenshotDataUrl(execRes.snapshot?.screenshotDataUrl);
            let screenUnchanged = false;
            if (postImg && input.visionTracker) {
              const decision = input.visionTracker.evaluateStepFrame({
                base64: postImg.base64,
                previousHash: lastAnthropicFrameHash,
                enabled: smartVisionDeltaAnthropic,
              });
              if (decision.frameHash) lastAnthropicFrameHash = decision.frameHash;
              if (!decision.shouldUpload) {
                screenUnchanged = true;
                postImg = null;
              }
              input.onVisionStatsUpdated?.();
            }
            const resultContent: Array<Record<string, unknown>> = [
              {
                type: 'text',
                text: JSON.stringify({
                  ...buildCompactToolPayload(
                    execRes,
                    verdict.action === 'warn'
                      ? `${verdict.reason} ${verdict.hint ?? ''}`.trim()
                      : undefined,
                  ),
                  ...(screenUnchanged ? { screenUnchanged: true } : {}),
                }),
              },
            ];
            if (postImg) {
              resultContent.push({
                type: 'image',
                source: {
                  type: 'base64',
                  media_type: postImg.mimeType,
                  data: postImg.base64,
                },
              });
            }
            toolResultBlocks.push({
              type: 'tool_result',
              tool_use_id: use.id,
              content: resultContent,
              is_error: !execRes.ok,
            });
          }

          messages.push({ role: 'user', content: toolResultBlocks });
        }

        return {
          text: `Reached the maximum of ${maxSteps} autonomous steps. Let me know if you want me to continue.`,
          providerUsed: 'anthropic',
          modelUsed: model,
          tierUsed: candidate.slot,
          fallbackUsed: i > 0,
          stepsExecuted,
        };
      } catch (err) {
        lastErr = err;
        if (i < candidates.length - 1 && isRateLimitError(err)) continue;
        throw err;
      }
    }

    throw lastErr instanceof Error ? lastErr : new Error('Anthropic request failed.');
  }

  private async callOpenAiStyleProvider(
    input: WorkerPromptInput,
    provider: Extract<ProviderId, 'openrouter' | 'nvidia' | 'openai'>,
    rawBaseUrl: string,
    model: string,
  ): Promise<WorkerResponse> {
    const candidates = input.providerStore
      ? input.providerStore.resolveExecutionKeys(provider)
      : process.env.OPENAI_API_KEY
        ? [{ slot: 'primary' as const, key: process.env.OPENAI_API_KEY }]
        : [];

    if (candidates.length === 0) {
      throw new Error(
        `No API key configured for ${PROVIDER_CATALOG[provider].name}. Add your key under Settings -> Providers & Models.`,
      );
    }

    const baseUrl =
      provider === 'openrouter'
        ? 'https://openrouter.ai/api/v1'
        : provider === 'nvidia'
          ? 'https://integrate.api.nvidia.com/v1'
          : validateExternalOpenAiUrl(rawBaseUrl || PROVIDER_CATALOG.openai.defaultBaseUrl);

    if (provider === 'openai') {
      await assertExternalUrlDnsSafe(baseUrl);
    }

    const { limit: maxSteps } = resolveEffectiveMaxSteps(
      input.maxSteps,
      input.settings.maxSteps,
    );
    const openAiTools = input.onExecuteTool ? buildOpenAiTools() : undefined;

    let lastErr: unknown = null;
    for (let i = 0; i < candidates.length; i += 1) {
      const candidate = candidates[i];
      try {
        const effectiveSystemInstruction = composeSystemInstruction(
          input.systemInstruction,
          input.sessionMemory,
        );

        const initialImages = collectInitialImages(input);
        const buildInitialMessages = (includeImage: boolean): Array<Record<string, unknown>> => {
          const msgs: Array<Record<string, unknown>> = [
            { role: 'system', content: effectiveSystemInstruction },
          ];
          for (const turn of (input.history ?? []).slice(-10)) {
            msgs.push({ role: turn.role, content: turn.text });
          }
          const promptWithCtx = composeUserPromptWithContext(input.prompt, input.screenContextText);
          if (includeImage && initialImages.length > 0) {
            msgs.push({
              role: 'user',
              content: [
                { type: 'text', text: promptWithCtx },
                ...initialImages.map((img) => ({
                  type: 'image_url',
                  image_url: { url: `data:${img.mimeType};base64,${img.base64}` },
                })),
              ],
            });
          } else {
            msgs.push({ role: 'user', content: promptWithCtx });
          }
          return msgs;
        };

        let useTools = Boolean(openAiTools);
        let useImage = initialImages.length > 0;
        let messages = buildInitialMessages(useImage);
        let stepsExecuted = 0;
        const loopGuard = new StepLoopGuard();
        let lastOpenAiFrameHash: string | null =
          initialImages.length > 0
            ? computeFrameHash(initialImages[initialImages.length - 1].base64)
            : null;
        const smartVisionDeltaOpenAi = input.settings.smartVisionDelta !== false;

        for (let step = 0; step < maxSteps; step += 1) {
          if (input.signal?.aborted) throw new Error('Task aborted.');

          pruneOpenAiImages(messages, 2);

          const res = await runWithAbortAndTimeout(input.signal, CLOUD_STEP_TIMEOUT_MS, (sig) =>
            fetch(`${baseUrl}/chat/completions`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${candidate.key}`,
              },
              body: JSON.stringify({
                model: model || 'gpt-4.1-mini',
                messages,
                ...(useTools && openAiTools ? { tools: openAiTools, tool_choice: 'auto' } : {}),
              }),
              signal: sig,
            }),
          );

          if (!res.ok) {
            const body = await res.text().catch(() => '');
            // Gracefully downgrade on turn 0 if a custom/free model rejects tool_calls or vision images
            if (step === 0 && res.status === 400 && (useTools || useImage)) {
              if (useTools && /tool|function/i.test(body)) {
                useTools = false;
                continue;
              }
              if (useImage && /image|vision|multimodal|content/i.test(body)) {
                useImage = false;
                messages = buildInitialMessages(false);
                continue;
              }
            }
            throw new Error(
              `${PROVIDER_CATALOG[provider].name} returned ${res.status}: ${body.slice(0, 220)}`,
            );
          }

          const data = (await res.json()) as {
            choices?: Array<{
              message?: {
                role?: string;
                content?: string | null;
                tool_calls?: Array<{
                  id: string;
                  type?: string;
                  function?: { name?: string; arguments?: string };
                }>;
              };
            }>;
          };

          const msg = data.choices?.[0]?.message;
          const toolCalls = msg?.tool_calls ?? [];

          if (toolCalls.length === 0 || !input.onExecuteTool) {
            return {
              text: msg?.content?.trim() || 'Done.',
              providerUsed: provider,
              modelUsed: model,
              tierUsed: candidate.slot,
              fallbackUsed: i > 0,
              stepsExecuted,
            };
          }

          messages.push({
            role: 'assistant',
            content: msg?.content ?? null,
            tool_calls: toolCalls,
          });

          let latestStepImg: { mimeType: string; base64: string } | null = null;
          let deferOpenAiTurn = false;
          for (const tc of toolCalls) {
            if (input.signal?.aborted) throw new Error('Task aborted.');
            const fnName = tc.function?.name || '';
            let parsedArgs: Record<string, unknown> = {};
            try {
              parsedArgs = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
            } catch {
              parsedArgs = {};
            }

            if (deferOpenAiTurn) {
              messages.push({
                role: 'tool',
                tool_call_id: tc.id,
                content: JSON.stringify({
                  ok: true,
                  deferred: true,
                  summary:
                    'Step-by-step mode: executed the previous action first. Inspect the updated screen/result and issue the next single step.',
                }),
              });
              continue;
            }

            const preVerdict = loopGuard.checkBeforeExecute(fnName, parsedArgs);
            if (preVerdict.action === 'break') {
              return {
                text: `Stopped automatically to prevent duplicate file generation: ${preVerdict.reason} ${preVerdict.hint ?? ''}`.trim(),
                providerUsed: provider,
                modelUsed: model,
                tierUsed: candidate.slot,
                fallbackUsed: i > 0,
                stepsExecuted,
              };
            }

            stepsExecuted += 1;
            let execRes: AgentToolExecutionResult;
            try {
              execRes = await input.onExecuteTool(fnName, parsedArgs);
            } catch (err) {
              execRes = {
                ok: false,
                summary: err instanceof Error ? err.message : String(err),
                data: { error: err instanceof Error ? err.message : String(err) },
              };
            }

            const verdict = loopGuard.record({
              toolName: fnName,
              args: parsedArgs,
              ok: execRes.ok,
              error: typeof execRes.data?.error === 'string' ? execRes.data.error : undefined,
              exitCode:
                typeof execRes.data?.exitCode === 'number' ? execRes.data.exitCode : undefined,
            });
            if (verdict.action === 'break') {
              return {
                text: `Stopped automatically to prevent an infinite loop: ${verdict.reason} ${verdict.hint ?? ''}`.trim(),
                providerUsed: provider,
                modelUsed: model,
                tierUsed: candidate.slot,
                fallbackUsed: i > 0,
                stepsExecuted,
              };
            }
            if (shouldDeferRemainingCallsInTurn(fnName, parsedArgs, execRes.ok)) {
              deferOpenAiTurn = true;
            }

            const postImg = parseScreenshotDataUrl(execRes.snapshot?.screenshotDataUrl);
            if (postImg) {
              latestStepImg = postImg;
            }

            messages.push({
              role: 'tool',
              tool_call_id: tc.id,
              content: JSON.stringify(
                buildCompactToolPayload(
                  execRes,
                  verdict.action === 'warn'
                    ? `${verdict.reason} ${verdict.hint ?? ''}`.trim()
                    : undefined,
                ),
              ),
            });
          }

          // Feed fresh post-action screenshot back to OpenAI-compatible vision models
          if (useImage && latestStepImg) {
            let shouldAttach = true;
            if (input.visionTracker) {
              const decision = input.visionTracker.evaluateStepFrame({
                base64: latestStepImg.base64,
                previousHash: lastOpenAiFrameHash,
                enabled: smartVisionDeltaOpenAi,
              });
              if (decision.frameHash) lastOpenAiFrameHash = decision.frameHash;
              shouldAttach = decision.shouldUpload;
              input.onVisionStatsUpdated?.();
            }
            if (shouldAttach) {
              messages.push({
                role: 'user',
                content: [
                  {
                    type: 'text',
                    text: 'Updated live screenshot after the previous tool actions. Inspect and continue until the goal is complete.',
                  },
                  {
                    type: 'image_url',
                    image_url: { url: `data:${latestStepImg.mimeType};base64,${latestStepImg.base64}` },
                  },
                ],
              });
            }
          }
        }

        return {
          text: `Reached the maximum of ${maxSteps} autonomous steps. Let me know if you want me to continue.`,
          providerUsed: provider,
          modelUsed: model,
          tierUsed: candidate.slot,
          fallbackUsed: i > 0,
          stepsExecuted,
        };
      } catch (err) {
        lastErr = err;
        if (i < candidates.length - 1 && isRateLimitError(err)) continue;
        throw err;
      }
    }

    throw lastErr instanceof Error ? lastErr : new Error('Provider request failed.');
  }

  private async callOllama(
    input: WorkerPromptInput,
    rawBaseUrl: string,
    model: string,
  ): Promise<WorkerResponse> {
    const baseUrl = validateOllamaUrl(rawBaseUrl || 'http://127.0.0.1:11434');
    const selectedModel = model || 'qwen3-vl:8b';
    const { limit: maxSteps } = resolveEffectiveMaxSteps(
      input.maxSteps,
      input.settings.maxSteps,
    );
    const ollamaTools = input.onExecuteTool ? buildOpenAiTools() : undefined;

    const effectiveSystemInstruction = composeSystemInstruction(
      input.systemInstruction,
      input.sessionMemory,
    );

    const messages: Array<Record<string, unknown>> = [
      { role: 'system', content: effectiveSystemInstruction },
    ];
    for (const turn of (input.history ?? []).slice(-8)) {
      messages.push({ role: turn.role, content: turn.text });
    }
    const initialImages = collectInitialImages(input);
    messages.push({
      role: 'user',
      content: composeUserPromptWithContext(input.prompt, input.screenContextText),
      ...(initialImages.length > 0 ? { images: initialImages.map((img) => img.base64) } : {}),
    });

    let useTools = Boolean(ollamaTools);
    let stepsExecuted = 0;
    const loopGuard = new StepLoopGuard();

    for (let step = 0; step < maxSteps; step += 1) {
      if (input.signal?.aborted) throw new Error('Task aborted.');

      pruneOllamaImages(messages, 2);

      const res = await runWithAbortAndTimeout(input.signal, LOCAL_STEP_TIMEOUT_MS, (sig) =>
        fetch(`${baseUrl}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: selectedModel,
            stream: false,
            messages,
            ...(useTools && ollamaTools ? { tools: ollamaTools } : {}),
          }),
          signal: sig,
        }),
      );

      if (!res.ok) {
        const body = await res.text().catch(() => '');
        if (step === 0 && res.status === 400 && useTools && /tool/i.test(body)) {
          useTools = false;
          continue;
        }
        throw new Error(`Ollama returned ${res.status}: ${body.slice(0, 240)}`);
      }

      const data = (await res.json()) as {
        message?: {
          content?: string;
          tool_calls?: Array<{ function?: { name?: string; arguments?: Record<string, unknown> } }>;
        };
      };

      const toolCalls = data.message?.tool_calls ?? [];
      if (toolCalls.length === 0 || !input.onExecuteTool) {
        return {
          text: data.message?.content?.trim() || 'Done.',
          providerUsed: 'ollama',
          modelUsed: selectedModel,
          tierUsed: 'local',
          stepsExecuted,
        };
      }

      messages.push({
        role: 'assistant',
        content: data.message?.content ?? '',
        tool_calls: toolCalls,
      });

      for (const tc of toolCalls) {
        if (input.signal?.aborted) throw new Error('Task aborted.');
        stepsExecuted += 1;
        const fnName = tc.function?.name || '';
        const fnArgs = tc.function?.arguments ?? {};
        let execRes: AgentToolExecutionResult;
        try {
          execRes = await input.onExecuteTool(fnName, fnArgs);
        } catch (err) {
          execRes = {
            ok: false,
            summary: err instanceof Error ? err.message : String(err),
            data: { error: err instanceof Error ? err.message : String(err) },
          };
        }
        const verdict = loopGuard.record({
          toolName: fnName,
          args: fnArgs,
          ok: execRes.ok,
          error: typeof execRes.data?.error === 'string' ? execRes.data.error : undefined,
          exitCode: typeof execRes.data?.exitCode === 'number' ? execRes.data.exitCode : undefined,
        });
        if (verdict.action === 'break') {
          return {
            text: `Stopped automatically to prevent an infinite loop: ${verdict.reason} ${verdict.hint ?? ''}`.trim(),
            providerUsed: 'ollama',
            modelUsed: selectedModel,
            tierUsed: 'local',
            stepsExecuted,
          };
        }
        const postImg = parseScreenshotDataUrl(execRes.snapshot?.screenshotDataUrl);
        messages.push({
          role: 'tool',
          content: JSON.stringify(
            buildCompactToolPayload(
              execRes,
              verdict.action === 'warn'
                ? `${verdict.reason} ${verdict.hint ?? ''}`.trim()
                : undefined,
            ),
          ),
          ...(postImg ? { images: [postImg.base64] } : {}),
        });
      }
    }

    return {
      text: `Reached the maximum of ${maxSteps} autonomous steps. Let me know if you want me to continue.`,
      providerUsed: 'ollama',
      modelUsed: selectedModel,
      tierUsed: 'local',
      stepsExecuted,
    };
  }
}

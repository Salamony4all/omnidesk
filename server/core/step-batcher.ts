import { setTimeout as delay } from 'node:timers/promises';
import type { ExpectationSpec, VerificationOutcome } from '../../shared/types.ts';

export const MAX_BATCH_STEPS = 64;
export const DEFAULT_BATCH_DELAY_MS = 40;
export const MAX_BATCH_DELAY_MS = 2000;

export type BatchableToolName =
  | 'desktop_action'
  | 'smart_click'
  | 'browser_cdp_control'
  | 'clipboard_control'
  | 'compile_ui'
  | 'find_element'
  | 'observe_screen'
  | 'get_desktop_state'
  | 'file_system'
  | 'run_command'
  | 'switch_control_target'
  | 'android_phone_action'
  | 'android_phone_screen'
  | 'run_custom_automation'
  | 'wait';

export const ALLOWED_BATCH_TOOLS = new Set<string>([
  'desktop_action',
  'smart_click',
  'browser_cdp_control',
  'clipboard_control',
  'compile_ui',
  'find_element',
  'observe_screen',
  'get_desktop_state',
  'file_system',
  'run_command',
  'switch_control_target',
  'android_phone_action',
  'android_phone_screen',
  'run_custom_automation',
  'wait',
]);

/**
 * Returns true when a batch targets only Android phone tools (plus optional waits / target switch to phone).
 */
export function isPhoneOnlyBatchSteps(
  steps: ReadonlyArray<{ tool: string; args?: Record<string, unknown> }>,
): boolean {
  if (!Array.isArray(steps) || steps.length === 0) return false;
  const isSwitchToPhone = (s: { tool: string; args?: Record<string, unknown> }) =>
    s.tool === 'switch_control_target' &&
    String(s.args?.target ?? '').trim().toLowerCase() === 'phone';
  const hasPhoneStep = steps.some(
    (s) =>
      s.tool === 'android_phone_action' ||
      s.tool === 'android_phone_screen' ||
      isSwitchToPhone(s),
  );
  return (
    hasPhoneStep &&
    steps.every(
      (s) =>
        s.tool === 'android_phone_action' ||
        s.tool === 'android_phone_screen' ||
        s.tool === 'wait' ||
        s.tool === 'run_custom_automation' ||
        isSwitchToPhone(s),
    )
  );
}

/**
 * Returns true when raw `run_steps` args describe a phone-only batch.
 */
export function isPhoneOnlyRunStepsArgs(args: Record<string, unknown>): boolean {
  if (!Array.isArray(args.steps) || args.steps.length === 0) return false;
  const simplified = args.steps
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => {
      const nestedArgs =
        item.args && typeof item.args === 'object' ? (item.args as Record<string, unknown>) : undefined;
      return {
        tool: String(item.tool || '').trim(),
        args: nestedArgs ?? (item.target !== undefined ? { target: item.target } : undefined),
      };
    });
  return simplified.length === args.steps.length && isPhoneOnlyBatchSteps(simplified);
}

export interface BatchStepItem {
  tool: BatchableToolName;
  args?: Record<string, unknown>;
  expect?: ExpectationSpec;
  label?: string;
}

export interface RunStepsArgs {
  steps: BatchStepItem[];
  stop_on_error?: boolean;
  stop_on_deviation?: boolean;
  delay_between_ms?: number;
  final_expect?: ExpectationSpec;
}

export interface NormalizedRunStepsInput {
  steps: Array<{
    index: number;
    tool: BatchableToolName;
    args: Record<string, unknown>;
    expect?: ExpectationSpec;
    label?: string;
  }>;
  stopOnError: boolean;
  stopOnDeviation: boolean;
  delayBetweenMs: number;
  finalExpect?: ExpectationSpec;
}

export interface BatchStepExecutionRecord {
  index: number;
  tool: BatchableToolName;
  ok: boolean;
  status: 'completed' | 'deviation' | 'error' | 'aborted';
  durationMs: number;
  summary: string;
  verification?: VerificationOutcome;
  error?: string;
}

export interface BatchExecutionSummary {
  ok: boolean;
  totalSteps: number;
  executedSteps: number;
  completedAll: boolean;
  stoppedReason: 'completed' | 'error' | 'deviation' | 'aborted';
  totalDurationMs: number;
  results: BatchStepExecutionRecord[];
  finalVerification?: VerificationOutcome;
  recovery?: {
    lastVerifiedStep: number | null;
    firstUnattemptedStep: number | null;
    reviewSteps: number[];
    guidance: string;
  };
}

export interface BatchStepExecutorOutput {
  ok: boolean;
  summary: string;
  verification?: VerificationOutcome;
  rawResult?: unknown;
}

/**
 * Validates and normalizes a `run_steps` batch payload.
 * Rejects empty batches, oversized batches (> 64 steps), nested `run_steps`,
 * or unsupported tool names before any OS input occurs.
 */
export function normalizeRunStepsInput(raw: Record<string, unknown>): NormalizedRunStepsInput {
  const rawSteps = raw.steps;
  if (!Array.isArray(rawSteps) || rawSteps.length === 0) {
    throw new Error('run_steps requires a non-empty "steps" array (1 to 64 steps).');
  }
  if (rawSteps.length > MAX_BATCH_STEPS) {
    throw new Error(
      `run_steps supports at most ${MAX_BATCH_STEPS} steps per batch (received ${rawSteps.length}).`,
    );
  }

  const steps: NormalizedRunStepsInput['steps'] = rawSteps.map((entry, idx) => {
    if (!entry || typeof entry !== 'object') {
      throw new Error(`Batch step #${idx + 1} must be an object with a "tool" field.`);
    }
    const obj = entry as Record<string, unknown>;
    const toolName = String(obj.tool || '').trim();
    if (toolName === 'run_steps') {
      throw new Error(`Batch step #${idx + 1} cannot nest "run_steps" inside another batch.`);
    }
    if (!ALLOWED_BATCH_TOOLS.has(toolName)) {
      throw new Error(
        `Batch step #${idx + 1} uses unsupported tool "${toolName}". Allowed: ${Array.from(ALLOWED_BATCH_TOOLS).join(', ')}.`,
      );
    }

    const stepArgs: Record<string, unknown> =
      obj.args && typeof obj.args === 'object' ? { ...(obj.args as Record<string, unknown>) } : {};

    // Shorthand support: `{ tool: "wait", wait_ms: 500 }` or `{ tool: "desktop_action", action: "click", x: 100, y: 200 }`
    for (const [k, v] of Object.entries(obj)) {
      if (k === 'tool' || k === 'args' || k === 'expect' || k === 'label') continue;
      if (!(k in stepArgs)) {
        stepArgs[k] = v;
      }
    }

    const expect =
      obj.expect && typeof obj.expect === 'object'
        ? (obj.expect as ExpectationSpec)
        : stepArgs.expect && typeof stepArgs.expect === 'object'
          ? (stepArgs.expect as ExpectationSpec)
          : undefined;

    if (expect) {
      stepArgs.expect = expect;
    }

    return {
      index: idx,
      tool: toolName as BatchableToolName,
      args: stepArgs,
      expect,
      label: typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim() : undefined,
    };
  });

  const rawDelay = Number(raw.delay_between_ms);
  const delayBetweenMs = Number.isFinite(rawDelay)
    ? Math.min(Math.max(Math.round(rawDelay), 0), MAX_BATCH_DELAY_MS)
    : DEFAULT_BATCH_DELAY_MS;

  const finalExpect =
    raw.final_expect && typeof raw.final_expect === 'object'
      ? (raw.final_expect as ExpectationSpec)
      : raw.expect && typeof raw.expect === 'object'
        ? (raw.expect as ExpectationSpec)
        : undefined;

  return {
    steps,
    stopOnError: raw.stop_on_error !== false,
    stopOnDeviation: raw.stop_on_deviation !== false,
    delayBetweenMs,
    finalExpect,
  };
}

/**
 * Executes a validated batch of local actions sequentially at native speed,
 * checking `AbortSignal` between every step and short-circuiting immediately
 * on the first error or reactive `DEVIATION`.
 */
export async function executeStepBatch(params: {
  input: NormalizedRunStepsInput;
  signal?: AbortSignal;
  executeStep: (step: NormalizedRunStepsInput['steps'][number]) => Promise<BatchStepExecutorOutput>;
  verifyFinalExpect?: (expect: ExpectationSpec) => Promise<VerificationOutcome>;
  sleep?: (ms: number) => Promise<void>;
}): Promise<BatchExecutionSummary> {
  const { input, signal, executeStep, verifyFinalExpect } = params;
  const sleep = params.sleep ?? ((ms: number) => delay(ms, undefined, { signal }));

  const batchStartMs = Date.now();
  const results: BatchStepExecutionRecord[] = [];
  let stoppedReason: BatchExecutionSummary['stoppedReason'] = 'completed';

  for (let i = 0; i < input.steps.length; i++) {
    if (signal?.aborted) {
      stoppedReason = 'aborted';
      break;
    }

    const step = input.steps[i];
    const stepStartMs = Date.now();

    try {
      const outcome = await executeStep(step);
      const durationMs = Date.now() - stepStartMs;
      const isDeviation = Boolean(outcome.verification && !outcome.verification.verified);
      const stepStatus: BatchStepExecutionRecord['status'] = !outcome.ok
        ? 'error'
        : isDeviation
          ? 'deviation'
          : 'completed';

      results.push({
        index: step.index,
        tool: step.tool,
        ok: outcome.ok && !isDeviation,
        status: stepStatus,
        durationMs,
        summary: outcome.summary,
        ...(outcome.verification ? { verification: outcome.verification } : {}),
      });

      if (!outcome.ok && input.stopOnError) {
        stoppedReason = 'error';
        break;
      }
      if (isDeviation && input.stopOnDeviation) {
        stoppedReason = 'deviation';
        break;
      }
    } catch (err) {
      const durationMs = Date.now() - stepStartMs;
      const msg = err instanceof Error ? err.message : String(err);
      const aborted = Boolean(signal?.aborted);
      results.push({
        index: step.index,
        tool: step.tool,
        ok: false,
        status: aborted ? 'aborted' : 'error',
        durationMs,
        summary: msg,
        error: msg,
      });

      if (aborted) {
        stoppedReason = 'aborted';
        break;
      }
      if (input.stopOnError) {
        stoppedReason = 'error';
        break;
      }
    }

    if (i < input.steps.length - 1 && input.delayBetweenMs > 0) {
      if (signal?.aborted) {
        stoppedReason = 'aborted';
        break;
      }
      try {
        await sleep(input.delayBetweenMs);
      } catch (error) {
        if (!signal?.aborted) throw error;
        stoppedReason = 'aborted';
        break;
      }
    }
  }

  if (signal?.aborted) stoppedReason = 'aborted';
  let finalVerification: VerificationOutcome | undefined;
  if (stoppedReason === 'completed' && input.finalExpect && verifyFinalExpect) {
    try {
      finalVerification = await verifyFinalExpect(input.finalExpect);
      if (!finalVerification.verified) stoppedReason = 'deviation';
    } catch (error) {
      // Losing the tab after a write must not discard the record of completed steps.
      if (!signal?.aborted) {
        stoppedReason = 'deviation';
        finalVerification = {
          verified: false,
          status: 'DEVIATION',
          checkedVia: 'none',
          expected: input.finalExpect,
          observed: {
            summary:
              'Final verification failed: ' +
              (error instanceof Error ? error.message : String(error)),
          },
          timestamp: new Date().toISOString(),
        };
      }
    }
    if (signal?.aborted) stoppedReason = 'aborted';
  }

  const completedAll =
    stoppedReason === 'completed' &&
    results.length === input.steps.length &&
    results.every((r) => r.ok);

  const lastVerified = results.filter((r) => r.ok && r.verification?.verified).at(-1);
  return {
    ok: completedAll,
    totalSteps: input.steps.length,
    executedSteps: results.length,
    completedAll,
    stoppedReason,
    totalDurationMs: Date.now() - batchStartMs,
    results,
    ...(finalVerification ? { finalVerification } : {}),
    ...(!completedAll
      ? {
          recovery: {
            lastVerifiedStep: lastVerified ? lastVerified.index + 1 : null,
            firstUnattemptedStep: results.length < input.steps.length ? results.length + 1 : null,
            reviewSteps: results.filter((r) => !r.ok).map((r) => r.index + 1),
            guidance:
              'Step numbers start at 1. Inspect current state before continuing. Resolve uncertain outcomes and submit only remaining work. Never replay a completed action.',
          },
        }
      : {}),
  };
}

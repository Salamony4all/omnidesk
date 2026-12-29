import { isDeepStrictEqual } from 'node:util';
import type { ExpectationSpec, VerificationOutcome } from '../../shared/types.ts';

export const MAX_PLAN_STEPS = 32;

export const PLAN_TOOL_NAMES = [
  'observe_screen',
  'get_desktop_state',
  'compile_ui',
  'find_element',
  'smart_click',
  'desktop_action',
  'browser_cdp_control',
  'clipboard_control',
  'file_system',
  'run_command',
  'switch_control_target',
  'android_phone_screen',
  'android_phone_action',
  'run_custom_automation',
  'wait',
] as const;

export type PlanToolName = (typeof PLAN_TOOL_NAMES)[number];

const EXPECTATION_KEYS = [
  'title_contains',
  'element_visible',
  'text_present',
  'url_contains',
] as const satisfies readonly (keyof ExpectationSpec)[];

export interface PlanStepInput {
  id: string;
  tool: PlanToolName;
  args: Record<string, unknown>;
  depends_on?: string[];
  label?: string;
  expect?: ExpectationSpec;
  facts?: string[];
}

export interface PlanRequirementInput {
  id: string;
  text: string;
  step_ids?: string[];
  expect?: ExpectationSpec;
  required: boolean;
}

export interface PlanInput {
  goal?: string;
  steps: PlanStepInput[];
  requirements?: PlanRequirementInput[];
  final_expect?: ExpectationSpec;
  stop_on_error?: boolean;
}

export interface NormalizedPlanStep extends PlanStepInput {
  index: number;
}

export interface NormalizedPlan {
  goal: string;
  steps: NormalizedPlanStep[];
  order: number[];
  requirements: PlanRequirementInput[];
  final_expect?: ExpectationSpec;
  stop_on_error: boolean;
}

export interface PlanStepRecord {
  id: string;
  tool: PlanToolName;
  label?: string;
  status: 'completed' | 'deviation' | 'error' | 'skipped';
  ok: boolean;
  summary: string;
  facts: string[];
  args?: Record<string, unknown>;
  verification?: VerificationOutcome;
  error?: string;
}

export type PlanRequirementStatus = 'satisfied' | 'unmet' | 'unknown';

export interface PlanRequirementResult {
  id: string;
  text: string;
  required: boolean;
  status: PlanRequirementStatus;
  evidenceStepIds: string[];
  reason?: string;
}

export interface PlanFinalExpectationResult {
  status: PlanRequirementStatus;
  reason?: string;
}

export interface PlanAssessment {
  complete: boolean;
  requirements: PlanRequirementResult[];
  final_expect: PlanFinalExpectationResult | null;
  blockingStepIds: string[];
  missingStepIds: string[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isExpectation(value: unknown): value is ExpectationSpec {
  if (!isPlainObject(value)) return false;
  const entries = EXPECTATION_KEYS.map((key) => [key, value[key]] as const);
  const known = entries.filter(([, item]) => item !== undefined && item !== null);
  if (known.length === 0) return false;
  return known.every(([key, item]) => {
    if (key === 'title_contains' || key === 'element_visible' || key === 'text_present' || key === 'url_contains') {
      return typeof item === 'string';
    }
    return false;
  });
}

function normalizeExpectation(value: unknown, context: string): ExpectationSpec | undefined {
  if (value === undefined) return undefined;
  if (!isExpectation(value)) {
    throw new Error(`${context}.expect must be an object with at least one of: ${EXPECTATION_KEYS.join(', ')}.`);
  }
  return { ...(value as ExpectationSpec) };
}

function normalizeStringArray(value: unknown, context: string, fallback: string[] = []): string[] {
  if (value === undefined) return fallback;
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new Error(`${context} must be an array of strings.`);
  }
  return [...new Set(value.map((item) => item.trim()))].filter((item) => item.length > 0);
}

function normalizeSteps(rawSteps: unknown): NormalizedPlanStep[] {
  if (!Array.isArray(rawSteps) || rawSteps.length === 0) {
    throw new Error('run_plan requires a non-empty "steps" array.');
  }
  if (rawSteps.length > MAX_PLAN_STEPS) {
    throw new Error(`run_plan supports at most ${MAX_PLAN_STEPS} steps (received ${rawSteps.length}).`);
  }

  const seen = new Set<string>();
  return rawSteps.map((rawStep, index) => {
    if (!isPlainObject(rawStep)) throw new Error(`Plan step #${index + 1} must be an object.`);
    const id = typeof rawStep.id === 'string' ? rawStep.id.trim() : '';
    if (!id) throw new Error(`Plan step #${index + 1} is missing a non-empty "id".`);
    if (!/^[A-Za-z0-9_.-]{1,64}$/.test(id)) {
      throw new Error(`Plan step id "${id}" may only contain letters, numbers, dots, dashes and underscores (max 64).`);
    }
    if (seen.has(id)) throw new Error(`Duplicate plan step id "${id}".`);
    seen.add(id);

    const tool = rawStep.tool;
    if (typeof tool !== 'string' || !PLAN_TOOL_NAMES.includes(tool as PlanToolName)) {
      throw new Error(
        `Plan step "${id}" uses unsupported tool "${String(tool)}". Allowed: ${PLAN_TOOL_NAMES.join(', ')}.`,
      );
    }
    const args = rawStep.args ?? {};
    if (!isPlainObject(args)) throw new Error(`Plan step "${id}" args must be an object.`);

    const dependsOn = normalizeStringArray(rawStep.depends_on, `Plan step "${id}" depends_on`);
    if (dependsOn.includes(id)) throw new Error(`Plan step "${id}" cannot depend on itself.`);

    return {
      id,
      tool: tool as PlanToolName,
      args,
      depends_on: dependsOn,
      label: typeof rawStep.label === 'string' ? rawStep.label.trim() || undefined : undefined,
      expect: normalizeExpectation(rawStep.expect, `Plan step "${id}"`),
      facts: normalizeStringArray(rawStep.facts, `Plan step "${id}" facts`, []).slice(0, 20),
      index,
    };
  });
}

function normalizeRequirements(rawRequirements: unknown): PlanRequirementInput[] {
  if (rawRequirements === undefined) return [];
  if (!Array.isArray(rawRequirements)) throw new Error('"requirements" must be an array.');
  const seen = new Set<string>();
  return rawRequirements.map((rawRequirement, index) => {
    if (!isPlainObject(rawRequirement)) {
      throw new Error(`Requirement #${index + 1} must be an object.`);
    }
    const id = typeof rawRequirement.id === 'string' ? rawRequirement.id.trim() : '';
    const text = typeof rawRequirement.text === 'string' ? rawRequirement.text.trim() : '';
    if (!id) throw new Error(`Requirement #${index + 1} is missing a non-empty "id".`);
    if (!text) throw new Error(`Requirement "${id}" is missing non-empty "text".`);
    if (seen.has(id)) throw new Error(`Duplicate requirement id "${id}".`);
    seen.add(id);
    return {
      id,
      text,
      step_ids: normalizeStringArray(rawRequirement.step_ids, `Requirement "${id}" step_ids`),
      expect: normalizeExpectation(rawRequirement.expect, `Requirement "${id}"`),
      required: rawRequirement.required !== false,
    };
  });
}

/**
 * Validates a proposed plan and returns a deterministic execution order.
 * Throws before any tool call, so a malformed plan cannot touch the desktop.
 */
export function normalizePlanInput(raw: unknown): NormalizedPlan {
  if (!isPlainObject(raw)) throw new Error('run_plan input must be an object.');
  const steps = normalizeSteps(raw.steps);
  const ids = new Set(steps.map((step) => step.id));

  for (const step of steps) {
    for (const dependency of step.depends_on ?? []) {
      if (!ids.has(dependency)) {
        throw new Error(`Plan step "${step.id}" depends on unknown step "${dependency}".`);
      }
    }
  }

  const indegree = new Map<string, number>(steps.map((step) => [step.id, step.depends_on?.length ?? 0]));
  const children = new Map<string, string[]>(steps.map((step) => [step.id, []]));
  for (const step of steps) {
    for (const dependency of step.depends_on ?? []) {
      children.get(dependency)?.push(step.id);
    }
  }
  const queue = steps.filter((step) => (step.depends_on?.length ?? 0) === 0).map((step) => step.id);
  const orderedIds: string[] = [];
  while (queue.length > 0) {
    const id = queue.shift()!;
    orderedIds.push(id);
    for (const child of children.get(id) ?? []) {
      const next = (indegree.get(child) ?? 1) - 1;
      indegree.set(child, next);
      if (next === 0) queue.push(child);
    }
  }
  if (orderedIds.length !== steps.length) {
    const remaining = steps.filter((step) => !orderedIds.includes(step.id)).map((step) => step.id);
    throw new Error(`Plan contains a dependency cycle involving: ${remaining.join(', ')}.`);
  }

  const indexById = new Map(steps.map((step) => [step.id, step.index]));
  const order = orderedIds.map((id) => indexById.get(id)!);

  return {
    goal: typeof raw.goal === 'string' ? raw.goal.trim() : '',
    steps,
    order,
    requirements: normalizeRequirements(raw.requirements),
    final_expect: normalizeExpectation(raw.final_expect, 'run_plan'),
    stop_on_error: raw.stop_on_error !== false,
  };
}

function sameExpectation(a: ExpectationSpec | undefined, b: ExpectationSpec | undefined): boolean {
  return isDeepStrictEqual(a ?? {}, b ?? {});
}

/**
 * Deterministic assessment. A requirement is satisfied only when a referenced
 * step has a verified expectation (or, when the requirement has no expectation,
 * any referenced step completed with a verified observation). Unknown evidence
 * is never reported as success.
 */
export function assessPlan(params: {
  plan: NormalizedPlan;
  records: PlanStepRecord[];
  finalVerification?: VerificationOutcome | null;
}): PlanAssessment {
  const recordsById = new Map(params.records.map((record) => [record.id, record]));
  const missingStepIds = params.plan.steps
    .filter((step) => !recordsById.has(step.id))
    .map((step) => step.id);
  const blockingStepIds = [
    ...params.records.filter((record) => !record.ok).map((record) => record.id),
    ...missingStepIds,
  ];

  const requirements = params.plan.requirements.map((requirement) => {
    const referencedIds =
      requirement.step_ids && requirement.step_ids.length > 0
        ? requirement.step_ids
        : params.plan.steps.map((step) => step.id);
    const referenced = referencedIds
      .map((id) => recordsById.get(id))
      .filter((record): record is PlanStepRecord => Boolean(record));
    const failed = referenced.find((record) => !record.ok);
    if (failed) {
      return {
        id: requirement.id,
        text: requirement.text,
        required: requirement.required,
        status: 'unmet' as const,
        evidenceStepIds: [failed.id],
        reason: `Referenced step "${failed.id}" ended with ${failed.status}.`,
      };
    }

    const verified = referenced.filter((record) => record.verification?.verified === true);
    if (requirement.expect) {
      const match = verified.find((record) =>
        sameExpectation(record.verification?.expected, requirement.expect),
      );
      if (match) {
        return {
          id: requirement.id,
          text: requirement.text,
          required: requirement.required,
          status: 'satisfied' as const,
          evidenceStepIds: [match.id],
        };
      }
      return {
        id: requirement.id,
        text: requirement.text,
        required: requirement.required,
        status: 'unknown' as const,
        evidenceStepIds: verified.map((record) => record.id),
        reason:
          verified.length > 0
            ? 'A referenced step completed, but no verified expectation matches this requirement.'
            : 'No referenced step has a verified expectation.',
      };
    }

    return {
      id: requirement.id,
      text: requirement.text,
      required: requirement.required,
      status: 'unknown' as const,
      evidenceStepIds: [],
      reason:
        'Requirements need an expect; a successful step without a verified expectation is not treated as proof.',
    };
  });

  let final_expect: PlanFinalExpectationResult | null = null;
  if (params.plan.final_expect) {
    if (params.finalVerification?.verified === true) {
      final_expect = { status: 'satisfied' };
    } else if (params.finalVerification) {
      final_expect = {
        status: 'unmet',
        reason: params.finalVerification.observed.summary || 'Final expectation was not verified.',
      };
    } else {
      final_expect = { status: 'unknown', reason: 'No final verification was run.' };
    }
  }

  const complete =
    requirements.every(
      (requirement) => !requirement.required || requirement.status === 'satisfied',
    ) &&
    (!params.plan.final_expect || final_expect?.status === 'satisfied') &&
    blockingStepIds.length === 0;

  return {
    complete,
    requirements,
    final_expect,
    blockingStepIds,
    missingStepIds,
  };
}

export interface PlanStepExecutionResult {
  ok: boolean;
  status?: PlanStepRecord['status'];
  summary: string;
  verification?: VerificationOutcome;
  error?: string;
}

export interface PlanRunResult {
  records: PlanStepRecord[];
  stoppedReason: 'completed' | 'error' | 'deviation' | 'aborted';
  finalVerification?: VerificationOutcome;
  assessment: PlanAssessment;
}

/**
 * Executes a normalized plan through an injected step executor. Keeping this
 * separate from Runtime makes the ordering/ledger/assessment behavior testable
 * without a Windows desktop.
 */
export async function executePlanWith(params: {
  plan: NormalizedPlan;
  executeStep: (step: NormalizedPlanStep) => Promise<PlanStepExecutionResult>;
  verifyFinal?: (expect: ExpectationSpec) => Promise<VerificationOutcome>;
  reuseVerified?: PlanStepRecord[];
}): Promise<PlanRunResult> {
  const records: PlanStepRecord[] = [];
  let stoppedReason: PlanRunResult['stoppedReason'] = 'completed';
  const reusable = new Map((params.reuseVerified ?? []).map((record) => [record.id, record]));

  for (const index of params.plan.order) {
    if (stoppedReason !== 'completed' && params.plan.stop_on_error) break;
    const step = params.plan.steps[index];
    const previous = reusable.get(step.id);
    if (
      previous?.ok &&
      previous.verification?.verified === true &&
      previous.tool === step.tool &&
      (!previous.args || isDeepStrictEqual(previous.args, step.args))
    ) {
      records.push({
        ...previous,
        summary: `Reused verified step "${step.id}". ${previous.summary}`,
      });
      continue;
    }
    let result: PlanStepExecutionResult;
    try {
      result = await params.executeStep(step);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      result = {
        ok: false,
        status: 'error',
        summary: `${step.tool} failed: ${message}`,
        error: message,
      };
    }

    const status = result.ok ? 'completed' : result.status ?? 'error';
    records.push({
      id: step.id,
      tool: step.tool,
      label: step.label,
      status,
      ok: result.ok,
      summary: result.summary,
      facts: step.facts ?? [],
      args: step.args,
      verification: result.verification,
      error: result.ok ? undefined : result.error ?? result.summary,
    });

    if (!result.ok) {
      stoppedReason = status === 'deviation' ? 'deviation' : 'error';
      if (params.plan.stop_on_error) break;
    }
  }

  let finalVerification: VerificationOutcome | undefined;
  if (
    params.plan.final_expect &&
    records.length === params.plan.steps.length &&
    records.every((record) => record.ok)
  ) {
    try {
      finalVerification = params.verifyFinal
        ? await params.verifyFinal(params.plan.final_expect)
        : {
            verified: false,
            status: 'DEVIATION',
            checkedVia: 'none',
            expected: params.plan.final_expect,
            observed: { summary: 'No final verifier was provided.' },
            timestamp: new Date().toISOString(),
          };
    } catch (err) {
      finalVerification = {
        verified: false,
        status: 'DEVIATION',
        checkedVia: 'none',
        expected: params.plan.final_expect,
        observed: { summary: err instanceof Error ? err.message : String(err) },
        timestamp: new Date().toISOString(),
      };
    }
  }

  return {
    records,
    stoppedReason,
    finalVerification,
    assessment: assessPlan({ plan: params.plan, records, finalVerification }),
  };
}
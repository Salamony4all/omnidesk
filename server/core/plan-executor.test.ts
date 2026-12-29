import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_PLAN_STEPS,
  assessPlan,
  executePlanWith,
  normalizePlanInput,
  type PlanStepRecord,
} from './plan-executor.ts';
import type { ExpectationSpec, VerificationOutcome } from '../../shared/types.ts';

function verified(expect: ExpectationSpec): VerificationOutcome {
  return {
    verified: true,
    status: 'VERIFIED',
    checkedVia: 'ui_tree',
    expected: expect,
    observed: { summary: 'Verified' },
    timestamp: new Date().toISOString(),
  };
}

function record(
  id: string,
  ok: boolean,
  verification?: VerificationOutcome,
  status: PlanStepRecord['status'] = ok ? 'completed' : 'error',
): PlanStepRecord {
  return {
    id,
    tool: 'desktop_action',
    status,
    ok,
    summary: ok ? 'done' : 'failed',
    facts: [],
    ...(verification ? { verification } : {}),
    ...(ok ? {} : { error: 'failed' }),
  };
}

test('normalizePlanInput orders steps by dependencies and validates ids', () => {
  const plan = normalizePlanInput({
    goal: 'Fill and save',
    steps: [
      { id: 'type', tool: 'desktop_action', args: { action: 'type', text: 'hello' } },
      {
        id: 'click',
        tool: 'smart_click',
        args: { label: 'Save' },
        depends_on: ['type'],
        expect: { text_present: 'hello' },
      },
      { id: 'wait', tool: 'wait', args: { wait_ms: 100 }, depends_on: ['click'] },
    ],
  });

  assert.deepEqual(plan.order, [0, 1, 2]);
  assert.equal(plan.steps[1].expect?.text_present, 'hello');
  assert.equal(plan.stop_on_error, true);
});

test('normalizePlanInput rejects malformed plans before execution', () => {
  assert.throws(() => normalizePlanInput({ steps: [] }), /non-empty/);
  assert.throws(
    () => normalizePlanInput({ steps: [{ id: 'a', tool: 'run_plan', args: {} }] }),
    /unsupported tool/,
  );
  assert.throws(
    () => normalizePlanInput({ steps: [{ id: 'a', tool: 'wait', args: {}, depends_on: ['missing'] }] }),
    /unknown step/,
  );
  assert.throws(
    () =>
      normalizePlanInput({
        steps: [
          { id: 'a', tool: 'wait', args: {}, depends_on: ['b'] },
          { id: 'b', tool: 'wait', args: {}, depends_on: ['a'] },
        ],
      }),
    /cycle/,
  );
  assert.throws(
    () =>
      normalizePlanInput({
        steps: [
          { id: 'a', tool: 'wait', args: {} },
          { id: 'a', tool: 'wait', args: {} },
        ],
      }),
    /Duplicate plan step id/,
  );
  assert.throws(
    () => normalizePlanInput({ steps: [{ id: 'a', tool: 'wait', args: {}, expect: {} }] }),
    /at least one of/,
  );
  assert.throws(
    () =>
      normalizePlanInput({
        steps: Array.from({ length: MAX_PLAN_STEPS + 1 }, (_, index) => ({
          id: `s${index}`,
          tool: 'wait',
          args: {},
        })),
      }),
    /at most 32/,
  );
});

test('assessPlan only reports satisfied with matching verified evidence', () => {
  const plan = normalizePlanInput({
    steps: [
      { id: 'type', tool: 'desktop_action', args: { action: 'type', text: 'hello' }, expect: { text_present: 'hello' } },
      { id: 'click', tool: 'smart_click', args: { label: 'Save' } },
    ],
    requirements: [
      { id: 'r1', text: 'Text was entered', step_ids: ['type'], expect: { text_present: 'hello' } },
      { id: 'r2', text: 'Save was clicked', step_ids: ['click'] },
      { id: 'r3', text: 'Unknown claim', step_ids: ['click'] },
    ],
  });
  const records = [
    record('type', true, verified({ text_present: 'hello' })),
    record('click', true),
  ];

  const assessment = assessPlan({ plan, records });
  assert.equal(assessment.requirements[0].status, 'satisfied');
  assert.deepEqual(assessment.requirements[0].evidenceStepIds, ['type']);
  assert.equal(assessment.requirements[1].status, 'unknown');
  assert.equal(assessment.requirements[2].status, 'unknown');
  assert.equal(assessment.complete, false);
  assert.deepEqual(assessment.blockingStepIds, []);
});

test('assessPlan marks failed referenced steps unmet and missing steps blocking', () => {
  const plan = normalizePlanInput({
    steps: [
      { id: 'type', tool: 'desktop_action', args: { action: 'type', text: 'hello' } },
      { id: 'click', tool: 'smart_click', args: { label: 'Save' } },
    ],
    requirements: [{ id: 'r1', text: 'Save was clicked', step_ids: ['click'] }],
  });
  const records = [record('type', true), record('click', false)];

  const assessment = assessPlan({ plan, records });
  assert.equal(assessment.requirements[0].status, 'unmet');
  assert.deepEqual(assessment.blockingStepIds, ['click']);
  assert.equal(assessment.complete, false);
});

test('assessPlan treats optional unknown requirements as non-blocking', () => {
  const plan = normalizePlanInput({
    steps: [
      {
        id: 'type',
        tool: 'desktop_action',
        args: { action: 'type', text: 'hello' },
        expect: { text_present: 'hello' },
      },
    ],
    requirements: [
      { id: 'r1', text: 'Text was entered', step_ids: ['type'], expect: { text_present: 'hello' } },
      { id: 'r2', text: 'Nice to have', step_ids: ['type'], required: false },
    ],
  });
  const records = [record('type', true, verified({ text_present: 'hello' }))];

  const assessment = assessPlan({ plan, records });
  assert.equal(assessment.requirements[0].status, 'satisfied');
  assert.equal(assessment.requirements[1].status, 'unknown');
  assert.equal(assessment.complete, true);
});

test('assessPlan requires a verified final expectation', () => {
  const plan = normalizePlanInput({
    steps: [{ id: 'type', tool: 'desktop_action', args: { action: 'type', text: 'hello' } }],
    final_expect: { text_present: 'hello' },
  });
  const records = [record('type', true)];

  const unmet = assessPlan({ plan, records });
  assert.equal(unmet.complete, false);
  assert.equal(unmet.final_expect?.status, 'unknown');

  const met = assessPlan({ plan, records, finalVerification: verified({ text_present: 'hello' }) });
  assert.equal(met.complete, true);
  assert.equal(met.final_expect?.status, 'satisfied');
});

test('executePlanWith stops on failure by default and records the ledger', async () => {
  const plan = normalizePlanInput({
    steps: [
      { id: 'a', tool: 'wait', args: { wait_ms: 1 } },
      { id: 'b', tool: 'wait', args: { wait_ms: 1 } },
      { id: 'c', tool: 'wait', args: { wait_ms: 1 } },
    ],
  });
  const executed: string[] = [];
  const run = await executePlanWith({
    plan,
    executeStep: async (step) => {
      executed.push(step.id);
      if (step.id === 'b') return { ok: false, status: 'error', summary: 'boom' };
      return { ok: true, summary: 'ok' };
    },
  });

  assert.deepEqual(executed, ['a', 'b']);
  assert.equal(run.records.length, 2);
  assert.equal(run.stoppedReason, 'error');
  assert.equal(run.assessment.complete, false);
  assert.deepEqual(run.assessment.blockingStepIds, ['b', 'c']);
});

test('executePlanWith can continue after failure but still reports incomplete', async () => {
  const plan = normalizePlanInput({
    stop_on_error: false,
    steps: [
      { id: 'a', tool: 'wait', args: { wait_ms: 1 } },
      { id: 'b', tool: 'wait', args: { wait_ms: 1 } },
    ],
  });
  const executed: string[] = [];
  const run = await executePlanWith({
    plan,
    executeStep: async (step) => {
      executed.push(step.id);
      if (step.id === 'a') return { ok: false, status: 'error', summary: 'boom' };
      return { ok: true, summary: 'ok' };
    },
  });

  assert.deepEqual(executed, ['a', 'b']);
  assert.equal(run.records.length, 2);
  assert.equal(run.assessment.complete, false);
  assert.deepEqual(run.assessment.blockingStepIds, ['a']);
});

test('executePlanWith runs the final verifier and reports completion', async () => {
  const plan = normalizePlanInput({
    steps: [{ id: 'a', tool: 'wait', args: { wait_ms: 1 } }],
    final_expect: { text_present: 'done' },
  });
  let finalCalls = 0;
  const run = await executePlanWith({
    plan,
    executeStep: async () => ({ ok: true, summary: 'done' }),
    verifyFinal: async () => {
      finalCalls += 1;
      return verified({ text_present: 'done' });
    },
  });

  assert.equal(finalCalls, 1);
  assert.equal(run.assessment.complete, true);
  assert.equal(run.finalVerification?.verified, true);
});

test('executePlanWith reuses a previously verified step and still runs the rest', async () => {
  const plan = normalizePlanInput({
    steps: [
      { id: 'open', tool: 'desktop_action', args: { action: 'focus_window' } },
      { id: 'save', tool: 'desktop_action', args: { action: 'hotkey', keys: 'Ctrl+S' } },
    ],
  });
  const executed: string[] = [];
  const run = await executePlanWith({
    plan,
    reuseVerified: [
      {
        id: 'open',
        tool: 'desktop_action',
        status: 'completed',
        ok: true,
        summary: 'focused',
        facts: [],
        verification: verified({ title_contains: 'Demo' }),
      },
    ],
    executeStep: async (step) => {
      executed.push(step.id);
      return { ok: true, summary: 'saved', verification: verified({ text_present: 'saved' }) };
    },
  });
  assert.deepEqual(executed, ['save']);
  assert.match(run.records[0].summary, /Reused verified step/);
  assert.equal(run.records.length, 2);

  const changed: string[] = [];
  await executePlanWith({
    plan,
    reuseVerified: [
      {
        id: 'open',
        tool: 'desktop_action',
        status: 'completed',
        ok: true,
        summary: 'focused',
        facts: [],
        args: { action: 'focus_window', window_title: 'Other' },
        verification: verified({ title_contains: 'Demo' }),
      },
    ],
    executeStep: async (step) => {
      changed.push(step.id);
      return { ok: true, summary: 'ran', verification: verified({ text_present: 'saved' }) };
    },
  });
  assert.deepEqual(changed, ['open', 'save']);
});

test('normalizePlanInput allows file_system, switch_control_target, and android phone tools', () => {
  const plan = normalizePlanInput({
    goal: 'Cross-device notes',
    steps: [
      { id: 'doc', tool: 'file_system', args: { action: 'write', path: '~/Desktop/a.txt', content: 'ok' } },
      { id: 'sw', tool: 'switch_control_target', args: { target: 'phone' }, depends_on: ['doc'] },
      { id: 'home', tool: 'android_phone_action', args: { action: 'key', key: 'HOME' }, depends_on: ['sw'] },
    ],
  });
  assert.deepEqual(plan.order, [0, 1, 2]);
  assert.throws(
    () => normalizePlanInput({ steps: [{ id: 'bad', tool: 'run_steps', args: {} }] }),
    /unsupported tool/,
  );
});
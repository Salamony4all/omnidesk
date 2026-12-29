import test from 'node:test';
import assert from 'node:assert/strict';
import {
  executeStepBatch,
  isPhoneOnlyBatchSteps,
  isPhoneOnlyRunStepsArgs,
  MAX_BATCH_STEPS,
  normalizeRunStepsInput,
} from './step-batcher.ts';

test('normalizeRunStepsInput validates bounds, rejects nesting, and normalizes shorthand args', () => {
  assert.throws(() => normalizeRunStepsInput({ steps: [] }), /non-empty/i);
  assert.throws(
    () => normalizeRunStepsInput({ steps: [{ tool: 'run_steps', args: {} }] }),
    /cannot nest/i,
  );
  assert.throws(
    () => normalizeRunStepsInput({ steps: [{ tool: 'unknown_tool' }] }),
    /unsupported tool/i,
  );

  const tooMany = Array.from({ length: MAX_BATCH_STEPS + 1 }, () => ({
    tool: 'wait',
    wait_ms: 10,
  }));
  assert.throws(() => normalizeRunStepsInput({ steps: tooMany }), /at most 64/i);

  const normalized = normalizeRunStepsInput({
    steps: [
      { tool: 'desktop_action', action: 'click', x: 500, y: 400, coord_space: 'norm_1000' },
      { tool: 'desktop_action', args: { action: 'type', text: 'hello' } },
      { tool: 'wait', wait_ms: 120 },
    ],
    delay_between_ms: 25,
  });

  assert.equal(normalized.steps.length, 3);
  assert.equal(normalized.steps[0].args.action, 'click');
  assert.equal(normalized.steps[0].args.x, 500);
  assert.equal(normalized.steps[1].args.text, 'hello');
  assert.equal(normalized.delayBetweenMs, 25);
});

test('executeStepBatch runs sequential steps and halts immediately on DEVIATION', async () => {
  const input = normalizeRunStepsInput({
    steps: [
      { tool: 'desktop_action', args: { action: 'focus_window', window_title: 'Notepad' } },
      {
        tool: 'desktop_action',
        args: { action: 'type', text: 'test' },
        expect: { text_present: 'MISSING' },
      },
      { tool: 'desktop_action', args: { action: 'hotkey', keys: 'Enter' } },
    ],
    delay_between_ms: 0,
  });

  const executed: number[] = [];
  const res = await executeStepBatch({
    input,
    sleep: async () => {},
    executeStep: async (step) => {
      executed.push(step.index);
      if (step.index === 1) {
        return {
          ok: true,
          summary: 'Typed text',
          verification: {
            verified: false,
            status: 'DEVIATION',
            checkedVia: 'ui_tree',
            expected: { text_present: 'MISSING' },
            observed: { summary: 'Expected text not found' },
            timestamp: new Date().toISOString(),
          },
        };
      }
      return { ok: true, summary: `Step ${step.index} done` };
    },
  });

  assert.equal(res.ok, false);
  assert.equal(res.completedAll, false);
  assert.equal(res.stoppedReason, 'deviation');
  assert.deepEqual(res.recovery?.reviewSteps, [2]);
  assert.equal(res.recovery?.firstUnattemptedStep, 3);
  assert.equal(res.executedSteps, 2);
  assert.deepEqual(executed, [0, 1]);
});

test('executeStepBatch respects AbortSignal mid-batch', async () => {
  const controller = new AbortController();
  const input = normalizeRunStepsInput({
    steps: [
      { tool: 'wait', wait_ms: 10 },
      { tool: 'wait', wait_ms: 10 },
      { tool: 'wait', wait_ms: 10 },
    ],
    delay_between_ms: 0,
  });

  const res = await executeStepBatch({
    input,
    signal: controller.signal,
    sleep: async () => {},
    executeStep: async (step) => {
      if (step.index === 0) controller.abort();
      return { ok: true, summary: 'ok' };
    },
  });

  assert.equal(res.stoppedReason, 'aborted');
  assert.equal(res.recovery?.firstUnattemptedStep, 2);
  assert.equal(res.recovery?.lastVerifiedStep, null);
  assert.equal(res.executedSteps, 1);
  assert.equal(res.completedAll, false);
});

test('stop during the last step skips final verification and marks the batch aborted', async () => {
  const controller = new AbortController();
  const result = await executeStepBatch({
    input: normalizeRunStepsInput({
      steps: [{ tool: 'wait' }],
      final_expect: { text_present: 'done' },
    }),
    signal: controller.signal,
    executeStep: async () => {
      controller.abort();
      return { ok: true, summary: 'done' };
    },
    verifyFinalExpect: async () => assert.fail('Verification after abort'),
  });
  assert.equal(result.stoppedReason, 'aborted');
  assert.equal(result.completedAll, false);
});

test('losing a tab at final verification still returns the completed step record', async () => {
  const result = await executeStepBatch({
    input: normalizeRunStepsInput({
      steps: [{ tool: 'browser_cdp_control', args: { action: 'click', selector: '#save' } }],
      final_expect: { text_present: 'Saved' },
    }),
    executeStep: async () => ({ ok: true, summary: 'Clicked Save' }),
    verifyFinalExpect: async () => {
      throw new Error('Original tab closed');
    },
  });
  assert.equal(result.stoppedReason, 'deviation');
  assert.equal(result.results[0].status, 'completed');
  assert.equal(result.recovery?.firstUnattemptedStep, null);
  assert.match(result.finalVerification?.observed.summary ?? '', /Original tab closed/);
});

test('step-batcher allows android phone tools and detects phone-only batches', () => {
  const rawArgs = {
    steps: [
      { tool: 'android_phone_action', args: { action: 'open_url', url: 'https://music.youtube.com', browser: 'brave' } },
      { tool: 'wait', wait_ms: 400 },
      { tool: 'android_phone_screen', args: { query: 'play' } },
    ],
  };
  const normalized = normalizeRunStepsInput(rawArgs);
  assert.equal(normalized.steps.length, 3);
  assert.equal(normalized.steps[0].tool, 'android_phone_action');
  assert.equal(normalized.steps[0].args.browser, 'brave');
  assert.equal(isPhoneOnlyBatchSteps(normalized.steps), true);
  assert.equal(isPhoneOnlyRunStepsArgs(rawArgs), true);

  const mixed = {
    steps: [
      { tool: 'android_phone_action', args: { action: 'wake' } },
      { tool: 'desktop_action', args: { action: 'launch_app', text: 'notepad' } },
    ],
  };
  assert.equal(isPhoneOnlyRunStepsArgs(mixed), false);

  const crossUnlock = normalizeRunStepsInput({
    steps: [
      { tool: 'switch_control_target', args: { target: 'phone' } },
      { tool: 'android_phone_action', args: { action: 'key', key: 'HOME' } },
      { tool: 'android_phone_screen', args: {} },
    ],
  });
  assert.equal(crossUnlock.steps.length, 3);
  assert.equal(isPhoneOnlyBatchSteps(crossUnlock.steps), true);

  const fileAndCmd = normalizeRunStepsInput({
    steps: [
      { tool: 'observe_screen', args: {} },
      { tool: 'file_system', args: { action: 'write', path: '~/Desktop/note.txt', content: 'hi' } },
      { tool: 'run_command', args: { command: 'echo ok' } },
    ],
  });
  assert.equal(fileAndCmd.steps.length, 3);
  assert.equal(isPhoneOnlyBatchSteps(fileAndCmd.steps), false);
});

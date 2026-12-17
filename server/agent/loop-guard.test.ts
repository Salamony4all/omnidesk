import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_MAX_AUTONOMOUS_STEPS,
  MAX_AUTONOMOUS_STEPS_CEILING,
  StepLoopGuard,
  buildToolCallSignature,
  resolveEffectiveMaxSteps,
} from './loop-guard.ts';

test('resolveEffectiveMaxSteps supports unlimited (0) and high step budgets', () => {
  assert.deepEqual(resolveEffectiveMaxSteps(undefined, undefined), {
    limit: DEFAULT_MAX_AUTONOMOUS_STEPS,
    unlimited: false,
  });
  assert.deepEqual(resolveEffectiveMaxSteps(0, 50), {
    limit: MAX_AUTONOMOUS_STEPS_CEILING,
    unlimited: true,
  });
  assert.deepEqual(resolveEffectiveMaxSteps(undefined, 0), {
    limit: MAX_AUTONOMOUS_STEPS_CEILING,
    unlimited: true,
  });
  assert.deepEqual(resolveEffectiveMaxSteps(60, 50), {
    limit: 60,
    unlimited: false,
  });
  assert.deepEqual(resolveEffectiveMaxSteps(999, 50), {
    limit: MAX_AUTONOMOUS_STEPS_CEILING,
    unlimited: false,
  });
});

test('StepLoopGuard catches jittery repeated clicks to the same coordinate region', () => {
  const guard = new StepLoopGuard();
  const s1 = buildToolCallSignature('desktop_action', { action: 'click', x: 350, y: 960 });
  const s2 = buildToolCallSignature('desktop_action', { action: 'click', x: 354, y: 965 });
  assert.equal(s1, s2);

  assert.equal(
    guard.record({ toolName: 'desktop_action', args: { action: 'click', x: 350, y: 960 }, ok: true })
      .action,
    'allow',
  );
  const v2 = guard.record({
    toolName: 'desktop_action',
    args: { action: 'click', x: 354, y: 965 },
    ok: true,
  });
  assert.equal(v2.action, 'warn');
  assert.ok(v2.hint?.includes('focus_window'));

  const v3 = guard.record({
    toolName: 'desktop_action',
    args: { action: 'click', x: 352, y: 962 },
    ok: true,
  });
  assert.equal(v3.action, 'break');
});

test('StepLoopGuard detects 2-step oscillation (click -> observe_screen -> click -> observe_screen)', () => {
  const guard = new StepLoopGuard();
  assert.equal(
    guard.record({ toolName: 'desktop_action', args: { action: 'click', x: 350, y: 960 }, ok: true })
      .action,
    'allow',
  );
  assert.equal(
    guard.record({ toolName: 'observe_screen', args: {}, ok: true }).action,
    'allow',
  );
  assert.equal(
    guard.record({ toolName: 'desktop_action', args: { action: 'click', x: 350, y: 968 }, ok: true })
      .action,
    'allow',
  );
  assert.equal(
    guard.record({ toolName: 'observe_screen', args: {}, ok: true }).action,
    'warn',
  );
  assert.equal(
    guard.record({ toolName: 'desktop_action', args: { action: 'click', x: 352, y: 962 }, ok: true })
      .action,
    'warn',
  );
  const verdict = guard.record({ toolName: 'observe_screen', args: {}, ok: true });
  assert.equal(verdict.action, 'break');
  assert.ok(verdict.reason?.includes('oscillation'));
});

test('StepLoopGuard breaks after consecutive failing run_command calls', () => {
  const guard = new StepLoopGuard();
  for (let i = 1; i <= 3; i += 1) {
    const v = guard.record({
      toolName: 'run_command',
      args: { command: `bad-cmd-${i}` },
      ok: true,
      exitCode: 1,
    });
    assert.equal(v.action, i === 3 ? 'warn' : 'allow');
  }
  const v4 = guard.record({
    toolName: 'run_command',
    args: { command: 'bad-cmd-4' },
    ok: true,
    exitCode: 1,
  });
  assert.equal(v4.action, 'break');
});

test('StepLoopGuard permits productive multi-step scrolls without false-positive break on 3 scrolls', () => {
  const guard = new StepLoopGuard();
  for (let i = 0; i < 3; i += 1) {
    const v = guard.record({
      toolName: 'desktop_action',
      args: { action: 'scroll', delta: -400 },
      ok: true,
    });
    assert.equal(v.action, 'allow');
  }
});

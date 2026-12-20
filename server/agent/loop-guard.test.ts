import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_MAX_AUTONOMOUS_STEPS,
  MAX_AUTONOMOUS_STEPS_CEILING,
  StepLoopGuard,
  buildToolCallSignature,
  extractGeneratedFileTarget,
  normalizeGeneratedFileKey,
  resolveEffectiveMaxSteps,
  shouldDeferRemainingCallsInTurn,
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

test('StepLoopGuard warns early on 2nd failing run_command and breaks after 4 consecutive failures', () => {
  const guard = new StepLoopGuard();
  for (let i = 1; i <= 3; i += 1) {
    const v = guard.record({
      toolName: 'run_command',
      args: { command: `bad-cmd-${i}` },
      ok: true,
      exitCode: 1,
      error: 'python: not recognized',
    });
    assert.equal(v.action, i >= 2 ? 'warn' : 'allow');
    if (i >= 2) {
      assert.match(v.reason ?? '', /python: not recognized/);
      assert.match(v.hint ?? '', /stderr/i);
    }
  }
  const v4 = guard.record({
    toolName: 'run_command',
    args: { command: 'bad-cmd-4' },
    ok: true,
    exitCode: 1,
    error: 'python: not recognized',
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

test('StepLoopGuard normalizes versioned filenames and blocks duplicate file regeneration before writing', () => {
  assert.equal(
    normalizeGeneratedFileKey('C:\\Users\\me\\Desktop\\monthly_expenses_v2.xlsx')?.canonicalKey,
    'c:/users/me/desktop/monthly_expenses.xlsx',
  );
  assert.equal(
    normalizeGeneratedFileKey('C:\\Users\\me\\Desktop\\monthly_expenses (3).xlsx')?.canonicalKey,
    'c:/users/me/desktop/monthly_expenses.xlsx',
  );
  assert.equal(
    extractGeneratedFileTarget('run_command', {
      command: '$wb.SaveAs("C:\\Users\\me\\Desktop\\monthly_expenses_copy.xlsx")',
    })?.canonicalKey,
    'c:/users/me/desktop/monthly_expenses.xlsx',
  );

  const guard = new StepLoopGuard();
  assert.equal(
    guard.checkBeforeExecute('file_system', { action: 'write', path: 'C:\\Temp\\expenses.xlsx' })
      .action,
    'allow',
  );
  assert.equal(
    guard.record({
      toolName: 'file_system',
      args: { action: 'write', path: 'C:\\Temp\\expenses.xlsx' },
      ok: true,
    }).action,
    'allow',
  );

  // Variant copy (_v2) is blocked BEFORE touching disk once the base file was already created
  const preVariant = guard.checkBeforeExecute('file_system', {
    action: 'write',
    path: 'C:\\Temp\\expenses_v2.xlsx',
  });
  assert.equal(preVariant.action, 'break');
  assert.match(preVariant.reason ?? '', /duplicate/i);

  // Overwriting the exact same filename once triggers early warning, and a 3rd write is blocked
  const overwriteSame = guard.record({
    toolName: 'file_system',
    args: { action: 'write', path: 'C:\\Temp\\expenses.xlsx' },
    ok: true,
  });
  assert.equal(overwriteSame.action, 'warn');

  const pre3 = guard.checkBeforeExecute('file_system', {
    action: 'write',
    path: 'C:\\Temp\\expenses.xlsx',
  });
  assert.equal(pre3.action, 'break');
  assert.match(pre3.reason ?? '', /duplicate file generation/i);
});

test('StepLoopGuard detects variable-assigned Excel SaveAs and warns immediately on PowerShell syntax errors', () => {
  const target = extractGeneratedFileTarget('run_command', {
    command:
      '$out = "C:\\Users\\me\\Desktop\\Monthly_Budget_1000_OMR.xlsx"; $wb.SaveAs($out)',
  });
  assert.equal(target?.canonicalKey, 'c:/users/me/desktop/monthly_budget_1000_omr.xlsx');

  const guard = new StepLoopGuard();
  guard.record({
    toolName: 'run_command',
    args: {
      command: '$out = "C:\\Users\\me\\Desktop\\Monthly_Budget_1000_OMR.xlsx"; $wb.SaveAs($out)',
    },
    ok: true,
    exitCode: 0,
  });
  assert.deepEqual(guard.getCreatedFiles(), ['c:/users/me/desktop/monthly_budget_1000_omr.xlsx']);

  const psFail = guard.record({
    toolName: 'run_command',
    args: { command: '= : bad syntax' },
    ok: false,
    exitCode: 1,
    error: "= : The term '=' is not recognized as the name of a cmdlet, function, script file.",
  });
  assert.equal(psFail.action, 'warn');
  assert.match(psFail.hint ?? '', /monthly_budget_1000_omr\.xlsx/i);
  assert.match(psFail.hint ?? '', /PowerShell/i);
});

test('StepLoopGuard blocks runaway generation of multiple distinct script/spreadsheet files', () => {
  const guard = new StepLoopGuard();
  for (const name of ['alpha.xlsx', 'beta.xlsx', 'gamma.xlsx']) {
    assert.equal(
      guard.checkBeforeExecute('file_system', { action: 'write', path: `C:\\Temp\\${name}` })
        .action,
      'allow',
    );
    guard.record({
      toolName: 'file_system',
      args: { action: 'write', path: `C:\\Temp\\${name}` },
      ok: true,
    });
  }
  const fourth = guard.checkBeforeExecute('file_system', {
    action: 'write',
    path: 'C:\\Temp\\delta.xlsx',
  });
  assert.equal(fourth.action, 'break');
});

test('shouldDeferRemainingCallsInTurn enforces one concrete step per turn for GUI, shell, and writes', () => {
  assert.equal(shouldDeferRemainingCallsInTurn('desktop_action', { action: 'click' }, true), true);
  assert.equal(shouldDeferRemainingCallsInTurn('smart_click', { label: 'Blank workbook' }, true), true);
  assert.equal(shouldDeferRemainingCallsInTurn('file_system', { action: 'write' }, true), true);
  assert.equal(shouldDeferRemainingCallsInTurn('run_command', { command: 'dir' }, true), true);
  assert.equal(shouldDeferRemainingCallsInTurn('click_at', { x: 100, y: 200 }, true), true);
  assert.equal(shouldDeferRemainingCallsInTurn('file_system', { action: 'read' }, true), false);
  assert.equal(shouldDeferRemainingCallsInTurn('file_system', { action: 'read' }, false), true);
});

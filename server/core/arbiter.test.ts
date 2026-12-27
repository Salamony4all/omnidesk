import test from 'node:test';
import assert from 'node:assert/strict';
import { PriorityArbiter } from './arbiter.ts';

test('Priority 1 MCP host preempts Priority 2 text chat and auto-mutes active Live Voice', () => {
  const arbiter = new PriorityArbiter('confirm_risky', 'direct');
  let voiceYielded = false;
  arbiter.on('voice_yield', () => {
    voiceYielded = true;
  });

  arbiter.setLiveVoiceActive(true);
  assert.equal(arbiter.getState().liveVoiceActive, true);

  const chatLock = arbiter.acquire({
    source: 'text_chat',
    taskGoal: 'Local text prompt',
  });
  assert.equal(arbiter.getState().activeController, 'text_chat');

  const hostLock = arbiter.acquire({
    source: 'mcp_host',
    hostName: 'Claude Desktop',
    taskGoal: 'get_desktop_state',
  });

  assert.equal(chatLock.signal.aborted, true);
  assert.equal(voiceYielded, true);
  assert.equal(arbiter.getState().activeController, 'mcp_host');
  assert.equal(arbiter.getState().activeHostName, 'Claude Desktop');
  assert.equal(arbiter.getState().liveVoiceActive, false);
  assert.equal(arbiter.getState().voiceSuspendedByMcp, true);

  // Lower priority text chat cannot preempt Priority 1 MCP host
  assert.throws(
    () => arbiter.acquire({ source: 'text_chat', taskGoal: 'Should fail' }),
    /higher-priority controller/,
  );

  hostLock.release();
  assert.equal(arbiter.getState().activeController, 'idle');
});

test('Force Pause Host blocks incoming MCP host calls and aborts active host task', () => {
  const arbiter = new PriorityArbiter('full', 'direct');
  const hostLock = arbiter.acquire({
    source: 'mcp_host',
    hostName: 'Google Antigravity',
    taskGoal: 'desktop_action',
  });

  arbiter.forcePauseHost(true);
  assert.equal(hostLock.signal.aborted, true);
  assert.equal(arbiter.getState().activeController, 'idle');

  assert.throws(
    () =>
      arbiter.acquire({
        source: 'mcp_host',
        hostName: 'ChatGPT / Codex',
        taskGoal: 'blocked call',
      }),
    /paused by the user/,
  );

  arbiter.forcePauseHost(false);
  const resumed = arbiter.acquire({
    source: 'mcp_host',
    hostName: 'ChatGPT / Codex',
    taskGoal: 'resumed call',
  });
  assert.equal(arbiter.getState().activeHostName, 'ChatGPT / Codex');
  resumed.release();
});

test('Safety policies enforce read_only blocks and confirm_risky prompts', async () => {
  const arbiter = new PriorityArbiter('read_only', 'direct');
  assert.equal(arbiter.evaluateSafety('get_desktop_state', {}).allowed, true);
  assert.equal(arbiter.evaluateSafety('desktop_action', { action: 'click', x: 10, y: 10 }).allowed, false);
  assert.equal(
    arbiter.evaluateSafety('browser_cdp_control', { action: 'read_dom' }).allowed,
    true,
  );
  assert.equal(
    arbiter.evaluateSafety('browser_cdp_control', { action: 'click', selector: '#buy' }).allowed,
    false,
  );

  arbiter.setSafetyPolicy('confirm_risky');
  const risky = arbiter.evaluateSafety('desktop_action', {
    action: 'hotkey',
    keys: 'Alt+F4',
  });
  assert.equal(risky.allowed, true);
  assert.equal(risky.requiresConfirmation, true);

  const pendingPromise = arbiter.requestConfirmation({
    source: 'mcp_host',
    hostName: 'Codex Desktop',
    toolName: 'desktop_action',
    summary: 'Send Alt+F4',
    args: { action: 'hotkey', keys: 'Alt+F4' },
    riskReason: risky.reason!,
  });

  const pendingId = arbiter.getState().pendingConfirmation?.id;
  assert.ok(pendingId);
  assert.equal(arbiter.resolveConfirmation(pendingId!, true), true);
  assert.equal(await pendingPromise, true);
  assert.equal(arbiter.getState().pendingConfirmation, null);
});

test('1-second human-idle yield pauses foreground actions until human is idle and resumes automatically', async () => {
  const arbiter = new PriorityArbiter('full', 'direct');
  let calls = 0;
  let yieldedEventFired = false;
  arbiter.on('human_idle_yield', () => {
    yieldedEventFired = true;
  });

  const result = await arbiter.waitForHumanIdle({
    thresholdMs: 1000,
    pollIntervalMs: 15,
    getIdleMs: async () => {
      calls += 1;
      // First 2 checks simulate active human input; 3rd check simulates >= 1000ms idle
      return calls < 3 ? 200 : 1200;
    },
  });

  assert.equal(result.yielded, true);
  assert.equal(yieldedEventFired, true);
  assert.equal(arbiter.getState().humanIdleYielding, false);
  assert.equal(calls, 3);
});

test('pause_for_user blocks all other automation until human responds or done_when is satisfied', async () => {
  const arbiter = new PriorityArbiter('full', 'direct');

  const pausePromise = arbiter.startPauseForUser({
    source: 'mcp_host',
    hostName: 'Claude Desktop',
    message: 'Complete 2FA login in browser',
    choices: ['Logged In', 'Cancel'],
  });

  assert.equal(arbiter.getState().overlayState, 'waiting_for_user');
  const pauseId = arbiter.getState().pauseForUser?.id;
  assert.ok(pauseId);

  // Another automation call is blocked while pause_for_user is active
  assert.throws(
    () => arbiter.acquire({ source: 'mcp_host', hostName: 'Claude Desktop', taskGoal: 'click' }),
    /PAUSED_FOR_USER/,
  );

  assert.equal(arbiter.resolvePauseForUser(pauseId!, { choice: 'Logged In', reply: 'Done' }), true);
  const res = await pausePromise;
  assert.equal(res.resumed, true);
  assert.equal(res.resolvedBy, 'user_choice');
  assert.equal(res.choice, 'Logged In');
  assert.equal(arbiter.getState().pauseForUser, null);

  // Test done_when automatic resume
  let checks = 0;
  const autoRes = await arbiter.startPauseForUser({
    source: 'text_chat',
    message: 'Waiting for dashboard',
    doneWhen: { title_contains: 'Dashboard' },
    pollIntervalMs: 15,
    pollDoneWhen: async () => {
      checks += 1;
      return checks >= 2;
    },
  });
  assert.equal(autoRes.resumed, true);
  assert.equal(autoRes.resolvedBy, 'done_when');
});

test('Persisted Hard Stop blocks all automation until explicitly resumed', () => {
  const arbiter = new PriorityArbiter('full', 'direct', true);
  assert.equal(arbiter.getState().hardStopped, true);

  assert.throws(
    () => arbiter.acquire({ source: 'mcp_host', hostName: 'Codex', taskGoal: 'test' }),
    /HARD_STOPPED/,
  );
  assert.throws(
    () => arbiter.acquire({ source: 'text_chat', taskGoal: 'test' }),
    /HARD_STOPPED/,
  );

  arbiter.setLiveVoiceActive(true);
  assert.equal(arbiter.getState().liveVoiceActive, false);
  assert.equal(arbiter.getState().voiceSuspendedByMcp, false);

  arbiter.resumeFromHardStop();
  assert.equal(arbiter.getState().hardStopped, false);
  const lock = arbiter.acquire({ source: 'text_chat', taskGoal: 'resumed' });
  lock.release();
});

test('Safety evaluation gates run_command, clipboard_control, file_system, and honors policyOverride', () => {
  const arbiter = new PriorityArbiter('confirm_risky', 'direct');

  // Read-only policy override blocks writes/commands while permitting reads
  assert.equal(
    arbiter.evaluateSafety('file_system', { action: 'read', path: 'README.md' }, 'read_only').allowed,
    true,
  );
  assert.equal(
    arbiter.evaluateSafety('file_system', { action: 'write', path: 'a.txt', content: 'x' }, 'read_only').allowed,
    false,
  );
  assert.equal(
    arbiter.evaluateSafety('clipboard_control', { action: 'read' }, 'read_only').allowed,
    true,
  );
  assert.equal(
    arbiter.evaluateSafety('clipboard_control', { action: 'write', text: 'hi' }, 'read_only').allowed,
    false,
  );
  assert.equal(
    arbiter.evaluateSafety('run_command', { command: 'dir' }, 'read_only').allowed,
    false,
  );

  // Under confirm_risky, safe commands run without confirmation; destructive ones require confirmation
  const safeCmd = arbiter.evaluateSafety('run_command', { command: 'Get-Process' });
  assert.equal(safeCmd.allowed, true);
  assert.equal(safeCmd.requiresConfirmation, false);

  const riskyCmd = arbiter.evaluateSafety('run_command', { command: 'reg delete HKCU\\Test' });
  assert.equal(riskyCmd.allowed, true);
  assert.equal(riskyCmd.requiresConfirmation, true);

  const delFile = arbiter.evaluateSafety('file_system', { action: 'delete', path: 'C:\\temp\\a.txt' });
  assert.equal(delFile.allowed, true);
  assert.equal(delFile.requiresConfirmation, true);
});



test('an unrelated MCP request cannot steal a lock or restart an aborted child', () => {
  const arbiter = new PriorityArbiter('confirm_risky', 'direct');
  const parent = arbiter.acquire({source:'mcp_host', taskGoal:'Batch'});
  const req = {source:'mcp_host' as const, taskGoal:'Action'};
  assert.throws(() => arbiter.acquire(req), /already running/);
  const child = arbiter.acquire({...req,parentTaskId:parent.taskId});
  assert.equal(child.signal, parent.signal);
  arbiter.abortActive();
  assert.ok(child.signal.aborted);
  assert.throws(() => arbiter.acquire({...req,parentTaskId:parent.taskId}), /no longer active/);
  assert.equal(arbiter.getState().activeController, 'idle');
});

test('guide and dry_run safety policies allow observation and tag mutating tools with modeAction', () => {
  const arbiter = new PriorityArbiter('guide', 'direct');
  assert.equal(arbiter.evaluateSafety('get_desktop_state', {}).modeAction, undefined);
  const guideClick = arbiter.evaluateSafety('desktop_action', { action: 'click', x: 100, y: 200 });
  assert.equal(guideClick.allowed, true);
  assert.equal(guideClick.requiresConfirmation, false);
  assert.equal(guideClick.modeAction, 'guide');

  arbiter.setSafetyPolicy('dry_run');
  assert.equal(arbiter.evaluateSafety('file_system', { action: 'read', path: 'README.md' }).modeAction, undefined);
  const dryWrite = arbiter.evaluateSafety('file_system', { action: 'write', path: 'a.txt', content: 'hi' });
  assert.equal(dryWrite.allowed, true);
  assert.equal(dryWrite.modeAction, 'dry_run');
  const dryShell = arbiter.evaluateSafety('run_command', { command: 'rm -rf /tmp/foo' });
  assert.equal(dryShell.allowed, true);
  assert.equal(dryShell.modeAction, 'dry_run');
});

test('dual-lane locking allows concurrent PC and Phone tasks and cross-lane parentTaskId re-entrancy', () => {
  const arbiter = new PriorityArbiter('full', 'direct');
  const pcLock = arbiter.acquire({ source: 'mcp_host', hostName: 'Codex', taskGoal: 'Build PC app', device: 'pc' });
  const phoneLock = arbiter.acquire({ source: 'text_chat', taskGoal: 'Open Spotify on phone', device: 'phone' });

  assert.equal(arbiter.getState().activeController, 'mcp_host');
  assert.equal(arbiter.getState().activePhoneController, 'text_chat');
  assert.notEqual(pcLock.taskId, phoneLock.taskId);

  // Cross-lane child re-entrancy works from either parent
  const childPhone = arbiter.acquire({
    source: 'mcp_host',
    taskGoal: 'Inspect phone screen',
    parentTaskId: pcLock.taskId,
    device: 'phone',
  });
  assert.equal(childPhone.signal, pcLock.signal);
  childPhone.release();

  // Emergency abort cancels BOTH lanes
  arbiter.abortActive('Emergency stop');
  assert.equal(pcLock.signal.aborted, true);
  assert.equal(phoneLock.signal.aborted, true);
  assert.equal(arbiter.getState().activeController, 'idle');
  assert.equal(arbiter.getState().activePhoneController, 'idle');
});

test('triggerHardStop halts both PC and Phone lanes', () => {
  const arbiter = new PriorityArbiter('full', 'direct');
  const pcLock = arbiter.acquire({ source: 'text_chat', taskGoal: 'PC task', device: 'pc' });
  const phoneLock = arbiter.acquire({ source: 'live_voice', taskGoal: 'Phone voice task', device: 'phone' });
  arbiter.triggerHardStop('Phone Orb long-press');
  assert.equal(pcLock.signal.aborted, true);
  assert.equal(phoneLock.signal.aborted, true);
  assert.equal(arbiter.getState().hardStopped, true);
  assert.throws(() => arbiter.acquire({ source: 'text_chat', taskGoal: 'retry', device: 'phone' }), /HARD_STOPPED/);
});


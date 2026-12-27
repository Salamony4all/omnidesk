import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractStepErrorDetail,
  findRetryPromptForBlock,
  formatChatTranscriptForCopy,
  formatDurationCompact,
  formatLiveActionLabel,
  groupTimelineMessages,
  isRecoverableFailureMessage,
  shouldRestoreUserCursor,
  upsertLiveAction,
} from './action-stream.ts';
import type { ChatStreamItem, LiveActionStep } from './types.ts';

test('formatLiveActionLabel creates concise human-readable action labels', () => {
  assert.equal(
    formatLiveActionLabel('desktop_action', { action: 'click', x: 435, y: 968 }),
    'Clicking (435, 968)',
  );
  assert.equal(
    formatLiveActionLabel('desktop_action', { action: 'hotkey', keys: 'Ctrl+Tab' }),
    'Pressing Ctrl+Tab',
  );
  assert.equal(
    formatLiveActionLabel('desktop_action', { action: 'focus_window', window_title: 'ChatGPT - Google Chrome' }),
    'Focusing "ChatGPT - Google Chrome"',
  );
  assert.equal(
    formatLiveActionLabel('desktop_action', { action: 'wait', wait_ms: 3000 }),
    'Waiting 3s',
  );
  assert.equal(
    formatLiveActionLabel('get_desktop_state', {}),
    'Inspecting screen',
  );
  assert.equal(
    formatLiveActionLabel('browser_cdp_control', { action: 'navigate', url: 'https://example.com' }),
    'Navigating to example.com',
  );
});

test('shouldRestoreUserCursor restores user cursor for click/scroll actions only when co-support is enabled', () => {
  assert.equal(shouldRestoreUserCursor('click', true), true);
  assert.equal(shouldRestoreUserCursor('double_click', true), true);
  assert.equal(shouldRestoreUserCursor('right_click', true), true);
  assert.equal(shouldRestoreUserCursor('scroll', true), true);
  assert.equal(shouldRestoreUserCursor('hover', true), false);
  assert.equal(shouldRestoreUserCursor('move', true), false);
  assert.equal(shouldRestoreUserCursor('drag', true), false);
  assert.equal(shouldRestoreUserCursor('click', false), false);
});

test('groupTimelineMessages collapses consecutive tool steps into step_group blocks between user and assistant replies', () => {
  const messages: ChatStreamItem[] = [
    {
      id: 'm1',
      timestamp: '2026-12-17T14:22:00.000Z',
      role: 'user',
      text: 'Check Claude and ChatGPT',
    },
    {
      id: 'm2',
      timestamp: '2026-12-17T14:22:01.000Z',
      role: 'assistant',
      text: 'Inspected desktop (5 open windows, 0 UI Automation elements).',
      toolCall: { name: 'get_desktop_state', args: {}, status: 'completed', durationMs: 1100 },
    },
    {
      id: 'm3',
      timestamp: '2026-12-17T14:22:03.000Z',
      role: 'assistant',
      text: 'Clicked at (435, 968)',
      toolCall: { name: 'desktop_action', args: { action: 'click', x: 435, y: 968 }, status: 'completed', durationMs: 420 },
    },
    {
      id: 'm4',
      timestamp: '2026-12-17T14:22:05.000Z',
      role: 'assistant',
      text: 'All checked and ready.',
    },
  ];

  const blocks = groupTimelineMessages(messages);
  assert.equal(blocks.length, 3);
  assert.equal(blocks[0].kind, 'message');
  assert.equal(blocks[1].kind, 'step_group');
  if (blocks[1].kind === 'step_group') {
    assert.equal(blocks[1].items.length, 2);
    assert.equal(blocks[1].totalDurationMs, 1520);
    assert.equal(blocks[1].hasError, false);
    assert.equal(blocks[1].latestSummary, 'Clicked at (435, 968)');
  }
  assert.equal(blocks[2].kind, 'message');
  if (blocks[2].kind === 'message') {
    assert.equal(blocks[2].item.text, 'All checked and ready.');
  }
});

test('upsertLiveAction updates running actions in place and caps history length', () => {
  let list: LiveActionStep[] = [];
  list = upsertLiveAction(list, {
    id: 'act_1',
    toolName: 'desktop_action',
    label: 'Clicking (100, 200)',
    status: 'running',
    startedAt: '2026-12-17T14:22:00.000Z',
  }, 3);
  assert.equal(list.length, 1);
  assert.equal(list[0].status, 'running');

  list = upsertLiveAction(list, {
    id: 'act_1',
    toolName: 'desktop_action',
    label: 'Clicked at (100, 200)',
    status: 'completed',
    durationMs: 250,
    startedAt: '2026-12-17T14:22:00.000Z',
  }, 3);
  assert.equal(list.length, 1);
  assert.equal(list[0].status, 'completed');
  assert.equal(list[0].durationMs, 250);
  assert.equal(formatDurationCompact(250), '250ms');
  assert.equal(formatDurationCompact(2450), '2.5s');
});

test('extractStepErrorDetail, isRecoverableFailureMessage, and findRetryPromptForBlock power inline error details and one-click retry', () => {
  const messages: ChatStreamItem[] = [
    {
      id: 'u1',
      timestamp: '2026-12-20T12:23:35.000Z',
      role: 'user',
      text: 'open excel and create a table with nice format for monthly expenses of 1000 omr',
    },
    {
      id: 'a1',
      timestamp: '2026-12-20T12:24:01.000Z',
      role: 'assistant',
      text: 'Temporary Google API connection error on "gemini-3.5-flash". Please try again or switch models.',
    },
    {
      id: 'u2',
      timestamp: '2026-12-20T12:24:23.000Z',
      role: 'user',
      text: 'continue',
    },
    {
      id: 's1',
      timestamp: '2026-12-20T12:25:10.000Z',
      role: 'assistant',
      text: 'Command exited with code 1 (282ms) — python is not recognized.',
      toolCall: {
        name: 'run_command',
        args: { command: 'python make_excel.py' },
        status: 'error',
        durationMs: 282,
        result: {
          ok: false,
          exitCode: 1,
          stderr: "python : The term 'python' is not recognized.",
          error: "python : The term 'python' is not recognized.",
        },
      },
    },
    {
      id: 'a2',
      timestamp: '2026-12-20T12:25:14.000Z',
      role: 'assistant',
      text: 'Stopped automatically to prevent an infinite loop: Stopped after 5 consecutive failing tool steps.',
    },
  ];

  const blocks = groupTimelineMessages(messages);
  assert.equal(blocks.length, 5);

  // Step group captures failedStepCount + structured latestError
  const stepBlock = blocks[3];
  assert.equal(stepBlock.kind, 'step_group');
  if (stepBlock.kind === 'step_group') {
    assert.equal(stepBlock.hasError, true);
    assert.equal(stepBlock.failedStepCount, 1);
    assert.equal(stepBlock.latestError?.toolName, 'run_command');
    assert.equal(stepBlock.latestError?.exitCode, 1);
    assert.equal(stepBlock.latestError?.command, 'python make_excel.py');
    assert.match(stepBlock.latestError?.stderr ?? '', /not recognized/);
  }

  // extractStepErrorDetail returns null for non-failing steps
  assert.equal(extractStepErrorDetail(messages[0]), null);
  assert.ok(extractStepErrorDetail(messages[3]));

  // Recoverable failure classification matches errors & ignores normal replies
  assert.equal(isRecoverableFailureMessage(messages[1]), true);
  assert.equal(isRecoverableFailureMessage(messages[4]), true);
  assert.equal(isRecoverableFailureMessage(messages[0]), false);
  assert.equal(
    isRecoverableFailureMessage({
      id: 'ok1',
      timestamp: '2026-12-20T12:26:00.000Z',
      role: 'assistant',
      text: 'Created your formatted Excel sheet.',
    }),
    false,
  );

  // findRetryPromptForBlock skips trivial "continue" to recover the real original task prompt
  assert.equal(
    findRetryPromptForBlock(blocks, 4),
    'open excel and create a table with nice format for monthly expenses of 1000 omr',
  );
  assert.equal(
    findRetryPromptForBlock(blocks, 1),
    'open excel and create a table with nice format for monthly expenses of 1000 omr',
  );

  const transcript = formatChatTranscriptForCopy(messages, 'Monthly Budget');
  assert.match(transcript, /^# Monthly Budget/);
  assert.match(transcript, /You \(12:23:35\):/);
  assert.match(transcript, /Step \(run_command · FAILED\):/);
  assert.match(transcript, /Command: python make_excel\.py/);
  assert.match(transcript, /Error: python : The term 'python' is not recognized/);
  assert.match(transcript, /OmniDesk \(12:25:14\):/);
});

test('formatLiveActionLabel formats phone actions and upsertLiveAction preserves device tag', () => {
  assert.equal(formatLiveActionLabel('android_phone_screen', {}), 'Inspecting phone screen');
  assert.equal(
    formatLiveActionLabel('android_phone_action', { action: 'launch_app', text: 'Spotify' }),
    'Opening "Spotify"',
  );
  assert.equal(
    formatLiveActionLabel('android_phone_action', { action: 'scroll', direction: 'down' }),
    'Scrolling phone down',
  );
  assert.equal(
    formatLiveActionLabel('android_phone_action', { action: 'key', key: 'home' }),
    'Pressing HOME',
  );
  assert.equal(
    formatLiveActionLabel('android_phone_action', { action: 'open_url', url: 'https://example.com' }),
    'Opening example.com',
  );
  assert.equal(formatLiveActionLabel('switch_control_target', { target: 'phone' }), 'Switching to Phone');

  const steps = upsertLiveAction([], {
    id: 'ph_1',
    toolName: 'android_phone_action',
    label: 'Opening "Spotify"',
    status: 'running',
    device: 'phone',
    startedAt: '2026-12-27T08:00:00.000Z',
  });
  assert.equal(steps[0].device, 'phone');
});

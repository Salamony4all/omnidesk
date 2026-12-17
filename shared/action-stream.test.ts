import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatDurationCompact,
  formatLiveActionLabel,
  groupTimelineMessages,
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

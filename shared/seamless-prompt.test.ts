import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createOptimisticUserMessage,
  isOptimisticMessageId,
  isRecoverableRemotePromptError,
  mergeIncomingMessage,
  removeOptimisticMessage,
  resolveRestoredDraft,
} from './seamless-prompt';
import type { ChatStreamItem } from './types';

test('optimistic user message replaces cleanly when matching server echo arrives', () => {
  const now = 1_750_000_000_000;
  const opt = createOptimisticUserMessage('  Open Spotify  ', undefined, now);
  assert.equal(isOptimisticMessageId(opt.id), true);
  assert.equal(opt.text, 'Open Spotify');

  const serverEcho: ChatStreamItem = {
    id: 'msg_server_1',
    timestamp: new Date(now + 120).toISOString(),
    role: 'user',
    text: 'Open Spotify',
  };

  const merged = mergeIncomingMessage([opt], serverEcho);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, 'msg_server_1');
  assert.equal(isOptimisticMessageId(merged[0].id), false);

  // Duplicate server event with same ID is ignored
  const mergedAgain = mergeIncomingMessage(merged, serverEcho);
  assert.equal(mergedAgain.length, 1);
});

test('mergeIncomingMessage preserves distinct consecutive identical prompts after echo settles', () => {
  const now = 1_750_000_000_000;
  const settled: ChatStreamItem = {
    id: 'msg_server_1',
    timestamp: new Date(now).toISOString(),
    role: 'user',
    text: 'Hi',
  };
  const secondEcho: ChatStreamItem = {
    id: 'msg_server_2',
    timestamp: new Date(now + 2000).toISOString(),
    role: 'user',
    text: 'Hi',
  };

  const merged = mergeIncomingMessage([settled], secondEcho);
  assert.equal(merged.length, 2);
  assert.equal(merged[1].id, 'msg_server_2');
});

test('removeOptimisticMessage removes only the failed optimistic bubble', () => {
  const real: ChatStreamItem = {
    id: 'msg_1',
    timestamp: new Date().toISOString(),
    role: 'assistant',
    text: 'Hello',
  };
  const opt = createOptimisticUserMessage('Play music');
  const next = removeOptimisticMessage([real, opt], opt.id);
  assert.deepEqual(next, [real]);
});

test('isRecoverableRemotePromptError detects transient auth and transport drops only', () => {
  assert.equal(isRecoverableRemotePromptError(401, 'Unauthorized'), true);
  assert.equal(isRecoverableRemotePromptError(502, 'Bad Gateway'), true);
  assert.equal(isRecoverableRemotePromptError(503, 'Unavailable'), true);
  assert.equal(isRecoverableRemotePromptError(null, 'TypeError: Failed to fetch'), true);
  assert.equal(isRecoverableRemotePromptError(400, 'Invalid prompt'), false);
  assert.equal(isRecoverableRemotePromptError(429, 'Quota exceeded'), false);
});

test('resolveRestoredDraft restores failed prompt only when composer is empty', () => {
  assert.equal(resolveRestoredDraft('', 'Play music'), 'Play music');
  assert.equal(resolveRestoredDraft('   ', 'Play music'), 'Play music');
  assert.equal(resolveRestoredDraft('New prompt already typed', 'Play music'), 'New prompt already typed');
});

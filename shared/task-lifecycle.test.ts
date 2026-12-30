import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveConsoleCapsuleVisibility,
  resolveRunningModelLabel,
  shouldAutoRestoreConsoleOnTaskEnd,
  shouldReturnToPhoneAppOnTaskEnd,
} from './task-lifecycle';

test('auto-restores full console after completion or failure when task minimized it', () => {
  assert.equal(
    shouldAutoRestoreConsoleOnTaskEnd({ phase: 'completed', wasMinimizedForTask: true }),
    true,
  );
  assert.equal(
    shouldAutoRestoreConsoleOnTaskEnd({ phase: 'failed', wasMinimizedForTask: true }),
    true,
  );
  assert.equal(
    shouldAutoRestoreConsoleOnTaskEnd({ phase: 'completed', wasMinimizedForTask: false }),
    false,
  );
  assert.equal(
    shouldAutoRestoreConsoleOnTaskEnd({
      phase: 'completed',
      wasMinimizedForTask: true,
      userAborted: true,
    }),
    false,
  );
});

test('returns to Omni Phone app after phone task completes or fails while backgrounded', () => {
  assert.equal(
    shouldReturnToPhoneAppOnTaskEnd({
      phase: 'completed',
      phoneActionRan: true,
      isActivityResumed: false,
    }),
    true,
  );
  assert.equal(
    shouldReturnToPhoneAppOnTaskEnd({
      phase: 'failed',
      phoneActionRan: true,
      isActivityResumed: false,
    }),
    true,
  );
  assert.equal(
    shouldReturnToPhoneAppOnTaskEnd({
      phase: 'completed',
      phoneActionRan: false,
      isActivityResumed: false,
    }),
    false,
  );
  assert.equal(
    shouldReturnToPhoneAppOnTaskEnd({
      phase: 'completed',
      phoneActionRan: true,
      isActivityResumed: true,
    }),
    false,
  );
});

test('resolves active running model label preferring live model when live voice is active', () => {
  assert.equal(
    resolveRunningModelLabel({
      liveActive: true,
      liveModel: 'gemini-4-live',
      activeModel: 'gemini-2.5-flash',
    }),
    'gemini-4-live',
  );
  assert.equal(
    resolveRunningModelLabel({
      liveActive: false,
      liveModel: 'gemini-4-live',
      activeModel: 'gemini-2.5-flash',
    }),
    'gemini-2.5-flash',
  );
  assert.equal(
    resolveRunningModelLabel({ liveActive: false, activeModel: '' }),
    'gemini-2.5-flash',
  );
});

test('enforces strict mutual exclusivity between console and floating capsule', () => {
  assert.deepEqual(resolveConsoleCapsuleVisibility(true), {
    showConsole: true,
    showCapsule: false,
  });
  assert.deepEqual(resolveConsoleCapsuleVisibility(false), {
    showConsole: false,
    showCapsule: true,
  });
});


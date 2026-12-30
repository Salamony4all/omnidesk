import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDefaultLiveQuotaState,
  formatLiveQuotaErrorMessage,
  getLiveQuotaSnapshot,
  isLiveQuotaError,
  markLiveModelQuotaExhausted,
  recordLiveSessionStart,
  recordLiveUsageSeconds,
  resetLiveQuotaState,
  shouldUseSilentLiveForTypedChat,
} from './live-quota.ts';

test('isLiveQuotaError detects 1011 / 429 quota failures and formats without truncation', () => {
  const raw =
    'Gemini Live setup closed (1011): You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: h';
  assert.equal(isLiveQuotaError(raw), true);

  const formatted = formatLiveQuotaErrorMessage('gemini-4-live', raw, 'free');
  assert.match(formatted, /free-tier quota reached/i);
  assert.doesNotMatch(formatted, /head to: h/i);
});

test('Live 4 quota meter tracks usage, low threshold, exhaustion cooldown, and daily rollover', () => {
  const day1 = Date.UTC(2026, 11, 29, 10, 0, 0);
  let state = createDefaultLiveQuotaState(day1, 'free');
  let snap = getLiveQuotaSnapshot(state, 'gemini-4-live', day1);
  assert.equal(snap.status, 'ok');
  assert.equal(snap.remainingMinutes, 15);
  assert.equal(snap.remainingPercent, 100);

  // Use 12.5 minutes -> low warning
  state = recordLiveSessionStart(state, 'gemini-4-live', day1);
  state = recordLiveUsageSeconds(state, 750, day1 + 750_000);
  snap = getLiveQuotaSnapshot(state, 'gemini-4-live', day1 + 750_000);
  assert.equal(snap.status, 'low');
  assert.equal(snap.usedMinutes, 12.5);
  assert.equal(snap.remainingMinutes, 2.5);

  // Hit 1011 quota error -> exhausted with cooldown
  state = markLiveModelQuotaExhausted(
    state,
    'gemini-4-live',
    'Gemini Live setup closed (1011): You exceeded your current quota',
    day1 + 760_000,
    10 * 60_000,
  );
  snap = getLiveQuotaSnapshot(state, 'gemini-4-live', day1 + 760_000);
  assert.equal(snap.status, 'exhausted');
  assert.equal(snap.modelExhausted, true);
  assert.equal(snap.cooldownRemainingSec, 600);

  // Manual reset clears usage and exhaustion
  const reset = resetLiveQuotaState(state, day1 + 770_000);
  const resetSnap = getLiveQuotaSnapshot(reset, 'gemini-4-live', day1 + 770_000);
  assert.equal(resetSnap.status, 'ok');
  assert.equal(resetSnap.usedMinutes, 0);
  assert.equal(resetSnap.modelExhausted, false);

  // Next UTC day automatically resets daily usage
  const day2 = Date.UTC(2026, 11, 30, 0, 5, 0);
  const nextDaySnap = getLiveQuotaSnapshot(state, 'gemini-4-live', day2);
  assert.equal(nextDaySnap.status, 'ok');
  assert.equal(nextDaySnap.sessionsToday, 0);
  assert.equal(nextDaySnap.modelExhausted, false);
});

test('shouldUseSilentLiveForTypedChat protects Free-tier Live 4 voice credits while allowing active voice sessions and billed keys', () => {
  const now = Date.UTC(2026, 11, 29, 12, 0, 0);
  const freeOk = getLiveQuotaSnapshot(createDefaultLiveQuotaState(now, 'free'), 'gemini-4-live', now);
  const billedOk = getLiveQuotaSnapshot(createDefaultLiveQuotaState(now, 'billed'), 'gemini-4-live', now);
  const billedExhausted = getLiveQuotaSnapshot(
    markLiveModelQuotaExhausted(
      createDefaultLiveQuotaState(now, 'billed'),
      'gemini-4-live',
      '1011 quota exceeded',
      now,
    ),
    'gemini-4-live',
    now,
  );

  // Free tier preserves Live 4 voice quota on typed chat
  assert.equal(
    shouldUseSilentLiveForTypedChat({
      quota: freeOk,
      liveOnlyEnabled: true,
      hasActiveVoiceSession: false,
    }),
    false,
  );

  // Active voice session still routes typed text into itself muted
  assert.equal(
    shouldUseSilentLiveForTypedChat({
      quota: freeOk,
      liveOnlyEnabled: true,
      hasActiveVoiceSession: true,
    }),
    true,
  );

  // Billed key with healthy quota allows silent Live text in Live Only mode
  assert.equal(
    shouldUseSilentLiveForTypedChat({
      quota: billedOk,
      liveOnlyEnabled: true,
      hasActiveVoiceSession: false,
    }),
    true,
  );

  // Exhausted quota always falls back to REST chat model
  assert.equal(
    shouldUseSilentLiveForTypedChat({
      quota: billedExhausted,
      liveOnlyEnabled: true,
      hasActiveVoiceSession: false,
    }),
    false,
  );
});

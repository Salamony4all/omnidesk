import test from 'node:test';
import assert from 'node:assert/strict';
import { IdempotencyStore, hashIdempotencyBody } from './idempotency-store.ts';
import { InterruptedActionStore } from './interrupted-action.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('the same idempotency key replays the first result and rejects a changed body', () => {
  const store = new IdempotencyStore();
  const hash = hashIdempotencyBody('smart_click', { label: 'Save', idempotency_key: 'k1' });
  store.rememberCompleted('host', 'k1', hash, { ok: true, summary: 'clicked' });
  const replay = store.lookup('host', 'k1', hash);
  assert.equal(replay?.status, 'completed');
  assert.deepEqual(replay?.result, { ok: true, summary: 'clicked' });
  const other = hashIdempotencyBody('smart_click', { label: 'Cancel', idempotency_key: 'k1' });
  assert.throws(() => store.lookup('host', 'k1', other), /idempotency_conflict/);
});

test('an interrupted mutation stays blocked until it is confirmed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omnidesk-interrupt-'));
  const store = new InterruptedActionStore(dir);
  store.begin('smart_click', 'Click Save');
  const reloaded = new InterruptedActionStore(dir);
  assert.equal(reloaded.current()?.status, 'unknown');
  assert.throws(() => reloaded.assertClearForMutation(), /confirm_interrupted_action/);
  reloaded.clear();
  assert.equal(reloaded.current(), null);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SettingsStore } from './settings-store.ts';

test('SettingsStore defaults planToolEnabled to true and persists false', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omnidesk-settings-'));
  try {
    const store = new SettingsStore(dir);
    assert.equal(store.get().planToolEnabled, true);

    store.update({ planToolEnabled: false });
    assert.equal(new SettingsStore(dir).get().planToolEnabled, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
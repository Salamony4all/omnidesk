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

test('SettingsStore defaults liveAutoDelegate to false (Live Only) and persists changes + customAutomations', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omnidesk-settings-'));
  try {
    const store = new SettingsStore(dir);
    assert.equal(store.get().voice.liveAutoDelegate, false);
    assert.deepEqual(store.get().customAutomations, []);

    store.update({
      voice: { ...store.get().voice, liveAutoDelegate: true },
      customAutomations: [
        {
          id: 'play_yt',
          name: 'Play YT Music',
          enabled: true,
          triggers: ['play music', 'Play Music'],
          steps: [
            {
              id: 's1',
              kind: 'phone_tap_shortcut',
              value: 'YT Music',
              browser: 'brave',
              fallbackUrl: 'https://music.youtube.com',
            },
          ],
        },
      ],
    });

    const hybrid = new SettingsStore(dir).get();
    assert.equal(hybrid.voice.liveAutoDelegate, true);

    store.update({
      voice: { ...hybrid.voice, liveAutoDelegate: false },
    });

    const reloaded = new SettingsStore(dir).get();
    assert.equal(reloaded.voice.liveAutoDelegate, false);
    assert.equal(reloaded.voice.liveThinkingLevel, 'minimal');
    assert.equal(reloaded.voice.liveGoogleSearch, true);
    assert.equal(reloaded.voice.liveProactiveVideo, false);
    assert.equal(reloaded.voice.liveHistorySeeding, true);
    assert.equal(reloaded.customAutomations?.length, 1);
    assert.deepEqual(reloaded.customAutomations?.[0].triggers, ['play music']);
    assert.equal(reloaded.customAutomations?.[0].steps[0].browser, 'brave');

    store.update({
      voice: {
        ...reloaded.voice,
        liveThinkingLevel: 'high',
        liveGoogleSearch: false,
        liveProactiveVideo: true,
        liveHistorySeeding: false,
      },
    });
    const reloadedAdvanced = new SettingsStore(dir).get();
    assert.equal(reloadedAdvanced.voice.liveThinkingLevel, 'high');
    assert.equal(reloadedAdvanced.voice.liveGoogleSearch, false);
    assert.equal(reloadedAdvanced.voice.liveProactiveVideo, true);
    assert.equal(reloadedAdvanced.voice.liveHistorySeeding, false);

    // Partial update without customAutomations preserves existing automations
    store.update({ maxSteps: 25 });
    assert.equal(new SettingsStore(dir).get().customAutomations?.length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('SettingsStore migrates legacy bare "Play" trigger while keeping steps intact', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omnidesk-settings-mig-'));
  try {
    fs.writeFileSync(
      path.join(dir, 'settings.json'),
      JSON.stringify({
        customAutomations: [
          {
            id: 'auto_my699gwz_4z0e',
            name: 'Play YT Music (Phone Brave Shortcut)',
            enabled: true,
            triggers: ['Play', 'play music', 'play yt music'],
            steps: [{ id: 's1', kind: 'phone_tap_shortcut', value: 'YT Music' }],
          },
        ],
      }),
      'utf8',
    );
    const loaded = new SettingsStore(dir).get();
    assert.deepEqual(loaded.customAutomations?.[0].triggers, ['play music', 'play yt music']);
    assert.equal(loaded.customAutomations?.[0].steps.length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
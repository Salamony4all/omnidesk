import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CUSTOM_AUTOMATION_PRESETS,
  describeCustomAutomationStep,
  findCustomAutomationByNameOrId,
  isPhoneOnlyAutomation,
  mapMediaActionToAndroidKey,
  mapMediaActionToWindowsHotkey,
  matchCustomAutomation,
  normalizeMediaControlAction,
  sanitizeCustomAutomations,
} from './custom-automations.ts';
import type { CustomAutomation } from './types.ts';

test('sanitizeCustomAutomations validates kinds, clamps numbers, and deduplicates triggers', () => {
  const sanitized = sanitizeCustomAutomations([
    {
      id: 'yt music!',
      name: 'Play YT Music',
      enabled: true,
      triggers: ['Play Music', 'play music', '  ', 'open yt music'],
      steps: [
        { id: 's1', kind: 'phone_tap_shortcut', value: 'YT Music', browser: 'brave', fallbackUrl: 'https://music.youtube.com' },
        { id: 's2', kind: 'invalid_kind', value: 'ignored' },
        { id: 's3', kind: 'wait', waitMs: 999999 },
        { id: 's4', kind: 'phone_tap', x: -50, y: 1500 },
      ],
    },
    { name: '' },
  ]);

  assert.equal(sanitized.length, 1);
  assert.equal(sanitized[0].id, 'yt_music_');
  assert.deepEqual(sanitized[0].triggers, ['Play Music', 'open yt music']);
  assert.equal(sanitized[0].steps.length, 3);
  assert.equal(sanitized[0].steps[1].waitMs, 30_000);
  assert.equal(sanitized[0].steps[2].x, 0);
  assert.equal(sanitized[0].steps[2].y, 1000);
});

test('matchCustomAutomation handles wake words, trailing device phrases, disabled actions, and priority', () => {
  const automations: CustomAutomation[] = [
    {
      id: 'auto_music',
      name: 'Play Music',
      enabled: true,
      triggers: ['play music', 'music'],
      steps: [{ id: 's1', kind: 'phone_tap_shortcut', value: 'YT Music' }],
    },
    {
      id: 'auto_music_pc',
      name: 'Play Music on PC',
      enabled: true,
      triggers: ['play music in brave'],
      steps: [{ id: 's1', kind: 'pc_open_url', url: 'https://music.youtube.com', browser: 'brave' }],
    },
    {
      id: 'auto_disabled',
      name: 'Disabled Action',
      enabled: false,
      triggers: ['disabled trigger'],
      steps: [{ id: 's1', kind: 'phone_key', value: 'HOME' }],
    },
  ];

  assert.equal(matchCustomAutomation('Hey Omni, play music!', automations)?.id, 'auto_music');
  assert.equal(matchCustomAutomation('play music on my phone please', automations)?.id, 'auto_music');
  assert.equal(matchCustomAutomation('music', automations)?.id, 'auto_music');
  // Single-word trigger must not hijack unrelated sentences
  assert.equal(matchCustomAutomation('what music app is installed', automations), null);
  // Longest multi-word match wins
  assert.equal(matchCustomAutomation('can you play music in brave', automations)?.id, 'auto_music_pc');
  // Disabled action is ignored
  assert.equal(matchCustomAutomation('disabled trigger', automations), null);
});

test('findCustomAutomationByNameOrId, isPhoneOnlyAutomation, and presets work cleanly', () => {
  const presets = sanitizeCustomAutomations(CUSTOM_AUTOMATION_PRESETS);
  assert.equal(presets.length, 5);
  assert.equal(isPhoneOnlyAutomation(presets[0]), true);
  assert.equal(isPhoneOnlyAutomation(presets[1]), true);
  assert.equal(isPhoneOnlyAutomation(presets[2]), false);
  assert.equal(isPhoneOnlyAutomation(presets[3]), true);
  assert.equal(isPhoneOnlyAutomation(presets[4]), true);

  assert.equal(findCustomAutomationByNameOrId('play yt music', presets)?.name, 'Play YT Music (Phone Brave Shortcut)');
  assert.equal(findCustomAutomationByNameOrId(presets[2].id, presets)?.name, 'Play YT Music in Brave (PC)');
  assert.equal(findCustomAutomationByNameOrId('skip song', presets)?.name, 'Next Song (Phone Media)');
});

test('media action helpers normalize, map to Android/Windows keys, and sanitize media steps', () => {
  assert.equal(normalizeMediaControlAction('play pause'), 'play_pause');
  assert.equal(normalizeMediaControlAction('skip'), 'next');
  assert.equal(normalizeMediaControlAction('prev'), 'previous');
  assert.equal(normalizeMediaControlAction('mute'), 'volume_mute');
  assert.equal(normalizeMediaControlAction('unknown_action'), null);

  assert.equal(mapMediaActionToAndroidKey('play_pause'), 'MEDIA_PLAY_PAUSE');
  assert.equal(mapMediaActionToAndroidKey('next'), 'MEDIA_NEXT');
  assert.equal(mapMediaActionToAndroidKey('previous'), 'MEDIA_PREVIOUS');
  assert.equal(mapMediaActionToAndroidKey('volume_mute'), 'VOLUME_MUTE');

  assert.equal(mapMediaActionToWindowsHotkey('play_pause'), 'MediaPlayPause');
  assert.equal(mapMediaActionToWindowsHotkey('next'), 'MediaNextTrack');
  assert.equal(mapMediaActionToWindowsHotkey('previous'), 'MediaPreviousTrack');
  assert.equal(mapMediaActionToWindowsHotkey('volume_mute'), 'VolumeMute');

  const sanitized = sanitizeCustomAutomations([
    {
      id: 'media_routine',
      name: 'Media Test',
      enabled: true,
      triggers: ['skip'],
      steps: [
        { id: 'm1', kind: 'phone_media', value: 'next' },
        { id: 'm2', kind: 'pc_media', value: 'play_pause' },
      ],
    },
  ]);
  assert.equal(sanitized[0].steps.length, 2);
  assert.match(describeCustomAutomationStep(sanitized[0].steps[0]), /Phone: media Next Track/);
  assert.match(describeCustomAutomationStep(sanitized[0].steps[1]), /PC: media Play \/ Pause/);
});

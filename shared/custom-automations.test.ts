import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CUSTOM_AUTOMATION_PRESETS,
  describeCustomAutomationStep,
  detectExplicitUtteranceDevice,
  findCustomAutomationByNameOrId,
  findEmbeddedPlayMusicAutomation,
  getAutomationTargetDevice,
  isPcOnlyAutomation,
  isPhoneOnlyAutomation,
  mapMediaActionToAndroidKey,
  mapMediaActionToWindowsHotkey,
  matchCustomAutomation,
  matchQuickMediaCommand,
  migrateLegacyCustomAutomations,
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
  // Exact full-phrase matching prevents substring hijacking
  assert.equal(matchCustomAutomation('play music in brave', automations)?.id, 'auto_music_pc');
  assert.equal(matchCustomAutomation('play music on Spotify', automations), null);
  assert.equal(matchCustomAutomation('Play music on my PC', automations), null);
  assert.equal(matchCustomAutomation('play music', automations, { targetDevice: 'pc' }), null);
  assert.equal(matchCustomAutomation('play music', automations, { targetDevice: 'phone' })?.id, 'auto_music');
  // Disabled action is ignored
  assert.equal(matchCustomAutomation('disabled trigger', automations), null);
});

test('strict device isolation and migrateLegacyCustomAutomations prevent rogue Play trigger hijacks', () => {
  const legacy: CustomAutomation[] = [
    {
      id: 'auto_my699gwz_4z0e',
      name: 'Play YT Music (Phone Brave Shortcut)',
      enabled: true,
      triggers: ['Play', 'play music', 'play yt music', 'open yt music'],
      steps: [
        { id: 's1', kind: 'phone_tap_shortcut', value: 'YT Music', browser: 'brave_beta' },
        { id: 's2', kind: 'wait', waitMs: 5000 },
        { id: 's3', kind: 'phone_tap', value: 'Play all' },
      ],
    },
  ];
  assert.equal(getAutomationTargetDevice(legacy[0]), 'phone');
  assert.equal(isPcOnlyAutomation(legacy[0]), false);
  assert.equal(detectExplicitUtteranceDevice('Play music on my PC'), 'pc');
  assert.equal(detectExplicitUtteranceDevice('Play music on my phone'), 'phone');
  assert.equal(matchCustomAutomation('Play music on my PC', legacy, { targetDevice: 'pc' }), null);
  assert.equal(matchCustomAutomation('play music', legacy, { targetDevice: 'pc' }), null);
  assert.equal(matchCustomAutomation('play music on my phone', legacy, { targetDevice: 'phone' })?.id, 'auto_my699gwz_4z0e');
  assert.equal(matchCustomAutomation('play music on Spotify', legacy, { targetDevice: 'phone' }), null);

  const migrated = migrateLegacyCustomAutomations(legacy);
  assert.equal(migrated.changed, true);
  assert.deepEqual(migrated.automations[0].triggers, ['play music', 'play yt music', 'open yt music']);
  assert.equal(migrated.automations[0].steps.length, 3);
  assert.equal(matchCustomAutomation('play', migrated.automations, { targetDevice: 'phone' }), null);

  // If removing "Play" would leave no triggers, fall back to automation name
  const onlyPlay: CustomAutomation[] = [
    { id: 'only_play', name: 'YT Shortcut', enabled: true, triggers: ['Play'], steps: legacy[0].steps },
  ];
  const migratedOnly = migrateLegacyCustomAutomations(onlyPlay);
  assert.deepEqual(migratedOnly.automations[0].triggers, ['YT Shortcut']);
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

test('matchQuickMediaCommand leaves "play music" to Live AI / embedded Play button while keeping transport commands', () => {
  assert.equal(matchQuickMediaCommand('play music'), null);
  assert.equal(matchQuickMediaCommand('Hey Omni, play music on my PC!'), null);
  assert.equal(matchQuickMediaCommand('play music on my phone please'), null);
  assert.equal(matchQuickMediaCommand('pause music')?.action, 'pause');
  assert.equal(matchQuickMediaCommand('resume music')?.action, 'play_pause');
  assert.equal(matchQuickMediaCommand('play pause')?.action, 'play_pause');
  assert.equal(matchQuickMediaCommand('next song')?.action, 'next');
  assert.equal(matchQuickMediaCommand('volume up')?.action, 'volume_up');

  // Named song/app requests must NOT be hijacked by generic media control
  assert.equal(matchQuickMediaCommand('play jazz on Spotify'), null);
  assert.equal(matchQuickMediaCommand('play Allem Alby on YouTube Music'), null);
  assert.equal(matchQuickMediaCommand('what music app is installed'), null);
});

test('findEmbeddedPlayMusicAutomation picks real launch/URL music workflows and skips pure media toggles', () => {
  const autos: CustomAutomation[] = [
    {
      id: 'pure_toggle',
      name: 'Play / Pause Music',
      enabled: true,
      triggers: ['play music'],
      steps: [{ id: 's1', kind: 'phone_media', value: 'play_pause' }],
    },
    {
      id: 'phone_yt',
      name: 'Play YT Music (Phone)',
      enabled: true,
      triggers: ['play yt music'],
      steps: [{ id: 's1', kind: 'phone_open_url', url: 'https://music.youtube.com', browser: 'brave' }],
    },
    {
      id: 'pc_yt',
      name: 'Play YT Music (PC)',
      enabled: true,
      triggers: ['play music on pc'],
      steps: [{ id: 's1', kind: 'pc_open_url', url: 'https://music.youtube.com', browser: 'brave' }],
    },
  ];
  assert.equal(findEmbeddedPlayMusicAutomation(autos, 'phone')?.id, 'phone_yt');
  assert.equal(findEmbeddedPlayMusicAutomation(autos, 'pc')?.id, 'pc_yt');
  assert.equal(findEmbeddedPlayMusicAutomation([autos[0]], 'phone'), null);
});

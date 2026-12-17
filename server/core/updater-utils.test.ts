import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compareSemver,
  formatReleaseNotes,
  isVersionNewer,
  normalizeVersionTag,
  selectReleaseForChannel,
} from './updater-utils';

test('normalizeVersionTag strips leading v and whitespace', () => {
  assert.equal(normalizeVersionTag(' v1.2.3 '), '1.2.3');
  assert.equal(normalizeVersionTag('V2.0.0-beta.1'), '2.0.0-beta.1');
});

test('isVersionNewer accurately compares stable and prerelease semver versions', () => {
  assert.equal(isVersionNewer('1.2.1', '1.2.0'), true);
  assert.equal(isVersionNewer('v1.3.0', '1.2.9'), true);
  assert.equal(isVersionNewer('2.0.0', '1.9.9'), true);
  assert.equal(isVersionNewer('1.2.0', '1.2.0'), false);
  assert.equal(isVersionNewer('1.1.9', '1.2.0'), false);
  assert.equal(isVersionNewer('1.3.0-beta.1', '1.2.0'), true);
  assert.equal(isVersionNewer('1.2.0', '1.2.0-beta.1'), true);
  assert.equal(isVersionNewer('1.2.0-beta.1', '1.2.0'), false);
  assert.equal(compareSemver('1.2.0-beta.2', '1.2.0-beta.1') > 0, true);
});

test('selectReleaseForChannel respects stable vs beta channels and skips drafts', () => {
  const releases = [
    { tag_name: 'v1.4.0-alpha.1', draft: true, prerelease: true },
    { tag_name: 'v1.3.0-beta.1', draft: false, prerelease: true },
    { tag_name: 'v1.2.1', draft: false, prerelease: false },
    { tag_name: 'v1.1.0', draft: false, prerelease: false },
  ];

  const stable = selectReleaseForChannel(releases, 'stable');
  assert.equal(stable?.tag_name, 'v1.2.1');

  const beta = selectReleaseForChannel(releases, 'beta');
  assert.equal(beta?.tag_name, 'v1.3.0-beta.1');
});

test('formatReleaseNotes normalizes strings, HTML tags, arrays, and fallbacks', () => {
  assert.equal(
    formatReleaseNotes('<p>Fixed <b>installer</b> path</p>', 'fallback'),
    'Fixed installer path',
  );
  assert.equal(
    formatReleaseNotes(
      [
        { version: '1.2.1', note: 'Patched updater' },
        { version: '1.2.2', note: 'Added tray fix' },
      ],
      'fallback',
    ),
    'v1.2.1: Patched updater · v1.2.2: Added tray fix',
  );
  assert.equal(formatReleaseNotes('', 'fallback'), 'fallback');
  assert.equal(formatReleaseNotes(null, 'fallback'), 'fallback');
});

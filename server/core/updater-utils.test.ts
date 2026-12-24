import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compareSemver,
  DEFAULT_UPDATE_RECHECK_INTERVAL_MS,
  formatReleaseNotes,
  isVersionNewer,
  normalizeVersionTag,
  selectReleaseForChannel,
  shouldTriggerStartupUpdateCheck,
  decideAutomaticUpdate,
} from './updater-utils';
import {
  getUpdateBannerDismissKey,
  getUpdateBannerInfo,
  shouldShowUpdateBanner,
} from '../../shared/updater-ui';
import type { UpdateState } from '../../shared/types';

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

test('formatReleaseNotes keeps a short What\'s new and drops prior release history', () => {
  assert.equal(
    formatReleaseNotes('<p>Fixed <b>installer</b> path</p>', 'fallback'),
    'Fixed installer path',
  );
  assert.equal(
    formatReleaseNotes('## v1.7.0\n- **Auto-update** via `latest.yml`', 'fallback'),
    '• Auto-update via latest.yml',
  );
  assert.equal(
    formatReleaseNotes(
      [
        { version: '1.2.2', note: '- Added tray fix' },
        { version: '1.2.1', note: '- Patched updater' },
      ],
      'fallback',
    ),
    '• Added tray fix',
  );
  const history = [
    '## OmniDesk MCP v2.0.4',
    '',
    '### Phone chat layout and Android 0.5.3',
    '',
    '- **Phone chat clears the top bar:** Paired chat no longer stacks the native header.',
    '- **Bottom bar holds Native screen:** The unused band is now the Native screen button.',
    '',
    '### Included from v2.0.3',
    '',
    '- **QR pairing saves the session code:** Older history must not appear on the update screen.',
    '',
    '### Update on Windows',
    '',
    'Installed edition instructions.',
  ].join('\n');
  const summary = formatReleaseNotes(history, 'fallback');
  assert.equal(
    summary,
    '• Phone chat clears the top bar: Paired chat no longer stacks the native header.\n• Bottom bar holds Native screen: The unused band is now the Native screen button.',
  );
  assert.equal(summary.includes('QR pairing'), false);
  assert.equal(summary.includes('Installed edition'), false);
  assert.equal(formatReleaseNotes('', 'fallback'), 'fallback');
  assert.equal(formatReleaseNotes(null, 'fallback'), 'fallback');
});

test('shouldTriggerStartupUpdateCheck respects user toggle, test env, and cooldown window', () => {
  const now = 1_700_000_000_000;
  assert.equal(
    shouldTriggerStartupUpdateCheck({ autoCheckOnStartup: true, isTestEnv: false, nowMs: now }),
    true,
  );
  assert.equal(
    shouldTriggerStartupUpdateCheck({ autoCheckOnStartup: false, isTestEnv: false, nowMs: now }),
    false,
  );
  assert.equal(
    shouldTriggerStartupUpdateCheck({ autoCheckOnStartup: true, isTestEnv: true, nowMs: now }),
    false,
  );
  // Within 4h cooldown window -> skip
  assert.equal(
    shouldTriggerStartupUpdateCheck({
      autoCheckOnStartup: true,
      lastCheckedAt: now - 60_000,
      nowMs: now,
    }),
    false,
  );
  // Past 4h cooldown window -> trigger again
  assert.equal(
    shouldTriggerStartupUpdateCheck({
      autoCheckOnStartup: true,
      lastCheckedAt: new Date(now - DEFAULT_UPDATE_RECHECK_INTERVAL_MS - 1000).toISOString(),
      nowMs: now,
    }),
    true,
  );
});

test('shouldShowUpdateBanner and getUpdateBannerInfo surface actionable update states and respect dismissal', () => {
  const base: UpdateState = {
    currentVersion: '1.6.0',
    latestVersion: '1.7.0',
    status: 'not-available',
    progressPercent: 0,
    releaseNotes: 'Up to date',
    releaseUrl: 'https://github.com/Salamony4all/omnidesk/releases',
    checkedAt: null,
    error: null,
  };

  assert.equal(shouldShowUpdateBanner(base, null), false);

  const available: UpdateState = { ...base, status: 'available' };
  assert.equal(shouldShowUpdateBanner(available, null), true);
  assert.equal(
    shouldShowUpdateBanner(available, getUpdateBannerDismissKey(available)),
    false,
  );

  // Dismissing "available" does NOT suppress the later "downloaded" ready-to-install banner
  const downloaded: UpdateState = { ...base, status: 'downloaded', progressPercent: 100 };
  assert.equal(
    shouldShowUpdateBanner(downloaded, getUpdateBannerDismissKey(available)),
    true,
  );
  assert.equal(
    shouldShowUpdateBanner(downloaded, getUpdateBannerDismissKey(downloaded)),
    false,
  );

  const packagedInfo = getUpdateBannerInfo(available, 'packaged-exe');
  assert.equal(packagedInfo.actionKind, 'none');
  assert.match(packagedInfo.headline, /v1\.7\.0/);

  const manualInfo = getUpdateBannerInfo(available, 'packaged-exe', false);
  assert.equal(manualInfo.actionKind, 'download');

  const webInfo = getUpdateBannerInfo(available, 'windows-native');
  assert.equal(webInfo.actionKind, 'none');

  const manualWeb = getUpdateBannerInfo(available, 'windows-native', false);
  assert.equal(manualWeb.actionKind, 'release_link');

  const readyInfo = getUpdateBannerInfo(downloaded, 'packaged-exe');
  assert.equal(readyInfo.actionKind, 'none');
  assert.equal(readyInfo.tone, 'ready');
  assert.doesNotMatch(readyInfo.actionLabel, /Restart/);

  const manualReady = getUpdateBannerInfo(downloaded, 'packaged-exe', false);
  assert.equal(manualReady.actionKind, 'install');
});

test('decideAutomaticUpdate downloads and installs packaged Setup builds without a click', () => {
  assert.equal(
    decideAutomaticUpdate({
      autoInstallUpdates: true,
      packaged: true,
      portable: false,
      hostBusy: false,
      status: 'available',
    }),
    'download',
  );
  assert.equal(
    decideAutomaticUpdate({
      autoInstallUpdates: true,
      packaged: true,
      portable: false,
      hostBusy: false,
      status: 'downloaded',
    }),
    'install',
  );
  assert.equal(
    decideAutomaticUpdate({
      autoInstallUpdates: true,
      packaged: true,
      portable: false,
      hostBusy: true,
      status: 'downloaded',
    }),
    'wait',
  );
  assert.equal(
    decideAutomaticUpdate({
      autoInstallUpdates: true,
      packaged: false,
      portable: false,
      hostBusy: false,
      status: 'available',
    }),
    'none',
  );
  assert.equal(
    decideAutomaticUpdate({
      autoInstallUpdates: true,
      packaged: true,
      portable: true,
      hostBusy: false,
      status: 'available',
    }),
    'none',
  );
});


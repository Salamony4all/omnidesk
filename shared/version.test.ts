import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  OMNIDESK_ANDROID_VERSION,
  OMNIDESK_ANDROID_VERSION_CODE,
  OMNIDESK_APP_DEFAULT_VERSION,
} from './version.ts';
import {
  PHONE_APK_RELEASE_FILENAME,
  PHONE_APK_RELEASE_URL,
} from './phone-apk.ts';

test('shared version constants match package.json and Android APK release URL', () => {
  const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8')) as {
    version: string;
  };
  assert.equal(OMNIDESK_APP_DEFAULT_VERSION, pkg.version);
  assert.match(OMNIDESK_ANDROID_VERSION, /^\d+\.\d+\.\d+-omni$/);
  assert.ok(Number.isInteger(OMNIDESK_ANDROID_VERSION_CODE) && OMNIDESK_ANDROID_VERSION_CODE > 0);
  assert.equal(
    PHONE_APK_RELEASE_FILENAME,
    `OmniDeskPhone-${OMNIDESK_ANDROID_VERSION}-release.apk`,
  );
  assert.ok(PHONE_APK_RELEASE_URL.endsWith(`/${PHONE_APK_RELEASE_FILENAME}`));
});

test('sync-version.mjs --check passes cleanly across all manifests', () => {
  const out = execFileSync(process.execPath, ['scripts/sync-version.mjs', '--check'], {
    encoding: 'utf8',
  });
  assert.match(out, /in sync|OK/i);
});

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function writeText(relPath, content) {
  fs.writeFileSync(path.join(ROOT, relPath), content, 'utf8');
}

function parseSharedVersion(content) {
  const app = content.match(/OMNIDESK_APP_DEFAULT_VERSION\s*=\s*'([^']+)'/)?.[1] ?? null;
  const android = content.match(/OMNIDESK_ANDROID_VERSION\s*=\s*'([^']+)'/)?.[1] ?? null;
  const codeRaw = content.match(/OMNIDESK_ANDROID_VERSION_CODE\s*=\s*(\d+)/)?.[1] ?? null;
  return { app, android, code: codeRaw ? Number(codeRaw) : null };
}

function parseGradleVersion(content) {
  const versionName = content.match(/versionName\s+['"]([^'"]+)['"]/)?.[1] ?? null;
  const codeRaw = content.match(/versionCode\s+(\d+)/)?.[1] ?? null;
  return { versionName, versionCode: codeRaw ? Number(codeRaw) : null };
}

export function checkVersionSync() {
  const shared = parseSharedVersion(readText('shared/version.ts'));
  const pkg = JSON.parse(readText('package.json'));
  const hasLock = fs.existsSync(path.join(ROOT, 'package-lock.json'));
  const lock = hasLock ? JSON.parse(readText('package-lock.json')) : null;
  const desktopPkg = JSON.parse(readText('desktop/package.json'));
  const gradle = parseGradleVersion(readText('phone-app/android/app/build.gradle'));
  const readme = readText('README.md');
  const releaseNotes = readText('RELEASE_NOTES.md');
  const phoneReadme = readText('phone-app/README.md');
  const signingMd = readText('phone-app/SIGNING.md');

  const errors = [];
  const expectEqual = (label, actual, expected) => {
    if (actual !== expected) {
      errors.push(`${label}: expected "${expected}", found "${actual}"`);
    }
  };

  if (!shared.app || !shared.android || !shared.code) {
    errors.push('shared/version.ts is missing one or more version constants.');
    return { ok: false, errors, expected: shared };
  }

  expectEqual('package.json version', pkg.version, shared.app);
  if (lock) {
    expectEqual('package-lock.json version', lock.version, shared.app);
    expectEqual('package-lock.json packages[""].version', lock.packages?.['']?.version, shared.app);
  }
  expectEqual('desktop/package.json version', desktopPkg.version, shared.app);
  expectEqual('build.gradle versionName', gradle.versionName, shared.android);
  expectEqual('build.gradle versionCode', gradle.versionCode, shared.code);

  const readmeTitle = readme.match(/^# OmniDesk MCP \(v([^)]+)\)/m)?.[1] ?? null;
  expectEqual('README.md title version', readmeTitle, shared.app);

  const setupVer = readme.match(/OmniDesk-MCP-Setup-([0-9]+\.[0-9]+\.[0-9]+)\.exe/)?.[1] ?? null;
  expectEqual('README.md Setup exe version', setupVer, shared.app);

  const portableVer = readme.match(/OmniDesk-MCP-Portable-([0-9]+\.[0-9]+\.[0-9]+)\.exe/)?.[1] ?? null;
  expectEqual('README.md Portable exe version', portableVer, shared.app);

  // README is newest-first and historical sections list their own APK filenames, so
    // compare against the newest APK mentioned rather than the first match.
    const apkVersions = [
      ...readme.matchAll(/OmniDeskPhone-(\d+\.\d+\.\d+-[a-z0-9-]+)-(?:release|debug)\.apk/g),
    ].map((m) => m[1]);
    const apkKey = (v) => v.split('-')[0].split('.').map(Number);
      const apkGt = (a, b) => {
        for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i] > b[i];
        return false;
      };
      const latestApk = apkVersions.length
        ? apkVersions.reduce((best, cur) => (apkGt(apkKey(cur), apkKey(best)) ? cur : best))
        : null;
      expectEqual('README.md latest APK version', latestApk, shared.android);

  const rnHeading = releaseNotes.match(/^## OmniDesk MCP v([^\s]+)/m)?.[1] ?? null;
  expectEqual('RELEASE_NOTES.md top heading version', rnHeading, shared.app);

  const prVer = phoneReadme.match(/^- Version: `([^`]+)` \(versionCode (\d+)\)/m);
  expectEqual('phone-app/README.md version', prVer?.[1] ?? null, shared.android);
  expectEqual('phone-app/README.md versionCode', prVer?.[2] ? Number(prVer[2]) : null, shared.code);

  const prApk = phoneReadme.match(/OmniDeskPhone-([0-9]+\.[0-9]+\.[0-9]+-[a-z0-9-]+)-release\.apk/)?.[1] ?? null;
  expectEqual('phone-app/README.md Release APK version', prApk, shared.android);

  const signingApk = signingMd.match(/OmniDeskPhone-([0-9]+\.[0-9]+\.[0-9]+-[a-z0-9-]+)-release\.apk/)?.[1] ?? null;
  expectEqual('phone-app/SIGNING.md APK version', signingApk, shared.android);

  return { ok: errors.length === 0, errors, expected: shared };
}

function applyVersionBump(nextApp, nextAndroid, nextCode) {
  const current = parseSharedVersion(readText('shared/version.ts'));
  if (!current.app || !current.android || !current.code) {
    throw new Error('Could not parse current versions from shared/version.ts');
  }
  const appVer = nextApp;
  const androidVer = nextAndroid || current.android;
  const androidCode = nextCode ?? current.code;

  // 1. shared/version.ts
  writeText(
    'shared/version.ts',
    `export const OMNIDESK_APP_DEFAULT_VERSION = '${appVer}';\n` +
      `export const OMNIDESK_ANDROID_VERSION = '${androidVer}';\n` +
      `export const OMNIDESK_ANDROID_VERSION_CODE = ${androidCode};\n`,
  );

  // 2. package.json & desktop/package.json
  for (const pkgPath of ['package.json', 'desktop/package.json']) {
    const updated = readText(pkgPath).replace(
      `"version": "${current.app}"`,
      `"version": "${appVer}"`,
    );
    writeText(pkgPath, updated);
  }

  // 3. package-lock.json (root + packages[""], when present)
  if (fs.existsSync(path.join(ROOT, 'package-lock.json'))) {
    const lock = JSON.parse(readText('package-lock.json'));
    lock.version = appVer;
    if (lock.packages && lock.packages['']) {
      lock.packages[''].version = appVer;
    }
    writeText('package-lock.json', `${JSON.stringify(lock, null, 2)}\n`);
  }

  // 4. phone-app/android/app/build.gradle
  let gradle = readText('phone-app/android/app/build.gradle');
  gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${androidCode}`);
  gradle = gradle.replace(/versionName\s+['"][^'"]+['"]/, `versionName '${androidVer}'`);
  writeText('phone-app/android/app/build.gradle', gradle);

  // 5. README.md active header & download links
  const escapedOldApp = current.app.replace(/\./g, '\\.');
  const escapedOldAndroid = current.android.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let readme = readText('README.md');
  readme = readme.replace(
    new RegExp(`^# OmniDesk MCP \\(v${escapedOldApp}\\)`, 'm'),
    `# OmniDesk MCP (v${appVer})`,
  );
  readme = readme.replaceAll(`releases/download/v${current.app}/`, `releases/download/v${appVer}/`);
  readme = readme.replaceAll(`OmniDesk-MCP-Setup-${current.app}.exe`, `OmniDesk-MCP-Setup-${appVer}.exe`);
  readme = readme.replaceAll(`OmniDesk-MCP-Portable-${current.app}.exe`, `OmniDesk-MCP-Portable-${appVer}.exe`);
  readme = readme.replace(new RegExp(escapedOldAndroid, 'g'), androidVer);
  writeText('README.md', readme);

  // 6. phone-app/README.md & phone-app/SIGNING.md
  let phoneReadme = readText('phone-app/README.md');
  phoneReadme = phoneReadme.replaceAll(`v${current.app}`, `v${appVer}`);
  phoneReadme = phoneReadme.replaceAll(current.android, androidVer);
  phoneReadme = phoneReadme.replace(/\(versionCode \d+\)/, `(versionCode ${androidCode})`);
  writeText('phone-app/README.md', phoneReadme);

  let signing = readText('phone-app/SIGNING.md');
  signing = signing.replaceAll(current.android, androidVer);
  writeText('phone-app/SIGNING.md', signing);

  console.log(`Updated version files: v${appVer} / Android ${androidVer} (versionCode ${androidCode}).`);
  console.log('Reminder: prepend release notes in RELEASE_NOTES.md and README.md ("What\'s New in v' + appVer + '").');
}

const isCli =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isCli) {
  const args = process.argv.slice(2);
  if (args.includes('--check')) {
    const result = checkVersionSync();
    if (!result.ok) {
      console.error('Version sync check FAILED:');
      for (const err of result.errors) console.error(`  - ${err}`);
      process.exit(1);
    }
    console.log(
      `Version sync OK: v${result.expected.app} / Android ${result.expected.android} (versionCode ${result.expected.code})`,
    );
  } else {
    const setIdx = args.indexOf('--set');
    if (setIdx >= 0 && args[setIdx + 1]) {
      const nextApp = args[setIdx + 1];
      const andIdx = args.indexOf('--android');
      const codeIdx = args.indexOf('--code');
      const nextAndroid = andIdx >= 0 ? args[andIdx + 1] : undefined;
      const nextCode = codeIdx >= 0 ? Number(args[codeIdx + 1]) : undefined;
      applyVersionBump(nextApp, nextAndroid, Number.isFinite(nextCode) ? nextCode : undefined);
    } else {
      console.error('Usage: node scripts/sync-version.mjs --check | --set <appVer> [--android <androidVer>] [--code <versionCode>]');
      process.exit(2);
    }
  }
}

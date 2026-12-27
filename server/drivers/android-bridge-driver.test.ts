import test from 'node:test';
import assert from 'node:assert/strict';
import { AndroidBridgeDriver } from './android-bridge-driver.ts';
import {
  clearPhoneBridge,
  clearPhoneBridgeDirectBackoff,
  isPhoneBridgeDirectBackedOff,
  markPhoneBridgeDirectUnreachable,
  setPhoneBridge,
  setPhoneBridgeRelay,
} from '../remote/phone-bridge-registry.ts';

test('AndroidBridgeDriver uses relay seamlessly when no direct LAN bridge is registered', async () => {
  clearPhoneBridge();
  const calls: Array<{ path: string; method: string; body?: string }> = [];
  setPhoneBridgeRelay(async (path, method, body) => {
    calls.push({ path, method, body });
    if (path === '/status') {
      return {
        status: 200,
        body: JSON.stringify({ ok: true, accessibility: true, width: 1080, height: 2400, wsConnected: true }),
      };
    }
    if (path === '/scroll') return { status: 200, body: JSON.stringify({ ok: true, result: 'scrolled' }) };
    if (path === '/wake') return { status: 200, body: JSON.stringify({ ok: true, result: 'woke' }) };
    if (path === '/key') return { status: 200, body: JSON.stringify({ ok: true, result: 'key_sent' }) };
    if (path === '/open_url') return { status: 200, body: JSON.stringify({ ok: true, result: 'opened' }) };
    if (path === '/stop') return { status: 200, body: JSON.stringify({ ok: true, result: 'stopped' }) };
    if (path === '/screenshot') {
      return {
        status: 200,
        body: JSON.stringify({ ok: true, mimeType: 'image/jpeg', width: 540, height: 1200, data: 'YWJj' }),
      };
    }
    return { status: 404, body: JSON.stringify({ ok: false, error: 'not found' }) };
  });

  try {
    const driver = new AndroidBridgeDriver();
    const scrollRes = await driver.executeAction({ action: 'scroll', direction: 'down' });
    assert.equal(scrollRes.ok, true);

    const keyRes = await driver.executeAction({ action: 'key', key: 'QUICK_SETTINGS' });
    assert.equal(keyRes.ok, true);

    for (const mediaKey of ['MEDIA_PLAY_PAUSE', 'MEDIA_NEXT', 'MEDIA_PREVIOUS', 'VOLUME_MUTE'] as const) {
      const mRes = await driver.executeAction({ action: 'key', key: mediaKey });
      assert.equal(mRes.ok, true, `Expected ${mediaKey} to succeed`);
      const lastKeyCall = calls.filter((c) => c.path === '/key').at(-1);
      assert.deepEqual(JSON.parse(lastKeyCall?.body ?? '{}'), { key: mediaKey });
    }

    const wakeRes = await driver.executeAction({ action: 'wake' });
    assert.equal(wakeRes.ok, true);

    const urlRes = await driver.executeAction({ action: 'open_url', url: 'settings:wifi' });
    assert.equal(urlRes.ok, true);

    const braveUrlRes = await driver.executeAction({
      action: 'open_url',
      url: 'https://music.youtube.com',
      browser: 'brave',
    });
    assert.equal(braveUrlRes.ok, true);
    const openUrlCall = calls.filter((c) => c.path === '/open_url').at(-1);
    assert.deepEqual(JSON.parse(openUrlCall?.body ?? '{}'), {
      url: 'https://music.youtube.com',
      browser: 'brave',
    });

    const shot = await driver.captureScreenshot();
    assert.equal(shot.ok, true);
    if (shot.ok) {
      assert.equal(shot.mimeType, 'image/jpeg');
      assert.equal(shot.data, 'YWJj');
    }

    await driver.stop();
    assert.ok(calls.some((c) => c.path === '/stop' && c.method === 'POST'));
  } finally {
    setPhoneBridgeRelay(null);
    clearPhoneBridge();
  }
});

test('phone-bridge-registry tracks direct LAN backoff and clears on re-registration', () => {
  clearPhoneBridge();
  assert.equal(isPhoneBridgeDirectBackedOff(), false);
  markPhoneBridgeDirectUnreachable(30_000);
  assert.equal(isPhoneBridgeDirectBackedOff(), true);
  setPhoneBridge({ url: 'http://192.168.1.50:8766', token: 'tok', port: 8766 });
  assert.equal(isPhoneBridgeDirectBackedOff(), false);
  markPhoneBridgeDirectUnreachable(30_000);
  clearPhoneBridgeDirectBackoff();
  assert.equal(isPhoneBridgeDirectBackedOff(), false);
  clearPhoneBridge();
});

test('AndroidBridgeDriver list_apps supports case-insensitive text query filtering', async () => {
  clearPhoneBridge();
  setPhoneBridgeRelay(async (path) => {
    if (path === '/status') {
      return {
        status: 200,
        body: JSON.stringify({ ok: true, accessibility: true, width: 1080, height: 2400 }),
      };
    }
    if (path === '/apps') {
      return {
        status: 200,
        body: JSON.stringify({
          ok: true,
          apps: [
            { label: 'YouTube', packageName: 'com.google.android.youtube' },
            { label: 'YT Music', packageName: 'com.brave.webapp.ytmusic' },
            { label: 'Chrome', packageName: 'com.android.chrome' },
          ],
        }),
      };
    }
    return { status: 404, body: JSON.stringify({ ok: false }) };
  });
  try {
    const driver = new AndroidBridgeDriver();
    const res = await driver.executeAction({ action: 'list_apps', text: 'yt' });
    assert.equal(res.ok, true);
    assert.equal(res.data?.totalApps, 3);
    assert.equal(res.data?.query, 'yt');
    assert.deepEqual(res.data?.apps, [{ label: 'YT Music', packageName: 'com.brave.webapp.ytmusic' }]);
  } finally {
    setPhoneBridgeRelay(null);
    clearPhoneBridge();
  }
});

test('AndroidBridgeDriver listBrowsers reads /browsers directly and falls back to /apps on older APKs', async () => {
  clearPhoneBridge();
  setPhoneBridgeRelay(async (path) => {
    if (path === '/browsers') {
      return {
        status: 200,
        body: JSON.stringify({
          ok: true,
          browsers: [
            { label: 'Samsung Internet', packageName: 'com.sec.android.app.sbrowser' },
            { label: 'Brave - Beta', packageName: 'com.brave.browser_beta' },
            { label: 'Brave - Beta', packageName: 'com.brave.browser_beta' },
          ],
        }),
      };
    }
    return { status: 404, body: JSON.stringify({ ok: false }) };
  });
  try {
    const driver = new AndroidBridgeDriver();
    const res = await driver.listBrowsers();
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.deepEqual(res.browsers, [
        { id: 'com.brave.browser_beta', label: 'Brave - Beta', packageName: 'com.brave.browser_beta', source: 'installed' },
        { id: 'com.sec.android.app.sbrowser', label: 'Samsung Internet', packageName: 'com.sec.android.app.sbrowser', source: 'installed' },
      ]);
    }
  } finally {
    setPhoneBridgeRelay(null);
    clearPhoneBridge();
  }

  // Fallback for older 0.5.18/0.5.19 APKs that lack GET /browsers
  const openUrlBodies: Array<Record<string, unknown>> = [];
  setPhoneBridgeRelay(async (path, _method, body) => {
    if (path === '/browsers') {
      return { status: 404, body: JSON.stringify({ ok: false, error: 'unsupported path' }) };
    }
    if (path === '/apps') {
      return {
        status: 200,
        body: JSON.stringify({
          ok: true,
          apps: [
            { label: 'Brave - Beta', packageName: 'com.brave.browser_beta' },
            { label: 'Calculator', packageName: 'com.android.calculator2' },
            { label: 'Chrome', packageName: 'com.android.chrome' },
          ],
        }),
      };
    }
    if (path === '/open_url') {
      openUrlBodies.push(JSON.parse(body ?? '{}'));
      return { status: 200, body: JSON.stringify({ ok: true, result: 'opened' }) };
    }
    return { status: 404, body: JSON.stringify({ ok: false }) };
  });
  try {
    const driver = new AndroidBridgeDriver();
    const list = await driver.listBrowsers();
    assert.equal(list.ok, true);
    if (list.ok) {
      assert.deepEqual(
        list.browsers.map((b) => b.packageName),
        ['com.brave.browser_beta', 'com.android.chrome'],
      );
    }
    await driver.openUrl('https://music.youtube.com', 'brave');
    await driver.openUrl('https://music.youtube.com', 'brave_beta');
    assert.deepEqual(openUrlBodies, [
      { url: 'https://music.youtube.com', browser: 'com.brave.browser_beta' },
      { url: 'https://music.youtube.com', browser: 'com.brave.browser_beta' },
    ]);
  } finally {
    setPhoneBridgeRelay(null);
    clearPhoneBridge();
  }
});

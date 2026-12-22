import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AndroidAdbDriver,
  validateAdbHostPort,
  validateAdbPairCode,
  validateAndroidPackageName,
  resolveAndroidAppPackage,
  validateAndroidKeycode,
  sanitizeAndroidInputText,
  parseAdbDevicesOutput,
  parseWmSizeOutput,
  mapNormalizedToAndroidPixels,
} from './android-adb-driver.ts';

test('validateAdbHostPort accepts valid LAN host:port and rejects flags or shell metacharacters', () => {
  assert.deepEqual(validateAdbHostPort('192.168.1.42:37123'), { ok: true, value: '192.168.1.42:37123' });
  assert.deepEqual(validateAdbHostPort('pixel.local:5555'), { ok: true, value: 'pixel.local:5555' });
  assert.equal(validateAdbHostPort('-s:5555').ok, false);
  assert.equal(validateAdbHostPort('192.168.1.1:99999').ok, false);
  assert.equal(validateAdbHostPort('192.168.1.1:5555; rm -rf /').ok, false);
  assert.equal(validateAdbHostPort('').ok, false);
});

test('validateAdbPairCode and validateAndroidPackageName enforce strict formats', () => {
  assert.deepEqual(validateAdbPairCode('123 456'), { ok: true, value: '123456' });
  assert.equal(validateAdbPairCode('12345').ok, false);
  assert.equal(validateAdbPairCode('abc123').ok, false);

  assert.deepEqual(validateAndroidPackageName('com.android.chrome'), { ok: true, value: 'com.android.chrome' });
  assert.equal(validateAndroidPackageName('com.bad;whoami').ok, false);
  assert.equal(validateAndroidPackageName('singleword').ok, false);

  assert.deepEqual(resolveAndroidAppPackage('WhatsApp'), { ok: true, value: 'com.whatsapp' });
  assert.deepEqual(resolveAndroidAppPackage('Google Maps'), {
    ok: true,
    value: 'com.google.android.apps.maps',
  });
  assert.deepEqual(resolveAndroidAppPackage('YouTube'), {
    ok: true,
    value: 'com.google.android.youtube',
  });
  assert.deepEqual(resolveAndroidAppPackage('com.spotify.music'), {
    ok: true,
    value: 'com.spotify.music',
  });
  assert.equal(resolveAndroidAppPackage('unknown app; rm -rf /').ok, false);
});

test('validateAndroidKeycode and sanitizeAndroidInputText strip unsafe characters', () => {
  assert.equal(validateAndroidKeycode('home'), 'HOME');
  assert.equal(validateAndroidKeycode('APP_SWITCH'), 'APP_SWITCH');
  assert.equal(validateAndroidKeycode('POWER_OFF'), null);

  assert.equal(sanitizeAndroidInputText('Hello world; $(rm -rf)'), 'Hello%sworld%srm%s-rf');
  assert.equal(sanitizeAndroidInputText('  line1\nline2  '), 'line1%sline2');
});

test('parseAdbDevicesOutput and parseWmSizeOutput parse real adb output cleanly', () => {
  const sample = `List of devices attached
192.168.1.50:41234     device product:husky model:Pixel_8_Pro device:husky transport_id:4
R5CR123456A            unauthorized usb:1-2 transport_id:5
`;
  const devices = parseAdbDevicesOutput(sample);
  assert.equal(devices.length, 2);
  assert.equal(devices[0].serial, '192.168.1.50:41234');
  assert.equal(devices[0].transport, 'wireless');
  assert.equal(devices[0].model, 'Pixel 8 Pro');
  assert.equal(devices[1].state, 'unauthorized');
  assert.equal(devices[1].transport, 'usb');

  assert.deepEqual(
    parseWmSizeOutput('Physical size: 1344x2992\nOverride size: 1080x2400\n'),
    { width: 1080, height: 2400 },
  );
  assert.deepEqual(mapNormalizedToAndroidPixels(500, 500, 1080, 2400), { x: 540, y: 1200 });
});

test('AndroidAdbDriver executes tap, key, launch_app, and wireless pair with strict argv arrays', async () => {
  const calls: string[][] = [];
  const driver = new AndroidAdbDriver({
    binaryPath: 'adb',
    execFn: async (_binary, args) => {
      calls.push(args);
      if (args[0] === 'devices') {
        return {
          stdout: Buffer.from('List of devices attached\n192.168.1.88:5555 device model:Galaxy_S24\n'),
          stderr: Buffer.alloc(0),
        };
      }
      if (args.includes('wm')) {
        return { stdout: Buffer.from('Physical size: 1080x2340\n'), stderr: Buffer.alloc(0) };
      }
      if (args[0] === 'pair') {
        return { stdout: Buffer.from('Successfully paired to 192.168.1.88:37123\n'), stderr: Buffer.alloc(0) };
      }
      if (args.includes('screencap')) {
        return { stdout: Buffer.alloc(128, 0x89), stderr: Buffer.alloc(0) };
      }
      return { stdout: Buffer.from('ok\n'), stderr: Buffer.alloc(0) };
    },
  });

  const status = await driver.getStatus();
  assert.equal(status.connected, true);
  assert.equal(status.deviceModel, 'Galaxy S24');
  assert.deepEqual(status.resolution, { width: 1080, height: 2340 });

  const tapRes = await driver.executeAction({ action: 'tap', x: 500, y: 500 });
  assert.equal(tapRes.ok, true);
  assert.ok(calls.some((c) => c.join(' ') === '-s 192.168.1.88:5555 shell input tap 540 1170'));

  const keyRes = await driver.executeAction({ action: 'key', key: 'HOME' });
  assert.equal(keyRes.ok, true);
  assert.ok(calls.some((c) => c.join(' ') === '-s 192.168.1.88:5555 shell input keyevent KEYCODE_HOME'));

  const launchRes = await driver.executeAction({ action: 'launch_app', packageName: 'com.android.chrome' });
  assert.equal(launchRes.ok, true);

  const friendlyLaunchRes = await driver.executeAction({ action: 'launch_app', packageName: 'WhatsApp' });
  assert.equal(friendlyLaunchRes.ok, true);
  assert.ok(calls.some((c) => c.includes('com.whatsapp')));

  const pairRes = await driver.pairWireless('192.168.1.88:37123', '654321');
  assert.equal(pairRes.ok, true);

  const screenRes = await driver.captureScreenPng();
  assert.equal(screenRes.ok, true);
});

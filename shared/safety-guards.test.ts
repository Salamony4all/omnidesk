import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DoubleEscapeDetector,
  didPhysicalMouseTakeover,
  findProtectedRectHit,
  isPointInsideProtectedRect,
  normalizePointToOverlaySpace,
  redactSecretsFromSummary,
} from './safety-guards';

test('DoubleEscapeDetector triggers only when two Escape presses land within window', () => {
  const detector = new DoubleEscapeDetector(450);

  assert.equal(detector.recordKey('Escape', 1000), false);
  assert.equal(detector.recordKey('a', 1100), false);
  assert.equal(detector.recordKey('Escape', 1350), true);
  // Resets latch after triggering
  assert.equal(detector.recordKey('Escape', 1450), false);
  // Outside window does not trigger
  assert.equal(detector.recordKey('Escape', 2100), false);
  // Immediate follow-up inside window triggers
  assert.equal(detector.recordKey('Esc', 2400), true);
});

test('isPointInsideProtectedRect blocks clicks inside Confirm UI bounds (including padding)', () => {
  const rects = [{ x: 400, y: 200, width: 320, height: 180, label: 'Confirm Card' }];

  assert.equal(isPointInsideProtectedRect({ x: 520, y: 260 }, rects), true);
  assert.equal(isPointInsideProtectedRect({ x: 396, y: 200 }, rects, 6), true);
  assert.equal(isPointInsideProtectedRect({ x: 380, y: 200 }, rects, 6), false);
  assert.equal(findProtectedRectHit({ x: 500, y: 300 }, rects)?.label, 'Confirm Card');
  assert.equal(findProtectedRectHit({ x: 50, y: 50 }, rects), null);
});

test('didPhysicalMouseTakeover detects cursor drift beyond deadband', () => {
  assert.equal(didPhysicalMouseTakeover({ x: 500, y: 500 }, { x: 510, y: 508 }, 24), false);
  assert.equal(didPhysicalMouseTakeover({ x: 500, y: 500 }, { x: 530, y: 500 }, 24), true);
  assert.equal(didPhysicalMouseTakeover({ x: 500, y: 500 }, { x: 480, y: 470 }, 24), true);
});

test('normalizePointToOverlaySpace clamps and scales multi-monitor virtual bounds', () => {
  const pt = normalizePointToOverlaySpace(
    { x: 960, y: 540 },
    { width: 1920, height: 1080 },
    { x: 0, y: 0, width: 1920, height: 1080 },
  );
  assert.deepEqual(pt, { x: 500, y: 500 });

  const shifted = normalizePointToOverlaySpace(
    { x: 0, y: 540 },
    { width: 3840, height: 1080 },
    { x: -1920, y: 0, width: 3840, height: 1080 },
  );
  assert.deepEqual(shifted, { x: 500, y: 500 });
});

test('redactSecretsFromSummary strips API keys, Bearer tokens, passwords, and private keys', () => {
  const sample = [
    'Used key AIzaSyD1234567890abcdefghijklmnopqrs to test Gemini.',
    'Anthropic sk-ant-api03-abcdefghijklmnopqrstuvwxyz123456 worked.',
    'OpenAI sk-proj-abcdefghijklmnopqrstuvwxyz1234567890 and nvapi-abcdefghijklmnopqrstuvwxyz123456.',
    'GitHub ghp_1234567890abcdefghijklmnopqrstuvwx header Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig',
    'Login failed with password=SuperSecretPassword99 and api_key: "my_secret_value_123"',
    '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEAt\n-----END RSA PRIVATE KEY-----',
  ].join('\n');

  const cleaned = redactSecretsFromSummary(sample);
  assert.doesNotMatch(cleaned, /AIzaSyD/);
  assert.doesNotMatch(cleaned, /sk-ant-api03/);
  assert.doesNotMatch(cleaned, /sk-proj-abc/);
  assert.doesNotMatch(cleaned, /nvapi-abc/);
  assert.doesNotMatch(cleaned, /ghp_12345/);
  assert.doesNotMatch(cleaned, /eyJhbGciOi/);
  assert.doesNotMatch(cleaned, /SuperSecretPassword99/);
  assert.doesNotMatch(cleaned, /my_secret_value_123/);
  assert.doesNotMatch(cleaned, /MIIEowIBAAKCAQEAt/);
  assert.match(cleaned, /\[REDACTED_API_KEY\]/);
  assert.match(cleaned, /\[REDACTED_TOKEN\]/);
  assert.match(cleaned, /\[REDACTED_PRIVATE_KEY\]/);
  assert.match(cleaned, /password=\[REDACTED\]/);
});

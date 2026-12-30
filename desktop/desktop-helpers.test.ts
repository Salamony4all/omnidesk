import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compositeBgraBitmaps,
  computeVirtualDesktopLayout,
  parseLaunchTarget,
  tokenizeLaunchCommand,
} from './desktop-helpers.ts';
import { chooseBestCapsulePosition, snapDraggedPosition } from './capsule-placement.ts';
import { buildFloatingPillHtml } from '../server/core/capsule-html.ts';

test('tokenizeLaunchCommand splits quoted and unquoted arguments safely', () => {
  assert.deepEqual(
    tokenizeLaunchCommand('"C:\\Program Files\\VS Code\\Code.exe" --new-window "C:\\My Repo"'),
    ['C:\\Program Files\\VS Code\\Code.exe', '--new-window', 'C:\\My Repo'],
  );
  assert.deepEqual(tokenizeLaunchCommand('code C:\\projects\\omnidesk'), [
    'code',
    'C:\\projects\\omnidesk',
  ]);
  assert.deepEqual(tokenizeLaunchCommand('notepad'), ['notepad']);
});

test('parseLaunchTarget handles URLs, safe Windows URIs, paths, and CLI args while blocking unsafe schemes', () => {
  const noFiles = () => false;

  assert.deepEqual(parseLaunchTarget('https://example.com/docs', noFiles), {
    kind: 'uri',
    uri: 'https://example.com/docs',
    scheme: 'https:',
  });

  assert.deepEqual(parseLaunchTarget('ms-settings:display', noFiles), {
    kind: 'uri',
    uri: 'ms-settings:display',
    scheme: 'ms-settings:',
  });

  assert.deepEqual(parseLaunchTarget('calculator:', noFiles), {
    kind: 'uri',
    uri: 'calculator:',
    scheme: 'calculator:',
  });

  // Dangerous URI schemes must be rejected
  assert.throws(() => parseLaunchTarget('javascript:alert(1)', noFiles), /Blocked/i);
  assert.throws(() => parseLaunchTarget('ms-msdt:/id PCWDiagnostic', noFiles), /Blocked/i);
  assert.throws(() => parseLaunchTarget('file:///C:/Windows/System32/calc.exe', noFiles), /Blocked/i);
  assert.throws(() => parseLaunchTarget('notepad\nwhoami', noFiles), /control characters/i);

  // Existing local path opens via shell.openPath
  assert.deepEqual(
    parseLaunchTarget('C:\\Program Files\\App\\app.exe', (p) => p === 'C:\\Program Files\\App\\app.exe'),
    { kind: 'path', targetPath: 'C:\\Program Files\\App\\app.exe' },
  );

  // Executable with arguments uses spawn (shell: false)
  assert.deepEqual(
    parseLaunchTarget('"C:\\Program Files\\VS Code\\Code.exe" --reuse-window C:\\work', noFiles),
    {
      kind: 'spawn',
      executable: 'C:\\Program Files\\VS Code\\Code.exe',
      args: ['--reuse-window', 'C:\\work'],
    },
  );
});

test('computeVirtualDesktopLayout spans multiple displays with negative origins and DPI scaling', () => {
  const layout = computeVirtualDesktopLayout([
    { id: 1, bounds: { x: -1920, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 },
    { id: 2, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1.5 },
  ]);

  assert.deepEqual(layout.virtualBounds, {
    x: -1920,
    y: 0,
    width: 4800,
    height: 1620,
  });
  assert.equal(layout.displays.length, 2);
  assert.deepEqual(layout.displays[1], {
    id: 2,
    x: 0,
    y: 0,
    width: 2880,
    height: 1620,
    scaleFactor: 1.5,
  });
});

test('compositeBgraBitmaps blits multiple monitor tiles cleanly onto virtual canvas', () => {
  const leftTile = new Uint8Array(2 * 2 * 4);
  // Blue pixel (BGRA = 255, 0, 0, 255)
  for (let i = 0; i < leftTile.length; i += 4) {
    leftTile[i] = 255;
    leftTile[i + 3] = 255;
  }

  const rightTile = new Uint8Array(2 * 2 * 4);
  // Green pixel (BGRA = 0, 255, 0, 255)
  for (let i = 0; i < rightTile.length; i += 4) {
    rightTile[i + 1] = 255;
    rightTile[i + 3] = 255;
  }

  const canvas = compositeBgraBitmaps(
    [
      { bitmap: leftTile, width: 2, height: 2, offsetX: 0, offsetY: 0 },
      { bitmap: rightTile, width: 2, height: 2, offsetX: 2, offsetY: 0 },
    ],
    4,
    2,
  );

  assert.equal(canvas.length, 4 * 2 * 4);
  // Top-left pixel (x=0, y=0) should be Blue
  assert.deepEqual(Array.from(canvas.slice(0, 4)), [255, 0, 0, 255]);
  // Right-tile pixel (x=2, y=0) should be Green
  const rightOffset = 2 * 4;
  assert.deepEqual(Array.from(canvas.slice(rightOffset, rightOffset + 4)), [0, 255, 0, 255]);
});

test('desktop capsule-placement chooses empty corner and snaps dragged edges', () => {
  const best = chooseBestCapsulePosition({
    workArea: { x: 0, y: 0, width: 1280, height: 720 },
    capsuleSize: { width: 248, height: 36 },
    margin: { top: 14, right: 14, bottom: 14, left: 14 },
  });
  assert.equal(best.anchor, 'top-right');
  assert.equal(best.x, 1280 - 248 - 14);
  assert.equal(best.y, 14);

  const snapped = snapDraggedPosition(
    { x: 20, y: 300 },
    { x: 0, y: 0, width: 1280, height: 720 },
    { width: 248, height: 36 },
    { top: 14, right: 14, bottom: 14, left: 14 },
    24,
  );
  assert.equal(snapped.x, 14);
  assert.equal(snapped.y, 300);
});

test('buildFloatingPillHtml renders direct inline text chat without hardcoded Switching to caption', () => {
  const html = buildFloatingPillHtml();
  assert.match(html, /id="voiceBox"[\s\S]*id="promptInput"[\s\S]*class="inline-input"/);
  assert.match(html, /id="voiceBox"[\s\S]*id="closeCapsuleBtn"[\s\S]*title="Close capsule"/);
  assert.doesNotMatch(html, /Switching to/i);
  assert.doesNotMatch(html, /Ready · Type or speak a task/);
  assert.match(html, /Live API/);
  assert.match(html, /id="modelSearchInput"/);
  assert.match(html, /Gemini Live Only/);
});

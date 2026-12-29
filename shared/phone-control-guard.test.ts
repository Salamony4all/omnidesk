import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TalkPressGuard,
  RemotePointerGuard,
  swapControlTarget,
  normalizeControlTarget,
  getControlTargetLabel,
  isPcControlTool,
  parsePhoneControlPhrase,
} from './phone-control-guard.ts';

test('ControlTarget swap & normalization helpers work deterministically', () => {
  assert.equal(swapControlTarget('pc'), 'phone');
  assert.equal(swapControlTarget('phone'), 'pc');
  assert.equal(normalizeControlTarget('pc'), 'pc');
  assert.equal(normalizeControlTarget('phone'), 'phone');
  assert.equal(normalizeControlTarget('tablet'), null);
  assert.equal(normalizeControlTarget(null), null);
  assert.equal(getControlTargetLabel('pc'), 'Controlling PC');
  assert.equal(getControlTargetLabel('phone'), 'Controlling Phone');
});

test('phone wake and switch phrases select device cleanly without deducting inline/trailing text', () => {
  // Neutral wake word never forces Phone mode
  assert.deepEqual(parsePhoneControlPhrase('Hey Omni, open YouTube'), {
    switchTo: null,
    remainder: 'Hey Omni, open YouTube',
    explicitDevice: null,
    isSwitchOnly: false,
  });
  assert.deepEqual(parsePhoneControlPhrase('Hey Omni, play music on my PC'), {
    switchTo: 'pc',
    remainder: 'Hey Omni, play music on my PC',
    explicitDevice: 'pc',
    isSwitchOnly: false,
  });
  assert.deepEqual(parsePhoneControlPhrase('Play music on my PC'), {
    switchTo: 'pc',
    remainder: 'Play music on my PC',
    explicitDevice: 'pc',
    isSwitchOnly: false,
  });
  assert.deepEqual(parsePhoneControlPhrase('switch to phone'), {
    switchTo: 'phone',
    remainder: '',
    explicitDevice: 'phone',
    isSwitchOnly: true,
  });
  assert.deepEqual(parsePhoneControlPhrase('control this phone open Settings'), {
    switchTo: 'phone',
    remainder: 'open Settings',
    explicitDevice: 'phone',
    isSwitchOnly: false,
  });
  assert.deepEqual(parsePhoneControlPhrase('switch to PC'), {
    switchTo: 'pc',
    remainder: '',
    explicitDevice: 'pc',
    isSwitchOnly: true,
  });
  assert.deepEqual(parsePhoneControlPhrase('switch to PC and open Chrome'), {
    switchTo: 'pc',
    remainder: 'open Chrome',
    explicitDevice: 'pc',
    isSwitchOnly: false,
  });
  assert.deepEqual(parsePhoneControlPhrase('switch back to computer, open Notepad'), {
    switchTo: 'pc',
    remainder: 'open Notepad',
    explicitDevice: 'pc',
    isSwitchOnly: false,
  });
  assert.deepEqual(parsePhoneControlPhrase('on my phone open YouTube'), {
    switchTo: 'phone',
    remainder: 'open YouTube',
    explicitDevice: 'phone',
    isSwitchOnly: false,
  });
  assert.deepEqual(parsePhoneControlPhrase('open YouTube on my phone'), {
    switchTo: 'phone',
    remainder: 'open YouTube on my phone',
    explicitDevice: 'phone',
    isSwitchOnly: false,
  });
  assert.deepEqual(parsePhoneControlPhrase('open Notepad on my PC'), {
    switchTo: 'pc',
    remainder: 'open Notepad on my PC',
    explicitDevice: 'pc',
    isSwitchOnly: false,
  });
  assert.deepEqual(parsePhoneControlPhrase('Can you tell me what is on my desktop right now?'), {
    switchTo: 'pc',
    remainder: 'Can you tell me what is on my desktop right now?',
    explicitDevice: 'pc',
    isSwitchOnly: false,
  });
  assert.deepEqual(parsePhoneControlPhrase('What is on my phone screen right now?'), {
    switchTo: 'phone',
    remainder: 'What is on my phone screen right now?',
    explicitDevice: 'phone',
    isSwitchOnly: false,
  });
  assert.deepEqual(parsePhoneControlPhrase('What on my phone?'), {
    switchTo: 'phone',
    remainder: 'What on my phone?',
    explicitDevice: 'phone',
    isSwitchOnly: false,
  });
  assert.deepEqual(parsePhoneControlPhrase('What on my PC?'), {
    switchTo: 'pc',
    remainder: 'What on my PC?',
    explicitDevice: 'pc',
    isSwitchOnly: false,
  });
  assert.deepEqual(parsePhoneControlPhrase('What is on my phone?'), {
    switchTo: 'phone',
    remainder: 'What is on my phone?',
    explicitDevice: 'phone',
    isSwitchOnly: false,
  });
  assert.deepEqual(parsePhoneControlPhrase("What's on my desktop?"), {
    switchTo: 'pc',
    remainder: "What's on my desktop?",
    explicitDevice: 'pc',
    isSwitchOnly: false,
  });
  assert.deepEqual(parsePhoneControlPhrase('Tell me what is on my phone'), {
    switchTo: 'phone',
    remainder: 'Tell me what is on my phone',
    explicitDevice: 'phone',
    isSwitchOnly: false,
  });
  assert.deepEqual(parsePhoneControlPhrase('open YouTube'), {
    switchTo: null,
    remainder: 'open YouTube',
    explicitDevice: null,
    isSwitchOnly: false,
  });
  assert.equal(isPcControlTool('desktop_action'), true);
  assert.equal(isPcControlTool('inspect_element'), true);
  assert.equal(isPcControlTool('android_phone_action'), false);
});

test('TalkPressGuard keeps mic active while heartbeats arrive within 350ms and force-releases on stall', () => {
  const guard = new TalkPressGuard(350);
  assert.equal(guard.isActive(), false);

  guard.press(1000);
  assert.equal(guard.isActive(), true);
  assert.equal(guard.heartbeat(1200), true);
  assert.equal(guard.checkExpired(1500), false);
  assert.equal(guard.isActive(), true);

  // Missed heartbeat beyond 350ms dead-man timeout -> auto release
  assert.equal(guard.checkExpired(1560), true);
  assert.equal(guard.isActive(), false);
  assert.equal(guard.heartbeat(1600), false);
});

test('TalkPressGuard manual release cleanly resets state', () => {
  const guard = new TalkPressGuard(350);
  guard.press(500);
  assert.equal(guard.release(), true);
  assert.equal(guard.isActive(), false);
  assert.equal(guard.release(), false);
});

test('RemotePointerGuard rejects stale taps within 300ms after viewport change', () => {
  const guard = new RemotePointerGuard({ staleTapGuardMs: 300, maxDragIdleMs: 2000 });
  assert.equal(guard.shouldAcceptTap(1000).allowed, true);

  guard.markViewportChanged(1000);
  const rejected = guard.shouldAcceptTap(1150);
  assert.equal(rejected.allowed, false);
  assert.match(rejected.reason ?? '', /stale tap/i);

  assert.equal(guard.shouldAcceptTap(1300).allowed, true);
});

test('RemotePointerGuard expires abandoned drags and reports clean endDrag state', () => {
  const guard = new RemotePointerGuard({ staleTapGuardMs: 300, maxDragIdleMs: 2000 });
  assert.equal(guard.isDragging(), false);

  guard.startDrag(1000);
  assert.equal(guard.isDragging(), true);
  guard.updateDrag(2500);
  assert.equal(guard.checkDragExpired(4000), false);
  assert.equal(guard.checkDragExpired(4600), true);
  assert.equal(guard.isDragging(), false);

  guard.startDrag(5000);
  assert.equal(guard.endDrag(), true);
  assert.equal(guard.endDrag(), false);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertPhoneElementStillActionable,
  assertPhoneSnapshotFresh,
  compilePhoneSnapshot,
  findHomeShortcutElement,
  findPhoneElement,
  isLikelyPhoneLauncherPackage,
  pagePhoneSnapshot,
  parsePhoneBridgeTree,
  parseUiAutomatorXml,
  PhoneSnapshotStore,
} from './phone-observation.ts';

const tree = [
  'node0 pkg=com.android.settings cls=android.widget.FrameLayout id=null text=null desc=null bounds=Rect(0, 0 - 1080, 2400) clickable=false focusable=false',
  'node1 pkg=com.android.settings cls=android.widget.Button id=com.android.settings:id/save text=Save desc=null bounds=Rect(40, 200 - 240, 280) clickable=true focusable=true',
  'node1 pkg=com.android.settings cls=android.widget.EditText id=com.android.settings:id/name text=Phone desc=Name bounds=Rect(40, 320 - 640, 400) clickable=true focusable=true',
].join('\n');

test('phone bridge trees compile into snapshot-bound elements', () => {
  const nodes = parsePhoneBridgeTree(tree);
  assert.equal(nodes.length, 2);
  const snapshot = compilePhoneSnapshot({
    nodes,
    activeApp: 'com.android.settings',
    width: 1080,
    height: 2400,
    source: 'phone_bridge',
  });
  assert.match(snapshot.snapshot_id, /^psnap_/);
  assert.equal(snapshot.elements[0].element_id, 'ph_01');
  assert.deepEqual(snapshot.elements[0].actions, ['click']);
  assert.ok(snapshot.elements[1].actions.includes('set_value'));
  assert.equal(findPhoneElement(snapshot, 'Save')?.element_id, 'ph_01');
  const newer = parsePhoneBridgeTree(
    'node1 pkg=com.android.settings cls=android.widget.EditText id=id/name text= desc=Name bounds=Rect(40, 320 - 640, 400) clickable=true focusable=true password=false editable=true longclickable=false scrollable=false',
  );
  assert.equal(newer[0]?.editable, true);
  assert.equal(newer[0]?.desc, 'Name');
});

test('uiautomator XML compiles the same phone controls', () => {
  const xml =
    '<hierarchy><node text="Save" resource-id="id/save" class="android.widget.Button" content-desc="" clickable="true" long-clickable="false" editable="false" scrollable="false" password="false" enabled="true" bounds="[40,200][240,280]" /></hierarchy>';
  const nodes = parseUiAutomatorXml(xml);
  assert.equal(nodes[0].text, 'Save');
  assert.equal(nodes[0].clickable, true);
});

test('stale, moved, and missing phone controls are refused', () => {
  const store = new PhoneSnapshotStore();
  const snapshot = store.remember(
    compilePhoneSnapshot({
      nodes: parsePhoneBridgeTree(tree),
      activeApp: 'com.android.settings',
      width: 1080,
      height: 2400,
      source: 'phone_bridge',
    }),
  );
  assert.equal(assertPhoneSnapshotFresh(snapshot, snapshot.snapshot_id).snapshot_id, snapshot.snapshot_id);
  const stale = { ...snapshot, timestamp: new Date(Date.now() - 40_000).toISOString() };
  assert.throws(() => assertPhoneSnapshotFresh(stale, stale.snapshot_id), /stale/);

  const live = compilePhoneSnapshot({
    nodes: parsePhoneBridgeTree(tree),
    activeApp: 'com.android.settings',
    width: 1080,
    height: 2400,
    source: 'phone_bridge',
  });
  assert.equal(assertPhoneElementStillActionable(snapshot.elements[0], live).rawName, 'Save');

  const movedTree = tree.replace('Rect(40, 200 - 240, 280)', 'Rect(40, 420 - 240, 500)');
  const moved = compilePhoneSnapshot({
    nodes: parsePhoneBridgeTree(movedTree),
    activeApp: 'com.android.settings',
    width: 1080,
    height: 2400,
    source: 'phone_bridge',
  });
  assert.throws(() => assertPhoneElementStillActionable(snapshot.elements[0], moved), /moved/);
  assert.throws(
    () => assertPhoneElementStillActionable(snapshot.elements[0], { ...live, elements: [] }),
    /no longer on screen/,
  );
});

test('phone snapshots can be paged and filtered', () => {
  const snapshot = compilePhoneSnapshot({
    nodes: parsePhoneBridgeTree(tree),
    activeApp: 'com.android.settings',
    width: 1080,
    height: 2400,
    source: 'phone_bridge',
  });
  const page = pagePhoneSnapshot(snapshot, { query: 'save', limit: 1 });
  assert.equal(page.totalElements, 1);
  assert.equal(page.elements[0].rawName, 'Save');
  assert.equal(page.complete, true);
});

test('isLikelyPhoneLauncherPackage distinguishes launchers from OmniDesk and regular apps', () => {
  assert.equal(isLikelyPhoneLauncherPackage('com.omnidesk.phone', 'com.omnidesk.phone'), false);
  assert.equal(isLikelyPhoneLauncherPackage('com.sec.android.app.launcher'), true);
  assert.equal(isLikelyPhoneLauncherPackage('com.miui.home'), true);
  assert.equal(isLikelyPhoneLauncherPackage('com.custom.desktop', 'com.custom.desktop'), true);
  assert.equal(isLikelyPhoneLauncherPackage('com.android.chrome', 'com.custom.desktop'), false);
  assert.equal(isLikelyPhoneLauncherPackage(null), false);
});

test('findHomeShortcutElement skips OmniDesk UI and oversized containers and handles Brave shortcut labels', () => {
  const omniSnap = compilePhoneSnapshot({
    activeApp: 'com.omnidesk.phone',
    width: 1080,
    height: 2400,
    source: 'phone_bridge',
    nodes: [
      {
        text: 'YT Music',
        desc: '',
        viewId: 'id/preset',
        className: 'android.widget.TextView',
        bounds: { x: 80, y: 400, width: 240, height: 80 },
        clickable: true,
        longClickable: false,
        editable: false,
        scrollable: false,
        password: false,
        enabled: true,
      },
    ],
  });
  assert.equal(findHomeShortcutElement(omniSnap, 'YT Music'), null);

  const homeSnap = compilePhoneSnapshot({
    activeApp: 'com.sec.android.app.launcher',
    launcherApp: 'com.sec.android.app.launcher',
    width: 1080,
    height: 2400,
    source: 'phone_bridge',
    nodes: [
      {
        text: 'YT Music',
        desc: '',
        viewId: 'id/workspace',
        className: 'android.view.ViewGroup',
        bounds: { x: 0, y: 0, width: 1080, height: 2200 },
        clickable: true,
        longClickable: false,
        editable: false,
        scrollable: true,
        password: false,
        enabled: true,
      },
      {
        text: 'YT Music, Brave - Beta',
        desc: '',
        viewId: 'id/icon',
        className: 'android.widget.TextView',
        bounds: { x: 100, y: 600, width: 200, height: 240 },
        clickable: true,
        longClickable: true,
        editable: false,
        scrollable: false,
        password: false,
        enabled: true,
      },
    ],
  });
  const hit = findHomeShortcutElement(homeSnap, 'YT Music');
  assert.ok(hit);
  assert.equal(hit.rawName, 'YT Music, Brave - Beta');

  const ytExp = findHomeShortcutElement(homeSnap, 'YouTube Music');
  assert.ok(ytExp);
  assert.equal(ytExp.rawName, 'YT Music, Brave - Beta');

  const multilineSnap = compilePhoneSnapshot({
    activeApp: 'com.google.android.apps.nexuslauncher',
    width: 1080,
    height: 2400,
    source: 'phone_bridge',
    nodes: [
      {
        text: 'YT\nMusic',
        desc: '',
        viewId: 'id/icon',
        className: 'android.widget.TextView',
        bounds: { x: 100, y: 600, width: 180, height: 200 },
        clickable: true,
        longClickable: false,
        editable: false,
        scrollable: false,
        password: false,
        enabled: true,
      },
    ],
  });
  const multiHit = findHomeShortcutElement(multilineSnap, 'YT Music');
  assert.ok(multiHit);
  assert.equal(multiHit.rawName, 'YT\nMusic');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import type { CompiledElement, CompiledUiSnapshot } from '../../shared/types.ts';
import {
  assertElementStillActionable,
  assertSnapshotFresh,
  pageCompiledSnapshot,
  SNAPSHOT_TTL_MS,
} from './observation-guard.ts';

function element(partial: Partial<CompiledElement> & Pick<CompiledElement, 'rawName'>): CompiledElement {
  return {
    element_id: partial.element_id ?? 'el_01',
    snapshot_id: partial.snapshot_id ?? 'snap_old',
    source: 'uia',
    name: partial.rawName,
    rawName: partial.rawName,
    controlType: partial.controlType ?? 'Button',
    bounds: partial.bounds ?? { x: 10, y: 20, width: 80, height: 24 },
    enabled: true,
  };
}

function snapshot(elements: CompiledElement[], timestamp = new Date().toISOString()): CompiledUiSnapshot {
  return {
    snapshot_id: 'snap_live',
    timestamp,
    environment: 'windows-native',
    activeWindow: 'Demo',
    activeWindowWrapped: 'Demo',
    ladderStepsUsed: ['read_tree'],
    webviewDetected: false,
    cdpRecommended: false,
    visionDisabled: true,
    elements,
    ocrLines: [],
    resolution: { width: 1280, height: 720 },
  };
}

test('stale or missing snapshots are refused before an action', () => {
  const fresh = snapshot([element({ rawName: 'Save' })]);
  assert.equal(assertSnapshotFresh(fresh, fresh.snapshot_id).snapshot_id, 'snap_live');
  assert.throws(() => assertSnapshotFresh(null, 'snap_missing'), /no longer retained/);
  const stale = snapshot([element({ rawName: 'Save' })], new Date(Date.now() - SNAPSHOT_TTL_MS - 5).toISOString());
  assert.throws(() => assertSnapshotFresh(stale, stale.snapshot_id), /stale/);
});

test('a moved or missing control is refused instead of clicked at the old point', () => {
  const original = element({ rawName: 'Save' });
  const live = snapshot([element({ rawName: 'Save', bounds: { x: 12, y: 22, width: 80, height: 24 } })]);
  assert.equal(assertElementStillActionable(original, live).rawName, 'Save');
  const moved = snapshot([element({ rawName: 'Save', bounds: { x: 200, y: 20, width: 80, height: 24 } })]);
  assert.throws(() => assertElementStillActionable(original, moved), /moved/);
  assert.throws(() => assertElementStillActionable(original, snapshot([])), /no longer on screen/);
});

test('compiled snapshots can be paged and filtered', () => {
  const compiled = snapshot([
    element({ element_id: 'el_01', rawName: 'Save' }),
    element({ element_id: 'el_02', rawName: 'Cancel' }),
    element({ element_id: 'el_03', rawName: 'Save As' }),
  ]);
  const page = pageCompiledSnapshot(compiled, { query: 'save', offset: 1, limit: 1 });
  assert.equal(page.totalElements, 2);
  assert.equal(page.elements[0].rawName, 'Save As');
  assert.equal(page.complete, true);
});

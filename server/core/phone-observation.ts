import crypto from 'node:crypto';
import { wrapUntrustedScreenData } from './safety.ts';
import {
  ELEMENT_MOVE_TOLERANCE_PX,
  SNAPSHOT_TTL_MS,
} from './observation-guard.ts';
import {
  compilePhoneSnapshot as compilePhoneSnapshotCore,
  findHomeShortcutElement,
  findPhoneElement,
  isLikelyPhoneLauncherPackage,
  nodesFromBridgePayload,
  pagePhoneSnapshot,
  parsePhoneBridgeTree,
  parseUiAutomatorXml,
  type PhoneCompiledElement,
  type PhoneCompiledSnapshot,
  type PhoneUiNode,
} from '../../shared/phone-observation-core.ts';

export {
  findHomeShortcutElement,
  findPhoneElement,
  isLikelyPhoneLauncherPackage,
  nodesFromBridgePayload,
  pagePhoneSnapshot,
  parsePhoneBridgeTree,
  parseUiAutomatorXml,
  type PhoneCompiledElement,
  type PhoneCompiledSnapshot,
  type PhoneUiNode,
};

export function compilePhoneSnapshot(input: {
  nodes: PhoneUiNode[];
  activeApp: string | null;
  launcherApp?: string | null;
  width: number;
  height: number;
  source: PhoneCompiledSnapshot['source'];
}): PhoneCompiledSnapshot {
  return compilePhoneSnapshotCore({
    ...input,
    snapshotId: `psnap_${crypto.randomUUID().slice(0, 8)}`,
    wrapName: wrapUntrustedScreenData,
  });
}

export class PhoneSnapshotStore {
  private last: PhoneCompiledSnapshot | null = null;
  private readonly byId = new Map<string, PhoneCompiledSnapshot>();

  remember(snapshot: PhoneCompiledSnapshot): PhoneCompiledSnapshot {
    this.last = snapshot;
    this.byId.set(snapshot.snapshot_id, snapshot);
    if (this.byId.size > 8) {
      const oldest = this.byId.keys().next().value;
      if (oldest) this.byId.delete(oldest);
    }
    return snapshot;
  }

  getLast(): PhoneCompiledSnapshot | null {
    return this.last;
  }

  get(snapshotId: string): PhoneCompiledSnapshot | null {
    return this.byId.get(snapshotId) ?? null;
  }
}

export function assertPhoneSnapshotFresh(
  snapshot: PhoneCompiledSnapshot | null | undefined,
  snapshotId: string,
  now = Date.now(),
): PhoneCompiledSnapshot {
  if (!snapshot) {
    throw new Error(
      `Phone snapshot ${snapshotId} is no longer retained. Read the phone screen again before acting.`,
    );
  }
  const age = Math.max(0, now - Date.parse(snapshot.timestamp));
  if (!Number.isFinite(Date.parse(snapshot.timestamp)) || age > SNAPSHOT_TTL_MS) {
    throw new Error(
      `Phone snapshot ${snapshot.snapshot_id} is stale. Read the phone screen again before acting.`,
    );
  }
  return snapshot;
}

function centerOf(bounds: PhoneCompiledElement['bounds']): { x: number; y: number } {
  return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
}

export function assertPhoneElementStillActionable(
  original: PhoneCompiledElement,
  live: PhoneCompiledSnapshot,
): PhoneCompiledElement {
  const candidates = live.elements.filter(
    (el) =>
      el.rawName === original.rawName &&
      el.className === original.className &&
      el.enabled !== false,
  );
  if (candidates.length === 0) {
    throw new Error(
      `Phone element "${original.rawName || original.element_id}" from ${original.snapshot_id} is no longer on screen. Read the phone screen again before acting.`,
    );
  }
  const origin = centerOf(original.bounds);
  let best = candidates[0];
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    const point = centerOf(candidate.bounds);
    const distance = Math.hypot(point.x - origin.x, point.y - origin.y);
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  if (bestDistance > ELEMENT_MOVE_TOLERANCE_PX) {
    throw new Error(
      `Phone element "${original.rawName || original.element_id}" moved ${Math.round(bestDistance)}px since ${original.snapshot_id}. Read the phone screen again before acting.`,
    );
  }
  return best;
}

import crypto from 'node:crypto';
import { wrapUntrustedScreenData } from './safety.ts';
import {
  ELEMENT_MOVE_TOLERANCE_PX,
  SNAPSHOT_TTL_MS,
} from './observation-guard.ts';

export interface PhoneUiNode {
  text: string;
  desc: string;
  viewId: string;
  className: string;
  bounds: { x: number; y: number; width: number; height: number };
  clickable: boolean;
  longClickable: boolean;
  editable: boolean;
  scrollable: boolean;
  password: boolean;
  enabled: boolean;
}

export interface PhoneCompiledElement {
  element_id: string;
  snapshot_id: string;
  name: string;
  rawName: string;
  className: string;
  viewId: string;
  bounds: { x: number; y: number; width: number; height: number };
  x: number;
  y: number;
  actions: string[];
  password: boolean;
  enabled: boolean;
}

export interface PhoneCompiledSnapshot {
  snapshot_id: string;
  timestamp: string;
  activeApp: string | null;
  launcherApp?: string | null;
  width: number;
  height: number;
  source: 'phone_bridge' | 'adb';
  elements: PhoneCompiledElement[];
  totalElements?: number;
  offset?: number;
  limit?: number;
  complete?: boolean;
}

const MAX_PHONE_NODES = 400;

function field(line: string, key: string, nextKeys: string[]): string {
  const start = line.indexOf(`${key}=`);
  if (start < 0) return '';
  const valueStart = start + key.length + 1;
  let end = line.length;
  for (const next of nextKeys) {
    const at = line.indexOf(` ${next}=`, valueStart);
    if (at >= 0 && at < end) end = at;
  }
  return line.slice(valueStart, end).trim();
}

function parseRect(raw: string): PhoneUiNode['bounds'] | null {
  const match = /Rect\((-?\d+),\s*(-?\d+)\s*-\s*(-?\d+),\s*(-?\d+)\)/.exec(raw);
  if (!match) return null;
  const left = Number(match[1]);
  const top = Number(match[2]);
  const right = Number(match[3]);
  const bottom = Number(match[4]);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function useful(node: PhoneUiNode): boolean {
  if (node.bounds.width <= 0 || node.bounds.height <= 0) return false;
  return Boolean(
    node.text ||
      node.desc ||
      (node.viewId && node.viewId !== 'null') ||
      node.clickable ||
      node.editable ||
      node.longClickable,
  );
}

export function parsePhoneBridgeTree(tree: string): PhoneUiNode[] {
  const nodes: PhoneUiNode[] = [];
  for (const line of tree.split(/\r?\n/)) {
    if (!line.startsWith('node')) continue;
    const bounds = parseRect(field(line, 'bounds', ['clickable', 'focusable', 'password', 'editable', 'longclickable', 'scrollable', 'actions']));
    if (!bounds) continue;
    const className = field(line, 'cls', ['id', 'text']);
    const node: PhoneUiNode = {
      text: emptyToken(field(line, 'text', ['desc'])),
      desc: emptyToken(field(line, 'desc', ['bounds'])),
      viewId: emptyToken(field(line, 'id', ['text'])),
      className,
      bounds,
      clickable: field(line, 'clickable', ['focusable', 'password', 'editable', 'longclickable', 'scrollable', 'actions']) === 'true',
      longClickable: field(line, 'longclickable', ['scrollable', 'actions', 'password']) === 'true',
      editable:
        field(line, 'editable', ['longclickable', 'scrollable', 'password', 'actions']) === 'true' ||
        /EditText|AutoCompleteTextView/.test(className),
      scrollable: field(line, 'scrollable', ['password', 'actions']) === 'true',
      password: field(line, 'password', ['editable', 'longclickable', 'scrollable', 'actions']) === 'true',
      enabled: true,
    };
    if (useful(node)) nodes.push(node);
    if (nodes.length >= MAX_PHONE_NODES) break;
  }
  return nodes;
}

function emptyToken(value: string): string {
  return !value || value === 'null' ? '' : value;
}

function attr(tag: string, name: string): string {
  const match = new RegExp(`\\b${name}="([^"]*)"`).exec(tag);
  return match ? decodeXml(match[1]) : '';
}

function decodeXml(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

export function parseUiAutomatorXml(xml: string): PhoneUiNode[] {
  const nodes: PhoneUiNode[] = [];
  const tags = xml.match(/<node\b[^>]*>/g) ?? [];
  for (const tag of tags) {
    const boundsMatch = /bounds="\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]"/.exec(tag);
    if (!boundsMatch) continue;
    const left = Number(boundsMatch[1]);
    const top = Number(boundsMatch[2]);
    const right = Number(boundsMatch[3]);
    const bottom = Number(boundsMatch[4]);
    const className = attr(tag, 'class');
    const node: PhoneUiNode = {
      text: attr(tag, 'text'),
      desc: attr(tag, 'content-desc'),
      viewId: attr(tag, 'resource-id'),
      className,
      bounds: { x: left, y: top, width: right - left, height: bottom - top },
      clickable: attr(tag, 'clickable') === 'true',
      longClickable: attr(tag, 'long-clickable') === 'true',
      editable: attr(tag, 'editable') === 'true' || /EditText|AutoCompleteTextView/.test(className),
      scrollable: attr(tag, 'scrollable') === 'true',
      password: attr(tag, 'password') === 'true',
      enabled: attr(tag, 'enabled') !== 'false',
    };
    if (useful(node)) nodes.push(node);
    if (nodes.length >= MAX_PHONE_NODES) break;
  }
  return nodes;
}

export function nodesFromBridgePayload(payload: { tree?: string; nodes?: unknown }): PhoneUiNode[] {
  if (Array.isArray(payload.nodes) && payload.nodes.length > 0) {
    const nodes: PhoneUiNode[] = [];
    for (const raw of payload.nodes) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const bounds = item.bounds && typeof item.bounds === 'object' ? (item.bounds as Record<string, unknown>) : null;
      if (!bounds) continue;
      const className = String(item.className ?? item.cls ?? '');
      const node: PhoneUiNode = {
        text: String(item.text ?? ''),
        desc: String(item.desc ?? ''),
        viewId: String(item.viewId ?? item.id ?? ''),
        className,
        bounds: {
          x: Number(bounds.x ?? 0),
          y: Number(bounds.y ?? 0),
          width: Number(bounds.width ?? 0),
          height: Number(bounds.height ?? 0),
        },
        clickable: item.clickable === true,
        longClickable: item.longClickable === true,
        editable: item.editable === true || /EditText|AutoCompleteTextView/.test(className),
        scrollable: item.scrollable === true,
        password: item.password === true,
        enabled: item.enabled !== false,
      };
      if (useful(node)) nodes.push(node);
      if (nodes.length >= MAX_PHONE_NODES) break;
    }
    if (nodes.length > 0) return nodes;
  }
  return parsePhoneBridgeTree(typeof payload.tree === 'string' ? payload.tree : '');
}

function actionsFor(node: PhoneUiNode): string[] {
  const actions: string[] = [];
  if (node.clickable) actions.push('click');
  if (node.longClickable) actions.push('long_press');
  if (node.editable && !node.password) actions.push('set_value');
  if (node.scrollable) actions.push('scroll');
  return actions;
}

function rawNameOf(node: PhoneUiNode): string {
  return node.text || node.desc || node.viewId || node.className;
}

function toNorm(pixel: number, size: number): number {
  return Math.max(0, Math.min(1000, Math.round((pixel / Math.max(1, size)) * 1000)));
}

export function compilePhoneSnapshot(input: {
  nodes: PhoneUiNode[];
  activeApp: string | null;
  launcherApp?: string | null;
  width: number;
  height: number;
  source: PhoneCompiledSnapshot['source'];
}): PhoneCompiledSnapshot {
  const snapshot_id = `psnap_${crypto.randomUUID().slice(0, 8)}`;
  const elements = input.nodes.map((node, index) => {
    const rawName = node.password ? '[password]' : rawNameOf(node);
    const cx = node.bounds.x + node.bounds.width / 2;
    const cy = node.bounds.y + node.bounds.height / 2;
    return {
      element_id: `ph_${String(index + 1).padStart(2, '0')}`,
      snapshot_id,
      name: wrapUntrustedScreenData(rawName),
      rawName,
      className: node.className,
      viewId: node.viewId,
      bounds: { ...node.bounds },
      x: toNorm(cx, input.width),
      y: toNorm(cy, input.height),
      actions: actionsFor(node),
      password: node.password,
      enabled: node.enabled,
    };
  });
  return {
    snapshot_id,
    timestamp: new Date().toISOString(),
    activeApp: input.activeApp,
    ...(input.launcherApp ? { launcherApp: input.launcherApp } : {}),
    width: input.width,
    height: input.height,
    source: input.source,
    elements,
  };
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
    throw new Error(`Phone snapshot ${snapshotId} is no longer retained. Read the phone screen again before acting.`);
  }
  const age = Math.max(0, now - Date.parse(snapshot.timestamp));
  if (!Number.isFinite(Date.parse(snapshot.timestamp)) || age > SNAPSHOT_TTL_MS) {
    throw new Error(`Phone snapshot ${snapshot.snapshot_id} is stale. Read the phone screen again before acting.`);
  }
  return snapshot;
}

function centerOf(bounds: PhoneCompiledElement['bounds']): { x: number; y: number } {
  return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
}

const KNOWN_LAUNCHER_SUBSTRINGS = [
  'launcher',
  'miui.home',
  'hilauncher',
  'sonymobile.home',
  'bitpit.launcher',
  'lawnchair',
  'trebuchet',
];

export function isLikelyPhoneLauncherPackage(
  pkg: string | null | undefined,
  knownLauncherPkg?: string | null,
): boolean {
  const clean = (pkg ?? '').trim().toLowerCase();
  if (!clean || clean === 'com.omnidesk.phone') return false;
  if (knownLauncherPkg && clean === knownLauncherPkg.trim().toLowerCase()) {
    return true;
  }
  return KNOWN_LAUNCHER_SUBSTRINGS.some((token) => clean.includes(token));
}

function normalizeShortcutLabel(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildShortcutQueryVariants(query: string): string[] {
  const base = normalizeShortcutLabel(query);
  if (!base) return [];
  const variants = new Set<string>([base]);
  if (/\byt\b/.test(base)) {
    variants.add(base.replace(/\byt\b/g, 'youtube'));
  }
  if (/\byoutube\b/.test(base)) {
    variants.add(base.replace(/\byoutube\b/g, 'yt'));
  }
  return Array.from(variants);
}

/**
 * Finds the best matching Home-screen shortcut element in a phone snapshot.
 * Skips OmniDesk's own UI and oversized launcher workspace containers.
 */
export function findHomeShortcutElement(
  snapshot: PhoneCompiledSnapshot | null | undefined,
  labelQuery: string,
): PhoneCompiledElement | null {
  if (!snapshot) return null;
  if (snapshot.activeApp && snapshot.activeApp.trim().toLowerCase() === 'com.omnidesk.phone') {
    return null;
  }
  const variants = buildShortcutQueryVariants(labelQuery);
  if (variants.length === 0) return null;

  const maxW = snapshot.width * 0.72;
  const maxH = snapshot.height * 0.45;
  const candidates: Array<{
    el: PhoneCompiledElement;
    score: number;
    clickable: number;
    area: number;
  }> = [];

  for (const el of snapshot.elements) {
    if (el.enabled === false || el.password) continue;
    if (el.bounds.width <= 0 || el.bounds.height <= 0) continue;
    if (el.bounds.width > maxW && el.bounds.height > maxH) continue;

    const raw = (el.rawName || '').trim();
    if (!raw) continue;
    const rawNorm = normalizeShortcutLabel(raw);
    if (!rawNorm) continue;

    const primarySegmentRaw = raw.split(/[,·•|\n]/)[0] ?? raw;
    const primaryNorm = normalizeShortcutLabel(primarySegmentRaw);
    const area = el.bounds.width * el.bounds.height;
    const clickable = el.actions.includes('click') ? 1 : 0;

    let bestScore = 0;
    for (const q of variants) {
      const qWords = q.split(' ').filter(Boolean);
      const shortLimit = Math.max(48, q.length * 3);
      if (rawNorm === q) {
        bestScore = Math.max(bestScore, 100);
      } else if (primaryNorm && primaryNorm === q) {
        bestScore = Math.max(bestScore, 90);
      } else if (
        rawNorm.length <= shortLimit &&
        qWords.length > 0 &&
        qWords.every((w) => {
          const hayWords = rawNorm.split(' ');
          return hayWords.includes(w) || (w.length >= 3 && rawNorm.includes(w));
        })
      ) {
        bestScore = Math.max(bestScore, 75);
      } else if (rawNorm.length <= shortLimit && rawNorm.includes(q)) {
        bestScore = Math.max(bestScore, 50);
      }
    }

    if (bestScore > 0) {
      candidates.push({ el, score: bestScore, clickable, area });
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.clickable !== a.clickable) return b.clickable - a.clickable;
    return a.area - b.area;
  });
  return candidates[0].el;
}

export function findPhoneElement(
  snapshot: PhoneCompiledSnapshot,
  query: string,
): PhoneCompiledElement | null {
  const needle = query.trim().toLowerCase();
  if (!needle) return null;
  const byId = snapshot.elements.find((el) => el.element_id.toLowerCase() === needle);
  if (byId) return byId;
  const matches = snapshot.elements.filter(
    (el) =>
      el.rawName.toLowerCase().includes(needle) ||
      el.viewId.toLowerCase().includes(needle) ||
      el.className.toLowerCase().includes(needle),
  );
  return matches.find((el) => el.actions.includes('click') || el.actions.includes('set_value')) ?? matches[0] ?? null;
}

export function assertPhoneElementStillActionable(
  original: PhoneCompiledElement,
  live: PhoneCompiledSnapshot,
): PhoneCompiledElement {
  const candidates = live.elements.filter(
    (el) => el.rawName === original.rawName && el.className === original.className && el.enabled !== false,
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

export function pagePhoneSnapshot(
  snapshot: PhoneCompiledSnapshot,
  options: { offset?: number; limit?: number; query?: string } = {},
): PhoneCompiledSnapshot {
  const query = options.query?.trim().toLowerCase() ?? '';
  const filtered = query
    ? snapshot.elements.filter(
        (el) =>
          el.rawName.toLowerCase().includes(query) ||
          el.className.toLowerCase().includes(query) ||
          el.viewId.toLowerCase().includes(query) ||
          el.element_id.toLowerCase() === query,
      )
    : snapshot.elements;
  const offset = Math.max(0, Math.floor(options.offset ?? 0));
  const limit =
    options.limit === undefined ? filtered.length : Math.max(1, Math.min(200, Math.floor(options.limit)));
  const elements = filtered.slice(offset, offset + limit);
  return {
    ...snapshot,
    elements,
    totalElements: filtered.length,
    offset,
    limit,
    complete: offset + elements.length >= filtered.length,
  };
}

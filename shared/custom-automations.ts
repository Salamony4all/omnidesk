import type {
  AndroidPhoneKey,
  CustomAutomation,
  CustomAutomationStep,
  CustomAutomationStepKind,
  MediaControlAction,
} from './types.ts';

export const MAX_CUSTOM_AUTOMATIONS = 50;
export const MAX_CUSTOM_AUTOMATION_STEPS = 20;

export const ALLOWED_AUTOMATION_STEP_KINDS = new Set<CustomAutomationStepKind>([
  'phone_tap_shortcut',
  'phone_launch_app',
  'phone_open_url',
  'phone_tap',
  'phone_type',
  'phone_key',
  'phone_scroll',
  'phone_media',
  'pc_launch_app',
  'pc_open_url',
  'pc_hotkey',
  'pc_command',
  'pc_media',
  'wait',
]);

export const MEDIA_CONTROL_OPTIONS: ReadonlyArray<{ id: MediaControlAction; label: string }> = [
  { id: 'play_pause', label: 'Play / Pause' },
  { id: 'play', label: 'Play' },
  { id: 'pause', label: 'Pause' },
  { id: 'next', label: 'Next Track' },
  { id: 'previous', label: 'Previous Track' },
  { id: 'stop', label: 'Stop Media' },
  { id: 'volume_up', label: 'Volume Up' },
  { id: 'volume_down', label: 'Volume Down' },
  { id: 'volume_mute', label: 'Mute / Unmute' },
];

/**
 * Normalizes a free-form media control token into a canonical MediaControlAction.
 */
export function normalizeMediaControlAction(raw: unknown): MediaControlAction | null {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  switch (clean) {
    case 'play_pause':
    case 'playpause':
    case 'media_play_pause':
      return 'play_pause';
    case 'play':
    case 'media_play':
    case 'resume':
      return 'play';
    case 'pause':
    case 'media_pause':
      return 'pause';
    case 'next':
    case 'next_track':
    case 'media_next':
    case 'skip':
      return 'next';
    case 'previous':
    case 'prev':
    case 'previous_track':
    case 'media_previous':
      return 'previous';
    case 'stop':
    case 'media_stop':
      return 'stop';
    case 'volume_up':
    case 'vol_up':
      return 'volume_up';
    case 'volume_down':
    case 'vol_down':
      return 'volume_down';
    case 'volume_mute':
    case 'mute':
    case 'unmute':
      return 'volume_mute';
    default:
      return null;
  }
}

export function mapMediaActionToAndroidKey(action: MediaControlAction): AndroidPhoneKey {
  switch (action) {
    case 'play_pause':
      return 'MEDIA_PLAY_PAUSE';
    case 'play':
      return 'MEDIA_PLAY';
    case 'pause':
      return 'MEDIA_PAUSE';
    case 'next':
      return 'MEDIA_NEXT';
    case 'previous':
      return 'MEDIA_PREVIOUS';
    case 'stop':
      return 'MEDIA_STOP';
    case 'volume_up':
      return 'VOLUME_UP';
    case 'volume_down':
      return 'VOLUME_DOWN';
    case 'volume_mute':
      return 'VOLUME_MUTE';
  }
}

export function mapMediaActionToWindowsHotkey(action: MediaControlAction): string {
  switch (action) {
    case 'play_pause':
    case 'play':
    case 'pause':
      return 'MediaPlayPause';
    case 'next':
      return 'MediaNextTrack';
    case 'previous':
      return 'MediaPreviousTrack';
    case 'stop':
      return 'MediaStop';
    case 'volume_up':
      return 'VolumeUp';
    case 'volume_down':
      return 'VolumeDown';
    case 'volume_mute':
      return 'VolumeMute';
  }
}

export const BROWSER_PRESET_OPTIONS = [
  { id: 'default', label: 'Default Browser' },
  { id: 'brave', label: 'Brave' },
  { id: 'brave_beta', label: 'Brave - Beta' },
  { id: 'chrome', label: 'Chrome' },
  { id: 'edge', label: 'Edge' },
  { id: 'firefox', label: 'Firefox' },
  { id: 'samsung', label: 'Samsung Internet' },
  { id: 'opera', label: 'Opera' },
] as const;

const LEADING_PREFIX_REGEX =
  /^(?:(?:hey|ok|okay)\s+(?:omni|omnidesk|gemini)|omni|omnidesk|gemini|please|can\s+you|could\s+you|would\s+you)\s+/i;

const TRAILING_DEVICE_POLITE_REGEX =
  /\s+(?:on\s+(?:the\s+|this\s+|my\s+)?(?:phone|android|mobile|pc|computer|desktop|windows|laptop)|right\s+now|now|please)$/i;

/**
 * Normalizes a spoken or typed phrase for reliable automation matching.
 */
export function normalizeAutomationPhrase(raw: string): string {
  if (!raw || typeof raw !== 'string') return '';
  let out = raw
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  for (let i = 0; i < 3; i += 1) {
    const next = out.replace(LEADING_PREFIX_REGEX, '').trim();
    if (next === out) break;
    out = next;
  }
  return out;
}

/**
 * Strips trailing device selectors ("on my phone", "on pc") and polite suffixes.
 */
export function stripTrailingDeviceAndPolite(phrase: string): string {
  let out = phrase.trim();
  for (let i = 0; i < 3; i += 1) {
    const next = out.replace(TRAILING_DEVICE_POLITE_REGEX, '').trim();
    if (next === out) break;
    out = next;
  }
  return out;
}

function makeSlugId(prefix: string, seed: string, idx: number): string {
  const base = seed
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 28);
  return `${prefix}_${base || 'item'}_${idx + 1}`;
}

function sanitizeStep(raw: unknown, idx: number): CustomAutomationStep | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const rawKind = typeof obj.kind === 'string' ? obj.kind.trim() : '';
  if (!ALLOWED_AUTOMATION_STEP_KINDS.has(rawKind as CustomAutomationStepKind)) {
    return null;
  }
  const kind = rawKind as CustomAutomationStepKind;
  const id =
    typeof obj.id === 'string' && obj.id.trim()
      ? obj.id.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)
      : makeSlugId('step', kind, idx);

  const step: CustomAutomationStep = { id, kind };

  if (typeof obj.value === 'string' && obj.value.trim()) {
    step.value = obj.value.trim().slice(0, 500);
  }
  if (typeof obj.url === 'string' && obj.url.trim()) {
    step.url = obj.url.trim().slice(0, 1000);
  }
  if (typeof obj.browser === 'string' && obj.browser.trim()) {
    step.browser = obj.browser.trim().slice(0, 120);
  }
  if (typeof obj.fallbackUrl === 'string' && obj.fallbackUrl.trim()) {
    step.fallbackUrl = obj.fallbackUrl.trim().slice(0, 1000);
  }
  if (typeof obj.x === 'number' && Number.isFinite(obj.x)) {
    step.x = Math.min(Math.max(Math.round(obj.x), 0), 1000);
  }
  if (typeof obj.y === 'number' && Number.isFinite(obj.y)) {
    step.y = Math.min(Math.max(Math.round(obj.y), 0), 1000);
  }
  if (
    obj.direction === 'up' ||
    obj.direction === 'down' ||
    obj.direction === 'left' ||
    obj.direction === 'right'
  ) {
    step.direction = obj.direction;
  }
  if (typeof obj.waitMs === 'number' && Number.isFinite(obj.waitMs)) {
    step.waitMs = Math.min(Math.max(Math.round(obj.waitMs), 50), 30_000);
  }
  if (typeof obj.pressEnter === 'boolean') {
    step.pressEnter = obj.pressEnter;
  }

  return step;
}

/**
 * Validates and normalizes persisted custom automations.
 */
export function sanitizeCustomAutomations(raw: unknown): CustomAutomation[] {
  if (!Array.isArray(raw)) return [];
  const out: CustomAutomation[] = [];
  const usedIds = new Set<string>();

  for (let i = 0; i < raw.length && out.length < MAX_CUSTOM_AUTOMATIONS; i += 1) {
    const entry = raw[i];
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 100) : '';
    if (!name) continue;

    let id =
      typeof obj.id === 'string' && obj.id.trim()
        ? obj.id.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)
        : makeSlugId('auto', name, i);
    if (usedIds.has(id)) {
      let suffix = 2;
      while (usedIds.has(`${id}_${suffix}`)) suffix += 1;
      id = `${id}_${suffix}`.slice(0, 64);
    }
    usedIds.add(id);

    const triggers: string[] = [];
    const seenTriggers = new Set<string>();
    if (Array.isArray(obj.triggers)) {
      for (const rawTrig of obj.triggers) {
        if (typeof rawTrig !== 'string') continue;
        const trimmed = rawTrig.trim().slice(0, 120);
        const norm = normalizeAutomationPhrase(trimmed);
        if (!trimmed || !norm || seenTriggers.has(norm)) continue;
        seenTriggers.add(norm);
        triggers.push(trimmed);
        if (triggers.length >= 20) break;
      }
    }

    const steps: CustomAutomationStep[] = [];
    if (Array.isArray(obj.steps)) {
      for (let s = 0; s < obj.steps.length && steps.length < MAX_CUSTOM_AUTOMATION_STEPS; s += 1) {
        const sanitized = sanitizeStep(obj.steps[s], s);
        if (sanitized) steps.push(sanitized);
      }
    }

    out.push({
      id,
      name,
      enabled: obj.enabled !== false,
      triggers,
      steps,
    });
  }

  return out;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Matches a spoken or typed utterance against enabled custom automations.
 * Exact matches (tier 3) take precedence over multi-word boundary matches (tier 2).
 * Single-word triggers only match exactly so they never hijack unrelated sentences.
 */
export function matchCustomAutomation(
  utterance: string,
  automations: readonly CustomAutomation[] | undefined,
): CustomAutomation | null {
  if (!utterance || !Array.isArray(automations) || automations.length === 0) return null;
  const norm = normalizeAutomationPhrase(utterance);
  if (!norm) return null;
  const stripped = stripTrailingDeviceAndPolite(norm);

  let best: CustomAutomation | null = null;
  let bestTier = 0;
  let bestLength = 0;

  for (const auto of automations) {
    if (!auto?.enabled || !Array.isArray(auto.triggers) || !Array.isArray(auto.steps)) continue;
    if (auto.triggers.length === 0 || auto.steps.length === 0) continue;

    for (const rawTrigger of auto.triggers) {
      const trigNorm = normalizeAutomationPhrase(rawTrigger);
      if (!trigNorm) continue;
      const trigStripped = stripTrailingDeviceAndPolite(trigNorm);

      let tier = 0;
      let matchLen = trigNorm.length;

      if (trigNorm === norm || trigNorm === stripped || (trigStripped && (trigStripped === norm || trigStripped === stripped))) {
        tier = 3;
        matchLen = Math.max(trigNorm.length, trigStripped.length);
      } else {
        const wordCount = trigNorm.split(' ').filter(Boolean).length;
        if (wordCount >= 2) {
          const pattern = new RegExp(`(?:^|\\s)${escapeRegex(trigNorm)}(?:\\s|$)`);
          if (pattern.test(norm) || (stripped && pattern.test(stripped))) {
            tier = 2;
            matchLen = trigNorm.length;
          }
        }
      }

      if (tier > bestTier || (tier === bestTier && tier > 0 && matchLen > bestLength)) {
        best = auto;
        bestTier = tier;
        bestLength = matchLen;
      }
    }
  }

  return best;
}

/**
 * Finds a custom automation by exact ID, exact normalized name, trigger phrase, or substring name.
 */
export function findCustomAutomationByNameOrId(
  query: string,
  automations: readonly CustomAutomation[] | undefined,
  opts?: { includeDisabled?: boolean },
): CustomAutomation | null {
  if (!query || !Array.isArray(automations) || automations.length === 0) return null;
  const trimmed = query.trim();
  if (!trimmed) return null;
  const pool = opts?.includeDisabled ? automations : automations.filter((a) => a.enabled);
  if (pool.length === 0) return null;

  const byId = pool.find((a) => a.id === trimmed);
  if (byId) return byId;

  const normQuery = normalizeAutomationPhrase(trimmed);
  const byExactName = pool.find((a) => normalizeAutomationPhrase(a.name) === normQuery);
  if (byExactName) return byExactName;

  const byTrigger = matchCustomAutomation(trimmed, pool);
  if (byTrigger) return byTrigger;

  const lower = trimmed.toLowerCase();
  const bySubstr = pool.find((a) => a.name.toLowerCase().includes(lower));
  return bySubstr ?? null;
}

/**
 * Returns true when an automation targets only phone actions (plus optional waits).
 */
export function isPhoneOnlyAutomation(automation: CustomAutomation): boolean {
  if (!automation?.steps || automation.steps.length === 0) return false;
  return (
    automation.steps.some((s) => s.kind.startsWith('phone_')) &&
    automation.steps.every((s) => s.kind.startsWith('phone_') || s.kind === 'wait')
  );
}

/**
 * Formats a concise human-readable summary for a single custom automation step.
 */
export function describeCustomAutomationStep(step: CustomAutomationStep): string {
  const browserSuffix =
    step.browser && step.browser !== 'default' ? ` in ${step.browser}` : '';
  switch (step.kind) {
    case 'phone_tap_shortcut':
      return `Phone: tap shortcut "${step.value || 'Shortcut'}"${
        step.fallbackUrl ? ` (fallback: ${step.fallbackUrl}${browserSuffix})` : ''
      }`;
    case 'phone_launch_app':
      return `Phone: open app "${step.value || ''}"`;
    case 'phone_open_url':
      return `Phone: open ${step.url || step.value || 'URL'}${browserSuffix}`;
    case 'phone_tap':
      return step.value
        ? `Phone: tap "${step.value}"`
        : `Phone: tap (${step.x ?? 500}, ${step.y ?? 500})`;
    case 'phone_type':
      return `Phone: type "${step.value || ''}"${step.pressEnter ? ' + Enter' : ''}`;
    case 'phone_key':
      return `Phone: press ${step.value || 'HOME'}`;
    case 'phone_scroll':
      return `Phone: scroll ${step.direction || 'down'}`;
    case 'phone_media': {
      const act = normalizeMediaControlAction(step.value) ?? 'play_pause';
      const label = MEDIA_CONTROL_OPTIONS.find((o) => o.id === act)?.label ?? act;
      return `Phone: media ${label}`;
    }
    case 'pc_launch_app':
      return `PC: open app "${step.value || ''}"`;
    case 'pc_open_url':
      return `PC: open ${step.url || step.value || 'URL'}${browserSuffix}`;
    case 'pc_hotkey':
      return `PC: hotkey ${step.value || ''}`;
    case 'pc_command':
      return `PC: run "${step.value || ''}"`;
    case 'pc_media': {
      const act = normalizeMediaControlAction(step.value) ?? 'play_pause';
      const label = MEDIA_CONTROL_OPTIONS.find((o) => o.id === act)?.label ?? act;
      return `PC: media ${label}`;
    }
    case 'wait':
      return `Wait ${step.waitMs ?? 500}ms`;
    default:
      return String(step.kind);
  }
}

export const CUSTOM_AUTOMATION_PRESETS: readonly Omit<CustomAutomation, 'id'>[] = [
  {
    name: 'Play YT Music (Phone Brave Shortcut)',
    enabled: true,
    triggers: ['play music', 'play yt music', 'open yt music'],
    steps: [
      {
        id: 'step_yt_shortcut',
        kind: 'phone_tap_shortcut',
        value: 'YT Music',
        fallbackUrl: 'https://music.youtube.com',
        browser: 'brave',
      },
    ],
  },
  {
    name: 'Open YT Music in Brave (Phone)',
    enabled: true,
    triggers: ['yt music in brave', 'youtube music brave'],
    steps: [
      {
        id: 'step_yt_phone_brave',
        kind: 'phone_open_url',
        url: 'https://music.youtube.com',
        browser: 'brave',
      },
    ],
  },
  {
    name: 'Play YT Music in Brave (PC)',
    enabled: true,
    triggers: ['play music on pc', 'yt music on pc'],
    steps: [
      {
        id: 'step_yt_pc_brave',
        kind: 'pc_open_url',
        url: 'https://music.youtube.com',
        browser: 'brave',
      },
    ],
  },
  {
    name: 'Pause / Resume Music (Phone Media)',
    enabled: true,
    triggers: ['pause music', 'resume music', 'toggle music'],
    steps: [
      {
        id: 'step_phone_play_pause',
        kind: 'phone_media',
        value: 'play_pause',
      },
    ],
  },
  {
    name: 'Next Song (Phone Media)',
    enabled: true,
    triggers: ['next song', 'skip song', 'next track'],
    steps: [
      {
        id: 'step_phone_next',
        kind: 'phone_media',
        value: 'next',
      },
    ],
  },
];

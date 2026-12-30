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

const TRAILING_POLITE_REGEX = /\s+(?:right\s+now|now|please)$/i;
const TRAILING_PC_SUFFIX_REGEX =
  /\s+on\s+(?:the\s+|this\s+|my\s+)?(?:pc|computer|desktop|windows|laptop)$/i;
const TRAILING_PHONE_SUFFIX_REGEX =
  /\s+on\s+(?:the\s+|this\s+|my\s+)?(?:phone|android|mobile)$/i;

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
 * Strips polite suffixes ("right now", "now", "please") without stripping device intent.
 */
export function stripTrailingPolite(phrase: string): string {
  let out = phrase.trim();
  for (let i = 0; i < 3; i += 1) {
    const next = out.replace(TRAILING_POLITE_REGEX, '').trim();
    if (next === out) break;
    out = next;
  }
  return out;
}

/**
 * Strips trailing device suffixes only for the specified matching device.
 */
export function stripMatchingDeviceSuffix(phrase: string, device: 'pc' | 'phone'): string {
  const re = device === 'pc' ? TRAILING_PC_SUFFIX_REGEX : TRAILING_PHONE_SUFFIX_REGEX;
  let out = stripTrailingPolite(phrase);
  for (let i = 0; i < 2; i += 1) {
    const next = stripTrailingPolite(out.replace(re, '').trim());
    if (next === out) break;
    out = next;
  }
  return out;
}

/**
 * Detects whether an utterance explicitly targets the PC or Phone.
 * Returns null if neither or both are mentioned.
 */
export function detectExplicitUtteranceDevice(raw: string): 'pc' | 'phone' | null {
  if (!raw || typeof raw !== 'string') return null;
  const hasPc = /\b(?:pc|computer|desktop|windows|laptop|taskbar)\b/i.test(raw);
  const hasPhone = /\b(?:phone|android|mobile)\b/i.test(raw);
  if (hasPc && !hasPhone) return 'pc';
  if (hasPhone && !hasPc) return 'phone';
  return null;
}

/**
 * Backward-compatible helper stripping polite suffixes and matching device suffixes.
 */
export function stripTrailingDeviceAndPolite(phrase: string): string {
  let out = stripTrailingPolite(phrase);
  for (let i = 0; i < 3; i += 1) {
    const next = stripTrailingPolite(
      out.replace(TRAILING_PC_SUFFIX_REGEX, '').replace(TRAILING_PHONE_SUFFIX_REGEX, '').trim(),
    );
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
 * Returns true when an automation targets only PC actions (plus optional waits).
 */
export function isPcOnlyAutomation(automation: CustomAutomation): boolean {
  if (!automation?.steps || automation.steps.length === 0) return false;
  return (
    automation.steps.some((s) => s.kind.startsWith('pc_')) &&
    automation.steps.every((s) => s.kind.startsWith('pc_') || s.kind === 'wait')
  );
}

/**
 * Classifies the target device(s) of a custom automation.
 */
export function getAutomationTargetDevice(automation: CustomAutomation): 'pc' | 'phone' | 'both' {
  if (isPhoneOnlyAutomation(automation)) return 'phone';
  if (isPcOnlyAutomation(automation)) return 'pc';
  return 'both';
}

/**
 * Migrates legacy saved automations by removing overly broad single-word "play" triggers
 * that hijack unrelated commands across devices.
 */
export function migrateLegacyCustomAutomations(
  automations: readonly CustomAutomation[],
): { automations: CustomAutomation[]; changed: boolean } {
  let changed = false;
  const migrated = automations.map((auto) => {
    if (!auto || !Array.isArray(auto.triggers)) return auto;
    const filtered = auto.triggers.filter((trig) => normalizeAutomationPhrase(trig) !== 'play');
    if (filtered.length === auto.triggers.length) return auto;
    changed = true;
    const nextTriggers = filtered.length > 0 ? filtered : [auto.name];
    return {
      ...auto,
      triggers: nextTriggers,
    };
  });
  return { automations: migrated, changed };
}

/**
 * Matches a spoken or typed utterance against enabled custom automations with strict
 * PC/Phone device isolation. Requires a full phrase match (after polite stripping and
 * matching-device suffix stripping) so generic triggers like "play music" never hijack
 * unrelated commands such as "play music on Spotify" or "play music on my PC".
 */
export function matchCustomAutomation(
  utterance: string,
  automations: readonly CustomAutomation[] | undefined,
  options?: { targetDevice?: 'pc' | 'phone' | null },
): CustomAutomation | null {
  if (!utterance || !Array.isArray(automations) || automations.length === 0) return null;
  const norm = normalizeAutomationPhrase(utterance);
  if (!norm) return null;

  const explicitDevice = detectExplicitUtteranceDevice(utterance);
  const effectiveDevice = explicitDevice ?? options?.targetDevice ?? null;
  const politeStripped = stripTrailingPolite(norm);

  let best: CustomAutomation | null = null;
  let bestScore = 0;
  let bestLength = 0;

  for (const auto of automations) {
    if (!auto?.enabled || !Array.isArray(auto.triggers) || !Array.isArray(auto.steps)) continue;
    if (auto.triggers.length === 0 || auto.steps.length === 0) continue;

    const autoDevice = getAutomationTargetDevice(auto);
    if (effectiveDevice === 'pc' && autoDevice === 'phone') continue;
    if (effectiveDevice === 'phone' && autoDevice === 'pc') continue;

    const utteranceForAuto =
      explicitDevice && autoDevice === explicitDevice
        ? stripMatchingDeviceSuffix(politeStripped, explicitDevice)
        : !explicitDevice && options?.targetDevice && autoDevice === options.targetDevice
          ? stripMatchingDeviceSuffix(politeStripped, options.targetDevice)
          : politeStripped;

    for (const rawTrigger of auto.triggers) {
      const trigNorm = normalizeAutomationPhrase(rawTrigger);
      if (!trigNorm) continue;
      const trigPolite = stripTrailingPolite(trigNorm);
      const trigForAuto =
        autoDevice === 'pc' || autoDevice === 'phone'
          ? stripMatchingDeviceSuffix(trigPolite, autoDevice)
          : trigPolite;

      let score = 0;
      let matchLen = trigNorm.length;

      if (trigNorm === norm || trigPolite === politeStripped) {
        score = 4;
        matchLen = Math.max(trigNorm.length, trigPolite.length);
      } else if (
        !(explicitDevice && autoDevice === 'both') &&
        (trigForAuto === utteranceForAuto ||
          trigPolite === utteranceForAuto ||
          trigForAuto === politeStripped)
      ) {
        score = 3;
        matchLen = Math.max(trigForAuto.length, trigPolite.length);
      }

      if (score > bestScore || (score === bestScore && score > 0 && matchLen > bestLength)) {
        best = auto;
        bestScore = score;
        bestLength = matchLen;
      }
    }
  }

  return best;
}

/**
 * Finds a custom automation by exact ID, exact normalized name, trigger phrase, or substring name,
 * respecting optional target device isolation.
 */
export function findCustomAutomationByNameOrId(
  query: string,
  automations: readonly CustomAutomation[] | undefined,
  opts?: { includeDisabled?: boolean; targetDevice?: 'pc' | 'phone' | null },
): CustomAutomation | null {
  if (!query || !Array.isArray(automations) || automations.length === 0) return null;
  const trimmed = query.trim();
  if (!trimmed) return null;
  const targetDevice = opts?.targetDevice ?? null;
  const pool = automations.filter((a) => {
    if (!opts?.includeDisabled && !a.enabled) return false;
    if (targetDevice) {
      const autoDevice = getAutomationTargetDevice(a);
      if (targetDevice === 'pc' && autoDevice === 'phone') return false;
      if (targetDevice === 'phone' && autoDevice === 'pc') return false;
    }
    return true;
  });
  if (pool.length === 0) return null;

  const byId = pool.find((a) => a.id === trimmed);
  if (byId) return byId;

  const normQuery = normalizeAutomationPhrase(trimmed);
  const byExactName = pool.find((a) => normalizeAutomationPhrase(a.name) === normQuery);
  if (byExactName) return byExactName;

  const byTrigger = matchCustomAutomation(trimmed, pool, { targetDevice });
  if (byTrigger) return byTrigger;

  const lower = trimmed.toLowerCase();
  const bySubstr = pool.find((a) => a.name.toLowerCase().includes(lower));
  return bySubstr ?? null;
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

/**
 * Finds the best enabled custom automation to embed directly into the Play button
 * for a given target device. Only selects automations with a real launch/tap/URL
 * step (skipping pure media-toggle automations so pressing Play never pauses music).
 */
export function findEmbeddedPlayMusicAutomation(
  automations: readonly CustomAutomation[] | undefined,
  targetDevice: 'pc' | 'phone',
): CustomAutomation | null {
  if (!Array.isArray(automations) || automations.length === 0) return null;

  const isActionableMusicLauncher = (auto: CustomAutomation): boolean =>
    auto.steps.some(
      (s) =>
        s.kind === 'phone_tap_shortcut' ||
        s.kind === 'phone_launch_app' ||
        s.kind === 'phone_open_url' ||
        s.kind === 'phone_tap' ||
        s.kind === 'pc_launch_app' ||
        s.kind === 'pc_open_url' ||
        s.kind === 'pc_command',
    );

  let best: CustomAutomation | null = null;
  let bestScore = 0;

  for (const auto of automations) {
    if (!auto?.enabled || !Array.isArray(auto.steps) || auto.steps.length === 0) continue;
    const autoDevice = getAutomationTargetDevice(auto);
    if (targetDevice === 'pc' && autoDevice === 'phone') continue;
    if (targetDevice === 'phone' && autoDevice === 'pc') continue;
    if (!isActionableMusicLauncher(auto)) continue;

    const haystacks = [auto.name, ...(Array.isArray(auto.triggers) ? auto.triggers : [])]
      .map((s) => normalizeAutomationPhrase(s))
      .filter(Boolean);

    let score = 0;
    for (const h of haystacks) {
      if (h === 'play music' || h === 'play the music') {
        score = Math.max(score, 10);
      } else if (/\b(?:play\s+music|yt\s+music|youtube\s+music)\b/.test(h)) {
        score = Math.max(score, 8);
      } else if (/\b(?:spotify|apple\s+music|soundcloud|deezer|tidal|music)\b/.test(h)) {
        score = Math.max(score, 6);
      }
    }
    if (score > 0 && autoDevice === targetDevice) {
      score += 1;
    }

    if (score > bestScore) {
      bestScore = score;
      best = auto;
    }
  }

  return best;
}

/**
 * Matches exact generic media-transport voice/chat commands ("pause music",
 * "next song", "volume up", etc.) so they execute directly through Media Control without
 * hijacking "play music" (which belongs to the embedded Play button / AI) or named song/app
 * requests like "play jazz on Spotify" or "play Allem Alby on YouTube Music".
 */
export function matchQuickMediaCommand(utterance: string): {
  action: MediaControlAction;
  label: string;
  explicitDevice: 'pc' | 'phone' | null;
} | null {
  if (!utterance || typeof utterance !== 'string') return null;
  const explicitDevice = detectExplicitUtteranceDevice(utterance);
  const norm = normalizeAutomationPhrase(utterance);
  if (!norm) return null;
  const cleaned = stripTrailingDeviceAndPolite(norm).replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;

  const patterns: Array<[RegExp, MediaControlAction, string]> = [
    [
      /^(?:play\s+pause|toggle\s+(?:music|media|playback)|resume(?:\s+(?:the\s+)?(?:music|media))?|unpause(?:\s+(?:the\s+)?(?:music|media))?)$/,
      'play_pause',
      'Play / Pause',
    ],
    [
      /^pause(?:\s+(?:the\s+)?(?:music|media|song|track|audio))?$/,
      'pause',
      'Pause',
    ],
    [
      /^stop\s+(?:the\s+)?(?:music|media|audio)$/,
      'stop',
      'Stop Media',
    ],
    [
      /^(?:next(?:\s+(?:song|track|music))?|skip(?:\s+(?:song|track))?)$/,
      'next',
      'Next Track',
    ],
    [
      /^(?:previous(?:\s+(?:song|track))?|prev(?:\s+(?:song|track))?|last\s+song|back\s+track)$/,
      'previous',
      'Previous Track',
    ],
    [
      /^(?:mute(?:\s+(?:audio|sound|volume))?|unmute(?:\s+(?:audio|sound|volume))?|toggle\s+mute)$/,
      'volume_mute',
      'Mute / Unmute',
    ],
    [
      /^(?:volume\s+up|turn\s+up(?:\s+(?:the\s+)?volume)?|louder)$/,
      'volume_up',
      'Volume Up',
    ],
    [
      /^(?:volume\s+down|turn\s+down(?:\s+(?:the\s+)?volume)?|quieter)$/,
      'volume_down',
      'Volume Down',
    ],
  ];

  for (const [re, action, label] of patterns) {
    if (re.test(cleaned)) {
      return { action, label, explicitDevice };
    }
  }
  return null;
}

export const CUSTOM_AUTOMATION_PRESETS: readonly Omit<CustomAutomation, 'id'>[] = [
  {
    name: 'Play YT Music (Phone Brave Shortcut)',
    enabled: true,
    triggers: ['play yt music', 'open yt music', 'play youtube music'],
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
    name: 'Play / Pause Music (Phone Media)',
    enabled: true,
    triggers: ['play music', 'pause music', 'resume music', 'toggle music'],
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

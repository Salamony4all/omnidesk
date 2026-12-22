export interface GitHubReleaseRecord {
  tag_name?: string;
  body?: string | null;
  html_url?: string;
  draft?: boolean;
  prerelease?: boolean;
}

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

export function normalizeVersionTag(raw: string): string {
  return raw.trim().replace(/^v/i, '');
}

export function parseSemver(raw: string): ParsedSemver | null {
  const cleaned = normalizeVersionTag(raw);
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(cleaned);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : [],
  };
}

/**
 * Returns >0 if a > b, <0 if a < b, 0 if equal (per SemVer 2.0.0).
 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) {
    return normalizeVersionTag(a).localeCompare(normalizeVersionTag(b));
  }

  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  if (pa.patch !== pb.patch) return pa.patch - pb.patch;

  const aPre = pa.prerelease;
  const bPre = pb.prerelease;
  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0) return 1; // Release > prerelease
  if (bPre.length === 0) return -1;

  const len = Math.max(aPre.length, bPre.length);
  for (let i = 0; i < len; i++) {
    if (i >= aPre.length) return -1;
    if (i >= bPre.length) return 1;
    const ai = aPre[i];
    const bi = bPre[i];
    if (ai === bi) continue;
    const aNum = /^\d+$/.test(ai);
    const bNum = /^\d+$/.test(bi);
    if (aNum && bNum) return Number(ai) - Number(bi);
    if (aNum) return -1;
    if (bNum) return 1;
    return ai.localeCompare(bi);
  }
  return 0;
}

export function isVersionNewer(candidate: string, current: string): boolean {
  return compareSemver(candidate, current) > 0;
}

export function selectReleaseForChannel(
  releases: GitHubReleaseRecord[],
  channel: 'stable' | 'beta',
): GitHubReleaseRecord | null {
  const eligible = releases.filter((r) => {
    if (!r || r.draft || !r.tag_name) return false;
    if (channel === 'stable' && r.prerelease) return false;
    return true;
  });

  if (eligible.length === 0) return null;

  return eligible.reduce((best, cur) =>
    compareSemver(cur.tag_name || '', best.tag_name || '') > 0 ? cur : best,
  );
}

function cleanReleaseText(text: string): string {
  const cleaned = text
    .replace(/<[^>]+>/g, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= 320) return cleaned;
  return `${cleaned.slice(0, 317).trimEnd()}...`;
}

export function formatReleaseNotes(
  rawNotes: string | Array<{ version?: string; note?: string | null }> | null | undefined,
  fallback: string,
): string {
  if (typeof rawNotes === 'string') {
    const cleaned = cleanReleaseText(rawNotes);
    return cleaned || fallback;
  }
  if (Array.isArray(rawNotes)) {
    const joined = rawNotes
      .map((entry) => {
        const noteText = cleanReleaseText(entry?.note ?? '');
        if (!noteText) return '';
        return entry?.version ? `v${normalizeVersionTag(entry.version)}: ${noteText}` : noteText;
      })
      .filter(Boolean)
      .join(' · ');
    return cleanReleaseText(joined) || fallback;
  }
  return fallback;
}

export const DEFAULT_UPDATE_RECHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

export interface StartupUpdateCheckOptions {
  autoCheckOnStartup: boolean;
  isTestEnv?: boolean;
  lastCheckedAt?: string | number | null;
  nowMs?: number;
  minIntervalMs?: number;
}

/**
 * Pure gating decision for automatic update detection on startup or OS wake/resume.
 * Suppresses outbound GitHub checks when disabled by user preference, inside automated
 * test suites, or when a recent check already ran inside the cooldown window.
 */
export function shouldTriggerStartupUpdateCheck(options: StartupUpdateCheckOptions): boolean {
  if (!options.autoCheckOnStartup) return false;
  if (options.isTestEnv) return false;

  const minInterval = options.minIntervalMs ?? DEFAULT_UPDATE_RECHECK_INTERVAL_MS;
  if (options.lastCheckedAt != null) {
    const parsedLast =
      typeof options.lastCheckedAt === 'number'
        ? options.lastCheckedAt
        : Date.parse(options.lastCheckedAt);
    if (Number.isFinite(parsedLast) && parsedLast > 0) {
      const now = options.nowMs ?? Date.now();
      if (now - parsedLast < minInterval) {
        return false;
      }
    }
  }

  return true;
}


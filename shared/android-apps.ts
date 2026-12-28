import type { InstalledBrowserOption } from './types.ts';

export const KNOWN_ANDROID_APPS: Readonly<Record<string, string>> = {
  chrome: 'com.android.chrome',
  browser: 'com.android.chrome',
  brave: 'com.brave.browser',
  'brave - beta': 'com.brave.browser_beta',
  'brave beta': 'com.brave.browser_beta',
  brave_beta: 'com.brave.browser_beta',
  'brave nightly': 'com.brave.browser_nightly',
  'chrome beta': 'com.chrome.beta',
  firefox: 'org.mozilla.firefox',
  'firefox beta': 'org.mozilla.firefox_beta',
  edge: 'com.microsoft.emmx',
  'edge beta': 'com.microsoft.emmx.beta',
  opera: 'com.opera.browser',
  'samsung internet': 'com.sec.android.app.sbrowser',
  whatsapp: 'com.whatsapp',
  messages: 'com.google.android.apps.messaging',
  sms: 'com.google.android.apps.messaging',
  youtube: 'com.google.android.youtube',
  settings: 'com.android.settings',
  spotify: 'com.spotify.music',
  maps: 'com.google.android.apps.maps',
  'google maps': 'com.google.android.apps.maps',
  gmail: 'com.google.android.gm',
  mail: 'com.google.android.gm',
  telegram: 'org.telegram.messenger',
  instagram: 'com.instagram.android',
  camera: 'com.android.camera2',
  clock: 'com.google.android.deskclock',
  alarm: 'com.google.android.deskclock',
  calculator: 'com.google.android.calculator',
  calendar: 'com.google.android.calendar',
  contacts: 'com.google.android.contacts',
  phone: 'com.google.android.dialer',
  dialer: 'com.google.android.dialer',
  photos: 'com.google.android.apps.photos',
  files: 'com.google.android.apps.nbu.files',
  notes: 'com.google.android.keep',
  keep: 'com.google.android.keep',
  'play store': 'com.android.vending',
  playstore: 'com.android.vending',
};

export const KNOWN_ANDROID_BROWSER_PACKAGES: ReadonlyArray<{
  id: string;
  label: string;
  packageName: string;
}> = [
  { id: 'com.brave.browser', label: 'Brave', packageName: 'com.brave.browser' },
  { id: 'com.brave.browser_beta', label: 'Brave - Beta', packageName: 'com.brave.browser_beta' },
  { id: 'com.brave.browser_nightly', label: 'Brave Nightly', packageName: 'com.brave.browser_nightly' },
  { id: 'com.android.chrome', label: 'Chrome', packageName: 'com.android.chrome' },
  { id: 'com.chrome.beta', label: 'Chrome Beta', packageName: 'com.chrome.beta' },
  { id: 'org.mozilla.firefox', label: 'Firefox', packageName: 'org.mozilla.firefox' },
  { id: 'org.mozilla.firefox_beta', label: 'Firefox Beta', packageName: 'org.mozilla.firefox_beta' },
  { id: 'com.microsoft.emmx', label: 'Edge', packageName: 'com.microsoft.emmx' },
  { id: 'com.microsoft.emmx.beta', label: 'Edge Beta', packageName: 'com.microsoft.emmx.beta' },
  { id: 'com.sec.android.app.sbrowser', label: 'Samsung Internet', packageName: 'com.sec.android.app.sbrowser' },
  { id: 'com.opera.browser', label: 'Opera', packageName: 'com.opera.browser' },
  { id: 'com.vivaldi.browser', label: 'Vivaldi', packageName: 'com.vivaldi.browser' },
  { id: 'com.duckduckgo.mobile.android', label: 'DuckDuckGo', packageName: 'com.duckduckgo.mobile.android' },
];

const BROWSER_PKG_RE =
  /^(com\.brave\.browser|com\.android\.chrome|com\.chrome\.|org\.mozilla\.(firefox|fenix|focus)|com\.microsoft\.emmx|com\.opera\.|com\.sec\.android\.app\.sbrowser|com\.vivaldi\.browser|com\.duckduckgo\.mobile\.android|com\.kiwibrowser\.|com\.yandex\.browser|com\.UCMobile|com\.heytap\.browser|com\.mi\.globalbrowser|com\.android\.browser|org\.bromite\.|org\.cromite\.|com\.ecosia\.|app\.vanadium|com\.ghostery\.)/i;

const BROWSER_LABEL_RE =
  /\b(browser|brave|chrome|firefox|edge|opera|safari|vivaldi|duckduckgo|samsung internet|kiwi|bromite|cromite|ecosia|fenix)\b/i;

const BROWSER_CANDIDATE_MAP: Record<string, string[]> = {
  'brave beta': ['com.brave.browser_beta', 'com.brave.browser', 'com.brave.browser_nightly'],
  'brave nightly': ['com.brave.browser_nightly', 'com.brave.browser_beta', 'com.brave.browser'],
  brave: ['com.brave.browser', 'com.brave.browser_beta', 'com.brave.browser_nightly'],
  'chrome beta': ['com.chrome.beta', 'com.android.chrome', 'com.chrome.dev', 'com.chrome.canary'],
  chrome: ['com.android.chrome', 'com.chrome.beta', 'com.chrome.dev', 'com.chrome.canary'],
  'google chrome': ['com.android.chrome', 'com.chrome.beta', 'com.chrome.dev', 'com.chrome.canary'],
  'firefox beta': ['org.mozilla.firefox_beta', 'org.mozilla.firefox'],
  firefox: ['org.mozilla.firefox', 'org.mozilla.firefox_beta', 'org.mozilla.fenix'],
  'mozilla firefox': ['org.mozilla.firefox', 'org.mozilla.firefox_beta', 'org.mozilla.fenix'],
  'edge beta': ['com.microsoft.emmx.beta', 'com.microsoft.emmx'],
  edge: ['com.microsoft.emmx', 'com.microsoft.emmx.beta', 'com.microsoft.emmx.canary'],
  'microsoft edge': ['com.microsoft.emmx', 'com.microsoft.emmx.beta', 'com.microsoft.emmx.canary'],
  opera: ['com.opera.browser', 'com.opera.mini.native', 'com.opera.gx'],
  samsung: ['com.sec.android.app.sbrowser', 'com.sec.android.app.sbrowser.beta'],
  'samsung internet': ['com.sec.android.app.sbrowser', 'com.sec.android.app.sbrowser.beta'],
  vivaldi: ['com.vivaldi.browser', 'com.vivaldi.browser.snapshot'],
  duckduckgo: ['com.duckduckgo.mobile.android'],
};

export function validateAndroidPackageName(
  raw: string,
): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)+$/.test(trimmed) || trimmed.length > 128) {
    return { ok: false, error: 'Invalid Android package name (e.g. com.android.chrome).' };
  }
  return { ok: true, value: trimmed };
}

/**
 * Resolves either a common spoken app name (e.g. "WhatsApp", "YouTube", "Brave - Beta")
 * or an explicit Android package name (e.g. "com.whatsapp") into a validated package ID.
 */
export function resolveAndroidAppPackage(
  raw: string,
): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'App name or package name is required.' };
  }
  const normalized = trimmed.toLowerCase().replace(/\s+/g, ' ');
  const mapped = KNOWN_ANDROID_APPS[normalized];
  if (mapped) {
    return { ok: true, value: mapped };
  }
  return validateAndroidPackageName(trimmed);
}

/**
 * Extracts and deduplicates installed browser apps from a phone's `/apps` or `/browsers` list.
 */
export function extractInstalledBrowsersFromApps(
  apps: ReadonlyArray<{ label?: string; packageName?: string }>,
  options?: { assumeAllAreBrowsers?: boolean },
): InstalledBrowserOption[] {
  const seen = new Set<string>();
  const out: InstalledBrowserOption[] = [];
  for (const item of apps) {
    const pkg = String(item.packageName ?? '').trim();
    const label = String(item.label ?? '').trim() || pkg;
    if (!pkg || seen.has(pkg.toLowerCase())) continue;
    if (
      !options?.assumeAllAreBrowsers &&
      !BROWSER_PKG_RE.test(pkg) &&
      !BROWSER_LABEL_RE.test(label)
    ) {
      continue;
    }
    seen.add(pkg.toLowerCase());
    out.push({ id: pkg, label, packageName: pkg, source: 'installed' });
  }
  return out.sort((a, b) => a.label.localeCompare(b.label));
}

/**
 * Resolves a browser hint ("brave", "brave_beta", "Brave - Beta", or explicit package ID)
 * against the phone's detected browsers, falling back to `KNOWN_ANDROID_APPS`.
 */
export function resolveAndroidBrowserPackage(
  browserQuery: string | undefined | null,
  installedBrowsers: ReadonlyArray<InstalledBrowserOption> = [],
): string | null {
  const clean = (browserQuery ?? '').trim().toLowerCase();
  if (!clean || clean === 'default') return null;

  // Explicit package ID passed directly
  if (clean.includes('.') && validateAndroidPackageName(clean).ok) {
    return browserQuery!.trim();
  }

  const norm = clean.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  const findInstalled = (candidate: string): string | null => {
    const hit = installedBrowsers.find(
      (b) => (b.packageName || b.id).toLowerCase() === candidate.toLowerCase(),
    );
    return hit ? hit.packageName || hit.id : null;
  };

  if (installedBrowsers.length > 0) {
    for (const candidate of BROWSER_CANDIDATE_MAP[norm] ?? []) {
      const hit = findInstalled(candidate);
      if (hit) return hit;
    }

    const exact = installedBrowsers.find((b) => {
      const lbl = b.label.trim().toLowerCase();
      const lblNorm = lbl.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
      const pkg = (b.packageName || b.id).toLowerCase();
      return pkg === clean || lbl === clean || lblNorm === norm;
    });
    if (exact) return exact.packageName || exact.id;

    const prefix = installedBrowsers.find((b) => {
      const lblNorm = b.label.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
      return lblNorm.startsWith(norm);
    });
    if (prefix) return prefix.packageName || prefix.id;

    const contains = installedBrowsers.find((b) => {
      const lblNorm = b.label.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
      return lblNorm.includes(norm);
    });
    if (contains) return contains.packageName || contains.id;
  }

  const fallback =
    KNOWN_ANDROID_APPS[clean] ??
    KNOWN_ANDROID_APPS[norm] ??
    BROWSER_CANDIDATE_MAP[norm]?.[0] ??
    null;
  return fallback;
}

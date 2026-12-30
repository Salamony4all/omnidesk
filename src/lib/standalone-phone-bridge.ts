import {
  extractInstalledBrowsersFromApps,
  resolveAndroidAppPackage,
  resolveAndroidBrowserPackage,
} from '../../shared/android-apps.ts';
import {
  detectExplicitUtteranceDevice,
  findCustomAutomationByNameOrId,
  findEmbeddedPlayMusicAutomation,
  mapMediaActionToAndroidKey,
  matchCustomAutomation,
  matchQuickMediaCommand,
  normalizeMediaControlAction,
} from '../../shared/custom-automations.ts';
import {
  compilePhoneSnapshot,
  findHomeShortcutElement,
  findPhoneElement,
  isLikelyPhoneLauncherPackage,
  nodesFromBridgePayload,
  pagePhoneSnapshot,
  type PhoneCompiledSnapshot,
} from '../../shared/phone-observation-core.ts';
import type {
  AndroidPhoneActionInput,
  AndroidPhoneActionResult,
  AndroidPhoneKey,
  CustomAutomation,
  InstalledBrowserOption,
} from '../../shared/types.ts';

export interface StandaloneBridgeCaller {
  call: (path: string, method: string, body: string) => string;
}

export interface LocalPhoneStatus {
  ok: boolean;
  accessibility: boolean;
  width: number;
  height: number;
  activeApp: string | null;
  launcherApp: string | null;
  screenOn: boolean;
  locked: boolean;
  mediaPlaying?: boolean;
  error?: string;
}

export interface LocalPhoneApp {
  label: string;
  packageName: string;
}

export interface LocalPhoneScreenResult {
  ok: boolean;
  snapshot?: PhoneCompiledSnapshot;
  screenshotBase64?: string;
  screenshotMimeType?: string;
  error?: string;
}

export interface LocalAutomationResult {
  ok: boolean;
  automationId: string;
  name: string;
  summary: string;
  error?: string;
  stepResults: Array<{ stepId: string; kind: string; ok: boolean; summary: string; error?: string }>;
}

const ALLOWED_KEYS = new Set<string>([
  'HOME',
  'BACK',
  'RECENTS',
  'APP_SWITCH',
  'NOTIFICATIONS',
  'QUICK_SETTINGS',
  'POWER_DIALOG',
  'LOCK_SCREEN',
  'TAKE_SCREENSHOT',
  'WAKEUP',
  'ENTER',
  'DEL',
  'BACKSPACE',
  'VOLUME_UP',
  'VOLUME_DOWN',
  'VOLUME_MUTE',
  'MEDIA_PLAY_PAUSE',
  'MEDIA_PLAY',
  'MEDIA_PAUSE',
  'MEDIA_NEXT',
  'MEDIA_PREVIOUS',
  'MEDIA_STOP',
]);

const KEY_ALIASES: Record<string, string> = {
  PLAY_PAUSE: 'MEDIA_PLAY_PAUSE',
  PLAY: 'MEDIA_PLAY',
  PAUSE: 'MEDIA_PAUSE',
  NEXT: 'MEDIA_NEXT',
  PREVIOUS: 'MEDIA_PREVIOUS',
  PREV: 'MEDIA_PREVIOUS',
  MUTE: 'VOLUME_MUTE',
};

const snapshotHistory = new Map<string, PhoneCompiledSnapshot>();
let lastSnapshot: PhoneCompiledSnapshot | null = null;

function rememberSnapshot(snapshot: PhoneCompiledSnapshot): void {
  lastSnapshot = snapshot;
  snapshotHistory.set(snapshot.snapshot_id, snapshot);
  if (snapshotHistory.size > 8) {
    const oldest = snapshotHistory.keys().next().value;
    if (oldest) snapshotHistory.delete(oldest);
  }
}

export function getRetainedLocalSnapshot(snapshotId?: string): PhoneCompiledSnapshot | null {
  if (snapshotId) return snapshotHistory.get(snapshotId) ?? null;
  return lastSnapshot;
}

export function clearRetainedLocalSnapshots(): void {
  snapshotHistory.clear();
  lastSnapshot = null;
}

export function stopLocalPhoneGesture(caller?: StandaloneBridgeCaller): { ok: boolean } {
  const res = callLocalPhoneBridge('/stop', 'POST', {}, caller);
  return { ok: res.ok };
}

interface ExtendedNativePhoneBridge extends StandaloneBridgeCaller {
  returnToApp?: () => boolean;
  onTaskOverlayState?: (model: string, caption: string, running: boolean, targetName: string) => void;
  getTheme?: () => string;
  setTheme?: (theme: 'light' | 'dark') => void;
  updateEndpoints?: (endpointsJson: string) => void;
}

function defaultLiveNativeHost(): ExtendedNativePhoneBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as Window & { OmniPhoneLiveNative?: ExtendedNativePhoneBridge }).OmniPhoneLiveNative;
}

export function readNativeTheme(): 'light' | 'dark' | null {
  try {
    const raw = defaultLiveNativeHost()?.getTheme?.();
    if (raw === 'dark' || raw === 'light') return raw;
  } catch {
    // Ignore on older APK builds or browser contexts
  }
  return null;
}

export function syncNativeTheme(theme: 'light' | 'dark'): void {
  try {
    defaultLiveNativeHost()?.setTheme?.(theme);
  } catch {
    // Ignore on older APK builds or browser contexts
  }
}

export function returnToOmniPhoneApp(caller?: StandaloneBridgeCaller): boolean {
  const liveHost = defaultLiveNativeHost();
  try {
    if (liveHost && typeof liveHost.returnToApp === 'function') {
      return Boolean(liveHost.returnToApp());
    }
  } catch {
    // Fall through
  }
  const target = (caller ?? defaultBridgeCaller()) as ExtendedNativePhoneBridge | undefined;
  try {
    if (target && typeof target.returnToApp === 'function') {
      return Boolean(target.returnToApp());
    }
  } catch {
    // Fall through to dispatcher call
  }
  const res = callLocalPhoneBridge<{ returned?: boolean }>('/return-to-app', 'POST', {}, caller);
  return Boolean(res.ok && res.data?.returned);
}

export function syncNativeTaskOverlay(
  params: { model?: string; caption: string; running: boolean; target?: 'pc' | 'phone' },
  caller?: StandaloneBridgeCaller,
): void {
  const model = (params.model ?? '').trim();
  const caption = params.caption.trim();
  const targetName = params.target === 'pc' ? 'pc' : 'phone';
  const liveHost = defaultLiveNativeHost();
  try {
    if (liveHost && typeof liveHost.onTaskOverlayState === 'function') {
      liveHost.onTaskOverlayState(model, caption, params.running, targetName);
      return;
    }
  } catch {
    // Fall through
  }
  const target = (caller ?? defaultBridgeCaller()) as ExtendedNativePhoneBridge | undefined;
  try {
    if (target && typeof target.onTaskOverlayState === 'function') {
      target.onTaskOverlayState(model, caption, params.running, targetName);
      return;
    }
  } catch {
    // Fall through
  }
  if (hasLocalPhoneBridge(caller)) {
    callLocalPhoneBridge('/overlay-state', 'POST', {
      model,
      caption,
      running: params.running,
      target: targetName,
    }, caller);
  }
}

function defaultBridgeCaller(): StandaloneBridgeCaller | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as Window & { OmniPhoneBridge?: StandaloneBridgeCaller }).OmniPhoneBridge;
}

export function hasLocalPhoneBridge(caller?: StandaloneBridgeCaller): boolean {
  const target = caller ?? defaultBridgeCaller();
  return Boolean(target && typeof target.call === 'function');
}

export function callLocalPhoneBridge<T = Record<string, unknown>>(
  path: string,
  method: 'GET' | 'POST' = 'GET',
  bodyObj?: Record<string, unknown>,
  caller?: StandaloneBridgeCaller,
): { ok: boolean; status: number; data: T | null; error?: string } {
  const target = caller ?? defaultBridgeCaller();
  if (!target || typeof target.call !== 'function') {
    return {
      ok: false,
      status: 503,
      data: null,
      error: 'On-device phone bridge is only available inside the OmniDesk Android app.',
    };
  }
  try {
    const rawBody = bodyObj && method !== 'GET' ? JSON.stringify(bodyObj) : '';
    const envelopeRaw = target.call(path, method, rawBody);
    const envelope = JSON.parse(envelopeRaw) as { status?: number; body?: string };
    const status = typeof envelope.status === 'number' ? envelope.status : 200;
    let parsed: T | null = null;
    if (typeof envelope.body === 'string' && envelope.body.trim()) {
      try {
        parsed = JSON.parse(envelope.body) as T;
      } catch {
        parsed = null;
      }
    }
    const obj = parsed as { ok?: boolean; error?: string } | null;
    if (status >= 400 || obj?.ok === false) {
      return {
        ok: false,
        status,
        data: parsed,
        error: obj?.error || `Phone bridge HTTP ${status}`,
      };
    }
    return { ok: true, status, data: parsed };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      data: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function getLocalPhoneStatus(
  caller?: StandaloneBridgeCaller,
): Promise<LocalPhoneStatus> {
  const res = callLocalPhoneBridge<{
    ok?: boolean;
    accessibility?: boolean;
    width?: number;
    height?: number;
    activeApp?: string | null;
    launcherApp?: string | null;
    screenOn?: boolean;
    locked?: boolean;
    mediaPlaying?: boolean;
    error?: string;
  }>('/status', 'GET', undefined, caller);
  if (!res.ok || !res.data) {
    return {
      ok: false,
      accessibility: false,
      width: 1080,
      height: 2400,
      activeApp: null,
      launcherApp: null,
      screenOn: true,
      locked: false,
      mediaPlaying: false,
      error: res.error || 'Phone bridge unavailable',
    };
  }
  return {
    ok: true,
    accessibility: res.data.accessibility === true,
    width: typeof res.data.width === 'number' && res.data.width > 0 ? res.data.width : 1080,
    height: typeof res.data.height === 'number' && res.data.height > 0 ? res.data.height : 2400,
    activeApp: res.data.activeApp ?? null,
    launcherApp: res.data.launcherApp ?? null,
    screenOn: res.data.screenOn !== false,
    locked: res.data.locked === true,
    mediaPlaying: res.data.mediaPlaying === true,
  };
}

export async function listLocalPhoneApps(
  caller?: StandaloneBridgeCaller,
): Promise<{ ok: boolean; apps: LocalPhoneApp[]; error?: string }> {
  const res = callLocalPhoneBridge<{
    ok?: boolean;
    apps?: Array<{ label?: string; packageName?: string }>;
    error?: string;
  }>('/apps', 'GET', undefined, caller);
  if (!res.ok || !res.data || !Array.isArray(res.data.apps)) {
    return { ok: false, apps: [], error: res.error || 'Could not list installed apps.' };
  }
  return {
    ok: true,
    apps: res.data.apps
      .filter((a) => typeof a?.packageName === 'string' && a.packageName.trim())
      .map((a) => ({
        label: String(a.label ?? a.packageName ?? '').trim(),
        packageName: String(a.packageName ?? '').trim(),
      })),
  };
}

export async function listLocalPhoneBrowsers(
  caller?: StandaloneBridgeCaller,
): Promise<{ ok: boolean; browsers: InstalledBrowserOption[]; error?: string }> {
  const direct = callLocalPhoneBridge<{
    ok?: boolean;
    browsers?: Array<{ label?: string; packageName?: string }>;
    error?: string;
  }>('/browsers', 'GET', undefined, caller);

  if (direct.ok && direct.data && Array.isArray(direct.data.browsers)) {
    return {
      ok: true,
      browsers: extractInstalledBrowsersFromApps(direct.data.browsers, {
        assumeAllAreBrowsers: true,
      }),
    };
  }

  const apps = await listLocalPhoneApps(caller);
  if (!apps.ok) {
    return { ok: false, browsers: [], error: direct.error || apps.error };
  }
  return {
    ok: true,
    browsers: extractInstalledBrowsersFromApps(apps.apps),
  };
}

export async function captureLocalPhoneScreen(options?: {
  includeScreenshot?: boolean;
  query?: string;
  caller?: StandaloneBridgeCaller;
}): Promise<LocalPhoneScreenResult> {
  const caller = options?.caller;
  const status = await getLocalPhoneStatus(caller);
  if (!status.ok) {
    return { ok: false, error: status.error || 'Phone bridge unavailable.' };
  }
  if (!status.accessibility) {
    return {
      ok: false,
      error: 'Turn on OmniDesk Accessibility in Android Settings to read the phone screen.',
    };
  }
  const uiRes = callLocalPhoneBridge<{
    ok?: boolean;
    tree?: string;
    nodes?: unknown;
    activeApp?: string | null;
    launcherApp?: string | null;
    error?: string;
  }>('/ui', 'GET', undefined, caller);
  if (!uiRes.ok || !uiRes.data) {
    return { ok: false, error: uiRes.error || 'Could not inspect phone UI.' };
  }

  const nodes = nodesFromBridgePayload({
    tree: uiRes.data.tree,
    nodes: uiRes.data.nodes,
  });
  const compiled = compilePhoneSnapshot({
    nodes,
    activeApp: uiRes.data.activeApp ?? status.activeApp,
    launcherApp: uiRes.data.launcherApp ?? status.launcherApp,
    width: status.width,
    height: status.height,
    source: 'phone_bridge',
  });
  rememberSnapshot(compiled);

  const paged = pagePhoneSnapshot(compiled, {
    query: options?.query,
    limit: 120,
  });

  let screenshotBase64: string | undefined;
  let screenshotMimeType: string | undefined;
  if (options?.includeScreenshot) {
    const shotRes = callLocalPhoneBridge<{
      ok?: boolean;
      data?: string;
      mimeType?: string;
    }>('/screenshot', 'GET', undefined, caller);
    if (shotRes.ok && shotRes.data?.data) {
      screenshotBase64 = shotRes.data.data;
      screenshotMimeType = shotRes.data.mimeType || 'image/jpeg';
    }
  }

  return {
    ok: true,
    snapshot: paged,
    screenshotBase64,
    screenshotMimeType,
  };
}

function defaultWaitMs(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason || new Error('Aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, Math.max(50, Math.min(30_000, Math.round(ms))));
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason || new Error('Aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function mapNorm(val: number | undefined, size: number, fallback: number): number {
  const n = typeof val === 'number' && Number.isFinite(val) ? val : fallback;
  return Math.max(0, Math.min(size, Math.round((n / 1000) * size)));
}

export async function executeLocalPhoneAction(
  input: AndroidPhoneActionInput & { element_id?: string; label?: string; snapshot_id?: string },
  options?: { caller?: StandaloneBridgeCaller; signal?: AbortSignal },
): Promise<AndroidPhoneActionResult> {
  const caller = options?.caller;
  options?.signal?.throwIfAborted();

  if (input.action === 'list_apps') {
    const listed = await listLocalPhoneApps(caller);
    if (!listed.ok) {
      return { ok: false, action: 'list_apps', summary: 'Could not list apps', error: listed.error };
    }
    const query = (input.text ?? input.packageName ?? '').trim().toLowerCase();
    const filtered = query
      ? listed.apps.filter(
          (a) =>
            a.label.toLowerCase().includes(query) || a.packageName.toLowerCase().includes(query),
        )
      : listed.apps;
    return {
      ok: true,
      action: 'list_apps',
      summary: query
        ? `Found ${filtered.length} of ${listed.apps.length} apps matching "${query}"`
        : `Found ${listed.apps.length} launchable apps`,
      data: { apps: filtered, totalApps: listed.apps.length },
    };
  }

  if (input.action === 'clipboard_read') {
    const res = callLocalPhoneBridge<{ text?: string; error?: string }>(
      '/clipboard',
      'GET',
      undefined,
      caller,
    );
    if (!res.ok) {
      return { ok: false, action: 'clipboard_read', summary: 'Clipboard read failed', error: res.error };
    }
    const text = typeof res.data?.text === 'string' ? res.data.text : '';
    return {
      ok: true,
      action: 'clipboard_read',
      summary: `Read ${text.length} characters from clipboard`,
      data: { text },
    };
  }

  if (input.action === 'clipboard_write') {
    const text = input.text ?? '';
    const res = callLocalPhoneBridge('/clipboard', 'POST', { text }, caller);
    if (!res.ok) {
      return { ok: false, action: 'clipboard_write', summary: 'Clipboard copy failed', error: res.error };
    }
    return {
      ok: true,
      action: 'clipboard_write',
      summary: `Copied ${text.length} characters to clipboard`,
    };
  }

  if (input.action === 'wake') {
    const res = callLocalPhoneBridge('/wake', 'POST', {}, caller);
    if (!res.ok) {
      return { ok: false, action: 'wake', summary: 'Could not wake screen', error: res.error };
    }
    return { ok: true, action: 'wake', summary: 'Woke phone screen' };
  }

  if (input.action === 'open_url') {
    const url = (input.url ?? input.text ?? '').trim();
    if (!url) {
      return { ok: false, action: 'open_url', summary: 'Missing URL', error: 'URL is required.' };
    }
    const payload: Record<string, unknown> = { url };
    const cleanBrowser = input.browser?.trim();
    let displayBrowser = '';
    if (cleanBrowser && cleanBrowser.toLowerCase() !== 'default') {
      const browsersRes = await listLocalPhoneBrowsers(caller).catch(() => null);
      const resolvedPkg = resolveAndroidBrowserPackage(
        cleanBrowser,
        browsersRes?.ok ? browsersRes.browsers : [],
      );
      if (resolvedPkg) {
        payload.browser = resolvedPkg;
        displayBrowser =
          browsersRes?.browsers.find((b) => b.packageName === resolvedPkg)?.label || cleanBrowser;
      } else {
        payload.browser = cleanBrowser;
        displayBrowser = cleanBrowser;
      }
    }
    const res = callLocalPhoneBridge('/open_url', 'POST', payload, caller);
    if (!res.ok) {
      return { ok: false, action: 'open_url', summary: `Could not open ${url}`, error: res.error };
    }
    return {
      ok: true,
      action: 'open_url',
      summary: displayBrowser ? `Opened ${url} in ${displayBrowser}` : `Opened ${url}`,
    };
  }

  if (input.action === 'launch_app') {
    const rawTarget = (input.packageName ?? input.text ?? '').trim();
    if (!rawTarget) {
      return {
        ok: false,
        action: 'launch_app',
        summary: 'Missing app name',
        error: 'App name or package name is required.',
      };
    }
    const resolved = resolveAndroidAppPackage(rawTarget);
    let targetPkg = resolved.ok ? resolved.value : rawTarget;
    if (!resolved.ok) {
      const listed = await listLocalPhoneApps(caller).catch(() => null);
      if (listed?.ok) {
        const needle = rawTarget.toLowerCase();
        const exact = listed.apps.find(
          (a) => a.label.toLowerCase() === needle || a.packageName.toLowerCase() === needle,
        );
        const partial =
          exact ??
          listed.apps.find(
            (a) =>
              a.label.toLowerCase().includes(needle) || a.packageName.toLowerCase().includes(needle),
          );
        if (partial) targetPkg = partial.packageName;
      }
    }
    const res = callLocalPhoneBridge<{ result?: string; error?: string }>(
      '/launch',
      'POST',
      { package: targetPkg },
      caller,
    );
    if (!res.ok || (res.data?.result && res.data.result.startsWith('launch_failed'))) {
      return {
        ok: false,
        action: 'launch_app',
        summary: `Could not open ${rawTarget}`,
        error: res.error || res.data?.result || 'App launch failed.',
      };
    }
    return { ok: true, action: 'launch_app', summary: `Opened ${rawTarget}` };
  }

  const status = await getLocalPhoneStatus(caller);
  if (!status.ok) {
    return {
      ok: false,
      action: input.action,
      summary: 'Phone bridge unavailable',
      error: status.error,
    };
  }
  if (!status.accessibility) {
    return {
      ok: false,
      action: input.action,
      summary: 'Accessibility not enabled',
      error: 'Turn on OmniDesk Accessibility in Android Settings to control this phone.',
    };
  }

  const { width, height } = status;

  switch (input.action) {
    case 'tap':
    case 'long_press': {
      let px = mapNorm(input.x, width, 500);
      let py = mapNorm(input.y, height, 500);
      let matchedLabel = '';

      if (input.element_id) {
        const snap = getRetainedLocalSnapshot(input.snapshot_id);
        const found = snap ? findPhoneElement(snap, input.element_id) : null;
        if (!found) {
          return {
            ok: false,
            action: input.action,
            summary: `Element ${input.element_id} not found`,
            error: `Snapshot element "${input.element_id}" is unavailable. Inspect the screen again.`,
          };
        }
        px = mapNorm(found.x, width, 500);
        py = mapNorm(found.y, height, 500);
        matchedLabel = found.rawName;
      } else if (input.label && (typeof input.x !== 'number' || typeof input.y !== 'number')) {
        const screen = await captureLocalPhoneScreen({ includeScreenshot: false, caller });
        const found = screen.snapshot ? findPhoneElement(screen.snapshot, input.label) : null;
        if (!found) {
          return {
            ok: false,
            action: input.action,
            summary: `"${input.label}" not visible`,
            error: `Could not find "${input.label}" on screen.`,
          };
        }
        px = mapNorm(found.x, width, 500);
        py = mapNorm(found.y, height, 500);
        matchedLabel = found.rawName;
      }

      const path = input.action === 'long_press' ? '/long_press' : '/tap';
      const res = callLocalPhoneBridge<{ result?: string; error?: string }>(
        path,
        'POST',
        { x: px, y: py },
        caller,
      );
      if (!res.ok || (res.data?.result && res.data.result !== 'touched')) {
        return {
          ok: false,
          action: input.action,
          summary: `${input.action} failed`,
          error: res.error || res.data?.result,
        };
      }
      return {
        ok: true,
        action: input.action,
        summary: matchedLabel
          ? `${input.action === 'long_press' ? 'Long-pressed' : 'Tapped'} "${matchedLabel}"`
          : `${input.action === 'long_press' ? 'Long-pressed' : 'Tapped'} (${px}, ${py})`,
      };
    }

    case 'swipe': {
      const x1 = mapNorm(input.x, width, 500);
      const y1 = mapNorm(input.y, height, 700);
      const x2 = mapNorm(input.toX, width, 500);
      const y2 = mapNorm(input.toY, height, 300);
      const durationMs = Math.max(80, Math.min(3000, Math.round(input.durationMs ?? 280)));
      const res = callLocalPhoneBridge('/swipe', 'POST', { x: x1, y: y1, toX: x2, toY: y2, durationMs }, caller);
      if (!res.ok) {
        return { ok: false, action: 'swipe', summary: 'Swipe failed', error: res.error };
      }
      return { ok: true, action: 'swipe', summary: `Swiped (${x1},${y1}) → (${x2},${y2})` };
    }

    case 'scroll': {
      const direction = input.direction || 'down';
      const x = mapNorm(input.x, width, 500);
      const y = mapNorm(input.y, height, 500);
      const res = callLocalPhoneBridge('/scroll', 'POST', { direction, x, y }, caller);
      if (!res.ok) {
        return { ok: false, action: 'scroll', summary: `Scroll ${direction} failed`, error: res.error };
      }
      return { ok: true, action: 'scroll', summary: `Scrolled ${direction}` };
    }

    case 'type': {
      const text = input.text ?? '';
      if (!text && !input.pressEnter) {
        return { ok: false, action: 'type', summary: 'Empty text', error: 'Text cannot be empty.' };
      }
      const res = callLocalPhoneBridge(
        '/type',
        'POST',
        { text, press_enter: Boolean(input.pressEnter), append: Boolean(input.append) },
        caller,
      );
      if (!res.ok) {
        return { ok: false, action: 'type', summary: 'Typing failed', error: res.error };
      }
      return {
        ok: true,
        action: 'type',
        summary: `Typed ${text.length} chars${input.pressEnter ? ' + Enter' : ''}`,
      };
    }

    case 'key': {
      const rawKey = String(input.key ?? '').toUpperCase().replace(/^KEYCODE_/, '');
      const keyName = KEY_ALIASES[rawKey] ?? rawKey;
      if (!ALLOWED_KEYS.has(keyName)) {
        return {
          ok: false,
          action: 'key',
          summary: `Unsupported key "${input.key ?? ''}"`,
          error: `Supported keys: ${Array.from(ALLOWED_KEYS).join(', ')}`,
        };
      }
      const res = callLocalPhoneBridge<{ mediaPlaying?: boolean }>('/key', 'POST', { key: keyName }, caller);
      if (!res.ok) {
        return { ok: false, action: 'key', summary: `Key ${keyName} failed`, error: res.error };
      }
      return {
        ok: true,
        action: 'key',
        summary: `Pressed ${keyName}`,
        ...(typeof res.data?.mediaPlaying === 'boolean'
          ? { data: { mediaPlaying: res.data.mediaPlaying } }
          : {}),
      };
    }

    default:
      return { ok: false, action: input.action, summary: 'Unsupported action', error: 'Unsupported action.' };
  }
}

export async function tapLocalHomeShortcut(
  labelQuery: string,
  options?: {
    caller?: StandaloneBridgeCaller;
    signal?: AbortSignal;
    waitMs?: (ms: number, signal?: AbortSignal) => Promise<void>;
  },
): Promise<{ ok: boolean; summary: string; element_id?: string; snapshot_id?: string; error?: string }> {
  const clean = labelQuery.trim();
  if (!clean) {
    return { ok: false, summary: 'Missing shortcut label', error: 'Shortcut label is required.' };
  }

  const caller = options?.caller;
  const wait = options?.waitMs ?? defaultWaitMs;

  const readSnap = async (): Promise<PhoneCompiledSnapshot | null> => {
    const obs = await captureLocalPhoneScreen({ includeScreenshot: false, caller });
    return obs.ok && obs.snapshot ? obs.snapshot : null;
  };

  const fingerprint = (snap: PhoneCompiledSnapshot | null): string => {
    if (!snap) return '';
    return `${snap.activeApp ?? ''}:${snap.elements
      .slice(0, 30)
      .map((el) => `${el.rawName}@${Math.round(el.x / 20)},${Math.round(el.y / 20)}`)
      .join('|')}`;
  };

  const leftLauncher = (after: PhoneCompiledSnapshot | null, launcherPkg: string | null): boolean => {
    if (!after?.activeApp) return false;
    const active = after.activeApp.trim().toLowerCase();
    if (!active || active === 'com.omnidesk.phone') return false;
    if (launcherPkg && active === launcherPkg.trim().toLowerCase()) return false;
    return !isLikelyPhoneLauncherPackage(after.activeApp, after.launcherApp);
  };

  try {
    const status = await getLocalPhoneStatus(caller);
    if (status.ok && status.screenOn === false) {
      await executeLocalPhoneAction({ action: 'wake' }, { caller, signal: options?.signal });
      await wait(250, options?.signal);
    }

    let snap = await readSnap();
    if (!snap || !isLikelyPhoneLauncherPackage(snap.activeApp, snap.launcherApp)) {
      await executeLocalPhoneAction({ action: 'key', key: 'HOME' }, { caller, signal: options?.signal });
      await wait(550, options?.signal);
      snap = await readSnap();
    }

    let shortcut = findHomeShortcutElement(snap, clean);

    if (!shortcut) {
      await executeLocalPhoneAction({ action: 'key', key: 'HOME' }, { caller, signal: options?.signal });
      await wait(400, options?.signal);
      snap = await readSnap();
      shortcut = findHomeShortcutElement(snap, clean);
    }

    if (!shortcut) {
      const seen = new Set<string>([fingerprint(snap)]);
      let swipedLeft = 0;
      for (let i = 0; i < 3; i += 1) {
        await executeLocalPhoneAction(
          { action: 'scroll', direction: 'left' },
          { caller, signal: options?.signal },
        );
        await wait(350, options?.signal);
        snap = await readSnap();
        const fp = fingerprint(snap);
        shortcut = findHomeShortcutElement(snap, clean);
        if (shortcut) break;
        if (!fp || seen.has(fp)) break;
        seen.add(fp);
        swipedLeft += 1;
      }

      if (!shortcut) {
        if (swipedLeft > 0) {
          await executeLocalPhoneAction({ action: 'key', key: 'HOME' }, { caller, signal: options?.signal });
          await wait(350, options?.signal);
          snap = await readSnap();
          seen.add(fingerprint(snap));
          shortcut = findHomeShortcutElement(snap, clean);
        }
        if (!shortcut) {
          for (let i = 0; i < 2; i += 1) {
            await executeLocalPhoneAction(
              { action: 'scroll', direction: 'right' },
              { caller, signal: options?.signal },
            );
            await wait(350, options?.signal);
            snap = await readSnap();
            const fp = fingerprint(snap);
            shortcut = findHomeShortcutElement(snap, clean);
            if (shortcut) break;
            if (!fp || seen.has(fp)) break;
            seen.add(fp);
          }
        }
      }
    }

    if (!shortcut) {
      return {
        ok: false,
        summary: `Home-screen shortcut "${clean}" not found`,
        error: `Could not find a shortcut labeled "${clean}" on your Home screen.`,
      };
    }

    const launcherPkg = snap?.activeApp || snap?.launcherApp || null;

    // Attempt 1: accessibility node click
    const nodeRes = callLocalPhoneBridge<{ result?: string }>(
      '/node_action',
      'POST',
      {
        action: 'click',
        name: shortcut.rawName,
        class_name: shortcut.className,
        x: Math.round(shortcut.bounds.x),
        y: Math.round(shortcut.bounds.y),
        text: '',
      },
      caller,
    );
    if (nodeRes.ok) {
      await wait(450, options?.signal);
      if (leftLauncher(await readSnap(), launcherPkg)) {
        return {
          ok: true,
          summary: `Opened home-screen shortcut "${shortcut.rawName || clean}"`,
          element_id: shortcut.element_id,
          snapshot_id: shortcut.snapshot_id,
        };
      }
    }

    // Attempt 2: center coordinate tap
    const tapRes = await executeLocalPhoneAction(
      { action: 'tap', x: shortcut.x, y: shortcut.y },
      { caller, signal: options?.signal },
    );
    if (tapRes.ok) {
      await wait(450, options?.signal);
      if (leftLauncher(await readSnap(), launcherPkg)) {
        return {
          ok: true,
          summary: `Opened home-screen shortcut "${shortcut.rawName || clean}"`,
          element_id: shortcut.element_id,
          snapshot_id: shortcut.snapshot_id,
        };
      }
    }

    // Attempt 3: tap icon graphic above short caption label
    if (snap && shortcut.bounds.height < snap.height * 0.06) {
      const iconY = Math.max(40, shortcut.y - 44);
      const iconRes = await executeLocalPhoneAction(
        { action: 'tap', x: shortcut.x, y: iconY },
        { caller, signal: options?.signal },
      );
      if (iconRes.ok) {
        await wait(450, options?.signal);
        if (leftLauncher(await readSnap(), launcherPkg)) {
          return {
            ok: true,
            summary: `Opened home-screen shortcut "${shortcut.rawName || clean}"`,
            element_id: shortcut.element_id,
            snapshot_id: shortcut.snapshot_id,
          };
        }
      }
    }

    return {
      ok: false,
      summary: `Shortcut "${shortcut.rawName || clean}" did not open`,
      error: `Tapped "${shortcut.rawName || clean}", but the launcher stayed in the foreground.`,
    };
  } catch (err) {
    return {
      ok: false,
      summary: `Failed to open shortcut "${clean}"`,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function runLocalCustomAutomation(
  automation: CustomAutomation,
  options?: {
    caller?: StandaloneBridgeCaller;
    signal?: AbortSignal;
    waitMs?: (ms: number, signal?: AbortSignal) => Promise<void>;
  },
): Promise<LocalAutomationResult> {
  const caller = options?.caller;
  const wait = options?.waitMs ?? defaultWaitMs;
  const stepResults: LocalAutomationResult['stepResults'] = [];
  let failedError: string | undefined;

  for (const step of automation.steps) {
    options?.signal?.throwIfAborted();
    if (step.kind === 'wait') {
      const ms = Math.min(Math.max(Math.round(step.waitMs ?? 500), 50), 30_000);
      await wait(ms, options?.signal);
      stepResults.push({ stepId: step.id, kind: step.kind, ok: true, summary: `Waited ${ms}ms` });
      continue;
    }

    if (step.kind.startsWith('pc_')) {
      failedError = 'This action includes PC steps. Pair with your PC to run it.';
      stepResults.push({
        stepId: step.id,
        kind: step.kind,
        ok: false,
        summary: 'Requires PC pairing',
        error: failedError,
      });
      break;
    }

    if (step.kind === 'phone_tap_shortcut') {
      const label = (step.value ?? '').trim();
      const hit = await tapLocalHomeShortcut(label, {
        caller,
        signal: options?.signal,
        waitMs: wait,
      });
      if (hit.ok) {
        stepResults.push({ stepId: step.id, kind: step.kind, ok: true, summary: hit.summary });
        continue;
      }
      if (step.fallbackUrl?.trim()) {
        const fb = await executeLocalPhoneAction(
          { action: 'open_url', url: step.fallbackUrl.trim(), browser: step.browser },
          { caller, signal: options?.signal },
        );
        stepResults.push({
          stepId: step.id,
          kind: step.kind,
          ok: fb.ok,
          summary: fb.ok ? `Shortcut "${label}" not found; ${fb.summary}` : fb.summary,
          ...(fb.error ? { error: fb.error } : {}),
        });
        if (!fb.ok) {
          failedError = fb.error || fb.summary;
          break;
        }
        continue;
      }
      stepResults.push({
        stepId: step.id,
        kind: step.kind,
        ok: false,
        summary: hit.summary,
        error: hit.error,
      });
      failedError = hit.error || hit.summary;
      break;
    }

    let res: AndroidPhoneActionResult;
    switch (step.kind) {
      case 'phone_launch_app':
        res = await executeLocalPhoneAction(
          { action: 'launch_app', packageName: step.value || '', text: step.value || '' },
          { caller, signal: options?.signal },
        );
        break;
      case 'phone_open_url':
        res = await executeLocalPhoneAction(
          { action: 'open_url', url: (step.url || step.value || '').trim(), browser: step.browser },
          { caller, signal: options?.signal },
        );
        break;
      case 'phone_tap':
        res = await executeLocalPhoneAction(
          {
            action: 'tap',
            ...(step.value ? { label: step.value } : {}),
            ...(typeof step.x === 'number' ? { x: step.x } : {}),
            ...(typeof step.y === 'number' ? { y: step.y } : {}),
          },
          { caller, signal: options?.signal },
        );
        break;
      case 'phone_type':
        res = await executeLocalPhoneAction(
          { action: 'type', text: step.value || '', pressEnter: step.pressEnter === true },
          { caller, signal: options?.signal },
        );
        break;
      case 'phone_key':
        res = await executeLocalPhoneAction(
          { action: 'key', key: (step.value || 'HOME') as AndroidPhoneKey },
          { caller, signal: options?.signal },
        );
        break;
      case 'phone_scroll':
        res = await executeLocalPhoneAction(
          { action: 'scroll', direction: step.direction || 'down' },
          { caller, signal: options?.signal },
        );
        break;
      case 'phone_media': {
        const mediaAct = normalizeMediaControlAction(step.value) ?? 'play_pause';
        res = await executeLocalPhoneAction(
          { action: 'key', key: mapMediaActionToAndroidKey(mediaAct) },
          { caller, signal: options?.signal },
        );
        break;
      }
      default:
        res = {
          ok: false,
          action: 'key',
          summary: `Unsupported step ${String(step.kind)}`,
          error: `Unsupported automation step kind: ${String(step.kind)}`,
        };
    }

    stepResults.push({
      stepId: step.id,
      kind: step.kind,
      ok: res.ok,
      summary: res.summary,
      ...(res.error ? { error: res.error } : {}),
    });
    if (!res.ok) {
      failedError = res.error || res.summary;
      break;
    }
  }

  const ok = !failedError;
  const summary = ok
    ? stepResults.length === 1
      ? `${automation.name}: ${stepResults[0].summary}`
      : `${automation.name}: ${stepResults.map((s) => s.summary).join(' → ')}`
    : `${automation.name} failed: ${failedError}`;

  return {
    ok,
    automationId: automation.id,
    name: automation.name,
    summary,
    ...(failedError ? { error: failedError } : {}),
    stepResults,
  };
}

/**
 * Executes a standalone tool call (`android_phone_screen`, `android_phone_action`,
 * or `run_custom_automation`) directly on the phone.
 */
export async function executeStandalonePhoneTool(
  name: string,
  args: Record<string, unknown>,
  automations: readonly CustomAutomation[],
  options?: { caller?: StandaloneBridgeCaller; signal?: AbortSignal },
): Promise<{
  ok: boolean;
  summary: string;
  response: Record<string, unknown>;
  screenshotBase64?: string;
  screenshotMimeType?: string;
}> {
  if (name === 'android_phone_screen') {
    const query = typeof args.query === 'string' ? args.query : undefined;
    const includeScreenshot = args.include_screenshot !== false;
    const screen = await captureLocalPhoneScreen({
      includeScreenshot,
      query,
      caller: options?.caller,
    });
    if (!screen.ok || !screen.snapshot) {
      return {
        ok: false,
        summary: screen.error || 'Could not inspect phone screen',
        response: { ok: false, error: screen.error || 'Could not inspect phone screen' },
      };
    }
    const elements = screen.snapshot.elements.slice(0, 80).map((el) => ({
      element_id: el.element_id,
      name: el.rawName,
      class: el.className,
      x: el.x,
      y: el.y,
      actions: el.actions,
    }));
    return {
      ok: true,
      summary: `Read screen (${elements.length} elements, ${screen.snapshot.activeApp || 'unknown app'})`,
      response: {
        ok: true,
        snapshot_id: screen.snapshot.snapshot_id,
        active_app: screen.snapshot.activeApp,
        width: screen.snapshot.width,
        height: screen.snapshot.height,
        elements,
      },
      screenshotBase64: screen.screenshotBase64,
      screenshotMimeType: screen.screenshotMimeType,
    };
  }

  if (name === 'run_custom_automation') {
    const query = String(args.name ?? '').trim();
    const matched = findCustomAutomationByNameOrId(query, automations);
    if (!matched) {
      return {
        ok: false,
        summary: `No custom action found matching "${query}"`,
        response: {
          ok: false,
          error: `No enabled custom action matched "${query}".`,
          available: automations.filter((a) => a.enabled).map((a) => a.name),
        },
      };
    }
    const res = await runLocalCustomAutomation(matched, {
      caller: options?.caller,
      signal: options?.signal,
    });
    return {
      ok: res.ok,
      summary: res.summary,
      response: { ...res },
    };
  }

  if (name === 'android_phone_action') {
    const actionInput: AndroidPhoneActionInput & {
      element_id?: string;
      label?: string;
      snapshot_id?: string;
    } = {
      action: String(args.action ?? 'tap') as AndroidPhoneActionInput['action'],
      ...(typeof args.x === 'number' ? { x: args.x } : {}),
      ...(typeof args.y === 'number' ? { y: args.y } : {}),
      ...(typeof args.to_x === 'number' ? { toX: args.to_x } : {}),
      ...(typeof args.to_y === 'number' ? { toY: args.to_y } : {}),
      ...(typeof args.duration_ms === 'number' ? { durationMs: args.duration_ms } : {}),
      ...(args.direction === 'up' ||
      args.direction === 'down' ||
      args.direction === 'left' ||
      args.direction === 'right'
        ? { direction: args.direction }
        : {}),
      ...(typeof args.text === 'string' ? { text: args.text } : {}),
      ...(typeof args.url === 'string' ? { url: args.url } : {}),
      ...(typeof args.browser === 'string' ? { browser: args.browser } : {}),
      ...(typeof args.press_enter === 'boolean' ? { pressEnter: args.press_enter } : {}),
      ...(typeof args.append === 'boolean' ? { append: args.append } : {}),
      ...(typeof args.key === 'string' ? { key: args.key as AndroidPhoneKey } : {}),
      ...(typeof args.package_name === 'string' ? { packageName: args.package_name } : {}),
      ...(typeof args.element_id === 'string' ? { element_id: args.element_id } : {}),
      ...(typeof args.label === 'string' ? { label: args.label } : {}),
      ...(typeof args.snapshot_id === 'string' ? { snapshot_id: args.snapshot_id } : {}),
    };
    if (actionInput.action === 'key' && actionInput.key === 'MEDIA_PLAY') {
      const embeddedPlay = findEmbeddedPlayMusicAutomation(automations, 'phone');
      if (embeddedPlay) {
        const st = await getLocalPhoneStatus(options?.caller);
        if (!st.mediaPlaying) {
          const autoRes = await runLocalCustomAutomation(embeddedPlay, {
            caller: options?.caller,
            signal: options?.signal,
          });
          return {
            ok: autoRes.ok,
            summary: autoRes.summary,
            response: { ...autoRes, mediaPlaying: autoRes.ok },
          };
        }
      }
    }
    const res = await executeLocalPhoneAction(actionInput, {
      caller: options?.caller,
      signal: options?.signal,
    });
    return {
      ok: res.ok,
      summary: res.summary,
      response: { ...res },
    };
  }

  if (name === 'run_steps') {
    const rawSteps = Array.isArray(args.steps) ? args.steps : [];
    const steps = rawSteps.slice(0, 32).filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'));
    if (steps.length === 0) {
      return {
        ok: false,
        summary: 'No steps provided',
        response: { ok: false, error: 'run_steps requires at least one step.' },
      };
    }
    const stopOnError = args.stop_on_error !== false;
    const stepSummaries: Array<{ index: number; tool: string; ok: boolean; summary: string }> = [];
    let latestShotBase64: string | undefined;
    let latestShotMime: string | undefined;
    let allOk = true;
    for (let i = 0; i < steps.length; i += 1) {
      options?.signal?.throwIfAborted();
      const step = steps[i];
      const tool = String(step.tool ?? '').trim();
      const stepArgs = step.args && typeof step.args === 'object' ? (step.args as Record<string, unknown>) : {};
      if (tool === 'wait') {
        const ms = Math.min(Math.max(Math.round(Number(stepArgs.wait_ms ?? step.delay_ms ?? 400)), 50), 15_000);
        await defaultWaitMs(ms, options?.signal);
        stepSummaries.push({ index: i + 1, tool: 'wait', ok: true, summary: `Waited ${ms}ms` });
        continue;
      }
      const res = await executeStandalonePhoneTool(tool, stepArgs, automations, options);
      if (res.screenshotBase64) {
        latestShotBase64 = res.screenshotBase64;
        latestShotMime = res.screenshotMimeType;
      }
      stepSummaries.push({ index: i + 1, tool, ok: res.ok, summary: res.summary });
      if (!res.ok) {
        allOk = false;
        if (stopOnError) break;
      }
      if (typeof step.delay_ms === 'number' && step.delay_ms > 0) {
        await defaultWaitMs(Math.min(5000, step.delay_ms), options?.signal);
      }
    }
    const summary = stepSummaries.map((s) => s.summary).join(' → ');
    return {
      ok: allOk,
      summary: summary || 'Completed steps',
      response: {
        ok: allOk,
        executed: stepSummaries.length,
        total: steps.length,
        steps: stepSummaries,
      },
      ...(latestShotBase64 ? { screenshotBase64: latestShotBase64, screenshotMimeType: latestShotMime } : {}),
    };
  }

  return {
    ok: false,
    summary: `Unsupported tool "${name}"`,
    response: { ok: false, error: `Tool "${name}" is not available in standalone phone mode.` },
  };
}

/**
 * 0ms instant local command dispatcher (runs with zero API key and zero network):
 * 1) Matches user-defined custom automations.
 * 2) Handles direct media, volume, navigation, and simple "open <app>" intents.
 */
export async function tryInstantLocalPhoneCommand(
  utterance: string,
  automations: readonly CustomAutomation[],
  options?: { caller?: StandaloneBridgeCaller; signal?: AbortSignal },
): Promise<{ matched: boolean; ok: boolean; summary: string; kind?: 'automation' | 'media' | 'key' | 'app' }> {
  const clean = utterance.trim();
  if (!clean) return { matched: false, ok: false, summary: '' };

  // Never hijack an explicit PC command with a local phone action/shortcut.
  if (detectExplicitUtteranceDevice(clean) === 'pc') {
    return { matched: false, ok: false, summary: '' };
  }

  const customHit = matchCustomAutomation(clean, automations, { targetDevice: 'phone' });
  if (customHit) {
    const res = await runLocalCustomAutomation(customHit, {
      caller: options?.caller,
      signal: options?.signal,
    });
    return { matched: true, ok: res.ok, summary: res.summary, kind: 'automation' };
  }

  const mediaHit = matchQuickMediaCommand(clean);
  if (mediaHit && mediaHit.explicitDevice !== 'pc') {
    const key = mapMediaActionToAndroidKey(mediaHit.action);
    const res = await executeLocalPhoneAction({ action: 'key', key }, options);
    let statusLabel = mediaHit.label;
    if (res.ok) {
      if (mediaHit.action === 'pause') {
        statusLabel = 'Paused media';
      } else if (mediaHit.action === 'play') {
        statusLabel = 'Playing media';
      } else if (
        mediaHit.action === 'play_pause' &&
        res.data &&
        typeof res.data.mediaPlaying === 'boolean'
      ) {
        statusLabel = res.data.mediaPlaying ? 'Playing media' : 'Paused media';
      }
    }
    return {
      matched: true,
      ok: res.ok,
      summary: res.ok ? statusLabel : res.error || res.summary,
      kind: 'media',
    };
  }

  const lower = clean
    .toLowerCase()
    .replace(/^(?:(?:hey|ok|okay)\s+(?:omni|omnidesk|gemini)\s+|please\s+)/i, '')
    .replace(/[.!?]+$/g, '')
    .trim();

  const navMap: Array<[RegExp, AndroidPhoneKey, string]> = [
    [/^(?:go\s+)?home(?:\s+screen)?$/i, 'HOME', 'Went to Home screen'],
    [/^(?:go\s+)?back$/i, 'BACK', 'Pressed Back'],
    [/^(?:open\s+|show\s+)?(?:recents|recent\s+apps|app\s+switcher)$/i, 'RECENTS', 'Opened Recents'],
    [/^(?:open\s+|show\s+)?notifications$/i, 'NOTIFICATIONS', 'Opened Notifications'],
    [/^(?:open\s+|show\s+)?quick\s+settings$/i, 'QUICK_SETTINGS', 'Opened Quick Settings'],
    [/^wake(?:\s+(?:up|screen|phone))?$/i, 'WAKEUP', 'Woke screen'],
  ];
  for (const [re, key, label] of navMap) {
    if (re.test(lower)) {
      const res = await executeLocalPhoneAction({ action: 'key', key }, options);
      return { matched: true, ok: res.ok, summary: res.ok ? label : res.error || res.summary, kind: 'key' };
    }
  }

  const openMatch = /^(?:open|launch)\s+(.+)$/i.exec(lower);
  if (openMatch) {
    const appQuery = openMatch[1].trim();
    const resolved = resolveAndroidAppPackage(appQuery);
    if (resolved.ok) {
      const res = await executeLocalPhoneAction(
        { action: 'launch_app', packageName: resolved.value, text: appQuery },
        options,
      );
      return { matched: true, ok: res.ok, summary: res.ok ? `Opened ${appQuery}` : res.error || res.summary, kind: 'app' };
    }
  }

  return { matched: false, ok: false, summary: '' };
}

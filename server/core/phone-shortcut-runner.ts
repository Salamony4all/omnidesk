import type {
  AndroidPhoneActionInput,
  AndroidPhoneActionResult,
  PhoneControlStatus,
  SafetyPolicy,
} from '../../shared/types.ts';
import {
  findHomeShortcutElement,
  isLikelyPhoneLauncherPackage,
  type PhoneCompiledSnapshot,
} from './phone-observation.ts';

export interface PhoneShortcutTapResult {
  ok: boolean;
  summary: string;
  element_id?: string;
  snapshot_id?: string;
  error?: string;
}

export interface PhoneShortcutRunnerDeps {
  hasBridge: () => boolean;
  refreshPhoneControlStatus: () => Promise<Pick<PhoneControlStatus, 'screenOn'>>;
  wakePhone: (signal?: AbortSignal) => Promise<unknown>;
  observePhoneScreen: (args: { include_screenshot: boolean }) => Promise<{ ok?: unknown }>;
  getLastSnapshot: () => PhoneCompiledSnapshot | null;
  executePhoneAction: (
    input: AndroidPhoneActionInput,
    actorLabel: string,
    signal?: AbortSignal,
    policyOverride?: SafetyPolicy,
  ) => Promise<AndroidPhoneActionResult>;
  performNodeClick: (
    input: { action: 'click'; name: string; className: string; x: number; y: number },
    signal?: AbortSignal,
  ) => Promise<{ ok: boolean }>;
  actorLabel: string;
  signal?: AbortSignal;
  policyOverride?: SafetyPolicy;
  waitMs?: (ms: number, signal?: AbortSignal) => Promise<void>;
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
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason || new Error('Aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Navigates to the Android Home launcher, sweeps multiple launcher pages if needed,
 * and attempts node click -> center tap -> icon-above-caption tap with foreground
 * launch verification.
 */
export async function executePhoneHomeShortcutTap(
  labelQuery: string,
  deps: PhoneShortcutRunnerDeps,
): Promise<PhoneShortcutTapResult> {
  const clean = labelQuery.trim();
  if (!clean) {
    return { ok: false, summary: 'Missing shortcut label', error: 'Shortcut label is required.' };
  }

  const hasBridge = deps.hasBridge();
  const wait = deps.waitMs ?? defaultWaitMs;

  const readSnap = async (): Promise<PhoneCompiledSnapshot | null> => {
    const obs = await deps.observePhoneScreen({ include_screenshot: false });
    return obs.ok ? deps.getLastSnapshot() : null;
  };

  const fingerprint = (snap: PhoneCompiledSnapshot | null): string => {
    if (!snap) return '';
    const items = snap.elements
      .slice(0, 30)
      .map((el) => `${el.rawName}@${Math.round(el.x / 20)},${Math.round(el.y / 20)}`)
      .join('|');
    return `${snap.activeApp ?? ''}:${items}`;
  };

  const leftLauncher = (
    after: PhoneCompiledSnapshot | null,
    launcherPkg: string | null,
  ): boolean => {
    if (!after?.activeApp) return false;
    const active = after.activeApp.trim().toLowerCase();
    if (!active || active === 'com.omnidesk.phone') return false;
    if (launcherPkg && active === launcherPkg.trim().toLowerCase()) return false;
    return !isLikelyPhoneLauncherPackage(after.activeApp, after.launcherApp);
  };

  try {
    const phoneControl = await deps.refreshPhoneControlStatus();
    if (hasBridge && phoneControl.screenOn === false) {
      await deps.wakePhone(deps.signal).catch(() => undefined);
      await wait(250, deps.signal);
    }

    let snap = await readSnap();
    if (!snap || !isLikelyPhoneLauncherPackage(snap.activeApp, snap.launcherApp)) {
      await deps.executePhoneAction(
        { action: 'key', key: 'HOME' },
        deps.actorLabel,
        deps.signal,
        deps.policyOverride,
      );
      await wait(550, deps.signal);
      snap = await readSnap();
    }

    let shortcut = findHomeShortcutElement(snap, clean);

    // Press HOME a second time to jump to the default Home screen page
    if (!shortcut) {
      await deps.executePhoneAction(
        { action: 'key', key: 'HOME' },
        deps.actorLabel,
        deps.signal,
        deps.policyOverride,
      );
      await wait(400, deps.signal);
      snap = await readSnap();
      shortcut = findHomeShortcutElement(snap, clean);
    }

    // Multi-page launcher sweep: swipe left up to 3 pages
    if (!shortcut) {
      const seen = new Set<string>([fingerprint(snap)]);
      let swipedLeft = 0;
      for (let i = 0; i < 3; i += 1) {
        await deps.executePhoneAction(
          { action: 'scroll', direction: 'left' },
          deps.actorLabel,
          deps.signal,
          deps.policyOverride,
        );
        await wait(350, deps.signal);
        snap = await readSnap();
        const fp = fingerprint(snap);
        shortcut = findHomeShortcutElement(snap, clean);
        if (shortcut) break;
        if (!fp || seen.has(fp)) break;
        seen.add(fp);
        swipedLeft += 1;
      }

      // If not found to the right, return to default page and sweep right up to 2 pages
      if (!shortcut) {
        if (swipedLeft > 0) {
          await deps.executePhoneAction(
            { action: 'key', key: 'HOME' },
            deps.actorLabel,
            deps.signal,
            deps.policyOverride,
          );
          await wait(350, deps.signal);
          snap = await readSnap();
          seen.add(fingerprint(snap));
          shortcut = findHomeShortcutElement(snap, clean);
        }
        if (!shortcut) {
          for (let i = 0; i < 2; i += 1) {
            await deps.executePhoneAction(
              { action: 'scroll', direction: 'right' },
              deps.actorLabel,
              deps.signal,
              deps.policyOverride,
            );
            await wait(350, deps.signal);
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
        error: `Could not find a shortcut labeled "${clean}" on the phone Home screen pages.`,
      };
    }

    const launcherPkg = snap?.activeApp || snap?.launcherApp || null;

    // Attempt 1: accessibility node click + foreground verification
    if (hasBridge) {
      const nodeClick = await deps.performNodeClick(
        {
          action: 'click',
          name: shortcut.rawName,
          className: shortcut.className,
          x: shortcut.bounds.x,
          y: shortcut.bounds.y,
        },
        deps.signal,
      );
      if (nodeClick.ok) {
        await wait(450, deps.signal);
        const afterNode = await readSnap();
        if (leftLauncher(afterNode, launcherPkg)) {
          return {
            ok: true,
            summary: `Opened home-screen shortcut "${shortcut.rawName || clean}"`,
            element_id: shortcut.element_id,
            snapshot_id: shortcut.snapshot_id,
          };
        }
      }
    }

    // Attempt 2: physical coordinate tap on element center + foreground verification
    const tapRes = await deps.executePhoneAction(
      { action: 'tap', x: shortcut.x, y: shortcut.y },
      deps.actorLabel,
      deps.signal,
      deps.policyOverride,
    );
    if (tapRes.ok) {
      await wait(450, deps.signal);
      const afterTap = await readSnap();
      if (leftLauncher(afterTap, launcherPkg)) {
        return {
          ok: true,
          summary: `Opened home-screen shortcut "${shortcut.rawName || clean}"`,
          element_id: shortcut.element_id,
          snapshot_id: shortcut.snapshot_id,
        };
      }
    }

    // Attempt 3: if matched node is a short caption label, tap the icon graphic directly above it
    if (snap && shortcut.bounds.height < snap.height * 0.06) {
      const iconY = Math.max(40, shortcut.y - 44);
      const iconTap = await deps.executePhoneAction(
        { action: 'tap', x: shortcut.x, y: iconY },
        deps.actorLabel,
        deps.signal,
        deps.policyOverride,
      );
      if (iconTap.ok) {
        await wait(450, deps.signal);
        const afterIcon = await readSnap();
        if (leftLauncher(afterIcon, launcherPkg)) {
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
      error: `Tapped "${shortcut.rawName || clean}" on the Home screen, but the launcher stayed in the foreground.`,
    };
  } catch (err) {
    return {
      ok: false,
      summary: `Failed to open shortcut "${clean}"`,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

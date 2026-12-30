export type StartupTheme = 'light' | 'dark';

export interface StartupLocationLike {
  hostname?: string;
  pathname?: string;
  search?: string;
}

export function isPhoneRemoteLocation(loc: StartupLocationLike): boolean {
  const hostname = (loc.hostname || '').toLowerCase();
  const pathname = loc.pathname || '';
  const search = loc.search || '';
  const params = new URLSearchParams(search.startsWith('?') ? search : `?${search}`);
  return (
    hostname === 'omnidesk.local' ||
    pathname === '/remote' ||
    pathname.startsWith('/remote/') ||
    params.get('remote') === '1' ||
    params.get('standalone') === '1'
  );
}

export interface ResolveStartupThemeInput {
  isPhoneRoute: boolean;
  savedDesktopTheme?: string | null;
  savedPhoneTheme?: string | null;
  prefersDark?: boolean;
}

export function resolveStartupTheme(input: ResolveStartupThemeInput): StartupTheme {
  if (input.isPhoneRoute) {
    if (input.savedPhoneTheme === 'dark' || input.savedPhoneTheme === 'light') {
      return input.savedPhoneTheme;
    }
    return input.prefersDark ? 'dark' : 'light';
  }
  return input.savedDesktopTheme === 'dark' ? 'dark' : 'light';
}

export interface KeepMountedPanelState {
  shouldRender: boolean;
  isVisible: boolean;
  nextHasMounted: boolean;
}

/**
 * Defers mounting heavy panels (Settings, Phone Controls Drawer) until first open,
 * then keeps them mounted and toggled via CSS visibility so subsequent switches
 * between Chat and Settings are instantaneous with zero remount jank.
 */
export function resolveKeepMountedPanel(
  isOpen: boolean,
  hasMountedOnce: boolean,
): KeepMountedPanelState {
  const nextHasMounted = hasMountedOnce || isOpen;
  return {
    shouldRender: nextHasMounted,
    isVisible: isOpen,
    nextHasMounted,
  };
}

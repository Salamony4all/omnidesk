import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isPhoneRemoteLocation,
  resolveKeepMountedPanel,
  resolveStartupTheme,
} from './startup-state';

test('isPhoneRemoteLocation detects standalone and remote routes accurately', () => {
  assert.equal(isPhoneRemoteLocation({ hostname: 'localhost', pathname: '/', search: '' }), false);
  assert.equal(isPhoneRemoteLocation({ hostname: 'omnidesk.local', pathname: '/', search: '' }), true);
  assert.equal(isPhoneRemoteLocation({ hostname: 'localhost', pathname: '/remote', search: '' }), true);
  assert.equal(isPhoneRemoteLocation({ hostname: 'localhost', pathname: '/remote/chat', search: '' }), true);
  assert.equal(isPhoneRemoteLocation({ hostname: 'localhost', pathname: '/', search: '?remote=1' }), true);
  assert.equal(isPhoneRemoteLocation({ hostname: 'localhost', pathname: '/', search: '?standalone=1' }), true);
});

test('resolveStartupTheme matches desktop and phone theme persistence rules', () => {
  assert.equal(
    resolveStartupTheme({ isPhoneRoute: false, savedDesktopTheme: 'dark', prefersDark: false }),
    'dark',
  );
  assert.equal(
    resolveStartupTheme({ isPhoneRoute: false, savedDesktopTheme: null, prefersDark: true }),
    'light',
  );
  assert.equal(
    resolveStartupTheme({ isPhoneRoute: true, savedPhoneTheme: 'light', prefersDark: true }),
    'light',
  );
  assert.equal(
    resolveStartupTheme({ isPhoneRoute: true, savedPhoneTheme: null, prefersDark: true }),
    'dark',
  );
  assert.equal(
    resolveStartupTheme({ isPhoneRoute: true, savedPhoneTheme: null, prefersDark: false }),
    'light',
  );
});

test('resolveKeepMountedPanel defers initial mount then stays mounted for instant toggles', () => {
  // Never opened yet: do not pay mount cost at startup
  const initial = resolveKeepMountedPanel(false, false);
  assert.deepEqual(initial, { shouldRender: false, isVisible: false, nextHasMounted: false });

  // First open: mounts and becomes visible
  const opened = resolveKeepMountedPanel(true, initial.nextHasMounted);
  assert.deepEqual(opened, { shouldRender: true, isVisible: true, nextHasMounted: true });

  // Closed after open: stays mounted (hidden) for instant reopen
  const closed = resolveKeepMountedPanel(false, opened.nextHasMounted);
  assert.deepEqual(closed, { shouldRender: true, isVisible: false, nextHasMounted: true });

  // Reopened: already mounted and immediately visible
  const reopened = resolveKeepMountedPanel(true, closed.nextHasMounted);
  assert.deepEqual(reopened, { shouldRender: true, isVisible: true, nextHasMounted: true });
});

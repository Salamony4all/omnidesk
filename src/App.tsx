import { Component, lazy, Suspense, useEffect, type ErrorInfo, type ReactNode } from 'react';

const PhoneRemoteView = lazy(() =>
  import('./components/PhoneRemoteView.tsx').then((m) => ({ default: m.PhoneRemoteView })),
);
const DesktopConsoleApp = lazy(() => import('./DesktopConsoleApp.tsx'));

function isPhoneRemoteRoute(): boolean {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  return (
    window.location.hostname === 'omnidesk.local' ||
    window.location.pathname === '/remote' ||
    window.location.pathname.startsWith('/remote/') ||
    params.get('remote') === '1' ||
    params.get('standalone') === '1'
  );
}

function isChunkLoadError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|MIME type/i.test(
    msg,
  );
}

async function purgeCachesAndReload(): Promise<void> {
  try {
    if ('serviceWorker' in navigator && navigator.serviceWorker.getRegistrations) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister().catch(() => {})));
    }
    if (window.caches && window.caches.keys) {
      const keys = await window.caches.keys();
      await Promise.all(keys.map((k) => window.caches.delete(k).catch(() => {})));
    }
  } catch {
    // Ignore storage errors
  }
  const url = new URL(window.location.href);
  url.searchParams.set('_r', String(Date.now()));
  window.location.replace(url.toString());
}

class RootErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; message: string }
> {
  state = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error) {
    return {
      hasError: true,
      message: error?.message || 'Unable to load OmniDesk interface.',
    };
  }

  componentDidCatch(error: Error, _info: ErrorInfo) {
    if (typeof window === 'undefined') return;
    if (isChunkLoadError(error)) {
      const key = 'omnidesk_chunk_reload_once';
      try {
        if (sessionStorage.getItem(key) !== '1') {
          sessionStorage.setItem(key, '1');
          void purgeCachesAndReload();
        }
      } catch {
        // Leave fallback UI visible
      }
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-[100dvh] bg-zinc-50 dark:bg-[#09090B] text-zinc-800 dark:text-zinc-200 flex items-center justify-center p-6">
          <div className="w-full max-w-sm rounded-2xl border border-zinc-200 dark:border-white/10 bg-white dark:bg-[#111114] p-5 text-center space-y-3 shadow-sm">
            <h1 className="text-sm font-semibold">OmniDesk UI needs a quick refresh</h1>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => void purgeCachesAndReload()}
              className="w-full min-h-[40px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold px-4 py-2 transition-colors"
            >
              Reload OmniDesk
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function RouteFallback() {
  return (
    <div className="min-h-[100dvh] bg-zinc-50 dark:bg-[#09090B] text-zinc-500 dark:text-zinc-400 flex items-center justify-center p-6">
      <div className="text-xs font-mono">Loading OmniDesk…</div>
    </div>
  );
}

export default function App() {
  useEffect(() => {
    const win = window as unknown as { __OMNIDESK_MOUNTED__?: boolean };
    win.__OMNIDESK_MOUNTED__ = true;
    try {
      sessionStorage.removeItem('omnidesk_chunk_reload_once');
    } catch {
      // Ignore
    }
  }, []);

  return (
    <RootErrorBoundary>
      <Suspense fallback={<RouteFallback />}>
        {isPhoneRemoteRoute() ? <PhoneRemoteView /> : <DesktopConsoleApp />}
      </Suspense>
    </RootErrorBoundary>
  );
}

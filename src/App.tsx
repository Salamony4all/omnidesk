import { lazy, Suspense } from 'react';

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

function RouteFallback() {
  return (
    <div className="min-h-[100dvh] bg-zinc-50 dark:bg-[#09090B] text-zinc-500 dark:text-zinc-400 flex items-center justify-center p-6">
      <div className="text-xs font-mono">Loading OmniDesk…</div>
    </div>
  );
}

export default function App() {
  return (
    <Suspense fallback={<RouteFallback />}>
      {isPhoneRemoteRoute() ? <PhoneRemoteView /> : <DesktopConsoleApp />}
    </Suspense>
  );
}

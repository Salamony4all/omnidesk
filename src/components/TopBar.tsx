import { Minimize2, Moon, OctagonX, PanelLeft, Plus, Sun } from 'lucide-react';
import type { ArbiterState, RuntimeMode, UpdateState } from '../../shared/types.ts';
import { HeaderModelDropdown } from './HeaderModelDropdown.tsx';

export type ConsoleTab = 'console' | 'connect' | 'settings';
export type ThemeMode = 'light' | 'dark';

interface TopBarProps {
  activeTab: ConsoleTab;
  onSelectTab: (tab: ConsoleTab) => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onEnterCapsuleMode: () => void;
  sessionsOpen: boolean;
  onToggleSessions: () => void;
  onNewSession: () => void;
  environment: RuntimeMode;
  version: string;
  arbiter: ArbiterState;
  updateState: UpdateState;
  liveVoiceActive: boolean;
  onAbortAll: () => void;
}

export function TopBar({
  activeTab,
  onSelectTab,
  theme,
  onToggleTheme,
  onEnterCapsuleMode,
  sessionsOpen,
  onToggleSessions,
  onNewSession,
  environment,
  version,
  arbiter,
  updateState,
  liveVoiceActive,
  onAbortAll,
}: TopBarProps) {
  const hasUpdate = updateState.status === 'downloaded' || updateState.status === 'available';

  const envTitle =
    environment === 'packaged-exe'
      ? `OmniDesk MCP v${version} · Packaged Windows .exe`
      : environment === 'windows-native'
        ? `OmniDesk MCP v${version} · Windows Native`
        : `OmniDesk MCP v${version} · Local Server`;

  const isActiveAutomation =
    arbiter.activeController !== 'idle' || arbiter.hardStopped || Boolean(arbiter.pauseForUser);

  return (
    <header className="sticky top-0 z-30 h-12 shrink-0 border-b border-zinc-200/80 dark:border-white/[0.08] bg-white/95 dark:bg-[#09090B]/95 backdrop-blur-md">
      <div className="h-full flex items-center justify-between gap-4 sm:gap-8 px-4 sm:px-6">
        {/* Zone 1: Sessions controls + Pure wordmark */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onToggleSessions}
            data-testid="open-sessions-btn"
            aria-label="Open sessions"
            aria-expanded={sessionsOpen}
            title="Sessions (Ctrl+B)"
            className={`p-1.5 rounded-md transition-colors shrink-0 ${
              sessionsOpen
                ? 'bg-zinc-100 text-zinc-900 dark:bg-white/[0.1] dark:text-white'
                : 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-white/[0.06]'
            }`}
          >
            <PanelLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onNewSession}
            data-testid="new-session-btn"
            aria-label="New session"
            title="New session"
            className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-white/[0.06] transition-colors shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <span
            className="ml-1 font-display text-sm font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 whitespace-nowrap shrink-0"
            title={envTitle}
          >
            OmniDesk
          </span>
        </div>

        {/* Zone 2: Minimal unboxed text tabs */}
        <nav aria-label="Primary sections" className="flex items-center gap-6 h-full">
          {(
            [
              { id: 'console', label: 'Console' },
              { id: 'connect', label: 'Connect' },
              { id: 'settings', label: hasUpdate ? 'Settings ·' : 'Settings' },
            ] as const
          ).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => onSelectTab(tab.id)}
                className={`relative h-full inline-flex items-center text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none ${
                  active
                    ? 'text-zinc-950 dark:text-zinc-50'
                    : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                }`}
              >
                {tab.label}
                {active && (
                  <span
                    className="absolute bottom-0 inset-x-0 h-[1.5px] bg-zinc-900 dark:bg-zinc-100 rounded-full"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Model quick-pick, Capsule toggle, Theme toggle, Stop */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <div className="hidden sm:block">
            <HeaderModelDropdown onOpenProviderSettings={() => onSelectTab('settings')} />
          </div>

          {liveVoiceActive && (
            <span
              className="hidden lg:inline-flex items-center gap-1 text-[11px] font-mono text-sky-600 dark:text-sky-400 px-1.5"
              title="Live Voice active"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-sky-500" aria-hidden="true" />
              Mic
            </span>
          )}

          <button
            type="button"
            onClick={onEnterCapsuleMode}
            data-testid="enter-capsule-btn"
            aria-label="Minimize to capsule"
            title="Minimize to floating capsule (Ctrl+M)"
            className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-white/[0.06] transition-colors shrink-0"
          >
            <Minimize2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            data-testid="theme-toggle-btn"
            aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
            title={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
            className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-white/[0.06] transition-colors shrink-0"
          >
            {theme === 'light' ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={onAbortAll}
            aria-label="Stop all automation"
            title="Emergency stop (double-press Esc)"
            className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              isActiveAutomation
                ? 'bg-red-600 text-white hover:bg-red-500'
                : 'text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/15'
            }`}
          >
            <OctagonX className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Stop</span>
          </button>
        </div>
      </div>
    </header>
  );
}

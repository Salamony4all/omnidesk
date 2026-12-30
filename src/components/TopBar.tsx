import {
  ArrowLeft,
  Minimize2,
  Monitor,
  Moon,
  OctagonX,
  PanelLeft,
  Plus,
  Settings,
  Smartphone,
  Sun,
} from 'lucide-react';
import type {
  ArbiterState,
  ControlTarget,
  ControlTargetState,
  RuntimeMode,
  UpdateState,
} from '../../shared/types.ts';
import { HeaderModelDropdown } from './HeaderModelDropdown.tsx';

export type ConsoleTab = 'console' | 'connect' | 'settings';
export type ThemeMode = 'light' | 'dark';

interface TopBarProps {
  activeTab: ConsoleTab;
  onSelectTab: (tab: ConsoleTab) => void;
  theme?: ThemeMode;
  onToggleTheme?: () => void;
  controlTarget?: ControlTargetState;
  phonePaired?: boolean;
  onSwapControlTarget?: (target: ControlTarget) => void;
  onEnterCapsuleMode: () => void;
  sessionsOpen: boolean;
  onToggleSessions: () => void;
  onNewSession: () => void;
  environment: RuntimeMode;
  version: string;
  arbiter: ArbiterState;
  updateState: UpdateState;
  onAbortAll: () => void;
  onOpenSettings?: () => void;
  onPrefetchSettings?: () => void;
}

export function TopBar({
  activeTab,
  onSelectTab,
  theme = 'light',
  onToggleTheme,
  controlTarget,
  phonePaired = false,
  onSwapControlTarget,
  onEnterCapsuleMode,
  sessionsOpen,
  onToggleSessions,
  onNewSession,
  environment,
  version,
  arbiter,
  updateState,
  onAbortAll,
  onOpenSettings,
  onPrefetchSettings,
}: TopBarProps) {
  const showTargetPill =
    Boolean(onSwapControlTarget) &&
    (Boolean(controlTarget?.androidConnected) || phonePaired || controlTarget?.activeTarget === 'phone');
  const inSettings = activeTab === 'settings' || activeTab === 'connect';
  const hasUpdate = updateState.status === 'downloaded' || updateState.status === 'available';

  const envTitle =
    environment === 'packaged-exe'
      ? `OmniDesk v${version} · Packaged Windows app`
      : environment === 'windows-native'
        ? `OmniDesk v${version} · Windows Native`
        : `OmniDesk v${version}`;

  const isActiveAutomation =
    arbiter.activeController !== 'idle' || arbiter.hardStopped || Boolean(arbiter.pauseForUser);

  const handleToggleSettings = () => {
    if (inSettings) {
      onSelectTab('console');
    } else if (onOpenSettings) {
      onOpenSettings();
    } else {
      onSelectTab('settings');
    }
  };

  return (
    <header className="sticky top-0 z-30 h-12 shrink-0 bg-white/95 dark:bg-[#09090B]/95 backdrop-blur-md">
      <div className="h-full flex items-center justify-between gap-4 px-3.5 sm:px-5">
        {/* Left: Sessions, New Chat, Brand & Model */}
        <div className="flex items-center gap-1 min-w-0">
          {inSettings ? (
            <button
              type="button"
              data-testid="back-to-chat-btn"
              onClick={() => onSelectTab('console')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-zinc-700 hover:text-zinc-950 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:text-white dark:hover:bg-white/[0.06] transition-colors whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Chat</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={onToggleSessions}
                data-testid="open-sessions-btn"
                aria-label="Open sessions"
                aria-expanded={sessionsOpen}
                title="Sessions (Ctrl+B)"
                className={`p-1.5 rounded-lg transition-colors shrink-0 ${
                  sessionsOpen
                    ? 'bg-zinc-100 text-zinc-900 dark:bg-white/[0.1] dark:text-white'
                    : 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-white/[0.06]'
                }`}
              >
                <PanelLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onNewSession}
                data-testid="new-session-btn"
                aria-label="New chat"
                title="New chat"
                className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-white/[0.06] transition-colors shrink-0"
              >
                <Plus className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onSelectTab('console')}
                className="ml-1 font-display text-sm font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 whitespace-nowrap shrink-0"
                title={envTitle}
              >
                OmniDesk
              </button>
              <span className="hidden sm:inline text-zinc-300 dark:text-zinc-700 mx-0.5 select-none" aria-hidden="true">
                /
              </span>
              <div className="hidden sm:block">
                <HeaderModelDropdown
                  onOpenProviderSettings={() => {
                    if (onOpenSettings) onOpenSettings();
                    else onSelectTab('settings');
                  }}
                />
              </div>
            </>
          )}
        </div>

        {/* Right: Target Pill (when paired), Contextual Stop, Voice Box, Theme, Unified Settings */}
        <div className="flex items-center gap-1 shrink-0">
          {!inSettings && showTargetPill && onSwapControlTarget && (
            <div
              role="group"
              aria-label="Active control target"
              data-testid="topbar-target-switcher"
              className="hidden sm:inline-flex items-center rounded-lg border border-zinc-200/80 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.04] p-0.5 mr-1"
            >
              <button
                type="button"
                aria-pressed={(controlTarget?.activeTarget ?? 'pc') === 'pc'}
                onClick={() => onSwapControlTarget('pc')}
                title="Control Windows PC"
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors ${
                  (controlTarget?.activeTarget ?? 'pc') === 'pc'
                    ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                    : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white'
                }`}
              >
                <Monitor className="w-3 h-3" />
                <span>PC</span>
              </button>
              <button
                type="button"
                aria-pressed={controlTarget?.activeTarget === 'phone'}
                onClick={() => onSwapControlTarget('phone')}
                title="Control paired Android Phone"
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors ${
                  controlTarget?.activeTarget === 'phone'
                    ? 'bg-teal-600 text-white'
                    : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white'
                }`}
              >
                <Smartphone className="w-3 h-3" />
                <span>Phone</span>
              </button>
            </div>
          )}

          {isActiveAutomation && (
            <button
              type="button"
              onClick={onAbortAll}
              aria-label="Stop all automation"
              title="Stop active automation (double-press Esc)"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-red-600 text-white hover:bg-red-500 transition-colors whitespace-nowrap shrink-0"
            >
              <OctagonX className="w-3.5 h-3.5" />
              <span>Stop</span>
            </button>
          )}

          {!inSettings && (
            <button
              type="button"
              onClick={onEnterCapsuleMode}
              data-testid="enter-capsule-btn"
              aria-label="Minimize to voice chat box"
              title="Floating Voice Chat Box (Ctrl+M)"
              className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-white/[0.06] transition-colors shrink-0"
            >
              <Minimize2 className="w-4 h-4" />
            </button>
          )}

          {onToggleTheme && (
            <button
              type="button"
              data-testid="topbar-theme-toggle-btn"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-white/[0.06] transition-colors shrink-0"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          )}

          <button
            type="button"
            data-testid="open-unified-settings-btn"
            aria-label={inSettings ? 'Close settings' : 'Open settings'}
            aria-pressed={inSettings}
            title={hasUpdate ? 'Settings (Update available)' : 'Settings'}
            onMouseEnter={() => onPrefetchSettings?.()}
            onFocus={() => onPrefetchSettings?.()}
            onClick={handleToggleSettings}
            className={`relative p-1.5 rounded-lg transition-colors shrink-0 ${
              inSettings
                ? 'bg-zinc-100 text-zinc-950 dark:bg-white/[0.1] dark:text-white'
                : 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-white/[0.06]'
            }`}
          >
            <Settings className="w-4 h-4" />
            {hasUpdate && (
              <span
                className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-amber-500"
                aria-hidden="true"
              />
            )}
          </button>
        </div>
      </div>
    </header>
  );
}

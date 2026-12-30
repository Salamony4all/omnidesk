import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Minimize2,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type { ChatSessionSummary } from '../../shared/types.ts';

interface SessionsDrawerProps {
  open: boolean;
  onClose: () => void;
  sessions: ChatSessionSummary[];
  activeSessionId: string;
  compacting: boolean;
  autoCompact: boolean;
  freshSessionPerTask?: boolean;
  onToggleAutoCompact: (enabled: boolean) => Promise<void>;
  onToggleFreshSessionPerTask?: (enabled: boolean) => Promise<void>;
  onClearChat?: () => Promise<void>;
  onCreateSession: (title?: string) => Promise<void>;
  onSwitchSession: (id: string) => Promise<void>;
  onRenameSession: (id: string, title: string) => Promise<void>;
  onCompactSession: (id: string) => Promise<void>;
  onDeleteSession: (id: string) => Promise<void>;
}

function formatTokenCount(n: number): string {
  if (n >= 1000) {
    return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  }
  return String(n);
}

function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - Date.parse(iso);
  if (!Number.isFinite(diffMs) || diffMs < 45_000) return 'Just now';
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export function SessionsDrawer({
  open,
  onClose,
  sessions,
  activeSessionId,
  compacting,
  autoCompact,
  freshSessionPerTask = true,
  onToggleAutoCompact,
  onToggleFreshSessionPerTask,
  onClearChat,
  onCreateSession,
  onSwitchSession,
  onRenameSession,
  onCompactSession,
  onDeleteSession,
}: SessionsDrawerProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [summaryOpen, setSummaryOpen] = useState(false);
  const editInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      setEditingId(null);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (editingId) {
          setEditingId(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, editingId, onClose]);

  useEffect(() => {
    if (editingId) {
      editInputRef.current?.focus();
      editInputRef.current?.select();
    }
  }, [editingId]);

  if (!open) return null;

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? sessions[0] ?? null;
  const stats = activeSession?.contextStats;

  const commitRename = async (id: string) => {
    const trimmed = draftTitle.trim();
    setEditingId(null);
    if (!trimmed) return;
    await onRenameSession(id, trimmed);
  };

  return (
    <div
      className="fixed inset-0 z-40 flex"
      role="dialog"
      aria-modal="true"
      aria-label="Chat sessions"
      data-testid="sessions-drawer"
    >
      {/* Left Panel */}
      <aside className="relative z-10 w-72 sm:w-80 max-w-[85vw] h-full flex flex-col bg-white dark:bg-[#09090B] border-r border-zinc-200/80 dark:border-white/[0.08] shadow-xl">
        {/* Header */}
        <div className="h-12 px-4 flex items-center justify-between border-b border-zinc-200/80 dark:border-white/[0.08] shrink-0">
          <div className="flex items-center gap-2">
            <h2 className="font-display text-xs font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
              Sessions
            </h2>
            <span className="font-mono text-[11px] text-zinc-400 dark:text-zinc-500 tabular-nums">
              {sessions.length}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sessions"
            className="p-1 rounded-md text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 dark:hover:text-zinc-100 dark:hover:bg-white/[0.06] transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* New Session + Clear Chat CTAs */}
        <div className="px-3 pt-3 pb-2 shrink-0 flex items-center gap-2">
          <button
            type="button"
            data-testid="drawer-new-session-btn"
            onClick={async () => {
              await onCreateSession();
            }}
            className="flex-1 h-8 px-3 rounded-lg border border-zinc-200/90 dark:border-white/[0.1] bg-zinc-50 hover:bg-zinc-100 dark:bg-white/[0.04] dark:hover:bg-white/[0.08] text-xs font-medium text-zinc-800 dark:text-zinc-100 inline-flex items-center justify-center gap-1.5 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            New Session
          </button>
          {onClearChat && (
            <button
              type="button"
              data-testid="drawer-clear-chat-btn"
              disabled={!activeSession || activeSession.messageCount === 0}
              onClick={async () => {
                await onClearChat();
              }}
              title="Clear chat history in active session"
              className="h-8 px-2.5 rounded-lg border border-zinc-200/90 dark:border-white/[0.1] bg-white hover:bg-red-50 hover:border-red-200 hover:text-red-600 dark:bg-white/[0.03] dark:hover:bg-red-500/15 dark:hover:text-red-400 text-xs font-medium text-zinc-600 dark:text-zinc-300 inline-flex items-center justify-center gap-1 disabled:opacity-40 transition-colors shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear
            </button>
          )}
        </div>

        {/* Active Session Smart Context Card */}
        {activeSession && stats && (
          <div className="mx-3 my-2 p-3 rounded-xl bg-zinc-50/90 dark:bg-white/[0.03] border border-zinc-200/70 dark:border-white/[0.07] space-y-2 shrink-0">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="font-medium text-zinc-700 dark:text-zinc-200">Smart Context</span>
              <span className="font-mono text-zinc-500 dark:text-zinc-400 tabular-nums">
                ~{formatTokenCount(stats.estimatedTokens)} / {formatTokenCount(stats.budgetTokens)} tok
              </span>
            </div>

            <div className="h-1 w-full rounded-full bg-zinc-200/80 dark:bg-white/[0.08] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  stats.utilizationPercent >= 75
                    ? 'bg-amber-500'
                    : 'bg-zinc-900 dark:bg-zinc-200'
                }`}
                style={{ width: `${Math.max(stats.estimatedTokens > 0 ? 4 : 0, stats.utilizationPercent)}%` }}
              />
            </div>

            <div className="flex items-center justify-between gap-2 text-[10.5px] text-zinc-500 dark:text-zinc-400">
              <span className="tabular-nums">
                {stats.activeTurns} live {stats.activeTurns === 1 ? 'turn' : 'turns'}
                {stats.compactedTurns > 0 ? ` · ${stats.compactedTurns} compacted` : ''}
              </span>
              {stats.savedTokens > 0 && (
                <span className="font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
                  Saved ~{formatTokenCount(stats.savedTokens)}
                </span>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 pt-0.5">
              <button
                type="button"
                role="switch"
                aria-checked={autoCompact}
                data-testid="auto-compact-toggle"
                onClick={() => onToggleAutoCompact(!autoCompact)}
                title="Automatically compact older turns at 70% context or 8 turns (keeps latest 4 turns verbatim)"
                className="inline-flex items-center gap-1.5 text-[11px] text-zinc-600 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white transition-colors"
              >
                <span
                  className={`relative inline-flex h-3.5 w-6 items-center rounded-full transition-colors ${
                    autoCompact
                      ? 'bg-emerald-600 dark:bg-emerald-500'
                      : 'bg-zinc-300 dark:bg-white/[0.16]'
                  }`}
                >
                  <span
                    className={`inline-block h-2.5 w-2.5 rounded-full bg-white transition-transform ${
                      autoCompact ? 'translate-x-3' : 'translate-x-0.5'
                    }`}
                  />
                </span>
                <span>{autoCompact ? 'Auto-compact' : 'Manual compact'}</span>
              </button>

              <button
                type="button"
                data-testid="drawer-compact-session-btn"
                disabled={compacting || stats.activeTurns < 1}
                onClick={() => onCompactSession(activeSession.id)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium text-zinc-600 hover:text-zinc-950 hover:bg-zinc-200/60 dark:text-zinc-300 dark:hover:text-white dark:hover:bg-white/[0.08] disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
              >
                <Minimize2 className="w-3 h-3" />
                {compacting ? 'Compacting...' : 'Compact'}
              </button>
            </div>

            {onToggleFreshSessionPerTask && (
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-zinc-200/60 dark:border-white/[0.06]">
                <button
                  type="button"
                  role="switch"
                  aria-checked={freshSessionPerTask}
                  data-testid="fresh-session-per-task-toggle"
                  onClick={() => onToggleFreshSessionPerTask(!freshSessionPerTask)}
                  title="Start each new task with clean model context so previous failed turns never bleed into new requests"
                  className="inline-flex items-center gap-1.5 text-[11px] text-zinc-600 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white transition-colors"
                >
                  <span
                    className={`relative inline-flex h-3.5 w-6 items-center rounded-full transition-colors ${
                      freshSessionPerTask
                        ? 'bg-emerald-600 dark:bg-emerald-500'
                        : 'bg-zinc-300 dark:bg-white/[0.16]'
                    }`}
                  >
                    <span
                      className={`inline-block h-2.5 w-2.5 rounded-full bg-white transition-transform ${
                        freshSessionPerTask ? 'translate-x-3' : 'translate-x-0.5'
                      }`}
                    />
                  </span>
                  <span>Fresh context per task</span>
                </button>
              </div>
            )}

            <div className="text-[10px] text-zinc-400 dark:text-zinc-500">
              {autoCompact
                ? 'Triggers automatically at 70% budget or 8 turns · Latest 2 shots'
                : 'Auto-compact paused · Latest 2 screenshots still pruned per run'}
            </div>

            {stats.hasSummary && activeSession.rollingSummary && (
              <div className="pt-1 border-t border-zinc-200/70 dark:border-white/[0.06]">
                <button
                  type="button"
                  onClick={() => setSummaryOpen((v) => !v)}
                  aria-expanded={summaryOpen}
                  className="inline-flex items-center gap-1 text-[11px] text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200 transition-colors"
                >
                  {summaryOpen ? (
                    <ChevronDown className="w-3 h-3" />
                  ) : (
                    <ChevronRight className="w-3 h-3" />
                  )}
                  Rolling memory
                </button>
                {summaryOpen && (
                  <pre className="mt-1.5 text-[10.5px] leading-relaxed whitespace-pre-wrap font-sans text-zinc-600 dark:text-zinc-400 max-h-32 overflow-y-auto">
                    {activeSession.rollingSummary}
                  </pre>
                )}
              </div>
            )}
          </div>
        )}

        {/* Session List */}
        <div className="flex-1 overflow-y-auto px-2 py-1 space-y-0.5">
          {sessions.map((sess) => {
            const isActive = sess.id === activeSessionId;
            const isEditing = editingId === sess.id;

            return (
              <div
                key={sess.id}
                data-testid={`session-item-${sess.id}`}
                data-active={isActive ? 'true' : 'false'}
                className={`group rounded-lg px-2.5 py-2 transition-colors ${
                  isActive
                    ? 'bg-zinc-100/90 dark:bg-white/[0.07]'
                    : 'hover:bg-zinc-50 dark:hover:bg-white/[0.03]'
                }`}
              >
                {isEditing ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      commitRename(sess.id);
                    }}
                    className="flex items-center gap-1"
                  >
                    <input
                      ref={editInputRef}
                      type="text"
                      value={draftTitle}
                      onChange={(e) => setDraftTitle(e.target.value)}
                      onBlur={() => commitRename(sess.id)}
                      aria-label="Session title"
                      className="flex-1 min-w-0 bg-white dark:bg-[#09090B] border border-zinc-300 dark:border-white/[0.2] rounded px-1.5 py-0.5 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none"
                    />
                    <button
                      type="submit"
                      aria-label="Save session title"
                      className="p-1 rounded text-zinc-600 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white"
                    >
                      <Check className="w-3 h-3" />
                    </button>
                  </form>
                ) : (
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        if (!isActive) {
                          await onSwitchSession(sess.id);
                        }
                        onClose();
                      }}
                      className="flex-1 min-w-0 text-left space-y-0.5 focus-visible:outline-none"
                    >
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            isActive ? 'bg-zinc-900 dark:bg-zinc-100' : 'bg-transparent'
                          }`}
                          aria-hidden="true"
                        />
                        <span
                          className={`text-xs truncate ${
                            isActive
                              ? 'font-medium text-zinc-950 dark:text-white'
                              : 'text-zinc-700 dark:text-zinc-300'
                          }`}
                        >
                          {sess.title}
                        </span>
                      </div>
                      <div className="pl-3 flex items-center gap-1.5 text-[10.5px] text-zinc-400 dark:text-zinc-500 tabular-nums">
                        <span>{formatRelativeTime(sess.updatedAt)}</span>
                        <span>·</span>
                        <span>{sess.messageCount} msgs</span>
                        {sess.contextStats.estimatedTokens > 0 && (
                          <>
                            <span>·</span>
                            <span className="font-mono">
                              ~{formatTokenCount(sess.contextStats.estimatedTokens)}
                            </span>
                          </>
                        )}
                      </div>
                    </button>

                    <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
                      <button
                        type="button"
                        aria-label={`Rename ${sess.title}`}
                        title="Rename session"
                        onClick={() => {
                          setEditingId(sess.id);
                          setDraftTitle(sess.title);
                        }}
                        className="p-1 rounded text-zinc-400 hover:text-zinc-900 hover:bg-zinc-200/70 dark:hover:text-zinc-100 dark:hover:bg-white/[0.08]"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${sess.title}`}
                        title="Delete session"
                        onClick={() => onDeleteSession(sess.id)}
                        className="p-1 rounded text-zinc-400 hover:text-red-600 hover:bg-red-50 dark:hover:text-red-400 dark:hover:bg-red-500/15"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </aside>

      {/* Backdrop */}
      <button
        type="button"
        aria-label="Dismiss sessions drawer"
        onClick={onClose}
        className="flex-1 bg-black/15 dark:bg-black/50 backdrop-blur-[1px] cursor-default"
      />
    </div>
  );
}

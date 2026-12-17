import { useState } from 'react';
import { Hand, Play } from 'lucide-react';
import type { PauseForUserState } from '../../shared/types.ts';

interface PauseForUserCardProps {
  pauseState: PauseForUserState;
  onRespond: (id: string, payload: { choice?: string; reply?: string }) => Promise<void>;
}

export function PauseForUserCard({ pauseState, onRespond }: PauseForUserCardProps) {
  const [reply, setReply] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleChoice = async (choice: string) => {
    setSubmitting(true);
    try {
      await onRespond(pauseState.id, { choice, reply: reply.trim() || undefined });
      setReply('');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResume = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await onRespond(pauseState.id, { reply: reply.trim() || undefined });
      setReply('');
    } finally {
      setSubmitting(false);
    }
  };

  const doneWhenSummary = pauseState.doneWhen
    ? [
        pauseState.doneWhen.title_contains && `title "${pauseState.doneWhen.title_contains}"`,
        pauseState.doneWhen.element_visible && `element "${pauseState.doneWhen.element_visible}"`,
        pauseState.doneWhen.text_present && `text "${pauseState.doneWhen.text_present}"`,
        pauseState.doneWhen.url_contains && `URL "${pauseState.doneWhen.url_contains}"`,
      ]
        .filter(Boolean)
        .join(' · ')
    : null;

  return (
    <div
      role="alertdialog"
      aria-label="Waiting for human action"
      data-testid="pause-for-user-card"
      className="border-t border-sky-200 dark:border-sky-500/35 bg-sky-50/90 dark:bg-sky-950/25 px-5 sm:px-8 py-4"
    >
      <div className="max-w-2xl mx-auto space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 font-medium text-sky-700 dark:text-sky-300">
            <Hand className="w-3.5 h-3.5 shrink-0" />
            <span>
              Waiting for You · {pauseState.hostName || pauseState.source}
            </span>
          </div>
          <span className="font-mono text-[11px] text-sky-600/80 dark:text-sky-300/70">
            Self-click protected
          </span>
        </div>

        <p className="text-sm text-zinc-900 dark:text-zinc-100 leading-relaxed">
          {pauseState.message}
        </p>

        {doneWhenSummary && (
          <p className="text-xs font-mono text-sky-700 dark:text-sky-300/80">
            Auto-resume when: {doneWhenSummary}
          </p>
        )}

        {pauseState.choices && pauseState.choices.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {pauseState.choices.map((choice) => (
              <button
                key={choice}
                type="button"
                disabled={submitting}
                onClick={() => handleChoice(choice)}
                className="px-3 py-1.5 text-xs font-medium rounded-lg bg-sky-100 text-sky-800 hover:bg-sky-200 dark:bg-sky-500/15 dark:text-sky-200 dark:hover:bg-sky-500/25 disabled:opacity-50 transition-colors"
              >
                {choice}
              </button>
            ))}
          </div>
        )}

        <form onSubmit={handleResume} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <input
            type="text"
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            placeholder={pauseState.inputPlaceholder || 'Optional reply or note...'}
            className="flex-1 min-w-0 bg-white dark:bg-white/[0.04] border border-sky-200 dark:border-white/[0.1] rounded-lg px-3 py-2 text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-sky-400"
          />
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-sky-600 text-white hover:bg-sky-500 dark:bg-sky-400 dark:text-zinc-950 dark:hover:bg-sky-300 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Play className="w-3.5 h-3.5" />
            Resume
          </button>
        </form>
      </div>
    </div>
  );
}

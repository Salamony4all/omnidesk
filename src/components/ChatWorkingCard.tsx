import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  RotateCcw,
  XCircle,
  Zap,
} from 'lucide-react';
import { formatDurationCompact } from '../../shared/action-stream.ts';

export interface ChatWorkingStepItem {
  id: string;
  label: string;
  toolName?: string;
  status: 'running' | 'completed' | 'error' | 'blocked' | 'deviation' | 'aborted';
  durationMs?: number;
  timestamp?: string;
  command?: string;
  stdout?: string;
  stderr?: string;
  argsJson?: string;
  resultJson?: string;
}

export interface ChatWorkingCardProps {
  label: string;
  model?: string;
  isLiveModel?: boolean;
  elapsedSec?: number;
  steps: ChatWorkingStepItem[];
  onStop?: () => void;
  compact?: boolean;
  dataTestId?: string;
  defaultExpanded?: boolean;
}

export interface ChatCompletedStepsCardProps {
  steps: ChatWorkingStepItem[];
  durationMs?: number;
  failedCount?: number;
  latestSummary?: string;
  latestErrorText?: string;
  onRetry?: () => void;
  compact?: boolean;
  dataTestId?: string;
  defaultExpanded?: boolean;
}

function StepDetailList({
  steps,
  expandedStepIds,
  onToggleStep,
  compact,
}: {
  steps: ChatWorkingStepItem[];
  expandedStepIds: Record<string, boolean>;
  onToggleStep: (id: string) => void;
  compact?: boolean;
}) {
  return (
    <div
      data-testid="working-card-steps"
      className={`mt-2 ml-1.5 pl-3 border-l border-zinc-200/90 dark:border-white/[0.09] space-y-1.5 ${
        compact ? 'text-[11.5px]' : 'text-xs'
      }`}
    >
      {steps.map((step, idx) => {
        const isRunning = step.status === 'running';
        const isError =
          step.status === 'error' || step.status === 'blocked' || step.status === 'aborted';
        const isDeviation = step.status === 'deviation';
        const hasDetails = Boolean(
          step.command || step.stderr || step.stdout || step.argsJson || step.resultJson,
        );
        const detailOpen = Boolean(expandedStepIds[step.id]);

        return (
          <div key={step.id} className="py-0.5 space-y-1">
            <div className="flex items-start justify-between gap-2 min-w-0">
              <div className="flex items-start gap-2 min-w-0 flex-1">
                <span className="font-mono text-[10px] text-zinc-400 dark:text-zinc-600 tabular-nums pt-0.5 shrink-0">
                  {String(idx + 1).padStart(2, '0')}
                </span>
                <span className="pt-0.5 shrink-0">
                  {isRunning ? (
                    <Loader2 className="w-3 h-3 text-sky-500 animate-spin" />
                  ) : isError ? (
                    <XCircle className="w-3 h-3 text-red-500" />
                  ) : isDeviation ? (
                    <AlertTriangle className="w-3 h-3 text-amber-500" />
                  ) : (
                    <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                  )}
                </span>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div
                    className={`break-words leading-snug ${
                      isError
                        ? 'text-red-700 dark:text-red-300'
                        : isRunning
                          ? 'font-medium text-zinc-800 dark:text-zinc-100'
                          : 'text-zinc-700 dark:text-zinc-300'
                    }`}
                  >
                    {step.label}
                  </div>
                  {(step.toolName || typeof step.durationMs === 'number') && (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {step.toolName &&
                        (hasDetails ? (
                          <button
                            type="button"
                            onClick={() => onToggleStep(step.id)}
                            aria-expanded={detailOpen}
                            className="inline-flex items-center gap-0.5 font-mono text-[10.5px] text-zinc-400 hover:text-zinc-800 dark:text-zinc-500 dark:hover:text-zinc-200 transition-colors"
                          >
                            {detailOpen ? (
                              <ChevronDown className="w-2.5 h-2.5" />
                            ) : (
                              <ChevronRight className="w-2.5 h-2.5" />
                            )}
                            <span>{step.toolName}</span>
                          </button>
                        ) : (
                          <span className="font-mono text-[10.5px] text-zinc-400 dark:text-zinc-500">
                            {step.toolName}
                          </span>
                        ))}
                      {typeof step.durationMs === 'number' && (
                        <span className="font-mono text-[10.5px] text-zinc-400 dark:text-zinc-500 tabular-nums">
                          · {formatDurationCompact(step.durationMs)}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>
              {step.timestamp && !compact && (
                <time className="font-mono text-[10px] text-zinc-400 dark:text-zinc-600 tabular-nums shrink-0 pt-0.5">
                  {step.timestamp.slice(11, 19)}
                </time>
              )}
            </div>

            {hasDetails && detailOpen && (
              <div className="ml-8 space-y-1.5 pt-0.5">
                {step.command && (
                  <div>
                    <div className="text-[10px] text-zinc-400 mb-0.5">Command</div>
                    <pre
                      dir="ltr"
                      className="text-[11px] font-mono bg-white dark:bg-white/[0.03] border border-zinc-200/70 dark:border-white/[0.07] rounded-lg p-2 overflow-x-auto whitespace-pre-wrap text-zinc-700 dark:text-zinc-300"
                    >
                      {step.command}
                    </pre>
                  </div>
                )}
                {step.stderr && (
                  <div>
                    <div className="text-[10px] text-red-500 dark:text-red-400 mb-0.5">
                      Error Output
                    </div>
                    <pre
                      dir="ltr"
                      className="text-[11px] font-mono bg-red-50/70 dark:bg-red-950/25 border border-red-200/80 dark:border-red-500/30 rounded-lg p-2 overflow-x-auto whitespace-pre-wrap text-red-800 dark:text-red-200"
                    >
                      {step.stderr}
                    </pre>
                  </div>
                )}
                {step.stdout && (
                  <div>
                    <div className="text-[10px] text-zinc-400 mb-0.5">Output</div>
                    <pre
                      dir="ltr"
                      className="text-[11px] font-mono bg-white dark:bg-white/[0.03] border border-zinc-200/70 dark:border-white/[0.07] rounded-lg p-2 overflow-x-auto whitespace-pre-wrap text-zinc-700 dark:text-zinc-300"
                    >
                      {step.stdout}
                    </pre>
                  </div>
                )}
                {!step.command && step.argsJson && (
                  <div>
                    <div className="text-[10px] text-zinc-400 mb-0.5">Arguments</div>
                    <pre
                      dir="ltr"
                      className="text-[11px] font-mono bg-white dark:bg-white/[0.03] border border-zinc-200/70 dark:border-white/[0.07] rounded-lg p-2 overflow-x-auto text-zinc-700 dark:text-zinc-300"
                    >
                      {step.argsJson}
                    </pre>
                  </div>
                )}
                {step.resultJson && !step.stderr && (
                  <div>
                    <div className="text-[10px] text-zinc-400 mb-0.5">Result</div>
                    <pre
                      dir="ltr"
                      className="text-[11px] font-mono bg-white dark:bg-white/[0.03] border border-zinc-200/70 dark:border-white/[0.07] rounded-lg p-2 overflow-x-auto text-zinc-700 dark:text-zinc-300"
                    >
                      {step.resultJson}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Modern inline bottom chat working indicator with spinning throbber,
 * active model chip (highlighting Gemini Live models), elapsed timer,
 * and collapsible detailed step timeline — shared by PC and Mobile.
 */
export function ChatWorkingCard({
  label,
  model,
  isLiveModel = false,
  elapsedSec = 0,
  steps,
  onStop,
  compact = false,
  dataTestId = 'chat-thinking-indicator',
  defaultExpanded = false,
}: ChatWorkingCardProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [expandedStepIds, setExpandedStepIds] = useState<Record<string, boolean>>({});

  const toggleStep = (id: string) => {
    setExpandedStepIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div
      aria-live="polite"
      data-testid={dataTestId}
      className={`rounded-2xl border border-zinc-200/80 dark:border-white/[0.09] bg-zinc-50/85 dark:bg-[#111114]/90 ${
        compact ? 'px-3 py-2' : 'px-3.5 py-2.5'
      } shadow-2xs`}
    >
      <div className="flex items-center justify-between gap-2 min-w-0">
        <button
          type="button"
          data-testid="working-card-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="group flex items-center gap-1.5 min-w-0 flex-1 text-left py-0.5"
        >
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 shrink-0 text-zinc-400 group-hover:text-zinc-700 dark:group-hover:text-zinc-200" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 shrink-0 text-zinc-400 group-hover:text-zinc-700 dark:group-hover:text-zinc-200" />
          )}
          <Loader2
            className={`w-3.5 h-3.5 shrink-0 animate-spin ${
              isLiveModel ? 'text-sky-500 dark:text-sky-400' : 'text-amber-500'
            }`}
          />
          <span
            className={`${
              compact ? 'text-xs' : 'text-xs'
            } font-medium text-zinc-800 dark:text-zinc-100 truncate`}
          >
            {label || 'Working…'}
          </span>
          {model && (
            <span
              data-testid="working-card-model"
              className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 font-mono text-[10px] shrink-0 ${
                isLiveModel
                  ? 'bg-sky-100/90 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300'
                  : 'bg-zinc-200/75 text-zinc-600 dark:bg-white/[0.08] dark:text-zinc-300'
              }`}
            >
              {isLiveModel && <Zap className="w-2.5 h-2.5 shrink-0" />}
              <span className="truncate max-w-[130px]">{model}</span>
            </span>
          )}
          {steps.length > 0 && (
            <span className="hidden sm:inline font-mono text-[10.5px] text-zinc-400 dark:text-zinc-500 tabular-nums shrink-0">
              · {steps.length} {steps.length === 1 ? 'step' : 'steps'}
            </span>
          )}
          {elapsedSec >= 1 && (
            <span className="font-mono text-[10.5px] text-zinc-400 dark:text-zinc-500 tabular-nums shrink-0">
              · {elapsedSec}s
            </span>
          )}
        </button>

        {onStop && (
          <button
            type="button"
            onClick={onStop}
            className="text-[11px] font-medium text-zinc-500 hover:text-red-600 dark:text-zinc-400 dark:hover:text-red-400 px-1.5 py-0.5 rounded-md transition-colors shrink-0"
          >
            Stop
          </button>
        )}
      </div>

      {expanded &&
        (steps.length > 0 ? (
          <StepDetailList
            steps={steps}
            expandedStepIds={expandedStepIds}
            onToggleStep={toggleStep}
            compact={compact}
          />
        ) : (
          <div
            data-testid="working-card-steps"
            className="mt-2 ml-1.5 pl-3 border-l border-zinc-200/90 dark:border-white/[0.09] py-0.5 text-[11.5px] text-zinc-500 dark:text-zinc-400"
          >
            Connected to{' '}
            <span className="font-mono text-zinc-700 dark:text-zinc-200">{model || 'AI'}</span>
            {isLiveModel ? ' (Gemini Live direct)' : ''} — preparing response…
          </div>
        ))}
    </div>
  );
}

/**
 * Collapsible inline completed steps card matching ChatWorkingCard's styling,
 * used on Mobile so completed tool bursts stay compact and inspectable.
 */
export function ChatCompletedStepsCard({
  steps,
  durationMs,
  failedCount = 0,
  latestSummary,
  latestErrorText,
  onRetry,
  compact = true,
  dataTestId = 'collapsed-step-group',
  defaultExpanded = false,
}: ChatCompletedStepsCardProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [expandedStepIds, setExpandedStepIds] = useState<Record<string, boolean>>({});
  const hasError =
    failedCount > 0 || steps.some((s) => s.status === 'error' || s.status === 'blocked');
  const effectiveFailedCount =
    failedCount || steps.filter((s) => s.status === 'error' || s.status === 'blocked').length;

  const toggleStep = (id: string) => {
    setExpandedStepIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div
      data-testid={dataTestId}
      className={`rounded-xl border ${
        hasError
          ? 'border-red-200/80 dark:border-red-500/25 bg-red-50/50 dark:bg-red-500/[0.07]'
          : 'border-zinc-200/70 dark:border-white/[0.07] bg-zinc-50/60 dark:bg-white/[0.02]'
      } ${compact ? 'px-3 py-1.5' : 'px-3.5 py-2'}`}
    >
      <button
        type="button"
        data-testid="step-group-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-center gap-1.5 text-left text-[11.5px] text-zinc-600 dark:text-zinc-300 min-w-0"
      >
        {expanded ? (
          <ChevronDown className="w-3.5 h-3.5 shrink-0 text-zinc-400" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 shrink-0 text-zinc-400" />
        )}
        {hasError ? (
          <XCircle className="w-3.5 h-3.5 shrink-0 text-red-500" />
        ) : (
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
        )}
        <span className="font-medium text-zinc-700 dark:text-zinc-200 truncate">
          {hasError
            ? `Completed ${steps.length} ${steps.length === 1 ? 'step' : 'steps'} (${effectiveFailedCount} failed)`
            : `Completed ${steps.length} ${steps.length === 1 ? 'step' : 'steps'}`}
        </span>
        {typeof durationMs === 'number' && durationMs > 0 && (
          <span className="font-mono text-[10.5px] text-zinc-400 dark:text-zinc-500 tabular-nums shrink-0">
            · {formatDurationCompact(durationMs)}
          </span>
        )}
        {!expanded && !hasError && latestSummary && (
          <span className="text-[11px] text-zinc-400 dark:text-zinc-500 truncate min-w-0">
            — {latestSummary}
          </span>
        )}
      </button>

      {!expanded && hasError && latestErrorText && (
        <div className="mt-1.5 ml-5 text-[11px] text-red-700 dark:text-red-300 break-words line-clamp-2">
          {latestErrorText}
        </div>
      )}

      {expanded && (
        <StepDetailList
          steps={steps}
          expandedStepIds={expandedStepIds}
          onToggleStep={toggleStep}
          compact={compact}
        />
      )}

      {hasError && onRetry && (
        <div className="mt-1.5 ml-5">
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-red-700 dark:text-red-300 underline underline-offset-2"
          >
            <RotateCcw className="w-3 h-3" />
            Retry
          </button>
        </div>
      )}
    </div>
  );
}

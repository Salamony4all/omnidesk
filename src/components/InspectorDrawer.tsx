import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  EyeOff,
  Layers,
  Lock,
  RefreshCw,
  Square,
  X,
} from 'lucide-react';
import type {
  AuditLogEntry,
  BackgroundServerInfo,
  CompiledUiSnapshot,
  DesktopSnapshot,
  VerificationOutcome,
} from '../../shared/types.ts';

interface InspectorDrawerProps {
  open: boolean;
  onClose: () => void;
  servers: BackgroundServerInfo[];
  snapshot: DesktopSnapshot | null;
  compiledUi: CompiledUiSnapshot | null;
  lastVerification: VerificationOutcome | null;
  noVision: boolean;
  auditLogs: AuditLogEntry[];
  onRefreshSnapshot: () => void;
  onCompileUi: () => void;
  onStartServer: () => void;
  onStopServer: (pid: number) => void;
}

type DrawerTab = 'screen' | 'servers' | 'audit';

export function InspectorDrawer({
  open,
  onClose,
  servers,
  snapshot,
  compiledUi,
  lastVerification,
  noVision,
  auditLogs,
  onRefreshSnapshot,
  onCompileUi,
  onStartServer,
  onStopServer,
}: InspectorDrawerProps) {
  const [tab, setTab] = useState<DrawerTab>('screen');

  if (!open) return null;

  const runningServersCount = servers.filter((s) => s.status === 'running').length;

  return (
    <aside
      aria-label="Desktop and Server Inspector"
      className="fixed inset-0 top-12 z-40 lg:static lg:inset-auto lg:z-auto w-full lg:w-[350px] xl:w-[380px] shrink-0 border-l border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/70 dark:bg-[#0C0C0E] flex flex-col lg:h-full overflow-hidden"
    >
      <div className="flex items-center justify-between px-4 h-10 border-b border-zinc-200/80 dark:border-white/[0.07] shrink-0">
        <div className="flex items-center gap-5 h-full">
          {(
            [
              { id: 'screen', label: 'UI' },
              { id: 'servers', label: `Servers (${runningServersCount})` },
              { id: 'audit', label: `Audit (${auditLogs.length})` },
            ] as const
          ).map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`relative h-full inline-flex items-center text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'text-zinc-950 dark:text-zinc-100'
                    : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200'
                }`}
              >
                {item.label}
                {active && (
                  <span
                    className="absolute bottom-0 inset-x-0 h-[1.5px] bg-zinc-900 dark:bg-zinc-100 rounded-full"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close inspector drawer"
          className="p-1 text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 rounded transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
        {tab === 'screen' && (
          <>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                Observation Ladder
              </h2>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onCompileUi}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white transition-colors whitespace-nowrap"
                >
                  <Layers className="w-3 h-3" />
                  Compile UI
                </button>
                <button
                  type="button"
                  onClick={onRefreshSnapshot}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md text-zinc-600 hover:text-zinc-950 hover:bg-zinc-200/60 dark:text-zinc-300 dark:hover:text-white dark:hover:bg-white/[0.06] transition-colors whitespace-nowrap"
                >
                  <RefreshCw className="w-3 h-3" />
                  Inspect
                </button>
              </div>
            </div>

            {noVision && (
              <div className="flex items-center gap-2 rounded-lg bg-amber-50 dark:bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                <EyeOff className="w-3.5 h-3.5 shrink-0" />
                <span>NO_VISION active — screenshots disabled.</span>
              </div>
            )}

            {lastVerification && lastVerification.status !== 'SKIPPED' && (
              <div
                data-testid="inspector-verification-banner"
                className={`rounded-lg px-3 py-2.5 text-xs space-y-1 ${
                  lastVerification.status === 'VERIFIED'
                    ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-200'
                    : 'bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-mono font-medium">
                    {lastVerification.status === 'VERIFIED' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                    )}
                    {lastVerification.status}
                  </span>
                  <span className="font-mono text-[11px] opacity-75">
                    {lastVerification.checkedVia}
                  </span>
                </div>
                <p className="leading-relaxed opacity-90">{lastVerification.observed.summary}</p>
              </div>
            )}

            {compiledUi && (
              <div data-testid="compiled-ui-panel" className="space-y-3">
                <div className="text-xs space-y-1 pb-2 border-b border-zinc-200 dark:border-white/[0.07]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-zinc-900 dark:text-zinc-100 font-medium">
                      {compiledUi.snapshot_id}
                    </span>
                    <span className="font-mono text-[11px] text-zinc-500">
                      {compiledUi.elements.length} controls
                    </span>
                  </div>
                  <div className="text-[11px] text-zinc-500 font-mono">
                    {compiledUi.ladderStepsUsed.join(' → ')}
                  </div>
                  {compiledUi.webviewDetected && (
                    <div className="text-[11px] text-sky-600 dark:text-sky-400">
                      Chromium/WebView2 detected — Chrome CDP ready.
                    </div>
                  )}
                </div>

                <div className="divide-y divide-zinc-200/70 dark:divide-white/[0.05]">
                  {compiledUi.elements.map((el) => (
                    <div
                      key={el.element_id}
                      className="py-2 text-xs flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0 flex items-center gap-2">
                        <span className="font-mono text-sky-600 dark:text-sky-400 shrink-0">
                          {el.element_id}
                        </span>
                        <span className="text-zinc-800 dark:text-zinc-200 truncate">
                          {el.rawName}
                        </span>
                        {el.isPassword && (
                          <span
                            title="Password value redacted unconditionally"
                            className="inline-flex items-center gap-0.5 text-[10px] font-mono text-amber-600 dark:text-amber-400 shrink-0"
                          >
                            <Lock className="w-3 h-3" />
                            [REDACTED]
                          </span>
                        )}
                      </div>
                      <span className="font-mono text-[10px] text-zinc-400 dark:text-zinc-500 shrink-0">
                        {el.source} · {el.controlType}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {!snapshot && !compiledUi ? (
              <div className="py-10 text-center space-y-3">
                <p className="text-xs text-zinc-500 max-w-[230px] mx-auto leading-relaxed">
                  No desktop snapshot yet. Compile stable element IDs or capture raw state.
                </p>
                <button
                  type="button"
                  onClick={onCompileUi}
                  className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-white/[0.08] dark:text-zinc-100 dark:hover:bg-white/[0.14] transition-colors"
                >
                  Compile Stable UI Elements
                </button>
              </div>
            ) : snapshot ? (
              <div className="space-y-4">
                {snapshot.screenshotDataUrl && (
                  <div className="rounded-lg border border-zinc-200 dark:border-white/[0.08] overflow-hidden bg-zinc-900">
                    <img
                      src={snapshot.screenshotDataUrl}
                      alt={`Captured desktop view of ${snapshot.activeWindow}`}
                      referrerPolicy="no-referrer"
                      className="w-full h-auto block"
                    />
                  </div>
                )}

                <div className="text-xs text-zinc-500 flex items-center justify-between border-b border-zinc-200 dark:border-white/[0.07] pb-2">
                  <span className="truncate font-medium text-zinc-800 dark:text-zinc-200" title={snapshot.activeWindow}>
                    {snapshot.activeWindow}
                  </span>
                  <span className="font-mono tabular-nums shrink-0 ml-2">
                    {snapshot.resolution.width}×{snapshot.resolution.height}
                  </span>
                </div>

                {!compiledUi && (
                  <div className="divide-y divide-zinc-200/70 dark:divide-white/[0.05]">
                    {snapshot.uiTree.map((node) => (
                      <div
                        key={node.ref}
                        className="py-2 text-xs flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <span className="font-mono text-sky-600 dark:text-sky-400 mr-2">
                            {node.ref}
                          </span>
                          <span className="text-zinc-800 dark:text-zinc-200 truncate">
                            {node.name}
                          </span>
                        </div>
                        <span className="font-mono text-[11px] text-zinc-400 dark:text-zinc-500 shrink-0">
                          {node.controlType}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <div>
                  <h3 className="text-[11px] font-medium text-zinc-500 mb-1.5">
                    Open Windows ({snapshot.windows.length})
                  </h3>
                  <div className="divide-y divide-zinc-200/70 dark:divide-white/[0.05]">
                    {snapshot.windows.map((win) => (
                      <div
                        key={`${win.pid}-${win.title}`}
                        className="text-xs flex items-center justify-between gap-2 py-1.5"
                      >
                        <span className="truncate text-zinc-700 dark:text-zinc-300">
                          {win.title}
                        </span>
                        <span className="font-mono text-[11px] text-zinc-400 dark:text-zinc-500 shrink-0">
                          {win.pid}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}
          </>
        )}

        {tab === 'servers' && (
          <>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                Background Dev Servers
              </h2>
              <button
                type="button"
                onClick={onStartServer}
                className="px-2.5 py-1 text-xs font-medium rounded-md bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-white/[0.08] dark:text-zinc-100 dark:hover:bg-white/[0.14] transition-colors whitespace-nowrap"
              >
                Launch Server
              </button>
            </div>

            {servers.length === 0 ? (
              <div className="py-10 text-center space-y-3">
                <p className="text-xs text-zinc-500">No background servers running.</p>
                <button
                  type="button"
                  onClick={onStartServer}
                  className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-white/[0.08] dark:text-zinc-100 transition-colors"
                >
                  Start Local Server
                </button>
              </div>
            ) : (
              <div className="divide-y divide-zinc-200 dark:divide-white/[0.06]">
                {servers.map((srv) => (
                  <div key={srv.pid} className="py-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-mono">
                        <span className="text-zinc-900 dark:text-zinc-100">PID {srv.pid}</span>
                        <span className="text-zinc-300 dark:text-zinc-600">·</span>
                        <span className="text-zinc-500">:{srv.port ?? '—'}</span>
                        <span className="text-zinc-300 dark:text-zinc-600">·</span>
                        <span
                          className={
                            srv.status === 'running'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : srv.status === 'stopped'
                                ? 'text-zinc-400'
                                : 'text-amber-600 dark:text-amber-400'
                          }
                        >
                          {srv.status}
                        </span>
                      </div>
                      {srv.status === 'running' && (
                        <button
                          type="button"
                          onClick={() => onStopServer(srv.pid)}
                          aria-label={`Stop server PID ${srv.pid}`}
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium rounded text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/15 transition-colors"
                        >
                          <Square className="w-3 h-3" />
                          Stop
                        </button>
                      )}
                    </div>
                    <div className="font-mono text-[11px] text-zinc-600 dark:text-zinc-400 break-all">
                      {srv.command}
                    </div>
                    <div className="text-[11px] text-zinc-400 dark:text-zinc-600 truncate">
                      {srv.checkUrl ?? srv.cwd}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {tab === 'audit' && (
          <>
            <h2 className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
              Execution Audit
            </h2>

            {auditLogs.length === 0 ? (
              <div className="py-10 text-center text-xs text-zinc-500">
                No tool executions recorded yet.
              </div>
            ) : (
              <div className="divide-y divide-zinc-200 dark:divide-white/[0.06]">
                {auditLogs.map((log) => (
                  <div key={log.id} className="py-2.5 space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-zinc-900 dark:text-zinc-200">
                        {log.toolName}
                      </span>
                      <span
                        className={`font-mono text-[11px] ${
                          log.status === 'completed'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : log.status === 'deviation'
                              ? 'text-amber-600 dark:text-amber-300'
                              : log.status === 'blocked' || log.status === 'aborted'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {log.status === 'deviation' ? 'DEVIATION' : log.status}
                        {typeof log.durationMs === 'number' ? ` · ${log.durationMs}ms` : ''}
                      </span>
                    </div>
                    <div className="text-[11px] text-zinc-400 dark:text-zinc-500 flex items-center gap-1.5">
                      <span>{log.hostName || log.source}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{log.timestamp.slice(11, 19)}</span>
                    </div>
                    <p className="text-[11px] text-zinc-600 dark:text-zinc-400 leading-relaxed">
                      {log.resultSummary}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
}

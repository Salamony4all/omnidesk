import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import crypto from 'node:crypto';
import { sanitizeChildEnv } from '../core/env-sanitizer.ts';

export type WindowsWorkerOp =
  | 'ping'
  | 'idle_ms'
  | 'get_foreground'
  | 'desktop_inspect'
  | 'desktop_action'
  | 'winrt_ocr'
  | 'uia_action'
  | 'shutdown';

export interface WorkerRequestEnvelope {
  id: string;
  op: WindowsWorkerOp;
  payload?: Record<string, unknown>;
}

export interface WorkerResponseEnvelope<T = unknown> {
  id?: string;
  ready?: boolean;
  ok?: boolean;
  result?: T;
  error?: string;
}

export interface PersistentWindowsWorkerOptions {
  /** Path to persistent-worker.ps1 (ignored when custom spawnProcess is supplied in tests). */
  scriptPath: string;
  /** Auto-terminate idle worker after this duration to keep unattended laptop RAM at zero. */
  idleShutdownMs?: number;
  /** Maximum time to wait for initial Win32/UIA compilation readiness on cold boot. */
  startupTimeoutMs?: number;
  /** Optional custom spawner for deterministic unit tests (e.g. Node mock worker). */
  spawnProcess?: () => ChildProcessWithoutNullStreams;
}

export function encodeWorkerRequest(req: WorkerRequestEnvelope): string {
  // Always strip embedded CR/LF so every request occupies exactly one NDJSON line.
  return `${JSON.stringify(req).replace(/[\r\n]+/g, ' ')}\n`;
}

export function parseWorkerResponseLine(line: string): WorkerResponseEnvelope | null {
  const trimmed = line.trim();
  if (!trimmed || !trimmed.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(trimmed) as WorkerResponseEnvelope;
    if (parsed && typeof parsed === 'object') {
      return parsed;
    }
  } catch {
    // Ignore non-JSON diagnostic noise emitted before or between frames
  }
  return null;
}

interface PendingJob {
  id: string;
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Manages a single warm background `powershell.exe` STA worker process on Windows.
 * Pre-compiles Win32 P/Invoke + loads UIAutomation & WinRT OCR assemblies ONCE so
 * repeated desktop observation, idle polling, OCR, and input actions execute in
 * tens of milliseconds instead of spawning `powershell.exe` + `csc.exe` per call.
 *
 * Automatically shuts down after `idleShutdownMs` (default 5 min) so unattended
 * machines hold zero worker RAM, and cleanly restarts on next request.
 */
export class PersistentWindowsWorker {
  private readonly scriptPath: string;
  private readonly idleShutdownMs: number;
  private readonly startupTimeoutMs: number;
  private readonly customSpawn?: () => ChildProcessWithoutNullStreams;

  private proc: ChildProcessWithoutNullStreams | null = null;
  private readyPromise: Promise<void> | null = null;
  private lineBuffer = '';
  private stderrTail = '';
  private pending: PendingJob | null = null;
  private queue: Promise<void> = Promise.resolve();
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor(options: PersistentWindowsWorkerOptions) {
    this.scriptPath = options.scriptPath;
    this.idleShutdownMs = options.idleShutdownMs ?? 5 * 60 * 1000;
    this.startupTimeoutMs = options.startupTimeoutMs ?? 20_000;
    this.customSpawn = options.spawnProcess;
  }

  isRunning(): boolean {
    return Boolean(this.proc && !this.proc.killed && this.proc.exitCode === null);
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private armIdleTimer(): void {
    this.clearIdleTimer();
    if (this.idleShutdownMs <= 0 || this.disposed || !this.proc) return;
    this.idleTimer = setTimeout(() => {
      this.stopProcess('Idle timeout reached');
    }, this.idleShutdownMs);
    this.idleTimer.unref?.();
  }

  private stopProcess(reason: string): void {
    this.clearIdleTimer();
    const child = this.proc;
    this.proc = null;
    this.readyPromise = null;
    this.lineBuffer = '';

    if (this.pending) {
      const job = this.pending;
      this.pending = null;
      clearTimeout(job.timer);
      job.reject(new Error(`Windows worker stopped: ${reason}`));
    }

    if (child && !child.killed && child.exitCode === null) {
      try {
        child.stdin.end();
      } catch {
        // Ignore broken pipe
      }
      try {
        child.kill();
      } catch {
        // Ignore already exited
      }
    }
  }

  private ensureStarted(): Promise<void> {
    if (this.disposed) {
      return Promise.reject(new Error('PersistentWindowsWorker has been disposed.'));
    }
    if (this.proc && this.readyPromise && !this.proc.killed && this.proc.exitCode === null) {
      return this.readyPromise;
    }

    this.stderrTail = '';
    this.lineBuffer = '';

    const child = this.customSpawn
      ? this.customSpawn()
      : spawn(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-STA',
            '-ExecutionPolicy',
            'Bypass',
            '-File',
            this.scriptPath,
          ],
          {
            env: sanitizeChildEnv(),
            windowsHide: true,
            stdio: ['pipe', 'pipe', 'pipe'],
          },
        );

    this.proc = child;
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');

    let resolveReady!: () => void;
    let rejectReady!: (err: Error) => void;
    let settledReady = false;

    const readyTimer = setTimeout(() => {
      if (!settledReady) {
        settledReady = true;
        this.stopProcess(`Startup timed out after ${this.startupTimeoutMs}ms`);
        rejectReady(
          new Error(
            `Windows worker failed to become ready within ${this.startupTimeoutMs}ms${
              this.stderrTail ? `: ${this.stderrTail.slice(-300)}` : ''
            }`,
          ),
        );
      }
    }, this.startupTimeoutMs);

    const readyPromise = new Promise<void>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    this.readyPromise = readyPromise;

    child.stderr.on('data', (chunk: string) => {
      this.stderrTail = `${this.stderrTail}${chunk}`.slice(-2000);
    });

    child.stdout.on('data', (chunk: string) => {
      this.lineBuffer += chunk;
      let nlIdx = this.lineBuffer.indexOf('\n');
      while (nlIdx !== -1) {
        const rawLine = this.lineBuffer.slice(0, nlIdx);
        this.lineBuffer = this.lineBuffer.slice(nlIdx + 1);
        nlIdx = this.lineBuffer.indexOf('\n');

        const msg = parseWorkerResponseLine(rawLine);
        if (!msg) continue;

        if (msg.ready === true && !settledReady) {
          settledReady = true;
          clearTimeout(readyTimer);
          resolveReady();
          continue;
        }

        if (this.pending && (!msg.id || msg.id === this.pending.id)) {
          const job = this.pending;
          this.pending = null;
          clearTimeout(job.timer);
          if (msg.ok) {
            job.resolve(msg.result);
          } else {
            job.reject(new Error(msg.error || 'Windows worker operation failed.'));
          }
        }
      }
    });

    const handleExit = (errMsg: string) => {
      clearTimeout(readyTimer);
      if (this.proc === child) {
        this.proc = null;
        this.readyPromise = null;
      }
      this.clearIdleTimer();

      const fullMsg = this.stderrTail ? `${errMsg}: ${this.stderrTail.slice(-300)}` : errMsg;
      if (!settledReady) {
        settledReady = true;
        rejectReady(new Error(fullMsg));
      }
      if (this.pending) {
        const job = this.pending;
        this.pending = null;
        clearTimeout(job.timer);
        job.reject(new Error(fullMsg));
      }
    };

    child.once('error', (err) => {
      handleExit(`Windows worker spawn error (${err.message})`);
    });
    child.once('exit', (code, signal) => {
      handleExit(`Windows worker exited (code=${code ?? 'null'}, signal=${signal ?? 'null'})`);
    });

    return readyPromise;
  }

  /**
   * Sends a single serialized JSON-line request to the warm PowerShell worker.
   * Serializes concurrent callers so stdin/stdout frames never interleave.
   */
  call<T = unknown>(
    op: WindowsWorkerOp,
    payload: Record<string, unknown> = {},
    timeoutMs = 15_000,
  ): Promise<T> {
    const run = async (): Promise<T> => {
      this.clearIdleTimer();
      await this.ensureStarted();

      const child = this.proc;
      if (!child || child.killed || child.exitCode !== null) {
        throw new Error('Windows worker is not running.');
      }

      const id = `w_${crypto.randomUUID().slice(0, 8)}`;
      const line = encodeWorkerRequest({ id, op, payload });

      return await new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          if (this.pending?.id === id) {
            this.pending = null;
          }
          // Kill wedged worker so next call cleanly spawns a fresh one
          this.stopProcess(`Request ${op} timed out after ${timeoutMs}ms`);
          reject(new Error(`Windows worker request "${op}" timed out after ${timeoutMs}ms.`));
        }, timeoutMs);

        this.pending = {
          id,
          resolve: (val) => {
            this.armIdleTimer();
            resolve(val as T);
          },
          reject: (err) => {
            this.armIdleTimer();
            reject(err);
          },
          timer,
        };

        try {
          child.stdin.write(line, 'utf8');
        } catch (err) {
          clearTimeout(timer);
          this.pending = null;
          this.stopProcess(err instanceof Error ? err.message : 'stdin write failed');
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      });
    };

    const next = this.queue.then(run, run);
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  dispose(): void {
    this.disposed = true;
    this.stopProcess('Disposed');
  }
}

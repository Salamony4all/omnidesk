import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {
  encodeWorkerRequest,
  parseWorkerResponseLine,
  PersistentWindowsWorker,
} from './windows-worker.ts';

function spawnMockNodeWorker(mode: 'normal' | 'crash_once' | 'hang' = 'normal') {
  // Lightweight Node.js mock worker speaking the exact same NDJSON protocol as persistent-worker.ps1
  const script = `
    process.stdout.write(JSON.stringify({ ready: true }) + '\\n');
    let buf = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      buf += chunk;
      let idx;
      while ((idx = buf.indexOf('\\n')) !== -1) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        const req = JSON.parse(line);
        if (req.op === 'ping') {
          process.stdout.write(JSON.stringify({ id: req.id, ok: true, result: { pong: true, pid: process.pid } }) + '\\n');
        } else if (req.op === 'idle_ms') {
          process.stdout.write(JSON.stringify({ id: req.id, ok: true, result: { idleMs: 420 } }) + '\\n');
        } else if (req.op === 'desktop_action' && req.payload && req.payload.crash) {
          process.exit(1);
        } else if (req.op === 'desktop_action' && req.payload && req.payload.hang) {
          // Intentionally never reply to test timeout recovery
        } else if (req.op === 'desktop_action' && req.payload && req.payload.fail) {
          process.stdout.write(JSON.stringify({ id: req.id, ok: false, error: 'Simulated action error' }) + '\\n');
        } else {
          process.stdout.write(JSON.stringify({ id: req.id, ok: true, result: { echoed: req.payload } }) + '\\n');
        }
      }
    });
  `;
  const _unusedMode = mode;
  void _unusedMode;
  return spawn(process.execPath, ['-e', script], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

test('encodeWorkerRequest flattens newlines and parseWorkerResponseLine ignores non-JSON noise', () => {
  const encoded = encodeWorkerRequest({
    id: 'w_1',
    op: 'desktop_action',
    payload: { text: 'line1\nline2' },
  });
  assert.ok(encoded.endsWith('\n'));
  assert.equal(encoded.trim().includes('\n'), false);

  assert.equal(parseWorkerResponseLine(''), null);
  assert.equal(parseWorkerResponseLine('WARNING: non-json noise'), null);
  assert.deepEqual(parseWorkerResponseLine('{"id":"w_1","ok":true,"result":{"idleMs":120}}'), {
    id: 'w_1',
    ok: true,
    result: { idleMs: 120 },
  });
});

test('PersistentWindowsWorker reuses one warm process across serialized concurrent calls', async () => {
  let spawnCount = 0;
  const worker = new PersistentWindowsWorker({
    scriptPath: 'unused-mock.ps1',
    idleShutdownMs: 60_000,
    spawnProcess: () => {
      spawnCount++;
      return spawnMockNodeWorker();
    },
  });

  try {
    const [r1, r2, r3] = await Promise.all([
      worker.call<{ pong: boolean; pid: number }>('ping'),
      worker.call<{ idleMs: number }>('idle_ms'),
      worker.call<{ pong: boolean; pid: number }>('ping'),
    ]);

    assert.equal(spawnCount, 1);
    assert.equal(r1.pong, true);
    assert.equal(r2.idleMs, 420);
    assert.equal(r3.pid, r1.pid);
    assert.equal(worker.isRunning(), true);
  } finally {
    worker.dispose();
  }
  assert.equal(worker.isRunning(), false);
});

test('PersistentWindowsWorker recovers automatically after a worker crash or request timeout', async () => {
  let spawnCount = 0;
  const worker = new PersistentWindowsWorker({
    scriptPath: 'unused-mock.ps1',
    idleShutdownMs: 60_000,
    spawnProcess: () => {
      spawnCount++;
      return spawnMockNodeWorker();
    },
  });

  try {
    const first = await worker.call<{ pid: number }>('ping');
    assert.equal(spawnCount, 1);

    // Crash the worker mid-request
    await assert.rejects(() => worker.call('desktop_action', { crash: true }, 2000));

    // Next call cleanly spawns a fresh worker
    const afterCrash = await worker.call<{ pid: number }>('ping');
    assert.equal(spawnCount, 2);
    assert.notEqual(afterCrash.pid, first.pid);

    // Hung request times out and kills wedged worker
    await assert.rejects(
      () => worker.call('desktop_action', { hang: true }, 150),
      /timed out/i,
    );

    // Subsequent call respawns cleanly
    const afterTimeout = await worker.call<{ pid: number }>('ping');
    assert.equal(spawnCount, 3);
    assert.notEqual(afterTimeout.pid, afterCrash.pid);
  } finally {
    worker.dispose();
  }
});

test('PersistentWindowsWorker auto-shuts down after idle timeout to hold zero unattended RAM', async () => {
  const worker = new PersistentWindowsWorker({
    scriptPath: 'unused-mock.ps1',
    idleShutdownMs: 120,
    spawnProcess: () => spawnMockNodeWorker(),
  });

  try {
    await worker.call('ping');
    assert.equal(worker.isRunning(), true);
    await new Promise((resolve) => setTimeout(resolve, 260));
    assert.equal(worker.isRunning(), false);
  } finally {
    worker.dispose();
  }
});

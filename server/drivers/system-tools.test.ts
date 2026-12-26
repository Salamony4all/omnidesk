import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  buildWindowsPowerShellInvocation,
  cleanPowershellStderr,
  encodePowerShellCommand,
  executeFileSystemTool,
  resolveLocalPath,
  runShellCommand,
} from './system-tools.ts';
import { OmniDeskRuntime } from '../core/runtime.ts';

test('runShellCommand executes commands, captures stdout/stderr, and reports exit codes and error snippet', async () => {
  const okRes = await runShellCommand({
    command: 'echo omnidesk-full-control',
    timeout_sec: 10,
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.exitCode, 0);
  assert.match(okRes.stdout, /omnidesk-full-control/);
  assert.equal(okRes.timedOut, false);

  const failCommand =
    process.platform === 'win32'
      ? '[Console]::Error.WriteLine("excel-script-error"); exit 7'
      : 'echo "excel-script-error" >&2; exit 7';

  const failRes = await runShellCommand({
    command: failCommand,
    timeout_sec: 10,
  });
  assert.equal(failRes.ok, false);
  assert.equal(failRes.exitCode, 7);
  assert.match(failRes.error ?? '', /excel-script-error/);
});

test('cleanPowershellStderr strips PowerShell CLIXML wrappers into readable error lines', () => {
  const clixml =
    '#< CLIXML\r\n<Objs Version="1.1.0.1" xmlns="http://schemas.microsoft.com/powershell/2004/04">' +
    '<S S="Error">The term &apos;python&apos; is not recognized._x000D__x000A_</S>' +
    '<S S="Error">At line:1 char:1_x000D__x000A_</S></Objs>';
  const cleaned = cleanPowershellStderr(clixml);
  assert.match(cleaned, /The term 'python' is not recognized\./);
  assert.equal(cleaned.includes('<Objs'), false);
  assert.equal(cleanPowershellStderr('plain stderr line'), 'plain stderr line');
});

test('buildWindowsPowerShellInvocation uses UTF-16LE -EncodedCommand for multi-line Excel scripts and falls back to file mode for huge scripts', () => {
  const excelScript = [
    '$excel = New-Object -ComObject Excel.Application',
    '$excel.Visible = $true',
    '$wb = $excel.Workbooks.Add()',
    '$ws = $wb.Worksheets.Item(1)',
    '$ws.Cells.Item(1, 1) = "Monthly Expenses (1000 OMR — مصروفات)"',
  ].join('\n');

  const invocation = buildWindowsPowerShellInvocation(excelScript);
  assert.equal(invocation.mode, 'encoded');
  assert.equal(invocation.args.includes('-EncodedCommand'), true);
  const encodedIdx = invocation.args.indexOf('-EncodedCommand');
  const b64 = invocation.args[encodedIdx + 1];
  assert.equal(b64, encodePowerShellCommand(excelScript));

  // Verify UTF-16LE roundtrip preserves quotes, $ variables, newlines, and Arabic/OMR text verbatim
  const decoded = Buffer.from(b64, 'base64').toString('utf16le');
  assert.ok(decoded.includes('$excel = New-Object -ComObject Excel.Application'));
  assert.ok(decoded.includes('"Monthly Expenses (1000 OMR — مصروفات)"'));
  assert.ok(decoded.includes('[System.Text.UTF8Encoding]::new($false)'));

  // Huge script (> 24K base64 chars) switches cleanly to temporary -File mode
  const hugeScript = 'Write-Output "' + 'x'.repeat(12_000) + '"';
  const hugeInv = buildWindowsPowerShellInvocation(hugeScript);
  assert.equal(hugeInv.mode, 'file');
  assert.ok(hugeInv.scriptContent.includes(hugeScript));
});

test('executeFileSystemTool supports mkdir, write, append, read, list, exists, and delete', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'omnidesk-fs-test-'));
  try {
    const subDir = path.join(tempRoot, 'nested');
    const filePath = path.join(subDir, 'note.txt');

    const mk = await executeFileSystemTool({ action: 'mkdir', path: subDir });
    assert.equal(mk.ok, true);

    const w1 = await executeFileSystemTool({
      action: 'write',
      path: filePath,
      content: 'Hello OmniDesk',
    });
    assert.equal(w1.ok, true);

    const w2 = await executeFileSystemTool({
      action: 'write',
      path: filePath,
      content: ' مرحبا',
      append: true,
    });
    assert.equal(w2.ok, true);

    const ex = await executeFileSystemTool({ action: 'exists', path: filePath });
    assert.equal(ex.exists, true);
    assert.equal(ex.isDirectory, false);

    const rd = await executeFileSystemTool({ action: 'read', path: filePath });
    assert.equal(rd.content, 'Hello OmniDesk مرحبا');

    const ls = await executeFileSystemTool({ action: 'list', path: subDir });
    assert.equal(ls.entries?.length, 1);
    assert.equal(ls.entries?.[0]?.name, 'note.txt');

    const del = await executeFileSystemTool({ action: 'delete', path: filePath });
    assert.equal(del.ok, true);

    const exAfter = await executeFileSystemTool({ action: 'exists', path: filePath });
    assert.equal(exAfter.exists, false);

    assert.throws(() => resolveLocalPath('bad\0path'), /null byte/i);
  } finally {
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('OmniDeskRuntime delegate_desktop_task executes multi-step child tools and enforces policy override', async () => {
  const prevDataDir = process.env.OMNIDESK_DATA_DIR;
  const tempData = await fs.mkdtemp(path.join(os.tmpdir(), 'omnidesk-rt-test-'));
  process.env.OMNIDESK_DATA_DIR = tempData;
  let runtime: OmniDeskRuntime | null = null;
  try {
    runtime = new OmniDeskRuntime(3999);
    runtime.updateSettings({ safetyPolicy: 'full', noVision: true });
    runtime.windowsDriver.setNativeCaptureProvider(async () => ({
      activeWindow: 'Test App',
      windows: [
        {
          title: 'Test App',
          processName: 'test.exe',
          pid: 1234,
          handle: 'window:1',
          className: 'TestWindow',
          focused: true,
        },
      ],
      resolution: { width: 1920, height: 1080 },
      virtualBounds: { x: 0, y: 0, width: 1920, height: 1080 },
    }));
    runtime.windowsDriver.runWinrtOcr = async () => [];

    // Stub workerBrain.generateText to invoke onExecuteTool for a child tool call
    const invoked: string[] = [];
    runtime.workerBrain.generateText = async (input) => {
      assert.equal(typeof input.onExecuteTool, 'function', 'delegated loop must pass onExecuteTool');
      // 1) Read-only file_system exists call succeeds even under read_only policy override
      const existsRes = await input.onExecuteTool!('file_system', {
        action: 'exists',
        path: tempData,
      });
      invoked.push(`exists:${existsRes.ok}`);

      // 2) Mutating run_command must be blocked when delegate policy='read_only'
      let blockedMutating = false;
      try {
        await input.onExecuteTool!('run_command', { command: 'echo should-block' });
      } catch (err) {
        blockedMutating = /Read-Only/i.test(err instanceof Error ? err.message : String(err));
      }
      invoked.push(`blocked:${blockedMutating}`);

      return {
        text: 'Delegated multi-step check completed.',
        providerUsed: 'test',
        modelUsed: 'test-model',
        stepsExecuted: 2,
      };
    };

    const res = (await runtime.executeTool(
      'delegate_desktop_task',
      { goal: 'Verify temp directory', max_steps: 5, policy: 'read_only' },
      { source: 'mcp_host', hostName: 'Test Host', mode: 'delegate' },
    )) as Record<string, unknown>;

    assert.equal(res.ok, true);
    assert.equal(res.actionsExecuted, 2);
    assert.deepEqual(invoked, ['exists:true', 'blocked:true']);
    assert.equal(res.report, 'Delegated multi-step check completed.');
  } finally {
    runtime?.dispose();
    if (prevDataDir === undefined) delete process.env.OMNIDESK_DATA_DIR;
    else process.env.OMNIDESK_DATA_DIR = prevDataDir;
    await fs.rm(tempData, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('OmniDeskRuntime delegate_phone_task switches target to phone and runs picked model worker loop', async () => {
  const prevDataDir = process.env.OMNIDESK_DATA_DIR;
  const tempData = await fs.mkdtemp(path.join(os.tmpdir(), 'omnidesk-phone-del-test-'));
  process.env.OMNIDESK_DATA_DIR = tempData;
  let runtime: OmniDeskRuntime | null = null;
  try {
    runtime = new OmniDeskRuntime(3998);
    runtime.updateSettings({ safetyPolicy: 'full', noVision: true });
    assert.equal(runtime.getControlTargetState().activeTarget, 'pc');

    const childTools: string[] = [];
    runtime.workerBrain.generateText = async (input) => {
      assert.equal(typeof input.onExecuteTool, 'function');
      assert.match(String(input.systemInstruction || ''), /Android Phone Worker/i);
      const obs = await input.onExecuteTool!('android_phone_screen', {});
      childTools.push(`screen:${typeof obs.summary}`);
      return {
        text: 'Completed multi-step phone workflow.',
        providerUsed: 'google',
        modelUsed: 'gemini-3.5-flash-lite',
        stepsExecuted: 2,
      };
    };

    const res = (await runtime.executeTool(
      'delegate_phone_task',
      { goal: 'Open WhatsApp and check latest message', max_steps: 6 },
      { source: 'live_voice', hostName: 'Gemini Live', mode: 'delegate' },
    )) as Record<string, unknown>;

    assert.equal(runtime.getControlTargetState().activeTarget, 'phone');
    assert.equal(res.ok, true);
    assert.equal(res.target, 'phone');
    assert.equal(res.provider, 'google');
    assert.equal(res.model, 'gemini-3.5-flash-lite');
    assert.equal(res.actionsExecuted, 1);
    assert.equal(res.report, 'Completed multi-step phone workflow.');
    assert.deepEqual(childTools, ['screen:string']);
  } finally {
    runtime?.dispose();
    if (prevDataDir === undefined) delete process.env.OMNIDESK_DATA_DIR;
    else process.env.OMNIDESK_DATA_DIR = prevDataDir;
    await fs.rm(tempData, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});


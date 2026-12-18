import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { WebSocketServer } from 'ws';

test(
  'built HTTP server: browser batch, handoff, stop and recovery',
  { timeout: 20000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'omni-e2e-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    process.env.OMNIDESK_DATA_DIR = dir;
    process.env.OMNIDESK_BROWSER_USER_DATA = dir;
    process.env.OMNIDESK_DISABLE_VISION = '1';
    process.env.OMNIDESK_MCP_TOKEN = 'loopback-test-only';
    process.env.NODE_ENV = 'production';
    const cdp = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await once(cdp, 'listening');
    t.after(() => {
      for (const socket of cdp.clients) socket.terminate();
      cdp.close();
    });
    writeFileSync(
      join(dir, 'DevToolsActivePort'),
      cdp.address().port + '\n/devtools/browser/fixture',
    );
    let clicks = 0,
      form = '',
      snapshots = 0,
      attempts = 0;
    let waiting;
    const lookup = new Promise((resolve) => {
      waiting = resolve;
    });
    cdp.on('connection', (socket) =>
      socket.on('message', (raw) => {
        const { id, sessionId, method, params } = JSON.parse(raw);
        let result = {};
        if (method === 'Target.getTargets')
          result = {
            targetInfos: [
              { targetId: 'tab', type: 'page', title: 'Fixture', url: 'https://example.test/form' },
            ],
          };
        if (method === 'Target.attachToTarget') result = { sessionId: 'session' };
        if (method === 'Runtime.evaluate') {
          const expr = params.expression;
          let value;
          if (expr.includes('#name')) {
            form = 'Ada';
            value = 'filled';
          } else if (expr.includes('#save')) {
            if (++attempts === 1) value = 'disabled';
            else {
              clicks++;
              value = 'clicked';
            }
          } else if (expr.includes('#blocked')) {
            waiting();
            value = 'disabled';
          } else
            value = {
              url: 'https://example.test/form',
              title: 'Fixture',
              text: clicks ? 'Saved ' + form : 'Edit',
            };
          result = { result: { value } };
        }
        socket.send(JSON.stringify({ id, sessionId, result }));
      }),
    );
    const { startOmniDeskServer } = await import('../dist-server/server.cjs');
    const server = await startOmniDeskServer({ host: '127.0.0.1', port: 0 });
    t.after(() => server.close());
    const { runtime } = server;
    // No OS input, personal browser fallback or desktop data in this test.
    runtime.windowsDriver.releaseModifierKeys = async () => {};
    runtime.windowsDriver.getDesktopState = async () => {
      snapshots++;
      throw Error('Unexpected desktop snapshot');
    };
    runtime.cdpDriver.resolveBaseUrl = async () => {
      throw Error('Fixture disconnected');
    };
    const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
    const client = new Client({ name: 'Omni integration test', version: '1' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(origin + '/mcp'), {
        requestInit: { headers: { Authorization: 'Bearer loopback-test-only' } },
      }),
    );
    t.after(() => client.close());
    const tool = async (name, args) => {
      const response = await client.callTool({ name, arguments: args }, undefined, {
        timeout: 5000,
      });
      const text = response.content[0].text;
      return response.isError ? text : JSON.parse(text);
    };
    const post = async (route, body = {}) => {
      const res = await fetch(origin + '/api/arbiter/' + route, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      assert.ok(res.ok);
    };
    const read = () => tool('browser_cdp_control', { action: 'read_dom' });
    const pause = tool('pause_for_user', { message: 'Pick one', choices: ['Continue'] });
    for (let i = 0; i < 100 && !runtime.arbiter.getState().pauseForUser; i++) await wait(10);
    const id = runtime.arbiter.getState().pauseForUser?.id;
    assert.ok(id);
    assert.match(await read(), /PAUSED_FOR_USER/);
    await post('pause-user/respond', { id, choice: 'Continue' });
    assert.equal((await pause).choice, 'Continue');
    await post('pause-host', { paused: true });
    assert.match(await read(), /paused by the user/);
    await post('pause-host', { paused: false });
    const browser = (args, expect) => ({ tool: 'browser_cdp_control', args, expect });
    const batch = await tool('run_steps', {
      steps: [
        browser({ action: 'fill', selector: '#name', text: 'Ada' }),
        browser({ action: 'click', selector: '#save' }, { text_present: 'Saved Ada' }),
      ],
      final_expect: { url_contains: '/form', text_present: 'Saved Ada' },
    });
    t.diagnostic(
      JSON.stringify({
        verified: batch.finalVerification?.verified,
        clicks,
        snapshots,
        reason: batch.stoppedReason,
      }),
    );
    const pending = tool('browser_cdp_control', { action: 'click', selector: '#blocked' });
    await Promise.race([lookup, wait(1500, undefined, { ref: false })]);
    const overlapping = await read();
    await post('hard-stop');
    const stopped = await pending;
    t.diagnostic(
      JSON.stringify({
        overlap: typeof overlapping === 'string' ? overlapping : overlapping.ok,
        stopped,
      }),
    );
    assert.match(await read(), /HARD_STOPPED/);
    await post('resume');
    assert.match((await read()).domSnippet, /Saved Ada/);
    assert.equal(clicks, 1);
    assert.equal(attempts, 2);
    assert.equal(batch.ok, true);
    assert.equal(snapshots, 0);
    assert.match(overlapping, /already running/);
    assert.match(stopped, /stop|abort/i);
    const slow = tool('run_steps', {
      steps: [
        { tool: 'wait', args: { wait_ms: 4000 } },
        browser({ action: 'click', selector: '#save' }),
      ],
    });
    for (let i = 0; i < 100 && !runtime.arbiter.getState().activeTaskId; i++) await wait(10);
    assert.ok(runtime.arbiter.getState().activeTaskId);
    const begin = Date.now();
    await post('abort');
    const interrupted = await slow;
    t.diagnostic('Stopped 4s wait in ' + (Date.now() - begin) + 'ms');
    assert.equal(interrupted.stoppedReason, 'aborted');
    assert.equal(interrupted.recovery.firstUnattemptedStep, 2);
    assert.equal(clicks, 1);
    assert.ok(Date.now() - begin < 1500);
  },
);

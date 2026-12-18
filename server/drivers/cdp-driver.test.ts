import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { WebSocketServer } from 'ws';
import { BrowserCdpDriver } from './cdp-driver.ts';

test('browser control reuses approval, protects existing tabs and never retries writes', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-cdp-'));
  const previous = process.env.OMNIDESK_BROWSER_USER_DATA;
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  t.after(() => {
    for (const client of server.clients) client.terminate();
    server.close();
    if (previous === undefined) delete process.env.OMNIDESK_BROWSER_USER_DATA;
    else process.env.OMNIDESK_BROWSER_USER_DATA = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  fs.writeFileSync(path.join(dir, 'DevToolsActivePort'), address.port + '\n/devtools/browser/test');
  process.env.OMNIDESK_BROWSER_USER_DATA = dir;
  let delayedLookups = 0;
  let connections = 0,
    clicks = 0,
    reads = 0;
  const targets = [
    { type: 'page', targetId: 'existing', url: 'https://example.org/', title: 'Personal' },
  ];
  const attached: string[] = [];
  server.on('connection', (socket) => {
    connections++;
    socket.on('message', (raw) => {
      const { id, method, params, sessionId } = JSON.parse(raw.toString());
      let result: unknown = {};
      let error: unknown;
      if (method === 'Target.getTargets') result = { targetInfos: targets };
      if (method === 'Target.createTarget') {
        targets.push({ type: 'page', targetId: 'owned', url: 'about:blank', title: '' });
        result = { targetId: 'owned' };
      }
      if (method === 'Target.attachToTarget') {
        attached.push(params.targetId);
        result = { sessionId: params.targetId };
      }
      if (method === 'Page.navigate') {
        if (params.url.includes('fail')) error = { message: 'Navigation rejected' };
        else if (!params.url.includes('#')) {
          result = { loaderId: 'loader' };
          socket.send(JSON.stringify({ sessionId, method: 'Page.loadEventFired' }));
        }
      }
      if (method === 'Runtime.evaluate') {
        if (params.expression.includes('#later')) {
          result = { result: { value: ++delayedLookups === 1 ? 'disabled' : 'clicked' } };
        } else if (params.expression.includes('#missing'))
          result = { result: { value: 'not_found' } };
        else if (params.expression.includes('#rejected'))
          result = { result: { value: 'value_not_retained' } };
        else if (params.expression.includes('el.click()')) {
          clicks++;
          error = { message: 'Click interrupted' };
        } else if (++reads === 1) error = { message: 'Transient read failure' };
        else
          result = {
            result: { value: { text: 'ready', title: 'Page', url: 'https://example.org/' } },
          };
      }
      socket.send(JSON.stringify({ id, result, error, sessionId }));
    });
  });
  const driver = new BrowserCdpDriver();
  assert.equal((await driver.execute({ action: 'read_dom' })).domSnippet, 'ready');
  await driver.execute({ action: 'navigate', url: 'https://example.org/' });
  await driver.execute({ action: 'navigate', url: 'https://example.org/#section' });
  assert.deepEqual(attached, ['existing', 'existing', 'owned', 'owned']);
  assert.equal((await driver.execute({ action: 'list_tabs' })).tabs?.length, 2);
  await assert.rejects(
    driver.execute({ action: 'click', selector: 'button' }),
    /Click interrupted/,
  );
  assert.equal(clicks, 1);
  assert.equal(
    (await driver.execute({ action: 'click', selector: '#later' })).evalResult,
    'clicked',
  );
  assert.equal(delayedLookups, 2);
  const stop = new AbortController();
  stop.abort();
  await assert.rejects(
    driver.execute({ action: 'click', selector: 'button', signal: stop.signal }),
    /abort/i,
  );
  assert.equal(clicks, 1);
  await assert.rejects(driver.execute({ action: 'click', selector: '#missing' }), /not_found/);
  await assert.rejects(
    driver.execute({ action: 'fill', selector: '#rejected', text: 'test' }),
    /value_not_retained/,
  );
  await assert.rejects(driver.execute({ action: 'click' }), /requires a selector/);
  await assert.rejects(
    driver.execute({ action: 'navigate', url: 'https://example.org/fail' }),
    /Navigation rejected/,
  );
  assert.equal(connections, 1);
});

test('browser control validates navigation and privacy before connecting', async () => {
  const driver = new BrowserCdpDriver();
  await assert.rejects(driver.execute({ action: 'navigate' }), /requires a URL/);
  await assert.rejects(driver.execute({ action: 'navigate', url: 'file:///test' }), /Blocked/);
  await assert.rejects(
    driver.execute({ action: 'screenshot', no_vision: true }),
    /VISION_DISABLED/,
  );
});

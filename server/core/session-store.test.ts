import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SessionStore, deriveSessionTitle, estimateTextTokens } from './session-store.ts';
import {
  PRUNED_COMPUTER_USE_PNG_BASE64,
  pruneAnthropicImages,
  pruneGoogleComputerUseImages,
  pruneGoogleInteractionImages,
  pruneOpenAiImages,
} from '../agent/worker-brain.ts';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'omnidesk-sessions-'));
}

test('SessionStore creates, auto-titles, switches, renames, deletes, and persists sessions on disk', () => {
  const dir = makeTempDir();
  try {
    const store = new SessionStore(dir);
    const firstId = store.getActiveSessionId();

    store.appendMessage({
      id: 'm1',
      timestamp: new Date().toISOString(),
      role: 'user',
      text: 'Check my Chrome tabs and summarize open PRs',
    });
    assert.equal(store.getActiveSession().title, deriveSessionTitle('Check my Chrome tabs and summarize open PRs'));

    const second = store.createSession('Release prep');
    assert.notEqual(second.id, firstId);
    assert.equal(store.getActiveSessionId(), second.id);
    assert.equal(store.listSummaries().length, 2);

    const renamed = store.renameSession(second.id, 'v1.2.3 Release');
    assert.equal(renamed?.title, 'v1.2.3 Release');

    // Re-open from disk to confirm persistence
    const reloaded = new SessionStore(dir);
    assert.equal(reloaded.getActiveSessionId(), second.id);
    assert.equal(reloaded.getActiveSession().title, 'v1.2.3 Release');
    assert.equal(reloaded.listSummaries().length, 2);

    const switched = reloaded.switchSession(firstId);
    assert.equal(switched?.id, firstId);
    assert.equal(reloaded.getActiveMessages().length, 1);

    const del = reloaded.deleteSession(firstId);
    assert.equal(del.deleted, true);
    assert.equal(reloaded.listSummaries().length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('SessionStore auto-compacts long sessions into rolling memory and tracks saved tokens', () => {
  const dir = makeTempDir();
  try {
    const store = new SessionStore(dir);
    for (let i = 1; i <= 12; i += 1) {
      store.appendMessage({
        id: `u_${i}`,
        timestamp: new Date().toISOString(),
        role: 'user',
        text: `Task step ${i}: Please open window ${i} and verify status across multiple panels with detailed diagnostics ${'x'.repeat(460)}`,
      });
      store.appendMessage({
        id: `a_${i}`,
        timestamp: new Date().toISOString(),
        role: 'assistant',
        text: `Completed task step ${i} cleanly and verified all output values without issues ${'y'.repeat(460)}`,
      });
    }

    const beforeStats = store.listSummaries()[0].contextStats;
    assert.ok(beforeStats.estimatedTokens > 3000);

    const prepared = store.prepareModelContext();
    assert.equal(prepared.autoCompacted, true);
    assert.ok(prepared.memoryBlock.includes('Earlier session memory'));
    assert.equal(prepared.history.length, 4);
    assert.ok(prepared.stats.savedTokens > 500);
    assert.ok(prepared.stats.estimatedTokens < beforeStats.estimatedTokens);
    assert.ok(estimateTextTokens(prepared.memoryBlock) < 500);
    assert.ok(Boolean(prepared.stats.lastAutoCompactedAt));

    // Verify autoCompactIfNeeded respects enabled=false and triggers at 8 active turns when enabled=true
    const second = store.createSession('Auto turn trigger');
    for (let i = 1; i <= 4; i += 1) {
      store.appendMessage({
        id: `s2_u_${i}`,
        timestamp: new Date().toISOString(),
        role: 'user',
        text: `Follow-up check ${i}: inspect build output and confirm status`,
      });
      store.appendMessage({
        id: `s2_a_${i}`,
        timestamp: new Date().toISOString(),
        role: 'assistant',
        text: `Verified check ${i} cleanly with zero errors`,
      });
    }
    const skipped = store.autoCompactIfNeeded(second.id, false);
    assert.equal(skipped.compacted, false);

    const ran = store.autoCompactIfNeeded(second.id, true);
    assert.equal(ran.compacted, true);
    assert.equal(ran.summary.contextStats.activeTurns, 4);
    assert.equal(ran.summary.contextStats.compactedTurns, 4);
    assert.ok(Boolean(ran.summary.contextStats.lastAutoCompactedAt));

    const recalled = store.recallCompactedContext(store.getActiveSessionId(), { offset: 0, limit: 2 });
    assert.ok(recalled.total > 0);
    assert.equal(recalled.messages.length, 2);
    assert.equal(recalled.complete, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Multi-step screenshot pruning retains only the latest 2 images while preserving all text results', () => {
  const googleSteps: Array<Record<string, unknown>> = [
    {
      type: 'user_input',
      content: [
        { type: 'image', mime_type: 'image/jpeg', data: 'IMG_1' },
        { type: 'text', text: 'Initial prompt' },
      ],
    },
    {
      type: 'function_result',
      call_id: 'c1',
      name: 'desktop_action',
      result: [
        { type: 'text', text: '{"ok":true,"step":1}' },
        { type: 'image', mime_type: 'image/jpeg', data: 'IMG_2' },
      ],
    },
    {
      type: 'function_result',
      call_id: 'c2',
      name: 'desktop_action',
      result: [
        { type: 'text', text: '{"ok":true,"step":2}' },
        { type: 'image', mime_type: 'image/jpeg', data: 'IMG_3' },
      ],
    },
    {
      type: 'function_result',
      call_id: 'c3',
      name: 'desktop_action',
      result: [
        { type: 'text', text: '{"ok":true,"step":3}' },
        { type: 'image', mime_type: 'image/jpeg', data: 'IMG_4' },
      ],
    },
  ];

  pruneGoogleInteractionImages(googleSteps, 2);

  const remainingImages: string[] = [];
  const remainingTexts: string[] = [];
  for (const s of googleSteps) {
    const arr = (s.content ?? s.result) as Array<Record<string, unknown>>;
    for (const b of arr) {
      if (b.type === 'image') remainingImages.push(String(b.data));
      if (b.type === 'text') remainingTexts.push(String(b.text));
    }
  }
  assert.deepEqual(remainingImages, ['IMG_3', 'IMG_4']);
  assert.equal(remainingTexts.length, 4);

  const openAiMsgs: Array<Record<string, unknown>> = [
    { role: 'user', content: [{ type: 'text', text: 'start' }, { type: 'image_url', image_url: { url: '1' } }] },
    { role: 'user', content: [{ type: 'text', text: 's2' }, { type: 'image_url', image_url: { url: '2' } }] },
    { role: 'user', content: [{ type: 'text', text: 's3' }, { type: 'image_url', image_url: { url: '3' } }] },
  ];
  pruneOpenAiImages(openAiMsgs, 2);
  const keptOpenAi = openAiMsgs.flatMap((m) =>
    (m.content as Array<Record<string, unknown>>)
      .filter((p) => p.type === 'image_url')
      .map((p) => (p.image_url as { url: string }).url),
  );
  assert.deepEqual(keptOpenAi, ['2', '3']);

  const anthropicMsgs: Array<Record<string, unknown>> = [
    { role: 'user', content: [{ type: 'image', source: { data: 'A' } }, { type: 'text', text: 'go' }] },
    {
      role: 'user',
      content: [
        {
          type: 'tool_result',
          content: [{ type: 'text', text: 'ok1' }, { type: 'image', source: { data: 'B' } }],
        },
      ],
    },
    {
      role: 'user',
      content: [
        {
          type: 'tool_result',
          content: [{ type: 'text', text: 'ok2' }, { type: 'image', source: { data: 'C' } }],
        },
      ],
    },
  ];
  pruneAnthropicImages(anthropicMsgs, 2);
  const firstBlocks = anthropicMsgs[0].content as Array<Record<string, unknown>>;
  assert.equal(firstBlocks.length, 1);
  assert.equal(firstBlocks[0].type, 'text');
});

test('Computer Use image pruning keeps valid image/png placeholders on older native CU function results', () => {
  const cuSteps: Array<Record<string, unknown>> = [
    {
      type: 'function_result',
      call_id: 'cu1',
      name: 'click_at',
      result: [
        { type: 'text', text: '{"ok":true}' },
        { type: 'image', mime_type: 'image/png', data: 'BIG_PNG_1' },
      ],
    },
    {
      type: 'function_result',
      call_id: 'cu2',
      name: 'type_text_at',
      result: [
        { type: 'text', text: '{"ok":true}' },
        { type: 'image', mime_type: 'image/png', data: 'BIG_PNG_2' },
      ],
    },
    {
      type: 'function_result',
      call_id: 'cu3',
      name: 'click',
      result: [
        { type: 'text', text: '{"ok":true}' },
        { type: 'image', mime_type: 'image/png', data: 'BIG_PNG_3' },
      ],
    },
  ];
  pruneGoogleInteractionImages(cuSteps, 2);
  const step1Img = (cuSteps[0].result as Array<Record<string, unknown>>)[1];
  const step2Img = (cuSteps[1].result as Array<Record<string, unknown>>)[1];
  const step3Img = (cuSteps[2].result as Array<Record<string, unknown>>)[1];
  assert.equal(step1Img.mime_type, 'image/png');
  assert.equal(step1Img.data, PRUNED_COMPUTER_USE_PNG_BASE64);
  assert.equal(step2Img.data, 'BIG_PNG_2');
  assert.equal(step3Img.data, 'BIG_PNG_3');

  const cuContents: Array<Record<string, unknown>> = [
    {
      role: 'user',
      parts: [
        {
          functionResponse: {
            name: 'click_at',
            response: { ok: true },
            parts: [{ inlineData: { mimeType: 'image/png', data: 'CU_1' } }],
          },
        },
      ],
    },
    {
      role: 'user',
      parts: [
        {
          functionResponse: {
            name: 'click_at',
            response: { ok: true },
            parts: [{ inlineData: { mimeType: 'image/png', data: 'CU_2' } }],
          },
        },
      ],
    },
    {
      role: 'user',
      parts: [
        {
          functionResponse: {
            name: 'click_at',
            response: { ok: true },
            parts: [{ inlineData: { mimeType: 'image/png', data: 'CU_3' } }],
          },
        },
      ],
    },
  ];
  pruneGoogleComputerUseImages(cuContents, 2);
  const firstFnResp = (cuContents[0].parts as Array<Record<string, unknown>>)[0]
    .functionResponse as { parts: Array<{ inlineData: { mimeType: string; data: string } }> };
  assert.equal(firstFnResp.parts[0].inlineData.mimeType, 'image/png');
  assert.equal(firstFnResp.parts[0].inlineData.data, PRUNED_COMPUTER_USE_PNG_BASE64);
});

test('SessionStore markModelContextBoundary isolates old text chat from new models without hiding visible messages', () => {
  const dir = makeTempDir();
  try {
    const store = new SessionStore(dir);
    store.appendMessage({
      id: 'u1',
      timestamp: new Date().toISOString(),
      role: 'user',
      text: 'Old model question',
    });
    store.appendMessage({
      id: 'a1',
      timestamp: new Date().toISOString(),
      role: 'assistant',
      text: 'Old model reply',
    });

    store.markModelContextBoundary();

    // Visible chat transcript stays 100% intact for PC & Phone sync
    assert.equal(store.getActiveMessages().length, 2);

    // Model context with respectModelBoundary starts completely fresh
    const boundedBefore = store.prepareModelContext({ respectModelBoundary: true });
    assert.deepEqual(boundedBefore.history, []);
    assert.equal(boundedBefore.memoryBlock, '');

    // Without respectModelBoundary, full history is still available
    const unbounded = store.prepareModelContext({ respectModelBoundary: false });
    assert.equal(unbounded.history.length, 2);

    // New turns after boundary appear in bounded context
    store.appendMessage({
      id: 'u2',
      timestamp: new Date().toISOString(),
      role: 'user',
      text: 'New model question',
    });
    const boundedAfter = store.prepareModelContext({ respectModelBoundary: true });
    assert.deepEqual(boundedAfter.history, [{ role: 'user', text: 'New model question' }]);

    // Clearing resets boundary cleanly
    store.clearActiveSession();
    assert.equal(store.getActiveSession().contextBoundaryIndex, 0);
    assert.equal(store.getActiveMessages().length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});



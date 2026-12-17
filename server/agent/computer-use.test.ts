import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAnthropicTools,
  buildBackendSystemInstruction,
  buildGoogleComputerUseTools,
  buildGoogleInteractionTools,
  buildOpenAiTools,
  denormalizeComputerUseCoords,
  isDedicatedComputerUseModel,
  mapComputerUseCallToOmniDeskAction,
  normalizeComputerUseKeys,
  pickPreferredGoogleModel,
  rankGoogleModels,
  supportsGoogleLowThinking,
} from './computer-use.ts';
import { runWithAbortAndTimeout } from './worker-brain.ts';
import { PriorityArbiter } from '../core/arbiter.ts';
import type { DiscoveredModel } from '../../shared/types.ts';

test('isDedicatedComputerUseModel detects computer-use variants accurately', () => {
  assert.equal(isDedicatedComputerUseModel('computer-use-preview'), true);
  assert.equal(isDedicatedComputerUseModel('gemini-2.5-computer-use-preview-10-2025'), true);
  assert.equal(isDedicatedComputerUseModel('gemini-4-hydrogen'), false);
  assert.equal(isDedicatedComputerUseModel('gemini-3.5-flash'), false);
  assert.equal(isDedicatedComputerUseModel(''), false);
});

test('denormalizeComputerUseCoords converts 0-999 grid to clamped display pixels', () => {
  assert.deepEqual(
    denormalizeComputerUseCoords(500, 500, { width: 1920, height: 1080 }),
    { x: 960, y: 540 },
  );
  assert.deepEqual(
    denormalizeComputerUseCoords(0, 0, { width: 2560, height: 1440 }),
    { x: 0, y: 0 },
  );
  assert.deepEqual(
    denormalizeComputerUseCoords(1000, 1000, { width: 1920, height: 1080 }),
    { x: 1919, y: 1079 },
  );
  assert.deepEqual(
    denormalizeComputerUseCoords(-50, 1500, { width: 1280, height: 800 }),
    { x: 0, y: 799 },
  );
});

test('normalizeComputerUseKeys converts Gemini key names to Windows hotkey syntax', () => {
  assert.equal(normalizeComputerUseKeys('Control+Shift+T'), 'Ctrl+Shift+T');
  assert.equal(normalizeComputerUseKeys('Meta+L'), 'Win+L');
  assert.equal(normalizeComputerUseKeys('Return'), 'Enter');
});

test('mapComputerUseCallToOmniDeskAction translates predefined GUI actions', () => {
  const res = { width: 1920, height: 1080 };

  const click = mapComputerUseCallToOmniDeskAction('click_at', { x: 250, y: 500 }, res);
  assert.deepEqual(click, {
    toolName: 'desktop_action',
    args: { action: 'click', x: 480, y: 540 },
  });

  const typed = mapComputerUseCallToOmniDeskAction(
    'type_text_at',
    { x: 500, y: 200, text: 'hello world', press_enter: true, clear_before_typing: true },
    res,
  );
  assert.equal(typed?.toolName, 'desktop_action');
  assert.equal(typed?.args.action, 'click');
  assert.equal(typed?.followUpActions?.length, 4);
  assert.equal(typed?.followUpActions?.[2]?.args.text, 'hello world');
  assert.equal(typed?.followUpActions?.[3]?.args.keys, 'Enter');

  const scrollUp = mapComputerUseCallToOmniDeskAction(
    'scroll_document',
    { direction: 'up', magnitude: 300 },
    res,
  );
  assert.deepEqual(scrollUp, {
    toolName: 'desktop_action',
    args: { action: 'scroll', delta_y: 300 },
  });

  const nav = mapComputerUseCallToOmniDeskAction(
    'navigate',
    { url: 'https://example.com' },
    res,
  );
  assert.equal(nav?.toolName, 'browser_cdp_control');
  assert.equal(nav?.args.url, 'https://example.com');
});

test('tool builders emit valid schemas for Google, Computer Use, Anthropic, and OpenAI', () => {
  const gTools = buildGoogleInteractionTools();
  assert.ok(gTools.some((t) => t.name === 'observe_screen' && t.type === 'function'));

  const cuTools = buildGoogleComputerUseTools();
  assert.equal((cuTools[0] as any).computerUse.environment, 'ENVIRONMENT_BROWSER');
  assert.ok(Array.isArray((cuTools[1] as any).functionDeclarations));

  const aTools = buildAnthropicTools();
  assert.ok(aTools.some((t) => t.name === 'smart_click' && Boolean(t.input_schema)));

  const oTools = buildOpenAiTools();
  assert.ok(oTools.some((t) => (t as any).function?.name === 'browser_cdp_control'));
});

test('buildBackendSystemInstruction forbids self-introductions and slash commands while explaining live vision', () => {
  const sys = buildBackendSystemInstruction({
    environment: 'packaged-exe',
    noVision: false,
    autoObserveScreen: true,
    hasLiveScreenContext: true,
  });
  assert.match(sys, /NEVER introduce yourself/i);
  assert.match(sys, /NEVER tell the user to type slash commands/i);
  assert.match(sys, /live observation of the user’s screen/i);
});

test('supportsGoogleLowThinking targets Gemini 3/3.5/4 thinking models and excludes flash-lite/gemma/computer-use', () => {
  assert.equal(supportsGoogleLowThinking('gemini-4-hydrogen'), true);
  assert.equal(supportsGoogleLowThinking('gemini-3.5-flash'), true);
  assert.equal(supportsGoogleLowThinking('gemini-3.5-flash-lite'), false);
  assert.equal(supportsGoogleLowThinking('gemma-3-27b-it'), false);
  assert.equal(supportsGoogleLowThinking('computer-use-preview'), false);
});

test('runWithAbortAndTimeout rejects immediately on AbortSignal and enforces hard timeout', async () => {
  const ac = new AbortController();
  const started = Date.now();
  setTimeout(() => ac.abort(), 30);
  await assert.rejects(
    () =>
      runWithAbortAndTimeout(
        ac.signal,
        5_000,
        () => new Promise<string>(() => {}),
      ),
    /aborted/i,
  );
  assert.ok(Date.now() - started < 500, 'Expected fast abort well under timeout');

  await assert.rejects(
    () =>
      runWithAbortAndTimeout(
        undefined,
        40,
        () => new Promise<string>(() => {}),
      ),
    /timed out/i,
  );
});

test('pickPreferredGoogleModel & rankGoogleModels prioritize modern models over deprecated ones', () => {
  const sample: DiscoveredModel[] = [
    { id: 'computer-use-preview', label: 'Computer Use', provider: 'google', tags: ['Computer Use', 'Vision'] },
    { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', provider: 'google', tags: ['Vision'] },
    { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash', provider: 'google', tags: ['Vision'] },
    { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', provider: 'google', tags: ['Vision'] },
  ];
  assert.equal(pickPreferredGoogleModel(sample), 'gemini-4-hydrogen');
  const ranked = rankGoogleModels(sample);
  assert.equal(ranked[0].id, 'gemini-4-hydrogen');
  assert.equal(ranked[ranked.length - 1].id, 'gemini-2.5-flash');
});

test('PriorityArbiter supports re-entrant child tool calls via parentTaskId while blocking concurrent chat', () => {
  const arbiter = new PriorityArbiter('full', 'direct', false);
  const parent = arbiter.acquire({
    source: 'text_chat',
    taskGoal: 'Inspect screen and click Save',
    requiresForeground: false,
  });

  // Re-entrant child tool call within the same parentTaskId succeeds and elevates overlay to foreground
  const child = arbiter.acquire({
    source: 'text_chat',
    taskGoal: 'smart_click(Save)',
    requiresForeground: true,
    parentTaskId: parent.taskId,
  });
  assert.equal(arbiter.getState().overlayState, 'foreground');
  child.release();
  assert.equal(arbiter.getState().activeController, 'text_chat');
  assert.equal(arbiter.getState().overlayState, 'background');

  // Unrelated second text_chat call is still rejected
  assert.throws(() => {
    arbiter.acquire({
      source: 'text_chat',
      taskGoal: 'Concurrent prompt',
    });
  }, /already running/i);

  parent.release();
  assert.equal(arbiter.getState().activeController, 'idle');
});

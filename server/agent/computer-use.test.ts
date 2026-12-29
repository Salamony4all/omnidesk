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
  OMNIDESK_AGENT_TOOL_SPECS,
  pickPreferredGoogleModel,
  rankGoogleModels,
  resolveDesktopCoordinates,
  supportsGoogleLowThinking,
  supportsNativeComputerUse,
  buildGoogleInteractionComputerUseTool,
} from './computer-use.ts';
import { normalizeCdpAction } from '../drivers/cdp-driver.ts';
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
  // Multi-monitor virtual desktop with negative left monitor origin
  assert.deepEqual(
    denormalizeComputerUseCoords(
      500,
      500,
      { width: 3840, height: 1080 },
      { x: -1920, y: 0, width: 3840, height: 1080 },
    ),
    { x: 0, y: 540 },
  );
});

test('resolveDesktopCoordinates accurately maps norm_1000, image_px, and screen_px across DPI & multi-monitor bounds', () => {
  // Normalized 0..1000 maps to full 1920x1080 physical display
  assert.deepEqual(
    resolveDesktopCoordinates({
      x: 500,
      y: 500,
      coordSpace: 'norm_1000',
      resolution: { width: 1920, height: 1080 },
    }),
    { x: 960, y: 540, coordSpaceUsed: 'norm_1000' },
  );

  // Downscaled screenshot (1280x720) maps 1:1 back to 1920x1080 physical screen
  assert.deepEqual(
    resolveDesktopCoordinates({
      x: 640,
      y: 360,
      coordSpace: 'image_px',
      resolution: { width: 1920, height: 1080 },
      screenshotSize: { width: 1280, height: 720 },
    }),
    { x: 960, y: 540, coordSpaceUsed: 'image_px' },
  );

  // Raw screen_px preserves negative multi-monitor coordinates cleanly
  assert.deepEqual(
    resolveDesktopCoordinates({
      x: -500,
      y: 300,
      coordSpace: 'screen_px',
      resolution: { width: 3840, height: 1080 },
      virtualBounds: { x: -1920, y: 0, width: 3840, height: 1080 },
    }),
    { x: -500, y: 300, coordSpaceUsed: 'screen_px' },
  );
});

test('normalizeComputerUseKeys converts Gemini key names to Windows hotkey syntax', () => {
  assert.equal(normalizeComputerUseKeys('Control+Shift+T'), 'Ctrl+Shift+T');
  assert.equal(normalizeComputerUseKeys('Meta+L'), 'Win+L');
  assert.equal(normalizeComputerUseKeys('Return'), 'Enter');
  assert.equal(normalizeComputerUseKeys('Control++'), 'Ctrl+Plus');
  assert.equal(normalizeComputerUseKeys('Control+Shift++'), 'Ctrl+Shift+Plus');
  assert.equal(normalizeComputerUseKeys('Control+-'), 'Ctrl+Minus');
  assert.equal(normalizeComputerUseKeys('Control+='), 'Ctrl+Equal');
  assert.equal(normalizeComputerUseKeys('+'), 'Plus');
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
    args: { action: 'scroll', delta: 300 },
  });

  const scrollRight = mapComputerUseCallToOmniDeskAction(
    'scroll_at',
    { direction: 'right', magnitude: 240, x: 500, y: 500 },
    res,
  );
  assert.deepEqual(scrollRight, {
    toolName: 'desktop_action',
    args: { action: 'scroll', delta_x: 240, x: 960, y: 540 },
  });

  const hover = mapComputerUseCallToOmniDeskAction('hover_at', { x: 500, y: 500 }, res);
  assert.equal(hover?.toolName, 'desktop_action');
  assert.deepEqual(hover?.args, { action: 'move', x: 960, y: 540 });

  const nav = mapComputerUseCallToOmniDeskAction(
    'navigate',
    { url: 'https://example.com' },
    res,
  );
  assert.equal(nav?.toolName, 'browser_cdp_control');
  assert.equal(nav?.args.url, 'https://example.com');
});

test('tool builders emit valid schemas matching WindowsDesktopDriver and BrowserCdpDriver', () => {
  const gTools = buildGoogleInteractionTools();
  assert.ok(gTools.some((t) => t.name === 'observe_screen' && t.type === 'function'));

  const cuTools = buildGoogleComputerUseTools();
  assert.equal((cuTools[0] as any).computerUse.environment, 'ENVIRONMENT_BROWSER');
  assert.ok(Array.isArray((cuTools[1] as any).functionDeclarations));

  const aTools = buildAnthropicTools();
  assert.ok(aTools.some((t) => t.name === 'smart_click' && Boolean(t.input_schema)));

  const oTools = buildOpenAiTools();
  assert.ok(oTools.some((t) => (t as any).function?.name === 'browser_cdp_control'));

  const cdpSpec = OMNIDESK_AGENT_TOOL_SPECS.find((t) => t.name === 'browser_cdp_control');
  const cdpActions = (cdpSpec?.parameters.properties.action as { enum?: string[] })?.enum ?? [];
  assert.ok(cdpActions.includes('fill') && cdpActions.includes('evaluate') && cdpActions.includes('read_dom'));
  assert.equal(normalizeCdpAction('type'), 'fill');
  assert.equal(normalizeCdpAction('eval'), 'evaluate');
  assert.equal(normalizeCdpAction('eval_js'), 'evaluate');
  assert.equal(normalizeCdpAction('attach'), 'read_dom');

  const deskSpec = OMNIDESK_AGENT_TOOL_SPECS.find((t) => t.name === 'desktop_action');
  const deskActions = (deskSpec?.parameters.properties.action as { enum?: string[] })?.enum ?? [];
  assert.ok(
    deskActions.includes('launch_app') &&
      deskActions.includes('list_apps') &&
      deskActions.includes('open_url') &&
      deskActions.includes('wait') &&
      deskActions.includes('move') &&
      deskActions.includes('hover') &&
      deskActions.includes('middle_click') &&
      deskActions.includes('set_value'),
  );
  assert.ok(OMNIDESK_AGENT_TOOL_SPECS.some((t) => t.name === 'compile_ui'));
  assert.ok(OMNIDESK_AGENT_TOOL_SPECS.some((t) => t.name === 'confirm_interrupted_action'));
  assert.ok('delta' in (deskSpec?.parameters.properties ?? {}));
  assert.ok('delta_x' in (deskSpec?.parameters.properties ?? {}));
  assert.ok(OMNIDESK_AGENT_TOOL_SPECS.some((t) => t.name === 'run_command'));
  assert.ok(OMNIDESK_AGENT_TOOL_SPECS.some((t) => t.name === 'clipboard_control'));
  assert.ok(OMNIDESK_AGENT_TOOL_SPECS.some((t) => t.name === 'file_system'));
  assert.ok(OMNIDESK_AGENT_TOOL_SPECS.some((t) => t.name === 'android_phone_screen'));
  assert.ok(OMNIDESK_AGENT_TOOL_SPECS.some((t) => t.name === 'android_phone_action'));
  assert.ok(OMNIDESK_AGENT_TOOL_SPECS.some((t) => t.name === 'run_plan'));
  const runStepsSpec = OMNIDESK_AGENT_TOOL_SPECS.find((t) => t.name === 'run_steps');
  const stepTools =
    (runStepsSpec?.parameters.properties.steps as {
      items?: { properties?: { tool?: { enum?: string[] } } };
    })?.items?.properties?.tool?.enum ?? [];
  assert.ok(
    stepTools.includes('switch_control_target') &&
      stepTools.includes('file_system') &&
      stepTools.includes('run_command') &&
      stepTools.includes('observe_screen'),
  );
  const runPlanSpec = OMNIDESK_AGENT_TOOL_SPECS.find((t) => t.name === 'run_plan');
  const planSteps = runPlanSpec?.parameters.properties.steps as {
    items?: { properties?: { tool?: { enum?: string[] } } };
  };
  const planTools = planSteps?.items?.properties?.tool?.enum ?? [];
  assert.ok(
    planTools.includes('desktop_action') &&
      planTools.includes('wait') &&
      planTools.includes('observe_screen') &&
      planTools.includes('file_system') &&
      planTools.includes('switch_control_target') &&
      planTools.includes('android_phone_action'),
  );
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
  assert.match(sys, /Installed Apps First/i);
  assert.match(sys, /com\.omnidesk\.phone/);
  assert.doesNotMatch(sys, /over clicking titlebar\/taskbar icons/i);

  const phoneSys = buildBackendSystemInstruction({
    environment: 'packaged-exe',
    noVision: false,
    autoObserveScreen: true,
    hasLiveScreenContext: false,
    activeControlTarget: 'phone',
    androidConnected: true,
  });
  assert.match(phoneSys, /android_phone_screen/i);
  assert.match(phoneSys, /android_phone_action/i);
  assert.doesNotMatch(phoneSys, /take over the desktop mouse/i);

  const pairedPhoneSys = buildBackendSystemInstruction({
    environment: 'packaged-exe',
    noVision: false,
    autoObserveScreen: true,
    hasLiveScreenContext: false,
    activeControlTarget: 'phone',
    androidConnected: false,
    phonePaired: true,
    phoneControlReady: false,
    phoneControlMessage:
      'The phone is paired. On the phone, tap Turn on Accessibility and enable OmniDesk.',
  });
  assert.match(pairedPhoneSys, /already paired/i);
  assert.match(pairedPhoneSys, /Accessibility/i);
  assert.doesNotMatch(pairedPhoneSys, /isn't connected/i);
  assert.doesNotMatch(pairedPhoneSys, /pair Android Wireless Debugging/i);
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

test('pickPreferredGoogleModel & rankGoogleModels prioritize free-tier limit/speed on Free and flagship quality on Billed', () => {
  const sample: DiscoveredModel[] = [
    { id: 'computer-use-preview', label: 'Computer Use', provider: 'google', tags: ['Computer Use', 'Vision'] },
    { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash', provider: 'google', tags: ['Vision'] },
    { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', provider: 'google', tags: ['Vision'] },
    { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash', provider: 'google', tags: ['Vision'] },
    { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', provider: 'google', tags: ['Vision'] },
    { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', provider: 'google', tags: ['Vision'] },
  ];
  assert.equal(pickPreferredGoogleModel(sample, 'free'), 'gemini-3.5-flash-lite');
  assert.equal(pickPreferredGoogleModel(sample, 'billed'), 'gemini-4-hydrogen');

  const freeRanked = rankGoogleModels(sample, 'free');
  assert.equal(freeRanked[0].id, 'gemini-3.5-flash-lite');
  assert.equal(freeRanked[freeRanked.length - 1].id, 'gemini-2.0-flash');
  assert.ok(
    freeRanked.findIndex((m) => m.id === 'gemini-3.5-flash') <
      freeRanked.findIndex((m) => m.id === 'gemini-4-carbon'),
    'Strictly limited flagship models should be placed after faster free-tier models',
  );

  const billedRanked = rankGoogleModels(sample, 'billed');
  assert.equal(billedRanked[0].id, 'gemini-4-hydrogen');
  assert.equal(billedRanked[billedRanked.length - 1].id, 'gemini-2.0-flash');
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

test('native Computer Use (Gemini 4 / 3.x) models and desktop tool declaration', () => {
  assert.equal(supportsNativeComputerUse('gemini-4-hydrogen'), true);
  assert.equal(supportsNativeComputerUse('gemini-3.5-flash-lite'), true);
  assert.equal(supportsNativeComputerUse('gemini-4-live'), false);
  assert.equal(supportsNativeComputerUse('gemini-2.5-flash'), false);
  const tool = buildGoogleInteractionComputerUseTool();
  assert.equal(tool.type, 'computer_use');
  assert.equal(tool.environment, 'desktop');
});

test('mapComputerUseCallToOmniDeskAction handles the current Computer Use action set', () => {
  const res = { width: 1000, height: 1000 };
  const dbl = mapComputerUseCallToOmniDeskAction('double_click', { x: 500, y: 500, intent: 'open' }, res);
  assert.equal(dbl?.toolName, 'desktop_action');
  assert.equal(dbl?.args.action, 'double_click');
  const typed = mapComputerUseCallToOmniDeskAction('type', { text: 'hi', press_enter: true }, res);
  assert.equal(typed?.args.text, 'hi');
  assert.equal(typed?.followUpActions?.length, 1);
  const hk = mapComputerUseCallToOmniDeskAction('hotkey', { keys: ['control', 'c'] }, res);
  assert.equal(hk?.args.action, 'hotkey');
  const sc = mapComputerUseCallToOmniDeskAction('scroll', { x: 500, y: 500, direction: 'up', magnitude_in_pixels: 200 }, res);
  assert.equal(sc?.args.delta, 200);
  const dd = mapComputerUseCallToOmniDeskAction('drag_and_drop', { start_x: 0, start_y: 0, end_x: 1000, end_y: 1000 }, res);
  assert.equal(dd?.args.action, 'drag');
  const wt = mapComputerUseCallToOmniDeskAction('wait', { seconds: 2 }, res);
  assert.equal(wt?.args.wait_ms, 2000);
});
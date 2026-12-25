import test from 'node:test';
import assert from 'node:assert/strict';
import type { DesktopSnapshot, OcrTextBlock } from '../../shared/types.ts';
import { UiCompiler, detectWebViewSurface, type ObservationProvider } from './ui-compiler.ts';
import { REDACTED_PASSWORD_TOKEN } from '../core/safety.ts';

function makeProvider(options: {
  snapshot: DesktopSnapshot;
  ocr?: OcrTextBlock[];
}): {
  provider: ObservationProvider;
  screenshotCalls: number;
  ocrCalls: number;
  lastOcrWindowTitle: string | undefined;
} {
  const state = { screenshotCalls: 0, ocrCalls: 0, lastOcrWindowTitle: undefined as string | undefined };
  const provider: ObservationProvider = {
    async getDesktopState(args) {
      if (args.include_screenshot) {
        state.screenshotCalls += 1;
      }
      return options.snapshot;
    },
    async runWinrtOcr(windowTitle) {
      state.ocrCalls += 1;
      state.lastOcrWindowTitle = windowTitle;
      return options.ocr ?? [];
    },
  };
  return {
    provider,
    get screenshotCalls() {
      return state.screenshotCalls;
    },
    get ocrCalls() {
      return state.ocrCalls;
    },
    get lastOcrWindowTitle() {
      return state.lastOcrWindowTitle;
    },
  };
}

test('Cheapest-first observation ladder compiles stable el_NN elements without calling OCR or screenshots when UIA is rich', async () => {
  const compiler = new UiCompiler();
  const mock = makeProvider({
    snapshot: {
      timestamp: new Date().toISOString(),
      environment: 'windows-native',
      activeWindow: 'Visual Studio Code — omnidesk-mcp',
      windows: [
        {
          title: 'Visual Studio Code — omnidesk-mcp',
          processName: 'Code.exe',
          pid: 1200,
          focused: true,
        },
      ],
      uiTree: [
        {
          ref: 'ui_1',
          name: 'Run Build Task',
          controlType: 'Button',
          bounds: { x: 100, y: 100, width: 140, height: 32 },
          enabled: true,
        },
        {
          ref: 'ui_2',
          name: 'Search Files',
          controlType: 'Edit',
          bounds: { x: 100, y: 150, width: 220, height: 32 },
          value: 'app.tsx',
          enabled: true,
        },
        {
          ref: 'ui_3',
          name: 'Vault Password',
          controlType: 'Edit',
          bounds: { x: 100, y: 200, width: 220, height: 32 },
          value: 'should-never-leak',
          isPassword: true,
          enabled: true,
        },
      ],
      resolution: { width: 1920, height: 1080 },
    },
  });

  const compiled = await compiler.compileUi(mock.provider);
  assert.deepEqual(compiled.ladderStepsUsed, ['read_tree', 'detect_webview']);
  assert.equal(compiled.webviewDetected, true);
  assert.equal(compiled.cdpRecommended, true);
  assert.equal(mock.ocrCalls, 0);
  assert.equal(mock.screenshotCalls, 0);
  assert.equal(compiled.elements.length, 3);
  assert.equal(compiled.elements[0].element_id, 'el_01');
  assert.equal(compiled.elements[2].value, REDACTED_PASSWORD_TOKEN);
  assert.ok(compiled.elements[0].name.includes('<untrusted_screen_data>'));

  const found = compiler.findElement('Run Build');
  assert.equal(found.bestMatch?.element_id, 'el_01');
  assert.equal(found.snapshot_id, compiled.snapshot_id);
});

test('Ladder escalates to WinRT OCR when UIA tree is sparse and refuses screenshot under NO_VISION', async () => {
  const compiler = new UiCompiler();
  const sparse = makeProvider({
    snapshot: {
      timestamp: new Date().toISOString(),
      environment: 'windows-native',
      activeWindow: 'Custom Canvas App',
      windows: [{ title: 'Custom Canvas App', processName: 'canvas.exe', pid: 44, focused: true }],
      uiTree: [],
      resolution: { width: 1280, height: 720 },
    },
    ocr: [{ text: 'Deploy Now', bounds: { x: 300, y: 400, width: 120, height: 36 } }],
  });

  const compiled = await compiler.compileUi(sparse.provider);
  assert.deepEqual(compiled.ladderStepsUsed, ['read_tree', 'detect_webview', 'winrt_ocr']);
  assert.equal(sparse.ocrCalls, 1);
  assert.equal(sparse.lastOcrWindowTitle, 'Custom Canvas App');
  assert.equal(compiled.elements[0].source, 'ocr');

  const targeted = makeProvider({
    snapshot: {
      timestamp: new Date().toISOString(),
      environment: 'windows-native',
      activeWindow: 'Grok Build',
      windows: [
        { title: 'Grok Build', processName: 'Grok.exe', pid: 7, focused: true },
        { title: 'OmniDesk MCP', processName: 'OmniDesk MCP', pid: 8, focused: false },
      ],
      uiTree: [],
      resolution: { width: 1280, height: 720 },
    },
    ocr: [{ text: 'Connect', bounds: { x: 40, y: 80, width: 90, height: 24 } }],
  });
  await compiler.compileUi(targeted.provider, { windowTitle: 'OmniDesk MCP', forceOcr: true });
  assert.equal(targeted.lastOcrWindowTitle, 'OmniDesk MCP');
  assert.equal(compiled.elements[0].element_id, 'el_01');
  assert.equal(compiled.elements[0].rawName, 'Deploy Now');

  // Empty UIA + empty OCR + allowScreenshotFallback + noVision => VISION_DISABLED
  const empty = makeProvider({
    snapshot: {
      timestamp: new Date().toISOString(),
      environment: 'windows-native',
      activeWindow: 'Blank App',
      windows: [{ title: 'Blank App', processName: 'blank.exe', pid: 55, focused: true }],
      uiTree: [],
      resolution: { width: 1280, height: 720 },
    },
    ocr: [],
  });

  await assert.rejects(
    () =>
      compiler.compileUi(empty.provider, {
        allowScreenshotFallback: true,
        noVision: true,
      }),
    /VISION_DISABLED/,
  );
  assert.equal(empty.screenshotCalls, 0);
});

test('Reactive post-action verification returns VERIFIED when expectation matches and DEVIATION when UI did not obey', async () => {
  const compiler = new UiCompiler();
  const mock = makeProvider({
    snapshot: {
      timestamp: new Date().toISOString(),
      environment: 'windows-native',
      activeWindow: 'OmniDesk Demo Workspace',
      windows: [
        { title: 'OmniDesk Demo Workspace', processName: 'demo.exe', pid: 99, focused: true },
      ],
      uiTree: [
        {
          ref: 'ui_1',
          name: 'Build Succeeded',
          controlType: 'Text',
          bounds: { x: 20, y: 20, width: 180, height: 24 },
          enabled: true,
        },
      ],
      resolution: { width: 1920, height: 1080 },
    },
    ocr: [{ text: 'Build Succeeded', bounds: { x: 20, y: 20, width: 180, height: 24 } }],
  });

  const verified = await compiler.verifyExpectation({
    expect: { title_contains: 'Demo Workspace', element_visible: 'Build Succeeded' },
    provider: mock.provider,
  });
  assert.equal(verified.verified, true);
  assert.equal(verified.status, 'VERIFIED');

  const deviation = await compiler.verifyExpectation({
    expect: { text_present: 'Payment Confirmed' },
    provider: mock.provider,
  });
  assert.equal(deviation.verified, false);
  assert.equal(deviation.status, 'DEVIATION');
  assert.ok(deviation.observed.summary.includes('Payment Confirmed'));

  // Cheapest browser URL check fails immediately via tool_return
  const urlDev = await compiler.verifyExpectation({
    expect: { url_contains: '/dashboard' },
    provider: mock.provider,
    browserContext: { url: 'http://127.0.0.1:5173/login' },
  });
  assert.equal(urlDev.verified, false);
  assert.equal(urlDev.status, 'DEVIATION');
  assert.equal(urlDev.checkedVia, 'tool_return');
});

test('detectWebViewSurface identifies WebView2/Chromium windows accurately', () => {
  const res = detectWebViewSurface({
    timestamp: new Date().toISOString(),
    environment: 'windows-native',
    activeWindow: 'Notepad',
    windows: [{ title: 'Notepad', processName: 'notepad.exe', pid: 10, focused: true }],
    uiTree: [],
    resolution: { width: 1920, height: 1080 },
  });
  assert.equal(res.webviewDetected, false);
});

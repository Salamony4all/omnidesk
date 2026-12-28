import assert from 'node:assert/strict';
import test from 'node:test';
import type { CustomAutomation } from '../../shared/types.ts';
import { executeCustomAutomation, type CustomAutomationRunnerDeps } from './custom-automation-runner.ts';

function createStubDeps(overrides: Partial<CustomAutomationRunnerDeps> = {}): {
  deps: CustomAutomationRunnerDeps;
  calls: string[];
} {
  const calls: string[] = [];
  const controller = new AbortController();
  const deps: CustomAutomationRunnerDeps = {
    acquireLock: (req) => {
      calls.push(`lock:${req.device}`);
      return { taskId: 'task_1', signal: controller.signal, release: () => calls.push('unlock') };
    },
    recordLiveAction: (step) => calls.push(`live:${step.status}`),
    recordAudit: (entry) => calls.push(`audit:${entry.status}`),
    setControlTarget: (target) => calls.push(`target:${target}`),
    tapPhoneHomeShortcut: async (label) => {
      calls.push(`shortcut:${label}`);
      return { ok: true, summary: `Opened shortcut "${label}"` };
    },
    executeAndroidPhoneAction: async (input) => {
      calls.push(`phone:${input.action}:${input.url ?? input.key ?? ''}:${input.browser ?? ''}`);
      return { ok: true, action: input.action, summary: `Opened ${input.url ?? input.key ?? ''}` };
    },
    openPcUrl: async (url, browser) => {
      calls.push(`pc_url:${url}:${browser ?? ''}`);
      return { ok: true, summary: `Opened ${url}` };
    },
    executeTool: async (toolName, args) => {
      calls.push(`tool:${toolName}:${String(args.action ?? '')}:${String(args.key ?? args.keys ?? '')}`);
      return { ok: true, summary: `${toolName} ok` };
    },
    sleepMs: async (ms) => {
      calls.push(`wait:${ms}`);
    },
    ...overrides,
  };
  return { deps, calls };
}

test('falls back to fallbackUrl with browser when home-screen shortcut is missing', async () => {
  const { deps, calls } = createStubDeps({
    tapPhoneHomeShortcut: async () => ({
      ok: false,
      summary: 'Shortcut not found',
      error: 'Missing',
    }),
  });
  const auto: CustomAutomation = {
    id: 'a1',
    name: 'Play YT Music',
    enabled: true,
    triggers: ['play music'],
    steps: [
      {
        id: 's1',
        kind: 'phone_tap_shortcut',
        value: 'YT Music',
        fallbackUrl: 'https://music.youtube.com',
        browser: 'com.brave.browser_beta',
      },
    ],
  };

  const res = await executeCustomAutomation(auto, { source: 'text_chat' }, deps);
  assert.equal(res.ok, true);
  assert.ok(calls.includes('phone:open_url:https://music.youtube.com:com.brave.browser_beta'));
  assert.ok(calls.includes('unlock'));
});

test('maps phone_media and pc_media steps to platform keys and runs wait steps', async () => {
  const { deps, calls } = createStubDeps();
  const auto: CustomAutomation = {
    id: 'a2',
    name: 'Media Combo',
    enabled: true,
    triggers: ['media combo'],
    steps: [
      { id: 's1', kind: 'phone_media', value: 'next' },
      { id: 's2', kind: 'wait', waitMs: 250 },
      { id: 's3', kind: 'pc_media', value: 'play_pause' },
    ],
  };

  const res = await executeCustomAutomation(auto, { source: 'live_voice' }, deps);
  assert.equal(res.ok, true);
  assert.ok(calls.includes('tool:android_phone_action:key:MEDIA_NEXT'));
  assert.ok(calls.includes('wait:250'));
  assert.ok(calls.includes('tool:desktop_action:hotkey:MediaPlayPause'));
});

test('stops on failed step and reports error', async () => {
  const { deps, calls } = createStubDeps({
    executeTool: async () => ({ ok: false, error: 'Bridge disconnected', summary: 'failed' }),
  });
  const auto: CustomAutomation = {
    id: 'a3',
    name: 'Fail Fast',
    enabled: true,
    triggers: ['fail fast'],
    steps: [
      { id: 's1', kind: 'phone_key', value: 'HOME' },
      { id: 's2', kind: 'phone_key', value: 'BACK' },
    ],
  };

  const res = await executeCustomAutomation(auto, { source: 'text_chat' }, deps);
  assert.equal(res.ok, false);
  assert.equal(res.error, 'Bridge disconnected');
  assert.equal(res.stepResults.length, 1);
  assert.ok(calls.includes('audit:error'));
});

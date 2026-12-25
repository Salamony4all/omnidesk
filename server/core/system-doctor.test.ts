import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSystemDoctorReport, type SystemDoctorInputs } from './system-doctor';
import type { ArbiterState, LocalAsrState, ProvidersPublicState, WorkerSettings } from '../../shared/types';

function createBaseInputs(): SystemDoctorInputs {
  const settings: WorkerSettings = {
    provider: 'gemini',
    geminiModel: 'gemini-3-flash-preview',
    fastVerifierModel: 'gemini-3-flash-lite',
    openaiBaseUrl: 'https://api.openai.com/v1',
    openaiModel: 'gpt-4o-mini',
    ollamaBaseUrl: 'http://127.0.0.1:11434',
    ollamaModel: 'qwen2.5:7b',
    hostMode: 'direct',
    safetyPolicy: 'confirm_risky',
    calmPreClickGuard: true,
    excludeOverlayFromCapture: true,
    noVision: false,
    smartVisionDelta: true,
    autoObserveScreen: true,
    localScreenBufferEnabled: false,
    localScreenBufferMaxFrames: 4,
    coSupportCursor: true,
    autoCompactSessions: true,
    hardStopped: false,
    maxSteps: 50,
    allowedLocalhostPorts: [3000, 3840],
    voice: {
      defaultMode: 'ptt',
      liveModel: 'gemini-4-live',
      idleTimeoutSec: 60,
      voiceName: 'Zephyr',
    },
    updates: { channel: 'stable', launchAtStartup: false },
    keyStatus: {
      geminiConfigured: true,
      openaiConfigured: false,
      mcpTokenConfigured: false,
      visionForcedDisabledByEnv: false,
    },
  };

  const arbiter: ArbiterState = {
    activeController: 'idle',
    activeHostName: null,
    lastConnectedHost: null,
    hostMode: 'direct',
    hostPausedByUser: false,
    hardStopped: false,
    humanIdleYielding: false,
    overlayState: 'idle',
    safetyPolicy: 'confirm_risky',
    activeTaskId: null,
    activeTaskGoal: null,
    pendingConfirmation: null,
    pauseForUser: null,
    voiceSuspendedByMcp: false,
    liveVoiceActive: false,
    updatedAt: new Date().toISOString(),
  };

  const providers: ProvidersPublicState = {
    activeProvider: 'google',
    activeModel: 'gemini-3-flash-preview',
    activeTier: 'free',
    updatedAt: new Date().toISOString(),
    providers: {
      google: {
        id: 'google',
        name: 'Google Gemini',
        badge: 'G',
        subtitle: 'Gemini',
        accentColor: '#4285F4',
        baseUrl: 'https://generativelanguage.googleapis.com',
        selectedModel: 'gemini-3-flash-preview',
        slots: {},
        models: [],
        verified: true,
        lastLatencyMs: 120,
      },
      anthropic: {
        id: 'anthropic',
        name: 'Anthropic',
        badge: 'A',
        subtitle: 'Claude',
        accentColor: '#D97757',
        baseUrl: 'https://api.anthropic.com',
        selectedModel: 'claude-3-7-sonnet',
        slots: {},
        models: [],
        verified: false,
        lastLatencyMs: null,
      },
      ollama: {
        id: 'ollama',
        name: 'Ollama',
        badge: 'O',
        subtitle: 'Local',
        accentColor: '#18181B',
        baseUrl: 'http://127.0.0.1:11434',
        selectedModel: 'qwen2.5:7b',
        slots: {},
        models: [],
        verified: false,
        lastLatencyMs: null,
      },
      openrouter: {
        id: 'openrouter',
        name: 'OpenRouter',
        badge: 'OR',
        subtitle: 'Router',
        accentColor: '#6366F1',
        baseUrl: 'https://openrouter.ai/api/v1',
        selectedModel: 'openai/gpt-4o-mini',
        slots: {},
        models: [],
        verified: false,
        lastLatencyMs: null,
      },
      nvidia: {
        id: 'nvidia',
        name: 'NVIDIA',
        badge: 'NV',
        subtitle: 'NIM',
        accentColor: '#76B900',
        baseUrl: 'https://integrate.api.nvidia.com/v1',
        selectedModel: 'meta/llama-3.1-70b-instruct',
        slots: {},
        models: [],
        verified: false,
        lastLatencyMs: null,
      },
      openai: {
        id: 'openai',
        name: 'OpenAI',
        badge: 'OA',
        subtitle: 'GPT',
        accentColor: '#10A37F',
        baseUrl: 'https://api.openai.com/v1',
        selectedModel: 'gpt-4o-mini',
        slots: {},
        models: [],
        verified: false,
        lastLatencyMs: null,
      },
    },
  };

  const localAsr: LocalAsrState = {
    modelsDir: '/tmp/asr',
    selectedModelId: 'whisper-tiny-en',
    activeDownloadId: null,
    nativeEngineAvailable: false,
    nativeEngineBinary: null,
    models: [],
    updatedAt: new Date().toISOString(),
  };

  return {
    version: '2.0.10',
    environment: 'packaged-exe' as const,
    platform: 'win32',
    httpPort: 3840,
    settings,
    arbiter,
    providers,
    remoteState: null,
    localAsr,
    hasNativeCapture: true,
    protectedBoundsActive: false,
  };
}

test('buildSystemDoctorReport returns all passing checks when healthy', () => {
  const report = buildSystemDoctorReport(createBaseInputs());
  assert.equal(report.ok, true);
  assert.equal(report.checks.length, 6);
  assert.equal(report.checks.every((c) => c.status === 'ok'), true);
  assert.match(report.checks.find((c) => c.id === 'ai_provider')!.detail, /gemini-3-flash-lite/);
});

test('buildSystemDoctorReport redacts any secret leaked into bridge error strings', () => {
  const inputs = createBaseInputs();
  inputs.remoteState = {
    enabled: true,
    bridgePort: 3845,
    bridgeListening: false,
    bridgeError: 'Tunnel failed with Bearer supersecret_token_value_1234567890',
    selectedHost: '127.0.0.1',
    interfaces: [],
    pairingCode: null,
    pairingExpiresAt: null,
    pairingUrl: null,
    qrSvg: null,
    devices: [],
    updatedAt: new Date().toISOString(),
  };
  const report = buildSystemDoctorReport(inputs);
  assert.equal(report.ok, false);
  const remoteCheck = report.checks.find((c) => c.id === 'phone_remote')!;
  assert.equal(remoteCheck.status, 'fail');
  assert.doesNotMatch(remoteCheck.detail, /supersecret_token_value_1234567890/);
  assert.match(remoteCheck.detail, /\[REDACTED_TOKEN\]/);
});

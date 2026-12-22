import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isPlaceholderEnvSecret, maskApiKey, ProviderStore } from '../core/provider-store.ts';
import {
  isPrivateOrReservedIp,
  parseAnthropicModels,
  parseGoogleModels,
  parseNvidiaModels,
  parseOllamaModels,
  parseOpenAiModels,
  parseOpenRouterModels,
  validateExternalOpenAiUrl,
  validateOllamaUrl,
  verifyAndDiscoverProvider,
} from './providers.ts';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'omnidesk-providers-test-'));
}

describe('ProviderStore & API Key Security', () => {
  it('masks API keys cleanly without revealing internal characters', () => {
    assert.equal(maskApiKey('AIzaSyD1234567890ABCDEFPSPA'), 'AIza...PSPA');
    assert.equal(maskApiKey('sk-short'), 'sk...rt');
    assert.equal(maskApiKey(''), null);
    assert.equal(maskApiKey(undefined), null);
  });

  it('encrypts secrets at rest and never leaks raw keys in getPublicState()', () => {
    const dir = makeTempDir();
    try {
      const store = new ProviderStore(dir);
      const rawFreeKey = 'AIzaSyTESTFREEKEY0000001234PSPA';
      const rawBilledKey = 'AIzaSyTESTBILLEDKEY99999988-lpg';

      store.setSlotKey('google', 'free', rawFreeKey);
      store.setSlotKey('google', 'billed', rawBilledKey);

      // Verify persisted file on disk does not contain plaintext keys
      const rawFile = fs.readFileSync(path.join(dir, 'providers.json'), 'utf8');
      assert.ok(!rawFile.includes(rawFreeKey), 'free key must be encrypted on disk');
      assert.ok(!rawFile.includes(rawBilledKey), 'billed key must be encrypted on disk');

      // Verify public snapshot never contains raw keys and exposes masked previews
      const pub = store.getPublicState();
      const pubJson = JSON.stringify(pub);
      assert.ok(!pubJson.includes(rawFreeKey), 'free key must never appear in public state');
      assert.ok(!pubJson.includes(rawBilledKey), 'billed key must never appear in public state');
      assert.equal(pub.providers.google.slots.free?.maskedPreview, 'AIza...PSPA');
      assert.equal(pub.providers.google.slots.billed?.maskedPreview, 'AIza...-lpg');

      // Reload fresh ProviderStore from same directory to verify AES-GCM decrypt roundtrip
      const reloaded = new ProviderStore(dir);
      assert.equal(reloaded.resolveSecret('google', 'free').key, rawFreeKey);
      assert.equal(reloaded.resolveSecret('google', 'billed').key, rawBilledKey);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('migrates AES-256-GCM secrets to OS DPAPI safeStorage and deletes legacy vault key file', () => {
    const dir = makeTempDir();
    try {
      const store = new ProviderStore(dir);
      const rawKey = 'AIzaSyDPAPITESTKEY0000001234ABCD';
      store.setSlotKey('google', 'free', rawKey);

      const vaultKeyPath = path.join(dir, '.provider-vault.key');
      assert.equal(fs.existsSync(vaultKeyPath), true);

      const mockDpapi = {
        isAvailable: () => true,
        encryptString: (plain: string) => Buffer.from(`dpapi::${plain}`, 'utf8').toString('base64'),
        decryptString: (b64: string) => {
          const decoded = Buffer.from(b64, 'base64').toString('utf8');
          assert.ok(decoded.startsWith('dpapi::'));
          return decoded.slice('dpapi::'.length);
        },
      };

      store.setNativeSecretProtector(mockDpapi);

      const persisted = JSON.parse(fs.readFileSync(path.join(dir, 'providers.json'), 'utf8'));
      assert.equal(persisted.providers.google.slots.free.secret.scheme, 'dpapi');
      assert.equal(fs.existsSync(vaultKeyPath), false, 'legacy .provider-vault.key should be removed once migrated');
      assert.equal(store.resolveSecret('google', 'free').key, rawKey);

      // Reload with DPAPI protector and verify decryption
      const reloaded = new ProviderStore(dir);
      reloaded.setNativeSecretProtector(mockDpapi);
      assert.equal(reloaded.resolveSecret('google', 'free').key, rawKey);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('ignores placeholder .env secrets so Settings never shows fake fallback keys', () => {
    assert.equal(isPlaceholderEnvSecret('__AI_STUDIO_REPLICA__'), true);
    assert.equal(isPlaceholderEnvSecret('MY_GEMINI_API_KEY'), true);
    assert.equal(isPlaceholderEnvSecret('YOUR_OPENAI_KEY'), true);
    assert.equal(isPlaceholderEnvSecret('<INSERT_KEY>'), true);
    assert.equal(isPlaceholderEnvSecret('AIzaSyDRealKeyValue1234567890'), false);
  });

  it('resolves Google AI execution keys in Free -> Billed order for auto-fallback', () => {
    const dir = makeTempDir();
    try {
      const store = new ProviderStore(dir);
      store.setSlotKey('google', 'free', 'AIzaSyFREEKEY1111111111');
      store.setSlotKey('google', 'billed', 'AIzaSyBILLKEY2222222222');

      // Default is auto: Free first, then Billed
      let keys = store.resolveExecutionKeys('google');
      assert.deepEqual(
        keys.map((k) => k.slot),
        ['free', 'billed'],
      );

      // Free only
      store.updateConfig({ provider: 'google', googleTierPreference: 'free' });
      keys = store.resolveExecutionKeys('google');
      assert.deepEqual(
        keys.map((k) => k.slot),
        ['free'],
      );

      // Billed only
      store.updateConfig({ provider: 'google', googleTierPreference: 'billed' });
      keys = store.resolveExecutionKeys('google');
      assert.deepEqual(
        keys.map((k) => k.slot),
        ['billed'],
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('purges stale cached antigravity-* models on load, re-selects a valid model, and clamps slot modelCount', () => {
    const dir = makeTempDir();
    try {
      const legacyFile = {
        version: 1,
        activeProvider: 'google',
        providers: {
          google: {
            baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
            selectedModel: 'antigravity-preview-05-2026',
            googleTierPreference: 'free',
            slots: {
              free: {
                verification: {
                  status: 'verified',
                  checkedAt: new Date().toISOString(),
                  message: 'Connected — 3 models available',
                  modelCount: 3,
                },
              },
            },
            models: [
              { id: 'antigravity-preview-05-2026', label: 'Antigravity', provider: 'google', tags: [] },
              { id: 'deep-research-pro-preview', label: 'Deep Research', provider: 'google', tags: [] },
              { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', provider: 'google', tags: ['Vision'] },
            ],
          },
        },
        updatedAt: new Date().toISOString(),
      };
      fs.writeFileSync(path.join(dir, 'providers.json'), JSON.stringify(legacyFile), 'utf8');

      const loaded = new ProviderStore(dir).getPublicState();
      const ids = loaded.providers.google.models.map((m) => m.id);
      assert.deepEqual(ids, ['gemini-3.5-flash-lite']);
      assert.equal(loaded.providers.google.selectedModel, 'gemini-3.5-flash-lite');
      assert.equal(loaded.providers.google.slots.free?.verification.modelCount, 1);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Provider Model Parsers & Capability Tagging', () => {
  it('parses Google AI models, strips models/ prefix, and tags Vision/Live/Gemma', () => {
    const parsed = parseGoogleModels({
      models: [
        {
          name: 'models/gemini-4-live',
          displayName: 'Gemini 4 Live',
          supportedGenerationMethods: ['bidiGenerateContent'],
        },
        {
          name: 'models/gemma-4-27b-it',
          displayName: 'Gemma 4 27B',
          supportedGenerationMethods: ['generateContent'],
        },
        {
          name: 'models/embedding-001',
          supportedGenerationMethods: ['embedContent'],
        },
      ],
    });
    assert.equal(parsed.length, 2);
    const live = parsed.find((m) => m.id === 'gemini-4-live');
    assert.ok(live?.tags.includes('Live'));
    assert.ok(live?.tags.includes('Vision'));

    const gemma = parsed.find((m) => m.id === 'gemma-4-27b-it');
    assert.ok(gemma?.tags.includes('Gemma'));
    assert.ok(gemma?.tags.includes('Vision'));
  });

  it('tags dedicated and native Google Computer Use models plus Gemini Live 1', () => {
    const parsed = parseGoogleModels({
      models: [
        {
          name: 'models/computer-use-preview',
          displayName: 'Computer Use Preview',
          supportedGenerationMethods: ['generateContent'],
        },
        {
          name: 'models/gemini-3.5-flash-lite',
          displayName: 'Gemini 3.5 Flash-Lite',
          supportedGenerationMethods: ['generateContent'],
        },
        {
          name: 'models/gemini-4-hydrogen',
          displayName: 'Gemini 4 Hydrogen',
          supportedGenerationMethods: ['generateContent'],
        },
        {
          name: 'models/gemini-live-1',
          displayName: 'Gemini Live 1',
          supportedGenerationMethods: ['bidiGenerateContent'],
        },
      ],
    });

    const cu = parsed.find((m) => m.id === 'computer-use-preview');
    assert.ok(cu?.tags.includes('Computer Use'));
    assert.ok(cu?.tags.includes('Vision'));

    const lite = parsed.find((m) => m.id === 'gemini-3.5-flash-lite');
    assert.ok(lite?.tags.includes('Computer Use'));

    const hydro = parsed.find((m) => m.id === 'gemini-4-hydrogen');
    assert.ok(hydro?.tags.includes('Computer Use'));

    const live1 = parsed.find((m) => m.id === 'gemini-live-1');
    assert.ok(live1?.tags.includes('Live'));
    assert.ok(live1?.tags.includes('Vision'));
  });

  it('parses Anthropic, OpenRouter (:free), NVIDIA, OpenAI, and Ollama (local vision) models', () => {
    const anthropic = parseAnthropicModels({
      data: [{ id: 'claude-sonnet-4-6', display_name: 'Claude Sonnet 4.6' }],
    });
    assert.equal(anthropic[0].id, 'claude-sonnet-4-6');
    assert.ok(anthropic[0].tags.includes('Vision'));
    assert.ok(anthropic[0].tags.includes('Reasoning'));

    const openrouter = parseOpenRouterModels({
      data: [{ id: 'qwen/qwen3-vl-72b:free', name: 'Qwen3 VL Free' }],
    });
    assert.ok(openrouter[0].tags.includes('Free'));
    assert.ok(openrouter[0].tags.includes('Vision'));

    const nvidia = parseNvidiaModels({
      data: [{ id: 'nvidia/llama-3.3-nemotron-super-49b-v1' }],
    });
    assert.ok(nvidia[0].tags.includes('Reasoning'));

    const openai = parseOpenAiModels({
      data: [{ id: 'gpt-4.1-mini' }, { id: 'o4-mini' }],
    });
    assert.equal(openai.length, 2);
    assert.ok(openai.find((m) => m.id === 'o4-mini')?.tags.includes('Reasoning'));

    const ollama = parseOllamaModels({
      models: [{ name: 'qwen3-vl:8b' }, { name: 'gemma4:12b' }, { name: 'llama3.2:3b' }],
    });
    assert.equal(ollama.length, 3);
    assert.ok(ollama[0].tags.includes('Local'));
    assert.ok(ollama[0].tags.includes('Vision'));
    assert.ok(ollama[1].tags.includes('Gemma'));
    assert.ok(ollama[1].tags.includes('Vision'));
    assert.ok(!ollama[2].tags.includes('Vision'));
  });

  it('returns an honest invalid-key error when verifying cloud providers without an API key', async () => {
    for (const id of ['google', 'anthropic', 'openrouter', 'nvidia', 'openai'] as const) {
      const res = await verifyAndDiscoverProvider({ provider: id, apiKey: null });
      assert.equal(res.ok, false);
      assert.equal(res.status, 'invalid');
      assert.equal(res.models.length, 0);
    }
  });
});

describe('SSRF & Endpoint URL Validation', () => {
  it('blocks localhost, private LAN, metadata IP, and plain HTTP for OpenAI/Custom URLs', () => {
    assert.equal(
      validateExternalOpenAiUrl('https://api.openai.com/v1/'),
      'https://api.openai.com/v1',
    );
    assert.throws(() => validateExternalOpenAiUrl('http://api.openai.com/v1'));
    assert.throws(() => validateExternalOpenAiUrl('https://127.0.0.1:8080/v1'));
    assert.throws(() => validateExternalOpenAiUrl('https://localhost:8080/v1'));
    assert.throws(() => validateExternalOpenAiUrl('https://169.254.169.254/latest/meta-data'));
    assert.throws(() => validateExternalOpenAiUrl('https://10.0.0.5/v1'));
    assert.throws(() => validateExternalOpenAiUrl('https://192.168.1.20/v1'));
    assert.throws(() => validateExternalOpenAiUrl('https://sub.localhost/v1'));
    assert.throws(() => validateExternalOpenAiUrl('https://[::ffff:127.0.0.1]/v1'));
    assert.throws(() => validateExternalOpenAiUrl('https://2130706433/v1'));
    assert.throws(() => validateExternalOpenAiUrl('https://0x7f000001/v1'));
    assert.throws(() => validateExternalOpenAiUrl('https://100.64.0.1/v1'));
  });

  it('detects private/reserved IPv4, IPv6, IPv4-mapped IPv6, and integer IPs', () => {
    assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
    assert.equal(isPrivateOrReservedIp('::ffff:127.0.0.1'), true);
    assert.equal(isPrivateOrReservedIp('::ffff:7f00:1'), true);
    assert.equal(isPrivateOrReservedIp('::ffff:a9fe:a9fe'), true);
    assert.equal(isPrivateOrReservedIp('100.64.10.2'), true);
    assert.equal(isPrivateOrReservedIp('2130706433'), true);
    assert.equal(isPrivateOrReservedIp('0x7f000001'), true);
    assert.equal(isPrivateOrReservedIp('8.8.8.8'), false);
    assert.equal(isPrivateOrReservedIp('2606:4700:4700::1111'), false);
  });

  it('restricts Ollama URLs strictly to loopback hosts', () => {
    assert.equal(validateOllamaUrl('http://127.0.0.1:11434/'), 'http://127.0.0.1:11434');
    assert.equal(validateOllamaUrl('http://localhost:11434'), 'http://localhost:11434');
    assert.throws(() => validateOllamaUrl('http://169.254.169.254:11434'));
    assert.throws(() => validateOllamaUrl('https://example.com:11434'));
  });
});

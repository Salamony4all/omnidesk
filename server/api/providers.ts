import { Router, type Request, type Response } from 'express';
import type {
  DiscoveredModel,
  KeySlotId,
  ModelCapabilityTag,
  ProviderId,
  ProviderVerificationStatus,
  ProviderVerificationTelemetry,
} from '../../shared/types.ts';
import {
  ALL_PROVIDER_IDS,
  PROVIDER_CATALOG,
  type ProviderStore,
} from '../core/provider-store.ts';
import { isDedicatedComputerUseModel, rankGoogleModels } from '../agent/computer-use.ts';

export interface LiveVerificationResponse {
  ok: boolean;
  status: ProviderVerificationStatus;
  latencyMs: number;
  modelCount: number;
  models: DiscoveredModel[];
  error?: string;
}

const PRIVATE_IP_PATTERNS = [
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^0\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^::1$/,
  /^fc/i,
  /^fd/i,
  /^fe80:/i,
];

/**
 * Validates custom OpenAI-compatible base URLs to prevent SSRF into internal
 * cloud metadata services, loopback services, or private RFC1918 networks.
 */
export function validateExternalOpenAiUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid OpenAI/Custom Base URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Custom OpenAI-compatible Base URL must use https://.');
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    PRIVATE_IP_PATTERNS.some((re) => re.test(host))
  ) {
    throw new Error(
      'Custom OpenAI-compatible Base URL cannot target localhost, private LAN IPs, or link-local metadata addresses.',
    );
  }
  return parsed.toString().replace(/\/+$/, '');
}

/**
 * Validates Ollama local daemon URL strictly to loopback (127.0.0.1 / localhost).
 */
export function validateOllamaUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid Ollama endpoint URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Ollama URL must use http:// or https://.');
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1') {
    throw new Error('Ollama endpoint must point strictly to localhost or 127.0.0.1.');
  }
  return parsed.toString().replace(/\/+$/, '');
}

export function parseGoogleModels(payload: unknown): DiscoveredModel[] {
  const modelsArr = Array.isArray((payload as { models?: unknown[] })?.models)
    ? ((payload as { models: Array<Record<string, unknown>> }).models)
    : [];

  const result: DiscoveredModel[] = [];
  for (const m of modelsArr) {
    const rawName = typeof m.name === 'string' ? m.name : '';
    const id = rawName.replace(/^models\//, '').trim();
    if (!id) continue;

    // Skip managed Interactions API agents (require `agent:` field rather than `model:`)
    if (/^(antigravity|deep-research)-/i.test(id)) continue;

    const methods = Array.isArray(m.supportedGenerationMethods)
      ? m.supportedGenerationMethods.map(String)
      : [];
    const supportsGen =
      methods.length === 0 ||
      methods.includes('generateContent') ||
      methods.includes('bidiGenerateContent');
    if (!supportsGen) continue;

    const tags: ModelCapabilityTag[] = [];
    const lower = id.toLowerCase();
    if (isDedicatedComputerUseModel(lower)) {
      tags.push('Computer Use');
    }
    if (methods.includes('bidiGenerateContent') || lower.includes('live')) {
      tags.push('Live');
    }
    if (lower.includes('gemma')) {
      tags.push('Gemma');
    }
    if (
      lower.includes('gemini') ||
      lower.includes('vision') ||
      lower.includes('gemma-3') ||
      lower.includes('gemma4') ||
      lower.includes('gemma-4') ||
      isDedicatedComputerUseModel(lower)
    ) {
      tags.push('Vision');
    }

    const label =
      typeof m.displayName === 'string' && m.displayName.trim() ? m.displayName.trim() : id;
    const contextWindow =
      typeof m.inputTokenLimit === 'number' ? m.inputTokenLimit : undefined;

    result.push({ id, label, provider: 'google', tags, contextWindow });
  }
  return rankGoogleModels(result);
}

export function parseAnthropicModels(payload: unknown): DiscoveredModel[] {
  const items = Array.isArray((payload as { data?: unknown[] })?.data)
    ? ((payload as { data: Array<Record<string, unknown>> }).data)
    : [];

  return items
    .map((m): DiscoveredModel | null => {
      const id = typeof m.id === 'string' ? m.id.trim() : '';
      if (!id) return null;
      const tags: ModelCapabilityTag[] = ['Vision'];
      if (/opus|sonnet|3-7|4-/i.test(id)) tags.push('Reasoning');
      return {
        id,
        label:
          typeof m.display_name === 'string' && m.display_name.trim()
            ? m.display_name.trim()
            : id,
        provider: 'anthropic',
        tags,
      };
    })
    .filter((m): m is DiscoveredModel => Boolean(m));
}

export function parseOpenRouterModels(payload: unknown): DiscoveredModel[] {
  const items = Array.isArray((payload as { data?: unknown[] })?.data)
    ? ((payload as { data: Array<Record<string, unknown>> }).data)
    : [];

  return items
    .slice(0, 120)
    .map((m): DiscoveredModel | null => {
      const id = typeof m.id === 'string' ? m.id.trim() : '';
      if (!id) return null;
      const tags: ModelCapabilityTag[] = [];
      if (id.endsWith(':free') || id.includes(':free')) {
        tags.push('Free');
      }
      const modality = String(
        (m.architecture as { modality?: string } | undefined)?.modality ?? '',
      ).toLowerCase();
      if (modality.includes('image') || /vision|vl|gemini|claude|gpt-4o|gpt-4\.1/i.test(id)) {
        tags.push('Vision');
      }
      if (/gemma/i.test(id)) tags.push('Gemma');
      return {
        id,
        label: typeof m.name === 'string' && m.name.trim() ? m.name.trim() : id,
        provider: 'openrouter',
        tags,
        contextWindow: typeof m.context_length === 'number' ? m.context_length : undefined,
      };
    })
    .filter((m): m is DiscoveredModel => Boolean(m));
}

export function parseNvidiaModels(payload: unknown): DiscoveredModel[] {
  const items = Array.isArray((payload as { data?: unknown[] })?.data)
    ? ((payload as { data: Array<Record<string, unknown>> }).data)
    : [];

  return items
    .slice(0, 100)
    .map((m): DiscoveredModel | null => {
      const id = typeof m.id === 'string' ? m.id.trim() : '';
      if (!id) return null;
      const tags: ModelCapabilityTag[] = [];
      if (/vision|vl|vlm|neva|kosmos|llama-3\.2.*vision|gemma/i.test(id)) tags.push('Vision');
      if (/gemma/i.test(id)) tags.push('Gemma');
      if (/r1|nemotron|thinking|reason/i.test(id)) tags.push('Reasoning');
      return { id, label: id, provider: 'nvidia', tags };
    })
    .filter((m): m is DiscoveredModel => Boolean(m));
}

export function parseOpenAiModels(payload: unknown): DiscoveredModel[] {
  const items = Array.isArray((payload as { data?: unknown[] })?.data)
    ? ((payload as { data: Array<Record<string, unknown>> }).data)
    : [];

  return items
    .slice(0, 100)
    .map((m): DiscoveredModel | null => {
      const id = typeof m.id === 'string' ? m.id.trim() : '';
      if (!id) return null;
      const tags: ModelCapabilityTag[] = [];
      if (/gpt-4o|gpt-4\.1|gpt-5|o3|o4|vision|vl/i.test(id)) tags.push('Vision');
      if (/o1|o3|o4|reason|r1/i.test(id)) tags.push('Reasoning');
      return { id, label: id, provider: 'openai', tags };
    })
    .filter((m): m is DiscoveredModel => Boolean(m))
    .sort((a, b) => a.id.localeCompare(b.id));
}

export function parseOllamaModels(payload: unknown): DiscoveredModel[] {
  const items = Array.isArray((payload as { models?: unknown[] })?.models)
    ? ((payload as { models: Array<Record<string, unknown>> }).models)
    : [];

  return items
    .map((m): DiscoveredModel | null => {
      const id =
        typeof m.name === 'string'
          ? m.name.trim()
          : typeof m.model === 'string'
            ? m.model.trim()
            : '';
      if (!id) return null;
      const lower = id.toLowerCase();
      const tags: ModelCapabilityTag[] = ['Local'];
      if (/(vl|gemma4|gemma-4|llava|minicpm|vision|moondream)/i.test(lower)) {
        tags.push('Vision');
      }
      if (/gemma/i.test(lower)) {
        tags.push('Gemma');
      }
      return { id, label: id, provider: 'ollama', tags };
    })
    .filter((m): m is DiscoveredModel => Boolean(m));
}

function classifyHttpStatus(status: number): ProviderVerificationStatus {
  if (status === 429) return 'rate_limited';
  if (status === 401 || status === 403) return 'invalid';
  return 'offline';
}

export async function verifyAndDiscoverProvider(params: {
  provider: ProviderId;
  apiKey?: string | null;
  baseUrl?: string;
}): Promise<LiveVerificationResponse> {
  const startedAt = Date.now();

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);

  try {
    let url: string;
    const headers: Record<string, string> = { Accept: 'application/json' };
    let parser: (payload: unknown) => DiscoveredModel[];

    switch (params.provider) {
      case 'google': {
        if (!params.apiKey) {
          return {
            ok: false,
            status: 'invalid',
            latencyMs: Date.now() - startedAt,
            modelCount: 0,
            models: [],
            error: 'No Google AI API key configured in this tier slot.',
          };
        }
        url = 'https://generativelanguage.googleapis.com/v1beta/models';
        headers['x-goog-api-key'] = params.apiKey;
        parser = parseGoogleModels;
        break;
      }
      case 'anthropic': {
        if (!params.apiKey) {
          return {
            ok: false,
            status: 'invalid',
            latencyMs: Date.now() - startedAt,
            modelCount: 0,
            models: [],
            error: 'No Anthropic API key configured.',
          };
        }
        url = 'https://api.anthropic.com/v1/models';
        headers['x-api-key'] = params.apiKey;
        headers['anthropic-version'] = '2026-10-21';
        parser = parseAnthropicModels;
        break;
      }
      case 'openrouter': {
        if (!params.apiKey) {
          return {
            ok: false,
            status: 'invalid',
            latencyMs: Date.now() - startedAt,
            modelCount: 0,
            models: [],
            error: 'No OpenRouter API key configured.',
          };
        }
        url = 'https://openrouter.ai/api/v1/models';
        headers['Authorization'] = `Bearer ${params.apiKey}`;
        parser = parseOpenRouterModels;
        break;
      }
      case 'nvidia': {
        if (!params.apiKey) {
          return {
            ok: false,
            status: 'invalid',
            latencyMs: Date.now() - startedAt,
            modelCount: 0,
            models: [],
            error: 'No NVIDIA NIM API key configured.',
          };
        }
        url = 'https://integrate.api.nvidia.com/v1/models';
        headers['Authorization'] = `Bearer ${params.apiKey}`;
        parser = parseNvidiaModels;
        break;
      }
      case 'openai': {
        if (!params.apiKey) {
          return {
            ok: false,
            status: 'invalid',
            latencyMs: Date.now() - startedAt,
            modelCount: 0,
            models: [],
            error: 'No OpenAI / Custom API key configured.',
          };
        }
        const safeBase = validateExternalOpenAiUrl(
          params.baseUrl || PROVIDER_CATALOG.openai.defaultBaseUrl,
        );
        url = `${safeBase}/models`;
        headers['Authorization'] = `Bearer ${params.apiKey}`;
        parser = parseOpenAiModels;
        break;
      }
      case 'ollama': {
        const safeOllama = validateOllamaUrl(
          params.baseUrl || PROVIDER_CATALOG.ollama.defaultBaseUrl,
        );
        url = `${safeOllama}/api/tags`;
        parser = parseOllamaModels;
        break;
      }
    }

    const res = await fetch(url, { headers, signal: controller.signal });
    const latencyMs = Date.now() - startedAt;

    if (!res.ok) {
      const errSnippet = (await res.text().catch(() => '')).slice(0, 180);
      return {
        ok: false,
        status: classifyHttpStatus(res.status),
        latencyMs,
        modelCount: 0,
        models: [],
        error: `HTTP ${res.status}${errSnippet ? `: ${errSnippet}` : ''}`,
      };
    }

    const payload = await res.json();
    const models = parser(payload);

    return {
      ok: true,
      status: 'verified',
      latencyMs,
      modelCount: models.length,
      models,
    };
  } catch (err) {
    return {
      ok: false,
      status: 'offline',
      latencyMs: Date.now() - startedAt,
      modelCount: 0,
      models: [],
      error: err instanceof Error ? err.message : 'Network error reaching provider.',
    };
  } finally {
    clearTimeout(timeout);
  }
}

export function createProvidersRouter(params: {
  providerStore: ProviderStore;
  onStateChanged: () => void;
}): Router {
  const router = Router();
  const { providerStore, onStateChanged } = params;

  router.get('/', (_req: Request, res: Response) => {
    res.json({ ok: true, providers: providerStore.getPublicState() });
  });

  router.patch('/', (req: Request, res: Response) => {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const provider = body.provider as ProviderId | undefined;
      const activeProvider = body.activeProvider as ProviderId | undefined;
      let baseUrl = typeof body.baseUrl === 'string' ? body.baseUrl.trim() : undefined;

      const target = provider ?? activeProvider;
      if (baseUrl && target === 'openai') {
        baseUrl = validateExternalOpenAiUrl(baseUrl);
      } else if (baseUrl && target === 'ollama') {
        baseUrl = validateOllamaUrl(baseUrl);
      }

      const next = providerStore.updateConfig({
        activeProvider:
          activeProvider && ALL_PROVIDER_IDS.includes(activeProvider) ? activeProvider : undefined,
        provider: provider && ALL_PROVIDER_IDS.includes(provider) ? provider : undefined,
        baseUrl,
        selectedModel:
          typeof body.selectedModel === 'string' ? body.selectedModel : undefined,
        googleTierPreference: body.googleTierPreference,
      });
      onStateChanged();
      res.json({ ok: true, providers: next });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to update provider settings.',
      });
    }
  });

  router.post('/key', (req: Request, res: Response) => {
    try {
      const provider = req.body?.provider as ProviderId;
      const slot = req.body?.slot as KeySlotId;
      const apiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey : null;

      if (!provider || !ALL_PROVIDER_IDS.includes(provider)) {
        res.status(400).json({ ok: false, error: 'Valid provider is required.' });
        return;
      }

      const next = providerStore.setSlotKey(provider, slot, apiKey);
      onStateChanged();
      res.json({ ok: true, providers: next });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to update key slot.',
      });
    }
  });

  router.post('/reset', (_req: Request, res: Response) => {
    const next = providerStore.resetAll();
    onStateChanged();
    res.json({ ok: true, providers: next });
  });

  router.post('/test', async (req: Request, res: Response) => {
    try {
      const provider = req.body?.provider as ProviderId;
      if (!provider || !ALL_PROVIDER_IDS.includes(provider)) {
        res.status(400).json({ ok: false, error: 'Valid provider is required.' });
        return;
      }

      const slot = (req.body?.slot as KeySlotId | undefined) ??
        (provider === 'google' ? 'free' : 'primary');
      const inlineKey =
        typeof req.body?.apiKey === 'string' && req.body.apiKey.trim()
          ? req.body.apiKey.trim()
          : null;
      const customBaseUrl =
        typeof req.body?.baseUrl === 'string' && req.body.baseUrl.trim()
          ? req.body.baseUrl.trim()
          : providerStore.getPublicState().providers[provider].baseUrl;

      // Optionally save key if user submitted a fresh key along with Test
      if (inlineKey && provider !== 'ollama' && req.body?.saveKey !== false) {
        providerStore.setSlotKey(provider, slot, inlineKey);
      }

      const keyToUse =
        provider === 'ollama'
          ? null
          : inlineKey ?? providerStore.resolveSecret(provider, slot).key;

      const result = await verifyAndDiscoverProvider({
        provider,
        apiKey: keyToUse,
        baseUrl: customBaseUrl,
      });

      const telemetry: ProviderVerificationTelemetry = {
        ok: result.ok,
        status: result.status,
        latencyMs: result.latencyMs,
        modelCount: result.modelCount,
        checkedAt: new Date().toISOString(),
        error: result.error,
      };

      const nextState = providerStore.recordVerification({
        provider,
        slot,
        telemetry,
        models: result.ok ? result.models : undefined,
      });
      onStateChanged();

      res.json({
        ...result,
        providers: nextState,
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        status: 'offline',
        latencyMs: 0,
        modelCount: 0,
        models: [],
        error: err instanceof Error ? err.message : 'Verification failed.',
      });
    }
  });

  router.get('/models', async (req: Request, res: Response) => {
    try {
      const publicState = providerStore.getPublicState();
      const rawProv = typeof req.query.provider === 'string' ? req.query.provider : publicState.activeProvider;
      const provider = ALL_PROVIDER_IDS.includes(rawProv as ProviderId)
        ? (rawProv as ProviderId)
        : publicState.activeProvider;
      const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const slot =
        (req.query.slot as KeySlotId | undefined) ??
        (provider === 'google'
          ? publicState.providers.google.googleTierPreference === 'billed'
            ? 'billed'
            : 'free'
          : 'primary');

      if (!refresh) {
        const entry = publicState.providers[provider];
        res.json({
          ok: true,
          provider,
          models: entry.models,
          modelCount: entry.models.length,
          selectedModel: entry.selectedModel,
          providers: publicState,
        });
        return;
      }

      const keyToUse =
        provider === 'ollama' ? null : providerStore.resolveSecret(provider, slot).key;
      const result = await verifyAndDiscoverProvider({
        provider,
        apiKey: keyToUse,
        baseUrl: publicState.providers[provider].baseUrl,
      });

      const nextState = providerStore.recordVerification({
        provider,
        slot,
        telemetry: {
          ok: result.ok,
          status: result.status,
          latencyMs: result.latencyMs,
          modelCount: result.modelCount,
          checkedAt: new Date().toISOString(),
          error: result.error,
        },
        models: result.ok ? result.models : undefined,
      });
      onStateChanged();

      res.json({
        ...result,
        provider,
        providers: nextState,
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        models: [],
        modelCount: 0,
        error: err instanceof Error ? err.message : 'Failed to fetch models.',
      });
    }
  });

  return router;
}

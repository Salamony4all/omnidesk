import dns from 'node:dns/promises';
import net from 'node:net';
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
import {
  isDedicatedComputerUseModel,
  rankGoogleModels,
  supportsNativeComputerUse,
} from '../agent/computer-use.ts';
import { classifyGoogleModel } from '../agent/google-model-priority.ts';
import {
  isGoogleLiveModelId,
  mergeGoogleSpecializedModels,
} from '../../shared/google-models.ts';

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
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^::1$/,
  /^::$/,
  /^fc/i,
  /^fd/i,
  /^fe80:/i,
];

/**
 * Returns true if an IPv4 or IPv6 literal (including IPv4-mapped IPv6 like ::ffff:127.0.0.1
 * or hex/decimal shorthand IPs) targets loopback, RFC1918 private LAN, CGNAT, or link-local metadata.
 */
export function isPrivateOrReservedIp(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;

  // IPv4-mapped IPv6 (both dotted ::ffff:127.0.0.1 and hex ::ffff:7f00:1)
  if (host.startsWith('::ffff:')) {
    const tail = host.slice('::ffff:'.length);
    if (net.isIPv4(tail)) {
      return isPrivateOrReservedIp(tail);
    }
    const hexMatch = tail.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
    if (hexMatch) {
      const hi = parseInt(hexMatch[1], 16);
      const lo = parseInt(hexMatch[2], 16);
      const v4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      return isPrivateOrReservedIp(v4);
    }
    return true;
  }

  // Block raw integer / hex / octal IPv4 encodings (e.g. 2130706433, 0x7f000001, 0177.0.0.1)
  if (/^(0x[0-9a-f]+|\d+)$/i.test(host)) {
    return true;
  }

  return PRIVATE_IP_PATTERNS.some((re) => re.test(host));
}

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
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    isPrivateOrReservedIp(host)
  ) {
    throw new Error(
      'Custom OpenAI-compatible Base URL cannot target localhost, private LAN IPs, or link-local metadata addresses.',
    );
  }
  return parsed.toString().replace(/\/+$/, '');
}

/**
 * Resolves DNS for a validated external HTTPS endpoint and rejects any host
 * whose A/AAAA records point to loopback, private LAN, or cloud metadata IPs.
 */
export async function assertExternalUrlDnsSafe(rawUrl: string): Promise<string> {
  const safeUrl = validateExternalOpenAiUrl(rawUrl);
  const host = new URL(safeUrl).hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('Blocked private or reserved IP address.');
    }
    return safeUrl;
  }
  try {
    const records = await dns.lookup(host, { all: true, verbatim: true });
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        throw new Error(
          `Custom OpenAI-compatible Base URL resolved to a restricted internal IP (${rec.address}).`,
        );
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('restricted internal IP')) {
      throw err;
    }
    // Let fetch report DNS resolution failures cleanly if offline
  }
  return safeUrl;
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

export function parseGoogleModels(
  payload: unknown,
  tier: 'free' | 'billed' | 'auto' = 'free',
): DiscoveredModel[] {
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
    const addTag = (tag: ModelCapabilityTag) => {
      if (!tags.includes(tag)) tags.push(tag);
    };
    const lower = id.toLowerCase();
    const profile = classifyGoogleModel(id);

    for (const tierTag of profile.tierTags) {
      addTag(tierTag);
    }
    if (isDedicatedComputerUseModel(lower) || supportsNativeComputerUse(lower)) {
      addTag('Computer Use');
    }
    if (methods.includes('bidiGenerateContent') || isGoogleLiveModelId(lower)) {
      addTag('Live');
    }
    if (lower.includes('gemma')) {
      addTag('Gemma');
    }
    if (
      lower.includes('gemini') ||
      lower.includes('vision') ||
      lower.includes('gemma-3') ||
      lower.includes('gemma4') ||
      lower.includes('gemma-4') ||
      isDedicatedComputerUseModel(lower)
    ) {
      addTag('Vision');
    }

    const label =
      typeof m.displayName === 'string' && m.displayName.trim() ? m.displayName.trim() : id;
    const contextWindow =
      typeof m.inputTokenLimit === 'number' ? m.inputTokenLimit : undefined;

    result.push({ id, label, provider: 'google', tags, contextWindow });
  }
  return rankGoogleModels(result, tier);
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
  slot?: KeySlotId;
}): Promise<LiveVerificationResponse> {
  const startedAt = Date.now();

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);

  try {
    let url: string;
    const headers: Record<string, string> = { Accept: 'application/json' };
    let parser: (payload: unknown) => DiscoveredModel[];
    const googleTier: 'free' | 'billed' = params.slot === 'billed' ? 'billed' : 'free';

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
        url = 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000';
        headers['x-goog-api-key'] = params.apiKey;
        parser = (payload) =>
          rankGoogleModels(
            mergeGoogleSpecializedModels(parseGoogleModels(payload, googleTier)),
            googleTier,
          );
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
        headers['anthropic-version'] = '2023-06-01';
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
        const safeBase = await assertExternalUrlDnsSafe(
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
    // Google's /v1beta/models endpoint is paginated; follow nextPageToken so preview
    // Live API and Computer Use models on subsequent pages are never truncated.
    if (
      params.provider === 'google' &&
      payload &&
      typeof payload === 'object' &&
      Array.isArray((payload as { models?: unknown[] }).models)
    ) {
      const combinedModels = [...(payload as { models: unknown[] }).models];
      let nextPageToken =
        typeof (payload as { nextPageToken?: unknown }).nextPageToken === 'string'
          ? (payload as { nextPageToken: string }).nextPageToken
          : '';
      let pagesFetched = 1;
      while (nextPageToken && pagesFetched < 5) {
        const nextUrl = `https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000&pageToken=${encodeURIComponent(nextPageToken)}`;
        const pageRes = await fetch(nextUrl, { headers, signal: controller.signal }).catch(
          () => null,
        );
        if (!pageRes || !pageRes.ok) break;
        const pagePayload = (await pageRes.json().catch(() => null)) as {
          models?: unknown[];
          nextPageToken?: unknown;
        } | null;
        if (Array.isArray(pagePayload?.models)) {
          combinedModels.push(...pagePayload.models);
        }
        nextPageToken =
          typeof pagePayload?.nextPageToken === 'string' ? pagePayload.nextPageToken : '';
        pagesFetched += 1;
      }
      (payload as { models: unknown[] }).models = combinedModels;
    }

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
        slot,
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
        slot,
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

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import type {
  DiscoveredModel,
  GoogleTierPreference,
  KeySlotId,
  ProviderId,
  ProviderKeySlotPublic,
  ProviderPublicConfig,
  ProvidersPublicState,
  ProviderVerificationTelemetry,
} from '../../shared/types.ts';
import { ensureDataDir, safeResolveInside } from './env-sanitizer.ts';
import { pickPreferredGoogleModel, rankGoogleModels } from '../agent/computer-use.ts';
import { classifyGoogleModel } from '../agent/google-model-priority.ts';

export interface NativeSecretProtector {
  isAvailable: () => boolean;
  encryptString: (plain: string) => string;
  decryptString: (cipherBase64: string) => string;
}

interface EncryptedSecret {
  scheme?: 'aes-256-gcm' | 'dpapi';
  iv?: string;
  tag?: string;
  data: string;
}

interface StoredSlot {
  secret?: EncryptedSecret;
  verification: ProviderVerificationTelemetry;
}

interface StoredProviderEntry {
  baseUrl: string;
  selectedModel: string;
  googleTierPreference?: GoogleTierPreference;
  slots: Partial<Record<KeySlotId, StoredSlot>>;
  models: DiscoveredModel[];
}

interface PersistedProvidersFile {
  version: 1;
  activeProvider: ProviderId;
  providers: Record<ProviderId, StoredProviderEntry>;
  updatedAt: string;
}

export interface ProviderMetadata {
  id: ProviderId;
  name: string;
  badge: string;
  subtitle: string;
  accentColor: string;
  defaultBaseUrl: string;
  slotIds: KeySlotId[];
}

export const PROVIDER_CATALOG: Record<ProviderId, ProviderMetadata> = {
  google: {
    id: 'google',
    name: 'Google AI',
    badge: 'AI',
    subtitle: 'Gemini — AI Studio / Vertex',
    accentColor: 'blue',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    slotIds: ['free', 'billed'],
  },
  anthropic: {
    id: 'anthropic',
    name: 'Anthropic Claude',
    badge: 'CL',
    subtitle: 'Claude API',
    accentColor: 'amber',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    slotIds: ['primary', 'fallback'],
  },
  ollama: {
    id: 'ollama',
    name: 'Local LLM',
    badge: 'LL',
    subtitle: 'Ollama / Offline Capability',
    accentColor: 'emerald',
    defaultBaseUrl: process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434',
    slotIds: [],
  },
  openrouter: {
    id: 'openrouter',
    name: 'OpenRouter',
    badge: 'OR',
    subtitle: 'Model Gateway',
    accentColor: 'purple',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    slotIds: ['primary', 'fallback'],
  },
  nvidia: {
    id: 'nvidia',
    name: 'NVIDIA',
    badge: 'NV',
    subtitle: 'NVIDIA NIM',
    accentColor: 'lime',
    defaultBaseUrl: 'https://integrate.api.nvidia.com/v1',
    slotIds: ['primary', 'fallback'],
  },
  openai: {
    id: 'openai',
    name: 'OpenAI / Custom',
    badge: 'OA',
    subtitle: 'Custom OpenAI-Compatible',
    accentColor: 'cyan',
    defaultBaseUrl: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
    slotIds: ['primary', 'fallback'],
  },
};

export const ALL_PROVIDER_IDS: ProviderId[] = [
  'google',
  'anthropic',
  'ollama',
  'openrouter',
  'nvidia',
  'openai',
];

function emptyVerification(): ProviderVerificationTelemetry {
  return {
    ok: false,
    status: 'untested',
    latencyMs: 0,
    modelCount: 0,
    checkedAt: null,
  };
}

export function maskApiKey(raw: string | undefined | null): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  if (trimmed.length <= 8) {
    return `${trimmed.slice(0, 2)}...${trimmed.slice(-2)}`;
  }
  return `${trimmed.slice(0, 4)}...${trimmed.slice(-4)}`;
}

const PLACEHOLDER_SECRET_PATTERNS = [
  /^__.*__$/,
  /^<.*>$/,
  /^MY_[A-Z0-9_]+_KEY$/i,
  /^YOUR_[A-Z0-9_]+$/i,
  /^(REPLACE_ME|CHANGE_ME|PLACEHOLDER|TODO|DUMMY|TEST_KEY)$/i,
];

export function isPlaceholderEnvSecret(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  return PLACEHOLDER_SECRET_PATTERNS.some((re) => re.test(trimmed));
}

function getEnvKeyFor(provider: ProviderId, slot: KeySlotId): string | null {
  const clean = (v: string | undefined, placeholder?: string) => {
    const t = (v ?? '').trim();
    if (!t || (placeholder && t === placeholder) || isPlaceholderEnvSecret(t)) return null;
    return t;
  };
  if (provider === 'google') {
    if (slot === 'free') return clean(process.env.GEMINI_API_KEY, 'MY_GEMINI_API_KEY');
    if (slot === 'billed') return clean(process.env.GEMINI_BILLED_API_KEY);
  }
  if (provider === 'anthropic' && slot === 'primary') {
    return clean(process.env.ANTHROPIC_API_KEY);
  }
  if (provider === 'openrouter' && slot === 'primary') {
    return clean(process.env.OPENROUTER_API_KEY);
  }
  if (provider === 'nvidia' && slot === 'primary') {
    return clean(process.env.NVIDIA_API_KEY);
  }
  if (provider === 'openai' && slot === 'primary') {
    return clean(process.env.OPENAI_API_KEY);
  }
  return null;
}

function buildDefaultState(): PersistedProvidersFile {
  const providers = {} as Record<ProviderId, StoredProviderEntry>;
  for (const id of ALL_PROVIDER_IDS) {
    const meta = PROVIDER_CATALOG[id];
    const slots: Partial<Record<KeySlotId, StoredSlot>> = {};
    for (const slotId of meta.slotIds) {
      slots[slotId] = { verification: emptyVerification() };
    }
    providers[id] = {
      baseUrl: meta.defaultBaseUrl,
      selectedModel: '',
      ...(id === 'google' ? { googleTierPreference: 'auto' as GoogleTierPreference } : {}),
      slots,
      models: [],
    };
  }
  return {
    version: 1,
    activeProvider: 'google',
    providers,
    updatedAt: new Date().toISOString(),
  };
}

export class ProviderStore {
  private readonly dir: string;
  private readonly filePath: string;
  private readonly keyMaterial: Buffer;
  private nativeProtector: NativeSecretProtector | null = null;
  private state: PersistedProvidersFile;

  constructor(dataDir?: string) {
    this.dir = ensureDataDir(dataDir);
    this.filePath = safeResolveInside(this.dir, 'providers.json');
    this.keyMaterial = this.deriveLocalKey(this.dir);
    this.state = this.load();
  }

  /**
   * Registers an OS-backed secret protector (Electron safeStorage / Windows DPAPI).
   * Automatically upgrades any existing AES-256-GCM slots to DPAPI and removes the
   * legacy `.provider-vault.key` file once all stored secrets are DPAPI-protected.
   */
  setNativeSecretProtector(protector: NativeSecretProtector | null): void {
    this.nativeProtector = protector;
    if (!protector || !protector.isAvailable()) return;

    let migrated = false;
    let hasLegacyAes = false;
    for (const id of ALL_PROVIDER_IDS) {
      const entry = this.state.providers[id];
      if (!entry?.slots) continue;
      for (const slot of Object.values(entry.slots)) {
        if (!slot?.secret) continue;
        if (slot.secret.scheme === 'dpapi') continue;
        const plain = this.decryptSecret(slot.secret);
        if (plain) {
          slot.secret = this.encryptSecret(plain);
          migrated = true;
        } else {
          hasLegacyAes = true;
        }
      }
    }

    if (migrated) {
      this.state.updatedAt = new Date().toISOString();
      this.save();
    }

    if (!hasLegacyAes) {
      try {
        const seedPath = safeResolveInside(this.dir, '.provider-vault.key');
        if (fs.existsSync(seedPath)) {
          fs.unlinkSync(seedPath);
        }
      } catch {
        // Ignore non-fatal cleanup errors
      }
    }
  }

  private deriveLocalKey(dir: string): Buffer {
    const envSecret = process.env.OMNIDESK_MASTER_SECRET;
    if (envSecret && envSecret.length >= 16) {
      return crypto.createHash('sha256').update(envSecret).digest();
    }
    const seedPath = safeResolveInside(dir, '.provider-vault.key');
    try {
      if (fs.existsSync(seedPath)) {
        const hex = fs.readFileSync(seedPath, 'utf8').trim();
        if (/^[0-9a-f]{64}$/i.test(hex)) {
          return Buffer.from(hex, 'hex');
        }
      }
      const generated = crypto.randomBytes(32);
      fs.writeFileSync(seedPath, generated.toString('hex'), { encoding: 'utf8', mode: 0o600 });
      return generated;
    } catch {
      return crypto
        .createHash('sha256')
        .update(`${os.hostname()}|${os.userInfo().username}|omnidesk-mcp`)
        .digest();
    }
  }

  private encryptSecret(plain: string): EncryptedSecret {
    if (this.nativeProtector?.isAvailable()) {
      try {
        return {
          scheme: 'dpapi',
          data: this.nativeProtector.encryptString(plain),
        };
      } catch {
        // Fall back to local AES-256-GCM if OS keyring is temporarily unavailable
      }
    }
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.keyMaterial, iv);
    const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return {
      scheme: 'aes-256-gcm',
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      data: encrypted.toString('base64'),
    };
  }

  private decryptSecret(enc?: EncryptedSecret): string | null {
    if (!enc?.data) return null;
    if (enc.scheme === 'dpapi') {
      if (!this.nativeProtector?.isAvailable()) return null;
      try {
        return this.nativeProtector.decryptString(enc.data);
      } catch {
        return null;
      }
    }
    if (!enc.iv || !enc.tag) return null;
    try {
      const decipher = crypto.createDecipheriv(
        'aes-256-gcm',
        this.keyMaterial,
        Buffer.from(enc.iv, 'base64'),
      );
      decipher.setAuthTag(Buffer.from(enc.tag, 'base64'));
      const decrypted = Buffer.concat([
        decipher.update(Buffer.from(enc.data, 'base64')),
        decipher.final(),
      ]);
      return decrypted.toString('utf8');
    } catch {
      return null;
    }
  }

  /**
   * Resolves a raw API key strictly on the server (stored encrypted secret first,
   * then environment `.env` fallback). NEVER returned over HTTP/SSE/MCP.
   */
  resolveSecret(provider: ProviderId, slot: KeySlotId): {
    key: string | null;
    source: 'stored' | 'env' | 'none';
  } {
    const stored = this.decryptSecret(this.state.providers[provider]?.slots[slot]?.secret);
    if (stored) return { key: stored, source: 'stored' };

    const fromEnv = getEnvKeyFor(provider, slot);
    if (fromEnv) return { key: fromEnv, source: 'env' };

    return { key: null, source: 'none' };
  }

  /**
   * Resolves ordered candidate keys for worker execution (supports Google AI
   * Free/Billed/Auto-Fallback and secondary fallback keys on other providers).
   */
  resolveExecutionKeys(provider: ProviderId): Array<{ slot: KeySlotId; key: string }> {
    const entry = this.state.providers[provider];
    if (!entry || provider === 'ollama') return [];

    if (provider === 'google') {
      const pref = entry.googleTierPreference ?? 'auto';
      const free = this.resolveSecret('google', 'free').key;
      const billed = this.resolveSecret('google', 'billed').key;
      if (pref === 'billed') {
        return billed ? [{ slot: 'billed', key: billed }] : free ? [{ slot: 'free', key: free }] : [];
      }
      if (pref === 'free') {
        return free ? [{ slot: 'free', key: free }] : [];
      }
      // Auto-Fallback: Free first, then Billed on 429
      const out: Array<{ slot: KeySlotId; key: string }> = [];
      if (free) out.push({ slot: 'free', key: free });
      if (billed) out.push({ slot: 'billed', key: billed });
      return out;
    }

    const primary = this.resolveSecret(provider, 'primary').key;
    const fallback = this.resolveSecret(provider, 'fallback').key;
    const out: Array<{ slot: KeySlotId; key: string }> = [];
    if (primary) out.push({ slot: 'primary', key: primary });
    if (fallback) out.push({ slot: 'fallback', key: fallback });
    return out;
  }

  setSlotKey(provider: ProviderId, slot: KeySlotId, rawKey: string | null): ProvidersPublicState {
    const entry = this.state.providers[provider];
    if (!entry) throw new Error(`Unknown provider: ${provider}`);
    if (!PROVIDER_CATALOG[provider].slotIds.includes(slot)) {
      throw new Error(`Invalid key slot "${slot}" for provider "${provider}".`);
    }

    const trimmed = (rawKey ?? '').trim();
    if (!trimmed) {
      entry.slots[slot] = { verification: emptyVerification() };
    } else {
      entry.slots[slot] = {
        secret: this.encryptSecret(trimmed),
        verification: entry.slots[slot]?.verification ?? emptyVerification(),
      };
    }

    this.state.updatedAt = new Date().toISOString();
    this.save();
    return this.getPublicState();
  }

  recordVerification(params: {
    provider: ProviderId;
    slot?: KeySlotId;
    telemetry: ProviderVerificationTelemetry;
    models?: DiscoveredModel[];
  }): ProvidersPublicState {
    const entry = this.state.providers[params.provider];
    if (!entry) return this.getPublicState();

    if (params.slot && PROVIDER_CATALOG[params.provider].slotIds.includes(params.slot)) {
      const existing = entry.slots[params.slot] ?? { verification: emptyVerification() };
      entry.slots[params.slot] = {
        ...existing,
        verification: params.telemetry,
      };
    } else if (params.provider === 'ollama') {
      entry.slots.primary = { verification: params.telemetry };
    }

    if (Array.isArray(params.models) && params.models.length > 0) {
      if (params.provider === 'google') {
        const hasBilledKey = Boolean(this.resolveSecret('google', 'billed').key);
        const effectiveGoogleTier: GoogleTierPreference =
          entry.googleTierPreference === 'billed' && hasBilledKey
            ? 'billed'
            : entry.googleTierPreference === 'free' || !hasBilledKey
              ? 'free'
              : 'free';
        entry.models = rankGoogleModels(
          params.models.map((m) => {
            const tierTags = classifyGoogleModel(m.id).tierTags;
            const mergedTags = [...tierTags, ...(m.tags ?? []).filter((t) => !tierTags.includes(t))];
            return { ...m, tags: mergedTags };
          }),
          effectiveGoogleTier,
        );
        const stillValid = entry.models.some((m) => m.id === entry.selectedModel);
        if (!entry.selectedModel || !stillValid) {
          entry.selectedModel = pickPreferredGoogleModel(entry.models, effectiveGoogleTier);
        }
      } else {
        entry.models = params.models;
        const stillValid = params.models.some((m) => m.id === entry.selectedModel);
        if (!entry.selectedModel || !stillValid) {
          entry.selectedModel = params.models[0].id;
        }
      }
    }

    this.state.updatedAt = new Date().toISOString();
    this.save();
    return this.getPublicState();
  }

  updateConfig(patch: {
    activeProvider?: ProviderId;
    provider?: ProviderId;
    baseUrl?: string;
    selectedModel?: string;
    googleTierPreference?: GoogleTierPreference;
  }): ProvidersPublicState {
    if (patch.activeProvider && ALL_PROVIDER_IDS.includes(patch.activeProvider)) {
      this.state.activeProvider = patch.activeProvider;
    }

    const targetId = patch.provider ?? this.state.activeProvider;
    const entry = this.state.providers[targetId];
    if (entry) {
      if (typeof patch.baseUrl === 'string' && patch.baseUrl.trim()) {
        entry.baseUrl = patch.baseUrl.trim().replace(/\/+$/, '');
      }
      if (typeof patch.selectedModel === 'string') {
        entry.selectedModel = patch.selectedModel.trim();
      }
      if (
        targetId === 'google' &&
        patch.googleTierPreference &&
        ['free', 'billed', 'auto'].includes(patch.googleTierPreference)
      ) {
        entry.googleTierPreference = patch.googleTierPreference;
        if (entry.models.length > 0) {
          const rankTier: GoogleTierPreference =
            patch.googleTierPreference === 'billed' ? 'billed' : 'free';
          entry.models = rankGoogleModels(entry.models, rankTier);
        }
      }
    }

    this.state.updatedAt = new Date().toISOString();
    this.save();
    return this.getPublicState();
  }

  resetAll(): ProvidersPublicState {
    this.state = buildDefaultState();
    this.save();
    return this.getPublicState();
  }

  /**
   * Returns a strictly sanitized public snapshot with masked previews only
   * (zero raw keys ever emitted).
   */
  getPublicState(): ProvidersPublicState {
    const publicProviders = {} as Record<ProviderId, ProviderPublicConfig>;

    for (const id of ALL_PROVIDER_IDS) {
      const meta = PROVIDER_CATALOG[id];
      const entry = this.state.providers[id];
      const publicSlots: Partial<Record<KeySlotId, ProviderKeySlotPublic>> = {};

      let anyVerified = false;
      let latestLatency: number | null = null;

      if (id === 'ollama') {
        const ver = entry.slots.primary?.verification ?? emptyVerification();
        anyVerified = ver.ok && ver.status === 'verified';
        latestLatency = ver.checkedAt ? ver.latencyMs : null;
        publicSlots.primary = {
          configured: true,
          maskedPreview: null,
          source: 'none',
          verification: ver,
        };
      } else {
        for (const slotId of meta.slotIds) {
          const resolved = this.resolveSecret(id, slotId);
          const storedSlot = entry.slots[slotId];
          const verification = storedSlot?.verification ?? emptyVerification();
          if (verification.ok && verification.status === 'verified') {
            anyVerified = true;
            latestLatency = verification.latencyMs;
          }
          publicSlots[slotId] = {
            configured: Boolean(resolved.key),
            maskedPreview: maskApiKey(resolved.key),
            source: resolved.source,
            verification,
          };
        }
      }

      publicProviders[id] = {
        id,
        name: meta.name,
        badge: meta.badge,
        subtitle: meta.subtitle,
        accentColor: meta.accentColor,
        baseUrl: entry.baseUrl || meta.defaultBaseUrl,
        selectedModel: entry.selectedModel || entry.models[0]?.id || '',
        ...(id === 'google'
          ? { googleTierPreference: entry.googleTierPreference ?? 'auto' }
          : {}),
        slots: publicSlots,
        models: entry.models,
        verified: anyVerified,
        lastLatencyMs: latestLatency,
      };
    }

    const activeEntry = publicProviders[this.state.activeProvider];
    const activeTier: ProvidersPublicState['activeTier'] =
      this.state.activeProvider === 'google'
        ? activeEntry.googleTierPreference ?? 'auto'
        : this.state.activeProvider === 'ollama'
          ? 'local'
          : 'primary';

    return {
      activeProvider: this.state.activeProvider,
      activeModel: activeEntry.selectedModel,
      activeTier,
      providers: publicProviders,
      updatedAt: this.state.updatedAt,
    };
  }

  private load(): PersistedProvidersFile {
    const defaults = buildDefaultState();
    try {
      if (!fs.existsSync(this.filePath)) return defaults;
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      const merged = buildDefaultState();
      if (parsed.activeProvider && ALL_PROVIDER_IDS.includes(parsed.activeProvider)) {
        merged.activeProvider = parsed.activeProvider;
      }
      if (parsed.providers && typeof parsed.providers === 'object') {
        for (const id of ALL_PROVIDER_IDS) {
          const incoming = parsed.providers[id];
          if (!incoming) continue;
          const rawSlots = (incoming.slots ?? {}) as Record<
            string,
            StoredSlot & { verification?: ProviderVerificationTelemetry & { simulated?: boolean } }
          >;
          let hadSimulatedSlot = false;
          const cleanedSlots: Partial<Record<KeySlotId, StoredSlot>> = {
            ...merged.providers[id].slots,
          };
          for (const [slotKey, slotVal] of Object.entries(rawSlots)) {
            if (!slotVal) continue;
            if (slotVal.verification?.simulated) {
              hadSimulatedSlot = true;
              cleanedSlots[slotKey as KeySlotId] = {
                ...(slotVal.secret ? { secret: slotVal.secret } : {}),
                verification: emptyVerification(),
              };
            } else {
              cleanedSlots[slotKey as KeySlotId] = slotVal;
            }
          }
          const rawModels: DiscoveredModel[] = hadSimulatedSlot
            ? []
            : Array.isArray(incoming.models)
              ? incoming.models
              : [];
          const sanitizedModels =
            id === 'google'
              ? rawModels.filter((m) => !/^(antigravity|deep-research)-/i.test(String(m?.id ?? '')))
              : rawModels;
          if (id === 'google' && sanitizedModels.length < rawModels.length) {
            for (const slotVal of Object.values(cleanedSlots)) {
              if (
                slotVal?.verification &&
                slotVal.verification.modelCount > sanitizedModels.length
              ) {
                slotVal.verification = {
                  ...slotVal.verification,
                  modelCount: sanitizedModels.length,
                };
              }
            }
          }
          const googleTierPref: GoogleTierPreference | undefined =
            id === 'google' && ['free', 'billed', 'auto'].includes(incoming.googleTierPreference)
              ? incoming.googleTierPreference
              : id === 'google'
                ? 'auto'
                : undefined;

          const effectiveRankTier: GoogleTierPreference =
            googleTierPref === 'billed' && Boolean(cleanedSlots.billed?.secret) ? 'billed' : 'free';
          const prioritizedModels =
            id === 'google' && sanitizedModels.length > 0
              ? rankGoogleModels(
                  sanitizedModels.map((m) => {
                    const tierTags = classifyGoogleModel(m.id).tierTags;
                    const existing = Array.isArray(m.tags) ? m.tags : [];
                    return {
                      ...m,
                      tags: [...tierTags, ...existing.filter((t) => !tierTags.includes(t))],
                    };
                  }),
                  effectiveRankTier,
                )
              : sanitizedModels;

          let selectedModel = hadSimulatedSlot
            ? ''
            : typeof incoming.selectedModel === 'string'
              ? incoming.selectedModel
              : '';
          if (
            id === 'google' &&
            prioritizedModels.length > 0 &&
            (/^(antigravity|deep-research)-/i.test(selectedModel) ||
              (selectedModel && !prioritizedModels.some((m) => m.id === selectedModel)))
          ) {
            selectedModel = pickPreferredGoogleModel(prioritizedModels, effectiveRankTier);
          }

          merged.providers[id] = {
            ...merged.providers[id],
            baseUrl:
              typeof incoming.baseUrl === 'string' && incoming.baseUrl.trim()
                ? incoming.baseUrl.trim()
                : merged.providers[id].baseUrl,
            selectedModel,
            ...(googleTierPref ? { googleTierPreference: googleTierPref } : {}),
            slots: cleanedSlots,
            models: prioritizedModels,
          };
        }
      }
      merged.updatedAt =
        typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString();
      return merged;
    } catch {
      return defaults;
    }
  }

  private save(): void {
    try {
      fs.writeFileSync(this.filePath, JSON.stringify(this.state, null, 2), {
        encoding: 'utf8',
        mode: 0o600,
      });
    } catch {
      // Ignore write failures in read-only environments
    }
  }
}

import type { DiscoveredModel, GoogleTierPreference, ModelCapabilityTag } from '../../shared/types.ts';
import {
  isDedicatedGoogleComputerUseId,
  isGoogleLiveModelId,
} from '../../shared/google-models.ts';

export type GoogleModelTierBucket =
  | 'high_limit_fast'
  | 'balanced_flash'
  | 'strict_limited_pro'
  | 'billed_only_cu'
  | 'live_realtime'
  | 'gemma_open'
  | 'deprecated_or_non_agent';

export type GoogleThinkingLevel = 'minimal' | 'low' | null;

export interface GoogleModelProfile {
  bucket: GoogleModelTierBucket;
  /** Higher score = attempted EARLIER on Free keys (high free limit + fast speed + reliable quality first, strictly limited flagship models at the end). */
  freePriority: number;
  /** Higher score = attempted EARLIER on Billed keys (highest capability + speed first). */
  billedPriority: number;
  /** True if safe for general autonomous desktop/chat agent fallback with tool calling. */
  agentEligible: boolean;
  /** True if usable on a Free API key (excludes 0-free-quota dedicated computer-use models). */
  freeKeyEligible: boolean;
  /** Recommended fast interactive thinking level (null = omit thinking_level). */
  thinkingLevel: GoogleThinkingLevel;
  /** Concise capability tags to surface in model dropdowns. */
  tierTags: ModelCapabilityTag[];
  /** Human-readable free-tier headroom summary. */
  freeLimitSummary: string;
}

/**
 * Default curated Google fallback models used if a user has a key configured via `.env`
 * before running live model discovery. Ordered from highest free-tier headroom & speed
 * down to top strictly-limited flagship models at the end.
 */
export const DEFAULT_GOOGLE_FREE_FALLBACK_MODELS: readonly string[] = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite-preview',
  'gemini-2.5-flash-lite',
  'gemini-helium',
  'gemini-3.5-flash',
  'gemini-3-flash-preview',
  'gemini-2.5-flash',
  'gemini-3.8-flash',
  'gemini-4-hydrogen',
  'gemini-2.5-pro',
  'gemini-3-pro-preview',
  'gemini-3.1-pro-preview',
  'gemini-4-neon',
  'gemini-4-argon',
  'gemini-4-carbon',
];

const NON_AGENT_MODEL_RE =
  /(^|[-_/])(live|tts|transcribe|image|imagen|veo|lyria|genie|omni|embedding|embed|aqa|robotics|decision|learnlm|audio|native-audio)([-_/]|$)/i;

const DEPRECATED_GOOGLE_RE = /^gemini-(1\.0|1\.5|2\.0)(-|$)|^gemini-pro$/i;

export function isDedicatedGoogleComputerUseModel(modelId: string | undefined | null): boolean {
  return isDedicatedGoogleComputerUseId(modelId);
}

export function isGoogleLiveApiModel(modelId: string | undefined | null): boolean {
  return isGoogleLiveModelId(modelId);
}

/**
 * Classifies any Google AI model ID (known flagship/workhorse or newly released preview)
 * by Free-tier rate-limit headroom, latency/speed, and capability so Free keys burn
 * generous fast quota first and fall back gracefully all the way to top strictly-limited
 * models at the end of the fallback chain.
 */
export function classifyGoogleModel(modelId: string | undefined | null): GoogleModelProfile {
  const id = (modelId ?? '').trim().toLowerCase();
  if (!id) {
    return {
      bucket: 'deprecated_or_non_agent',
      freePriority: 0,
      billedPriority: 0,
      agentEligible: false,
      freeKeyEligible: false,
      thinkingLevel: null,
      tierTags: [],
      freeLimitSummary: 'Unknown',
    };
  }

  // Managed Interactions agents (require `agent:` field, not `model:`)
  if (/^(antigravity|deep-research)-/i.test(id)) {
    return {
      bucket: 'deprecated_or_non_agent',
      freePriority: 0,
      billedPriority: 0,
      agentEligible: false,
      freeKeyEligible: false,
      thinkingLevel: null,
      tierTags: [],
      freeLimitSummary: 'Managed agent',
    };
  }

  // Real-time Live API models (WebSocket BidiGenerateContent — Voice & Live Screen)
  if (isGoogleLiveApiModel(id)) {
    const isGemini4Live = id === 'gemini-4-live' || id.startsWith('gemini-4-live-');
    return {
      bucket: 'live_realtime',
      freePriority: isGemini4Live ? 5 : 4,
      billedPriority: isGemini4Live ? 5 : 4,
      agentEligible: false,
      freeKeyEligible: false,
      thinkingLevel: null,
      tierTags: isGemini4Live ? ['Live', 'Fast'] : ['Live'],
      freeLimitSummary: 'Live API (Real-Time Voice & Screen)',
    };
  }

  // Non-chat specialized models (TTS, Imagen/Veo/Lyria/Genie, embeddings, robotics)
  if (NON_AGENT_MODEL_RE.test(id)) {
    return {
      bucket: 'deprecated_or_non_agent',
      freePriority: 2,
      billedPriority: 2,
      agentEligible: false,
      freeKeyEligible: false,
      thinkingLevel: null,
      tierTags: [],
      freeLimitSummary: 'Specialized',
    };
  }

  // Deprecated legacy 1.0 / 1.5 / 2.0 models (never auto-select or fall back to)
  if (DEPRECATED_GOOGLE_RE.test(id)) {
    return {
      bucket: 'deprecated_or_non_agent',
      freePriority: 1,
      billedPriority: 1,
      agentEligible: false,
      freeKeyEligible: false,
      thinkingLevel: null,
      tierTags: [],
      freeLimitSummary: 'Deprecated',
    };
  }

  // Dedicated Computer Use preview models (1K RPM / 50K RPD on Pro/Billed, 0 free-tier quota)
  if (isDedicatedGoogleComputerUseModel(id)) {
    return {
      bucket: 'billed_only_cu',
      freePriority: 10,
      billedPriority: 92,
      agentEligible: true,
      freeKeyEligible: false,
      thinkingLevel: null,
      tierTags: ['Computer Use', 'Limited'],
      freeLimitSummary: 'Dedicated Computer Use (Billed / Pro)',
    };
  }

  // Open-weight Gemma models: very high free RPM/RPD, but limited tool calling
  if (/^gemma/i.test(id)) {
    const isGemma4 = /^gemma-?4/i.test(id);
    return {
      bucket: 'gemma_open',
      freePriority: isGemma4 ? 24 : 20,
      billedPriority: isGemma4 ? 35 : 30,
      agentEligible: false, // keep Gemini tool-capable models ahead of Gemma
      freeKeyEligible: true,
      thinkingLevel: null,
      tierTags: ['High Limit'],
      freeLimitSummary: 'High free limit (limited tools)',
    };
  }

  // ── TIER 1: Highest Free-Tier Limit + Ultra-Fast Flash-Lite Workhorses ──
  // (~15-30 RPM / ~500-1500 RPD on Free tier, minimal thinking latency)
  if (id === 'gemini-3.5-flash-lite' || id.startsWith('gemini-3.5-flash-lite-')) {
    return {
      bucket: 'high_limit_fast',
      freePriority: 100,
      billedPriority: 86,
      agentEligible: true,
      freeKeyEligible: true,
      thinkingLevel: 'minimal',
      tierTags: ['High Limit', 'Fast', 'Computer Use'],
      freeLimitSummary: 'Highest free limit & fastest',
    };
  }
  if (id === 'gemini-3.1-flash-lite' || id.startsWith('gemini-3.1-flash-lite-')) {
    return {
      bucket: 'high_limit_fast',
      freePriority: 97,
      billedPriority: 83,
      agentEligible: true,
      freeKeyEligible: true,
      thinkingLevel: 'minimal',
      tierTags: ['High Limit', 'Fast'],
      freeLimitSummary: 'Very high free limit & fast',
    };
  }
  if (id === 'gemini-2.5-flash-lite' || id.startsWith('gemini-2.5-flash-lite-')) {
    return {
      bucket: 'high_limit_fast',
      freePriority: 94,
      billedPriority: 76,
      agentEligible: true,
      freeKeyEligible: true,
      thinkingLevel: null,
      tierTags: ['High Limit', 'Fast'],
      freeLimitSummary: 'High free limit & fast',
    };
  }
  if (/^gemini-.*flash-lite/i.test(id)) {
    return {
      bucket: 'high_limit_fast',
      freePriority: 92,
      billedPriority: 78,
      agentEligible: true,
      freeKeyEligible: true,
      thinkingLevel: /^gemini-(3|4)/i.test(id) ? 'minimal' : null,
      tierTags: ['High Limit', 'Fast'],
      freeLimitSummary: 'High free limit & fast',
    };
  }

  // ── TIER 2: Balanced Speed + High-Quality Flash Workhorses ──
  // (~5-15 RPM / ~100-500 RPD on Free tier, strong vision & tool calling)
  if (id === 'gemini-helium' || id.startsWith('gemini-helium-')) {
    return {
      bucket: 'balanced_flash',
      freePriority: 88,
      billedPriority: 94,
      agentEligible: true,
      freeKeyEligible: true,
      thinkingLevel: 'minimal',
      tierTags: ['Fast'],
      freeLimitSummary: 'Fast balanced free tier',
    };
  }
  if (id === 'gemini-3.5-flash' || id.startsWith('gemini-3.5-flash-')) {
    return {
      bucket: 'balanced_flash',
      freePriority: 86,
      billedPriority: 93,
      agentEligible: true,
      freeKeyEligible: true,
      thinkingLevel: 'low',
      tierTags: ['Fast'],
      freeLimitSummary: 'Balanced free limit & quality',
    };
  }
  if (id === 'gemini-3-flash' || id.startsWith('gemini-3-flash-')) {
    return {
      bucket: 'balanced_flash',
      freePriority: 84,
      billedPriority: 90,
      agentEligible: true,
      freeKeyEligible: true,
      thinkingLevel: 'low',
      tierTags: id.startsWith('gemini-3-flash-preview') ? ['Fast', 'Computer Use'] : ['Fast'],
      freeLimitSummary: 'Balanced free limit & fast',
    };
  }
  if (id === 'gemini-2.5-flash' || id.startsWith('gemini-2.5-flash-')) {
    return {
      bucket: 'balanced_flash',
      freePriority: 81,
      billedPriority: 80,
      agentEligible: true,
      freeKeyEligible: true,
      thinkingLevel: null,
      tierTags: ['Fast'],
      freeLimitSummary: 'Stable free-tier Flash',
    };
  }
  if (id === 'gemini-3.8-flash' || id.startsWith('gemini-3.8-flash-')) {
    return {
      bucket: 'balanced_flash',
      freePriority: 78,
      billedPriority: 91,
      agentEligible: true,
      freeKeyEligible: true,
      thinkingLevel: 'low',
      tierTags: ['Fast', 'Computer Use'],
      freeLimitSummary: 'Strong Flash quality',
    };
  }
  if (id === 'gemini-4-hydrogen' || id.startsWith('gemini-4-hydrogen-')) {
    return {
      bucket: 'balanced_flash',
      freePriority: 75,
      billedPriority: 100,
      agentEligible: true,
      freeKeyEligible: true,
      thinkingLevel: 'low',
      tierTags: ['Reasoning', 'Computer Use'],
      freeLimitSummary: 'High quality (demand spikes)',
    };
  }
  if (/^gemini-(4|3(\.\d+)?)-.*flash/i.test(id)) {
    return {
      bucket: 'balanced_flash',
      freePriority: 73,
      billedPriority: 88,
      agentEligible: true,
      freeKeyEligible: true,
      thinkingLevel: 'low',
      tierTags: ['Fast'],
      freeLimitSummary: 'Balanced Flash tier',
    };
  }

  // ── TIER 3: Top-Tier / Strictly-Limited Pro & Flagship Models (END of Free fallback) ──
  // (~2-5 RPM / ~25-100 RPD or strictly capped on Free tier — reserved as final fallbacks)
  if (id === 'gemini-2.5-pro' || id.startsWith('gemini-2.5-pro-')) {
    return {
      bucket: 'strict_limited_pro',
      freePriority: 54,
      billedPriority: 85,
      agentEligible: true,
      freeKeyEligible: true,
      thinkingLevel: null,
      tierTags: ['Reasoning', 'Limited'],
      freeLimitSummary: 'Strict free limit (Pro)',
    };
  }
  if (id === 'gemini-3-pro' || id.startsWith('gemini-3-pro-')) {
    return {
      bucket: 'strict_limited_pro',
      freePriority: 50,
      billedPriority: 92,
      agentEligible: true,
      freeKeyEligible: true,
      thinkingLevel: 'low',
      tierTags: ['Reasoning', 'Limited'],
      freeLimitSummary: 'Strict free limit (Pro)',
    };
  }
  if (id === 'gemini-3.1-pro' || id.startsWith('gemini-3.1-pro-')) {
    return {
      bucket: 'strict_limited_pro',
      freePriority: 48,
      billedPriority: 95,
      agentEligible: true,
      freeKeyEligible: true,
      thinkingLevel: 'low',
      tierTags: ['Reasoning', 'Limited'],
      freeLimitSummary: 'Strict free limit (Pro)',
    };
  }
  if (id === 'gemini-4-neon' || id.startsWith('gemini-4-neon-')) {
    return {
      bucket: 'strict_limited_pro',
      freePriority: 44,
      billedPriority: 98,
      agentEligible: true,
      freeKeyEligible: true,
      thinkingLevel: 'low',
      tierTags: ['Reasoning', 'Computer Use', 'Limited'],
      freeLimitSummary: 'Top-tier Pro (strictly limited)',
    };
  }
  if (id === 'gemini-4-argon' || id.startsWith('gemini-4-argon-')) {
    return {
      bucket: 'strict_limited_pro',
      freePriority: 40,
      billedPriority: 96,
      agentEligible: true,
      freeKeyEligible: true,
      thinkingLevel: 'low',
      tierTags: ['Reasoning', 'Limited'],
      freeLimitSummary: 'Top-tier (strictly limited)',
    };
  }
  if (id === 'gemini-4-carbon' || id.startsWith('gemini-4-carbon-')) {
    return {
      bucket: 'strict_limited_pro',
      freePriority: 36,
      billedPriority: 97,
      agentEligible: true,
      freeKeyEligible: true,
      thinkingLevel: 'low',
      tierTags: ['Reasoning', 'Computer Use', 'Limited'],
      freeLimitSummary: 'Flagship deep reasoning (most limited)',
    };
  }
  if (/^gemini-(4|3(\.\d+)?)/i.test(id)) {
    const isPro = /pro|ultra/i.test(id);
    return {
      bucket: isPro ? 'strict_limited_pro' : 'balanced_flash',
      freePriority: isPro ? 46 : 70,
      billedPriority: isPro ? 91 : 87,
      agentEligible: true,
      freeKeyEligible: true,
      thinkingLevel: 'low',
      tierTags: isPro ? ['Reasoning', 'Limited'] : [],
      freeLimitSummary: isPro ? 'Strict free limit' : 'Modern Gemini',
    };
  }

  // Fallback for any other Gemini model variant
  if (/^gemini-/i.test(id)) {
    return {
      bucket: 'balanced_flash',
      freePriority: 60,
      billedPriority: 65,
      agentEligible: true,
      freeKeyEligible: true,
      thinkingLevel: null,
      tierTags: [],
      freeLimitSummary: 'Standard Gemini',
    };
  }

  return {
    bucket: 'deprecated_or_non_agent',
    freePriority: 15,
    billedPriority: 15,
    agentEligible: false,
    freeKeyEligible: false,
    thinkingLevel: null,
    tierTags: [],
    freeLimitSummary: 'Other',
  };
}

/**
 * Resolves the optimal low-latency thinking_level for interactive OmniDesk turns.
 * Prevents 30s+ thinking stalls on simple messages while respecting per-model
 * API compatibility (`minimal` only on models that support it, `low` on others).
 */
export function resolveGoogleThinkingLevel(modelId: string | undefined | null): GoogleThinkingLevel {
  return classifyGoogleModel(modelId).thinkingLevel;
}

/**
 * Orders Google AI models according to active tier:
 * - Free / Auto (Free-first): Highest free-tier rate limit & speed first -> balanced Flash ->
 *   top strictly-limited Pro/Flagship models at the end -> billed-only CU -> deprecated last.
 * - Billed: Highest capability & speed first.
 */
export function rankGoogleModelsByTier(
  models: DiscoveredModel[],
  tier: GoogleTierPreference = 'free',
): DiscoveredModel[] {
  const useBilledOrder = tier === 'billed';
  return [...models].sort((a, b) => {
    const pa = classifyGoogleModel(a.id);
    const pb = classifyGoogleModel(b.id);
    const scoreA = useBilledOrder ? pa.billedPriority : pa.freePriority;
    const scoreB = useBilledOrder ? pb.billedPriority : pb.freePriority;
    if (scoreB !== scoreA) return scoreB - scoreA;
    return a.id.localeCompare(b.id);
  });
}

/**
 * Picks the best default Google AI model for the active tier.
 * On Free tier: picks the highest free-limit fast workhorse (e.g. gemini-3.5-flash-lite,
 * gemini-2.5-flash-lite, gemini-helium, gemini-3.5-flash) while avoiding 0-free-quota
 * and deprecated models.
 */
export function pickBestGoogleModelForTier(
  models: DiscoveredModel[],
  tier: GoogleTierPreference = 'free',
): string {
  if (!models.length) return '';
  const ranked = rankGoogleModelsByTier(models, tier);
  const preferFreeSafe = tier !== 'billed';

  const ideal = ranked.find((m) => {
    const p = classifyGoogleModel(m.id);
    return p.agentEligible && (!preferFreeSafe || p.freeKeyEligible);
  });
  if (ideal) return ideal.id;

  const anyAgent = ranked.find((m) => classifyGoogleModel(m.id).agentEligible);
  return anyAgent?.id ?? ranked[0].id;
}

/**
 * Returns true if a Google API error is recoverable by falling back to the next
 * prioritized model (rate limit, quota exhaustion, 503 high demand, timeout,
 * 404/unavailable model, or paid-tier billing restriction on a free key).
 * Returns false for user aborts or invalid API key errors.
 */
export function isGoogleFallbackableError(err: unknown): {
  fallbackable: boolean;
  reason: string;
  cooldownMs: number;
} {
  const baseMsg = err instanceof Error ? err.message : String(err);
  const causeVal =
    err && typeof err === 'object' && 'cause' in err
      ? (err as { cause?: unknown }).cause
      : undefined;
  const causeMsg =
    causeVal instanceof Error
      ? causeVal.message
      : typeof causeVal === 'string'
        ? causeVal
        : '';
  const msg = causeMsg && !baseMsg.includes(causeMsg) ? `${baseMsg}: ${causeMsg}` : baseMsg;

  // Never fall back on user abort or bad API key credentials
  if (/task aborted|aborted by user/i.test(msg)) {
    return { fallbackable: false, reason: 'aborted', cooldownMs: 0 };
  }
  if (/api[_ ]?key[_ ]?(not[_ ]?valid|invalid|expired)|invalid api key|\b401\b/i.test(msg)) {
    return { fallbackable: false, reason: 'invalid_api_key', cooldownMs: 0 };
  }

  // Hard quota / daily limit / 0 free-tier quota / paid-only model on free key -> 5 min cooldown
  if (
    /limit:\s*0|0 free-tier quota|per.?day|daily.*quota|rpd|billing|paid tier|requires.*billed|\b403\b.*permission/i.test(
      msg,
    )
  ) {
    return { fallbackable: true, reason: 'quota_or_tier_limit', cooldownMs: 5 * 60_000 };
  }

  // Model unavailable / 404 / deprecated / unsupported on this key -> 10 min cooldown
  if (/\b404\b|not found|no longer available|not supported for|model.*unavailable/i.test(msg)) {
    return { fallbackable: true, reason: 'model_unavailable', cooldownMs: 10 * 60_000 };
  }

  // Transient rate limit (429 RPM / RESOURCE_EXHAUSTED) -> 60s cooldown
  if (/\b429\b|rate.?limit|quota|resource.?exhausted|too many requests/i.test(msg)) {
    return { fallbackable: true, reason: 'rate_limit', cooldownMs: 60_000 };
  }

  // Server overload / 503 high demand / 500 / 502 / 504 -> 60s cooldown
  if (
    /\b50[0234]\b|unavailable|high demand|overloaded|temporarily|deadline.?exceeded|internal error|service.?unavailable/i.test(
      msg,
    )
  ) {
    return { fallbackable: true, reason: 'high_demand_or_server_error', cooldownMs: 60_000 };
  }

  // Transient HTTP client / undici / stream-clone errors (e.g. "Unexpected HTTP client error: TypeError: unusable") -> 20s cooldown
  if (
    /unexpected http client error|typeerror:\s*unusable|body is unusable|unable to make request|connection error|und_err_|econnrefused|epipe|enotfound|other side closed/i.test(
      msg,
    )
  ) {
    return { fallbackable: true, reason: 'http_client_error', cooldownMs: 20_000 };
  }

  // False-positive 400 safety block (e.g. benign desktop prompt blocked by one preview endpoint) -> 15s cooldown + fallback
  if (/safety violations?|harmful content|blocked due to safety|PROHIBITED_CONTENT|SAFETY/i.test(msg) && /\b400\b|blocked|safety/i.test(msg)) {
    return { fallbackable: true, reason: 'safety_filter', cooldownMs: 15_000 };
  }

  // Network / request timeout -> 45s cooldown
  if (/timed?\s*out|timeout|etimedout|econnreset|socket hang up|fetch failed/i.test(msg)) {
    return { fallbackable: true, reason: 'timeout', cooldownMs: 45_000 };
  }

  return { fallbackable: false, reason: 'non_recoverable', cooldownMs: 0 };
}

export interface CooldownEntry {
  until: number;
  reason: string;
}

/**
 * Lightweight in-memory per-(slot, model) cooldown tracker so subsequent turns
 * skip freshly rate-limited or 503-overloaded models immediately instead of
 * waiting repeatedly on the same throttled endpoint.
 */
export class GoogleModelCooldownTracker {
  private readonly cooldowns = new Map<string, CooldownEntry>();

  private key(slot: string, modelId: string): string {
    return `${slot}:${modelId.trim().toLowerCase()}`;
  }

  markFailed(slot: string, modelId: string, cooldownMs: number, reason: string, now = Date.now()): void {
    if (cooldownMs <= 0) return;
    this.cooldowns.set(this.key(slot, modelId), {
      until: now + cooldownMs,
      reason,
    });
  }

  markSucceeded(slot: string, modelId: string): void {
    this.cooldowns.delete(this.key(slot, modelId));
  }

  getCooldownUntil(slot: string, modelId: string, now = Date.now()): number | null {
    const entry = this.cooldowns.get(this.key(slot, modelId));
    if (!entry) return null;
    if (entry.until <= now) {
      this.cooldowns.delete(this.key(slot, modelId));
      return null;
    }
    return entry.until;
  }

  isCoolingDown(slot: string, modelId: string, now = Date.now()): boolean {
    return this.getCooldownUntil(slot, modelId, now) !== null;
  }

  clear(): void {
    this.cooldowns.clear();
  }
}

export interface BuildFallbackChainOptions {
  selectedModel: string;
  availableModels?: DiscoveredModel[];
  keySlot: 'free' | 'billed';
  cooldownTracker?: GoogleModelCooldownTracker;
  now?: number;
  /** Maximum models to include in one turn's fallback chain (default: all eligible, capped at 12). */
  maxCandidates?: number;
}

/**
 * Builds the ordered Google model fallback chain for a given key slot:
 * - Starts with `selectedModel` (when eligible and not currently cooling down).
 * - Walks through remaining discovered (or default curated) eligible models ordered from:
 *   - On `free` slot: Highest free-tier limit & fastest -> Balanced Flash -> Top strictly-limited
 *     Pro/Flagship models at the END of the fallback chain.
 *   - On `billed` slot: Highest capability & speed -> Reliable Flash -> Flash-Lite.
 * - Excludes deprecated (1.5/2.0), non-agent (TTS/Live/Image/Embedding), and on `free` slot
 *   excludes 0-free-quota dedicated computer-use models (unless explicitly selected as the sole choice).
 * - Any models currently in cooldown are moved to the back (sorted by earliest expiry) so
 *   requests never deadlock even when every model recently hit a transient limit.
 */
export function buildGoogleFallbackChain(options: BuildFallbackChainOptions): string[] {
  const {
    selectedModel,
    availableModels,
    keySlot,
    cooldownTracker,
    now = Date.now(),
    maxCandidates = 12,
  } = options;

  const tier: GoogleTierPreference = keySlot === 'billed' ? 'billed' : 'free';
  const pool: DiscoveredModel[] =
    availableModels && availableModels.length > 0
      ? availableModels
      : DEFAULT_GOOGLE_FREE_FALLBACK_MODELS.map((id) => ({
          id,
          label: id,
          provider: 'google',
          tags: [],
        }));

  const ranked = rankGoogleModelsByTier(pool, tier);
  const eligibleIds: string[] = [];
  const seen = new Set<string>();

  const pushUnique = (id: string) => {
    const clean = id.trim();
    if (!clean) return;
    const norm = clean.toLowerCase();
    if (seen.has(norm)) return;
    seen.add(norm);
    eligibleIds.push(clean);
  };

  // 1. Honor the user's selected model first (never send Live API WebSocket models or managed agents into REST chat)
  const trimmedSelected = (selectedModel ?? '').trim();
  if (trimmedSelected) {
    const selectedProfile = classifyGoogleModel(trimmedSelected);
    const isNonRestModel =
      /^(antigravity|deep-research)-/i.test(trimmedSelected) ||
      selectedProfile.bucket === 'live_realtime' ||
      selectedProfile.bucket === 'deprecated_or_non_agent';
    if (!isNonRestModel) {
      pushUnique(trimmedSelected);
    } else if (
      selectedProfile.bucket !== 'live_realtime' &&
      !/^(antigravity|deep-research)-/i.test(trimmedSelected) &&
      pool.some((m) => m.id === trimmedSelected)
    ) {
      pushUnique(trimmedSelected);
    }
  }

  // 2. Append prioritized fallback models (high free limit -> balanced -> top strictly-limited at the end)
  for (const model of ranked) {
    const profile = classifyGoogleModel(model.id);
    if (!profile.agentEligible) continue;
    if (keySlot === 'free' && !profile.freeKeyEligible) continue;
    pushUnique(model.id);
  }

  // Ensure at least one model if pool only contained non-standard IDs
  if (eligibleIds.length === 0 && trimmedSelected) {
    pushUnique(trimmedSelected);
  } else if (eligibleIds.length === 0 && ranked.length > 0) {
    pushUnique(ranked[0].id);
  }

  // 3. Partition ready vs cooling-down models
  if (!cooldownTracker) {
    return eligibleIds.slice(0, maxCandidates);
  }

  const ready: string[] = [];
  const cooling: Array<{ id: string; until: number }> = [];

  for (const id of eligibleIds) {
    const until = cooldownTracker.getCooldownUntil(keySlot, id, now);
    if (until === null) {
      ready.push(id);
    } else {
      cooling.push({ id, until });
    }
  }

  cooling.sort((a, b) => a.until - b.until);

  // If we have ready models, try ready models first, followed by earliest-expiring cooled models only if needed
  const combined =
    ready.length > 0
      ? [...ready, ...cooling.slice(0, 2).map((c) => c.id)]
      : cooling.map((c) => c.id);

  return combined.slice(0, maxCandidates);
}

import type { DiscoveredModel, ModelCapabilityTag } from './types.ts';

/**
 * Curated Google AI specialized models tailored for OmniDesk's desktop/phone
 * Computer Use and real-time Live API Voice & Screen workflows.
 *
 * Google's `/v1beta/models` listing frequently omits preview aliases or
 * Live/Computer-Use endpoints even when the project has active RPM/RPD quota.
 * Surfacing these alongside live-discovered models ensures users can always
 * discover and select them cleanly.
 */
export const CURATED_GOOGLE_COMPUTER_USE_MODELS: readonly DiscoveredModel[] = [
  {
    id: 'computer-use-preview',
    label: 'Computer Use Preview',
    provider: 'google',
    tags: ['Computer Use', 'Vision', 'Limited'],
  },
];

export const CURATED_GOOGLE_LIVE_MODELS: readonly DiscoveredModel[] = [
  {
    id: 'gemini-4-live',
    label: 'Gemini 4 Live',
    provider: 'google',
    tags: ['Live', 'Vision', 'Fast'],
  },
  {
    id: 'gemini-live-1',
    label: 'Gemini Live 1',
    provider: 'google',
    tags: ['Live', 'Vision', 'Fast'],
  },
];

const LIVE_MODEL_RE = /(^|[-_/])live([-_/]|$)|native-audio/i;
const LIVE_UTILITY_ONLY_RE = /(transcribe-live|live-translate)/i;
const DEDICATED_CU_RE = /computer[-_]?use/i;
const NATIVE_CU_EXCLUDE_RE = /live|tts|image|embedding|audio|transcribe|robotics|omni|gemma/i;
const NATIVE_CU_MATCH_RE =
  /^gemini-(4-(carbon|neon|hydrogen)|3\.8-flash|3\.5-flash-lite|3-flash-preview)/i;

export function isGoogleLiveModelId(modelId: string | undefined | null): boolean {
  if (!modelId) return false;
  return LIVE_MODEL_RE.test(modelId.trim());
}

/**
 * True for interactive bidirectional voice + screen Live API models
 * (excludes single-purpose transcription-only or translation-only pipelines).
 */
export function isInteractiveGoogleLiveModelId(modelId: string | undefined | null): boolean {
  if (!modelId) return false;
  const clean = modelId.trim();
  return LIVE_MODEL_RE.test(clean) && !LIVE_UTILITY_ONLY_RE.test(clean);
}

export function isDedicatedGoogleComputerUseId(modelId: string | undefined | null): boolean {
  if (!modelId) return false;
  return DEDICATED_CU_RE.test(modelId.trim());
}

export function isNativeGoogleComputerUseId(modelId: string | undefined | null): boolean {
  if (!modelId) return false;
  const id = modelId.trim().toLowerCase();
  if (NATIVE_CU_EXCLUDE_RE.test(id)) return false;
  return NATIVE_CU_MATCH_RE.test(id);
}

export function ensureGoogleModelCapabilityTags(model: DiscoveredModel): DiscoveredModel {
  if (model.provider !== 'google') return model;
  const tags: ModelCapabilityTag[] = [...(model.tags ?? [])];
  const addTag = (tag: ModelCapabilityTag) => {
    if (!tags.includes(tag)) tags.push(tag);
  };

  if (isDedicatedGoogleComputerUseId(model.id) || isNativeGoogleComputerUseId(model.id)) {
    addTag('Computer Use');
    addTag('Vision');
  }
  if (isGoogleLiveModelId(model.id)) {
    addTag('Live');
    if (isInteractiveGoogleLiveModelId(model.id)) {
      addTag('Vision');
    }
  }

  return { ...model, tags };
}

/**
 * Merges OmniDesk's curated specialized Google models (Computer Use Preview,
 * Gemini 4 Live, Gemini Live 1) into a live-discovered Google model list
 * without duplicating any model IDs already returned by Google's API.
 */
export function mergeGoogleSpecializedModels(discovered: DiscoveredModel[]): DiscoveredModel[] {
  const seen = new Set<string>();
  const out: DiscoveredModel[] = [];

  for (const raw of discovered) {
    const normalized = ensureGoogleModelCapabilityTags(raw);
    const key = normalized.id.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(normalized);
  }

  for (const curated of [
    ...CURATED_GOOGLE_COMPUTER_USE_MODELS,
    ...CURATED_GOOGLE_LIVE_MODELS,
  ]) {
    const key = curated.id.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...curated, tags: [...curated.tags] });
  }

  return out;
}

export interface PartitionedGoogleModels {
  /** Chat & autonomous desktop/browser models (includes dedicated & native Computer Use). */
  agentModels: DiscoveredModel[];
  /** Interactive real-time Live API Voice & Screen models (`bidiGenerateContent`). */
  liveModels: DiscoveredModel[];
  /** Number of agent models that support dedicated or native Computer Use. */
  computerUseCount: number;
}

/**
 * Splits Google AI models cleanly into Chat/Computer-Use models vs. Live API
 * real-time Voice & Screen models so selecting a Live model configures the Live
 * API session without breaking REST text chat.
 */
export function partitionGoogleModels(
  models: DiscoveredModel[],
  options?: { includeSpecializedDefaults?: boolean },
): PartitionedGoogleModels {
  const source = options?.includeSpecializedDefaults
    ? mergeGoogleSpecializedModels(models)
    : models.map(ensureGoogleModelCapabilityTags);

  const agentModels: DiscoveredModel[] = [];
  const liveModels: DiscoveredModel[] = [];

  for (const m of source) {
    const isLive = m.tags.includes('Live') || isGoogleLiveModelId(m.id);
    if (isLive) {
      if (isInteractiveGoogleLiveModelId(m.id) || m.tags.includes('Live')) {
        if (!LIVE_UTILITY_ONLY_RE.test(m.id)) {
          liveModels.push(m);
        }
      }
      continue;
    }
    agentModels.push(m);
  }

  // Keep Gemini 4 Live first, then Gemini Live 1, then any other discovered Live models.
  liveModels.sort((a, b) => {
    const rank = (id: string) => {
      const lower = id.toLowerCase();
      if (lower === 'gemini-4-live') return 0;
      if (lower === 'gemini-live-1') return 1;
      if (lower.startsWith('gemini-4-live')) return 2;
      if (lower.includes('live')) return 3;
      return 4;
    };
    const diff = rank(a.id) - rank(b.id);
    return diff !== 0 ? diff : a.id.localeCompare(b.id);
  });

  const computerUseCount = agentModels.filter(
    (m) =>
      m.tags.includes('Computer Use') ||
      isDedicatedGoogleComputerUseId(m.id) ||
      isNativeGoogleComputerUseId(m.id),
  ).length;

  return { agentModels, liveModels, computerUseCount };
}

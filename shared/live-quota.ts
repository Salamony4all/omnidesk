import type { LiveVoiceQuotaSnapshot, LiveVoiceQuotaTier } from './types.ts';

export const DEFAULT_FREE_LIVE_DAILY_MINUTES = 15;
export const DEFAULT_FREE_LIVE_DAILY_SESSIONS = 20;
export const DEFAULT_QUOTA_COOLDOWN_MS = 15 * 60_000; // 15 min cooldown after 1011/429 quota block

export interface LiveQuotaModelExhaustion {
  exhaustedAt: number;
  cooldownUntil: number;
  message: string;
}

export interface LiveVoiceQuotaState {
  dateKey: string;
  tier: LiveVoiceQuotaTier;
  dailyMinuteLimit: number;
  dailySessionLimit: number;
  usedSecondsToday: number;
  sessionsToday: number;
  exhaustedModels: Record<string, LiveQuotaModelExhaustion>;
  lastError: string | null;
  updatedAt: string;
}

const LIVE_QUOTA_ERROR_RE =
  /(?:\b1011\b|\b429\b|exceeded\s+your\s+current\s+quota|resource[_\s-]?exhausted|quota\s+exceeded|rate[_\s-]?limit|billing\s+details|daily.*quota|free\s*tier.*limit)/i;

/**
 * Returns the UTC YYYY-MM-DD key used to roll daily free-tier Live 4 voice budgets.
 */
export function getUtcDateKey(nowMs = Date.now()): string {
  const d = new Date(nowMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function isLiveQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return LIVE_QUOTA_ERROR_RE.test(msg);
}

/**
 * Formats a noisy / truncated Gemini Live 1011/429 quota error (e.g. "...head to: h")
 * into a concise, actionable single-sentence message for the user.
 */
export function formatLiveQuotaErrorMessage(
  model: string,
  rawMsg: string,
  tier: LiveVoiceQuotaTier = 'free',
): string {
  const cleanModel = (model || 'gemini-4-live').trim();
  if (isLiveQuotaError(rawMsg)) {
    if (tier === 'free') {
      return `Gemini Live free-tier quota reached for ${cleanModel}. Typed chat uses your standard chat model automatically; voice will work again after quota resets or with a billed API key.`;
    }
    return `Gemini Live quota temporarily reached for ${cleanModel}. Please wait a moment or switch models in Settings.`;
  }
  const clean = (rawMsg || 'Live connection failed.')
    .replace(/For more information on this error,\s*head to:\s*\S*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  return clean || `Live connection failed for ${cleanModel}.`;
}

export function createDefaultLiveQuotaState(
  nowMs = Date.now(),
  tier: LiveVoiceQuotaTier = 'free',
): LiveVoiceQuotaState {
  return {
    dateKey: getUtcDateKey(nowMs),
    tier,
    dailyMinuteLimit: DEFAULT_FREE_LIVE_DAILY_MINUTES,
    dailySessionLimit: DEFAULT_FREE_LIVE_DAILY_SESSIONS,
    usedSecondsToday: 0,
    sessionsToday: 0,
    exhaustedModels: {},
    lastError: null,
    updatedAt: new Date(nowMs).toISOString(),
  };
}

export function normalizeLiveQuotaState(
  raw: unknown,
  nowMs = Date.now(),
  tierOverride?: LiveVoiceQuotaTier,
): LiveVoiceQuotaState {
  const fallback = createDefaultLiveQuotaState(nowMs, tierOverride ?? 'free');
  if (!raw || typeof raw !== 'object') return fallback;
  const obj = raw as Record<string, unknown>;
  const today = getUtcDateKey(nowMs);
  const rawDate = typeof obj.dateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(obj.dateKey)
    ? obj.dateKey
    : today;
  const tier: LiveVoiceQuotaTier =
    tierOverride ?? (obj.tier === 'billed' ? 'billed' : 'free');
  const dailyMinuteLimit =
    typeof obj.dailyMinuteLimit === 'number' && Number.isFinite(obj.dailyMinuteLimit) && obj.dailyMinuteLimit > 0
      ? Math.min(Math.max(Math.round(obj.dailyMinuteLimit), 5), 600)
      : DEFAULT_FREE_LIVE_DAILY_MINUTES;
  const dailySessionLimit =
    typeof obj.dailySessionLimit === 'number' && Number.isFinite(obj.dailySessionLimit) && obj.dailySessionLimit > 0
      ? Math.min(Math.max(Math.round(obj.dailySessionLimit), 5), 500)
      : DEFAULT_FREE_LIVE_DAILY_SESSIONS;

  // Daily rollover resets counters and exhausted-model flags cleanly
  if (rawDate !== today) {
    return {
      ...fallback,
      dateKey: today,
      tier,
      dailyMinuteLimit,
      dailySessionLimit,
    };
  }

  const exhaustedModels: Record<string, LiveQuotaModelExhaustion> = {};
  if (obj.exhaustedModels && typeof obj.exhaustedModels === 'object') {
    for (const [k, v] of Object.entries(obj.exhaustedModels as Record<string, unknown>)) {
      if (!v || typeof v !== 'object') continue;
      const entry = v as Record<string, unknown>;
      const cooldownUntil = typeof entry.cooldownUntil === 'number' ? entry.cooldownUntil : 0;
      if (cooldownUntil > nowMs) {
        exhaustedModels[k.toLowerCase()] = {
          exhaustedAt: typeof entry.exhaustedAt === 'number' ? entry.exhaustedAt : nowMs,
          cooldownUntil,
          message: typeof entry.message === 'string' ? entry.message : 'Quota exceeded',
        };
      }
    }
  }

  return {
    dateKey: today,
    tier,
    dailyMinuteLimit,
    dailySessionLimit,
    usedSecondsToday:
      typeof obj.usedSecondsToday === 'number' && Number.isFinite(obj.usedSecondsToday)
        ? Math.max(0, Math.round(obj.usedSecondsToday))
        : 0,
    sessionsToday:
      typeof obj.sessionsToday === 'number' && Number.isFinite(obj.sessionsToday)
        ? Math.max(0, Math.round(obj.sessionsToday))
        : 0,
    exhaustedModels,
    lastError: typeof obj.lastError === 'string' && obj.lastError.trim() ? obj.lastError.trim() : null,
    updatedAt:
      typeof obj.updatedAt === 'string' && obj.updatedAt.trim()
        ? obj.updatedAt
        : new Date(nowMs).toISOString(),
  };
}

export function rolloverLiveQuotaIfNeeded(
  state: LiveVoiceQuotaState,
  nowMs = Date.now(),
  tierOverride?: LiveVoiceQuotaTier,
): LiveVoiceQuotaState {
  return normalizeLiveQuotaState(state, nowMs, tierOverride);
}

export function recordLiveSessionStart(
  state: LiveVoiceQuotaState,
  model: string,
  nowMs = Date.now(),
): LiveVoiceQuotaState {
  const next = rolloverLiveQuotaIfNeeded(state, nowMs);
  const key = (model || 'gemini-live-1').trim().toLowerCase();
  const nextExhausted = { ...next.exhaustedModels };
  delete nextExhausted[key];
  return {
    ...next,
    sessionsToday: next.sessionsToday + 1,
    exhaustedModels: nextExhausted,
    lastError: null,
    updatedAt: new Date(nowMs).toISOString(),
  };
}

export function recordLiveUsageSeconds(
  state: LiveVoiceQuotaState,
  seconds: number,
  nowMs = Date.now(),
): LiveVoiceQuotaState {
  const next = rolloverLiveQuotaIfNeeded(state, nowMs);
  const safeSec = Math.max(0, Math.min(Math.round(seconds), 3600));
  if (safeSec <= 0) return next;
  return {
    ...next,
    usedSecondsToday: next.usedSecondsToday + safeSec,
    updatedAt: new Date(nowMs).toISOString(),
  };
}

export function markLiveModelQuotaExhausted(
  state: LiveVoiceQuotaState,
  model: string,
  rawMessage: string,
  nowMs = Date.now(),
  cooldownMs = DEFAULT_QUOTA_COOLDOWN_MS,
): LiveVoiceQuotaState {
  const next = rolloverLiveQuotaIfNeeded(state, nowMs);
  const key = (model || 'gemini-live-1').trim().toLowerCase();
  const formatted = formatLiveQuotaErrorMessage(model, rawMessage, next.tier);
  return {
    ...next,
    exhaustedModels: {
      ...next.exhaustedModels,
      [key]: {
        exhaustedAt: nowMs,
        cooldownUntil: nowMs + Math.max(30_000, cooldownMs),
        message: formatted,
      },
    },
    lastError: formatted,
    updatedAt: new Date(nowMs).toISOString(),
  };
}

export function resetLiveQuotaState(
  state: LiveVoiceQuotaState,
  nowMs = Date.now(),
): LiveVoiceQuotaState {
  return {
    ...createDefaultLiveQuotaState(nowMs, state.tier),
    dailyMinuteLimit: state.dailyMinuteLimit,
    dailySessionLimit: state.dailySessionLimit,
  };
}

export function isLiveModelExhausted(
  state: LiveVoiceQuotaState,
  model: string,
  nowMs = Date.now(),
): boolean {
  const current = rolloverLiveQuotaIfNeeded(state, nowMs);
  const key = (model || 'gemini-live-1').trim().toLowerCase();
  const entry = current.exhaustedModels[key];
  return Boolean(entry && entry.cooldownUntil > nowMs);
}

export function selectAvailableLiveModels(
  state: LiveVoiceQuotaState,
  candidates: readonly string[],
  nowMs = Date.now(),
): { available: string[]; skippedExhausted: string[]; allExhausted: boolean } {
  const current = rolloverLiveQuotaIfNeeded(state, nowMs);
  const available: string[] = [];
  const skippedExhausted: string[] = [];
  const seen = new Set<string>();
  for (const raw of candidates) {
    const clean = (raw || '').replace(/^models\//, '').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const entry = current.exhaustedModels[key];
    if (entry && entry.cooldownUntil > nowMs) {
      skippedExhausted.push(clean);
    } else {
      available.push(clean);
    }
  }
  return {
    available,
    skippedExhausted,
    allExhausted: available.length === 0,
  };
}

export function getLiveQuotaSnapshot(
  state: LiveVoiceQuotaState,
  activeModel: string,
  nowMs = Date.now(),
  fallbackCandidates?: readonly string[],
): LiveVoiceQuotaSnapshot {
  const current = rolloverLiveQuotaIfNeeded(state, nowMs);
  const key = (activeModel || 'gemini-live-1').trim().toLowerCase();
  const modelEntry = current.exhaustedModels[key];
  const primaryExhausted = Boolean(modelEntry && modelEntry.cooldownUntil > nowMs);
  const fallbackPool =
    fallbackCandidates && fallbackCandidates.length > 0
      ? selectAvailableLiveModels(current, fallbackCandidates, nowMs)
      : null;
  const hasHealthyFallback = Boolean(fallbackPool && fallbackPool.available.length > 0);
  const modelExhausted = primaryExhausted && !hasHealthyFallback;
  const anyExhaustedEntry =
    modelEntry ?? Object.values(current.exhaustedModels).find((e) => e.cooldownUntil > nowMs);
  const cooldownRemainingSec = modelExhausted && anyExhaustedEntry
    ? Math.max(0, Math.ceil((anyExhaustedEntry.cooldownUntil - nowMs) / 1000))
    : 0;

  const usedMinutes = Number((current.usedSecondsToday / 60).toFixed(1));
  const remainingMinutes = Math.max(
    0,
    Number((current.dailyMinuteLimit - usedMinutes).toFixed(1)),
  );
  const minutePercent =
    current.dailyMinuteLimit > 0
      ? Math.min(100, Math.round((usedMinutes / current.dailyMinuteLimit) * 100))
      : 0;
  const sessionPercent =
    current.dailySessionLimit > 0
      ? Math.min(100, Math.round((current.sessionsToday / current.dailySessionLimit) * 100))
      : 0;
  const usedPercent = modelExhausted ? 100 : Math.max(minutePercent, sessionPercent);
  const remainingPercent = Math.max(0, 100 - usedPercent);

  let status: 'ok' | 'low' | 'exhausted' = 'ok';
  if (modelExhausted || (current.tier === 'free' && remainingMinutes <= 0)) {
    status = 'exhausted';
  } else if (current.tier === 'free' && (remainingPercent <= 25 || remainingMinutes <= 3)) {
    status = 'low';
  }

  let statusLabel: string;
  if (current.tier === 'billed' && !modelExhausted) {
    statusLabel = `Live 4 Billed · ${usedMinutes}m today`;
  } else if (status === 'exhausted') {
    const minsLeft = Math.max(1, Math.ceil(cooldownRemainingSec / 60));
    statusLabel =
      cooldownRemainingSec > 0
        ? `Live 4 limit reached · retry in ${minsLeft}m`
        : 'Live 4 free limit reached';
  } else if (status === 'low') {
    statusLabel = `Live 4 Free · ${remainingMinutes}m left (low)`;
  } else {
    statusLabel = `Live 4 Free · ${remainingMinutes}/${current.dailyMinuteLimit}m left`;
  }

  return {
    dateKey: current.dateKey,
    tier: current.tier,
    activeModel: activeModel || 'gemini-live-1',
    dailyMinuteLimit: current.dailyMinuteLimit,
    dailySessionLimit: current.dailySessionLimit,
    usedMinutes,
    remainingMinutes,
    sessionsToday: current.sessionsToday,
    usedPercent,
    remainingPercent,
    modelExhausted,
    cooldownRemainingSec,
    status,
    statusLabel,
    lastError: current.lastError,
    updatedAt: current.updatedAt,
  };
}

/**
 * Decides whether a typed text-chat turn should open an ephemeral Gemini Live
 * WebSocket (`runSilentLiveChatTurn`) vs using the standard REST chat model.
 *
 * Typed text routes through Live first whenever quota is not exhausted (on both
 * free and billed tiers). Callers can pass `preserveFreeTierVoiceCredits: true`
 * if they explicitly want to skip ephemeral Live turns on the free tier.
 */
export function shouldUseSilentLiveForTypedChat(options: {
  quota: LiveVoiceQuotaSnapshot;
  liveOnlyEnabled: boolean;
  hasActiveVoiceSession: boolean;
  preserveFreeTierVoiceCredits?: boolean;
  hasFallbackModelAvailable?: boolean;
}): boolean {
  if (options.hasActiveVoiceSession) return true;
  if (!options.liveOnlyEnabled) return false;
  if (
    (options.quota.modelExhausted || options.quota.status === 'exhausted') &&
    options.hasFallbackModelAvailable !== true
  ) {
    return false;
  }
  if (options.preserveFreeTierVoiceCredits === true && options.quota.tier === 'free') {
    return false;
  }
  return true;
}

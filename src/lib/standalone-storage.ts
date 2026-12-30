import {
  migrateLegacyCustomAutomations,
  sanitizeCustomAutomations,
} from '../../shared/custom-automations.ts';
import type {
  ChatStreamItem,
  CustomAutomation,
  LiveThinkingLevel,
  LiveVoiceQuotaSnapshot,
} from '../../shared/types.ts';
import {
  createDefaultLiveQuotaState,
  getLiveQuotaSnapshot,
  markLiveModelQuotaExhausted,
  normalizeLiveQuotaState,
  recordLiveSessionStart,
  recordLiveUsageSeconds,
  resetLiveQuotaState,
  selectAvailableLiveModels,
  type LiveVoiceQuotaState,
} from '../../shared/live-quota.ts';

export const STANDALONE_API_KEY_STORAGE = 'omnidesk_standalone_gemini_key';
export const STANDALONE_SETTINGS_STORAGE = 'omnidesk_standalone_settings';
export const STANDALONE_CHAT_STORAGE = 'omnidesk_standalone_chat_v1';
export const STANDALONE_LIVE_QUOTA_STORAGE = 'omnidesk_standalone_live_quota_v1';
const MAX_STORED_MESSAGES = 50;
const MAX_STORED_TEXT_CHARS = 4000;

export interface StandalonePhoneSettings {
  chatModel: string;
  liveModel: string;
  googleTier: 'free' | 'billed';
  liveOnly: boolean;
  freshSessionPerTask: boolean;
  liveThinkingLevel: LiveThinkingLevel;
  liveGoogleSearch: boolean;
  liveProactiveVideo: boolean;
  customAutomations: CustomAutomation[];
  includeScreenshotInChat: boolean;
}

export const DEFAULT_STANDALONE_SETTINGS: StandalonePhoneSettings = {
  chatModel: 'gemini-2.5-flash',
  liveModel: 'gemini-live-1',
  googleTier: 'free',
  liveOnly: true,
  freshSessionPerTask: true,
  liveThinkingLevel: 'minimal',
  liveGoogleSearch: true,
  liveProactiveVideo: false,
  customAutomations: [],
  includeScreenshotInChat: true,
};

interface StandaloneNativeBridge {
  getStandaloneApiKey?: () => string;
  saveStandaloneApiKey?: (key: string) => void;
  getStandaloneSettingsJson?: () => string;
  saveStandaloneSettingsJson?: (json: string) => void;
  getStandaloneChatJson?: () => string;
  saveStandaloneChatJson?: (json: string) => void;
}

function getNativeStandaloneBridge(): StandaloneNativeBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as Window & { OmniPhoneLiveNative?: StandaloneNativeBridge }).OmniPhoneLiveNative;
}

function normalizeSettings(raw: unknown): StandalonePhoneSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_STANDALONE_SETTINGS, customAutomations: [] };
  }
  const obj = raw as Record<string, unknown>;
  const chatModel =
    typeof obj.chatModel === 'string' && obj.chatModel.trim()
      ? obj.chatModel.trim()
      : DEFAULT_STANDALONE_SETTINGS.chatModel;
  const liveModel =
    typeof obj.liveModel === 'string' && obj.liveModel.trim()
      ? obj.liveModel.trim()
      : DEFAULT_STANDALONE_SETTINGS.liveModel;
  return {
    chatModel,
    liveModel,
    googleTier: obj.googleTier === 'billed' ? 'billed' : 'free',
    liveOnly: obj.liveOnly !== false,
    freshSessionPerTask: obj.freshSessionPerTask !== false,
    liveThinkingLevel:
      obj.liveThinkingLevel === 'low' ||
      obj.liveThinkingLevel === 'medium' ||
      obj.liveThinkingLevel === 'high'
        ? obj.liveThinkingLevel
        : 'minimal',
    liveGoogleSearch: obj.liveGoogleSearch !== false,
    liveProactiveVideo: obj.liveProactiveVideo === true,
    customAutomations: migrateLegacyCustomAutomations(
      sanitizeCustomAutomations(obj.customAutomations),
    ).automations,
    includeScreenshotInChat: obj.includeScreenshotInChat !== false,
  };
}

export function loadStandaloneApiKey(): string {
  const native = getNativeStandaloneBridge();
  if (typeof native?.getStandaloneApiKey === 'function') {
    try {
      const value = native.getStandaloneApiKey();
      const cleanNative = typeof value === 'string' ? value.trim() : '';
      if (cleanNative) return cleanNative;
      // One-time migration from legacy plaintext WebView localStorage into Android Keystore
      if (typeof window !== 'undefined' && typeof native.saveStandaloneApiKey === 'function') {
        const legacy = (window.localStorage.getItem(STANDALONE_API_KEY_STORAGE) ?? '').trim();
        if (legacy) {
          native.saveStandaloneApiKey(legacy);
          window.localStorage.removeItem(STANDALONE_API_KEY_STORAGE);
          return legacy;
        }
      }
      return '';
    } catch {
      return '';
    }
  }
  if (typeof window === 'undefined') return '';
  try {
    return (window.localStorage.getItem(STANDALONE_API_KEY_STORAGE) ?? '').trim();
  } catch {
    return '';
  }
}

export function saveStandaloneApiKey(key: string): void {
  const clean = key.trim();
  const native = getNativeStandaloneBridge();
  if (typeof native?.saveStandaloneApiKey === 'function') {
    try {
      native.saveStandaloneApiKey(clean);
    } catch {
      // Ignore native bridge error; never persist plaintext secret into WebView localStorage
    }
    if (typeof window !== 'undefined') {
      try {
        // Scrub any legacy plaintext copy from WebView localStorage when Android Keystore is available
        window.localStorage.removeItem(STANDALONE_API_KEY_STORAGE);
      } catch {
        // Ignore storage errors
      }
    }
    return;
  }
  if (typeof window === 'undefined') return;
  try {
    if (clean) {
      window.localStorage.setItem(STANDALONE_API_KEY_STORAGE, clean);
    } else {
      window.localStorage.removeItem(STANDALONE_API_KEY_STORAGE);
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function loadStandaloneSettings(): StandalonePhoneSettings {
  const native = getNativeStandaloneBridge();
  if (typeof native?.getStandaloneSettingsJson === 'function') {
    try {
      const rawJson = native.getStandaloneSettingsJson();
      if (rawJson && rawJson.trim()) {
        return normalizeSettings(JSON.parse(rawJson));
      }
    } catch {
      // Fallback to localStorage below
    }
  }
  if (typeof window === 'undefined') {
    return { ...DEFAULT_STANDALONE_SETTINGS, customAutomations: [] };
  }
  try {
    const rawJson = window.localStorage.getItem(STANDALONE_SETTINGS_STORAGE);
    if (!rawJson || !rawJson.trim()) {
      return { ...DEFAULT_STANDALONE_SETTINGS, customAutomations: [] };
    }
    return normalizeSettings(JSON.parse(rawJson));
  } catch {
    return { ...DEFAULT_STANDALONE_SETTINGS, customAutomations: [] };
  }
}

export function saveStandaloneSettings(next: StandalonePhoneSettings): StandalonePhoneSettings {
  const normalized = normalizeSettings(next);
  const serialized = JSON.stringify(normalized);
  const native = getNativeStandaloneBridge();
  if (typeof native?.saveStandaloneSettingsJson === 'function') {
    try {
      native.saveStandaloneSettingsJson(serialized);
    } catch {
      // Fallback to localStorage below
    }
  }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STANDALONE_SETTINGS_STORAGE, serialized);
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }
  return normalized;
}

export function maskApiKey(key: string): string {
  const clean = key.trim();
  if (!clean) return '';
  if (clean.length <= 8) return '••••';
  return `${clean.slice(0, 4)}…${clean.slice(-4)}`;
}

function sanitizeStandaloneMessages(raw: unknown): ChatStreamItem[] {
  if (!Array.isArray(raw)) return [];
  const out: ChatStreamItem[] = [];
  for (const item of raw.slice(-MAX_STORED_MESSAGES)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<ChatStreamItem>;
    if (typeof obj.id !== 'string' || !obj.id.trim()) continue;
    const role = obj.role === 'user' || obj.role === 'assistant' || obj.role === 'system' ? obj.role : null;
    if (!role) continue;
    const text = typeof obj.text === 'string' ? obj.text.slice(0, MAX_STORED_TEXT_CHARS) : '';
    const timestamp = typeof obj.timestamp === 'string' ? obj.timestamp : new Date().toISOString();
    const clean: ChatStreamItem = { id: obj.id, role, text, timestamp };
    if (obj.toolCall && typeof obj.toolCall === 'object' && typeof obj.toolCall.name === 'string') {
      const status =
        obj.toolCall.status === 'running' ||
        obj.toolCall.status === 'completed' ||
        obj.toolCall.status === 'blocked' ||
        obj.toolCall.status === 'error'
          ? obj.toolCall.status
          : 'completed';
      clean.toolCall = {
        name: obj.toolCall.name.slice(0, 80),
        args: {},
        status,
      };
    }
    if (clean.text.trim() || clean.toolCall) {
      out.push(clean);
    }
  }
  return out;
}

export function loadStandaloneMessages(): ChatStreamItem[] {
  const native = getNativeStandaloneBridge();
  if (typeof native?.getStandaloneChatJson === 'function') {
    try {
      const rawJson = native.getStandaloneChatJson();
      if (rawJson && rawJson.trim()) {
        return sanitizeStandaloneMessages(JSON.parse(rawJson));
      }
      return [];
    } catch {
      return [];
    }
  }
  if (typeof window === 'undefined') return [];
  try {
    const rawJson = window.localStorage.getItem(STANDALONE_CHAT_STORAGE);
    if (!rawJson || !rawJson.trim()) return [];
    return sanitizeStandaloneMessages(JSON.parse(rawJson));
  } catch {
    return [];
  }
}

export function saveStandaloneMessages(items: readonly ChatStreamItem[]): void {
  const sanitized = sanitizeStandaloneMessages(items);
  const serialized = sanitized.length > 0 ? JSON.stringify(sanitized) : '';
  const native = getNativeStandaloneBridge();
  if (typeof native?.saveStandaloneChatJson === 'function') {
    try {
      native.saveStandaloneChatJson(serialized);
    } catch {
      // Ignore native bridge error
    }
    return;
  }
  if (typeof window === 'undefined') return;
  try {
    if (serialized) {
      window.localStorage.setItem(STANDALONE_CHAT_STORAGE, serialized);
    } else {
      window.localStorage.removeItem(STANDALONE_CHAT_STORAGE);
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function clearStandaloneMessages(): void {
  saveStandaloneMessages([]);
}

function loadStandaloneLiveQuotaState(tierOverride?: 'free' | 'billed'): LiveVoiceQuotaState {
  const tier = tierOverride ?? loadStandaloneSettings().googleTier;
  if (typeof window === 'undefined') return createDefaultLiveQuotaState(Date.now(), tier);
  try {
    const raw = window.localStorage.getItem(STANDALONE_LIVE_QUOTA_STORAGE);
    if (!raw || !raw.trim()) return createDefaultLiveQuotaState(Date.now(), tier);
    return normalizeLiveQuotaState(JSON.parse(raw), Date.now(), tier);
  } catch {
    return createDefaultLiveQuotaState(Date.now(), tier);
  }
}

function saveStandaloneLiveQuotaState(state: LiveVoiceQuotaState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STANDALONE_LIVE_QUOTA_STORAGE, JSON.stringify(state));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function getStandaloneLiveQuotaSnapshot(
  liveModel = 'gemini-live-1',
  tier?: 'free' | 'billed',
  fallbackCandidates?: readonly string[],
): LiveVoiceQuotaSnapshot {
  return getLiveQuotaSnapshot(
    loadStandaloneLiveQuotaState(tier),
    liveModel,
    Date.now(),
    fallbackCandidates,
  );
}

export function getAvailableStandaloneLiveModels(
  candidates: readonly string[],
  tier?: 'free' | 'billed',
): { available: string[]; skippedExhausted: string[]; allExhausted: boolean } {
  return selectAvailableLiveModels(loadStandaloneLiveQuotaState(tier), candidates);
}

export function recordStandaloneLiveStart(
  liveModel: string,
  tier?: 'free' | 'billed',
): LiveVoiceQuotaSnapshot {
  const next = recordLiveSessionStart(loadStandaloneLiveQuotaState(tier), liveModel);
  saveStandaloneLiveQuotaState(next);
  return getLiveQuotaSnapshot(next, liveModel);
}

export function recordStandaloneLiveUsage(
  liveModel: string,
  seconds: number,
  tier?: 'free' | 'billed',
): LiveVoiceQuotaSnapshot {
  const next = recordLiveUsageSeconds(loadStandaloneLiveQuotaState(tier), seconds);
  saveStandaloneLiveQuotaState(next);
  return getLiveQuotaSnapshot(next, liveModel);
}

export function markStandaloneLiveExhausted(
  liveModel: string,
  rawError: string,
  tier?: 'free' | 'billed',
): LiveVoiceQuotaSnapshot {
  const next = markLiveModelQuotaExhausted(loadStandaloneLiveQuotaState(tier), liveModel, rawError);
  saveStandaloneLiveQuotaState(next);
  return getLiveQuotaSnapshot(next, liveModel);
}

export function resetStandaloneLiveQuota(
  liveModel = 'gemini-live-1',
  tier?: 'free' | 'billed',
): LiveVoiceQuotaSnapshot {
  const next = resetLiveQuotaState(loadStandaloneLiveQuotaState(tier));
  saveStandaloneLiveQuotaState(next);
  return getLiveQuotaSnapshot(next, liveModel);
}

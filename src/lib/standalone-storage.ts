import { sanitizeCustomAutomations } from '../../shared/custom-automations.ts';
import type { CustomAutomation } from '../../shared/types.ts';

export const STANDALONE_API_KEY_STORAGE = 'omnidesk_standalone_gemini_key';
export const STANDALONE_SETTINGS_STORAGE = 'omnidesk_standalone_settings';

export interface StandalonePhoneSettings {
  chatModel: string;
  liveModel: string;
  liveOnly: boolean;
  customAutomations: CustomAutomation[];
  includeScreenshotInChat: boolean;
}

export const DEFAULT_STANDALONE_SETTINGS: StandalonePhoneSettings = {
  chatModel: 'gemini-2.5-flash',
  liveModel: 'gemini-4-live',
  liveOnly: false,
  customAutomations: [],
  includeScreenshotInChat: true,
};

interface StandaloneNativeBridge {
  getStandaloneApiKey?: () => string;
  saveStandaloneApiKey?: (key: string) => void;
  getStandaloneSettingsJson?: () => string;
  saveStandaloneSettingsJson?: (json: string) => void;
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
    liveOnly: obj.liveOnly === true,
    customAutomations: sanitizeCustomAutomations(obj.customAutomations),
    includeScreenshotInChat: obj.includeScreenshotInChat !== false,
  };
}

export function loadStandaloneApiKey(): string {
  const native = getNativeStandaloneBridge();
  if (typeof native?.getStandaloneApiKey === 'function') {
    try {
      const value = native.getStandaloneApiKey();
      if (typeof value === 'string') return value.trim();
    } catch {
      // Fallback to localStorage below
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
      // Fallback to localStorage below
    }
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

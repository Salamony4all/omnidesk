import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type {
  DiscoveredModel,
  GoogleTierPreference,
  KeySlotId,
  ProviderId,
  ProvidersPublicState,
  RuntimeMode,
} from '../../shared/types.ts';

export interface ProviderTestResult {
  ok: boolean;
  status: string;
  latencyMs: number;
  modelCount: number;
  models: DiscoveredModel[];
  error?: string;
}

interface ProviderContextValue {
  state: ProvidersPublicState;
  environment: RuntimeMode;
  busyKey: string | null;
  lastError: string | null;
  liveModel: string;
  liveOnly: boolean;
  liveTypedChatActive: boolean;
  selectProvider: (provider: ProviderId) => Promise<void>;
  selectModel: (modelId: string, provider?: ProviderId) => Promise<void>;
  selectLiveModel: (modelId: string) => Promise<void>;
  setLiveOnly: (enabled: boolean) => Promise<void>;
  setGoogleTier: (tier: GoogleTierPreference) => Promise<void>;
  updateBaseUrl: (provider: ProviderId, baseUrl: string) => Promise<void>;
  saveKeySlot: (provider: ProviderId, slot: KeySlotId, apiKey: string) => Promise<void>;
  clearKeySlot: (provider: ProviderId, slot: KeySlotId) => Promise<void>;
  testProvider: (params: {
    provider: ProviderId;
    slot?: KeySlotId;
    apiKey?: string;
    baseUrl?: string;
  }) => Promise<ProviderTestResult>;
  refreshActiveModels: () => Promise<ProviderTestResult>;
  resetAllProviders: () => Promise<void>;
}

const ProviderContext = createContext<ProviderContextValue | null>(null);

export function ProviderStoreProvider({
  initialState,
  environment,
  externalState,
  liveModel = 'gemini-live-1',
  liveOnly = false,
  liveTypedChatActive = false,
  onSelectLiveModel,
  onSetLiveOnly,
  children,
}: {
  initialState: ProvidersPublicState;
  environment: RuntimeMode;
  externalState: ProvidersPublicState;
  liveModel?: string;
  liveOnly?: boolean;
  liveTypedChatActive?: boolean;
  onSelectLiveModel?: (modelId: string) => Promise<void>;
  onSetLiveOnly?: (enabled: boolean) => Promise<void>;
  children: ReactNode;
}) {
  const [state, setState] = useState<ProvidersPublicState>(initialState);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);

  // Sync live SSE broadcasts from parent App.tsx
  useEffect(() => {
    setState(externalState);
  }, [externalState]);

  const selectLiveModel = useCallback(
    async (modelId: string) => {
      const clean = modelId.trim();
      if (!clean) return;
      if (onSelectLiveModel) {
        await onSelectLiveModel(clean);
      }
    },
    [onSelectLiveModel],
  );

  const setLiveOnly = useCallback(
    async (enabled: boolean) => {
      if (onSetLiveOnly) {
        await onSetLiveOnly(enabled);
      }
    },
    [onSetLiveOnly],
  );

  const patchProvider = useCallback(async (body: Record<string, unknown>) => {
    setLastError(null);
    const res = await fetch('/api/providers', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      const msg = data.error || `HTTP ${res.status}`;
      setLastError(msg);
      throw new Error(msg);
    }
    setState(data.providers);
  }, []);

  const selectProvider = useCallback(
    async (provider: ProviderId) => {
      await patchProvider({ activeProvider: provider });
    },
    [patchProvider],
  );

  const selectModel = useCallback(
    async (modelId: string, provider?: ProviderId) => {
      await patchProvider({
        ...(provider ? { provider, activeProvider: provider } : {}),
        selectedModel: modelId,
      });
    },
    [patchProvider],
  );

  const setGoogleTier = useCallback(
    async (tier: GoogleTierPreference) => {
      await patchProvider({ provider: 'google', googleTierPreference: tier });
    },
    [patchProvider],
  );

  const updateBaseUrl = useCallback(
    async (provider: ProviderId, baseUrl: string) => {
      await patchProvider({ provider, baseUrl });
    },
    [patchProvider],
  );

  const saveKeySlot = useCallback(
    async (provider: ProviderId, slot: KeySlotId, apiKey: string) => {
      setLastError(null);
      setBusyKey(`${provider}:${slot}:save`);
      try {
        const res = await fetch('/api/providers/key', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ provider, slot, apiKey }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        setState(data.providers);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setLastError(msg);
        throw err;
      } finally {
        setBusyKey(null);
      }
    },
    [],
  );

  const clearKeySlot = useCallback(async (provider: ProviderId, slot: KeySlotId) => {
    setLastError(null);
    setBusyKey(`${provider}:${slot}:clear`);
    try {
      const res = await fetch('/api/providers/key', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, slot, apiKey: null }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setState(data.providers);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setLastError(msg);
    } finally {
      setBusyKey(null);
    }
  }, []);

  const testProvider = useCallback(
    async (params: {
      provider: ProviderId;
      slot?: KeySlotId;
      apiKey?: string;
      baseUrl?: string;
    }): Promise<ProviderTestResult> => {
      setLastError(null);
      const tag = `${params.provider}:${params.slot ?? 'primary'}:test`;
      setBusyKey(tag);
      try {
        const res = await fetch('/api/providers/test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(params),
        });
        const data = await res.json();
        if (data.providers) {
          setState(data.providers);
        }
        if (!data.ok && data.error) {
          setLastError(data.error);
        }
        return data as ProviderTestResult;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setLastError(msg);
        return {
          ok: false,
          status: 'offline',
          latencyMs: 0,
          modelCount: 0,
          models: [],
          error: msg,
        };
      } finally {
        setBusyKey(null);
      }
    },
    [],
  );

  const refreshActiveModels = useCallback(async (): Promise<ProviderTestResult> => {
    const provider = state.activeProvider;
    const slot: KeySlotId =
      provider === 'google'
        ? state.providers.google.googleTierPreference === 'billed'
          ? 'billed'
          : 'free'
        : 'primary';
    return testProvider({ provider, slot });
  }, [state.activeProvider, state.providers.google.googleTierPreference, testProvider]);

  const resetAllProviders = useCallback(async () => {
    setLastError(null);
    setBusyKey('reset');
    try {
      const res = await fetch('/api/providers/reset', { method: 'POST' });
      const data = await res.json();
      if (data.providers) setState(data.providers);
    } finally {
      setBusyKey(null);
    }
  }, []);

  return (
    <ProviderContext.Provider
      value={{
        state,
        environment,
        busyKey,
        lastError,
        liveModel,
        liveOnly,
        liveTypedChatActive,
        selectProvider,
        selectModel,
        selectLiveModel,
        setLiveOnly,
        setGoogleTier,
        updateBaseUrl,
        saveKeySlot,
        clearKeySlot,
        testProvider,
        refreshActiveModels,
        resetAllProviders,
      }}
    >
      {children}
    </ProviderContext.Provider>
  );
}

export function useProviders(): ProviderContextValue {
  const ctx = useContext(ProviderContext);
  if (!ctx) {
    throw new Error('useProviders must be used inside ProviderStoreProvider.');
  }
  return ctx;
}

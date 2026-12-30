export type SyncedThemeMode = 'light' | 'dark';

export const REMOTE_REALTIME_FORWARDED_EVENTS = [
  'arbiter',
  'message',
  'messages_replaced',
  'chat_cleared',
  'sessions',
  'live_quota',
  'actions',
  'action_event',
  'vision_stats',
  'screen_annotations',
  'ai_cursor',
  'control_target',
  'android_bridge',
  'phone_control',
  'task_lifecycle',
  'remote_endpoints',
] as const;

export const REMOTE_REALTIME_FORWARDED_EVENT_SET: ReadonlySet<string> = new Set(
  REMOTE_REALTIME_FORWARDED_EVENTS,
);

export interface RemoteSettingsSyncPayload {
  noVision: boolean;
  safetyPolicy?: string;
  hostMode?: 'direct' | 'delegate';
  autoCompactSessions: boolean;
  freshSessionPerTask: boolean;
  coSupportCursor: boolean;
  uiTheme?: SyncedThemeMode;
  customAutomations: unknown[];
  liveAutoDelegate: boolean;
  liveModel?: string;
  liveOutputMuted?: boolean;
  liveThinkingLevel?: string;
  liveGoogleSearch?: boolean;
  liveProactiveVideo?: boolean;
}

export interface RemoteModelSyncPayload {
  activeModel: string;
  activeProvider: string;
  activeTier: 'free' | 'billed' | 'auto';
}

export function buildRemoteSettingsSyncPayload(raw: unknown): RemoteSettingsSyncPayload {
  const s = (raw && typeof raw === 'object' ? raw : {}) as {
    noVision?: unknown;
    safetyPolicy?: unknown;
    hostMode?: unknown;
    autoCompactSessions?: unknown;
    freshSessionPerTask?: unknown;
    coSupportCursor?: unknown;
    uiTheme?: unknown;
    customAutomations?: unknown;
    voice?: {
      liveAutoDelegate?: unknown;
      liveModel?: unknown;
      liveOutputMuted?: unknown;
      liveThinkingLevel?: unknown;
      liveGoogleSearch?: unknown;
      liveProactiveVideo?: unknown;
    };
  };

  return {
    noVision: Boolean(s.noVision),
    ...(typeof s.safetyPolicy === 'string' && s.safetyPolicy ? { safetyPolicy: s.safetyPolicy } : {}),
    ...(s.hostMode === 'direct' || s.hostMode === 'delegate' ? { hostMode: s.hostMode } : {}),
    autoCompactSessions: s.autoCompactSessions !== false,
    freshSessionPerTask: s.freshSessionPerTask !== false,
    coSupportCursor: s.coSupportCursor !== false,
    ...(s.uiTheme === 'light' || s.uiTheme === 'dark' ? { uiTheme: s.uiTheme } : {}),
    customAutomations: Array.isArray(s.customAutomations) ? s.customAutomations : [],
    liveAutoDelegate: Boolean(s.voice?.liveAutoDelegate),
    ...(typeof s.voice?.liveModel === 'string' && s.voice.liveModel
      ? { liveModel: s.voice.liveModel }
      : {}),
    ...(typeof s.voice?.liveOutputMuted === 'boolean'
      ? { liveOutputMuted: s.voice.liveOutputMuted }
      : {}),
    ...(typeof s.voice?.liveThinkingLevel === 'string' && s.voice.liveThinkingLevel
      ? { liveThinkingLevel: s.voice.liveThinkingLevel }
      : {}),
    ...(typeof s.voice?.liveGoogleSearch === 'boolean'
      ? { liveGoogleSearch: s.voice.liveGoogleSearch }
      : {}),
    ...(typeof s.voice?.liveProactiveVideo === 'boolean'
      ? { liveProactiveVideo: s.voice.liveProactiveVideo }
      : {}),
  };
}

export function buildRemoteModelSyncPayload(raw: unknown): RemoteModelSyncPayload {
  const pub = (raw && typeof raw === 'object' ? raw : {}) as {
    activeModel?: unknown;
    activeProvider?: unknown;
    activeTier?: unknown;
  };
  const tier =
    pub.activeTier === 'billed' || pub.activeTier === 'auto' || pub.activeTier === 'free'
      ? pub.activeTier
      : 'free';
  return {
    activeModel: typeof pub.activeModel === 'string' ? pub.activeModel : '',
    activeProvider: typeof pub.activeProvider === 'string' ? pub.activeProvider : '',
    activeTier: tier,
  };
}

export function reconcileSyncedTheme(params: {
  incoming: unknown;
  lastSynced: SyncedThemeMode | null;
  forceOnBootstrap?: boolean;
}): {
  shouldApply: boolean;
  nextTheme?: SyncedThemeMode;
  nextLastSynced: SyncedThemeMode | null;
} {
  if (params.incoming !== 'light' && params.incoming !== 'dark') {
    return { shouldApply: false, nextLastSynced: params.lastSynced };
  }
  if (!params.forceOnBootstrap && params.incoming === params.lastSynced) {
    return { shouldApply: false, nextLastSynced: params.lastSynced };
  }
  return {
    shouldApply: true,
    nextTheme: params.incoming,
    nextLastSynced: params.incoming,
  };
}

export type RuntimeMode = 'windows-native' | 'packaged-exe' | 'unix-host';

export type ControllerSource = 'mcp_host' | 'text_chat' | 'live_voice' | 'idle';

export type HostOperatingMode = 'direct' | 'delegate';

export type SafetyPolicy = 'full' | 'confirm_risky' | 'guide' | 'dry_run' | 'read_only';

export type WorkerProvider = 'gemini' | 'openai-compatible' | 'ollama';

export type ProviderId =
  | 'google'
  | 'anthropic'
  | 'ollama'
  | 'openrouter'
  | 'nvidia'
  | 'openai';

export type KeySlotId = 'free' | 'billed' | 'primary' | 'fallback';

export type GoogleTierPreference = 'free' | 'billed' | 'auto';

export type ModelCapabilityTag =
  | 'Vision'
  | 'Computer Use'
  | 'Live'
  | 'Gemma'
  | 'Free'
  | 'Fast'
  | 'High Limit'
  | 'Limited'
  | 'Reasoning'
  | 'Local';

export type ProviderVerificationStatus =
  | 'untested'
  | 'verified'
  | 'rate_limited'
  | 'invalid'
  | 'offline';

export interface DiscoveredModel {
  id: string;
  label: string;
  provider: ProviderId;
  tags: ModelCapabilityTag[];
  contextWindow?: number;
}

export interface ProviderVerificationTelemetry {
  ok: boolean;
  status: ProviderVerificationStatus;
  latencyMs: number;
  modelCount: number;
  checkedAt: string | null;
  error?: string;
}

export interface ProviderKeySlotPublic {
  configured: boolean;
  maskedPreview: string | null;
  source: 'stored' | 'env' | 'none';
  verification: ProviderVerificationTelemetry;
}

export interface ProviderPublicConfig {
  id: ProviderId;
  name: string;
  badge: string;
  subtitle: string;
  accentColor: string;
  baseUrl: string;
  selectedModel: string;
  googleTierPreference?: GoogleTierPreference;
  slots: Partial<Record<KeySlotId, ProviderKeySlotPublic>>;
  models: DiscoveredModel[];
  verified: boolean;
  lastLatencyMs: number | null;
}

export interface ProvidersPublicState {
  activeProvider: ProviderId;
  activeModel: string;
  activeTier: 'free' | 'billed' | 'auto' | 'primary' | 'local';
  providers: Record<ProviderId, ProviderPublicConfig>;
  updatedAt: string;
}

export type OverlayVisualState =
  | 'idle'
  | 'background'
  | 'foreground'
  | 'waiting_for_user';

export interface ExpectationSpec {
  title_contains?: string;
  element_visible?: string;
  text_present?: string;
  url_contains?: string;
}

export interface VerificationOutcome {
  verified: boolean;
  status: 'VERIFIED' | 'DEVIATION' | 'SKIPPED';
  checkedVia: 'tool_return' | 'window_title' | 'ui_tree' | 'dom' | 'ocr' | 'screenshot' | 'none';
  expected: ExpectationSpec;
  observed: {
    activeWindow?: string;
    url?: string;
    matchedElement?: string;
    matchedText?: boolean;
    summary: string;
  };
  timestamp: string;
}

export interface PauseForUserState {
  id: string;
  source: Exclude<ControllerSource, 'idle'>;
  hostName?: string;
  message: string;
  choices?: string[];
  inputPlaceholder?: string;
  doneWhen?: ExpectationSpec;
  createdAt: string;
}

export interface PendingConfirmation {
  id: string;
  source: Exclude<ControllerSource, 'idle'>;
  hostName?: string;
  toolName: string;
  summary: string;
  args: Record<string, unknown>;
  riskReason: string;
  createdAt: string;
}

export interface ArbiterState {
  activeController: ControllerSource;
  activeHostName: string | null;
  lastConnectedHost: string | null;
  hostMode: HostOperatingMode;
  hostPausedByUser: boolean;
  hardStopped: boolean;
  humanIdleYielding: boolean;
  overlayState: OverlayVisualState;
  safetyPolicy: SafetyPolicy;
  activeTaskId: string | null;
  activeTaskGoal: string | null;
  activePhoneController?: ControllerSource;
  activePhoneTaskId?: string | null;
  activePhoneTaskGoal?: string | null;
  pendingConfirmation: PendingConfirmation | null;
  pauseForUser: PauseForUserState | null;
  voiceSuspendedByMcp: boolean;
  liveVoiceActive: boolean;
  updatedAt: string;
}

export interface BackgroundServerInfo {
  pid: number;
  command: string;
  cwd: string;
  checkUrl?: string;
  port?: number;
  status: 'starting' | 'running' | 'stopped' | 'error';
  startedAt: string;
  lastCheckedAt?: string;
}

export interface UIElementNode {
  ref: string;
  name: string;
  controlType: string;
  bounds: { x: number; y: number; width: number; height: number };
  value?: string;
  isPassword?: boolean;
  frameworkId?: string;
  className?: string;
  enabled: boolean;
  focused?: boolean;
  actions?: string[];
}

export interface OcrTextBlock {
  text: string;
  bounds: { x: number; y: number; width: number; height: number };
  confidence?: number;
}

export interface CompiledElement {
  element_id: string;
  snapshot_id: string;
  source: 'uia' | 'ocr' | 'fused';
  name: string;
  rawName: string;
  controlType: string;
  bounds: { x: number; y: number; width: number; height: number };
  value?: string;
  isPassword?: boolean;
  enabled: boolean;
  focused?: boolean;
  actions?: string[];
}

export type ObservationTier = 'read_tree' | 'detect_webview' | 'winrt_ocr' | 'screenshot';

export interface CompiledUiSnapshot {
  snapshot_id: string;
  timestamp: string;
  environment: RuntimeMode;
  activeWindow: string;
  activeWindowWrapped: string;
  ladderStepsUsed: ObservationTier[];
  webviewDetected: boolean;
  cdpRecommended: boolean;
  visionDisabled: boolean;
  elements: CompiledElement[];
  ocrLines: string[];
  resolution: { width: number; height: number };
  totalElements?: number;
  offset?: number;
  limit?: number;
  complete?: boolean;
}

export interface WindowInfo {
  title: string;
  processName: string;
  pid: number;
  handle?: string;
  className?: string;
  focused: boolean;
}

export interface DesktopSnapshot {
  timestamp: string;
  environment: RuntimeMode;
  activeWindow: string;
  activeWindowWrapped?: string;
  windows: WindowInfo[];
  taskbarApps?: string[];
  uiTree: UIElementNode[];
  screenshotDataUrl?: string;
  screenshotSize?: { width: number; height: number };
  resolution: { width: number; height: number };
  virtualBounds?: { x: number; y: number; width: number; height: number };
  note?: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  source: Exclude<ControllerSource, 'idle'> | 'system';
  hostName?: string;
  toolName: string;
  mode?: HostOperatingMode;
  status: 'running' | 'completed' | 'blocked' | 'aborted' | 'error' | 'deviation';
  durationMs?: number;
  argsSummary: string;
  resultSummary: string;
  verification?: VerificationOutcome;
}

export interface ToolCallEvent {
  name: string;
  args: Record<string, unknown>;
  result?: unknown;
  status: 'running' | 'completed' | 'blocked' | 'aborted' | 'error' | 'deviation';
  durationMs?: number;
  mode?: HostOperatingMode;
  verification?: VerificationOutcome;
}

export interface ChatImageAttachment {
  id: string;
  name: string;
  mimeType: string;
  dataUrl: string;
}

export interface ChatStreamItem {
  id: string;
  timestamp: string;
  role: 'user' | 'assistant' | 'mcp_host' | 'voice_transcript' | 'system';
  hostName?: string;
  text: string;
  attachments?: ChatImageAttachment[];
  toolCall?: ToolCallEvent;
}

export interface LiveActionStep {
  id: string;
  toolName: string;
  label: string;
  status: 'running' | 'completed' | 'blocked' | 'aborted' | 'error' | 'deviation';
  device?: 'pc' | 'phone';
  startedAt: string;
  durationMs?: number;
}

export interface AiCursorEvent {
  x: number;
  y: number;
  toX?: number;
  toY?: number;
  action: string;
  label: string;
  timestamp: string;
}

export type LiveScreenResolution = 'low' | 'high';

export interface LiveScreenStats {
  framesEvaluated: number;
  framesSent: number;
  framesSkipped: number;
  estimatedTokens: number;
  savedTokens: number;
  lastDelta: number;
  resolution: LiveScreenResolution;
}

export interface VisionSavingsStats {
  framesEvaluated: number;
  framesUploaded: number;
  framesDeduplicated: number;
  bytesSaved: number;
  estimatedTokensSaved: number;
  cacheHits: number;
}

export interface RemoteLanInterface {
  name: string;
  address: string;
  kind: 'tunnel' | 'tailscale' | 'wifi_lan' | 'other';
  url: string;
}

export interface PairedRemoteDevice {
  id: string;
  label: string;
  userAgentSummary: string;
  pairedAt: string;
  lastSeenAt: string;
  remoteIp: string;
  sessionCode: string;
}

export interface TailscaleStatusInfo {
  installed: boolean;
  running: boolean;
  connected: boolean;
  backendState: string;
  tailscaleIp: string | null;
  magicDnsName: string | null;
  tailnetName: string | null;
  authUrl: string | null;
  downloadUrl: string;
  checkedAt: string;
}

export interface CloudflareTunnelStatus {
  status: 'idle' | 'downloading' | 'starting' | 'connected' | 'error';
  binaryInstalled: boolean;
  publicUrl: string | null;
  downloadProgressPercent: number;
  error: string | null;
  startedAt: string | null;
  updatedAt: string;
}

export type ScreenAnnotationKind = 'circle' | 'box' | 'arrow' | 'callout';

export interface ScreenAnnotation {
  id: string;
  kind: ScreenAnnotationKind;
  /** Normalized 0..1000 horizontal anchor */
  x: number;
  /** Normalized 0..1000 vertical anchor */
  y: number;
  /** Normalized 0..1000 width (for box/circle radius) */
  width?: number;
  /** Normalized 0..1000 height (for box) */
  height?: number;
  /** Normalized 0..1000 arrow target X */
  toX?: number;
  /** Normalized 0..1000 arrow target Y */
  toY?: number;
  label?: string;
  color?: 'indigo' | 'emerald' | 'amber' | 'rose' | 'sky';
  durationMs: number;
  createdAt: string;
  expiresAt: string;
}

export type RemoteStreamMode = 'fluid' | 'balanced' | 'saver';

export interface RemoteLiveFrameMeta {
  seq: number;
  width: number;
  height: number;
  activeWindow: string;
  timestamp: string;
  hash: string;
  deltaScore: number;
  mimeType: string;
}

export type ControlTarget = 'pc' | 'phone';

export interface InstalledBrowserOption {
  id: string;
  label: string;
  packageName?: string;
  source?: 'installed' | 'preset';
}

export type MediaControlAction =
  | 'play_pause'
  | 'play'
  | 'pause'
  | 'next'
  | 'previous'
  | 'stop'
  | 'volume_up'
  | 'volume_down'
  | 'volume_mute';

export type AndroidPhoneKey =
  | 'HOME'
  | 'BACK'
  | 'RECENTS'
  | 'APP_SWITCH'
  | 'NOTIFICATIONS'
  | 'QUICK_SETTINGS'
  | 'POWER_DIALOG'
  | 'LOCK_SCREEN'
  | 'TAKE_SCREENSHOT'
  | 'ENTER'
  | 'DEL'
  | 'VOLUME_UP'
  | 'VOLUME_DOWN'
  | 'VOLUME_MUTE'
  | 'MEDIA_PLAY_PAUSE'
  | 'MEDIA_PLAY'
  | 'MEDIA_PAUSE'
  | 'MEDIA_NEXT'
  | 'MEDIA_PREVIOUS'
  | 'MEDIA_STOP'
  | 'WAKEUP';

export interface AndroidAdbDeviceInfo {
  serial: string;
  state: 'device' | 'unauthorized' | 'offline' | 'unknown';
  transport: 'usb' | 'wireless';
  model: string | null;
  product: string | null;
}

export interface AndroidAdbStatus {
  adbAvailable: boolean;
  adbPath: string | null;
  connected: boolean;
  activeSerial: string | null;
  deviceModel: string | null;
  transport: 'usb' | 'wireless' | null;
  resolution: { width: number; height: number } | null;
  devices: AndroidAdbDeviceInfo[];
  lastError: string | null;
  checkedAt: string;
}

export type PhoneControlNextStep = 'install_and_pair' | 'open_phone_app' | 'accessibility' | null;

export interface PhoneControlStatus {
  paired: boolean;
  pairedCount: number;
  adbConnected: boolean;
  bridgeRegistered: boolean;
  bridgeReachable: boolean;
  accessibility: boolean;
  ready: boolean;
  activeApp: string | null;
  screenOn?: boolean;
  locked?: boolean;
  wsConnected?: boolean;
  nextStep: PhoneControlNextStep;
  message: string;
}

export interface ControlTargetState {
  activeTarget: ControlTarget;
  swappedAt: string;
  swappedBy: 'pc' | 'phone' | 'system';
  androidConnected: boolean;
  androidDeviceModel: string | null;
  phoneControl?: PhoneControlStatus;
}

export interface AndroidPhoneActionInput {
  action:
    | 'tap'
    | 'long_press'
    | 'swipe'
    | 'scroll'
    | 'type'
    | 'key'
    | 'launch_app'
    | 'open_url'
    | 'wake'
    | 'clipboard_read'
    | 'clipboard_write'
    | 'list_apps';
  /** Normalized 0..1000 horizontal coordinate */
  x?: number;
  /** Normalized 0..1000 vertical coordinate */
  y?: number;
  /** Normalized 0..1000 swipe end horizontal coordinate */
  toX?: number;
  /** Normalized 0..1000 swipe end vertical coordinate */
  toY?: number;
  direction?: 'up' | 'down' | 'left' | 'right';
  durationMs?: number;
  text?: string;
  url?: string;
  browser?: string;
  pressEnter?: boolean;
  append?: boolean;
  key?: AndroidPhoneKey;
  packageName?: string;
}

export interface AndroidPhoneActionResult {
  ok: boolean;
  action: AndroidPhoneActionInput['action'];
  summary: string;
  serial?: string;
  data?: Record<string, unknown>;
  error?: string;
}

export interface RemotePairingPublicState {
  enabled: boolean;
  bridgePort: number;
  bridgeListening: boolean;
  bridgeError: string | null;
  selectedHost: string;
  interfaces: RemoteLanInterface[];
  pairingCode: string | null;
  pairingExpiresAt: string | null;
  pairingUrl: string | null;
  qrSvg: string | null;
  devices: PairedRemoteDevice[];
  tailscale?: TailscaleStatusInfo;
  tunnel?: CloudflareTunnelStatus;
  controlTarget?: ControlTargetState;
  androidBridge?: AndroidAdbStatus;
  phoneControl?: PhoneControlStatus;
  updatedAt: string;
}

export type LocalAsrModelId =
  | 'whisper-tiny-en'
  | 'whisper-base-en'
  | 'whisper-tiny-multi';

export type LocalAsrModelStatus =
  | 'not_installed'
  | 'downloading'
  | 'installed'
  | 'error';

export interface LocalAsrModelInfo {
  id: LocalAsrModelId;
  name: string;
  language: string;
  sizeMb: number;
  description: string;
  status: LocalAsrModelStatus;
  progressPercent: number;
  bytesDownloaded: number;
  totalBytes: number;
  localPath?: string;
  error?: string | null;
}

export interface LocalAsrState {
  modelsDir: string;
  selectedModelId: LocalAsrModelId;
  activeDownloadId: LocalAsrModelId | null;
  nativeEngineAvailable: boolean;
  nativeEngineBinary: string | null;
  models: LocalAsrModelInfo[];
  updatedAt: string;
}

export type LiveThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';

export type LiveVoiceQuotaTier = 'free' | 'billed';

export interface LiveVoiceQuotaSnapshot {
  dateKey: string;
  tier: LiveVoiceQuotaTier;
  activeModel: string;
  dailyMinuteLimit: number;
  dailySessionLimit: number;
  usedMinutes: number;
  remainingMinutes: number;
  sessionsToday: number;
  usedPercent: number;
  remainingPercent: number;
  modelExhausted: boolean;
  cooldownRemainingSec: number;
  status: 'ok' | 'low' | 'exhausted';
  statusLabel: string;
  lastError: string | null;
  updatedAt: string;
}

export interface VoiceSettings {
  defaultMode: 'ptt' | 'live';
  liveModel: string;
  idleTimeoutSec: number;
  voiceName: string;
  liveScreenEnabled?: boolean;
  liveScreenResolution?: LiveScreenResolution;
  liveScreenDiffThreshold?: number;
  liveToolControl?: boolean;
  liveAutoDelegate?: boolean;
  liveOutputMuted?: boolean;
  liveThinkingLevel?: LiveThinkingLevel;
  liveGoogleSearch?: boolean;
  liveProactiveVideo?: boolean;
  liveHistorySeeding?: boolean;
  localAsrEnabled?: boolean;
  localAsrModelId?: LocalAsrModelId;
  localAsrAutoExecute?: boolean;
}

export type CustomAutomationStepKind =
  | 'phone_tap_shortcut'
  | 'phone_launch_app'
  | 'phone_open_url'
  | 'phone_tap'
  | 'phone_type'
  | 'phone_key'
  | 'phone_scroll'
  | 'phone_media'
  | 'pc_launch_app'
  | 'pc_open_url'
  | 'pc_hotkey'
  | 'pc_command'
  | 'pc_media'
  | 'wait';

export interface CustomAutomationStep {
  id: string;
  kind: CustomAutomationStepKind;
  value?: string;
  url?: string;
  browser?: string;
  fallbackUrl?: string;
  x?: number;
  y?: number;
  direction?: 'up' | 'down' | 'left' | 'right';
  waitMs?: number;
  pressEnter?: boolean;
}

export interface CustomAutomation {
  id: string;
  name: string;
  enabled: boolean;
  triggers: string[];
  steps: CustomAutomationStep[];
}

export interface UpdatePreferences {
  channel: 'stable' | 'beta';
  launchAtStartup: boolean;
  autoCheckOnStartup?: boolean;
  autoInstallUpdates?: boolean;
}

export interface WorkerSettings {
  provider: WorkerProvider;
  geminiModel: string;
  fastVerifierModel: string;
  openaiBaseUrl: string;
  openaiModel: string;
  ollamaBaseUrl: string;
  ollamaModel: string;
  hostMode: HostOperatingMode;
  safetyPolicy: SafetyPolicy;
  calmPreClickGuard: boolean;
  excludeOverlayFromCapture: boolean;
  noVision: boolean;
  smartVisionDelta: boolean;
  autoObserveScreen: boolean;
  localScreenBufferEnabled: boolean;
  localScreenBufferMaxFrames: number;
  coSupportCursor: boolean;
  autoCompactSessions: boolean;
  /** When true (default), each new independent task starts with a fresh isolated model context. */
  freshSessionPerTask?: boolean;
  /** Optional synced UI appearance theme shared between desktop console, floating capsule, and paired phone. */
  uiTheme?: 'light' | 'dark';
    hardStopped: boolean;
    maxSteps: number;
    /** When false, the run_plan tool is still advertised but returns a disabled result. */
    planToolEnabled?: boolean;
  allowedLocalhostPorts: number[];
  customAutomations?: CustomAutomation[];
  voice: VoiceSettings;
  updates: UpdatePreferences;
  keyStatus: {
    geminiConfigured: boolean;
    openaiConfigured: boolean;
    mcpTokenConfigured: boolean;
    visionForcedDisabledByEnv: boolean;
  };
}

export interface UpdateState {
  currentVersion: string;
  latestVersion: string | null;
  status:
    | 'idle'
    | 'checking'
    | 'available'
    | 'not-available'
    | 'downloading'
    | 'downloaded'
    | 'deferred_busy'
    | 'error';
  progressPercent: number;
  releaseNotes: string;
  releaseUrl: string;
  checkedAt: string | null;
  error: string | null;
}

export interface SessionContextStats {
  estimatedTokens: number;
  budgetTokens: number;
  utilizationPercent: number;
  compactedTurns: number;
  activeTurns: number;
  savedTokens: number;
  hasSummary: boolean;
  lastAutoCompactedAt?: string | null;
}

export interface ChatSessionSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  preview: string;
  rollingSummary: string;
  contextStats: SessionContextStats;
}

export interface ConsoleBootstrapState {
  version: string;
  environment: RuntimeMode;
  platform: string;
  httpPort: number;
  mcpHttpUrl: string;
  repoUrl: string;
  arbiter: ArbiterState;
  settings: WorkerSettings;
  providers: ProvidersPublicState;
  servers: BackgroundServerInfo[];
  lastSnapshot: DesktopSnapshot | null;
  lastCompiledUi: CompiledUiSnapshot | null;
  lastVerification: VerificationOutcome | null;
  auditLogs: AuditLogEntry[];
  messages: ChatStreamItem[];
  activeSessionId: string;
  sessions: ChatSessionSummary[];
  recentActions: LiveActionStep[];
  lastAiCursor?: AiCursorEvent | null;
  updateState: UpdateState;
  localAsr: LocalAsrState;
  visionStats: VisionSavingsStats;
  controlTarget?: ControlTargetState;
  androidBridge?: AndroidAdbStatus;
  phoneControl?: PhoneControlStatus;
  liveQuota?: LiveVoiceQuotaSnapshot;
}

export type McpHostId = 'codex' | 'claude' | 'antigravity' | 'cursor';

export interface McpHostInstallStatus {
  host: McpHostId;
  label: string;
  format: 'toml' | 'json';
  configPath: string;
  fileExists: boolean;
  directoryExists: boolean;
  installed: boolean;
  backupExists: boolean;
  previewSnippet: string;
  error?: string;
}

export interface SystemDoctorCheck {
  id: string;
  name: string;
  status: 'ok' | 'warn' | 'fail';
  detail: string;
  fix?: string;
}

export interface SystemDoctorReport {
  ok: boolean;
  version: string;
  environment: RuntimeMode;
  platform: string;
  generatedAt: string;
  checks: SystemDoctorCheck[];
}

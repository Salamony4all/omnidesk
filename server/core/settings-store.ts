import fs from 'node:fs';
import {
  migrateLegacyCustomAutomations,
  sanitizeCustomAutomations,
} from '../../shared/custom-automations.ts';
import type { WorkerSettings } from '../../shared/types.ts';
import { ensureDataDir, safeResolveInside } from './env-sanitizer.ts';

type PersistedSettings = Omit<WorkerSettings, 'keyStatus'>;

const DEFAULT_PERSISTED_SETTINGS: PersistedSettings = {
  provider: 'gemini',
  geminiModel: 'gemini-4-hydrogen',
  fastVerifierModel: '',
  openaiBaseUrl: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
  openaiModel: 'gpt-4.1-mini',
  ollamaBaseUrl: process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434',
  ollamaModel: 'qwen3-vl',
  hostMode: 'direct',
  safetyPolicy: 'confirm_risky',
  calmPreClickGuard: true,
  excludeOverlayFromCapture: true,
  noVision: false,
  smartVisionDelta: true,
  autoObserveScreen: true,
  localScreenBufferEnabled: false,
  localScreenBufferMaxFrames: 4,
  coSupportCursor: true,
  autoCompactSessions: true,
  freshSessionPerTask: true,
  hardStopped: false,
    maxSteps: 50,
    planToolEnabled: true,
  allowedLocalhostPorts: [3000, 3840, 4173, 5173, 8000, 8080, 9222],
  customAutomations: [],
  voice: {
    defaultMode: 'live',
    liveModel: 'gemini-live-1',
    idleTimeoutSec: 60,
    voiceName: 'Zephyr',
    liveScreenEnabled: false,
    liveScreenResolution: 'low',
    liveScreenDiffThreshold: 0.025,
    liveToolControl: true,
    liveAutoDelegate: false,
    liveOutputMuted: false,
    liveThinkingLevel: 'minimal',
    liveGoogleSearch: true,
    liveProactiveVideo: false,
    liveHistorySeeding: true,
    localAsrEnabled: false,
    localAsrModelId: 'whisper-tiny-en',
    localAsrAutoExecute: true,
  },
  updates: {
    channel: 'stable',
    launchAtStartup: false,
    autoCheckOnStartup: true,
    autoInstallUpdates: true,
  },
};

export class SettingsStore {
  private readonly filePath: string;
  private persisted: PersistedSettings;

  constructor(dataDir?: string) {
    const dir = ensureDataDir(dataDir);
    this.filePath = safeResolveInside(dir, 'settings.json');
    this.persisted = this.load();
  }

  get(): WorkerSettings {
    const visionForcedDisabledByEnv = process.env.OMNIDESK_DISABLE_VISION === '1';
    return {
      ...this.persisted,
      fastVerifierModel:
        typeof this.persisted.fastVerifierModel === 'string'
          ? this.persisted.fastVerifierModel.trim()
          : '',
      calmPreClickGuard: this.persisted.calmPreClickGuard !== false,
      excludeOverlayFromCapture: this.persisted.excludeOverlayFromCapture !== false,
      noVision: visionForcedDisabledByEnv || Boolean(this.persisted.noVision),
      smartVisionDelta: this.persisted.smartVisionDelta !== false,
      autoObserveScreen: this.persisted.autoObserveScreen !== false,
      localScreenBufferEnabled:
        !visionForcedDisabledByEnv &&
        !this.persisted.noVision &&
        Boolean(this.persisted.localScreenBufferEnabled),
      localScreenBufferMaxFrames: Math.min(
        Math.max(Math.round(Number(this.persisted.localScreenBufferMaxFrames) || 4), 2),
        8,
      ),
      coSupportCursor: this.persisted.coSupportCursor !== false,
      autoCompactSessions: this.persisted.autoCompactSessions !== false,
      freshSessionPerTask: this.persisted.freshSessionPerTask !== false,
      ...(this.persisted.uiTheme === 'light' || this.persisted.uiTheme === 'dark'
        ? { uiTheme: this.persisted.uiTheme }
        : {}),
      hardStopped: Boolean(this.persisted.hardStopped),
      planToolEnabled: this.persisted.planToolEnabled !== false,
      allowedLocalhostPorts: [...this.persisted.allowedLocalhostPorts],
      customAutomations: sanitizeCustomAutomations(this.persisted.customAutomations ?? []),
      voice: {
        ...this.persisted.voice,
        liveAutoDelegate: Boolean(this.persisted.voice.liveAutoDelegate),
        liveThinkingLevel:
          this.persisted.voice.liveThinkingLevel === 'low' ||
          this.persisted.voice.liveThinkingLevel === 'medium' ||
          this.persisted.voice.liveThinkingLevel === 'high'
            ? this.persisted.voice.liveThinkingLevel
            : 'minimal',
        liveGoogleSearch: this.persisted.voice.liveGoogleSearch !== false,
        liveProactiveVideo: Boolean(this.persisted.voice.liveProactiveVideo),
        liveHistorySeeding: this.persisted.voice.liveHistorySeeding !== false,
      },
      updates: {
        ...this.persisted.updates,
        autoCheckOnStartup: this.persisted.updates.autoCheckOnStartup !== false,
        autoInstallUpdates: this.persisted.updates.autoInstallUpdates !== false,
      },
      keyStatus: {
        geminiConfigured: Boolean(
          process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY',
        ),
        openaiConfigured: Boolean(process.env.OPENAI_API_KEY),
        mcpTokenConfigured: Boolean(process.env.OMNIDESK_MCP_TOKEN),
        visionForcedDisabledByEnv,
      },
    };
  }

  update(patch: Partial<PersistedSettings>): WorkerSettings {
    const next: PersistedSettings = {
      ...this.persisted,
      ...patch,
      voice: {
        ...this.persisted.voice,
        ...(patch.voice ?? {}),
      },
      updates: {
        ...this.persisted.updates,
        ...(patch.updates ?? {}),
      },
    };

    // Validate bounds (0 = Unlimited, guarded by infinite-loop detector up to 200)
    const parsedMaxSteps = Number(next.maxSteps);
    next.maxSteps =
      Number.isFinite(parsedMaxSteps) && parsedMaxSteps === 0
        ? 0
        : Math.min(Math.max(Math.round(parsedMaxSteps) || 50, 1), 200);
    next.smartVisionDelta = next.smartVisionDelta !== false;
        next.calmPreClickGuard = next.calmPreClickGuard !== false;
        next.excludeOverlayFromCapture = next.excludeOverlayFromCapture !== false;
        next.planToolEnabled = next.planToolEnabled !== false;
        next.freshSessionPerTask = next.freshSessionPerTask !== false;
        if (next.uiTheme !== 'light' && next.uiTheme !== 'dark') {
          delete next.uiTheme;
        }
    next.fastVerifierModel =
      typeof next.fastVerifierModel === 'string'
        ? next.fastVerifierModel
            .trim()
            .replace(/[^A-Za-z0-9._:/-]/g, '')
            .slice(0, 120)
        : '';
    if (
      next.safetyPolicy !== 'full' &&
      next.safetyPolicy !== 'confirm_risky' &&
      next.safetyPolicy !== 'guide' &&
      next.safetyPolicy !== 'dry_run' &&
      next.safetyPolicy !== 'read_only'
    ) {
      next.safetyPolicy = 'confirm_risky';
    }
    next.localScreenBufferEnabled = !next.noVision && Boolean(next.localScreenBufferEnabled);
    const parsedBufFrames = Number(next.localScreenBufferMaxFrames);
    next.localScreenBufferMaxFrames = Number.isFinite(parsedBufFrames)
      ? Math.min(Math.max(Math.round(parsedBufFrames), 2), 8)
      : 4;
    const rawLiveModel =
      typeof next.voice.liveModel === 'string'
        ? next.voice.liveModel
            .trim()
            .replace(/[^A-Za-z0-9._:/-]/g, '')
            .slice(0, 120)
        : '';
    next.voice.liveModel =
      !rawLiveModel || rawLiveModel === 'gemini-3.8-live' ? 'gemini-4-live' : rawLiveModel;
    next.voice.idleTimeoutSec = Math.min(
      Math.max(Number(next.voice.idleTimeoutSec) || 60, 15),
      600,
    );
    next.voice.liveScreenEnabled = Boolean(next.voice.liveScreenEnabled);
    next.voice.liveScreenResolution =
      next.voice.liveScreenResolution === 'high' ? 'high' : 'low';
    const rawDiff = Number(next.voice.liveScreenDiffThreshold);
    next.voice.liveScreenDiffThreshold = Number.isFinite(rawDiff)
      ? Math.min(Math.max(Number(rawDiff.toFixed(3)), 0.005), 0.25)
      : 0.025;
    next.voice.liveToolControl = next.voice.liveToolControl !== false;
    next.voice.liveAutoDelegate = Boolean(next.voice.liveAutoDelegate);
    next.voice.liveOutputMuted = Boolean(next.voice.liveOutputMuted);
    next.voice.liveThinkingLevel =
      next.voice.liveThinkingLevel === 'low' ||
      next.voice.liveThinkingLevel === 'medium' ||
      next.voice.liveThinkingLevel === 'high'
        ? next.voice.liveThinkingLevel
        : 'minimal';
    next.voice.liveGoogleSearch = next.voice.liveGoogleSearch !== false;
    next.voice.liveProactiveVideo = Boolean(next.voice.liveProactiveVideo);
    next.voice.liveHistorySeeding = next.voice.liveHistorySeeding !== false;
    next.voice.localAsrEnabled = Boolean(next.voice.localAsrEnabled);
    next.voice.localAsrAutoExecute = next.voice.localAsrAutoExecute !== false;
    if (
      next.voice.localAsrModelId !== 'whisper-tiny-en' &&
      next.voice.localAsrModelId !== 'whisper-base-en' &&
      next.voice.localAsrModelId !== 'whisper-tiny-multi'
    ) {
      next.voice.localAsrModelId = 'whisper-tiny-en';
    }
    if (Array.isArray(next.allowedLocalhostPorts)) {
      next.allowedLocalhostPorts = next.allowedLocalhostPorts
        .map((p) => Number(p))
        .filter((p) => Number.isInteger(p) && p >= 1 && p <= 65535);
    }
    if (patch.customAutomations !== undefined) {
      next.customAutomations = sanitizeCustomAutomations(patch.customAutomations);
    } else {
      next.customAutomations = sanitizeCustomAutomations(this.persisted.customAutomations ?? []);
    }

    next.updates.autoCheckOnStartup = next.updates.autoCheckOnStartup !== false;
    next.updates.autoInstallUpdates = next.updates.autoInstallUpdates !== false;
    next.updates.launchAtStartup = Boolean(next.updates.launchAtStartup);
    next.updates.channel = next.updates.channel === 'beta' ? 'beta' : 'stable';

    this.persisted = next;
    this.save();
    return this.get();
  }

  private load(): PersistedSettings {
    try {
      if (!fs.existsSync(this.filePath)) {
        const fresh = structuredClone(DEFAULT_PERSISTED_SETTINGS) as PersistedSettings & {
          customAutomationsMigratedV2?: boolean;
          voice: PersistedSettings['voice'] & {
            muteDefaultMigrated?: boolean;
            voiceActivationMigratedV3?: boolean;
          };
        };
        fresh.customAutomationsMigratedV2 = true;
        fresh.voice.muteDefaultMigrated = true;
        fresh.voice.voiceActivationMigratedV3 = true;
        return fresh;
      }
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      const needsVoiceActivationMigration = raw?.voice?.voiceActivationMigratedV3 !== true;
      const needsAutomationsMigration = raw?.customAutomationsMigratedV2 !== true;
      const sanitizedAutos = sanitizeCustomAutomations(raw?.customAutomations ?? []);
      const migratedAutos = needsAutomationsMigration
        ? migrateLegacyCustomAutomations(sanitizedAutos)
        : { automations: sanitizedAutos, changed: false };
      const existingLiveModel =
        typeof raw?.voice?.liveModel === 'string' ? raw.voice.liveModel.trim() : '';
      const upgradedLiveModel =
        !existingLiveModel ||
        existingLiveModel === 'gemini-3.8-live' ||
        existingLiveModel === 'gemini-4-live'
          ? 'gemini-live-1'
          : existingLiveModel;
      const merged = {
        ...DEFAULT_PERSISTED_SETTINGS,
        ...raw,
        customAutomationsMigratedV2: true,
        customAutomations: migratedAutos.automations,
        voice: {
          ...DEFAULT_PERSISTED_SETTINGS.voice,
          ...(raw.voice ?? {}),
          ...(needsVoiceActivationMigration
            ? {
                defaultMode: 'live' as const,
                liveOutputMuted: false,
                liveModel: upgradedLiveModel,
              }
            : {}),
          muteDefaultMigrated: true,
          voiceActivationMigratedV3: true,
        },
        updates: {
          ...DEFAULT_PERSISTED_SETTINGS.updates,
          ...(raw.updates ?? {}),
        },
      } as PersistedSettings;
      if (needsVoiceActivationMigration || needsAutomationsMigration) {
        try {
          fs.writeFileSync(this.filePath, JSON.stringify(merged, null, 2), 'utf8');
        } catch {
          // Ignore write failures in read-only environments
        }
      }
      return merged;
    } catch {
      return structuredClone(DEFAULT_PERSISTED_SETTINGS);
    }
  }

  private save(): void {
    try {
      fs.writeFileSync(
        this.filePath,
        JSON.stringify(
          {
            ...this.persisted,
            customAutomationsMigratedV2: true,
            voice: { ...this.persisted.voice, muteDefaultMigrated: true },
          },
          null,
          2,
        ),
        'utf8',
      );
    } catch {
      // Ignore write failures in read-only environments
    }
  }
}

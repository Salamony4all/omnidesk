import fs from 'node:fs';
import type { WorkerSettings } from '../../shared/types.ts';
import { ensureDataDir, safeResolveInside } from './env-sanitizer.ts';

type PersistedSettings = Omit<WorkerSettings, 'keyStatus'>;

const DEFAULT_PERSISTED_SETTINGS: PersistedSettings = {
  provider: 'gemini',
  geminiModel: 'gemini-4-hydrogen',
  openaiBaseUrl: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
  openaiModel: 'gpt-4.1-mini',
  ollamaBaseUrl: process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434',
  ollamaModel: 'qwen3-vl',
  hostMode: 'direct',
  safetyPolicy: 'confirm_risky',
  noVision: false,
  smartVisionDelta: true,
  autoObserveScreen: true,
  localScreenBufferEnabled: false,
  localScreenBufferMaxFrames: 4,
  coSupportCursor: true,
  autoCompactSessions: true,
  hardStopped: false,
  maxSteps: 50,
  allowedLocalhostPorts: [3000, 3840, 4173, 5173, 8000, 8080, 9222],
  voice: {
    defaultMode: 'live',
    liveModel: 'gemini-4-live',
    idleTimeoutSec: 60,
    voiceName: 'Zephyr',
    liveScreenEnabled: false,
    liveScreenResolution: 'low',
    liveScreenDiffThreshold: 0.025,
    liveToolControl: true,
    liveOutputMuted: true,
    localAsrEnabled: false,
    localAsrModelId: 'whisper-tiny-en',
    localAsrAutoExecute: true,
  },
  updates: {
    channel: 'stable',
    launchAtStartup: false,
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
      hardStopped: Boolean(this.persisted.hardStopped),
      allowedLocalhostPorts: [...this.persisted.allowedLocalhostPorts],
      voice: { ...this.persisted.voice },
      updates: { ...this.persisted.updates },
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
    next.localScreenBufferEnabled = !next.noVision && Boolean(next.localScreenBufferEnabled);
    const parsedBufFrames = Number(next.localScreenBufferMaxFrames);
    next.localScreenBufferMaxFrames = Number.isFinite(parsedBufFrames)
      ? Math.min(Math.max(Math.round(parsedBufFrames), 2), 8)
      : 4;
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
    next.voice.liveOutputMuted = Boolean(next.voice.liveOutputMuted);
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

    this.persisted = next;
    this.save();
    return this.get();
  }

  private load(): PersistedSettings {
    try {
      if (!fs.existsSync(this.filePath)) {
        return structuredClone(DEFAULT_PERSISTED_SETTINGS);
      }
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      const needsMuteDefaultMigration = raw?.voice?.muteDefaultMigrated !== true;
      const merged: PersistedSettings = {
        ...DEFAULT_PERSISTED_SETTINGS,
        ...raw,
        voice: {
          ...DEFAULT_PERSISTED_SETTINGS.voice,
          ...(raw.voice ?? {}),
          ...(needsMuteDefaultMigration
            ? {
                defaultMode: 'live' as const,
                liveOutputMuted: true,
              }
            : {}),
        },
        updates: {
          ...DEFAULT_PERSISTED_SETTINGS.updates,
          ...(raw.updates ?? {}),
        },
      };
      if (needsMuteDefaultMigration) {
        try {
          fs.writeFileSync(
            this.filePath,
            JSON.stringify(
              {
                ...merged,
                voice: { ...merged.voice, muteDefaultMigrated: true },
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

import fs from 'node:fs';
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
import type { LiveVoiceQuotaSnapshot, LiveVoiceQuotaTier } from '../../shared/types.ts';
import { ensureDataDir, safeResolveInside } from './env-sanitizer.ts';

export class LiveQuotaStore {
  private readonly filePath: string;
  private state: LiveVoiceQuotaState;

  constructor(dataDir?: string) {
    const dir = ensureDataDir(dataDir);
    this.filePath = safeResolveInside(dir, 'live-quota.json');
    this.state = this.load();
  }

  private load(): LiveVoiceQuotaState {
    try {
      if (!fs.existsSync(this.filePath)) {
        return createDefaultLiveQuotaState(Date.now(), 'free');
      }
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      return normalizeLiveQuotaState(raw);
    } catch {
      return createDefaultLiveQuotaState(Date.now(), 'free');
    }
  }

  private save(): void {
    try {
      fs.writeFileSync(this.filePath, JSON.stringify(this.state, null, 2), 'utf8');
    } catch {
      // Ignore write failures in read-only environments
    }
  }

  syncTier(tier: LiveVoiceQuotaTier): void {
    if (this.state.tier !== tier) {
      this.state = { ...this.state, tier };
      this.save();
    }
  }

  getSnapshot(
    activeModel: string,
    tier?: LiveVoiceQuotaTier,
    now = Date.now(),
    fallbackCandidates?: readonly string[],
  ): LiveVoiceQuotaSnapshot {
    if (tier && this.state.tier !== tier) {
      this.state = { ...this.state, tier };
      this.save();
    }
    return getLiveQuotaSnapshot(this.state, activeModel, now, fallbackCandidates);
  }

  recordSessionStart(model: string, now = Date.now()): LiveVoiceQuotaSnapshot {
    this.state = recordLiveSessionStart(this.state, model, now);
    this.save();
    return getLiveQuotaSnapshot(this.state, model, now);
  }

  recordUsageSeconds(model: string, seconds: number, now = Date.now()): LiveVoiceQuotaSnapshot {
    this.state = recordLiveUsageSeconds(this.state, seconds, now);
    this.save();
    return getLiveQuotaSnapshot(this.state, model, now);
  }

  markExhausted(model: string, rawError: string, now = Date.now()): LiveVoiceQuotaSnapshot {
    this.state = markLiveModelQuotaExhausted(this.state, model, rawError, now);
    this.save();
    return getLiveQuotaSnapshot(this.state, model, now);
  }

  reset(activeModel: string, now = Date.now()): LiveVoiceQuotaSnapshot {
    this.state = resetLiveQuotaState(this.state, now);
    this.save();
    return getLiveQuotaSnapshot(this.state, activeModel, now);
  }

  selectAvailableModels(
    candidates: readonly string[],
    now = Date.now(),
  ): { available: string[]; skippedExhausted: string[]; allExhausted: boolean } {
    return selectAvailableLiveModels(this.state, candidates, now);
  }
}

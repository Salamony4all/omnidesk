import crypto from 'node:crypto';
import type { VisionSavingsStats } from '../../shared/types.ts';

/**
 * Computes a fast, deterministic 128-bit frame fingerprint over a base64
 * screenshot payload. Identical frames produce the exact same hash so the
 * agent loop and Phone Remote feed can skip redundant uploads cleanly.
 */
export function computeFrameHash(base64Payload: string): string {
  if (!base64Payload) return '';
  return crypto.createHash('sha256').update(base64Payload, 'utf8').digest('hex').slice(0, 24);
}

/**
 * Estimates raw image byte size from a base64 string (without allocating a Buffer).
 */
export function estimateBase64Bytes(base64Payload: string): number {
  if (!base64Payload) return 0;
  const padding = base64Payload.endsWith('==') ? 2 : base64Payload.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64Payload.length * 3) / 4) - padding);
}

/**
 * Conservative multimodal vision token estimate for a desktop screenshot
 * (typical 1024–1280px JPEG/PNG is ~258 tokens on Gemini low-res tiles up to
 * ~1,100 tokens on Claude/OpenAI tiled high-res vision; we use a calibrated
 * byte-scaled estimate between 258 and 1,100 tokens).
 */
export function estimateVisionTokensForImage(base64Bytes: number): number {
  if (base64Bytes <= 128) return 0;
  if (base64Bytes <= 25_000) return 258;
  if (base64Bytes <= 80_000) return 516;
  if (base64Bytes <= 180_000) return 768;
  return 1024;
}

export interface VisionUploadDecision {
  shouldUpload: boolean;
  frameHash: string;
  imageBytes: number;
  savedBytes: number;
  savedTokens: number;
  reason: 'initial_or_changed' | 'unchanged_frame' | 'dedup_disabled' | 'empty';
}

/**
 * Session-scoped vision delta tracker used across multi-step desktop agent
 * loops and Phone Remote screen feeds. Tracks consecutive frame hashes and
 * computes real deduplication savings.
 */
export class VisionDeltaTracker {
  private stats: VisionSavingsStats = {
    framesEvaluated: 0,
    framesUploaded: 0,
    framesDeduplicated: 0,
    bytesSaved: 0,
    estimatedTokensSaved: 0,
    cacheHits: 0,
  };

  getStats(): VisionSavingsStats {
    return { ...this.stats };
  }

  recordCacheHit(savedBytes = 0): void {
    this.stats.cacheHits += 1;
    if (savedBytes > 0) {
      this.stats.bytesSaved += savedBytes;
    }
  }

  reset(): void {
    this.stats = {
      framesEvaluated: 0,
      framesUploaded: 0,
      framesDeduplicated: 0,
      bytesSaved: 0,
      estimatedTokensSaved: 0,
      cacheHits: 0,
    };
  }

  /**
   * Decides whether a candidate post-action screenshot should be uploaded to
   * the VLM or skipped because the screen pixels did not change from
   * `previousHash`.
   */
  evaluateStepFrame(params: {
    base64: string | null | undefined;
    previousHash: string | null;
    enabled: boolean;
    forceUpload?: boolean;
  }): VisionUploadDecision {
    const payload = params.base64 ?? '';
    if (!payload) {
      return {
        shouldUpload: false,
        frameHash: '',
        imageBytes: 0,
        savedBytes: 0,
        savedTokens: 0,
        reason: 'empty',
      };
    }

    const frameHash = computeFrameHash(payload);
    const imageBytes = estimateBase64Bytes(payload);
    this.stats.framesEvaluated += 1;

    if (!params.enabled || params.forceUpload) {
      this.stats.framesUploaded += 1;
      return {
        shouldUpload: true,
        frameHash,
        imageBytes,
        savedBytes: 0,
        savedTokens: 0,
        reason: params.enabled ? 'initial_or_changed' : 'dedup_disabled',
      };
    }

    if (params.previousHash && params.previousHash === frameHash) {
      const savedTokens = estimateVisionTokensForImage(imageBytes);
      this.stats.framesDeduplicated += 1;
      this.stats.bytesSaved += imageBytes;
      this.stats.estimatedTokensSaved += savedTokens;
      return {
        shouldUpload: false,
        frameHash,
        imageBytes,
        savedBytes: imageBytes,
        savedTokens,
        reason: 'unchanged_frame',
      };
    }

    this.stats.framesUploaded += 1;
    return {
      shouldUpload: true,
      frameHash,
      imageBytes,
      savedBytes: 0,
      savedTokens: 0,
      reason: 'initial_or_changed',
    };
  }
}

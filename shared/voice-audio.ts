/**
 * Pure audio resampling & voice activity detection (VAD) utilities for Gemini Live
 * across Android WebViews and desktop browsers (where AudioContext often ignores
 * a requested 16kHz sample rate and runs at 44.1kHz or 48kHz).
 */

export const GEMINI_LIVE_INPUT_SAMPLE_RATE = 16_000;

/**
 * Computes normalized RMS loudness in [0, 1] from mono Float32 PCM samples.
 */
export function computeSpeechRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i];
    sum += s * s;
  }
  return Math.min(1, Math.sqrt(sum / samples.length) * 4.5);
}

/**
 * Downsamples (or copies) mono Float32 samples from any native hardware sample rate
 * (e.g. 48000Hz / 44100Hz on Android/Windows) into 16kHz signed 16-bit PCM.
 */
export function downsampleFloat32ToPcm16(
  samples: Float32Array,
  inputSampleRate: number,
  targetSampleRate = GEMINI_LIVE_INPUT_SAMPLE_RATE,
): Int16Array {
  if (samples.length === 0) return new Int16Array(0);
  const safeInRate = Number.isFinite(inputSampleRate) && inputSampleRate > 0 ? inputSampleRate : targetSampleRate;
  const safeOutRate = Number.isFinite(targetSampleRate) && targetSampleRate > 0 ? targetSampleRate : GEMINI_LIVE_INPUT_SAMPLE_RATE;

  if (Math.abs(safeInRate - safeOutRate) < 1) {
    const out = new Int16Array(samples.length);
    for (let i = 0; i < samples.length; i += 1) {
      const clamped = Math.max(-1, Math.min(1, samples[i]));
      out[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    }
    return out;
  }

  const ratio = safeInRate / safeOutRate;
  const outLength = Math.max(1, Math.floor(samples.length / ratio));
  const out = new Int16Array(outLength);

  for (let i = 0; i < outLength; i += 1) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const nextIdx = Math.min(samples.length - 1, idx + 1);
    const frac = pos - idx;
    // Average across the bin when downsampling by >=2x to reduce aliasing, else linear interpolate
    let sample: number;
    if (ratio >= 2) {
      const end = Math.min(samples.length, Math.floor((i + 1) * ratio));
      let acc = 0;
      let count = 0;
      for (let j = idx; j < end; j += 1) {
        acc += samples[j];
        count += 1;
      }
      sample = count > 0 ? acc / count : samples[idx];
    } else {
      sample = samples[idx] * (1 - frac) + samples[nextIdx] * frac;
    }
    const clamped = Math.max(-1, Math.min(1, sample));
    out[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
  }
  return out;
}

export function int16ToBase64(pcm16: Int16Array): string {
  const bytes = new Uint8Array(pcm16.buffer, pcm16.byteOffset, pcm16.byteLength);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Generates a silent 16-bit PCM base64 frame so echo-gated or muted mic ticks
 * preserve continuous stream timing without sending loudspeaker bleed to VAD.
 */
export function createSilentPcm16Base64(sampleCount = 1600): string {
  const safeCount = Math.max(1, Math.min(16_000, Math.round(sampleCount)));
  return int16ToBase64(new Int16Array(safeCount));
}

export interface SpeakerEchoGateOptions {
  /** Keep gating briefly after AI playback stops to absorb room/speaker reverb. Default 240ms. */
  tailMs?: number;
  /** Minimum close-talk RMS level required to barge in over active AI speech. Default 0.30. */
  bargeInThreshold?: number;
  /** Consecutive loud frames required to confirm real user barge-in. Default 3. */
  bargeInFrames?: number;
}

/**
 * Playback-clock-aware acoustic echo gate.
 * Suppresses loudspeaker bleed into the microphone while AI speech is actively
 * playing (plus a short reverb tail), while still letting sustained close-talk
 * human barge-in break through immediately.
 */
export class SpeakerEchoGate {
  private readonly tailMs: number;
  private readonly bargeInThreshold: number;
  private readonly bargeInFrames: number;
  private lastAiAudioAtMs = 0;
  private bargeInCount = 0;
  private bargedIn = false;

  constructor(options: SpeakerEchoGateOptions = {}) {
    this.tailMs = Math.max(0, Math.round(options.tailMs ?? 240));
    this.bargeInThreshold = options.bargeInThreshold ?? 0.3;
    this.bargeInFrames = Math.max(1, Math.round(options.bargeInFrames ?? 3));
  }

  reset(): void {
    this.lastAiAudioAtMs = 0;
    this.bargeInCount = 0;
    this.bargedIn = false;
  }

  shouldForwardMicFrame(params: {
    micLevel: number;
    aiPlaying: boolean;
    aiLevel?: number;
    nowMs: number;
  }): { forward: boolean; bargedIn: boolean } {
    const mic = Math.max(0, Math.min(1, Number.isFinite(params.micLevel) ? params.micLevel : 0));
    const ai = Math.max(0, Math.min(1, Number.isFinite(params.aiLevel ?? 0) ? (params.aiLevel ?? 0) : 0));

    if (params.aiPlaying) {
      this.lastAiAudioAtMs = params.nowMs;
    }

    const inEchoWindow =
      params.aiPlaying || (this.lastAiAudioAtMs > 0 && params.nowMs - this.lastAiAudioAtMs < this.tailMs);

    if (!inEchoWindow) {
      this.bargeInCount = 0;
      this.bargedIn = false;
      return { forward: true, bargedIn: false };
    }

    if (this.bargedIn) {
      return { forward: true, bargedIn: true };
    }

    const threshold = Math.max(this.bargeInThreshold, Math.min(0.85, ai * 1.35));
    if (mic >= threshold) {
      this.bargeInCount += 1;
      if (this.bargeInCount >= this.bargeInFrames) {
        this.bargedIn = true;
        return { forward: true, bargedIn: true };
      }
    } else {
      this.bargeInCount = 0;
    }

    return { forward: false, bargedIn: false };
  }
}

export interface VoiceActivityGateOptions {
  /** Minimum absolute RMS level (0..1) required to trigger speech onset. Default 0.085. */
  minThreshold?: number;
  /** Multiplier above adaptive noise floor required to trigger onset. Default 2.4. */
  noiseMultiplier?: number;
  /** Consecutive frames above threshold needed to confirm speech (avoids tap/click false wakes). Default 2. */
  onsetFrames?: number;
  /** Silence duration in ms before returning to idle. Default 1200ms. */
  hangoverMs?: number;
}

export interface VoiceActivityUpdate {
  speaking: boolean;
  /** True on the exact transition from idle -> speaking (direct orb activation trigger). */
  justActivated: boolean;
  /** True on the exact transition from speaking -> idle after hangover. */
  justEnded: boolean;
  level: number;
  threshold: number;
}

/**
 * Adaptive Voice Activity Detection gate for hands-free speech-to-orb activation.
 */
export class VoiceActivityGate {
  private noiseFloor = 0.02;
  private aboveCount = 0;
  private speaking = false;
  private lastVoiceAt = 0;
  private readonly minThreshold: number;
  private readonly noiseMultiplier: number;
  private readonly onsetFrames: number;
  private readonly hangoverMs: number;

  constructor(options: VoiceActivityGateOptions = {}) {
    this.minThreshold = options.minThreshold ?? 0.085;
    this.noiseMultiplier = options.noiseMultiplier ?? 2.4;
    this.onsetFrames = Math.max(1, Math.round(options.onsetFrames ?? 2));
    this.hangoverMs = Math.max(200, Math.round(options.hangoverMs ?? 1200));
  }

  reset(): void {
    this.noiseFloor = 0.02;
    this.aboveCount = 0;
    this.speaking = false;
    this.lastVoiceAt = 0;
  }

  update(level: number, nowMs: number): VoiceActivityUpdate {
    const clampedLevel = Math.max(0, Math.min(1, Number.isFinite(level) ? level : 0));
    const threshold = Math.max(this.minThreshold, Math.min(0.45, this.noiseFloor * this.noiseMultiplier));

    let justActivated = false;
    let justEnded = false;

    if (clampedLevel >= threshold) {
      this.lastVoiceAt = nowMs;
      this.aboveCount += 1;
      if (!this.speaking && this.aboveCount >= this.onsetFrames) {
        this.speaking = true;
        justActivated = true;
      }
    } else {
      this.aboveCount = 0;
      if (!this.speaking) {
        // Slowly adapt ambient noise floor while idle
        this.noiseFloor = this.noiseFloor * 0.92 + clampedLevel * 0.08;
      } else if (nowMs - this.lastVoiceAt >= this.hangoverMs) {
        this.speaking = false;
        justEnded = true;
      }
    }

    return {
      speaking: this.speaking,
      justActivated,
      justEnded,
      level: clampedLevel,
      threshold,
    };
  }
}

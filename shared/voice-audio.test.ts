import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GEMINI_LIVE_INPUT_SAMPLE_RATE,
  computeSpeechRms,
  createSilentPcm16Base64,
  downsampleFloat32ToPcm16,
  int16ToBase64,
  SpeakerEchoGate,
  VoiceActivityGate,
} from './voice-audio.ts';

test('downsampleFloat32ToPcm16 preserves 16kHz passthrough and clamps extremes', () => {
  const input = new Float32Array([0, 0.5, -0.5, 1.5, -1.5]);
  const out = downsampleFloat32ToPcm16(input, 16_000, GEMINI_LIVE_INPUT_SAMPLE_RATE);
  assert.equal(out.length, 5);
  assert.equal(out[0], 0);
  assert.ok(out[1] > 16000 && out[1] < 16500);
  assert.ok(out[2] < -16000 && out[2] > -16500);
  assert.equal(out[3], 32767);
  assert.equal(out[4], -32768);
});

test('downsampleFloat32ToPcm16 downsamples 48kHz and 44.1kHz to exact 16kHz ratios', () => {
  // 48kHz -> 16kHz (3:1 exact ratio)
  const samples48k = new Float32Array(4800);
  for (let i = 0; i < samples48k.length; i += 1) {
    samples48k[i] = Math.sin((2 * Math.PI * 440 * i) / 48_000) * 0.5;
  }
  const pcm48 = downsampleFloat32ToPcm16(samples48k, 48_000, 16_000);
  assert.equal(pcm48.length, 1600);
  const peak48 = Math.max(...Array.from(pcm48, (v) => Math.abs(v)));
  assert.ok(peak48 > 14_000 && peak48 < 17_000, `expected sine peak near 16383, got ${peak48}`);

  // 44.1kHz -> 16kHz (~2.756:1 ratio)
  const samples44k = new Float32Array(4410);
  samples44k.fill(0.25);
  const pcm44 = downsampleFloat32ToPcm16(samples44k, 44_100, 16_000);
  assert.equal(pcm44.length, 1600);
  assert.ok(Math.abs(pcm44[800] - 8192) <= 2);
});

test('computeSpeechRms and int16ToBase64 handle silence and non-empty PCM frames', () => {
  assert.equal(computeSpeechRms(new Float32Array(0)), 0);
  assert.equal(computeSpeechRms(new Float32Array(128)), 0);

  const loud = new Float32Array(128).fill(0.2);
  const rms = computeSpeechRms(loud);
  assert.ok(rms > 0.85 && rms <= 1);

  const encoded = int16ToBase64(new Int16Array([0, 1024, -1024, 32767]));
  assert.equal(Buffer.from(encoded, 'base64').byteLength, 8);
});

test('VoiceActivityGate rejects brief spikes, activates on sustained speech, and holds through hangover', () => {
  const gate = new VoiceActivityGate({
    minThreshold: 0.085,
    noiseMultiplier: 2.4,
    onsetFrames: 2,
    hangoverMs: 1000,
  });

  // Ambient silence adapts floor without activating
  const idle1 = gate.update(0.015, 0);
  assert.equal(idle1.speaking, false);
  assert.equal(idle1.justActivated, false);

  // Single click spike does NOT trigger activation
  const spike = gate.update(0.35, 100);
  assert.equal(spike.speaking, false);
  assert.equal(spike.justActivated, false);

  const backQuiet = gate.update(0.015, 200);
  assert.equal(backQuiet.speaking, false);

  // Two consecutive voice frames trigger direct activation
  const onset1 = gate.update(0.28, 300);
  assert.equal(onset1.speaking, false);
  const onset2 = gate.update(0.31, 400);
  assert.equal(onset2.speaking, true);
  assert.equal(onset2.justActivated, true);

  // Brief pause within hangover stays active
  const pause = gate.update(0.01, 900);
  assert.equal(pause.speaking, true);
  assert.equal(pause.justEnded, false);

  // Silence past hangover ends speaking cleanly
  const ended = gate.update(0.01, 1450);
  assert.equal(ended.speaking, false);
  assert.equal(ended.justEnded, true);
});

test('createSilentPcm16Base64 emits exact zeroed PCM16 bytes', () => {
  const b64 = createSilentPcm16Base64(160);
  const buf = Buffer.from(b64, 'base64');
  assert.equal(buf.byteLength, 320);
  assert.ok(buf.every((b) => b === 0));
});

test('SpeakerEchoGate suppresses loudspeaker bleed and reverb tail while allowing sustained close-talk barge-in', () => {
  const echo = new SpeakerEchoGate({ tailMs: 240, bargeInThreshold: 0.3, bargeInFrames: 3 });

  // Outside playback: forward immediately
  assert.deepEqual(echo.shouldForwardMicFrame({ micLevel: 0.08, aiPlaying: false, nowMs: 100 }), {
    forward: true,
    bargedIn: false,
  });

  // During AI playback: low/moderate speaker bleed is suppressed
  assert.deepEqual(
    echo.shouldForwardMicFrame({ micLevel: 0.18, aiPlaying: true, aiLevel: 0.2, nowMs: 200 }),
    { forward: false, bargedIn: false },
  );

  // Reverb tail (within 240ms of AI stopping) stays suppressed
  assert.deepEqual(
    echo.shouldForwardMicFrame({ micLevel: 0.15, aiPlaying: false, nowMs: 380 }),
    { forward: false, bargedIn: false },
  );

  // Once tail expires, normal mic sensitivity resumes
  assert.deepEqual(
    echo.shouldForwardMicFrame({ micLevel: 0.12, aiPlaying: false, nowMs: 500 }),
    { forward: true, bargedIn: false },
  );

  // Sustained close-talk barge-in breaks through on frame 3
  assert.deepEqual(
    echo.shouldForwardMicFrame({ micLevel: 0.52, aiPlaying: true, aiLevel: 0.2, nowMs: 600 }),
    { forward: false, bargedIn: false },
  );
  assert.deepEqual(
    echo.shouldForwardMicFrame({ micLevel: 0.55, aiPlaying: true, aiLevel: 0.2, nowMs: 680 }),
    { forward: false, bargedIn: false },
  );
  assert.deepEqual(
    echo.shouldForwardMicFrame({ micLevel: 0.58, aiPlaying: true, aiLevel: 0.2, nowMs: 760 }),
    { forward: true, bargedIn: true },
  );
});

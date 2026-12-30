import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ControlTarget,
  ControlTargetState,
  CustomAutomation,
  LiveThinkingLevel,
  LiveVoiceQuotaSnapshot,
} from '../../shared/types.ts';
import {
  formatLiveQuotaErrorMessage,
  isLiveQuotaError,
} from '../../shared/live-quota.ts';
import {
  buildLiveModelFallbackChain,
  DEFAULT_GOOGLE_LIVE_MODEL,
} from '../../shared/google-models.ts';
import {
  getAvailableStandaloneLiveModels,
  getStandaloneLiveQuotaSnapshot,
  markStandaloneLiveExhausted,
  recordStandaloneLiveStart,
  recordStandaloneLiveUsage,
} from '../lib/standalone-storage.ts';
import {
  computeSpeechRms,
  createSilentPcm16Base64,
  downsampleFloat32ToPcm16,
  GEMINI_LIVE_INPUT_SAMPLE_RATE,
  int16ToBase64,
  SpeakerEchoGate,
  VoiceActivityGate,
} from '../../shared/voice-audio.ts';
import { formatPhoneVoiceOrbCaption } from '../../shared/remote-ui-utils.ts';
import { StandaloneGeminiLiveSession } from '../lib/standalone-gemini-live.ts';

const SILENT_PCM16_FRAME = createSilentPcm16Base64(1600);
const PLAYBACK_JITTER_BUFFER_SEC = 0.075;

export interface StandaloneLiveVoiceOptions {
  enabled: boolean;
  apiKey: string;
  liveModel: string;
  discoveredLiveModels?: string[];
  googleTier?: 'free' | 'billed';
  chatModel?: string;
  liveOnly?: boolean;
  thinkingLevel?: LiveThinkingLevel;
  googleSearch?: boolean;
  proactiveVideo?: boolean;
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
  customAutomations: CustomAutomation[];
  onTranscriptMessage?: (role: 'user' | 'assistant', text: string) => void;
  onToolMessage?: (name: string, status: 'completed' | 'error', text: string) => void;
  onQuotaChange?: (quota: LiveVoiceQuotaSnapshot) => void;
}

interface UsePhoneLiveVoiceOptions {
  remoteFetch: (url: string, init?: RequestInit) => Promise<Response>;
  activeTarget: ControlTarget;
  enabled: boolean;
  onStatus: (text: string | null) => void;
  onError: (text: string) => void;
  onControlTarget?: (target: ControlTargetState) => void;
  standalone?: StandaloneLiveVoiceOptions;
}

function pcm16Base64ToFloat32(base64Audio: string): Float32Array {
  const raw = atob(base64Audio);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  const pcm16 = new Int16Array(bytes.buffer);
  const float32 = new Float32Array(pcm16.length);
  for (let i = 0; i < pcm16.length; i += 1) float32[i] = pcm16[i] / 32768;
  return float32;
}

export interface NativePhoneHost {
  hasNativeMic?: () => boolean;
  hasMicPermission?: () => boolean;
  startCapture?: () => string;
  stopCapture?: () => void;
  isAccessibilityRunning?: () => boolean;
  isAccessibilityListed?: () => boolean;
  openAccessibilitySettings?: () => void;
  openNativeScreen?: () => void;
  openPairing?: () => void;
  getStandaloneApiKey?: () => string;
  saveStandaloneApiKey?: (key: string) => void;
  getStandaloneSettingsJson?: () => string;
  saveStandaloneSettingsJson?: (json: string) => void;
  getStandaloneChatJson?: () => string;
  saveStandaloneChatJson?: (json: string) => void;
  isPcPaired?: () => boolean;
  openStandaloneMode?: () => void;
  getTheme?: () => string;
  setTheme?: (theme: 'light' | 'dark') => void;
  onSessionUpdated?: (token: string, sessionCode: string) => void;
  updateEndpoints?: (endpointsJson: string) => void;
  reconnectSession?: () => void;
  clearSavedSession?: () => void;
  onLevels?: (user: number, ai: number, active: boolean, muted: boolean) => void;
  onVoiceState?: (
    active: boolean,
    connecting: boolean,
    aiMuted: boolean,
    target: string,
    caption: string,
  ) => void;
}

interface NativePhoneWindow extends Window {
  OmniPhoneLiveNative?: NativePhoneHost;
  __omnideskNativeMicChunk?: (base64Pcm16: string, level: number) => void;
  __omnideskNativeMicPermission?: (granted: boolean) => void;
}

function getNativePhoneHost(): NativePhoneHost | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as NativePhoneWindow).OmniPhoneLiveNative;
}

const PRE_ROLL_MAX_CHUNKS = 8;

export function usePhoneLiveVoice({
  remoteFetch,
  activeTarget,
  enabled,
  onStatus,
  onError,
  onControlTarget,
  standalone,
}: UsePhoneLiveVoiceOptions) {
  const [active, setActive] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [aiMuted, setAiMuted] = useState(false);
  const [userLevel, setUserLevel] = useState(0);
  const [aiLevel, setAiLevel] = useState(0);
  const [transcript, setTranscript] = useState('');
  const [toolHint, setToolHint] = useState<string | null>(null);
  const [handsFree, setHandsFree] = useState(false);
  const [speechDetected, setSpeechDetected] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const standaloneSessionRef = useRef<StandaloneGeminiLiveSession | null>(null);
  const standaloneConnectedAtRef = useRef<number | null>(null);
  const standaloneConnectedModelRef = useRef<string>(DEFAULT_GOOGLE_LIVE_MODEL);
  const standaloneRef = useRef<StandaloneLiveVoiceOptions | undefined>(standalone);
  standaloneRef.current = standalone;
  const generationRef = useRef(0);
  const activeRef = useRef(false);
  const connectingRef = useRef(false);
  const aiMutedRef = useRef(false);
  const handsFreeRef = useRef(false);
  const nativeMicActiveRef = useRef(false);
  const autoArmedRef = useRef(false);
  const activeTargetRef = useRef<ControlTarget>(activeTarget);
  activeTargetRef.current = activeTarget;

  const mediaStreamRef = useRef<MediaStream | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const silentGainRef = useRef<GainNode | null>(null);
  const playingRef = useRef(new Set<AudioBufferSourceNode>());
  const aiEnergyTimelineRef = useRef<Array<{ startSec: number; endSec: number; rms: number }>>([]);
  const nextStartRef = useRef(0);
  const userLevelRef = useRef(0);
  const aiLevelRef = useRef(0);
  const levelTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const vadGateRef = useRef(new VoiceActivityGate({ minThreshold: 0.045, onsetFrames: 2, hangoverMs: 1300 }));
  const echoGateRef = useRef(new SpeakerEchoGate({ tailMs: 240, bargeInThreshold: 0.3, bargeInFrames: 3 }));
  const drainTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const preRollRef = useRef<string[]>([]);
  const startLiveRef = useRef<() => Promise<void>>(async () => {});
  const intentionalStopRef = useRef(false);
  const reconnectAttemptsRef = useRef(0);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const publishLevels = useCallback(() => {
    setUserLevel(userLevelRef.current);
    setAiLevel(aiLevelRef.current);
    getNativePhoneHost()?.onLevels?.(
      userLevelRef.current,
      aiLevelRef.current,
      activeRef.current,
      aiMutedRef.current,
    );
  }, []);

  const pushNativeVoiceState = useCallback(
    (nextActive: boolean, nextConnecting: boolean, nextMuted: boolean, nextTarget: ControlTarget, nextToolHint: string | null, nextTranscript: string) => {
      try {
        const caption = formatPhoneVoiceOrbCaption({
          active: nextActive,
          connecting: nextConnecting,
          target: nextTarget,
          toolHint: nextToolHint,
          transcript: nextTranscript,
          aiMuted: nextMuted,
          aiLevel: aiLevelRef.current,
        });
        getNativePhoneHost()?.onVoiceState?.(
          nextActive,
          nextConnecting,
          nextMuted,
          nextTarget,
          caption,
        );
      } catch {
        // Ignore bridge serialization failures on older APK builds
      }
    },
    [],
  );

  const stopPlayback = useCallback(() => {
    if (drainTimerRef.current) {
      clearTimeout(drainTimerRef.current);
      drainTimerRef.current = null;
    }
    for (const source of playingRef.current) {
      try {
        source.stop();
      } catch {
        // already ended
      }
    }
    playingRef.current.clear();
    aiEnergyTimelineRef.current = [];
    nextStartRef.current = 0;
    aiLevelRef.current = 0;
  }, []);

  const stopCapture = useCallback(() => {
    if (nativeMicActiveRef.current) {
      nativeMicActiveRef.current = false;
      try {
        getNativePhoneHost()?.stopCapture?.();
      } catch {
        // ignore
      }
    }
    if (typeof window !== 'undefined') {
      const w = window as unknown as NativePhoneWindow;
      delete w.__omnideskNativeMicChunk;
      delete w.__omnideskNativeMicPermission;
    }
    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {
        // ignore
      }
      processorRef.current = null;
    }
    if (silentGainRef.current) {
      try {
        silentGainRef.current.disconnect();
      } catch {
        // ignore
      }
      silentGainRef.current = null;
    }
    mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
    mediaStreamRef.current = null;
    void inputCtxRef.current?.close().catch(() => {});
    inputCtxRef.current = null;
    void outputCtxRef.current?.close().catch(() => {});
    outputCtxRef.current = null;
    userLevelRef.current = 0;
    preRollRef.current = [];
    vadGateRef.current.reset();
    echoGateRef.current.reset();
    setSpeechDetected(false);
  }, []);

  const ensureLevelTimer = useCallback(() => {
    if (levelTimerRef.current) return;
    levelTimerRef.current = setInterval(() => {
      const ctx = outputCtxRef.current;
      if (ctx && aiEnergyTimelineRef.current.length > 0 && !aiMutedRef.current) {
        const now = ctx.currentTime;
        // Prune finished playback windows and drive AI level from true speaker clock
        while (aiEnergyTimelineRef.current.length > 0 && aiEnergyTimelineRef.current[0].endSec <= now) {
          aiEnergyTimelineRef.current.shift();
        }
        const activeChunk = aiEnergyTimelineRef.current.find((c) => c.startSec <= now && c.endSec > now);
        if (activeChunk) {
          aiLevelRef.current = Math.max(aiLevelRef.current * 0.45, activeChunk.rms);
        } else {
          aiLevelRef.current *= 0.72;
        }
      } else {
        aiLevelRef.current *= 0.72;
      }
      userLevelRef.current *= 0.84;
      publishLevels();
    }, 75);
  }, [publishLevels]);

  const stopLevelTimerIfIdle = useCallback(() => {
    if (!activeRef.current && !handsFreeRef.current && levelTimerRef.current) {
      clearInterval(levelTimerRef.current);
      levelTimerRef.current = null;
    }
  }, []);

  const closeSocketOnly = useCallback(() => {
    const sa = standaloneSessionRef.current;
    standaloneSessionRef.current = null;
    if (standaloneConnectedAtRef.current !== null) {
      const elapsedSec = Math.max(
        1,
        Math.round((Date.now() - standaloneConnectedAtRef.current) / 1000),
      );
      standaloneConnectedAtRef.current = null;
      const snap = recordStandaloneLiveUsage(
        standaloneConnectedModelRef.current,
        elapsedSec,
        standaloneRef.current?.googleTier,
      );
      standaloneRef.current?.onQuotaChange?.(snap);
    }
    if (sa) sa.close();
    const socket = wsRef.current;
    wsRef.current = null;
    if (socket && socket.readyState <= WebSocket.OPEN) {
      try {
        socket.close(1000, 'Phone live voice stopped');
      } catch {
        // ignore
      }
    }
  }, []);

  const handlePcm16Frame = useCallback(
    (encoded: string, rawLevel: number) => {
      const level = Number.isFinite(rawLevel) ? Math.max(0, Math.min(1, rawLevel)) : 0;
      const aiPlaying = Boolean(
        !aiMutedRef.current &&
          outputCtxRef.current &&
          playingRef.current.size > 0 &&
          outputCtxRef.current.currentTime < nextStartRef.current,
      );

      const echo = echoGateRef.current.shouldForwardMicFrame({
        micLevel: level,
        aiPlaying,
        aiLevel: aiLevelRef.current,
        nowMs: Date.now(),
      });

      if (!echo.forward) {
        // Keep stream timing continuous with silence instead of leaking speaker echo into VAD
        const sa = standaloneSessionRef.current;
        if (activeRef.current && sa) {
          sa.sendAudio(SILENT_PCM16_FRAME);
        } else {
          const socket = wsRef.current;
          if (activeRef.current && socket && socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ audio: SILENT_PCM16_FRAME }));
          }
        }
        return;
      }

      if (echo.bargedIn && aiPlaying) {
        stopPlayback();
      }

      userLevelRef.current = Math.max(userLevelRef.current * 0.5, level);

      const vad = vadGateRef.current.update(level, Date.now());
      if (vad.justActivated) {
        setSpeechDetected(true);
        // Direct speech-to-orb activation when hands-free is armed and socket is idle
        if (handsFreeRef.current && !activeRef.current && !connectingRef.current) {
          void startLiveRef.current();
        }
      } else if (vad.justEnded) {
        setSpeechDetected(false);
      }

      const sa = standaloneSessionRef.current;
      if (activeRef.current && sa) {
        sa.sendAudio(encoded);
        return;
      }

      const socket = wsRef.current;
      if (activeRef.current && socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ audio: encoded }));
      } else if (handsFreeRef.current || connectingRef.current) {
        // Keep short rolling pre-roll buffer so opening syllables aren't clipped while socket connects
        preRollRef.current.push(encoded);
        if (preRollRef.current.length > PRE_ROLL_MAX_CHUNKS) {
          preRollRef.current.shift();
        }
      }
    },
    [stopPlayback],
  );

  const ensureMicPipeline = useCallback(async () => {
    const nativeHost = getNativePhoneHost();
    if (nativeHost?.hasNativeMic?.() && typeof nativeHost.startCapture === 'function') {
      const w = window as unknown as NativePhoneWindow;
      w.__omnideskNativeMicChunk = handlePcm16Frame;
      if (nativeMicActiveRef.current) {
        ensureLevelTimer();
        return;
      }
      const outcome = nativeHost.startCapture();
      if (outcome === 'started') {
        nativeMicActiveRef.current = true;
        ensureLevelTimer();
        return;
      }
      if (outcome === 'permission_requested') {
        const granted = await new Promise<boolean>((resolve) => {
          const timer = setTimeout(() => {
            delete w.__omnideskNativeMicPermission;
            resolve(false);
          }, 30_000);
          w.__omnideskNativeMicPermission = (ok: boolean) => {
            clearTimeout(timer);
            delete w.__omnideskNativeMicPermission;
            resolve(Boolean(ok));
          };
        });
        if (!granted) {
          delete w.__omnideskNativeMicChunk;
          throw new Error('Allow Microphone permission for OmniDesk in Android Settings.');
        }
        nativeMicActiveRef.current = true;
        ensureLevelTimer();
        return;
      }
      delete w.__omnideskNativeMicChunk;
      throw new Error('Could not start phone microphone. Close other apps using the mic and try again.');
    }

    if (mediaStreamRef.current && inputCtxRef.current && processorRef.current) {
      if (inputCtxRef.current.state === 'suspended') {
        await inputCtxRef.current.resume().catch(() => {});
      }
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error(
        'Microphone requires HTTPS or the OmniDesk Android app. Scan the HTTPS Tunnel QR or open in the OmniDesk app.',
      );
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });
    mediaStreamRef.current = stream;

    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    const inputCtx = new AudioCtxCtor();
    if (inputCtx.state === 'suspended') {
      await inputCtx.resume().catch(() => {});
    }
    inputCtxRef.current = inputCtx;

    const source = inputCtx.createMediaStreamSource(stream);
    const processor = inputCtx.createScriptProcessor(2048, 1, 1);
    // Route through zero-gain node to prevent mic speaker echo while keeping onaudioprocess firing
    const silentGain = inputCtx.createGain();
    silentGain.gain.value = 0;

    processorRef.current = processor;
    silentGainRef.current = silentGain;

    processor.onaudioprocess = (event) => {
      const float32 = event.inputBuffer.getChannelData(0);
      const level = computeSpeechRms(float32);
      // Proper hardware-rate -> 16kHz PCM16 resampling for Android & desktop browsers
      const pcm16 = downsampleFloat32ToPcm16(float32, inputCtx.sampleRate, GEMINI_LIVE_INPUT_SAMPLE_RATE);
      const encoded = int16ToBase64(pcm16);
      handlePcm16Frame(encoded, level);
    };

    source.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(inputCtx.destination);
    ensureLevelTimer();
  }, [ensureLevelTimer, handlePcm16Frame]);

  const stop = useCallback(
    (quiet = false, keepHandsFree = false, drainPlayback = false) => {
      generationRef.current += 1;
      intentionalStopRef.current = !keepHandsFree;
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      reconnectAttemptsRef.current = 0;
      activeRef.current = false;
      connectingRef.current = false;
      setActive(false);
      setConnecting(false);
      setTranscript('');
      setToolHint(null);
      closeSocketOnly();
      const outCtx = outputCtxRef.current;
      const remainingSec =
        drainPlayback && !aiMutedRef.current && outCtx && playingRef.current.size > 0
          ? Math.max(0, nextStartRef.current - outCtx.currentTime)
          : 0;
      if (remainingSec > 0.02) {
        const waitMs = Math.min(10_000, Math.ceil(remainingSec * 1000) + 120);
        if (drainTimerRef.current) clearTimeout(drainTimerRef.current);
        drainTimerRef.current = setTimeout(() => {
          drainTimerRef.current = null;
          stopPlayback();
          if (!keepHandsFree && !activeRef.current) {
            stopCapture();
          }
          stopLevelTimerIfIdle();
          publishLevels();
        }, waitMs);
      } else {
        stopPlayback();
        if (!keepHandsFree) {
          stopCapture();
        }
      }
      if (!keepHandsFree) {
        handsFreeRef.current = false;
        setHandsFree(false);
      }
      stopLevelTimerIfIdle();
      publishLevels();
      if (!quiet) {
        onStatus(keepHandsFree ? 'Voice wake ready — just speak' : null);
      }
    },
    [closeSocketOnly, onStatus, publishLevels, stopCapture, stopLevelTimerIfIdle, stopPlayback],
  );

  const playAiAudio = useCallback((base64Audio: string) => {
    const samples = pcm16Base64ToFloat32(base64Audio);
    const chunkRms = computeSpeechRms(samples);
    if (aiMutedRef.current) return;
    if (drainTimerRef.current) {
      clearTimeout(drainTimerRef.current);
      drainTimerRef.current = null;
    }
    if (!outputCtxRef.current) {
      const AudioCtxCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      outputCtxRef.current = new AudioCtxCtor({ sampleRate: 24000 });
    }
    const ctx = outputCtxRef.current;
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {});

    const startingFresh = nextStartRef.current <= ctx.currentTime + 0.005;
    if (startingFresh) {
      // Soft 64-sample (~2.6ms) onset ramp avoids DAC pops in Android WebView
      const fadeSamples = Math.min(64, samples.length);
      for (let i = 0; i < fadeSamples; i += 1) {
        samples[i] *= i / fadeSamples;
      }
    }

    const buffer = ctx.createBuffer(1, samples.length, 24000);
    buffer.getChannelData(0).set(samples);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    playingRef.current.add(source);
    source.onended = () => playingRef.current.delete(source);
    // 75ms initial jitter buffer absorbs WebSocket packet variance so speech never stutters
    const startAt = startingFresh ? ctx.currentTime + PLAYBACK_JITTER_BUFFER_SEC : nextStartRef.current;
    source.start(startAt);
    nextStartRef.current = startAt + buffer.duration;
    aiEnergyTimelineRef.current.push({
      startSec: startAt,
      endSec: startAt + buffer.duration,
      rms: chunkRms,
    });
    if (aiEnergyTimelineRef.current.length > 180) {
      aiEnergyTimelineRef.current.shift();
    }
  }, []);

  const start = useCallback(async () => {
    if (!enabled || activeRef.current || connectingRef.current) return;
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    intentionalStopRef.current = false;
    const generation = ++generationRef.current;
    activeRef.current = true;
    connectingRef.current = true;
    setActive(true);
    setConnecting(true);
    setTranscript('');
    setToolHint(null);
    const targetLabel = activeTargetRef.current === 'phone' ? 'Phone' : 'PC';
    onStatus(`Connecting voice (${targetLabel})…`);

    // Pre-warm 24kHz output context during the tap gesture so Android WebView/mobile audio never clips
    try {
      const AudioCtxCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtxCtor && !outputCtxRef.current) {
        outputCtxRef.current = new AudioCtxCtor({ sampleRate: 24000 });
      }
      if (outputCtxRef.current?.state === 'suspended') {
        void outputCtxRef.current.resume().catch(() => {});
      }
    } catch {
      // Fallback to lazy init on first audio chunk
    }

    try {
      const saOpts = standaloneRef.current;
      if (saOpts?.enabled) {
        if (!saOpts.apiKey.trim()) {
          throw new Error('Add your Gemini API key in Settings → AI to start Live Voice.');
        }
        const saModel = saOpts.liveModel || DEFAULT_GOOGLE_LIVE_MODEL;
        const saTier = saOpts.googleTier ?? 'free';
        const allCandidates = buildLiveModelFallbackChain(saModel, saOpts.discoveredLiveModels);
        const { available } = getAvailableStandaloneLiveModels(allCandidates, saTier);
        if (available.length === 0) {
          const preQuota = getStandaloneLiveQuotaSnapshot(saModel, saTier, allCandidates);
          saOpts.onQuotaChange?.(preQuota);
          throw new Error(
            formatLiveQuotaErrorMessage(saModel, preQuota.lastError || 'quota exceeded', saTier),
          );
        }
        await ensureMicPipeline();
        if (generation !== generationRef.current) return;

        const connectStandaloneCandidate = (candidateIdx: number, minimalFallback = false) => {
          if (generation !== generationRef.current || intentionalStopRef.current) return;
          const candidateModel = available[candidateIdx];
          if (!candidateModel) {
            onError(
              formatLiveQuotaErrorMessage(
                saModel,
                'All Gemini Live models are temporarily unavailable or at quota.',
                saTier,
              ),
            );
            stop(true, handsFreeRef.current);
            return;
          }
          if (candidateIdx > 0) {
            onStatus(`Switching to ${candidateModel}…`);
          }

          let becameReady = false;
          let failedOver = false;
          let setupTimer: ReturnType<typeof setTimeout> | null = null;
          let lastErrMsg = '';
          let session!: StandaloneGeminiLiveSession;

          const failoverOrStop = (reason: string, allowMinimalRetry: boolean) => {
            if (failedOver || generation !== generationRef.current) return;
            failedOver = true;
            if (setupTimer) {
              clearTimeout(setupTimer);
              setupTimer = null;
            }
            const errText = reason || lastErrMsg || 'Gemini Live closed unexpectedly.';
            const quotaHit = isLiveQuotaError(errText);
            if (quotaHit) {
              const snap = markStandaloneLiveExhausted(
                candidateModel,
                errText,
                standaloneRef.current?.googleTier,
              );
              standaloneRef.current?.onQuotaChange?.(snap);
            }
            if (standaloneConnectedAtRef.current !== null) {
              const elapsedSec = Math.max(
                1,
                Math.round((Date.now() - standaloneConnectedAtRef.current) / 1000),
              );
              standaloneConnectedAtRef.current = null;
              const usageSnap = recordStandaloneLiveUsage(
                standaloneConnectedModelRef.current,
                elapsedSec,
                standaloneRef.current?.googleTier,
              );
              standaloneRef.current?.onQuotaChange?.(usageSnap);
            }
            if (standaloneSessionRef.current === session) {
              standaloneSessionRef.current = null;
            }
            try {
              session.close();
            } catch {
              // ignore
            }
            if (intentionalStopRef.current) return;
            if (
              allowMinimalRetry &&
              !becameReady &&
              !minimalFallback &&
              /1007|INVALID_ARGUMENT|unknown field|unsupported/i.test(errText)
            ) {
              connectStandaloneCandidate(candidateIdx, true);
              return;
            }
            if (candidateIdx + 1 < available.length) {
              connectStandaloneCandidate(candidateIdx + 1, false);
              return;
            }
            if (quotaHit) {
              onError(
                formatLiveQuotaErrorMessage(
                  candidateModel,
                  errText,
                  standaloneRef.current?.googleTier,
                ),
              );
            } else {
              onError(errText);
            }
            stop(false, handsFreeRef.current, becameReady);
          };

          session = new StandaloneGeminiLiveSession({
            apiKey: saOpts.apiKey,
            model: candidateModel,
            chatModel: saOpts.chatModel,
            liveOnly: saOpts.liveOnly,
            thinkingLevel: saOpts.thinkingLevel,
            googleSearch: saOpts.googleSearch,
            proactiveVideo: saOpts.proactiveVideo,
            minimalFallback,
            history: saOpts.history,
            customAutomations: saOpts.customAutomations,
            callbacks: {
              onReady: () => {
                if (standaloneSessionRef.current !== session || failedOver) return;
                becameReady = true;
                if (setupTimer) {
                  clearTimeout(setupTimer);
                  setupTimer = null;
                }
                connectingRef.current = false;
                setConnecting(false);
                standaloneConnectedAtRef.current = Date.now();
                standaloneConnectedModelRef.current = candidateModel;
                const startSnap = recordStandaloneLiveStart(
                  candidateModel,
                  standaloneRef.current?.googleTier,
                );
                standaloneRef.current?.onQuotaChange?.(startSnap);
                onStatus(
                  candidateIdx > 0
                    ? `Listening · ${candidateModel} (fallback)`
                    : `Listening · ${candidateModel}`,
                );
                const buffered = preRollRef.current.splice(0, preRollRef.current.length);
                for (const chunk of buffered) {
                  session.sendAudio(chunk);
                }
              },
              onAudio: (base64Pcm24) => {
                if (standaloneSessionRef.current !== session) return;
                playAiAudio(base64Pcm24);
              },
              onInputTranscript: (text) => {
                if (standaloneSessionRef.current !== session) return;
                setTranscript(text);
                standaloneRef.current?.onTranscriptMessage?.('user', text);
              },
              onOutputTranscript: (text) => {
                if (standaloneSessionRef.current !== session) return;
                setTranscript(text);
                standaloneRef.current?.onTranscriptMessage?.('assistant', text);
              },
              onInterrupted: () => {
                if (standaloneSessionRef.current !== session) return;
                stopPlayback();
              },
              onToolStatus: (name, status, label) => {
                if (standaloneSessionRef.current !== session) return;
                if (status === 'running') {
                  setToolHint(label);
                  onStatus(label);
                } else {
                  setToolHint(null);
                  onStatus(`Listening · ${candidateModel}`);
                  standaloneRef.current?.onToolMessage?.(name, status, label);
                }
              },
              onError: (message) => {
                if (standaloneSessionRef.current !== session) return;
                lastErrMsg = message;
                if (!becameReady || isLiveQuotaError(message)) {
                  failoverOrStop(message, true);
                  return;
                }
                onError(message);
              },
              onClose: (code, reason) => {
                if (standaloneSessionRef.current !== session) return;
                if (!becameReady || code !== 1000 || (reason && isLiveQuotaError(reason))) {
                  failoverOrStop(reason || `Closed (${code})`, true);
                  return;
                }
                if (setupTimer) {
                  clearTimeout(setupTimer);
                  setupTimer = null;
                }
                if (standaloneConnectedAtRef.current !== null) {
                  const elapsedSec = Math.max(
                    1,
                    Math.round((Date.now() - standaloneConnectedAtRef.current) / 1000),
                  );
                  standaloneConnectedAtRef.current = null;
                  const usageSnap = recordStandaloneLiveUsage(
                    standaloneConnectedModelRef.current,
                    elapsedSec,
                    standaloneRef.current?.googleTier,
                  );
                  standaloneRef.current?.onQuotaChange?.(usageSnap);
                }
                standaloneSessionRef.current = null;
                stop(false, handsFreeRef.current, true);
              },
            },
          });
          standaloneSessionRef.current = session;
          setupTimer = setTimeout(() => {
            if (!becameReady && standaloneSessionRef.current === session) {
              failoverOrStop(`Gemini Live setup timed out for ${candidateModel}.`, false);
            }
          }, 8_000);
        };

        connectStandaloneCandidate(0, false);
        ensureLevelTimer();
        return;
      }

      await ensureMicPipeline();
      if (generation !== generationRef.current) return;

      const ticketRes = await remoteFetch('/api/remote/sse-ticket', { method: 'POST' });
      const ticketData = (await ticketRes.json()) as { ok?: boolean; ticket?: string; error?: string };
      if (!ticketData.ok || !ticketData.ticket) {
        throw new Error(ticketData.error || 'Unable to start voice session.');
      }
      if (generation !== generationRef.current) return;

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(
        `${protocol}//${window.location.host}/api/remote/live?ticket=${encodeURIComponent(ticketData.ticket)}`,
      );
      wsRef.current = socket;

      socket.onopen = () => {
        if (wsRef.current !== socket) return;
        socket.send(JSON.stringify({ type: 'voice', enabled: true }));
        socket.send(JSON.stringify({ type: 'output_mute', muted: aiMutedRef.current }));
        // Flush captured pre-roll audio so speech-activated wake never loses the first word
        const buffered = preRollRef.current.splice(0, preRollRef.current.length);
        for (const chunk of buffered) {
          socket.send(JSON.stringify({ audio: chunk }));
        }
      };

      socket.onmessage = (event) => {
        if (wsRef.current !== socket) return;
        try {
          const msg = JSON.parse(String(event.data)) as {
            type?: string;
            message?: string;
            text?: string;
            data?: unknown;
            muted?: boolean;
            reason?: string;
            name?: string;
            status?: string;
            label?: string;
            error?: string;
          };
          if (msg.type === 'status') {
            connectingRef.current = false;
            setConnecting(false);
            if (socket.readyState === WebSocket.OPEN) {
              socket.send(JSON.stringify({ type: 'voice', enabled: true }));
              socket.send(JSON.stringify({ type: 'output_mute', muted: aiMutedRef.current }));
              const remainingPreRoll = preRollRef.current.splice(0, preRollRef.current.length);
              for (const chunk of remainingPreRoll) {
                socket.send(JSON.stringify({ audio: chunk }));
              }
            }
            const label = activeTargetRef.current === 'phone' ? 'Phone' : 'PC';
            const modelTag =
              typeof (msg as { model?: string }).model === 'string' &&
              (msg as { model?: string }).model!.trim()
                ? ` (${(msg as { model?: string }).model!.trim()})`
                : '';
            onStatus(`Listening · ${label}${modelTag}`);
          } else if (msg.type === 'control_target' && msg.data && typeof msg.data === 'object') {
            onControlTarget?.(msg.data as ControlTargetState);
          } else if (msg.type === 'input_transcript' && msg.text) {
            setTranscript(msg.text);
          } else if (msg.type === 'output_transcript' && msg.text) {
            setTranscript(msg.text);
          } else if (msg.type === 'audio' && typeof msg.data === 'string') {
            playAiAudio(msg.data);
          } else if (msg.type === 'interrupted') {
            stopPlayback();
          } else if (msg.type === 'output_mute_status') {
            const muted = Boolean(msg.muted);
            aiMutedRef.current = muted;
            setAiMuted(muted);
            if (muted) stopPlayback();
          } else if (msg.type === 'tool_status' && msg.status === 'running' && msg.name) {
            const friendly =
              typeof msg.label === 'string' && msg.label.trim()
                ? msg.label.trim()
                : `Running ${msg.name.replace(/_/g, ' ')}…`;
            setToolHint(friendly);
            onStatus(friendly);
          } else if (msg.type === 'tool_status') {
            setToolHint(null);
            if (msg.status === 'error' && msg.error) {
              onError(msg.error);
            } else {
              const label = activeTargetRef.current === 'phone' ? 'Phone' : 'PC';
              onStatus(`Listening · ${label}`);
            }
          } else if (msg.type === 'error') {
            onStatus(null);
            onError(msg.message || 'Voice session could not start.');
            stop(true, false);
          } else if (msg.type === 'idle_timeout' || msg.type === 'aborted' || msg.type === 'yielded') {
            intentionalStopRef.current = true;
            onStatus(msg.reason || msg.message || (handsFreeRef.current ? 'Voice wake ready — just speak' : null));
            stop(true, handsFreeRef.current);
          }
        } catch {
          // Ignore malformed live packets
        }
      };

      const scheduleAutoReconnect = (reason: string) => {
        if (intentionalStopRef.current || !enabled) return false;
        if (reconnectAttemptsRef.current >= 5) return false;
        const attempt = reconnectAttemptsRef.current + 1;
        reconnectAttemptsRef.current = attempt;
        const delayMs = Math.min(12_000, 1000 * Math.pow(2, attempt - 1));
        activeRef.current = false;
        connectingRef.current = false;
        setActive(false);
        setConnecting(true);
        stopPlayback();
        closeSocketOnly();
        onStatus(`Reconnecting voice (${attempt}/5)…`);
        if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = setTimeout(() => {
          reconnectTimerRef.current = null;
          if (!intentionalStopRef.current && enabled) {
            void startLiveRef.current();
          }
        }, delayMs);
        void reason;
        return true;
      };

      socket.onerror = () => {
        if (wsRef.current !== socket) return;
        if (scheduleAutoReconnect('error')) return;
        onStatus(handsFreeRef.current ? 'Voice wake ready — just speak' : null);
        onError('Voice connection dropped. Tap the orb to reconnect.');
        stop(true, handsFreeRef.current);
      };

      socket.onclose = (ev) => {
        if (wsRef.current !== socket) return;
        const normalClose = ev.code === 1000 || ev.code === 1008;
        if (!normalClose && scheduleAutoReconnect(`close_${ev.code}`)) return;
        stop(false, handsFreeRef.current, normalClose);
      };

      ensureLevelTimer();
    } catch (err) {
      if (generation !== generationRef.current) return;
      onStatus(null);
      onError(err instanceof Error ? err.message : 'Could not start voice session.');
      stop(true, false);
    }
  }, [
    enabled,
    ensureLevelTimer,
    ensureMicPipeline,
    onControlTarget,
    onError,
    onStatus,
    playAiAudio,
    remoteFetch,
    stop,
    stopPlayback,
  ]);

  startLiveRef.current = start;

  const enableHandsFree = useCallback(async () => {
    if (!enabled) return;
    if (handsFreeRef.current) {
      handsFreeRef.current = false;
      setHandsFree(false);
      if (!activeRef.current) {
        stopCapture();
        stopLevelTimerIfIdle();
      }
      onStatus(null);
      return;
    }
    try {
      handsFreeRef.current = true;
      setHandsFree(true);
      await ensureMicPipeline();
      onStatus('Voice wake ready — just speak');
    } catch (err) {
      handsFreeRef.current = false;
      setHandsFree(false);
      onStatus(null);
      onError(err instanceof Error ? err.message : 'Microphone access blocked.');
    }
  }, [enabled, ensureMicPipeline, onError, onStatus, stopCapture, stopLevelTimerIfIdle]);

  const toggleAiMute = useCallback(() => {
    const next = !aiMutedRef.current;
    aiMutedRef.current = next;
    setAiMuted(next);
    if (next) stopPlayback();
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'output_mute', muted: next }));
    }
    publishLevels();
  }, [publishLevels, stopPlayback]);

  // Inside the Android companion app with mic permission already granted, auto-arm
  // hands-free speech detection so speaking directly activates the Voice Orb.
  useEffect(() => {
    if (!enabled) {
      autoArmedRef.current = false;
      stop(true, false);
      return;
    }
    if (autoArmedRef.current || handsFreeRef.current || activeRef.current) return;
    const nativeHost = getNativePhoneHost();
    if (nativeHost?.hasNativeMic?.() && nativeHost?.hasMicPermission?.()) {
      autoArmedRef.current = true;
      void enableHandsFree();
    }
  }, [enabled, enableHandsFree, stop]);

  useEffect(() => {
    if (!standalone?.enabled) return;
    standaloneSessionRef.current?.updateConfig({
      chatModel: standalone.chatModel,
      liveOnly: standalone.liveOnly,
      thinkingLevel: standalone.thinkingLevel,
      googleSearch: standalone.googleSearch,
      proactiveVideo: standalone.proactiveVideo,
      customAutomations: standalone.customAutomations,
    });
  }, [
    standalone?.enabled,
    standalone?.chatModel,
    standalone?.liveOnly,
    standalone?.thinkingLevel,
    standalone?.googleSearch,
    standalone?.proactiveVideo,
    standalone?.customAutomations,
  ]);

  useEffect(() => {
    pushNativeVoiceState(active, connecting, aiMuted, activeTarget, toolHint, transcript);
  }, [active, connecting, aiMuted, activeTarget, toolHint, transcript, pushNativeVoiceState]);

  useEffect(() => {
    return () => stop(true, false);
  }, [stop]);

  const getStandaloneSession = useCallback(() => standaloneSessionRef.current, []);

  return {
    active,
    activeRef,
    connecting,
    connectingRef,
    aiMuted,
    handsFree,
    speechDetected,
    userLevel,
    aiLevel,
    transcript,
    toolHint,
    start,
    stop,
    enableHandsFree,
    toggleAiMute,
    getStandaloneSession,
  };
}

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ControlTargetState,
  LiveScreenResolution,
  LiveScreenStats,
} from '../../shared/types.ts';
import {
  computeSpeechRms,
  downsampleFloat32ToPcm16,
  GEMINI_LIVE_INPUT_SAMPLE_RATE,
  int16ToBase64,
} from '../../shared/voice-audio.ts';

interface SpeechRecognitionEventLike {
  results: ArrayLike<{
    isFinal: boolean;
    0: { transcript: string };
  }>;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export interface UseVoiceOptions {
  idleTimeoutSec: number;
  liveScreenDefault?: boolean;
  liveScreenResolution?: LiveScreenResolution;
  liveOutputMutedDefault?: boolean;
  noVision?: boolean;
  localAsrEnabled?: boolean;
  localAsrModelId?: string;
  localAsrModelInstalled?: boolean;
  localAsrNativeAvailable?: boolean;
  localAsrAutoExecute?: boolean;
  onDictationText: (text: string) => void;
  onVoiceCommand?: (text: string) => void;
  onStatusMessage: (text: string) => void;
  onOutputMutedChange?: (muted: boolean) => void;
  onControlTargetChange?: (target: ControlTargetState) => void;
}

function encodePcm16ToWavBase64(chunks: Float32Array[], sampleRate: number): string {
  const totalSamples = chunks.reduce((sum, c) => sum + c.length, 0);
  const buffer = new ArrayBuffer(44 + totalSamples * 2);
  const view = new DataView(buffer);
  const writeStr = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + totalSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, totalSamples * 2, true);

  let offset = 44;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      const s = Math.max(-1, Math.min(1, chunk[i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

export function useVoice({
  idleTimeoutSec,
  liveScreenDefault = false,
  liveScreenResolution = 'low',
  liveOutputMutedDefault = false,
  noVision = false,
  localAsrEnabled = false,
  localAsrModelId = 'whisper-tiny-en',
  localAsrModelInstalled = false,
  localAsrNativeAvailable = false,
  localAsrAutoExecute = true,
  onDictationText,
  onVoiceCommand,
  onStatusMessage,
  onOutputMutedChange,
  onControlTargetChange,
}: UseVoiceOptions) {
  const [pttActive, setPttActive] = useState(false);
  const [localVoiceActive, setLocalVoiceActive] = useState(false);
  const [localVoiceTranscribing, setLocalVoiceTranscribing] = useState(false);
  const [liveActive, setLiveActive] = useState(false);
  const [liveStatus, setLiveStatus] = useState<string | null>(null);
  const [activeLiveModel, setActiveLiveModel] = useState<string | null>(null);
  const [idleRemainingSec, setIdleRemainingSec] = useState(idleTimeoutSec);
  const [voiceReady, setVoiceReady] = useState(false);
  const [liveScreenActive, setLiveScreenActive] = useState(false);
  const [liveScreenMode, setLiveScreenMode] = useState<'native' | 'browser_capture' | null>(null);
  const [screenStats, setScreenStats] = useState<LiveScreenStats | null>(null);
  const [liveToolStatus, setLiveToolStatus] = useState<string | null>(null);
  const [outputMuted, setOutputMuted] = useState(liveOutputMutedDefault);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const localAsrStreamRef = useRef<MediaStream | null>(null);
  const localAsrCtxRef = useRef<AudioContext | null>(null);
  const localAsrProcRef = useRef<ScriptProcessorNode | null>(null);
  const localAsrChunksRef = useRef<Float32Array[]>([]);
  const localAsrSampleRateRef = useRef<number>(16000);
  const wsRef = useRef<WebSocket | null>(null);
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAudioCtxRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const countdownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const idleTimeoutRef = useRef(idleTimeoutSec);
  const liveScreenDefaultRef = useRef(liveScreenDefault);
  const liveScreenResolutionRef = useRef<LiveScreenResolution>(liveScreenResolution);
  const noVisionRef = useRef(noVision);
  const outputMutedRef = useRef(liveOutputMutedDefault);
  const onControlTargetChangeRef = useRef(onControlTargetChange);
  onControlTargetChangeRef.current = onControlTargetChange;
  const screenRequested = useRef(false);
  const connected = useRef(false);
  const remainingRef = useRef(idleTimeoutSec);
  const micGeneration = useRef(0);
  const captureGeneration = useRef(0);
  // Screen-only: Live Screen without microphone capture or audio playback.
  const screenOnlyRef = useRef(false);
  const [liveScreenOnly, setLiveScreenOnly] = useState(false);
  const playingSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());

  const screenStreamRef = useRef<MediaStream | null>(null);
  const screenTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const screenCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    idleTimeoutRef.current = idleTimeoutSec;
    if (!liveActive) {
      setIdleRemainingSec(idleTimeoutSec);
    }
  }, [idleTimeoutSec, liveActive]);

  useEffect(() => {
    liveScreenDefaultRef.current = liveScreenDefault;
  }, [liveScreenDefault]);

  useEffect(() => {
    liveScreenResolutionRef.current = liveScreenResolution;
  }, [liveScreenResolution]);

  useEffect(() => {
    noVisionRef.current = noVision;
  }, [noVision]);

  useEffect(() => {
    outputMutedRef.current = liveOutputMutedDefault;
    setOutputMuted(liveOutputMutedDefault);
    if (connected.current && wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'output_mute', muted: liveOutputMutedDefault }));
    }
  }, [liveOutputMutedDefault]);

  const stopPtt = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    setPttActive(false);
  }, []);

  const stopLocalVoiceCapture = useCallback(() => {
    if (localAsrProcRef.current) {
      localAsrProcRef.current.disconnect();
      localAsrProcRef.current = null;
    }
    if (localAsrCtxRef.current) {
      localAsrCtxRef.current.close().catch(() => {});
      localAsrCtxRef.current = null;
    }
    if (localAsrStreamRef.current) {
      localAsrStreamRef.current.getTracks().forEach((t) => t.stop());
      localAsrStreamRef.current = null;
    }
    setLocalVoiceActive(false);
  }, []);

  const dispatchRecognizedSpeech = useCallback(
    (text: string, autoExecute: boolean) => {
      const cleaned = text.trim();
      if (!cleaned) return;
      if (autoExecute && onVoiceCommand) {
        onVoiceCommand(cleaned);
      } else {
        onDictationText(cleaned);
      }
    },
    [onDictationText, onVoiceCommand],
  );

  const startBrowserSpeechCommand = useCallback(
    (autoExecute: boolean) => {
      const SpeechRecognitionCtor =
        (window as unknown as Record<string, new () => SpeechRecognitionLike>).SpeechRecognition ||
        (window as unknown as Record<string, new () => SpeechRecognitionLike>)
          .webkitSpeechRecognition;

      if (!SpeechRecognitionCtor) {
        onStatusMessage(
          'Voice recognition requires Chromium/Edge Web Speech API or a local whisper-cli binary.',
        );
        return;
      }

      try {
        const rec = new SpeechRecognitionCtor();
        rec.continuous = false;
        rec.interimResults = true;
        rec.lang = 'en-US';
        let finalTranscript = '';
        rec.onresult = (event) => {
          let combined = '';
          for (let i = 0; i < event.results.length; i++) {
            combined += event.results[i][0].transcript;
            if (event.results[i].isFinal) {
              finalTranscript = combined.trim();
            }
          }
          if (combined.trim()) {
            onDictationText(combined.trim());
          }
        };
        rec.onerror = (ev) => {
          onStatusMessage(
            ev.error === 'network'
              ? 'Built-in browser dictation is unavailable in the desktop app. Use the Mic button for Live Voice (AI muted by default) or install Local Whisper ASR under Settings → Voice.'
              : `Voice recognition stopped (${ev.error}).`,
          );
          setPttActive(false);
          setLocalVoiceActive(false);
        };
        rec.onend = () => {
          setPttActive(false);
          setLocalVoiceActive(false);
          recognitionRef.current = null;
          if (autoExecute && finalTranscript) {
            dispatchRecognizedSpeech(finalTranscript, true);
          }
        };
        recognitionRef.current = rec;
        if (autoExecute) {
          setLocalVoiceActive(true);
        } else {
          setPttActive(true);
        }
        rec.start();
      } catch {
        setPttActive(false);
        setLocalVoiceActive(false);
        onStatusMessage('Unable to start microphone recognition in this environment.');
      }
    },
    [dispatchRecognizedSpeech, onDictationText, onStatusMessage],
  );

  const toggleLocalVoice = useCallback(async () => {
    // Stopping an active local capture -> transcribe via backend Local ASR
    if (localVoiceActive) {
      if (recognitionRef.current) {
        stopPtt();
        setLocalVoiceActive(false);
        return;
      }
      const chunks = localAsrChunksRef.current.slice();
      const rate = localAsrSampleRateRef.current;
      localAsrChunksRef.current = [];
      stopLocalVoiceCapture();

      if (chunks.length === 0) return;
      setLocalVoiceTranscribing(true);
      try {
        const wavBase64 = encodePcm16ToWavBase64(chunks, rate);
        const res = await fetch('/api/voice/local-asr/transcribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ audioBase64: wavBase64, modelId: localAsrModelId }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          text?: string;
          error?: string;
          fallbackRecommended?: boolean;
        };
        if (data.ok && data.text) {
          dispatchRecognizedSpeech(data.text, localAsrAutoExecute);
        } else if (data.error) {
          onStatusMessage(data.error);
        } else {
          onStatusMessage('No speech detected in local audio clip.');
        }
      } catch {
        onStatusMessage('Local ASR transcription request failed.');
      } finally {
        setLocalVoiceTranscribing(false);
      }
      return;
    }

    // Starting Local ASR capture: use native whisper-cli backend when model & binary are installed,
    // otherwise fall back seamlessly to browser speech recognition with auto-command execution.
    if (localAsrModelInstalled && localAsrNativeAvailable) {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('No microphone support');
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        const ctx = new AudioContext({ sampleRate: 16000 });
        if (ctx.state === 'suspended') {
          await ctx.resume().catch(() => {});
        }
        const source = ctx.createMediaStreamSource(stream);
        const processor = ctx.createScriptProcessor(4096, 1, 1);
        localAsrChunksRef.current = [];
        localAsrSampleRateRef.current = ctx.sampleRate || 16000;
        processor.onaudioprocess = (ev) => {
          localAsrChunksRef.current.push(new Float32Array(ev.inputBuffer.getChannelData(0)));
        };
        source.connect(processor);
        processor.connect(ctx.destination);
        localAsrStreamRef.current = stream;
        localAsrCtxRef.current = ctx;
        localAsrProcRef.current = processor;
        setLocalVoiceActive(true);
        return;
      } catch {
        stopLocalVoiceCapture();
        onStatusMessage('Microphone unavailable. Allow microphone access to use Local ASR.');
        return;
      }
    }

    startBrowserSpeechCommand(localAsrAutoExecute);
  }, [
    dispatchRecognizedSpeech,
    localAsrAutoExecute,
    localAsrModelId,
    localAsrModelInstalled,
    localAsrNativeAvailable,
    localVoiceActive,
    onStatusMessage,
    startBrowserSpeechCommand,
    stopLocalVoiceCapture,
    stopPtt,
  ]);

  const togglePtt = useCallback(() => {
    if (localAsrEnabled) {
      void toggleLocalVoice();
      return;
    }
    if (pttActive) {
      stopPtt();
      return;
    }
    startBrowserSpeechCommand(false);
  }, [localAsrEnabled, pttActive, startBrowserSpeechCommand, stopPtt, toggleLocalVoice]);

  const stopBrowserScreenCapture = useCallback(() => {
    captureGeneration.current++;
    if (screenTimerRef.current) {
      clearInterval(screenTimerRef.current);
      screenTimerRef.current = null;
    }
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    if (screenVideoRef.current) {
      screenVideoRef.current.srcObject = null;
      screenVideoRef.current = null;
    }
    screenCanvasRef.current = null;
  }, []);

  const startBrowserScreenCapture = useCallback(
    async (resolution: LiveScreenResolution) => {
      stopBrowserScreenCapture();
      const generation = captureGeneration.current;
      if (noVisionRef.current) {
        setLiveScreenActive(false);
        onStatusMessage('Live Screen is blocked while NO_VISION privacy mode is enabled.');
        return;
      }
      if (!navigator.mediaDevices?.getDisplayMedia) {
        setLiveScreenActive(false);
        wsRef.current?.send(JSON.stringify({ type: 'live_screen', enabled: false }));
        onStatusMessage('Browser display capture is not supported in this runtime.');
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: false,
        });
        if (generation !== captureGeneration.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        screenStreamRef.current = stream;

        const video = document.createElement('video');
        video.muted = true;
        video.playsInline = true;
        video.srcObject = stream;
        screenVideoRef.current = video;
        await video.play().catch(() => {});

        if (generation !== captureGeneration.current) return;
        const canvas = document.createElement('canvas');
        screenCanvasRef.current = canvas;
        const maxWidth = resolution === 'high' ? 1280 : 640;
        const jpegQuality = resolution === 'high' ? 0.68 : 0.54;

        const [track] = stream.getVideoTracks();
        if (track) {
          track.onended = () => {
            if (generation !== captureGeneration.current) return;
            stopBrowserScreenCapture();
            setLiveScreenActive(false);
            if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
              wsRef.current.send(JSON.stringify({ type: 'live_screen', enabled: false }));
            }
          };
        }

        const captureAndSend = () => {
          if (generation !== captureGeneration.current || noVisionRef.current) return;
          if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
          if (!video.videoWidth || !video.videoHeight) return;
          const scale = Math.min(1, maxWidth / video.videoWidth);
          const w = Math.max(2, Math.round(video.videoWidth * scale));
          const h = Math.max(2, Math.round(video.videoHeight * scale));
          if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
          }
          const ctx = canvas.getContext('2d');
          if (!ctx) return;
          ctx.drawImage(video, 0, 0, w, h);
          const dataUrl = canvas.toDataURL('image/jpeg', jpegQuality);
          const base64 = dataUrl.replace(/^data:image\/jpeg;base64,/, '');
          wsRef.current.send(JSON.stringify({ video: base64 }));
        };

        // Send initial frame shortly after video starts, then 1 FPS cap
        window.setTimeout(captureAndSend, 200);
        screenTimerRef.current = setInterval(captureAndSend, 1000);
      } catch {
        if (generation !== captureGeneration.current) return;
        stopBrowserScreenCapture();
        setLiveScreenActive(false);
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'live_screen', enabled: false }));
        }
        onStatusMessage('Live Screen share was cancelled or blocked by the browser.');
      }
    },
    [onStatusMessage, stopBrowserScreenCapture],
  );

  /** Immediately silences everything already scheduled (barge-in / interruption). */
  const stopPlayback = useCallback(() => {
    for (const src of playingSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // already ended
      }
    }
    playingSourcesRef.current.clear();
    nextStartTimeRef.current = 0;
  }, []);

  const stopAudio = useCallback(() => {
    setVoiceReady(false);
    micGeneration.current++;
    stopPlayback();
    if (countdownTimerRef.current) {
      clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {
        // ignore
      }
      processorRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (inputAudioCtxRef.current) {
      inputAudioCtxRef.current.close().catch(() => {});
      inputAudioCtxRef.current = null;
    }
    if (outputAudioCtxRef.current) {
      outputAudioCtxRef.current.close().catch(() => {});
      outputAudioCtxRef.current = null;
    }
  }, [stopPlayback]);

  const stopLiveVoice = useCallback(
    (quiet = false) => {
      screenRequested.current = false;
      connected.current = false;
      screenOnlyRef.current = false;
      setLiveScreenOnly(false);
      stopAudio();
      stopBrowserScreenCapture();
      if (wsRef.current) {
        if (wsRef.current.readyState <= WebSocket.OPEN) {
          wsRef.current.close(1000, 'User stopped live session');
        }
        wsRef.current = null;
      }
      nextStartTimeRef.current = 0;
      setLiveActive(false);
      setLiveStatus(null);
      setActiveLiveModel(null);
      setLiveScreenActive(false);
      setLiveScreenMode(null);
      setScreenStats(null);
      setLiveToolStatus(null);
      remainingRef.current = idleTimeoutRef.current;
      setIdleRemainingSec(idleTimeoutRef.current);
      if (!quiet) {
        onStatusMessage('Live Voice session stopped.');
      }
    },
    [onStatusMessage, stopBrowserScreenCapture, stopAudio],
  );

  const playPcm24k = useCallback((base64Audio: string) => {
    if (screenOnlyRef.current || outputMutedRef.current) return; // view-only or AI voice muted
    if (!outputAudioCtxRef.current) {
      outputAudioCtxRef.current = new AudioContext({ sampleRate: 24000 });
    }
    const ctx = outputAudioCtxRef.current;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    const raw = atob(base64Audio);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    const pcm16 = new Int16Array(bytes.buffer);
    const float32 = new Float32Array(pcm16.length);
    for (let i = 0; i < pcm16.length; i++) float32[i] = pcm16[i] / 32768;

    const startingFresh = nextStartTimeRef.current <= ctx.currentTime + 0.005;
    if (startingFresh) {
      // Gentle 64-sample (~2.6ms) onset ramp avoids DAC click on utterance start
      const fadeSamples = Math.min(64, float32.length);
      for (let i = 0; i < fadeSamples; i++) {
        float32[i] *= i / fadeSamples;
      }
    }

    const buffer = ctx.createBuffer(1, float32.length, 24000);
    buffer.getChannelData(0).set(float32);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    playingSourcesRef.current.add(source);
    source.onended = () => playingSourcesRef.current.delete(source);
    // Add 75ms initial jitter cushion when starting from silence or recovering from stall
    const startAt = startingFresh ? ctx.currentTime + 0.075 : nextStartTimeRef.current;
    source.start(startAt);
    nextStartTimeRef.current = startAt + buffer.duration;
  }, []);

  const disableVoice = useCallback(() => {
    if (!screenRequested.current) {
      stopLiveVoice(true);
      return;
    }
    stopAudio();
    screenOnlyRef.current = true;
    setLiveScreenOnly(true);
    setLiveToolStatus(null);
    setLiveStatus(null);
    if (connected.current && wsRef.current?.readyState === WebSocket.OPEN)
      wsRef.current.send(JSON.stringify({ type: 'voice', enabled: false }));
  }, [stopAudio, stopLiveVoice]);

  const startMic = useCallback(async () => {
    const generation = ++micGeneration.current;
    remainingRef.current = idleTimeoutRef.current;
    setIdleRemainingSec(remainingRef.current);
    // Screen-only sessions end via the server's idle timer (no frame changes), not mic silence.
    countdownTimerRef.current = setInterval(() => {
      if (generation !== micGeneration.current) return;
      // Never cut off idle timer while Gemini Live is still speaking queued audio
      const aiStillSpeaking = Boolean(
        playingSourcesRef.current.size > 0 &&
          outputAudioCtxRef.current &&
          outputAudioCtxRef.current.currentTime < nextStartTimeRef.current,
      );
      if (aiStillSpeaking) {
        remainingRef.current = idleTimeoutRef.current;
        setIdleRemainingSec(idleTimeoutRef.current);
        return;
      }
      remainingRef.current--;
      if (remainingRef.current <= 0) {
        disableVoice();
        onStatusMessage(
          `Live Voice auto-disconnected after ${idleTimeoutRef.current}s of silence.`,
        );
        return;
      }
      setIdleRemainingSec(remainingRef.current);
    }, 1000);

    // Only enable live control once microphone access has succeeded.
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('No microphone support');
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (generation !== micGeneration.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      mediaStreamRef.current = stream;
      for (const track of stream.getAudioTracks()) {
        track.onended = () => {
          if (generation !== micGeneration.current) return;
          disableVoice();
          onStatusMessage('Microphone disconnected. Live Voice stopped.');
        };
      }
      const inputCtx = new AudioContext();
      if (inputCtx.state === 'suspended') {
        await inputCtx.resume().catch(() => {});
      }
      inputAudioCtxRef.current = inputCtx;
      const source = inputCtx.createMediaStreamSource(stream);
      const processor = inputCtx.createScriptProcessor(2048, 1, 1);
      const silentGain = inputCtx.createGain();
      silentGain.gain.value = 0;
      processorRef.current = processor;

      processor.onaudioprocess = (ev) => {
        if (
          generation !== micGeneration.current ||
          !connected.current ||
          !wsRef.current ||
          wsRef.current.readyState !== WebSocket.OPEN
        )
          return;
        const float32 = ev.inputBuffer.getChannelData(0);
        if (computeSpeechRms(float32) > 0.04) {
          remainingRef.current = idleTimeoutRef.current;
          setIdleRemainingSec(idleTimeoutRef.current);
        }
        const pcm16 = downsampleFloat32ToPcm16(
          float32,
          inputCtx.sampleRate,
          GEMINI_LIVE_INPUT_SAMPLE_RATE,
        );
        wsRef.current.send(JSON.stringify({ audio: int16ToBase64(pcm16) }));
      };

      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(inputCtx.destination);
      if (connected.current && wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'voice', enabled: true }));
      }
    } catch {
      if (generation !== micGeneration.current) return;
      disableVoice();
      onStatusMessage(
        'Microphone unavailable. Allow microphone access and start Live Voice again.',
      );
    }
  }, [disableVoice, onStatusMessage]);

  const startLiveVoice = useCallback(
    async (options?: { withScreen?: boolean; screenOnly?: boolean }) => {
      screenOnlyRef.current = Boolean(options?.screenOnly);
      setLiveScreenOnly(screenOnlyRef.current);
      // Pre-warm 24kHz playback AudioContext inside the user click gesture so autoplay never suspends it.
      if (!screenOnlyRef.current && !outputMutedRef.current && !outputAudioCtxRef.current) {
        try {
          const outCtx = new AudioContext({ sampleRate: 24000 });
          if (outCtx.state === 'suspended') {
            void outCtx.resume().catch(() => {});
          }
          outputAudioCtxRef.current = outCtx;
        } catch {
          // Will retry lazily in playPcm24k
        }
      }
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws/live`);
      wsRef.current = ws;
      screenRequested.current =
        Boolean(options?.withScreen || liveScreenDefaultRef.current) && !noVisionRef.current;
      setLiveScreenActive(screenRequested.current);
      setLiveActive(true);
      remainingRef.current = idleTimeoutRef.current;
      setIdleRemainingSec(idleTimeoutRef.current);
      setLiveStatus('Connecting Live Voice...');

      ws.onmessage = (event) => {
        if (wsRef.current !== ws) return;
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'status') {
            setLiveStatus(msg.message || 'Live Voice connected');
            if (typeof msg.model === 'string' && msg.model.trim()) {
              setActiveLiveModel(msg.model.trim());
            }
            if (msg.screenMode === 'native' || msg.screenMode === 'browser_capture') {
              setLiveScreenMode(msg.screenMode);
            }
            connected.current = true;
            ws.send(
              JSON.stringify({
                type: 'voice',
                enabled: !screenOnlyRef.current,
              }),
            );
            ws.send(
              JSON.stringify({
                type: 'output_mute',
                muted: outputMutedRef.current,
              }),
            );
            if (screenRequested.current) {
              ws.send(
                JSON.stringify({
                  type: 'live_screen',
                  enabled: true,
                  resolution: liveScreenResolutionRef.current,
                }),
              );
            }
          } else if (msg.type === 'output_mute_status') {
            const muted = Boolean(msg.muted);
            outputMutedRef.current = muted;
            setOutputMuted(muted);
            if (muted) stopPlayback();
          } else if (msg.type === 'voice_status') {
            setVoiceReady(Boolean(msg.active) && !screenOnlyRef.current);
          } else if (msg.type === 'screen_status') {
            const active = Boolean(msg.active);
            if (active && !screenRequested.current) return;
            screenRequested.current = active;
            setLiveScreenActive(active);
            if (msg.mode === 'native' || msg.mode === 'browser_capture') {
              setLiveScreenMode(msg.mode);
            }
            setScreenStats(null);
            if (active && msg.mode === 'browser_capture') {
              const targetRes: LiveScreenResolution =
                msg.resolution === 'high' ? 'high' : liveScreenResolutionRef.current;
              void startBrowserScreenCapture(targetRes);
            } else if (!active) {
              stopBrowserScreenCapture();
              if (screenOnlyRef.current) stopLiveVoice(true);
              if (msg.reason === 'VISION_DISABLED' && msg.message) {
                onStatusMessage(msg.message);
              }
            }
          } else if (msg.type === 'screen_stats') {
            if (!screenRequested.current) return;
            if (msg.mode === 'native' || msg.mode === 'browser_capture') {
              setLiveScreenMode(msg.mode);
            }
            if (msg.stats) {
              setScreenStats(msg.stats as LiveScreenStats);
            }
          } else if (msg.type === 'tool_status') {
            remainingRef.current = idleTimeoutRef.current;
            setIdleRemainingSec(idleTimeoutRef.current);
            if (screenOnlyRef.current) return;
            if (msg.status === 'running') {
              const label =
                typeof (msg as { label?: string }).label === 'string' &&
                (msg as { label?: string }).label!.trim()
                  ? (msg as { label?: string }).label!.trim()
                  : `Running ${msg.name}...`;
              setLiveToolStatus(label);
            } else {
              setLiveToolStatus(null);
              if (msg.status === 'error' && msg.error) {
                onStatusMessage(`Live tool ${msg.name} failed: ${msg.error}`);
              }
            }
          } else if (msg.type === 'control_target' && msg.data) {
            onControlTargetChangeRef.current?.(msg.data as ControlTargetState);
          } else if (
            msg.type === 'input_transcript' ||
            msg.type === 'output_transcript' ||
            msg.type === 'interaction_status'
          ) {
            remainingRef.current = idleTimeoutRef.current;
            setIdleRemainingSec(idleTimeoutRef.current);
          } else if (msg.type === 'audio' && msg.data) {
            remainingRef.current = idleTimeoutRef.current;
            setIdleRemainingSec(idleTimeoutRef.current);
            playPcm24k(msg.data);
          } else if (msg.type === 'interrupted') {
            stopPlayback();
          } else if (msg.type === 'yielded') {
            disableVoice();
            onStatusMessage(msg.reason || 'Voice paused while the MCP host has control.');
          } else if (msg.type === 'idle_timeout' || msg.type === 'aborted') {
            stopLiveVoice(true);
            onStatusMessage(msg.reason || 'Live Voice paused.');
          } else if (msg.type === 'error') {
            onStatusMessage(
              `${screenOnlyRef.current ? 'Live Screen' : 'Live Voice'}: ${msg.message}`,
            );
          }
        } catch {
          // ignore malformed packets
        }
      };

      ws.onerror = () => {
        if (wsRef.current !== ws) return;
        const mode = screenOnlyRef.current ? 'Live Screen' : 'Live Voice';
        stopLiveVoice(true);
        onStatusMessage(`${mode} could not connect. Check your connection and try again.`);
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          stopLiveVoice(true);
        }
      };

      if (!screenOnlyRef.current) await startMic();
    },
    [
      disableVoice,
      onStatusMessage,
      playPcm24k,
      startBrowserScreenCapture,
      startMic,
      stopBrowserScreenCapture,
      stopLiveVoice,
      stopPlayback,
    ],
  );

  const toggleLiveVoice = useCallback(async () => {
    if (!wsRef.current) return startLiveVoice();
    if (!screenOnlyRef.current) return disableVoice();
    screenOnlyRef.current = false;
    setLiveScreenOnly(false);
    setLiveStatus(connected.current ? 'Live Voice connected' : 'Connecting Live Voice...');
    await startMic();
  }, [disableVoice, startLiveVoice, startMic]);

  const toggleLiveScreen = useCallback(async () => {
    if (!screenRequested.current && noVisionRef.current) {
      onStatusMessage('Live Screen is disabled while NO_VISION privacy mode is active.');
      return;
    }

    if (!wsRef.current) {
      await startLiveVoice({ withScreen: true, screenOnly: true });
      return;
    }

    const nextEnabled = !screenRequested.current;
    if (!nextEnabled && screenOnlyRef.current) return stopLiveVoice(true);
    setScreenStats(null);
    screenRequested.current = nextEnabled;
    setLiveScreenActive(nextEnabled);
    if (!nextEnabled) {
      stopBrowserScreenCapture();
    }

    if (connected.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'live_screen',
          enabled: nextEnabled,
          resolution: liveScreenResolutionRef.current,
        }),
      );
    }
  }, [onStatusMessage, startLiveVoice, stopBrowserScreenCapture, stopLiveVoice]);

  const toggleOutputMute = useCallback(() => {
    const nextMuted = !outputMutedRef.current;
    outputMutedRef.current = nextMuted;
    setOutputMuted(nextMuted);
    if (nextMuted) {
      stopPlayback();
    }
    if (connected.current && wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'output_mute', muted: nextMuted }));
    }
    onOutputMutedChange?.(nextMuted);
  }, [onOutputMutedChange, stopPlayback]);

  useEffect(() => {
    if (noVision && screenRequested.current) void toggleLiveScreen();
  }, [noVision, toggleLiveScreen]);

  useEffect(() => {
    return () => {
      stopPtt();
      stopLocalVoiceCapture();
      stopLiveVoice(true);
    };
  }, [stopPtt, stopLocalVoiceCapture, stopLiveVoice]);

  return {
    pttActive: pttActive || localVoiceActive,
    localVoiceActive,
    localVoiceTranscribing,
    liveActive: liveActive && !liveScreenOnly,
    voiceReady,
    outputMuted,
    liveStatus: liveScreenOnly ? null : liveStatus,
    activeLiveModel,
    idleRemainingSec,
    liveScreenActive,
    liveScreenMode,
    screenStats,
    liveToolStatus,
    togglePtt,
    toggleLocalVoice,
    toggleLiveVoice,
    toggleOutputMute,
    toggleLiveScreen,
    stopLiveVoice,
  };
}

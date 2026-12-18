import { useCallback, useEffect, useRef, useState } from 'react';
import type { LiveScreenResolution, LiveScreenStats } from '../../shared/types.ts';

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
  noVision?: boolean;
  onDictationText: (text: string) => void;
  onStatusMessage: (text: string) => void;
}

export function useVoice({
  idleTimeoutSec,
  liveScreenDefault = false,
  liveScreenResolution = 'low',
  noVision = false,
  onDictationText,
  onStatusMessage,
}: UseVoiceOptions) {
  const [pttActive, setPttActive] = useState(false);
  const [liveActive, setLiveActive] = useState(false);
  const [liveStatus, setLiveStatus] = useState<string | null>(null);
  const [idleRemainingSec, setIdleRemainingSec] = useState(idleTimeoutSec);
  const [liveScreenActive, setLiveScreenActive] = useState(false);
  const [liveScreenMode, setLiveScreenMode] = useState<'native' | 'browser_capture' | null>(null);
  const [screenStats, setScreenStats] = useState<LiveScreenStats | null>(null);
  const [liveToolStatus, setLiveToolStatus] = useState<string | null>(null);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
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
  const pendingScreenStartRef = useRef(false);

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

  const togglePtt = useCallback(() => {
    if (pttActive) {
      stopPtt();
      return;
    }

    const SpeechRecognitionCtor =
      (window as unknown as Record<string, new () => SpeechRecognitionLike>).SpeechRecognition ||
      (window as unknown as Record<string, new () => SpeechRecognitionLike>).webkitSpeechRecognition;

    if (!SpeechRecognitionCtor) {
      onStatusMessage(
        'Push-to-Talk dictation requires Chromium/Edge Web Speech API (not supported in this browser runtime). Type directly in the composer.',
      );
      return;
    }

    try {
      const rec = new SpeechRecognitionCtor();
      rec.continuous = false;
      rec.interimResults = true;
      rec.lang = 'en-US';
      rec.onresult = (event) => {
        let transcript = '';
        for (let i = 0; i < event.results.length; i++) {
          transcript += event.results[i][0].transcript;
        }
        if (transcript.trim()) {
          onDictationText(transcript.trim());
        }
      };
      rec.onerror = (ev) => {
        onStatusMessage(`Push-to-Talk dictation stopped (${ev.error}).`);
        setPttActive(false);
      };
      rec.onend = () => {
        setPttActive(false);
        recognitionRef.current = null;
      };
      recognitionRef.current = rec;
      setPttActive(true);
      rec.start();
    } catch {
      setPttActive(false);
      onStatusMessage('Unable to start microphone dictation in this environment.');
    }
  }, [pttActive, stopPtt, onDictationText, onStatusMessage]);

  const stopBrowserScreenCapture = useCallback(() => {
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
      if (noVisionRef.current) {
        setLiveScreenActive(false);
        onStatusMessage('Live Screen is blocked while NO_VISION privacy mode is enabled.');
        return;
      }
      if (!navigator.mediaDevices?.getDisplayMedia) {
        setLiveScreenActive(false);
        onStatusMessage('Browser display capture is not supported in this runtime.');
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: false,
        });
        screenStreamRef.current = stream;

        const video = document.createElement('video');
        video.muted = true;
        video.playsInline = true;
        video.srcObject = stream;
        screenVideoRef.current = video;
        await video.play().catch(() => {});

        const canvas = document.createElement('canvas');
        screenCanvasRef.current = canvas;
        const maxWidth = resolution === 'high' ? 1280 : 640;
        const jpegQuality = resolution === 'high' ? 0.68 : 0.54;

        const [track] = stream.getVideoTracks();
        if (track) {
          track.onended = () => {
            stopBrowserScreenCapture();
            setLiveScreenActive(false);
            if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
              wsRef.current.send(JSON.stringify({ type: 'live_screen', enabled: false }));
            }
          };
        }

        const captureAndSend = () => {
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

  const stopLiveVoice = useCallback(
    (quiet = false) => {
      pendingScreenStartRef.current = false;
      stopBrowserScreenCapture();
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
      if (wsRef.current) {
        if (wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.close(1000, 'User stopped Live Voice');
        }
        wsRef.current = null;
      }
      nextStartTimeRef.current = 0;
      setLiveActive(false);
      setLiveStatus(null);
      setLiveScreenActive(false);
      setLiveScreenMode(null);
      setScreenStats(null);
      setLiveToolStatus(null);
      setIdleRemainingSec(idleTimeoutRef.current);
      if (!quiet) {
        onStatusMessage('Live Voice session stopped.');
      }
    },
    [onStatusMessage, stopBrowserScreenCapture],
  );

  const playPcm24k = useCallback((base64Audio: string) => {
    if (!outputAudioCtxRef.current) {
      outputAudioCtxRef.current = new AudioContext({ sampleRate: 24000 });
    }
    const ctx = outputAudioCtxRef.current;
    const raw = atob(base64Audio);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    const pcm16 = new Int16Array(bytes.buffer);
    const float32 = new Float32Array(pcm16.length);
    for (let i = 0; i < pcm16.length; i++) float32[i] = pcm16[i] / 32768;

    const buffer = ctx.createBuffer(1, float32.length, 24000);
    buffer.getChannelData(0).set(float32);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const startAt = Math.max(ctx.currentTime, nextStartTimeRef.current);
    source.start(startAt);
    nextStartTimeRef.current = startAt + buffer.duration;
  }, []);

  const startLiveVoice = useCallback(
    async (options?: { withScreen?: boolean }) => {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws/live`);
      wsRef.current = ws;
      pendingScreenStartRef.current =
        Boolean(options?.withScreen || liveScreenDefaultRef.current) && !noVisionRef.current;
      setLiveActive(true);
      setIdleRemainingSec(idleTimeoutRef.current);
      setLiveStatus(
        pendingScreenStartRef.current
          ? 'Connecting Live Voice + Live Screen...'
          : 'Connecting Live Voice...',
      );

      countdownTimerRef.current = setInterval(() => {
        setIdleRemainingSec((prev) => {
          if (prev <= 1) {
            stopLiveVoice(true);
            onStatusMessage(
              `Live Voice auto-disconnected after ${idleTimeoutRef.current}s of silence.`,
            );
            return idleTimeoutRef.current;
          }
          return prev - 1;
        });
      }, 1000);

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'status') {
            setLiveStatus(msg.message || 'Live Voice connected');
            if (msg.screenMode === 'native' || msg.screenMode === 'browser_capture') {
              setLiveScreenMode(msg.screenMode);
            }
            if (pendingScreenStartRef.current && ws.readyState === WebSocket.OPEN) {
              pendingScreenStartRef.current = false;
              ws.send(
                JSON.stringify({
                  type: 'live_screen',
                  enabled: true,
                  resolution: liveScreenResolutionRef.current,
                }),
              );
            }
          } else if (msg.type === 'screen_status') {
            const active = Boolean(msg.active);
            setLiveScreenActive(active);
            if (msg.mode === 'native' || msg.mode === 'browser_capture') {
              setLiveScreenMode(msg.mode);
            }
            if (msg.stats) {
              setScreenStats(msg.stats as LiveScreenStats);
            }
            if (active && msg.mode === 'browser_capture') {
              const targetRes: LiveScreenResolution =
                msg.resolution === 'high' ? 'high' : liveScreenResolutionRef.current;
              void startBrowserScreenCapture(targetRes);
            } else if (!active) {
              stopBrowserScreenCapture();
              if (msg.reason === 'VISION_DISABLED' && msg.message) {
                onStatusMessage(msg.message);
              }
            }
          } else if (msg.type === 'screen_stats') {
            setLiveScreenActive(Boolean(msg.active));
            if (msg.mode === 'native' || msg.mode === 'browser_capture') {
              setLiveScreenMode(msg.mode);
            }
            if (msg.stats) {
              setScreenStats(msg.stats as LiveScreenStats);
            }
          } else if (msg.type === 'tool_status') {
            setIdleRemainingSec(idleTimeoutRef.current);
            if (msg.status === 'running') {
              setLiveToolStatus(`Running ${msg.name}...`);
            } else {
              setLiveToolStatus(null);
            }
          } else if (msg.type === 'audio' && msg.data) {
            setIdleRemainingSec(idleTimeoutRef.current);
            playPcm24k(msg.data);
          } else if (msg.type === 'interrupted') {
            nextStartTimeRef.current = 0;
          } else if (
            msg.type === 'yielded' ||
            msg.type === 'idle_timeout' ||
            msg.type === 'aborted'
          ) {
            stopLiveVoice(true);
            onStatusMessage(msg.reason || 'Live Voice paused.');
          } else if (msg.type === 'error') {
            onStatusMessage(`Live Voice error: ${msg.message}`);
          }
        } catch {
          // ignore malformed packets
        }
      };

      ws.onerror = () => {
        stopLiveVoice(true);
        onStatusMessage('Live Voice WebSocket could not connect.');
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          stopLiveVoice(true);
        }
      };

      // Attempt microphone capture (gracefully stay in transcript-only bridge if headless/denied)
      try {
        if (navigator.mediaDevices?.getUserMedia) {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          mediaStreamRef.current = stream;
          const inputCtx = new AudioContext({ sampleRate: 16000 });
          inputAudioCtxRef.current = inputCtx;
          const source = inputCtx.createMediaStreamSource(stream);
          const processor = inputCtx.createScriptProcessor(4096, 1, 1);
          processorRef.current = processor;

          processor.onaudioprocess = (ev) => {
            if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
            const float32 = ev.inputBuffer.getChannelData(0);
            let energy = 0;
            const pcm16 = new Int16Array(float32.length);
            for (let i = 0; i < float32.length; i++) {
              const s = Math.max(-1, Math.min(1, float32[i]));
              energy += Math.abs(s);
              pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
            }
            if (energy / float32.length > 0.015) {
              setIdleRemainingSec(idleTimeoutRef.current);
            }
            const bytes = new Uint8Array(pcm16.buffer);
            let bin = '';
            for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
            wsRef.current.send(JSON.stringify({ audio: btoa(bin) }));
          };

          source.connect(processor);
          processor.connect(inputCtx.destination);
        }
      } catch {
        setLiveStatus('Live Voice connected (mic unavailable — yields to MCP)');
      }
    },
    [
      onStatusMessage,
      playPcm24k,
      startBrowserScreenCapture,
      stopBrowserScreenCapture,
      stopLiveVoice,
    ],
  );

  const toggleLiveVoice = useCallback(async () => {
    if (liveActive) {
      stopLiveVoice();
      return;
    }
    await startLiveVoice();
  }, [liveActive, startLiveVoice, stopLiveVoice]);

  const toggleLiveScreen = useCallback(async () => {
    if (noVisionRef.current) {
      onStatusMessage('Live Screen is disabled while NO_VISION privacy mode is active.');
      return;
    }

    if (!liveActive) {
      await startLiveVoice({ withScreen: true });
      return;
    }

    const nextEnabled = !liveScreenActive;
    if (!nextEnabled) {
      stopBrowserScreenCapture();
      setLiveScreenActive(false);
    }

    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'live_screen',
          enabled: nextEnabled,
          resolution: liveScreenResolutionRef.current,
        }),
      );
    }
  }, [liveActive, liveScreenActive, onStatusMessage, startLiveVoice, stopBrowserScreenCapture]);

  useEffect(() => {
    return () => {
      stopPtt();
      stopLiveVoice(true);
    };
  }, [stopPtt, stopLiveVoice]);

  return {
    pttActive,
    liveActive,
    liveStatus,
    idleRemainingSec,
    liveScreenActive,
    liveScreenMode,
    screenStats,
    liveToolStatus,
    togglePtt,
    toggleLiveVoice,
    toggleLiveScreen,
    stopLiveVoice,
  };
}

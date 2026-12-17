import { useCallback, useEffect, useRef, useState } from 'react';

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
  onDictationText: (text: string) => void;
  onStatusMessage: (text: string) => void;
}

export function useVoice({ idleTimeoutSec, onDictationText, onStatusMessage }: UseVoiceOptions) {
  const [pttActive, setPttActive] = useState(false);
  const [liveActive, setLiveActive] = useState(false);
  const [liveStatus, setLiveStatus] = useState<string | null>(null);
  const [idleRemainingSec, setIdleRemainingSec] = useState(idleTimeoutSec);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAudioCtxRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const countdownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const idleTimeoutRef = useRef(idleTimeoutSec);

  useEffect(() => {
    idleTimeoutRef.current = idleTimeoutSec;
    if (!liveActive) {
      setIdleRemainingSec(idleTimeoutSec);
    }
  }, [idleTimeoutSec, liveActive]);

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

  const stopLiveVoice = useCallback((quiet = false) => {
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
    setIdleRemainingSec(idleTimeoutRef.current);
    if (!quiet) {
      onStatusMessage('Live Voice session stopped.');
    }
  }, [onStatusMessage]);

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

  const toggleLiveVoice = useCallback(async () => {
    if (liveActive) {
      stopLiveVoice();
      return;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws/live`);
    wsRef.current = ws;
    setLiveActive(true);
    setIdleRemainingSec(idleTimeoutRef.current);
    setLiveStatus('Connecting Live Voice...');

    countdownTimerRef.current = setInterval(() => {
      setIdleRemainingSec((prev) => {
        if (prev <= 1) {
          stopLiveVoice(true);
          onStatusMessage(`Live Voice auto-disconnected after ${idleTimeoutRef.current}s of silence.`);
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
        } else if (msg.type === 'audio' && msg.data) {
          setIdleRemainingSec(idleTimeoutRef.current);
          playPcm24k(msg.data);
        } else if (msg.type === 'interrupted') {
          nextStartTimeRef.current = 0;
        } else if (msg.type === 'yielded' || msg.type === 'idle_timeout' || msg.type === 'aborted') {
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
  }, [liveActive, stopLiveVoice, onStatusMessage, playPcm24k]);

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
    togglePtt,
    toggleLiveVoice,
    stopLiveVoice,
  };
}

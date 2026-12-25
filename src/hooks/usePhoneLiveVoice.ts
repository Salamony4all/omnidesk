import { useCallback, useEffect, useRef, useState } from 'react';

interface UsePhoneLiveVoiceOptions {
  remoteFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onStatus: (text: string | null) => void;
  onError: (text: string) => void;
}

function rmsLevel(samples: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) {
    sum += samples[i] * samples[i];
  }
  return Math.min(1, Math.sqrt(sum / Math.max(1, samples.length)) * 4);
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

export function usePhoneLiveVoice({ remoteFetch, onStatus, onError }: UsePhoneLiveVoiceOptions) {
  const [active, setActive] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [aiMuted, setAiMuted] = useState(false);
  const [userLevel, setUserLevel] = useState(0);
  const [aiLevel, setAiLevel] = useState(0);
  const [transcript, setTranscript] = useState('');

  const wsRef = useRef<WebSocket | null>(null);
  const generationRef = useRef(0);
  const activeRef = useRef(false);
  const aiMutedRef = useRef(false);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const playingRef = useRef(new Set<AudioBufferSourceNode>());
  const nextStartRef = useRef(0);
  const userLevelRef = useRef(0);
  const aiLevelRef = useRef(0);
  const levelTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const publishLevels = useCallback(() => {
    setUserLevel(userLevelRef.current);
    setAiLevel(aiLevelRef.current);
    const nativeHost = (
      window as unknown as {
        OmniPhoneLiveNative?: {
          onLevels?: (user: number, ai: number, active: boolean, muted: boolean) => void;
        };
      }
    ).OmniPhoneLiveNative;
    nativeHost?.onLevels?.(userLevelRef.current, aiLevelRef.current, activeRef.current, aiMutedRef.current);
  }, []);

  const stopPlayback = useCallback(() => {
    for (const source of playingRef.current) {
      try {
        source.stop();
      } catch {
        // already ended
      }
    }
    playingRef.current.clear();
    nextStartRef.current = 0;
    aiLevelRef.current = 0;
  }, []);

  const stopCapture = useCallback(() => {
    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {
        // ignore
      }
      processorRef.current = null;
    }
    mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
    mediaStreamRef.current = null;
    void inputCtxRef.current?.close().catch(() => {});
    inputCtxRef.current = null;
    void outputCtxRef.current?.close().catch(() => {});
    outputCtxRef.current = null;
    userLevelRef.current = 0;
  }, []);

  const stop = useCallback(
    (quiet = false) => {
      generationRef.current += 1;
      activeRef.current = false;
      setActive(false);
      setConnecting(false);
      setTranscript('');
      stopPlayback();
      stopCapture();
      if (levelTimerRef.current) {
        clearInterval(levelTimerRef.current);
        levelTimerRef.current = null;
      }
      const socket = wsRef.current;
      wsRef.current = null;
      if (socket && socket.readyState <= WebSocket.OPEN) {
        try {
          socket.close(1000, 'Phone live voice stopped');
        } catch {
          // ignore
        }
      }
      publishLevels();
      if (!quiet) onStatus(null);
    },
    [onStatus, publishLevels, stopCapture, stopPlayback],
  );

  const playAiAudio = useCallback(
    (base64Audio: string) => {
      const samples = pcm16Base64ToFloat32(base64Audio);
      aiLevelRef.current = Math.max(aiLevelRef.current, rmsLevel(samples));
      if (aiMutedRef.current) return;
      if (!outputCtxRef.current) {
        outputCtxRef.current = new AudioContext({ sampleRate: 24000 });
      }
      const ctx = outputCtxRef.current;
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
      const buffer = ctx.createBuffer(1, samples.length, 24000);
      buffer.getChannelData(0).set(samples);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      playingRef.current.add(source);
      source.onended = () => playingRef.current.delete(source);
      const startAt = Math.max(ctx.currentTime, nextStartRef.current);
      source.start(startAt);
      nextStartRef.current = startAt + buffer.duration;
    },
    [],
  );

  const startMic = useCallback(
    async (generation: number) => {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('This phone cannot open the microphone for Gemini Live.');
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (generation !== generationRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      mediaStreamRef.current = stream;
      const inputCtx = new AudioContext({ sampleRate: 16000 });
      if (inputCtx.state === 'suspended') await inputCtx.resume().catch(() => {});
      inputCtxRef.current = inputCtx;
      const source = inputCtx.createMediaStreamSource(stream);
      const processor = inputCtx.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;
      processor.onaudioprocess = (event) => {
        if (generation !== generationRef.current || wsRef.current?.readyState !== WebSocket.OPEN) return;
        const float32 = event.inputBuffer.getChannelData(0);
        userLevelRef.current = rmsLevel(float32);
        const pcm16 = new Int16Array(float32.length);
        for (let i = 0; i < float32.length; i += 1) {
          const sample = Math.max(-1, Math.min(1, float32[i]));
          pcm16[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
        }
        const bytes = new Uint8Array(pcm16.buffer);
        let binary = '';
        for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
        wsRef.current.send(JSON.stringify({ audio: btoa(binary) }));
      };
      source.connect(processor);
      processor.connect(inputCtx.destination);
    },
    [],
  );

  const start = useCallback(async () => {
    if (activeRef.current || connecting) return;
    const generation = ++generationRef.current;
    activeRef.current = true;
    setActive(true);
    setConnecting(true);
    setTranscript('');
    aiMutedRef.current = false;
    setAiMuted(false);
    onStatus('Starting Gemini Live…');

    try {
      await startMic(generation);
      if (generation !== generationRef.current) return;

      const ticketRes = await remoteFetch('/api/remote/sse-ticket', { method: 'POST' });
      const ticketData = (await ticketRes.json()) as { ok?: boolean; ticket?: string; error?: string };
      if (!ticketData.ok || !ticketData.ticket) {
        throw new Error(ticketData.error || 'Unable to start Gemini Live.');
      }
      if (generation !== generationRef.current) return;

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(
        `${protocol}//${window.location.host}/api/remote/live?ticket=${encodeURIComponent(ticketData.ticket)}`,
      );
      wsRef.current = socket;

      socket.onmessage = (event) => {
        if (wsRef.current !== socket) return;
        try {
          const msg = JSON.parse(String(event.data)) as {
            type?: string;
            message?: string;
            text?: string;
            data?: string;
            muted?: boolean;
            active?: boolean;
            reason?: string;
            name?: string;
            status?: string;
          };
          if (msg.type === 'status') {
            setConnecting(false);
            onStatus('Gemini Live is listening. Speak to control this phone.');
            socket.send(JSON.stringify({ type: 'voice', enabled: true }));
            socket.send(JSON.stringify({ type: 'output_mute', muted: false }));
          } else if (msg.type === 'input_transcript' && msg.text) {
            setTranscript(msg.text);
          } else if (msg.type === 'output_transcript' && msg.text) {
            setTranscript(msg.text);
          } else if (msg.type === 'audio' && msg.data) {
            playAiAudio(msg.data);
          } else if (msg.type === 'interrupted') {
            stopPlayback();
          } else if (msg.type === 'output_mute_status') {
            const muted = Boolean(msg.muted);
            aiMutedRef.current = muted;
            setAiMuted(muted);
            if (muted) stopPlayback();
          } else if (msg.type === 'tool_status' && msg.status === 'running' && msg.name) {
            onStatus(`Gemini Live is using ${msg.name}…`);
          } else if (msg.type === 'tool_status') {
            onStatus('Gemini Live is listening. Speak to control this phone.');
          } else if (msg.type === 'error') {
            onError(msg.message || 'Gemini Live could not start.');
            stop(true);
          } else if (msg.type === 'idle_timeout' || msg.type === 'aborted' || msg.type === 'yielded') {
            onStatus(msg.reason || msg.message || 'Gemini Live paused.');
            stop(true);
          }
        } catch {
          // Ignore malformed live packets
        }
      };
      socket.onerror = () => {
        if (wsRef.current !== socket) return;
        onError('Gemini Live could not connect. Keep the phone paired and try again.');
        stop(true);
      };
      socket.onclose = () => {
        if (wsRef.current === socket) stop(true);
      };

      if (levelTimerRef.current) clearInterval(levelTimerRef.current);
      levelTimerRef.current = setInterval(() => {
        aiLevelRef.current *= 0.72;
        userLevelRef.current *= 0.86;
        publishLevels();
      }, 80);
    } catch (err) {
      if (generation !== generationRef.current) return;
      onError(err instanceof Error ? err.message : 'Could not start Gemini Live.');
      stop(true);
    }
  }, [connecting, onError, onStatus, playAiAudio, publishLevels, remoteFetch, startMic, stop, stopPlayback]);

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

  useEffect(() => {
    return () => stop(true);
  }, [stop]);

  return {
    active,
    activeRef,
    connecting,
    aiMuted,
    userLevel,
    aiLevel,
    transcript,
    start,
    stop,
    toggleAiMute,
  };
}

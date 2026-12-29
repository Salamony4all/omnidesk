import { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CornerDownLeft,
  Crosshair,
  Keyboard,
  Maximize2,
  Minimize2,
  Monitor,
  Pause,
  Play,
  RefreshCw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { RemoteStreamMode, ScreenAnnotation } from '../../shared/types.ts';
import {
  clampPanOffset,
  computeZoomedTapNormCoords,
  QUICK_REMOTE_HOTKEYS,
  type RemoteTransportBadge,
} from '../../shared/remote-ui-utils.ts';
import { RemotePointerGuard } from '../../shared/phone-control-guard.ts';

export interface ScreenFrameState {
  seq?: number;
  bytes?: Uint8Array;
  mimeType?: string;
  objectUrl?: string;
  width: number;
  height: number;
  activeWindow: string;
  timestamp: string;
  hash: string;
}

export interface RemoteAiCursorState {
  x: number;
  y: number;
  action?: string;
}

export type TapMode = 'click' | 'double_click' | 'right_click';

const ZOOM_LEVELS = [1, 1.75, 2.5] as const;
const STREAM_MODE_ORDER: readonly RemoteStreamMode[] = ['fluid', 'balanced', 'saver'];
const STREAM_MODE_LABELS: Record<RemoteStreamMode, string> = {
  fluid: 'Fluid',
  balanced: 'Balanced',
  saver: 'Saver',
};

type AnnotationColorKey = NonNullable<ScreenAnnotation['color']>;

const ANNOTATION_STROKE: Record<AnnotationColorKey, string> = {
  indigo: '#6366f1',
  emerald: '#10b981',
  amber: '#f59e0b',
  rose: '#f43f5e',
  sky: '#0ea5e9',
};

const ANNOTATION_BADGE_BG: Record<AnnotationColorKey, string> = {
  indigo: 'bg-indigo-600/95 text-white border-indigo-400/50',
  emerald: 'bg-emerald-600/95 text-white border-emerald-400/50',
  amber: 'bg-amber-500/95 text-zinc-950 border-amber-300/60',
  rose: 'bg-rose-600/95 text-white border-rose-400/50',
  sky: 'bg-sky-600/95 text-white border-sky-400/50',
};

interface RemoteScreenStageProps {
  screenFrame: ScreenFrameState | null;
  rtcStream?: MediaStream | null;
  screenNotice: string | null;
  screenStreaming: boolean;
  disconnected?: boolean;
  streamMode: RemoteStreamMode;
  streamTransport: 'webrtc' | 'ws' | 'http';
  transportBadge?: RemoteTransportBadge;
  compactLandscape?: boolean;
  compactSplit?: boolean;
  annotations: ScreenAnnotation[];
  aiCursor?: RemoteAiCursorState | null;
  touchBusy: boolean;
  touchFeedback: string | null;
  fullscreen: boolean;
  onToggleFullscreen: (next: boolean) => void;
  onToggleStreaming: () => void;
  onChangeStreamMode: (mode: RemoteStreamMode) => void;
  onRefreshFrame: () => void;
  onReconnect?: () => void;
  onCancelDrag?: () => void;
  onZoomChange?: (zoom: number) => void;
  onSendPointerMove?: (x: number, y: number) => void;
  onSendTouchAction: (payload: Record<string, unknown>, label: string) => Promise<void>;
}

export function RemoteScreenStage({
  screenFrame,
  rtcStream = null,
  screenNotice,
  screenStreaming,
  disconnected = false,
  streamMode,
  streamTransport,
  transportBadge,
  compactLandscape = false,
  compactSplit = false,
  annotations,
  aiCursor,
  touchBusy,
  touchFeedback,
  fullscreen,
  onToggleFullscreen,
  onToggleStreaming,
  onChangeStreamMode,
  onRefreshFrame,
  onReconnect,
  onCancelDrag,
  onZoomChange,
  onSendPointerMove,
  onSendTouchAction,
}: RemoteScreenStageProps) {
  const [tapMode, setTapMode] = useState<TapMode>('click');
  const [precisionMode, setPrecisionMode] = useState(false);
  const [cursorNorm, setCursorNorm] = useState<{ x: number; y: number }>({ x: 500, y: 500 });
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [showKeyboardBar, setShowKeyboardBar] = useState(false);
  const [remoteTypeText, setRemoteTypeText] = useState('');
  const [tapRipple, setTapRipple] = useState<{ xPct: number; yPct: number; id: number } | null>(
    null,
  );
  const [dragPreview, setDragPreview] = useState<{
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
  } | null>(null);

  const [videoReady, setVideoReady] = useState(false);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastMoveSentAtRef = useRef<number>(0);
  const pointerGuardRef = useRef<RemotePointerGuard>(new RemotePointerGuard());
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStateRef = useRef<{
    initialDistance: number;
    initialZoom: number;
    initialPan: { x: number; y: number };
    initialMidX: number;
    initialMidY: number;
  } | null>(null);
  const hasLiveVisual = Boolean((rtcStream && videoReady) || screenFrame);
  const lastFrameAtRef = useRef<number>(0);
  const [signalLost, setSignalLost] = useState(false);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startNormX: number;
    startNormY: number;
    lastX: number;
    lastY: number;
    moved: boolean;
    mode: 'pan' | 'cursor' | 'drag';
  } | null>(null);

  const zoomDisplay = Math.round(zoom * 100) / 100;

  useEffect(() => {
    pointerGuardRef.current.markViewportChanged(Date.now());
    onZoomChange?.(zoom);
    if (zoom <= 1.01) {
      setPan({ x: 0, y: 0 });
    }
  }, [zoom, onZoomChange]);

  useEffect(() => {
    pointerGuardRef.current.markViewportChanged(Date.now());
  }, [fullscreen]);

  // Safety guard: release any active drag cleanly if connection drops or idles out
  useEffect(() => {
    if (disconnected && pointerGuardRef.current.endDrag()) {
      dragRef.current = null;
      setDragPreview(null);
      onCancelDrag?.();
    }
  }, [disconnected, onCancelDrag]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (pointerGuardRef.current.checkDragExpired(Date.now())) {
        dragRef.current = null;
        setDragPreview(null);
        onCancelDrag?.();
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [onCancelDrag]);

  // A frame that stops arriving (PC locked/asleep, bridge dropped, WS dead) must not
  // leave a black or frozen image on screen with no explanation.
  useEffect(() => {
    if (!screenFrame) return;
    lastFrameAtRef.current = Date.now();
    setSignalLost(false);
  }, [screenFrame]);

  useEffect(() => {
    if (!hasLiveVisual) {
      setSignalLost(false);
      return;
    }
    const timer = window.setInterval(() => {
      if (lastFrameAtRef.current && Date.now() - lastFrameAtRef.current > 6000) {
              setSignalLost(true);
            }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [hasLiveVisual, screenFrame]);

  // Attach hardware-accelerated WebRTC MediaStream to <video> whenever available or after fullscreen remount
  useEffect(() => {
    const video = videoRef.current;
    if (!rtcStream) {
      setVideoReady(false);
      if (video && video.srcObject) {
        video.srcObject = null;
      }
      return;
    }
    if (!video) return;
    if (video.srcObject !== rtcStream) {
      video.srcObject = rtcStream;
    }
    if (video.readyState >= 2 && video.videoWidth > 0) {
      setVideoReady(true);
    }
    void video.play().catch(() => {});
  }, [rtcStream, fullscreen]);

  // Paint incoming binary WebSocket frames (or HTTP fallback blob URLs) directly to <canvas>
  // via createImageBitmap for zero-flicker, zero-GC-churn live desktop streaming.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !screenFrame) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    let cancelled = false;

    const drawBitmap = (source: ImageBitmap | HTMLImageElement, w: number, h: number) => {
      if (cancelled) return;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      ctx.drawImage(source, 0, 0, w, h);
    };

    if (screenFrame.bytes && screenFrame.bytes.byteLength > 0) {
      const copy = new Uint8Array(screenFrame.bytes.byteLength);
      copy.set(screenFrame.bytes);
      const blob = new Blob([copy], { type: screenFrame.mimeType || 'image/jpeg' });
      if (typeof createImageBitmap === 'function') {
        createImageBitmap(blob)
          .then((bitmap) => {
            try {
              drawBitmap(bitmap, bitmap.width, bitmap.height);
            } finally {
              bitmap.close();
            }
          })
          .catch(() => {
            // Ignore transient decode error on corrupted frame
          });
      } else {
        const tempUrl = URL.createObjectURL(blob);
        const img = new Image();
        img.onload = () => {
          drawBitmap(img, img.naturalWidth || screenFrame.width, img.naturalHeight || screenFrame.height);
          URL.revokeObjectURL(tempUrl);
        };
        img.onerror = () => URL.revokeObjectURL(tempUrl);
        img.src = tempUrl;
      }
    } else if (screenFrame.objectUrl) {
      const img = new Image();
      img.onload = () => {
        drawBitmap(img, img.naturalWidth || screenFrame.width, img.naturalHeight || screenFrame.height);
      };
      img.src = screenFrame.objectUrl;
    }

    return () => {
      cancelled = true;
    };
  }, [screenFrame]);

  const cycleZoom = () => {
    setZoom((current) => {
      const nextPreset = ZOOM_LEVELS.find((lvl) => lvl > current + 0.08);
      return nextPreset ?? ZOOM_LEVELS[0];
    });
  };

  const resetZoom = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const cycleStreamMode = () => {
    const idx = STREAM_MODE_ORDER.indexOf(streamMode);
    const next = STREAM_MODE_ORDER[(idx + 1) % STREAM_MODE_ORDER.length];
    onChangeStreamMode(next);
  };

  const mapClientToNorm = (clientX: number, clientY: number) => {
    const stage = stageRef.current;
    if (!stage) return { normX: 500, normY: 500 };
    const rect = stage.getBoundingClientRect();
    return computeZoomedTapNormCoords({
      clientX,
      clientY,
      rectLeft: rect.left,
      rectTop: rect.top,
      rectWidth: rect.width,
      rectHeight: rect.height,
      zoom,
      panX: pan.x,
      panY: pan.y,
    });
  };

  const triggerClickAtNorm = (normX: number, normY: number, modeOverride?: TapMode) => {
    if (touchBusy) return;
    const tapCheck = pointerGuardRef.current.shouldAcceptTap(Date.now());
    if (!tapCheck.allowed) return;
    const activeMode = modeOverride ?? tapMode;
    const rippleId = Date.now();
    setTapRipple({ xPct: normX / 10, yPct: normY / 10, id: rippleId });
    setTimeout(() => setTapRipple((prev) => (prev?.id === rippleId ? null : prev)), 650);

    const actionLabel =
      activeMode === 'double_click'
        ? `Double-clicked (${normX}, ${normY})`
        : activeMode === 'right_click'
          ? `Right-clicked (${normX}, ${normY})`
          : `Clicked (${normX}, ${normY})`;
    void onSendTouchAction({ action: activeMode, x: normX, y: normY }, actionLabel);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!hasLiveVisual || disconnected) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // Enter smooth two-finger pinch-to-zoom when a second pointer touches the stage
    if (activePointersRef.current.size === 2) {
      if (pointerGuardRef.current.endDrag()) {
        onCancelDrag?.();
      }
      dragRef.current = null;
      setDragPreview(null);
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      pinchStateRef.current = {
        initialDistance: dist,
        initialZoom: zoom,
        initialPan: { ...pan },
        initialMidX: (pts[0].x + pts[1].x) / 2,
        initialMidY: (pts[0].y + pts[1].y) / 2,
      };
      pointerGuardRef.current.markViewportChanged(Date.now());
      return;
    }

    if (activePointersRef.current.size > 2 || pinchStateRef.current) return;

    const startNorm = mapClientToNorm(e.clientX, e.clientY);
    const mode: 'pan' | 'cursor' | 'drag' = precisionMode
      ? 'cursor'
      : zoom > 1.01
        ? 'pan'
        : 'drag';
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startNormX: startNorm.normX,
      startNormY: startNorm.normY,
      lastX: e.clientX,
      lastY: e.clientY,
      moved: false,
      mode,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    const stage = stageRef.current;
    if (!stage) return;

    // Two-finger pinch-to-zoom + midpoint pan
    if (pinchStateRef.current && activePointersRef.current.size >= 2) {
      const pts = Array.from(activePointersRef.current.values());
      const currentDist = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const nextZoom = Math.max(
        1,
        Math.min(3, pinchStateRef.current.initialZoom * (currentDist / pinchStateRef.current.initialDistance)),
      );
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      const rect = stage.getBoundingClientRect();
      setZoom(nextZoom);
      if (nextZoom <= 1.01) {
        setPan({ x: 0, y: 0 });
      } else if (rect.width > 0 && rect.height > 0) {
        const clamped = clampPanOffset({
          panX: pinchStateRef.current.initialPan.x + (midX - pinchStateRef.current.initialMidX),
          panY: pinchStateRef.current.initialPan.y + (midY - pinchStateRef.current.initialMidY),
          zoom: nextZoom,
          width: rect.width,
          height: rect.height,
        });
        setPan({ x: clamped.panX, y: clamped.panY });
      }
      pointerGuardRef.current.markViewportChanged(Date.now());
      return;
    }

    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    const dx = e.clientX - drag.lastX;
    const dy = e.clientY - drag.lastY;
    const totalMove = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
    const moveThreshold = drag.mode === 'drag' ? 14 : 6;
    const newlyMoved = !drag.moved && totalMove > moveThreshold;
    if (newlyMoved) {
      drag.moved = true;
      if (drag.mode === 'drag') {
        pointerGuardRef.current.startDrag(Date.now());
      }
    }
    drag.lastX = e.clientX;
    drag.lastY = e.clientY;

    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    if (drag.mode === 'cursor') {
      const speed = 1.25 / zoom;
      setCursorNorm((prev) => {
        const nextX = Math.round(Math.min(Math.max(prev.x + (dx / rect.width) * 1000 * speed, 0), 1000));
        const nextY = Math.round(Math.min(Math.max(prev.y + (dy / rect.height) * 1000 * speed, 0), 1000));
        const now = Date.now();
        if (onSendPointerMove && now - lastMoveSentAtRef.current >= 48) {
          lastMoveSentAtRef.current = now;
          onSendPointerMove(nextX, nextY);
        }
        return { x: nextX, y: nextY };
      });
    } else if (drag.mode === 'pan' && zoom > 1.01 && drag.moved) {
      setPan((prev) => {
        const clamped = clampPanOffset({
          panX: prev.x + dx,
          panY: prev.y + dy,
          zoom,
          width: rect.width,
          height: rect.height,
        });
        return { x: clamped.panX, y: clamped.panY };
      });
    } else if (drag.mode === 'drag' && drag.moved) {
      pointerGuardRef.current.updateDrag(Date.now());
      const currentNorm = mapClientToNorm(e.clientX, e.clientY);
      setDragPreview({
        fromX: drag.startNormX,
        fromY: drag.startNormY,
        toX: currentNorm.normX,
        toY: currentNorm.normY,
      });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    activePointersRef.current.delete(e.pointerId);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    if (pinchStateRef.current) {
      if (activePointersRef.current.size < 2) {
        pinchStateRef.current = null;
        pointerGuardRef.current.markViewportChanged(Date.now());
      }
      dragRef.current = null;
      setDragPreview(null);
      return;
    }

    const drag = dragRef.current;
    const stage = stageRef.current;
    dragRef.current = null;
    setDragPreview(null);
    if (!drag || !stage || !hasLiveVisual || disconnected) {
      if (pointerGuardRef.current.endDrag()) {
        onCancelDrag?.();
      }
      return;
    }

    if (drag.mode === 'drag' && drag.moved) {
      pointerGuardRef.current.endDrag();
      const endNorm = mapClientToNorm(e.clientX, e.clientY);
      void onSendTouchAction(
        {
          action: 'drag',
          x: drag.startNormX,
          y: drag.startNormY,
          toX: endNorm.normX,
          toY: endNorm.normY,
        },
        `Dragged (${drag.startNormX}, ${drag.startNormY}) → (${endNorm.normX}, ${endNorm.normY})`,
      );
      return;
    }

    if (drag.moved) return;

    if (precisionMode) {
      triggerClickAtNorm(cursorNorm.x, cursorNorm.y);
      return;
    }

    const mapped = mapClientToNorm(e.clientX, e.clientY);
    triggerClickAtNorm(mapped.normX, mapped.normY);
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) {
      pinchStateRef.current = null;
    }
    dragRef.current = null;
    setDragPreview(null);
    if (pointerGuardRef.current.endDrag()) {
      onCancelDrag?.();
    }
  };

  const handleSendTypeText = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = remoteTypeText.trim();
    if (!text) return;
    await onSendTouchAction({ action: 'type', text }, `Typed "${text.slice(0, 18)}"`);
    setRemoteTypeText('');
  };

  const hasAnnotations = annotations.length > 0;

  const annotationOverlay = (hasAnnotations || dragPreview) && (
    <div
      data-testid="remote-annotations-layer"
      className="pointer-events-none absolute inset-0 z-10 overflow-hidden"
    >
      <svg
        viewBox="0 0 1000 562.5"
        preserveAspectRatio="none"
        className="w-full h-full"
        aria-hidden="true"
      >
        <defs>
          {(['indigo', 'emerald', 'amber', 'rose', 'sky'] as const).map((color) => (
            <marker
              key={color}
              id={`remote-arrow-${color}`}
              markerWidth="8"
              markerHeight="8"
              refX="6"
              refY="4"
              orient="auto"
            >
              <path d="M0,1 L7,4 L0,7 Z" fill={ANNOTATION_STROKE[color]} />
            </marker>
          ))}
        </defs>

        {annotations.map((ann) => {
          const colorKey: AnnotationColorKey = ann.color ?? 'indigo';
          const stroke = ANNOTATION_STROKE[colorKey] || ANNOTATION_STROKE.indigo;
          const sy = (normY: number) => normY * 0.5625;
          if (ann.kind === 'circle') {
            const r = Math.max(16, Math.round((ann.width ?? 76) * 0.36));
            return (
              <g key={ann.id}>
                <circle
                  cx={ann.x}
                  cy={sy(ann.y)}
                  r={r}
                  fill={stroke}
                  fillOpacity="0.14"
                  stroke={stroke}
                  strokeWidth="3.5"
                />
              </g>
            );
          }
          if (ann.kind === 'box') {
            const w = ann.width ?? 140;
            const h = (ann.height ?? 72) * 0.5625;
            return (
              <rect
                key={ann.id}
                x={Math.max(0, ann.x - w / 2)}
                y={Math.max(0, sy(ann.y) - h / 2)}
                width={w}
                height={h}
                rx="10"
                fill={stroke}
                fillOpacity="0.12"
                stroke={stroke}
                strokeWidth="3.5"
              />
            );
          }
          if (ann.kind === 'arrow') {
            const toX = ann.toX ?? Math.min(980, ann.x + 120);
            const toY = ann.toY ?? Math.min(980, ann.y + 80);
            return (
              <line
                key={ann.id}
                x1={ann.x}
                y1={sy(ann.y)}
                x2={toX}
                y2={sy(toY)}
                stroke={stroke}
                strokeWidth="4"
                strokeLinecap="round"
                markerEnd={`url(#remote-arrow-${colorKey})`}
              />
            );
          }
          return (
            <circle
              key={ann.id}
              cx={ann.x}
              cy={sy(ann.y)}
              r="8"
              fill={stroke}
              stroke="#ffffff"
              strokeWidth="2.5"
            />
          );
        })}

        {dragPreview && (
          <line
            x1={dragPreview.fromX}
            y1={dragPreview.fromY * 0.5625}
            x2={dragPreview.toX}
            y2={dragPreview.toY * 0.5625}
            stroke="#10b981"
            strokeWidth="3.5"
            strokeDasharray="10 7"
            strokeLinecap="round"
          />
        )}
      </svg>

      {annotations
        .filter((ann) => Boolean(ann.label))
        .map((ann) => {
          const colorKey: AnnotationColorKey = ann.color ?? 'indigo';
          const badgeClass = ANNOTATION_BADGE_BG[colorKey] || ANNOTATION_BADGE_BG.indigo;
          const topPct = Math.min(92, Math.max(4, ann.y / 10 - 5));
          const leftPct = Math.min(86, Math.max(14, ann.x / 10));
          return (
            <div
              key={`${ann.id}-label`}
              data-testid="remote-annotation-label"
              style={{ left: `${leftPct}%`, top: `${topPct}%` }}
              className={`absolute -translate-x-1/2 -translate-y-full px-2 py-0.5 rounded-md border text-[11px] font-medium shadow-sm whitespace-nowrap max-w-[200px] truncate ${badgeClass}`}
            >
              {ann.label}
            </div>
          );
        })}
    </div>
  );

  const stageViewport = (
    <div
      ref={stageRef}
      data-testid="remote-screen-stage"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      className={`relative rounded-xl overflow-hidden bg-zinc-950 border border-zinc-200/70 dark:border-white/[0.08] select-none touch-none ${
        fullscreen
          ? 'flex-1 flex items-center justify-center min-h-0'
          : compactLandscape
            ? 'flex-1 min-h-[140px] w-full flex items-center justify-center'
            : compactSplit
              ? 'w-full aspect-video max-h-[25dvh] mx-auto flex items-center justify-center'
              : 'w-full aspect-video'
      }`}
    >
      <div
        className="relative w-full h-full flex items-center justify-center transition-transform duration-75 ease-out will-change-transform"
        style={{
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          transformOrigin: 'center center',
        }}
      >
        {(!rtcStream || !videoReady) && (
          <canvas
            ref={canvasRef}
            data-testid="remote-live-canvas"
            aria-label="Live PC screen — tap to click or drag"
            className={`block pointer-events-none select-none ${
              screenFrame
                ? fullscreen || compactLandscape
                  ? 'max-w-full max-h-full object-contain'
                  : 'w-full h-full object-contain'
                : 'w-full h-full opacity-0'
            }`}
          />
        )}

        {rtcStream && (
          <video
            ref={videoRef}
            data-testid="remote-live-video"
            autoPlay
            playsInline
            muted
            onLoadedData={() => setVideoReady(true)}
            onPlaying={() => setVideoReady(true)}
            aria-label="Live WebRTC PC video — tap to click or drag"
            className={`block pointer-events-none select-none ${
              videoReady
                ? fullscreen || compactLandscape
                  ? 'max-w-full max-h-full object-contain'
                  : 'w-full h-full object-contain'
                : 'absolute inset-0 w-full h-full opacity-0'
            }`}
          />
        )}

        {signalLost || disconnected || (!hasLiveVisual && screenNotice) ? (
                          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-zinc-950/95 px-5 text-center">
                            <p className="text-xs font-medium leading-relaxed text-zinc-200">
                              {screenNotice || 'Stream stalled — waiting for frames.'}
                            </p>
                    {onReconnect && (
                      <button
                        type="button"
                        onClick={onReconnect}
                        className="min-h-[36px] rounded-lg border border-white/15 bg-white/5 px-3 text-xs font-semibold text-zinc-100"
                      >
                        Reconnect
                      </button>
                    )}
                  </div>
                ) : !hasLiveVisual ? (
                  <div className="absolute inset-0 flex items-center justify-center px-5 text-center text-xs text-zinc-400">
                    Waiting for live PC stream...
                  </div>
                ) : null}

        {annotationOverlay}

        {aiCursor && (
          <span
            style={{ left: `${aiCursor.x / 10}%`, top: `${aiCursor.y / 10}%` }}
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 z-10 w-4 h-4 rounded-full border-2 border-indigo-400 bg-indigo-500/35 shadow-sm transition-all duration-100"
            aria-hidden="true"
          />
        )}

        {tapRipple && (
          <span
            style={{ left: `${tapRipple.xPct}%`, top: `${tapRipple.yPct}%` }}
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 z-10 w-7 h-7 rounded-full border-2 border-emerald-400 bg-emerald-400/20 animate-ping"
          />
        )}

        {precisionMode && (
          <div
            style={{ left: `${cursorNorm.x / 10}%`, top: `${cursorNorm.y / 10}%` }}
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 z-10"
            aria-hidden="true"
          >
            <div className="w-7 h-7 rounded-full border-2 border-emerald-400 bg-emerald-400/15 shadow-sm flex items-center justify-center">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            </div>
          </div>
        )}
      </div>

      {hasLiveVisual && zoom > 1.01 && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            resetZoom();
          }}
          aria-label="Reset screen zoom"
          className="absolute top-2 right-2 z-20 px-2.5 py-1 rounded-lg bg-zinc-950/75 text-white text-[11px] font-mono backdrop-blur-xs border border-white/15"
        >
          {zoomDisplay}× · Fit
        </button>
      )}

      {disconnected && hasLiveVisual && (
        <div
          data-testid="remote-frozen-overlay"
          className="absolute inset-0 z-20 bg-zinc-950/55 backdrop-blur-[2px] flex flex-col items-center justify-center gap-2.5 p-4 text-center"
        >
          <span className="text-xs font-medium text-zinc-100">
            Stream paused — showing last frame
          </span>
          {onReconnect && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onReconnect();
              }}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 rounded-xl text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-500 shadow-sm transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Reconnect
            </button>
          )}
        </div>
      )}
    </div>
  );

  const controlsToolbar = (
    <div className="space-y-2">
      {precisionMode && (
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={touchBusy || !hasLiveVisual}
            onClick={() => triggerClickAtNorm(cursorNorm.x, cursorNorm.y, 'click')}
            className="flex-1 min-h-[42px] px-3 rounded-xl text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 active:scale-[0.99] disabled:opacity-40 transition-all"
          >
            Click at Cursor
          </button>
          <button
            type="button"
            disabled={touchBusy || !hasLiveVisual}
            onClick={() => triggerClickAtNorm(cursorNorm.x, cursorNorm.y, 'double_click')}
            className="min-h-[42px] px-3.5 rounded-xl text-xs font-medium border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-white/[0.05] text-zinc-800 dark:text-zinc-100 disabled:opacity-40"
          >
            2×
          </button>
          <button
            type="button"
            disabled={touchBusy || !hasLiveVisual}
            onClick={() => triggerClickAtNorm(cursorNorm.x, cursorNorm.y, 'right_click')}
            className="min-h-[42px] px-3.5 rounded-xl text-xs font-medium border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-white/[0.05] text-zinc-800 dark:text-zinc-100 disabled:opacity-40"
          >
            Right
          </button>
        </div>
      )}

      {/* Primary Mobile Touch Toolbar — balanced single row on 390px portrait & landscape */}
      <div className="flex items-center justify-between gap-1.5">
        {!precisionMode ? (
          <div
            role="group"
            aria-label="Tap action mode"
            className="inline-flex items-center rounded-xl bg-zinc-100 dark:bg-white/[0.06] p-1 text-xs shrink-0"
          >
            {(
              [
                ['click', 'Tap'],
                ['double_click', '2×'],
                ['right_click', 'Right'],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                onClick={() => setTapMode(mode)}
                className={`min-h-[34px] min-w-[34px] px-2 rounded-lg font-medium transition-colors ${
                  tapMode === mode
                    ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-100 dark:text-zinc-950'
                    : 'text-zinc-600 dark:text-zinc-400'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        ) : (
          <span className="text-[11px] text-zinc-500 dark:text-zinc-400 pl-1 truncate">
            Drag screen to glide cursor
          </span>
        )}

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setPrecisionMode((v) => !v)}
            aria-label={precisionMode ? 'Exit precision cursor mode' : 'Precision cursor mode'}
            aria-pressed={precisionMode}
            title="Precision trackpad cursor"
            className={`min-h-[38px] min-w-[36px] inline-flex items-center justify-center rounded-xl border transition-colors ${
              precisionMode
                ? 'border-emerald-600 bg-emerald-600 text-white'
                : 'border-zinc-200 dark:border-white/[0.1] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06]'
            }`}
          >
            <Crosshair className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={cycleZoom}
            aria-label={`Zoom screen (${zoomDisplay}x)`}
            title={`Zoom (${zoomDisplay}× · pinch with two fingers)`}
            className={`min-h-[38px] min-w-[36px] px-1.5 inline-flex items-center justify-center gap-1 rounded-xl border text-xs font-mono transition-colors ${
              zoom > 1.01
                ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                : 'border-zinc-200 dark:border-white/[0.1] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06]'
            }`}
          >
            {zoom > 1.01 ? <ZoomOut className="w-3.5 h-3.5" /> : <ZoomIn className="w-4 h-4" />}
            {zoom > 1.01 && <span>{zoomDisplay}×</span>}
          </button>

          <button
            type="button"
            disabled={touchBusy}
            onClick={() => void onSendTouchAction({ action: 'scroll', delta: 4 }, 'Scrolled up')}
            aria-label="Scroll up"
            className="min-h-[38px] min-w-[36px] inline-flex items-center justify-center rounded-xl border border-zinc-200 dark:border-white/[0.1] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06] disabled:opacity-40"
          >
            <ArrowUp className="w-4 h-4" />
          </button>

          <button
            type="button"
            disabled={touchBusy}
            onClick={() => void onSendTouchAction({ action: 'scroll', delta: -4 }, 'Scrolled down')}
            aria-label="Scroll down"
            className="min-h-[38px] min-w-[36px] inline-flex items-center justify-center rounded-xl border border-zinc-200 dark:border-white/[0.1] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06] disabled:opacity-40"
          >
            <ArrowDown className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setShowKeyboardBar((v) => !v)}
            aria-label="Type text on PC"
            aria-pressed={showKeyboardBar}
            className={`min-h-[38px] min-w-[36px] inline-flex items-center justify-center rounded-xl border transition-colors ${
              showKeyboardBar
                ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                : 'border-zinc-200 dark:border-white/[0.1] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06]'
            }`}
          >
            <Keyboard className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Non-zooming (16px) Keyboard Input + Quick Shortcut Keys */}
      {showKeyboardBar && (
        <div className="space-y-2 pt-1">
          <form onSubmit={handleSendTypeText} className="flex items-center gap-1.5">
            <input
              type="text"
              value={remoteTypeText}
              onChange={(e) => setRemoteTypeText(e.target.value)}
              placeholder="Type directly on PC..."
              aria-label="Text to type on PC"
              className="flex-1 min-w-0 min-h-[42px] px-3 text-base rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-zinc-50 dark:bg-white/[0.05] focus:outline-none focus:border-zinc-900 dark:focus:border-white/40"
            />
            <button
              type="submit"
              disabled={touchBusy || !remoteTypeText.trim()}
              className="min-h-[42px] px-3.5 rounded-xl text-xs font-semibold bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 disabled:opacity-40 shrink-0"
            >
              Type
            </button>
            <button
              type="button"
              disabled={touchBusy}
              onClick={() =>
                void onSendTouchAction({ action: 'hotkey', keys: 'Enter' }, 'Pressed Enter')
              }
              aria-label="Press Enter"
              title="Press Enter"
              className="min-h-[42px] min-w-[42px] inline-flex items-center justify-center rounded-xl border border-zinc-200 dark:border-white/[0.12] text-zinc-700 dark:text-zinc-200 shrink-0"
            >
              <CornerDownLeft className="w-4 h-4" />
            </button>
          </form>

          <div
            role="group"
            aria-label="Quick PC shortcut keys"
            className="flex items-center gap-1.5 overflow-x-auto pb-0.5"
          >
            {QUICK_REMOTE_HOTKEYS.map((keyDef) => (
              <button
                key={keyDef.id}
                type="button"
                disabled={touchBusy}
                aria-label={keyDef.ariaLabel}
                onClick={() =>
                  void onSendTouchAction(
                    { action: 'hotkey', keys: keyDef.keys },
                    `Pressed ${keyDef.label}`,
                  )
                }
                className="min-h-[38px] px-3 rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.04] text-xs font-mono font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/[0.08] disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                {keyDef.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  const streamModeButton = (darkSurface: boolean) => (
    <button
      type="button"
      data-testid="stream-mode-btn"
      onClick={cycleStreamMode}
      aria-label={`Stream quality: ${STREAM_MODE_LABELS[streamMode]} (tap to switch)`}
      title={`Stream quality: ${STREAM_MODE_LABELS[streamMode]} (${
        streamTransport === 'webrtc'
          ? 'Live Video'
          : streamTransport === 'ws'
            ? 'Live Canvas'
            : 'Fallback'
      })`}
      className={`min-h-[34px] px-2 rounded-lg text-[11px] font-medium border transition-colors shrink-0 ${
        darkSurface
          ? 'bg-white/10 hover:bg-white/20 border-white/15 text-zinc-100'
          : 'border-zinc-200 dark:border-white/[0.1] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06]'
      }`}
    >
      {STREAM_MODE_LABELS[streamMode]}
    </button>
  );

  const transportLabelNode = transportBadge && (
    <span
      data-testid="remote-transport-badge"
      className={`inline-flex items-center gap-1 text-[11px] font-medium shrink-0 ${
        transportBadge.tone === 'amber'
          ? 'text-amber-600 dark:text-amber-400'
          : 'text-emerald-600 dark:text-emerald-400'
      }`}
    >
      <span
        className={`w-1.5 h-1.5 rounded-full ${
          transportBadge.tone === 'amber' ? 'bg-amber-500' : 'bg-emerald-500'
        }`}
        aria-hidden="true"
      />
      {transportBadge.label}
    </span>
  );

  if (fullscreen) {
    return (
      <div
        role="dialog"
        aria-label="Fullscreen PC Remote Screen"
        className="fixed inset-0 z-50 bg-zinc-950 text-zinc-100 flex flex-col p-3 gap-2.5 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))]"
      >
        <div className="shrink-0 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 text-xs">
            <Monitor className="w-4 h-4 text-zinc-400 shrink-0" />
            <span className="font-medium truncate">
              {screenFrame?.activeWindow || 'PC Live Screen'}
            </span>
            {transportLabelNode}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {touchFeedback && (
              <span className="text-xs text-emerald-400 font-medium mr-1">{touchFeedback}</span>
            )}
            {streamModeButton(true)}
            <button
              type="button"
              onClick={onToggleStreaming}
              aria-label={screenStreaming ? 'Stop live screen stream' : 'Start live screen stream'}
              className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 text-zinc-200"
            >
              {screenStreaming ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={onRefreshFrame}
              aria-label="Refresh screen"
              className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 text-zinc-200"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onToggleFullscreen(false)}
              className="min-h-[36px] px-3 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-medium inline-flex items-center gap-1.5"
            >
              <Minimize2 className="w-3.5 h-3.5" />
              Done
            </button>
          </div>
        </div>

        {stageViewport}

        <div className="shrink-0 bg-zinc-900/95 border border-white/10 rounded-2xl p-2.5">
          {controlsToolbar}
        </div>
      </div>
    );
  }

  return (
    <section
      className={`bg-white dark:bg-[#111114] border border-zinc-200/80 dark:border-white/[0.08] rounded-2xl overflow-hidden flex flex-col ${
        compactLandscape ? 'h-full min-h-0' : ''
      }`}
    >
      <div
        className={`shrink-0 ${
          compactSplit ? 'px-2.5 py-1.5' : `px-3 ${compactLandscape ? 'py-1.5' : 'py-2'}`
        } border-b border-zinc-200/70 dark:border-white/[0.06] flex items-center justify-between gap-2`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <Monitor className="w-4 h-4 text-zinc-500 shrink-0" />
          <span className="text-xs font-semibold truncate">
            {screenFrame?.activeWindow || 'PC Live Screen'}
          </span>
          {transportLabelNode}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {touchFeedback && (
            <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium mr-1 truncate max-w-[110px]">
              {touchFeedback}
            </span>
          )}
          {streamModeButton(false)}
          <button
            type="button"
            onClick={onToggleStreaming}
            aria-label={screenStreaming ? 'Stop live screen stream' : 'Start live screen stream'}
            className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06]"
          >
            {screenStreaming ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={onRefreshFrame}
            aria-label="Refresh screen"
            className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06]"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onToggleFullscreen(true)}
            aria-label="Fullscreen screen view"
            className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06]"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div
        className={
          compactLandscape
            ? 'flex-1 min-h-0 flex flex-col p-2 gap-2'
            : compactSplit
              ? 'p-2 space-y-1.5'
              : 'p-2.5 space-y-2.5'
        }
      >
        {stageViewport}
        <div className="shrink-0">{controlsToolbar}</div>
      </div>
    </section>
  );
}

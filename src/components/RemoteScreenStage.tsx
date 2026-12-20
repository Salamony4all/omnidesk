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
import {
  clampPanOffset,
  computeZoomedTapNormCoords,
  QUICK_REMOTE_HOTKEYS,
} from '../../shared/remote-ui-utils.ts';

export interface ScreenFrameState {
  objectUrl: string;
  width: number;
  height: number;
  activeWindow: string;
  timestamp: string;
  hash: string;
}

export type TapMode = 'click' | 'double_click' | 'right_click';

const ZOOM_LEVELS = [1, 1.75, 2.5] as const;

interface RemoteScreenStageProps {
  screenFrame: ScreenFrameState | null;
  screenNotice: string | null;
  screenStreaming: boolean;
  touchBusy: boolean;
  touchFeedback: string | null;
  fullscreen: boolean;
  onToggleFullscreen: (next: boolean) => void;
  onToggleStreaming: () => void;
  onRefreshFrame: () => void;
  onZoomChange?: (zoom: number) => void;
  onSendTouchAction: (payload: Record<string, unknown>, label: string) => Promise<void>;
}

export function RemoteScreenStage({
  screenFrame,
  screenNotice,
  screenStreaming,
  touchBusy,
  touchFeedback,
  fullscreen,
  onToggleFullscreen,
  onToggleStreaming,
  onRefreshFrame,
  onZoomChange,
  onSendTouchAction,
}: RemoteScreenStageProps) {
  const [tapMode, setTapMode] = useState<TapMode>('click');
  const [precisionMode, setPrecisionMode] = useState(false);
  const [cursorNorm, setCursorNorm] = useState<{ x: number; y: number }>({ x: 500, y: 500 });
  const [zoomIdx, setZoomIdx] = useState(0);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [showKeyboardBar, setShowKeyboardBar] = useState(false);
  const [remoteTypeText, setRemoteTypeText] = useState('');
  const [tapRipple, setTapRipple] = useState<{ xPct: number; yPct: number; id: number } | null>(
    null,
  );

  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    moved: boolean;
    mode: 'pan' | 'cursor';
  } | null>(null);

  const zoom = ZOOM_LEVELS[zoomIdx];

  useEffect(() => {
    onZoomChange?.(zoom);
    if (zoom <= 1) {
      setPan({ x: 0, y: 0 });
    }
  }, [zoom, onZoomChange]);

  const cycleZoom = () => {
    setZoomIdx((idx) => (idx + 1) % ZOOM_LEVELS.length);
  };

  const resetZoom = () => {
    setZoomIdx(0);
    setPan({ x: 0, y: 0 });
  };

  const triggerClickAtNorm = (normX: number, normY: number, modeOverride?: TapMode) => {
    if (touchBusy) return;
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
    if (!screenFrame) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      moved: false,
      mode: precisionMode ? 'cursor' : 'pan',
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const stage = stageRef.current;
    if (!drag || drag.pointerId !== e.pointerId || !stage) return;

    const dx = e.clientX - drag.lastX;
    const dy = e.clientY - drag.lastY;
    const totalMove = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
    if (totalMove > 6) {
      drag.moved = true;
    }
    drag.lastX = e.clientX;
    drag.lastY = e.clientY;

    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    if (drag.mode === 'cursor') {
      // Trackpad-style relative movement with subtle precision scaling when zoomed
      const speed = 1.25 / zoom;
      setCursorNorm((prev) => ({
        x: Math.round(Math.min(Math.max(prev.x + (dx / rect.width) * 1000 * speed, 0), 1000)),
        y: Math.round(Math.min(Math.max(prev.y + (dy / rect.height) * 1000 * speed, 0), 1000)),
      }));
    } else if (zoom > 1 && drag.moved) {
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
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const stage = stageRef.current;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (!drag || drag.moved || !stage || !screenFrame) return;

    if (precisionMode) {
      // Quick tap in precision mode triggers click at the current reticle position
      triggerClickAtNorm(cursorNorm.x, cursorNorm.y);
      return;
    }

    const rect = stage.getBoundingClientRect();
    const mapped = computeZoomedTapNormCoords({
      clientX: e.clientX,
      clientY: e.clientY,
      rectLeft: rect.left,
      rectTop: rect.top,
      rectWidth: rect.width,
      rectHeight: rect.height,
      zoom,
      panX: pan.x,
      panY: pan.y,
    });
    triggerClickAtNorm(mapped.normX, mapped.normY);
  };

  const handleSendTypeText = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = remoteTypeText.trim();
    if (!text) return;
    await onSendTouchAction({ action: 'type', text }, `Typed "${text.slice(0, 18)}"`);
    setRemoteTypeText('');
  };

  const stageViewport = (
    <div
      ref={stageRef}
      data-testid="remote-screen-stage"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => {
        dragRef.current = null;
      }}
      className={`relative rounded-xl overflow-hidden bg-zinc-950 border border-zinc-200/70 dark:border-white/[0.08] select-none touch-none ${
        fullscreen ? 'flex-1 flex items-center justify-center min-h-0' : 'w-full'
      }`}
    >
      {screenFrame ? (
        <div
          className="relative w-full h-full flex items-center justify-center transition-transform duration-75 ease-out will-change-transform"
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: 'center center',
          }}
        >
          <img
            src={screenFrame.objectUrl}
            alt="Live PC screen — tap to click"
            draggable={false}
            className={`block pointer-events-none select-none ${
              fullscreen ? 'max-w-full max-h-full object-contain' : 'w-full h-auto'
            }`}
          />

          {tapRipple && (
            <span
              style={{ left: `${tapRipple.xPct}%`, top: `${tapRipple.yPct}%` }}
              className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 w-7 h-7 rounded-full border-2 border-emerald-400 bg-emerald-400/20 animate-ping"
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
      ) : (
        <div className="w-full px-4 py-8 text-center text-xs text-zinc-400">
          {screenNotice || 'Waiting for PC screen frame...'}
        </div>
      )}

      {/* Subtle status overlay chips inside stage */}
      {screenFrame && zoom > 1 && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            resetZoom();
          }}
          aria-label="Reset screen zoom"
          className="absolute top-2 right-2 z-20 px-2.5 py-1 rounded-lg bg-zinc-950/75 text-white text-[11px] font-mono backdrop-blur-xs border border-white/15"
        >
          {zoom}× · Reset
        </button>
      )}
    </div>
  );

  const controlsToolbar = (
    <div className="space-y-2">
      {/* Precision Trackpad Dedicated Click Strip */}
      {precisionMode && (
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={touchBusy || !screenFrame}
            onClick={() => triggerClickAtNorm(cursorNorm.x, cursorNorm.y, 'click')}
            className="flex-1 min-h-[42px] px-3 rounded-xl text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 active:scale-[0.99] disabled:opacity-40 transition-all"
          >
            Click at Cursor
          </button>
          <button
            type="button"
            disabled={touchBusy || !screenFrame}
            onClick={() => triggerClickAtNorm(cursorNorm.x, cursorNorm.y, 'double_click')}
            className="min-h-[42px] px-3.5 rounded-xl text-xs font-medium border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-white/[0.05] text-zinc-800 dark:text-zinc-100 disabled:opacity-40"
          >
            2×
          </button>
          <button
            type="button"
            disabled={touchBusy || !screenFrame}
            onClick={() => triggerClickAtNorm(cursorNorm.x, cursorNorm.y, 'right_click')}
            className="min-h-[42px] px-3.5 rounded-xl text-xs font-medium border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-white/[0.05] text-zinc-800 dark:text-zinc-100 disabled:opacity-40"
          >
            Right
          </button>
        </div>
      )}

      {/* Primary Mobile Touch Toolbar — single balanced row on 390px portrait & landscape */}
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
                className={`min-h-[36px] min-w-[38px] px-2 rounded-lg font-medium transition-colors ${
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
            Drag screen to aim
          </span>
        )}

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setPrecisionMode((v) => !v)}
            aria-label={precisionMode ? 'Exit precision cursor mode' : 'Precision cursor mode'}
            aria-pressed={precisionMode}
            title="Precision trackpad cursor"
            className={`min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border transition-colors ${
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
            aria-label={`Zoom screen (${zoom}x)`}
            title={`Zoom (${zoom}×)`}
            className={`min-h-[40px] min-w-[40px] px-2 inline-flex items-center justify-center gap-1 rounded-xl border text-xs font-mono transition-colors ${
              zoom > 1
                ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                : 'border-zinc-200 dark:border-white/[0.1] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06]'
            }`}
          >
            {zoom > 1 ? <ZoomOut className="w-3.5 h-3.5" /> : <ZoomIn className="w-4 h-4" />}
            {zoom > 1 && <span>{zoom}×</span>}
          </button>

          <button
            type="button"
            disabled={touchBusy}
            onClick={() => void onSendTouchAction({ action: 'scroll', delta: 4 }, 'Scrolled up')}
            aria-label="Scroll up"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-zinc-200 dark:border-white/[0.1] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06] disabled:opacity-40"
          >
            <ArrowUp className="w-4 h-4" />
          </button>

          <button
            type="button"
            disabled={touchBusy}
            onClick={() => void onSendTouchAction({ action: 'scroll', delta: -4 }, 'Scrolled down')}
            aria-label="Scroll down"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-zinc-200 dark:border-white/[0.1] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06] disabled:opacity-40"
          >
            <ArrowDown className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setShowKeyboardBar((v) => !v)}
            aria-label="Type text on PC"
            aria-pressed={showKeyboardBar}
            className={`min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border transition-colors ${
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

  if (fullscreen) {
    return (
      <div
        role="dialog"
        aria-label="Fullscreen PC Remote Screen"
        className="fixed inset-0 z-50 bg-zinc-950 text-zinc-100 flex flex-col p-3 gap-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
      >
        <div className="shrink-0 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 text-xs">
            <Monitor className="w-4 h-4 text-zinc-400 shrink-0" />
            <span className="font-medium truncate">
              {screenFrame?.activeWindow || 'PC Live Screen'}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {touchFeedback && (
              <span className="text-xs text-emerald-400 font-medium mr-1">{touchFeedback}</span>
            )}
            <button
              type="button"
              onClick={onToggleStreaming}
              aria-label={screenStreaming ? 'Pause live feed' : 'Resume live feed'}
              className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 text-zinc-200"
            >
              {screenStreaming ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={onRefreshFrame}
              aria-label="Refresh screen"
              className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 text-zinc-200"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onToggleFullscreen(false)}
              className="min-h-[38px] px-3 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-medium inline-flex items-center gap-1.5"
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
    <section className="bg-white dark:bg-[#111114] border border-zinc-200/80 dark:border-white/[0.08] rounded-2xl overflow-hidden flex flex-col">
      <div className="px-3 py-2 border-b border-zinc-200/70 dark:border-white/[0.06] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Monitor className="w-4 h-4 text-zinc-500 shrink-0" />
          <span className="text-xs font-semibold truncate">
            {screenFrame?.activeWindow || 'PC Live Screen'}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {touchFeedback && (
            <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium mr-1">
              {touchFeedback}
            </span>
          )}
          <button
            type="button"
            onClick={onToggleStreaming}
            aria-label={screenStreaming ? 'Pause live feed' : 'Resume live feed'}
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06]"
          >
            {screenStreaming ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={onRefreshFrame}
            aria-label="Refresh screen"
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06]"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onToggleFullscreen(true)}
            aria-label="Fullscreen screen view"
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06]"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="p-2.5 space-y-2.5">
        {stageViewport}
        {controlsToolbar}
      </div>
    </section>
  );
}

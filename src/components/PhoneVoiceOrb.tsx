import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Mic, Square, Volume2, VolumeX, X } from 'lucide-react';
import type { ControlTarget } from '../../shared/types.ts';
import { formatPhoneVoiceOrbCaption } from '../../shared/remote-ui-utils.ts';
import {
  chooseBestCapsulePosition,
  clampCapsulePosition,
  snapDraggedPosition,
  type CapsulePoint,
  type CapsuleRect,
} from '../../shared/capsule-placement.ts';

interface PhoneVoiceOrbProps {
  visible: boolean;
  active: boolean;
  connecting?: boolean;
  handsFree?: boolean;
  speechDetected?: boolean;
  taskRunning?: boolean;
  activityHint?: string | null;
  activeTarget: ControlTarget;
  userLevel: number;
  aiLevel: number;
  aiMuted: boolean;
  transcript?: string;
  toolHint?: string | null;
  onActivate: () => void;
  onStop: () => void;
  onStopTask?: () => void;
  onToggleAiMute: () => void;
  onToggleHandsFree?: () => void;
}

const COMPACT_WIDTH = 204;
const COMPACT_HEIGHT = 36;
const MARGIN = { top: 60, right: 12, bottom: 76, left: 12 };

function collectPhoneObstacles(selfNode: HTMLElement | null): CapsuleRect[] {
  if (typeof document === 'undefined') return [];
  const selectors = ['header', 'footer', 'textarea', '[data-testid="phone-session-bar"]', 'form'];
  const rects: CapsuleRect[] = [];
  for (const sel of selectors) {
    const els = document.querySelectorAll<HTMLElement>(sel);
    for (const el of els) {
      if (selfNode && selfNode.contains(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 32 || r.height < 24) continue;
      rects.push({ x: r.left, y: r.top, width: r.width, height: r.height });
    }
  }
  return rects;
}

/**
 * Ultra-compact 36px-tall draggable live-activity micro-capsule for mobile.
 * Smoothly floats to the emptiest area of the phone viewport using compositor
 * translate3d, tracks finger drags 1:1 with gentle edge snapping, and displays
 * real-time voice/task activity in minimum possible footprint.
 */
export function PhoneVoiceOrb({
  visible,
  active,
  connecting = false,
  handsFree = false,
  speechDetected = false,
  taskRunning = false,
  activityHint = null,
  activeTarget,
  userLevel,
  aiLevel,
  aiMuted,
  transcript = '',
  toolHint = null,
  onActivate,
  onStop,
  onStopTask,
  onToggleAiMute,
}: PhoneVoiceOrbProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const pillRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [userPinned, setUserPinned] = useState(false);

  const [pos, setPos] = useState<CapsulePoint>(() => {
    if (typeof window === 'undefined') return { x: 12, y: 64 };
    const w = Math.min(COMPACT_WIDTH, window.innerWidth - 24);
    return {
      x: Math.max(MARGIN.left, window.innerWidth - w - MARGIN.right),
      y: MARGIN.top,
    };
  });
  const posRef = useRef(pos);
  posRef.current = pos;

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);

  const getSize = useCallback(() => {
    const r = pillRef.current?.getBoundingClientRect();
    return {
      width: r && r.width > 72 ? Math.round(r.width) : COMPACT_WIDTH,
      height: r && r.height > 20 ? Math.round(r.height) : COMPACT_HEIGHT,
    };
  }, []);

  const floatToEmptyArea = useCallback(() => {
    if (typeof window === 'undefined' || userPinned) return;
    const next = chooseBestCapsulePosition({
      workArea: { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight },
      capsuleSize: getSize(),
      margin: MARGIN,
      currentPos: posRef.current,
      userPinned: false,
      obstacles: collectPhoneObstacles(rootRef.current),
      preferredAnchors: [
        'top-right',
        'top-left',
        'bottom-right',
        'bottom-left',
        'mid-right',
        'mid-left',
      ],
    });
    setPos({ x: next.x, y: next.y });
  }, [getSize, userPinned]);

  useEffect(() => {
    if (!visible || typeof window === 'undefined') return;
    const raf = window.requestAnimationFrame(floatToEmptyArea);
    const handleResize = () => {
      setPos((prev) =>
        clampCapsulePosition(
          prev,
          { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight },
          getSize(),
          { top: 10, right: 10, bottom: 10, left: 10 },
        ),
      );
      if (!userPinned) floatToEmptyArea();
    };
    window.addEventListener('resize', handleResize);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', handleResize);
    };
  }, [visible, floatToEmptyArea, getSize, userPinned]);

  if (!visible) return null;

  const isLive = active || connecting;
  const userBarScale = 0.4 + Math.min(1, userLevel) * 0.85;
  const aiBarScale = 0.4 + Math.min(1, aiMuted ? 0 : aiLevel) * 0.85;

  const liveCaption =
    activityHint?.trim() ||
    formatPhoneVoiceOrbCaption({
      active,
      connecting,
      target: activeTarget,
      toolHint,
      transcript,
      aiMuted,
      aiLevel,
    }) ||
    (taskRunning
      ? 'Working…'
      : handsFree
        ? 'Voice wake'
        : activeTarget === 'phone'
          ? 'Phone'
          : 'PC');

  return (
    <div
      ref={rootRef}
      data-testid="phone-voice-orb-shell"
      data-dragging={dragging ? 'true' : 'false'}
      data-pinned={userPinned ? 'true' : 'false'}
      style={{
        transform: `translate3d(${pos.x}px, ${pos.y}px, 0)`,
        transition: dragging
          ? 'none'
          : 'transform 420ms cubic-bezier(0.22, 1, 0.36, 1)',
      }}
      className="fixed top-0 left-0 z-50 select-none will-change-transform"
    >
      <div
        ref={pillRef}
        data-testid="phone-voice-orb"
        onPointerDown={(event) => {
          const target = event.target as HTMLElement | null;
          if (target?.closest('button')) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          dragRef.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            originX: posRef.current.x,
            originY: posRef.current.y,
            moved: false,
          };
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current;
          if (!drag || drag.pointerId !== event.pointerId) return;
          const dx = event.clientX - drag.startX;
          const dy = event.clientY - drag.startY;
          if (!drag.moved && Math.hypot(dx, dy) > 5) {
            drag.moved = true;
            setDragging(true);
          }
          if (!drag.moved) return;
          setPos(
            clampCapsulePosition(
              { x: drag.originX + dx, y: drag.originY + dy },
              { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight },
              getSize(),
              { top: 10, right: 10, bottom: 10, left: 10 },
            ),
          );
        }}
        onPointerUp={(event) => {
          const drag = dragRef.current;
          dragRef.current = null;
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
          if (drag?.moved) {
            setDragging(false);
            setUserPinned(true);
            setPos(
              snapDraggedPosition(
                posRef.current,
                { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight },
                getSize(),
                { top: 10, right: 10, bottom: 10, left: 10 },
                22,
              ),
            );
          } else if (drag) {
            if (isLive) onStop();
            else if (!taskRunning) onActivate();
          }
        }}
        onPointerCancel={() => {
          dragRef.current = null;
          setDragging(false);
        }}
        className={`h-9 max-w-[216px] rounded-full border backdrop-blur-xl shadow-[0_8px_22px_rgba(0,0,0,0.22)] pl-2.5 pr-1.5 flex items-center gap-2 touch-none ${
          dragging ? 'cursor-grabbing scale-[1.03]' : 'cursor-grab'
        } ${
          isLive || taskRunning
            ? activeTarget === 'phone'
              ? 'bg-zinc-950/94 text-white border-teal-400/45 omnidesk-capsule-glow-active'
              : 'bg-zinc-950/94 text-white border-sky-400/45 omnidesk-capsule-glow-active'
            : 'bg-white/95 dark:bg-zinc-900/95 text-zinc-900 dark:text-zinc-100 border-zinc-200/90 dark:border-white/15'
        } transition-[box-shadow,border-color,transform] duration-150`}
      >
        {/* Ultra-compact kinetic live indicator */}
        <div className="w-4 h-4 flex items-center justify-center shrink-0" aria-hidden="true">
          {taskRunning && !isLive ? (
            <Loader2 className="w-3.5 h-3.5 text-teal-400 animate-spin" />
          ) : isLive ? (
            <span className="flex items-center gap-[2.5px] h-3.5">
              <span
                data-testid="phone-voice-orb-user"
                className="block w-[2.5px] h-3.5 rounded-full bg-teal-300 transition-transform duration-75"
                style={{ transform: `scaleY(${userBarScale})` }}
              />
              <span
                data-testid="phone-voice-orb-ai"
                className={`block w-[2.5px] h-3.5 rounded-full transition-transform duration-75 ${
                  aiMuted ? 'bg-zinc-500' : 'bg-amber-300'
                }`}
                style={{ transform: `scaleY(${aiBarScale})` }}
              />
            </span>
          ) : (
            <Mic
              className={`w-3.5 h-3.5 ${
                speechDetected || handsFree ? 'text-teal-500' : 'text-zinc-500'
              }`}
            />
          )}
        </div>

        {/* Real-time single-line activity ticker */}
        <span
          key={liveCaption}
          data-testid="phone-voice-orb-bar"
          className="flex-1 min-w-0 truncate text-[11.5px] font-medium leading-none animate-ticker-in"
        >
          {liveCaption}
        </span>

        {/* Contextual micro action controls */}
        <div className="flex items-center gap-0.5 shrink-0">
          {isLive && (
            <button
              type="button"
              onClick={onToggleAiMute}
              aria-label={aiMuted ? 'Unmute AI voice' : 'Mute AI voice'}
              className="w-6 h-6 inline-flex items-center justify-center rounded-full text-zinc-300 hover:bg-white/10"
            >
              {aiMuted ? <VolumeX className="w-3 h-3 text-amber-400" /> : <Volume2 className="w-3 h-3" />}
            </button>
          )}
          {taskRunning && onStopTask ? (
            <button
              type="button"
              onClick={onStopTask}
              aria-label="Stop active task"
              className="w-6 h-6 inline-flex items-center justify-center rounded-full bg-rose-500 text-white hover:bg-rose-600"
            >
              <Square className="w-2.5 h-2.5 fill-current" />
            </button>
          ) : isLive ? (
            <button
              type="button"
              onClick={onStop}
              aria-label="Stop voice session"
              className="w-6 h-6 inline-flex items-center justify-center rounded-full bg-rose-500/20 text-rose-300 hover:bg-rose-500/35"
            >
              <X className="w-3 h-3" />
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

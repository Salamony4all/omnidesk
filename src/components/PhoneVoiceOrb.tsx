import { useEffect, useRef, useState } from 'react';
import { Mic, Volume2, VolumeX, X } from 'lucide-react';
import type { ControlTarget } from '../../shared/types.ts';
import { formatPhoneVoiceOrbCaption } from '../../shared/remote-ui-utils.ts';

interface PhoneVoiceOrbProps {
  visible: boolean;
  active: boolean;
  connecting?: boolean;
  handsFree?: boolean;
  speechDetected?: boolean;
  activeTarget: ControlTarget;
  userLevel: number;
  aiLevel: number;
  aiMuted: boolean;
  transcript?: string;
  toolHint?: string | null;
  onActivate: () => void;
  onStop: () => void;
  onToggleAiMute: () => void;
  onToggleHandsFree?: () => void;
}

const ORB_SIZE = 60;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function PhoneVoiceOrb({
  visible,
  active,
  connecting = false,
  handsFree = false,
  speechDetected = false,
  activeTarget,
  userLevel,
  aiLevel,
  aiMuted,
  transcript = '',
  toolHint = null,
  onActivate,
  onStop,
  onToggleAiMute,
}: PhoneVoiceOrbProps) {
  const [pos, setPos] = useState<{ x: number; y: number }>(() => {
    if (typeof window === 'undefined') return { x: 16, y: 120 };
    return {
      x: Math.max(12, window.innerWidth - ORB_SIZE - 16),
      y: Math.max(76, window.innerHeight - ORB_SIZE - 96),
    };
  });

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    if (!visible || typeof window === 'undefined') return;
    const handleResize = () => {
      setPos((prev) => ({
        x: clamp(prev.x, 10, Math.max(10, window.innerWidth - ORB_SIZE - 10)),
        y: clamp(prev.y, 64, Math.max(64, window.innerHeight - ORB_SIZE - 88)),
      }));
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [visible]);

  if (!visible) return null;

  const isLive = active || connecting;
  const energy = Math.max(userLevel, aiMuted ? 0 : aiLevel);
  const ringScale = 1 + Math.min(0.45, energy * 0.55);
  const userBarScale = 0.55 + userLevel * 0.95;
  const aiBarScale = 0.55 + (aiMuted ? 0 : aiLevel) * 0.95;
  const caption =
    formatPhoneVoiceOrbCaption({
      active,
      connecting,
      target: activeTarget,
      toolHint,
      transcript,
      aiMuted,
      aiLevel,
    }) || null;

  const placeCaptionLeft = typeof window !== 'undefined' && pos.x > window.innerWidth * 0.5;

  return (
    <div
      className="fixed z-50 flex items-center gap-2 select-none"
      style={{
        left: pos.x,
        top: pos.y,
        flexDirection: placeCaptionLeft ? 'row-reverse' : 'row',
      }}
    >
      <div className="relative">
        {/* Reactive speech halo */}
        {(isLive || speechDetected || handsFree) && (
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute inset-0 rounded-full transition-transform duration-100 ${
              isLive
                ? activeTarget === 'phone'
                  ? 'bg-teal-500/25 ring-2 ring-teal-400/60'
                  : 'bg-zinc-900/20 dark:bg-white/20 ring-2 ring-zinc-900/40 dark:ring-white/40'
                : speechDetected
                  ? 'bg-teal-500/25 ring-2 ring-teal-400/70'
                  : 'ring-1 ring-teal-500/40'
            }`}
            style={{
              transform: `scale(${isLive || speechDetected ? ringScale : 1.08})`,
            }}
          />
        )}

        <button
          type="button"
          data-testid="phone-voice-orb"
          aria-label={
            isLive
              ? 'Stop voice control'
              : handsFree
                ? 'Voice wake active — speak or tap to talk'
                : 'Tap to start voice control'
          }
          title={
            isLive
              ? 'Drag to move · Tap to stop voice'
              : 'Drag to move · Tap to talk (controls PC & Phone)'
          }
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            dragRef.current = {
              pointerId: event.pointerId,
              startX: event.clientX,
              startY: event.clientY,
              originX: pos.x,
              originY: pos.y,
              moved: false,
            };
          }}
          onPointerMove={(event) => {
            const drag = dragRef.current;
            if (!drag || drag.pointerId !== event.pointerId) return;
            const dx = event.clientX - drag.startX;
            const dy = event.clientY - drag.startY;
            if (Math.hypot(dx, dy) > 6) drag.moved = true;
            setPos({
              x: clamp(drag.originX + dx, 10, window.innerWidth - ORB_SIZE - 10),
              y: clamp(drag.originY + dy, 64, window.innerHeight - ORB_SIZE - 88),
            });
          }}
          onPointerUp={(event) => {
            const drag = dragRef.current;
            dragRef.current = null;
            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
              event.currentTarget.releasePointerCapture(event.pointerId);
            }
            if (drag && !drag.moved) {
              if (isLive) onStop();
              else onActivate();
            }
          }}
          onPointerCancel={() => {
            dragRef.current = null;
          }}
          className={`relative touch-none rounded-full flex flex-col items-center justify-center shadow-lg backdrop-blur-md transition-colors border ${
            isLive
              ? activeTarget === 'phone'
                ? 'bg-teal-950/95 text-white border-teal-400/50'
                : 'bg-zinc-950/95 text-white border-white/25'
              : 'bg-white/95 dark:bg-zinc-900/95 text-zinc-900 dark:text-zinc-100 border-zinc-300/90 dark:border-white/15 hover:border-zinc-500 dark:hover:border-white/30'
          }`}
          style={{ width: ORB_SIZE, height: ORB_SIZE }}
        >
          {isLive ? (
            <span className="flex flex-col items-center justify-center gap-0.5">
              <span className="flex items-center gap-1.5 h-6">
                <span
                  data-testid="phone-voice-orb-user"
                  className="block w-1.5 h-5 rounded-full bg-teal-300 transition-transform duration-75"
                  style={{ transform: `scaleY(${userBarScale})` }}
                />
                <span
                  data-testid="phone-voice-orb-ai"
                  className={`block w-1.5 h-5 rounded-full transition-transform duration-75 ${
                    aiMuted ? 'bg-zinc-500' : 'bg-amber-300'
                  }`}
                  style={{ transform: `scaleY(${aiBarScale})` }}
                />
              </span>
              <span className="text-[9px] font-semibold tracking-tight opacity-90 leading-none">
                {connecting ? '…' : activeTarget === 'phone' ? 'Phone' : 'PC'}
              </span>
            </span>
          ) : (
            <span className="flex flex-col items-center justify-center gap-0.5">
              <Mic
                className={`w-5 h-5 ${
                  handsFree ? 'text-teal-600 dark:text-teal-400' : ''
                }`}
              />
              <span className="text-[9px] font-semibold tracking-tight opacity-75 leading-none">
                {handsFree ? 'Auto' : activeTarget === 'phone' ? 'Phone' : 'PC'}
              </span>
            </span>
          )}
        </button>
      </div>

      {/* Compact live floating controls & caption only while active */}
      {isLive && (
        <div
          data-testid="phone-voice-orb-bar"
          className="flex items-center gap-1.5 max-w-[220px] rounded-2xl border border-zinc-200/80 dark:border-white/15 bg-white/95 dark:bg-zinc-950/95 px-2.5 py-1.5 shadow-lg backdrop-blur-md text-xs"
        >
          {caption && (
            <span className="truncate text-[11px] font-medium text-zinc-800 dark:text-zinc-200">
              {caption}
            </span>
          )}
          <button
            type="button"
            onClick={onToggleAiMute}
            aria-label={aiMuted ? 'Unmute AI voice' : 'Mute AI voice'}
            className="min-h-[30px] min-w-[30px] inline-flex items-center justify-center rounded-lg text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/10 shrink-0"
          >
            {aiMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={onStop}
            aria-label="Stop voice session"
            className="min-h-[30px] min-w-[30px] inline-flex items-center justify-center rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/15 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

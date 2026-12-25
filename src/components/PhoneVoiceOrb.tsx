import { useEffect, useRef, useState } from 'react';

interface PhoneVoiceOrbProps {
  visible: boolean;
  userLevel: number;
  aiLevel: number;
  aiMuted: boolean;
  connecting?: boolean;
  onToggleAiMute: () => void;
}

const ORB_SIZE = 68;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function PhoneVoiceOrb({
  visible,
  userLevel,
  aiLevel,
  aiMuted,
  connecting = false,
  onToggleAiMute,
}: PhoneVoiceOrbProps) {
  const [pos, setPos] = useState({ x: 16, y: 96 });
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
    setPos((prev) => ({
      x: clamp(prev.x, 8, Math.max(8, window.innerWidth - ORB_SIZE - 8)),
      y: clamp(prev.y, 8, Math.max(8, window.innerHeight - ORB_SIZE - 88)),
    }));
  }, [visible]);

  if (!visible) return null;

  const userScale = 1 + userLevel * 0.28;
  const aiScale = 1 + aiLevel * 0.28;

  return (
    <button
      type="button"
      data-testid="phone-voice-orb"
      aria-label={aiMuted ? 'Unmute Gemini Live voice' : 'Mute Gemini Live voice'}
      title="Drag to move. Tap to mute or unmute Gemini Live."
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
          x: clamp(drag.originX + dx, 8, window.innerWidth - ORB_SIZE - 8),
          y: clamp(drag.originY + dy, 8, window.innerHeight - ORB_SIZE - 88),
        });
      }}
      onPointerUp={(event) => {
        const drag = dragRef.current;
        dragRef.current = null;
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
        if (drag && !drag.moved) onToggleAiMute();
      }}
      onPointerCancel={() => {
        dragRef.current = null;
      }}
      className="fixed z-50 touch-none select-none rounded-full border border-white/20 bg-zinc-950/90 text-white shadow-lg backdrop-blur-md"
      style={{ left: pos.x, top: pos.y, width: ORB_SIZE, height: ORB_SIZE }}
    >
      <span className="sr-only">User and Gemini Live voice levels</span>
      <span className="flex h-full w-full items-center justify-center gap-1.5 px-2">
        <span className="flex flex-col items-center gap-0.5">
          <span
            data-testid="phone-voice-orb-user"
            className="block h-7 w-2 rounded-full bg-teal-300 transition-transform duration-75"
            style={{ transform: `scaleY(${userScale})`, opacity: 0.45 + userLevel * 0.55 }}
          />
          <span className="text-[8px] font-semibold uppercase tracking-wide text-teal-200">You</span>
        </span>
        <span className="flex flex-col items-center gap-0.5">
          <span
            data-testid="phone-voice-orb-ai"
            className={`block h-7 w-2 rounded-full transition-transform duration-75 ${
              aiMuted ? 'bg-zinc-500' : 'bg-amber-300'
            }`}
            style={{ transform: `scaleY(${aiMuted ? 1 : aiScale})`, opacity: aiMuted ? 0.45 : 0.45 + aiLevel * 0.55 }}
          />
          <span className="text-[8px] font-semibold uppercase tracking-wide text-amber-200">
            {connecting ? '…' : aiMuted ? 'Off' : 'AI'}
          </span>
        </span>
      </span>
    </button>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Expand,
  GripHorizontal,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Monitor,
  PhoneOff,
  Shrink,
  Video,
  Volume2,
} from "lucide-react";
import { RoomSnapshot } from "../lib/roomManager";
import { soundManager } from "../lib/soundManager";
import { ActiveCallMeta } from "../types/social";

interface CallPipOverlayProps {
  callMeta: ActiveCallMeta;
  snapshot: RoomSnapshot;
  onReturnToCall: () => void;
  onToggleMute: () => void;
  onLeaveCall: () => void;
  onInteractionChange?: (active: boolean) => void;
}

function PipVideoSurface({
  stream,
  mirrored,
  contain,
}: {
  stream: MediaStream;
  mirrored?: boolean;
  contain?: boolean;
}) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = stream;
    el.play().catch(() => {});
    return () => {
      el.srcObject = null;
    };
  }, [stream]);

  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted
      className={`pointer-events-none h-full w-full ${
        contain ? "object-contain bg-black" : "object-cover"
      } ${mirrored ? "scale-x-[-1]" : ""}`}
    />
  );
}

export function CallPipOverlay({
  callMeta,
  snapshot,
  onReturnToCall,
  onToggleMute,
  onLeaveCall,
  onInteractionChange,
}: CallPipOverlayProps) {
  const selfParticipant = useMemo(
    () => snapshot.participants.find((p) => p.isSelf) || null,
    [snapshot.participants]
  );

  const videoStreams = useMemo(() => {
    const items: Array<{
      id: string;
      label: string;
      kind: "screen" | "webcam";
      stream: MediaStream;
      isSelf: boolean;
      isSpeaking: boolean;
    }> = [];
    for (const p of snapshot.participants) {
      if (p.screenStream) {
        items.push({
          id: `${p.peerId}:screen`,
          label: `${p.displayName} (Screen)`,
          kind: "screen",
          stream: p.screenStream,
          isSelf: p.isSelf,
          isSpeaking: false,
        });
      }
      if (p.webcamStream) {
        items.push({
          id: `${p.peerId}:cam`,
          label: p.isSelf ? "Du" : p.displayName,
          kind: "webcam",
          stream: p.webcamStream,
          isSelf: p.isSelf,
          isSpeaking: p.isSpeaking,
        });
      }
    }
    return items.slice(0, 4);
  }, [snapshot.participants]);

  const defaultWidth = videoStreams.length >= 2 ? 560 : 440;
  const [minimized, setMinimized] = useState(false);
  const [isLarge, setIsLarge] = useState(false);
  const [customWidth, setCustomWidth] = useState<number | null>(null);

  const activeWidth = minimized
    ? 290
    : customWidth ?? (isLarge ? (videoStreams.length >= 2 ? 760 : 620) : defaultWidth);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ x: number; y: number }>(() => {
    const w = typeof window !== "undefined" ? window.innerWidth : 1220;
    const h = typeof window !== "undefined" ? window.innerHeight : 780;
    return {
      x: Math.max(12, w - 460),
      y: Math.max(12, h - 320),
    };
  });

  const draggingRef = useRef(false);
  const dragStartRef = useRef({ px: 0, py: 0, ox: 0, oy: 0 });
  const resizingRef = useRef(false);
  const resizeStartRef = useRef({ px: 0, startW: 440 });

  const clampPosition = useCallback((x: number, y: number, widthOverride?: number) => {
    const vw = typeof window !== "undefined" ? window.innerWidth : 1220;
    const vh = typeof window !== "undefined" ? window.innerHeight : 780;
    const elW = widthOverride ?? containerRef.current?.offsetWidth ?? 440;
    const elH = containerRef.current?.offsetHeight ?? 280;
    const pad = 10;
    return {
      x: Math.max(pad, Math.min(vw - elW - pad, x)),
      y: Math.max(pad, Math.min(vh - elH - pad, y)),
    };
  }, []);

  // Re-clamp whenever size changes or window resizes
  useEffect(() => {
    setPos((prev) => clampPosition(prev.x, prev.y, activeWidth));
  }, [activeWidth, minimized, videoStreams.length, clampPosition]);

  useEffect(() => {
    const onResize = () => {
      setPos((prev) => clampPosition(prev.x, prev.y));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [clampPosition]);

  if (videoStreams.length === 0) return null;

  const handleDragDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    draggingRef.current = true;
    onInteractionChange?.(true);
    dragStartRef.current = {
      px: e.clientX,
      py: e.clientY,
      ox: pos.x,
      oy: pos.y,
    };
  };

  const handleDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    const nextX = dragStartRef.current.ox + (e.clientX - dragStartRef.current.px);
    const nextY = dragStartRef.current.oy + (e.clientY - dragStartRef.current.py);
    setPos(clampPosition(nextX, nextY));
  };

  const handleDragUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingRef.current) {
      draggingRef.current = false;
      onInteractionChange?.(false);
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
  };

  const handleResizeDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    resizingRef.current = true;
    onInteractionChange?.(true);
    resizeStartRef.current = { px: e.clientX, startW: activeWidth };
  };

  const handleResizeMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!resizingRef.current) return;
    const maxW = Math.min(920, (typeof window !== "undefined" ? window.innerWidth : 1220) - 32);
    const nextW = Math.max(320, Math.min(maxW, resizeStartRef.current.startW + (e.clientX - resizeStartRef.current.px)));
    setCustomWidth(nextW);
  };

  const handleResizeUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (resizingRef.current) {
      resizingRef.current = false;
      onInteractionChange?.(false);
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
  };

  return (
    <div
      ref={containerRef}
      style={{
        left: `${pos.x}px`,
        top: `${pos.y}px`,
        width: `${activeWidth}px`,
      }}
      className="fixed z-50 overflow-hidden rounded-2xl border border-indigo-400/30 bg-[#13161f]/95 shadow-[0_20px_60px_rgba(0,0,0,0.65)] backdrop-blur-md tv-pip-enter"
    >
      {/* Dedicated Top-Bar Drag Handle (never blocked by <video>) */}
      <div
        onPointerDown={handleDragDown}
        onPointerMove={handleDragMove}
        onPointerUp={handleDragUp}
        onPointerCancel={handleDragUp}
        className="flex cursor-grab active:cursor-grabbing select-none items-center justify-between gap-2 border-b border-white/[0.09] bg-[#0b0d13]/95 px-3.5 py-2.5 touch-none"
      >
        <div className="flex items-center gap-2 min-w-0">
          <GripHorizontal className="h-4 w-4 shrink-0 text-zinc-400" />
          <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
          <span className="truncate text-xs font-semibold text-white">{callMeta.title}</span>
        </div>

        <div className="flex items-center gap-1" onPointerDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            onMouseEnter={() => soundManager.playHoverTick()}
            onClick={onToggleMute}
            title={selfParticipant?.isMuted ? "Mikrofon einschalten" : "Mikrofon stummschalten"}
            className={`rounded-lg p-1.5 transition-all duration-150 ${
              selfParticipant?.isMuted
                ? "bg-rose-500/25 text-rose-300 hover:bg-rose-500/35"
                : "text-zinc-300 hover:bg-white/10 hover:text-white"
            }`}
          >
            {selfParticipant?.isMuted ? (
              <MicOff className="h-3.5 w-3.5" />
            ) : (
              <Mic className="h-3.5 w-3.5" />
            )}
          </button>

          {!minimized && (
            <button
              type="button"
              onMouseEnter={() => soundManager.playHoverTick()}
              onClick={() => {
                setCustomWidth(null);
                setIsLarge((v) => !v);
              }}
              title={isLarge ? "Normale PiP-Größe" : "Große PiP-Ansicht"}
              className="rounded-lg p-1.5 text-zinc-300 hover:bg-white/10 hover:text-white transition-all duration-150"
            >
              {isLarge ? <Shrink className="h-3.5 w-3.5" /> : <Expand className="h-3.5 w-3.5" />}
            </button>
          )}

          <button
            type="button"
            onMouseEnter={() => soundManager.playHoverTick()}
            onClick={() => setMinimized((v) => !v)}
            title={minimized ? "Mini-Cams einblenden" : "Minimieren"}
            className="rounded-lg p-1.5 text-zinc-300 hover:bg-white/10 hover:text-white transition-all duration-150"
          >
            {minimized ? (
              <Video className="h-3.5 w-3.5 text-indigo-300" />
            ) : (
              <Minimize2 className="h-3.5 w-3.5" />
            )}
          </button>

          <button
            type="button"
            onMouseEnter={() => soundManager.playHoverTick()}
            onClick={onReturnToCall}
            title="Zurück zum großen Call-Screen"
            className="inline-flex items-center gap-1 rounded-lg bg-indigo-500 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-400 transition-all duration-150"
          >
            <Maximize2 className="h-3 w-3" />
            <span>Call</span>
          </button>

          <button
            type="button"
            onMouseEnter={() => soundManager.playHoverTick()}
            onClick={onLeaveCall}
            title="Call beenden"
            className="rounded-lg bg-rose-500/20 p-1.5 text-rose-300 hover:bg-rose-500 hover:text-white transition-all duration-150"
          >
            <PhoneOff className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Mini Video Grid (16:9 proportional) */}
      {!minimized && (
        <div className="relative p-2.5">
          <div
            onClick={onReturnToCall}
            title="Klicken um zum großen Call zurückzuspringen"
            className={`grid cursor-pointer gap-2 ${
              videoStreams.length === 1 ? "grid-cols-1" : "grid-cols-2"
            }`}
          >
            {videoStreams.map((item) => (
              <div
                key={item.id}
                className={`relative aspect-video overflow-hidden rounded-xl border bg-black transition-colors ${
                  item.isSpeaking
                    ? "border-emerald-400 shadow-[0_0_12px_rgba(52,211,153,0.35)]"
                    : "border-white/10 hover:border-indigo-400/50"
                }`}
              >
                <PipVideoSurface
                  stream={item.stream}
                  mirrored={item.kind === "webcam" && item.isSelf}
                  contain={item.kind === "screen"}
                />
                <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/85 via-black/40 to-transparent px-2.5 py-1.5">
                  <span className="truncate text-[11px] font-medium text-white drop-shadow">
                    {item.label}
                  </span>
                  {item.kind === "screen" ? (
                    <Monitor className="h-3 w-3 shrink-0 text-rose-400" />
                  ) : item.isSpeaking ? (
                    <Volume2 className="h-3 w-3 shrink-0 text-emerald-400" />
                  ) : null}
                </div>
              </div>
            ))}
          </div>

          {/* Bottom-right resize grip */}
          <div
            onPointerDown={handleResizeDown}
            onPointerMove={handleResizeMove}
            onPointerUp={handleResizeUp}
            onPointerCancel={handleResizeUp}
            title="Ziehen zum Ändern der Größe"
            className="absolute bottom-1 right-1 h-4 w-4 cursor-nwse-resize touch-none opacity-60 hover:opacity-100"
          >
            <svg viewBox="0 0 12 12" className="h-full w-full text-zinc-400">
              <path d="M11 3L3 11M11 7L7 11" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </div>
        </div>
      )}
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import {
  GripHorizontal,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Monitor,
  PhoneOff,
  Video,
  Volume2,
} from "lucide-react";
import { RoomSnapshot } from "../lib/roomManager";
import { ActiveCallMeta } from "../types/social";

interface CallPipOverlayProps {
  callMeta: ActiveCallMeta;
  snapshot: RoomSnapshot;
  onReturnToCall: () => void;
  onToggleMute: () => void;
  onLeaveCall: () => void;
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
      className={`h-full w-full ${contain ? "object-contain bg-black" : "object-cover"} ${
        mirrored ? "scale-x-[-1]" : ""
      }`}
    />
  );
}

export function CallPipOverlay({
  callMeta,
  snapshot,
  onReturnToCall,
  onToggleMute,
  onLeaveCall,
}: CallPipOverlayProps) {
  const [minimized, setMinimized] = useState(false);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const draggingRef = useRef(false);
  const dragStartRef = useRef({ px: 0, py: 0, ox: 0, oy: 0 });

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

  // Only show floating PiP when at least one video/screenshare is active (or minimized pill)
  if (videoStreams.length === 0) return null;

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    draggingRef.current = true;
    dragStartRef.current = {
      px: e.clientX,
      py: e.clientY,
      ox: offset.x,
      oy: offset.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    setOffset({
      x: dragStartRef.current.ox + (e.clientX - dragStartRef.current.px),
      y: dragStartRef.current.oy + (e.clientY - dragStartRef.current.py),
    });
  };

  const handlePointerUp = () => {
    draggingRef.current = false;
  };

  return (
    <div
      style={{
        transform: `translate3d(${offset.x}px, ${offset.y}px, 0)`,
      }}
      className="fixed bottom-5 right-5 z-50 overflow-hidden rounded-2xl border border-white/15 bg-[#13161f]/95 shadow-2xl backdrop-blur-md transition-[width] duration-200 tv-view-transition"
    >
      {/* Draggable Header Bar */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="flex cursor-grab active:cursor-grabbing select-none items-center justify-between gap-2 border-b border-white/[0.08] bg-[#0b0d13]/90 px-3 py-2"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <GripHorizontal className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
          <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400" />
          <span className="truncate text-[11px] font-semibold text-white max-w-[150px]">
            {callMeta.title}
          </span>
        </div>

        <div className="flex items-center gap-1" onPointerDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={onToggleMute}
            title={selfParticipant?.isMuted ? "Mikrofon einschalten" : "Mikrofon stummschalten"}
            className={`rounded-lg p-1 transition-colors ${
              selfParticipant?.isMuted
                ? "bg-rose-500/25 text-rose-300"
                : "text-zinc-300 hover:bg-white/10 hover:text-white"
            }`}
          >
            {selfParticipant?.isMuted ? (
              <MicOff className="h-3.5 w-3.5" />
            ) : (
              <Mic className="h-3.5 w-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setMinimized((v) => !v)}
            title={minimized ? "Mini-Cams einblenden" : "Minimieren"}
            className="rounded-lg p-1 text-zinc-300 hover:bg-white/10 hover:text-white transition-colors"
          >
            {minimized ? (
              <Video className="h-3.5 w-3.5 text-indigo-300" />
            ) : (
              <Minimize2 className="h-3.5 w-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={onReturnToCall}
            title="Zurück zum großen Call-Screen"
            className="inline-flex items-center gap-1 rounded-lg bg-indigo-500 px-2 py-1 text-[10px] font-semibold text-white hover:bg-indigo-400 transition-colors"
          >
            <Maximize2 className="h-3 w-3" />
            <span>Call</span>
          </button>

          <button
            type="button"
            onClick={onLeaveCall}
            title="Call beenden"
            className="rounded-lg bg-rose-500/20 p-1 text-rose-300 hover:bg-rose-500 hover:text-white transition-colors"
          >
            <PhoneOff className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Mini Video Grid */}
      {!minimized && (
        <div
          onClick={onReturnToCall}
          title="Klicken um zum Call zurückzuspringen"
          className={`grid cursor-pointer gap-1.5 p-2 ${
            videoStreams.length === 1 ? "w-72 grid-cols-1" : "w-80 grid-cols-2"
          }`}
        >
          {videoStreams.map((item) => (
            <div
              key={item.id}
              className={`relative aspect-video overflow-hidden rounded-xl border bg-black ${
                item.isSpeaking ? "border-emerald-400" : "border-white/10"
              }`}
            >
              <PipVideoSurface
                stream={item.stream}
                mirrored={item.kind === "webcam" && item.isSelf}
                contain={item.kind === "screen"}
              />
              <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/80 to-transparent px-2 py-1">
                <span className="truncate text-[10px] font-medium text-white">{item.label}</span>
                {item.kind === "screen" ? (
                  <Monitor className="h-2.5 w-2.5 shrink-0 text-rose-400" />
                ) : item.isSpeaking ? (
                  <Volume2 className="h-2.5 w-2.5 shrink-0 text-emerald-400" />
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

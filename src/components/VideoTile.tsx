import { useEffect, useRef } from "react";
import {
  Crown,
  HeadphoneOff,
  Maximize2,
  MicOff,
  Minimize2,
  Monitor,
  Video,
  Wifi,
} from "lucide-react";
import { ParticipantState } from "../types/rtc";

export type TileKind = "voice" | "webcam" | "screen";

export interface StageTile {
  id: string;
  kind: TileKind;
  participant: ParticipantState;
  stream: MediaStream | null;
}

interface VideoTileProps {
  tile: StageTile;
  isFocused: boolean;
  compact?: boolean;
  orientation?: "portrait" | "landscape" | "default";
  onToggleFocus: (tileId: string) => void;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return name.trim().slice(0, 2).toUpperCase() || "TV";
}

function formatBitrate(kbps: number): string {
  if (kbps >= 1000) return `${(kbps / 1000).toFixed(1)} Mbit/s`;
  return `${kbps} kbit/s`;
}

export function VideoTile({
  tile,
  isFocused,
  compact = false,
  orientation = "default",
  onToggleFocus,
}: VideoTileProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const { participant, kind, stream } = tile;

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (stream) {
      el.srcObject = stream;
      el.play().catch(() => {});
    } else {
      el.srcObject = null;
    }
  }, [stream]);

  const handleFullscreen = (e: React.MouseEvent) => {
    e.stopPropagation();
    const el = containerRef.current;
    if (!el) return;
    if (document.fullscreenElement === el) {
      document.exitFullscreen().catch(() => {});
    } else {
      el.requestFullscreen().catch(() => {});
    }
  };

  const hasVideo = (kind === "webcam" || kind === "screen") && Boolean(stream);
  const isLan = participant.stats.connectionType === "lan";
  const isP2P = participant.stats.connectionType === "p2p";
  const isRelay = participant.stats.connectionType === "relay";

  const sizeClass = compact
    ? "h-28 w-48 shrink-0"
    : orientation === "portrait" && kind === "webcam"
      ? "h-full max-h-full aspect-[9/16] max-w-full mx-auto min-h-[240px]"
      : orientation === "landscape" && kind === "webcam"
        ? "w-full max-h-full aspect-video mx-auto self-center min-h-[180px]"
        : "h-full w-full min-h-[180px]";

  return (
    <div
      ref={containerRef}
      onClick={() => onToggleFocus(tile.id)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onToggleFocus(tile.id);
        }
      }}
      className={`group relative flex items-center justify-center overflow-hidden rounded-2xl border bg-[#141720] transition-all cursor-pointer select-none ${
        participant.isSpeaking && kind !== "screen"
          ? "border-emerald-400/80 shadow-[0_0_0_2px_rgba(52,211,153,0.22)]"
          : "border-white/[0.07] hover:border-indigo-400/40"
      } ${sizeClass}`}
    >
      {hasVideo ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className={`h-full w-full ${
            kind === "screen" ? "object-contain bg-black" : "object-cover"
          } ${kind === "webcam" && participant.isSelf ? "scale-x-[-1]" : ""}`}
        />
      ) : (
        <div className="flex flex-col items-center justify-center gap-3 p-4">
          <div
            className={`relative flex items-center justify-center rounded-full font-semibold tracking-wide text-white transition-transform ${
              compact ? "h-12 w-12 text-sm" : "h-20 w-20 text-2xl"
            } ${
              participant.isSpeaking
                ? "bg-indigo-500 ring-4 ring-emerald-400/50 scale-[1.03]"
                : "bg-gradient-to-br from-indigo-500/80 to-violet-600/80"
            }`}
          >
            {getInitials(participant.displayName)}
          </div>
          {!compact && (
            <div className="text-center">
              <div className="flex items-center justify-center gap-1.5 text-sm font-medium text-zinc-100">
                <span>{participant.displayName}</span>
                {participant.isSelf && (
                  <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-zinc-300">
                    Du
                  </span>
                )}
              </div>
              {!participant.isSelf && (
                <div className="mt-1 flex items-center justify-center gap-2 text-[11px] text-zinc-400">
                  <span
                    className={`inline-flex items-center gap-1 ${
                      isLan
                        ? "text-emerald-400"
                        : isP2P
                          ? "text-sky-400"
                          : isRelay
                            ? "text-amber-400"
                            : "text-zinc-400"
                    }`}
                  >
                    <Wifi className="h-3 w-3" />
                    {isLan
                      ? "LAN Direkt (Heimnetz)"
                      : isP2P
                        ? "P2P Direkt (Internet)"
                        : isRelay
                          ? "TURN Relay"
                          : "Verbindet…"}
                  </span>
                  {participant.stats.pingMs !== null && (
                    <span>· {participant.stats.pingMs} ms</span>
                  )}
                  {participant.stats.audioBitrateKbps > 0 && (
                    <span>· {participant.stats.audioBitrateKbps} kbit/s</span>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Top-left stream kind badge */}
      <div className="pointer-events-none absolute top-2.5 left-2.5 flex items-center gap-1.5">
        {kind === "screen" && (
          <span className="inline-flex items-center gap-1 rounded-md bg-rose-500/90 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-white shadow">
            <Monitor className="h-3 w-3" />
            Screen
          </span>
        )}
        {kind === "webcam" && (
          <span className="inline-flex items-center gap-1 rounded-md bg-black/60 px-2 py-0.5 text-[10px] font-medium text-zinc-200 backdrop-blur-sm">
            <Video className="h-3 w-3 text-indigo-300" />
            Cam
          </span>
        )}
        {hasVideo && !participant.isSelf && participant.stats.videoBitrateKbps > 0 && (
          <span className="rounded-md bg-black/60 px-2 py-0.5 text-[10px] font-mono text-zinc-200 backdrop-blur-sm">
            {formatBitrate(participant.stats.videoBitrateKbps)}
          </span>
        )}
      </div>

      {/* Top-right focus / fullscreen actions */}
      <div className="absolute top-2.5 right-2.5 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
        {hasVideo && (
          <button
            type="button"
            onClick={handleFullscreen}
            title="Vollbild"
            className="rounded-lg bg-black/65 p-1.5 text-zinc-200 backdrop-blur-sm hover:bg-indigo-500 hover:text-white transition-colors"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        )}
        {isFocused && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleFocus(tile.id);
            }}
            title="Fokus verlassen"
            className="rounded-lg bg-black/65 p-1.5 text-zinc-200 backdrop-blur-sm hover:bg-indigo-500 hover:text-white transition-colors"
          >
            <Minimize2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Bottom overlay name + mute status */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/80 via-black/35 to-transparent px-3 py-2">
        <div className="flex items-center gap-1.5 min-w-0">
          {participant.isHost && (
            <Crown className="h-3.5 w-3.5 shrink-0 text-amber-400" />
          )}
          <span className="truncate text-xs font-medium text-white drop-shadow">
            {participant.displayName}
            {participant.isSelf ? " (Du)" : ""}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {participant.isMuted && (
            <span className="rounded-md bg-rose-500/85 p-1 text-white">
              <MicOff className="h-3 w-3" />
            </span>
          )}
          {participant.isDeafened && (
            <span className="rounded-md bg-amber-500/85 p-1 text-white">
              <HeadphoneOff className="h-3 w-3" />
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

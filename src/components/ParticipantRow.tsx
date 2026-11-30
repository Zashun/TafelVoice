import {
  Activity,
  Crown,
  Globe,
  HeadphoneOff,
  MicOff,
  Monitor,
  Video,
  Volume2,
  VolumeX,
  Wifi,
} from "lucide-react";
import { ParticipantState } from "../types/rtc";

interface ParticipantRowProps {
  participant: ParticipantState;
  onVolumeChange: (peerId: string, volume: number) => void;
  onToggleLocalMute: (peerId: string) => void;
}

function formatKbps(kbps: number): string {
  if (kbps >= 1000) return `${(kbps / 1000).toFixed(1)}M`;
  return `${kbps}k`;
}

export function ParticipantRow({
  participant,
  onVolumeChange,
  onToggleLocalMute,
}: ParticipantRowProps) {
  const { stats } = participant;
  const isLan = stats.connectionType === "lan";
  const isP2P = stats.connectionType === "p2p";
  const isRelay = stats.connectionType === "relay";

  const connectionTitle =
    stats.localIp || stats.remoteIp
      ? `Lokal: ${stats.localIp || "?"} (${stats.localCandidateType || "?"}) ↔ Remote: ${stats.remoteIp || "?"} (${stats.remoteCandidateType || "?"})`
      : "Verbindungsdiagnose wird ermittelt…";

  return (
    <div
      className={`rounded-xl border p-2.5 transition-colors ${
        participant.isSpeaking
          ? "border-emerald-500/40 bg-emerald-500/[0.05]"
          : "border-white/[0.06] bg-white/[0.02]"
      }`}
    >
      {/* Top row: Name + status icons */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div
            className={`h-2.5 w-2.5 shrink-0 rounded-full transition-colors ${
              participant.isSpeaking
                ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]"
                : participant.isMuted
                  ? "bg-rose-500/70"
                  : "bg-zinc-600"
            }`}
          />
          <span className="truncate text-sm font-medium text-zinc-100">
            {participant.displayName}
          </span>
          {participant.isSelf && (
            <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] font-medium text-indigo-300">
              Du
            </span>
          )}
          {participant.isHost && (
            <span title="Raum-Host">
              <Crown className="h-3.5 w-3.5 text-amber-400" />
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0 text-zinc-400">
          {participant.hasWebcam && <Video className="h-3.5 w-3.5 text-indigo-400" />}
          {participant.hasScreen && <Monitor className="h-3.5 w-3.5 text-rose-400" />}
          {participant.isMuted && <MicOff className="h-3.5 w-3.5 text-rose-400" />}
          {participant.isDeafened && <HeadphoneOff className="h-3.5 w-3.5 text-amber-400" />}
        </div>
      </div>

      {/* Live Diagnostics (for remote peers) */}
      {!participant.isSelf ? (
        <>
          <div
            title={connectionTitle}
            className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]"
          >
            <span
              className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium ${
                isLan
                  ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/25"
                  : isP2P
                    ? "bg-sky-500/15 text-sky-300 border border-sky-500/25"
                    : isRelay
                      ? "bg-amber-500/15 text-amber-300 border border-amber-500/25"
                      : "bg-zinc-800 text-zinc-400 border border-white/5"
              }`}
            >
              {isLan ? <Wifi className="h-3 w-3" /> : <Globe className="h-3 w-3" />}
              {isLan
                ? "LAN Direkt (Heimnetz)"
                : isP2P
                  ? "P2P Direkt (Internet)"
                  : isRelay
                    ? "TURN Relay"
                    : "Verbindet…"}
            </span>

            <span className="inline-flex items-center gap-1 rounded-md bg-white/[0.04] px-1.5 py-0.5 font-mono text-zinc-300">
              <Activity className="h-3 w-3 text-zinc-400" />
              {stats.pingMs !== null ? `${stats.pingMs} ms` : "– ms"}
            </span>

            <span className="rounded-md bg-white/[0.04] px-1.5 py-0.5 font-mono text-zinc-300">
              A: {formatKbps(stats.audioBitrateKbps)}
            </span>

            {(participant.hasWebcam || participant.hasScreen || stats.videoBitrateKbps > 0) && (
              <span className="rounded-md bg-white/[0.04] px-1.5 py-0.5 font-mono text-indigo-300">
                V: {formatKbps(stats.videoBitrateKbps)}
              </span>
            )}
          </div>

          {/* Per-participant 0–200% volume + local mute */}
          <div className="mt-2.5 flex items-center gap-2">
            <button
              type="button"
              onClick={() => onToggleLocalMute(participant.peerId)}
              title={
                participant.localMuted
                  ? "Teilnehmer wieder laut schalten"
                  : "Teilnehmer lokal stummschalten"
              }
              className={`rounded-lg p-1.5 transition-colors ${
                participant.localMuted || participant.localVolume === 0
                  ? "bg-rose-500/20 text-rose-400 hover:bg-rose-500/30"
                  : "bg-white/[0.05] text-zinc-300 hover:bg-white/10"
              }`}
            >
              {participant.localMuted || participant.localVolume === 0 ? (
                <VolumeX className="h-3.5 w-3.5" />
              ) : (
                <Volume2 className="h-3.5 w-3.5" />
              )}
            </button>

            <input
              type="range"
              min={0}
              max={200}
              step={1}
              value={participant.localMuted ? 0 : participant.localVolume}
              onChange={(e) => onVolumeChange(participant.peerId, Number(e.target.value))}
              className="tv-slider flex-1"
              aria-label={`Lautstärke für ${participant.displayName}`}
            />

            <span
              className={`w-10 text-right font-mono text-[11px] ${
                participant.localMuted
                  ? "text-rose-400"
                  : participant.localVolume > 100
                    ? "text-amber-300 font-semibold"
                    : "text-zinc-400"
              }`}
            >
              {participant.localMuted ? "0%" : `${participant.localVolume}%`}
            </span>
          </div>
        </>
      ) : (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-400">
          <span className="rounded-md bg-indigo-500/10 border border-indigo-500/20 px-1.5 py-0.5 font-mono text-indigo-300">
            Opus 256k CBR Stereo · 48 kHz
          </span>
          {participant.hasWebcam && stats.videoBitrateKbps > 0 && (
            <span className="rounded-md bg-violet-500/15 border border-violet-500/25 px-1.5 py-0.5 font-mono text-violet-300">
              Cam: {(stats.videoBitrateKbps / 1000).toFixed(1)} Mbit/s
            </span>
          )}
        </div>
      )}
    </div>
  );
}

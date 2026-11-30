import { useMemo } from "react";
import {
  AlertTriangle,
  HeadphoneOff,
  Headphones,
  MessageSquare,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  PhoneOff,
  Sliders,
  Users,
  Video,
  VideoOff,
  Volume2,
  Wifi,
} from "lucide-react";
import { RoomSnapshot } from "../lib/roomManager";
import { VIDEO_QUALITY_PRESETS, VideoQualityPreset } from "../types/rtc";
import { ActiveCallMeta } from "../types/social";
import { ParticipantRow } from "./ParticipantRow";
import { StageTile, VideoTile } from "./VideoTile";

interface VoiceStageViewProps {
  callMeta: ActiveCallMeta;
  snapshot: RoomSnapshot;
  focusedTileId: string | null;
  mediaNotice: string | null;
  dspDisabled: boolean;
  webcamQuality: VideoQualityPreset;
  screenQuality: VideoQualityPreset;
  onDismissNotice: () => void;
  onToggleFocus: (tileId: string) => void;
  onVolumeChange: (peerId: string, volume: number) => void;
  onToggleLocalMute: (peerId: string) => void;
  onToggleMute: () => void;
  onToggleDeafen: () => void;
  onToggleWebcam: () => void;
  onToggleScreen: () => void;
  onChangeScreenQuality: (preset: VideoQualityPreset) => void;
  onOpenSettings: () => void;
  onShowChat: () => void;
  onLeaveCall: () => void;
}

export function VoiceStageView({
  callMeta,
  snapshot,
  focusedTileId,
  mediaNotice,
  dspDisabled,
  webcamQuality,
  screenQuality,
  onDismissNotice,
  onToggleFocus,
  onVolumeChange,
  onToggleLocalMute,
  onToggleMute,
  onToggleDeafen,
  onToggleWebcam,
  onToggleScreen,
  onChangeScreenQuality,
  onOpenSettings,
  onShowChat,
  onLeaveCall,
}: VoiceStageViewProps) {
  const selfParticipant = useMemo(
    () => snapshot.participants.find((p) => p.isSelf) || null,
    [snapshot.participants]
  );

  const remoteParticipants = useMemo(
    () => snapshot.participants.filter((p) => !p.isSelf),
    [snapshot.participants]
  );

  const stageTiles = useMemo<StageTile[]>(() => {
    const screens: StageTile[] = [];
    const camsAndVoice: StageTile[] = [];

    for (const p of snapshot.participants) {
      if (p.screenStream) {
        screens.push({
          id: `${p.peerId}:screen`,
          kind: "screen",
          participant: p,
          stream: p.screenStream,
        });
      }
      if (p.webcamStream) {
        camsAndVoice.push({
          id: `${p.peerId}:webcam`,
          kind: "webcam",
          participant: p,
          stream: p.webcamStream,
        });
      } else {
        camsAndVoice.push({
          id: `${p.peerId}:voice`,
          kind: "voice",
          participant: p,
          stream: null,
        });
      }
    }

    return [...screens, ...camsAndVoice];
  }, [snapshot.participants]);

  const focusedTile = useMemo(
    () => (focusedTileId ? stageTiles.find((t) => t.id === focusedTileId) || null : null),
    [focusedTileId, stageTiles]
  );

  const allRemotesOnLan =
    remoteParticipants.length > 0 &&
    remoteParticipants.every((p) => p.stats.connectionType === "lan");

  const gridColsClass =
    stageTiles.length <= 1
      ? "grid-cols-1"
      : stageTiles.length === 2
        ? "grid-cols-1 md:grid-cols-2"
        : stageTiles.length <= 4
          ? "grid-cols-2"
          : "grid-cols-2 xl:grid-cols-3";

  return (
    <div className="flex flex-1 flex-col min-h-0 bg-[#0d0f14]">
      {/* Call Header */}
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-white/[0.07] bg-[#11141c] px-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
            <Volume2 className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-white">{callMeta.title}</h2>
            <p className="truncate text-[11px] text-zinc-400">
              {callMeta.subtitle} · {snapshot.status.message}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {allRemotesOnLan && (
            <span className="hidden xl:inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
              <Wifi className="h-3.5 w-3.5" />
              LAN Direkt · 0 kbit/s Upload
            </span>
          )}

          <span className="hidden md:inline-flex items-center rounded-lg border border-indigo-500/20 bg-indigo-500/10 px-2 py-1 font-mono text-[11px] text-indigo-300">
            Opus 256k Stereo
          </span>

          <button
            type="button"
            onClick={onShowChat}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.05] px-2.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-white/10 transition-colors"
          >
            <MessageSquare className="h-3.5 w-3.5" />
            <span>Chat</span>
          </button>

          <span className="inline-flex items-center gap-1 rounded-lg bg-white/[0.05] px-2 py-1 text-xs font-medium text-zinc-300">
            <Users className="h-3.5 w-3.5 text-zinc-400" />
            {snapshot.participants.length}
          </span>
        </div>
      </header>

      {(snapshot.micWarning || mediaNotice) && (
        <div className="flex items-center justify-between gap-2 border-b border-amber-500/20 bg-amber-500/10 px-4 py-1.5 text-xs text-amber-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span>{mediaNotice || snapshot.micWarning}</span>
          </div>
          {mediaNotice && (
            <button
              type="button"
              onClick={onDismissNotice}
              className="text-amber-300 hover:text-white"
            >
              Schließen
            </button>
          )}
        </div>
      )}

      {/* Stage + Right Diagnostics/Volume Drawer */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        <div className="flex flex-1 flex-col min-w-0 p-4 overflow-hidden">
          {focusedTile ? (
            <div className="flex flex-1 flex-col gap-3 min-h-0">
              <div className="flex-1 min-h-0">
                <VideoTile tile={focusedTile} isFocused onToggleFocus={onToggleFocus} />
              </div>
              {stageTiles.length > 1 && (
                <div className="flex shrink-0 items-center gap-2.5 overflow-x-auto pb-1">
                  {stageTiles
                    .filter((t) => t.id !== focusedTile.id)
                    .map((t) => (
                      <VideoTile
                        key={t.id}
                        tile={t}
                        isFocused={false}
                        compact
                        onToggleFocus={onToggleFocus}
                      />
                    ))}
                </div>
              )}
            </div>
          ) : (
            <div className={`grid flex-1 gap-3 min-h-0 ${gridColsClass}`}>
              {stageTiles.map((tile) => (
                <VideoTile
                  key={tile.id}
                  tile={tile}
                  isFocused={false}
                  onToggleFocus={onToggleFocus}
                />
              ))}
            </div>
          )}
        </div>

        {/* Participant Volume (0–200%) & Live Diagnostics Sidebar */}
        <aside className="hidden lg:flex w-72 shrink-0 flex-col border-l border-white/[0.07] bg-[#10131a]">
          <div className="flex items-center justify-between border-b border-white/[0.05] px-3.5 py-2.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Teilnehmer & Diagnose
            </span>
            <span className="text-[10px] text-zinc-500">0–200 %</span>
          </div>
          <div className="flex-1 space-y-2 overflow-y-auto p-3">
            {snapshot.participants.map((p) => (
              <ParticipantRow
                key={p.peerId}
                participant={p}
                onVolumeChange={onVolumeChange}
                onToggleLocalMute={onToggleLocalMute}
              />
            ))}
          </div>
        </aside>
      </div>

      {/* Bottom Call Dock */}
      <footer className="flex h-16 shrink-0 items-center justify-between border-t border-white/[0.07] bg-[#11141c] px-4">
        <div className="hidden xl:flex items-center gap-2 text-[11px] text-zinc-400">
          <span
            className={`h-2 w-2 rounded-full ${dspDisabled ? "bg-emerald-400" : "bg-amber-400"}`}
          />
          <span>{dspDisabled ? "Raw Studio-Mic (DSP Aus)" : "Browser-DSP aktiv"}</span>
        </div>

        <div className="mx-auto flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleMute}
            className={`flex h-10 items-center gap-1.5 rounded-xl px-3.5 text-xs font-medium transition-colors ${
              selfParticipant?.isMuted
                ? "bg-rose-500/20 text-rose-300 border border-rose-500/40 hover:bg-rose-500/30"
                : "bg-white/[0.06] text-zinc-100 border border-white/[0.08] hover:bg-white/10"
            }`}
          >
            {selfParticipant?.isMuted ? (
              <MicOff className="h-4 w-4" />
            ) : (
              <Mic className="h-4 w-4" />
            )}
            <span className="hidden sm:inline">{selfParticipant?.isMuted ? "Stumm" : "Mikro"}</span>
          </button>

          <button
            type="button"
            onClick={onToggleDeafen}
            className={`flex h-10 items-center gap-1.5 rounded-xl px-3.5 text-xs font-medium transition-colors ${
              selfParticipant?.isDeafened
                ? "bg-amber-500/20 text-amber-300 border border-amber-500/40 hover:bg-amber-500/30"
                : "bg-white/[0.06] text-zinc-100 border border-white/[0.08] hover:bg-white/10"
            }`}
          >
            {selfParticipant?.isDeafened ? (
              <HeadphoneOff className="h-4 w-4" />
            ) : (
              <Headphones className="h-4 w-4" />
            )}
            <span className="hidden sm:inline">
              {selfParticipant?.isDeafened ? "Taub" : "Audio"}
            </span>
          </button>

          <button
            type="button"
            onClick={onToggleWebcam}
            title={`Webcam (${VIDEO_QUALITY_PRESETS[webcamQuality].label}, max 2 Mbit/s)`}
            className={`flex h-10 items-center gap-1.5 rounded-xl px-3.5 text-xs font-medium transition-colors ${
              selfParticipant?.webcamStream
                ? "bg-indigo-500 text-white hover:bg-indigo-400"
                : "bg-white/[0.06] text-zinc-100 border border-white/[0.08] hover:bg-white/10"
            }`}
          >
            {selfParticipant?.webcamStream ? (
              <Video className="h-4 w-4" />
            ) : (
              <VideoOff className="h-4 w-4" />
            )}
            <span className="hidden sm:inline">Cam</span>
          </button>

          <div className="flex items-center">
            <button
              type="button"
              onClick={onToggleScreen}
              title={`Screenshare (${VIDEO_QUALITY_PRESETS[screenQuality].label}, max 6 Mbit/s)`}
              className={`flex h-10 items-center gap-1.5 rounded-l-xl px-3.5 text-xs font-medium transition-colors ${
                selfParticipant?.screenStream
                  ? "bg-rose-500 text-white hover:bg-rose-400"
                  : "bg-white/[0.06] text-zinc-100 border border-white/[0.08] hover:bg-white/10"
              }`}
            >
              {selfParticipant?.screenStream ? (
                <MonitorOff className="h-4 w-4" />
              ) : (
                <Monitor className="h-4 w-4" />
              )}
              <span className="hidden sm:inline">
                {selfParticipant?.screenStream ? "Stopp" : "Screen"}
              </span>
            </button>
            <select
              value={screenQuality}
              onChange={(e) => onChangeScreenQuality(e.target.value as VideoQualityPreset)}
              disabled={Boolean(selfParticipant?.screenStream)}
              className="h-10 rounded-r-xl border border-l-0 border-white/[0.08] bg-[#181c26] px-2 text-[11px] font-mono text-zinc-300 focus:outline-none disabled:opacity-50"
            >
              {Object.values(VIDEO_QUALITY_PRESETS).map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.id}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={onOpenSettings}
            title="Einstellungen"
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.06] text-zinc-200 hover:bg-white/10 transition-colors"
          >
            <Sliders className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={onLeaveCall}
            title="Sprachkanal verlassen"
            className="flex h-10 items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 text-xs font-semibold text-white hover:bg-rose-500 transition-colors"
          >
            <PhoneOff className="h-4 w-4" />
            <span className="hidden md:inline">Trennen</span>
          </button>
        </div>

        <div className="hidden xl:block w-28" />
      </footer>
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Gamepad2,
  HeadphoneOff,
  Headphones,
  Loader2,
  Maximize,
  MessageSquare,
  Mic,
  MicOff,
  Minimize,
  Monitor,
  MonitorOff,
  Music,
  PhoneOff,
  Plus,
  RectangleHorizontal,
  RectangleVertical,
  Sliders,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  Wifi,
  X,
} from "lucide-react";
import { P2PFileTransferItem } from "../lib/p2pFileTransfer";
import { RoomSnapshot, TafelRoomManager } from "../lib/roomManager";
import { BUILTIN_SOUNDBOARD_CLIPS, readAudioFileAsClip } from "../lib/soundboard";
import { soundManager } from "../lib/soundManager";
import { GAME_CATALOG, GameId, GameSession } from "../types/games";
import {
  ScreenShareConfig,
  SoundboardClip,
  SoundboardSettings,
  VIDEO_QUALITY_PRESETS,
  VideoQualityPreset,
} from "../types/rtc";
import {
  ActiveCallMeta,
  ChatMessage,
  Profile,
} from "../types/social";
import { Avatar } from "./Avatar";
import { ChatPanel } from "./ChatPanel";
import { ActivitiesLauncherModal } from "./games/ActivitiesLauncherModal";
import { GameStageView } from "./games/GameStageView";
import { ParticipantRow } from "./ParticipantRow";
import { TafelArcadePanel } from "./TafelArcadePanel";
import { StageTile, VideoTile } from "./VideoTile";

export type CamLayoutMode = "landscape" | "portrait";
type RightDrawerMode = "participants" | "chat" | "collapsed";

interface VoiceStageViewProps {
  manager: TafelRoomManager;
  callMeta: ActiveCallMeta;
  snapshot: RoomSnapshot;
  focusedTileId: string | null;
  mediaNotice: string | null;
  dspDisabled: boolean;
  webcamQuality: VideoQualityPreset;
  screenConfig: ScreenShareConfig;
  camLayoutMode: CamLayoutMode;
  onChangeCamLayoutMode: (mode: CamLayoutMode) => void;
  hasUpdateAvailable?: boolean;
  soundboardSettings: SoundboardSettings;
  customSoundboardClips: SoundboardClip[];
  onTriggerSoundboard: (clip: SoundboardClip) => void;
  onChangeSoundboardSettings: (next: SoundboardSettings) => void;
  onAddCustomSoundboardClip: (clip: SoundboardClip) => void;
  onRemoveCustomSoundboardClip: (clipId: string) => void;
  onlineInvitableFriends: Profile[];
  addingFriendToCall: boolean;
  chatMessages: ChatMessage[];
  chatTransfers: P2PFileTransferItem[];
  chatLoading: boolean;
  myUserId: string;
  onSendChatMessage: (content: string, replyToId?: string | null) => Promise<void>;
  onToggleReaction: (messageId: string, emoji: string, alreadyReacted: boolean) => Promise<void>;
  onSendChatFile: (file: File) => Promise<void>;
  onAddFriendToCall: (friend: Profile) => Promise<void>;
  onDismissNotice: () => void;
  onToggleFocus: (tileId: string) => void;
  onVolumeChange: (peerId: string, volume: number) => void;
  onToggleLocalMute: (peerId: string) => void;
  onToggleMute: () => void;
  onToggleDeafen: () => void;
  onToggleWebcam: () => void;
  onToggleScreen: () => void;
  onOpenSettings: () => void;
  onLeaveCall: () => void;
}

export function VoiceStageView({
  manager,
  callMeta,
  snapshot,
  focusedTileId,
  mediaNotice,
  dspDisabled,
  webcamQuality,
  screenConfig,
  camLayoutMode,
  onChangeCamLayoutMode,
  hasUpdateAvailable = false,
  soundboardSettings,
  customSoundboardClips,
  onTriggerSoundboard,
  onChangeSoundboardSettings,
  onAddCustomSoundboardClip,
  onRemoveCustomSoundboardClip,
  onlineInvitableFriends,
  addingFriendToCall,
  chatMessages,
  chatTransfers,
  chatLoading,
  myUserId,
  onSendChatMessage,
  onToggleReaction,
  onSendChatFile,
  onAddFriendToCall,
  onDismissNotice,
  onToggleFocus,
  onVolumeChange,
  onToggleLocalMute,
  onToggleMute,
  onToggleDeafen,
  onToggleWebcam,
  onToggleScreen,
  onOpenSettings,
  onLeaveCall,
}: VoiceStageViewProps) {
  const [rightDrawer, setRightDrawer] = useState<RightDrawerMode>("participants");
  const [isStageFullscreen, setIsStageFullscreen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [soundboardOpen, setSoundboardOpen] = useState(false);
  const [soundboardError, setSoundboardError] = useState<string | null>(null);
  const [activitiesOpen, setActivitiesOpen] = useState(false);
  const [gameSession, setGameSession] = useState<GameSession | null>(null);
  const [arcadeOpen, setArcadeOpen] = useState(false);
  const [arcadeMinimized, setArcadeMinimized] = useState(false);

  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const soundClipInputRef = useRef<HTMLInputElement | null>(null);

  // Sync P2P GameSession lifecycle (start / update / queue-spectator / end)
  useEffect(() => {
    return manager.onGamePacket((_from, pkt) => {
      if (pkt.kind === "start-session" || pkt.kind === "update-session") {
        setGameSession(pkt.session);
      } else if (pkt.kind === "end-session") {
        setGameSession(null);
      } else if (pkt.kind === "queue-spectator") {
        setGameSession((prev) => {
          if (!prev || prev.hostPeerId !== snapshot.selfPeerId) return prev;
          if (prev.queuedSpectators.some((q) => q.peerId === pkt.player.peerId)) return prev;
          const next: GameSession = {
            ...prev,
            queuedSpectators: [...prev.queuedSpectators, pkt.player],
          };
          manager.sendGamePacket({ kind: "update-session", session: next });
          return next;
        });
      }
    });
  }, [manager, snapshot.selfPeerId]);

  const handleStartGame = (gameId: GameId) => {
    const selfId = snapshot.selfPeerId;
    if (!selfId) return;
    const meta = GAME_CATALOG.find((g) => g.id === gameId);
    const allPlayers = snapshot.participants.map((p) => ({
      peerId: p.peerId,
      displayName: p.displayName.split("#")[0] || p.displayName,
    }));
    const players = meta?.category === "duel" ? allPlayers.slice(0, 2) : allPlayers.slice(0, 8);
    const nextSession: GameSession = {
      gameId,
      hostPeerId: selfId,
      startedAt: Date.now(),
      players,
      queuedSpectators: [],
    };
    setGameSession(nextSession);
    manager.sendGamePacket({ kind: "start-session", session: nextSession });
  };

  const handleExitGame = () => {
    if (gameSession?.hostPeerId === snapshot.selfPeerId) {
      manager.sendGamePacket({ kind: "end-session" });
    }
    setGameSession(null);
  };

  const handleQueueSpectator = () => {
    const selfP = snapshot.participants.find((p) => p.isSelf);
    if (!selfP || !gameSession) return;
    manager.sendGamePacket(
      {
        kind: "queue-spectator",
        player: {
          peerId: selfP.peerId,
          displayName: selfP.displayName.split("#")[0] || selfP.displayName,
        },
      },
      gameSession.hostPeerId
    );
  };

  const handleRequestRematch = () => {
    setGameSession((prev) => {
      if (!prev || prev.hostPeerId !== snapshot.selfPeerId) return prev;
      let nextPlayers = [...prev.players];
      let nextQueue = [...prev.queuedSpectators];
      if (nextQueue.length > 0 && nextPlayers.length >= 2) {
        const incoming = nextQueue.shift()!;
        nextPlayers = [nextPlayers[0], incoming];
      }
      const next: GameSession = {
        ...prev,
        startedAt: Date.now(),
        players: nextPlayers,
        queuedSpectators: nextQueue,
      };
      manager.sendGamePacket({ kind: "update-session", session: next });
      return next;
    });
  };

  useEffect(() => {
    const onFsChange = () => {
      setIsStageFullscreen(document.fullscreenElement === stageContainerRef.current);
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const handleToggleStageFullscreen = () => {
    const el = stageContainerRef.current;
    if (!el) return;
    if (document.fullscreenElement === el) {
      document.exitFullscreen().catch(() => {});
    } else {
      el.requestFullscreen().catch(() => {});
    }
  };

  const toggleCamLayout = () => {
    onChangeCamLayoutMode(camLayoutMode === "landscape" ? "portrait" : "landscape");
  };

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

  // Always respect user's saved camera orientation (16:9 Landscape default, optional 9:16 Portrait)
  const effectiveOrientation: "portrait" | "landscape" = camLayoutMode;

  const focusedTile = useMemo(
    () => (focusedTileId ? stageTiles.find((t) => t.id === focusedTileId) || null : null),
    [focusedTileId, stageTiles]
  );

  const allRemotesOnLan =
    remoteParticipants.length > 0 &&
    remoteParticipants.every((p) => p.stats.connectionType === "lan");

  const gridColsClass =
    effectiveOrientation === "portrait" && stageTiles.length === 2
      ? "grid-cols-2 max-w-4xl mx-auto w-full items-center"
      : stageTiles.length <= 1
        ? "grid-cols-1"
        : stageTiles.length === 2
          ? "grid-cols-1 md:grid-cols-2"
          : stageTiles.length <= 4
            ? "grid-cols-2"
            : "grid-cols-2 xl:grid-cols-3";

  return (
    <div className="flex flex-1 flex-col min-h-0 bg-[#0d0f14]">
      {/* Call Header */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-white/[0.07] bg-[#11141c] px-4">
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

        <div className="flex items-center gap-1.5 shrink-0">
          {allRemotesOnLan && (
            <span className="hidden 2xl:inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
              <Wifi className="h-3.5 w-3.5" />
              LAN Direkt (Heimnetz)
            </span>
          )}

          {/* Add friend to 1-on-1 call (Auto-Group) */}
          {callMeta.kind === "dm" && (
            <div className="relative">
              <button
                type="button"
                disabled={addingFriendToCall}
                onClick={() => setInviteOpen((v) => !v)}
                title="Weiteren Online-Freund hinzufügen (erstellt automatisch eine Gruppe)"
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/15 px-2.5 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50 transition-colors"
              >
                {addingFriendToCall ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <UserPlus className="h-3.5 w-3.5" />
                )}
                <span className="hidden sm:inline">Freund hinzufügen</span>
              </button>

              {inviteOpen && (
                <div className="absolute right-0 top-11 z-40 w-72 rounded-2xl border border-white/10 bg-[#151924] p-3 shadow-2xl">
                  <div className="flex items-center justify-between pb-2 border-b border-white/[0.07]">
                    <span className="text-xs font-semibold text-white">
                      Freund zum Call hinzufügen
                    </span>
                    <button
                      type="button"
                      onClick={() => setInviteOpen(false)}
                      className="rounded p-0.5 text-zinc-400 hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <p className="mt-2 text-[11px] text-zinc-400">
                    Erstellt automatisch eine Gruppe und erweitert den Call nahtlos.
                  </p>
                  <div className="mt-2.5 max-h-52 space-y-1.5 overflow-y-auto">
                    {onlineInvitableFriends.length === 0 ? (
                      <div className="rounded-xl bg-white/[0.03] px-3 py-4 text-center text-xs text-zinc-500">
                        Keine weiteren Freunde sind gerade online.
                      </div>
                    ) : (
                      onlineInvitableFriends.map((friend) => (
                        <button
                          key={friend.id}
                          type="button"
                          disabled={addingFriendToCall}
                          onClick={async () => {
                            setInviteOpen(false);
                            await onAddFriendToCall(friend);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-xl bg-white/[0.04] px-2.5 py-2 text-left hover:bg-indigo-500/20 transition-colors"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <Avatar
                              name={friend.username}
                              color={friend.avatar_color}
                              imageUrl={friend.avatar_url}
                              sizeClass="h-7 w-7"
                              textClass="text-[10px]"
                            />
                            <div className="min-w-0">
                              <div className="truncate text-xs font-medium text-white">
                                {friend.username}
                              </div>
                              <div className="font-mono text-[10px] text-zinc-400">
                                #{friend.tag}
                              </div>
                            </div>
                          </div>
                          <span className="rounded-lg bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                            Einladen
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Cam Format Toggle: 16:9 Landscape (Default) vs optional 9:16 Portrait + Face-Tracking */}
          <button
            type="button"
            onClick={toggleCamLayout}
            title={
              camLayoutMode === "portrait"
                ? "Hochformat (9:16 + Face-Tracking) aktiv – klicken für Querformat (16:9)"
                : "Querformat (16:9) aktiv – klicken für optionales Hochformat (9:16 + Face-Tracking)"
            }
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
              camLayoutMode === "portrait"
                ? "border-violet-500/45 bg-violet-500/20 text-violet-200 hover:bg-violet-500/30"
                : "border-white/10 bg-white/[0.05] text-zinc-200 hover:bg-white/10"
            }`}
          >
            {camLayoutMode === "portrait" ? (
              <RectangleVertical className="h-3.5 w-3.5 text-violet-300" />
            ) : (
              <RectangleHorizontal className="h-3.5 w-3.5 text-sky-400" />
            )}
            <span className="hidden md:inline">
              {camLayoutMode === "portrait" ? "9:16 Face-Track" : "16:9"}
            </span>
          </button>

          {/* Fullscreen for entire camera container */}
          <button
            type="button"
            onClick={handleToggleStageFullscreen}
            title={isStageFullscreen ? "Gesamt-Vollbild beenden" : "Alle Cams im Vollbild"}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.05] px-2.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-white/10 transition-colors"
          >
            {isStageFullscreen ? (
              <Minimize className="h-3.5 w-3.5 text-indigo-300" />
            ) : (
              <Maximize className="h-3.5 w-3.5 text-zinc-300" />
            )}
            <span className="hidden xl:inline">Vollbild</span>
          </button>

          {/* In-Call Chat Drawer toggle */}
          <button
            type="button"
            onClick={() =>
              setRightDrawer((prev) => (prev === "chat" ? "participants" : "chat"))
            }
            title="In-Call Chat-Drawer ein-/ausblenden"
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
              rightDrawer === "chat"
                ? "border-indigo-500/40 bg-indigo-500/20 text-indigo-200"
                : "border-white/10 bg-white/[0.05] text-zinc-200 hover:bg-white/10"
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Chat</span>
          </button>

          {/* Participants count / toggle */}
          <button
            type="button"
            onClick={() =>
              setRightDrawer((prev) =>
                prev === "participants" ? "collapsed" : "participants"
              )
            }
            title="Teilnehmer & Diagnose ein-/ausblenden"
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-medium transition-colors ${
              rightDrawer === "participants"
                ? "border-white/15 bg-white/[0.09] text-white"
                : "border-white/10 bg-white/[0.05] text-zinc-300 hover:bg-white/10"
            }`}
          >
            <Users className="h-3.5 w-3.5 text-zinc-400" />
            <span>{snapshot.participants.length}</span>
          </button>

          {/* Collapse/Expand right sidebar arrow button */}
          <button
            type="button"
            onClick={() =>
              setRightDrawer((prev) => (prev === "collapsed" ? "participants" : "collapsed"))
            }
            title={
              rightDrawer === "collapsed"
                ? "Rechte Seitenleiste ausklappen"
                : "Rechte Seitenleiste einklappen"
            }
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/[0.05] text-zinc-300 hover:bg-white/10 hover:text-white transition-colors"
          >
            {rightDrawer === "collapsed" ? (
              <ChevronLeft className="h-4 w-4" />
            ) : (
              <ChevronRight className="h-4 w-4" />
            )}
          </button>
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

      {/* Stage (or Active P2P Minigame / TafelArcade 3D Hub) + Collapsible Right Sidebar */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {arcadeOpen && (
          <TafelArcadePanel
            manager={manager}
            callMeta={callMeta}
            snapshot={snapshot}
            myUserId={myUserId}
            minimized={arcadeMinimized}
            onToggleMinimize={() => setArcadeMinimized((v) => !v)}
            onToggleMute={onToggleMute}
            onLeaveCall={onLeaveCall}
            onClose={() => {
              setArcadeOpen(false);
              setArcadeMinimized(false);
            }}
          />
        )}

        {(!arcadeOpen || arcadeMinimized) && (
          gameSession && snapshot.selfPeerId ? (
          <GameStageView
            manager={manager}
            snapshot={snapshot}
            session={gameSession}
            selfPeerId={snapshot.selfPeerId}
            onExitGame={handleExitGame}
            onQueueSpectator={handleQueueSpectator}
            onRequestRematch={handleRequestRematch}
          />
        ) : (
        <div
          ref={stageContainerRef}
          className={`relative flex flex-1 flex-col min-w-0 p-4 overflow-hidden ${
            isStageFullscreen ? "bg-[#0a0c10]" : ""
          }`}
        >
          {arcadeOpen && arcadeMinimized && (
            <div className="mb-3 flex shrink-0 items-center justify-between gap-2 rounded-xl border border-cyan-500/30 bg-gradient-to-r from-cyan-500/15 via-indigo-500/15 to-fuchsia-500/15 px-3.5 py-2 text-xs text-cyan-100">
              <div className="flex items-center gap-2 min-w-0">
                <Sparkles className="h-4 w-4 shrink-0 text-cyan-300" />
                <span className="truncate font-medium">
                  TafelArcade 3D läuft im Hintergrund (Session bleibt verbunden)
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setArcadeMinimized(false)}
                  className="rounded-lg bg-cyan-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 hover:bg-cyan-400 transition-colors"
                >
                  Wiederherstellen
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setArcadeOpen(false);
                    setArcadeMinimized(false);
                  }}
                  className="rounded-lg border border-white/15 bg-white/[0.06] px-2 py-1 text-[11px] text-zinc-200 hover:bg-rose-500/30 hover:text-white transition-colors"
                >
                  Beenden
                </button>
              </div>
            </div>
          )}

          {isStageFullscreen && (
            <button
              type="button"
              onClick={handleToggleStageFullscreen}
              className="absolute right-4 top-4 z-30 inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-black/75 px-3 py-1.5 text-xs font-medium text-white backdrop-blur-md hover:bg-indigo-500 transition-colors"
            >
              <Minimize className="h-3.5 w-3.5" />
              <span>Vollbild beenden</span>
            </button>
          )}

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
                  orientation={effectiveOrientation}
                  onToggleFocus={onToggleFocus}
                />
              ))}
            </div>
          )}
        </div>
        )
        )}

        {/* Collapsible Right Drawer: Participants & Diagnostics OR In-Call Chat */}
        {rightDrawer !== "collapsed" && (
          <aside className="flex w-80 shrink-0 flex-col border-l border-white/[0.07] bg-[#10131a]">
            {/* Drawer Header with Tabs + Collapse Arrow */}
            <div className="flex items-center justify-between border-b border-white/[0.06] px-2.5 py-2">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setRightDrawer("participants")}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    rightDrawer === "participants"
                      ? "bg-white/[0.09] text-white"
                      : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200"
                  }`}
                >
                  <Users className="h-3.5 w-3.5" />
                  <span>Teilnehmer</span>
                </button>
                <button
                  type="button"
                  onClick={() => setRightDrawer("chat")}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    rightDrawer === "chat"
                      ? "bg-indigo-500/20 text-indigo-200"
                      : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200"
                  }`}
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  <span>Chat</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => setRightDrawer("collapsed")}
                title="Seitenleiste einklappen"
                className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white transition-colors"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            {rightDrawer === "participants" ? (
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
            ) : (
              /* Unified In-Call Chat Drawer (same timeline, P2P files, Emoji Picker, Reactions & Replies) */
              <ChatPanel
                mode={callMeta.kind === "group" ? "group" : "dm"}
                title={callMeta.title}
                compact
                messages={chatMessages}
                transfers={chatTransfers}
                loading={chatLoading}
                myUserId={myUserId}
                onSendMessage={onSendChatMessage}
                onToggleReaction={onToggleReaction}
                onSendFile={onSendChatFile}
              />
            )}
          </aside>
        )}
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
            onMouseEnter={() => soundManager.playHoverTick()}
            onClick={onToggleMute}
            className={`flex h-10 items-center gap-1.5 rounded-xl px-3.5 text-xs font-medium tv-hover-lift ${
              selfParticipant?.isMuted
                ? "bg-rose-500/20 text-rose-300 border border-rose-500/40 hover:bg-rose-500/30"
                : "bg-white/[0.06] text-zinc-100 border border-white/[0.08] hover:border-indigo-400/40 hover:bg-white/10"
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
            onMouseEnter={() => soundManager.playHoverTick()}
            onClick={onToggleDeafen}
            className={`flex h-10 items-center gap-1.5 rounded-xl px-3.5 text-xs font-medium tv-hover-lift ${
              selfParticipant?.isDeafened
                ? "bg-amber-500/20 text-amber-300 border border-amber-500/40 hover:bg-amber-500/30"
                : "bg-white/[0.06] text-zinc-100 border border-white/[0.08] hover:border-indigo-400/40 hover:bg-white/10"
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
            onMouseEnter={() => soundManager.playHoverTick()}
            onClick={onToggleWebcam}
            title={`Webcam (${VIDEO_QUALITY_PRESETS[webcamQuality].label}, max ${VIDEO_QUALITY_PRESETS[webcamQuality].bitrateMbpsLabel})`}
            className={`flex h-10 items-center gap-1.5 rounded-xl px-3.5 text-xs font-medium tv-hover-lift ${
              selfParticipant?.webcamStream
                ? "bg-indigo-500 text-white hover:bg-indigo-400"
                : "bg-white/[0.06] text-zinc-100 border border-white/[0.08] hover:border-indigo-400/40 hover:bg-white/10"
            }`}
          >
            {selfParticipant?.webcamStream ? (
              <Video className="h-4 w-4" />
            ) : (
              <VideoOff className="h-4 w-4" />
            )}
            <span className="hidden sm:inline">Cam</span>
          </button>

          <button
            type="button"
            onMouseEnter={() => soundManager.playHoverTick()}
            onClick={onToggleScreen}
            title={
              selfParticipant?.screenStream
                ? "Bildschirmübertragung stoppen"
                : `Bildschirm teilen (${
                    screenConfig.resolution === "source" ? "Quelle" : screenConfig.resolution
                  } · ${screenConfig.fps} FPS · ${screenConfig.bitrateMbps} Mbit/s)`
            }
            className={`flex h-10 items-center gap-1.5 rounded-xl px-3.5 text-xs font-medium tv-hover-lift ${
              selfParticipant?.screenStream
                ? "bg-rose-500 text-white hover:bg-rose-400"
                : "bg-white/[0.06] text-zinc-100 border border-white/[0.08] hover:border-indigo-400/40 hover:bg-white/10"
            }`}
          >
            {selfParticipant?.screenStream ? (
              <MonitorOff className="h-4 w-4" />
            ) : (
              <Monitor className="h-4 w-4" />
            )}
            <span className="hidden sm:inline">
              {selfParticipant?.screenStream ? "Stopp" : "Bildschirm teilen"}
            </span>
          </button>

          {/* TafelArcade 3D Minigame Hub Button */}
          <button
            type="button"
            onMouseEnter={() => soundManager.playHoverTick()}
            onClick={() => {
              if (!arcadeOpen) {
                setArcadeOpen(true);
                setArcadeMinimized(false);
              } else {
                setArcadeMinimized((v) => !v);
              }
            }}
            title="TafelArcade 3D-Minigames öffnen (WebRTC-Sync + Supabase-Profil)"
            className={`flex h-10 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold tv-hover-lift transition-all ${
              arcadeOpen && !arcadeMinimized
                ? "bg-gradient-to-r from-cyan-500 to-fuchsia-500 text-slate-950 shadow-lg shadow-cyan-500/25"
                : arcadeOpen && arcadeMinimized
                  ? "bg-cyan-500/20 text-cyan-200 border border-cyan-400/50 hover:bg-cyan-500/30"
                  : "bg-gradient-to-r from-cyan-500/15 to-fuchsia-500/15 text-cyan-200 border border-cyan-400/35 hover:border-cyan-300/60 hover:from-cyan-500/25 hover:to-fuchsia-500/25"
            }`}
          >
            <Sparkles className="h-4 w-4" />
            <span className="hidden sm:inline">Arcade</span>
          </button>

          {/* Minigames / Activities Launcher Button */}
          <button
            type="button"
            onMouseEnter={() => soundManager.playHoverTick()}
            onClick={() => setActivitiesOpen(true)}
            title="Aktivitäten & Minigames starten (100 % P2P)"
            className={`flex h-10 items-center gap-1.5 rounded-xl px-3 text-xs font-medium tv-hover-lift ${
              gameSession
                ? "bg-indigo-500 text-white hover:bg-indigo-400"
                : "bg-white/[0.06] text-zinc-100 border border-white/[0.08] hover:border-indigo-400/40 hover:bg-white/10"
            }`}
          >
            <Gamepad2 className="h-4 w-4 text-indigo-300" />
            <span className="hidden lg:inline">Minigames</span>
          </button>

          {/* Group Soundboard Button + Popover */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setSoundboardOpen((v) => !v)}
              title="Gruppen-Soundboard öffnen"
              className={`flex h-10 items-center gap-1.5 rounded-xl px-3 text-xs font-medium transition-colors ${
                soundboardOpen
                  ? "bg-amber-500/25 text-amber-200 border border-amber-500/40"
                  : "bg-white/[0.06] text-zinc-100 border border-white/[0.08] hover:bg-white/10"
              }`}
            >
              <Music className="h-4 w-4 text-amber-400" />
              <span className="hidden lg:inline">Soundboard</span>
            </button>

            {soundboardOpen && (
              <div className="absolute bottom-13 right-0 z-50 w-80 rounded-2xl border border-white/10 bg-[#151924] p-3.5 shadow-2xl">
                <div className="flex items-center justify-between border-b border-white/[0.07] pb-2.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                    <Music className="h-4 w-4 text-amber-400" />
                    <span>Gruppen-Soundboard</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <input
                      ref={soundClipInputRef}
                      type="file"
                      accept="audio/mpeg,audio/wav,audio/ogg,.mp3,.wav,.ogg"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (!file) return;
                        setSoundboardError(null);
                        try {
                          const clip = await readAudioFileAsClip(file);
                          onAddCustomSoundboardClip(clip);
                        } catch (err) {
                          setSoundboardError(
                            err instanceof Error ? err.message : "Clip konnte nicht geladen werden"
                          );
                        }
                      }}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => soundClipInputRef.current?.click()}
                      title="Eigenen Clip hinzufügen (MP3/WAV/OGG)"
                      className="inline-flex items-center gap-1 rounded-lg bg-indigo-500/20 px-2 py-1 text-[11px] font-medium text-indigo-200 hover:bg-indigo-500/30"
                    >
                      <Plus className="h-3 w-3" />
                      <span>Clip</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSoundboardOpen(false)}
                      className="rounded p-1 text-zinc-400 hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {soundboardError && (
                  <p className="mt-2 text-[11px] text-rose-400">{soundboardError}</p>
                )}

                <div className="mt-2.5 grid max-h-52 grid-cols-2 gap-1.5 overflow-y-auto">
                  {[...BUILTIN_SOUNDBOARD_CLIPS, ...customSoundboardClips].map((clip) => (
                    <div
                      key={clip.id}
                      className="group relative flex items-center rounded-xl border border-white/[0.08] bg-[#0d0f14] hover:border-amber-400/50 hover:bg-amber-500/10 transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => onTriggerSoundboard(clip)}
                        className="flex flex-1 items-center gap-1.5 px-2.5 py-2 text-left text-xs font-medium text-zinc-100 min-w-0"
                      >
                        <span className="shrink-0">{clip.emoji}</span>
                        <span className="truncate">{clip.label}</span>
                      </button>
                      {!clip.builtin && (
                        <button
                          type="button"
                          onClick={() => onRemoveCustomSoundboardClip(clip.id)}
                          title="Clip entfernen"
                          className="mr-1 rounded p-1 text-zinc-500 opacity-0 group-hover:opacity-100 hover:text-rose-400"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                {/* Per-user Soundboard Volume & Mute */}
                <div className="mt-3 flex items-center gap-2 border-t border-white/[0.07] pt-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      onChangeSoundboardSettings({
                        ...soundboardSettings,
                        muted: !soundboardSettings.muted,
                      })
                    }
                    title={soundboardSettings.muted ? "Soundboard entstummen" : "Soundboard stummschalten"}
                    className={`rounded-lg p-1.5 ${
                      soundboardSettings.muted
                        ? "bg-rose-500/20 text-rose-400"
                        : "bg-white/[0.06] text-zinc-300 hover:bg-white/10"
                    }`}
                  >
                    {soundboardSettings.muted ? (
                      <VolumeX className="h-3.5 w-3.5" />
                    ) : (
                      <Volume2 className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={soundboardSettings.muted ? 0 : soundboardSettings.volume}
                    onChange={(e) =>
                      onChangeSoundboardSettings({
                        volume: Number(e.target.value),
                        muted: false,
                      })
                    }
                    className="tv-slider flex-1"
                    aria-label="Soundboard Lautstärke"
                  />
                  <span className="w-9 text-right font-mono text-[11px] text-zinc-400">
                    {soundboardSettings.muted ? "Aus" : `${soundboardSettings.volume}%`}
                  </span>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onOpenSettings}
            title="Einstellungen"
            className="relative flex h-10 w-10 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.06] text-zinc-200 hover:bg-white/10 transition-colors"
          >
            <Sliders className="h-4 w-4" />
            {hasUpdateAvailable && (
              <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-rose-500 ring-2 ring-[#11141c]" />
            )}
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

      <ActivitiesLauncherModal
        open={activitiesOpen}
        participantCount={snapshot.participants.length}
        onClose={() => setActivitiesOpen(false)}
        onStartGame={handleStartGame}
      />
    </div>
  );
}

import { useEffect, useRef } from "react";
import { ArrowLeft, Crown, Eye, UserCheck } from "lucide-react";
import { RoomSnapshot, TafelRoomManager } from "../../lib/roomManager";
import { GAME_CATALOG, GameSession } from "../../types/games";
import { AirHockeyGame } from "./AirHockeyGame";
import { BattleshipGame } from "./BattleshipGame";
import { Connect4Game } from "./Connect4Game";
import { ImposterGame } from "./ImposterGame";
import { MontagsmalerGame } from "./MontagsmalerGame";
import { StadtLandVollpfostenGame } from "./StadtLandVollpfostenGame";

function MiniCamTile({
  stream,
  name,
  isSelf,
  isSpeaking,
}: {
  stream: MediaStream | null;
  name: string;
  isSelf: boolean;
  isSpeaking: boolean;
}) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = stream;
    if (stream) el.play().catch(() => {});
  }, [stream]);

  return (
    <div
      className={`relative flex h-20 w-32 shrink-0 items-center justify-center overflow-hidden rounded-xl border bg-[#141720] ${
        isSpeaking
          ? "border-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.4)]"
          : "border-white/10"
      }`}
    >
      {stream ? (
        <video
          ref={ref}
          autoPlay
          playsInline
          muted
          className={`h-full w-full object-cover ${isSelf ? "scale-x-[-1]" : ""}`}
        />
      ) : (
        <span className="text-xs font-bold text-zinc-300">
          {name.slice(0, 2).toUpperCase()}
        </span>
      )}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-2 py-0.5 text-[10px] font-medium text-white truncate">
        {isSelf ? "Du" : name}
      </div>
    </div>
  );
}

interface GameStageViewProps {
  manager: TafelRoomManager;
  snapshot: RoomSnapshot;
  session: GameSession;
  selfPeerId: string;
  onExitGame: () => void;
  onQueueSpectator: () => void;
  onRequestRematch: () => void;
}

export function GameStageView({
  manager,
  snapshot,
  session,
  selfPeerId,
  onExitGame,
  onQueueSpectator,
  onRequestRematch,
}: GameStageViewProps) {
  const meta = GAME_CATALOG.find((g) => g.id === session.gameId);
  const isHost = session.hostPeerId === selfPeerId;
  const isDuel = meta?.category === "duel";
  const isPlayer = session.players.some((p) => p.peerId === selfPeerId);
  const isQueued = session.queuedSpectators.some((q) => q.peerId === selfPeerId);

  return (
    <div className="flex flex-1 flex-col min-h-0 min-w-0 bg-[#0b0e16] tv-view-transition">
      {/* Top Game Header + Back to Call */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] bg-[#11141c] px-4 py-2">
        <div className="flex items-center gap-2.5">
          <span className="text-lg">{meta?.emoji || "🎮"}</span>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-white">{meta?.name || "Minigame"}</span>
              {isHost && (
                <span className="inline-flex items-center gap-1 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                  <Crown className="h-3 w-3" />
                  Host
                </span>
              )}
              {isDuel && !isPlayer && (
                <span className="inline-flex items-center gap-1 rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300">
                  <Eye className="h-3 w-3" />
                  Zuschauer
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {isDuel && !isPlayer && (
            <button
              type="button"
              disabled={isQueued}
              onClick={onQueueSpectator}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-60"
            >
              <UserCheck className="h-3.5 w-3.5" />
              <span>{isQueued ? "Für nächste Runde vorgemerkt ✓" : "Nächste Runde einwechseln"}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onExitGame}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.06] px-3 py-1.5 text-xs font-semibold text-zinc-100 hover:bg-rose-500/25 hover:border-rose-500/40 hover:text-rose-200 transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Spiel beenden / Zurück zum Call</span>
          </button>
        </div>
      </div>

      {/* Compact Participant Webcam Strip */}
      <div className="flex shrink-0 items-center gap-2 overflow-x-auto border-b border-white/[0.06] bg-[#0e1119] px-4 py-2">
        {snapshot.participants.map((p) => (
          <MiniCamTile
            key={p.peerId}
            stream={p.webcamStream}
            name={p.displayName}
            isSelf={p.isSelf}
            isSpeaking={p.isSpeaking}
          />
        ))}
      </div>

      {/* Active Minigame Area */}
      <div className="flex flex-1 flex-col min-h-0 overflow-hidden">
        {session.gameId === "air-hockey" && (
          <AirHockeyGame
            manager={manager}
            session={session}
            selfPeerId={selfPeerId}
            onRequestRematch={onRequestRematch}
          />
        )}
        {session.gameId === "connect4" && (
          <Connect4Game
            manager={manager}
            session={session}
            selfPeerId={selfPeerId}
            onRequestRematch={onRequestRematch}
          />
        )}
        {session.gameId === "battleship" && (
          <BattleshipGame
            manager={manager}
            session={session}
            selfPeerId={selfPeerId}
            onRequestRematch={onRequestRematch}
          />
        )}
        {session.gameId === "montagsmaler" && (
          <MontagsmalerGame
            manager={manager}
            session={session}
            selfPeerId={selfPeerId}
          />
        )}
        {session.gameId === "imposter" && (
          <ImposterGame
            manager={manager}
            session={session}
            selfPeerId={selfPeerId}
          />
        )}
        {session.gameId === "slv" && (
          <StadtLandVollpfostenGame
            manager={manager}
            session={session}
            selfPeerId={selfPeerId}
          />
        )}
      </div>
    </div>
  );
}

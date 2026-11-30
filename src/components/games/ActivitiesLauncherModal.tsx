import { Gamepad2, Play, Users, X } from "lucide-react";
import { soundManager } from "../../lib/soundManager";
import { GAME_CATALOG, GameId } from "../../types/games";

interface ActivitiesLauncherModalProps {
  open: boolean;
  participantCount: number;
  onClose: () => void;
  onStartGame: (gameId: GameId) => void;
}

export function ActivitiesLauncherModal({
  open,
  participantCount,
  onClose,
  onStartGame,
}: ActivitiesLauncherModalProps) {
  if (!open) return null;

  const duels = GAME_CATALOG.filter((g) => g.category === "duel");
  const party = GAME_CATALOG.filter((g) => g.category === "party");

  const renderCard = (g: (typeof GAME_CATALOG)[number]) => (
    <button
      key={g.id}
      type="button"
      onMouseEnter={() => soundManager.playHoverTick()}
      onClick={() => {
        onStartGame(g.id);
        onClose();
      }}
      className="group flex flex-col justify-between gap-3 rounded-2xl border border-white/10 bg-[#0d0f14] p-4 text-left hover:border-indigo-400/60 hover:bg-white/[0.04] tv-hover-lift"
    >
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-2xl">{g.emoji}</span>
          <span
            className="rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide"
            style={{
              backgroundColor: `${g.accent}24`,
              color: g.accent,
              border: `1px solid ${g.accent}55`,
            }}
          >
            {g.badge}
          </span>
        </div>
        <div>
          <div className="text-sm font-bold text-white">{g.name}</div>
          <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-400">{g.description}</p>
        </div>
      </div>

      <div className="flex items-center justify-between pt-1 text-xs font-semibold text-indigo-300 group-hover:text-indigo-200">
        <span>100 % P2P starten</span>
        <Play className="h-3.5 w-3.5 fill-current" />
      </div>
    </button>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[88vh] overflow-y-auto rounded-2xl border border-white/10 bg-[#13161f] p-6 shadow-2xl tv-view-transition"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/[0.07] pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/20 text-indigo-300">
              <Gamepad2 className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">Aktivitäten & Minigames</h2>
              <p className="flex items-center gap-1.5 text-xs text-zinc-400">
                <Users className="h-3.5 w-3.5 text-emerald-400" />
                <span>
                  {participantCount} Teilnehmer im Sprachkanal · Direkt über PeerJS DataChannels
                </span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 space-y-5">
          <div>
            <div className="mb-2.5 flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                2-Spieler-Duelle (mit Zuschauer-Modus)
              </h3>
              <span className="text-[11px] text-zinc-500">
                Weitere Teilnehmer schauen live zu & wechseln nächste Runde ein
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {duels.map(renderCard)}
            </div>
          </div>

          <div>
            <div className="mb-2.5 flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                Gruppen-Partyspiele (3–8 Spieler)
              </h3>
              <span className="text-[11px] text-zinc-500">
                Alle Teilnehmer im Call spielen gleichzeitig mit
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {party.map(renderCard)}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

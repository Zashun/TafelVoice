import { useCallback, useEffect, useState } from "react";
import { Eye, RotateCcw, ShieldAlert, Vote } from "lucide-react";
import { TafelRoomManager } from "../../lib/roomManager";
import { soundManager } from "../../lib/soundManager";
import { GameSession } from "../../types/games";

const IMPOSTER_WORDS: Array<{ category: string; word: string }> = [
  { category: "Gaming", word: "Minecraft" },
  { category: "Gaming", word: "Counter-Strike" },
  { category: "Gaming", word: "World of Warcraft" },
  { category: "Gaming", word: "Mario Kart" },
  { category: "Gaming", word: "Elden Ring" },
  { category: "Gaming", word: "Enshrouded" },
  { category: "Gaming", word: "Grand Theft Auto" },
  { category: "Gaming", word: "League of Legends" },
  { category: "Gaming", word: "Fortnite" },
  { category: "Gaming", word: "Pokémon" },
  { category: "Essen & Trinken", word: "Döner Kebab" },
  { category: "Essen & Trinken", word: "Currywurst" },
  { category: "Essen & Trinken", word: "Sushi" },
  { category: "Essen & Trinken", word: "Pizza Salami" },
  { category: "Essen & Trinken", word: "Lasagne" },
  { category: "Essen & Trinken", word: "Energy Drink" },
  { category: "Essen & Trinken", word: "Kaiserschmarrn" },
  { category: "Essen & Trinken", word: "Tiramisu" },
  { category: "Filme & Serien", word: "Herr der Ringe" },
  { category: "Filme & Serien", word: "Star Wars" },
  { category: "Filme & Serien", word: "Harry Potter" },
  { category: "Filme & Serien", word: "Breaking Bad" },
  { category: "Filme & Serien", word: "Game of Thrones" },
  { category: "Filme & Serien", word: "Stranger Things" },
  { category: "Filme & Serien", word: "Matrix" },
  { category: "Orte", word: "Kino" },
  { category: "Orte", word: "Flughafen" },
  { category: "Orte", word: "Krankenhaus" },
  { category: "Orte", word: "Freizeitpark" },
  { category: "Orte", word: "Bäckerei" },
  { category: "Orte", word: "Fitnessstudio" },
  { category: "Orte", word: "Supermarkt" },
  { category: "Alltag", word: "Staubsauger" },
  { category: "Alltag", word: "Wecker" },
  { category: "Alltag", word: "Kopfhörer" },
  { category: "Alltag", word: "Kühlschrank" },
  { category: "Alltag", word: "Regenschirm" },
  { category: "Tiere", word: "Pinguin" },
  { category: "Tiere", word: "Känguru" },
  { category: "Tiere", word: "Faultier" },
  { category: "Tiere", word: "Chamäleon" },
  { category: "Tiere", word: "Oktopus" },
];

interface ImposterState {
  phase: "discuss" | "voting" | "reveal";
  round: number;
  category: string;
  secretWord: string;
  imposterPeerId: string;
  votes: Record<string, string>; // voterPeerId -> targetPeerId
  scores: Record<string, number>;
  caughtImposter: boolean;
}

function createRound(
  players: GameSession["players"],
  round: number,
  prevScores?: Record<string, number>
): ImposterState {
  const pick = IMPOSTER_WORDS[Math.floor(Math.random() * IMPOSTER_WORDS.length)];
  const imp = players[Math.floor(Math.random() * players.length)]?.peerId || "";
  return {
    phase: "discuss",
    round,
    category: pick.category,
    secretWord: pick.word,
    imposterPeerId: imp,
    votes: {},
    scores: prevScores || Object.fromEntries(players.map((p) => [p.peerId, 0])),
    caughtImposter: false,
  };
}

interface ImposterGameProps {
  manager: TafelRoomManager;
  session: GameSession;
  selfPeerId: string;
}

export function ImposterGame({ manager, session, selfPeerId }: ImposterGameProps) {
  const isHost = session.hostPeerId === selfPeerId;
  const players = session.players;

  const [state, setState] = useState<ImposterState>(() => createRound(players, 1));

  const broadcastState = useCallback(
    (next: ImposterState) => {
      setState(next);
      manager.sendGamePacket({ kind: "state", gameId: "imposter", state: next });
    },
    [manager]
  );

  // Host broadcasts initial round immediately on mount
  useEffect(() => {
    if (isHost) {
      const initial = createRound(players, 1);
      broadcastState(initial);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.startedAt]);

  const registerVoteHost = useCallback(
    (voterPeerId: string, targetPeerId: string) => {
      setState((prev) => {
        if (prev.phase !== "voting") return prev;
        const nextVotes = { ...prev.votes, [voterPeerId]: targetPeerId };
        const allVoted = Object.keys(nextVotes).length >= players.length;

        if (!allVoted) {
          const next = { ...prev, votes: nextVotes };
          manager.sendGamePacket({ kind: "state", gameId: "imposter", state: next });
          return next;
        }

        // Tally votes
        const counts = new Map<string, number>();
        for (const t of Object.values(nextVotes)) {
          counts.set(t, (counts.get(t) || 0) + 1);
        }
        let topTarget = "";
        let topCount = -1;
        let tie = false;
        for (const [peerId, c] of counts.entries()) {
          if (c > topCount) {
            topCount = c;
            topTarget = peerId;
            tie = false;
          } else if (c === topCount) {
            tie = true;
          }
        }

        const caught = !tie && topTarget === prev.imposterPeerId;
        const nextScores = { ...prev.scores };
        if (caught) {
          for (const p of players) {
            if (p.peerId !== prev.imposterPeerId) {
              nextScores[p.peerId] = (nextScores[p.peerId] || 0) + 1;
            }
          }
        } else {
          nextScores[prev.imposterPeerId] = (nextScores[prev.imposterPeerId] || 0) + 2;
        }

        soundManager.playGameEvent("win");
        const next: ImposterState = {
          ...prev,
          phase: "reveal",
          votes: nextVotes,
          scores: nextScores,
          caughtImposter: caught,
        };
        manager.sendGamePacket({ kind: "state", gameId: "imposter", state: next });
        return next;
      });
    },
    [players, manager]
  );

  useEffect(() => {
    return manager.onGamePacket((_from, pkt) => {
      if (pkt.kind === "state" && pkt.gameId === "imposter" && !isHost) {
        setState(pkt.state as ImposterState);
      } else if (pkt.kind === "action" && pkt.gameId === "imposter" && isHost) {
        const act = pkt.action as { type?: string; targetPeerId?: string };
        if (act.type === "vote" && act.targetPeerId) {
          registerVoteHost(pkt.fromPeerId, act.targetPeerId);
        }
      }
    });
  }, [manager, isHost, registerVoteHost]);

  const amImposter = state.imposterPeerId === selfPeerId;
  const myVote = state.votes[selfPeerId];
  const imposterName =
    players.find((p) => p.peerId === state.imposterPeerId)?.displayName || "Unbekannt";

  const handleVote = (targetPeerId: string) => {
    if (state.phase !== "voting") return;
    if (isHost) {
      registerVoteHost(selfPeerId, targetPeerId);
    } else {
      manager.sendGamePacket(
        {
          kind: "action",
          gameId: "imposter",
          fromPeerId: selfPeerId,
          action: { type: "vote", targetPeerId },
        },
        session.hostPeerId
      );
    }
  };

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-5 p-6 min-h-0 overflow-y-auto">
      {/* Secret Role Card */}
      <div
        className={`w-full max-w-md rounded-2xl border p-6 text-center shadow-2xl ${
          amImposter
            ? "border-rose-500/50 bg-rose-500/12"
            : "border-indigo-500/40 bg-indigo-500/12"
        }`}
      >
        <div className="text-[11px] font-semibold uppercase tracking-widest text-zinc-400">
          Runde {state.round} · Kategorie: <span className="text-white">{state.category}</span>
        </div>

        {amImposter ? (
          <div className="mt-3 space-y-1.5">
            <ShieldAlert className="mx-auto h-10 w-10 text-rose-400" />
            <div className="text-xl font-black text-rose-300">DU BIST DER IMPOSTER!</div>
            <p className="text-xs text-rose-200/80">
              Du kennst das geheime Wort nicht – bluffe im Voicechat so unauffällig wie möglich!
            </p>
          </div>
        ) : (
          <div className="mt-3 space-y-1.5">
            <Eye className="mx-auto h-9 w-9 text-indigo-300" />
            <div className="text-xs text-zinc-400">Dein geheimes Wort:</div>
            <div className="text-2xl font-black text-white">{state.secretWord}</div>
            <p className="text-xs text-zinc-400">
              Beschreibt das Wort reihum im Voicechat, ohne es zu verraten!
            </p>
          </div>
        )}
      </div>

      {/* Phase Actions */}
      {state.phase === "discuss" && (
        <div className="flex flex-col items-center gap-2">
          {isHost ? (
            <button
              type="button"
              onClick={() => broadcastState({ ...state, phase: "voting" })}
              className="inline-flex items-center gap-2 rounded-xl bg-pink-500 px-5 py-2.5 text-sm font-bold text-white hover:bg-pink-400"
            >
              <Vote className="h-4 w-4" />
              <span>Abstimmung starten</span>
            </button>
          ) : (
            <div className="text-xs text-zinc-400">
              Diskutiert im Voicechat – der Host startet die Abstimmung.
            </div>
          )}
        </div>
      )}

      {state.phase === "voting" && (
        <div className="w-full max-w-md space-y-2.5">
          <div className="text-center text-xs font-semibold text-pink-300">
            Wer ist der Imposter? ({Object.keys(state.votes).length}/{players.length} Stimmen)
          </div>
          <div className="grid grid-cols-2 gap-2">
            {players.map((p) => (
              <button
                key={p.peerId}
                type="button"
                onClick={() => handleVote(p.peerId)}
                className={`rounded-xl border px-3 py-2.5 text-xs font-semibold transition-colors ${
                  myVote === p.peerId
                    ? "border-pink-400 bg-pink-500/25 text-white"
                    : "border-white/10 bg-[#13161f] text-zinc-200 hover:bg-white/10"
                }`}
              >
                {p.displayName}
                {myVote === p.peerId ? " ✓" : ""}
              </button>
            ))}
          </div>
        </div>
      )}

      {state.phase === "reveal" && (
        <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#13161f] p-5 text-center space-y-3">
          <div className="text-sm font-bold text-white">
            {state.caughtImposter
              ? `🎉 Entlarvt! ${imposterName} war der Imposter!`
              : `😈 Der Imposter (${imposterName}) ist entkommen!`}
          </div>
          <div className="text-xs text-zinc-400">
            Das geheime Wort war: <strong className="text-indigo-300">{state.secretWord}</strong>
          </div>

          <div className="space-y-1 pt-1 text-left">
            {players.map((p) => (
              <div key={p.peerId} className="flex items-center justify-between text-xs">
                <span className="text-zinc-200">
                  {p.displayName}{" "}
                  {p.peerId === state.imposterPeerId && (
                    <span className="text-rose-400">(Imposter)</span>
                  )}
                </span>
                <span className="font-mono font-bold text-amber-300">
                  {state.scores[p.peerId] || 0} Pkt
                </span>
              </div>
            ))}
          </div>

          {isHost && (
            <button
              type="button"
              onClick={() => broadcastState(createRound(players, state.round + 1, state.scores))}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-500 px-5 py-2 text-xs font-semibold text-white hover:bg-indigo-400"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Nächste Runde</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

import { useCallback, useEffect, useState } from "react";
import { OctagonAlert, RotateCcw } from "lucide-react";
import { TafelRoomManager } from "../../lib/roomManager";
import { soundManager } from "../../lib/soundManager";
import { GameSession } from "../../types/games";

const CATEGORIES = ["Spiel", "Film / Serie", "Essen / Trinken", "Ausrede", "Beleidigung"] as const;
const LETTERS = "ABCDEFGHIJKLMNOPRSTUVWZ".split("");

interface SlvState {
  phase: "typing" | "countdown" | "rating";
  round: number;
  letter: string;
  stoppedBy: string | null;
  countdown: number;
  answers: Record<string, string[]>; // peerId -> 5 answers
  ratings: Record<string, number[]>; // peerId -> 5 scores (0 | 5 | 10)
  totalScores: Record<string, number>;
}

function pickLetter(): string {
  return LETTERS[Math.floor(Math.random() * LETTERS.length)];
}

function createSlvRound(
  players: GameSession["players"],
  round: number,
  prevTotals?: Record<string, number>
): SlvState {
  return {
    phase: "typing",
    round,
    letter: pickLetter(),
    stoppedBy: null,
    countdown: 10,
    answers: Object.fromEntries(players.map((p) => [p.peerId, ["", "", "", "", ""]])),
    ratings: Object.fromEntries(players.map((p) => [p.peerId, [0, 0, 0, 0, 0]])),
    totalScores: prevTotals || Object.fromEntries(players.map((p) => [p.peerId, 0])),
  };
}

interface StadtLandVollpfostenGameProps {
  manager: TafelRoomManager;
  session: GameSession;
  selfPeerId: string;
}

export function StadtLandVollpfostenGame({
  manager,
  session,
  selfPeerId,
}: StadtLandVollpfostenGameProps) {
  const isHost = session.hostPeerId === selfPeerId;
  const players = session.players;

  const [state, setState] = useState<SlvState>(() => createSlvRound(players, 1));
  const [myInputs, setMyInputs] = useState<string[]>(["", "", "", "", ""]);

  const broadcastState = useCallback(
    (next: SlvState) => {
      setState(next);
      manager.sendGamePacket({ kind: "state", gameId: "slv", state: next });
    },
    [manager]
  );

  useEffect(() => {
    if (isHost) {
      const initial = createSlvRound(players, 1);
      setMyInputs(["", "", "", "", ""]);
      broadcastState(initial);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.startedAt]);

  // Reset local inputs when a new round starts
  useEffect(() => {
    if (state.phase === "typing") {
      setMyInputs(["", "", "", "", ""]);
    }
  }, [state.round, state.phase]);

  // Push local answers to host whenever typing or when countdown hits 0
  const sendMyAnswers = useCallback(
    (vals: string[]) => {
      if (isHost) {
        setState((prev) => {
          const next = { ...prev, answers: { ...prev.answers, [selfPeerId]: vals } };
          return next;
        });
      } else {
        manager.sendGamePacket(
          {
            kind: "action",
            gameId: "slv",
            fromPeerId: selfPeerId,
            action: { type: "answers", values: vals },
          },
          session.hostPeerId
        );
      }
    },
    [isHost, manager, selfPeerId, session.hostPeerId]
  );

  // Host 10-second countdown after someone hits Stopp!
  useEffect(() => {
    if (!isHost || state.phase !== "countdown") return;
    const timer = window.setInterval(() => {
      setState((prev) => {
        if (prev.phase !== "countdown") return prev;
        if (prev.countdown <= 1) {
          soundManager.playGameEvent("goal");
          const next: SlvState = { ...prev, phase: "rating", countdown: 0 };
          manager.sendGamePacket({ kind: "state", gameId: "slv", state: next });
          return next;
        }
        soundManager.playGameEvent("tick");
        const next = { ...prev, countdown: prev.countdown - 1 };
        manager.sendGamePacket({ kind: "state", gameId: "slv", state: next });
        return next;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isHost, state.phase, manager]);

  useEffect(() => {
    return manager.onGamePacket((_from, pkt) => {
      if (pkt.kind === "state" && pkt.gameId === "slv" && !isHost) {
        setState(pkt.state as SlvState);
      } else if (pkt.kind === "action" && pkt.gameId === "slv" && isHost) {
        const act = pkt.action as { type?: string; values?: string[] };
        setState((prev) => {
          if (act.type === "answers" && Array.isArray(act.values)) {
            return {
              ...prev,
              answers: { ...prev.answers, [pkt.fromPeerId]: act.values },
            };
          }
          if (act.type === "stop" && prev.phase === "typing") {
            const stopper =
              players.find((p) => p.peerId === pkt.fromPeerId)?.displayName || "Spieler";
            const next: SlvState = {
              ...prev,
              phase: "countdown",
              stoppedBy: stopper,
              countdown: 10,
            };
            soundManager.playGameEvent("tick");
            manager.sendGamePacket({ kind: "state", gameId: "slv", state: next });
            return next;
          }
          return prev;
        });
      }
    });
  }, [manager, isHost, players]);

  const handleStop = () => {
    sendMyAnswers(myInputs);
    if (state.phase !== "typing") return;
    if (isHost) {
      const stopper = players.find((p) => p.peerId === selfPeerId)?.displayName || "Du";
      soundManager.playGameEvent("tick");
      broadcastState({
        ...state,
        phase: "countdown",
        stoppedBy: stopper,
        countdown: 10,
        answers: { ...state.answers, [selfPeerId]: myInputs },
      });
    } else {
      manager.sendGamePacket(
        { kind: "action", gameId: "slv", fromPeerId: selfPeerId, action: { type: "stop" } },
        session.hostPeerId
      );
    }
  };

  const handleRate = (peerId: string, catIdx: number, pts: 0 | 5 | 10) => {
    if (!isHost) return;
    const prevRatings = state.ratings[peerId] || [0, 0, 0, 0, 0];
    const nextPeerRatings = [...prevRatings];
    nextPeerRatings[catIdx] = pts;
    const nextRatings = { ...state.ratings, [peerId]: nextPeerRatings };
    broadcastState({ ...state, ratings: nextRatings });
  };

  const handleNextRound = () => {
    if (!isHost) return;
    const nextTotals = { ...state.totalScores };
    for (const p of players) {
      const rSum = (state.ratings[p.peerId] || []).reduce((a, b) => a + b, 0);
      nextTotals[p.peerId] = (nextTotals[p.peerId] || 0) + rSum;
    }
    setMyInputs(["", "", "", "", ""]);
    broadcastState(createSlvRound(players, state.round + 1, nextTotals));
  };

  return (
    <div className="flex flex-1 flex-col gap-4 p-4 min-h-0 overflow-y-auto">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#13161f] px-5 py-3">
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/20 border border-emerald-400/40 font-mono text-2xl font-black text-emerald-300">
            {state.letter}
          </div>
          <div>
            <div className="text-sm font-bold text-white">
              Runde {state.round} · Buchstabe „{state.letter}“
            </div>
            <div className="text-xs text-zinc-400">
              {state.phase === "typing"
                ? "Tippt so schnell wie möglich in alle 5 Kategorien!"
                : state.phase === "countdown"
                  ? `⏰ ${state.stoppedBy} hat STOPP gedrückt – noch ${state.countdown} Sekunden!`
                  : "Auswertung: Bewerte die Antworten mit 10 / 5 / 0 Punkten"}
            </div>
          </div>
        </div>

        {state.phase === "typing" && (
          <button
            type="button"
            onClick={handleStop}
            className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-500 shadow-lg"
          >
            <OctagonAlert className="h-4 w-4" />
            <span>STOPP!</span>
          </button>
        )}

        {state.phase === "rating" && isHost && (
          <button
            type="button"
            onClick={handleNextRound}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-black hover:bg-emerald-400"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Punkte gutschreiben & Nächste Runde</span>
          </button>
        )}
      </div>

      {/* Typing / Countdown Inputs */}
      {state.phase !== "rating" ? (
        <div className="mx-auto grid w-full max-w-2xl grid-cols-1 gap-3">
          {CATEGORIES.map((cat, idx) => (
            <label
              key={cat}
              className="flex flex-col sm:flex-row sm:items-center gap-2 rounded-xl border border-white/10 bg-[#13161f] px-4 py-3"
            >
              <span className="w-36 shrink-0 text-xs font-semibold text-emerald-300">{cat}</span>
              <input
                type="text"
                value={myInputs[idx]}
                onChange={(e) => {
                  const next = [...myInputs];
                  next[idx] = e.target.value;
                  setMyInputs(next);
                  sendMyAnswers(next);
                }}
                placeholder={`${cat} mit „${state.letter}“…`}
                maxLength={60}
                className="flex-1 rounded-lg border border-white/10 bg-[#0d0f14] px-3 py-2 text-sm text-white placeholder:text-zinc-600 focus:border-emerald-500 focus:outline-none"
              />
            </label>
          ))}
        </div>
      ) : (
        /* Reveal & Rating Table */
        <div className="space-y-3">
          <div className="overflow-x-auto rounded-2xl border border-white/10 bg-[#13161f]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/10 bg-[#0d0f14] text-[11px] uppercase tracking-wider text-zinc-400">
                <tr>
                  <th className="px-3 py-2.5">Spieler</th>
                  {CATEGORIES.map((c) => (
                    <th key={c} className="px-3 py-2.5">
                      {c}
                    </th>
                  ))}
                  <th className="px-3 py-2.5 text-right">Gesamt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {players.map((p) => {
                  const ans = state.answers[p.peerId] || ["", "", "", "", ""];
                  const rats = state.ratings[p.peerId] || [0, 0, 0, 0, 0];
                  const roundSum = rats.reduce((a, b) => a + b, 0);
                  return (
                    <tr key={p.peerId}>
                      <td className="px-3 py-2.5 font-semibold text-white whitespace-nowrap">
                        {p.displayName}
                      </td>
                      {CATEGORIES.map((c, idx) => (
                        <td key={c} className="px-3 py-2.5 align-top">
                          <div className="font-medium text-zinc-100">
                            {ans[idx]?.trim() || <span className="text-zinc-600">–</span>}
                          </div>
                          <div className="mt-1 flex items-center gap-1">
                            {([10, 5, 0] as const).map((pts) => (
                              <button
                                key={pts}
                                type="button"
                                disabled={!isHost}
                                onClick={() => handleRate(p.peerId, idx, pts)}
                                className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold transition-colors ${
                                  rats[idx] === pts
                                    ? pts === 10
                                      ? "bg-emerald-500 text-black"
                                      : pts === 5
                                        ? "bg-amber-400 text-black"
                                        : "bg-zinc-600 text-white"
                                    : "bg-white/[0.06] text-zinc-400 hover:bg-white/15"
                                } disabled:cursor-default`}
                              >
                                {pts}
                              </button>
                            ))}
                          </div>
                        </td>
                      ))}
                      <td className="px-3 py-2.5 text-right font-mono font-bold text-emerald-300 whitespace-nowrap">
                        {(state.totalScores[p.peerId] || 0) + roundSum}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

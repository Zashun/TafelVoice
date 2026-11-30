import { useCallback, useEffect, useState } from "react";
import { RotateCcw, Trophy } from "lucide-react";
import { TafelRoomManager } from "../../lib/roomManager";
import { soundManager } from "../../lib/soundManager";
import { GameSession } from "../../types/games";

const ROWS = 6;
const COLS = 7;

type Cell = 0 | 1 | 2;

interface Connect4State {
  board: Cell[][];
  turn: 1 | 2;
  winner: 1 | 2 | "draw" | null;
  winCells: Array<[number, number]>;
  lastMove: [number, number] | null;
}

function createEmptyBoard(): Cell[][] {
  return Array.from({ length: ROWS }, () => Array<Cell>(COLS).fill(0));
}

function createInitialState(): Connect4State {
  return {
    board: createEmptyBoard(),
    turn: 1,
    winner: null,
    winCells: [],
    lastMove: null,
  };
}

function checkWinner(board: Cell[][]): { winner: 1 | 2 | "draw" | null; winCells: Array<[number, number]> } {
  const dirs = [
    [0, 1],
    [1, 0],
    [1, 1],
    [1, -1],
  ];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const val = board[r][c];
      if (!val) continue;
      for (const [dr, dc] of dirs) {
        const cells: Array<[number, number]> = [[r, c]];
        for (let k = 1; k < 4; k++) {
          const nr = r + dr * k;
          const nc = c + dc * k;
          if (nr >= 0 && nr < ROWS && nc >= 0 && nc < COLS && board[nr][nc] === val) {
            cells.push([nr, nc]);
          } else {
            break;
          }
        }
        if (cells.length === 4) {
          return { winner: val, winCells: cells };
        }
      }
    }
  }
  const full = board[0].every((c) => c !== 0);
  return { winner: full ? "draw" : null, winCells: [] };
}

interface Connect4GameProps {
  manager: TafelRoomManager;
  session: GameSession;
  selfPeerId: string;
  onRequestRematch: () => void;
}

export function Connect4Game({
  manager,
  session,
  selfPeerId,
  onRequestRematch,
}: Connect4GameProps) {
  const isHost = session.hostPeerId === selfPeerId;
  const p1 = session.players[0];
  const p2 = session.players[1];
  const mySlot: 1 | 2 | null =
    p1?.peerId === selfPeerId ? 1 : p2?.peerId === selfPeerId ? 2 : null;

  const [state, setState] = useState<Connect4State>(createInitialState);
  const [hoverCol, setHoverCol] = useState<number | null>(null);

  useEffect(() => {
    setState(createInitialState());
  }, [session.startedAt, p1?.peerId, p2?.peerId]);

  const applyDrop = useCallback(
    (col: number, actorSlot: 1 | 2) => {
      setState((prev) => {
        if (prev.winner || prev.turn !== actorSlot) return prev;
        let targetRow = -1;
        for (let r = ROWS - 1; r >= 0; r--) {
          if (prev.board[r][col] === 0) {
            targetRow = r;
            break;
          }
        }
        if (targetRow === -1) return prev;

        const nextBoard = prev.board.map((row) => [...row]) as Cell[][];
        nextBoard[targetRow][col] = actorSlot;
        const { winner, winCells } = checkWinner(nextBoard);
        const next: Connect4State = {
          board: nextBoard,
          turn: actorSlot === 1 ? 2 : 1,
          winner,
          winCells,
          lastMove: [targetRow, col],
        };
        soundManager.playGameEvent(winner && winner !== "draw" ? "win" : "drop");
        manager.sendGamePacket({ kind: "state", gameId: "connect4", state: next });
        return next;
      });
    },
    [manager]
  );

  useEffect(() => {
    return manager.onGamePacket((_from, pkt) => {
      if (pkt.kind === "state" && pkt.gameId === "connect4" && !isHost) {
        const next = pkt.state as Connect4State;
        soundManager.playGameEvent(next.winner && next.winner !== "draw" ? "win" : "drop");
        setState(next);
      } else if (pkt.kind === "action" && pkt.gameId === "connect4" && isHost) {
        const act = pkt.action as { col?: number };
        if (typeof act.col === "number") {
          const slot = pkt.fromPeerId === p1?.peerId ? 1 : pkt.fromPeerId === p2?.peerId ? 2 : null;
          if (slot) applyDrop(act.col, slot);
        }
      }
    });
  }, [manager, isHost, p1?.peerId, p2?.peerId, applyDrop]);

  const handleColClick = (col: number) => {
    if (state.winner || !mySlot) return;
    if (state.turn !== mySlot) return;

    if (isHost) {
      applyDrop(col, mySlot);
    } else {
      manager.sendGamePacket(
        {
          kind: "action",
          gameId: "connect4",
          fromPeerId: selfPeerId,
          action: { col },
        },
        session.hostPeerId
      );
    }
  };

  const isWinCell = (r: number, c: number) =>
    state.winCells.some(([wr, wc]) => wr === r && wc === c);

  const isMyTurn = mySlot !== null && state.turn === mySlot && !state.winner;

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 p-4 min-h-0">
      {/* Turn / Winner Header */}
      <div className="flex items-center gap-4 rounded-2xl border border-white/10 bg-[#13161f] px-5 py-2.5 text-sm">
        <div
          className={`flex items-center gap-2 ${
            state.turn === 1 && !state.winner ? "text-white font-bold" : "text-zinc-400"
          }`}
        >
          <span className="h-3.5 w-3.5 rounded-full bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.8)]" />
          <span>{p1?.displayName || "Spieler 1"}</span>
        </div>
        <span className="text-xs text-zinc-500">vs</span>
        <div
          className={`flex items-center gap-2 ${
            state.turn === 2 && !state.winner ? "text-white font-bold" : "text-zinc-400"
          }`}
        >
          <span className="h-3.5 w-3.5 rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.8)]" />
          <span>{p2?.displayName || "Warte auf Gegner…"}</span>
        </div>
      </div>

      {/* 7x6 Board */}
      <div className="rounded-2xl border border-indigo-500/35 bg-[#15224a] p-3.5 shadow-2xl">
        <div className="grid grid-cols-7 gap-2">
          {Array.from({ length: ROWS }).map((_, r) =>
            Array.from({ length: COLS }).map((__, c) => {
              const cell = state.board[r][c];
              const winning = isWinCell(r, c);
              const isHoverCol = hoverCol === c && isMyTurn;
              return (
                <button
                  key={`${r}-${c}`}
                  type="button"
                  onMouseEnter={() => setHoverCol(c)}
                  onMouseLeave={() => setHoverCol(null)}
                  onClick={() => handleColClick(c)}
                  className={`flex h-11 w-11 sm:h-13 sm:w-13 items-center justify-center rounded-full border transition-all duration-150 ${
                    isHoverCol ? "bg-[#0d1633] border-indigo-400/50" : "bg-[#0a0f24] border-white/10"
                  }`}
                >
                  {cell !== 0 && (
                    <span
                      className={`h-9 w-9 sm:h-11 sm:w-11 rounded-full transition-transform duration-200 ${
                        cell === 1
                          ? "bg-gradient-to-br from-rose-400 to-rose-600 shadow-[inset_0_-3px_6px_rgba(0,0,0,0.4)]"
                          : "bg-gradient-to-br from-amber-300 to-amber-500 shadow-[inset_0_-3px_6px_rgba(0,0,0,0.4)]"
                      } ${
                        winning
                          ? "ring-3 ring-white scale-105 animate-pulse"
                          : ""
                      }`}
                    />
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Status / Rematch */}
      {state.winner ? (
        <div className="flex items-center gap-3">
          <div className="inline-flex items-center gap-2 rounded-xl border border-amber-500/35 bg-amber-500/15 px-4 py-2 text-sm font-bold text-amber-200">
            <Trophy className="h-4 w-4 text-amber-400" />
            <span>
              {state.winner === "draw"
                ? "Unentschieden!"
                : `${state.winner === 1 ? p1?.displayName : p2?.displayName} gewinnt!`}
            </span>
          </div>
          {isHost && (
            <button
              type="button"
              onClick={() => {
                onRequestRematch();
                const fresh = createInitialState();
                setState(fresh);
                manager.sendGamePacket({ kind: "state", gameId: "connect4", state: fresh });
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-500 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-400"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Rematch</span>
            </button>
          )}
        </div>
      ) : (
        <div className="text-xs text-zinc-400">
          {mySlot === null
            ? "Zuschauer-Modus"
            : isMyTurn
              ? "Du bist am Zug! Klicke auf eine Spalte."
              : `Warte auf ${state.turn === 1 ? p1?.displayName : p2?.displayName}…`}
        </div>
      )}
    </div>
  );
}

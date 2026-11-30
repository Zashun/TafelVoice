import { useCallback, useEffect, useState } from "react";
import { Check, Crosshair, RotateCcw, RotateCw, Shuffle, Trophy } from "lucide-react";
import { TafelRoomManager } from "../../lib/roomManager";
import { soundManager } from "../../lib/soundManager";
import { GameSession } from "../../types/games";

const GRID = 10;
const FLEET = [5, 4, 3, 3, 2];

// 0 = empty, 1 = ship, 2 = miss, 3 = hit
type CellVal = 0 | 1 | 2 | 3;

interface BattleshipState {
  phase: "setup" | "battle" | "finished";
  ready1: boolean;
  ready2: boolean;
  board1: CellVal[][];
  board2: CellVal[][];
  turn: 1 | 2;
  winner: 1 | 2 | null;
  lastEvent: string;
}

function emptyGrid(): CellVal[][] {
  return Array.from({ length: GRID }, () => Array<CellVal>(GRID).fill(0));
}

function canPlace(board: CellVal[][], r: number, c: number, len: number, horiz: boolean): boolean {
  for (let i = 0; i < len; i++) {
    const nr = horiz ? r : r + i;
    const nc = horiz ? c + i : c;
    if (nr < 0 || nr >= GRID || nc < 0 || nc >= GRID) return false;
    if (board[nr][nc] !== 0) return false;
  }
  return true;
}

function placeRandomFleet(): CellVal[][] {
  const b = emptyGrid();
  for (const len of FLEET) {
    let placed = false;
    for (let tries = 0; tries < 200 && !placed; tries++) {
      const horiz = Math.random() < 0.5;
      const r = Math.floor(Math.random() * GRID);
      const c = Math.floor(Math.random() * GRID);
      if (canPlace(b, r, c, len, horiz)) {
        for (let i = 0; i < len; i++) {
          b[horiz ? r : r + i][horiz ? c + i : c] = 1;
        }
        placed = true;
      }
    }
  }
  return b;
}

function hasRemainingShips(board: CellVal[][]): boolean {
  return board.some((row) => row.some((c) => c === 1));
}

function createInitialState(): BattleshipState {
  return {
    phase: "setup",
    ready1: false,
    ready2: false,
    board1: emptyGrid(),
    board2: emptyGrid(),
    turn: 1,
    winner: null,
    lastEvent: "Stellt eure Flotten auf!",
  };
}

interface BattleshipGameProps {
  manager: TafelRoomManager;
  session: GameSession;
  selfPeerId: string;
  onRequestRematch: () => void;
}

export function BattleshipGame({
  manager,
  session,
  selfPeerId,
  onRequestRematch,
}: BattleshipGameProps) {
  const isHost = session.hostPeerId === selfPeerId;
  const p1 = session.players[0];
  const p2 = session.players[1];
  const mySlot: 1 | 2 | null =
    p1?.peerId === selfPeerId ? 1 : p2?.peerId === selfPeerId ? 2 : null;

  const [state, setState] = useState<BattleshipState>(createInitialState);
  const [localBoard, setLocalBoard] = useState<CellVal[][]>(emptyGrid);
  const [shipIdx, setShipIdx] = useState(0);
  const [horizontal, setHorizontal] = useState(true);

  useEffect(() => {
    setState(createInitialState());
    setLocalBoard(emptyGrid());
    setShipIdx(0);
  }, [session.startedAt, p1?.peerId, p2?.peerId]);

  const broadcastState = useCallback(
    (next: BattleshipState) => {
      setState(next);
      manager.sendGamePacket({ kind: "state", gameId: "battleship", state: next });
    },
    [manager]
  );

  const handleActionHost = useCallback(
    (fromSlot: 1 | 2, act: { type: string; board?: CellVal[][]; r?: number; c?: number }) => {
      setState((prev) => {
        if (act.type === "ready" && act.board) {
          const next: BattleshipState = {
            ...prev,
            board1: fromSlot === 1 ? act.board : prev.board1,
            board2: fromSlot === 2 ? act.board : prev.board2,
            ready1: fromSlot === 1 ? true : prev.ready1,
            ready2: fromSlot === 2 ? true : prev.ready2,
          };
          if (next.ready1 && next.ready2) {
            next.phase = "battle";
            next.lastEvent = `Feuer frei! ${p1?.displayName || "Spieler 1"} beginnt.`;
          }
          manager.sendGamePacket({ kind: "state", gameId: "battleship", state: next });
          return next;
        }

        if (act.type === "fire" && prev.phase === "battle" && prev.turn === fromSlot) {
          const r = act.r ?? -1;
          const c = act.c ?? -1;
          if (r < 0 || r >= GRID || c < 0 || c >= GRID) return prev;
          const targetBoard = (fromSlot === 1 ? prev.board2 : prev.board1).map((row) => [...row]) as CellVal[][];
          if (targetBoard[r][c] === 2 || targetBoard[r][c] === 3) return prev;

          const isHit = targetBoard[r][c] === 1;
          targetBoard[r][c] = isHit ? 3 : 2;
          const won = isHit && !hasRemainingShips(targetBoard);

          soundManager.playGameEvent(won ? "win" : isHit ? "hit" : "miss");

          const shooterName = fromSlot === 1 ? p1?.displayName : p2?.displayName;
          const next: BattleshipState = {
            ...prev,
            board1: fromSlot === 2 ? targetBoard : prev.board1,
            board2: fromSlot === 1 ? targetBoard : prev.board2,
            turn: isHit ? fromSlot : fromSlot === 1 ? 2 : 1,
            phase: won ? "finished" : "battle",
            winner: won ? fromSlot : null,
            lastEvent: won
              ? `💥 ${shooterName} hat alle Schiffe versenkt!`
              : isHit
                ? `🔥 Treffer von ${shooterName}! Nochmal feuern!`
                : `💦 Daneben (${shooterName}).`,
          };
          manager.sendGamePacket({ kind: "state", gameId: "battleship", state: next });
          return next;
        }
        return prev;
      });
    },
    [manager, p1?.displayName, p2?.displayName]
  );

  useEffect(() => {
    return manager.onGamePacket((_from, pkt) => {
      if (pkt.kind === "state" && pkt.gameId === "battleship" && !isHost) {
        const next = pkt.state as BattleshipState;
        setState(next);
      } else if (pkt.kind === "action" && pkt.gameId === "battleship" && isHost) {
        const slot = pkt.fromPeerId === p1?.peerId ? 1 : pkt.fromPeerId === p2?.peerId ? 2 : null;
        if (slot) handleActionHost(slot, pkt.action as { type: string; board?: CellVal[][]; r?: number; c?: number });
      }
    });
  }, [manager, isHost, p1?.peerId, p2?.peerId, handleActionHost]);

  const myReady = mySlot === 1 ? state.ready1 : mySlot === 2 ? state.ready2 : true;

  const handlePlaceClick = (r: number, c: number) => {
    if (state.phase !== "setup" || myReady || shipIdx >= FLEET.length) return;
    const len = FLEET[shipIdx];
    if (!canPlace(localBoard, r, c, len, horizontal)) return;
    const next = localBoard.map((row) => [...row]) as CellVal[][];
    for (let i = 0; i < len; i++) {
      next[horizontal ? r : r + i][horizontal ? c + i : c] = 1;
    }
    setLocalBoard(next);
    setShipIdx((i) => i + 1);
    soundManager.playGameEvent("drop");
  };

  const handleRandomize = () => {
    if (myReady) return;
    setLocalBoard(placeRandomFleet());
    setShipIdx(FLEET.length);
  };

  const handleReady = () => {
    if (!mySlot || shipIdx < FLEET.length) return;
    if (isHost) {
      handleActionHost(mySlot, { type: "ready", board: localBoard });
    } else {
      manager.sendGamePacket(
        {
          kind: "action",
          gameId: "battleship",
          fromPeerId: selfPeerId,
          action: { type: "ready", board: localBoard },
        },
        session.hostPeerId
      );
    }
  };

  const handleFire = (r: number, c: number) => {
    if (!mySlot || state.phase !== "battle" || state.turn !== mySlot) return;
    if (isHost) {
      handleActionHost(mySlot, { type: "fire", r, c });
    } else {
      manager.sendGamePacket(
        {
          kind: "action",
          gameId: "battleship",
          fromPeerId: selfPeerId,
          action: { type: "fire", r, c },
        },
        session.hostPeerId
      );
    }
  };

  const ownGrid = mySlot === 1 ? (state.phase === "setup" ? localBoard : state.board1) : mySlot === 2 ? (state.phase === "setup" ? localBoard : state.board2) : state.board1;
  const enemyGrid = mySlot === 1 ? state.board2 : state.board1;

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-4 min-h-0 overflow-y-auto">
      <div className="rounded-xl border border-white/10 bg-[#13161f] px-4 py-2 text-xs font-medium text-zinc-200">
        {state.lastEvent}
      </div>

      {state.phase === "setup" && mySlot !== null ? (
        <div className="flex flex-col items-center gap-3">
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              disabled={myReady}
              onClick={() => setHorizontal((h) => !h)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-white/10 disabled:opacity-40"
            >
              <RotateCw className="h-3.5 w-3.5" />
              <span>{horizontal ? "Horizontal" : "Vertikal"}</span>
            </button>
            <button
              type="button"
              disabled={myReady}
              onClick={handleRandomize}
              className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/35 bg-indigo-500/15 px-3 py-1.5 text-xs font-medium text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-40"
            >
              <Shuffle className="h-3.5 w-3.5" />
              <span>Zufällig platzieren</span>
            </button>
            <button
              type="button"
              disabled={myReady || shipIdx < FLEET.length}
              onClick={handleReady}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-400 disabled:opacity-40"
            >
              <Check className="h-3.5 w-3.5" />
              <span>{myReady ? "Bereit! Warte auf Gegner…" : "Flotte bereit!"}</span>
            </button>
          </div>

          {shipIdx < FLEET.length && (
            <div className="text-xs text-sky-300">
              Platziere Schiff {shipIdx + 1}/{FLEET.length} (Länge: {FLEET[shipIdx]} Felder)
            </div>
          )}

          <div className="grid grid-cols-10 gap-1 rounded-xl border border-sky-500/30 bg-[#0b1526] p-2">
            {ownGrid.map((row, r) =>
              row.map((val, c) => (
                <button
                  key={`${r}-${c}`}
                  type="button"
                  onClick={() => handlePlaceClick(r, c)}
                  className={`h-7 w-7 sm:h-8 sm:w-8 rounded border transition-colors ${
                    val === 1
                      ? "border-sky-300/60 bg-sky-500/70"
                      : "border-white/10 bg-[#0f1d36] hover:bg-sky-500/25"
                  }`}
                />
              ))
            )}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-start justify-center gap-6">
          {/* Left Board: Own Fleet (or Player 1 for spectators) */}
          <div className="space-y-1.5">
            <div className="text-center text-xs font-semibold text-sky-300">
              {mySlot ? "Deine Flotte" : p1?.displayName || "Spieler 1"}
            </div>
            <div className="grid grid-cols-10 gap-1 rounded-xl border border-white/10 bg-[#0b1526] p-2">
              {ownGrid.map((row, r) =>
                row.map((val, c) => (
                  <div
                    key={`own-${r}-${c}`}
                    className={`flex h-6 w-6 sm:h-7 sm:w-7 items-center justify-center rounded border text-[10px] ${
                      val === 3
                        ? "border-rose-400 bg-rose-600/80 text-white"
                        : val === 2
                          ? "border-white/10 bg-zinc-700/60 text-zinc-400"
                          : val === 1
                            ? "border-sky-300/60 bg-sky-500/70"
                            : "border-white/10 bg-[#0f1d36]"
                    }`}
                  >
                    {val === 3 ? "💥" : val === 2 ? "•" : ""}
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Right Board: Enemy Radar */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-center gap-1.5 text-xs font-semibold text-rose-300">
              <Crosshair className="h-3.5 w-3.5" />
              <span>{mySlot ? "Gegner-Radar" : p2?.displayName || "Spieler 2"}</span>
            </div>
            <div className="grid grid-cols-10 gap-1 rounded-xl border border-rose-500/30 bg-[#0b1526] p-2">
              {enemyGrid.map((row, r) =>
                row.map((val, c) => {
                  const showShip = state.phase === "finished" || mySlot === null;
                  const canShoot =
                    mySlot !== null &&
                    state.phase === "battle" &&
                    state.turn === mySlot &&
                    val !== 2 &&
                    val !== 3;
                  return (
                    <button
                      key={`en-${r}-${c}`}
                      type="button"
                      disabled={!canShoot}
                      onClick={() => handleFire(r, c)}
                      className={`flex h-6 w-6 sm:h-7 sm:w-7 items-center justify-center rounded border text-[10px] transition-colors ${
                        val === 3
                          ? "border-rose-400 bg-rose-600/85 text-white"
                          : val === 2
                            ? "border-white/10 bg-zinc-700/60 text-zinc-400"
                            : val === 1 && showShip
                              ? "border-amber-400/60 bg-amber-500/50"
                              : canShoot
                                ? "border-white/10 bg-[#0f1d36] hover:border-rose-400 hover:bg-rose-500/25 cursor-crosshair"
                                : "border-white/10 bg-[#0f1d36]"
                      }`}
                    >
                      {val === 3 ? "💥" : val === 2 ? "•" : ""}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {state.winner && (
        <div className="flex items-center gap-3 pt-1">
          <span className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500/20 px-4 py-2 text-sm font-bold text-amber-200">
            <Trophy className="h-4 w-4 text-amber-400" />
            {state.winner === 1 ? p1?.displayName : p2?.displayName} gewinnt!
          </span>
          {isHost && (
            <button
              type="button"
              onClick={() => {
                onRequestRematch();
                const fresh = createInitialState();
                setLocalBoard(emptyGrid());
                setShipIdx(0);
                broadcastState(fresh);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-500 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-400"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Rematch</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

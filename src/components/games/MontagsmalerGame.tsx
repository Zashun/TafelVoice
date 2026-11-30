import { useCallback, useEffect, useRef, useState } from "react";
import { Eraser, RotateCcw, Send, Trash2, Trophy } from "lucide-react";
import { TafelRoomManager } from "../../lib/roomManager";
import { soundManager } from "../../lib/soundManager";
import { DrawStroke, GameSession } from "../../types/games";

const WORDS = [
  "Minecraft", "Pikachu", "Lichtschwert", "Döner", "Lagerfeuer", "Controller",
  "Drache", "Zauberstab", "Raumschiff", "Pizza", "Kaffeemaschine", "Kopfhörer",
  "Schatztruhe", "Zombie", "Vampir", "Taverne", "Ritter", "Bogen",
  "Schildkröte", "Kaktus", "Regenbogen", "Vulkan", "U-Boot", "Rakete",
  "Skateboard", "Gitarre", "Mikrofon", "Webcam", "Tastatur", "Mauspad",
  "Schneemann", "Weihnachtsbaum", "Geist", "Kürbis", "Piratenschiff", "Insel",
  "Krone", "Diamant", "Trank", "Axt", "Fackel", "Kompass",
  "Fernseher", "Hamburger", "Pommes", "Eiscreme", "Kuchen", "Bierkrug",
  "Katze", "Dackel", "Pinguin", "Eule", "Hai", "Dinosaurier",
  "Hubschrauber", "Bagger", "Leuchtturm", "Windmühle", "Brücke", "Zelt",
  "Super Mario", "Creeper", "Endboss", "Heiltrank", "Lootbox", "Headshot",
];

const PALETTE = [
  "#ffffff", "#111827", "#ef4444", "#f97316",
  "#facc15", "#22c55e", "#06b6d4", "#6366f1", "#ec4899",
];

interface GuessEntry {
  id: string;
  senderName: string;
  text: string;
  correct: boolean;
}

interface MontagsmalerState {
  phase: "lobby" | "choosing" | "drawing" | "round-end" | "finished";
  totalRounds: number;
  round: number;
  turnIdx: number;
  drawerPeerId: string;
  wordOptions: string[];
  secretWord: string;
  timeLeft: number;
  guessedPeerIds: string[];
  scores: Record<string, number>;
  guesses: GuessEntry[];
}

function pick3Words(): string[] {
  const shuffled = [...WORDS].sort(() => Math.random() - 0.5);
  return shuffled.slice(0, 3);
}

interface MontagsmalerGameProps {
  manager: TafelRoomManager;
  session: GameSession;
  selfPeerId: string;
}

export function MontagsmalerGame({ manager, session, selfPeerId }: MontagsmalerGameProps) {
  const isHost = session.hostPeerId === selfPeerId;
  const players = session.players;

  const [state, setState] = useState<MontagsmalerState>(() => ({
    phase: "lobby",
    totalRounds: 3,
    round: 1,
    turnIdx: 0,
    drawerPeerId: players[0]?.peerId || selfPeerId,
    wordOptions: [],
    secretWord: "",
    timeLeft: 60,
    guessedPeerIds: [],
    scores: Object.fromEntries(players.map((p) => [p.peerId, 0])),
    guesses: [],
  }));

  const [color, setColor] = useState("#ffffff");
  const [brushSize, setBrushSize] = useState(5);
  const [isEraser, setIsEraser] = useState(false);
  const [guessDraft, setGuessDraft] = useState("");

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);

  const isDrawer = state.drawerPeerId === selfPeerId;
  const hasGuessed = state.guessedPeerIds.includes(selfPeerId);

  const drawStrokeOnCanvas = useCallback((s: DrawStroke) => {
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    ctx.strokeStyle = s.color;
    ctx.lineWidth = s.size;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(s.x0, s.y0);
    ctx.lineTo(s.x1, s.y1);
    ctx.stroke();
  }, []);

  const clearCanvasLocal = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    ctx.fillStyle = "#0b0f1a";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }, []);

  useEffect(() => {
    clearCanvasLocal();
  }, [clearCanvasLocal, state.round, state.turnIdx, state.phase === "choosing"]);

  const broadcastState = useCallback(
    (next: MontagsmalerState) => {
      setState(next);
      manager.sendGamePacket({ kind: "state", gameId: "montagsmaler", state: next });
    },
    [manager]
  );

  const advanceTurnHost = useCallback(
    (cur: MontagsmalerState) => {
      let nextTurn = cur.turnIdx + 1;
      let nextRound = cur.round;
      if (nextTurn >= players.length) {
        nextTurn = 0;
        nextRound += 1;
      }
      if (nextRound > cur.totalRounds) {
        soundManager.playGameEvent("win");
        broadcastState({ ...cur, phase: "finished", timeLeft: 0 });
        return;
      }
      const nextDrawer = players[nextTurn]?.peerId || players[0]?.peerId || selfPeerId;
      clearCanvasLocal();
      manager.sendGamePacket({ kind: "draw-clear" });
      broadcastState({
        ...cur,
        phase: "choosing",
        round: nextRound,
        turnIdx: nextTurn,
        drawerPeerId: nextDrawer,
        wordOptions: pick3Words(),
        secretWord: "",
        timeLeft: 60,
        guessedPeerIds: [],
        guesses: [],
      });
    },
    [players, selfPeerId, broadcastState, clearCanvasLocal, manager]
  );

  // Host timer tick
  useEffect(() => {
    if (!isHost || state.phase !== "drawing") return;
    const timer = window.setInterval(() => {
      setState((prev) => {
        if (prev.phase !== "drawing") return prev;
        if (prev.timeLeft <= 1) {
          const next: MontagsmalerState = { ...prev, phase: "round-end", timeLeft: 0 };
          manager.sendGamePacket({ kind: "state", gameId: "montagsmaler", state: next });
          window.setTimeout(() => advanceTurnHost(next), 3200);
          return next;
        }
        const next = { ...prev, timeLeft: prev.timeLeft - 1 };
        if (next.timeLeft <= 5) soundManager.playGameEvent("tick");
        manager.sendGamePacket({ kind: "state", gameId: "montagsmaler", state: next });
        return next;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isHost, state.phase, manager, advanceTurnHost]);

  // Listen for P2P packets
  useEffect(() => {
    return manager.onGamePacket((_from, pkt) => {
      if (pkt.kind === "draw-stroke") {
        drawStrokeOnCanvas(pkt.stroke);
      } else if (pkt.kind === "draw-clear") {
        clearCanvasLocal();
      } else if (pkt.kind === "state" && pkt.gameId === "montagsmaler" && !isHost) {
        setState(pkt.state as MontagsmalerState);
      } else if (pkt.kind === "action" && pkt.gameId === "montagsmaler" && isHost) {
        const act = pkt.action as { type: string; word?: string; text?: string };
        setState((prev) => {
          if (act.type === "pick-word" && prev.phase === "choosing" && pkt.fromPeerId === prev.drawerPeerId && act.word) {
            const next: MontagsmalerState = {
              ...prev,
              phase: "drawing",
              secretWord: act.word,
              timeLeft: 60,
            };
            manager.sendGamePacket({ kind: "state", gameId: "montagsmaler", state: next });
            return next;
          }
          if (act.type === "guess" && prev.phase === "drawing" && act.text) {
            if (pkt.fromPeerId === prev.drawerPeerId || prev.guessedPeerIds.includes(pkt.fromPeerId)) {
              return prev;
            }
            const sender = players.find((p) => p.peerId === pkt.fromPeerId)?.displayName || "Spieler";
            const cleanGuess = act.text.trim().toLowerCase();
            const cleanSecret = prev.secretWord.trim().toLowerCase();
            const isCorrect = cleanGuess === cleanSecret;

            const nextScores = { ...prev.scores };
            let nextGuessed = prev.guessedPeerIds;
            if (isCorrect) {
              const pts = Math.max(30, 40 + Math.round(prev.timeLeft));
              nextScores[pkt.fromPeerId] = (nextScores[pkt.fromPeerId] || 0) + pts;
              nextScores[prev.drawerPeerId] = (nextScores[prev.drawerPeerId] || 0) + 25;
              nextGuessed = [...prev.guessedPeerIds, pkt.fromPeerId];
              soundManager.playGameEvent("correct");
            }

            const entry: GuessEntry = {
              id: `${Date.now()}-${Math.random()}`,
              senderName: sender,
              text: isCorrect ? `hat das Wort erraten! 🎉` : act.text.trim(),
              correct: isCorrect,
            };

            const nonDrawers = Math.max(1, players.length - 1);
            const allGuessed = nextGuessed.length >= nonDrawers;
            const next: MontagsmalerState = {
              ...prev,
              scores: nextScores,
              guessedPeerIds: nextGuessed,
              guesses: [...prev.guesses.slice(-25), entry],
              phase: allGuessed ? "round-end" : "drawing",
            };
            manager.sendGamePacket({ kind: "state", gameId: "montagsmaler", state: next });
            if (allGuessed) {
              window.setTimeout(() => advanceTurnHost(next), 3000);
            }
            return next;
          }
          return prev;
        });
      }
    });
  }, [manager, isHost, players, drawStrokeOnCanvas, clearCanvasLocal, advanceTurnHost]);

  const handleStartGame = () => {
    if (!isHost) return;
    clearCanvasLocal();
    manager.sendGamePacket({ kind: "draw-clear" });
    broadcastState({
      phase: "choosing",
      totalRounds: state.totalRounds,
      round: 1,
      turnIdx: 0,
      drawerPeerId: players[0]?.peerId || selfPeerId,
      wordOptions: pick3Words(),
      secretWord: "",
      timeLeft: 60,
      guessedPeerIds: [],
      scores: Object.fromEntries(players.map((p) => [p.peerId, 0])),
      guesses: [],
    });
  };

  const handlePickWord = (word: string) => {
    if (isHost) {
      broadcastState({ ...state, phase: "drawing", secretWord: word, timeLeft: 60 });
    } else {
      manager.sendGamePacket(
        { kind: "action", gameId: "montagsmaler", fromPeerId: selfPeerId, action: { type: "pick-word", word } },
        session.hostPeerId
      );
    }
  };

  const handleGuessSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = guessDraft.trim();
    if (!text || isDrawer || hasGuessed || state.phase !== "drawing") return;
    setGuessDraft("");
    if (isHost) {
      // Trigger host logic directly via synthetic local handling
      const sender = players.find((p) => p.peerId === selfPeerId)?.displayName || "Du";
      const isCorrect = text.toLowerCase() === state.secretWord.trim().toLowerCase();
      const nextScores = { ...state.scores };
      let nextGuessed = state.guessedPeerIds;
      if (isCorrect) {
        const pts = Math.max(30, 40 + Math.round(state.timeLeft));
        nextScores[selfPeerId] = (nextScores[selfPeerId] || 0) + pts;
        nextScores[state.drawerPeerId] = (nextScores[state.drawerPeerId] || 0) + 25;
        nextGuessed = [...state.guessedPeerIds, selfPeerId];
        soundManager.playGameEvent("correct");
      }
      const entry: GuessEntry = {
        id: `${Date.now()}-${Math.random()}`,
        senderName: sender,
        text: isCorrect ? "hat das Wort erraten! 🎉" : text,
        correct: isCorrect,
      };
      const allGuessed = nextGuessed.length >= Math.max(1, players.length - 1);
      const next: MontagsmalerState = {
        ...state,
        scores: nextScores,
        guessedPeerIds: nextGuessed,
        guesses: [...state.guesses.slice(-25), entry],
        phase: allGuessed ? "round-end" : "drawing",
      };
      broadcastState(next);
      if (allGuessed) window.setTimeout(() => advanceTurnHost(next), 3000);
    } else {
      manager.sendGamePacket(
        { kind: "action", gameId: "montagsmaler", fromPeerId: selfPeerId, action: { type: "guess", text } },
        session.hostPeerId
      );
    }
  };

  const getCanvasPt = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawer || state.phase !== "drawing") return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    lastPtRef.current = getCanvasPt(e);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || !isDrawer || state.phase !== "drawing" || !lastPtRef.current) return;
    const pt = getCanvasPt(e);
    const stroke: DrawStroke = {
      x0: lastPtRef.current.x,
      y0: lastPtRef.current.y,
      x1: pt.x,
      y1: pt.y,
      color: isEraser ? "#0b0f1a" : color,
      size: isEraser ? 22 : brushSize,
    };
    lastPtRef.current = pt;
    drawStrokeOnCanvas(stroke);
    manager.sendGamePacket({ kind: "draw-stroke", stroke });
  };

  const handlePointerUp = () => {
    drawingRef.current = false;
    lastPtRef.current = null;
  };

  const drawerName =
    players.find((p) => p.peerId === state.drawerPeerId)?.displayName || "Zeichner";
  const maskedWord = state.secretWord.replace(/[^\s]/g, "_ ");

  const sortedBoard = [...players].sort(
    (a, b) => (state.scores[b.peerId] || 0) - (state.scores[a.peerId] || 0)
  );

  if (state.phase === "lobby") {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6">
        <div className="text-4xl">🎨</div>
        <h3 className="text-lg font-bold text-white">Montagsmaler</h3>
        <p className="text-xs text-zinc-400">
          {players.length} Spieler im Call bereit · 60 Sek. pro Zug
        </p>
        {isHost ? (
          <div className="flex flex-col items-center gap-3">
            <div className="flex items-center gap-2 text-xs text-zinc-300">
              <span>Runden:</span>
              {[2, 3, 4, 5].map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setState((s) => ({ ...s, totalRounds: r }))}
                  className={`rounded-lg px-3 py-1 font-mono font-bold ${
                    state.totalRounds === r
                      ? "bg-amber-500 text-black"
                      : "bg-white/10 text-zinc-300 hover:bg-white/15"
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={handleStartGame}
              className="rounded-xl bg-amber-500 px-6 py-2.5 text-sm font-bold text-black hover:bg-amber-400"
            >
              Spiel starten
            </button>
          </div>
        ) : (
          <div className="text-xs text-zinc-400">Warte auf den Host zum Starten…</div>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col lg:flex-row gap-3 p-3 min-h-0 overflow-hidden">
      {/* Left: Canvas + Word Bar */}
      <div className="flex flex-1 flex-col gap-2 min-w-0 min-h-0">
        <div className="flex items-center justify-between rounded-xl border border-white/10 bg-[#13161f] px-4 py-2 text-xs">
          <span className="text-zinc-300">
            Runde <strong>{state.round}/{state.totalRounds}</strong> · Zeichner:{" "}
            <strong className="text-amber-300">{drawerName}</strong>
          </span>
          <span className="font-mono text-sm font-bold tracking-widest text-white">
            {state.phase === "round-end" || isDrawer ? state.secretWord : maskedWord}
          </span>
          <span
            className={`font-mono font-bold ${
              state.timeLeft <= 10 ? "text-rose-400" : "text-emerald-300"
            }`}
          >
            {state.timeLeft}s
          </span>
        </div>

        <div className="relative flex-1 min-h-[260px] overflow-hidden rounded-2xl border border-white/10 bg-[#0b0f1a]">
          <canvas
            ref={canvasRef}
            width={800}
            height={480}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className={`h-full w-full touch-none ${
              isDrawer && state.phase === "drawing" ? "cursor-crosshair" : "cursor-default"
            }`}
          />

          {state.phase === "choosing" && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/75 backdrop-blur-xs p-4">
              {isDrawer ? (
                <>
                  <div className="text-sm font-bold text-white">Wähle ein Wort zum Zeichnen:</div>
                  <div className="flex flex-wrap justify-center gap-2">
                    {state.wordOptions.map((w) => (
                      <button
                        key={w}
                        type="button"
                        onClick={() => handlePickWord(w)}
                        className="rounded-xl border border-amber-400/50 bg-amber-500/20 px-4 py-2.5 text-sm font-bold text-amber-200 hover:bg-amber-500 hover:text-black transition-colors"
                      >
                        {w}
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <div className="text-sm text-zinc-300">
                  <strong>{drawerName}</strong> wählt gerade ein Wort…
                </div>
              )}
            </div>
          )}

          {state.phase === "round-end" && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/70 backdrop-blur-xs">
              <div className="text-xs uppercase tracking-wider text-zinc-400">Gesuchtes Wort</div>
              <div className="text-2xl font-black text-amber-300">{state.secretWord}</div>
            </div>
          )}

          {state.phase === "finished" && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/80 backdrop-blur-xs p-4">
              <Trophy className="h-10 w-10 text-amber-400" />
              <div className="text-lg font-bold text-white">
                {sortedBoard[0]?.displayName} gewinnt!
              </div>
              {isHost && (
                <button
                  type="button"
                  onClick={handleStartGame}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-black hover:bg-amber-400"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Neue Runde</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Drawing Toolbar (for drawer) */}
        {isDrawer && state.phase === "drawing" && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#13161f] px-3 py-2">
            <div className="flex items-center gap-1.5">
              {PALETTE.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => {
                    setColor(hex);
                    setIsEraser(false);
                  }}
                  className={`h-6 w-6 rounded-full border ${
                    !isEraser && color === hex ? "ring-2 ring-white scale-110" : "border-white/20"
                  }`}
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>
            <div className="flex items-center gap-1.5">
              {[3, 6, 12].map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => {
                    setBrushSize(sz);
                    setIsEraser(false);
                  }}
                  className={`rounded-lg px-2 py-1 text-[11px] font-mono ${
                    !isEraser && brushSize === sz ? "bg-indigo-500 text-white" : "bg-white/10 text-zinc-300"
                  }`}
                >
                  {sz === 3 ? "S" : sz === 6 ? "M" : "L"}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setIsEraser((v) => !v)}
                title="Radiergummi"
                className={`rounded-lg p-1.5 ${
                  isEraser ? "bg-indigo-500 text-white" : "bg-white/10 text-zinc-300"
                }`}
              >
                <Eraser className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  clearCanvasLocal();
                  manager.sendGamePacket({ kind: "draw-clear" });
                }}
                title="Alles löschen"
                className="rounded-lg bg-rose-500/20 p-1.5 text-rose-300 hover:bg-rose-500/35"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Right: Scores + Live Guess Box */}
      <div className="flex w-full lg:w-64 shrink-0 flex-col gap-2 min-h-0">
        <div className="rounded-xl border border-white/10 bg-[#13161f] p-2.5 space-y-1">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            Punkte
          </div>
          {sortedBoard.map((p) => (
            <div key={p.peerId} className="flex items-center justify-between text-xs">
              <span className="truncate text-zinc-200">{p.displayName}</span>
              <span className="font-mono font-bold text-amber-300">
                {state.scores[p.peerId] || 0}
              </span>
            </div>
          ))}
        </div>

        <div className="flex flex-1 flex-col rounded-xl border border-white/10 bg-[#13161f] min-h-[160px] overflow-hidden">
          <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5 text-xs">
            {state.guesses.map((g) => (
              <div
                key={g.id}
                className={g.correct ? "font-semibold text-emerald-300" : "text-zinc-300"}
              >
                <span className="font-semibold text-white">{g.senderName}: </span>
                <span>{g.text}</span>
              </div>
            ))}
          </div>
          <form onSubmit={handleGuessSubmit} className="border-t border-white/10 p-2">
            <div className="flex items-center gap-1.5 rounded-lg bg-[#0d0f14] px-2.5 py-1.5">
              <input
                type="text"
                disabled={isDrawer || hasGuessed || state.phase !== "drawing"}
                value={guessDraft}
                onChange={(e) => setGuessDraft(e.target.value)}
                placeholder={
                  isDrawer
                    ? "Du zeichnest…"
                    : hasGuessed
                      ? "Erraten! ✓"
                      : "Wort raten…"
                }
                className="flex-1 min-w-0 bg-transparent text-xs text-white placeholder:text-zinc-500 focus:outline-none disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={!guessDraft.trim() || isDrawer || hasGuessed}
                className="rounded bg-indigo-500 p-1 text-white disabled:opacity-40"
              >
                <Send className="h-3 w-3" />
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

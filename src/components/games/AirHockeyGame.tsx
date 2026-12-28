import { useEffect, useRef, useState } from "react";
import { RotateCcw, Trophy } from "lucide-react";
import { TafelRoomManager } from "../../lib/roomManager";
import { soundManager } from "../../lib/soundManager";
import { GameSession } from "../../types/games";

const W = 560;
const H = 880;
const PADDLE_R = 28;
const PUCK_R = 15;
const GOAL_HALF = 92;
const WIN_SCORE = 7;

interface AirHockeyState {
  puckX: number;
  puckY: number;
  puckVx: number;
  puckVy: number;
  p1X: number;
  p1Y: number;
  p2X: number;
  p2Y: number;
  score1: number;
  score2: number;
  winner: 1 | 2 | null;
}

function createInitialState(): AirHockeyState {
  return {
    puckX: W / 2,
    puckY: H / 2,
    puckVx: 0,
    puckVy: 0,
    p1X: W / 2,
    p1Y: H - 105,
    p2X: W / 2,
    p2Y: 105,
    score1: 0,
    score2: 0,
    winner: null,
  };
}

interface AirHockeyGameProps {
  manager: TafelRoomManager;
  session: GameSession;
  selfPeerId: string;
  onRequestRematch: () => void;
}

export function AirHockeyGame({
  manager,
  session,
  selfPeerId,
  onRequestRematch,
}: AirHockeyGameProps) {
  const isHost = session.hostPeerId === selfPeerId;
  const p1 = session.players[0];
  const p2 = session.players[1];
  const role: 1 | 2 | "spectator" =
    p1?.peerId === selfPeerId ? 1 : p2?.peerId === selfPeerId ? 2 : "spectator";

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<AirHockeyState>(createInitialState());
  const prevP1Ref = useRef({ x: W / 2, y: H - 105 });
  const prevP2Ref = useRef({ x: W / 2, y: 105 });
  const targetP1Ref = useRef({ x: W / 2, y: H - 105 });
  const targetP2Ref = useRef({ x: W / 2, y: 105 });
  const lastNetSendRef = useRef(0);

  const [hud, setHud] = useState({ score1: 0, score2: 0, winner: null as 1 | 2 | null });

  // Reset on new session players
  useEffect(() => {
    const fresh = createInitialState();
    stateRef.current = fresh;
    prevP1Ref.current = { x: W / 2, y: H - 105 };
    prevP2Ref.current = { x: W / 2, y: 105 };
    targetP1Ref.current = { x: W / 2, y: H - 105 };
    targetP2Ref.current = { x: W / 2, y: 105 };
    setHud({ score1: 0, score2: 0, winner: null });
  }, [session.startedAt, p1?.peerId, p2?.peerId]);

  // Listen to P2P packets
  useEffect(() => {
    return manager.onGamePacket((_from, pkt) => {
      if (pkt.kind === "state" && pkt.gameId === "air-hockey" && !isHost) {
        const next = pkt.state as AirHockeyState;
        const prev = stateRef.current;
        if (next.score1 !== prev.score1 || next.score2 !== prev.score2) {
          soundManager.playGameEvent(next.winner ? "win" : "goal");
        }
        stateRef.current = next;
        setHud({ score1: next.score1, score2: next.score2, winner: next.winner });
      } else if (pkt.kind === "action" && pkt.gameId === "air-hockey" && isHost) {
        const act = pkt.action as { type?: string; x?: number; y?: number };
        if (act.type === "paddle" && typeof act.x === "number" && typeof act.y === "number") {
          targetP2Ref.current = {
            x: Math.max(PADDLE_R + 8, Math.min(W - PADDLE_R - 8, act.x)),
            y: Math.max(PADDLE_R + 8, Math.min(H / 2 - PADDLE_R - 4, act.y)),
          };
        }
      }
    });
  }, [manager, isHost]);

  // 60 FPS Simulation (Host) & Render loop (All)
  useEffect(() => {
    let rafId = 0;

    const collidePaddle = (
      s: AirHockeyState,
      px: number,
      py: number,
      pvx: number,
      pvy: number
    ) => {
      const dx = s.puckX - px;
      const dy = s.puckY - py;
      const dist = Math.hypot(dx, dy);
      const minDist = PADDLE_R + PUCK_R;
      if (dist < minDist && dist > 0.001) {
        const nx = dx / dist;
        const ny = dy / dist;
        // Separate overlap
        s.puckX = px + nx * (minDist + 1);
        s.puckY = py + ny * (minDist + 1);

        const relVx = s.puckVx - pvx;
        const relVy = s.puckVy - pvy;
        const sepVel = relVx * nx + relVy * ny;
        if (sepVel < 0) {
          const impulse = -1.85 * sepVel;
          s.puckVx += impulse * nx + pvx * 0.45;
          s.puckVy += impulse * ny + pvy * 0.45;
        } else {
          s.puckVx += nx * 5 + pvx * 0.6;
          s.puckVy += ny * 5 + pvy * 0.6;
        }

        // Speed cap
        const spd = Math.hypot(s.puckVx, s.puckVy);
        if (spd > 18) {
          s.puckVx = (s.puckVx / spd) * 18;
          s.puckVy = (s.puckVy / spd) * 18;
        }
        soundManager.playGameEvent("bounce");
      }
    };

    const step = (ts: number) => {
      const s = stateRef.current;

      if (isHost && !s.winner) {
        // Smoothly move paddles toward targets & compute paddle velocity
        const nextP1X = s.p1X + (targetP1Ref.current.x - s.p1X) * 0.55;
        const nextP1Y = s.p1Y + (targetP1Ref.current.y - s.p1Y) * 0.55;
        const p1Vx = nextP1X - prevP1Ref.current.x;
        const p1Vy = nextP1Y - prevP1Ref.current.y;
        prevP1Ref.current = { x: nextP1X, y: nextP1Y };
        s.p1X = nextP1X;
        s.p1Y = nextP1Y;

        // If playing solo test (no p2), gently move AI paddle on top half
        if (!p2) {
          targetP2Ref.current = {
            x: Math.max(PADDLE_R + 12, Math.min(W - PADDLE_R - 12, s.puckX)),
            y:
              s.puckY < H / 2 - 10
                ? Math.max(PADDLE_R + 16, Math.min(H / 2 - PADDLE_R - 8, s.puckY - 12))
                : 105,
          };
        }

        const nextP2X = s.p2X + (targetP2Ref.current.x - s.p2X) * 0.55;
        const nextP2Y = s.p2Y + (targetP2Ref.current.y - s.p2Y) * 0.55;
        const p2Vx = nextP2X - prevP2Ref.current.x;
        const p2Vy = nextP2Y - prevP2Ref.current.y;
        prevP2Ref.current = { x: nextP2X, y: nextP2Y };
        s.p2X = nextP2X;
        s.p2Y = nextP2Y;

        // Puck movement + friction
        s.puckX += s.puckVx;
        s.puckY += s.puckVy;
        s.puckVx *= 0.992;
        s.puckVy *= 0.992;

        // Left / right wall bounce
        if (s.puckX - PUCK_R < 6) {
          s.puckX = 6 + PUCK_R;
          s.puckVx = Math.abs(s.puckVx) * 0.95;
          soundManager.playGameEvent("bounce");
        } else if (s.puckX + PUCK_R > W - 6) {
          s.puckX = W - 6 - PUCK_R;
          s.puckVx = -Math.abs(s.puckVx) * 0.95;
          soundManager.playGameEvent("bounce");
        }

        const inGoalX = s.puckX > W / 2 - GOAL_HALF && s.puckX < W / 2 + GOAL_HALF;

        // Top / bottom walls & goals (Top = P2 goal, Bottom = P1 goal)
        if (s.puckY - PUCK_R < 6) {
          if (inGoalX) {
            s.score1 += 1;
            s.puckX = W / 2;
            s.puckY = H / 2 - 75;
            s.puckVx = 0;
            s.puckVy = 0;
            if (s.score1 >= WIN_SCORE) s.winner = 1;
            soundManager.playGameEvent(s.winner ? "win" : "goal");
            setHud({ score1: s.score1, score2: s.score2, winner: s.winner });
          } else {
            s.puckY = 6 + PUCK_R;
            s.puckVy = Math.abs(s.puckVy) * 0.95;
            soundManager.playGameEvent("bounce");
          }
        } else if (s.puckY + PUCK_R > H - 6) {
          if (inGoalX) {
            s.score2 += 1;
            s.puckX = W / 2;
            s.puckY = H / 2 + 75;
            s.puckVx = 0;
            s.puckVy = 0;
            if (s.score2 >= WIN_SCORE) s.winner = 2;
            soundManager.playGameEvent(s.winner ? "win" : "goal");
            setHud({ score1: s.score1, score2: s.score2, winner: s.winner });
          } else {
            s.puckY = H - 6 - PUCK_R;
            s.puckVy = -Math.abs(s.puckVy) * 0.95;
            soundManager.playGameEvent("bounce");
          }
        }

        collidePaddle(s, s.p1X, s.p1Y, p1Vx, p1Vy);
        collidePaddle(s, s.p2X, s.p2Y, p2Vx, p2Vy);

        // Broadcast at ~30 Hz
        if (ts - lastNetSendRef.current >= 32) {
          lastNetSendRef.current = ts;
          manager.sendGamePacket({ kind: "state", gameId: "air-hockey", state: { ...s } });
        }
      }

      // Draw Portrait Neon Rink (rotate 180° for Player 2 so both players play from the bottom!)
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d");
      if (ctx) {
        ctx.save();
        if (role === 2) {
          ctx.translate(W, H);
          ctx.rotate(Math.PI);
        }

        ctx.fillStyle = "#070b14";
        ctx.fillRect(0, 0, W, H);

        // Rink border
        ctx.strokeStyle = "rgba(34, 211, 238, 0.45)";
        ctx.lineWidth = 4;
        ctx.strokeRect(4, 4, W - 8, H - 8);

        // Horizontal center line & center circle
        ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(6, H / 2);
        ctx.lineTo(W - 6, H / 2);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(W / 2, H / 2, 68, 0, Math.PI * 2);
        ctx.stroke();

        // Goal creases (top & bottom semicircles)
        ctx.strokeStyle = "rgba(236, 72, 153, 0.25)";
        ctx.beginPath();
        ctx.arc(W / 2, 4, GOAL_HALF, 0, Math.PI);
        ctx.stroke();

        ctx.strokeStyle = "rgba(6, 182, 212, 0.25)";
        ctx.beginPath();
        ctx.arc(W / 2, H - 4, GOAL_HALF, Math.PI, Math.PI * 2);
        ctx.stroke();

        // Goal zones (Top = P2 Pink, Bottom = P1 Cyan)
        ctx.strokeStyle = "#ec4899";
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.moveTo(W / 2 - GOAL_HALF, 4);
        ctx.lineTo(W / 2 + GOAL_HALF, 4);
        ctx.stroke();

        ctx.strokeStyle = "#06b6d4";
        ctx.beginPath();
        ctx.moveTo(W / 2 - GOAL_HALF, H - 4);
        ctx.lineTo(W / 2 + GOAL_HALF, H - 4);
        ctx.stroke();

        // Paddle 1 (Cyan, Bottom)
        ctx.save();
        ctx.shadowColor = "#06b6d4";
        ctx.shadowBlur = 18;
        ctx.fillStyle = "#0891b2";
        ctx.beginPath();
        ctx.arc(s.p1X, s.p1Y, PADDLE_R, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#67e8f9";
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.restore();

        // Paddle 2 (Magenta, Top)
        ctx.save();
        ctx.shadowColor = "#ec4899";
        ctx.shadowBlur = 18;
        ctx.fillStyle = "#be185d";
        ctx.beginPath();
        ctx.arc(s.p2X, s.p2Y, PADDLE_R, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#f9a8d4";
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.restore();

        // Puck (Amber/White glow)
        ctx.save();
        ctx.shadowColor = "#fbbf24";
        ctx.shadowBlur = 16;
        ctx.fillStyle = "#fef3c7";
        ctx.beginPath();
        ctx.arc(s.puckX, s.puckY, PUCK_R, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#f59e0b";
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.restore();

        ctx.restore();
      }

      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [isHost, manager, p2, role]);

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (role === "spectator") return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * W;
    const y = ((e.clientY - rect.top) / rect.height) * H;

    if (role === 1) {
      targetP1Ref.current = {
        x: Math.max(PADDLE_R + 8, Math.min(W - PADDLE_R - 8, x)),
        y: Math.max(H / 2 + PADDLE_R + 4, Math.min(H - PADDLE_R - 8, y)),
      };
    } else if (role === 2) {
      // Un-flip Player 2's bottom-half pointer coordinates back to canonical top-half coordinates
      const canonicalX = W - x;
      const canonicalY = H - y;
      const now = performance.now();
      if (now - lastNetSendRef.current >= 24) {
        lastNetSendRef.current = now;
        manager.sendGamePacket(
          {
            kind: "action",
            gameId: "air-hockey",
            fromPeerId: selfPeerId,
            action: { type: "paddle", x: canonicalX, y: canonicalY },
          },
          session.hostPeerId
        );
      }
    }
  };

  return (
    <div className="flex flex-1 min-h-0 w-full flex-col items-center justify-center gap-2.5 p-3 overflow-hidden">
      {/* Scoreboard */}
      <div className="flex shrink-0 items-center gap-6 rounded-2xl border border-white/10 bg-[#13161f] px-6 py-2">
        <div className="text-right">
          <div className="text-xs font-semibold text-cyan-300">{p1?.displayName || "Spieler 1"}</div>
          <div className="font-mono text-2xl font-black text-white">{hud.score1}</div>
        </div>
        <div className="text-xs font-mono uppercase tracking-widest text-zinc-500">
          Bis {WIN_SCORE}
        </div>
        <div className="text-left">
          <div className="text-xs font-semibold text-pink-300">
            {p2?.displayName || "KI-Übungsbot"}
          </div>
          <div className="font-mono text-2xl font-black text-white">{hud.score2}</div>
        </div>
      </div>

      {/* Tall Portrait Canvas Rink — maximizes vertical space while preserving 560:880 ratio */}
      <div className="relative flex flex-1 min-h-0 w-full items-center justify-center">
        <div className="relative h-full max-h-[880px] aspect-[560/880] max-w-full overflow-hidden rounded-2xl border border-cyan-500/30 shadow-[0_0_40px_rgba(6,182,212,0.16)]">
          <canvas
            ref={canvasRef}
            width={W}
            height={H}
            onPointerMove={handlePointerMove}
            className={`block h-full w-full touch-none ${
              role === "spectator" ? "cursor-default" : "cursor-none"
            }`}
          />

          {hud.winner && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/75 backdrop-blur-xs">
              <Trophy className="h-12 w-12 text-amber-400" />
              <div className="text-xl font-bold text-white">
                {hud.winner === 1 ? p1?.displayName || "Spieler 1" : p2?.displayName || "Spieler 2"}{" "}
                gewinnt!
              </div>
              {isHost && (
                <button
                  type="button"
                  onClick={() => {
                    onRequestRematch();
                    const fresh = createInitialState();
                    stateRef.current = fresh;
                    setHud({ score1: 0, score2: 0, winner: null });
                    manager.sendGamePacket({ kind: "state", gameId: "air-hockey", state: fresh });
                  }}
                  className="inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-5 py-2.5 text-sm font-semibold text-black hover:bg-cyan-400"
                >
                  <RotateCcw className="h-4 w-4" />
                  <span>Rematch starten</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      <p className="shrink-0 text-xs text-zinc-400">
        {role === "spectator"
          ? "Zuschauer-Modus · Beobachte das Match live"
          : `Bewege die Maus auf deiner unteren Spielfeldhälfte (${role === 1 ? "Cyan" : "Pink"})`}
      </p>
    </div>
  );
}

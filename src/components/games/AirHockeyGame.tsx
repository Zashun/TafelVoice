import { useEffect, useRef, useState } from "react";
import { RotateCcw, Trophy } from "lucide-react";
import { TafelRoomManager } from "../../lib/roomManager";
import { soundManager } from "../../lib/soundManager";
import { GameSession } from "../../types/games";

const W = 760;
const H = 440;
const PADDLE_R = 26;
const PUCK_R = 14;
const GOAL_HALF = 76;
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
    p1X: 90,
    p1Y: H / 2,
    p2X: W - 90,
    p2Y: H / 2,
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
  const prevP1Ref = useRef({ x: 90, y: H / 2 });
  const prevP2Ref = useRef({ x: W - 90, y: H / 2 });
  const targetP1Ref = useRef({ x: 90, y: H / 2 });
  const targetP2Ref = useRef({ x: W - 90, y: H / 2 });
  const lastNetSendRef = useRef(0);

  const [hud, setHud] = useState({ score1: 0, score2: 0, winner: null as 1 | 2 | null });

  // Reset on new session players
  useEffect(() => {
    const fresh = createInitialState();
    stateRef.current = fresh;
    targetP1Ref.current = { x: 90, y: H / 2 };
    targetP2Ref.current = { x: W - 90, y: H / 2 };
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
            x: Math.max(W / 2 + PADDLE_R + 4, Math.min(W - PADDLE_R - 8, act.x)),
            y: Math.max(PADDLE_R + 8, Math.min(H - PADDLE_R - 8, act.y)),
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
        if (spd > 15.5) {
          s.puckVx = (s.puckVx / spd) * 15.5;
          s.puckVy = (s.puckVy / spd) * 15.5;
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

        // If playing solo test (no p2), gently move AI paddle
        if (!p2) {
          targetP2Ref.current = {
            x: W - 90,
            y: Math.max(PADDLE_R + 12, Math.min(H - PADDLE_R - 12, s.puckY)),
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

        // Top / bottom wall bounce
        if (s.puckY - PUCK_R < 6) {
          s.puckY = 6 + PUCK_R;
          s.puckVy = Math.abs(s.puckVy) * 0.95;
          soundManager.playGameEvent("bounce");
        } else if (s.puckY + PUCK_R > H - 6) {
          s.puckY = H - 6 - PUCK_R;
          s.puckVy = -Math.abs(s.puckVy) * 0.95;
          soundManager.playGameEvent("bounce");
        }

        const inGoalY = s.puckY > H / 2 - GOAL_HALF && s.puckY < H / 2 + GOAL_HALF;

        // Left / right walls & goals
        if (s.puckX - PUCK_R < 6) {
          if (inGoalY) {
            s.score2 += 1;
            s.puckX = W / 2 - 60;
            s.puckY = H / 2;
            s.puckVx = 0;
            s.puckVy = 0;
            if (s.score2 >= WIN_SCORE) s.winner = 2;
            soundManager.playGameEvent(s.winner ? "win" : "goal");
            setHud({ score1: s.score1, score2: s.score2, winner: s.winner });
          } else {
            s.puckX = 6 + PUCK_R;
            s.puckVx = Math.abs(s.puckVx) * 0.95;
            soundManager.playGameEvent("bounce");
          }
        } else if (s.puckX + PUCK_R > W - 6) {
          if (inGoalY) {
            s.score1 += 1;
            s.puckX = W / 2 + 60;
            s.puckY = H / 2;
            s.puckVx = 0;
            s.puckVy = 0;
            if (s.score1 >= WIN_SCORE) s.winner = 1;
            soundManager.playGameEvent(s.winner ? "win" : "goal");
            setHud({ score1: s.score1, score2: s.score2, winner: s.winner });
          } else {
            s.puckX = W - 6 - PUCK_R;
            s.puckVx = -Math.abs(s.puckVx) * 0.95;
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

      // Draw Neon Rink
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#070b14";
        ctx.fillRect(0, 0, W, H);

        // Rink border
        ctx.strokeStyle = "rgba(34, 211, 238, 0.45)";
        ctx.lineWidth = 4;
        ctx.strokeRect(4, 4, W - 8, H - 8);

        // Center line & circle
        ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(W / 2, 6);
        ctx.lineTo(W / 2, H - 6);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(W / 2, H / 2, 56, 0, Math.PI * 2);
        ctx.stroke();

        // Goal zones
        ctx.strokeStyle = "#06b6d4";
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.moveTo(4, H / 2 - GOAL_HALF);
        ctx.lineTo(4, H / 2 + GOAL_HALF);
        ctx.stroke();

        ctx.strokeStyle = "#ec4899";
        ctx.beginPath();
        ctx.moveTo(W - 4, H / 2 - GOAL_HALF);
        ctx.lineTo(W - 4, H / 2 + GOAL_HALF);
        ctx.stroke();

        // Paddle 1 (Cyan)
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

        // Paddle 2 (Magenta)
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
      }

      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [isHost, manager, p2]);

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (role === "spectator") return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * W;
    const y = ((e.clientY - rect.top) / rect.height) * H;

    if (role === 1) {
      targetP1Ref.current = {
        x: Math.max(PADDLE_R + 8, Math.min(W / 2 - PADDLE_R - 4, x)),
        y: Math.max(PADDLE_R + 8, Math.min(H - PADDLE_R - 8, y)),
      };
    } else if (role === 2) {
      const now = performance.now();
      if (now - lastNetSendRef.current >= 24) {
        lastNetSendRef.current = now;
        manager.sendGamePacket(
          {
            kind: "action",
            gameId: "air-hockey",
            fromPeerId: selfPeerId,
            action: { type: "paddle", x, y },
          },
          session.hostPeerId
        );
      }
    }
  };

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-4 min-h-0">
      {/* Scoreboard */}
      <div className="flex items-center gap-6 rounded-2xl border border-white/10 bg-[#13161f] px-6 py-2.5">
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

      {/* Canvas Rink */}
      <div className="relative w-full max-w-3xl overflow-hidden rounded-2xl border border-cyan-500/30 shadow-[0_0_40px_rgba(6,182,212,0.16)]">
        <canvas
          ref={canvasRef}
          width={W}
          height={H}
          onPointerMove={handlePointerMove}
          className={`block w-full h-auto touch-none ${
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

      <p className="text-xs text-zinc-400">
        {role === "spectator"
          ? "Zuschauer-Modus · Beobachte das Match live"
          : `Bewege die Maus auf deiner ${role === 1 ? "linken (Cyan)" : "rechten (Pink)"} Spielfeldhälfte`}
      </p>
    </div>
  );
}

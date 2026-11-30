export type GameId =
  | "air-hockey"
  | "connect4"
  | "battleship"
  | "montagsmaler"
  | "imposter"
  | "slv";

export interface GameCatalogItem {
  id: GameId;
  name: string;
  emoji: string;
  category: "duel" | "party";
  badge: string;
  minPlayers: number;
  maxPlayers: number;
  description: string;
  accent: string;
}

export const GAME_CATALOG: GameCatalogItem[] = [
  {
    id: "air-hockey",
    name: "Neon Air Hockey",
    emoji: "🏒",
    category: "duel",
    badge: "2 Spieler",
    minPlayers: 2,
    maxPlayers: 2,
    description: "60-FPS Echtzeit-Physik im Neon-Look. Match bis 7 Tore!",
    accent: "#06b6d4",
  },
  {
    id: "connect4",
    name: "4 Gewinnt",
    emoji: "🔴",
    category: "duel",
    badge: "2 Spieler",
    minPlayers: 2,
    maxPlayers: 2,
    description: "Klassisches 7×6-Duell mit Fall-Animation & Gewinn-Highlight.",
    accent: "#ef4444",
  },
  {
    id: "battleship",
    name: "Schiffe versenken",
    emoji: "🚢",
    category: "duel",
    badge: "2 Spieler",
    minPlayers: 2,
    maxPlayers: 2,
    description: "10×10-Flotte taktisch aufstellen und gegnerische Schiffe versenken.",
    accent: "#3b82f6",
  },
  {
    id: "montagsmaler",
    name: "Montagsmaler",
    emoji: "🎨",
    category: "party",
    badge: "2–8 Spieler",
    minPlayers: 2,
    maxPlayers: 8,
    description: "Live zeichnen & erraten mit deutschen Gaming- & Popkultur-Begriffen.",
    accent: "#f59e0b",
  },
  {
    id: "imposter",
    name: "Imposter",
    emoji: "🕵️",
    category: "party",
    badge: "3–8 Spieler",
    minPlayers: 3,
    maxPlayers: 8,
    description: "Wort-Bluff-Spiel im Voicechat: Entlarvt den geheimen Imposter!",
    accent: "#ec4899",
  },
  {
    id: "slv",
    name: "Stadt, Land, Vollpfosten",
    emoji: "📝",
    category: "party",
    badge: "2–8 Spieler",
    minPlayers: 2,
    maxPlayers: 8,
    description: "Kategorien-Sprint (Spiel, Film/Serie, Essen, Ausrede, Beleidigung).",
    accent: "#10b981",
  },
];

export interface GamePlayer {
  peerId: string;
  displayName: string;
}

export interface GameSession {
  gameId: GameId;
  hostPeerId: string;
  startedAt: number;
  players: GamePlayer[];
  queuedSpectators: GamePlayer[];
}

export interface DrawStroke {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  color: string;
  size: number;
}

export type GamePacket =
  | { kind: "start-session"; session: GameSession }
  | { kind: "update-session"; session: GameSession }
  | { kind: "end-session" }
  | { kind: "queue-spectator"; player: GamePlayer }
  | { kind: "state"; gameId: GameId; state: unknown }
  | { kind: "action"; gameId: GameId; fromPeerId: string; action: unknown }
  | { kind: "draw-stroke"; stroke: DrawStroke }
  | { kind: "draw-clear" };

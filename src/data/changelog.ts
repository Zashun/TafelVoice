export type ChangelogCategory = "feature" | "arcade" | "design" | "improvement";

export interface ChangelogItem {
  title: string;
  description: string;
  category: ChangelogCategory;
  tags?: string[];
}

export interface ChangelogRelease {
  version: string;
  date: string;
  headline: string;
  subtitle: string;
  items: ChangelogItem[];
}

export const CURRENT_APP_VERSION = "1.7.0";

export const CHANGELOG: ChangelogRelease[] = [
  {
    version: "1.7.0",
    date: "2026-12-01",
    headline: "TafelArcade 3D & neues App-Design",
    subtitle:
      "Spiele ab sofort gemeinsam mit deinen Freunden 8 vollwertige 3D-Coop-Minigames direkt im Voice-Call — inklusive Cloud-Profil, Coins & neuem Look.",
    items: [
      {
        category: "arcade",
        title: "Neu: TafelArcade (3D Coop-Minigame-Hub im Call)",
        description:
          "Starte das 3D-Arcade-Panel direkt aus der Call-Leiste (inkl. Minimieren im Hintergrund) mit 8 spielbaren Multiplayer-Games über WebRTC-Sync.",
        tags: [
          "Gravity Tether",
          "Radar Navigator",
          "Fragile Express",
          "Orbit Defense",
          "Turbo Ball",
          "Neon Air Hockey",
          "Neon Swarm",
          "Vault Raiders",
        ],
      },
      {
        category: "feature",
        title: "Charakter-Editor, TafelCoins & 3D-Shop",
        description:
          "Personalisiere deinen 3D-Avatar mit Capes, Hüten, Lauf-Trails und Lobby-Skills. Deine Coins, Cosmetics und dein Vault-Raiders-RPG-Fortschritt werden automatisch in Supabase gespeichert.",
      },
      {
        category: "design",
        title: "Neues TafelVoice App-Icon & Stabilitäts-Update",
        description:
          "Frisches TafelVoice App-Icon für Desktop, Taskleiste & Installer sowie allgemeine Performance- und Stabilitätsverbesserungen.",
      },
    ],
  },
];

export function getChangelogForVersion(version: string): ChangelogRelease {
  const normalized = version.replace(/^v/i, "").trim();
  const exact = CHANGELOG.find((entry) => entry.version === normalized);
  if (exact) return exact;
  return {
    ...CHANGELOG[0],
    version: normalized || CURRENT_APP_VERSION,
  };
}

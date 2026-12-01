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

export const CURRENT_APP_VERSION = "1.7.2";

export const CHANGELOG: ChangelogRelease[] = [
  {
    version: "1.7.2",
    date: "2026-12-01",
    headline: "Globaler Sound-Sync, Anti-Rubberbanding, großes PiP & Gameplay-Overhaul",
    subtitle:
      "Jeder Spieler hört jetzt alle Spielsounds, längere Runden laufen ohne WebRTC-Rubberbanding, das Arcade-Webcam-PiP ist frei vergrößerbar und 4 Minigames wurden massiv verbessert.",
    items: [
      {
        category: "arcade",
        title: "Globaler Multiplayer-Sound-Sync & Neon-Swarm-Waffensounds",
        description:
          "Alle 27 Gameplay-Soundeffekte werden gebatcht & dedupliziert an alle Spieler übertragen. Neon Swarm hat jetzt eigene, wuchtige Sounds für Plasma-Blaster, Orbit-Klingen, Kettenblitz & Drohne.",
      },
      {
        category: "improvement",
        title: "Kein WebRTC-Rubberbanding mehr & vergrößerbares Webcam-PiP",
        description:
          "Feste 22–25 Hz Tickrates mit kompakten Payloads und 64 KB DataChannel-Backpressure verhindern Puffer-Staus. Das Webcam-Overlay im Arcade-Modus nutzt jetzt das volle, frei skalierbare PiP-Fenster.",
      },
      {
        category: "arcade",
        title: "Turbo Ball: +55 % größeres Stadion, Motorsounds & Tor-Replay-Zoom",
        description:
          "Deutlich mehr Platz für Pässe & Dribblings, geschwindigkeitsabhängiger Motorsound & Reifenquietschen, riesige Neon-Schockwellen-Explosion sowie 3 s Slow-Motion-Zoom auf den Torschützen.",
      },
      {
        category: "arcade",
        title: "Fragile Express & Gravity Tether Physik-Fixes",
        description:
          "Kristall-Turm, Plasma-Kern & Riesen-Burger stehen dank tieferem Schwerpunkt und höherer Reibung deutlich stabiler. In Gravity Tether katapultiert das Seil nicht mehr, der Magnet-Anker hält bombenfest und das Ziel löst sofort aus.",
      },
    ],
  },
  {
    version: "1.7.1",
    date: "2026-12-01",
    headline: "TafelArcade Sync-Hotfix, Webcam-PiP & App-Icon-Fix",
    subtitle:
      "Butterweicher WebRTC-Multiplayer ohne Zittern oder Resets, schwebendes Webcam Bild-in-Bild im Arcade-Modus, größere NPC-Sprechblasen und das neue Desktop-/Taskleisten-Icon.",
    items: [
      {
        category: "arcade",
        title: "WebRTC-Sync-, Zitter- & Reset-Bug komplett behoben",
        description:
          "Deterministische Single-Host-Wahl, kein Paket-Echo, einmalige Session-Initialisierung ohne Mid-Game-Resets sowie weiche Anti-Jitter-Interpolation (lerp) für alle 8 Minigames.",
        tags: [
          "Kein Reset mehr",
          "Anti-Jitter Lerp",
          "Eindeutiger Host",
          "Alle 8 Games",
        ],
      },
      {
        category: "feature",
        title: "Webcam Bild-in-Bild (PiP) im Arcade-Modus",
        description:
          "Wenn Teilnehmer im Call ihre Kamera aktiv haben, erscheint über dem 3D-Arcade-Fenster ein kompaktes, per Drag verschiebbares und einklappbares PiP-Video-Overlay mit Speaking-Anzeige.",
      },
      {
        category: "improvement",
        title: "Größere NPC-Sprechblasen in der 3D-Lobby",
        description:
          "Die schwebenden Tipps der Lobby-NPCs sind jetzt fast doppelt so groß, schärfer und kontrastreicher — beim Vorbeilaufen sofort lesbar.",
      },
      {
        category: "design",
        title: "Neues App-Icon für Desktop-Shortcut, Installer & Taskleiste",
        description:
          "Das neue TafelVoice-Icon wird jetzt auch zuverlässig für Windows-Verknüpfungen, den NSIS-Installer, die Taskleiste und das Tray-Icon eingebunden.",
      },
    ],
  },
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

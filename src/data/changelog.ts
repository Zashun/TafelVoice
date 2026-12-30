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

export const CURRENT_APP_VERSION = "1.7.6";

export const CHANGELOG: ChangelogRelease[] = [
  {
    version: "1.7.6",
    date: "2026-12-30",
    headline: "Stabilitäts-Hotfix: Kein „Verbindet…“-Hänger, keine Doppel-Peers & flüssigere Cam",
    subtitle:
      "Automatische Wiederherstellung hängender Audio-/Webcam-Calls, sofortiges Aufräumen von Geister-Teilnehmern beim Rejoin und flüssigere Internet-P2P-Webcam ohne Zeitlupe.",
    items: [
      {
        category: "improvement",
        title: "Media-Call-Watchdog & Auto-Recovery für LAN & P2P",
        description:
          "Hängende Audio-, Webcam- und Screenshare-Verbindungen („Verbindet…“) werden alle 3 Sekunden erkannt und automatisch neu aufgebaut; zudem werden eingehende Stream-Handler jetzt vor dem Answer-Handshake registriert.",
      },
      {
        category: "improvement",
        title: "Keine doppelten Teilnehmer mehr nach Rejoin",
        description:
          "Verlässt jemand den Call und tritt neu bei, werden alte Geister-Verbindungen derselben User-ID sofort aufgeräumt und aus dem Roster entfernt.",
      },
      {
        category: "improvement",
        title: "Flüssigere Internet-Webcam & AudioContext Auto-Resume",
        description:
          "Webcams nutzen jetzt maintain-framerate + Low-Latency-Jitter-Buffer (playoutDelayHint = 0) mit höheren Empfänger-Bitraten-Caps (6 Mbit/s Cam, 14 Mbit/s Screen) gegen Zeitlupen-Effekte; zudem wird ein pausierter AudioContext automatisch wieder aktiviert.",
      },
    ],
  },
  {
    version: "1.7.5",
    date: "2026-12-29",
    headline: "Neon Air Hockey (2D-Minigame) im großen Hochkant-Format",
    subtitle:
      "Das 2D-Minigame Neon Air Hockey nutzt jetzt ein 47 % größeres Hochkant-Spielfeld mit optimaler Perspektive für beide Spieler.",
    items: [
      {
        category: "improvement",
        title: "Neon Air Hockey: Größeres Hochkant-Spielfeld (560 × 880)",
        description:
          "Statt Querformat spielen beide Teilnehmer jetzt auf einem deutlich größeren Hochkant-Tisch mit automatischer 180°-Ansicht für Spieler 2, sodass beide bequem von unten nach oben spielen.",
      },
    ],
  },
  {
    version: "1.7.4",
    date: "2026-12-05",
    headline: "LAN-Audio-Fix (Dual-Mono), Arcade-Grafik-Upgrade & Rapier3D-Physik",
    subtitle:
      "Zentriertes Dual-Mono-Audio für alle LAN- & P2P-Peers, Schutz vor doppelten Audio-Streams im Heimnetz sowie Post-Processing-Bloom, HDRI-Reflexionen und Rapier3D-WASM-Physik in TafelArcade.",
    items: [
      {
        category: "improvement",
        title: "LAN Direkt Audio-Fix: Zentriertes Dual-Mono auf beiden Ohren",
        description:
          "Voice-Streams werden sowohl am Mikrofon-Eingang (VoiceGatePipeline) als auch bei der Wiedergabe explizit über channelInterpretation = 'speakers' als zentriertes Dual-Mono (L = R) geroutet, und doppelte/parallele Audio-Calls bei schnellen LAN-Handshakes werden zuverlässig verhindert.",
      },
      {
        category: "design",
        title: "TafelArcade 3D-Grafik-Upgrade (Bloom, HDRI & PCF-Schatten)",
        description:
          "Selective UnrealBloom, prozedurale RoomEnvironment-HDRI-Reflexionen, weiche PCFSoftShadowMap-Schatten und veredelte PBR-Materialien für alle 8 Arcade-Spiele.",
      },
      {
        category: "arcade",
        title: "Rapier3D WASM-Physik-Engine",
        description:
          "Fragile Express (120-Hz-Substeps, absolut stabile Fracht-Türme), Gravity Tether (gedämpfte Feder-Seile & fester Magnet-Anker) und Turbo Ball laufen jetzt auf @dimforge/rapier3d-compat.",
      },
    ],
  },
  {
    version: "1.7.3",
    date: "2026-12-01",
    headline: "Adaptive Arcade-Musik, Turbo-Ball-Fahrwerk & Air-Hockey-Upgrade",
    subtitle:
      "Frische Synthwave-/Arcade-Hintergrundmusik mit eigenem Lautstärkeregler, dynamisches 4-Rad-Fahrwerk & 360°-Dash in Turbo Ball, messerscharfes Stick-to-Mouse in Air Hockey und faire neue Plattformen in Fragile Express.",
    items: [
      {
        category: "feature",
        title: "Neu: Adaptive Hintergrundmusik mit eigenem Regler",
        description:
          "Stimmungsvolle Synthwave-Musik in der Lobby, treibende Arcade-Beats in Action-Games und Dungeon-Synth in Vault Raiders — steuerbar über den neuen 🎵 Musik-Regler in der Topbar.",
      },
      {
        category: "arcade",
        title: "Turbo Ball: 4-Rad-Fahrwerk, Doppelsprung, 360°-Dash & 4-Gang-Sound",
        description:
          "Jedes Rad federt einzeln mit Kurvenneigung und Lenkeinschlag, Space+WASD in der Luft startet einen 360°-Flip-Dash, Autos bleiben nicht mehr aufeinander stecken und der Motorsound schaltet dynamisch durch 4 Gänge.",
      },
      {
        category: "arcade",
        title: "Neon Air Hockey: Stick-to-Mouse, Ecken-Bumper & neue Power-Ups",
        description:
          "Schläger klebt jetzt verzögerungsfrei an der Maus, 4 Pinball-Ecken-Bumper verhindern Feststecken und 3 neue Chaos-Power-Ups sorgen für Action (Bumper-Säulen, Breiteres Spielfeld, Mini-Gegner).",
      },
      {
        category: "improvement",
        title: "Fragile Express: Keine Windzonen mehr, neue Plattform-Vielfalt",
        description:
          "Die unfairen Windzonen wurden durch schmale Balance-Stege, bewegliche Plattformen und zeitgesteuerte Bröckel-Plattformen ersetzt.",
      },
    ],
  },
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

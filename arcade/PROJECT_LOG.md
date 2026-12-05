# TafelArcade — Project Log & Architektur-Übersicht

Eigenständiges 3D-Coop-Minigame-Framework (**Vite + TypeScript + Three.js + @dimforge/rapier3d-compat**), ausgelegt für die spätere Einbettung als statischer Build (`base: './'`) per `<iframe>` in **TafelVoice** (Tauri/WebRTC).

---

## Entwicklungs-Meilensteine

### Schritt 1: Initiales Framework & Modul 1
- **Build & Setup**: Vite + TypeScript mit `base: './'` in `vite.config.ts` für problemloses Subfolder-Hosting ohne externe Asset-Abhängigkeiten (100 % prozedurale Three.js-Geometrien).
- **HostBridge (`src/core/HostBridge.ts`)**:
  - *Mode A (Embedded)*: `window.postMessage`-Schnittstelle (`TAFEL_ARCADE_READY`, `INIT_SESSION`, `PLAYERS_UPDATE`, `NET_RECEIVE` -> `NET_SEND`, `GAME_SCORE`).
  - *Mode B (Standalone Dev-Modus)*: Automatischer Fallback auf `BroadcastChannel` für lokales Multi-Tab-Coop-Testing (Tab 1 = Host, weitere Tabs = Clients inkl. Host-Neuwahl & Dummy-Profile).
- **GameManager (`src/core/GameManager.ts`)**:
  - Zentraler Three.js-Loop (`Scene`, `PerspectiveCamera`, `WebGLRenderer`, Input-State) sowie striktes Lebenszyklus-Interface `IMinigame` (`init(context)`, `update(dt)`, `destroy()`) inkl. vollständigem Cleanup von Geometrien, Materials, Texturen und Physik-Bodies.
  - Automatische Szenen-Synchronisation (`CORE_SWITCH_SCENE`) zwischen Host und Clients.
- **3D-Lobby (`src/hub/LobbyScene.ts`)**:
  - Low-Poly/Neon-Plattform mit frei beweglichen Spieler-Avataren (`WASD`/Pfeiltasten, Nameplates, optionale Avatar-Textur) und Host-Auswahl-Overlay für alle Module.
- **Modul 1 – Gravity Tether (`src/games/gravity-tether/GravityTetherGame.ts`)**:
  - Coop-Weltraum-Parcours mit `cannon-es`-Kugeln, elastischem Feder-Seil, Checkpoint, Zielplattform und Solo-Coop-Bot für Einzel-Tab-Tests.

### Schritt 2: Gravity Tether Multiplayer-State-Sync & Steuerung
- **Authoritative Host-Physik**:
  - Nur der Host instanziiert und berechnet die `cannon-es`-Physikwelt (`this.world`).
  - Clients senden kontinuierlich ihre lokalen Inputs (`GT_INPUT`, ~45 Hz + Sofortversand bei Jump/Anchor-Wechsel inkl. `jumpSeq`-Latch gegen verlorene Sprünge).
  - Host sendet den kompletten World-State (`GT_STATE`, ~45 Hz: Positionen, Geschwindigkeiten, Rotationen, Anker-Status, Checkpoint, Abstürze) an alle Clients.
  - Clients synchronisieren/interpolieren ausschließlich ihre Three.js-Meshes und das Verbindungsseil ohne konkurrierende lokale Physik.
  - `HostBridge` aktualisiert Peer-Liveness bei jedem `NET_PACKET` und nutzt ein erhöhtes Timeout (25 s) gegen False-Positives bei Hintergrund-Tabs.
- **Überarbeitete Steuerung**:
  - `WASD` / `Pfeiltasten`: Rollen / Bewegen
  - `Leertaste (Space)`: Springen
  - `Linke Maustaste (halten auf Canvas)`: Magnetisch am Boden verankern inkl. goldenem Magnet-Ring, 4 Energie-Klammern und Boden-Impulsfeld am Spieler-Mesh.

### Schritt 3: Modul 2 – Radar Navigator, 3D-Lobby-Portale, Voting/Roulette & Coins/Shop
- **Asymmetrisches Coop-Modul (`src/games/radar-navigator/RadarNavigatorGame.ts`)**:
  - Team navigiert gemeinsam ein Raumschiff/U-Boot durch einen stockdunklen 3D-Tunnel voller Asteroiden, Minen und Energie-Zellen bis ins Zielportal.
  - **Pilot**: 3D-Verfolgerperspektive mit extrem kurzem Scheinwerferkegel, Schub- und Lenksteuerung (`WASD`/Pfeiltasten) – funktioniert sowohl als Host als auch als Client (`RN_PILOT_INPUT`).
  - **Radar-Operatoren**: Top-Down-Sonar-Ansicht mit periodischen & manuell per `Leertaste` auslösbaren Radar-Pings (`RN_PING`), die Wände, Minen und Energie-Zellen kurzzeitig aufleuchten lassen.
- **3D-Spiel-Portale & Voting-System (`src/hub/LobbyScene.ts`)**:
  - Altes Seitenmenü entfernt; stattdessen 4 begehbare 3D-Portale (Gravity Tether, Radar Navigator + 2 „Coming Soon“-Portale für Fragile Express & Orbit Defense) mit dynamischen 3D-Schwebetafeln und `[E]`-Abstimmung (`LOBBY_VOTE`, `LOBBY_VOTE_RESOLVE`).
  - Automatischer Start erst wenn alle verbundenen Spieler abgestimmt haben (einstimmig -> 3 s Countdown; unterschiedliche Stimmen -> proportionales Zufallsrad).
- **Wiederverwendbares „Case Opening“-Zufallsrad (`src/ui/RouletteOverlay.ts`)**:
  - Horizontale CS:GO-Spinner-Animation mit roter Mittellinie, deterministischem Seed-Sync und Web-Audio-API-Tick-Sound + 3 s Countdown.
  - Genutzt für **Spielauswahl-Tie-Breaker** und für das generische **Pre-Game-Rollenwahl-Interface** (`RoleSelectionConfig` in `GameManager.ts`, direkt aktiv für `Radar Navigator`: *Pilot (max. 1)*, *Navigator*, *Egal* -> `CORE_ROLE_START`, `CORE_ROLE_VOTE`, `CORE_ROLE_RESOLVE`).
- **Spielerprofile, TafelCoins & 3D-Shop (`src/core/EconomyStore.ts`, `HostBridge.ts`)**:
  - Nickname-Feld in der Topbar (Standalone via `localStorage`, Embedded automatisch über `INIT_SESSION`) mit Live-Sync auf die 3D-Nameplates.
  - Automatische TafelCoins-Belohnung nach jeder Runde (`+75` Sieg / `+25` Teilnahme, synchronisiert per `CORE_ROUND_REWARD`) sowie `SYNC_ECONOMY`-Event über `HostBridge` für spätere Supabase-Anbindung.
  - Beleuchteter 3D-Shop-Stand in der Lobby (`[E]` in der Zone) mit 6 prozeduralen Avatar-Skins/Accessoires (*Standard*, *Neon-Cyan*, *Gold-Krone*, *Cyber-Visor*, *Lava-Glow*, *Void-Halo*), live sichtbar für alle Spieler.

### Schritt 4: 3D-Charakter-Editor, Cosmetics-System & Modul 3 („Fragile Express“)
- **3D-Charakter-Editor (`src/ui/CharacterEditorOverlay.ts`, `src/core/AvatarBuilder.ts`)**:
  - Öffnet sich beim Erststart sowie jederzeit über **„Charakter anpassen“** in der Lobby-Topbar mit interaktiver, drehbarer 3D-Live-Vorschau.
  - Kostenlose Basis-Personalisierung für jeden Spieler: Nickname, Körper-Hauptfarbe, Akzent-/Visier-Farbe und Augen-/Visier-Form (*Cyber-Visor*, *Runde Augen*, *Wut-Augen*) – gespeichert in `localStorage` und per `HostBridge` (`PROFILE_UPDATE` / `SYNC_ECONOMY`) synchronisiert.
- **Cosmetics-Shop (`src/core/EconomyStore.ts`, `src/hub/LobbyScene.ts`)**:
  - Voll-Skins wurden durch kaufbare Zusatz-Cosmetics in 3 Kategorien ersetzt, sodass die eigene Körperfarbe immer erhalten bleibt:
    1. **Umhänge**: *Roter Helden-Umhang*, *Neon-Cyber-Cape*, *Königs-Mantel* (mit dynamischer Flatter-Animation beim Laufen).
    2. **Kopf-Accessoires**: *Gold-Krone*, *Propeller-Mütze* (drehende Rotorblätter), *Cyber-Antenne*, *Heiligenschein*.
    3. **Lauf-Trails**: *Cyan-Funken*, *Feuer-Spur*, *Prisma-Sterne* (`TrailParticleSystem` in 3D).
- **Modul 3 – Fragile Express (`src/games/fragile-express/FragileExpressGame.ts`)**:
  - 3. Lobby-Portal freigeschaltet; Coop-Physik-Chaos (2–4 Spieler + Solo-Trage-Bot).
  - Team trägt gemeinsam eine schwebende `cannon-es`-Plattform an ihren Ecken (`WASD` Ziehen/Balancieren, `Leertaste` synchronisierter Lift-Ruck), auf der eine unbefestigte 3-stöckige Fracht steht.
  - Hindernis-Parcours mit schmaler Brücke, animierter Wind-Zone, Checkpoint, beweglicher Brücke und Zielplattform (Host-authoritativer 45 Hz-Sync über `FE_INPUT` / `FE_STATE`, automatische TafelCoins bei Ablieferung).

### Schritt 5: Fragile Express 2-Arm-Physik & 4 Stages + Modul 4 („Orbit Defense“)
- **Fragile Express Overhaul (`src/games/fragile-express/FragileExpressGame.ts`)**:
  - Seile entfernt; stattdessen greift jeder Spieler mit **zwei prozeduralen 3D-Armen & Händen** an zwei versetzten Griffpunkten seiner Plattenseite (`gripLeftLocal`, `gripRightLocal`) in `cannon-es` (plus `angularDamping: 0.94` & Aufricht-Dämpfung), sodass die Platte stabil bleibt und nur bei unterschiedlichem Springen/Ziehen kippt.
  - Verstärkter Sprung (`Space`, `PLAYER_JUMP_VEL = 9.6`) zum Überspringen von Stufen & Lücken.
  - **4 aufeinanderfolgende Stages mit wechselnder Fracht** & TafelCoins (`+40` pro Stage via `FE_STAGE_REWARD` + Abschluss-Bonus):
    1. *Stage 1*: Mehrstöckige Hochzeitstorte
    2. *Stage 2*: Gestapelter Kristall-Turm (Wind-Zone & bewegliche Plattform)
    3. *Stage 3*: Instabiler Plasma-Kern (rollende Kugel in flacher Schale + Pendel)
    4. *Stage 4*: Riesen-Stapel-Burger (5 lose Schichten + Wind + Doppel-Pendel).
- **Modul 4 – Orbit Defense (`src/games/orbit-defense/OrbitDefenseGame.ts`)**:
  - 4. Lobby-Portal freigeschaltet (alle 4 Module jetzt spielbar!).
  - **360°-Kugel-Gravitation**: Spieler laufen frei kopfüber rund um einen schwebenden Low-Poly-Planeten (`WASD`, `Space` radialer Sprung), Kamera richtet sich per Tangent-Frame sauber an der Oberflächennormalen aus.
  - **3D-Traktorstrahl (`Linksklick halten`)**: Fängt kleine anfliegende Meteoriten ab, lädt sie auf und schleudert sie beim Loslassen mit weicher Zielhilfe auf große Boss-Meteoriten (oder passt sie Mitspielern zu).
  - **Wellen-System**: 3 eskalierende Wellen mit TafelCoins-Belohnung (`+35` pro überstandener Welle via `OD_WAVE_REWARD`) und Host-authoritativem 45 Hz-Sync (`OD_INPUT`, `OD_STATE`, `OD_RESTART`).

### Schritt 6: Slot-Persistenz, Fragile Express Stabilisierung & Orbit Defense Mauskamera + Radar
- **Pro-Tab Slot-Speicherung (`src/core/HostBridge.ts`, `src/core/EconomyStore.ts`)**:
  - Jeder Browser-Tab im Standalone-Modus erhält per `sessionStorage` + aktivem Slot-Lease eine eigene Slot-ID (`slot_1`, `slot_2`, …) und speichert Nickname, Farben, Cosmetics & TafelCoins isoliert unter `tafelarcade_profile_${slotId}`. Reloads behalten das jeweilige Spielerprofil pro Tab, ohne andere Tabs zu überschreiben.
- **Fragile Express – Rock-Solid Kinematik (`src/games/fragile-express/FragileExpressGame.ts`)**:
  - Wackelige Federkräfte durch deterministische, sanft gedämpfte `KINEMATIC`-Tragelogik ersetzt (Position & Neigung ergeben sich ruhig aus dem Mittelpunkt und den relativen Sprunghöhen der Spieler).
  - Die unbefestigte Fracht liegt weiterhin als echter `cannon-es` RigidBody (`friction: 0.92`) auf der Platte und rutscht/kippt nur bei einseitigen Sprüngen, abrupten Richtungswechseln oder Wind-/Pendel-Treffern.
- **Orbit Defense – Third-Person-Mauskamera, relative Steuerung & Radar (`src/games/orbit-defense/OrbitDefenseGame.ts`)**:
  - Orbitale Third-Person-Mauskamera hinter dem Spieler (PointerLock bei Klick ins Canvas oder Rechtsklick-Ziehen, Mausrad für Zoom).
  - Kamera-relative `WASD`-Bewegung über die Kugeloberfläche (`W` = immer in Blickrichtung) und Fadenkreuz-zielgerichteter 3D-Traktorstrahl.
  - 360°-HUD-Meteoriten-Radar (unten rechts, ausgerichtet an der Blickrichtung) zeigt anfliegende Meteoriten nach Entfernung und Bedrohungsgrad (Rot = Boss / kurz vor Einschlag).

### Schritt 7: Orbit Defense Traktorstrahl-Fix & Sound- / Game-Juice-Pass
- **Orbit Defense Traktorstrahl-Fix (`src/games/orbit-defense/OrbitDefenseGame.ts`)**:
  - `ConeGeometry` um 180° rotiert und entlang `+Y` verschoben, sodass Spitze am Brustkorb des Spielers liegt und der Kegel sowie Fang-/Schussrichtung exakt nach vorne Richtung Fadenkreuz zeigen.
- **Zentraler Web-Audio-Synthesizer (`src/core/SoundManager.ts`)**:
  - Druckvolle mehrschichtige Klangsynthese mit Master-Kompressor, Sub-Bass-Layern, gefiltertem Rauschen, Stereo-Panning & kontinuierlichen Loops inkl. Mute-Button + Lautstärkeregler in der Topbar (`localStorage`-Persistenz).
  - **UI & Lobby**: Mechanische Klicks, wuchtiges Case-Opening-Rattern + Sub-Bass-Impact, Münz-Klimpern beim Shop-Kauf.
  - **Gravity Tether**: Sprung-Stoß, metallisches Magnet-Anker-Einrasten, spannungsabhängiges elektrisches Seil-Brummen, Sub-Drop beim Absturz.
  - **Radar Navigator**: Schubabhängiges U-Boot/Raumschiff-Brummen, Sonar-Ping mit 3 Stereo-Echo-Taps, metallisches Hüllen-Scheppern bei Kollisionen.
  - **Fragile Express**: Dumpfes Holz-Poltern beim Tragen, mehrstimmiges Fracht-Zerbrechen, Stage-Fanfare.
  - **Orbit Defense**: Aufladbares Plasma-Traktorstrahl-Brummen, Abschuss-Knall & tiefer Explosions-Bass.
- **Game-Juice (`src/core/GameManager.ts`)**:
  - Subtiler, physik-abhängiger **Camera-Shake** (`addCameraShake`) bei Kollisionen, Meteoriten-Explosionen, Fracht-Brüchen und Case-Opening-Stopp sowie zentrale **3D-Partikel-Bursts** (`spawnParticleBurst`) bei Sprüngen, Ankereinschlägen und Treffern.

### Schritt 8: Große 8-Portal Cyber-Lobby mit Deko & NPCs + Modul 5 („Turbo Ball“) & Modul 6 („Neon Air Hockey“)
- **Große 2-Flügel Cyberpunk-Lobby (`src/hub/LobbyScene.ts`)**:
  - Deutlich erweiterte, mehrstufige Arcade-Halle mit Zentral-Atrium, glühenden Rampen, erhöhtem **West-Flügel** (Portale 1–4) und **Ost-Flügel** (Portale 5–8), Hologramm-Bannern, Neon-Bar, Retro-Arcade-Automaten, Sitz-Lounges und Cyber-Pflanzen.
  - **4 animierte Low-Poly-Roboter-NPCs** (*Guide-Bot Nova*, *Barkeeper Brix*, *Mechaniker Torque*, *Taktik-Bot Echo*), die patrouillieren, den Spieler ansehen und bei Annäherung 3D-Sprechblasen mit witzigen Spieltipps einblenden.
  - Voting- & Case-Opening-System nahtlos auf **8 Portale** erweitert (Portale 1–6 aktiv, Portale 7 & 8 als „Coming Soon“ für *Horde Survival* und *Dungeon Raid*).
- **Modul 5 – Turbo Ball (`src/games/turbo-ball/TurboBallGame.ts`)**:
  - Rocket-League-Style 3D-Auto-Fußball in geschlossener Neon-Arena mit `cannon-es`-Ball, wendigen Team-Buggys, `WASD`-Steuerung, `Space`-Sprung-Flip, `Shift`/`Linksklick`-Raketen-Boost inkl. Auspuff-Flamme & 6 regenerierenden Boost-Pads.
  - Nutzt das erweiterte Team-Selection-System (`mode: 'team-split'` in `GameManager.ts` für Team Blau vs. Team Orange oder Coop vs. KI-Bots) sowie `SoundManager` (Boost-Zischen, Ball-Kick, Tor-Explosionen).
- **Modul 6 – Neon Air Hockey (`src/games/air-hockey/AirHockeyGame.ts`)**:
  - Riesiger schwebender 3D-Air-Hockey-Tisch mit kombinierter **Maus- & WASD-Steuerung** (1v1, 2v2 oder Coop gegen KI-Torwart), sub-gesteppter Kollisionsphysik und periodischen **Chaos-Power-Up-Orbs** (*Multiball mit 3 Pucks*, *Riesen-Schläger*, *Mini-Tor*, *Super-Speed-Puck*). Erste Seite mit 7 Toren gewinnt TafelCoins.

### Schritt 9: HUD-Layout-Fix, Turbo Ball Arcade-Physik & Stadion + Air Hockey Sound-Debounce
- **Globales HUD ohne Überlappung (`src/core/GameManager.ts`, `src/style.css`)**:
  - `#ui-root` auf sauberes vertikales Flexbox-Layout umgestellt: Topbar in 2 klaren Zeilen (Zeile 1: Logo, Modus, Name, Coins, Audio, Lobby-Button; Zeile 2: Spieler-Badges) und direkt darunter im Flex-Flow `.ta-game-ui-layer` mit dem jeweiligen Spiel-Scoreboard / Lobby-Vote-Tracker (keine `top: 78px`-Überlappungen mehr).
- **Turbo Ball Overhaul (`src/games/turbo-ball/TurboBallGame.ts`)**:
  - **Snappy Arcade-Fahrphysik**: Eigene `cannon-es`-Materialien (`friction: 0.0` zwischen Auto & Boden) + manuelles laterales Drift-Damping, sodass `W`/`S` direkt beschleunigen/bremsen und `A`/`D` flüssig lenken (inkl. drehender Räder und Ball-Cam-/Auto-Cam-Toggle per `C` oder Rechtsklick).
  - **Helles Neon-Stadion**: Gestreifter beleuchteter Rasen mit Mittellinie, Mittelkreis & Strafräumen, 45°-Seitenrampen (visuell & physikalisch befahrbar), leuchtende Torrahmen mit 3D-Netz-Käfig, 4 Flutlichtmasten und detailliertere Autos (Scheinwerfer, Rücklichter, Spoiler).
- **Neon Air Hockey Sound-Debounce & Hit-Shake (`src/games/air-hockey/AirHockeyGame.ts`)**:
  - Striktes `100ms`-Cooldown-System pro Kollisionspaar + Mindest-Aufprallgeschwindigkeit (`impactSpeed`) verhindert jeglichen Sound-Spam. Jeder gültige Schläger-Treffer löst zusätzlich einen knackigen Camera-Shake und Funken-Partikel aus.

### Schritt 10: Spielerzahl-Badges an allen 8 Portalen + Modul 7 („Neon Swarm“) & Modul 8 („Vault Raiders“)
- **Lobby-Portale (`src/hub/LobbyScene.ts`)**:
  - Alle 8 Portale sind nun **vollständig spielbar** und zeigen auf ihren 3D-Schwebetafeln die empfohlene Spielerzahl (`👥 2–4 Spieler` bzw. `👥 1–4 Spieler`) sowie eigene Miniatur-Hologramme für alle 8 Spiele.
- **Modul 7 – Neon Swarm (`src/games/neon-swarm/NeonSwarmGame.ts`)**:
  - Vampire-Survivors-Style 3D-Coop-Horde-Survival: Swarmer, gepanzerte Brecher & explodierende Kamikaze-Drohnen, `WASD` + `Space`-Dash, 4 Auto-Attack-Waffen (*Plasma-Blaster*, *Orbit-Sägen*, *Kettenblitz*, *Orbit-Drohne*), magnetische XP-Kristalle, Team-Level-Up mit 3 Upgrade-Karten pro Spieler, schwebende Schadenszahlen und Combo-Multiplikator.
- **Modul 8 – Vault Raiders (`src/games/vault-raiders/VaultRaidersGame.ts`)**:
  - 3D-Coop-Dungeon-Crawler mit Pre-Game-Klassenwahl (`mode: 'class-pick'` in `GameManager.ts` + Case-Opening-Glücksrad bei Doppelwahl): **Vanguard (Tank)**, **Arcanist (DD)** und **Tech-Medic (Support)**.
  - 3 verbundene Dungeon-Räume (Wächter-Halle → Schatztruhe 1 → Elite-Brücke → Schatztruhe 2 → Tresor-Kammer) mit Run-Relikten (*Vampir-Klinge*, *Dreifach-Schuss*, *Krit-Explosion*, *Riesen-Schild*), mehrphasigem **3D-Endboss** (telegraphierte rote Boden-Slams & Laser-Fächer), Tresor-Münz-Explosion und End-Statistik-Screen (Schaden, Heilung, Kills).

### Schritt 11: Neon Swarm Overhaul (Multiplayer-Level-Up-Fix, Arena-Design, Trümmer & Sound-Juice)
- **Multiplayer-Level-Up-Sync gefixt (`src/games/neon-swarm/NeonSwarmGame.ts`)**:
  - Host sendet explizites `SWARM_LEVELUP` beim Erreichen eines neuen Levels und `SWARM_RESUME` sobald alle verbundenen Spieler eine Karte gewählt haben (oder der 15-Sekunden-Auto-Resume-Countdown abläuft).
  - Clients schließen das Overlay garantiert bei `SWARM_RESUME` sowie zusätzlich über einen Zustandswechsel-Fallback (`pausedForLevelUp: true → false`), sodass Spieler 2+ nie wieder im „Warte auf Mitspieler“-Screen hängen bleiben.
- **Balancing & Taktisches Map-Design**:
  - Kürzere Start-Reichweite (`9.5 m`) und moderatere Start-Feuerrate (`0.72 s`), sodass Spieler aktiv kiten, ausweichen und XP-Kristalle einsammeln müssen.
  - Neue Upgrade-Karten im Pool: **Reichweite (+25 %)**, **Projektil-Tempo**, **Durchschlag (Pierce)**, **Feuerrate**, **Bewegungstempo** und **Magnet-Radius** zusätzlich zu Multi-Shot, Orbit-Sägen, Kettenblitz, Drohne und Schaden.
  - Strukturierte Cyber-Arena mit **4 Energie-Säulen** & **4 taktischen Barrikaden** (Kollisions- & Umgehungslogik für Spieler, Gegner und Projektile), **4 Speed-Pads** (`+55 %` Tempo für 2,2 s) und **8 regenerierenden Explosiv-Fässern** mit Kettenreaktions-AoE-Detonation.
- **Persistent Debris, Mini-Bosse & Web-Audio-Wucht (`src/core/SoundManager.ts`, `NeonSwarmGame.ts`)**:
  - Besiegte Gegner zerspringen in springende **3D-Voxel-Trümmer** und leuchtende **Energie-Bodenflecken**, die 5,5–8 Sekunden liegen bleiben und anschließend langsam verblassen/versinken.
  - **Mini-Boss-Spawns** (bei 88 s, 53 s & 18 s Restzeit) mit filmischem Alarm-Horn (`playBossHorn`), Camera-Shake, `0.09 s` Hit-Stop & tiefem Sub-Boom (`playBossKillBoom`) beim Kill sowie XP-Kristall-Regen.
  - Neue Sound-Effekte in `SoundManager.ts`: knackige Pitch-variierte Treffer-Crunches (`playSwarmHit`), Sub-Bass-Pops (`playSwarmPop`), steigende kristalline XP-Pling-Tonleiter (`playXpPling`), Dash-Schockwelle (`playDashShockwave`) inkl. expandierendem 3D-Schockwellenring & Knockback.

### Schritt 12: Neon Swarm 3D-Waffen & Sog-XP + Vault Raiders Action-RPG-Großausbau
- **Neon Swarm Polish (`src/games/neon-swarm/NeonSwarmGame.ts`)**:
  - **Sichtbare 3D-Waffen**: Plasma-Blaster mit Rückstoß direkt in der Spieler-Hand, detaillierte rotierende Energie-Sägen und schwebende Kampf-Drohnen mit Geschützen.
  - **Leuchtgrüne Sog-XP-Kristalle**: Pulsierende, hellgrüne Energie-Kristalle mit Licht-Aura, die beim Einsammeln in einer beschleunigten Bogenbahn mit leuchtender Spur direkt in den Spieler hineingesaugt werden.
- **Vault Raiders Action-RPG Overhaul (`src/games/vault-raiders/VaultRaidersGame.ts`, `VaultVisuals.ts`, `VaultDungeonGen.ts`, `VaultRpgStore.ts`)**:
  - **Gemeinsame Multiplayer-Klassenlobby**: Öffnet sich gleichzeitig für alle verbundenen Spieler (`VR_LOBBY_PICK`, `VR_LOBBY_SYNC`, `VR_ENTER_BASE`) mit Echtzeit-Klassenanzeige und „Bereit“-Status.
  - **Detailreiche PBR-Grafik & animierte Klassen-Waffen**: Prozedurale `CanvasTexture`-Normal/Bump-Karten für Steinböden, Runen-Wände & Metall, flackernde Fackeln, **Vanguard** (Breitschwert-Schwung + Energieschild mit Ausdauer-Balken), **Arcanist** (Arkangewehr mit Mündungsfeuer, 18er-Magazin & `[R]`-Nachlade-Animation), **Tech-Medic** (Nano-Stab + Heil-Verbindungsstrahl & Partikel).
  - **4 Fähigkeiten pro Klasse (`1`–`4` Skill-Bar mit Cooldowns)**: Vanguard (*Wirbelsturm, Schild-Ansturm, Kriegsschrei, Meteor-Sprung*), Arcanist (*Rail-Schuss, Arkane Nova, Orbit-Geschützturm, Orbit-Laser*), Tech-Medic (*Heil-Granate, Schild-Kuppel, Nano-Stim, Überladungs-Strahl*).
  - **Souls/Diablo-Style Lebensbalken**: Verzögerter weißer Ghost-Schadensbalken (`0,6 s` Hold + weiches Schrumpfen) über allen Spielern sowie über Gegnern ab dem ersten Treffer; neue RPG-SFX in `SoundManager.ts`.
  - **3D-Abenteurer-Base, Crafting & Prozedurale Dungeons**: Interaktive Base mit **Schmiede** (Waffen-/Rüstungs-/Relikt-Upgrades `+1..+5` inkl. Live-3D-Optik-Änderung am Helden via `VR_GEAR_SYNC`), **Trainings-Dummy**, **Loot-Truhe** und **Missions-Terminal** (Story-Dungeons I–III + prozeduraler Endlos-Dungeon). Dauerhafte slot-basierte Speicherung in `localStorage` + `SYNC_RPG_DATA` über `HostBridge`.

### Schritt 13: Neon Swarm Aggro/Aim/Survival + Vault Raiders VFX-Sync, Biomes, Multi-Bosse & 3D-Loot
- **Neon Swarm Multiplayer & Survival (`src/games/neon-swarm/NeonSwarmGame.ts`)**:
  - **Aggro auf alle Spieler**: Gegner verfolgen kontinuierlich den nächstgelegenen lebenden Spieler und wechseln bei Treffern die Aggro dynamisch auf den Angreifer.
  - **Unabhängige Aim-Rotation**: Avatar-Mesh und gehaltene Waffe drehen sich visuell Richtung aktuelles Schussziel (bzw. Laufrichtung), ohne die WASD-Bewegung zu beeinflussen.
  - **Spieler-HP-Balken, Treffer-Feedback & Survival-Upgrades**: Lebensbalken über jedem Spieler-Avatar, roter Treffer-Impuls + Screen-Vignette/Shake bei eigenem Schaden sowie 4 neue Upgrade-Karten (*Max HP +30 %*, *HP-Regeneration*, *Rüstung -15 %*, *Lebensraub*).
- **Vault Raiders Multiplayer-VFX, Biomes, Multi-Boss-Dungeons & 3D-Boden-Loot (`VaultRaidersGame.ts`, `VaultDungeonGen.ts`, `VaultVisuals.ts`)**:
  - **Vollständiger VFX- & Popup-Sync**: Alle Skill-Effekte (`VR_SKILL_VFX`) und Schadens-/Heilungszahlen (`VR_DAMAGE_POPUP`) werden in Echtzeit an alle Clients übertragen.
  - **Medic-3D-Animationen & Hover-Skill-Tooltips**: Fliegende Heil-Granate mit pulsierender Heil-Zone, Hexagon-Gitter-Schildkuppel, aufsteigende grüne `+`-Heilpartikel sowie detaillierte Hover-Tooltips mit skalierten Stats & Cooldowns an der Skill-Bar.
  - **5 Biomes, 3 Boss-Archetypen & wählbare Schwierigkeit**: *Lava-Schmiede*, *Eis-Katakomben*, *Cyber-Tempel*, *Gift-Kanalisation* & *Obsidian-Zitadelle*; Bosse *Vulkan-Koloss* (Meteoriten/Schockwellen), *Arkan-Archon* (Minions/rotierende Laser) & *Schild-Souverän* (Gold-Schild-Phase/Ansturm); Schwierigkeitswahl (*Normal*, *Schwer*, *Alptraum*, *Inferno*) am Terminal.
  - **Prozedurale 4-Raum-Dungeons & Diablo-Style 3D-Loot**: Zufällige Raumformen (Brücken, Kreuzungen, Schatz-Nischen) mit 2 Boss-Kammern pro Endlos-Run sowie leuchtende 3D-Boden-Loot-Säulen (`+Eisenerz`, `+Arkansplitter`, `+Boss-Kern`, `+Coins`) zum Aufsammeln.

### Schritt 14: Neon Swarm Damage-Batch-Sync, großer Cosmetics- & Lobby-Skills-Shop + Finaler Produktions-Build
- **Neon Swarm Damage-Popup-Sync (`src/games/neon-swarm/NeonSwarmGame.ts`)**:
  - Alle Schadens-, Crit- & Kill-Burst-Events werden pro Frame gebatcht per `SWARM_DAMAGE_POPUP` vom Host an alle Clients gesendet — Echtzeit-Schadenszahlen für alle Spieler ohne Netzwerk-Spam.
- **Großer 3D-Cosmetics- & Lobby-Skills-Shop (`src/core/EconomyStore.ts`, `src/core/AvatarBuilder.ts`, `src/hub/LobbyScene.ts`)**:
  - **Angezogene Langzeit-Preise** (250–450 Coins Einsteiger, 650–1.350 Coins Selten/Episch, 1.600–2.400 Coins Legendär).
  - **22 prozedurale 3D-Cosmetics**:
    - *Rücken & Capes (7)*: Roter Helden-Umhang, Cyber-Neon-Cape, Holo-Rucksack, Königs-Mantel, Schatten-Schleier, Turbo-Jetpack, Drachenflügel.
    - *Kopfbedeckungen (8)*: Neon-Kopfhörer, Propeller-Mütze, Cyber-Visor-Antenne, Wikinger-Helm, Teufelshörner, Zauberer-Hut, Heiligenschein, Gold-Krone.
    - *Lauf-Trails (7)*: Eis-Kristalle, Feuer-Spur, Neon-Blitze, Schatten-Rauch, Matrix-Code, Regenbogen-Partikel, Gold-Münzen-Spur.
  - **Lobby-Skills (Bewegungs-Upgrades)**: Standardmäßig läuft man in der Lobby normal; im Shop dauerhaft freischaltbar sind **Lobby-Sprung (`Leertaste`, 300 Coins)** und **Lobby-Sprint (`Shift` mit Staub-Partikeln, 450 Coins)** – gespeichert in `localStorage` & synchronisiert über `SYNC_ECONOMY`.
- **Finaler Produktions-Build (`dist/`)**:
  - `tsc && vite build` fehlerfrei abgeschlossen; relative Pfade (`./`) in `dist/index.html` verifiziert für direkte `<iframe>`-Einbettung in **TafelVoice**.

### Schritt 15: WebRTC-Sync-Stabilisierung, Anti-Jitter-Interpolation & große NPC-Sprechblasen
- **Embedded-Sync & Reset-Fix (`src/core/HostBridge.ts`, `src/core/GameManager.ts`)**:
  - Doppeltes `INIT_SESSION` auf derselben Session wird ignoriert; `PLAYERS_UPDATE` emittiert `onSessionChange` nur noch bei echten Roster-/Host-Änderungen (keine Mid-Game-Resets mehr durch Voice-Activity-/Stats-Re-Renders aus TafelVoice).
  - `GameManager` sendet `CORE_REQUEST_SYNC` nur noch aus der Lobby und ignoriert redundante `CORE_SWITCH_SCENE`-Pakete für bereits laufende Szenen.
  - Veraltete/out-of-order `*_STATE`-Pakete werden anhand ihres Timestamps verworfen.
- **Anti-Jitter-Interpolation (`smoothNetLerp` in `HostBridge.ts` + alle 8 Spiele & `LobbyScene.ts`)**:
  - Einheitliche frametime-unabhängige Interpolation (~`0.28` bei 60 FPS, geklemmt auf `0.18–0.35`) für alle Remote-Spieler, Bälle, Pucks, Meteoriten und Gegner beseitigt WebRTC-Zittern.
- **Größere NPC-Sprechblasen (`src/hub/LobbyScene.ts`)**:
  - Deutlich größere, kontrastreichere 3D-Sprechblasen (`1024×360` Canvas, `38px`/`36px` Schrift, Glow-Rahmen, `9.4 × 3.3` Sprite-Skala, `6.5 m` Auslöse-Distanz).
- **Globaler Sound-Sync (`src/core/SoundManager.ts`, `src/main.ts`)**:
  - Alle 27 Gameplay-Soundeffekte werden vom Host automatisch pro Frame gebatcht & dedupliziert als `PLAY_SOUND` über `HostBridge` an alle Clients gesendet (inkl. 40 ms Empfänger-Deduplizierung), sodass jeder Spieler in allen 8 Spielen Treffer-, Waffen-, Sammel-, Tor- und Kollisionssounds hört.
- **Anti-Rubberbanding & Tickrate-Optimierung (alle 8 Spiele)**:
  - Feste Host-Tickrate von **22 Hz** für *Neon Swarm* & *Vault Raiders* (inkl. Rundung aller Positionen/Werte auf 2 Nachkommastellen) und **25 Hz** für die übrigen 6 Spiele, kombiniert mit 64 KB `bufferedAmount`-Backpressure in TafelVoice.

### Schritt 16: Gameplay-Polish für Fragile Express, Gravity Tether, Turbo Ball & Neon Swarm (`v1.7.2`)
- **Fragile Express (`src/games/fragile-express/FragileExpressGame.ts`)**:
  - Reibung auf `1.2`, Winkel-Dämpfung auf `0.85` erhöht und Schwerpunkt von Kristall-Turm (Stage 2), Plasma-Kern (Stage 3) und Riesen-Burger (Stage 4) deutlich tiefer & breiter an der Basis ausgelegt.
- **Gravity Tether (`src/games/gravity-tether/GravityTetherGame.ts`)**:
  - Maximale Federkraft des Seils auf `42 N` geklemmt + Maximalgeschwindigkeit auf `18 m/s` begrenzt (kein Wegkatapultieren mehr).
  - Magnet-Anker setzt `linearDamping`/`angularDamping` auf `0.98`, friert horizontale Drift ein und ignoriert Seilzug auf verankerten Spielern.
  - Großzügige Ziel-Zone löst bei Ankunft aller lebenden Spieler sofort Sieges-Fanfare, 4-farbigen Konfetti-Burst und Coin-Belohnung aus.
- **Turbo Ball (`src/games/turbo-ball/TurboBallGame.ts`, `src/core/SoundManager.ts`)**:
  - Stadion um ~55 % vergrößert (`ARENA_HALF_W = 28`, `ARENA_HALF_L = 40`, `GOAL_HALF_W = 7.2`, skalierte Boost-Pads).
  - Kontinuierlicher geschwindigkeitsabhängiger Motorsound (`setCarEngine`), Reifenquietschen (`playTireDrift`) sowie sattere Boost- und Kick-Sounds.
  - Mehrstufige Tor-Explosion mit expandierendem 3D-Schockwellenring, `lastTouchedByPlayerId`-Tracking, `3.0 s` Zeitlupe (`0.25×`) und dynamischem Kamera-Zoom auf das Auto des Torschützen inkl. Banner `TOR VON [NAME]!` (synchronisiert an alle Clients).
- **Neon Swarm (`src/games/neon-swarm/NeonSwarmGame.ts`, `src/core/SoundManager.ts`)**:
  - Eigene, global synchronisierte Waffen-Sounds für alle 4 Waffen: `playSwarmBlaster`, `playSwarmBladeSlice`, `playSwarmLightning` und `playSwarmDroneShot`.

### Schritt 17: Fragile Express Plattform-Vielfalt, Turbo Ball 4-Rad-Fahrwerk & 360°-Dash, Air Hockey Stick-to-Mouse/Bumper/Power-Ups & Adaptive Hintergrundmusik (`v1.7.3`)
- **Fragile Express (`src/games/fragile-express/FragileExpressGame.ts`)**:
  - Alle Windzonen & Windkräfte vollständig entfernt.
  - Neue faire Plattform-Vielfalt über alle 4 Stages: schmale Balance-Stege (`4.6–4.8 m`), bewegliche Plattformen und verschwindende **Bröckel-Plattformen** (`isCrumbling`, blinken orange→rot, verschwinden nach ~2,5–2,8 s, respawnen nach 3,5 s, vollständig an Clients synchronisiert).
- **Turbo Ball (`src/games/turbo-ball/TurboBallGame.ts`, `src/core/SoundManager.ts`)**:
  - **Echter 4-Gang-Motorsound** (`setCarEngine`) inkl. Fix für Client-Geschwindigkeitsmessung, Drehzahl-Kurve, Gangwechsel und Gas-/Boost-Revving.
  - **Anti-Stacking-Physik**: Autos bleiben beim Aufeinanderspringen nicht mehr stecken, sondern werden sauber seitlich getrennt.
  - **Doppelsprung & 360°-Air-Dash**: `Space` in der Luft ohne Richtung = Doppelsprung; `Space` + `WASD` = 360°-Richtungs-Dash mit 3D-Flip-Animation, Partikeln & Schockwellen-Sound.
  - **Dynamisches 4-Rad-Fahrwerk**: Alle 4 Räder (`FL`, `RL`, `FR`, `RR`) einzeln mit Feder-Dämpfer-Physik simuliert (Einknicken beim Landen, Heck-Squat beim Boosten, Seitenneigung in Kurven, sichtbarer Vorderrad-Lenkeinschlag).
- **Neon Air Hockey (`src/games/air-hockey/AirHockeyGame.ts`)**:
  - **Stick-to-Mouse-Steuerung**: Schläger klebt 1:1 an der Maus (hohes Geschwindigkeits-Cap `48 u/s`) inkl. Zero-Lag Client-Side Prediction für Nicht-Host-Spieler.
  - **4 Pinball-Ecken-Bumper**: Leuchtende Bumper in allen 4 Ecken schießen den Puck aktiv zurück ins Spielfeld.
  - **3 neue Chaos-Power-Ups** (jetzt 7 gesamt): `obstacles` (3 rotierende Mittelfeld-Bumper-Säulen), `wide-arena` (+38 % breiteres Spielfeld mit live mitwachsenden Banden) und `tiny-enemy` (schrumpft gegnerische Schläger).
- **Adaptive Hintergrundmusik (`src/core/SoundManager.ts`, `src/core/GameManager.ts`)**:
  - Prozedurale Web-Audio-Synthwave-/Arcade-Musik mit 3 automatischen Stimmungen (*Lobby*, *Action*, *RPG*) und eigenem **`🎵` Musik-Lautstärkeregler + Mute-Button** in der Topbar (getrennt von `🔊` Effekten, in `localStorage` gespeichert).

### Schritt 18: Zentrale 3D-Grafik-Pipeline — Post-Processing Bloom, HDRI-Reflexionen & PBR-Materialien
- **Post-Processing & HDRI-Beleuchtung (`src/core/GameManager.ts`)**:
  - Three.js `EffectComposer` mit `RenderPass` → **Selective/Threshold `UnrealBloomPass`** (`threshold: 0.85`, `strength: 0.45`, `radius: 0.4`) → `OutputPass` (ACESFilmic Tone-Mapping + sRGB) eingebaut, damit Neon-Kanten, Laser, Boost-Flammen, Münzen und Portale gestochen scharf leuchten ohne zu überstrahlen.
  - Prozedurale HDRI-Environment-Map via `PMREMGenerator` + `RoomEnvironment` (`environmentIntensity: 0.65`) sowie `PCFSoftShadowMap` und auf max. `2` gedeckeltem `devicePixelRatio` für stabile Framerates.
- **Prozedurale PBR-Materialien, Rim-Light & Avatar-Veredelung (`src/core/ProceduralUtils.ts`, `src/core/AvatarBuilder.ts`)**:
  - Gemeinsam gecachte prozedurale Canvas-PBR-Texturen (`getSharedGridNormalMap`, `getSharedGridRoughnessMap`, `getSharedAvatarNormalMap`, geschützt vor vorzeitigem Dispose beim Szenenwechsel).
  - `enhanceSceneVisuals(scene)` rüstet alle 8 Spiele und die Lobby beim Laden automatisch mit feineren Shadow-Biases, erhöhten HDRI-Reflexionen (`envMapIntensity`), Grid-Normal-/Roughness-Kacheln auf Böden/Wänden/Plattformen sowie einem kühlen Rim-Light für plastische 3D-Silhouetten auf.
  - Spieler-Avatare in `AvatarBuilder.ts` mit Mikro-Panel-Normal-Map, höherem Metallglanz und leuchtendem Akzent-Gürtel veredelt.

### Schritt 19: Vollständige Physik-Migration von `cannon-es` auf `@dimforge/rapier3d-compat` (WASM)
- **WASM-Bootstrap & Cleanup (`src/main.ts`, `src/core/ProceduralUtils.ts`, `arcade/package.json`)**:
  - `@dimforge/rapier3d-compat` installiert und `await RAPIER.init()` einmalig beim App-Start vor Lobby/Spiel-Initialisierung eingebunden.
  - `clearPhysicsWorld(world: RAPIER.World)` ruft sauber `world.free()` auf, um WASM-Speicher beim Szenenwechsel freizugeben.
  - `cannon-es` vollständig aus `arcade/package.json` entfernt (0 verbleibende Referenzen im gesamten Codebase).
- **Migrierte Physik-Module**:
  - **Fragile Express (`src/games/fragile-express/FragileExpressGame.ts`)**: `RAPIER.World` mit **120 Hz Substeps** (`timestep = 1/120`, 2 Substeps pro 60 Hz Tick), `kinematicPositionBased` Trageplatte, beweglichen Plattformen & Pendeln, hoher Reibung (`friction: 1.2`, `CoefficientCombineRule.Max`), minimaler Restitution (`0.01`), tiefen Schwerpunkten und `collider.setEnabled(...)` für bröckelnde Plattformen — Fracht-Türme stehen dadurch absolut stabil.
  - **Gravity Tether (`src/games/gravity-tether/GravityTetherGame.ts`)**: Gedämpfte Rapier-Feder-Gelenke (`RAPIER.JointData.spring`) mit gedeckelter Maximalkraft & Geschwindigkeits-Cap (`18 m/s`) sowie echter `RAPIER.RigidBodyType.Fixed`-Umschaltung beim aktiven Magnet-Anker für felsenfesten Halt auf Plattformen.
  - **Turbo Ball (`src/games/turbo-ball/TurboBallGame.ts`)**: Stadion-Kollider (inkl. 45°-Wand-Rampen), Ball (`ColliderDesc.ball`, `restitution: 0.82`) und Buggys (`RigidBodyDesc.dynamic().lockRotations()`, `friction: 0.0` mit `CoefficientCombineRule.Min`) komplett auf Rapier umgestellt.
  - *(Hinweis: `Neon Air Hockey`, `Orbit Defense`, `Vault Raiders`, `Neon Swarm`, `Radar Navigator` und `LobbyScene` nutzen bereits leichtgewichtige eigene 3D-Mathematik ohne externe Physik-Engine.)*

---

## `HostBridge` postMessage-Schnittstelle (für TafelVoice-Integration)

Alle Nachrichten laufen im Embedded-Modus über `window.postMessage({ type, payload }, '*')`:

| Message-Typ | Richtung | Zweck / Payload |
| :--- | :--- | :--- |
| `TAFEL_ARCADE_READY` | Arcade → Host | Signalisiert TafelVoice, dass das iframe bereit ist und auf `INIT_SESSION` wartet. |
| `INIT_SESSION` | Host → Arcade | Initialisiert `localPlayer`, `players[]`, `hostId`, `roomId` sowie optionale gespeicherte `economy`-Daten aus Supabase. |
| `PLAYERS_UPDATE` | Host → Arcade | Aktualisiert die verbundene Spielerliste (`players[]`) und ggf. neuen `hostId` bei Join/Leave. |
| `NET_SEND` | Arcade → Host | Sendet ein `NetworkPacket` (`{ type, senderId, targetId?, payload, timestamp }`) über den WebRTC-DataChannel an Peers. |
| `NET_RECEIVE` | Host → Arcade | Liefert ein über WebRTC empfangenes `NetworkPacket` zurück an die Arcade-Engine. |
| `GAME_SCORE` | Arcade → Host | Meldet Rundenabschluss (`gameId`, `scores`, `winnerIds`, `completed`, `meta`) für Leaderboards/Statistiken. |
| `SYNC_ECONOMY` | Arcade → Host | Übermittelt aktualisierte `coins`, `ownedCosmetics` (inkl. Lobby-Skills), `equippedCosmetics`, `appearance` & `nickname` für Supabase. |
| `SYNC_RPG_DATA` | Arcade → Host | Übermittelt dauerhafte Vault-Raiders-RPG-Daten (`level`, `xp`, `materials`, `equipment`, `completedStories`, `endlessBestDepth`) für Supabase. |

---

## Wichtige Dateien & Schnittstellen

| Datei | Zweck / Schnittstelle |
| :--- | :--- |
| `vite.config.ts` | Relative Build-Pfade (`base: './'`) für iframe-Integration |
| `src/core/HostBridge.ts` | `PlayerProfile`, `AvatarAppearance`, `EquippedCosmetics`, Slot-Persistenz, `SYNC_ECONOMY`, `SYNC_RPG_DATA` |
| `src/core/EconomyStore.ts` | `TafelCoins`, `COSMETIC_ITEMS` (Umhänge, Hüte, Trails), pro-Tab `localStorage`-Persistenz |
| `src/core/SoundManager.ts` | Zentraler Web-Audio-Synthesizer (UI, alle 8 Module, Swarm- & RPG-Kampf/Schmiede-SFX, Mute/Volume) |
| `src/core/AvatarBuilder.ts` | Wiederverwendbarer 3D-Avatar-Builder (`buildAvatarRig`, `animateAvatarRig`, `TrailParticleSystem`) |
| `src/ui/CharacterEditorOverlay.ts` | 3D-Charakter-Editor mit Live-Vorschau beim Start & in der Lobby |
| `src/core/GameManager.ts` | `IMinigame`, `MinigameContext`, `RoleSelectionConfig` (`single-limited`, `team-split`, `class-pick`), Shake & Partikel |
| `src/ui/RouletteOverlay.ts` | Wiederverwendbares „Case Opening“-Glücksrad mit wuchtigem Sound-Impact & 3 s Countdown |
| `src/core/ProceduralUtils.ts` | `disposeObject3D`, `clearThreeScene`, `clearPhysicsWorld`, `createNameplateSprite`, `createStarfield` |
| `src/hub/LobbyScene.ts` | Große 8-Portal Cyber-Lobby mit Spielerzahl-Badges, 2 Flügeln, Deko, 4 NPCs & 3D-Cosmetics-Shop |
| `src/games/gravity-tether/GravityTetherGame.ts` | Modul 1: Elastische Seil-Physik (`GT_INPUT`, `GT_STATE`, `GT_RESTART`) |
| `src/games/radar-navigator/RadarNavigatorGame.ts` | Modul 2: Asymmetrischer 3D-Tunnel-Flug & Top-Down-Sonar (`RN_STATE`, `RN_PING`, `RN_PILOT_INPUT`) |
| `src/games/fragile-express/FragileExpressGame.ts` | Modul 3: Kinematische 2-Arm-Tragemechanik & 4 Fracht-Stages (`FE_INPUT`, `FE_STATE`, `FE_STAGE_REWARD`) |
| `src/games/orbit-defense/OrbitDefenseGame.ts` | Modul 4: 360°-Planetenschutz mit Mauskamera, Radar & Traktorstrahl (`OD_INPUT`, `OD_STATE`, `OD_WAVE_REWARD`) |
| `src/games/turbo-ball/TurboBallGame.ts` | Modul 5: 3D Auto-Fußball mit Arcade-Fahrphysik & Rampen-Stadion (`TB_INPUT`, `TB_STATE`, `TB_RESTART`) |
| `src/games/air-hockey/AirHockeyGame.ts` | Modul 6: 3D Neon Air Hockey mit Chaos Power-Up-Orbs & Debounce (`AH_INPUT`, `AH_STATE`, `AH_RESTART`) |
| `src/games/neon-swarm/NeonSwarmGame.ts` | Modul 7: Coop-Horde-Survival mit 3D-Waffen, Sog-XP, Arena-Deckung & Bossen (`NS_INPUT`, `NS_STATE`, `SWARM_LEVELUP`, `SWARM_RESUME`) |
| `src/games/vault-raiders/VaultRaidersGame.ts` | Modul 8: Coop Action-RPG mit Klassenlobby, Hub-Base, Crafting, 4 Skills, Souls-HP & Endlos-Dungeons (`VR_LOBBY_*`, `VR_GEAR_SYNC`, `VR_STATE`) |
| `src/games/vault-raiders/VaultRpgStore.ts` | Permanente RPG-Progression (Level, XP, Materialien, Ausrüstung `+0..+5`, `SYNC_RPG_DATA`) |
| `src/games/vault-raiders/VaultVisuals.ts` | Prozedurale PBR-Texturen, Klassen-Waffen/Rüstungs-Tiers, Gegner-Meshes & `SoulsHealthBar` |
| `src/games/vault-raiders/VaultDungeonGen.ts` | Story-Dungeons I–III & prozeduraler Endlos-Dungeon-Generator |
| `src/main.ts` | Bootstrap, `EconomyStore`, `SoundManager` & Registrierung aller 8 spielbaren Module |

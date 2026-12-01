# TafelVoice — Projekt-Log & Release-Dokumentation

Ressourcenschonende serverless Tauri v2 Desktop-App für Voice-Chat (48 kHz Opus Stereo), Webcam/Screensharing (PeerJS/WebRTC Mesh), Gruppen/DMs (Supabase) und integriertes 3D-Coop-Minigame-Hub (**TafelArcade**).

---

## Aktueller Stand — Release `v1.7.3`

### Neue Features & Gameplay-Upgrades in `v1.7.3`
- **Adaptive Hintergrundmusik & eigener Musik-Regler (`arcade/src/core/SoundManager.ts`, `GameManager.ts`)**:
  - Prozedurale Web-Audio-Synthwave-/Arcade-Musik (Lobby, Action, RPG) mit eigenem `🎵` Musik-Lautstärkeregler & Mute-Button getrennt von den Effekten in der Topbar.
- **Fragile Express**: Windzonen komplett entfernt; stattdessen schmale Balance-Stege, bewegliche Plattformen und zeitgesteuerte Bröckel-Plattformen (mit Client-Sync).
- **Turbo Ball**: Dynamisches 4-Rad-Federungs-Fahrwerk mit Lenkeinschlag & Kurvenneigung, Doppelsprung & 360°-Air-Dash (inkl. 3D-Flip), Anti-Stacking gegen Aufeinander-Steckenbleiben sowie echter dynamischer 4-Gang-Motorsound auf Host & Client.
- **Neon Air Hockey**: Direktes „Stick-to-Mouse“-Gefühl (inkl. Client-Side Prediction), 4 Pinball-Ecken-Bumper sowie 3 neue Chaos-Power-Ups (*Bumper-Hindernisse*, *Breiteres Spielfeld*, *Mini-Gegner*).

### Features & Fixes aus `v1.7.2`
- **Globaler Multiplayer-Sound-Sync (`arcade/src/core/SoundManager.ts`, `arcade/src/main.ts`)**:
  - `SoundManager` ist direkt an `HostBridge` gekoppelt und synchronisiert alle Gameplay-Soundeffekte über gebatchte `PLAY_SOUND`-Pakete pro Frame (inkl. Sender- & Empfänger-Deduplizierung, damit nichts doppelt knallt) an alle Clients — in allen 8 Spielen.
- **WebRTC-Rubberbanding-Fix & Backpressure (`src/lib/roomManager.ts`, alle 8 Spiele)**:
  - Host-Tickrates auf feste **22 Hz** (Neon Swarm, Vault Raiders) bzw. **25 Hz** (übrige 6 Spiele) gedrosselt und Koordinaten/Werte auf 2 Nachkommastellen gerundet.
  - `TafelRoomManager.sendArcadePacket` prüft vor dem Senden `dataChannel.bufferedAmount`: Liegt der Puffer über **64 KB**, werden nicht-kritische Position-Ticks (`*_STATE`, `*_INPUT`, `LOBBY_AVATAR_STATE`) übersprungen statt aufgestaut.
- **Vergrößerbares Webcam Bild-in-Bild (PiP) im Arcade-Modus (`src/components/TafelArcadePanel.tsx`, `src/components/CallPipOverlay.tsx`)**:
  - Nutzt nun exakt dieselbe `CallPipOverlay`-Komponente wie beim Wechsel in den Text-Chat (Drag-and-Drop, Ecke-Ziehen-Resize 320–920 px, Expand/Shrink-Button, Minimieren & Mute-Controls; `iframe` schaltet während Drag/Resize `pointer-events` aus).
- **Gameplay-Overhaul (`Fragile Express`, `Gravity Tether`, `Turbo Ball`, `Neon Swarm`)**:
  - Stabilisierte Fracht ab Stage 2 in *Fragile Express*, geklemmte Seil-Physik/Anker-Halt/Sofort-Ziel in *Gravity Tether*, +55 % größeres Stadion + Motorsounds + 3 s Slow-Motion-Tor-Zoom in *Turbo Ball* sowie eigene synchronisierte Waffensounds für alle 4 Waffen in *Neon Swarm*.

### Hotfixes & Verbesserungen in `v1.7.1`
- **Desktop-Shortcut-, Installer- & Taskleisten-Icon (`src-tauri/build.rs`, `src-tauri/src/lib.rs`, `src-tauri/tauri.conf.json`)**:
  - `cargo:rerun-if-changed=icons/icon.ico` (+ PNGs) in `build.rs` ergänzt, damit das Windows-EXE-Resource-Icon auch bei aktivem Rust-Cache zuverlässig neu kompiliert wird.
  - `installerIcon: "icons/icon.ico"` in `tauri.conf.json` (`bundle.windows.nsis`) gesetzt und `window.set_icon(icon)` beim App-Start in `lib.rs` erzwungen.
- **„Was ist neu“-Popup**: `v1.7.1`-Release-Eintrag mit allen Hotfix-Highlights in `src/data/changelog.ts` ergänzt.
- **Kritischer WebRTC-Sync-, Zitter- & Reset-Fix (`TafelArcadePanel.tsx`, `roomManager.ts`, `HostBridge.ts`, `GameManager.ts`)**:
  - **Kein Echo & deterministischer Single-Host**: `sendArcadePacket` und `onArcadePacket` blockieren jedes Selbst-Echo; der Arcade-Host wird deterministisch über die alphabetisch kleinste sortierte Teilnehmer-ID gewählt, sodass immer exakt ein Client `isHost: true` erhält.
  - **`INIT_SESSION` strikt einmalig & entkoppeltes `PLAYERS_UPDATE`**: `INIT_SESSION` wird pro `iframe`-Mount garantiert nur einmal gesendet; `PLAYERS_UPDATE` wird über eine stabile Roster-Signatur (`hostId + IDs/Namen`) entkoppelt, sodass 100 ms-VAD-/Speaking-Updates oder WebRTC-Stats-Ticks niemals mehr `PLAYERS_UPDATE` / `CORE_REQUEST_SYNC` / Szenen-Resets während laufender Spiele auslösen.
  - **Anti-Jitter-Interpolation**: `HostBridge.ts` verwirft veraltete/out-of-order `*_STATE`-Pakete und stellt `smoothNetLerp(dt)` (0,28 pro 60 Hz-Frame, geklemmt auf `0,18–0,35`) für alle 8 Minigames sowie die 3D-Lobby bereit.
- **NPC-Sprechblasen in der 3D-Lobby (`arcade/src/hub/LobbyScene.ts`)**:
  - Canvas auf `1024×360`, Schriftgrößen auf `38px`/`36px`, kontrastreiche dunkle Blase mit Glow-Rahmen, Sprite-Skalierung auf `9.4 × 3.3` (~1,8× größer) und Auslöse-Distanz auf `6.5` erhöht.
- **Webcam Bild-in-Bild (PiP) im Arcade-Modus (`src/components/TafelArcadePanel.tsx`)**:
  - Sobald mindestens ein Call-Teilnehmer (Remote oder lokal) die Kamera aktiviert hat, erscheint über dem Arcade-`iframe` (`z-30`) ein kompaktes, per Drag verschiebbares & einklappbares PiP-Webcam-Fenster mit Speaking-Ring und Mute-Indikator.

---

### 1. TafelArcade 3D-Minigame-Hub Integration
- **Quellcode & Build-Ausgabe**:
  - Das eigenständige 3D-Framework (Vite + TypeScript + Three.js + cannon-es) liegt in `./arcade/`.
  - `./arcade/vite.config.ts` kompiliert mit `base: './'` und `emptyOutDir: true` direkt nach `../public/arcade/`.
  - Beim Haupt-Build kopiert Vite `public/arcade/` automatisch nach `dist/arcade/`, sodass die Tauri-Desktop-App das Arcade-Bundle vollständig offline/lokal per `<iframe src="./arcade/index.html" />` lädt.
- **In-Call UI (`src/components/TafelArcadePanel.tsx`, `src/components/VoiceStageView.tsx`)**:
  - Prominenter **„Arcade“**-Button in der Call-Steuerungsleiste.
  - Großflächiges Split-Panel im Stage-Bereich (Audio-/Video-Controls, Chat- & Teilnehmer-Drawer bleiben aktiv).
  - **Minimieren-Funktion**: Das `iframe` bleibt im Hintergrund gemountet, sodass man kurz zu Webcams/Screenshare wechseln und nahtlos zurückkehren kann.
  - **8 spielbare 3D-Multiplayer-Games**: *Gravity Tether*, *Radar Navigator*, *Fragile Express*, *Orbit Defense*, *Turbo Ball*, *Neon Air Hockey*, *Neon Swarm* & *Vault Raiders*.
- **WebRTC / PeerJS DataChannel-Tunnel (`src/lib/roomManager.ts`)**:
  - `TafelRoomManager` bietet `sendArcadePacket(payload)` und `onArcadePacket(listener)`.
  - Ausgehende `NET_SEND`-Events aus dem `iframe` werden als `{ __tafelArcade: true, payload }` über alle offenen PeerJS-DataConnections im Call getunnelt.
  - Eingehende `{ __tafelArcade: true }`-Pakete werden direkt als `{ type: 'NET_RECEIVE', payload }` an `iframe.contentWindow.postMessage(...)` weitergeleitet.
  - Live-Session-Synchronisation via `TAFEL_ARCADE_READY` → `INIT_SESSION` (inkl. Host-Wahl: Raum-Ersteller bzw. alphabetisch kleinste Peer-ID) und `PLAYERS_UPDATE` bei Join/Leave.
- **Supabase Cloud-Persistenz (`src/lib/arcadeSync.ts`)**:
  - Nutzt die Tabelle `arcade_profiles` (`user_id`, `coins`, `appearance`, `unlocked_cosmetics`, `rpg_progress`).
  - `loadOrCreateArcadeProfile(userId)` lädt das Profil des eingeloggten Users oder legt es automatisch mit **100 Starter-Coins** an.
  - `SYNC_ECONOMY`-Events speichern `coins`, `appearance` (inkl. `equippedCosmetics`) und `unlocked_cosmetics` sofort in Supabase.
  - `SYNC_RPG_DATA`-Events speichern den dauerhaften *Vault Raiders*-Fortschritt in `rpg_progress` (und werden beim nächsten Start über `INIT_SESSION` wiederhergestellt).

### 2. Neues App-Icon
- Quelle: `TafelVoice App Icon.jpg` im Projekt-Root.
- Über `npm run tauri icon "TafelVoice App Icon.jpg"` wurden alle Desktop-, Installer- und Mobile-Icon-Formate (`.ico`, `.icns`, `.png`, Appx, iOS, Android) in `src-tauri/icons/` neu generiert.
- Zusätzlich als Web-/UI-Logo nach `public/favicon.ico`, `public/logo.png` und `public/icon.png` kopiert und in `index.html` eingebunden.
- `src-tauri/tauri.conf.json` verweist unter `bundle.icon` sauber auf die generierten Icons.

### 3. „Was ist neu“-Changelog-Popup (`WhatsNewModal`)
- Zentrale Changelog-Datenstruktur in `src/data/changelog.ts` (`CURRENT_APP_VERSION`, `CHANGELOG[]`, `getChangelogForVersion()`).
- UI-Modal in `src/components/WhatsNewModal.tsx`, eingebunden in `src/App.tsx`.
- Vergleicht beim App-Start die laufende Tauri-/App-Version mit `localStorage["tafelvoice:lastSeenVersion"]` und zeigt das Update-Popup automatisch einmalig nach jeder neuen Installation an.

---

## Build- & Release-Pipeline

### Lokale Entwicklung
- **TafelVoice Dev-Server**: `npm run dev` (bzw. `npm run tauri dev`)
- **TafelArcade Abhängigkeiten installieren**: `npm run arcade:install`
- **TafelArcade standalone entwickeln**: `npm run arcade:dev`
- **TafelArcade nach `public/arcade/` bauen (erzwungen)**: `npm run arcade:build`
- **Inkrementeller Produktions-Build**: `npm run build` — prüft über `scripts/build-arcade-if-needed.mjs`, ob `public/arcade/index.html` fehlt oder Dateien in `arcade/src/` (bzw. Arcade-Configs) neuer sind; unveränderte Arcade-Builds werden übersprungen (mit `FORCE_ARCADE_BUILD=1` erzwingbar).
- **Schneller Frontend-Hotfix-Build**: `npm run hotfix:build` (`tsc && vite build`, ohne Arcade-Rebuild).

### GitHub-Release & Auto-Updater
1. Neue Release-Notizen in `src/data/changelog.ts` ergänzen und `CURRENT_APP_VERSION` aktualisieren.
2. Versionsnummer konsistent erhöhen in:
   - `package.json`
   - `src-tauri/tauri.conf.json`
   - `src-tauri/Cargo.toml`
3. Test-Build ausführen: `npm run build`
4. Änderungen committen, Tag `vX.Y.Z` erstellen und pushen:
   ```bash
   git add .
   git commit -m "Release vX.Y.Z: ..."
   git tag vX.Y.Z
   git push && git push origin vX.Y.Z
   ```
5. `.github/workflows/release.yml` wird automatisch durch Tags (`v*`) ausgelöst, nutzt **NPM-Caching** (`package-lock.json` + `arcade/package-lock.json`) und **Rust-Caching** (`swatinem/rust-cache@v2` mit `workspaces: "src-tauri"`), installiert Abhängigkeiten deterministisch (`npm ci` + `npm --prefix arcade ci`), baut über `tauri-apps/tauri-action@v1` den NSIS- & MSI-Installer und lädt das Release inkl. `latest.json` (`uploadUpdaterJson: true`) für den Tauri Auto-Updater hoch.

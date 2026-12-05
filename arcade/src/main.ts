import './style.css';
import RAPIER from '@dimforge/rapier3d-compat';
import { HostBridge } from './core/HostBridge';
import { EconomyStore } from './core/EconomyStore';
import { SoundManager } from './core/SoundManager';
import { GameManager } from './core/GameManager';
import { LobbyScene } from './hub/LobbyScene';
import { GravityTetherGame } from './games/gravity-tether/GravityTetherGame';
import { RadarNavigatorGame } from './games/radar-navigator/RadarNavigatorGame';
import { FragileExpressGame } from './games/fragile-express/FragileExpressGame';
import { OrbitDefenseGame } from './games/orbit-defense/OrbitDefenseGame';
import { TurboBallGame } from './games/turbo-ball/TurboBallGame';
import { AirHockeyGame } from './games/air-hockey/AirHockeyGame';
import { NeonSwarmGame } from './games/neon-swarm/NeonSwarmGame';
import { VaultRaidersGame } from './games/vault-raiders/VaultRaidersGame';

async function bootstrap(): Promise<void> {
  await RAPIER.init();

  const canvas = document.getElementById('arcade-canvas') as HTMLCanvasElement | null;
  const uiRoot = document.getElementById('ui-root');

  if (!canvas || !uiRoot) {
    throw new Error('[TafelArcade] Missing #arcade-canvas or #ui-root in index.html');
  }

  const bridge = new HostBridge();
  const economy = new EconomyStore(bridge);
  const sound = new SoundManager(bridge);
  const manager = new GameManager(canvas, uiRoot, bridge, economy, sound);

  manager.setLobbyFactory(() => new LobbyScene());

  // ==================== WEST WING (PORTALS 1–4) ====================

  manager.registerGame({
    id: 'gravity-tether',
    title: 'Gravity Tether',
    subtitle: 'Coop-Physik · Weltraum-Parcours',
    description:
      'Rollt als verbundene Energiekugeln über schwebende Plattformen. Verankert euch magnetisch (Linksklick halten), damit eure Mitspieler über Abgründe springen & schwingen können!',
    accentColor: '#00f0ff',
    minPlayers: 2,
    maxPlayers: 4,
    locked: false,
    badge: 'MODUL 1',
    factory: () => new GravityTetherGame(),
  });

  manager.registerGame({
    id: 'radar-navigator',
    title: 'Radar Navigator',
    subtitle: 'Asymmetrisches Coop · 3D-Tunnel & Sonar',
    description:
      'Der Pilot steuert das Schiff im stockdunklen 3D-Tunnel mit kurzem Scheinwerfer, während die Radar-Operatoren per Top-Down-Sonar Minen & Energie-Zellen aufspüren.',
    accentColor: '#00ff9d',
    minPlayers: 2,
    maxPlayers: 4,
    locked: false,
    badge: 'MODUL 2',
    roleConfig: {
      mode: 'single-limited',
      title: 'Wähle deine Rolle',
      subtitle:
        'Nur ein Spieler kann das Schiff steuern — bei mehreren Interessenten entscheidet das Zufallsrad!',
      limitedRoleId: 'pilot',
      fallbackRoleId: 'navigator',
      allowAnyOption: true,
      roles: [
        {
          id: 'pilot',
          label: 'Pilot',
          maxCount: 1,
          description:
            'Steuert das 3D-Schiff im stockdunklen Tunnel mit extrem kurzem Scheinwerfer.',
          accentColor: '#00f0ff',
        },
        {
          id: 'navigator',
          label: 'Navigator',
          description:
            'Sieht das Top-Down-Sonar, feuert Scan-Pings ab und dirigiert den Piloten per Voice.',
          accentColor: '#00ff9d',
        },
      ],
    },
    factory: () => new RadarNavigatorGame(),
  });

  manager.registerGame({
    id: 'fragile-express',
    title: 'Fragile Express',
    subtitle: 'Coop-Transport · 4 Fracht-Stages',
    description:
      'Balanciert gemeinsam empfindliche Fracht (Torte, Kristalle, Plasma-Kern, Riesen-Burger) über 4 eskalierende Hindernis-Stages!',
    accentColor: '#ffb800',
    minPlayers: 2,
    maxPlayers: 4,
    locked: false,
    badge: 'MODUL 3',
    factory: () => new FragileExpressGame(),
  });

  manager.registerGame({
    id: 'orbit-defense',
    title: 'Orbit Defense',
    subtitle: '360°-Planetenschutz · Kugel-Gravitation',
    description:
      'Lauft kopfüber rund um einen schwebenden 3D-Planeten, fangt kleine Meteoriten mit dem Traktorstrahl (Linksklick) ab und schleudert sie auf Boss-Meteoriten!',
    accentColor: '#ff2e93',
    minPlayers: 1,
    maxPlayers: 4,
    locked: false,
    badge: 'MODUL 4',
    factory: () => new OrbitDefenseGame(),
  });

  // ==================== EAST WING (PORTALS 5–8) ====================

  manager.registerGame({
    id: 'turbo-ball',
    title: 'Turbo Ball',
    subtitle: '3D Auto-Fußball · Raketen-Boost',
    description:
      'Rasantes 3D-Auto-Fußball mit Raketen-Boost, Sprung-Flips und Rampen-Stadion! Team Blau vs. Team Orange oder Coop gegen KI-Bots.',
    accentColor: '#00b4ff',
    minPlayers: 1,
    maxPlayers: 4,
    locked: false,
    badge: 'MODUL 5',
    roleConfig: {
      mode: 'team-split',
      title: 'Wähle dein Team',
      subtitle:
        'Spielt gegeneinander (Blau vs. Orange) oder geht alle in ein Team für Coop gegen KI-Bots!',
      limitedRoleId: 'blue',
      fallbackRoleId: 'orange',
      allowAnyOption: true,
      roles: [
        {
          id: 'blue',
          label: 'Team Blau',
          description: 'Verteidigt das blaue Tor (+Z) und stürmt auf das orangefarbene Tor.',
          accentColor: '#00b4ff',
        },
        {
          id: 'orange',
          label: 'Team Orange',
          description: 'Verteidigt das orangefarbene Tor (-Z) und stürmt auf das blaue Tor.',
          accentColor: '#ff7b00',
        },
      ],
    },
    factory: () => new TurboBallGame(),
  });

  manager.registerGame({
    id: 'air-hockey',
    title: 'Neon Air Hockey',
    subtitle: 'High-Speed Tisch-Duell · Chaos Power-Ups',
    description:
      'Riesiger schwebender 3D-Air-Hockey-Tisch mit Maus- oder WASD-Steuerung und Chaos-Power-Up-Orbs (Multiball, Riesen-Schläger, Mini-Tor, Super-Speed)!',
    accentColor: '#00ff9d',
    minPlayers: 1,
    maxPlayers: 4,
    locked: false,
    badge: 'MODUL 6',
    factory: () => new AirHockeyGame(),
  });

  manager.registerGame({
    id: 'neon-swarm',
    title: 'Neon Swarm',
    subtitle: 'Coop-Horde-Survival · Auto-Waffen & Level-Ups',
    description:
      'Überlebt endlose Gegnerwellen mit Auto-Attack-Waffen, saugt magnetische XP-Kristalle ein und wählt bei jedem Team-Level-Up mächtige Upgrade-Karten!',
    accentColor: '#ff5e3a',
    minPlayers: 1,
    maxPlayers: 4,
    locked: false,
    badge: 'MODUL 7',
    factory: () => new NeonSwarmGame(),
  });

  manager.registerGame({
    id: 'vault-raiders',
    title: 'Vault Raiders',
    subtitle: 'Coop Action-RPG · Hub-Base, Crafting & Dungeons',
    description:
      'Wählt gemeinsam eure Klasse (Vanguard, Arcanist, Tech-Medic), schmiedet Ausrüstung in eurer 3D-Abenteurer-Base und erobert Story- & Endlos-Dungeons!',
    accentColor: '#9d5cff',
    minPlayers: 1,
    maxPlayers: 4,
    locked: false,
    badge: 'MODUL 8',
    factory: () => new VaultRaidersGame(),
  });

  manager.start();

  window.addEventListener('beforeunload', () => {
    manager.destroy();
    sound.destroy();
    economy.destroy();
    bridge.destroy();
  });
}

void bootstrap();

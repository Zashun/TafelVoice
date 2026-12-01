import * as THREE from 'three';
import type { GameCatalogEntry, IMinigame, MinigameContext } from '../core/GameManager';
import { smoothNetLerp, type NetworkPacket, type PlayerProfile } from '../core/HostBridge';
import { COSMETIC_ITEMS, type CosmeticSlot } from '../core/EconomyStore';
import {
  animateAvatarRig,
  buildAvatarRig,
  TrailParticleSystem,
  type AvatarRig,
} from '../core/AvatarBuilder';
import {
  createNameplateSprite,
  createStarfield,
  disposeObject3D,
} from '../core/ProceduralUtils';
import { RouletteOverlay, type RouletteEntry } from '../ui/RouletteOverlay';

interface LobbyAvatarStatePacket {
  x: number;
  y: number;
  z: number;
  rotY: number;
}

interface LobbyVotePacket {
  gameId: string;
}

interface LobbyVoteResolvePacket {
  winningGameId: string;
  useRoulette: boolean;
  entries: RouletteEntry[];
  seed: number;
}

interface AvatarEntity {
  id: string;
  profile: PlayerProfile;
  signature: string;
  rig: AvatarRig;
  group: THREE.Group;
  targetPos: THREE.Vector3;
  prevPos: THREE.Vector3;
  targetRotY: number;
  velY: number;
  bobPhase: number;
  trailTimer: number;
}

interface PortalStation {
  entry: GameCatalogEntry;
  position: THREE.Vector3;
  rotY: number;
  group: THREE.Group;
  floorRingMat: THREE.MeshBasicMaterial;
  signCanvas: HTMLCanvasElement;
  signTexture: THREE.CanvasTexture;
  propGroup: THREE.Group;
}

interface LobbyNpc {
  name: string;
  role: string;
  tip: string;
  basePos: THREE.Vector3;
  patrolRadius: number;
  patrolSpeed: number;
  phase: number;
  group: THREE.Group;
  headGroup: THREE.Group;
  speechSprite: THREE.Sprite;
}

const PKT_LOBBY_STATE = 'LOBBY_AVATAR_STATE';
const PKT_LOBBY_VOTE = 'LOBBY_VOTE';
const PKT_LOBBY_VOTE_RESOLVE = 'LOBBY_VOTE_RESOLVE';

const MOVE_SPEED = 9.0;
const GRAVITY = -22;
const JUMP_VELOCITY = 8.2;
const PORTAL_INTERACT_DIST = 3.6;
const SHOP_POS = new THREE.Vector3(8.5, 0, 9.2);
const SHOP_INTERACT_DIST = 4.0;
const NPC_SPEECH_DIST = 6.5;

export class LobbyScene implements IMinigame {
  public readonly id = 'lobby';
  public readonly title = 'TafelArcade Cyber-Hub';

  private ctx!: MinigameContext;
  private avatars = new Map<string, AvatarEntity>();
  private portals: PortalStation[] = [];
  private npcs: LobbyNpc[] = [];
  private votes = new Map<string, string>();

  private unsubSession: (() => void) | null = null;
  private unsubPacket: (() => void) | null = null;
  private unsubEconomy: (() => void) | null = null;

  private centerRingA: THREE.Mesh | null = null;
  private centerRingB: THREE.Mesh | null = null;
  private centerCore: THREE.Mesh | null = null;
  private shopHologram: THREE.Mesh | null = null;
  private shopFloorRingMat: THREE.MeshBasicMaterial | null = null;
  private starfield: THREE.Points | null = null;
  private trails: TrailParticleSystem | null = null;

  private elapsed = 0;
  private netSyncTimer = 0;
  private prevSpaceDown = false;
  private prevEDown = false;

  private nearPortal: PortalStation | null = null;
  private nearShop = false;
  private shopOpen = false;
  private shopTab: CosmeticSlot = 'cape';
  private shopMessage = '';
  private voteResolving = false;
  private activeRoulette: RouletteOverlay | null = null;
  private countdownTimer: number | null = null;

  public init(context: MinigameContext): void {
    this.ctx = context;
    this.elapsed = 0;
    this.netSyncTimer = 0;
    this.prevSpaceDown = false;
    this.prevEDown = false;
    this.nearPortal = null;
    this.nearShop = false;
    this.shopOpen = false;
    this.shopMessage = '';
    this.voteResolving = false;
    this.avatars.clear();
    this.portals = [];
    this.npcs = [];
    this.votes.clear();

    this.setupHallArchitecture();
    this.trails = new TrailParticleSystem(this.ctx.scene);
    this.buildGamePortals();
    this.buildShopStand();
    this.buildNeonBarAndDecor();
    this.buildNpcs();
    this.syncAvatarsWithSession();
    this.renderLobbyHud();

    this.unsubSession = this.ctx.bridge.onSessionChange(() => {
      this.syncAvatarsWithSession();
      this.pruneDepartedVotes();
      this.refreshAllPortalSigns();
      this.renderLobbyHud();
      this.checkAllVoted();
    });

    this.unsubPacket = this.ctx.bridge.onPacket((packet) => {
      this.handlePacket(packet);
    });

    this.unsubEconomy = this.ctx.economy.onChange(() => {
      if (this.shopOpen) {
        this.renderLobbyHud();
      }
    });
  }

  /** Smooth multi-level floor height: Central Atrium (y=0) -> Ramps -> Elevated West/East Wings (y=0.6) */
  private getFloorHeight(x: number): number {
    const absX = Math.abs(x);
    if (absX <= 10.0) return 0;
    if (absX >= 12.2) return 0.6;
    const t = (absX - 10.0) / 2.2;
    return t * 0.6;
  }

  private createBannerSprite(text: string, subtext: string, accent: string): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 144;
    const c = canvas.getContext('2d')!;
    c.beginPath();
    c.roundRect(10, 10, 620, 124, 20);
    c.fillStyle = 'rgba(7, 12, 28, 0.84)';
    c.fill();
    c.lineWidth = 4;
    c.strokeStyle = accent;
    c.stroke();

    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = '900 40px "Segoe UI", system-ui, sans-serif';
    c.fillStyle = '#ffffff';
    c.fillText(text, 320, 56);

    c.font = '700 22px "Segoe UI", system-ui, sans-serif';
    c.fillStyle = accent;
    c.fillText(subtext, 320, 102);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false })
    );
    sprite.scale.set(7.2, 1.6, 1);
    return sprite;
  }

  private createSpeechBubbleSprite(name: string, text: string, accent: string): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 360;
    const c = canvas.getContext('2d')!;
    c.clearRect(0, 0, 1024, 360);

    // High-contrast dark backdrop with glowing accent border
    c.save();
    c.shadowColor = accent;
    c.shadowBlur = 18;
    c.beginPath();
    c.roundRect(22, 20, 980, 276, 36);
    c.fillStyle = 'rgba(4, 8, 22, 0.96)';
    c.fill();
    c.lineWidth = 7;
    c.strokeStyle = accent;
    c.stroke();
    c.restore();

    // Subtle inner highlight stroke for extra crispness
    c.beginPath();
    c.roundRect(30, 28, 964, 260, 30);
    c.lineWidth = 2;
    c.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    c.stroke();

    // Tail triangle
    c.beginPath();
    c.moveTo(478, 296);
    c.lineTo(512, 344);
    c.lineTo(546, 296);
    c.closePath();
    c.fillStyle = accent;
    c.fill();

    c.textAlign = 'left';
    c.textBaseline = 'top';
    c.font = '800 38px "Segoe UI", system-ui, sans-serif';
    c.fillStyle = accent;
    c.fillText(name, 56, 46);

    // Accent divider line
    c.fillStyle = 'rgba(255, 255, 255, 0.14)';
    c.fillRect(56, 98, 912, 2);

    // Word wrap tip text across up to 3-4 crisp large lines
    c.font = '700 36px "Segoe UI", system-ui, sans-serif';
    c.fillStyle = '#f5f9ff';
    const words = text.split(' ');
    let line = '';
    let y = 118;
    for (const w of words) {
      const test = line ? `${line} ${w}` : w;
      if (c.measureText(test).width > 904) {
        c.fillText(line, 56, y);
        line = w;
        y += 48;
      } else {
        line = test;
      }
    }
    if (line) c.fillText(line, 56, y);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false })
    );
    sprite.scale.set(9.4, 3.3, 1);
    sprite.renderOrder = 20;
    sprite.visible = false;
    return sprite;
  }

  private setupHallArchitecture(): void {
    const { scene, camera } = this.ctx;
    scene.background = new THREE.Color('#050814');
    scene.fog = new THREE.FogExp2('#050814', 0.011);

    camera.position.set(0, 15, 22);
    camera.lookAt(0, 1.5, 0);

    scene.add(new THREE.HemisphereLight('#9ae8ff', '#1d0f3a', 1.0));

    const dirLight = new THREE.DirectionalLight('#e2f4ff', 1.35);
    dirLight.position.set(18, 30, 20);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.set(1024, 1024);
    const d = 32;
    dirLight.shadow.camera.left = -d;
    dirLight.shadow.camera.right = d;
    dirLight.shadow.camera.top = d;
    dirLight.shadow.camera.bottom = -d;
    scene.add(dirLight);

    // Wing accent lights
    const westLight = new THREE.PointLight('#00f0ff', 3.2, 34, 1.4);
    westLight.position.set(-18, 7, -2);
    scene.add(westLight);

    const eastLight = new THREE.PointLight('#ff2e93', 3.2, 34, 1.4);
    eastLight.position.set(18, 7, -2);
    scene.add(eastLight);

    this.starfield = createStarfield(1200, 180);
    scene.add(this.starfield);

    const floorMat = new THREE.MeshStandardMaterial({
      color: '#0f162c',
      roughness: 0.45,
      metalness: 0.62,
      flatShading: true,
    });

    // Central Atrium floor (22 x 30)
    const centerFloor = new THREE.Mesh(new THREE.BoxGeometry(21, 1.2, 30), floorMat);
    centerFloor.position.set(0, -0.6, 0);
    centerFloor.receiveShadow = true;
    scene.add(centerFloor);

    const centerGrid = new THREE.GridHelper(28, 28, '#00f0ff', '#19264c');
    centerGrid.position.y = 0.02;
    (centerGrid.material as THREE.Material).transparent = true;
    (centerGrid.material as THREE.Material).opacity = 0.28;
    scene.add(centerGrid);

    // Elevated West Wing (Games 1–4) & East Wing (Games 5–8)
    for (const side of [-1, 1]) {
      const accent = side === -1 ? '#00f0ff' : '#ff2e93';
      const wing = new THREE.Mesh(new THREE.BoxGeometry(14, 1.8, 28), floorMat);
      wing.position.set(side * 19.2, -0.3, 0);
      wing.receiveShadow = true;
      scene.add(wing);

      // Glowing edge trim on wing
      const wingEdges = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(14, 1.8, 28)),
        new THREE.LineBasicMaterial({ color: accent })
      );
      wingEdges.position.set(side * 19.2, -0.3, 0);
      scene.add(wingEdges);

      // Smooth connecting neon ramp
      const rampGeo = new THREE.BoxGeometry(2.8, 0.25, 14);
      const rampMat = new THREE.MeshStandardMaterial({
        color: '#172347',
        emissive: accent,
        emissiveIntensity: 0.28,
        roughness: 0.4,
      });
      const ramp = new THREE.Mesh(rampGeo, rampMat);
      ramp.position.set(side * 11.1, 0.22, 0);
      ramp.rotation.z = side * 0.24;
      ramp.receiveShadow = true;
      scene.add(ramp);

      // Glowing floor guide strip from atrium into the wing
      const strip = new THREE.Mesh(
        new THREE.PlaneGeometry(10.5, 0.35),
        new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.8 })
      );
      strip.rotation.x = -Math.PI / 2;
      strip.position.set(side * 5.2, 0.03, 0);
      scene.add(strip);

      // Overhead holographic wing banner
      const banner = this.createBannerSprite(
        side === -1 ? '◄ WEST-FLÜGEL' : 'OST-FLÜGEL ►',
        side === -1 ? 'COOP-KLASSIKER · PORTALE 1–4' : 'ARENA & ACTION · PORTALE 5–8',
        accent
      );
      banner.position.set(side * 14.2, 6.2, -11.5);
      scene.add(banner);
    }

    // Main Entrance Hologram Banner
    const mainBanner = this.createBannerSprite(
      'TAFELARCADE · CYBER HUB',
      'LAUFE ZU EINEM PORTAL & DRÜCKE [E] ZUM ABSTIMMEN',
      '#00ff9d'
    );
    mainBanner.position.set(0, 7.2, -13.2);
    scene.add(mainBanner);

    // Central Holographic Core Monument
    const pedestal = new THREE.Mesh(
      new THREE.CylinderGeometry(1.7, 2.2, 0.42, 8),
      new THREE.MeshStandardMaterial({ color: '#182347', metalness: 0.7, roughness: 0.3, flatShading: true })
    );
    pedestal.position.y = 0.21;
    pedestal.receiveShadow = true;
    scene.add(pedestal);

    this.centerCore = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.72, 0),
      new THREE.MeshStandardMaterial({
        color: '#00f0ff',
        emissive: '#00c8ff',
        emissiveIntensity: 1.3,
        flatShading: true,
      })
    );
    this.centerCore.position.y = 2.6;
    scene.add(this.centerCore);

    this.centerRingA = new THREE.Mesh(
      new THREE.TorusGeometry(1.3, 0.055, 8, 36),
      new THREE.MeshStandardMaterial({ color: '#ff2e93', emissive: '#ff2e93', emissiveIntensity: 1.5 })
    );
    this.centerRingA.position.y = 2.6;
    scene.add(this.centerRingA);

    this.centerRingB = new THREE.Mesh(
      new THREE.TorusGeometry(1.7, 0.045, 8, 36),
      new THREE.MeshStandardMaterial({ color: '#a6ff00', emissive: '#a6ff00', emissiveIntensity: 1.3 })
    );
    this.centerRingB.position.y = 2.6;
    scene.add(this.centerRingB);
  }

  private buildGamePortals(): void {
    const catalog = this.ctx.getCatalog();
    // 8 Portals: 4 along the elevated West Wing (facing East), 4 along the elevated East Wing (facing West)
    const placements: Array<{ pos: [number, number, number]; rotY: number }> = [
      // West Wing (Portals 1–4)
      { pos: [-22.5, 0.6, -9.6], rotY: Math.PI / 2 },
      { pos: [-22.5, 0.6, -3.2], rotY: Math.PI / 2 },
      { pos: [-22.5, 0.6, 3.2], rotY: Math.PI / 2 },
      { pos: [-22.5, 0.6, 9.6], rotY: Math.PI / 2 },
      // East Wing (Portals 5–8)
      { pos: [22.5, 0.6, -9.6], rotY: -Math.PI / 2 },
      { pos: [22.5, 0.6, -3.2], rotY: -Math.PI / 2 },
      { pos: [22.5, 0.6, 3.2], rotY: -Math.PI / 2 },
      { pos: [22.5, 0.6, 9.6], rotY: -Math.PI / 2 },
    ];

    catalog.slice(0, 8).forEach((entry, idx) => {
      const slot = placements[idx];
      if (!slot) return;

      const group = new THREE.Group();
      group.position.set(slot.pos[0], slot.pos[1], slot.pos[2]);
      group.rotation.y = slot.rotY;

      const accent = new THREE.Color(entry.locked ? '#586484' : entry.accentColor);

      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(2.15, 2.4, 0.24, 8),
        new THREE.MeshStandardMaterial({ color: '#151f3d', roughness: 0.4, metalness: 0.65, flatShading: true })
      );
      base.position.y = 0.12;
      base.receiveShadow = true;
      group.add(base);

      const floorRingMat = new THREE.MeshBasicMaterial({
        color: accent,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: entry.locked ? 0.22 : 0.6,
      });
      const floorRing = new THREE.Mesh(new THREE.RingGeometry(2.2, 2.52, 32), floorRingMat);
      floorRing.rotation.x = -Math.PI / 2;
      floorRing.position.y = 0.04;
      group.add(floorRing);

      const pillarMat = new THREE.MeshStandardMaterial({
        color: '#1b274d',
        emissive: accent,
        emissiveIntensity: entry.locked ? 0.12 : 0.4,
        flatShading: true,
      });
      const pillarGeo = new THREE.CylinderGeometry(0.22, 0.28, 3.6, 6);
      const leftPillar = new THREE.Mesh(pillarGeo, pillarMat);
      leftPillar.position.set(-1.65, 1.9, 0);
      const rightPillar = new THREE.Mesh(pillarGeo, pillarMat);
      rightPillar.position.set(1.65, 1.9, 0);
      group.add(leftPillar, rightPillar);

      const arch = new THREE.Mesh(
        new THREE.TorusGeometry(1.65, 0.17, 10, 24, Math.PI),
        new THREE.MeshStandardMaterial({
          color: accent,
          emissive: accent,
          emissiveIntensity: entry.locked ? 0.25 : 1.5,
        })
      );
      arch.position.set(0, 3.65, 0);
      group.add(arch);

      const veil = new THREE.Mesh(
        new THREE.CircleGeometry(1.5, 24),
        new THREE.MeshBasicMaterial({
          color: accent,
          transparent: true,
          opacity: entry.locked ? 0.07 : 0.2,
          side: THREE.DoubleSide,
        })
      );
      veil.position.set(0, 2.1, 0);
      group.add(veil);

      // Unique miniature 3D hologram inside each portal
      const propGroup = new THREE.Group();
      propGroup.position.set(0, 2.1, 0.2);

      if (entry.id === 'gravity-tether') {
        const sMat = new THREE.MeshStandardMaterial({ color: '#00f0ff', emissive: '#00f0ff', emissiveIntensity: 1.2, flatShading: true });
        const s1 = new THREE.Mesh(new THREE.IcosahedronGeometry(0.32, 1), sMat);
        s1.position.set(-0.55, 0.2, 0);
        const s2 = new THREE.Mesh(new THREE.IcosahedronGeometry(0.32, 1), sMat);
        s2.position.set(0.55, -0.2, 0);
        const link = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.2, 6), sMat);
        link.rotation.z = Math.PI / 2 - 0.32;
        propGroup.add(s1, s2, link);
      } else if (entry.id === 'radar-navigator') {
        const dMat = new THREE.MeshStandardMaterial({ color: '#00ff9d', emissive: '#00ff9d', emissiveIntensity: 1.4 });
        const disc = new THREE.Mesh(new THREE.TorusGeometry(0.75, 0.06, 8, 24), dMat);
        disc.rotation.x = Math.PI / 3;
        const ship = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.9, 4), dMat);
        ship.rotation.x = -Math.PI / 2;
        propGroup.add(disc, ship);
      } else if (entry.id === 'fragile-express') {
        const tray = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.12, 1.15), new THREE.MeshStandardMaterial({ color: '#ffb800', emissive: '#ffb800', emissiveIntensity: 0.9 }));
        tray.position.y = -0.35;
        const t1 = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.46, 0.34, 8), new THREE.MeshStandardMaterial({ color: '#ff5e8a', emissive: '#ff2e93', emissiveIntensity: 0.6 }));
        t1.position.y = -0.1;
        const t2 = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 0.3, 8), new THREE.MeshStandardMaterial({ color: '#fff3d6', emissive: '#ffb800', emissiveIntensity: 0.5 }));
        t2.position.y = 0.22;
        propGroup.add(tray, t1, t2);
      } else if (entry.id === 'orbit-defense') {
        const miniPlanet = new THREE.Mesh(new THREE.IcosahedronGeometry(0.52, 1), new THREE.MeshStandardMaterial({ color: '#1b3868', emissive: '#00f0ff', emissiveIntensity: 0.7, flatShading: true }));
        const orbitRing = new THREE.Mesh(new THREE.TorusGeometry(0.92, 0.045, 8, 28), new THREE.MeshStandardMaterial({ color: '#ff2e93', emissive: '#ff2e93', emissiveIntensity: 1.5 }));
        orbitRing.rotation.x = Math.PI / 2.5;
        propGroup.add(miniPlanet, orbitRing);
      } else if (entry.id === 'turbo-ball') {
        const ball = new THREE.Mesh(new THREE.IcosahedronGeometry(0.45, 1), new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#ff7b00', emissiveIntensity: 0.9, flatShading: true }));
        ball.position.set(0.35, 0.2, 0);
        const buggy = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.28, 0.95), new THREE.MeshStandardMaterial({ color: '#00b4ff', emissive: '#00b4ff', emissiveIntensity: 0.8 }));
        buggy.position.set(-0.42, -0.25, 0);
        propGroup.add(ball, buggy);
      } else if (entry.id === 'air-hockey') {
        const table = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.12, 0.85), new THREE.MeshStandardMaterial({ color: '#14244a', emissive: '#00f0ff', emissiveIntensity: 0.7 }));
        table.rotation.x = 0.45;
        const puck = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.12, 16), new THREE.MeshStandardMaterial({ color: '#ff2e93', emissive: '#ff2e93', emissiveIntensity: 1.5 }));
        puck.position.set(0, 0.14, 0);
        table.add(puck);
        propGroup.add(table);
      } else if (entry.id === 'neon-swarm') {
        const core = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.42, 0),
          new THREE.MeshStandardMaterial({ color: '#ff5e3a', emissive: '#ff2e63', emissiveIntensity: 1.5, flatShading: true })
        );
        propGroup.add(core);
        const swMat = new THREE.MeshStandardMaterial({ color: '#00f0ff', emissive: '#00f0ff', emissiveIntensity: 1.4 });
        for (let k = 0; k < 5; k++) {
          const a = (k / 5) * Math.PI * 2;
          const sw = new THREE.Mesh(new THREE.TetrahedronGeometry(0.18, 0), swMat);
          sw.position.set(Math.cos(a) * 0.85, Math.sin(a * 2) * 0.25, Math.sin(a) * 0.85);
          propGroup.add(sw);
        }
      } else if (entry.id === 'vault-raiders') {
        const chest = new THREE.Mesh(
          new THREE.BoxGeometry(0.95, 0.58, 0.65),
          new THREE.MeshStandardMaterial({ color: '#2b1c4a', emissive: '#9d5cff', emissiveIntensity: 0.6, flatShading: true })
        );
        const lid = new THREE.Mesh(
          new THREE.BoxGeometry(1.0, 0.16, 0.7),
          new THREE.MeshStandardMaterial({ color: '#ffd700', emissive: '#ffb800', emissiveIntensity: 1.4 })
        );
        lid.position.y = 0.34;
        const gem = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.24, 0),
          new THREE.MeshStandardMaterial({ color: '#00ff9d', emissive: '#00ff9d', emissiveIntensity: 1.6 })
        );
        gem.position.y = 0.78;
        propGroup.add(chest, lid, gem);
      } else {
        const lock = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.52, 0),
          new THREE.MeshStandardMaterial({ color: '#586484', emissive: '#3a4668', emissiveIntensity: 0.5, wireframe: true })
        );
        propGroup.add(lock);
      }
      group.add(propGroup);

      // Dynamic 3D Signboard
      const signCanvas = document.createElement('canvas');
      signCanvas.width = 512;
      signCanvas.height = 192;
      const signTexture = new THREE.CanvasTexture(signCanvas);
      signTexture.colorSpace = THREE.SRGBColorSpace;
      const signSprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: signTexture, transparent: true, depthTest: false })
      );
      signSprite.position.set(0, 6.2, 0);
      signSprite.scale.set(4.5, 1.68, 1);
      group.add(signSprite);

      this.ctx.scene.add(group);

      const station: PortalStation = {
        entry,
        position: new THREE.Vector3(slot.pos[0], slot.pos[1], slot.pos[2]),
        rotY: slot.rotY,
        group,
        floorRingMat,
        signCanvas,
        signTexture,
        propGroup,
      };
      this.portals.push(station);
      this.redrawPortalSign(station);
    });
  }

  private redrawPortalSign(station: PortalStation): void {
    const ctx = station.signCanvas.getContext('2d')!;
    const w = station.signCanvas.width;
    const h = station.signCanvas.height;
    ctx.clearRect(0, 0, w, h);

    const { entry } = station;
    const accent = entry.locked ? '#6a7899' : entry.accentColor;

    ctx.beginPath();
    ctx.roundRect(12, 10, w - 24, h - 20, 24);
    ctx.fillStyle = 'rgba(8, 13, 28, 0.92)';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = accent;
    ctx.stroke();

    // Title
    ctx.font = '800 34px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = entry.locked ? '#9aa8c7' : '#ffffff';
    ctx.fillText(entry.title, w / 2, 48, w - 56);

    // Player count badge on all 8 portals
    ctx.font = '700 21px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = '#b9ccff';
    ctx.fillText(`👥 ${entry.minPlayers}–${entry.maxPlayers} Spieler`, w / 2, 86);

    if (entry.locked) {
      ctx.font = '700 24px "Segoe UI", system-ui, sans-serif';
      ctx.fillStyle = '#ffb800';
      ctx.fillText('🔒 COMING SOON', w / 2, 134);
    } else {
      const players = this.ctx.bridge.getPlayers();
      const voters = players.filter((p) => this.votes.get(p.id) === entry.id);
      ctx.font = '700 22px "Segoe UI", system-ui, sans-serif';
      ctx.fillStyle = accent;
      ctx.fillText(
        voters.length > 0
          ? `STIMMEN: ${voters.length} / ${players.length}`
          : '[E] FÜR SPIEL ABSTIMMEN',
        w / 2,
        124
      );

      if (voters.length > 0) {
        const names = voters.map((v) => v.name).join(', ');
        ctx.font = '600 19px "Segoe UI", system-ui, sans-serif';
        ctx.fillStyle = '#d7e5ff';
        ctx.fillText(names, w / 2, 156, w - 60);
      }
    }

    station.signTexture.needsUpdate = true;
  }

  private refreshAllPortalSigns(): void {
    for (const station of this.portals) {
      this.redrawPortalSign(station);
    }
  }

  private buildShopStand(): void {
    const group = new THREE.Group();
    group.position.copy(SHOP_POS);
    group.rotation.y = -Math.PI * 0.78;

    const light = new THREE.PointLight('#ffb800', 3.0, 14, 1.5);
    light.position.set(0, 4.0, 0.8);
    group.add(light);

    this.shopFloorRingMat = new THREE.MeshBasicMaterial({
      color: '#ffb800',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.65,
    });
    const floorRing = new THREE.Mesh(new THREE.RingGeometry(2.4, 2.75, 32), this.shopFloorRingMat);
    floorRing.rotation.x = -Math.PI / 2;
    floorRing.position.y = 0.04;
    group.add(floorRing);

    const counter = new THREE.Mesh(
      new THREE.BoxGeometry(3.4, 1.15, 1.45),
      new THREE.MeshStandardMaterial({ color: '#1b2240', roughness: 0.35, metalness: 0.6, flatShading: true })
    );
    counter.position.set(0, 0.575, 0);
    counter.castShadow = true;
    group.add(counter);

    const trim = new THREE.Mesh(
      new THREE.BoxGeometry(3.5, 0.12, 1.55),
      new THREE.MeshStandardMaterial({ color: '#ffb800', emissive: '#ffb800', emissiveIntensity: 1.5 })
    );
    trim.position.set(0, 1.16, 0);
    group.add(trim);

    const postGeo = new THREE.CylinderGeometry(0.11, 0.11, 2.6, 6);
    const postMat = new THREE.MeshStandardMaterial({ color: '#28345e', metalness: 0.7, roughness: 0.3 });
    const postL = new THREE.Mesh(postGeo, postMat);
    postL.position.set(-1.5, 2.4, -0.5);
    const postR = new THREE.Mesh(postGeo, postMat);
    postR.position.set(1.5, 2.4, -0.5);
    group.add(postL, postR);

    const roof = new THREE.Mesh(
      new THREE.BoxGeometry(3.9, 0.24, 2.1),
      new THREE.MeshStandardMaterial({ color: '#1f163b', emissive: '#ff2e93', emissiveIntensity: 0.65, flatShading: true })
    );
    roof.position.set(0, 3.7, 0);
    roof.rotation.x = 0.12;
    group.add(roof);

    this.shopHologram = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.55, 0),
      new THREE.MeshStandardMaterial({ color: '#ffd866', emissive: '#ffb800', emissiveIntensity: 1.5, flatShading: true })
    );
    this.shopHologram.position.set(0, 2.05, 0);
    group.add(this.shopHologram);

    const sign = createNameplateSprite('★ COSMETICS SHOP [E]', '#ffb800', false);
    sign.position.set(0, 4.75, 0);
    sign.scale.set(3.6, 0.88, 1);
    group.add(sign);

    this.ctx.scene.add(group);
  }

  private buildNeonBarAndDecor(): void {
    const { scene } = this.ctx;

    // 1. Cyber Neon Bar (South-West Atrium)
    const barGroup = new THREE.Group();
    barGroup.position.set(-8.2, 0, 9.2);
    barGroup.rotation.y = Math.PI * 0.78;

    const barDesk = new THREE.Mesh(
      new THREE.BoxGeometry(4.4, 1.15, 1.35),
      new THREE.MeshStandardMaterial({ color: '#161f3d', roughness: 0.35, metalness: 0.6 })
    );
    barDesk.position.y = 0.575;
    barGroup.add(barDesk);

    const barNeon = new THREE.Mesh(
      new THREE.BoxGeometry(4.5, 0.1, 1.42),
      new THREE.MeshStandardMaterial({ color: '#00f0ff', emissive: '#00f0ff', emissiveIntensity: 1.6 })
    );
    barNeon.position.y = 1.16;
    barGroup.add(barNeon);

    // Bar stools
    for (const sx of [-1.4, 0, 1.4]) {
      const stool = new THREE.Mesh(
        new THREE.CylinderGeometry(0.32, 0.22, 0.78, 8),
        new THREE.MeshStandardMaterial({ color: '#24315c', emissive: '#ff2e93', emissiveIntensity: 0.35 })
      );
      stool.position.set(sx, 0.39, 1.25);
      barGroup.add(stool);
    }

    const barSign = createNameplateSprite('NEON BAR', '#00f0ff', false);
    barSign.position.set(0, 3.3, 0);
    barSign.scale.set(2.8, 0.7, 1);
    barGroup.add(barSign);
    scene.add(barGroup);

    // 2. Retro Arcade Cabinets along the north atrium wall
    const cabColors = ['#00f0ff', '#ff2e93', '#a6ff00', '#ffb800', '#9d5cff', '#00ff9d'];
    cabColors.forEach((col, i) => {
      const cab = new THREE.Group();
      const x = -6.8 + i * 2.7;
      cab.position.set(x, 0, -13.2);

      const body = new THREE.Mesh(
        new THREE.BoxGeometry(1.1, 2.3, 1.0),
        new THREE.MeshStandardMaterial({ color: '#151c36', roughness: 0.4, metalness: 0.55 })
      );
      body.position.y = 1.15;
      cab.add(body);

      const screen = new THREE.Mesh(
        new THREE.PlaneGeometry(0.84, 0.68),
        new THREE.MeshBasicMaterial({ color: col })
      );
      screen.position.set(0, 1.55, 0.52);
      cab.add(screen);

      const marquee = new THREE.Mesh(
        new THREE.BoxGeometry(1.06, 0.28, 0.14),
        new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 1.5 })
      );
      marquee.position.set(0, 2.18, 0.48);
      cab.add(marquee);
      scene.add(cab);
    });

    // 3. Lounge Seating Sofas (2 lounges near center-north)
    for (const side of [-1, 1]) {
      const lounge = new THREE.Group();
      lounge.position.set(side * 6.5, 0, -5.8);
      lounge.rotation.y = side * -0.45;

      const seat = new THREE.Mesh(
        new THREE.BoxGeometry(2.8, 0.48, 1.1),
        new THREE.MeshStandardMaterial({ color: '#1d274d', roughness: 0.6 })
      );
      seat.position.y = 0.24;
      const back = new THREE.Mesh(
        new THREE.BoxGeometry(2.8, 0.62, 0.24),
        new THREE.MeshStandardMaterial({ color: '#273566', emissive: side === -1 ? '#00f0ff' : '#ff2e93', emissiveIntensity: 0.22 })
      );
      back.position.set(0, 0.72, -0.45);
      const table = new THREE.Mesh(
        new THREE.CylinderGeometry(0.65, 0.45, 0.42, 8),
        new THREE.MeshStandardMaterial({ color: '#0f162c', emissive: '#00ff9d', emissiveIntensity: 0.4 })
      );
      table.position.set(0, 0.21, 1.2);
      lounge.add(seat, back, table);
      scene.add(lounge);
    }

    // 4. Glowing Cyber Plants in Hexagonal Pots
    const plantSpots: Array<[number, number, number]> = [
      [-9.6, 0, -11.5],
      [9.6, 0, -11.5],
      [-9.6, 0, 5.2],
      [9.6, 0, 5.2],
      [-14.5, 0.6, -12.2],
      [14.5, 0.6, -12.2],
    ];
    for (const [px, py, pz] of plantSpots) {
      const pot = new THREE.Mesh(
        new THREE.CylinderGeometry(0.55, 0.42, 0.7, 6),
        new THREE.MeshStandardMaterial({ color: '#1b264a', roughness: 0.5 })
      );
      pot.position.set(px, py + 0.35, pz);
      const foliage = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.62, 0),
        new THREE.MeshStandardMaterial({
          color: '#00c980',
          emissive: '#00ff9d',
          emissiveIntensity: 0.45,
          flatShading: true,
        })
      );
      foliage.position.set(px, py + 1.25, pz);
      scene.add(pot, foliage);
    }
  }

  private buildNpcs(): void {
    const npcDefs: Array<{
      name: string;
      role: string;
      tip: string;
      pos: [number, number, number];
      color: string;
      accent: string;
      patrolRadius: number;
      patrolSpeed: number;
    }> = [
      {
        name: 'Guide-Bot Nova',
        role: 'HUB-GUIDE',
        tip: 'Alle Spieler stimmen an den 3D-Portalen mit [E] ab — bei verschiedenen Stimmen dreht das Glücksrad!',
        pos: [0, 0, 4.4],
        color: '#00f0ff',
        accent: '#00ff9d',
        patrolRadius: 2.4,
        patrolSpeed: 0.55,
      },
      {
        name: 'Barkeeper Brix',
        role: 'NEON BAR',
        tip: 'Gönn dir einen Cyber-Drink! Deine TafelCoins kannst du drüben am Shop-Stand in Umhänge & Hüte stecken.',
        pos: [-8.8, 0, 10.1],
        color: '#ff2e93',
        accent: '#00f0ff',
        patrolRadius: 0.4,
        patrolSpeed: 0.8,
      },
      {
        name: 'Mechaniker Torque',
        role: 'OST-FLÜGEL',
        tip: 'Turbo Ball Tipp: Mit Shift oder Linksklick zündest du den Raketen-Boost! Sammle die gelben Pads am Boden.',
        pos: [15.2, 0.6, -5.5],
        color: '#ffb800',
        accent: '#ff5e3a',
        patrolRadius: 1.8,
        patrolSpeed: 0.65,
      },
      {
        name: 'Taktik-Bot Echo',
        role: 'WEST-FLÜGEL',
        tip: 'In Orbit Defense einfach ins Bild klicken für 360°-Mauskamera — das Radar unten rechts zeigt Boss-Meteoriten!',
        pos: [-15.2, 0.6, 5.5],
        color: '#9d5cff',
        accent: '#00f0ff',
        patrolRadius: 1.8,
        patrolSpeed: 0.6,
      },
    ];

    npcDefs.forEach((def, idx) => {
      const rig = buildAvatarRig(
        { bodyColor: def.color, accentColor: def.accent, eyeStyle: idx % 2 === 0 ? 'round-eyes' : 'cyber-visor' },
        { capeId: null, hatId: idx === 2 ? 'hat-antenna' : null, trailId: null },
        false
      );
      rig.root.position.set(def.pos[0], def.pos[1], def.pos[2]);

      const badge = createNameplateSprite(`${def.name}`, def.accent, false);
      badge.position.set(0, 2.55, 0);
      badge.scale.set(2.2, 0.52, 1);
      rig.root.add(badge);

      const speechSprite = this.createSpeechBubbleSprite(`${def.name} · ${def.role}`, def.tip, def.accent);
      speechSprite.position.set(0, 5.1, 0);
      rig.root.add(speechSprite);

      this.ctx.scene.add(rig.root);
      this.npcs.push({
        name: def.name,
        role: def.role,
        tip: def.tip,
        basePos: new THREE.Vector3(def.pos[0], def.pos[1], def.pos[2]),
        patrolRadius: def.patrolRadius,
        patrolSpeed: def.patrolSpeed,
        phase: idx * 1.7,
        group: rig.root,
        headGroup: rig.headGroup,
        speechSprite,
      });
    });
  }

  private getProfileSignature(p: PlayerProfile): string {
    return [
      p.name,
      p.isHost ? '1' : '0',
      p.appearance.bodyColor,
      p.appearance.accentColor,
      p.appearance.eyeStyle,
      p.cosmetics.capeId ?? '',
      p.cosmetics.hatId ?? '',
      p.cosmetics.trailId ?? '',
    ].join('|');
  }

  private syncAvatarsWithSession(): void {
    const players = this.ctx.bridge.getPlayers();
    const activeIds = new Set(players.map((p) => p.id));

    for (const [id, avatar] of this.avatars.entries()) {
      if (!activeIds.has(id)) {
        this.ctx.scene.remove(avatar.group);
        disposeObject3D(avatar.group);
        this.avatars.delete(id);
      }
    }

    players.forEach((profile, index) => {
      const existing = this.avatars.get(profile.id);
      const sig = this.getProfileSignature(profile);

      if (!existing) {
        const avatar = this.createAvatarEntity(profile, index, players.length, sig);
        this.avatars.set(profile.id, avatar);
        this.ctx.scene.add(avatar.group);
      } else if (existing.signature !== sig) {
        const oldPos = existing.group.position.clone();
        const oldRot = existing.group.rotation.y;
        this.ctx.scene.remove(existing.group);
        disposeObject3D(existing.group);
        const rebuilt = this.createAvatarEntity(profile, index, players.length, sig);
        rebuilt.group.position.copy(oldPos);
        rebuilt.targetPos.copy(oldPos);
        rebuilt.prevPos.copy(oldPos);
        rebuilt.group.rotation.y = oldRot;
        rebuilt.targetRotY = oldRot;
        this.avatars.set(profile.id, rebuilt);
        this.ctx.scene.add(rebuilt.group);
      }
    });
  }

  private createAvatarEntity(
    profile: PlayerProfile,
    index: number,
    total: number,
    signature: string
  ): AvatarEntity {
    const rig = buildAvatarRig(profile.appearance, profile.cosmetics, true);
    const group = rig.root;

    const angle = (index / Math.max(total, 1)) * Math.PI * 2 + Math.PI * 0.4;
    const spawnRadius = 4.2;
    const spawnX = Math.cos(angle) * spawnRadius;
    const spawnZ = Math.sin(angle) * spawnRadius + 2.5;
    group.position.set(spawnX, 0, spawnZ);

    const nameplate = createNameplateSprite(
      profile.name,
      profile.appearance.accentColor || profile.color,
      Boolean(profile.isHost),
      profile.avatarUrl
    );
    nameplate.position.set(0, 2.75, 0);
    group.add(nameplate);

    return {
      id: profile.id,
      profile,
      signature,
      rig,
      group,
      targetPos: new THREE.Vector3(spawnX, 0, spawnZ),
      prevPos: new THREE.Vector3(spawnX, 0, spawnZ),
      targetRotY: 0,
      velY: 0,
      bobPhase: Math.random() * Math.PI * 2,
      trailTimer: 0,
    };
  }

  private pruneDepartedVotes(): void {
    const activeIds = new Set(this.ctx.bridge.getPlayers().map((p) => p.id));
    for (const id of Array.from(this.votes.keys())) {
      if (!activeIds.has(id)) {
        this.votes.delete(id);
      }
    }
  }

  private castLocalVote(gameId: string): void {
    if (this.voteResolving) return;
    const localId = this.ctx.bridge.getLocalPlayer().id;
    this.votes.set(localId, gameId);
    this.ctx.bridge.sendPacket<LobbyVotePacket>(PKT_LOBBY_VOTE, { gameId });
    this.refreshAllPortalSigns();
    this.renderLobbyHud();
    this.checkAllVoted();
  }

  private checkAllVoted(): void {
    if (!this.ctx.bridge.isHost() || this.voteResolving) return;
    const players = this.ctx.bridge.getPlayers();
    if (players.length === 0) return;
    const allVoted = players.every((p) => this.votes.has(p.id));
    if (!allVoted) return;

    this.voteResolving = true;
    this.shopOpen = false;

    const counts = new Map<string, number>();
    const votePool: string[] = [];
    for (const p of players) {
      const gId = this.votes.get(p.id);
      if (!gId) continue;
      counts.set(gId, (counts.get(gId) ?? 0) + 1);
      votePool.push(gId);
    }

    const uniqueGames = Array.from(counts.keys());
    const catalog = this.ctx.getCatalog();
    const winningGameId = votePool[Math.floor(Math.random() * votePool.length)];
    const useRoulette = uniqueGames.length > 1;
    const seed = Math.floor(Math.random() * 900000) + 100000;

    const entries: RouletteEntry[] = uniqueGames.map((gId) => {
      const meta = catalog.find((c) => c.id === gId);
      const weight = counts.get(gId) ?? 1;
      return {
        id: gId,
        label: meta?.title ?? gId,
        sublabel: `${weight} ${weight === 1 ? 'Stimme' : 'Stimmen'}`,
        accentColor: meta?.accentColor ?? '#00f0ff',
        weight,
      };
    });

    const payload: LobbyVoteResolvePacket = {
      winningGameId,
      useRoulette,
      entries,
      seed,
    };

    this.ctx.bridge.sendPacket<LobbyVoteResolvePacket>(PKT_LOBBY_VOTE_RESOLVE, payload);
    this.executeVoteResolution(payload);
  }

  private executeVoteResolution(payload: LobbyVoteResolvePacket): void {
    this.voteResolving = true;
    this.shopOpen = false;
    this.renderLobbyHud();

    const finish = () => {
      this.clearVoteResolutionUi();
      if (this.ctx.bridge.isHost()) {
        this.ctx.launchGame(payload.winningGameId);
      }
    };

    if (payload.useRoulette && payload.entries.length > 1) {
      this.activeRoulette = new RouletteOverlay({
        container: this.ctx.overlayContainer,
        title: 'SPIELAUSWAHL · ZUFALLSRAD',
        subtitle: 'Unterschiedliche Stimmen — das Rad entscheidet!',
        entries: payload.entries,
        winnerId: payload.winningGameId,
        seed: payload.seed,
        sound: this.ctx.sound,
        onLand: () => this.ctx.addCameraShake(0.45, 0.3),
        countdownSeconds: 3,
        onComplete: finish,
      });
    } else {
      const meta = this.ctx.getCatalog().find((c) => c.id === payload.winningGameId);
      let remaining = 3;
      const renderCd = () => {
        this.ctx.overlayContainer.innerHTML = `
          <div class="ta-role-backdrop">
            <div class="ta-role-modal ta-role-countdown-box">
              <span class="ta-roulette-eyebrow">EINSTIMMIG GEWÄHLT</span>
              <h2 style="color:${meta?.accentColor ?? '#00f0ff'}">${meta?.title ?? payload.winningGameId}</h2>
              <p class="ta-role-sub">Alle Spieler sind bereit — Spiel startet gleich!</p>
              <div class="ta-big-countdown">${remaining}</div>
            </div>
          </div>
        `;
      };
      renderCd();
      this.countdownTimer = window.setInterval(() => {
        remaining -= 1;
        if (remaining <= 0) {
          if (this.countdownTimer !== null) {
            window.clearInterval(this.countdownTimer);
            this.countdownTimer = null;
          }
          finish();
        } else {
          renderCd();
        }
      }, 1000);
    }
  }

  private clearVoteResolutionUi(): void {
    if (this.activeRoulette) {
      this.activeRoulette.destroy();
      this.activeRoulette = null;
    }
    if (this.countdownTimer !== null) {
      window.clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
    this.ctx.overlayContainer.innerHTML = '';
  }

  private handlePacket(packet: NetworkPacket): void {
    if (packet.type === PKT_LOBBY_STATE) {
      const payload = packet.payload as LobbyAvatarStatePacket | undefined;
      if (!payload) return;
      const avatar = this.avatars.get(packet.senderId);
      if (!avatar) return;
      avatar.targetPos.set(payload.x, payload.y, payload.z);
      avatar.targetRotY = payload.rotY;
    } else if (packet.type === PKT_LOBBY_VOTE) {
      const payload = packet.payload as LobbyVotePacket | undefined;
      if (!payload?.gameId || this.voteResolving) return;
      this.votes.set(packet.senderId, payload.gameId);
      this.refreshAllPortalSigns();
      this.renderLobbyHud();
      this.checkAllVoted();
    } else if (packet.type === PKT_LOBBY_VOTE_RESOLVE) {
      const payload = packet.payload as LobbyVoteResolvePacket | undefined;
      if (!payload) return;
      this.executeVoteResolution(payload);
    }
  }

  public update(dt: number): void {
    this.elapsed += dt;

    if (this.centerCore) {
      this.centerCore.rotation.y += dt * 0.9;
      this.centerCore.rotation.x += dt * 0.45;
      this.centerCore.position.y = 2.6 + Math.sin(this.elapsed * 2.2) * 0.2;
    }
    if (this.centerRingA) {
      this.centerRingA.rotation.x += dt * 1.1;
      this.centerRingA.rotation.y += dt * 0.7;
    }
    if (this.centerRingB) {
      this.centerRingB.rotation.y -= dt * 0.9;
      this.centerRingB.rotation.z += dt * 0.6;
    }
    if (this.shopHologram) {
      this.shopHologram.rotation.y += dt * 1.6;
      this.shopHologram.position.y = 2.05 + Math.sin(this.elapsed * 2.8) * 0.16;
    }
    for (const p of this.portals) {
      p.propGroup.rotation.y += dt * 1.1;
    }
    if (this.starfield) {
      this.starfield.rotation.y += dt * 0.012;
    }

    const localId = this.ctx.bridge.getLocalPlayer().id;
    const localAvatar = this.avatars.get(localId);

    // Animate lively NPCs & proximity speech bubbles
    for (const npc of this.npcs) {
      const t = this.elapsed * npc.patrolSpeed + npc.phase;
      const nx = npc.basePos.x + Math.cos(t) * npc.patrolRadius;
      const nz = npc.basePos.z + Math.sin(t * 0.7) * (npc.patrolRadius * 0.6);
      npc.group.position.set(nx, npc.basePos.y, nz);
      npc.headGroup.position.y = 1.78 + Math.sin(this.elapsed * 3.8 + npc.phase) * 0.06;

      if (localAvatar) {
        const dist = localAvatar.group.position.distanceTo(npc.group.position);
        const near = dist < NPC_SPEECH_DIST;
        npc.speechSprite.visible = near;
        if (near) {
          const desiredYaw = Math.atan2(
            localAvatar.group.position.x - npc.group.position.x,
            localAvatar.group.position.z - npc.group.position.z
          );
          npc.group.rotation.y = this.lerpAngle(npc.group.rotation.y, desiredYaw, Math.min(1, dt * 8));
        } else {
          npc.group.rotation.y = Math.atan2(-Math.sin(t), Math.cos(t * 0.7));
        }
      }
    }

    if (localAvatar) {
      if (!this.shopOpen && !this.voteResolving) {
        const axis = this.ctx.input.getMoveAxis();
        const canSprint = this.ctx.economy.hasLobbySprint();
        const isSprinting =
          canSprint &&
          (this.ctx.input.isDown('ShiftLeft') || this.ctx.input.isDown('ShiftRight')) &&
          (axis.x !== 0 || axis.z !== 0);
        const speedNow = isSprinting ? MOVE_SPEED * 1.65 : MOVE_SPEED;

        if (axis.x !== 0 || axis.z !== 0) {
          localAvatar.group.position.x += axis.x * speedNow * dt;
          localAvatar.group.position.z += axis.z * speedNow * dt;

          if (isSprinting && this.trails && Math.random() < 0.45) {
            this.trails.spawn('sprint-dust', localAvatar.group.position);
          }

          // Keep inside the grand two-wing hall bounds
          localAvatar.group.position.x = THREE.MathUtils.clamp(
            localAvatar.group.position.x,
            -25.0,
            25.0
          );
          localAvatar.group.position.z = THREE.MathUtils.clamp(
            localAvatar.group.position.z,
            -12.5,
            13.2
          );

          // Keep out of central pedestal
          const distCenter = Math.hypot(
            localAvatar.group.position.x,
            localAvatar.group.position.z
          );
          if (distCenter < 2.3 && distCenter > 0.001) {
            const push = 2.3 / distCenter;
            localAvatar.group.position.x *= push;
            localAvatar.group.position.z *= push;
          }

          const desiredRot = Math.atan2(axis.x, axis.z);
          localAvatar.group.rotation.y = this.lerpAngle(
            localAvatar.group.rotation.y,
            desiredRot,
            Math.min(1, dt * 12)
          );
        }

        const floorY = this.getFloorHeight(localAvatar.group.position.x);
        const spaceDown = this.ctx.input.isDown('Space');
        if (
          this.ctx.economy.hasLobbyJump() &&
          spaceDown &&
          !this.prevSpaceDown &&
          localAvatar.group.position.y <= floorY + 0.05
        ) {
          localAvatar.velY = JUMP_VELOCITY;
          this.ctx.sound.playJump();
          this.ctx.spawnParticleBurst(
            localAvatar.group.position,
            localAvatar.profile.appearance.accentColor,
            10,
            4.5
          );
        }
        this.prevSpaceDown = spaceDown;
      }

      const floorY = this.getFloorHeight(localAvatar.group.position.x);
      if (localAvatar.group.position.y > floorY || localAvatar.velY !== 0) {
        localAvatar.velY += GRAVITY * dt;
        localAvatar.group.position.y += localAvatar.velY * dt;
        if (localAvatar.group.position.y <= floorY) {
          localAvatar.group.position.y = floorY;
          localAvatar.velY = 0;
        }
      } else {
        localAvatar.group.position.y = floorY;
      }

      // Check proximity to 8 Game Portals & Shop Stand
      let closestPortal: PortalStation | null = null;
      let closestDist = PORTAL_INTERACT_DIST;
      for (const station of this.portals) {
        const d = Math.hypot(
          localAvatar.group.position.x - station.position.x,
          localAvatar.group.position.z - station.position.z
        );
        const activeZone = !station.entry.locked && d < PORTAL_INTERACT_DIST;
        station.floorRingMat.opacity = station.entry.locked ? 0.22 : activeZone ? 0.98 : 0.55;
        if (d < closestDist) {
          closestDist = d;
          closestPortal = station;
        }
      }

      const shopDist = Math.hypot(
        localAvatar.group.position.x - SHOP_POS.x,
        localAvatar.group.position.z - SHOP_POS.z
      );
      const isNearShop = shopDist < SHOP_INTERACT_DIST;
      if (this.shopFloorRingMat) {
        this.shopFloorRingMat.opacity = isNearShop ? 1.0 : 0.6;
      }

      if (closestPortal !== this.nearPortal || isNearShop !== this.nearShop) {
        this.nearPortal = closestPortal;
        this.nearShop = isNearShop;
        if (!isNearShop && this.shopOpen) {
          this.shopOpen = false;
        }
        this.renderLobbyHud();
      }

      const eDown = this.ctx.input.isDown('KeyE');
      if (eDown && !this.prevEDown && !this.voteResolving) {
        if (this.shopOpen) {
          this.ctx.sound.playUiClick();
          this.shopOpen = false;
          this.renderLobbyHud();
        } else if (this.nearShop) {
          this.ctx.sound.playUiClick();
          this.shopOpen = true;
          this.shopMessage = '';
          this.renderLobbyHud();
        } else if (this.nearPortal && !this.nearPortal.entry.locked) {
          this.ctx.sound.playUiClick();
          this.castLocalVote(this.nearPortal.entry.id);
        }
      }
      this.prevEDown = eDown;

      // Smooth camera tracking the player across the huge two-wing hall
      const desiredCamX = localAvatar.group.position.x * 0.85;
      const desiredCamZ = localAvatar.group.position.z * 0.78 + 16.5;
      this.ctx.camera.position.x = THREE.MathUtils.lerp(
        this.ctx.camera.position.x,
        desiredCamX,
        Math.min(1, dt * 4.5)
      );
      this.ctx.camera.position.y = THREE.MathUtils.lerp(
        this.ctx.camera.position.y,
        13.2 + localAvatar.group.position.y * 0.5,
        Math.min(1, dt * 4.5)
      );
      this.ctx.camera.position.z = THREE.MathUtils.lerp(
        this.ctx.camera.position.z,
        desiredCamZ,
        Math.min(1, dt * 4.5)
      );
      this.ctx.camera.lookAt(
        localAvatar.group.position.x * 0.85,
        localAvatar.group.position.y + 1.4,
        localAvatar.group.position.z * 0.78 - 1.5
      );

      this.netSyncTimer += dt;
      if (this.netSyncTimer >= 0.05) {
        this.netSyncTimer = 0;
        this.ctx.bridge.sendPacket<LobbyAvatarStatePacket>(PKT_LOBBY_STATE, {
          x: localAvatar.group.position.x,
          y: localAvatar.group.position.y,
          z: localAvatar.group.position.z,
          rotY: localAvatar.group.rotation.y,
        });
      }
    }

    for (const avatar of this.avatars.values()) {
      if (avatar.id !== localId) {
        const netT = smoothNetLerp(dt, 0.28);
        avatar.group.position.lerp(avatar.targetPos, netT);
        avatar.group.rotation.y = this.lerpAngle(
          avatar.group.rotation.y,
          avatar.targetRotY,
          netT
        );
      }
      const distMoved = avatar.group.position.distanceTo(avatar.prevPos);
      const speed = distMoved / Math.max(dt, 0.001);
      avatar.prevPos.copy(avatar.group.position);

      animateAvatarRig(avatar.rig, dt, this.elapsed, avatar.bobPhase, speed);

      const trailId = avatar.profile.cosmetics.trailId;
      if (trailId && speed > 0.9 && this.trails) {
        avatar.trailTimer += dt;
        if (avatar.trailTimer >= 0.06) {
          avatar.trailTimer = 0;
          this.trails.spawn(trailId, avatar.group.position);
        }
      }
    }

    this.trails?.update(dt);
  }

  private lerpAngle(a: number, b: number, t: number): number {
    let diff = b - a;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * t;
  }

  private renderLobbyHud(): void {
    const snap = this.ctx.bridge.getSnapshot();
    const econ = this.ctx.economy.getState();
    const catalog = this.ctx.getCatalog();

    const votedCount = snap.players.filter((p) => this.votes.has(p.id)).length;
    const voteRows = snap.players
      .map((p) => {
        const gId = this.votes.get(p.id);
        const gameTitle = catalog.find((c) => c.id === gId)?.title;
        return `
          <div class="ta-vote-row">
            <span class="ta-dot" style="background:${p.color};box-shadow:0 0 6px ${p.color}"></span>
            <span class="ta-vote-player">${this.escapeHtml(p.name)}</span>
            <span class="ta-vote-choice ${gameTitle ? 'has-voted' : ''}">
              ${gameTitle ? this.escapeHtml(gameTitle) : 'wartet…'}
            </span>
          </div>
        `;
      })
      .join('');

    let promptHtml = '';
    if (!this.shopOpen && !this.voteResolving) {
      if (this.nearShop) {
        promptHtml = `
          <div class="ta-interact-prompt is-shop">
            <kbd>E</kbd> <span>Cosmetics-Shop öffnen</span>
          </div>
        `;
      } else if (this.nearPortal) {
        if (this.nearPortal.entry.locked) {
          promptHtml = `
            <div class="ta-interact-prompt is-locked">
              <span>🔒 ${this.escapeHtml(this.nearPortal.entry.title)} — Coming Soon</span>
            </div>
          `;
        } else {
          const myVote = this.votes.get(snap.localPlayer.id);
          const alreadyVotedThis = myVote === this.nearPortal.entry.id;
          promptHtml = `
            <div class="ta-interact-prompt" style="--prompt-accent:${this.nearPortal.entry.accentColor}">
              <kbd>E</kbd>
              <span>
                ${
                  alreadyVotedThis
                    ? `✓ Deine Stimme: ${this.escapeHtml(this.nearPortal.entry.title)}`
                    : `Für „${this.escapeHtml(this.nearPortal.entry.title)}“ abstimmen`
                }
              </span>
            </div>
          `;
        }
      }
    }

    const activeSlotEquippedId =
      this.shopTab === 'cape'
        ? econ.equippedCosmetics.capeId
        : this.shopTab === 'hat'
          ? econ.equippedCosmetics.hatId
          : this.shopTab === 'trail'
            ? econ.equippedCosmetics.trailId
            : null;

    const slotItems = COSMETIC_ITEMS.filter((item) => item.slot === this.shopTab);
    const tabs: Array<{ slot: CosmeticSlot; label: string }> = [
      { slot: 'cape', label: 'Rücken & Capes' },
      { slot: 'hat', label: 'Kopfbedeckungen' },
      { slot: 'trail', label: 'Lauf-Trails' },
      { slot: 'skill', label: '⚡ Lobby-Skills' },
    ];

    const shopHtml = this.shopOpen
      ? `
        <div class="ta-shop-backdrop">
          <div class="ta-shop-modal">
            <div class="ta-shop-header">
              <div>
                <span class="ta-roulette-eyebrow">TAFELARCADE · COSMETICS-SHOP</span>
                <h2>Umhänge, Hüte & Trails</h2>
              </div>
              <div class="ta-shop-header-right">
                <span class="ta-coins-pill">
                  <span class="ta-coin-icon">◈</span>
                  <strong>${econ.coins}</strong>
                  <span class="ta-coin-label">Coins</span>
                </span>
                <button class="ta-btn ta-btn-ghost" data-shop-close>Schließen [E]</button>
              </div>
            </div>

            <div class="ta-shop-tabs">
              ${tabs
                .map(
                  (t) => `
                <button class="ta-shop-tab ${this.shopTab === t.slot ? 'is-active' : ''}" data-shop-tab="${t.slot}">
                  ${t.label}
                </button>
              `
                )
                .join('')}
              ${
                activeSlotEquippedId
                  ? `<button class="ta-btn ta-btn-ghost ta-btn-compact" data-shop-unequip="${this.shopTab}">Slot ablegen</button>`
                  : ''
              }
            </div>

            ${
              this.shopMessage
                ? `<div class="ta-shop-msg">${this.escapeHtml(this.shopMessage)}</div>`
                : ''
            }
            <div class="ta-shop-grid">
              ${slotItems
                .map((item) => {
                  const owned = econ.ownedCosmetics.includes(item.id);
                  const equipped = activeSlotEquippedId === item.id;
                  const canAfford = econ.coins >= item.price;
                  let btnHtml = '';
                  if (item.slot === 'skill' && owned) {
                    btnHtml = `<span class="ta-equipped-pill">✓ Dauerhaft aktiv</span>`;
                  } else if (equipped) {
                    btnHtml = `<span class="ta-equipped-pill">✓ Ausgerüstet</span>`;
                  } else if (owned) {
                    btnHtml = `<button class="ta-btn ta-btn-ghost" data-shop-equip="${item.id}" data-shop-slot="${item.slot}">Ausrüsten</button>`;
                  } else {
                    btnHtml = `<button class="ta-btn ta-btn-primary" data-shop-buy="${item.id}" ${
                      canAfford ? '' : 'disabled'
                    }>◈ ${item.price} Kaufen</button>`;
                  }

                  return `
                    <article class="ta-skin-card ${equipped ? 'is-equipped' : ''}" style="--skin-accent:${item.swatchColor}">
                      <div class="ta-skin-top">
                        <span class="ta-skin-swatch" style="background:linear-gradient(135deg, ${item.swatchColor}, ${item.secondaryColor ?? item.swatchColor});box-shadow:0 0 14px ${item.swatchColor}"></span>
                        <div>
                          <div class="ta-skin-name">${this.escapeHtml(item.name)}</div>
                          <span class="ta-card-badge">${item.badge}</span>
                        </div>
                      </div>
                      <p class="ta-skin-desc">${this.escapeHtml(item.description)}</p>
                      <div class="ta-skin-foot">
                        <span class="ta-skin-price">◈ ${item.price} Coins</span>
                        ${btnHtml}
                      </div>
                    </article>
                  `;
                })
                .join('')}
            </div>
          </div>
        </div>
      `
      : '';

    this.ctx.uiContainer.innerHTML = `
      <div class="ta-lobby-hud">
        <div class="ta-vote-tracker">
          <div class="ta-vote-tracker-head">
            <span>Portal-Abstimmung</span>
            <strong>${votedCount} / ${snap.players.length}</strong>
          </div>
          <div class="ta-vote-rows">${voteRows}</div>
          <div class="ta-vote-hint">West: Spiele 1–4 · Ost: Spiele 5–8 · <kbd>E</kbd> zum Abstimmen</div>
        </div>

        ${promptHtml}
        ${shopHtml}

        <div class="ta-controls-dock">
          <div class="ta-key-group"><kbd>WASD</kbd> / <kbd>↑↓←→</kbd> Erkunden</div>
          ${
            this.ctx.economy.hasLobbyJump()
              ? '<div class="ta-key-group"><kbd>Leertaste</kbd> Springen</div>'
              : ''
          }
          ${
            this.ctx.economy.hasLobbySprint()
              ? '<div class="ta-key-group"><kbd>Shift</kbd> Sprinten</div>'
              : ''
          }
          <div class="ta-key-group"><kbd>E</kbd> Portal / Shop nutzen</div>
          ${
            snap.mode === 'standalone'
              ? '<div class="ta-dev-tip">Multi-Tab Dev-Modus: Öffne einen 2. Tab für Coop & Voting!</div>'
              : ''
          }
        </div>
      </div>
    `;

    const closeBtn = this.ctx.uiContainer.querySelector<HTMLButtonElement>('[data-shop-close]');
    if (closeBtn) {
      closeBtn.addEventListener('click', () => {
        this.ctx.sound.playUiClick();
        this.shopOpen = false;
        this.renderLobbyHud();
      });
    }

    this.ctx.uiContainer
      .querySelectorAll<HTMLButtonElement>('[data-shop-tab]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          const slot = btn.dataset.shopTab as CosmeticSlot | undefined;
          if (!slot) return;
          this.ctx.sound.playUiClick();
          this.shopTab = slot;
          this.shopMessage = '';
          this.renderLobbyHud();
        });
      });

    const unequipBtn = this.ctx.uiContainer.querySelector<HTMLButtonElement>('[data-shop-unequip]');
    if (unequipBtn) {
      unequipBtn.addEventListener('click', () => {
        const slot = unequipBtn.dataset.shopUnequip as CosmeticSlot | undefined;
        if (!slot) return;
        this.ctx.sound.playUiClick();
        this.ctx.economy.equipCosmetic(slot, null);
        this.shopMessage = 'Accessoire abgelegt.';
        this.renderLobbyHud();
      });
    }

    this.ctx.uiContainer
      .querySelectorAll<HTMLButtonElement>('[data-shop-buy]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.shopBuy;
          if (!id) return;
          const res = this.ctx.economy.buyCosmetic(id);
          if (res.ok) this.ctx.sound.playCoinJingle();
          else this.ctx.sound.playUiClick();
          this.shopMessage = res.ok ? 'Cosmetic gekauft & ausgerüstet!' : (res.error ?? '');
          this.renderLobbyHud();
        });
      });

    this.ctx.uiContainer
      .querySelectorAll<HTMLButtonElement>('[data-shop-equip]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.shopEquip;
          const slot = btn.dataset.shopSlot as CosmeticSlot | undefined;
          if (!id || !slot) return;
          this.ctx.sound.playUiClick();
          this.ctx.economy.equipCosmetic(slot, id);
          this.shopMessage = 'Cosmetic ausgerüstet!';
          this.renderLobbyHud();
        });
      });
  }

  private escapeHtml(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  public destroy(): void {
    this.clearVoteResolutionUi();
    this.trails?.destroy();
    this.trails = null;
    this.unsubSession?.();
    this.unsubPacket?.();
    this.unsubEconomy?.();
    this.unsubSession = null;
    this.unsubPacket = null;
    this.unsubEconomy = null;
    this.avatars.clear();
    this.portals = [];
    this.npcs = [];
    this.votes.clear();
    this.centerCore = null;
    this.centerRingA = null;
    this.centerRingB = null;
    this.shopHologram = null;
    this.shopFloorRingMat = null;
    this.starfield = null;
  }
}

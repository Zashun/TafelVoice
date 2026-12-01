import * as THREE from 'three';
import type { IMinigame, MinigameContext } from '../../core/GameManager';
import { smoothNetLerp, type NetworkPacket, type PlayerProfile } from '../../core/HostBridge';
import { animateAvatarRig, buildAvatarRig, type AvatarRig } from '../../core/AvatarBuilder';
import { createStarfield, disposeObject3D } from '../../core/ProceduralUtils';
import {
  VaultRpgStore,
  getUpgradeCost,
  MAX_GEAR_TIER,
  type HeroClass,
  type VaultRpgEquipment,
} from './VaultRpgStore';
import {
  buildClassGearVisuals,
  buildHexShieldDome,
  buildLootDropVisual,
  buildVaultEnemyMesh,
  createHealPlusTexture,
  createVaultPbrTextures,
  isBossKind,
  SoulsHealthBar,
  type HeroGearVisuals,
  type LootDropKind,
  type ProceduralTextureSet,
  type VaultEnemyKind,
} from './VaultVisuals';
import {
  DIFFICULTIES,
  generateDungeonLayout,
  STORY_MISSIONS,
  type DifficultyId,
  type DungeonLayout,
} from './VaultDungeonGen';

type VrMode = 'class-lobby' | 'hub-base' | 'dungeon';
type StationKind = 'forge' | 'terminal' | 'chest';

interface SkillMeta {
  key: '1' | '2' | '3' | '4';
  name: string;
  icon: string;
  cd: number;
  desc: string;
  detailFn: (dmgMult: number) => string;
}

const CLASS_META: Record<
  HeroClass,
  {
    name: string;
    role: string;
    color: string;
    lmb: string;
    rmb: string;
    baseHp: number;
    skills: [SkillMeta, SkillMeta, SkillMeta, SkillMeta];
  }
> = {
  vanguard: {
    name: 'Vanguard',
    role: 'Tank · Breitschwert & Energieschild',
    color: '#00c8ff',
    lmb: 'Breitschwert-Hieb',
    rmb: 'Energieschild-Block (Ausdauer)',
    baseHp: 220,
    skills: [
      {
        key: '1',
        name: 'Wirbelsturm',
        icon: '🌀',
        cd: 5.5,
        desc: '360° Schwert-Schockwelle',
        detailFn: (m) => `Verursacht ${Math.round(68 * m)} Flächenschaden in einem 6 m Radius um dich herum.`,
      },
      {
        key: '2',
        name: 'Schild-Ansturm',
        icon: '🛡',
        cd: 6.5,
        desc: 'Dash + Betäubung',
        detailFn: (m) => `Stürmt 7 m nach vorne, verursacht ${Math.round(52 * m)} Schaden und betäubt Gegner für 2,4 Sek.`,
      },
      {
        key: '3',
        name: 'Kriegsschrei',
        icon: '📯',
        cd: 10,
        desc: 'Spott + Team-Rüstung',
        detailFn: () => `Spottet alle Gegner (13 m) für 6 Sek. und gewährt dem gesamten Team 35 % Schadensreduktion für 7 Sek.`,
      },
      {
        key: '4',
        name: 'Meteor-Sprung',
        icon: '☄',
        cd: 13,
        desc: 'Sprung-Stampfer + Beben',
        detailFn: (m) => `Springt zum Mauszeiger, schlägt mit ${Math.round(115 * m)} AoE-Schaden ein und betäubt Gegner für 2 Sek.`,
      },
    ],
  },
  arcanist: {
    name: 'Arcanist',
    role: 'DD · Arkangewehr & Orbit-Magie',
    color: '#ff2e93',
    lmb: 'Arkan-Salve (18er Magazin, R = Nachladen)',
    rmb: 'Geladener Arkan-Bolzen',
    baseHp: 145,
    skills: [
      {
        key: '1',
        name: 'Rail-Schuss',
        icon: '⚡',
        cd: 5.0,
        desc: 'Durchschlagender Energiestrahl',
        detailFn: (m) => `Feuert einen durchschlagenden Energie-Strahl (22 m), der alle getroffenen Gegner für ${Math.round(85 * m)} trifft.`,
      },
      {
        key: '2',
        name: 'Arkane Nova',
        icon: '❄',
        cd: 7.0,
        desc: 'Frost-Ring + Verlangsamung',
        detailFn: (m) => `Löst einen 7,5 m Frost-Ring für ${Math.round(58 * m)} Schaden aus und verlangsamt Gegner für 4,5 Sek. um 50 %.`,
      },
      {
        key: '3',
        name: 'Geschützturm',
        icon: '🔮',
        cd: 11,
        desc: 'Auto-Feuer Orbit-Kristall',
        detailFn: (m) => `Spawnt für 12 Sek. einen Kristall-Turm, der alle 0,5 Sek. automatisch für ${Math.round(24 * m)} Schaden feuert.`,
      },
      {
        key: '4',
        name: 'Orbit-Laser',
        icon: '🛰',
        cd: 14,
        desc: '5-fach Orbital-Bombardement',
        detailFn: (m) => `Ruft 5 Orbit-Laser ins Zielgebiet, die je ${Math.round(82 * m)} Flächenschaden verursachen.`,
      },
    ],
  },
  medic: {
    name: 'Tech-Medic',
    role: 'Support · Nano-Stab & Schild-Kuppeln',
    color: '#00ff9d',
    lmb: 'Nano-Puls-Strahl',
    rmb: 'Heil-Strahl (Verbündete heilen)',
    baseHp: 165,
    skills: [
      {
        key: '1',
        name: 'Heil-Granate',
        icon: '💚',
        cd: 6.5,
        desc: 'Große Heil-Zone am Boden',
        detailFn: (m) => {
          const perSec = Math.round(44 * m);
          return `Wirft eine Heil-Granate: Heilt über 6,5 Sek. insgesamt ${Math.round(perSec * 6.5)} HP (${perSec} HP/Sek.) in einer 5,2 m Zone.`;
        },
      },
      {
        key: '2',
        name: 'Schild-Kuppel',
        icon: '🌐',
        cd: 11,
        desc: 'Hex-Team-Schutzkuppel',
        detailFn: () => `Erzeugt für 7 Sek. eine 5,6 m Hexagon-Schildkuppel, die eingehenden Schaden im Inneren um 65 % reduziert.`,
      },
      {
        key: '3',
        name: 'Nano-Stim',
        icon: '💉',
        cd: 10,
        desc: 'Tempo & Feuerrate für alle',
        detailFn: () => `Gewährt dem gesamten Team für 7,5 Sek. +32 % Lauftempo und +28 % Angriffs-/Feuerrate.`,
      },
      {
        key: '4',
        name: 'Überladung',
        icon: '✨',
        cd: 13,
        desc: 'Heilt Team & trifft Gegner',
        detailFn: (m) => `Feuert einen 22 m Überladungs-Strahl: Verursacht ${Math.round(95 * m)} Schaden an Gegnern & heilt Verbündete um ${Math.round(65 * m)} HP.`,
      },
    ],
  },
};

interface LobbyMemberState {
  id: string;
  name: string;
  heroClass: HeroClass;
  ready: boolean;
  level: number;
  equipment: VaultRpgEquipment;
}

interface HeroActor {
  id: string;
  name: string;
  heroClass: HeroClass;
  level: number;
  equipment: VaultRpgEquipment;
  x: number;
  y: number;
  z: number;
  prevX: number;
  prevZ: number;
  targetX: number;
  targetY: number;
  targetZ: number;
  rotY: number;
  targetRotY: number;
  hp: number;
  maxHp: number;
  stamina: number;
  maxStamina: number;
  ammo: number;
  maxAmmo: number;
  reloadTimer: number;
  shieldUp: boolean;
  armorBuffTimer: number;
  stimBuffTimer: number;
  leapTimer: number;
  leapStartX: number;
  leapStartZ: number;
  leapEndX: number;
  leapEndZ: number;
  swordSwingTimer: number;
  muzzleFlashTimer: number;
  primaryCd: number;
  secondaryCd: number;
  skillCds: [number, number, number, number];
  damageDealt: number;
  healingDone: number;
  kills: number;
  lastPrimarySeq: number;
  lastSecondarySeq: number;
  lastReloadSeq: number;
  lastSkillSeqs: [number, number, number, number];
  rig: AvatarRig;
  gear: HeroGearVisuals;
  hpBar: SoulsHealthBar;
  healBeamLine: THREE.Line;
  healBeamGeo: THREE.BufferGeometry;
  healBeamMat: THREE.LineBasicMaterial;
}

interface DungeonEnemy {
  id: number;
  kind: VaultEnemyKind;
  room: number;
  x: number;
  z: number;
  targetX: number;
  targetZ: number;
  hp: number;
  maxHp: number;
  radius: number;
  attackTimer: number;
  specialTimer: number;
  shieldPhaseTimer: number;
  laserAngle: number;
  stunTimer: number;
  slowTimer: number;
  tauntTargetId: string | null;
  tauntTimer: number;
  hitFlash: number;
  group: THREE.Group;
  coreMat: THREE.MeshStandardMaterial;
  shieldVisual?: THREE.Mesh;
  hpBar: SoulsHealthBar;
}

interface ActiveProj {
  id: number;
  fromEnemy: boolean;
  ownerId: string;
  x: number;
  z: number;
  vx: number;
  vz: number;
  dmg: number;
  pierce: boolean;
  hitIds: Set<number>;
  life: number;
  color: string;
  mesh: THREE.Mesh;
}

interface ActiveZone {
  id: number;
  kind: 'enemy-slam' | 'heal-zone' | 'shield-dome' | 'orbital-strike' | 'hazard-trap';
  ownerId: string;
  x: number;
  z: number;
  radius: number;
  timer: number;
  maxTimer: number;
  tickTimer: number;
  dmgOrHeal: number;
  obj: THREE.Object3D;
  mat: THREE.MeshBasicMaterial;
}

interface ActiveTurret {
  id: number;
  ownerId: string;
  x: number;
  z: number;
  life: number;
  fireCd: number;
  dmg: number;
  mesh: THREE.Group;
}

interface FloorLoot {
  id: number;
  kind: LootDropKind;
  amount: number;
  x: number;
  z: number;
  group: THREE.Group;
}

interface FlyingGrenade {
  mesh: THREE.Mesh;
  startX: number;
  startZ: number;
  endX: number;
  endZ: number;
  age: number;
  duration: number;
}

interface HealPlusParticle {
  sprite: THREE.Sprite;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  maxAge: number;
}

interface BeamEffect {
  line: THREE.Line;
  geo: THREE.BufferGeometry;
  mat: THREE.LineBasicMaterial;
  age: number;
  maxAge: number;
}

interface ShockRing {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  maxAge: number;
  maxScale: number;
}

interface LootChest {
  id: number;
  room: number;
  x: number;
  z: number;
  opened: boolean;
  group: THREE.Group;
}

interface FloatingNum {
  el: HTMLDivElement;
  worldPos: THREE.Vector3;
  age: number;
}

interface SkillVfxPacket {
  kind: 'shockring' | 'beam' | 'heal-grenade' | 'heal-aura' | 'burst';
  x: number;
  z: number;
  toX?: number;
  toZ?: number;
  color: string;
  scale?: number;
}

interface DamagePopupPacket {
  x: number;
  z: number;
  val: number;
  style: 'normal' | 'crit' | 'heal';
}

interface VrInputPacket {
  moveX: number;
  moveZ: number;
  aimX: number;
  aimZ: number;
  lmbHeld: boolean;
  primarySeq: number;
  rmbHeld: boolean;
  secondarySeq: number;
  reloadSeq: number;
  skillSeqs: [number, number, number, number];
}

interface VrStatePacket {
  mode: VrMode;
  missionId: string;
  missionSeed: number;
  endlessDepth: number;
  difficultyId: DifficultyId;
  heroes: Array<{
    id: string;
    heroClass: HeroClass;
    x: number;
    y: number;
    z: number;
    rotY: number;
    hp: number;
    maxHp: number;
    stamina: number;
    ammo: number;
    reloadTimer: number;
    shieldUp: boolean;
    swordSwingTimer: number;
    muzzleFlashTimer: number;
    skillCds: [number, number, number, number];
    damageDealt: number;
    healingDone: number;
    kills: number;
  }>;
  enemies: Array<{
    id: number;
    kind: VaultEnemyKind;
    x: number;
    z: number;
    hp: number;
    maxHp: number;
    shieldActive: boolean;
  }>;
  projectiles: Array<{ id: number; x: number; z: number; color: string }>;
  zones: Array<{
    id: number;
    kind: ActiveZone['kind'];
    x: number;
    z: number;
    radius: number;
  }>;
  turrets: Array<{ id: number; x: number; z: number }>;
  loots: Array<{ id: number; kind: LootDropKind; amount: number; x: number; z: number }>;
  chestsOpened: boolean[];
  gatesOpen: boolean[];
  currentRoom: number;
  dungeonStatus: 'playing' | 'won' | 'failed';
  banner: string;
}

const PKT_VR_LOBBY_PICK = 'VR_LOBBY_PICK';
const PKT_VR_LOBBY_SYNC = 'VR_LOBBY_SYNC';
const PKT_VR_ENTER_BASE = 'VR_ENTER_BASE';
const PKT_VR_GEAR_SYNC = 'VR_GEAR_SYNC';
const PKT_VR_START_MISSION = 'VR_START_MISSION';
const PKT_VR_RETURN_BASE = 'VR_RETURN_BASE';
const PKT_VR_INPUT = 'VR_INPUT';
const PKT_VR_STATE = 'VR_STATE';
const PKT_VR_LOOT_GRANT = 'VR_LOOT_GRANT';
const PKT_VR_LOOT_PICKUP = 'VR_LOOT_PICKUP';
const PKT_VR_SKILL_VFX = 'VR_SKILL_VFX';
const PKT_VR_DAMAGE_POPUP = 'VR_DAMAGE_POPUP';

const NET_SYNC_INTERVAL = 1 / 22; // 22 Hz fixed tickrate to prevent WebRTC buffer buildup

export class VaultRaidersGame implements IMinigame {
  public readonly id = 'vault-raiders';
  public readonly title = 'Vault Raiders';

  private ctx!: MinigameContext;
  private rpgStore!: VaultRpgStore;
  private textures!: ProceduralTextureSet;
  private healPlusTex!: THREE.CanvasTexture;

  private mode: VrMode = 'class-lobby';
  private lobbyMembers = new Map<string, LobbyMemberState>();
  private openBaseModal: StationKind | null = null;
  private nearbyStation: StationKind | null = null;
  private selectedDifficulty: DifficultyId = 'normal';

  private envGroup = new THREE.Group();
  private heroes: HeroActor[] = [];
  private heroMap = new Map<string, HeroActor>();
  private remoteInputs = new Map<string, VrInputPacket>();

  private enemies = new Map<number, DungeonEnemy>();
  private projectiles = new Map<number, ActiveProj>();
  private zones = new Map<number, ActiveZone>();
  private turrets = new Map<number, ActiveTurret>();
  private floorLoots = new Map<number, FloorLoot>();
  private flyingGrenades: FlyingGrenade[] = [];
  private healPlusParticles: HealPlusParticle[] = [];
  private beams: BeamEffect[] = [];
  private shockRings: ShockRing[] = [];
  private chests: LootChest[] = [];
  private gateMeshes: THREE.Mesh[] = [];
  private gatesOpen: boolean[] = [];
  private pillars: Array<{ x: number; z: number; radius: number }> = [];
  private torchLights: THREE.PointLight[] = [];

  private activeLayout: DungeonLayout | null = null;
  private currentRoom = 1;
  private dungeonStatus: 'playing' | 'won' | 'failed' = 'playing';
  private banner = '';
  private bannerTimer = 0;
  private hitStopTimer = 0;
  private endlessDepth = 1;

  private nextEnemyId = 1;
  private nextProjId = 1;
  private nextZoneId = 1;
  private nextTurretId = 1;
  private nextLootId = 1;

  private raycaster = new THREE.Raycaster();
  private floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private ndc = new THREE.Vector2();
  private aimWorld = new THREE.Vector3(0, 0, -4);
  private lmbHeld = false;
  private rmbHeld = false;
  private primarySeq = 0;
  private secondarySeq = 0;
  private reloadSeq = 0;
  private skillSeqs: [number, number, number, number] = [0, 0, 0, 0];
  private prevSentSeqSum = 0;
  private prevKeyE = false;

  private elapsed = 0;
  private netTimer = 0;
  private hudTimer = 0;
  private dmgLayer: HTMLDivElement | null = null;
  private floatingNums: FloatingNum[] = [];

  private projGeo = new THREE.SphereGeometry(0.24, 8, 8);
  private unsubPacket: (() => void) | null = null;
  private unsubSession: (() => void) | null = null;

  private boundPointerMove: (e: PointerEvent) => void;
  private boundPointerDown: (e: PointerEvent) => void;
  private boundPointerUp: (e: PointerEvent) => void;
  private boundContextMenu: (e: MouseEvent) => void;
  private boundKeyDown: (e: KeyboardEvent) => void;

  constructor() {
    this.boundPointerMove = (e) => {
      const rect = this.ctx.renderer.domElement.getBoundingClientRect();
      this.ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.raycaster.setFromCamera(this.ndc, this.ctx.camera);
      this.raycaster.ray.intersectPlane(this.floorPlane, this.aimWorld);
    };
    this.boundPointerDown = (e) => {
      if (this.mode === 'class-lobby' || this.openBaseModal) return;
      if (e.button === 0) {
        this.lmbHeld = true;
        this.primarySeq += 1;
      } else if (e.button === 2) {
        this.rmbHeld = true;
        this.secondarySeq += 1;
      }
    };
    this.boundPointerUp = (e) => {
      if (e.button === 0) this.lmbHeld = false;
      if (e.button === 2) this.rmbHeld = false;
    };
    this.boundContextMenu = (e) => e.preventDefault();
    this.boundKeyDown = (e) => {
      if (this.mode === 'class-lobby') return;
      if (e.code === 'Escape' && this.openBaseModal) {
        this.openBaseModal = null;
        this.renderHud();
        return;
      }
      if (this.openBaseModal) return;
      if (e.code === 'Digit1') this.skillSeqs[0] += 1;
      else if (e.code === 'Digit2') this.skillSeqs[1] += 1;
      else if (e.code === 'Digit3') this.skillSeqs[2] += 1;
      else if (e.code === 'Digit4') this.skillSeqs[3] += 1;
      else if (e.code === 'KeyR') this.reloadSeq += 1;
    };
  }

  public init(context: MinigameContext): void {
    this.ctx = context;
    this.rpgStore = new VaultRpgStore(context.bridge);
    this.textures = createVaultPbrTextures();
    this.healPlusTex = createHealPlusTexture();

    this.mode = 'class-lobby';
    this.openBaseModal = null;
    this.nearbyStation = null;
    this.lobbyMembers.clear();
    this.heroes = [];
    this.heroMap.clear();
    this.remoteInputs.clear();
    this.enemies.clear();
    this.projectiles.clear();
    this.zones.clear();
    this.turrets.clear();
    this.floorLoots.clear();
    this.flyingGrenades = [];
    this.healPlusParticles = [];
    this.beams = [];
    this.shockRings = [];
    this.chests = [];
    this.gateMeshes = [];
    this.gatesOpen = [];
    this.torchLights = [];
    this.floatingNums = [];
    this.activeLayout = null;
    this.elapsed = 0;
    this.netTimer = 0;
    this.hudTimer = 0;
    this.hitStopTimer = 0;

    this.setupLightingAndBackdrop();
    this.ctx.scene.add(this.envGroup);
    this.buildHubBaseEnvironment();

    this.syncLobbyRoster();
    this.broadcastLocalLobbyPick();
    this.renderHud();

    const dom = this.ctx.renderer.domElement;
    dom.addEventListener('pointermove', this.boundPointerMove);
    dom.addEventListener('pointerdown', this.boundPointerDown);
    window.addEventListener('pointerup', this.boundPointerUp);
    dom.addEventListener('contextmenu', this.boundContextMenu);
    window.addEventListener('keydown', this.boundKeyDown);

    this.unsubPacket = this.ctx.bridge.onPacket((p) => this.handlePacket(p));
    this.unsubSession = this.ctx.bridge.onSessionChange(() => {
      this.syncLobbyRoster();
      if (this.mode === 'class-lobby') {
        this.broadcastLocalLobbyPick();
        this.checkAllLobbyReadyHost();
        this.renderHud();
      } else {
        this.rebuildHeroActors();
      }
    });
  }

  // ==================== LIGHTING & ENVIRONMENTS ====================

  private setupLightingAndBackdrop(): void {
    const { scene, camera } = this.ctx;
    scene.background = new THREE.Color('#090713');
    scene.fog = new THREE.FogExp2('#090713', 0.014);
    camera.position.set(0, 15, 16);
    camera.lookAt(0, 1, 0);

    scene.add(new THREE.HemisphereLight('#a89eff', '#261438', 1.15));
    const dir = new THREE.DirectionalLight('#ffe4c4', 1.2);
    dir.position.set(14, 28, 12);
    dir.castShadow = true;
    scene.add(dir);
    scene.add(createStarfield(700, 150));
  }

  private clearEnvironment(): void {
    while (this.envGroup.children.length > 0) {
      const child = this.envGroup.children[0];
      this.envGroup.remove(child);
      disposeObject3D(child);
    }
    this.torchLights = [];
    this.gateMeshes = [];
    this.gatesOpen = [];
    this.chests = [];
    this.pillars = [];
    for (const id of Array.from(this.enemies.keys())) this.removeEnemy(id);
    for (const pr of this.projectiles.values()) this.ctx.scene.remove(pr.mesh);
    this.projectiles.clear();
    for (const z of this.zones.values()) {
      this.ctx.scene.remove(z.obj);
      disposeObject3D(z.obj);
    }
    this.zones.clear();
    for (const t of this.turrets.values()) {
      this.ctx.scene.remove(t.mesh);
      disposeObject3D(t.mesh);
    }
    this.turrets.clear();
    for (const id of Array.from(this.floorLoots.keys())) this.removeFloorLoot(id);
  }

  private addTorch(x: number, z: number, color = '#ff9436'): void {
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.22, 3.2, 8),
      new THREE.MeshStandardMaterial({ color: '#2b2438', metalness: 0.7, roughness: 0.4 })
    );
    pole.position.set(x, 1.6, z);
    const flame = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.32, 0),
      new THREE.MeshBasicMaterial({ color })
    );
    flame.position.set(x, 3.45, z);
    const light = new THREE.PointLight(color, 18, 18, 1.5);
    light.position.set(x, 3.7, z);
    this.envGroup.add(pole, flame, light);
    this.torchLights.push(light);
  }

  private buildHubBaseEnvironment(): void {
    this.clearEnvironment();
    this.ctx.scene.background = new THREE.Color('#0c0a1a');
    this.ctx.scene.fog = new THREE.FogExp2('#0c0a1a', 0.015);

    const floorMat = new THREE.MeshStandardMaterial({
      map: this.textures.floorMap,
      bumpMap: this.textures.floorBump,
      bumpScale: 0.14,
      roughness: 0.58,
      metalness: 0.28,
    });
    const floor = new THREE.Mesh(new THREE.CylinderGeometry(18, 19, 0.8, 32), floorMat);
    floor.position.y = -0.4;
    this.envGroup.add(floor);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(15.2, 16.0, 48),
      new THREE.MeshBasicMaterial({ color: '#9d5cff', side: THREE.DoubleSide, transparent: true, opacity: 0.55 })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.03;
    this.envGroup.add(ring);

    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const px = Math.cos(a) * 15.5;
      const pz = Math.sin(a) * 15.5;
      const pil = new THREE.Mesh(
        new THREE.CylinderGeometry(0.7, 0.9, 6.5, 8),
        new THREE.MeshStandardMaterial({
          map: this.textures.wallMap,
          bumpMap: this.textures.wallBump,
          bumpScale: 0.12,
          roughness: 0.6,
        })
      );
      pil.position.set(px, 3.25, pz);
      this.envGroup.add(pil);
      if (i % 2 === 0) this.addTorch(px * 0.86, pz * 0.86, '#ff9d3b');
    }

    // STATION 1: SCHMIEDE (-8.5, -4.5)
    const forgeGroup = new THREE.Group();
    forgeGroup.position.set(-8.5, 0, -4.5);
    const anvilBase = new THREE.Mesh(
      new THREE.BoxGeometry(2.8, 1.1, 1.8),
      new THREE.MeshStandardMaterial({ map: this.textures.metalMap, metalness: 0.78, roughness: 0.3 })
    );
    anvilBase.position.y = 0.55;
    const forgeGlow = new THREE.Mesh(
      new THREE.BoxGeometry(2.2, 0.25, 1.2),
      new THREE.MeshStandardMaterial({ color: '#ff6a00', emissive: '#ff4500', emissiveIntensity: 2.0 })
    );
    forgeGlow.position.y = 1.2;
    const forgeRing = new THREE.Mesh(
      new THREE.RingGeometry(2.3, 2.6, 28),
      new THREE.MeshBasicMaterial({ color: '#ff8800', side: THREE.DoubleSide, transparent: true, opacity: 0.65 })
    );
    forgeRing.rotation.x = -Math.PI / 2;
    forgeRing.position.y = 0.04;
    forgeGroup.add(anvilBase, forgeGlow, forgeRing);
    this.envGroup.add(forgeGroup);
    this.addTorch(-10.5, -6.2, '#ff6600');

    // STATION 2: MISSIONS-TERMINAL (0, -10.5)
    const termGroup = new THREE.Group();
    termGroup.position.set(0, 0, -10.5);
    const portalFrame = new THREE.Mesh(
      new THREE.TorusGeometry(2.8, 0.35, 10, 28),
      new THREE.MeshStandardMaterial({ color: '#261e45', metalness: 0.75, roughness: 0.25 })
    );
    portalFrame.position.y = 3.0;
    const portalCore = new THREE.Mesh(
      new THREE.CircleGeometry(2.45, 24),
      new THREE.MeshBasicMaterial({ color: '#9d5cff', transparent: true, opacity: 0.45, side: THREE.DoubleSide })
    );
    portalCore.position.y = 3.0;
    const termRing = new THREE.Mesh(
      new THREE.RingGeometry(2.8, 3.15, 28),
      new THREE.MeshBasicMaterial({ color: '#9d5cff', side: THREE.DoubleSide, transparent: true, opacity: 0.7 })
    );
    termRing.rotation.x = -Math.PI / 2;
    termRing.position.y = 0.04;
    termGroup.add(portalFrame, portalCore, termRing);
    this.envGroup.add(termGroup);

    // STATION 3: LOOT-TRUHE & KLASSEN-SPIEGEL (8.5, -4.5)
    const chestGroup = new THREE.Group();
    chestGroup.position.set(8.5, 0, -4.5);
    const chestBox = new THREE.Mesh(
      new THREE.BoxGeometry(2.2, 1.25, 1.4),
      new THREE.MeshStandardMaterial({
        color: '#ffb800',
        emissive: '#ff9000',
        emissiveIntensity: 0.45,
        metalness: 0.7,
        roughness: 0.28,
      })
    );
    chestBox.position.y = 0.65;
    const chestRing = new THREE.Mesh(
      new THREE.RingGeometry(2.2, 2.5, 28),
      new THREE.MeshBasicMaterial({ color: '#ffd700', side: THREE.DoubleSide, transparent: true, opacity: 0.65 })
    );
    chestRing.rotation.x = -Math.PI / 2;
    chestRing.position.y = 0.04;
    chestGroup.add(chestBox, chestRing);
    this.envGroup.add(chestGroup);

    if (this.mode === 'hub-base') {
      this.spawnEnemy('dummy', 0, 7.5, 5.5, 9999, 999);
    }
  }

  private buildDungeonEnvironment(layout: DungeonLayout): void {
    this.clearEnvironment();
    this.activeLayout = layout;
    this.currentRoom = 1;
    this.gatesOpen = new Array(Math.max(0, layout.rooms.length - 1)).fill(false);
    this.dungeonStatus = 'playing';

    const biome = layout.biome;
    this.ctx.scene.background = new THREE.Color(biome.bgColor);
    this.ctx.scene.fog = new THREE.FogExp2(biome.fogColor, 0.015);

    const floorMat = new THREE.MeshStandardMaterial({
      color: biome.floorTint,
      map: this.textures.floorMap,
      bumpMap: this.textures.floorBump,
      bumpScale: 0.16,
      roughness: 0.62,
      metalness: 0.25,
    });
    const wallMat = new THREE.MeshStandardMaterial({
      color: biome.wallTint,
      map: this.textures.wallMap,
      bumpMap: this.textures.wallBump,
      bumpScale: 0.15,
      roughness: 0.7,
      metalness: 0.2,
    });

    // Build each Room dynamically according to its shape (hall, bridge, crossroads, vault)!
    let chestId = 1;
    layout.rooms.forEach((room, idx) => {
      const len = room.zMax - room.zMin + 2;
      const midZ = (room.zMin + room.zMax) * 0.5;
      const width = room.halfWidth * 2;

      const rFloor = new THREE.Mesh(new THREE.PlaneGeometry(width, len), floorMat);
      rFloor.rotation.x = -Math.PI / 2;
      rFloor.position.set(0, 0, midZ);
      this.envGroup.add(rFloor);

      // Glowing Biome Border Strips along room edges
      const stripMat = new THREE.MeshBasicMaterial({ color: biome.accentColor });
      const stripL = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.14, len), stripMat);
      stripL.position.set(-room.halfWidth + 0.2, 0.07, midZ);
      const stripR = stripL.clone();
      stripR.position.x = room.halfWidth - 0.2;
      this.envGroup.add(stripL, stripR);

      // Side Walls (bridges have low guardrails instead of high walls so chasm feels dramatic!)
      const wallH = room.shape === 'bridge' ? 1.4 : 6.0;
      const wL = new THREE.Mesh(new THREE.BoxGeometry(1.6, wallH, len), wallMat);
      wL.position.set(-room.halfWidth - 0.8, wallH * 0.5, midZ);
      const wR = wL.clone();
      wR.position.x = room.halfWidth + 0.8;
      this.envGroup.add(wL, wR);

      // Torches
      this.addTorch(-room.halfWidth + 1.4, room.zMax - 5, biome.torchColor);
      this.addTorch(room.halfWidth - 1.4, room.zMax - 5, biome.torchColor);

      // Gate separating this room from the next
      if (idx < layout.rooms.length - 1) {
        const gz = room.zMin - 1;
        const gate = new THREE.Mesh(
          new THREE.BoxGeometry(width + 2, 4.8, 0.9),
          new THREE.MeshStandardMaterial({
            color: biome.accentColor,
            emissive: biome.accentColor,
            emissiveIntensity: 0.95,
            transparent: true,
            opacity: 0.55,
          })
        );
        gate.position.set(0, 2.4, gz);
        this.envGroup.add(gate);
        this.gateMeshes.push(gate);
      } else {
        // Back wall behind final Vault room
        const backWall = new THREE.Mesh(new THREE.BoxGeometry(width + 4, 6.5, 2), wallMat);
        backWall.position.set(0, 3.25, room.zMin - 1.5);
        this.envGroup.add(backWall);
      }

      // Pillars
      for (const pil of room.pillars) {
        this.pillars.push(pil);
        const pMesh = new THREE.Mesh(
          new THREE.CylinderGeometry(pil.radius * 0.85, pil.radius, 5.2, 8),
          wallMat
        );
        pMesh.position.set(pil.x, 2.6, pil.z);
        const runeBand = new THREE.Mesh(
          new THREE.TorusGeometry(pil.radius * 0.92, 0.08, 6, 16),
          new THREE.MeshBasicMaterial({ color: biome.accentColor })
        );
        runeBand.rotation.x = Math.PI / 2;
        runeBand.position.set(pil.x, 2.6, pil.z);
        this.envGroup.add(pMesh, runeBand);
      }

      // Loot Chest
      if (room.chestPos) {
        const g = new THREE.Group();
        const box = new THREE.Mesh(
          new THREE.BoxGeometry(1.8, 1.1, 1.2),
          new THREE.MeshStandardMaterial({
            color: '#ffb800',
            emissive: '#ff8800',
            emissiveIntensity: 0.55,
            metalness: 0.72,
            roughness: 0.25,
          })
        );
        box.position.y = 0.55;
        g.add(box);
        g.position.set(room.chestPos.x, 0, room.chestPos.z);
        this.envGroup.add(g);
        this.chests.push({
          id: chestId++,
          room: room.index,
          x: room.chestPos.x,
          z: room.chestPos.z,
          opened: false,
          group: g,
        });
      }

      // Host spawns enemies & hazard traps
      if (this.ctx.bridge.isHost()) {
        for (const tr of room.traps) {
          this.spawnZone('hazard-trap', 'env', tr.x, tr.z, tr.radius, 9999, Math.round(14 * layout.difficulty.dmgMult));
        }
        for (const sp of room.spawns) {
          this.spawnEnemy(sp.kind, room.index, sp.x, sp.z, sp.hp);
        }
      }
    });
  }

  // ==================== MULTIPLAYER CLASS LOBBY ====================

  private syncLobbyRoster(): void {
    const players = this.ctx.bridge.getPlayers();
    const localId = this.ctx.bridge.getLocalPlayer().id;
    const activeIds = new Set(players.map((p) => p.id));

    for (const id of Array.from(this.lobbyMembers.keys())) {
      if (!activeIds.has(id)) this.lobbyMembers.delete(id);
    }

    const prog = this.rpgStore.getProgress();
    players.forEach((p, idx) => {
      const existing = this.lobbyMembers.get(p.id);
      if (existing) {
        existing.name = p.name;
      } else {
        const fallbackClass: HeroClass =
          p.id === localId
            ? prog.preferredClass
            : idx % 3 === 0
              ? 'vanguard'
              : idx % 3 === 1
                ? 'arcanist'
                : 'medic';
        this.lobbyMembers.set(p.id, {
          id: p.id,
          name: p.name,
          heroClass: fallbackClass,
          ready: false,
          level: p.id === localId ? prog.level : 1,
          equipment:
            p.id === localId ? prog.equipment : { weaponTier: 0, armorTier: 0, relicTier: 0 },
        });
      }
    });
  }

  private broadcastLocalLobbyPick(): void {
    const localId = this.ctx.bridge.getLocalPlayer().id;
    const m = this.lobbyMembers.get(localId);
    if (!m) return;
    this.ctx.bridge.sendPacket(PKT_VR_LOBBY_PICK, {
      heroClass: m.heroClass,
      ready: m.ready,
      level: m.level,
      equipment: m.equipment,
    });
    if (this.ctx.bridge.isHost()) {
      this.ctx.bridge.sendPacket(PKT_VR_LOBBY_SYNC, {
        members: Array.from(this.lobbyMembers.values()),
      });
    }
  }

  private selectLocalClass(heroClass: HeroClass): void {
    const localId = this.ctx.bridge.getLocalPlayer().id;
    const m = this.lobbyMembers.get(localId);
    if (!m) return;
    m.heroClass = heroClass;
    this.rpgStore.setPreferredClass(heroClass);
    this.ctx.sound.playUiClick();
    this.broadcastLocalLobbyPick();

    if (this.mode === 'hub-base') {
      const h = this.heroMap.get(localId);
      if (h) {
        h.heroClass = heroClass;
        this.refreshHeroGearMesh(h);
        this.ctx.bridge.sendPacket(PKT_VR_GEAR_SYNC, {
          heroClass,
          level: m.level,
          equipment: m.equipment,
        });
      }
    }
    this.renderHud();
  }

  private toggleLocalReady(): void {
    const localId = this.ctx.bridge.getLocalPlayer().id;
    const m = this.lobbyMembers.get(localId);
    if (!m) return;
    m.ready = !m.ready;
    this.ctx.sound.playPowerUp();
    this.broadcastLocalLobbyPick();
    this.checkAllLobbyReadyHost();
    this.renderHud();
  }

  private checkAllLobbyReadyHost(): void {
    if (!this.ctx.bridge.isHost() || this.mode !== 'class-lobby') return;
    const list = Array.from(this.lobbyMembers.values());
    if (list.length > 0 && list.every((m) => m.ready)) {
      this.enterHubBase(list);
      this.ctx.bridge.sendPacket(PKT_VR_ENTER_BASE, { members: list });
    }
  }

  private enterHubBase(members?: LobbyMemberState[]): void {
    if (members) {
      for (const m of members) this.lobbyMembers.set(m.id, { ...m });
    }
    this.mode = 'hub-base';
    this.openBaseModal = null;
    this.activeLayout = null;
    this.banner = 'Willkommen in der Abenteurer-Base! Nutze [E] an Schmiede & Terminal.';
    this.bannerTimer = 4.0;
    this.ctx.sound.playStageFanfare();
    this.buildHubBaseEnvironment();
    this.rebuildHeroActors();
    this.renderHud();
  }

  private startMission(
    missionId: string,
    seed?: number,
    depth?: number,
    diffId?: DifficultyId
  ): void {
    const chosenSeed = seed ?? Math.floor(Math.random() * 89999) + 1000;
    const chosenDepth = depth ?? this.endlessDepth;
    const chosenDiff = diffId ?? this.selectedDifficulty;
    this.selectedDifficulty = chosenDiff;
    const layout = generateDungeonLayout(missionId, chosenSeed, chosenDepth, chosenDiff);
    this.mode = 'dungeon';
    this.openBaseModal = null;
    this.banner = `${layout.title} — Raum 1: ${layout.rooms[0].title}`;
    this.bannerTimer = 3.5;
    this.ctx.sound.playBossHorn();
    this.buildDungeonEnvironment(layout);
    this.rebuildHeroActors();
    if (this.ctx.bridge.isHost()) {
      this.ctx.bridge.sendPacket(PKT_VR_START_MISSION, {
        missionId,
        seed: chosenSeed,
        depth: chosenDepth,
        difficultyId: chosenDiff,
      });
    }
    this.renderHud();
  }

  // ==================== HERO ACTORS & GEAR ====================

  private rebuildHeroActors(): void {
    for (const h of this.heroes) {
      this.ctx.scene.remove(h.rig.root);
      disposeObject3D(h.rig.root);
      this.ctx.scene.remove(h.hpBar.sprite);
      h.hpBar.dispose();
      this.ctx.scene.remove(h.healBeamLine);
      h.healBeamGeo.dispose();
      h.healBeamMat.dispose();
    }
    this.heroes = [];
    this.heroMap.clear();

    const roster = this.ctx.bridge.getPlayers();
    const localId = this.ctx.bridge.getLocalPlayer().id;
    const localProg = this.rpgStore.getProgress();

    roster.forEach((profile: PlayerProfile, idx: number) => {
      const lm = this.lobbyMembers.get(profile.id);
      const heroClass: HeroClass = lm?.heroClass ?? 'vanguard';
      const level = profile.id === localId ? localProg.level : lm?.level ?? 1;
      const equipment =
        profile.id === localId
          ? localProg.equipment
          : lm?.equipment ?? { weaponTier: 0, armorTier: 0, relicTier: 0 };

      const sx = (idx - (roster.length - 1) / 2) * 3.0;
      const sz = this.mode === 'hub-base' ? 5.5 : -2.5;

      const rig = buildAvatarRig(profile.appearance, profile.cosmetics, true);
      rig.root.position.set(sx, 0, sz);

      const gear = buildClassGearVisuals(
        heroClass,
        equipment.weaponTier,
        equipment.armorTier,
        equipment.relicTier
      );
      rig.root.add(gear.root);
      this.ctx.scene.add(rig.root);

      const hpBar = new SoulsHealthBar(`${profile.name} (Lv.${level})`, true, false);
      hpBar.sprite.position.set(sx, 3.0, sz);
      this.ctx.scene.add(hpBar.sprite);

      const beamGeo = new THREE.BufferGeometry();
      beamGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
      const beamMat = new THREE.LineBasicMaterial({ color: '#00ff9d', transparent: true, opacity: 0.9 });
      const healBeamLine = new THREE.Line(beamGeo, beamMat);
      healBeamLine.visible = false;
      this.ctx.scene.add(healBeamLine);

      const maxHp = CLASS_META[heroClass].baseHp + (level - 1) * 14 + equipment.armorTier * 35;

      const actor: HeroActor = {
        id: profile.id,
        name: profile.name,
        heroClass,
        level,
        equipment: { ...equipment },
        x: sx,
        y: 0,
        z: sz,
        prevX: sx,
        prevZ: sz,
        targetX: sx,
        targetY: 0,
        targetZ: sz,
        rotY: Math.PI,
        targetRotY: Math.PI,
        hp: maxHp,
        maxHp,
        stamina: 100,
        maxStamina: 100,
        ammo: 18,
        maxAmmo: 18,
        reloadTimer: 0,
        shieldUp: false,
        armorBuffTimer: 0,
        stimBuffTimer: 0,
        leapTimer: 0,
        leapStartX: sx,
        leapStartZ: sz,
        leapEndX: sx,
        leapEndZ: sz,
        swordSwingTimer: 0,
        muzzleFlashTimer: 0,
        primaryCd: 0,
        secondaryCd: 0,
        skillCds: [0, 0, 0, 0],
        damageDealt: 0,
        healingDone: 0,
        kills: 0,
        lastPrimarySeq: 0,
        lastSecondarySeq: 0,
        lastReloadSeq: 0,
        lastSkillSeqs: [0, 0, 0, 0],
        rig,
        gear,
        hpBar,
        healBeamLine,
        healBeamGeo: beamGeo,
        healBeamMat: beamMat,
      };
      this.heroes.push(actor);
      this.heroMap.set(actor.id, actor);
    });
  }

  private refreshHeroGearMesh(hero: HeroActor): void {
    hero.rig.root.remove(hero.gear.root);
    disposeObject3D(hero.gear.root);
    hero.gear = buildClassGearVisuals(
      hero.heroClass,
      hero.equipment.weaponTier,
      hero.equipment.armorTier,
      hero.equipment.relicTier
    );
    hero.rig.root.add(hero.gear.root);
    const newMax =
      CLASS_META[hero.heroClass].baseHp +
      (hero.level - 1) * 14 +
      hero.equipment.armorTier * 35;
    hero.maxHp = newMax;
    hero.hp = Math.min(newMax, hero.hp + 35);
  }

  // ==================== VFX SYNC (HOST -> ALL CLIENTS) ====================

  private emitSkillVfx(vfx: SkillVfxPacket): void {
    this.playSkillVfxLocal(vfx);
    if (this.ctx.bridge.isHost()) {
      this.ctx.bridge.sendPacket<SkillVfxPacket>(PKT_VR_SKILL_VFX, vfx);
    }
  }

  private playSkillVfxLocal(vfx: SkillVfxPacket): void {
    if (vfx.kind === 'shockring') {
      this.spawnShockRing(vfx.x, vfx.z, vfx.color, vfx.scale ?? 5);
    } else if (vfx.kind === 'beam') {
      this.spawnBeam(
        new THREE.Vector3(vfx.x, 1.15, vfx.z),
        new THREE.Vector3(vfx.toX ?? vfx.x, 1.15, vfx.toZ ?? vfx.z),
        vfx.color,
        0.38
      );
    } else if (vfx.kind === 'heal-grenade') {
      this.spawnFlyingGrenade(vfx.x, vfx.z, vfx.toX ?? vfx.x, vfx.toZ ?? vfx.z);
    } else if (vfx.kind === 'heal-aura') {
      this.spawnHealPlusBurst(vfx.x, vfx.z, Math.round(vfx.scale ?? 12));
    } else if (vfx.kind === 'burst') {
      this.ctx.spawnParticleBurst(
        new THREE.Vector3(vfx.x, 1.2, vfx.z),
        vfx.color,
        Math.round(vfx.scale ?? 12),
        6.5
      );
    }
  }

  private emitDamagePopup(x: number, z: number, val: number, style: 'normal' | 'crit' | 'heal'): void {
    this.spawnFloatingNumber(x, z, val, style);
    if (this.ctx.bridge.isHost()) {
      this.ctx.bridge.sendPacket<DamagePopupPacket>(PKT_VR_DAMAGE_POPUP, { x, z, val, style });
    }
  }

  private spawnFlyingGrenade(startX: number, startZ: number, endX: number, endZ: number): void {
    const mesh = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.16, 0.25, 4, 8),
      new THREE.MeshStandardMaterial({
        color: '#00ff9d',
        emissive: '#39ff14',
        emissiveIntensity: 1.8,
      })
    );
    mesh.position.set(startX, 1.2, startZ);
    this.ctx.scene.add(mesh);
    this.flyingGrenades.push({ mesh, startX, startZ, endX, endZ, age: 0, duration: 0.42 });
  }

  private spawnHealPlusBurst(x: number, z: number, count = 10): void {
    for (let i = 0; i < count; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.healPlusTex,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      const ang = Math.random() * Math.PI * 2;
      const r = Math.random() * 1.6;
      sprite.position.set(x + Math.cos(ang) * r, 0.5 + Math.random() * 0.6, z + Math.sin(ang) * r);
      const sc = 0.28 + Math.random() * 0.24;
      sprite.scale.set(sc, sc, 1);
      this.ctx.scene.add(sprite);
      this.healPlusParticles.push({
        sprite,
        vx: Math.cos(ang) * (0.6 + Math.random() * 1.1),
        vy: 1.6 + Math.random() * 1.8,
        vz: Math.sin(ang) * (0.6 + Math.random() * 1.1),
        age: 0,
        maxAge: 0.85 + Math.random() * 0.45,
      });
    }
  }

  // ==================== 3D FLOOR LOOT DROPS ====================

  private spawnFloorLoot(
    kind: LootDropKind,
    amount: number,
    x: number,
    z: number,
    explicitId?: number
  ): void {
    const id = explicitId ?? this.nextLootId++;
    const group = buildLootDropVisual(kind, amount);
    group.position.set(x, 0, z);
    this.ctx.scene.add(group);
    this.floorLoots.set(id, { id, kind, amount, x, z, group });
  }

  private removeFloorLoot(id: number): void {
    const l = this.floorLoots.get(id);
    if (!l) return;
    this.ctx.scene.remove(l.group);
    disposeObject3D(l.group);
    this.floorLoots.delete(id);
  }

  private applyLootPickupLocal(kind: LootDropKind, amount: number): void {
    if (kind === 'coins') {
      this.ctx.economy.awardCoins(amount, 'Vault Raiders Loot');
    } else {
      this.rpgStore.addMaterials({ [kind]: amount });
    }
    this.ctx.sound.playPowerUp();
  }

  // ==================== ENEMIES, ZONES, BEAMS & FLOATING DMG ====================

  private spawnEnemy(
    kind: VaultEnemyKind,
    room: number,
    x: number,
    z: number,
    hp: number,
    explicitId?: number
  ): DungeonEnemy {
    const id = explicitId ?? this.nextEnemyId++;
    const { group, coreMat, shieldVisual } = buildVaultEnemyMesh(kind);
    group.position.set(x, 0, z);
    this.ctx.scene.add(group);

    const isBoss = isBossKind(kind);
    const label =
      kind === 'boss-meteor'
        ? '★ VULKAN-KOLOSS'
        : kind === 'boss-laser'
          ? '★ ARKAN-ARCHON'
          : kind === 'boss-vanguard'
            ? '★ SCHILD-SOUVERÄN'
            : kind === 'elite'
              ? 'ARKAN-ELITE'
              : kind === 'archer'
                ? 'RUNEN-SCHÜTZE'
                : kind === 'swarmer'
                  ? 'SCHWARM-LÄUFER'
                  : kind === 'dummy'
                    ? 'TRAININGS-DUMMY'
                    : 'WÄCHTER';

    const hpBar = new SoulsHealthBar(label, false, isBoss);
    hpBar.sprite.position.set(x, isBoss ? 5.6 : 2.9, z);
    this.ctx.scene.add(hpBar.sprite);

    const enemy: DungeonEnemy = {
      id,
      kind,
      room,
      x,
      z,
      targetX: x,
      targetZ: z,
      hp,
      maxHp: hp,
      radius: isBoss ? 2.2 : kind === 'elite' ? 1.15 : kind === 'swarmer' ? 0.65 : 0.85,
      attackTimer: 1.0 + Math.random() * 0.8,
      specialTimer: 4.5,
      shieldPhaseTimer: 0,
      laserAngle: 0,
      stunTimer: 0,
      slowTimer: 0,
      tauntTargetId: null,
      tauntTimer: 0,
      hitFlash: 0,
      group,
      coreMat,
      shieldVisual,
      hpBar,
    };
    this.enemies.set(id, enemy);
    return enemy;
  }

  private removeEnemy(id: number): void {
    const e = this.enemies.get(id);
    if (!e) return;
    this.ctx.scene.remove(e.group);
    disposeObject3D(e.group);
    this.ctx.scene.remove(e.hpBar.sprite);
    e.hpBar.dispose();
    this.enemies.delete(id);
  }

  private spawnZone(
    kind: ActiveZone['kind'],
    ownerId: string,
    x: number,
    z: number,
    radius: number,
    duration: number,
    dmgOrHeal: number,
    explicitId?: number
  ): ActiveZone {
    const id = explicitId ?? this.nextZoneId++;

    if (kind === 'shield-dome') {
      const { group, shellMat } = buildHexShieldDome(radius);
      group.position.set(x, 0, z);
      this.ctx.scene.add(group);
      const zone: ActiveZone = {
        id,
        kind,
        ownerId,
        x,
        z,
        radius,
        timer: duration,
        maxTimer: duration,
        tickTimer: 0.35,
        dmgOrHeal,
        obj: group,
        mat: shellMat,
      };
      this.zones.set(id, zone);
      return zone;
    }

    const color =
      kind === 'heal-zone'
        ? '#00ff9d'
        : kind === 'orbital-strike'
          ? '#ff2e93'
          : kind === 'hazard-trap'
            ? this.activeLayout?.biome.hazardColor ?? '#ff6600'
            : '#ff1f5a';

    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: kind === 'heal-zone' ? 0.32 : 0.36,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(new THREE.CircleGeometry(radius, 28), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, 0.08, z);
    this.ctx.scene.add(mesh);

    const zone: ActiveZone = {
      id,
      kind,
      ownerId,
      x,
      z,
      radius,
      timer: duration,
      maxTimer: duration,
      tickTimer: 0.25,
      dmgOrHeal,
      obj: mesh,
      mat,
    };
    this.zones.set(id, zone);
    return zone;
  }

  private spawnBeam(
    from: THREE.Vector3,
    to: THREE.Vector3,
    color: string,
    duration = 0.22
  ): void {
    const geo = new THREE.BufferGeometry().setFromPoints([from, to]);
    const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 1 });
    const line = new THREE.Line(geo, mat);
    this.ctx.scene.add(line);
    this.beams.push({ line, geo, mat, age: 0, maxAge: duration });
  }

  private spawnShockRing(x: number, z: number, color: string, maxScale: number): void {
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(new THREE.RingGeometry(0.75, 1.0, 28), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, 0.14, z);
    this.ctx.scene.add(mesh);
    this.shockRings.push({ mesh, mat, age: 0, maxAge: 0.35, maxScale });
  }

  private spawnFloatingNumber(
    x: number,
    z: number,
    val: number,
    style: 'normal' | 'crit' | 'heal'
  ): void {
    if (!this.dmgLayer) return;
    const el = document.createElement('div');
    el.className = `ta-dmg-pop ${style === 'crit' ? 'is-crit' : style === 'heal' ? 'is-heal' : ''}`;
    el.textContent =
      style === 'heal'
        ? `+${Math.round(val)}`
        : style === 'crit'
          ? `${Math.round(val)}!`
          : `${Math.round(val)}`;
    this.dmgLayer.appendChild(el);
    this.floatingNums.push({
      el,
      worldPos: new THREE.Vector3(x + (Math.random() - 0.5) * 0.6, 1.9, z),
      age: 0,
    });
  }

  private damageEnemy(
    enemy: DungeonEnemy,
    rawDmg: number,
    attacker: HeroActor,
    critChance = 0.2
  ): void {
    const isCrit = Math.random() < critChance + attacker.equipment.relicTier * 0.04;
    const shieldMit = enemy.shieldPhaseTimer > 0 ? 0.3 : 1.0;
    const dmg = Math.max(1, Math.round(rawDmg * (isCrit ? 1.65 : 1) * shieldMit));
    enemy.hp = Math.max(0, enemy.hp - dmg);
    enemy.hitFlash = 0.14;
    attacker.damageDealt += dmg;

    this.emitDamagePopup(enemy.x, enemy.z, dmg, isCrit ? 'crit' : 'normal');
    this.ctx.sound.playSwarmHit();
    this.emitSkillVfx({
      kind: 'burst',
      x: enemy.x,
      z: enemy.z,
      color: isCrit ? '#ffd700' : '#ff4d6d',
      scale: isCrit ? 10 : 5,
    });

    if (enemy.kind === 'dummy') {
      if (enemy.hp < 500) enemy.hp = enemy.maxHp;
      return;
    }

    if (enemy.hp <= 0) {
      attacker.kills += 1;
      const isBoss = isBossKind(enemy.kind);
      const ex = enemy.x;
      const ez = enemy.z;
      const lootMult = this.activeLayout?.difficulty.lootMult ?? 1;

      this.emitSkillVfx({
        kind: 'burst',
        x: ex,
        z: ez,
        color: isBoss ? '#ffd700' : '#ff2e93',
        scale: isBoss ? 32 : 14,
      });

      // Drop visible 3D Diablo/Borderlands Floor Loot Pillars!
      if (isBoss) {
        this.hitStopTimer = 0.1;
        this.ctx.sound.playBossKillBoom();
        this.ctx.addCameraShake(0.95, 0.55);
        this.spawnFloorLoot('bossCores', Math.max(1, Math.round(1 * lootMult)), ex - 1.4, ez);
        this.spawnFloorLoot('arcaneShards', Math.round(4 * lootMult), ex + 1.4, ez);
        this.spawnFloorLoot('coins', Math.round(35 * lootMult), ex, ez + 1.5);
      } else if (enemy.kind === 'elite') {
        this.ctx.sound.playSwarmPop(true);
        this.spawnFloorLoot('arcaneShards', Math.max(1, Math.round(2 * lootMult)), ex - 0.8, ez);
        this.spawnFloorLoot('coins', Math.round(15 * lootMult), ex + 0.8, ez);
      } else {
        this.ctx.sound.playSwarmPop(false);
        if (Math.random() < 0.48) {
          this.spawnFloorLoot(
            Math.random() < 0.65 ? 'ironOre' : 'coins',
            Math.max(1, Math.round((Math.random() < 0.5 ? 2 : 3) * lootMult)),
            ex,
            ez
          );
        }
      }
      this.removeEnemy(enemy.id);
      this.checkRoomProgressionHost();
    }
  }

  private checkRoomProgressionHost(): void {
    if (this.mode !== 'dungeon' || this.dungeonStatus !== 'playing' || !this.activeLayout) return;
    const totalRooms = this.activeLayout.rooms.length;

    for (let r = 1; r <= totalRooms; r++) {
      const alive = Array.from(this.enemies.values()).some((e) => e.room === r);
      if (alive) return; // Current room still has living enemies!

      if (r < totalRooms && !this.gatesOpen[r - 1]) {
        this.gatesOpen[r - 1] = true;
        if (this.gateMeshes[r - 1]) this.gateMeshes[r - 1].visible = false;
        this.currentRoom = r + 1;
        const nextSpec = this.activeLayout.rooms[r];
        this.banner = nextSpec.isBossRoom
          ? `★ BOSS-TOR GEÖFFNET! Macht euch bereit: ${nextSpec.title}!`
          : `Tor ${r} geöffnet! Weiter zu: ${nextSpec.title}`;
        this.bannerTimer = 3.5;
        if (nextSpec.isBossRoom) {
          this.ctx.sound.playBossHorn();
          this.ctx.addCameraShake(0.65, 0.4);
        } else {
          this.ctx.sound.playStageFanfare();
        }
        return;
      }
    }

    // All rooms cleared!
    this.finishDungeonHost('won');
  }

  private finishDungeonHost(result: 'won' | 'failed'): void {
    this.dungeonStatus = result;
    if (result === 'won' && this.activeLayout) {
      this.ctx.sound.playStageFanfare();
      this.ctx.addCameraShake(0.8, 0.5);
      const reward = {
        missionId: this.activeLayout.missionId,
        endlessDepth: this.activeLayout.depth,
        xp: this.activeLayout.rewardXp,
        coins: this.activeLayout.rewardCoins,
        materials: this.activeLayout.rewardMaterials,
      };
      this.applyLootGrantLocal(reward);
      this.ctx.bridge.sendPacket(PKT_VR_LOOT_GRANT, reward);

      if (this.activeLayout.isProcedural) {
        this.endlessDepth += 1;
      }

      const scores: Record<string, number> = {};
      const winners: string[] = [];
      for (const h of this.heroes) {
        scores[h.id] = Math.round(h.damageDealt + h.healingDone * 1.4 + h.kills * 120);
        winners.push(h.id);
      }
      this.ctx.bridge.reportScore({
        gameId: this.id,
        scores,
        winnerIds: winners,
        completed: true,
        meta: { mission: this.activeLayout.title },
      });
    }
    this.renderHud();
  }

  private applyLootGrantLocal(grant: {
    missionId: string;
    endlessDepth: number;
    xp: number;
    coins?: number;
    materials: { ironOre: number; arcaneShards: number; bossCores: number };
  }): void {
    const leveledUp = this.rpgStore.addXp(grant.xp);
    this.rpgStore.addMaterials(grant.materials);
    if (grant.coins && grant.coins > 0) {
      this.ctx.economy.awardCoins(grant.coins, 'Vault Raiders Abschluss');
    }
    this.rpgStore.markMissionCompleted(grant.missionId, grant.endlessDepth);
    this.banner = leveledUp
      ? `★ LEVEL UP! +${grant.xp} XP · +${grant.materials.ironOre} Erz · +${grant.materials.arcaneShards} Splitter · +${grant.materials.bossCores} Kerne!`
      : `★ TRESOR GEPLÜNDERT! +${grant.xp} XP · +${grant.materials.ironOre} Erz · +${grant.materials.arcaneShards} Splitter · +${grant.materials.bossCores} Kerne!`;
    this.bannerTimer = 5.0;
  }

  // ==================== COMBAT & 4 SKILLS PER CLASS ====================

  private getHeroMult(h: HeroActor): { dmg: number; cdFactor: number } {
    const dmg = 1 + (h.level - 1) * 0.08 + h.equipment.weaponTier * 0.22;
    const cdFactor = Math.max(0.55, 1 - h.equipment.relicTier * 0.08);
    return { dmg, cdFactor };
  }

  private executePrimaryAttack(h: HeroActor, aimAngle: number): void {
    const { dmg: mult } = this.getHeroMult(h);
    const stim = h.stimBuffTimer > 0 ? 0.72 : 1.0;

    if (h.heroClass === 'vanguard') {
      h.primaryCd = 0.42 * stim;
      h.swordSwingTimer = 0.28;
      this.ctx.sound.playSwordSwing();
      this.emitSkillVfx({
        kind: 'shockring',
        x: h.x + Math.sin(aimAngle) * 1.6,
        z: h.z + Math.cos(aimAngle) * 1.6,
        color: '#00c8ff',
        scale: 2.8,
      });
      for (const e of Array.from(this.enemies.values())) {
        const dx = e.x - h.x;
        const dz = e.z - h.z;
        const d = Math.hypot(dx, dz);
        if (d < 4.2 + e.radius) {
          const angDiff = Math.abs(
            Math.atan2(Math.sin(Math.atan2(dx, dz) - aimAngle), Math.cos(Math.atan2(dx, dz) - aimAngle))
          );
          if (angDiff < 1.25) {
            this.damageEnemy(e, 34 * mult, h, 0.22);
          }
        }
      }
    } else if (h.heroClass === 'arcanist') {
      if (h.reloadTimer > 0) return;
      if (h.ammo <= 0) {
        h.reloadTimer = 1.25;
        this.ctx.sound.playReload();
        return;
      }
      h.ammo -= 1;
      h.primaryCd = 0.16 * stim;
      h.muzzleFlashTimer = 0.08;
      this.ctx.sound.playRifleShot();
      this.spawnProjectile(
        false,
        h.id,
        h.x + Math.sin(aimAngle) * 0.9,
        h.z + Math.cos(aimAngle) * 0.9,
        Math.sin(aimAngle) * 32,
        Math.cos(aimAngle) * 32,
        21 * mult,
        false,
        '#ff2e93'
      );
      if (h.ammo === 0) {
        h.reloadTimer = 1.25;
        this.ctx.sound.playReload();
      }
    } else {
      h.primaryCd = 0.28 * stim;
      this.ctx.sound.playRifleShot();
      this.spawnProjectile(
        false,
        h.id,
        h.x + Math.sin(aimAngle) * 0.9,
        h.z + Math.cos(aimAngle) * 0.9,
        Math.sin(aimAngle) * 26,
        Math.cos(aimAngle) * 26,
        18 * mult,
        false,
        '#00ff9d'
      );
    }
  }

  private executeSkill(
    h: HeroActor,
    idx: 0 | 1 | 2 | 3,
    aimAngle: number,
    aimX: number,
    aimZ: number
  ): void {
    if (h.skillCds[idx] > 0) return;
    const { dmg: mult, cdFactor } = this.getHeroMult(h);
    const meta = CLASS_META[h.heroClass].skills[idx];
    h.skillCds[idx] = meta.cd * cdFactor;

    if (h.heroClass === 'vanguard') {
      if (idx === 0) {
        h.swordSwingTimer = 0.45;
        this.ctx.sound.playSwordSwing();
        this.ctx.addCameraShake(0.45, 0.25);
        this.emitSkillVfx({ kind: 'shockring', x: h.x, z: h.z, color: '#00d4ff', scale: 6.2 });
        for (const e of Array.from(this.enemies.values())) {
          if (Math.hypot(e.x - h.x, e.z - h.z) < 6.0 + e.radius) {
            this.damageEnemy(e, 68 * mult, h, 0.3);
          }
        }
      } else if (idx === 1) {
        this.ctx.sound.playDashShockwave();
        this.ctx.addCameraShake(0.35, 0.2);
        h.x = THREE.MathUtils.clamp(h.x + Math.sin(aimAngle) * 7.0, -14.5, 14.5);
        h.z = this.clampZ(h.z + Math.cos(aimAngle) * 7.0);
        this.emitSkillVfx({ kind: 'shockring', x: h.x, z: h.z, color: '#00e5ff', scale: 4.5 });
        for (const e of Array.from(this.enemies.values())) {
          if (Math.hypot(e.x - h.x, e.z - h.z) < 4.5 + e.radius) {
            e.stunTimer = 2.4;
            this.damageEnemy(e, 52 * mult, h, 0.25);
          }
        }
      } else if (idx === 2) {
        this.ctx.sound.playBossHorn();
        this.emitSkillVfx({ kind: 'shockring', x: h.x, z: h.z, color: '#ffd700', scale: 11.0 });
        for (const ally of this.heroes) ally.armorBuffTimer = 7.0;
        for (const e of this.enemies.values()) {
          if (Math.hypot(e.x - h.x, e.z - h.z) < 13) {
            e.tauntTargetId = h.id;
            e.tauntTimer = 6.0;
          }
        }
      } else {
        h.leapTimer = 0.55;
        h.leapStartX = h.x;
        h.leapStartZ = h.z;
        h.leapEndX = THREE.MathUtils.clamp(aimX, -14, 14);
        h.leapEndZ = this.clampZ(aimZ);
        this.ctx.sound.playDashShockwave();
      }
    } else if (h.heroClass === 'arcanist') {
      if (idx === 0) {
        this.ctx.sound.playMeteorExplosion(false);
        this.ctx.addCameraShake(0.4, 0.2);
        const endX = h.x + Math.sin(aimAngle) * 22;
        const endZ = h.z + Math.cos(aimAngle) * 22;
        this.emitSkillVfx({ kind: 'beam', x: h.x, z: h.z, toX: endX, toZ: endZ, color: '#00f0ff' });
        this.spawnProjectile(false, h.id, h.x, h.z, Math.sin(aimAngle) * 42, Math.cos(aimAngle) * 42, 85 * mult, true, '#00f0ff');
      } else if (idx === 1) {
        this.ctx.sound.playDashShockwave();
        this.emitSkillVfx({ kind: 'shockring', x: h.x, z: h.z, color: '#66e0ff', scale: 7.5 });
        for (const e of Array.from(this.enemies.values())) {
          if (Math.hypot(e.x - h.x, e.z - h.z) < 7.5 + e.radius) {
            e.slowTimer = 4.5;
            this.damageEnemy(e, 58 * mult, h, 0.25);
          }
        }
      } else if (idx === 2) {
        this.ctx.sound.playPowerUp();
        const tx = THREE.MathUtils.clamp(h.x + Math.sin(aimAngle) * 2.6, -14, 14);
        const tz = this.clampZ(h.z + Math.cos(aimAngle) * 2.6);
        this.spawnTurret(h.id, tx, tz, 24 * mult);
      } else {
        this.ctx.sound.playBossHorn();
        this.ctx.addCameraShake(0.55, 0.35);
        for (let i = 0; i < 5; i++) {
          const ox = aimX + (Math.random() - 0.5) * 6.5;
          const oz = aimZ + (Math.random() - 0.5) * 6.5;
          this.spawnZone('orbital-strike', h.id, ox, oz, 3.0, 0.7 + i * 0.16, 82 * mult);
        }
      }
    } else {
      // TECH-MEDIC with full 3D VFX synced to all Clients!
      if (idx === 0) {
        // 1: Flying Heil-Granate -> Pulsing green Heal Field + Rising '+' Particles!
        this.ctx.sound.playHealBeam();
        this.emitSkillVfx({ kind: 'heal-grenade', x: h.x, z: h.z, toX: aimX, toZ: aimZ, color: '#00ff9d' });
        this.emitSkillVfx({ kind: 'heal-aura', x: aimX, z: aimZ, color: '#39ff14', scale: 16 });
        this.spawnZone('heal-zone', h.id, aimX, aimZ, 5.2, 6.5, 22 * mult);
      } else if (idx === 1) {
        // 2: Hexagon-Grid Energie-Schild-Kuppel!
        this.ctx.sound.playShieldBlock();
        this.emitSkillVfx({ kind: 'shockring', x: h.x, z: h.z, color: '#00e5ff', scale: 5.8 });
        this.spawnZone('shield-dome', h.id, h.x, h.z, 5.6, 7.0, 0);
      } else if (idx === 2) {
        // 3: Nano-Stim with lush rising particles around every ally!
        this.ctx.sound.playPowerUp();
        this.emitSkillVfx({ kind: 'shockring', x: h.x, z: h.z, color: '#00ff9d', scale: 12 });
        for (const ally of this.heroes) {
          ally.stimBuffTimer = 7.5;
          this.emitSkillVfx({ kind: 'heal-aura', x: ally.x, z: ally.z, color: '#00ff9d', scale: 14 });
        }
      } else {
        // 4: Überladungs-Strahl
        this.ctx.sound.playHealBeam();
        this.ctx.addCameraShake(0.45, 0.25);
        const dx = Math.sin(aimAngle);
        const dz = Math.cos(aimAngle);
        this.emitSkillVfx({
          kind: 'beam',
          x: h.x,
          z: h.z,
          toX: h.x + dx * 22,
          toZ: h.z + dz * 22,
          color: '#39ff14',
        });
        for (const e of Array.from(this.enemies.values())) {
          const ex = e.x - h.x;
          const ez = e.z - h.z;
          const proj = ex * dx + ez * dz;
          const perp = Math.abs(ex * dz - ez * dx);
          if (proj > 0 && proj < 22 && perp < 2.2 + e.radius) {
            this.damageEnemy(e, 95 * mult, h, 0.3);
          }
        }
        for (const ally of this.heroes) {
          const ax = ally.x - h.x;
          const az = ally.z - h.z;
          const proj = ax * dx + az * dz;
          const perp = Math.abs(ax * dz - az * dx);
          if (proj >= -1 && proj < 22 && perp < 2.6) {
            const heal = Math.round(65 * mult);
            ally.hp = Math.min(ally.maxHp, ally.hp + heal);
            h.healingDone += heal;
            this.emitDamagePopup(ally.x, ally.z, heal, 'heal');
            this.emitSkillVfx({ kind: 'heal-aura', x: ally.x, z: ally.z, color: '#39ff14', scale: 10 });
          }
        }
      }
    }
  }

  private spawnProjectile(
    fromEnemy: boolean,
    ownerId: string,
    x: number,
    z: number,
    vx: number,
    vz: number,
    dmg: number,
    pierce: boolean,
    color: string
  ): void {
    const id = this.nextProjId++;
    const mesh = new THREE.Mesh(this.projGeo, new THREE.MeshBasicMaterial({ color }));
    mesh.position.set(x, 1.05, z);
    this.ctx.scene.add(mesh);
    this.projectiles.set(id, {
      id,
      fromEnemy,
      ownerId,
      x,
      z,
      vx,
      vz,
      dmg,
      pierce,
      hitIds: new Set(),
      life: 1.5,
      color,
      mesh,
    });
  }

  private spawnTurret(ownerId: string, x: number, z: number, dmg: number, explicitId?: number): void {
    const id = explicitId ?? this.nextTurretId++;
    const g = new THREE.Group();
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(0.45, 0.6, 0.5, 8),
      new THREE.MeshStandardMaterial({ color: '#222b45', metalness: 0.8, roughness: 0.25 })
    );
    base.position.y = 0.25;
    const crystal = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.45, 0),
      new THREE.MeshStandardMaterial({ color: '#ff2e93', emissive: '#ff2e93', emissiveIntensity: 1.6 })
    );
    crystal.position.y = 1.2;
    g.add(base, crystal);
    g.position.set(x, 0, z);
    this.ctx.scene.add(g);
    this.turrets.set(id, { id, ownerId, x, z, life: 12.0, fireCd: 0.35, dmg, mesh: g });
  }

  private clampZ(z: number): number {
    if (this.mode === 'hub-base') return THREE.MathUtils.clamp(z, -14.5, 14.5);
    if (!this.activeLayout) return THREE.MathUtils.clamp(z, -92, 2);
    let maxUnlockedRoomIdx = 0;
    for (let i = 0; i < this.gatesOpen.length; i++) {
      if (this.gatesOpen[i]) maxUnlockedRoomIdx = i + 1;
      else break;
    }
    const minZ = this.activeLayout.rooms[maxUnlockedRoomIdx]?.zMin ?? -28;
    return THREE.MathUtils.clamp(z, minZ + 1, 2);
  }

  private clampXForZ(x: number, z: number): number {
    if (this.mode === 'hub-base') return THREE.MathUtils.clamp(x, -14.8, 14.8);
    if (!this.activeLayout) return THREE.MathUtils.clamp(x, -14.8, 14.8);
    for (const r of this.activeLayout.rooms) {
      if (z <= r.zMax + 1 && z >= r.zMin - 2) {
        return THREE.MathUtils.clamp(x, -r.halfWidth + 0.9, r.halfWidth - 0.9);
      }
    }
    return THREE.MathUtils.clamp(x, -14.8, 14.8);
  }

  // ==================== HOST & CLIENT SIMULATION ====================

  private readLocalInput(): VrInputPacket {
    const axis = this.openBaseModal ? { x: 0, z: 0 } : this.ctx.input.getMoveAxis();
    return {
      moveX: axis.x,
      moveZ: axis.z,
      aimX: this.aimWorld.x,
      aimZ: this.aimWorld.z,
      lmbHeld: this.lmbHeld,
      primarySeq: this.primarySeq,
      rmbHeld: this.rmbHeld,
      secondarySeq: this.secondarySeq,
      reloadSeq: this.reloadSeq,
      skillSeqs: [...this.skillSeqs] as [number, number, number, number],
    };
  }

  private stepHostSimulation(dt: number): void {
    if (this.mode === 'class-lobby') return;
    if (this.hitStopTimer > 0) {
      this.hitStopTimer -= dt;
      this.broadcastState(dt);
      return;
    }

    const diffDmg = this.activeLayout?.difficulty.dmgMult ?? 1.0;
    const localId = this.ctx.bridge.getLocalPlayer().id;
    const localInput = this.readLocalInput();
    let anyAlive = false;

    for (const h of this.heroes) {
      const inp = h.id === localId ? localInput : this.remoteInputs.get(h.id);
      if (h.hp <= 0) continue;
      anyAlive = true;

      if (h.primaryCd > 0) h.primaryCd = Math.max(0, h.primaryCd - dt);
      if (h.secondaryCd > 0) h.secondaryCd = Math.max(0, h.secondaryCd - dt);
      if (h.armorBuffTimer > 0) h.armorBuffTimer = Math.max(0, h.armorBuffTimer - dt);
      if (h.stimBuffTimer > 0) h.stimBuffTimer = Math.max(0, h.stimBuffTimer - dt);
      if (h.swordSwingTimer > 0) h.swordSwingTimer = Math.max(0, h.swordSwingTimer - dt);
      if (h.muzzleFlashTimer > 0) h.muzzleFlashTimer = Math.max(0, h.muzzleFlashTimer - dt);
      for (let i = 0; i < 4; i++) {
        if (h.skillCds[i] > 0) h.skillCds[i] = Math.max(0, h.skillCds[i] - dt);
      }

      if (h.reloadTimer > 0) {
        h.reloadTimer -= dt;
        if (h.reloadTimer <= 0) {
          h.reloadTimer = 0;
          h.ammo = h.maxAmmo;
        }
      }

      if (h.leapTimer > 0) {
        h.leapTimer -= dt;
        const p = 1 - Math.max(0, h.leapTimer) / 0.55;
        h.x = THREE.MathUtils.lerp(h.leapStartX, h.leapEndX, p);
        h.z = THREE.MathUtils.lerp(h.leapStartZ, h.leapEndZ, p);
        h.y = Math.sin(p * Math.PI) * 5.2;
        if (h.leapTimer <= 0) {
          h.y = 0;
          const { dmg: mult } = this.getHeroMult(h);
          this.ctx.sound.playBossKillBoom();
          this.ctx.addCameraShake(0.85, 0.45);
          this.emitSkillVfx({ kind: 'shockring', x: h.x, z: h.z, color: '#ffb800', scale: 7.5 });
          for (const e of Array.from(this.enemies.values())) {
            if (Math.hypot(e.x - h.x, e.z - h.z) < 7.2 + e.radius) {
              e.stunTimer = 2.0;
              this.damageEnemy(e, 115 * mult, h, 0.35);
            }
          }
        }
        continue;
      }

      const moveX = inp?.moveX ?? 0;
      const moveZ = inp?.moveZ ?? 0;
      const aimX = inp?.aimX ?? h.x;
      const aimZ = inp?.aimZ ?? h.z - 5;
      const aimAngle = Math.atan2(aimX - h.x, aimZ - h.z);
      h.rotY = aimAngle;

      if (h.heroClass === 'vanguard') {
        if (inp?.rmbHeld && h.stamina > 2) {
          h.shieldUp = true;
          h.stamina = Math.max(0, h.stamina - 24 * dt);
        } else {
          h.shieldUp = false;
          h.stamina = Math.min(h.maxStamina, h.stamina + 20 * dt);
        }
      } else {
        h.shieldUp = false;
      }

      const speed = (h.shieldUp ? 5.2 : 8.6) * (h.stimBuffTimer > 0 ? 1.32 : 1.0);
      h.z = this.clampZ(h.z + moveZ * speed * dt);
      h.x = this.clampXForZ(h.x + moveX * speed * dt, h.z);

      for (const pil of this.pillars) {
        const dx = h.x - pil.x;
        const dz = h.z - pil.z;
        const d = Math.hypot(dx, dz);
        if (d < pil.radius + 0.65 && d > 0.001) {
          h.x = pil.x + (dx / d) * (pil.radius + 0.65);
          h.z = pil.z + (dz / d) * (pil.radius + 0.65);
        }
      }

      const wantPrimary = inp && (inp.lmbHeld || inp.primarySeq > h.lastPrimarySeq);
      if (inp) h.lastPrimarySeq = inp.primarySeq;
      if (wantPrimary && h.primaryCd <= 0 && !h.shieldUp) {
        this.executePrimaryAttack(h, aimAngle);
      }

      if (inp && inp.reloadSeq > h.lastReloadSeq) {
        h.lastReloadSeq = inp.reloadSeq;
        if (h.heroClass === 'arcanist' && h.reloadTimer <= 0 && h.ammo < h.maxAmmo) {
          h.reloadTimer = 1.25;
          this.ctx.sound.playReload();
        }
      }

      if (h.heroClass === 'arcanist' && inp && inp.secondarySeq > h.lastSecondarySeq && h.secondaryCd <= 0) {
        h.lastSecondarySeq = inp.secondarySeq;
        h.secondaryCd = 1.8;
        const { dmg: mult } = this.getHeroMult(h);
        this.ctx.sound.playMeteorExplosion(false);
        this.spawnProjectile(false, h.id, h.x, h.z, Math.sin(aimAngle) * 28, Math.cos(aimAngle) * 28, 48 * mult, false, '#ffb800');
      } else if (h.heroClass === 'medic') {
        if (inp?.rmbHeld) {
          let bestAlly: HeroActor | null = null;
          let bestMissing = -1;
          for (const ally of this.heroes) {
            if (ally.hp > 0 && Math.hypot(ally.x - h.x, ally.z - h.z) < 12) {
              const missing = ally.maxHp - ally.hp;
              if (missing > bestMissing) {
                bestMissing = missing;
                bestAlly = ally;
              }
            }
          }
          if (bestAlly) {
            const { dmg: mult } = this.getHeroMult(h);
            const healAmt = 30 * mult * dt;
            bestAlly.hp = Math.min(bestAlly.maxHp, bestAlly.hp + healAmt);
            h.healingDone += healAmt;
            h.healBeamLine.visible = true;
            const attr = h.healBeamGeo.getAttribute('position') as THREE.BufferAttribute;
            attr.setXYZ(0, h.x, 1.3, h.z);
            attr.setXYZ(1, bestAlly.x, 1.2, bestAlly.z);
            attr.needsUpdate = true;
            if (Math.random() < 0.18) {
              this.emitSkillVfx({ kind: 'heal-aura', x: bestAlly.x, z: bestAlly.z, color: '#39ff14', scale: 3 });
            }
          } else {
            h.healBeamLine.visible = false;
          }
        } else {
          h.healBeamLine.visible = false;
        }
      }

      if (inp) {
        for (let s = 0; s < 4; s++) {
          if (inp.skillSeqs[s] > h.lastSkillSeqs[s]) {
            h.lastSkillSeqs[s] = inp.skillSeqs[s];
            this.executeSkill(h, s as 0 | 1 | 2 | 3, aimAngle, aimX, aimZ);
          }
        }
      }

      // Open Dungeon Loot Chests -> Explode into glowing 3D Floor Loot Pillars!
      for (const c of this.chests) {
        if (!c.opened && Math.hypot(c.x - h.x, c.z - h.z) < 2.6) {
          c.opened = true;
          c.group.scale.set(1, 0.55, 1);
          this.ctx.sound.playPowerUp();
          const lm = this.activeLayout?.difficulty.lootMult ?? 1;
          this.emitSkillVfx({ kind: 'burst', x: c.x, z: c.z, color: '#ffd700', scale: 20 });
          this.spawnFloorLoot('ironOre', Math.round(4 * lm), c.x - 1.2, c.z + 1.0);
          this.spawnFloorLoot('arcaneShards', Math.round(3 * lm), c.x + 1.2, c.z + 1.0);
          this.spawnFloorLoot('coins', Math.round(25 * lm), c.x, c.z - 1.1);
        }
      }

      // Collect 3D Floor Loot Pillars on walk-over!
      for (const [lid, loot] of Array.from(this.floorLoots.entries())) {
        if (Math.hypot(loot.x - h.x, loot.z - h.z) < 2.0) {
          this.applyLootPickupLocal(loot.kind, loot.amount);
          this.ctx.bridge.sendPacket(PKT_VR_LOOT_PICKUP, { kind: loot.kind, amount: loot.amount });
          this.emitSkillVfx({ kind: 'burst', x: loot.x, z: loot.z, color: '#ffd700', scale: 10 });
          this.removeFloorLoot(lid);
        }
      }
    }

    if (this.mode === 'dungeon' && !anyAlive && this.dungeonStatus === 'playing') {
      this.finishDungeonHost('failed');
    }

    // Update Allied Turrets
    for (const [id, t] of Array.from(this.turrets.entries())) {
      t.life -= dt;
      t.mesh.rotation.y += dt * 3.5;
      if (t.life <= 0) {
        this.ctx.scene.remove(t.mesh);
        disposeObject3D(t.mesh);
        this.turrets.delete(id);
        continue;
      }
      t.fireCd -= dt;
      if (t.fireCd <= 0) {
        let nearest: DungeonEnemy | null = null;
        let bestD = 16;
        for (const e of this.enemies.values()) {
          const d = Math.hypot(e.x - t.x, e.z - t.z);
          if (d < bestD) {
            bestD = d;
            nearest = e;
          }
        }
        if (nearest) {
          t.fireCd = 0.52;
          const ang = Math.atan2(nearest.x - t.x, nearest.z - t.z);
          this.spawnProjectile(false, t.ownerId, t.x, t.z, Math.sin(ang) * 28, Math.cos(ang) * 28, t.dmg, false, '#ff2e93');
        }
      }
    }

    // Update Enemies & 3 Distinct Boss Archetypes!
    for (const e of Array.from(this.enemies.values())) {
      if (e.hitFlash > 0) e.hitFlash = Math.max(0, e.hitFlash - dt);
      if (e.shieldPhaseTimer > 0) e.shieldPhaseTimer = Math.max(0, e.shieldPhaseTimer - dt);
      if (e.shieldVisual) e.shieldVisual.visible = e.shieldPhaseTimer > 0;
      if (e.kind === 'dummy') continue;
      if (e.room > this.currentRoom) continue;

      if (e.stunTimer > 0) {
        e.stunTimer -= dt;
        continue;
      }
      if (e.slowTimer > 0) e.slowTimer -= dt;
      if (e.tauntTimer > 0) e.tauntTimer -= dt;

      let target: HeroActor | null =
        e.tauntTimer > 0 && e.tauntTargetId ? this.heroMap.get(e.tauntTargetId) ?? null : null;
      if (!target || target.hp <= 0) {
        let bestD = Infinity;
        for (const h of this.heroes) {
          if (h.hp <= 0) continue;
          const d = Math.hypot(h.x - e.x, h.z - e.z);
          if (d < bestD) {
            bestD = d;
            target = h;
          }
        }
      }

      if (target) {
        const dx = target.x - e.x;
        const dz = target.z - e.z;
        const dist = Math.hypot(dx, dz);
        const baseSpd =
          e.kind === 'swarmer'
            ? 6.0
            : isBossKind(e.kind)
              ? 3.4
              : e.kind === 'archer'
                ? 3.1
                : 4.4;
        const spd = baseSpd * (e.slowTimer > 0 ? 0.5 : 1);
        const preferDist = e.kind === 'archer' ? 10.5 : e.radius + 1.4;
        if (dist > preferDist) {
          e.x += (dx / dist) * spd * dt;
          e.z += (dz / dist) * spd * dt;
        }
        e.group.rotation.y = Math.atan2(dx, dz);

        e.attackTimer -= dt;
        e.specialTimer -= dt;

        // BOSS 1: VULKAN-KOLOSS (Meteor Rain + Expanding Shockwaves)
        if (e.kind === 'boss-meteor') {
          if (e.attackTimer <= 0) {
            e.attackTimer = 2.0;
            for (let m = 0; m < 3; m++) {
              const mx = target.x + (Math.random() - 0.5) * 8;
              const mz = target.z + (Math.random() - 0.5) * 8;
              this.spawnZone('enemy-slam', 'boss', mx, mz, 3.6, 1.15 + m * 0.2, Math.round(36 * diffDmg));
            }
          }
          if (e.specialTimer <= 0) {
            e.specialTimer = 5.5;
            this.emitSkillVfx({ kind: 'shockring', x: e.x, z: e.z, color: '#ff5500', scale: 10.5 });
            for (const h of this.heroes) {
              if (h.hp > 0 && Math.hypot(h.x - e.x, h.z - e.z) < 9.5) {
                this.applyHeroDamage(h, Math.round(28 * diffDmg));
              }
            }
          }
        }
        // BOSS 2: ARKAN-ARCHON (Summons Minions + Rotating Laser Beams!)
        else if (e.kind === 'boss-laser') {
          if (e.attackTimer <= 0) {
            e.attackTimer = 1.65;
            e.laserAngle += 0.65;
            for (let b = 0; b < 4; b++) {
              const ang = e.laserAngle + (b * Math.PI) / 2;
              const lx = e.x + Math.sin(ang) * 18;
              const lz = e.z + Math.cos(ang) * 18;
              this.emitSkillVfx({ kind: 'beam', x: e.x, z: e.z, toX: lx, toZ: lz, color: '#00f0ff' });
              this.spawnProjectile(true, 'boss', e.x, e.z, Math.sin(ang) * 16, Math.cos(ang) * 16, Math.round(18 * diffDmg), false, '#00f0ff');
            }
          }
          if (e.specialTimer <= 0 && this.enemies.size < 14) {
            e.specialTimer = 7.5;
            this.banner = '★ Arkan-Archon beschwört Schwarm-Minions!';
            this.bannerTimer = 2.4;
            this.spawnEnemy('swarmer', e.room, e.x - 3.5, e.z + 2, Math.round(90 * (this.activeLayout?.difficulty.hpMult ?? 1)));
            this.spawnEnemy('swarmer', e.room, e.x + 3.5, e.z + 2, Math.round(90 * (this.activeLayout?.difficulty.hpMult ?? 1)));
          }
        }
        // BOSS 3: SCHILD-SOUVERÄN (Golden Shield Phase + Charging Dash Attacks!)
        else if (e.kind === 'boss-vanguard') {
          if (e.specialTimer <= 0) {
            e.specialTimer = 7.5;
            e.shieldPhaseTimer = 3.5;
            this.banner = '★ Schild-Souverän aktiviert Gold-Schild (-70% Schaden)!';
            this.bannerTimer = 2.5;
            this.ctx.sound.playShieldBlock();
          }
          if (e.attackTimer <= 0) {
            e.attackTimer = 2.4;
            // Charge dash straight at target!
            const ang = Math.atan2(dx, dz);
            e.x = this.clampXForZ(e.x + Math.sin(ang) * 7.5, e.z);
            e.z = this.clampZ(e.z + Math.cos(ang) * 7.5);
            this.emitSkillVfx({ kind: 'shockring', x: e.x, z: e.z, color: '#ffd700', scale: 5.5 });
            if (Math.hypot(target.x - e.x, target.z - e.z) < 4.5) {
              this.applyHeroDamage(target, Math.round(36 * diffDmg));
            }
          }
        }
        // REGULAR ENEMIES
        else if (e.attackTimer <= 0) {
          if (e.kind === 'archer' || e.kind === 'elite') {
            e.attackTimer = e.kind === 'elite' ? 1.45 : 1.75;
            const ang = Math.atan2(dx, dz);
            const shots = e.kind === 'elite' ? 3 : 1;
            for (let s = 0; s < shots; s++) {
              const spread = shots === 1 ? 0 : (s - 1) * 0.22;
              this.spawnProjectile(
                true,
                'enemy',
                e.x,
                e.z,
                Math.sin(ang + spread) * 15,
                Math.cos(ang + spread) * 15,
                Math.round(15 * diffDmg),
                false,
                '#ff9900'
              );
            }
          } else if (dist < e.radius + 2.2) {
            e.attackTimer = e.kind === 'swarmer' ? 0.85 : 1.1;
            this.applyHeroDamage(target, Math.round((e.kind === 'swarmer' ? 12 : 18) * diffDmg));
          }
        }
      }
      e.group.position.set(e.x, 0, e.z);
    }

    // Update Projectiles
    for (const [id, pr] of Array.from(this.projectiles.entries())) {
      pr.life -= dt;
      pr.x += pr.vx * dt;
      pr.z += pr.vz * dt;
      pr.mesh.position.set(pr.x, 1.05, pr.z);
      let dead = pr.life <= 0;

      if (!dead && pr.fromEnemy) {
        for (const h of this.heroes) {
          if (h.hp <= 0) continue;
          if (Math.hypot(h.x - pr.x, h.z - pr.z) < 1.05) {
            if (h.shieldUp) {
              pr.fromEnemy = false;
              pr.ownerId = h.id;
              pr.vx = -pr.vx * 1.4;
              pr.vz = -pr.vz * 1.4;
              pr.dmg *= 1.8;
              this.ctx.sound.playShieldBlock();
            } else {
              this.applyHeroDamage(h, pr.dmg);
              dead = true;
            }
            break;
          }
        }
      } else if (!dead) {
        const attacker = this.heroMap.get(pr.ownerId) ?? this.heroes[0];
        for (const e of Array.from(this.enemies.values())) {
          if (pr.hitIds.has(e.id)) continue;
          if (Math.hypot(e.x - pr.x, e.z - pr.z) < e.radius + 0.5) {
            pr.hitIds.add(e.id);
            if (attacker) this.damageEnemy(e, pr.dmg, attacker, 0.22);
            if (!pr.pierce) {
              dead = true;
              break;
            }
          }
        }
      }

      if (dead) {
        this.ctx.scene.remove(pr.mesh);
        this.projectiles.delete(id);
      }
    }

    // Update Active Zones
    for (const [id, z] of Array.from(this.zones.entries())) {
      z.timer -= dt;
      z.tickTimer -= dt;

      if (z.kind === 'heal-zone' && z.tickTimer <= 0) {
        z.tickTimer = 0.5;
        this.emitSkillVfx({ kind: 'heal-aura', x: z.x, z: z.z, color: '#39ff14', scale: 5 });
        const owner = this.heroMap.get(z.ownerId);
        for (const h of this.heroes) {
          if (h.hp > 0 && Math.hypot(h.x - z.x, h.z - z.z) < z.radius) {
            h.hp = Math.min(h.maxHp, h.hp + z.dmgOrHeal);
            if (owner) owner.healingDone += z.dmgOrHeal;
            this.emitDamagePopup(h.x, h.z, z.dmgOrHeal, 'heal');
          }
        }
      } else if (z.kind === 'hazard-trap' && z.tickTimer <= 0) {
        z.tickTimer = 0.7;
        for (const h of this.heroes) {
          if (h.hp > 0 && Math.hypot(h.x - z.x, h.z - z.z) < z.radius) {
            this.applyHeroDamage(h, z.dmgOrHeal);
          }
        }
      }

      if (z.timer <= 0) {
        if (z.kind === 'enemy-slam') {
          this.ctx.sound.playMeteorExplosion(true);
          this.ctx.addCameraShake(0.6, 0.32);
          this.emitSkillVfx({ kind: 'shockring', x: z.x, z: z.z, color: '#ff1f5a', scale: z.radius * 1.15 });
          for (const h of this.heroes) {
            if (h.hp > 0 && Math.hypot(h.x - z.x, h.z - z.z) < z.radius) {
              this.applyHeroDamage(h, z.dmgOrHeal);
            }
          }
        } else if (z.kind === 'orbital-strike') {
          this.ctx.sound.playMeteorExplosion(true);
          this.ctx.addCameraShake(0.5, 0.25);
          this.emitSkillVfx({ kind: 'beam', x: z.x, z: z.z, toX: z.x, toZ: z.z, color: '#ff2e93' });
          this.emitSkillVfx({ kind: 'shockring', x: z.x, z: z.z, color: '#ff2e93', scale: z.radius * 1.2 });
          const owner = this.heroMap.get(z.ownerId) ?? this.heroes[0];
          for (const e of Array.from(this.enemies.values())) {
            if (Math.hypot(e.x - z.x, e.z - z.z) < z.radius + e.radius) {
              if (owner) this.damageEnemy(e, z.dmgOrHeal, owner, 0.35);
            }
          }
        }
        this.ctx.scene.remove(z.obj);
        disposeObject3D(z.obj);
        this.zones.delete(id);
      }
    }

    this.broadcastState(dt);
  }

  private applyHeroDamage(h: HeroActor, raw: number): void {
    let domeMit = 1.0;
    for (const z of this.zones.values()) {
      if (z.kind === 'shield-dome' && Math.hypot(h.x - z.x, h.z - z.z) < z.radius) {
        domeMit = 0.35;
        break;
      }
    }
    const blockMit = h.shieldUp ? 0.25 : 1.0;
    const armorMit = h.armorBuffTimer > 0 ? 0.65 : 1.0;
    const dmg = Math.max(1, Math.round(raw * domeMit * blockMit * armorMit));
    h.hp = Math.max(0, h.hp - dmg);
    if (h.shieldUp) this.ctx.sound.playShieldBlock();
    this.emitDamagePopup(h.x, h.z, dmg, 'normal');
  }

  private broadcastState(dt: number): void {
    this.netTimer += dt;
    if (this.netTimer < NET_SYNC_INTERVAL) return;
    this.netTimer = 0;

    const r2 = (n: number) => Math.round(n * 100) / 100;
    const packet: VrStatePacket = {
      mode: this.mode,
      missionId: this.activeLayout?.missionId ?? '',
      missionSeed: 1337,
      endlessDepth: this.endlessDepth,
      difficultyId: this.selectedDifficulty,
      heroes: this.heroes.map((h) => ({
        id: h.id,
        heroClass: h.heroClass,
        x: r2(h.x),
        y: r2(h.y),
        z: r2(h.z),
        rotY: r2(h.rotY),
        hp: Math.round(h.hp),
        maxHp: Math.round(h.maxHp),
        stamina: r2(h.stamina),
        ammo: h.ammo,
        reloadTimer: r2(h.reloadTimer),
        shieldUp: h.shieldUp,
        swordSwingTimer: r2(h.swordSwingTimer),
        muzzleFlashTimer: r2(h.muzzleFlashTimer),
        skillCds: [
          r2(h.skillCds[0]),
          r2(h.skillCds[1]),
          r2(h.skillCds[2]),
          r2(h.skillCds[3]),
        ],
        damageDealt: Math.round(h.damageDealt),
        healingDone: Math.round(h.healingDone),
        kills: h.kills,
      })),
      enemies: Array.from(this.enemies.values()).map((e) => ({
        id: e.id,
        kind: e.kind,
        x: r2(e.x),
        z: r2(e.z),
        hp: Math.round(e.hp),
        maxHp: Math.round(e.maxHp),
        shieldActive: e.shieldPhaseTimer > 0,
      })),
      projectiles: Array.from(this.projectiles.values()).map((p) => ({
        id: p.id,
        x: r2(p.x),
        z: r2(p.z),
        color: p.color,
      })),
      zones: Array.from(this.zones.values()).map((z) => ({
        id: z.id,
        kind: z.kind,
        x: r2(z.x),
        z: r2(z.z),
        radius: r2(z.radius),
      })),
      turrets: Array.from(this.turrets.values()).map((t) => ({
        id: t.id,
        x: r2(t.x),
        z: r2(t.z),
      })),
      loots: Array.from(this.floorLoots.values()).map((l) => ({
        id: l.id,
        kind: l.kind,
        amount: l.amount,
        x: r2(l.x),
        z: r2(l.z),
      })),
      chestsOpened: this.chests.map((c) => c.opened),
      gatesOpen: [...this.gatesOpen],
      currentRoom: this.currentRoom,
      dungeonStatus: this.dungeonStatus,
      banner: this.banner,
    };
    this.ctx.bridge.sendPacket(PKT_VR_STATE, packet);
  }

  private stepClientSimulation(dt: number): void {
    if (this.mode === 'class-lobby') return;
    const inp = this.readLocalInput();
    const seqSum =
      inp.primarySeq +
      inp.secondarySeq +
      inp.reloadSeq +
      inp.skillSeqs[0] +
      inp.skillSeqs[1] +
      inp.skillSeqs[2] +
      inp.skillSeqs[3];
    const urgent = seqSum !== this.prevSentSeqSum;
    this.netTimer += dt;
    if (urgent || this.netTimer >= NET_SYNC_INTERVAL) {
      this.netTimer = 0;
      this.prevSentSeqSum = seqSum;
      this.ctx.bridge.sendPacket(PKT_VR_INPUT, inp);
    }

    const t = smoothNetLerp(dt, 0.28);
    for (const h of this.heroes) {
      h.x = THREE.MathUtils.lerp(h.x, h.targetX, t);
      h.y = THREE.MathUtils.lerp(h.y, h.targetY, t);
      h.z = THREE.MathUtils.lerp(h.z, h.targetZ, t);
      h.rotY = h.targetRotY;
    }
    for (const e of this.enemies.values()) {
      e.x = THREE.MathUtils.lerp(e.x, e.targetX, t);
      e.z = THREE.MathUtils.lerp(e.z, e.targetZ, t);
      e.group.position.set(e.x, 0, e.z);
    }
  }

  // ==================== NETWORK PACKETS ====================

  private handlePacket(packet: NetworkPacket): void {
    if (packet.type === PKT_VR_SKILL_VFX && !this.ctx.bridge.isHost()) {
      const vfx = packet.payload as SkillVfxPacket | undefined;
      if (vfx) this.playSkillVfxLocal(vfx);
      return;
    }
    if (packet.type === PKT_VR_DAMAGE_POPUP && !this.ctx.bridge.isHost()) {
      const dp = packet.payload as DamagePopupPacket | undefined;
      if (dp) this.spawnFloatingNumber(dp.x, dp.z, dp.val, dp.style);
      return;
    }
    if (packet.type === PKT_VR_LOOT_PICKUP && !this.ctx.bridge.isHost()) {
      const lp = packet.payload as { kind: LootDropKind; amount: number } | undefined;
      if (lp) this.applyLootPickupLocal(lp.kind, lp.amount);
      return;
    }

    if (packet.type === PKT_VR_LOBBY_PICK) {
      const p = packet.payload as {
        heroClass: HeroClass;
        ready: boolean;
        level: number;
        equipment: VaultRpgEquipment;
      };
      if (!p) return;
      const existing = this.lobbyMembers.get(packet.senderId);
      const prof = this.ctx.bridge.getPlayers().find((pl) => pl.id === packet.senderId);
      this.lobbyMembers.set(packet.senderId, {
        id: packet.senderId,
        name: existing?.name ?? prof?.name ?? 'Spieler',
        heroClass: p.heroClass,
        ready: p.ready,
        level: p.level,
        equipment: p.equipment,
      });
      if (this.ctx.bridge.isHost()) {
        this.ctx.bridge.sendPacket(PKT_VR_LOBBY_SYNC, {
          members: Array.from(this.lobbyMembers.values()),
        });
        this.checkAllLobbyReadyHost();
      }
      if (this.mode === 'class-lobby') this.renderHud();
    } else if (packet.type === PKT_VR_LOBBY_SYNC && !this.ctx.bridge.isHost()) {
      const p = packet.payload as { members: LobbyMemberState[] };
      if (p?.members) {
        for (const m of p.members) {
          if (m.id !== this.ctx.bridge.getLocalPlayer().id) {
            this.lobbyMembers.set(m.id, m);
          }
        }
        if (this.mode === 'class-lobby') this.renderHud();
      }
    } else if (packet.type === PKT_VR_ENTER_BASE && !this.ctx.bridge.isHost()) {
      const p = packet.payload as { members: LobbyMemberState[] };
      this.enterHubBase(p?.members);
    } else if (packet.type === PKT_VR_GEAR_SYNC) {
      const p = packet.payload as {
        heroClass: HeroClass;
        level: number;
        equipment: VaultRpgEquipment;
      };
      const h = this.heroMap.get(packet.senderId);
      if (h && p) {
        h.heroClass = p.heroClass;
        h.level = p.level;
        h.equipment = { ...p.equipment };
        this.refreshHeroGearMesh(h);
      }
    } else if (packet.type === PKT_VR_START_MISSION && !this.ctx.bridge.isHost()) {
      const p = packet.payload as {
        missionId: string;
        seed: number;
        depth: number;
        difficultyId: DifficultyId;
      };
      if (p) this.startMission(p.missionId, p.seed, p.depth, p.difficultyId);
    } else if (packet.type === PKT_VR_RETURN_BASE && !this.ctx.bridge.isHost()) {
      this.enterHubBase();
    } else if (packet.type === PKT_VR_LOOT_GRANT && !this.ctx.bridge.isHost()) {
      const p = packet.payload as {
        missionId: string;
        endlessDepth: number;
        xp: number;
        coins?: number;
        materials: { ironOre: number; arcaneShards: number; bossCores: number };
      };
      if (p) {
        this.applyLootGrantLocal(p);
        this.renderHud();
      }
    } else if (packet.type === PKT_VR_INPUT && this.ctx.bridge.isHost()) {
      const p = packet.payload as VrInputPacket | undefined;
      if (!p) return;
      const prev = this.remoteInputs.get(packet.senderId);
      this.remoteInputs.set(packet.senderId, {
        ...p,
        primarySeq: prev ? Math.max(prev.primarySeq, p.primarySeq) : p.primarySeq,
        secondarySeq: prev ? Math.max(prev.secondarySeq, p.secondarySeq) : p.secondarySeq,
        reloadSeq: prev ? Math.max(prev.reloadSeq, p.reloadSeq) : p.reloadSeq,
        skillSeqs: [
          prev ? Math.max(prev.skillSeqs[0], p.skillSeqs[0]) : p.skillSeqs[0],
          prev ? Math.max(prev.skillSeqs[1], p.skillSeqs[1]) : p.skillSeqs[1],
          prev ? Math.max(prev.skillSeqs[2], p.skillSeqs[2]) : p.skillSeqs[2],
          prev ? Math.max(prev.skillSeqs[3], p.skillSeqs[3]) : p.skillSeqs[3],
        ],
      });
    } else if (packet.type === PKT_VR_STATE && !this.ctx.bridge.isHost()) {
      const s = packet.payload as VrStatePacket | undefined;
      if (!s) return;
      for (const hs of s.heroes) {
        const h = this.heroMap.get(hs.id);
        if (!h) continue;
        h.targetX = hs.x;
        h.targetY = hs.y;
        h.targetZ = hs.z;
        h.targetRotY = hs.rotY;
        h.hp = hs.hp;
        h.maxHp = hs.maxHp;
        h.stamina = hs.stamina;
        h.ammo = hs.ammo;
        h.reloadTimer = hs.reloadTimer;
        h.shieldUp = hs.shieldUp;
        h.swordSwingTimer = hs.swordSwingTimer;
        h.muzzleFlashTimer = hs.muzzleFlashTimer;
        h.skillCds = [...hs.skillCds] as [number, number, number, number];
        h.damageDealt = hs.damageDealt;
        h.healingDone = hs.healingDone;
        h.kills = hs.kills;
      }

      const activeE = new Set<number>();
      for (const es of s.enemies) {
        activeE.add(es.id);
        let e = this.enemies.get(es.id);
        if (!e) e = this.spawnEnemy(es.kind, 1, es.x, es.z, es.maxHp, es.id);
        e.targetX = es.x;
        e.targetZ = es.z;
        e.hp = es.hp;
        if (e.shieldVisual) e.shieldVisual.visible = es.shieldActive;
      }
      for (const id of Array.from(this.enemies.keys())) {
        if (!activeE.has(id)) this.removeEnemy(id);
      }

      const activeP = new Set<number>();
      for (const ps of s.projectiles) {
        activeP.add(ps.id);
        let pr = this.projectiles.get(ps.id);
        if (!pr) {
          const mesh = new THREE.Mesh(this.projGeo, new THREE.MeshBasicMaterial({ color: ps.color }));
          this.ctx.scene.add(mesh);
          pr = { id: ps.id, fromEnemy: false, ownerId: '', x: ps.x, z: ps.z, vx: 0, vz: 0, dmg: 0, pierce: false, hitIds: new Set(), life: 1, color: ps.color, mesh };
          this.projectiles.set(ps.id, pr);
        }
        pr.mesh.position.set(ps.x, 1.05, ps.z);
      }
      for (const [id, pr] of Array.from(this.projectiles.entries())) {
        if (!activeP.has(id)) {
          this.ctx.scene.remove(pr.mesh);
          this.projectiles.delete(id);
        }
      }

      const activeZ = new Set<number>();
      for (const zs of s.zones) {
        activeZ.add(zs.id);
        if (!this.zones.has(zs.id)) {
          this.spawnZone(zs.kind, '', zs.x, zs.z, zs.radius, 1, 0, zs.id);
        }
      }
      for (const [id, z] of Array.from(this.zones.entries())) {
        if (!activeZ.has(id)) {
          this.ctx.scene.remove(z.obj);
          disposeObject3D(z.obj);
          this.zones.delete(id);
        }
      }

      const activeT = new Set<number>();
      for (const ts of s.turrets) {
        activeT.add(ts.id);
        if (!this.turrets.has(ts.id)) this.spawnTurret('', ts.x, ts.z, 0, ts.id);
      }
      for (const [id, t] of Array.from(this.turrets.entries())) {
        if (!activeT.has(id)) {
          this.ctx.scene.remove(t.mesh);
          disposeObject3D(t.mesh);
          this.turrets.delete(id);
        }
      }

      const activeL = new Set<number>();
      for (const ls of s.loots) {
        activeL.add(ls.id);
        if (!this.floorLoots.has(ls.id)) {
          this.spawnFloorLoot(ls.kind, ls.amount, ls.x, ls.z, ls.id);
        }
      }
      for (const id of Array.from(this.floorLoots.keys())) {
        if (!activeL.has(id)) this.removeFloorLoot(id);
      }

      s.gatesOpen.forEach((open, idx) => {
        this.gatesOpen[idx] = open;
        if (this.gateMeshes[idx]) this.gateMeshes[idx].visible = !open;
      });
      s.chestsOpened.forEach((op, idx) => {
        if (this.chests[idx] && op && !this.chests[idx].opened) {
          this.chests[idx].opened = true;
          this.chests[idx].group.scale.set(1, 0.55, 1);
        }
      });

      const prevStatus = this.dungeonStatus;
      this.currentRoom = s.currentRoom;
      this.dungeonStatus = s.dungeonStatus;
      if (this.dungeonStatus !== prevStatus) this.renderHud();
    }
  }

  // ==================== FRAME UPDATE ====================

  public update(dt: number): void {
    this.elapsed += dt;

    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) this.banner = '';
    }

    this.torchLights.forEach((l, i) => {
      l.intensity = 16 + Math.sin(this.elapsed * 9 + i * 2.1) * 3.5;
    });

    if (this.ctx.bridge.isHost()) {
      this.stepHostSimulation(dt);
    } else {
      this.stepClientSimulation(dt);
    }

    const localId = this.ctx.bridge.getLocalPlayer().id;
    let camTargetX = 0;
    let camTargetZ = 0;

    for (const h of this.heroes) {
      h.rig.root.position.set(h.x, h.y, h.z);
      h.rig.root.rotation.y = h.rotY;
      const spd = Math.hypot(h.x - h.prevX, h.z - h.prevZ) / Math.max(dt, 0.001);
      h.prevX = h.x;
      h.prevZ = h.z;
      animateAvatarRig(h.rig, dt, this.elapsed, h.y, spd);

      if (h.heroClass === 'vanguard') {
        if (h.swordSwingTimer > 0) {
          const prog = 1 - h.swordSwingTimer / 0.28;
          h.gear.weaponPivot.rotation.set(0.95, -1.35 + prog * 2.7, -0.8);
        } else {
          h.gear.weaponPivot.rotation.set(0.35, 0, -0.2);
        }
        const targetShieldX = h.shieldUp ? -0.15 : -0.68;
        const targetShieldZ = h.shieldUp ? 0.78 : 0.35;
        const targetShieldRotY = h.shieldUp ? 0 : 0.45;
        h.gear.offhandPivot.position.x = THREE.MathUtils.lerp(h.gear.offhandPivot.position.x, targetShieldX, dt * 14);
        h.gear.offhandPivot.position.z = THREE.MathUtils.lerp(h.gear.offhandPivot.position.z, targetShieldZ, dt * 14);
        h.gear.offhandPivot.rotation.y = THREE.MathUtils.lerp(h.gear.offhandPivot.rotation.y, targetShieldRotY, dt * 14);
      } else if (h.heroClass === 'arcanist') {
        if (h.gear.muzzleFlash) {
          h.gear.muzzleFlash.visible = h.muzzleFlashTimer > 0;
          h.gear.muzzleFlash.rotation.z += dt * 18;
        }
        if (h.gear.magMesh) {
          const magY = h.reloadTimer > 0 ? -0.18 - Math.sin((h.reloadTimer / 1.25) * Math.PI) * 0.42 : -0.18;
          h.gear.magMesh.position.y = magY;
        }
      } else if (h.gear.staffOrb) {
        h.gear.staffOrb.rotation.y += dt * 4.2;
        h.gear.staffOrb.rotation.x += dt * 2.1;
      }

      if (h.gear.auraRing) h.gear.auraRing.rotation.z += dt * 1.4;

      h.hpBar.sprite.position.set(h.x, h.y + 3.05, h.z);
      h.hpBar.sync(h.hp, h.maxHp, dt, true);

      if (h.id === localId) {
        camTargetX = h.x;
        camTargetZ = h.z;
      }
    }

    for (const e of this.enemies.values()) {
      const isBoss = isBossKind(e.kind);
      e.coreMat.emissiveIntensity = e.hitFlash > 0 ? 2.8 : isBoss ? 1.35 : 0.75;
      e.hpBar.sprite.position.set(e.x, isBoss ? 5.6 : 2.95, e.z);
      e.hpBar.sync(e.hp, e.maxHp, dt, false);
    }

    // Animate 3D Floor Loot Drops (hover + spin!)
    for (const l of this.floorLoots.values()) {
      if (l.group.children[0]) {
        l.group.children[0].rotation.y += dt * 2.8;
        l.group.children[0].position.y = 0.65 + Math.sin(this.elapsed * 4 + l.id) * 0.14;
      }
    }

    // Animate Flying Healing Grenades
    for (let i = this.flyingGrenades.length - 1; i >= 0; i--) {
      const g = this.flyingGrenades[i];
      g.age += dt;
      const p = Math.min(1, g.age / g.duration);
      const gx = THREE.MathUtils.lerp(g.startX, g.endX, p);
      const gz = THREE.MathUtils.lerp(g.startZ, g.endZ, p);
      const gy = 1.2 * (1 - p) + Math.sin(p * Math.PI) * 3.8 + 0.25;
      g.mesh.position.set(gx, gy, gz);
      g.mesh.rotation.x += dt * 12;
      if (p >= 1) {
        this.ctx.scene.remove(g.mesh);
        disposeObject3D(g.mesh);
        this.spawnShockRing(g.endX, g.endZ, '#39ff14', 5.4);
        this.flyingGrenades.splice(i, 1);
      }
    }

    // Animate Lush Rising '+' Healing Particles!
    for (let i = this.healPlusParticles.length - 1; i >= 0; i--) {
      const hp = this.healPlusParticles[i];
      hp.age += dt;
      hp.sprite.position.x += hp.vx * dt;
      hp.sprite.position.y += hp.vy * dt;
      hp.sprite.position.z += hp.vz * dt;
      (hp.sprite.material as THREE.SpriteMaterial).opacity = Math.max(0, 1 - hp.age / hp.maxAge);
      if (hp.age >= hp.maxAge) {
        this.ctx.scene.remove(hp.sprite);
        (hp.sprite.material as THREE.SpriteMaterial).dispose();
        this.healPlusParticles.splice(i, 1);
      }
    }

    // Pulse Medic Heal Zones & Rotate Hex Shield Domes
    for (const z of this.zones.values()) {
      if (z.kind === 'heal-zone') {
        z.mat.opacity = 0.24 + Math.sin(this.elapsed * 7) * 0.12;
      } else if (z.kind === 'shield-dome') {
        z.obj.rotation.y += dt * 0.6;
      }
    }

    // Hub-Base Station Proximity & [E] Interaction
    if (this.mode === 'hub-base') {
      const localHero = this.heroMap.get(localId);
      let near: StationKind | null = null;
      if (localHero) {
        if (Math.hypot(localHero.x - -8.5, localHero.z - -4.5) < 3.4) near = 'forge';
        else if (Math.hypot(localHero.x - 0, localHero.z - -10.5) < 3.8) near = 'terminal';
        else if (Math.hypot(localHero.x - 8.5, localHero.z - -4.5) < 3.4) near = 'chest';
      }
      if (near !== this.nearbyStation) {
        this.nearbyStation = near;
        this.renderHud();
      }
      const keyE = this.ctx.input.isDown('KeyE');
      if (keyE && !this.prevKeyE && near && !this.openBaseModal) {
        this.openBaseModal = near;
        this.ctx.sound.playUiClick();
        this.renderHud();
      }
      this.prevKeyE = keyE;
    }

    // Animate Beams & Shockwave Rings
    for (let i = this.beams.length - 1; i >= 0; i--) {
      const b = this.beams[i];
      b.age += dt;
      b.mat.opacity = Math.max(0, 1 - b.age / b.maxAge);
      if (b.age >= b.maxAge) {
        this.ctx.scene.remove(b.line);
        b.geo.dispose();
        b.mat.dispose();
        this.beams.splice(i, 1);
      }
    }
    for (let i = this.shockRings.length - 1; i >= 0; i--) {
      const r = this.shockRings[i];
      r.age += dt;
      const p = r.age / r.maxAge;
      r.mesh.scale.setScalar(1 + p * r.maxScale);
      r.mat.opacity = Math.max(0, 0.9 * (1 - p));
      if (r.age >= r.maxAge) {
        this.ctx.scene.remove(r.mesh);
        r.mat.dispose();
        this.shockRings.splice(i, 1);
      }
    }

    // Project Floating Damage / Heal Numbers
    for (let i = this.floatingNums.length - 1; i >= 0; i--) {
      const f = this.floatingNums[i];
      f.age += dt;
      f.worldPos.y += dt * 1.9;
      if (f.age >= 0.72) {
        f.el.remove();
        this.floatingNums.splice(i, 1);
        continue;
      }
      const proj = f.worldPos.clone().project(this.ctx.camera);
      const sx = (proj.x * 0.5 + 0.5) * window.innerWidth;
      const sy = (-proj.y * 0.5 + 0.5) * window.innerHeight;
      f.el.style.transform = `translate(${sx}px, ${sy}px)`;
      f.el.style.opacity = String(1 - f.age / 0.72);
    }

    if (this.mode === 'class-lobby') {
      const a = this.elapsed * 0.25;
      this.ctx.camera.position.set(Math.sin(a) * 18, 13, Math.cos(a) * 18);
      this.ctx.camera.lookAt(0, 1.5, -2);
    } else {
      const desiredCam = new THREE.Vector3(camTargetX * 0.85, 16.5, camTargetZ + 14.5);
      this.ctx.camera.position.lerp(desiredCam, Math.min(1, dt * 6));
      this.ctx.camera.lookAt(camTargetX * 0.85, 0.8, camTargetZ - 2.0);
    }

    this.hudTimer += dt;
    if (this.hudTimer >= 0.12 && this.mode !== 'class-lobby' && !this.openBaseModal) {
      this.hudTimer = 0;
      this.updateLiveHudWidgets();
    }
  }

  private updateLiveHudWidgets(): void {
    const localHero = this.heroMap.get(this.ctx.bridge.getLocalPlayer().id);
    if (!localHero) return;
    const hpEl = this.ctx.uiContainer.querySelector<HTMLElement>('[data-vr-hp-fill]');
    if (hpEl) hpEl.style.width = `${Math.round((localHero.hp / localHero.maxHp) * 100)}%`;
    const hpTxt = this.ctx.uiContainer.querySelector<HTMLElement>('[data-vr-hp-txt]');
    if (hpTxt) hpTxt.textContent = `${Math.ceil(localHero.hp)} / ${localHero.maxHp}`;

    const resEl = this.ctx.uiContainer.querySelector<HTMLElement>('[data-vr-res-txt]');
    if (resEl) {
      if (localHero.heroClass === 'vanguard') {
        resEl.textContent = `🛡 Ausdauer: ${Math.round(localHero.stamina)}%`;
      } else if (localHero.heroClass === 'arcanist') {
        resEl.textContent =
          localHero.reloadTimer > 0
            ? `🔄 Lädt nach… (${localHero.reloadTimer.toFixed(1)}s)`
            : `⚡ Magazin: ${localHero.ammo}/${localHero.maxAmmo} [R]`;
      } else {
        resEl.textContent = `💚 Heil-Strahl: RMB halten`;
      }
    }

    for (let i = 0; i < 4; i++) {
      const cdEl = this.ctx.uiContainer.querySelector<HTMLElement>(`[data-vr-cd="${i}"]`);
      if (cdEl) {
        const cd = localHero.skillCds[i];
        cdEl.textContent = cd > 0 ? `${cd.toFixed(1)}s` : '';
        cdEl.parentElement?.classList.toggle('is-cooling', cd > 0);
      }
    }
  }

  // ==================== HUD, CLASS LOBBY, FORGE & TERMINAL ====================

  private renderHud(): void {
    const localId = this.ctx.bridge.getLocalPlayer().id;
    const isHost = this.ctx.bridge.isHost();
    const prog = this.rpgStore.getProgress();

    if (this.mode === 'class-lobby') {
      const localMember = this.lobbyMembers.get(localId);
      const members = Array.from(this.lobbyMembers.values());
      const readyCount = members.filter((m) => m.ready).length;

      this.ctx.uiContainer.innerHTML = `
        <div class="ta-vr-lobby-backdrop">
          <div class="ta-vr-lobby-panel">
            <div class="ta-vr-lobby-header">
              <div>
                <span class="ta-eyebrow">MODUL 8 · COOP ACTION-RPG</span>
                <h2>Vault Raiders — Gemeinsame Klassenwahl</h2>
                <p>Alle Spieler wählen gleichzeitig ihre Klasse. Sobald alle bereit sind, betretet ihr zusammen eure 3D-Abenteurer-Base!</p>
              </div>
              <div class="ta-vr-rpg-badge">
                <span>Dein Fortschritt: <strong>Lv. ${prog.level}</strong> (${prog.xp}/${prog.xpToNext} XP)</span>
                <small>⚔ +${prog.equipment.weaponTier} · 🛡 +${prog.equipment.armorTier} · 🔮 +${prog.equipment.relicTier} · ⛏ ${prog.materials.ironOre} · 💎 ${prog.materials.arcaneShards} · 🔥 ${prog.materials.bossCores}</small>
              </div>
            </div>

            <div class="ta-vr-class-grid">
              ${(['vanguard', 'arcanist', 'medic'] as HeroClass[])
                .map((cid) => {
                  const m = CLASS_META[cid];
                  const selected = localMember?.heroClass === cid;
                  return `
                    <button class="ta-vr-class-card ${selected ? 'is-selected' : ''}" data-vr-pick="${cid}" style="--accent:${m.color}">
                      <div class="ta-vr-class-top">
                        <strong>${m.name}</strong>
                        <span>${m.role}</span>
                      </div>
                      <div class="ta-vr-class-basics">
                        <div><kbd>LMB</kbd> ${m.lmb}</div>
                        <div><kbd>RMB</kbd> ${m.rmb}</div>
                      </div>
                      <div class="ta-vr-class-skills">
                        ${m.skills.map((s) => `<span><kbd>${s.key}</kbd> ${s.icon} ${s.name}</span>`).join('')}
                      </div>
                    </button>
                  `;
                })
                .join('')}
            </div>

            <div class="ta-vr-roster">
              ${members
                .map((mb) => {
                  const cm = CLASS_META[mb.heroClass];
                  return `
                    <div class="ta-vr-roster-row ${mb.ready ? 'is-ready' : ''}">
                      <span class="ta-vr-roster-name">${mb.name} <small>Lv.${mb.level}</small></span>
                      <span class="ta-vr-roster-class" style="color:${cm.color}">${cm.name}</span>
                      <span class="ta-vr-roster-status">${mb.ready ? '✓ BEREIT' : 'Wählt…'}</span>
                    </div>
                  `;
                })
                .join('')}
            </div>

            <div class="ta-vr-lobby-footer">
              <span class="ta-wait-pill">${readyCount} / ${members.length} Spieler bereit</span>
              <button class="ta-btn ${localMember?.ready ? 'ta-btn-ghost' : 'ta-btn-primary'}" data-vr-ready>
                ${localMember?.ready ? 'Bereit zurückziehen' : '✓ Bereit für die Base!'}
              </button>
            </div>
          </div>
        </div>
      `;

      this.ctx.uiContainer.querySelectorAll<HTMLButtonElement>('[data-vr-pick]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const cid = btn.dataset.vrPick as HeroClass;
          if (cid) this.selectLocalClass(cid);
        });
      });
      this.ctx.uiContainer.querySelector('[data-vr-ready]')?.addEventListener('click', () => {
        this.toggleLocalReady();
      });
      return;
    }

    const localHero = this.heroMap.get(localId);
    const heroClass: HeroClass = localHero?.heroClass ?? 'vanguard';
    const cMeta = CLASS_META[heroClass];
    const mult = localHero ? this.getHeroMult(localHero) : { dmg: 1, cdFactor: 1 };
    const totalRooms = this.activeLayout?.rooms.length ?? 3;

    const stationPrompt =
      this.mode === 'hub-base' && this.nearbyStation && !this.openBaseModal
        ? `<div class="ta-interact-pill">Drücke <kbd>E</kbd> für ${
            this.nearbyStation === 'forge'
              ? '🔨 Schmiede & Crafting'
              : this.nearbyStation === 'terminal'
                ? '🌀 Missions-Terminal (Story, Endlos & Schwierigkeit)'
                : '💰 Loot-Truhe & Klassenwechsel'
          }</div>`
        : '';

    const modalHtml = this.buildBaseModalHtml(prog, isHost);

    const dungeonEndModal =
      this.mode === 'dungeon' && this.dungeonStatus !== 'playing'
        ? `
          <div class="ta-victory-modal">
            <div class="ta-victory-card ${this.dungeonStatus === 'failed' ? 'is-failed' : ''}">
              <span class="ta-victory-eyebrow">${this.dungeonStatus === 'won' ? 'DUNGEON EROBERT' : 'TEAM GEFALLEN'}</span>
              <h2>${this.dungeonStatus === 'won' ? `${this.activeLayout?.title ?? 'Tresor'} bezwungen!` : 'Rückzug in die Base'}</h2>
              <div class="ta-vr-stats-table">
                ${this.heroes
                  .map(
                    (h) => `
                  <div class="ta-vr-stat-row">
                    <strong>${h.name} (${CLASS_META[h.heroClass].name})</strong>
                    <span>⚔ ${Math.round(h.damageDealt)} · 💚 ${Math.round(h.healingDone)} · 💀 ${h.kills}</span>
                  </div>
                `
                  )
                  .join('')}
              </div>
              <div class="ta-victory-actions">
                ${
                  isHost
                    ? `<button class="ta-btn ta-btn-primary" data-vr-return-base>Zurück in die Hub-Base (Schmieden)</button>`
                    : `<span class="ta-wait-pill">Warte auf Host…</span>`
                }
              </div>
            </div>
          </div>
        `
        : '';

    this.ctx.uiContainer.innerHTML = `
      <div class="ta-game-hud">
        <div class="ta-dmg-layer" data-vr-dmg-layer></div>

        <div class="ta-hud-top-left">
          <div class="ta-stat-card">
            <span class="ta-stat-label">${this.mode === 'hub-base' ? 'ABENTEURER-BASE' : this.activeLayout?.title ?? 'DUNGEON'}</span>
            <strong class="ta-stat-value">${this.mode === 'hub-base' ? `Lv. ${prog.level} · ${cMeta.name}` : `Raum ${this.currentRoom} / ${totalRooms}`}</strong>
          </div>
          <div class="ta-stat-card">
            <span class="ta-stat-label">MATERIALIEN</span>
            <strong class="ta-stat-value">⛏ ${prog.materials.ironOre} · 💎 ${prog.materials.arcaneShards} · 🔥 ${prog.materials.bossCores}</strong>
          </div>
        </div>

        ${this.banner ? `<div class="ta-goal-banner">${this.banner}</div>` : ''}
        ${stationPrompt}
        ${modalHtml}
        ${dungeonEndModal}

        <div class="ta-vr-skill-dock">
          <div class="ta-vr-vitals">
            <div class="ta-vr-hp-wrap">
              <div class="ta-vr-hp-fill" data-vr-hp-fill style="width:${localHero ? Math.round((localHero.hp / localHero.maxHp) * 100) : 100}%"></div>
              <span data-vr-hp-txt>${localHero ? `${Math.ceil(localHero.hp)} / ${localHero.maxHp}` : '100 / 100'}</span>
            </div>
            <div class="ta-vr-res-pill" data-vr-res-txt></div>
          </div>
          <div class="ta-vr-skill-row">
            ${cMeta.skills
              .map((s, i) => {
                const effCd = (s.cd * mult.cdFactor).toFixed(1);
                return `
              <div class="ta-vr-skill-slot" style="--accent:${cMeta.color}">
                <div class="ta-vr-skill-tooltip">
                  <div class="ta-vr-tt-head">
                    <strong>${s.icon} ${s.name}</strong>
                    <span>⏱ ${effCd}s</span>
                  </div>
                  <p>${s.detailFn(mult.dmg)}</p>
                </div>
                <kbd>${s.key}</kbd>
                <span class="ta-vr-skill-icon">${s.icon}</span>
                <span class="ta-vr-skill-name">${s.name}</span>
                <div class="ta-vr-skill-cd" data-vr-cd="${i}"></div>
              </div>
            `;
              })
              .join('')}
          </div>
        </div>
      </div>
    `;

    this.dmgLayer = this.ctx.uiContainer.querySelector<HTMLDivElement>('[data-vr-dmg-layer]');
    this.updateLiveHudWidgets();
    this.bindModalEvents();
  }

  private buildBaseModalHtml(
    prog: ReturnType<VaultRpgStore['getProgress']>,
    isHost: boolean
  ): string {
    if (!this.openBaseModal) return '';

    if (this.openBaseModal === 'forge') {
      const slots: Array<{ key: keyof VaultRpgEquipment; title: string; bonus: string }> = [
        { key: 'weaponTier', title: '⚔ Klassen-Waffe', bonus: '+22% Schaden & neue 3D-Runen/Klinge' },
        { key: 'armorTier', title: '🛡 Helden-Rüstung', bonus: '+35 Max-HP & größere 3D-Schulterplatten' },
        { key: 'relicTier', title: '🔮 Arkan-Relikt', bonus: '-8% Cooldown, +4% Crit & Boden-Aura' },
      ];
      return `
        <div class="ta-vr-modal-backdrop">
          <div class="ta-vr-modal-card">
            <div class="ta-vr-modal-head">
              <h3>🔨 Schmiede & Ausrüstungs-Upgrades</h3>
              <button class="ta-btn ta-btn-ghost" data-vr-close-modal>Schließen [ESC]</button>
            </div>
            <p class="ta-vr-mat-line">Deine Materialien: <strong>⛏ ${prog.materials.ironOre} Eisenerz</strong> · <strong>💎 ${prog.materials.arcaneShards} Arkansplitter</strong> · <strong>🔥 ${prog.materials.bossCores} Boss-Kerne</strong></p>
            <div class="ta-vr-forge-grid">
              ${slots
                .map((sl) => {
                  const tier = prog.equipment[sl.key];
                  const maxed = tier >= MAX_GEAR_TIER;
                  const cost = getUpgradeCost(sl.key, tier);
                  const canAfford = this.rpgStore.canAffordUpgrade(sl.key);
                  return `
                    <div class="ta-vr-forge-item">
                      <strong>${sl.title} <span class="ta-tier-pill">+${tier}</span></strong>
                      <p>${sl.bonus}</p>
                      ${
                        maxed
                          ? `<span class="ta-wait-pill">★ MAX-STUFE (+${MAX_GEAR_TIER})</span>`
                          : `
                        <div class="ta-vr-cost">Kosten: ⛏ ${cost.ironOre} · 💎 ${cost.arcaneShards}${cost.bossCores > 0 ? ` · 🔥 ${cost.bossCores}` : ''}</div>
                        <button class="ta-btn ta-btn-primary" data-vr-upgrade="${sl.key}" ${canAfford ? '' : 'disabled'}>
                          Aufwerten auf +${tier + 1}
                        </button>
                      `
                      }
                    </div>
                  `;
                })
                .join('')}
            </div>
          </div>
        </div>
      `;
    }

    if (this.openBaseModal === 'terminal') {
      const diffList = Object.values(DIFFICULTIES);
      const curDiff = DIFFICULTIES[this.selectedDifficulty];
      return `
        <div class="ta-vr-modal-backdrop">
          <div class="ta-vr-modal-card">
            <div class="ta-vr-modal-head">
              <h3>🌀 Missions-Terminal — Dungeon & Schwierigkeit</h3>
              <button class="ta-btn ta-btn-ghost" data-vr-close-modal>Schließen [ESC]</button>
            </div>

            <div class="ta-vr-diff-bar">
              ${diffList
                .map(
                  (d) => `
                <button class="ta-vr-diff-btn ${this.selectedDifficulty === d.id ? 'is-active' : ''}" data-vr-diff="${d.id}" style="--accent:${d.color}">
                  <strong>${d.label}</strong>
                  <small>${d.lootMult}× Loot</small>
                </button>
              `
                )
                .join('')}
            </div>
            <p class="ta-vr-mat-line" style="color:${curDiff.color}">${curDiff.desc} (Gegner-HP ${curDiff.hpMult}× · Gegner-Schaden ${curDiff.dmgMult}×)</p>

            <div class="ta-vr-mission-list">
              ${STORY_MISSIONS.map((m) => {
                const done = prog.completedStories.includes(m.storyNum);
                return `
                  <div class="ta-vr-mission-row" style="--accent:${m.accent}">
                    <div>
                      <strong>${m.title} ${done ? '✓' : ''}</strong>
                      <p>${m.subtitle} (Empf. Lv.${m.recommendedLevel})</p>
                    </div>
                    ${
                      isHost
                        ? `<button class="ta-btn ta-btn-primary" data-vr-launch="${m.id}">Starten</button>`
                        : `<span class="ta-wait-pill">Host startet</span>`
                    }
                  </div>
                `;
              }).join('')}
              <div class="ta-vr-mission-row is-endless" style="--accent:#ff2e93">
                <div>
                  <strong>♾ Prozeduraler Endlos-Dungeon (Tiefe ${this.endlessDepth})</strong>
                  <p>Zufälliges Biome & Layout (4 Räume, Abzweigungen, Brücken, 2 Boss-Kammern) · Rekord: Tiefe ${prog.endlessBestDepth}</p>
                </div>
                ${
                  isHost
                    ? `<button class="ta-btn ta-btn-primary" data-vr-launch="endless">Generieren & Starten</button>`
                    : `<span class="ta-wait-pill">Host startet</span>`
                }
              </div>
            </div>
          </div>
        </div>
      `;
    }

    return `
      <div class="ta-vr-modal-backdrop">
        <div class="ta-vr-modal-card">
          <div class="ta-vr-modal-head">
            <h3>💰 Loot-Truhe & Klassenwechsel</h3>
            <button class="ta-btn ta-btn-ghost" data-vr-close-modal>Schließen [ESC]</button>
          </div>
          <p class="ta-vr-mat-line">Helden-Level: <strong>Lv. ${prog.level}</strong> (${prog.xp} / ${prog.xpToNext} XP)</p>
          <div class="ta-vr-class-switch-row">
            ${(['vanguard', 'arcanist', 'medic'] as HeroClass[])
              .map(
                (cid) => `
              <button class="ta-btn ta-btn-primary" data-vr-switch-class="${cid}" style="border-color:${CLASS_META[cid].color}">
                Wechseln zu ${CLASS_META[cid].name}
              </button>
            `
              )
              .join('')}
          </div>
        </div>
      </div>
    `;
  }

  private bindModalEvents(): void {
    this.ctx.uiContainer.querySelector('[data-vr-close-modal]')?.addEventListener('click', () => {
      this.openBaseModal = null;
      this.renderHud();
    });

    this.ctx.uiContainer.querySelectorAll<HTMLButtonElement>('[data-vr-diff]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const d = btn.dataset.vrDiff as DifficultyId;
        if (d && DIFFICULTIES[d]) {
          this.selectedDifficulty = d;
          this.ctx.sound.playUiClick();
          this.renderHud();
        }
      });
    });

    this.ctx.uiContainer.querySelectorAll<HTMLButtonElement>('[data-vr-upgrade]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const slot = btn.dataset.vrUpgrade as keyof VaultRpgEquipment;
        if (slot && this.rpgStore.upgradeEquipment(slot)) {
          this.ctx.sound.playForgeUpgrade();
          this.ctx.addCameraShake(0.3, 0.2);
          const localId = this.ctx.bridge.getLocalPlayer().id;
          const h = this.heroMap.get(localId);
          const prog = this.rpgStore.getProgress();
          if (h) {
            h.equipment = prog.equipment;
            h.level = prog.level;
            this.refreshHeroGearMesh(h);
            this.ctx.spawnParticleBurst(new THREE.Vector3(h.x, 1.4, h.z), '#ffd700', 22, 6);
            this.ctx.bridge.sendPacket(PKT_VR_GEAR_SYNC, {
              heroClass: h.heroClass,
              level: h.level,
              equipment: h.equipment,
            });
          }
          this.renderHud();
        }
      });
    });

    this.ctx.uiContainer.querySelectorAll<HTMLButtonElement>('[data-vr-launch]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mId = btn.dataset.vrLaunch;
        if (mId && this.ctx.bridge.isHost()) {
          this.startMission(mId);
        }
      });
    });

    this.ctx.uiContainer.querySelectorAll<HTMLButtonElement>('[data-vr-switch-class]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cid = btn.dataset.vrSwitchClass as HeroClass;
        if (cid) {
          this.selectLocalClass(cid);
          this.openBaseModal = null;
          this.renderHud();
        }
      });
    });

    this.ctx.uiContainer.querySelector('[data-vr-return-base]')?.addEventListener('click', () => {
      if (this.ctx.bridge.isHost()) {
        this.enterHubBase();
        this.ctx.bridge.sendPacket(PKT_VR_RETURN_BASE, {});
      }
    });
  }

  public destroy(): void {
    const dom = this.ctx.renderer.domElement;
    dom.removeEventListener('pointermove', this.boundPointerMove);
    dom.removeEventListener('pointerdown', this.boundPointerDown);
    window.removeEventListener('pointerup', this.boundPointerUp);
    dom.removeEventListener('contextmenu', this.boundContextMenu);
    window.removeEventListener('keydown', this.boundKeyDown);
    this.unsubPacket?.();
    this.unsubSession?.();

    this.clearEnvironment();
    for (const h of this.heroes) {
      h.hpBar.dispose();
      h.healBeamGeo.dispose();
      h.healBeamMat.dispose();
    }
    for (const g of this.flyingGrenades) {
      this.ctx.scene.remove(g.mesh);
      disposeObject3D(g.mesh);
    }
    this.flyingGrenades = [];
    for (const hp of this.healPlusParticles) {
      this.ctx.scene.remove(hp.sprite);
      (hp.sprite.material as THREE.SpriteMaterial).dispose();
    }
    this.healPlusParticles = [];
    this.floatingNums.forEach((f) => f.el.remove());
    this.floatingNums = [];
    this.projGeo.dispose();
    this.healPlusTex.dispose();
    this.textures.floorMap.dispose();
    this.textures.floorBump.dispose();
    this.textures.wallMap.dispose();
    this.textures.wallBump.dispose();
    this.textures.metalMap.dispose();
  }
}

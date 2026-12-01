import * as THREE from 'three';
import type { IMinigame, MinigameContext } from '../../core/GameManager';
import { smoothNetLerp, type NetworkPacket, type PlayerProfile } from '../../core/HostBridge';
import { animateAvatarRig, buildAvatarRig, type AvatarRig } from '../../core/AvatarBuilder';
import {
  createNameplateSprite,
  createStarfield,
  disposeObject3D,
} from '../../core/ProceduralUtils';
import { SoulsHealthBar } from '../vault-raiders/VaultVisuals';

type EnemyKind = 'swarmer' | 'bruiser' | 'kamikaze' | 'miniboss';

interface UpgradeOption {
  id: string;
  title: string;
  desc: string;
  color: string;
  icon: string;
}

const UPGRADE_POOL: readonly UpgradeOption[] = [
  { id: 'range', title: 'Reichweite +25%', desc: 'Deine Waffen erfassen Gegner aus größerer Distanz.', color: '#00f0ff', icon: '🎯' },
  { id: 'projspeed', title: 'Projektil-Tempo +35%', desc: 'Deine Schüsse fliegen deutlich schneller ins Ziel.', color: '#4da6ff', icon: '💨' },
  { id: 'pierce', title: 'Durchschlag +1', desc: 'Projektile durchschlagen 1 zusätzlichen Gegner (Pierce).', color: '#ff5e3a', icon: '🗡' },
  { id: 'firerate', title: 'Feuerrate +35%', desc: 'Alle Auto-Waffen feuern spürbar schneller.', color: '#ffb800', icon: '🔥' },
  { id: 'movespeed', title: 'Bewegungstempo +20%', desc: 'Schnelleres Kiten & Ausweichen durch die Arena.', color: '#00ff9d', icon: '👟' },
  { id: 'magnet', title: 'Magnet-Radius +50%', desc: 'Saugt XP-Kristalle aus viel größerer Entfernung ein.', color: '#66d9ff', icon: '🧲' },
  { id: 'proj', title: '+2 Projektile', desc: 'Plasma-Blaster feuert 2 zusätzliche Geschosse pro Salve.', color: '#00f0ff', icon: '⚡' },
  { id: 'blades', title: 'Orbit-Säge +1', desc: 'Fügt eine rotierende Energie-Klinge um deinen Avatar hinzu.', color: '#ff2e93', icon: '🌀' },
  { id: 'lightning', title: 'Kettenblitz', desc: 'Periodische Blitze springen zwischen nahen Gegnern über.', color: '#9d5cff', icon: '🌩' },
  { id: 'drone', title: 'Orbit-Drohne', desc: 'Spawnt eine schwebende Kampf-Drohne mit Schnellfeuer.', color: '#00ff9d', icon: '🤖' },
  { id: 'damage', title: 'Waffen-Schaden +40%', desc: 'Erhöht den Schaden aller Waffen & Blitze.', color: '#ff2e55', icon: '💥' },
  { id: 'maxhp', title: 'Max HP +30%', desc: 'Erhöht maximale Lebenspunkte um 30% und heilt dich sofort.', color: '#00ff9d', icon: '❤' },
  { id: 'regen', title: 'HP-Regeneration', desc: 'Regeneriert kontinuierlich +2 HP pro Sekunde.', color: '#39ff14', icon: '💚' },
  { id: 'armor', title: 'Rüstung -15% Dmg', desc: 'Reduziert allen erlittenen Gegner-Schaden um 15%.', color: '#4da6ff', icon: '🛡' },
  { id: 'lifesteal', title: 'Lebensraub', desc: 'Heilt dich bei jedem besiegten Gegner um +3 HP.', color: '#ff2e93', icon: '🩸' },
];

interface MapObstacle {
  x: number;
  z: number;
  halfW: number;
  halfD: number;
}

interface SpeedPad {
  x: number;
  z: number;
  radius: number;
}

interface ExplosiveBarrel {
  id: number;
  x: number;
  z: number;
  active: boolean;
  respawnTimer: number;
  mesh: THREE.Mesh;
}

interface PersistentVoxel {
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  vx: number;
  vy: number;
  vz: number;
  rotVx: number;
  rotVz: number;
  age: number;
  maxAge: number;
}

interface EnergySplatter {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  maxAge: number;
}

interface ShockwaveRing {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  maxAge: number;
  maxScale: number;
}

interface SwarmPlayer {
  id: string;
  name: string;
  color: string;
  x: number;
  z: number;
  prevX: number;
  prevZ: number;
  targetX: number;
  targetZ: number;
  rotY: number;
  targetRotY: number;
  hp: number;
  maxHp: number;
  prevHp: number;
  hpRegen: number;
  armorReduction: number;
  lifestealOnKill: number;
  hurtFlash: number;
  moveSpeed: number;
  speedPadBuff: number;
  dashCooldown: number;
  dashTimer: number;
  dashDirX: number;
  dashDirZ: number;
  lastDashSeq: number;
  // Weapon stats (balanced short-to-mid starting range!)
  weaponRange: number;
  projSpeed: number;
  pierce: number;
  projCount: number;
  fireInterval: number;
  fireTimer: number;
  damageMult: number;
  bladeCount: number;
  bladeAngle: number;
  lightningLevel: number;
  lightningTimer: number;
  droneLevel: number;
  droneTimer: number;
  magnetRadius: number;
  // Visuals
  rig: AvatarRig;
  hpBar: SoulsHealthBar;
  blasterMesh: THREE.Group;
  blasterRecoil: number;
  bladeMeshes: THREE.Object3D[];
  droneMesh: THREE.Object3D | null;
}

interface SwarmEnemy {
  id: number;
  kind: EnemyKind;
  x: number;
  z: number;
  targetX: number;
  targetZ: number;
  hp: number;
  maxHp: number;
  speed: number;
  radius: number;
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  hitFlash: number;
  lastAttackerId: string | null;
  aggroTimer: number;
}

interface Projectile {
  id: number;
  ownerId: string;
  x: number;
  z: number;
  vx: number;
  vz: number;
  dmg: number;
  pierceLeft: number;
  hitEnemyIds: Set<number>;
  life: number;
  mesh: THREE.Mesh;
}

interface XpGem {
  id: number;
  x: number;
  y: number;
  z: number;
  value: number;
  phase: number;
  sucking: boolean;
  suckTargetId: string | null;
  suckProgress: number;
  suckStartX: number;
  suckStartZ: number;
  suckArcSign: number;
  mesh: THREE.Group;
  auraMesh: THREE.Mesh;
  trailLine: THREE.Line;
  trailGeo: THREE.BufferGeometry;
  trailMat: THREE.LineBasicMaterial;
  trailPts: Array<[number, number, number]>;
}

interface LightningArc {
  line: THREE.Line;
  geo: THREE.BufferGeometry;
  mat: THREE.LineBasicMaterial;
  age: number;
}

interface FloatingDmg {
  el: HTMLDivElement;
  worldPos: THREE.Vector3;
  age: number;
}

interface NsInputPacket {
  moveX: number;
  moveZ: number;
  dashSeq: number;
}

interface NsUpgradePickPacket {
  upgradeId: string;
}

interface SwarmLevelUpPacket {
  teamLevel: number;
}

interface SwarmResumePacket {
  teamLevel: number;
  appliedUpgrades: Record<string, string>;
}

interface SwarmDamagePopupEvent {
  x: number;
  z: number;
  amount: number;
  isCrit: boolean;
  burstColor?: string;
}

interface SwarmDamagePopupBatchPacket {
  events: SwarmDamagePopupEvent[];
}

interface NsStatePacket {
  players: Array<{
    id: string;
    x: number;
    z: number;
    rotY: number;
    hp: number;
    maxHp: number;
    bladeCount: number;
    droneLevel: number;
  }>;
  enemies: Array<{ id: number; kind: EnemyKind; x: number; z: number; hp: number; maxHp: number }>;
  projectiles: Array<{ id: number; x: number; z: number }>;
  gems: Array<{ id: number; x: number; z: number }>;
  barrelsActive: boolean[];
  teamLevel: number;
  teamXp: number;
  xpToNext: number;
  kills: number;
  combo: number;
  timeLeft: number;
  pausedForLevelUp: boolean;
  levelUpCountdown: number;
  status: 'playing' | 'won' | 'failed';
  score: number;
  banner: string;
}

const PKT_NS_INPUT = 'NS_INPUT';
const PKT_NS_STATE = 'NS_STATE';
const PKT_NS_UPGRADE_PICK = 'NS_UPGRADE_PICK';
const PKT_SWARM_LEVELUP = 'SWARM_LEVELUP';
const PKT_SWARM_RESUME = 'SWARM_RESUME';
const PKT_SWARM_DAMAGE_POPUP = 'SWARM_DAMAGE_POPUP';
const PKT_NS_RESTART = 'NS_RESTART';

const ARENA_HALF = 32;
const MATCH_SECONDS = 120;
const LEVELUP_TIMEOUT_SEC = 15;
const NET_SYNC_INTERVAL = 1 / 22; // 22 Hz fixed tickrate to prevent WebRTC buffer buildup
const MAX_DEBRIS_VOXELS = 180;
const MAX_SPLATTERS = 70;

const MAP_OBSTACLES: MapObstacle[] = [
  // 4 inner glowing energy pillars (create natural kiting loops around center)
  { x: -10, z: -10, halfW: 1.5, halfD: 1.5 },
  { x: 10, z: -10, halfW: 1.5, halfD: 1.5 },
  { x: -10, z: 10, halfW: 1.5, halfD: 1.5 },
  { x: 10, z: 10, halfW: 1.5, halfD: 1.5 },
  // 4 outer tactical barricades (choke points & cover)
  { x: 0, z: -19, halfW: 4.2, halfD: 1.0 },
  { x: 0, z: 19, halfW: 4.2, halfD: 1.0 },
  { x: -19, z: 0, halfW: 1.0, halfD: 4.2 },
  { x: 19, z: 0, halfW: 1.0, halfD: 4.2 },
];

const SPEED_PADS: SpeedPad[] = [
  { x: 0, z: -11.5, radius: 2.1 },
  { x: 0, z: 11.5, radius: 2.1 },
  { x: -11.5, z: 0, radius: 2.1 },
  { x: 11.5, z: 0, radius: 2.1 },
];

const BARREL_SPOTS: Array<[number, number]> = [
  [-6.5, -6.5],
  [6.5, -6.5],
  [-6.5, 6.5],
  [6.5, 6.5],
  [-15, -14],
  [15, -14],
  [-15, 14],
  [15, 14],
];

export class NeonSwarmGame implements IMinigame {
  public readonly id = 'neon-swarm';
  public readonly title = 'Neon Swarm';

  private ctx!: MinigameContext;
  private players: SwarmPlayer[] = [];
  private playerMap = new Map<string, SwarmPlayer>();
  private remoteInputs = new Map<string, NsInputPacket>();

  private enemies = new Map<number, SwarmEnemy>();
  private projectiles = new Map<number, Projectile>();
  private gems = new Map<number, XpGem>();
  private barrels: ExplosiveBarrel[] = [];
  private arcs: LightningArc[] = [];
  private debrisVoxels: PersistentVoxel[] = [];
  private splatters: EnergySplatter[] = [];
  private shockwaves: ShockwaveRing[] = [];
  private floatingDmgs: FloatingDmg[] = [];
  private pendingDamagePopups: SwarmDamagePopupEvent[] = [];

  private nextEnemyId = 1;
  private nextProjId = 1;
  private nextGemId = 1;

  private teamLevel = 1;
  private teamXp = 0;
  private xpToNext = 10;
  private kills = 0;
  private combo = 0;
  private comboTimer = 0;
  private xpStreak = 0;
  private xpStreakTimer = 0;
  private timeLeft = MATCH_SECONDS;
  private nextBossMark = 88; // Mini-Bosses spawn at 1:28, 0:52, 0:18!
  private status: 'playing' | 'won' | 'failed' = 'playing';
  private finalScore = 0;
  private banner = '';
  private bannerTimer = 0;

  // Hit-stop & Level-Up synchronization
  private hitStopTimer = 0;
  private pausedForLevelUp = false;
  private levelUpCountdown = LEVELUP_TIMEOUT_SEC;
  private upgradeChoices: UpgradeOption[] = [];
  private pickedUpgrades = new Map<string, string>();
  private localHasPicked = false;

  private spawnTimer = 0.6;
  private elapsed = 0;
  private netTimer = 0;
  private hudTimer = 0;
  private hitSfxCooldown = 0;
  private prevSpaceDown = false;
  private localDashSeq = 0;
  private prevSentDashSeq = 0;

  // Shared geometries
  private swarmerGeo = new THREE.TetrahedronGeometry(0.58, 0);
  private bruiserGeo = new THREE.BoxGeometry(1.45, 1.45, 1.45);
  private kamikazeGeo = new THREE.OctahedronGeometry(0.65, 0);
  private bossGeo = new THREE.DodecahedronGeometry(2.15, 1);
  private projGeo = new THREE.SphereGeometry(0.24, 6, 6);
  private projMat = new THREE.MeshBasicMaterial({ color: '#00f0ff' });
  private gemGeo = new THREE.OctahedronGeometry(0.28, 0);
  private gemMat = new THREE.MeshStandardMaterial({
    color: '#5dff52',
    emissive: '#00ff66',
    emissiveIntensity: 1.8,
    roughness: 0.15,
    metalness: 0.2,
  });
  private gemAuraGeo = new THREE.SphereGeometry(0.46, 10, 10);
  private gemAuraMat = new THREE.MeshBasicMaterial({
    color: '#39ff14',
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
  });
  private bladeGeo = new THREE.BoxGeometry(0.85, 0.12, 0.28);
  private voxelGeo = new THREE.BoxGeometry(0.28, 0.28, 0.28);
  private splatterGeo = new THREE.CircleGeometry(0.85, 12);

  private dmgLayer!: HTMLDivElement;
  private vignetteEl: HTMLDivElement | null = null;
  private hurtVignetteTimer = 0;
  private unsubPacket: (() => void) | null = null;
  private unsubSession: (() => void) | null = null;

  public init(context: MinigameContext): void {
    this.ctx = context;
    for (const p of this.players) {
      this.ctx.scene.remove(p.hpBar.sprite);
      p.hpBar.dispose();
    }
    this.players = [];
    this.playerMap.clear();
    this.remoteInputs.clear();
    this.enemies.clear();
    this.projectiles.clear();
    this.gems.clear();
    this.barrels = [];
    this.arcs = [];
    this.debrisVoxels = [];
    this.splatters = [];
    this.shockwaves = [];
    this.floatingDmgs = [];
    this.nextEnemyId = 1;
    this.nextProjId = 1;
    this.nextGemId = 1;

    this.teamLevel = 1;
    this.teamXp = 0;
    this.xpToNext = 10;
    this.kills = 0;
    this.combo = 0;
    this.comboTimer = 0;
    this.xpStreak = 0;
    this.xpStreakTimer = 0;
    this.timeLeft = MATCH_SECONDS;
    this.nextBossMark = 88;
    this.status = 'playing';
    this.finalScore = 0;
    this.banner = 'Bleib in Bewegung! Nutze Säulen, Speed-Pads & explosive Fässer!';
    this.bannerTimer = 3.2;

    this.hitStopTimer = 0;
    this.pausedForLevelUp = false;
    this.levelUpCountdown = LEVELUP_TIMEOUT_SEC;
    this.pickedUpgrades.clear();
    this.localHasPicked = false;
    this.spawnTimer = 0.5;
    this.elapsed = 0;
    this.netTimer = 0;
    this.hudTimer = 0;
    this.hitSfxCooldown = 0;
    this.prevSpaceDown = false;
    this.localDashSeq = 0;
    this.prevSentDashSeq = 0;

    this.buildArenaAndMap();
    this.spawnPlayers();
    this.renderHud();

    this.unsubPacket = this.ctx.bridge.onPacket((p) => this.handlePacket(p));
    this.unsubSession = this.ctx.bridge.onSessionChange(() => {
      this.rebuildPlayers();
      this.checkAllUpgradesPicked();
    });
  }

  private buildArenaAndMap(): void {
    const { scene, camera } = this.ctx;
    scene.background = new THREE.Color('#060916');
    scene.fog = new THREE.FogExp2('#060916', 0.008);

    camera.position.set(0, 22, 18);
    camera.lookAt(0, 0, 0);

    scene.add(new THREE.HemisphereLight('#a8e8ff', '#251042', 1.2));
    const sun = new THREE.DirectionalLight('#ffffff', 1.35);
    sun.position.set(16, 30, 14);
    scene.add(sun);
    scene.add(createStarfield(900, 170));

    // Arena floor
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(ARENA_HALF * 2, ARENA_HALF * 2),
      new THREE.MeshStandardMaterial({ color: '#0d172e', roughness: 0.52, metalness: 0.35 })
    );
    floor.rotation.x = -Math.PI / 2;
    scene.add(floor);

    const grid = new THREE.GridHelper(ARENA_HALF * 2, 32, '#ff2e93', '#1d2d57');
    grid.position.y = 0.02;
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.35;
    scene.add(grid);

    const border = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(ARENA_HALF * 2, 0.5, ARENA_HALF * 2)),
      new THREE.LineBasicMaterial({ color: '#ff2e93' })
    );
    border.position.y = 0.25;
    scene.add(border);

    // Structured Map Obstacles (Glowing Energy Pillars & Tactical Barricades)
    for (const obs of MAP_OBSTACLES) {
      const isPillar = obs.halfW === obs.halfD;
      const h = isPillar ? 4.8 : 2.1;
      const geo = new THREE.BoxGeometry(obs.halfW * 2, h, obs.halfD * 2);
      const mat = new THREE.MeshStandardMaterial({
        color: '#172347',
        emissive: isPillar ? '#00f0ff' : '#9d5cff',
        emissiveIntensity: 0.25,
        roughness: 0.4,
        metalness: 0.6,
        flatShading: true,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(obs.x, h / 2, obs.z);
      scene.add(mesh);

      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(geo),
        new THREE.LineBasicMaterial({ color: isPillar ? '#00f0ff' : '#9d5cff' })
      );
      edges.position.copy(mesh.position);
      edges.scale.set(1.005, 1.005, 1.005);
      scene.add(edges);
    }

    // Glowing Speed Pads
    for (const sp of SPEED_PADS) {
      const pad = new THREE.Mesh(
        new THREE.RingGeometry(sp.radius * 0.55, sp.radius, 24),
        new THREE.MeshBasicMaterial({ color: '#00ff9d', side: THREE.DoubleSide, transparent: true, opacity: 0.72 })
      );
      pad.rotation.x = -Math.PI / 2;
      pad.position.set(sp.x, 0.04, sp.z);
      scene.add(pad);
    }

    // Explosive Energy Barrels (chain-reaction capable!)
    const barrelGeo = new THREE.CylinderGeometry(0.62, 0.62, 1.45, 10);
    BARREL_SPOTS.forEach(([bx, bz], idx) => {
      const mat = new THREE.MeshStandardMaterial({
        color: '#ff3b1f',
        emissive: '#ff5500',
        emissiveIntensity: 0.95,
        roughness: 0.35,
        flatShading: true,
      });
      const mesh = new THREE.Mesh(barrelGeo, mat);
      mesh.position.set(bx, 0.725, bz);
      scene.add(mesh);
      this.barrels.push({ id: idx, x: bx, z: bz, active: true, respawnTimer: 0, mesh });
    });
  }

  private resolveObstacleCollision(x: number, z: number, radius: number): { x: number; z: number } {
    let rx = THREE.MathUtils.clamp(x, -ARENA_HALF + radius, ARENA_HALF - radius);
    let rz = THREE.MathUtils.clamp(z, -ARENA_HALF + radius, ARENA_HALF - radius);

    for (const obs of MAP_OBSTACLES) {
      const closestX = THREE.MathUtils.clamp(rx, obs.x - obs.halfW, obs.x + obs.halfW);
      const closestZ = THREE.MathUtils.clamp(rz, obs.z - obs.halfD, obs.z + obs.halfD);
      const dx = rx - closestX;
      const dz = rz - closestZ;
      const distSq = dx * dx + dz * dz;
      if (distSq < radius * radius) {
        const dist = Math.sqrt(distSq);
        if (dist > 0.0001) {
          const push = radius - dist;
          rx += (dx / dist) * push;
          rz += (dz / dist) * push;
        } else {
          // Inside box center fallback: push out along nearest edge
          const penX = obs.halfW + radius - Math.abs(rx - obs.x);
          const penZ = obs.halfD + radius - Math.abs(rz - obs.z);
          if (penX < penZ) rx += rx >= obs.x ? penX : -penX;
          else rz += rz >= obs.z ? penZ : -penZ;
        }
      }
    }
    return { x: rx, z: rz };
  }

  private spawnPlayers(): void {
    const roster = this.ctx.bridge.getPlayers();
    roster.forEach((profile: PlayerProfile, idx: number) => {
      const angle = (idx / Math.max(roster.length, 1)) * Math.PI * 2;
      const sx = Math.cos(angle) * 2.8;
      const sz = Math.sin(angle) * 2.8;

      const rig = buildAvatarRig(profile.appearance, profile.cosmetics, true);
      rig.root.position.set(sx, 0, sz);

      const tag = createNameplateSprite(
        profile.name,
        profile.appearance.accentColor,
        Boolean(profile.isHost),
        profile.avatarUrl
      );
      tag.position.set(0, 2.7, 0);
      rig.root.add(tag);
      this.ctx.scene.add(rig.root);

      const blasterMesh = this.createBlasterMesh(profile.appearance.accentColor);
      blasterMesh.position.set(0.54, 0.96, 0.34);
      rig.root.add(blasterMesh);

      const hpBar = new SoulsHealthBar(profile.name, true, false);
      hpBar.sprite.position.set(sx, 3.35, sz);
      this.ctx.scene.add(hpBar.sprite);

      const sp: SwarmPlayer = {
        id: profile.id,
        name: profile.name,
        color: profile.appearance.accentColor,
        x: sx,
        z: sz,
        prevX: sx,
        prevZ: sz,
        targetX: sx,
        targetZ: sz,
        rotY: 0,
        targetRotY: 0,
        hp: 100,
        maxHp: 100,
        prevHp: 100,
        hpRegen: 0,
        armorReduction: 0,
        lifestealOnKill: 0,
        hurtFlash: 0,
        moveSpeed: 8.4,
        speedPadBuff: 0,
        dashCooldown: 0,
        dashTimer: 0,
        dashDirX: 0,
        dashDirZ: -1,
        lastDashSeq: 0,
        // Balanced starting weapon: short-to-mid range & deliberate fire rate -> requires active kiting!
        weaponRange: 9.5,
        projSpeed: 19.5,
        pierce: 0,
        projCount: 1,
        fireInterval: 0.72,
        fireTimer: 0.25,
        damageMult: 1.0,
        bladeCount: 0,
        bladeAngle: 0,
        lightningLevel: 0,
        lightningTimer: 1.5,
        droneLevel: 0,
        droneTimer: 0.5,
        magnetRadius: 3.8,
        rig,
        hpBar,
        blasterMesh,
        blasterRecoil: 0,
        bladeMeshes: [],
        droneMesh: null,
      };
      this.syncPlayerWeaponVisuals(sp);
      this.players.push(sp);
      this.playerMap.set(sp.id, sp);
    });
  }

  private createBlasterMesh(accentColor: string): THREE.Group {
    const g = new THREE.Group();
    const darkMat = new THREE.MeshStandardMaterial({ color: '#1b2744', metalness: 0.75, roughness: 0.25 });
    const glowMat = new THREE.MeshStandardMaterial({
      color: accentColor,
      emissive: accentColor,
      emissiveIntensity: 1.4,
      roughness: 0.2,
    });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.22, 0.62), darkMat);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.52, 8), darkMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.03, 0.42);
    const energyCoil = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.09, 0.36), glowMat);
    energyCoil.position.set(0, 0.06, 0.22);
    const muzzle = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.022, 6, 12), glowMat);
    muzzle.position.set(0, 0.03, 0.69);
    g.add(body, barrel, energyCoil, muzzle);
    return g;
  }

  private createEnergyBladeMesh(): THREE.Group {
    const g = new THREE.Group();
    const hub = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.16, 0.12, 8),
      new THREE.MeshStandardMaterial({ color: '#1f2847', metalness: 0.8, roughness: 0.2 })
    );
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.42, 0.055, 6, 18),
      new THREE.MeshBasicMaterial({ color: '#ff2e93' })
    );
    ring.rotation.x = Math.PI / 2;
    const finMat = new THREE.MeshStandardMaterial({
      color: '#ff66b5',
      emissive: '#ff2e93',
      emissiveIntensity: 1.6,
      roughness: 0.15,
    });
    const fin1 = new THREE.Mesh(this.bladeGeo, finMat);
    const fin2 = new THREE.Mesh(this.bladeGeo, finMat);
    fin2.rotation.y = Math.PI / 2;
    g.add(hub, ring, fin1, fin2);
    return g;
  }

  private createDroneMesh(): THREE.Group {
    const g = new THREE.Group();
    const hullMat = new THREE.MeshStandardMaterial({ color: '#162838', metalness: 0.7, roughness: 0.25 });
    const glowMat = new THREE.MeshStandardMaterial({
      color: '#00ff9d',
      emissive: '#00ff9d',
      emissiveIntensity: 1.8,
    });
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.34, 0), hullMat);
    const halo = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.04, 6, 16), glowMat);
    halo.rotation.x = Math.PI / 2;
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), glowMat);
    eye.position.set(0, 0, 0.3);
    const gunL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.35), hullMat);
    gunL.position.set(-0.32, -0.08, 0.18);
    const gunR = gunL.clone();
    gunR.position.x = 0.32;
    g.add(core, halo, eye, gunL, gunR);
    return g;
  }

  private createXpGem(id: number, x: number, z: number, value: number): XpGem {
    const group = new THREE.Group();
    const crystal = new THREE.Mesh(this.gemGeo, this.gemMat);
    crystal.scale.set(0.75, 1.45, 0.75);
    const auraMesh = new THREE.Mesh(this.gemAuraGeo, this.gemAuraMat);
    group.add(crystal, auraMesh);
    group.position.set(x, 0.65, z);
    this.ctx.scene.add(group);

    // Glowing suction trail (6 points)
    const trailPts: Array<[number, number, number]> = [];
    for (let i = 0; i < 6; i++) trailPts.push([x, 0.65, z]);
    const positions = new Float32Array(6 * 3);
    for (let i = 0; i < 6; i++) {
      positions[i * 3] = x;
      positions[i * 3 + 1] = 0.65;
      positions[i * 3 + 2] = z;
    }
    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const trailMat = new THREE.LineBasicMaterial({
      color: '#39ff14',
      transparent: true,
      opacity: 0.0,
    });
    const trailLine = new THREE.Line(trailGeo, trailMat);
    this.ctx.scene.add(trailLine);

    const gem: XpGem = {
      id,
      x,
      y: 0.65,
      z,
      value,
      phase: Math.random() * Math.PI * 2,
      sucking: false,
      suckTargetId: null,
      suckProgress: 0,
      suckStartX: x,
      suckStartZ: z,
      suckArcSign: Math.random() < 0.5 ? 1 : -1,
      mesh: group,
      auraMesh,
      trailLine,
      trailGeo,
      trailMat,
      trailPts,
    };
    this.gems.set(id, gem);
    return gem;
  }

  private removeXpGem(id: number): void {
    const g = this.gems.get(id);
    if (!g) return;
    this.ctx.scene.remove(g.mesh);
    this.ctx.scene.remove(g.trailLine);
    g.trailGeo.dispose();
    g.trailMat.dispose();
    this.gems.delete(id);
  }

  private updateGemTrail(gem: XpGem): void {
    gem.trailPts.pop();
    gem.trailPts.unshift([gem.x, gem.y, gem.z]);
    const attr = gem.trailGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < gem.trailPts.length; i++) {
      attr.setXYZ(i, gem.trailPts[i][0], gem.trailPts[i][1], gem.trailPts[i][2]);
    }
    attr.needsUpdate = true;
  }

  private rebuildPlayers(): void {
    for (const p of this.players) {
      this.ctx.scene.remove(p.rig.root);
      disposeObject3D(p.rig.root);
      this.ctx.scene.remove(p.hpBar.sprite);
      p.hpBar.dispose();
      for (const b of p.bladeMeshes) {
        this.ctx.scene.remove(b);
        disposeObject3D(b);
      }
      if (p.droneMesh) {
        this.ctx.scene.remove(p.droneMesh);
        disposeObject3D(p.droneMesh);
      }
    }
    for (const p of this.players) {
      this.ctx.scene.remove(p.hpBar.sprite);
      p.hpBar.dispose();
    }
    this.players = [];
    this.playerMap.clear();
    this.spawnPlayers();
    this.renderHud();
  }

  private syncPlayerWeaponVisuals(p: SwarmPlayer): void {
    while (p.bladeMeshes.length < p.bladeCount) {
      const m = this.createEnergyBladeMesh();
      this.ctx.scene.add(m);
      p.bladeMeshes.push(m);
    }
    if (p.droneLevel > 0 && !p.droneMesh) {
      p.droneMesh = this.createDroneMesh();
      this.ctx.scene.add(p.droneMesh);
    }
  }

  private spawnShockwave(x: number, z: number, color: string, maxScale: number): void {
    const mat = new THREE.MeshBasicMaterial({
      color,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
    });
    const mesh = new THREE.Mesh(new THREE.RingGeometry(0.75, 1.0, 28), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, 0.14, z);
    this.ctx.scene.add(mesh);
    this.shockwaves.push({ mesh, mat, age: 0, maxAge: 0.36, maxScale });
  }

  /**
   * Spawns bouncing 3D voxel debris chunks + a glowing energy splatter puddle
   * that persist on the battlefield floor for 5–8 seconds before sinking away!
   */
  private spawnPersistentDebris(x: number, z: number, color: string, isBig: boolean): void {
    const count = isBig ? 14 : 6;
    for (let i = 0; i < count; i++) {
      if (this.debrisVoxels.length >= MAX_DEBRIS_VOXELS) {
        const oldest = this.debrisVoxels.shift()!;
        this.ctx.scene.remove(oldest.mesh);
        oldest.mat.dispose();
      }
      const mat = new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.75,
        roughness: 0.4,
        transparent: true,
        opacity: 1,
      });
      const mesh = new THREE.Mesh(this.voxelGeo, mat);
      const sc = (isBig ? 1.3 : 0.85) * (0.65 + Math.random() * 0.75);
      mesh.scale.setScalar(sc);
      mesh.position.set(x, 0.65 + Math.random() * 0.5, z);
      this.ctx.scene.add(mesh);

      const ang = Math.random() * Math.PI * 2;
      const spd = (isBig ? 7.5 : 4.8) * (0.4 + Math.random() * 0.8);
      this.debrisVoxels.push({
        mesh,
        mat,
        vx: Math.cos(ang) * spd,
        vy: 3.5 + Math.random() * (isBig ? 5.5 : 3.5),
        vz: Math.sin(ang) * spd,
        rotVx: (Math.random() - 0.5) * 10,
        rotVz: (Math.random() - 0.5) * 10,
        age: 0,
        maxAge: 5.5 + Math.random() * 2.5, // 5.5–8s persistent debris!
      });
    }

    // Glowing floor energy splatter
    if (this.splatters.length >= MAX_SPLATTERS) {
      const oldest = this.splatters.shift()!;
      this.ctx.scene.remove(oldest.mesh);
      oldest.mat.dispose();
    }
    const splatMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
    });
    const splat = new THREE.Mesh(this.splatterGeo, splatMat);
    splat.rotation.x = -Math.PI / 2;
    splat.position.set(x, 0.03 + Math.random() * 0.01, z);
    splat.scale.setScalar(isBig ? 2.4 : 0.9 + Math.random() * 0.5);
    this.ctx.scene.add(splat);
    this.splatters.push({ mesh: splat, mat: splatMat, age: 0, maxAge: 6.0 + Math.random() * 2.0 });
  }

  private detonateBarrel(barrel: ExplosiveBarrel, depth = 0): void {
    if (!barrel.active) return;
    barrel.active = false;
    barrel.respawnTimer = 18.0;
    barrel.mesh.visible = false;

    this.ctx.sound.playMeteorExplosion(true);
    this.ctx.addCameraShake(0.62, 0.35);
    this.spawnShockwave(barrel.x, barrel.z, '#ff6a00', 8.0);
    this.spawnPersistentDebris(barrel.x, barrel.z, '#ff5500', true);

    // Damage all enemies in blast radius
    const blastR = 7.8;
    for (const e of Array.from(this.enemies.values())) {
      if (Math.hypot(e.x - barrel.x, e.z - barrel.z) < blastR + e.radius) {
        this.damageEnemy(e, 130, true);
      }
    }

    // Chain-reaction detonate nearby barrels!
    if (depth < 3) {
      for (const other of this.barrels) {
        if (other.active && Math.hypot(other.x - barrel.x, other.z - barrel.z) < blastR + 1.5) {
          this.detonateBarrel(other, depth + 1);
        }
      }
    }
  }

  private spawnEnemy(kind: EnemyKind, x: number, z: number, explicitId?: number): SwarmEnemy {
    const id = explicitId ?? this.nextEnemyId++;
    const geo =
      kind === 'miniboss'
        ? this.bossGeo
        : kind === 'bruiser'
          ? this.bruiserGeo
          : kind === 'kamikaze'
            ? this.kamikazeGeo
            : this.swarmerGeo;
    const col =
      kind === 'miniboss'
        ? '#ffd700'
        : kind === 'bruiser'
          ? '#9d5cff'
          : kind === 'kamikaze'
            ? '#ff9900'
            : '#ff2e55';
    const mat = new THREE.MeshStandardMaterial({
      color: kind === 'miniboss' ? '#3d1028' : col,
      emissive: col,
      emissiveIntensity: kind === 'miniboss' ? 1.15 : 0.55,
      roughness: 0.35,
      flatShading: true,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, kind === 'miniboss' ? 2.1 : kind === 'bruiser' ? 0.85 : 0.55, z);
    this.ctx.scene.add(mesh);

    const hp = kind === 'miniboss' ? 340 : kind === 'bruiser' ? 95 : kind === 'kamikaze' ? 30 : 28;
    const enemy: SwarmEnemy = {
      id,
      kind,
      x,
      z,
      targetX: x,
      targetZ: z,
      hp,
      maxHp: hp,
      speed: kind === 'miniboss' ? 3.2 : kind === 'bruiser' ? 3.0 : kind === 'kamikaze' ? 5.9 : 4.5,
      radius: kind === 'miniboss' ? 2.1 : kind === 'bruiser' ? 1.05 : 0.65,
      mesh,
      mat,
      hitFlash: 0,
      lastAttackerId: null,
      aggroTimer: 0,
    };
    this.enemies.set(id, enemy);
    return enemy;
  }

  private removeEnemy(id: number, burstColor?: string): void {
    const e = this.enemies.get(id);
    if (!e) return;
    if (burstColor) {
      const isBig = e.kind === 'miniboss' || e.kind === 'bruiser';
      this.spawnPersistentDebris(e.x, e.z, burstColor, isBig);
    }
    this.ctx.scene.remove(e.mesh);
    e.mat.dispose();
    this.enemies.delete(id);
  }

  private spawnFloatingDamage(x: number, z: number, amount: number, isCrit = false): void {
    if (!this.dmgLayer) return;
    const el = document.createElement('div');
    el.className = `ta-dmg-pop ${isCrit ? 'is-crit' : ''}`;
    el.textContent = isCrit ? `${Math.round(amount)}!` : String(Math.round(amount));
    this.dmgLayer.appendChild(el);
    this.floatingDmgs.push({
      el,
      worldPos: new THREE.Vector3(x + (Math.random() - 0.5) * 0.5, 1.6, z),
      age: 0,
    });
  }

  private spawnLightningArc(points: THREE.Vector3[]): void {
    const positions = new Float32Array(points.length * 3);
    points.forEach((pt, idx) => {
      positions[idx * 3] = pt.x;
      positions[idx * 3 + 1] = pt.y;
      positions[idx * 3 + 2] = pt.z;
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.LineBasicMaterial({ color: '#b97aff', transparent: true, opacity: 1 });
    const line = new THREE.Line(geo, mat);
    this.ctx.scene.add(line);
    this.arcs.push({ line, geo, mat, age: 0 });
  }

  private applyUpgrade(player: SwarmPlayer, upgradeId: string): void {
    switch (upgradeId) {
      case 'range':
        player.weaponRange = Math.min(28, player.weaponRange * 1.25);
        break;
      case 'projspeed':
        player.projSpeed = Math.min(44, player.projSpeed * 1.35);
        break;
      case 'pierce':
        player.pierce += 1;
        break;
      case 'movespeed':
        player.moveSpeed = Math.min(16, player.moveSpeed * 1.2);
        break;
      case 'proj':
        player.projCount += 2;
        break;
      case 'firerate':
        player.fireInterval = Math.max(0.14, player.fireInterval * 0.72);
        break;
      case 'blades':
        player.bladeCount = Math.min(6, player.bladeCount + 1);
        this.syncPlayerWeaponVisuals(player);
        break;
      case 'lightning':
        player.lightningLevel += 1;
        break;
      case 'drone':
        player.droneLevel += 1;
        this.syncPlayerWeaponVisuals(player);
        break;
      case 'magnet':
        player.magnetRadius = Math.min(18, player.magnetRadius * 1.5);
        break;
      case 'damage':
        player.damageMult *= 1.4;
        break;
      case 'maxhp': {
        const bonus = Math.round(player.maxHp * 0.3);
        player.maxHp += bonus;
        player.hp = Math.min(player.maxHp, player.hp + bonus);
        break;
      }
      case 'regen':
        player.hpRegen += 2;
        break;
      case 'armor':
        player.armorReduction = Math.min(0.6, player.armorReduction + 0.15);
        break;
      case 'lifesteal':
        player.lifestealOnKill += 3;
        break;
    }
  }

  private openLevelUpCards(level: number): void {
    this.teamLevel = level;
    this.pausedForLevelUp = true;
    this.localHasPicked = false;
    this.levelUpCountdown = LEVELUP_TIMEOUT_SEC;
    const shuffled = [...UPGRADE_POOL].sort(() => Math.random() - 0.5);
    this.upgradeChoices = shuffled.slice(0, 3);
    this.ctx.sound.playStageFanfare();
    this.ctx.addCameraShake(0.32, 0.22);
    this.renderHud();
  }

  private selectLocalUpgrade(upgradeId: string): void {
    if (!this.pausedForLevelUp || this.localHasPicked) return;
    this.localHasPicked = true;
    this.ctx.sound.playPowerUp();

    const localId = this.ctx.bridge.getLocalPlayer().id;
    this.pickedUpgrades.set(localId, upgradeId);
    this.ctx.bridge.sendPacket<NsUpgradePickPacket>(PKT_NS_UPGRADE_PICK, { upgradeId });

    if (this.ctx.bridge.isHost()) {
      this.checkAllUpgradesPicked();
    }
    this.renderHud();
  }

  private checkAllUpgradesPicked(): void {
    if (!this.ctx.bridge.isHost() || !this.pausedForLevelUp) return;
    const allPicked = this.players.every((p) => this.pickedUpgrades.has(p.id));
    if (allPicked) {
      this.resumeFromLevelUpHost();
    }
  }

  /**
   * Host-authoritative Level-Up Resume: auto-picks for any timed-out player,
   * applies all upgrades, and broadcasts explicit SWARM_RESUME to every Client!
   */
  private resumeFromLevelUpHost(): void {
    if (!this.pausedForLevelUp) return;
    const appliedUpgrades: Record<string, string> = {};

    for (const p of this.players) {
      let pick = this.pickedUpgrades.get(p.id);
      if (!pick) {
        pick = UPGRADE_POOL[Math.floor(Math.random() * UPGRADE_POOL.length)].id;
      }
      this.applyUpgrade(p, pick);
      appliedUpgrades[p.id] = pick;
    }

    this.pausedForLevelUp = false;
    this.localHasPicked = false;
    this.pickedUpgrades.clear();

    this.ctx.bridge.sendPacket<SwarmResumePacket>(PKT_SWARM_RESUME, {
      teamLevel: this.teamLevel,
      appliedUpgrades,
    });
    this.renderHud();
  }

  private readLocalInput(): NsInputPacket {
    const axis = this.ctx.input.getMoveAxis();
    const spaceDown = this.ctx.input.isDown('Space');
    if (spaceDown && !this.prevSpaceDown) this.localDashSeq += 1;
    this.prevSpaceDown = spaceDown;
    return {
      moveX: axis.x,
      moveZ: axis.z,
      dashSeq: this.localDashSeq,
    };
  }

  private restartMatch(): void {
    if (!this.ctx.bridge.isHost()) return;
    for (const id of Array.from(this.enemies.keys())) this.removeEnemy(id);
    for (const p of this.projectiles.values()) this.ctx.scene.remove(p.mesh);
    this.projectiles.clear();
    for (const id of Array.from(this.gems.keys())) this.removeXpGem(id);
    for (const b of this.barrels) {
      b.active = true;
      b.respawnTimer = 0;
      b.mesh.visible = true;
    }

    this.teamLevel = 1;
    this.teamXp = 0;
    this.xpToNext = 10;
    this.kills = 0;
    this.combo = 0;
    this.timeLeft = MATCH_SECONDS;
    this.nextBossMark = 88;
    this.status = 'playing';
    this.pausedForLevelUp = false;
    this.localHasPicked = false;
    this.pickedUpgrades.clear();
    this.rebuildPlayers();
    this.ctx.bridge.sendPacket(PKT_NS_RESTART, {});
    this.renderHud();
  }

  private handlePacket(packet: NetworkPacket): void {
    if (packet.type === PKT_NS_INPUT && this.ctx.bridge.isHost()) {
      const p = packet.payload as NsInputPacket | undefined;
      if (!p) return;
      const prev = this.remoteInputs.get(packet.senderId);
      this.remoteInputs.set(packet.senderId, {
        ...p,
        dashSeq: prev ? Math.max(prev.dashSeq, p.dashSeq) : p.dashSeq,
      });
    } else if (packet.type === PKT_NS_UPGRADE_PICK && this.ctx.bridge.isHost()) {
      const p = packet.payload as NsUpgradePickPacket | undefined;
      if (p) {
        this.pickedUpgrades.set(packet.senderId, p.upgradeId);
        this.checkAllUpgradesPicked();
      }
    } else if (packet.type === PKT_SWARM_LEVELUP && !this.ctx.bridge.isHost()) {
      const p = packet.payload as SwarmLevelUpPacket | undefined;
      if (p) {
        this.openLevelUpCards(p.teamLevel);
      }
    } else if (packet.type === PKT_SWARM_RESUME && !this.ctx.bridge.isHost()) {
      const p = packet.payload as SwarmResumePacket | undefined;
      if (p?.appliedUpgrades) {
        for (const [playerId, upgradeId] of Object.entries(p.appliedUpgrades)) {
          const pl = this.playerMap.get(playerId);
          if (pl) this.applyUpgrade(pl, upgradeId);
        }
      }
      this.pausedForLevelUp = false;
      this.localHasPicked = false;
      this.pickedUpgrades.clear();
      this.renderHud();
    } else if (packet.type === PKT_SWARM_DAMAGE_POPUP && !this.ctx.bridge.isHost()) {
      const batch = packet.payload as SwarmDamagePopupBatchPacket | undefined;
      if (batch?.events?.length) {
        let playedHit = false;
        for (const ev of batch.events) {
          this.spawnFloatingDamage(ev.x, ev.z, ev.amount, ev.isCrit);
          if (ev.burstColor) {
            this.ctx.spawnParticleBurst(
              new THREE.Vector3(ev.x, 1.0, ev.z),
              ev.burstColor,
              ev.isCrit ? 8 : 4,
              5.0
            );
          }
          if (!playedHit) {
            playedHit = true;
            this.ctx.sound.playSwarmHit();
          }
        }
      }
    } else if (packet.type === PKT_NS_STATE && !this.ctx.bridge.isHost()) {
      const s = packet.payload as NsStatePacket | undefined;
      if (!s) return;

      for (const ps of s.players) {
        const pl = this.playerMap.get(ps.id);
        if (!pl) continue;
        pl.targetX = ps.x;
        pl.targetZ = ps.z;
        pl.targetRotY = ps.rotY;
        pl.hp = ps.hp;
        pl.maxHp = ps.maxHp;
        if (pl.bladeCount !== ps.bladeCount || pl.droneLevel !== ps.droneLevel) {
          pl.bladeCount = ps.bladeCount;
          pl.droneLevel = ps.droneLevel;
          this.syncPlayerWeaponVisuals(pl);
        }
      }

      const activeE = new Set<number>();
      for (const es of s.enemies) {
        activeE.add(es.id);
        let e = this.enemies.get(es.id);
        if (!e) {
          e = this.spawnEnemy(es.kind, es.x, es.z, es.id);
          if (es.kind === 'miniboss') {
            this.ctx.sound.playBossHorn();
            this.ctx.addCameraShake(0.65, 0.45);
          }
        }
        e.targetX = es.x;
        e.targetZ = es.z;
        e.hp = es.hp;
      }
      for (const id of Array.from(this.enemies.keys())) {
        if (!activeE.has(id)) {
          const dead = this.enemies.get(id);
          const isBoss = dead?.kind === 'miniboss';
          this.removeEnemy(id, isBoss ? '#ffd700' : '#ff2e55');
          if (isBoss) {
            this.ctx.sound.playBossKillBoom();
            this.ctx.addCameraShake(0.85, 0.5);
          }
        }
      }

      const activeP = new Set<number>();
      for (const ps of s.projectiles) {
        activeP.add(ps.id);
        let pr = this.projectiles.get(ps.id);
        if (!pr) {
          const mesh = new THREE.Mesh(this.projGeo, this.projMat);
          mesh.position.set(ps.x, 0.9, ps.z);
          this.ctx.scene.add(mesh);
          pr = { id: ps.id, ownerId: '', x: ps.x, z: ps.z, vx: 0, vz: 0, dmg: 0, pierceLeft: 0, hitEnemyIds: new Set(), life: 1, mesh };
          this.projectiles.set(ps.id, pr);
        }
        pr.x = ps.x;
        pr.z = ps.z;
        pr.mesh.position.set(ps.x, 0.9, ps.z);
      }
      for (const [id, pr] of Array.from(this.projectiles.entries())) {
        if (!activeP.has(id)) {
          this.ctx.scene.remove(pr.mesh);
          this.projectiles.delete(id);
        }
      }

      const activeG = new Set<number>();
      for (const gs of s.gems) {
        activeG.add(gs.id);
        let g = this.gems.get(gs.id);
        if (!g) {
          g = this.createXpGem(gs.id, gs.x, gs.z, 1);
        }
        const dx = gs.x - g.x;
        const dz = gs.z - g.z;
        const moved = Math.hypot(dx, dz);
        g.x = gs.x;
        g.z = gs.z;
        if (moved > 0.08) {
          g.sucking = true;
          g.trailMat.opacity = 0.85;
          this.updateGemTrail(g);
        }
        g.mesh.position.set(g.x, g.y, g.z);
      }
      for (const id of Array.from(this.gems.keys())) {
        if (!activeG.has(id)) {
          this.removeXpGem(id);
        }
      }

      s.barrelsActive.forEach((act, idx) => {
        const b = this.barrels[idx];
        if (!b) return;
        if (b.active && !act) {
          this.spawnShockwave(b.x, b.z, '#ff6a00', 8.0);
          this.spawnPersistentDebris(b.x, b.z, '#ff5500', true);
          this.ctx.sound.playMeteorExplosion(true);
          this.ctx.addCameraShake(0.55, 0.3);
        }
        b.active = act;
        b.mesh.visible = act;
      });

      const wasPaused = this.pausedForLevelUp;
      const prevStatus = this.status;
      const prevBanner = this.banner;
      this.teamLevel = s.teamLevel;
      this.teamXp = s.teamXp;
      this.xpToNext = s.xpToNext;
      this.kills = s.kills;
      this.combo = s.combo;
      this.timeLeft = s.timeLeft;
      this.pausedForLevelUp = s.pausedForLevelUp;
      this.levelUpCountdown = s.levelUpCountdown;
      this.status = s.status;
      this.finalScore = s.score;
      this.banner = s.banner;

      if (this.pausedForLevelUp && !wasPaused) {
        this.openLevelUpCards(s.teamLevel);
      } else if (
        (wasPaused && !this.pausedForLevelUp) ||
        this.status !== prevStatus ||
        this.banner !== prevBanner
      ) {
        this.localHasPicked = false;
        this.renderHud();
      }
    } else if (packet.type === PKT_NS_RESTART && !this.ctx.bridge.isHost()) {
      for (const id of Array.from(this.enemies.keys())) this.removeEnemy(id);
      this.status = 'playing';
      this.pausedForLevelUp = false;
      this.localHasPicked = false;
      this.renderHud();
    }
  }

  private damageEnemy(
    enemy: SwarmEnemy,
    dmg: number,
    isCrit = false,
    attackerId?: string
  ): void {
    enemy.hp -= dmg;
    enemy.hitFlash = 0.14;
    if (attackerId) {
      enemy.lastAttackerId = attackerId;
      enemy.aggroTimer = 3.5;
    }
    this.spawnFloatingDamage(enemy.x, enemy.z, dmg, isCrit);
    const willDie = enemy.hp <= 0;
    const hitCol = willDie
      ? enemy.kind === 'miniboss'
        ? '#ffd700'
        : enemy.kind === 'bruiser'
          ? '#9d5cff'
          : '#ff2e55'
      : isCrit
        ? '#ffd700'
        : undefined;
    this.pendingDamagePopups.push({
      x: enemy.x,
      z: enemy.z,
      amount: Math.round(dmg),
      isCrit,
      burstColor: hitCol,
    });

    if (this.hitSfxCooldown <= 0) {
      this.hitSfxCooldown = 0.055;
      this.ctx.sound.playSwarmHit();
    }

    if (enemy.hp <= 0) {
      if (attackerId) {
        const attacker = this.playerMap.get(attackerId);
        if (attacker && attacker.hp > 0 && attacker.lifestealOnKill > 0) {
          attacker.hp = Math.min(attacker.maxHp, attacker.hp + attacker.lifestealOnKill);
        }
      }
      const isBoss = enemy.kind === 'miniboss';
      const col = isBoss
        ? '#ffd700'
        : enemy.kind === 'bruiser'
          ? '#9d5cff'
          : enemy.kind === 'kamikaze'
            ? '#ff9900'
            : '#ff2e55';
      const ex = enemy.x;
      const ez = enemy.z;
      this.removeEnemy(enemy.id, col);

      // Boss drops a shower of XP crystals!
      const gemCount = isBoss ? 8 : 1;
      const xpVal = enemy.kind === 'bruiser' ? 4 : enemy.kind === 'kamikaze' ? 2 : 1;
      for (let k = 0; k < gemCount; k++) {
        const gId = this.nextGemId++;
        const gx = ex + (gemCount > 1 ? (Math.random() - 0.5) * 3.5 : 0);
        const gz = ez + (gemCount > 1 ? (Math.random() - 0.5) * 3.5 : 0);
        this.createXpGem(gId, gx, gz, xpVal);
      }

      this.kills += 1;
      this.combo += 1;
      this.comboTimer = 4.0;

      if (isBoss) {
        this.hitStopTimer = 0.09; // Juicy hit-stop on Mini-Boss kill!
        this.ctx.sound.playBossKillBoom();
        this.ctx.addCameraShake(0.9, 0.55);
        this.spawnShockwave(ex, ez, '#ffd700', 11.0);
        this.banner = '★ MINI-BOSS ZERSTÖRT! XP-REGEN!';
        this.bannerTimer = 2.6;
        this.renderHud();
      } else if (enemy.kind === 'bruiser' || enemy.kind === 'kamikaze') {
        this.ctx.sound.playSwarmPop(true);
        this.ctx.addCameraShake(0.28, 0.18);
      } else {
        this.ctx.sound.playSwarmPop(false);
      }
    }
  }

  private stepHostSimulation(dt: number): void {
    if (this.hitSfxCooldown > 0) this.hitSfxCooldown -= dt;

    // Level-Up Pause with 15-second auto-resume countdown!
    if (this.pausedForLevelUp && this.status === 'playing') {
      this.levelUpCountdown = Math.max(0, this.levelUpCountdown - dt);
      if (this.levelUpCountdown <= 0) {
        this.resumeFromLevelUpHost();
      }
      if (this.pendingDamagePopups.length > 0) {
      this.ctx.bridge.sendPacket<SwarmDamagePopupBatchPacket>(PKT_SWARM_DAMAGE_POPUP, {
        events: this.pendingDamagePopups,
      });
      this.pendingDamagePopups = [];
    }

    this.broadcastState(dt);
      return;
    }

    if (this.status !== 'playing') {
      if (this.pendingDamagePopups.length > 0) {
      this.ctx.bridge.sendPacket<SwarmDamagePopupBatchPacket>(PKT_SWARM_DAMAGE_POPUP, {
        events: this.pendingDamagePopups,
      });
      this.pendingDamagePopups = [];
    }

    this.broadcastState(dt);
      return;
    }

    // Brief dramatic hit-stop freeze on Boss kills
    if (this.hitStopTimer > 0) {
      this.hitStopTimer -= dt;
      if (this.pendingDamagePopups.length > 0) {
      this.ctx.bridge.sendPacket<SwarmDamagePopupBatchPacket>(PKT_SWARM_DAMAGE_POPUP, {
        events: this.pendingDamagePopups,
      });
      this.pendingDamagePopups = [];
    }

    this.broadcastState(dt);
      return;
    }

    this.timeLeft = Math.max(0, this.timeLeft - dt);
    if (this.timeLeft <= 0) {
      this.finishMatch('won');
      return;
    }

    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) this.combo = 0;
    }
    if (this.xpStreakTimer > 0) {
      this.xpStreakTimer -= dt;
      if (this.xpStreakTimer <= 0) this.xpStreak = 0;
    }

    // Respawn explosive barrels
    for (const b of this.barrels) {
      if (!b.active) {
        b.respawnTimer -= dt;
        if (b.respawnTimer <= 0) {
          b.active = true;
          b.mesh.visible = true;
        }
      }
    }

    // Scheduled Mini-Boss Spawns!
    if (this.timeLeft <= this.nextBossMark && this.nextBossMark > 0) {
      this.nextBossMark -= 35;
      const ang = Math.random() * Math.PI * 2;
      this.spawnEnemy('miniboss', Math.cos(ang) * 26, Math.sin(ang) * 26);
      this.ctx.sound.playBossHorn();
      this.ctx.addCameraShake(0.68, 0.48);
      this.banner = '⚠ ALARM: SWARM-OVERLORD MINI-BOSS ERSCHIENEN!';
      this.bannerTimer = 3.2;
      this.renderHud();
    }

    const localId = this.ctx.bridge.getLocalPlayer().id;
    const localInput = this.readLocalInput();

    // 1. Players Movement, Speed Pads, Obstacle Collision, Dash & Auto-Weapons
    let anyAlive = false;
    for (const p of this.players) {
      if (p.hp <= 0) continue;
      anyAlive = true;

      if (p.dashCooldown > 0) p.dashCooldown = Math.max(0, p.dashCooldown - dt);
      if (p.speedPadBuff > 0) p.speedPadBuff = Math.max(0, p.speedPadBuff - dt);

      const inp: NsInputPacket =
        p.id === localId
          ? localInput
          : this.remoteInputs.get(p.id) ?? { moveX: 0, moveZ: 0, dashSeq: p.lastDashSeq };

      // Dash (Space) with crisp Shockwave!
      if (inp.dashSeq > p.lastDashSeq) {
        p.lastDashSeq = inp.dashSeq;
        if (p.dashCooldown <= 0) {
          p.dashTimer = 0.2;
          p.dashCooldown = 1.3;
          const len = Math.hypot(inp.moveX, inp.moveZ);
          if (len > 0.1) {
            p.dashDirX = inp.moveX / len;
            p.dashDirZ = inp.moveZ / len;
          } else {
            p.dashDirX = Math.sin(p.rotY);
            p.dashDirZ = Math.cos(p.rotY);
          }
          this.ctx.sound.playDashShockwave();
          this.ctx.addCameraShake(0.18, 0.14);
          this.spawnShockwave(p.x, p.z, p.color, 3.8);
          this.ctx.spawnParticleBurst(new THREE.Vector3(p.x, 0.8, p.z), p.color, 14, 6.0);
        }
      }

      // Check Speed Pads
      for (const sp of SPEED_PADS) {
        if (Math.hypot(p.x - sp.x, p.z - sp.z) < sp.radius) {
          if (p.speedPadBuff <= 0.2) this.ctx.sound.playPowerUp();
          p.speedPadBuff = 2.2;
        }
      }

      // HP Regeneration survival upgrade
      if (p.hpRegen > 0 && p.hp < p.maxHp) {
        p.hp = Math.min(p.maxHp, p.hp + p.hpRegen * dt);
      }

      const spdMult = p.speedPadBuff > 0 ? 1.55 : 1.0;
      if (p.dashTimer > 0) {
        p.dashTimer -= dt;
        p.x += p.dashDirX * 26 * dt;
        p.z += p.dashDirZ * 26 * dt;
      } else if (inp.moveX !== 0 || inp.moveZ !== 0) {
        p.x += inp.moveX * p.moveSpeed * spdMult * dt;
        p.z += inp.moveZ * p.moveSpeed * spdMult * dt;
      }

      const resolved = this.resolveObstacleCollision(p.x, p.z, 0.72);
      p.x = resolved.x;
      p.z = resolved.z;

      // Visual Aim Rotation ONLY (WASD movement stays 100% independent!)
      let aimTarget: SwarmEnemy | null = null;
      let aimDist = p.weaponRange;
      for (const e of this.enemies.values()) {
        const d = Math.hypot(e.x - p.x, e.z - p.z);
        if (d < aimDist) {
          aimDist = d;
          aimTarget = e;
        }
      }
      if (aimTarget) {
        p.rotY = Math.atan2(aimTarget.x - p.x, aimTarget.z - p.z);
      } else if (inp.moveX !== 0 || inp.moveZ !== 0) {
        p.rotY = Math.atan2(inp.moveX, inp.moveZ);
      }

      p.rig.root.position.set(p.x, 0, p.z);
      p.rig.root.rotation.y = p.rotY;

      // Auto-Attack 1: Short/Mid-Range Plasma Blaster
      p.fireTimer -= dt;
      if (p.fireTimer <= 0 && aimTarget) {
        p.fireTimer = p.fireInterval;
        p.blasterRecoil = 1;
        this.ctx.sound.playSwarmBlaster();
        const baseAngle = Math.atan2(aimTarget.x - p.x, aimTarget.z - p.z);
          const count = p.projCount;
          const life = (p.weaponRange + 2.5) / p.projSpeed;
          for (let i = 0; i < count; i++) {
            const spread = count === 1 ? 0 : ((i / (count - 1)) - 0.5) * 0.4;
            const ang = baseAngle + spread;
            const pId = this.nextProjId++;
            const mesh = new THREE.Mesh(this.projGeo, this.projMat);
            mesh.position.set(p.x, 0.9, p.z);
            this.ctx.scene.add(mesh);
            this.projectiles.set(pId, {
              id: pId,
              ownerId: p.id,
              x: p.x,
              z: p.z,
              vx: Math.sin(ang) * p.projSpeed,
              vz: Math.cos(ang) * p.projSpeed,
              dmg: 16 * p.damageMult,
              pierceLeft: p.pierce,
              hitEnemyIds: new Set(),
              life,
              mesh,
            });
          }
      }

      // Auto-Attack 2: Orbiting Energy Blades
      p.bladeAngle += dt * 4.4;
      for (let i = 0; i < p.bladeMeshes.length; i++) {
        const a = p.bladeAngle + (i / p.bladeMeshes.length) * Math.PI * 2;
        const bx = p.x + Math.cos(a) * 2.6;
        const bz = p.z + Math.sin(a) * 2.6;
        p.bladeMeshes[i].position.set(bx, 0.95, bz);
        p.bladeMeshes[i].rotation.y = this.elapsed * 12;
        for (const e of Array.from(this.enemies.values())) {
          if (e.hitFlash <= 0 && Math.hypot(e.x - bx, e.z - bz) < e.radius + 0.65) {
            this.ctx.sound.playSwarmBladeSlice();
            this.damageEnemy(e, 22 * p.damageMult, true, p.id);
          }
        }
      }

      // Auto-Attack 3: Chain Lightning
      if (p.lightningLevel > 0) {
        p.lightningTimer -= dt;
        if (p.lightningTimer <= 0 && this.enemies.size > 0) {
          p.lightningTimer = Math.max(0.75, 2.2 - p.lightningLevel * 0.25);
          const hitList: SwarmEnemy[] = [];
          let curX = p.x;
          let curZ = p.z;
          const pts = [new THREE.Vector3(p.x, 1.3, p.z)];
          for (let j = 0; j < 2 + p.lightningLevel; j++) {
            let best: SwarmEnemy | null = null;
            let bestD = p.weaponRange;
            for (const e of this.enemies.values()) {
              if (hitList.includes(e)) continue;
              const d = Math.hypot(e.x - curX, e.z - curZ);
              if (d < bestD) {
                bestD = d;
                best = e;
              }
            }
            if (!best) break;
            hitList.push(best);
            pts.push(new THREE.Vector3(best.x, 1.0, best.z));
            curX = best.x;
            curZ = best.z;
          }
          if (hitList.length > 0) {
            this.spawnLightningArc(pts);
            this.ctx.sound.playSwarmLightning();
            for (const target of hitList) {
              if (this.enemies.has(target.id)) this.damageEnemy(target, 26 * p.damageMult, true, p.id);
            }
          }
        }
      }

      // Auto-Attack 4: Orbit Drone
      if (p.droneLevel > 0 && p.droneMesh) {
        const da = this.elapsed * 2.5;
        const dx = p.x + Math.cos(da) * 3.4;
        const dz = p.z + Math.sin(da) * 3.4;
        p.droneMesh.position.set(dx, 2.0, dz);
        p.droneTimer -= dt;
        if (p.droneTimer <= 0 && this.enemies.size > 0) {
          let near: SwarmEnemy | null = null;
          let nearD = p.weaponRange + 2;
          for (const e of this.enemies.values()) {
            const d = Math.hypot(e.x - dx, e.z - dz);
            if (d < nearD) {
              nearD = d;
              near = e;
            }
          }
          if (near) {
            p.droneTimer = Math.max(0.22, 0.58 - p.droneLevel * 0.08);
            this.ctx.sound.playSwarmDroneShot();
            const ang = Math.atan2(near.x - dx, near.z - dz);
            const pId = this.nextProjId++;
            const mesh = new THREE.Mesh(this.projGeo, this.projMat);
            mesh.position.set(dx, 1.1, dz);
            this.ctx.scene.add(mesh);
            this.projectiles.set(pId, {
              id: pId,
              ownerId: p.id,
              x: dx,
              z: dz,
              vx: Math.sin(ang) * (p.projSpeed + 4),
              vz: Math.cos(ang) * (p.projSpeed + 4),
              dmg: 14 * p.damageMult,
              pierceLeft: 0,
              hitEnemyIds: new Set(),
              life: 1.0,
              mesh,
            });
          }
        }
      }
    }

    if (!anyAlive) {
      this.finishMatch('failed');
      return;
    }

    // 2. Escalating Swarm Spawner
    const progress = 1 - this.timeLeft / MATCH_SECONDS;
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0 && this.enemies.size < 72) {
      this.spawnTimer = Math.max(0.22, 0.85 - progress * 0.55);
      const count = 1 + Math.floor(progress * 3);
      for (let i = 0; i < count; i++) {
        const ang = Math.random() * Math.PI * 2;
        const dist = 25 + Math.random() * 5;
        const raw = this.resolveObstacleCollision(Math.cos(ang) * dist, Math.sin(ang) * dist, 1.1);
        const roll = Math.random();
        const kind: EnemyKind =
          progress > 0.22 && roll < 0.14
            ? 'bruiser'
            : progress > 0.1 && roll < 0.34
              ? 'kamikaze'
              : 'swarmer';
        this.spawnEnemy(kind, raw.x, raw.z);
      }
    }

    // 3. Move Enemies: Aggro on ALL living players (closest player OR last attacker!)
    for (const e of Array.from(this.enemies.values())) {
      if (e.hitFlash > 0) e.hitFlash = Math.max(0, e.hitFlash - dt);
      if (e.aggroTimer > 0) e.aggroTimer = Math.max(0, e.aggroTimer - dt);

      let nearestPlayer: SwarmPlayer | null = null;
      let nearestDist = Infinity;
      for (const p of this.players) {
        if (p.hp <= 0) continue;
        const d = Math.hypot(p.x - e.x, p.z - e.z);
        if (d < nearestDist) {
          nearestDist = d;
          nearestPlayer = p;
        }
      }

      let target: SwarmPlayer | null = nearestPlayer;
      let minDist = nearestDist;

      // Switch aggro to whoever last damaged this enemy (unless another player is much closer!)
      if (e.aggroTimer > 0 && e.lastAttackerId) {
        const attacker = this.playerMap.get(e.lastAttackerId);
        if (attacker && attacker.hp > 0) {
          const attDist = Math.hypot(attacker.x - e.x, attacker.z - e.z);
          if (attDist < nearestDist * 1.45 + 3.0) {
            target = attacker;
            minDist = attDist;
          }
        }
      }

      if (target && minDist > 0.01) {
        const nextX = e.x + ((target.x - e.x) / minDist) * e.speed * dt;
        const nextZ = e.z + ((target.z - e.z) / minDist) * e.speed * dt;
        const res = this.resolveObstacleCollision(nextX, nextZ, e.radius);
        e.x = res.x;
        e.z = res.z;
        e.mesh.position.set(e.x, e.kind === 'miniboss' ? 2.1 : e.kind === 'bruiser' ? 0.85 : 0.55, e.z);
        e.mesh.rotation.y += dt * (e.kind === 'miniboss' ? 1.5 : 3.0);

        if (minDist < e.radius + 0.65 && target.dashTimer <= 0) {
          const baseDmg = e.kind === 'miniboss' ? 22 : e.kind === 'kamikaze' ? 24 : e.kind === 'bruiser' ? 18 : 11;
          const armorMult = 1 - target.armorReduction;
          target.hp = Math.max(0, target.hp - baseDmg * armorMult * (e.kind === 'kamikaze' ? 1 : dt * 2.2));
          if (e.kind === 'kamikaze') {
            this.ctx.sound.playMeteorExplosion(false);
            this.ctx.addCameraShake(0.45, 0.28);
            this.removeEnemy(e.id, '#ff9900');
          }
        }
      }
    }

    // 4. Move Projectiles, Pierce Enemies & Shoot Explosive Barrels!
    for (const [id, pr] of Array.from(this.projectiles.entries())) {
      pr.life -= dt;
      pr.x += pr.vx * dt;
      pr.z += pr.vz * dt;
      pr.mesh.position.set(pr.x, 0.9, pr.z);

      let expired = pr.life <= 0;

      // Check obstacle hit
      if (!expired) {
        for (const obs of MAP_OBSTACLES) {
          if (Math.abs(pr.x - obs.x) < obs.halfW && Math.abs(pr.z - obs.z) < obs.halfD) {
            expired = true;
            break;
          }
        }
      }

      // Check explosive barrel hit
      if (!expired) {
        for (const b of this.barrels) {
          if (b.active && Math.hypot(b.x - pr.x, b.z - pr.z) < 0.95) {
            this.detonateBarrel(b);
            expired = true;
            break;
          }
        }
      }

      // Check enemy hit (with Pierce support!)
      if (!expired) {
        for (const e of Array.from(this.enemies.values())) {
          if (pr.hitEnemyIds.has(e.id)) continue;
          if (Math.hypot(e.x - pr.x, e.z - pr.z) < e.radius + 0.42) {
            pr.hitEnemyIds.add(e.id);
            this.damageEnemy(e, pr.dmg, Math.random() < 0.22, pr.ownerId);
            if (pr.pierceLeft > 0) {
              pr.pierceLeft -= 1;
            } else {
              expired = true;
              break;
            }
          }
        }
      }

      if (expired) {
        this.ctx.scene.remove(pr.mesh);
        this.projectiles.delete(id);
      }
    }

    // 5. Magnetic XP Crystals with Accelerated Curved Suction Arc + Glowing Trail!
    for (const [id, gem] of Array.from(this.gems.entries())) {
      let collector: SwarmPlayer | null = gem.suckTargetId ? this.playerMap.get(gem.suckTargetId) ?? null : null;
      if (collector && collector.hp <= 0) {
        collector = null;
        gem.sucking = false;
        gem.suckTargetId = null;
      }

      if (!gem.sucking) {
        let bestDist = Infinity;
        for (const p of this.players) {
          if (p.hp <= 0) continue;
          const d = Math.hypot(p.x - gem.x, p.z - gem.z);
          if (d < p.magnetRadius && d < bestDist) {
            bestDist = d;
            collector = p;
          }
        }
        if (collector) {
          gem.sucking = true;
          gem.suckTargetId = collector.id;
          gem.suckProgress = 0;
          gem.suckStartX = gem.x;
          gem.suckStartZ = gem.z;
          gem.trailMat.opacity = 0.88;
        }
      }

      if (gem.sucking && collector) {
        // Accelerated ease-in curve along a swooping quadratic Bezier arc into the player!
        gem.suckProgress = Math.min(1, gem.suckProgress + dt * (1.7 + gem.suckProgress * 3.8));
        const t = gem.suckProgress * gem.suckProgress;
        const dx = collector.x - gem.suckStartX;
        const dz = collector.z - gem.suckStartZ;
        const len = Math.max(0.1, Math.hypot(dx, dz));
        const perpX = (-dz / len) * Math.min(2.6, len * 0.42) * gem.suckArcSign;
        const perpZ = (dx / len) * Math.min(2.6, len * 0.42) * gem.suckArcSign;
        const midX = (gem.suckStartX + collector.x) * 0.5 + perpX;
        const midZ = (gem.suckStartZ + collector.z) * 0.5 + perpZ;
        const inv = 1 - t;
        gem.x = inv * inv * gem.suckStartX + 2 * inv * t * midX + t * t * collector.x;
        gem.z = inv * inv * gem.suckStartZ + 2 * inv * t * midZ + t * t * collector.z;
        gem.y = 0.65 + Math.sin(t * Math.PI) * 1.15 + t * 0.45;
        gem.mesh.position.set(gem.x, gem.y, gem.z);
        this.updateGemTrail(gem);

        if (gem.suckProgress >= 0.98 || Math.hypot(collector.x - gem.x, collector.z - gem.z) < 0.85) {
          this.removeXpGem(id);
          this.teamXp += gem.value;
          this.xpStreak += 1;
          this.xpStreakTimer = 0.85;
          this.ctx.sound.playXpPling(this.xpStreak);
          this.ctx.spawnParticleBurst(new THREE.Vector3(collector.x, 1.1, collector.z), '#39ff14', 5, 3.8);

          if (this.teamXp >= this.xpToNext) {
            this.teamXp -= this.xpToNext;
            this.teamLevel += 1;
            this.xpToNext = Math.round(this.xpToNext * 1.42 + 6);
            this.pickedUpgrades.clear();
            this.openLevelUpCards(this.teamLevel);
            this.ctx.bridge.sendPacket<SwarmLevelUpPacket>(PKT_SWARM_LEVELUP, {
              teamLevel: this.teamLevel,
            });
            break;
          }
        }
      }
    }

    if (this.pendingDamagePopups.length > 0) {
      this.ctx.bridge.sendPacket<SwarmDamagePopupBatchPacket>(PKT_SWARM_DAMAGE_POPUP, {
        events: this.pendingDamagePopups,
      });
      this.pendingDamagePopups = [];
    }

    this.broadcastState(dt);
  }

  private broadcastState(dt: number): void {
    this.netTimer += dt;
    if (this.netTimer < NET_SYNC_INTERVAL) return;
    this.netTimer = 0;

    const r2 = (n: number) => Math.round(n * 100) / 100;
    const packet: NsStatePacket = {
      players: this.players.map((p) => ({
        id: p.id,
        x: r2(p.x),
        z: r2(p.z),
        rotY: r2(p.rotY),
        hp: Math.round(p.hp),
        maxHp: Math.round(p.maxHp),
        bladeCount: p.bladeCount,
        droneLevel: p.droneLevel,
      })),
      enemies: Array.from(this.enemies.values()).map((e) => ({
        id: e.id,
        kind: e.kind,
        x: r2(e.x),
        z: r2(e.z),
        hp: Math.round(e.hp),
        maxHp: Math.round(e.maxHp),
      })),
      projectiles: Array.from(this.projectiles.values()).map((pr) => ({
        id: pr.id,
        x: r2(pr.x),
        z: r2(pr.z),
      })),
      gems: Array.from(this.gems.values()).map((g) => ({
        id: g.id,
        x: r2(g.x),
        z: r2(g.z),
      })),
      barrelsActive: this.barrels.map((b) => b.active),
      teamLevel: this.teamLevel,
      teamXp: Math.round(this.teamXp),
      xpToNext: Math.round(this.xpToNext),
      kills: this.kills,
      combo: this.combo,
      timeLeft: r2(this.timeLeft),
      pausedForLevelUp: this.pausedForLevelUp,
      levelUpCountdown: r2(this.levelUpCountdown),
      status: this.status,
      score: this.finalScore,
      banner: this.banner,
    };
    this.ctx.bridge.sendPacket(PKT_NS_STATE, packet);
  }

  private finishMatch(result: 'won' | 'failed'): void {
    this.status = result;
    this.finalScore = this.kills * 25 + this.teamLevel * 180;
    if (result === 'won') this.ctx.sound.playStageFanfare();
    const scores: Record<string, number> = {};
    const winnerIds: string[] = [];
    for (const p of this.ctx.bridge.getPlayers()) {
      scores[p.id] = this.finalScore;
      if (result === 'won') winnerIds.push(p.id);
    }
    this.ctx.bridge.reportScore({
      gameId: this.id,
      scores,
      winnerIds,
      completed: result === 'won',
      meta: { kills: this.kills, level: this.teamLevel },
    });
    this.renderHud();
  }

  private stepClientSimulation(dt: number): void {
    const inp = this.readLocalInput();
    const urgent = inp.dashSeq !== this.prevSentDashSeq;
    this.netTimer += dt;
    if (urgent || this.netTimer >= NET_SYNC_INTERVAL) {
      this.netTimer = 0;
      this.prevSentDashSeq = inp.dashSeq;
      this.ctx.bridge.sendPacket<NsInputPacket>(PKT_NS_INPUT, inp);
    }

    const t = smoothNetLerp(dt, 0.28);
    for (const p of this.players) {
      p.x = THREE.MathUtils.lerp(p.x, p.targetX, t);
      p.z = THREE.MathUtils.lerp(p.z, p.targetZ, t);
      p.rotY = p.targetRotY;
      p.rig.root.position.set(p.x, 0, p.z);
      p.rig.root.rotation.y = p.rotY;

      p.bladeAngle += dt * 4.4;
      for (let i = 0; i < p.bladeMeshes.length; i++) {
        const a = p.bladeAngle + (i / p.bladeMeshes.length) * Math.PI * 2;
        p.bladeMeshes[i].position.set(p.x + Math.cos(a) * 2.6, 0.95, p.z + Math.sin(a) * 2.6);
        p.bladeMeshes[i].rotation.y = -a;
      }
      if (p.droneMesh) {
        p.droneMesh.position.set(
          p.x + Math.cos(this.elapsed * 2.5) * 3.4,
          2.0,
          p.z + Math.sin(this.elapsed * 2.5) * 3.4
        );
      }
    }

    for (const e of this.enemies.values()) {
      e.x = THREE.MathUtils.lerp(e.x, e.targetX, t);
      e.z = THREE.MathUtils.lerp(e.z, e.targetZ, t);
      e.mesh.position.set(e.x, e.kind === 'miniboss' ? 2.1 : e.kind === 'bruiser' ? 0.85 : 0.55, e.z);
      e.mesh.rotation.y += dt * (e.kind === 'miniboss' ? 1.5 : 3.0);
    }
  }

  public update(dt: number): void {
    this.elapsed += dt;

    if (this.ctx.bridge.isHost()) {
      this.stepHostSimulation(dt);
    } else {
      this.stepClientSimulation(dt);
    }

    const localId = this.ctx.bridge.getLocalPlayer().id;
    for (const p of this.players) {
      const spd = Math.hypot(p.x - p.prevX, p.z - p.prevZ) / Math.max(dt, 0.001);
      p.prevX = p.x;
      p.prevZ = p.z;
      animateAvatarRig(p.rig, dt, this.elapsed, 0, spd);

      // Detect HP drop -> red flash on avatar + screen vignette / shake / SFX for local player!
      if (p.hp < p.prevHp - 0.5) {
        p.hurtFlash = 0.22;
        if (p.id === localId) {
          this.hurtVignetteTimer = 0.34;
          this.ctx.addCameraShake(0.32, 0.16);
          this.ctx.sound.playSwarmHit();
        }
      }
      p.prevHp = p.hp;
      if (p.hurtFlash > 0) {
        p.hurtFlash = Math.max(0, p.hurtFlash - dt);
        const s = 1 + p.hurtFlash * 0.45;
        p.rig.root.scale.set(s, 1 / s, s);
      } else {
        p.rig.root.scale.set(1, 1, 1);
      }

      // Sync player overhead HP bar
      p.hpBar.sprite.position.set(p.x, 3.35, p.z);
      p.hpBar.sync(p.hp, p.maxHp, dt, true);

      // Animate Plasma-Blaster subtle bob & recoil recovery
      if (p.blasterRecoil > 0) p.blasterRecoil = Math.max(0, p.blasterRecoil - dt * 5);
      p.blasterMesh.position.set(
        0.54,
        0.96 + Math.sin(this.elapsed * 4.5) * 0.03,
        0.34 - p.blasterRecoil * 0.16
      );
      if (p.droneMesh) {
        p.droneMesh.rotation.y += dt * 3.5;
      }
    }

    if (this.hurtVignetteTimer > 0) {
      this.hurtVignetteTimer = Math.max(0, this.hurtVignetteTimer - dt);
      if (this.vignetteEl) {
        this.vignetteEl.style.opacity = String((this.hurtVignetteTimer / 0.34) * 0.85);
      }
    } else if (this.vignetteEl && this.vignetteEl.style.opacity !== '0') {
      this.vignetteEl.style.opacity = '0';
    }

    // Animate glowing bright-green XP Crystals (hover, spin & pulsing aura!)
    for (const gem of this.gems.values()) {
      gem.mesh.rotation.y += dt * (gem.sucking ? 9.0 : 2.8);
      const pulse = 0.85 + Math.sin(this.elapsed * 6.5 + gem.phase) * 0.25;
      gem.auraMesh.scale.setScalar(gem.sucking ? pulse * 1.25 : pulse);
      if (!gem.sucking) {
        gem.y = 0.65 + Math.sin(this.elapsed * 3.8 + gem.phase) * 0.18;
        gem.mesh.position.y = gem.y;
      }
    }

    for (const e of this.enemies.values()) {
      e.mat.emissiveIntensity = e.hitFlash > 0 ? 2.6 : e.kind === 'miniboss' ? 1.15 : 0.55;
    }

    // Animate persistent 5–8s voxel debris (bounce on floor, settle, then sink & fade!)
    for (let i = this.debrisVoxels.length - 1; i >= 0; i--) {
      const v = this.debrisVoxels[i];
      v.age += dt;
      if (v.age >= v.maxAge) {
        this.ctx.scene.remove(v.mesh);
        v.mat.dispose();
        this.debrisVoxels.splice(i, 1);
        continue;
      }
      if (v.mesh.position.y > 0.16 || v.vy > 0) {
        v.vy -= 18 * dt;
        v.mesh.position.x += v.vx * dt;
        v.mesh.position.y += v.vy * dt;
        v.mesh.position.z += v.vz * dt;
        v.mesh.rotation.x += v.rotVx * dt;
        v.mesh.rotation.z += v.rotVz * dt;
        if (v.mesh.position.y <= 0.16) {
          v.mesh.position.y = 0.16;
          v.vy = Math.abs(v.vy) > 1.8 ? -v.vy * 0.35 : 0;
          v.vx *= 0.55;
          v.vz *= 0.55;
        }
      }
      // Fade & sink smoothly during the last 1.4 seconds
      const remain = v.maxAge - v.age;
      if (remain < 1.4) {
        const k = remain / 1.4;
        v.mat.opacity = k;
        v.mesh.position.y = 0.16 - (1 - k) * 0.22;
      }
    }

    // Animate persistent floor energy splatters
    for (let i = this.splatters.length - 1; i >= 0; i--) {
      const s = this.splatters[i];
      s.age += dt;
      if (s.age >= s.maxAge) {
        this.ctx.scene.remove(s.mesh);
        s.mat.dispose();
        this.splatters.splice(i, 1);
        continue;
      }
      const remain = s.maxAge - s.age;
      if (remain < 1.8) {
        s.mat.opacity = (remain / 1.8) * 0.42;
      }
    }

    // Animate dash & explosion shockwave rings
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.age += dt;
      if (sw.age >= sw.maxAge) {
        this.ctx.scene.remove(sw.mesh);
        sw.mesh.geometry.dispose();
        sw.mat.dispose();
        this.shockwaves.splice(i, 1);
        continue;
      }
      const k = sw.age / sw.maxAge;
      sw.mesh.scale.setScalar(1 + k * sw.maxScale);
      sw.mat.opacity = (1 - k) * 0.85;
    }

    // Lightning arcs
    for (let i = this.arcs.length - 1; i >= 0; i--) {
      const a = this.arcs[i];
      a.age += dt;
      if (a.age >= 0.22) {
        this.ctx.scene.remove(a.line);
        a.geo.dispose();
        a.mat.dispose();
        this.arcs.splice(i, 1);
      } else {
        a.mat.opacity = 1 - a.age / 0.22;
      }
    }

    // Floating damage numbers
    const w = window.innerWidth;
    const h = window.innerHeight;
    for (let i = this.floatingDmgs.length - 1; i >= 0; i--) {
      const f = this.floatingDmgs[i];
      f.age += dt;
      if (f.age >= 0.65) {
        f.el.remove();
        this.floatingDmgs.splice(i, 1);
        continue;
      }
      f.worldPos.y += dt * 2.2;
      const proj = f.worldPos.clone().project(this.ctx.camera);
      const sx = (proj.x * 0.5 + 0.5) * w;
      const sy = (-proj.y * 0.5 + 0.5) * h;
      f.el.style.transform = `translate(${sx.toFixed(0)}px, ${sy.toFixed(0)}px)`;
      f.el.style.opacity = String(1 - f.age / 0.65);
    }

    const localPlayer = this.playerMap.get(this.ctx.bridge.getLocalPlayer().id);
    if (localPlayer) {
      this.ctx.camera.position.lerp(
        new THREE.Vector3(localPlayer.x, 21.5, localPlayer.z + 15.5),
        Math.min(1, dt * 6)
      );
      this.ctx.camera.lookAt(localPlayer.x, 0.5, localPlayer.z);
    }

    if (this.bannerTimer > 0 && this.ctx.bridge.isHost()) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) {
        this.banner = '';
        this.renderHud();
      }
    }

    this.hudTimer += dt;
    if (this.hudTimer >= 0.12) {
      this.hudTimer = 0;
      const hpEl = this.ctx.uiContainer.querySelector('[data-ns-hp]');
      const lvlEl = this.ctx.uiContainer.querySelector('[data-ns-lvl]');
      const killsEl = this.ctx.uiContainer.querySelector('[data-ns-kills]');
      const comboEl = this.ctx.uiContainer.querySelector('[data-ns-combo]');
      const timeEl = this.ctx.uiContainer.querySelector('[data-ns-time]');
      const cdEl = this.ctx.uiContainer.querySelector('[data-ns-lvlcd]');
      const xpBar = this.ctx.uiContainer.querySelector<HTMLElement>('[data-ns-xpbar]');
      if (hpEl && localPlayer) hpEl.textContent = `${Math.round(localPlayer.hp)} / ${localPlayer.maxHp}`;
      if (lvlEl) lvlEl.textContent = `LVL ${this.teamLevel}`;
      if (killsEl) killsEl.textContent = String(this.kills);
      if (comboEl) comboEl.textContent = `x${Math.max(1, this.combo)}`;
      if (cdEl) cdEl.textContent = `${Math.ceil(this.levelUpCountdown)}s`;
      if (timeEl) {
        const m = Math.floor(this.timeLeft / 60);
        const s = Math.floor(this.timeLeft % 60).toString().padStart(2, '0');
        timeEl.textContent = `${m}:${s}`;
      }
      if (xpBar) {
        xpBar.style.width = `${Math.min(100, (this.teamXp / Math.max(1, this.xpToNext)) * 100)}%`;
      }
    }
  }

  private renderHud(): void {
    const isHost = this.ctx.bridge.isHost();
    const localPlayer = this.playerMap.get(this.ctx.bridge.getLocalPlayer().id);

    const upgradeModalHtml =
      this.pausedForLevelUp && !this.localHasPicked
        ? `
      <div class="ta-role-backdrop">
        <div class="ta-role-modal">
          <span class="ta-roulette-eyebrow">TEAM LEVEL-UP · LVL ${this.teamLevel} · <span data-ns-lvlcd>${Math.ceil(this.levelUpCountdown)}s</span></span>
          <h2>Wähle dein Upgrade!</h2>
          <p class="ta-role-sub">Stärke Reichweite, Durchschlag, Tempo oder neue Auto-Waffen!</p>
          <div class="ta-role-grid">
            ${this.upgradeChoices
              .map(
                (u) => `
              <button class="ta-role-card" style="--role-accent:${u.color}" data-ns-upgrade="${u.id}">
                <div class="ta-role-card-title">${u.icon} ${u.title}</div>
                <div class="ta-role-card-desc">${u.desc}</div>
              </button>
            `
              )
              .join('')}
          </div>
        </div>
      </div>
    `
        : this.pausedForLevelUp
          ? `
      <div class="ta-role-backdrop">
        <div class="ta-role-modal ta-role-countdown-box">
          <span class="ta-roulette-eyebrow">UPGRADE GEWÄHLT · <span data-ns-lvlcd>${Math.ceil(this.levelUpCountdown)}s</span></span>
          <h2>Warte auf Mitspieler…</h2>
        </div>
      </div>
    `
          : '';

    this.ctx.uiContainer.innerHTML = `
      <div class="ta-game-hud">
        <div class="ta-hurt-vignette" data-ns-vignette></div>
        <div class="ta-dmg-layer" data-ns-dmg-layer></div>

        <div class="ta-gt-stats">
          <div class="ta-stat-box ta-role-box is-radar">
            <span class="ta-stat-label">Deine HP</span>
            <strong data-ns-hp>${Math.round(localPlayer?.hp ?? 100)} / ${localPlayer?.maxHp ?? 100}</strong>
          </div>
          <div class="ta-stat-box">
            <span class="ta-stat-label">Team-Level</span>
            <strong style="color:#00f0ff" data-ns-lvl>LVL ${this.teamLevel}</strong>
          </div>
          <div class="ta-stat-box">
            <span class="ta-stat-label">Kills</span>
            <strong data-ns-kills>${this.kills}</strong>
          </div>
          <div class="ta-stat-box">
            <span class="ta-stat-label">Combo</span>
            <strong style="color:#ffb800" data-ns-combo>x${Math.max(1, this.combo)}</strong>
          </div>
          <div class="ta-stat-box">
            <span class="ta-stat-label">Überleben</span>
            <strong data-ns-time>2:00</strong>
          </div>
        </div>

        <div class="ta-xp-bar-wrap">
          <div class="ta-xp-bar-fill" data-ns-xpbar style="width:0%"></div>
        </div>

        ${this.banner ? `<div class="ta-gt-banner">${this.banner}</div>` : ''}
        ${upgradeModalHtml}

        ${
          this.status === 'won' || this.status === 'failed'
            ? `
          <div class="ta-victory-modal">
            <div class="ta-victory-card ${this.status === 'failed' ? 'is-failed' : ''}">
              <span class="ta-victory-eyebrow">${this.status === 'won' ? 'SCHWARM ÜBERLEBT' : 'ÜBERRANNT'}</span>
              <h2>${this.status === 'won' ? 'Cyber-Arena gesichert!' : 'Team gefallen!'}</h2>
              <div class="ta-victory-metrics">
                <div><span>Kills</span><strong>${this.kills}</strong></div>
                <div><span>Level</span><strong>${this.teamLevel}</strong></div>
                <div><span>Score</span><strong>${this.finalScore}</strong></div>
              </div>
              <div class="ta-victory-actions">
                ${
                  isHost
                    ? `
                  <button class="ta-btn ta-btn-primary" data-ns-restart>Nochmal spielen</button>
                  <button class="ta-btn ta-btn-ghost" data-ns-lobby>Zurück zur Lobby</button>
                `
                    : `<span class="ta-wait-pill">Warte auf Host…</span>`
                }
              </div>
            </div>
          </div>
        `
            : ''
        }

        <div class="ta-controls-dock">
          <div class="ta-key-group"><kbd>WASD</kbd> Kiten & XP einsammeln</div>
          <div class="ta-key-group"><kbd>Leertaste</kbd> Schockwellen-Dash</div>
          <div class="ta-dev-tip">Schieße auf rote Energie-Fässer für Ketten-Explosionen!</div>
        </div>
      </div>
    `;

    this.dmgLayer = this.ctx.uiContainer.querySelector<HTMLDivElement>('[data-ns-dmg-layer]')!;
    this.vignetteEl = this.ctx.uiContainer.querySelector<HTMLDivElement>('[data-ns-vignette]');

    this.ctx.uiContainer
      .querySelectorAll<HTMLButtonElement>('[data-ns-upgrade]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.nsUpgrade;
          if (id) this.selectLocalUpgrade(id);
        });
      });

    this.ctx.uiContainer.querySelector('[data-ns-restart]')?.addEventListener('click', () => this.restartMatch());
    this.ctx.uiContainer.querySelector('[data-ns-lobby]')?.addEventListener('click', () => this.ctx.returnToLobby());
  }

  public destroy(): void {
    this.unsubPacket?.();
    this.unsubSession?.();
    this.floatingDmgs.forEach((f) => f.el.remove());
    this.floatingDmgs = [];
    this.swarmerGeo.dispose();
    this.bruiserGeo.dispose();
    this.kamikazeGeo.dispose();
    this.bossGeo.dispose();
    this.projGeo.dispose();
    this.projMat.dispose();
    this.gemGeo.dispose();
    this.gemMat.dispose();
    this.gemAuraGeo.dispose();
    this.gemAuraMat.dispose();
    for (const id of Array.from(this.gems.keys())) this.removeXpGem(id);
    this.bladeGeo.dispose();
    this.voxelGeo.dispose();
    this.splatterGeo.dispose();
    for (const p of this.players) {
      this.ctx.scene.remove(p.hpBar.sprite);
      p.hpBar.dispose();
    }
    this.players = [];
    this.playerMap.clear();
    this.enemies.clear();
    this.projectiles.clear();
    this.gems.clear();
    this.barrels = [];
    this.debrisVoxels = [];
    this.splatters = [];
    this.shockwaves = [];
    this.arcs = [];
  }
}

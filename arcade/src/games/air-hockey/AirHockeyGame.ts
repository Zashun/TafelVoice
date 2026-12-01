import * as THREE from 'three';
import type { IMinigame, MinigameContext } from '../../core/GameManager';
import { smoothNetLerp, type NetworkPacket } from '../../core/HostBridge';
import { createNameplateSprite, createStarfield, disposeObject3D } from '../../core/ProceduralUtils';

type SideId = 'south' | 'north';
type PowerUpKind =
  | 'multiball'
  | 'giant-mallet'
  | 'mini-goal'
  | 'super-speed'
  | 'obstacles'
  | 'wide-arena'
  | 'tiny-enemy';

interface MalletActor {
  id: string;
  name: string;
  side: SideId;
  isBot: boolean;
  x: number;
  z: number;
  vx: number;
  vz: number;
  targetX: number;
  targetZ: number;
  radius: number;
  giantTimer: number;
  mesh: THREE.Group;
  bodyDisc: THREE.Mesh;
}

interface PuckEntity {
  id: number;
  x: number;
  z: number;
  vx: number;
  vz: number;
  targetX: number;
  targetZ: number;
  lastTouchSide: SideId;
  superSpeedTimer: number;
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
}

interface PowerUpOrb {
  active: boolean;
  kind: PowerUpKind;
  x: number;
  z: number;
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
}

interface AhInputPacket {
  targetX: number;
  targetZ: number;
  usePointer: boolean;
  moveX: number;
  moveZ: number;
}

interface AhStatePacket {
  mallets: Array<{
    id: string;
    x: number;
    z: number;
    radius: number;
  }>;
  pucks: Array<{
    id: number;
    x: number;
    z: number;
    superSpeed: boolean;
  }>;
  orb: {
    active: boolean;
    kind: PowerUpKind;
    x: number;
    z: number;
  };
  southGoalHalfW: number;
  northGoalHalfW: number;
  currentHalfW?: number;
  obstaclesActive?: boolean;
  scoreSouth: number;
  scoreNorth: number;
  wonSide: SideId | null;
  banner: string;
}

const PKT_AH_INPUT = 'AH_INPUT';
const PKT_AH_STATE = 'AH_STATE';
const PKT_AH_RESTART = 'AH_RESTART';

const TABLE_HALF_W = 8.0;
const TABLE_HALF_L = 13.0;
const DEFAULT_GOAL_HALF_W = 3.2;
const MALLET_BASE_R = 1.05;
const PUCK_RADIUS = 0.68;
const GOALS_TO_WIN = 7;
const NET_SYNC_INTERVAL = 1 / 25;

const POWERUP_META: Record<PowerUpKind, { label: string; color: string }> = {
  multiball: { label: '⚡ MULTIBALL (3 PUCKS!)', color: '#00f0ff' },
  'giant-mallet': { label: '🛡 RIESEN-SCHLÄGER!', color: '#a6ff00' },
  'mini-goal': { label: '🔒 MINI-TOR!', color: '#ffb800' },
  'super-speed': { label: '🔥 SUPER-SPEED-PUCK!', color: '#ff2e93' },
  obstacles: { label: '🧱 BUMPER-HINDERNISSE!', color: '#9d5cff' },
  'wide-arena': { label: '↔ BREITERES SPIELFELD!', color: '#00ff9d' },
  'tiny-enemy': { label: '🔬 MINI-GEGNER!', color: '#ff5e3a' },
};

const MIDFIELD_OBSTACLES: Array<{ x: number; z: number; r: number }> = [
  { x: -3.4, z: -1.8, r: 0.92 },
  { x: 0, z: 0, r: 1.0 },
  { x: 3.4, z: 1.8, r: 0.92 },
];

export class AirHockeyGame implements IMinigame {
  public readonly id = 'air-hockey';
  public readonly title = 'Neon Air Hockey';

  private ctx!: MinigameContext;
  private mallets: MalletActor[] = [];
  private malletMap = new Map<string, MalletActor>();
  private pucks = new Map<number, PuckEntity>();
  private nextPuckId = 1;
  private remoteInputs = new Map<string, AhInputPacket>();

  private orb!: PowerUpOrb;
  private orbSpawnTimer = 5.5;

  private southGoalHalfW = DEFAULT_GOAL_HALF_W;
  private northGoalHalfW = DEFAULT_GOAL_HALF_W;
  private southMiniGoalTimer = 0;
  private northMiniGoalTimer = 0;

  private currentHalfW = TABLE_HALF_W;
  private wideArenaTimer = 0;
  private obstaclesTimer = 0;
  private obstaclesActive = false;

  private tableSurfaceMesh: THREE.Mesh | null = null;
  private sideWalls: THREE.Mesh[] = [];
  private cornerBumpers: Array<{ sx: number; sz: number; mesh: THREE.Mesh }> = [];
  private obstacleMeshes: THREE.Mesh[] = [];
  private southGoalBar!: THREE.Mesh;
  private northGoalBar!: THREE.Mesh;

  private scoreSouth = 0;
  private scoreNorth = 0;
  private wonSide: SideId | null = null;
  private banner = '';
  private bannerTimer = 0;

  private localSide: SideId = 'south';
  private pointerActive = false;
  private pointerWorld = new THREE.Vector3(0, 0, 8);
  private raycaster = new THREE.Raycaster();
  private tablePlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.25);
  private ndc = new THREE.Vector2();

  private netTimer = 0;
  private hudTimer = 0;
  private elapsed = 0;
  private hitCooldowns = new Map<string, number>();

  private unsubPacket: (() => void) | null = null;
  private unsubSession: (() => void) | null = null;
  private boundPointerMove: (e: PointerEvent) => void;

  constructor() {
    this.boundPointerMove = this.handlePointerMove.bind(this);
  }

  public init(context: MinigameContext): void {
    this.ctx = context;
    this.mallets = [];
    this.malletMap.clear();
    this.pucks.clear();
    this.remoteInputs.clear();
    this.nextPuckId = 1;

    this.scoreSouth = 0;
    this.scoreNorth = 0;
    this.wonSide = null;
    this.southGoalHalfW = DEFAULT_GOAL_HALF_W;
    this.northGoalHalfW = DEFAULT_GOAL_HALF_W;
    this.southMiniGoalTimer = 0;
    this.northMiniGoalTimer = 0;
    this.orbSpawnTimer = 5.0;
    this.banner = 'Erste Seite mit 7 Toren gewinnt! Triff die Power-Up-Orbs in der Mitte!';
    this.bannerTimer = 3.0;
    this.pointerActive = false;
    this.netTimer = 0;
    this.hudTimer = 0;
    this.elapsed = 0;
    this.hitCooldowns.clear();

    this.buildTableScene();
    this.spawnMallets();
    this.spawnPuck(0, 0, 0, 0);
    this.renderHud();

    this.ctx.renderer.domElement.addEventListener('pointermove', this.boundPointerMove);
    this.unsubPacket = this.ctx.bridge.onPacket((p) => this.handlePacket(p));
    this.unsubSession = this.ctx.bridge.onSessionChange(() => {
      this.rebuildMallets();
    });
  }

  private handlePointerMove(e: PointerEvent): void {
    const rect = this.ctx.renderer.domElement.getBoundingClientRect();
    this.ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.ndc, this.ctx.camera);
    if (this.raycaster.ray.intersectPlane(this.tablePlane, this.pointerWorld)) {
      this.pointerActive = true;
    }
  }

  private buildTableScene(): void {
    const { scene } = this.ctx;
    scene.background = new THREE.Color('#040713');
    scene.fog = new THREE.FogExp2('#040713', 0.008);

    scene.add(new THREE.HemisphereLight('#b0f0ff', '#1e0e3a', 1.05));
    const dir = new THREE.DirectionalLight('#ffffff', 1.35);
    dir.position.set(10, 24, 10);
    scene.add(dir);

    scene.add(createStarfield(900, 150));

    // Floating 3D Air Hockey Table Body
    const deck = new THREE.Mesh(
      new THREE.BoxGeometry(TABLE_HALF_W * 2 + 1.2, 1.0, TABLE_HALF_L * 2 + 1.2),
      new THREE.MeshStandardMaterial({
        color: '#0d172e',
        roughness: 0.22,
        metalness: 0.65,
      })
    );
    deck.position.y = -0.5;
    scene.add(deck);
    this.tableSurfaceMesh = deck;

    // Center line & circle
    const lineMat = new THREE.MeshBasicMaterial({ color: '#00f0ff', transparent: true, opacity: 0.55 });
    const midLine = new THREE.Mesh(new THREE.PlaneGeometry(TABLE_HALF_W * 2, 0.2), lineMat);
    midLine.rotation.x = -Math.PI / 2;
    midLine.position.y = 0.02;
    scene.add(midLine);

    const midCircle = new THREE.Mesh(new THREE.RingGeometry(2.5, 2.75, 36), lineMat);
    midCircle.rotation.x = -Math.PI / 2;
    midCircle.position.y = 0.02;
    scene.add(midCircle);

    // Glowing Side Bumpers (tracked so wide-arena power-up expands them smoothly!)
    this.sideWalls = [];
    this.cornerBumpers = [];
    this.obstacleMeshes = [];
    const sideMat = new THREE.MeshStandardMaterial({
      color: '#1b2b52',
      emissive: '#00f0ff',
      emissiveIntensity: 0.7,
    });
    for (const side of [-1, 1]) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.75, TABLE_HALF_L * 2 + 1.2), sideMat);
      wall.position.set(side * (TABLE_HALF_W + 0.3), 0.375, 0);
      scene.add(wall);
      this.sideWalls.push(wall);
    }

    // 4 Glowing Corner Kick-Out Bumpers (prevents puck from ever getting stuck in corners!)
    const cornerGeo = new THREE.CylinderGeometry(1.15, 1.22, 0.65, 16);
    const cornerMat = new THREE.MeshStandardMaterial({
      color: '#ffb800',
      emissive: '#ff6a00',
      emissiveIntensity: 1.2,
      roughness: 0.25,
      metalness: 0.6,
    });
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const mesh = new THREE.Mesh(cornerGeo, cornerMat);
        mesh.position.set(sx * (TABLE_HALF_W - 0.55), 0.32, sz * (TABLE_HALF_L - 0.55));
        scene.add(mesh);
        this.cornerBumpers.push({ sx, sz, mesh });
      }
    }

    // Midfield Obstacle Bumper Pillars (activated by 'obstacles' Power-Up)
    const obsMat = new THREE.MeshStandardMaterial({
      color: '#9d5cff',
      emissive: '#9d5cff',
      emissiveIntensity: 1.25,
      roughness: 0.2,
      metalness: 0.55,
    });
    for (const ob of MIDFIELD_OBSTACLES) {
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(ob.r, ob.r * 1.06, 0.75, 18), obsMat);
      pillar.position.set(ob.x, 0.38, ob.z);
      pillar.visible = false;
      scene.add(pillar);
      this.obstacleMeshes.push(pillar);
    }

    // End bumpers + glowing Goal mouth indicators
    const southMat = new THREE.MeshStandardMaterial({ color: '#00b4ff', emissive: '#00b4ff', emissiveIntensity: 1.5 });
    const northMat = new THREE.MeshStandardMaterial({ color: '#ff2e93', emissive: '#ff2e93', emissiveIntensity: 1.5 });

    this.southGoalBar = new THREE.Mesh(new THREE.BoxGeometry(DEFAULT_GOAL_HALF_W * 2, 0.16, 0.35), southMat);
    this.southGoalBar.position.set(0, 0.08, TABLE_HALF_L + 0.15);
    scene.add(this.southGoalBar);

    this.northGoalBar = new THREE.Mesh(new THREE.BoxGeometry(DEFAULT_GOAL_HALF_W * 2, 0.16, 0.35), northMat);
    this.northGoalBar.position.set(0, 0.08, -TABLE_HALF_L - 0.15);
    scene.add(this.northGoalBar);

    // Power-Up Orb in center
    const orbMat = new THREE.MeshStandardMaterial({
      color: '#ffd700',
      emissive: '#ffb800',
      emissiveIntensity: 1.8,
      flatShading: true,
    });
    const orbMesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.85, 0), orbMat);
    orbMesh.position.set(0, 0.9, 0);
    orbMesh.visible = false;
    scene.add(orbMesh);

    this.orb = {
      active: false,
      kind: 'multiball',
      x: 0,
      z: 0,
      mesh: orbMesh,
      mat: orbMat,
    };
  }

  private spawnMallets(): void {
    const players = this.ctx.bridge.getPlayers();
    const localId = this.ctx.bridge.getLocalPlayer().id;

    const roster: Array<{ id: string; name: string; side: SideId; isBot: boolean; color: string }> =
      players.map((p, idx) => {
        const side: SideId = idx % 2 === 0 ? 'south' : 'north';
        if (p.id === localId) this.localSide = side;
        return {
          id: p.id,
          name: p.name,
          side,
          isBot: false,
          color: side === 'south' ? '#00b4ff' : '#ff2e93',
        };
      });

    // If solo or everyone on South, add a fast AI Defender on North!
    if (!roster.some((r) => r.side === 'north')) {
      roster.push({
        id: '__ah_bot__',
        name: 'Cyber-Torwart',
        side: 'north',
        isBot: true,
        color: '#ff2e93',
      });
    }

    // Frame camera ergonomically so the local player's own side is at the bottom of the screen!
    if (this.localSide === 'south') {
      this.ctx.camera.position.set(0, 21.5, 22.5);
      this.ctx.camera.lookAt(0, 0, -1.0);
    } else {
      this.ctx.camera.position.set(0, 21.5, -22.5);
      this.ctx.camera.lookAt(0, 0, 1.0);
    }

    let sIdx = 0;
    let nIdx = 0;
    for (const r of roster) {
      const slot = r.side === 'south' ? sIdx++ : nIdx++;
      const sx = slot === 0 ? 0 : (slot % 2 === 0 ? -3.2 : 3.2);
      const sz = r.side === 'south' ? 8.5 : -8.5;

      const group = new THREE.Group();
      group.position.set(sx, 0, sz);

      const disc = new THREE.Mesh(
        new THREE.CylinderGeometry(MALLET_BASE_R, MALLET_BASE_R * 1.06, 0.42, 24),
        new THREE.MeshStandardMaterial({
          color: r.color,
          emissive: r.color,
          emissiveIntensity: 0.65,
          roughness: 0.25,
          metalness: 0.55,
        })
      );
      disc.position.y = 0.21;
      group.add(disc);

      const knob = new THREE.Mesh(
        new THREE.CylinderGeometry(0.36, 0.44, 0.55, 16),
        new THREE.MeshStandardMaterial({ color: '#eaf4ff', roughness: 0.2, metalness: 0.7 })
      );
      knob.position.y = 0.62;
      group.add(knob);

      const tag = createNameplateSprite(r.name, r.color, false);
      tag.position.set(0, 1.95, 0);
      tag.scale.set(2.2, 0.52, 1);
      group.add(tag);

      this.ctx.scene.add(group);

      const mallet: MalletActor = {
        id: r.id,
        name: r.name,
        side: r.side,
        isBot: r.isBot,
        x: sx,
        z: sz,
        vx: 0,
        vz: 0,
        targetX: sx,
        targetZ: sz,
        radius: MALLET_BASE_R,
        giantTimer: 0,
        mesh: group,
        bodyDisc: disc,
      };
      this.mallets.push(mallet);
      this.malletMap.set(mallet.id, mallet);
    }
  }

  private rebuildMallets(): void {
    for (const m of this.mallets) {
      this.ctx.scene.remove(m.mesh);
      disposeObject3D(m.mesh);
    }
    this.mallets = [];
    this.malletMap.clear();
    this.spawnMallets();
    this.renderHud();
  }

  private spawnPuck(x: number, z: number, vx: number, vz: number, explicitId?: number): PuckEntity {
    const id = explicitId ?? this.nextPuckId++;
    const mat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      emissive: '#00ff9d',
      emissiveIntensity: 1.35,
      roughness: 0.15,
    });
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(PUCK_RADIUS, PUCK_RADIUS, 0.26, 20), mat);
    mesh.position.set(x, 0.14, z);
    this.ctx.scene.add(mesh);

    const puck: PuckEntity = {
      id,
      x,
      z,
      vx,
      vz,
      targetX: x,
      targetZ: z,
      lastTouchSide: 'south',
      superSpeedTimer: 0,
      mesh,
      mat,
    };
    this.pucks.set(id, puck);
    return puck;
  }

  private removePuck(id: number): void {
    const p = this.pucks.get(id);
    if (!p) return;
    this.ctx.scene.remove(p.mesh);
    p.mesh.geometry.dispose();
    p.mat.dispose();
    this.pucks.delete(id);
  }

  private activatePowerUp(puck: PuckEntity): void {
    const kind = this.orb.kind;
    this.orb.active = false;
    this.orb.mesh.visible = false;
    this.orbSpawnTimer = 7.5;

    this.ctx.sound.playPowerUp();
    this.ctx.addCameraShake(0.26, 0.22);
    this.ctx.spawnParticleBurst(
      new THREE.Vector3(this.orb.x, 0.7, this.orb.z),
      POWERUP_META[kind].color,
      20,
      7.0
    );

    if (kind === 'multiball') {
      // Spawn 2 extra pucks flying outward!
      this.spawnPuck(puck.x - 1.0, puck.z, -9, puck.vz > 0 ? 11 : -11);
      this.spawnPuck(puck.x + 1.0, puck.z, 9, puck.vz > 0 ? -11 : 11);
    } else if (kind === 'giant-mallet') {
      for (const m of this.mallets) {
        if (m.side === puck.lastTouchSide) {
          m.giantTimer = 9.0;
          m.radius = MALLET_BASE_R * 1.65;
        }
      }
    } else if (kind === 'mini-goal') {
      if (puck.lastTouchSide === 'south') {
        this.southMiniGoalTimer = 10.0;
        this.southGoalHalfW = DEFAULT_GOAL_HALF_W * 0.52;
      } else {
        this.northMiniGoalTimer = 10.0;
        this.northGoalHalfW = DEFAULT_GOAL_HALF_W * 0.52;
      }
    } else if (kind === 'super-speed') {
      puck.superSpeedTimer = 7.0;
      puck.vx *= 1.55;
      puck.vz *= 1.55;
    } else if (kind === 'obstacles') {
      this.obstaclesTimer = 10.0;
      this.obstaclesActive = true;
    } else if (kind === 'wide-arena') {
      this.wideArenaTimer = 10.0;
    } else if (kind === 'tiny-enemy') {
      const enemySide: SideId = puck.lastTouchSide === 'south' ? 'north' : 'south';
      for (const m of this.mallets) {
        if (m.side === enemySide) {
          m.giantTimer = 9.0;
          m.radius = MALLET_BASE_R * 0.62;
        }
      }
    }

    this.banner = POWERUP_META[kind].label;
    this.bannerTimer = 2.6;
    this.renderHud();
  }

  private readLocalInput(): AhInputPacket {
    const axis = this.ctx.input.getMoveAxis();
    const flip = this.localSide === 'north' ? -1 : 1;
    // If player uses WASD, temporarily override pointer tracking until mouse moves again
    if (axis.x !== 0 || axis.z !== 0) {
      this.pointerActive = false;
    }
    return {
      targetX: this.pointerWorld.x,
      targetZ: this.pointerWorld.z,
      usePointer: this.pointerActive,
      moveX: axis.x * flip,
      moveZ: axis.z * flip,
    };
  }

  private restartMatch(): void {
    if (!this.ctx.bridge.isHost()) return;
    for (const id of Array.from(this.pucks.keys())) this.removePuck(id);
    this.scoreSouth = 0;
    this.scoreNorth = 0;
    this.wonSide = null;
    this.southGoalHalfW = DEFAULT_GOAL_HALF_W;
    this.northGoalHalfW = DEFAULT_GOAL_HALF_W;
    this.southMiniGoalTimer = 0;
    this.northMiniGoalTimer = 0;
    this.orb.active = false;
    this.orb.mesh.visible = false;
    this.orbSpawnTimer = 5.0;
    this.spawnPuck(0, 0, 0, 0);
    this.banner = 'Neues Match — Los geht’s!';
    this.bannerTimer = 2.0;
    this.ctx.bridge.sendPacket(PKT_AH_RESTART, {});
    this.renderHud();
  }

  private handlePacket(packet: NetworkPacket): void {
    if (packet.type === PKT_AH_INPUT && this.ctx.bridge.isHost()) {
      const p = packet.payload as AhInputPacket | undefined;
      if (p) this.remoteInputs.set(packet.senderId, p);
    } else if (packet.type === PKT_AH_STATE && !this.ctx.bridge.isHost()) {
      const s = packet.payload as AhStatePacket | undefined;
      if (!s) return;

      for (const ms of s.mallets) {
        const m = this.malletMap.get(ms.id);
        if (!m) continue;
        m.targetX = ms.x;
        m.targetZ = ms.z;
        m.radius = ms.radius;
      }

      const activePucks = new Set<number>();
      for (const ps of s.pucks) {
        activePucks.add(ps.id);
        let p = this.pucks.get(ps.id);
        if (!p) {
          p = this.spawnPuck(ps.x, ps.z, 0, 0, ps.id);
        }
        p.targetX = ps.x;
        p.targetZ = ps.z;
        p.superSpeedTimer = ps.superSpeed ? 1 : 0;
      }
      for (const id of Array.from(this.pucks.keys())) {
        if (!activePucks.has(id)) this.removePuck(id);
      }

      this.orb.active = s.orb.active;
      this.orb.kind = s.orb.kind;
      this.orb.x = s.orb.x;
      this.orb.z = s.orb.z;
      this.orb.mesh.visible = s.orb.active;
      this.orb.mesh.position.set(s.orb.x, 0.9, s.orb.z);
      this.orb.mat.color.set(POWERUP_META[s.orb.kind].color);
      this.orb.mat.emissive.set(POWERUP_META[s.orb.kind].color);

      this.southGoalHalfW = s.southGoalHalfW;
      this.northGoalHalfW = s.northGoalHalfW;
      if (typeof s.currentHalfW === 'number') this.currentHalfW = s.currentHalfW;
      if (typeof s.obstaclesActive === 'boolean') this.obstaclesActive = s.obstaclesActive;
      const prevWon = this.wonSide;
      const prevBanner = this.banner;
      this.scoreSouth = s.scoreSouth;
      this.scoreNorth = s.scoreNorth;
      this.wonSide = s.wonSide;
      this.banner = s.banner;
      if (this.wonSide !== prevWon || this.banner !== prevBanner) this.renderHud();
    } else if (packet.type === PKT_AH_RESTART && !this.ctx.bridge.isHost()) {
      for (const id of Array.from(this.pucks.keys())) this.removePuck(id);
      this.scoreSouth = 0;
      this.scoreNorth = 0;
      this.wonSide = null;
      this.renderHud();
    }
  }

  private canPlayHitSound(pairKey: string, impactSpeed: number, minSpeed = 2.4): boolean {
    if (impactSpeed < minSpeed) return false;
    const now = performance.now();
    const last = this.hitCooldowns.get(pairKey) ?? 0;
    if (now - last < 100) return false; // 100ms strict debounce per collision pair
    this.hitCooldowns.set(pairKey, now);
    return true;
  }

  private stepHostSimulation(dt: number): void {
    const localId = this.ctx.bridge.getLocalPlayer().id;
    const localInput = this.readLocalInput();

    // Timers for mini-goal, wide-arena & obstacles
    if (this.southMiniGoalTimer > 0) {
      this.southMiniGoalTimer -= dt;
      if (this.southMiniGoalTimer <= 0) this.southGoalHalfW = DEFAULT_GOAL_HALF_W;
    }
    if (this.northMiniGoalTimer > 0) {
      this.northMiniGoalTimer -= dt;
      if (this.northMiniGoalTimer <= 0) this.northGoalHalfW = DEFAULT_GOAL_HALF_W;
    }
    if (this.wideArenaTimer > 0) {
      this.wideArenaTimer = Math.max(0, this.wideArenaTimer - dt);
    }
    const targetHalfW = this.wideArenaTimer > 0 ? TABLE_HALF_W * 1.38 : TABLE_HALF_W;
    this.currentHalfW = THREE.MathUtils.lerp(this.currentHalfW, targetHalfW, Math.min(1, dt * 6));

    if (this.obstaclesTimer > 0) {
      this.obstaclesTimer -= dt;
      if (this.obstaclesTimer <= 0) {
        this.obstaclesActive = false;
      }
    }

    // Spawn Power-Up Orbs periodically in the center
    if (!this.wonSide && !this.orb.active) {
      this.orbSpawnTimer -= dt;
      if (this.orbSpawnTimer <= 0) {
        const kinds: PowerUpKind[] = [
          'multiball',
          'giant-mallet',
          'mini-goal',
          'super-speed',
          'obstacles',
          'wide-arena',
          'tiny-enemy',
        ];
        this.orb.kind = kinds[Math.floor(Math.random() * kinds.length)];
        this.orb.x = (Math.random() - 0.5) * (this.currentHalfW * 1.1);
        this.orb.z = (Math.random() - 0.5) * 5.0;
        this.orb.active = true;
        this.orb.mesh.visible = true;
        this.orb.mesh.position.set(this.orb.x, 0.9, this.orb.z);
        this.orb.mat.color.set(POWERUP_META[this.orb.kind].color);
        this.orb.mat.emissive.set(POWERUP_META[this.orb.kind].color);
      }
    }

    // 1. Update Mallets (clamped to their respective table half)
    for (const m of this.mallets) {
      if (m.giantTimer > 0) {
        m.giantTimer -= dt;
        if (m.giantTimer <= 0) m.radius = MALLET_BASE_R;
      }

      const prevX = m.x;
      const prevZ = m.z;

      if (!this.wonSide) {
        if (m.isBot) {
          // Fast reactive AI Defender/Striker on North half
          let nearestPuck: PuckEntity | null = null;
          let minZ = Infinity;
          for (const p of this.pucks.values()) {
            if (p.z < minZ) {
              minZ = p.z;
              nearestPuck = p;
            }
          }
          if (nearestPuck) {
            const desiredX = THREE.MathUtils.clamp(nearestPuck.x, -TABLE_HALF_W + m.radius, TABLE_HALF_W - m.radius);
            const desiredZ =
              nearestPuck.z < 1.5
                ? THREE.MathUtils.clamp(nearestPuck.z - 0.5, -TABLE_HALF_L + m.radius + 0.6, -1.0)
                : -9.8;
            const botSpd = 15.5;
            const dx = desiredX - m.x;
            const dz = desiredZ - m.z;
            const d = Math.hypot(dx, dz);
            if (d > 0.1) {
              const step = Math.min(d, botSpd * dt);
              m.x += (dx / d) * step;
              m.z += (dz / d) * step;
            }
          }
        } else {
          const inp = m.id === localId ? localInput : this.remoteInputs.get(m.id);
          if (inp) {
            if (inp.usePointer) {
              // Crisp "Stick to Mouse" with high speed cap (glued to cursor unless whipped ultra-fast)
              const dx = inp.targetX - m.x;
              const dz = inp.targetZ - m.z;
              const dist = Math.hypot(dx, dz);
              const maxStep = 48 * dt;
              if (dist <= maxStep) {
                m.x = inp.targetX;
                m.z = inp.targetZ;
              } else {
                m.x += (dx / dist) * maxStep;
                m.z += (dz / dist) * maxStep;
              }
            } else {
              m.x += inp.moveX * 18.5 * dt;
              m.z += inp.moveZ * 18.5 * dt;
            }
          }
        }
      }

      // Clamp to own half (respecting dynamic wide-arena width!)
      m.x = THREE.MathUtils.clamp(m.x, -this.currentHalfW + m.radius, this.currentHalfW - m.radius);
      if (m.side === 'south') {
        m.z = THREE.MathUtils.clamp(m.z, m.radius + 0.2, TABLE_HALF_L - m.radius);
      } else {
        m.z = THREE.MathUtils.clamp(m.z, -TABLE_HALF_L + m.radius, -m.radius - 0.2);
      }

      m.vx = (m.x - prevX) / Math.max(dt, 0.001);
      m.vz = (m.z - prevZ) / Math.max(dt, 0.001);
      m.mesh.position.set(m.x, 0, m.z);
    }

    // 2. Sub-stepped Puck Physics (zero tunneling!)
    const subSteps = 3;
    const subDt = dt / subSteps;
    const scoredPucks: Array<{ id: number; scorer: SideId }> = [];

    for (let s = 0; s < subSteps; s++) {
      for (const p of this.pucks.values()) {
        if (this.wonSide) continue;
        if (p.superSpeedTimer > 0) p.superSpeedTimer = Math.max(0, p.superSpeedTimer - subDt);

        p.x += p.vx * subDt;
        p.z += p.vz * subDt;
        // Subtle air-table glide damping
        const drag = Math.pow(0.96, subDt);
        p.vx *= drag;
        p.vz *= drag;

        // Side bumper collisions (uses dynamic currentHalfW for wide-arena power-up!)
        if (p.x - PUCK_RADIUS < -this.currentHalfW) {
          const impact = -p.vx;
          p.x = -this.currentHalfW + PUCK_RADIUS;
          if (p.vx < 0) p.vx = Math.abs(p.vx) * 0.96;
          if (this.canPlayHitSound(`${p.id}:wall_l`, impact)) {
            this.ctx.sound.playPuckHit(Math.min(0.8, impact / 22), -0.6);
          }
        } else if (p.x + PUCK_RADIUS > this.currentHalfW) {
          const impact = p.vx;
          p.x = this.currentHalfW - PUCK_RADIUS;
          if (p.vx > 0) p.vx = -Math.abs(p.vx) * 0.96;
          if (this.canPlayHitSound(`${p.id}:wall_r`, impact)) {
            this.ctx.sound.playPuckHit(Math.min(0.8, impact / 22), 0.6);
          }
        }

        // 4 Pinball Corner Bumpers: actively launch puck back out of corners!
        for (const cb of this.cornerBumpers) {
          const bx = cb.sx * (this.currentHalfW - 0.55);
          const bz = cb.sz * (TABLE_HALF_L - 0.55);
          const cdx = p.x - bx;
          const cdz = p.z - bz;
          const cdist = Math.hypot(cdx, cdz);
          const minD = PUCK_RADIUS + 1.15;
          if (cdist < minD && cdist > 0.001) {
            const nx = cdx / cdist;
            const nz = cdz / cdist;
            p.x = bx + nx * minD;
            p.z = bz + nz * minD;
            const kickSpd = Math.max(16.5, Math.hypot(p.vx, p.vz) * 1.15);
            p.vx = nx * kickSpd;
            p.vz = nz * kickSpd;
            if (this.canPlayHitSound(`${p.id}:corner_${cb.sx}_${cb.sz}`, kickSpd, 1.0)) {
              this.ctx.sound.playPuckHit(0.9, cb.sx * 0.65);
              this.ctx.addCameraShake(0.16, 0.12);
              this.ctx.spawnParticleBurst(new THREE.Vector3(bx + nx * 1.1, 0.35, bz + nz * 1.1), '#ffb800', 10, 6.5);
            }
          }
        }

        // Midfield Obstacle Bumper Pillars (when 'obstacles' Power-Up is active)
        if (this.obstaclesActive) {
          for (let oi = 0; oi < MIDFIELD_OBSTACLES.length; oi++) {
            const ob = MIDFIELD_OBSTACLES[oi];
            const odx = p.x - ob.x;
            const odz = p.z - ob.z;
            const odist = Math.hypot(odx, odz);
            const minD = PUCK_RADIUS + ob.r;
            if (odist < minD && odist > 0.001) {
              const nx = odx / odist;
              const nz = odz / odist;
              p.x = ob.x + nx * minD;
              p.z = ob.z + nz * minD;
              const spd = Math.max(13.5, Math.hypot(p.vx, p.vz) * 1.08);
              p.vx = nx * spd;
              p.vz = nz * spd;
              if (this.canPlayHitSound(`${p.id}:obs_${oi}`, spd, 1.0)) {
                this.ctx.sound.playPuckHit(0.85, THREE.MathUtils.clamp(ob.x / this.currentHalfW, -0.7, 0.7));
                this.ctx.spawnParticleBurst(new THREE.Vector3(ob.x + nx * ob.r, 0.4, ob.z + nz * ob.r), '#9d5cff', 8, 5.5);
              }
            }
          }
        }

        // End wall & Goal detection
        if (p.z - PUCK_RADIUS < -TABLE_HALF_L) {
          if (Math.abs(p.x) < this.northGoalHalfW) {
            scoredPucks.push({ id: p.id, scorer: 'south' });
            continue;
          }
          const impact = -p.vz;
          p.z = -TABLE_HALF_L + PUCK_RADIUS;
          if (p.vz < 0) p.vz = Math.abs(p.vz) * 0.96;
          if (this.canPlayHitSound(`${p.id}:wall_n`, impact)) {
            this.ctx.sound.playPuckHit(Math.min(0.8, impact / 22));
          }
        } else if (p.z + PUCK_RADIUS > TABLE_HALF_L) {
          if (Math.abs(p.x) < this.southGoalHalfW) {
            scoredPucks.push({ id: p.id, scorer: 'north' });
            continue;
          }
          const impact = p.vz;
          p.z = TABLE_HALF_L - PUCK_RADIUS;
          if (p.vz > 0) p.vz = -Math.abs(p.vz) * 0.96;
          if (this.canPlayHitSound(`${p.id}:wall_s`, impact)) {
            this.ctx.sound.playPuckHit(Math.min(0.8, impact / 22));
          }
        }

        // Mallet-Puck elastic collisions
        for (const m of this.mallets) {
          const dx = p.x - m.x;
          const dz = p.z - m.z;
          const dist = Math.hypot(dx, dz);
          const minDist = m.radius + PUCK_RADIUS;
          if (dist < minDist && dist > 0.0001) {
            const nx = dx / dist;
            const nz = dz / dist;
            p.x = m.x + nx * (minDist + 0.03);
            p.z = m.z + nz * (minDist + 0.03);

            const rvx = p.vx - m.vx;
            const rvz = p.vz - m.vz;
            const velAlongNormal = rvx * nx + rvz * nz;
            if (velAlongNormal < 0) {
              const impactSpeed = -velAlongNormal;
              const impulse = -1.85 * velAlongNormal;
              p.vx += impulse * nx + m.vx * 0.38;
              p.vz += impulse * nz + m.vz * 0.38;

              const maxSpd = p.superSpeedTimer > 0 ? 38 : 26;
              const spd = Math.hypot(p.vx, p.vz);
              if (spd > maxSpd) {
                p.vx = (p.vx / spd) * maxSpd;
                p.vz = (p.vz / spd) * maxSpd;
              }
              p.lastTouchSide = m.side;

              if (this.canPlayHitSound(`${p.id}:${m.id}`, impactSpeed, 1.8)) {
                this.ctx.sound.playPuckHit(
                  Math.min(1, spd / 22),
                  THREE.MathUtils.clamp(p.x / TABLE_HALF_W, -0.8, 0.8)
                );
                this.ctx.addCameraShake(Math.min(0.24, 0.09 + spd * 0.0055), 0.12);
                this.ctx.spawnParticleBurst(
                  new THREE.Vector3(p.x - nx * PUCK_RADIUS, 0.25, p.z - nz * PUCK_RADIUS),
                  m.side === 'south' ? '#00f0ff' : '#ff2e93',
                  9,
                  5.2
                );
              }
            }
          }
        }

        // Power-Up Orb pickup
        if (this.orb.active && Math.hypot(p.x - this.orb.x, p.z - this.orb.z) < PUCK_RADIUS + 0.95) {
          this.activatePowerUp(p);
        }
      }
    }

    // Handle goals
    for (const g of scoredPucks) {
      if (!this.pucks.has(g.id)) continue;
      this.removePuck(g.id);
      if (g.scorer === 'south') this.scoreSouth += 1;
      else this.scoreNorth += 1;

      this.ctx.sound.playGoalExplosion();
      this.ctx.addCameraShake(0.65, 0.4);
      this.ctx.spawnParticleBurst(
        new THREE.Vector3(0, 0.6, g.scorer === 'south' ? -TABLE_HALF_L : TABLE_HALF_L),
        g.scorer === 'south' ? '#00b4ff' : '#ff2e93',
        26,
        9.5
      );

      if (this.scoreSouth >= GOALS_TO_WIN || this.scoreNorth >= GOALS_TO_WIN) {
        this.finishMatch(g.scorer);
        break;
      }

      if (this.pucks.size === 0) {
        this.spawnPuck(0, g.scorer === 'south' ? -3.5 : 3.5, 0, 0);
      }
      this.banner = g.scorer === 'south' ? '⚡ TOR FÜR BLAU!' : '⚡ TOR FÜR MAGENTA!';
      this.bannerTimer = 1.6;
      this.renderHud();
    }

    for (const p of this.pucks.values()) {
      p.mesh.position.set(p.x, 0.14, p.z);
    }

    // Broadcast authoritative State (~45 Hz)
    this.netTimer += dt;
    if (this.netTimer >= NET_SYNC_INTERVAL) {
      this.netTimer = 0;
      const packet: AhStatePacket = {
        mallets: this.mallets.map((m) => ({ id: m.id, x: m.x, z: m.z, radius: m.radius })),
        pucks: Array.from(this.pucks.values()).map((p) => ({
          id: p.id,
          x: p.x,
          z: p.z,
          superSpeed: p.superSpeedTimer > 0,
        })),
        orb: {
          active: this.orb.active,
          kind: this.orb.kind,
          x: this.orb.x,
          z: this.orb.z,
        },
        southGoalHalfW: this.southGoalHalfW,
        northGoalHalfW: this.northGoalHalfW,
        currentHalfW: Math.round(this.currentHalfW * 100) / 100,
        obstaclesActive: this.obstaclesActive,
        scoreSouth: this.scoreSouth,
        scoreNorth: this.scoreNorth,
        wonSide: this.wonSide,
        banner: this.banner,
      };
      this.ctx.bridge.sendPacket(PKT_AH_STATE, packet);
    }
  }

  private finishMatch(winner: SideId): void {
    this.wonSide = winner;
    const scores: Record<string, number> = {};
    const winnerIds: string[] = [];
    for (const m of this.mallets) {
      if (m.isBot) continue;
      const isWin = m.side === winner;
      scores[m.id] = isWin ? 1400 : 500;
      if (isWin) winnerIds.push(m.id);
    }
    this.ctx.bridge.reportScore({
      gameId: this.id,
      scores,
      winnerIds,
      completed: true,
      meta: { scoreSouth: this.scoreSouth, scoreNorth: this.scoreNorth },
    });
    this.renderHud();
  }

  private stepClientSimulation(dt: number): void {
    const localInput = this.readLocalInput();
    this.netTimer += dt;
    if (this.netTimer >= NET_SYNC_INTERVAL) {
      this.netTimer = 0;
      this.ctx.bridge.sendPacket<AhInputPacket>(PKT_AH_INPUT, localInput);
    }

    const localId = this.ctx.bridge.getLocalPlayer().id;
    const t = smoothNetLerp(dt, 0.30);
    for (const m of this.mallets) {
      if (m.id === localId && !this.wonSide && localInput.usePointer) {
        // Zero-lag client-side prediction: stick local mallet directly to mouse!
        const dx = localInput.targetX - m.x;
        const dz = localInput.targetZ - m.z;
        const dist = Math.hypot(dx, dz);
        const maxStep = 48 * dt;
        if (dist <= maxStep) {
          m.x = localInput.targetX;
          m.z = localInput.targetZ;
        } else {
          m.x += (dx / dist) * maxStep;
          m.z += (dz / dist) * maxStep;
        }
        m.x = THREE.MathUtils.clamp(m.x, -this.currentHalfW + m.radius, this.currentHalfW - m.radius);
        if (m.side === 'south') {
          m.z = THREE.MathUtils.clamp(m.z, m.radius + 0.2, TABLE_HALF_L - m.radius);
        } else {
          m.z = THREE.MathUtils.clamp(m.z, -TABLE_HALF_L + m.radius, -m.radius - 0.2);
        }
      } else {
        m.x = THREE.MathUtils.lerp(m.x, m.targetX, t);
        m.z = THREE.MathUtils.lerp(m.z, m.targetZ, t);
      }
      m.mesh.position.set(m.x, 0, m.z);
    }
    for (const p of this.pucks.values()) {
      p.x = THREE.MathUtils.lerp(p.x, p.targetX, t);
      p.z = THREE.MathUtils.lerp(p.z, p.targetZ, t);
      p.mesh.position.set(p.x, 0.14, p.z);
    }
  }

  public update(dt: number): void {
    this.elapsed += dt;
    if (this.ctx.bridge.isHost()) {
      this.stepHostSimulation(dt);
    } else {
      this.stepClientSimulation(dt);
    }

    // Visual polish: dynamic wide-arena walls, corner bumpers, midfield obstacles, mallets & pucks
    if (this.sideWalls.length === 2) {
      this.sideWalls[0].position.x = -(this.currentHalfW + 0.3);
      this.sideWalls[1].position.x = this.currentHalfW + 0.3;
    }
    for (const cb of this.cornerBumpers) {
      cb.mesh.position.x = cb.sx * (this.currentHalfW - 0.55);
    }
    for (const om of this.obstacleMeshes) {
      om.visible = this.obstaclesActive;
      if (this.obstaclesActive) {
        om.rotation.y += dt * 2.2;
      }
    }
    if (this.tableSurfaceMesh) {
      this.tableSurfaceMesh.scale.x = this.currentHalfW / TABLE_HALF_W;
    }

    // Visual polish: scale giant mallets, mini-goal bars, glowing power-up orb & super-speed pucks
    for (const m of this.mallets) {
      const s = m.radius / MALLET_BASE_R;
      m.bodyDisc.scale.set(s, 1, s);
    }
    this.southGoalBar.scale.x = this.southGoalHalfW / DEFAULT_GOAL_HALF_W;
    this.northGoalBar.scale.x = this.northGoalHalfW / DEFAULT_GOAL_HALF_W;

    if (this.orb.active) {
      this.orb.mesh.rotation.y += dt * 2.5;
      this.orb.mesh.position.y = 0.85 + Math.sin(this.elapsed * 4.0) * 0.18;
    }

    for (const p of this.pucks.values()) {
      p.mat.emissive.set(p.superSpeedTimer > 0 ? '#ff2e93' : '#00ff9d');
      p.mat.emissiveIntensity = p.superSpeedTimer > 0 ? 2.2 : 1.3;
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
      const sEl = this.ctx.uiContainer.querySelector('[data-ah-south]');
      const nEl = this.ctx.uiContainer.querySelector('[data-ah-north]');
      if (sEl) sEl.textContent = String(this.scoreSouth);
      if (nEl) nEl.textContent = String(this.scoreNorth);
    }
  }

  private renderHud(): void {
    const isHost = this.ctx.bridge.isHost();

    this.ctx.uiContainer.innerHTML = `
      <div class="ta-game-hud">
        <div class="ta-gt-stats">
          <div class="ta-stat-box ta-role-box is-pilot">
            <span class="ta-stat-label">Team Blau</span>
            <strong data-ah-south>${this.scoreSouth}</strong>
          </div>
          <div class="ta-stat-box">
            <span class="ta-stat-label">Ziel</span>
            <strong>${GOALS_TO_WIN} Tore</strong>
          </div>
          <div class="ta-stat-box" style="border-color:rgba(255,46,147,0.5)">
            <span class="ta-stat-label">Team Magenta</span>
            <strong style="color:#ff7ab8" data-ah-north>${this.scoreNorth}</strong>
          </div>
        </div>

        ${this.banner ? `<div class="ta-gt-banner">${this.banner}</div>` : ''}

        ${
          this.wonSide
            ? `
          <div class="ta-victory-modal">
            <div class="ta-victory-card">
              <span class="ta-victory-eyebrow">AIR HOCKEY FINALE</span>
              <h2>${this.wonSide === 'south' ? 'Team Blau gewinnt!' : 'Team Magenta gewinnt!'}</h2>
              <div class="ta-victory-metrics">
                <div><span>Blau</span><strong>${this.scoreSouth}</strong></div>
                <div><span>Magenta</span><strong>${this.scoreNorth}</strong></div>
                <div><span>Pucks</span><strong>${this.pucks.size}</strong></div>
              </div>
              <div class="ta-victory-actions">
                ${
                  isHost
                    ? `
                  <button class="ta-btn ta-btn-primary" data-ah-restart>Revanche</button>
                  <button class="ta-btn ta-btn-ghost" data-ah-lobby>Zurück zur Lobby</button>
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
          <div class="ta-key-group"><kbd>Maus</kbd> oder <kbd>WASD</kbd> Schläger steuern</div>
          <div class="ta-dev-tip">Triff die leuchtenden Power-Up-Orbs für Multiball, Riesen-Schläger & Mini-Tor!</div>
        </div>
      </div>
    `;

    this.ctx.uiContainer.querySelector('[data-ah-restart]')?.addEventListener('click', () => this.restartMatch());
    this.ctx.uiContainer.querySelector('[data-ah-lobby]')?.addEventListener('click', () => this.ctx.returnToLobby());
  }

  public destroy(): void {
    this.ctx.renderer.domElement.removeEventListener('pointermove', this.boundPointerMove);
    this.unsubPacket?.();
    this.unsubSession?.();
    this.mallets = [];
    this.malletMap.clear();
    this.pucks.clear();
    this.remoteInputs.clear();
  }
}

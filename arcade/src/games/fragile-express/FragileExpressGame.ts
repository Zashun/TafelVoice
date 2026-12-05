import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { IMinigame, MinigameContext } from '../../core/GameManager';
import {
  defaultAppearanceForColor,
  defaultCosmetics,
  smoothNetLerp,
  type AvatarAppearance,
  type EquippedCosmetics,
  type NetworkPacket,
} from '../../core/HostBridge';
import { animateAvatarRig, buildAvatarRig, type AvatarRig } from '../../core/AvatarBuilder';
import {
  clearPhysicsWorld,
  createNameplateSprite,
  createStarfield,
  disposeObject3D,
} from '../../core/ProceduralUtils';

interface StagePadDef {
  pos: [number, number, number];
  size: [number, number, number];
  color: string;
  isMoving?: boolean;
  moveAmp?: number;
  moveSpeed?: number;
  isCrumbling?: boolean;
  crumbleDelay?: number;
  isGoal?: boolean;
}

interface CrumblePadRuntime {
  def: StagePadDef;
  mesh: THREE.Group;
  deckMat: THREE.MeshStandardMaterial;
  body: RAPIER.RigidBody | null;
  collider: RAPIER.Collider | null;
  state: 'solid' | 'shaking' | 'gone';
  timer: number;
}

interface PendulumDef {
  pivot: [number, number, number];
  length: number;
  bobRadius: number;
  maxAngle: number;
  speed: number;
  phase: number;
}

type CargoKind = 'cake' | 'crystals' | 'plasma-orb' | 'burger';

interface StageDef {
  stageNumber: number;
  title: string;
  cargoKind: CargoKind;
  cargoLabel: string;
  pads: StagePadDef[];
  pendulums: PendulumDef[];
}

interface CarrierPlayer {
  id: string;
  name: string;
  isBot: boolean;
  isHost: boolean;
  sideOffset: THREE.Vector3;
  gripLeftLocal: THREE.Vector3;
  gripRightLocal: THREE.Vector3;
  pos: THREE.Vector3;
  prevPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  velY: number;
  grounded: boolean;
  rotY: number;
  targetRotY: number;
  jumpCooldown: number;
  lastJumpSeq: number;
  rig: AvatarRig;
  armLeftMesh: THREE.Mesh;
  armRightMesh: THREE.Mesh;
  handLeftMesh: THREE.Mesh;
  handRightMesh: THREE.Mesh;
}

interface CargoPiece {
  body: RAPIER.RigidBody | null;
  mesh: THREE.Object3D;
  targetPos: THREE.Vector3;
  targetQuat: THREE.Quaternion;
  offsetY: number;
}

interface PendulumRuntime {
  def: PendulumDef;
  pivotGroup: THREE.Group;
  bobMesh: THREE.Mesh;
  body: RAPIER.RigidBody | null;
}

interface FeInputPacket {
  moveX: number;
  moveZ: number;
  jumpSeq: number;
}

interface FeStatePacket {
  stageIdx: number;
  carrier: {
    px: number;
    py: number;
    pz: number;
    qx: number;
    qy: number;
    qz: number;
    qw: number;
  };
  cargo: Array<{
    px: number;
    py: number;
    pz: number;
    qx: number;
    qy: number;
    qz: number;
    qw: number;
  }>;
  players: Array<{
    id: string;
    px: number;
    py: number;
    pz: number;
    rotY: number;
  }>;
  movingOffsets: number[];
  pendulumAngles: number[];
  crumbleStates?: Array<{ s: number; r: number }>;
  breaks: number;
  elapsed: number;
  won: boolean;
  score: number;
  banner: string;
}

interface FeStageRewardPacket {
  stageNumber: number;
  coins: number;
}

const PKT_FE_INPUT = 'FE_INPUT';
const PKT_FE_STATE = 'FE_STATE';
const PKT_FE_STAGE_REWARD = 'FE_STAGE_REWARD';
const PKT_FE_RESTART = 'FE_RESTART';

const NET_SYNC_INTERVAL = 1 / 25;
const CARRIER_HALF_W = 1.9;
const CARRIER_HALF_D = 1.9;
const CARRIER_HOLD_OFFSET_Y = 1.28;
const PLAYER_SPEED = 5.8;
const PLAYER_JUMP_VEL = 9.6;
const PLAYER_GRAVITY = -22;

const STAGES: StageDef[] = [
  {
    stageNumber: 1,
    title: 'Stage 1 · Konditorei-Express',
    cargoKind: 'cake',
    cargoLabel: 'Hochzeitstorte',
    pads: [
      { pos: [0, 0, 10], size: [11, 1.0, 9], color: '#00f0ff' },
      { pos: [0, 0.35, -1.5], size: [6.2, 0.9, 10.5], color: '#4da6ff' },
      { pos: [0, 0.75, -13.0], size: [4.8, 0.9, 10.0], color: '#9d5cff' },
      { pos: [0, 0.85, -24.5], size: [11, 1.0, 9.5], color: '#00ff9d', isGoal: true },
    ],
    pendulums: [],
  },
  {
    stageNumber: 2,
    title: 'Stage 2 · Kristall-Balance',
    cargoKind: 'crystals',
    cargoLabel: 'Kristall-Turm',
    pads: [
      { pos: [0, 0, 10], size: [11, 1.0, 9], color: '#00f0ff' },
      { pos: [0, 0.15, -1.5], size: [4.6, 0.9, 10.5], color: '#9d5cff' },
      { pos: [0, 0.35, -13.5], size: [7.2, 0.9, 10.5], color: '#ff2e93', isMoving: true, moveAmp: 2.6, moveSpeed: 0.85 },
      { pos: [0, 0.55, -25.0], size: [7.0, 0.9, 9.5], color: '#ffb800', isCrumbling: true, crumbleDelay: 2.8 },
      { pos: [0, 0.65, -36.0], size: [11, 1.0, 9.5], color: '#00ff9d', isGoal: true },
    ],
    pendulums: [],
  },
  {
    stageNumber: 3,
    title: 'Stage 3 · Zeitdruck-Passage',
    cargoKind: 'plasma-orb',
    cargoLabel: 'Instabiler Plasma-Kern',
    pads: [
      { pos: [0, 0, 10], size: [11, 1.0, 9], color: '#00f0ff' },
      { pos: [0, 0.25, -1.8], size: [7.2, 0.9, 9.5], color: '#ffb800', isCrumbling: true, crumbleDelay: 2.6 },
      { pos: [0, 0.45, -13.5], size: [6.8, 0.9, 10.5], color: '#ff2e93', isMoving: true, moveAmp: 2.4, moveSpeed: 0.95 },
      { pos: [0, 0.60, -25.2], size: [7.0, 0.9, 9.5], color: '#ffb800', isCrumbling: true, crumbleDelay: 2.6 },
      { pos: [0, 0.75, -36.5], size: [11, 1.0, 9.5], color: '#00ff9d', isGoal: true },
    ],
    pendulums: [
      { pivot: [0, 7.8, -13.5], length: 5.2, bobRadius: 0.85, maxAngle: 0.62, speed: 1.35, phase: 0 },
    ],
  },
  {
    stageNumber: 4,
    title: 'Stage 4 · Gourmet-Finale',
    cargoKind: 'burger',
    cargoLabel: 'Riesen-Stapel-Burger',
    pads: [
      { pos: [0, 0, 10], size: [11, 1.0, 9], color: '#00f0ff' },
      { pos: [0, 0.30, -2.0], size: [7.0, 0.9, 10.5], color: '#ff2e93', isMoving: true, moveAmp: 2.8, moveSpeed: 1.0 },
      { pos: [0, 0.50, -13.8], size: [4.6, 0.9, 10.5], color: '#9d5cff' },
      { pos: [0, 0.65, -25.5], size: [6.8, 0.9, 9.5], color: '#ffb800', isCrumbling: true, crumbleDelay: 2.5 },
      { pos: [0, 0.85, -36.8], size: [11, 1.0, 10.0], color: '#00ff9d', isGoal: true },
    ],
    pendulums: [
      { pivot: [0, 7.8, -13.8], length: 5.2, bobRadius: 0.85, maxAngle: 0.65, speed: 1.45, phase: 0 },
    ],
  },
];

export class FragileExpressGame implements IMinigame {
  public readonly id = 'fragile-express';
  public readonly title = 'Fragile Express';

  private ctx!: MinigameContext;
  private world: RAPIER.World | null = null;
  private stageRoot = new THREE.Group();

  private stageIdx = 0;
  private stageTransitionTimer = 0;

  private carrierBody: RAPIER.RigidBody | null = null;
  private carrierMesh: THREE.Group | null = null;
  private carrierTargetPos = new THREE.Vector3(0, 1.8, 10);
  private carrierTargetQuat = new THREE.Quaternion();
  private carrierSmoothPos = new THREE.Vector3(0, 1.8, 10);
  private carrierSmoothRoll = 0;
  private carrierSmoothPitch = 0;

  private movingPads: Array<{ def: StagePadDef; mesh: THREE.Group; body: RAPIER.RigidBody | null }> = [];
  private crumblePads: CrumblePadRuntime[] = [];
  private pendulums: PendulumRuntime[] = [];
  private windParticles: THREE.Mesh[] = [];
  private goalRing: THREE.Mesh | null = null;
  private starfield: THREE.Points | null = null;

  private cargoPieces: CargoPiece[] = [];
  private players: CarrierPlayer[] = [];
  private playerMap = new Map<string, CarrierPlayer>();
  private remoteInputs = new Map<string, FeInputPacket>();

  private unsubPacket: (() => void) | null = null;
  private unsubSession: (() => void) | null = null;

  private elapsed = 0;
  private breaks = 0;
  private goalHold = 0;
  private won = false;
  private finalScore = 0;
  private banner = '';
  private bannerTimer = 0;

  private physicsAcc = 0;
  private netTimer = 0;
  private hudTimer = 0;
  private rumbleTimer = 0;
  private prevSpaceDown = false;
  private localJumpSeq = 0;
  private prevSentJumpSeq = 0;
  private hasSynced = false;

  private camLook = new THREE.Vector3(0, 1.8, 10);
  private tmpShoulder = new THREE.Vector3();
  private tmpGripWorld = new THREE.Vector3();
  private tmpArmDir = new THREE.Vector3();
  private upAxis = new THREE.Vector3(0, 1, 0);

  public init(context: MinigameContext): void {
    this.ctx = context;
    this.world = null;
    this.stageIdx = 0;
    this.stageTransitionTimer = 0;
    this.elapsed = 0;
    this.breaks = 0;
    this.goalHold = 0;
    this.won = false;
    this.finalScore = 0;
    this.banner = '';
    this.bannerTimer = 0;
    this.physicsAcc = 0;
    this.netTimer = 0;
    this.hudTimer = 0;
    this.prevSpaceDown = false;
    this.localJumpSeq = 0;
    this.prevSentJumpSeq = 0;
    this.hasSynced = false;
    this.remoteInputs.clear();

    this.setupLightingAndBackdrop();
    this.stageRoot = new THREE.Group();
    this.ctx.scene.add(this.stageRoot);

    this.loadStage(0);
    this.renderHud();

    this.unsubPacket = this.ctx.bridge.onPacket((p) => this.handlePacket(p));
    this.unsubSession = this.ctx.bridge.onSessionChange(() => {
      this.rebuildPlayersForSession();
    });
  }

  private setupLightingAndBackdrop(): void {
    const { scene, camera } = this.ctx;
    scene.background = new THREE.Color('#070b1a');
    scene.fog = new THREE.FogExp2('#070b1a', 0.011);

    camera.position.set(0, 12.5, 22);
    camera.lookAt(0, 1.5, 10);

    scene.add(new THREE.HemisphereLight('#b5f0ff', '#21123d', 0.95));
    const dir = new THREE.DirectionalLight('#fff5e4', 1.45);
    dir.position.set(16, 28, 14);
    dir.castShadow = true;
    dir.shadow.mapSize.set(1024, 1024);
    const d = 34;
    dir.shadow.camera.left = -d;
    dir.shadow.camera.right = d;
    dir.shadow.camera.top = d;
    dir.shadow.camera.bottom = -d;
    scene.add(dir);

    this.starfield = createStarfield(1000, 180);
    scene.add(this.starfield);
  }

  private clearStageContents(): void {
    while (this.stageRoot.children.length > 0) {
      const child = this.stageRoot.children[0];
      this.stageRoot.remove(child);
      disposeObject3D(child);
    }
    if (this.world) {
      clearPhysicsWorld(this.world);
      this.world = null;
    }
    this.carrierBody = null;
    this.carrierMesh = null;
    this.movingPads = [];
    this.crumblePads = [];
    this.pendulums = [];
    this.windParticles = [];
    this.goalRing = null;
    this.cargoPieces = [];
    this.players = [];
    this.playerMap.clear();
  }

  private loadStage(index: number): void {
    this.clearStageContents();
    this.stageIdx = THREE.MathUtils.clamp(index, 0, STAGES.length - 1);
    this.goalHold = 0;
    this.hasSynced = false;

    const stage = STAGES[this.stageIdx];

    // Only Host creates Rapier3D physics world (120 Hz substeps for rock-solid stacking!)
    if (this.ctx.bridge.isHost()) {
      this.world = new RAPIER.World({ x: 0, y: -14.5, z: 0 });
      this.world.timestep = 1 / 120;
    }

    // Build stage pads
    for (const pad of stage.pads) {
      const [px, py, pz] = pad.pos;
      const [sx, sy, sz] = pad.size;

      let body: RAPIER.RigidBody | null = null;
      let collider: RAPIER.Collider | null = null;
      if (this.world) {
        const desc = pad.isMoving
          ? RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(px, py, pz)
          : RAPIER.RigidBodyDesc.fixed().setTranslation(px, py, pz);
        body = this.world.createRigidBody(desc);
        collider = this.world.createCollider(
          RAPIER.ColliderDesc.cuboid(sx / 2, sy / 2, sz / 2)
            .setFriction(1.2)
            .setRestitution(0.01),
          body
        );
      }

      const group = new THREE.Group();
      group.position.set(px, py, pz);

      const deckGeo = new THREE.BoxGeometry(sx, sy, sz);
      const deckMat = new THREE.MeshStandardMaterial({
        color: '#131d3b',
        roughness: 0.45,
        metalness: 0.55,
        flatShading: true,
      });
      const deck = new THREE.Mesh(deckGeo, deckMat);
      deck.receiveShadow = true;
      deck.castShadow = true;
      group.add(deck);

      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(deckGeo),
        new THREE.LineBasicMaterial({ color: pad.color })
      );
      edges.scale.set(1.003, 1.01, 1.003);
      group.add(edges);

      if (pad.isCrumbling) {
        deckMat.emissive.set('#ffb800');
        deckMat.emissiveIntensity = 0.16;
        this.crumblePads.push({
          def: pad,
          mesh: group,
          deckMat,
          body,
          collider,
          state: 'solid',
          timer: 0,
        });
      }

      if (pad.isGoal) {
        const gMat = new THREE.MeshStandardMaterial({
          color: '#00ff9d',
          emissive: '#00ff9d',
          emissiveIntensity: 1.6,
        });
        this.goalRing = new THREE.Mesh(new THREE.TorusGeometry(3.2, 0.14, 10, 42), gMat);
        this.goalRing.position.set(0, sy / 2 + 2.8, 0);
        group.add(this.goalRing);

        const light = new THREE.PointLight('#00ff9d', 3.2, 22, 1.5);
        light.position.set(0, sy / 2 + 3.2, 0);
        group.add(light);
      }

      if (pad.isMoving) {
        this.movingPads.push({ def: pad, mesh: group, body });
      }
      this.stageRoot.add(group);
    }

    // Build swinging pendulum obstacles
    for (const pDef of stage.pendulums) {
      const pivotGroup = new THREE.Group();
      pivotGroup.position.set(pDef.pivot[0], pDef.pivot[1], pDef.pivot[2]);

      const rod = new THREE.Mesh(
        new THREE.CylinderGeometry(0.08, 0.08, pDef.length, 6),
        new THREE.MeshStandardMaterial({ color: '#4d5c85', metalness: 0.7, roughness: 0.3 })
      );
      rod.position.y = -pDef.length / 2;
      pivotGroup.add(rod);

      const bobMesh = new THREE.Mesh(
        new THREE.IcosahedronGeometry(pDef.bobRadius, 1),
        new THREE.MeshStandardMaterial({
          color: '#ff2e63',
          emissive: '#ff2e63',
          emissiveIntensity: 0.9,
          flatShading: true,
        })
      );
      bobMesh.position.y = -pDef.length;
      bobMesh.castShadow = true;
      pivotGroup.add(bobMesh);
      this.stageRoot.add(pivotGroup);

      let pBody: RAPIER.RigidBody | null = null;
      if (this.world) {
        pBody = this.world.createRigidBody(
          RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(
            pDef.pivot[0],
            pDef.pivot[1] - pDef.length,
            pDef.pivot[2]
          )
        );
        this.world.createCollider(
          RAPIER.ColliderDesc.ball(pDef.bobRadius).setRestitution(0.4),
          pBody
        );
      }
      this.pendulums.push({ def: pDef, pivotGroup, bobMesh, body: pBody });
    }

    this.buildCarrierAndCargo(stage);
    this.spawnPlayers();
    this.renderHud();
  }

  private getStageSpawnOrigin(): THREE.Vector3 {
    const startPad = STAGES[this.stageIdx].pads[0];
    return new THREE.Vector3(
      startPad.pos[0],
      startPad.pos[1] + startPad.size[1] / 2,
      startPad.pos[2]
    );
  }

  private buildCarrierAndCargo(stage: StageDef): void {
    const spawn = this.getStageSpawnOrigin();
    const startY = spawn.y + CARRIER_HOLD_OFFSET_Y;

    this.carrierMesh = new THREE.Group();
    this.carrierMesh.position.set(spawn.x, startY, spawn.z);

    const trayGeo = new THREE.BoxGeometry(CARRIER_HALF_W * 2, 0.28, CARRIER_HALF_D * 2);
    const trayMat = new THREE.MeshStandardMaterial({
      color: '#1e2c54',
      emissive: '#ffb800',
      emissiveIntensity: 0.18,
      roughness: 0.42,
      metalness: 0.65,
      flatShading: true,
    });
    const tray = new THREE.Mesh(trayGeo, trayMat);
    tray.castShadow = true;
    tray.receiveShadow = true;
    this.carrierMesh.add(tray);

    const rim = new THREE.LineSegments(
      new THREE.EdgesGeometry(trayGeo),
      new THREE.LineBasicMaterial({ color: '#ffb800' })
    );
    rim.scale.set(1.005, 1.03, 1.005);
    this.carrierMesh.add(rim);

    this.carrierSmoothPos.set(spawn.x, startY, spawn.z);
    this.carrierSmoothRoll = 0;
    this.carrierSmoothPitch = 0;

    if (this.world) {
      // Deterministic Rapier kinematicPositionBased carrier (zero spring jitter, rock-solid friction!)
      this.carrierBody = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(spawn.x, startY, spawn.z)
      );
      this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(CARRIER_HALF_W, 0.14, CARRIER_HALF_D)
          .setFriction(1.2)
          .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Max)
          .setRestitution(0.01),
        this.carrierBody
      );

      // Stage 3: add shallow retaining bowl walls around the carrier for the rolling plasma orb!
      if (stage.cargoKind === 'plasma-orb') {
        const wallH = 0.22;
        const wallT = 0.14;
        const bowlMat = new THREE.MeshStandardMaterial({
          color: '#00f0ff',
          emissive: '#00f0ff',
          emissiveIntensity: 0.65,
          transparent: true,
          opacity: 0.75,
        });

        const wallSpecs: Array<{ pos: [number, number, number]; size: [number, number, number] }> = [
          { pos: [0, 0.22, -CARRIER_HALF_D + 0.15], size: [CARRIER_HALF_W * 1.9, wallH, wallT] },
          { pos: [0, 0.22, CARRIER_HALF_D - 0.15], size: [CARRIER_HALF_W * 1.9, wallH, wallT] },
          { pos: [-CARRIER_HALF_W + 0.15, 0.22, 0], size: [wallT, wallH, CARRIER_HALF_D * 1.9] },
          { pos: [CARRIER_HALF_W - 0.15, 0.22, 0], size: [wallT, wallH, CARRIER_HALF_D * 1.9] },
        ];
        for (const ws of wallSpecs) {
          this.world.createCollider(
            RAPIER.ColliderDesc.cuboid(ws.size[0] / 2, ws.size[1] / 2, ws.size[2] / 2)
              .setTranslation(ws.pos[0], ws.pos[1], ws.pos[2])
              .setFriction(1.0)
              .setRestitution(0.05),
            this.carrierBody
          );
          const wMesh = new THREE.Mesh(
            new THREE.BoxGeometry(ws.size[0], ws.size[1], ws.size[2]),
            bowlMat
          );
          wMesh.position.set(ws.pos[0], ws.pos[1], ws.pos[2]);
          this.carrierMesh.add(wMesh);
        }
      }
    } else if (stage.cargoKind === 'plasma-orb') {
      // Visual-only shallow bowl on Clients
      const bowlMat = new THREE.MeshStandardMaterial({
        color: '#00f0ff',
        emissive: '#00f0ff',
        emissiveIntensity: 0.65,
        transparent: true,
        opacity: 0.75,
      });
      const wallSpecs: Array<{ pos: [number, number, number]; size: [number, number, number] }> = [
        { pos: [0, 0.22, -CARRIER_HALF_D + 0.15], size: [CARRIER_HALF_W * 1.9, 0.22, 0.14] },
        { pos: [0, 0.22, CARRIER_HALF_D - 0.15], size: [CARRIER_HALF_W * 1.9, 0.22, 0.14] },
        { pos: [-CARRIER_HALF_W + 0.15, 0.22, 0], size: [0.14, 0.22, CARRIER_HALF_D * 1.9] },
        { pos: [CARRIER_HALF_W - 0.15, 0.22, 0], size: [0.14, 0.22, CARRIER_HALF_D * 1.9] },
      ];
      for (const ws of wallSpecs) {
        const wMesh = new THREE.Mesh(
          new THREE.BoxGeometry(ws.size[0], ws.size[1], ws.size[2]),
          bowlMat
        );
        wMesh.position.set(ws.pos[0], ws.pos[1], ws.pos[2]);
        this.carrierMesh.add(wMesh);
      }
    }

    this.stageRoot.add(this.carrierMesh);
    this.buildCargoForStage(stage.cargoKind, spawn.x, startY, spawn.z);
  }

  private buildCargoForStage(kind: CargoKind, sx: number, baseY: number, sz: number): void {
    this.cargoPieces = [];

    if (kind === 'cake') {
      // Stage 1: Multi-tier Wedding Cake (wide base, moderate difficulty)
      const tiers = [
        { r: 1.15, h: 0.68, mass: 1.4, color: '#fff4e6', emissive: '#ff85a2', y: 0.5 },
        { r: 0.85, h: 0.6, mass: 1.0, color: '#ffd6e0', emissive: '#ff2e93', y: 1.14 },
        { r: 0.55, h: 0.52, mass: 0.65, color: '#ffffff', emissive: '#ffb800', y: 1.7 },
      ];
      for (const t of tiers) {
        this.addCylinderCargo(sx, baseY + t.y, sz, t.r, t.h, t.mass, t.color, t.emissive, t.y);
      }
    } else if (kind === 'crystals') {
      // Stage 2: Compact, wider-base Crystal Tower (low center of mass, stable on gentle curves)
      const tiers = [
        { r: 1.05, h: 0.56, mass: 2.2, color: '#7b3fe4', emissive: '#9d5cff', y: 0.42 },
        { r: 0.88, h: 0.54, mass: 1.35, color: '#4da6ff', emissive: '#00f0ff', y: 0.98 },
        { r: 0.70, h: 0.50, mass: 0.85, color: '#00f0ff', emissive: '#00ff9d', y: 1.50 },
        { r: 0.52, h: 0.46, mass: 0.45, color: '#e6faff', emissive: '#00f0ff', y: 1.98 },
      ];
      for (const t of tiers) {
        this.addCylinderCargo(sx, baseY + t.y, sz, t.r, t.h, t.mass, t.color, t.emissive, t.y, 6);
      }
    } else if (kind === 'plasma-orb') {
      // Stage 3: Stabilized Plasma Orb inside the retaining dish!
      const r = 0.72;
      const offsetY = 0.88;
      const mesh = new THREE.Mesh(
        new THREE.IcosahedronGeometry(r, 2),
        new THREE.MeshStandardMaterial({
          color: '#ff2e93',
          emissive: '#ff2e93',
          emissiveIntensity: 1.25,
          roughness: 0.15,
          metalness: 0.4,
          flatShading: true,
        })
      );
      mesh.castShadow = true;
      mesh.position.set(sx, baseY + offsetY, sz);
      this.stageRoot.add(mesh);

      let body: RAPIER.RigidBody | null = null;
      if (this.world) {
        body = this.world.createRigidBody(
          RAPIER.RigidBodyDesc.dynamic()
            .setTranslation(sx, baseY + offsetY, sz)
            .setLinearDamping(0.45)
            .setAngularDamping(0.88)
            .setCanSleep(false)
        );
        this.world.createCollider(
          RAPIER.ColliderDesc.ball(r)
            .setMass(2.0)
            .setFriction(1.2)
            .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Max)
            .setRestitution(0.01),
          body
        );
      }
      this.cargoPieces.push({
        body,
        mesh,
        targetPos: new THREE.Vector3(sx, baseY + offsetY, sz),
        targetQuat: new THREE.Quaternion(),
        offsetY,
      });
    } else if (kind === 'burger') {
      // Stage 4: Compact, wide-base Giant Stacked Burger (heavier lower layers, low CoM)
      const layers = [
        { r: 1.28, h: 0.28, mass: 2.2, color: '#e6a15c', emissive: '#995511', y: 0.28 }, // Bottom bun
        { r: 1.22, h: 0.26, mass: 1.5, color: '#5c2c16', emissive: '#381508', y: 0.56 }, // Patty
        { r: 1.24, h: 0.14, mass: 0.75, color: '#ffd000', emissive: '#ffaa00', y: 0.76 }, // Cheese
        { r: 1.18, h: 0.16, mass: 0.65, color: '#38d968', emissive: '#00ff66', y: 0.92 }, // Lettuce
        { r: 1.12, h: 0.34, mass: 0.6, color: '#f0ad65', emissive: '#aa6622', y: 1.18 }, // Top bun
      ];
      for (const l of layers) {
        this.addCylinderCargo(sx, baseY + l.y, sz, l.r, l.h, l.mass, l.color, l.emissive, l.y, 12);
      }
    }
  }

  private addCylinderCargo(
    x: number,
    y: number,
    z: number,
    radius: number,
    height: number,
    mass: number,
    color: string,
    emissive: string,
    offsetY: number,
    radialSegments = 10
  ): void {
    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 0.95, radius, height, radialSegments),
      new THREE.MeshStandardMaterial({
        color,
        emissive,
        emissiveIntensity: 0.35,
        roughness: 0.35,
        metalness: 0.25,
        flatShading: true,
      })
    );
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.position.set(x, y, z);
    this.stageRoot.add(mesh);

    let body: RAPIER.RigidBody | null = null;
    if (this.world) {
      body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(x, y, z)
          .setLinearDamping(0.35)
          .setAngularDamping(0.9)
          .setCanSleep(false)
      );
      this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(radius * 0.94, height / 2, radius * 0.94)
          .setMass(mass)
          .setFriction(1.2)
          .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Max)
          .setRestitution(0.01),
        body
      );
    }

    this.cargoPieces.push({
      body,
      mesh,
      targetPos: new THREE.Vector3(x, y, z),
      targetQuat: new THREE.Quaternion(),
      offsetY,
    });
  }

  private spawnPlayers(): void {
    const rawPlayers = this.ctx.bridge.getPlayers().slice(0, 4);
    const roster: Array<{
      id: string;
      name: string;
      isBot: boolean;
      isHost: boolean;
      appearance: AvatarAppearance;
      cosmetics: EquippedCosmetics;
      avatarUrl?: string;
    }> = rawPlayers.map((p) => ({
      id: p.id,
      name: p.name,
      isBot: false,
      isHost: Boolean(p.isHost),
      appearance: p.appearance,
      cosmetics: p.cosmetics,
      avatarUrl: p.avatarUrl,
    }));

    if (roster.length === 1) {
      roster.push({
        id: '__fe_bot__',
        name: 'Trage-Bot',
        isBot: true,
        isHost: false,
        appearance: defaultAppearanceForColor('#ff2e93'),
        cosmetics: defaultCosmetics(),
      });
    }

    // Two offset grip points per player along their side of the carrier (NO ropes, stable 2-hand grip!)
    const gripSpan = 1.15;
    const slotDefs: Array<{
      sideOffset: THREE.Vector3;
      gripLeft: THREE.Vector3;
      gripRight: THREE.Vector3;
      rotY: number;
    }> =
      roster.length === 2
        ? [
            {
              sideOffset: new THREE.Vector3(-CARRIER_HALF_W - 0.85, 0, 0),
              gripLeft: new THREE.Vector3(-CARRIER_HALF_W, 0, -gripSpan),
              gripRight: new THREE.Vector3(-CARRIER_HALF_W, 0, gripSpan),
              rotY: Math.PI / 2,
            },
            {
              sideOffset: new THREE.Vector3(CARRIER_HALF_W + 0.85, 0, 0),
              gripLeft: new THREE.Vector3(CARRIER_HALF_W, 0, gripSpan),
              gripRight: new THREE.Vector3(CARRIER_HALF_W, 0, -gripSpan),
              rotY: -Math.PI / 2,
            },
          ]
        : [
            {
              sideOffset: new THREE.Vector3(-CARRIER_HALF_W - 0.85, 0, 0),
              gripLeft: new THREE.Vector3(-CARRIER_HALF_W, 0, -gripSpan),
              gripRight: new THREE.Vector3(-CARRIER_HALF_W, 0, gripSpan),
              rotY: Math.PI / 2,
            },
            {
              sideOffset: new THREE.Vector3(CARRIER_HALF_W + 0.85, 0, 0),
              gripLeft: new THREE.Vector3(CARRIER_HALF_W, 0, gripSpan),
              gripRight: new THREE.Vector3(CARRIER_HALF_W, 0, -gripSpan),
              rotY: -Math.PI / 2,
            },
            {
              sideOffset: new THREE.Vector3(0, 0, CARRIER_HALF_D + 0.85),
              gripLeft: new THREE.Vector3(-gripSpan, 0, CARRIER_HALF_D),
              gripRight: new THREE.Vector3(gripSpan, 0, CARRIER_HALF_D),
              rotY: Math.PI,
            },
            {
              sideOffset: new THREE.Vector3(0, 0, -CARRIER_HALF_D - 0.85),
              gripLeft: new THREE.Vector3(gripSpan, 0, -CARRIER_HALF_D),
              gripRight: new THREE.Vector3(-gripSpan, 0, -CARRIER_HALF_D),
              rotY: 0,
            },
          ];

    const spawn = this.getStageSpawnOrigin();
    const armGeo = new THREE.CylinderGeometry(0.11, 0.11, 1.0, 8);
    const handGeo = new THREE.SphereGeometry(0.17, 8, 8);

    roster.forEach((entry, idx) => {
      const slot = slotDefs[idx % slotDefs.length];
      const rig = buildAvatarRig(entry.appearance, entry.cosmetics, true);
      const startX = spawn.x + slot.sideOffset.x;
      const startZ = spawn.z + slot.sideOffset.z;
      rig.root.position.set(startX, spawn.y, startZ);
      rig.root.rotation.y = slot.rotY;

      const nameplate = createNameplateSprite(
        entry.name,
        entry.appearance.accentColor,
        entry.isHost,
        entry.avatarUrl
      );
      nameplate.position.set(0, 2.7, 0);
      rig.root.add(nameplate);
      this.stageRoot.add(rig.root);

      // Two procedural 3D arms + glowing hands locked onto the carrier edge
      const armMat = new THREE.MeshStandardMaterial({
        color: entry.appearance.bodyColor,
        emissive: entry.appearance.bodyColor,
        emissiveIntensity: 0.2,
        roughness: 0.4,
        flatShading: true,
      });
      const handMat = new THREE.MeshStandardMaterial({
        color: entry.appearance.accentColor,
        emissive: entry.appearance.accentColor,
        emissiveIntensity: 1.1,
      });

      const armLeftMesh = new THREE.Mesh(armGeo, armMat);
      const armRightMesh = new THREE.Mesh(armGeo, armMat);
      const handLeftMesh = new THREE.Mesh(handGeo, handMat);
      const handRightMesh = new THREE.Mesh(handGeo, handMat);
      this.stageRoot.add(armLeftMesh, armRightMesh, handLeftMesh, handRightMesh);

      const cp: CarrierPlayer = {
        id: entry.id,
        name: entry.name,
        isBot: entry.isBot,
        isHost: entry.isHost,
        sideOffset: slot.sideOffset.clone(),
        gripLeftLocal: slot.gripLeft.clone(),
        gripRightLocal: slot.gripRight.clone(),
        pos: new THREE.Vector3(startX, spawn.y, startZ),
        prevPos: new THREE.Vector3(startX, spawn.y, startZ),
        targetPos: new THREE.Vector3(startX, spawn.y, startZ),
        velY: 0,
        grounded: true,
        rotY: slot.rotY,
        targetRotY: slot.rotY,
        jumpCooldown: 0,
        lastJumpSeq: 0,
        rig,
        armLeftMesh,
        armRightMesh,
        handLeftMesh,
        handRightMesh,
      };
      this.players.push(cp);
      this.playerMap.set(cp.id, cp);
    });
  }

  private rebuildPlayersForSession(): void {
    this.loadStage(this.stageIdx);
  }

  private respawnCurrentStage(reason: string): void {
    for (const cp of this.crumblePads) {
      cp.state = 'solid';
      cp.timer = 0;
      if (cp.collider) cp.collider.setEnabled(true);
      this.applyCrumbleVisual(cp, 0);
    }
    const spawn = this.getStageSpawnOrigin();
    const startY = spawn.y + CARRIER_HOLD_OFFSET_Y;

    this.carrierSmoothPos.set(spawn.x, startY, spawn.z);
    this.carrierSmoothRoll = 0;
    this.carrierSmoothPitch = 0;

    if (this.carrierBody) {
      this.carrierBody.setTranslation({ x: spawn.x, y: startY, z: spawn.z }, true);
      this.carrierBody.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
      this.carrierBody.setNextKinematicTranslation({ x: spawn.x, y: startY, z: spawn.z });
      this.carrierBody.setNextKinematicRotation({ x: 0, y: 0, z: 0, w: 1 });
    }

    for (const piece of this.cargoPieces) {
      if (!piece.body) continue;
      piece.body.setTranslation({ x: spawn.x, y: startY + piece.offsetY, z: spawn.z }, true);
      piece.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      piece.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      piece.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
    }

    for (const p of this.players) {
      p.pos.set(spawn.x + p.sideOffset.x, spawn.y, spawn.z + p.sideOffset.z);
      p.velY = 0;
      p.grounded = true;
    }

    this.banner = reason;
    this.bannerTimer = 2.4;
    this.renderHud();
  }

  private restartMatch(): void {
    if (!this.ctx.bridge.isHost()) return;
    this.elapsed = 0;
    this.breaks = 0;
    this.won = false;
    this.finalScore = 0;
    this.stageTransitionTimer = 0;
    this.loadStage(0);
    this.banner = 'Neustart — Stage 1!';
    this.bannerTimer = 2.0;
    this.ctx.bridge.sendPacket(PKT_FE_RESTART, {});
    this.renderHud();
  }

  private handlePacket(packet: NetworkPacket): void {
    if (packet.type === PKT_FE_INPUT && this.ctx.bridge.isHost()) {
      const payload = packet.payload as FeInputPacket | undefined;
      if (!payload) return;
      const prev = this.remoteInputs.get(packet.senderId);
      this.remoteInputs.set(packet.senderId, {
        moveX: payload.moveX,
        moveZ: payload.moveZ,
        jumpSeq: prev ? Math.max(prev.jumpSeq, payload.jumpSeq) : payload.jumpSeq,
      });
    } else if (packet.type === PKT_FE_STATE && !this.ctx.bridge.isHost()) {
      const payload = packet.payload as FeStatePacket | undefined;
      if (!payload) return;

      if (payload.stageIdx !== this.stageIdx) {
        this.loadStage(payload.stageIdx);
      }

      this.carrierTargetPos.set(payload.carrier.px, payload.carrier.py, payload.carrier.pz);
      this.carrierTargetQuat.set(
        payload.carrier.qx,
        payload.carrier.qy,
        payload.carrier.qz,
        payload.carrier.qw
      );
      if (!this.hasSynced && this.carrierMesh) {
        this.carrierMesh.position.copy(this.carrierTargetPos);
        this.carrierMesh.quaternion.copy(this.carrierTargetQuat);
      }

      payload.cargo.forEach((c, idx) => {
        const piece = this.cargoPieces[idx];
        if (!piece) return;
        piece.targetPos.set(c.px, c.py, c.pz);
        piece.targetQuat.set(c.qx, c.qy, c.qz, c.qw);
        if (!this.hasSynced) {
          piece.mesh.position.copy(piece.targetPos);
          piece.mesh.quaternion.copy(piece.targetQuat);
        }
      });

      for (const ps of payload.players) {
        const pl = this.playerMap.get(ps.id);
        if (!pl) continue;
        pl.targetPos.set(ps.px, ps.py, ps.pz);
        pl.targetRotY = ps.rotY;
        if (!this.hasSynced) {
          pl.pos.copy(pl.targetPos);
          pl.rig.root.position.copy(pl.targetPos);
        }
      }

      payload.movingOffsets.forEach((ox, idx) => {
        if (this.movingPads[idx]) {
          this.movingPads[idx].mesh.position.x = this.movingPads[idx].def.pos[0] + ox;
        }
      });
      payload.pendulumAngles.forEach((ang, idx) => {
        if (this.pendulums[idx]) {
          this.pendulums[idx].pivotGroup.rotation.z = ang;
        }
      });
      if (payload.crumbleStates) {
        payload.crumbleStates.forEach((cs, idx) => {
          const cp = this.crumblePads[idx];
          if (!cp) return;
          cp.state = cs.s === 2 ? 'gone' : cs.s === 1 ? 'shaking' : 'solid';
          this.applyCrumbleVisual(cp, cs.r);
        });
      }

      this.breaks = payload.breaks;
      this.elapsed = payload.elapsed;
      const prevWon = this.won;
      const prevBanner = this.banner;
      this.won = payload.won;
      this.finalScore = payload.score;
      this.banner = payload.banner;
      this.hasSynced = true;

      if (this.won !== prevWon || this.banner !== prevBanner) {
        this.renderHud();
      }
    } else if (packet.type === PKT_FE_STAGE_REWARD && !this.ctx.bridge.isHost()) {
      const payload = packet.payload as FeStageRewardPacket | undefined;
      if (payload && payload.coins > 0) {
        this.ctx.economy.awardCoins(payload.coins, `Stage ${payload.stageNumber} geschafft`);
      }
    } else if (packet.type === PKT_FE_RESTART && !this.ctx.bridge.isHost()) {
      this.won = false;
      this.breaks = 0;
      this.elapsed = 0;
      this.loadStage(0);
      this.renderHud();
    }
  }

  private readLocalInput(): FeInputPacket {
    const axis = this.ctx.input.getMoveAxis();
    const spaceDown = this.ctx.input.isDown('Space');
    if (spaceDown && !this.prevSpaceDown) {
      this.localJumpSeq += 1;
    }
    this.prevSpaceDown = spaceDown;
    return {
      moveX: axis.x,
      moveZ: axis.z,
      jumpSeq: this.localJumpSeq,
    };
  }

  private getFloorHeightAt(x: number, z: number): number | null {
    const stage = STAGES[this.stageIdx];
    for (let i = 0; i < stage.pads.length; i++) {
      const pad = stage.pads[i];
      let px = pad.pos[0];
      if (pad.isMoving) {
        const mp = this.movingPads.find((m) => m.def === pad);
        if (mp) px = mp.mesh.position.x;
      }
      if (
        Math.abs(x - px) <= pad.size[0] / 2 + 0.55 &&
        Math.abs(z - pad.pos[2]) <= pad.size[2] / 2 + 0.55
      ) {
        if (pad.isCrumbling) {
          const cp = this.crumblePads.find((c) => c.def === pad);
          if (cp && cp.state === 'gone') continue;
        }
        return pad.pos[1] + pad.size[1] / 2;
      }
    }
    return null;
  }

  private applyCrumbleVisual(cp: CrumblePadRuntime, urgencyRatio: number): void {
    if (cp.state === 'gone') {
      cp.mesh.visible = false;
      cp.mesh.position.set(cp.def.pos[0], cp.def.pos[1], cp.def.pos[2]);
      return;
    }
    cp.mesh.visible = true;
    if (cp.state === 'shaking') {
      const blink = Math.sin(this.elapsed * (14 + urgencyRatio * 22)) > 0;
      cp.deckMat.emissive.set(blink ? '#ff2e55' : '#ffb800');
      cp.deckMat.emissiveIntensity = 0.35 + urgencyRatio * 0.65;
      cp.mesh.position.x = cp.def.pos[0] + (Math.random() - 0.5) * 0.14 * urgencyRatio;
      cp.mesh.position.y = cp.def.pos[1] - urgencyRatio * 0.12;
    } else {
      cp.deckMat.emissive.set('#ffb800');
      cp.deckMat.emissiveIntensity = 0.16;
      cp.mesh.position.set(cp.def.pos[0], cp.def.pos[1], cp.def.pos[2]);
    }
  }

  private stepHostSimulation(dt: number): void {
    if (!this.world || !this.carrierBody || !this.carrierMesh) return;
    if (!this.won) {
      this.elapsed += dt;
    }

    // Handle stage transition delay
    if (this.stageTransitionTimer > 0) {
      this.stageTransitionTimer -= dt;
      if (this.stageTransitionTimer <= 0) {
        this.loadStage(this.stageIdx + 1);
      }
      return;
    }

    const stage = STAGES[this.stageIdx];

    // Animate moving pads & swinging pendulums
    const movingOffsets: number[] = [];
    for (const mp of this.movingPads) {
      const offset = Math.sin(this.elapsed * (mp.def.moveSpeed ?? 1)) * (mp.def.moveAmp ?? 2.8);
      movingOffsets.push(offset);
      const nx = mp.def.pos[0] + offset;
      mp.mesh.position.x = nx;
      if (mp.body) {
        mp.body.setNextKinematicTranslation({ x: nx, y: mp.def.pos[1], z: mp.def.pos[2] });
      }
    }

    const pendulumAngles: number[] = [];
    for (const pend of this.pendulums) {
      const angle =
        Math.sin(this.elapsed * pend.def.speed + pend.def.phase) * pend.def.maxAngle;
      pendulumAngles.push(angle);
      pend.pivotGroup.rotation.z = angle;
      if (pend.body) {
        const bx = pend.def.pivot[0] + Math.sin(angle) * pend.def.length;
        const by = pend.def.pivot[1] - Math.cos(angle) * pend.def.length;
        pend.body.setNextKinematicTranslation({ x: bx, y: by, z: pend.def.pivot[2] });
      }
    }

    const localId = this.ctx.bridge.getLocalPlayer().id;
    const localInput = this.readLocalInput();

    const fixedStep = 1 / 60;
    this.physicsAcc += dt;
    let steps = 0;

    while (this.physicsAcc >= fixedStep && steps < 4) {
      this.physicsAcc -= fixedStep;
      steps++;

      // Move players & apply 2 stable grip-point forces per player to the carrier
      for (const p of this.players) {
        if (p.jumpCooldown > 0) p.jumpCooldown = Math.max(0, p.jumpCooldown - fixedStep);

        let inp: FeInputPacket;
        if (p.id === localId) {
          inp = localInput;
        } else if (p.isBot) {
          const human = this.players[0];
          const targetX = human.pos.x + (p.sideOffset.x - human.sideOffset.x);
          const targetZ = human.pos.z + (p.sideOffset.z - human.sideOffset.z);
          const dx = targetX - p.pos.x;
          const dz = targetZ - p.pos.z;
          const len = Math.hypot(dx, dz);
          inp = {
            moveX: len > 0.12 ? THREE.MathUtils.clamp(dx * 1.15, -1, 1) : 0,
            moveZ: len > 0.12 ? THREE.MathUtils.clamp(dz * 1.15, -1, 1) : 0,
            jumpSeq: human.lastJumpSeq,
          };
        } else {
          inp = this.remoteInputs.get(p.id) ?? {
            moveX: 0,
            moveZ: 0,
            jumpSeq: p.lastJumpSeq,
          };
        }

        if (!this.won) {
          p.pos.x += inp.moveX * PLAYER_SPEED * fixedStep;
          p.pos.z += inp.moveZ * PLAYER_SPEED * fixedStep;

          // Strong Space Jump for clearing steps & gaps!
          if (inp.jumpSeq > p.lastJumpSeq) {
            p.lastJumpSeq = inp.jumpSeq;
            if (p.grounded && p.jumpCooldown <= 0) {
              p.velY = PLAYER_JUMP_VEL;
              p.grounded = false;
              p.jumpCooldown = 0.55;
              this.ctx.sound.playJump();
              this.ctx.spawnParticleBurst(p.pos, '#00f0ff', 10, 4.5);
            }
          }
        }

        // Player vertical jump & floor landing
        const floorY = this.getFloorHeightAt(p.pos.x, p.pos.z);
        p.velY += PLAYER_GRAVITY * fixedStep;
        p.pos.y += p.velY * fixedStep;

        if (floorY !== null && p.pos.y <= floorY && p.velY <= 0) {
          p.pos.y = floorY;
          p.velY = 0;
          p.grounded = true;
        } else if (floorY === null && p.pos.y < -3.5) {
          // Player stepped off into void -> trigger stage respawn
          this.breaks += 1;
          this.respawnCurrentStage('Spieler abgestürzt! Neustart der Stage.');
          return;
        }

        // Keep avatar facing toward the carrier center
        const cPos = this.carrierBody.translation();
        p.rotY = Math.atan2(cPos.x - p.pos.x, cPos.z - p.pos.z);
      }

      // Deterministic, rock-solid carrier pose from the players' average center & relative heights!
      // Zero spring oscillation; tilts cleanly ONLY when players jump to different heights or pull apart.
      if (this.players.length > 0) {
        let sumX = 0;
        let sumY = 0;
        let sumZ = 0;
        let leftY = 0;
        let leftCount = 0;
        let rightY = 0;
        let rightCount = 0;
        let frontY = 0;
        let frontCount = 0;
        let backY = 0;
        let backCount = 0;

        for (const p of this.players) {
          sumX += p.pos.x - p.sideOffset.x;
          sumY += p.pos.y + CARRIER_HOLD_OFFSET_Y;
          sumZ += p.pos.z - p.sideOffset.z;

          if (p.sideOffset.x < -0.5) {
            leftY += p.pos.y;
            leftCount++;
          } else if (p.sideOffset.x > 0.5) {
            rightY += p.pos.y;
            rightCount++;
          }
          if (p.sideOffset.z > 0.5) {
            frontY += p.pos.y;
            frontCount++;
          } else if (p.sideOffset.z < -0.5) {
            backY += p.pos.y;
            backCount++;
          }
        }

        const n = this.players.length;
        const targetX = sumX / n;
        const targetY = sumY / n;
        const targetZ = sumZ / n;

        const targetRoll =
          leftCount > 0 && rightCount > 0
            ? THREE.MathUtils.clamp((rightY / rightCount - leftY / leftCount) * 0.28, -0.52, 0.52)
            : 0;
        const targetPitch =
          frontCount > 0 && backCount > 0
            ? THREE.MathUtils.clamp((backY / backCount - frontY / frontCount) * 0.28, -0.52, 0.52)
            : 0;

        const prevX = this.carrierSmoothPos.x;
        const prevY = this.carrierSmoothPos.y;
        const prevZ = this.carrierSmoothPos.z;
        const prevRoll = this.carrierSmoothRoll;
        const prevPitch = this.carrierSmoothPitch;

        const smooth = Math.min(1, fixedStep * 12);
        this.carrierSmoothPos.x = THREE.MathUtils.lerp(prevX, targetX, smooth);
        this.carrierSmoothPos.y = THREE.MathUtils.lerp(prevY, targetY, smooth);
        this.carrierSmoothPos.z = THREE.MathUtils.lerp(prevZ, targetZ, smooth);
        this.carrierSmoothRoll = THREE.MathUtils.lerp(prevRoll, targetRoll, smooth);
        this.carrierSmoothPitch = THREE.MathUtils.lerp(prevPitch, targetPitch, smooth);

        // Rapier kinematicPositionBased automatically computes exact surface velocity for rock-solid cargo friction!
        const nextQuat = new THREE.Quaternion().setFromEuler(
          new THREE.Euler(this.carrierSmoothPitch, 0, this.carrierSmoothRoll)
        );
        this.carrierBody.setNextKinematicTranslation({
          x: this.carrierSmoothPos.x,
          y: this.carrierSmoothPos.y,
          z: this.carrierSmoothPos.z,
        });
        this.carrierBody.setNextKinematicRotation({
          x: nextQuat.x,
          y: nextQuat.y,
          z: nextQuat.z,
          w: nextQuat.w,
        });
      }

      // Update crumbling / disappearing platforms (stepped on -> warn -> vanish -> respawn)
      for (const cp of this.crumblePads) {
        const pad = cp.def;
        const someoneOn = this.players.some(
          (p) =>
            p.grounded &&
            Math.abs(p.pos.x - pad.pos[0]) <= pad.size[0] / 2 + 0.55 &&
            Math.abs(p.pos.z - pad.pos[2]) <= pad.size[2] / 2 + 0.55
        );
        if (cp.state === 'solid' && someoneOn) {
          cp.state = 'shaking';
          cp.timer = pad.crumbleDelay ?? 2.7;
          this.ctx.sound.playWoodRumble(0.6);
        } else if (cp.state === 'shaking') {
          cp.timer -= fixedStep;
          if (cp.timer <= 0) {
            cp.state = 'gone';
            cp.timer = 3.5;
            if (cp.collider) cp.collider.setEnabled(false);
            this.ctx.sound.playSubDrop();
          }
        } else if (cp.state === 'gone') {
          cp.timer -= fixedStep;
          if (cp.timer <= 0) {
            cp.state = 'solid';
            cp.timer = 0;
            if (cp.collider) cp.collider.setEnabled(true);
          }
        }
        const delay = pad.crumbleDelay ?? 2.7;
        const ratio = cp.state === 'shaking' ? Math.max(0, Math.min(1, 1 - cp.timer / delay)) : 0;
        this.applyCrumbleVisual(cp, ratio);
      }

      // 2 Rapier substeps at 1/120 s per 60 Hz frame for rock-solid stacked cargo!
      this.world.step();
      this.world.step();
    }

    // Sync visuals from Rapier bodies
    const cbPos = this.carrierBody.translation();
    const cbRot = this.carrierBody.rotation();
    this.carrierMesh.position.set(cbPos.x, cbPos.y, cbPos.z);
    this.carrierMesh.quaternion.set(cbRot.x, cbRot.y, cbRot.z, cbRot.w);

    for (const piece of this.cargoPieces) {
      if (!piece.body) continue;
      const pt = piece.body.translation();
      const pr = piece.body.rotation();
      piece.mesh.position.set(pt.x, pt.y, pt.z);
      piece.mesh.quaternion.set(pr.x, pr.y, pr.z, pr.w);
    }

    for (const p of this.players) {
      p.rig.root.position.copy(p.pos);
      p.rig.root.rotation.y = p.rotY;
    }

    // Check cargo breakage & goal delivery
    if (!this.won) {
      const cargoFell = this.cargoPieces.some(
        (c) => c.body && c.body.translation().y < cbPos.y - 1.35
      );
      if (cargoFell || cbPos.y < -3.0) {
        this.breaks += 1;
        this.ctx.sound.playCargoShatter();
        this.ctx.addCameraShake(0.5, 0.35);
        this.ctx.spawnParticleBurst(
          new THREE.Vector3(cbPos.x, cbPos.y + 0.4, cbPos.z),
          '#ffb800',
          22,
          7.5
        );
        this.respawnCurrentStage(`${stage.cargoLabel} zerbrochen! Nochmal versuchen.`);
      }

      const goalPad = stage.pads[stage.pads.length - 1];
      const onGoal =
        Math.abs(cbPos.x - goalPad.pos[0]) < goalPad.size[0] / 2 - 1.0 &&
        Math.abs(cbPos.z - goalPad.pos[2]) < goalPad.size[2] / 2 - 1.0;

      if (onGoal) {
        this.goalHold += dt;
        if (this.goalHold >= 1.0) {
          this.handleStageCleared();
        }
      } else {
        this.goalHold = Math.max(0, this.goalHold - dt);
      }
    }

    // Broadcast authoritative World State (25 Hz)
    this.netTimer += dt;
    if (this.netTimer >= NET_SYNC_INTERVAL) {
      this.netTimer = 0;
      const packet: FeStatePacket = {
        stageIdx: this.stageIdx,
        carrier: {
          px: Math.round(cbPos.x * 100) / 100,
          py: Math.round(cbPos.y * 100) / 100,
          pz: Math.round(cbPos.z * 100) / 100,
          qx: Math.round(cbRot.x * 1000) / 1000,
          qy: Math.round(cbRot.y * 1000) / 1000,
          qz: Math.round(cbRot.z * 1000) / 1000,
          qw: Math.round(cbRot.w * 1000) / 1000,
        },
        cargo: this.cargoPieces.map((c) => {
          const pt = c.body ? c.body.translation() : c.mesh.position;
          const pr = c.body ? c.body.rotation() : c.mesh.quaternion;
          return {
            px: Math.round(pt.x * 100) / 100,
            py: Math.round(pt.y * 100) / 100,
            pz: Math.round(pt.z * 100) / 100,
            qx: Math.round(pr.x * 1000) / 1000,
            qy: Math.round(pr.y * 1000) / 1000,
            qz: Math.round(pr.z * 1000) / 1000,
            qw: Math.round(pr.w * 1000) / 1000,
          };
        }),
        players: this.players.map((p) => ({
          id: p.id,
          px: p.pos.x,
          py: p.pos.y,
          pz: p.pos.z,
          rotY: p.rotY,
        })),
        movingOffsets,
        pendulumAngles,
        crumbleStates: this.crumblePads.map((cp) => {
          const delay = cp.def.crumbleDelay ?? 2.7;
          const r = cp.state === 'shaking' ? Math.max(0, Math.min(1, 1 - cp.timer / delay)) : 0;
          return {
            s: cp.state === 'gone' ? 2 : cp.state === 'shaking' ? 1 : 0,
            r: Math.round(r * 100) / 100,
          };
        }),
        breaks: this.breaks,
        elapsed: this.elapsed,
        won: this.won,
        score: this.finalScore,
        banner: this.banner,
      };
      this.ctx.bridge.sendPacket(PKT_FE_STATE, packet);
    }
  }

  private handleStageCleared(): void {
    const stageNum = this.stageIdx + 1;

    if (this.stageIdx < STAGES.length - 1) {
      // Award per-stage TafelCoins immediately & advance to next cargo stage!
      const stageCoins = 40;
      this.ctx.sound.playStageFanfare();
      this.ctx.sound.playCoinJingle();
      this.ctx.economy.awardCoins(stageCoins, `Stage ${stageNum} geschafft`);
      this.ctx.bridge.sendPacket<FeStageRewardPacket>(PKT_FE_STAGE_REWARD, {
        stageNumber: stageNum,
        coins: stageCoins,
      });

      const nextStage = STAGES[this.stageIdx + 1];
      this.banner = `★ Stage ${stageNum} geschafft! +${stageCoins} Coins — Nächste Fracht: ${nextStage.cargoLabel}`;
      this.bannerTimer = 2.6;
      this.stageTransitionTimer = 1.6;
      this.goalHold = 0;
      this.renderHud();
    } else {
      // Final Stage 4 completed -> Match Victory!
      this.won = true;
      this.ctx.sound.playStageFanfare();
      this.finalScore = Math.max(
        300,
        Math.round(4000 - this.elapsed * 14 - this.breaks * 220)
      );

      const scores: Record<string, number> = {};
      const winnerIds: string[] = [];
      for (const p of this.ctx.bridge.getPlayers()) {
        scores[p.id] = this.finalScore;
        winnerIds.push(p.id);
      }

      this.ctx.bridge.reportScore({
        gameId: this.id,
        scores,
        winnerIds,
        durationMs: Math.round(this.elapsed * 1000),
        completed: true,
        meta: { breaks: this.breaks, stagesCleared: STAGES.length },
      });
      this.renderHud();
    }
  }

  private stepClientSimulation(dt: number): void {
    const input = this.readLocalInput();
    const urgent = input.jumpSeq !== this.prevSentJumpSeq;
    this.netTimer += dt;
    if (urgent || this.netTimer >= NET_SYNC_INTERVAL) {
      this.netTimer = 0;
      this.prevSentJumpSeq = input.jumpSeq;
      this.ctx.bridge.sendPacket<FeInputPacket>(PKT_FE_INPUT, input);
    }

    const t = smoothNetLerp(dt, 0.28);
    if (this.carrierMesh) {
      this.carrierMesh.position.lerp(this.carrierTargetPos, t);
      this.carrierMesh.quaternion.slerp(this.carrierTargetQuat, t);
    }

    for (const piece of this.cargoPieces) {
      piece.mesh.position.lerp(piece.targetPos, t);
      piece.mesh.quaternion.slerp(piece.targetQuat, t);
    }

    for (const p of this.players) {
      p.pos.lerp(p.targetPos, t);
      p.rig.root.position.copy(p.pos);
      p.rig.root.rotation.y = p.targetRotY;
    }
  }

  private positionArmBetween(
    armMesh: THREE.Mesh,
    handMesh: THREE.Mesh,
    shoulder: THREE.Vector3,
    grip: THREE.Vector3
  ): void {
    this.tmpArmDir.subVectors(grip, shoulder);
    const len = Math.max(0.15, this.tmpArmDir.length());
    armMesh.position.copy(shoulder).addScaledVector(this.tmpArmDir, 0.5);
    armMesh.scale.set(1, len, 1);
    armMesh.quaternion.setFromUnitVectors(this.upAxis, this.tmpArmDir.normalize());
    handMesh.position.copy(grip);
  }

  public update(dt: number): void {
    if (this.ctx.bridge.isHost()) {
      this.stepHostSimulation(dt);
    } else {
      this.stepClientSimulation(dt);
    }

    for (const streak of this.windParticles) {
      streak.position.x += dt * 9.5;
      if (streak.position.x > 6) streak.position.x = -6;
    }
    if (this.goalRing) {
      this.goalRing.rotation.y += dt * 1.1;
    }
    if (this.starfield) {
      this.starfield.rotation.y += dt * 0.01;
    }

    // Update 2 procedural 3D arms + hands gripping the carrier rim for every player!
    if (this.carrierMesh) {
      let maxSpeed = 0;
      for (const p of this.players) {
        const speed = p.pos.distanceTo(p.prevPos) / Math.max(dt, 0.001);
        if (speed > maxSpeed) maxSpeed = speed;
        p.prevPos.copy(p.pos);
        animateAvatarRig(p.rig, dt, this.elapsed, 0, speed);

        const sinR = Math.sin(p.rotY);
        const cosR = Math.cos(p.rotY);
        const rightX = cosR;
        const rightZ = -sinR;

        // Left arm -> gripLeftLocal
        this.tmpShoulder.set(p.pos.x - rightX * 0.36, p.pos.y + 1.18, p.pos.z - rightZ * 0.36);
        this.tmpGripWorld
          .copy(p.gripLeftLocal)
          .applyQuaternion(this.carrierMesh.quaternion)
          .add(this.carrierMesh.position);
        this.positionArmBetween(p.armLeftMesh, p.handLeftMesh, this.tmpShoulder, this.tmpGripWorld);

        // Right arm -> gripRightLocal
        this.tmpShoulder.set(p.pos.x + rightX * 0.36, p.pos.y + 1.18, p.pos.z + rightZ * 0.36);
        this.tmpGripWorld
          .copy(p.gripRightLocal)
          .applyQuaternion(this.carrierMesh.quaternion)
          .add(this.carrierMesh.position);
        this.positionArmBetween(p.armRightMesh, p.handRightMesh, this.tmpShoulder, this.tmpGripWorld);
      }

      if (maxSpeed > 1.8 && !this.won) {
        this.rumbleTimer += dt;
        if (this.rumbleTimer >= 0.28) {
          this.rumbleTimer = 0;
          this.ctx.sound.playWoodRumble(Math.min(1, maxSpeed / 6));
        }
      }

      this.camLook.lerp(this.carrierMesh.position, Math.min(1, dt * 5));
      this.ctx.camera.position.lerp(
        new THREE.Vector3(
          this.carrierMesh.position.x * 0.72,
          this.carrierMesh.position.y + 11.2,
          this.carrierMesh.position.z + 13.5
        ),
        Math.min(1, dt * 4.5)
      );
      this.ctx.camera.lookAt(this.camLook);
    }

    if (this.bannerTimer > 0 && this.ctx.bridge.isHost()) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) {
        this.banner = '';
        this.renderHud();
      }
    }

    this.hudTimer += dt;
    if (this.hudTimer >= 0.2 && !this.won) {
      this.hudTimer = 0;
      const timeEl = this.ctx.uiContainer.querySelector('[data-fe-time]');
      const breakEl = this.ctx.uiContainer.querySelector('[data-fe-breaks]');
      if (timeEl) timeEl.textContent = `${this.elapsed.toFixed(1)}s`;
      if (breakEl) breakEl.textContent = String(this.breaks);
    }
  }

  private renderHud(): void {
    const isHost = this.ctx.bridge.isHost();
    const isSoloBot = this.players.some((p) => p.isBot);
    const stage = STAGES[this.stageIdx];

    this.ctx.uiContainer.innerHTML = `
      <div class="ta-game-hud">
        <div class="ta-gt-stats">
          <div class="ta-stat-box ta-role-box is-pilot">
            <span class="ta-stat-label">Stage ${stage.stageNumber} / ${STAGES.length}</span>
            <strong>${stage.cargoLabel}</strong>
          </div>
          <div class="ta-stat-box">
            <span class="ta-stat-label">Zeit</span>
            <strong data-fe-time>${this.elapsed.toFixed(1)}s</strong>
          </div>
          <div class="ta-stat-box">
            <span class="ta-stat-label">Fracht-Brüche</span>
            <strong data-fe-breaks>${this.breaks}</strong>
          </div>
        </div>

        ${this.banner ? `<div class="ta-gt-banner">${this.banner}</div>` : ''}

        ${
          this.won
            ? `
          <div class="ta-victory-modal">
            <div class="ta-victory-card">
              <span class="ta-victory-eyebrow">ALLE 4 LIEFERUNGEN ERFÜLLT</span>
              <h2>Meister-Lieferteam!</h2>
              <div class="ta-victory-metrics">
                <div><span>Team-Score</span><strong>${this.finalScore}</strong></div>
                <div><span>Zeit</span><strong>${this.elapsed.toFixed(1)}s</strong></div>
                <div><span>Brüche</span><strong>${this.breaks}</strong></div>
              </div>
              <div class="ta-victory-actions">
                ${
                  isHost
                    ? `
                  <button class="ta-btn ta-btn-primary" data-fe-restart>Nochmal spielen</button>
                  <button class="ta-btn ta-btn-ghost" data-fe-lobby>Zurück zur Lobby</button>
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
          <div class="ta-key-group"><kbd>WASD</kbd> / <kbd>↑↓←→</kbd> Gemeinsam tragen</div>
          <div class="ta-key-group"><kbd>Leertaste</kbd> Hochspringen (über Stufen/Abgründe)</div>
          ${
            isSoloBot
              ? '<div class="ta-dev-tip">Solo-Testmodus: Trage-Bot hält gegenüberliegende Seite</div>'
              : ''
          }
        </div>
      </div>
    `;

    const restartBtn = this.ctx.uiContainer.querySelector<HTMLButtonElement>('[data-fe-restart]');
    restartBtn?.addEventListener('click', () => this.restartMatch());

    const lobbyBtn = this.ctx.uiContainer.querySelector<HTMLButtonElement>('[data-fe-lobby]');
    lobbyBtn?.addEventListener('click', () => this.ctx.returnToLobby());
  }

  public destroy(): void {
    this.unsubPacket?.();
    this.unsubSession?.();
    this.unsubPacket = null;
    this.unsubSession = null;
    this.clearStageContents();
    this.remoteInputs.clear();
    this.starfield = null;
  }
}

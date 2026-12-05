import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { IMinigame, MinigameContext } from '../../core/GameManager';
import { smoothNetLerp, type NetworkPacket, type PlayerProfile } from '../../core/HostBridge';
import {
  clearPhysicsWorld,
  createNameplateSprite,
  createStarfield,
  disposeObject3D,
} from '../../core/ProceduralUtils';

interface PlatformDef {
  id: string;
  pos: [number, number, number];
  size: [number, number, number];
  color: string;
  isCheckpoint?: boolean;
  isGoal?: boolean;
}

interface PlayerInputState {
  moveX: number;
  moveZ: number;
  anchor: boolean;
  jumpSeq: number;
}

interface SphereActor {
  id: string;
  name: string;
  color: string;
  isBot: boolean;
  isHost: boolean;
  body: RAPIER.RigidBody | null;
  meshGroup: THREE.Group;
  coreMesh: THREE.Mesh;
  coreMaterial: THREE.MeshStandardMaterial;
  anchorGroup: THREE.Group;
  anchorRing: THREE.Mesh;
  nameplate: THREE.Sprite;
  anchored: boolean;
  grounded: boolean;
  jumpCooldown: number;
  lastJumpSeq: number;
  targetPos: THREE.Vector3;
  targetQuat: THREE.Quaternion;
  hasSyncedState: boolean;
}

interface TetherVisual {
  aId: string;
  bId: string;
  line: THREE.Line;
  geometry: THREE.BufferGeometry;
  material: THREE.LineBasicMaterial;
  beads: THREE.Mesh[];
}

interface GtInputPacket {
  moveX: number;
  moveZ: number;
  anchor: boolean;
  jumpSeq: number;
}

interface GtActorSnapshot {
  id: string;
  name: string;
  color: string;
  isBot: boolean;
  isHost: boolean;
  px: number;
  py: number;
  pz: number;
  vx: number;
  vy: number;
  vz: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  anchored: boolean;
}

interface GtStatePacket {
  actors: GtActorSnapshot[];
  checkpointIdx: number;
  falls: number;
  elapsed: number;
  won: boolean;
  score: number;
  goalProgress: number;
  banner: string;
}

const PKT_GT_INPUT = 'GT_INPUT';
const PKT_GT_STATE = 'GT_STATE';
const PKT_GT_RESTART = 'GT_RESTART';

const SPHERE_RADIUS = 0.68;
const NORMAL_MASS = 2.4;
const TETHER_REST_LENGTH = 4.6;
const TETHER_MAX_SAFE = 7.5;
const CURVE_SEGMENTS = 18;
const NET_SYNC_INTERVAL = 1 / 25; // 25 Hz state & input sync

const COURSE_PLATFORMS: PlatformDef[] = [
  {
    id: 'start',
    pos: [0, 0, 8],
    size: [9.5, 1.0, 7.5],
    color: '#00f0ff',
  },
  {
    id: 'island-1',
    pos: [-2.6, 0.35, -1.6],
    size: [5.6, 0.9, 5.2],
    color: '#4da6ff',
  },
  {
    id: 'island-2',
    pos: [3.0, 0.85, -9.2],
    size: [5.6, 0.9, 5.2],
    color: '#9d5cff',
  },
  {
    id: 'checkpoint',
    pos: [0, 1.15, -18.0],
    size: [8.0, 1.0, 6.0],
    color: '#ffb800',
    isCheckpoint: true,
  },
  {
    id: 'island-3',
    pos: [-2.4, 1.65, -27.2],
    size: [5.2, 0.9, 5.0],
    color: '#ff2e93',
  },
  {
    id: 'goal',
    pos: [0.4, 2.0, -36.5],
    size: [9.0, 1.1, 8.0],
    color: '#00ff9d',
    isGoal: true,
  },
];

export class GravityTetherGame implements IMinigame {
  public readonly id = 'gravity-tether';
  public readonly title = 'Gravity Tether';

  private ctx!: MinigameContext;
  private world: RAPIER.World | null = null;
  private tetherJoints: RAPIER.ImpulseJoint[] = [];

  private actors: SphereActor[] = [];
  private actorMap = new Map<string, SphereActor>();
  private tetherVisuals: TetherVisual[] = [];
  private remoteInputs = new Map<string, PlayerInputState>();

  private starfield: THREE.Points | null = null;
  private goalRingA: THREE.Mesh | null = null;
  private goalRingB: THREE.Mesh | null = null;
  private checkpointBeacon: THREE.Mesh | null = null;

  private unsubPacket: (() => void) | null = null;
  private unsubSession: (() => void) | null = null;

  private elapsed = 0;
  private falls = 0;
  private checkpointIdx = 0;
  private goalHoldTime = 0;
  private won = false;
  private finalScore = 0;
  private statusBanner = '';
  private statusBannerTimer = 0;

  private netSendTimer = 0;
  private hudTimer = 0;
  private physicsAccumulator = 0;

  // Local input states: Space = Jump (latched sequence), Left Mouse = Anchor
  private leftMouseDown = false;
  private prevSpaceDown = false;
  private localJumpSeq = 0;
  private prevSentAnchor = false;
  private prevSentJumpSeq = 0;

  private boundPointerDown: (e: PointerEvent) => void;
  private boundPointerUp: (e: PointerEvent) => void;
  private boundWindowBlur: () => void;

  // Reusable scratch vectors
  private tmpVecA = new THREE.Vector3();
  private tmpVecB = new THREE.Vector3();
  private tmpMid = new THREE.Vector3();
  private camTarget = new THREE.Vector3(0, 1, 6);

  constructor() {
    this.boundPointerDown = this.handlePointerDown.bind(this);
    this.boundPointerUp = this.handlePointerUp.bind(this);
    this.boundWindowBlur = this.handleWindowBlur.bind(this);
  }

  public init(context: MinigameContext): void {
    this.ctx = context;
    this.world = null;
    this.elapsed = 0;
    this.falls = 0;
    this.checkpointIdx = 0;
    this.goalHoldTime = 0;
    this.won = false;
    this.finalScore = 0;
    this.statusBanner = '';
    this.statusBannerTimer = 0;
    this.netSendTimer = 0;
    this.hudTimer = 0;
    this.physicsAccumulator = 0;
    this.leftMouseDown = false;
    this.prevSpaceDown = false;
    this.localJumpSeq = 0;
    this.prevSentAnchor = false;
    this.prevSentJumpSeq = 0;
    this.actors = [];
    this.actorMap.clear();
    this.tetherVisuals = [];
    this.remoteInputs.clear();

    // Only Host runs cannon-es physics; Clients are purely visual mirrors
    if (this.ctx.bridge.isHost()) {
      this.initPhysicsWorld();
    }

    this.buildEnvironment();
    this.spawnActorsFromSession();
    this.renderHud();

    // Pointer listeners on canvas for Left-Click Magnetic Anchor
    const dom = this.ctx.renderer.domElement;
    dom.addEventListener('pointerdown', this.boundPointerDown);
    window.addEventListener('pointerup', this.boundPointerUp);
    window.addEventListener('pointercancel', this.boundPointerUp);
    window.addEventListener('blur', this.boundWindowBlur);

    this.unsubPacket = this.ctx.bridge.onPacket((p) => this.handlePacket(p));
    this.unsubSession = this.ctx.bridge.onSessionChange(() => {
      this.handleSessionChange();
    });
  }

  private handlePointerDown(e: PointerEvent): void {
    if (e.button === 0) {
      this.leftMouseDown = true;
    }
  }

  private handlePointerUp(e: PointerEvent): void {
    if (e.button === 0 || e.type === 'pointercancel') {
      this.leftMouseDown = false;
    }
  }

  private handleWindowBlur(): void {
    this.leftMouseDown = false;
  }

  private initPhysicsWorld(): void {
    if (this.world) {
      clearPhysicsWorld(this.world);
    }
    this.tetherJoints = [];

    this.world = new RAPIER.World({ x: 0, y: -18, z: 0 });
    this.world.timestep = 1 / 60;

    // Static platform colliders
    for (const def of COURSE_PLATFORMS) {
      const [px, py, pz] = def.pos;
      const [sx, sy, sz] = def.size;
      const rb = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(px, py, pz)
      );
      this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(sx / 2, sy / 2, sz / 2)
          .setFriction(0.5)
          .setRestitution(0.14),
        rb
      );
    }
  }

  private buildEnvironment(): void {
    const { scene, camera } = this.ctx;
    scene.background = new THREE.Color('#050814');
    scene.fog = new THREE.FogExp2('#050814', 0.011);

    camera.position.set(0, 13, 21);
    camera.lookAt(0, 1, 5);

    const hemi = new THREE.HemisphereLight('#a3e8ff', '#1a0f33', 0.95);
    scene.add(hemi);

    const dirLight = new THREE.DirectionalLight('#e8f7ff', 1.4);
    dirLight.position.set(16, 28, 12);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.set(1024, 1024);
    dirLight.shadow.camera.near = 2;
    dirLight.shadow.camera.far = 90;
    const d = 28;
    dirLight.shadow.camera.left = -d;
    dirLight.shadow.camera.right = d;
    dirLight.shadow.camera.top = d;
    dirLight.shadow.camera.bottom = -d;
    scene.add(dirLight);

    this.starfield = createStarfield(1200, 180);
    scene.add(this.starfield);

    // Floating space platform visuals
    for (const def of COURSE_PLATFORMS) {
      const [px, py, pz] = def.pos;
      const [sx, sy, sz] = def.size;

      const group = new THREE.Group();
      group.position.set(px, py, pz);

      const deckGeo = new THREE.BoxGeometry(sx, sy, sz);
      const deckMat = new THREE.MeshStandardMaterial({
        color: '#111a34',
        roughness: 0.42,
        metalness: 0.62,
        flatShading: true,
      });
      const deckMesh = new THREE.Mesh(deckGeo, deckMat);
      deckMesh.receiveShadow = true;
      deckMesh.castShadow = true;
      group.add(deckMesh);

      const edgeGeo = new THREE.EdgesGeometry(deckGeo);
      const edgeMat = new THREE.LineBasicMaterial({ color: def.color });
      const edges = new THREE.LineSegments(edgeGeo, edgeMat);
      edges.scale.set(1.004, 1.01, 1.004);
      group.add(edges);

      const inlayGeo = new THREE.PlaneGeometry(sx - 0.7, sz - 0.7);
      const inlayMat = new THREE.MeshBasicMaterial({
        color: def.color,
        transparent: true,
        opacity: def.isGoal ? 0.22 : 0.08,
      });
      const inlay = new THREE.Mesh(inlayGeo, inlayMat);
      inlay.rotation.x = -Math.PI / 2;
      inlay.position.y = sy / 2 + 0.015;
      group.add(inlay);

      const hullGeo = new THREE.ConeGeometry(Math.min(sx, sz) * 0.36, 2.2, 6);
      const hullMat = new THREE.MeshStandardMaterial({
        color: '#0b1024',
        emissive: def.color,
        emissiveIntensity: 0.35,
        flatShading: true,
      });
      const hull = new THREE.Mesh(hullGeo, hullMat);
      hull.rotation.x = Math.PI;
      hull.position.y = -sy / 2 - 1.1;
      group.add(hull);

      if (def.isCheckpoint) {
        const beaconGeo = new THREE.OctahedronGeometry(0.6, 0);
        const beaconMat = new THREE.MeshStandardMaterial({
          color: '#ffb800',
          emissive: '#ffb800',
          emissiveIntensity: 1.2,
          flatShading: true,
        });
        this.checkpointBeacon = new THREE.Mesh(beaconGeo, beaconMat);
        this.checkpointBeacon.position.set(sx / 2 - 0.9, sy / 2 + 1.4, 0);
        group.add(this.checkpointBeacon);
      }

      if (def.isGoal) {
        const ringAGeo = new THREE.TorusGeometry(2.6, 0.12, 10, 42);
        const ringAMat = new THREE.MeshStandardMaterial({
          color: '#00ff9d',
          emissive: '#00ff9d',
          emissiveIntensity: 1.7,
        });
        this.goalRingA = new THREE.Mesh(ringAGeo, ringAMat);
        this.goalRingA.position.y = sy / 2 + 2.8;
        group.add(this.goalRingA);

        const ringBGeo = new THREE.TorusGeometry(3.2, 0.07, 8, 42);
        const ringBMat = new THREE.MeshStandardMaterial({
          color: '#ffb800',
          emissive: '#ffb800',
          emissiveIntensity: 1.4,
        });
        this.goalRingB = new THREE.Mesh(ringBGeo, ringBMat);
        this.goalRingB.position.y = sy / 2 + 2.8;
        group.add(this.goalRingB);

        const light = new THREE.PointLight('#00ff9d', 3.5, 22, 1.5);
        light.position.set(0, sy / 2 + 3.2, 0);
        group.add(light);
      }

      scene.add(group);
    }

    // Decorative ambient space rings
    const decoMat = new THREE.MeshBasicMaterial({
      color: '#1b2c5c',
      wireframe: true,
      transparent: true,
      opacity: 0.25,
    });
    for (let i = 0; i < 5; i++) {
      const decoGeo = new THREE.TorusGeometry(14 + i * 2, 0.25, 6, 16);
      const deco = new THREE.Mesh(decoGeo, decoMat);
      deco.position.set(i % 2 === 0 ? -12 : 12, -4 + i * 1.4, 2 - i * 10);
      deco.rotation.set(0.3 * i, 0.5 * i, 0.2);
      scene.add(deco);
    }
  }

  private clearActorsAndTethers(): void {
    if (this.world) {
      for (const j of this.tetherJoints) {
        this.world.removeImpulseJoint(j, true);
      }
    }
    this.tetherJoints = [];

    for (const actor of this.actors) {
      this.ctx.scene.remove(actor.meshGroup);
      disposeObject3D(actor.meshGroup);
      if (actor.body && this.world) {
        this.world.removeRigidBody(actor.body);
      }
    }
    for (const tv of this.tetherVisuals) {
      this.ctx.scene.remove(tv.line);
      tv.geometry.dispose();
      tv.material.dispose();
      for (const bead of tv.beads) {
        this.ctx.scene.remove(bead);
        bead.geometry.dispose();
        (bead.material as THREE.Material).dispose();
      }
    }
    this.actors = [];
    this.actorMap.clear();
    this.tetherVisuals = [];
  }

  private createActorVisual(
    entry: {
      id: string;
      name: string;
      color: string;
      isBot: boolean;
      isHost: boolean;
      avatarUrl?: string;
    },
    startX: number,
    startY: number,
    startZ: number,
    withPhysics: boolean
  ): SphereActor {
    let body: RAPIER.RigidBody | null = null;
    if (withPhysics && this.world) {
      body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(startX, startY, startZ)
          .setLinearDamping(0.24)
          .setAngularDamping(0.32)
          .setCanSleep(false)
      );
      this.world.createCollider(
        RAPIER.ColliderDesc.ball(SPHERE_RADIUS)
          .setMass(NORMAL_MASS)
          .setFriction(0.5)
          .setRestitution(0.14),
        body
      );
    }

    const meshGroup = new THREE.Group();
    meshGroup.position.set(startX, startY, startZ);

    const accent = new THREE.Color(entry.color);

    // Outer sci-fi icosahedron shell
    const sphereGeo = new THREE.IcosahedronGeometry(SPHERE_RADIUS, 2);
    const coreMaterial = new THREE.MeshStandardMaterial({
      color: '#182442',
      emissive: accent,
      emissiveIntensity: 0.35,
      roughness: 0.25,
      metalness: 0.65,
      flatShading: true,
    });
    const coreMesh = new THREE.Mesh(sphereGeo, coreMaterial);
    coreMesh.castShadow = true;
    coreMesh.receiveShadow = true;
    meshGroup.add(coreMesh);

    // Equatorial neon bands so rolling rotation is clearly visible
    const bandGeo = new THREE.TorusGeometry(SPHERE_RADIUS * 1.02, 0.055, 8, 28);
    const bandMat = new THREE.MeshStandardMaterial({
      color: accent,
      emissive: accent,
      emissiveIntensity: 1.5,
    });
    const bandA = new THREE.Mesh(bandGeo, bandMat);
    coreMesh.add(bandA);

    const bandB = new THREE.Mesh(bandGeo, bandMat);
    bandB.rotation.x = Math.PI / 2;
    coreMesh.add(bandB);

    // Magnetic Anchor Visual Feedback Group (ring + 4 glowing magnetic clamps + floor glow disc)
    const anchorGroup = new THREE.Group();
    anchorGroup.visible = false;

    const anchorGeo = new THREE.TorusGeometry(SPHERE_RADIUS * 1.65, 0.09, 10, 32);
    const anchorMat = new THREE.MeshStandardMaterial({
      color: '#ffb800',
      emissive: '#ffb800',
      emissiveIntensity: 2.2,
      transparent: true,
      opacity: 0.95,
    });
    const anchorRing = new THREE.Mesh(anchorGeo, anchorMat);
    anchorRing.rotation.x = Math.PI / 2;
    anchorRing.position.y = -SPHERE_RADIUS * 0.65;
    anchorGroup.add(anchorRing);

    const discGeo = new THREE.CircleGeometry(SPHERE_RADIUS * 1.55, 24);
    const discMat = new THREE.MeshBasicMaterial({
      color: '#ffb800',
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
    });
    const disc = new THREE.Mesh(discGeo, discMat);
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = -SPHERE_RADIUS * 0.88;
    anchorGroup.add(disc);

    const clampGeo = new THREE.ConeGeometry(0.14, 0.52, 4);
    const clampMat = new THREE.MeshStandardMaterial({
      color: '#ffd866',
      emissive: '#ff9900',
      emissiveIntensity: 1.8,
      flatShading: true,
    });
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      const clamp = new THREE.Mesh(clampGeo, clampMat);
      clamp.position.set(
        Math.cos(a) * SPHERE_RADIUS * 1.35,
        -SPHERE_RADIUS * 0.55,
        Math.sin(a) * SPHERE_RADIUS * 1.35
      );
      clamp.rotation.x = Math.PI;
      anchorGroup.add(clamp);
    }

    meshGroup.add(anchorGroup);

    // Floating nameplate
    const nameplate = createNameplateSprite(
      entry.name,
      entry.color,
      entry.isHost,
      entry.avatarUrl
    );
    nameplate.position.set(0, 1.55, 0);
    meshGroup.add(nameplate);

    this.ctx.scene.add(meshGroup);

    return {
      id: entry.id,
      name: entry.name,
      color: entry.color,
      isBot: entry.isBot,
      isHost: entry.isHost,
      body,
      meshGroup,
      coreMesh,
      coreMaterial,
      anchorGroup,
      anchorRing,
      nameplate,
      anchored: false,
      grounded: false,
      jumpCooldown: 0,
      lastJumpSeq: 0,
      targetPos: new THREE.Vector3(startX, startY, startZ),
      targetQuat: new THREE.Quaternion(),
      hasSyncedState: false,
    };
  }

  private buildTetherVisuals(): void {
    for (let i = 0; i < this.actors.length - 1; i++) {
      const a = this.actors[i];
      const b = this.actors[i + 1];

      const positions = new Float32Array((CURVE_SEGMENTS + 1) * 3);
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));

      const material = new THREE.LineBasicMaterial({
        color: '#00f0ff',
        transparent: true,
        opacity: 0.95,
      });
      const line = new THREE.Line(geometry, material);
      line.frustumCulled = false;
      this.ctx.scene.add(line);

      const beads: THREE.Mesh[] = [];
      for (let k = 0; k < 7; k++) {
        const beadGeo = new THREE.SphereGeometry(0.11, 8, 8);
        const beadMat = new THREE.MeshBasicMaterial({ color: '#00f0ff' });
        const bead = new THREE.Mesh(beadGeo, beadMat);
        this.ctx.scene.add(bead);
        beads.push(bead);
      }

      this.tetherVisuals.push({
        aId: a.id,
        bId: b.id,
        line,
        geometry,
        material,
        beads,
      });
    }
  }

  private spawnActorsFromSession(): void {
    this.clearActorsAndTethers();

    const players = this.ctx.bridge.getPlayers();
    const roster: Array<{
      id: string;
      name: string;
      color: string;
      isBot: boolean;
      isHost: boolean;
      avatarUrl?: string;
    }> = players.map((p: PlayerProfile) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      isBot: false,
      isHost: Boolean(p.isHost),
      avatarUrl: p.avatarUrl,
    }));

    // Solo fallback: spawn a Coop-Bot so tether physics are immediately playable in 1 tab
    if (roster.length === 1) {
      roster.push({
        id: '__coop_bot__',
        name: 'Coop-Bot',
        color: '#ff2e93',
        isBot: true,
        isHost: false,
      });
    }

    const spawnCenter = this.getCheckpointSpawnPos();
    const spacing = 2.4;
    const isHost = this.ctx.bridge.isHost();

    roster.forEach((entry, idx) => {
      const offsetX = (idx - (roster.length - 1) / 2) * spacing;
      const actor = this.createActorVisual(
        entry,
        spawnCenter.x + offsetX,
        spawnCenter.y + 1.4,
        spawnCenter.z,
        isHost
      );
      this.actors.push(actor);
      this.actorMap.set(actor.id, actor);
    });

    this.buildTetherVisuals();

    // Create damped Rapier Spring Joints between consecutive players (Host only)
    if (isHost && this.world) {
      for (let i = 0; i < this.actors.length - 1; i++) {
        const a = this.actors[i].body;
        const b = this.actors[i + 1].body;
        if (a && b) {
          const jointData = RAPIER.JointData.spring(
            TETHER_REST_LENGTH,
            16.0,
            4.5,
            { x: 0, y: 0, z: 0 },
            { x: 0, y: 0, z: 0 }
          );
          const joint = this.world.createImpulseJoint(jointData, a, b, true);
          this.tetherJoints.push(joint);
        }
      }
    }
  }

  private reconcileClientActors(snapshots: GtActorSnapshot[]): void {
    // Rebuild visuals if actor IDs changed compared to what Host is simulating
    const sameOrder =
      snapshots.length === this.actors.length &&
      snapshots.every((s, idx) => this.actors[idx]?.id === s.id);

    if (!sameOrder) {
      this.clearActorsAndTethers();
      const playersById = new Map(
        this.ctx.bridge.getPlayers().map((p) => [p.id, p])
      );

      for (const s of snapshots) {
        const profile = playersById.get(s.id);
        const actor = this.createActorVisual(
          {
            id: s.id,
            name: s.name,
            color: s.color,
            isBot: s.isBot,
            isHost: s.isHost,
            avatarUrl: profile?.avatarUrl,
          },
          s.px,
          s.py,
          s.pz,
          false
        );
        actor.hasSyncedState = true;
        this.actors.push(actor);
        this.actorMap.set(actor.id, actor);
      }
      this.buildTetherVisuals();
      this.renderHud();
    }
  }

  private handleSessionChange(): void {
    const isHost = this.ctx.bridge.isHost();
    if (isHost) {
      // Ensure Host has a physics world (e.g. if promoted from Client)
      if (!this.world) {
        this.initPhysicsWorld();
      }
      // Only rebuild if player IDs actually changed
      const players = this.ctx.bridge.getPlayers();
      const expectedIds =
        players.length === 1
          ? [players[0].id, '__coop_bot__']
          : players.map((p) => p.id);
      const currentIds = this.actors.map((a) => a.id);
      const changed =
        expectedIds.length !== currentIds.length ||
        expectedIds.some((id, idx) => currentIds[idx] !== id);

      if (changed) {
        this.spawnActorsFromSession();
        this.renderHud();
      }
    } else {
      // Client does not run cannon-es
      if (this.world) {
        clearPhysicsWorld(this.world);
        this.world = null;
        for (const a of this.actors) {
          a.body = null;
        }
      }
    }
  }

  private getCheckpointSpawnPos(): THREE.Vector3 {
    const def = this.checkpointIdx > 0 ? COURSE_PLATFORMS[3] : COURSE_PLATFORMS[0];
    return new THREE.Vector3(def.pos[0], def.pos[1] + def.size[1] / 2, def.pos[2]);
  }

  private respawnTeam(reason: string): void {
    const spawn = this.getCheckpointSpawnPos();
    const spacing = 2.4;
    this.actors.forEach((actor, idx) => {
      if (!actor.body) return;
      const offsetX = (idx - (this.actors.length - 1) / 2) * spacing;
      actor.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
      actor.body.setTranslation({ x: spawn.x + offsetX, y: spawn.y + 1.6, z: spawn.z }, true);
      actor.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      actor.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      actor.anchored = false;
    });
    this.showBanner(reason, 2.2);
  }

  private showBanner(text: string, duration = 2.0): void {
    this.statusBanner = text;
    this.statusBannerTimer = duration;
    this.renderHud();
  }

  private restartMatch(): void {
    if (!this.ctx.bridge.isHost()) return;
    this.elapsed = 0;
    this.falls = 0;
    this.checkpointIdx = 0;
    this.goalHoldTime = 0;
    this.won = false;
    this.finalScore = 0;
    this.respawnTeam('Neustart — Viel Erfolg!');
    this.ctx.bridge.sendPacket(PKT_GT_RESTART, {});
    this.renderHud();
  }

  private handlePacket(packet: NetworkPacket): void {
    if (packet.type === PKT_GT_INPUT && this.ctx.bridge.isHost()) {
      const payload = packet.payload as GtInputPacket | undefined;
      if (!payload) return;
      const existing = this.remoteInputs.get(packet.senderId);
      // Preserve highest jumpSeq so out-of-order packets never drop a jump
      const nextJumpSeq = existing
        ? Math.max(existing.jumpSeq, payload.jumpSeq)
        : payload.jumpSeq;
      this.remoteInputs.set(packet.senderId, {
        moveX: payload.moveX,
        moveZ: payload.moveZ,
        anchor: payload.anchor,
        jumpSeq: nextJumpSeq,
      });
    } else if (packet.type === PKT_GT_STATE && !this.ctx.bridge.isHost()) {
      const payload = packet.payload as GtStatePacket | undefined;
      if (!payload?.actors) return;

      this.reconcileClientActors(payload.actors);

      for (const item of payload.actors) {
        const actor = this.actorMap.get(item.id);
        if (!actor) continue;
        actor.targetPos.set(item.px, item.py, item.pz);
        actor.targetQuat.set(item.qx, item.qy, item.qz, item.qw);
        actor.anchored = item.anchored;

        // Snap immediately on first sync or large teleport (e.g. respawn)
        if (
          !actor.hasSyncedState ||
          actor.meshGroup.position.distanceToSquared(actor.targetPos) > 36
        ) {
          actor.meshGroup.position.copy(actor.targetPos);
          actor.coreMesh.quaternion.copy(actor.targetQuat);
          actor.hasSyncedState = true;
        }
      }

      const prevWon = this.won;
      const prevBanner = this.statusBanner;
      this.checkpointIdx = payload.checkpointIdx;
      this.falls = payload.falls;
      this.elapsed = payload.elapsed;
      this.won = payload.won;
      this.finalScore = payload.score;
      this.goalHoldTime = payload.goalProgress * 1.4;
      this.statusBanner = payload.banner;

      if (this.won !== prevWon || this.statusBanner !== prevBanner) {
        this.renderHud();
      }
    } else if (packet.type === PKT_GT_RESTART && !this.ctx.bridge.isHost()) {
      this.won = false;
      this.falls = 0;
      this.checkpointIdx = 0;
      this.elapsed = 0;
      this.goalHoldTime = 0;
      this.renderHud();
    }
  }

  private readLocalInput(): PlayerInputState {
    const axis = this.ctx.input.getMoveAxis();
    const spaceDown = this.ctx.input.isDown('Space');
    if (spaceDown && !this.prevSpaceDown) {
      this.localJumpSeq += 1;
    }
    this.prevSpaceDown = spaceDown;

    return {
      moveX: axis.x,
      moveZ: axis.z,
      anchor: this.leftMouseDown,
      jumpSeq: this.localJumpSeq,
    };
  }

  private computeBotInput(bot: SphereActor, human: SphereActor): PlayerInputState {
    if (!bot.body || !human.body) {
      return { moveX: 0, moveZ: 0, anchor: false, jumpSeq: bot.lastJumpSeq };
    }
    const hp = human.body.translation();
    const bp = bot.body.translation();
    const dx = hp.x - bp.x;
    const dz = hp.z - bp.z;
    const dist = Math.hypot(dx, dz);

    if (!human.grounded && bot.grounded && dist > 2.2) {
      return { moveX: 0, moveZ: 0, anchor: true, jumpSeq: bot.lastJumpSeq };
    }

    if (human.anchored && dist > 2.4) {
      const nx = dx / Math.max(dist, 0.001);
      const nz = dz / Math.max(dist, 0.001);
      const wantsJump = bot.grounded && dist > 4.2 && bot.jumpCooldown <= 0;
      return {
        moveX: nx,
        moveZ: nz,
        anchor: false,
        jumpSeq: wantsJump ? bot.lastJumpSeq + 1 : bot.lastJumpSeq,
      };
    }

    if (dist > 3.6) {
      return {
        moveX: (dx / dist) * 0.75,
        moveZ: (dz / dist) * 0.75,
        anchor: false,
        jumpSeq: bot.lastJumpSeq,
      };
    }

    return { moveX: 0, moveZ: 0, anchor: false, jumpSeq: bot.lastJumpSeq };
  }

  private isSphereGrounded(body: RAPIER.RigidBody): boolean {
    const t = body.translation();
    const px = t.x;
    const py = t.y;
    const pz = t.z;

    for (const p of COURSE_PLATFORMS) {
      const halfX = p.size[0] / 2 + 0.35;
      const halfZ = p.size[2] / 2 + 0.35;
      const topY = p.pos[1] + p.size[1] / 2;
      if (
        Math.abs(px - p.pos[0]) <= halfX &&
        Math.abs(pz - p.pos[2]) <= halfZ &&
        py >= topY + SPHERE_RADIUS - 0.35 &&
        py <= topY + SPHERE_RADIUS + 0.55
      ) {
        return true;
      }
    }
    return false;
  }

  private isOnPlatform(body: RAPIER.RigidBody, def: PlatformDef): boolean {
    const t = body.translation();
    const halfX = def.size[0] / 2 + 0.6;
    const halfZ = def.size[2] / 2 + 0.6;
    const topY = def.pos[1] + def.size[1] / 2;
    return (
      Math.abs(t.x - def.pos[0]) <= halfX &&
      Math.abs(t.z - def.pos[2]) <= halfZ &&
      t.y >= topY - 0.5 &&
      t.y <= topY + 4.2
    );
  }

  private applyElasticTethers(): void {
    // Soft clamped helper pull if distance exceeds TETHER_MAX_SAFE (supplements Rapier Spring Joint)
    const MAX_EXTRA_FORCE = 28;
    for (let i = 0; i < this.actors.length - 1; i++) {
      const actorA = this.actors[i];
      const actorB = this.actors[i + 1];
      const a = actorA.body;
      const b = actorB.body;
      if (!a || !b) continue;

      const pa = a.translation();
      const pb = b.translation();
      const dx = pb.x - pa.x;
      const dy = pb.y - pa.y;
      const dz = pb.z - pa.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist <= TETHER_MAX_SAFE || dist < 0.001) continue;

      const mag = Math.min(MAX_EXTRA_FORCE, (dist - TETHER_MAX_SAFE) * 10);
      const fx = (dx / dist) * mag;
      const fy = (dy / dist) * mag;
      const fz = (dz / dist) * mag;

      if (!actorA.anchored) {
        a.addForce({ x: fx, y: fy, z: fz }, true);
      }
      if (!actorB.anchored) {
        b.addForce({ x: -fx, y: -fy, z: -fz }, true);
      }
    }
  }

  private stepHostSimulation(dt: number): void {
    if (!this.world) {
      this.initPhysicsWorld();
      this.spawnActorsFromSession();
    }
    if (!this.world) return;

    if (!this.won) {
      this.elapsed += dt;
    }

    const localId = this.ctx.bridge.getLocalPlayer().id;
    const localInput = this.readLocalInput();

    const fixedStep = 1 / 60;
    this.physicsAccumulator += dt;
    let subSteps = 0;

    while (this.physicsAccumulator >= fixedStep && subSteps < 4) {
      this.physicsAccumulator -= fixedStep;
      subSteps++;

      for (const actor of this.actors) {
        if (!actor.body) continue;
        actor.grounded = this.isSphereGrounded(actor.body);
        if (actor.jumpCooldown > 0) {
          actor.jumpCooldown = Math.max(0, actor.jumpCooldown - fixedStep);
        }

        let input: PlayerInputState;
        if (actor.id === localId) {
          input = localInput;
        } else if (actor.isBot) {
          input = this.computeBotInput(actor, this.actors[0]);
        } else {
          input = this.remoteInputs.get(actor.id) ?? {
            moveX: 0,
            moveZ: 0,
            anchor: false,
            jumpSeq: actor.lastJumpSeq,
          };
        }

        // Magnetic Anchor (Left Mouse Button) -> RigidBodyType.Fixed so player is bolted rock-solid!
        const wantsAnchor = input.anchor && actor.grounded && !this.won;
        if (wantsAnchor !== actor.anchored) {
          actor.anchored = wantsAnchor;
          actor.body.setBodyType(
            wantsAnchor ? RAPIER.RigidBodyType.Fixed : RAPIER.RigidBodyType.Dynamic,
            true
          );
          if (wantsAnchor) {
            actor.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
            actor.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
            const pos = actor.body.translation();
            this.ctx.sound.playAnchorLock();
            this.ctx.addCameraShake(0.18, 0.16);
            this.ctx.spawnParticleBurst(
              new THREE.Vector3(pos.x, pos.y - 0.5, pos.z),
              '#ffb800',
              14,
              5.2
            );
          }
        }

        if (!actor.anchored && !this.won) {
          actor.body.resetForces(true);
          const moveForce = actor.grounded ? 44 : 20;
          if (input.moveX !== 0 || input.moveZ !== 0) {
            actor.body.addForce({ x: input.moveX * moveForce, y: 0, z: input.moveZ * moveForce }, true);
          }

          // Jump (Space) via latched sequence counter
          if (input.jumpSeq > actor.lastJumpSeq) {
            actor.lastJumpSeq = input.jumpSeq;
            if (actor.jumpCooldown <= 0) {
              const lv = actor.body.linvel();
              const pos = actor.body.translation();
              if (actor.grounded) {
                actor.body.setLinvel(
                  {
                    x: lv.x + input.moveX * 3.8,
                    y: 10.8,
                    z: lv.z + input.moveZ * 3.8,
                  },
                  true
                );
                actor.jumpCooldown = 0.42;
                this.ctx.sound.playJump();
                this.ctx.spawnParticleBurst(
                  new THREE.Vector3(pos.x, pos.y - 0.5, pos.z),
                  actor.color,
                  10,
                  4.5
                );
              } else {
                actor.body.setLinvel(
                  {
                    x: lv.x + input.moveX * 2.4,
                    y: Math.max(lv.y, 4.5),
                    z: lv.z + input.moveZ * 2.4,
                  },
                  true
                );
                actor.jumpCooldown = 0.85;
                this.ctx.sound.playJump();
              }
            }
          }
        }
      }

      this.applyElasticTethers();
      this.world.step();

      // Clamp maximum velocity to prevent any physics-spike catapulting
      for (const actor of this.actors) {
        if (!actor.body || actor.anchored) continue;
        const lv = actor.body.linvel();
        const speed = Math.hypot(lv.x, lv.y, lv.z);
        if (speed > 18) {
          const s = 18 / speed;
          actor.body.setLinvel({ x: lv.x * s, y: lv.y * s, z: lv.z * s }, true);
        }
      }
    }

    // Sync visuals from Rapier bodies
    for (const actor of this.actors) {
      if (!actor.body) continue;
      const t = actor.body.translation();
      const r = actor.body.rotation();
      actor.meshGroup.position.set(t.x, t.y, t.z);
      actor.coreMesh.quaternion.set(r.x, r.y, r.z, r.w);
    }

    // Void fall / Checkpoint / Goal checks
    if (!this.won) {
      const someoneFell = this.actors.some((a) => a.body && a.body.translation().y < -16);
      if (someoneFell) {
        this.falls += 1;
        this.ctx.sound.playSubDrop();
        this.ctx.addCameraShake(0.55, 0.4);
        this.respawnTeam('Tether-Absturz! Team zurückgesetzt.');
      }

      if (this.checkpointIdx === 0) {
        const cpPlatform = COURSE_PLATFORMS[3];
        if (this.actors.every((a) => a.body && this.isOnPlatform(a.body, cpPlatform))) {
          this.checkpointIdx = 1;
          this.showBanner('★ Checkpoint erreicht!', 2.4);
        }
      }

      const goalPlatform = COURSE_PLATFORMS[COURSE_PLATFORMS.length - 1];
      const livingActors = this.actors.filter((a) => a.body && a.body.translation().y > -12);
      const allOnGoal =
        livingActors.length > 0 &&
        livingActors.every((a) => a.body && this.isOnPlatform(a.body, goalPlatform));
      if (allOnGoal) {
        this.goalHoldTime = 1.4;
        this.triggerVictory();
      } else {
        this.goalHoldTime = 0;
      }
    }

    // Broadcast authoritative World State to all Clients (25 Hz)
    this.netSendTimer += dt;
    if (this.netSendTimer >= NET_SYNC_INTERVAL) {
      this.netSendTimer = 0;
      const packet: GtStatePacket = {
        actors: this.actors.map((a) => {
          const t = a.body ? a.body.translation() : a.meshGroup.position;
          const v = a.body ? a.body.linvel() : { x: 0, y: 0, z: 0 };
          const q = a.body ? a.body.rotation() : a.coreMesh.quaternion;
          return {
            id: a.id,
            name: a.name,
            color: a.color,
            isBot: a.isBot,
            isHost: a.isHost,
            px: Math.round(t.x * 100) / 100,
            py: Math.round(t.y * 100) / 100,
            pz: Math.round(t.z * 100) / 100,
            vx: Math.round(v.x * 100) / 100,
            vy: Math.round(v.y * 100) / 100,
            vz: Math.round(v.z * 100) / 100,
            qx: Math.round(q.x * 1000) / 1000,
            qy: Math.round(q.y * 1000) / 1000,
            qz: Math.round(q.z * 1000) / 1000,
            qw: Math.round(q.w * 1000) / 1000,
            anchored: a.anchored,
          };
        }),
        checkpointIdx: this.checkpointIdx,
        falls: this.falls,
        elapsed: this.elapsed,
        won: this.won,
        score: this.finalScore,
        goalProgress: Math.min(1, this.goalHoldTime / 1.4),
        banner: this.statusBanner,
      };
      this.ctx.bridge.sendPacket(PKT_GT_STATE, packet);
    }
  }

  private stepClientSimulation(dt: number): void {
    const input = this.readLocalInput();
    const urgentChange =
      input.jumpSeq !== this.prevSentJumpSeq || input.anchor !== this.prevSentAnchor;

    // Send local inputs continuously (~45 Hz) or immediately on Jump/Anchor change
    this.netSendTimer += dt;
    if (urgentChange || this.netSendTimer >= NET_SYNC_INTERVAL) {
      this.netSendTimer = 0;
      this.prevSentJumpSeq = input.jumpSeq;
      this.prevSentAnchor = input.anchor;
      // Broadcast without targetId so Host always receives it reliably
      this.ctx.bridge.sendPacket<GtInputPacket>(PKT_GT_INPUT, input);
    }

    // Pure visual interpolation — zero local physics fighting
    const t = smoothNetLerp(dt, 0.28);
    for (const actor of this.actors) {
      actor.meshGroup.position.lerp(actor.targetPos, t);
      actor.coreMesh.quaternion.slerp(actor.targetQuat, t);
    }
  }

  private triggerVictory(): void {
    this.won = true;
    this.ctx.sound.playStageFanfare();
    this.ctx.addCameraShake(0.35, 0.3);
    const goalPlatform = COURSE_PLATFORMS[COURSE_PLATFORMS.length - 1];
    const gx = goalPlatform.pos[0];
    const gy = goalPlatform.pos[1] + 2.2;
    const gz = goalPlatform.pos[2];
    const confettiColors = ['#00ff9d', '#ffb800', '#00f0ff', '#ff2e93'];
    confettiColors.forEach((col, i) => {
      this.ctx.spawnParticleBurst(
        new THREE.Vector3(gx + (i - 1.5) * 1.4, gy, gz),
        col,
        22,
        9.5
      );
    });
    this.showBanner('★ ZIEL ERREICHT! +TafelCoins!', 4.0);
    this.finalScore = Math.max(
      100,
      Math.round(2500 - this.elapsed * 18 - this.falls * 220)
    );

    const scores: Record<string, number> = {};
    const winnerIds: string[] = [];
    for (const player of this.ctx.bridge.getPlayers()) {
      scores[player.id] = this.finalScore;
      winnerIds.push(player.id);
    }

    this.ctx.bridge.reportScore({
      gameId: this.id,
      scores,
      winnerIds,
      durationMs: Math.round(this.elapsed * 1000),
      completed: true,
      meta: { falls: this.falls },
    });

    this.renderHud();
  }

  private updateTetherVisuals(): void {
    let maxTension = 0;
    for (const tv of this.tetherVisuals) {
      const a = this.actorMap.get(tv.aId);
      const b = this.actorMap.get(tv.bId);
      if (!a || !b) continue;

      this.tmpVecA.copy(a.meshGroup.position);
      this.tmpVecB.copy(b.meshGroup.position);

      const dist = this.tmpVecA.distanceTo(this.tmpVecB);
      const tension = THREE.MathUtils.clamp(
        (dist - TETHER_REST_LENGTH) / (TETHER_MAX_SAFE - TETHER_REST_LENGTH + 2.5),
        0,
        1
      );
      if (tension > maxTension) maxTension = tension;

      const color = new THREE.Color();
      if (tension < 0.5) {
        color.lerpColors(
          new THREE.Color('#00f0ff'),
          new THREE.Color('#ffb800'),
          tension * 2
        );
      } else {
        color.lerpColors(
          new THREE.Color('#ffb800'),
          new THREE.Color('#ff2e63'),
          (tension - 0.5) * 2
        );
      }
      tv.material.color.copy(color);

      const sag = Math.max(0, (TETHER_REST_LENGTH - dist) * 0.28);
      this.tmpMid.addVectors(this.tmpVecA, this.tmpVecB).multiplyScalar(0.5);
      this.tmpMid.y -= sag;

      const posAttr = tv.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i <= CURVE_SEGMENTS; i++) {
        const u = i / CURVE_SEGMENTS;
        const inv = 1 - u;
        const x = inv * inv * this.tmpVecA.x + 2 * inv * u * this.tmpMid.x + u * u * this.tmpVecB.x;
        const y = inv * inv * this.tmpVecA.y + 2 * inv * u * this.tmpMid.y + u * u * this.tmpVecB.y;
        const z = inv * inv * this.tmpVecA.z + 2 * inv * u * this.tmpMid.z + u * u * this.tmpVecB.z;
        posAttr.setXYZ(i, x, y, z);
      }
      posAttr.needsUpdate = true;

      const beadCount = tv.beads.length;
      for (let k = 0; k < beadCount; k++) {
        const u = (k + 1) / (beadCount + 1);
        const inv = 1 - u;
        const bx = inv * inv * this.tmpVecA.x + 2 * inv * u * this.tmpMid.x + u * u * this.tmpVecB.x;
        const by = inv * inv * this.tmpVecA.y + 2 * inv * u * this.tmpMid.y + u * u * this.tmpVecB.y;
        const bz = inv * inv * this.tmpVecA.z + 2 * inv * u * this.tmpMid.z + u * u * this.tmpVecB.z;
        tv.beads[k].position.set(bx, by, bz);
        (tv.beads[k].material as THREE.MeshBasicMaterial).color.copy(color);
      }
    }
    this.ctx.sound.setTetherHum(this.won ? 0 : maxTension);
  }

  public update(dt: number): void {
    if (this.ctx.bridge.isHost()) {
      this.stepHostSimulation(dt);
    } else {
      this.stepClientSimulation(dt);
    }

    // Update magnetic anchor visual feedback on all spheres
    for (const actor of this.actors) {
      actor.anchorGroup.visible = actor.anchored;
      if (actor.anchored) {
        actor.anchorRing.rotation.z += dt * 5.0;
        actor.coreMaterial.emissive.set('#ffb800');
        actor.coreMaterial.emissiveIntensity = 0.85 + Math.sin(this.elapsed * 12) * 0.2;
      } else {
        actor.coreMaterial.emissive.set(actor.color);
        actor.coreMaterial.emissiveIntensity = 0.35;
      }
    }

    this.updateTetherVisuals();

    if (this.goalRingA) {
      this.goalRingA.rotation.y += dt * 1.2;
      this.goalRingA.rotation.x += dt * 0.4;
    }
    if (this.goalRingB) {
      this.goalRingB.rotation.y -= dt * 0.8;
      this.goalRingB.rotation.z += dt * 0.5;
    }
    if (this.checkpointBeacon) {
      this.checkpointBeacon.rotation.y += dt * 1.8;
      const mat = this.checkpointBeacon.material as THREE.MeshStandardMaterial;
      mat.color.set(this.checkpointIdx > 0 ? '#00ff9d' : '#ffb800');
      mat.emissive.set(this.checkpointIdx > 0 ? '#00ff9d' : '#ffb800');
    }
    if (this.starfield) {
      this.starfield.rotation.y += dt * 0.012;
    }

    // Smooth camera tracking the team centroid
    if (this.actors.length > 0) {
      let cx = 0;
      let cy = 0;
      let cz = 0;
      for (const a of this.actors) {
        cx += a.meshGroup.position.x;
        cy += Math.max(a.meshGroup.position.y, -4);
        cz += a.meshGroup.position.z;
      }
      cx /= this.actors.length;
      cy /= this.actors.length;
      cz /= this.actors.length;

      this.camTarget.lerp(new THREE.Vector3(cx, cy + 0.5, cz), Math.min(1, dt * 5));
      this.ctx.camera.position.lerp(
        new THREE.Vector3(cx * 0.85, cy + 12.2, cz + 14.5),
        Math.min(1, dt * 4.2)
      );
      this.ctx.camera.lookAt(this.camTarget);
    }

    if (this.statusBannerTimer > 0 && this.ctx.bridge.isHost()) {
      this.statusBannerTimer -= dt;
      if (this.statusBannerTimer <= 0) {
        this.statusBanner = '';
        this.renderHud();
      }
    }

    this.hudTimer += dt;
    if (this.hudTimer >= 0.15 && !this.won) {
      this.hudTimer = 0;
      this.updateLiveHudNumbers();
    }
  }

  private updateLiveHudNumbers(): void {
    const timeEl = this.ctx.uiContainer.querySelector('[data-gt-time]');
    const fallsEl = this.ctx.uiContainer.querySelector('[data-gt-falls]');
    const cpEl = this.ctx.uiContainer.querySelector('[data-gt-cp]');
    const anchorEl = this.ctx.uiContainer.querySelector('[data-gt-anchor]');

    if (timeEl) timeEl.textContent = `${this.elapsed.toFixed(1)}s`;
    if (fallsEl) fallsEl.textContent = String(this.falls);
    if (cpEl) cpEl.textContent = this.checkpointIdx > 0 ? 'Aktiv' : 'Start';

    const localActor = this.actorMap.get(this.ctx.bridge.getLocalPlayer().id);
    if (anchorEl && localActor) {
      anchorEl.textContent = localActor.anchored ? 'VERANKERT' : 'FREI';
      anchorEl.classList.toggle('is-anchored', localActor.anchored);
    }
  }

  private renderHud(): void {
    const isHost = this.ctx.bridge.isHost();
    const isSoloBot = this.actors.some((a) => a.isBot);

    this.ctx.uiContainer.innerHTML = `
      <div class="ta-game-hud">
        <div class="ta-gt-stats">
          <div class="ta-stat-box">
            <span class="ta-stat-label">Zeit</span>
            <strong data-gt-time>${this.elapsed.toFixed(1)}s</strong>
          </div>
          <div class="ta-stat-box">
            <span class="ta-stat-label">Abstürze</span>
            <strong data-gt-falls>${this.falls}</strong>
          </div>
          <div class="ta-stat-box">
            <span class="ta-stat-label">Checkpoint</span>
            <strong data-gt-cp>${this.checkpointIdx > 0 ? 'Aktiv' : 'Start'}</strong>
          </div>
          <div class="ta-stat-box">
            <span class="ta-stat-label">Magnet-Anker</span>
            <strong class="ta-anchor-badge" data-gt-anchor>FREI</strong>
          </div>
        </div>

        ${
          this.statusBanner
            ? `<div class="ta-gt-banner">${this.statusBanner}</div>`
            : ''
        }

        ${
          this.won
            ? `
          <div class="ta-victory-modal">
            <div class="ta-victory-card">
              <span class="ta-victory-eyebrow">ZIELPLATTFORM ERREICHT</span>
              <h2>Mission erfüllt!</h2>
              <div class="ta-victory-metrics">
                <div><span>Team-Score</span><strong>${this.finalScore}</strong></div>
                <div><span>Zeit</span><strong>${this.elapsed.toFixed(1)}s</strong></div>
                <div><span>Abstürze</span><strong>${this.falls}</strong></div>
              </div>
              <div class="ta-victory-actions">
                ${
                  isHost
                    ? `
                  <button class="ta-btn ta-btn-primary" data-gt-restart>Nochmal spielen</button>
                  <button class="ta-btn ta-btn-ghost" data-gt-lobby>Zurück zur Lobby</button>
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
          <div class="ta-key-group"><kbd>WASD</kbd> / <kbd>↑↓←→</kbd> Rollen</div>
          <div class="ta-key-group"><kbd>Leertaste</kbd> Springen</div>
          <div class="ta-key-group"><kbd>Linksklick halten</kbd> Magnet-Anker</div>
          ${
            isSoloBot
              ? '<div class="ta-dev-tip">Solo-Testmodus: Coop-Bot aktiv (öffne 2. Tab für Multi-Tab Coop)</div>'
              : ''
          }
        </div>
      </div>
    `;

    const restartBtn = this.ctx.uiContainer.querySelector<HTMLButtonElement>('[data-gt-restart]');
    if (restartBtn) {
      restartBtn.addEventListener('click', () => this.restartMatch());
    }
    const lobbyBtn = this.ctx.uiContainer.querySelector<HTMLButtonElement>('[data-gt-lobby]');
    if (lobbyBtn) {
      lobbyBtn.addEventListener('click', () => this.ctx.returnToLobby());
    }
  }

  public destroy(): void {
    const dom = this.ctx.renderer.domElement;
    dom.removeEventListener('pointerdown', this.boundPointerDown);
    window.removeEventListener('pointerup', this.boundPointerUp);
    window.removeEventListener('pointercancel', this.boundPointerUp);
    window.removeEventListener('blur', this.boundWindowBlur);

    this.unsubPacket?.();
    this.unsubSession?.();
    this.unsubPacket = null;
    this.unsubSession = null;

    if (this.world) {
      clearPhysicsWorld(this.world);
      this.world = null;
    }

    this.actors = [];
    this.actorMap.clear();
    this.tetherVisuals = [];
    this.remoteInputs.clear();
    this.starfield = null;
    this.goalRingA = null;
    this.goalRingB = null;
    this.checkpointBeacon = null;
  }
}

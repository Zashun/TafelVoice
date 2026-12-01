import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import type { IMinigame, MinigameContext } from '../../core/GameManager';
import { smoothNetLerp, type NetworkPacket } from '../../core/HostBridge';
import {
  clearPhysicsWorld,
  createNameplateSprite,
  createStarfield,
  disposeObject3D,
} from '../../core/ProceduralUtils';

type TeamId = 'blue' | 'orange';

interface BoostPad {
  x: number;
  z: number;
  cooldown: number;
  orbMesh: THREE.Mesh;
}

interface BuggyActor {
  id: string;
  name: string;
  team: TeamId;
  isBot: boolean;
  body: CANNON.Body | null;
  group: THREE.Group;
  bodyPivot: THREE.Group;
  wheels: THREE.Mesh[]; // [FL, RL, FR, RR]
  flameMesh: THREE.Mesh;
  pos: THREE.Vector3;
  prevPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  yaw: number;
  targetYaw: number;
  boost: number;
  boosting: boolean;
  jumpCooldown: number;
  airJumpsLeft: number;
  dashFlipTimer: number;
  dashFlipAxisX: number;
  dashFlipAxisZ: number;
  wheelSuspY: [number, number, number, number];
  wheelSuspVel: [number, number, number, number];
  prevVelY: number;
  steerVisual: number;
  lastJumpSeq: number;
  hasSynced: boolean;
}

interface TbInputPacket {
  throttle: number;
  steer: number;
  jumpSeq: number;
  boost: boolean;
}

interface TbStatePacket {
  cars: Array<{
    id: string;
    px: number;
    py: number;
    pz: number;
    yaw: number;
    boost: number;
    boosting: boolean;
  }>;
  ball: {
    px: number;
    py: number;
    pz: number;
    qx: number;
    qy: number;
    qz: number;
    qw: number;
  };
  padReady: boolean[];
  scoreBlue: number;
  scoreOrange: number;
  timeLeft: number;
  wonTeam: TeamId | null;
  banner: string;
  goalReplayTimer?: number;
  goalScorerId?: string | null;
  goalExplosionPos?: [number, number, number] | null;
  goalExplosionColor?: string | null;
}

const PKT_TB_INPUT = 'TB_INPUT';
const PKT_TB_STATE = 'TB_STATE';
const PKT_TB_RESTART = 'TB_RESTART';

const ARENA_HALF_W = 28; // +55% larger stadium width
const ARENA_HALF_L = 40; // +54% larger stadium length
const GOAL_HALF_W = 7.2;
const BALL_RADIUS = 2.0;
const GOALS_TO_WIN = 3;
const MATCH_DURATION = 150;
const NET_SYNC_INTERVAL = 1 / 25;

export class TurboBallGame implements IMinigame {
  public readonly id = 'turbo-ball';
  public readonly title = 'Turbo Ball';

  private ctx!: MinigameContext;
  private world: CANNON.World | null = null;
  private carPhysicsMat: CANNON.Material | null = null;
  private ballPhysicsMat: CANNON.Material | null = null;
  private groundPhysicsMat: CANNON.Material | null = null;

  private ballBody: CANNON.Body | null = null;
  private ballMesh!: THREE.Mesh;
  private ballTargetPos = new THREE.Vector3(0, BALL_RADIUS + 0.5, 0);
  private ballTargetQuat = new THREE.Quaternion();

  private cars: BuggyActor[] = [];
  private carMap = new Map<string, BuggyActor>();
  private boostPads: BoostPad[] = [];
  private remoteInputs = new Map<string, TbInputPacket>();

  private scoreBlue = 0;
  private scoreOrange = 0;
  private timeLeft = MATCH_DURATION;
  private wonTeam: TeamId | null = null;
  private kickoffPause = 0;
  private banner = '';
  private bannerTimer = 0;

  private physicsAcc = 0;
  private netTimer = 0;
  private hudTimer = 0;
  private kickSoundCooldown = 0;
  private driftSoundCooldown = 0;
  private lastTouchedByPlayerId: string | null = null;
  private goalReplayTimer = 0;
  private goalScorerId: string | null = null;
  private goalExplosionPos: [number, number, number] | null = null;
  private goalExplosionColor: string | null = null;
  private shockwaveRing: THREE.Mesh | null = null;
  private shockwaveAge = 0;
  private lastClientReplayTriggered = false;

  private leftMouseDown = false;
  private ballCamEnabled = true;
  private prevSpaceDown = false;
  private prevCDown = false;
  private localJumpSeq = 0;
  private prevSentJumpSeq = 0;
  private prevLocalBoosting = false;

  private unsubPacket: (() => void) | null = null;
  private unsubSession: (() => void) | null = null;

  private boundPointerDown: (e: PointerEvent) => void;
  private boundPointerUp: (e: PointerEvent) => void;
  private boundContextMenu: (e: MouseEvent) => void;
  private boundBlur: () => void;

  constructor() {
    this.boundPointerDown = (e) => {
      if (e.button === 0) this.leftMouseDown = true;
      else if (e.button === 2) {
        this.ballCamEnabled = !this.ballCamEnabled;
        this.ctx.sound.playUiClick();
      }
    };
    this.boundPointerUp = (e) => {
      if (e.button === 0 || e.type === 'pointercancel') this.leftMouseDown = false;
    };
    this.boundContextMenu = (e) => e.preventDefault();
    this.boundBlur = () => {
      this.leftMouseDown = false;
    };
  }

  public init(context: MinigameContext): void {
    this.ctx = context;
    this.world = null;
    this.cars = [];
    this.carMap.clear();
    this.boostPads = [];
    this.remoteInputs.clear();

    this.scoreBlue = 0;
    this.scoreOrange = 0;
    this.timeLeft = MATCH_DURATION;
    this.wonTeam = null;
    this.kickoffPause = 0;
    this.banner = 'Anpfiff! Erste Mannschaft mit 3 Toren gewinnt!';
    this.bannerTimer = 2.6;
    this.physicsAcc = 0;
    this.netTimer = 0;
    this.hudTimer = 0;
    this.kickSoundCooldown = 0;
    this.leftMouseDown = false;
    this.ballCamEnabled = true;
    this.prevSpaceDown = false;
    this.prevCDown = false;
    this.localJumpSeq = 0;
    this.prevSentJumpSeq = 0;
    this.prevLocalBoosting = false;

    if (this.ctx.bridge.isHost()) {
      this.initPhysicsWorld();
    }
    this.buildStadiumArena();
    this.buildBall();
    this.spawnCars();
    this.renderHud();

    const dom = this.ctx.renderer.domElement;
    dom.addEventListener('pointerdown', this.boundPointerDown);
    dom.addEventListener('contextmenu', this.boundContextMenu);
    window.addEventListener('pointerup', this.boundPointerUp);
    window.addEventListener('pointercancel', this.boundPointerUp);
    window.addEventListener('blur', this.boundBlur);

    this.unsubPacket = this.ctx.bridge.onPacket((p) => this.handlePacket(p));
    this.unsubSession = this.ctx.bridge.onSessionChange(() => {
      this.rebuildCars();
    });
  }

  private initPhysicsWorld(): void {
    if (this.world) clearPhysicsWorld(this.world);
    this.world = new CANNON.World({
      gravity: new CANNON.Vec3(0, -22, 0),
    });
    this.world.broadphase = new CANNON.SAPBroadphase(this.world);
    this.world.allowSleep = false;

    this.carPhysicsMat = new CANNON.Material('car');
    this.ballPhysicsMat = new CANNON.Material('ball');
    this.groundPhysicsMat = new CANNON.Material('ground');

    // ZERO friction between car collider and ground/walls so arcade driving NEVER sticks!
    this.world.addContactMaterial(
      new CANNON.ContactMaterial(this.carPhysicsMat, this.groundPhysicsMat, {
        friction: 0.0,
        restitution: 0.06,
      })
    );
    this.world.addContactMaterial(
      new CANNON.ContactMaterial(this.ballPhysicsMat, this.groundPhysicsMat, {
        friction: 0.18,
        restitution: 0.78,
      })
    );
    this.world.addContactMaterial(
      new CANNON.ContactMaterial(this.carPhysicsMat, this.ballPhysicsMat, {
        friction: 0.1,
        restitution: 0.85,
      })
    );

    // Floor & Ceiling
    this.world.addBody(
      new CANNON.Body({
        mass: 0,
        material: this.groundPhysicsMat,
        shape: new CANNON.Box(new CANNON.Vec3(ARENA_HALF_W + 3, 1, ARENA_HALF_L + 6)),
        position: new CANNON.Vec3(0, -1, 0),
      })
    );
    this.world.addBody(
      new CANNON.Body({
        mass: 0,
        material: this.groundPhysicsMat,
        shape: new CANNON.Box(new CANNON.Vec3(ARENA_HALF_W + 3, 1, ARENA_HALF_L + 6)),
        position: new CANNON.Vec3(0, 16, 0),
      })
    );

    // Side vertical walls + 45° sloped bank ramps so cars & ball can ride up the walls!
    for (const side of [-1, 1]) {
      this.world.addBody(
        new CANNON.Body({
          mass: 0,
          material: this.groundPhysicsMat,
          shape: new CANNON.Box(new CANNON.Vec3(1, 9, ARENA_HALF_L + 2)),
          position: new CANNON.Vec3(side * (ARENA_HALF_W + 1), 8, 0),
        })
      );

      // Sloped side ramp
      const rampBody = new CANNON.Body({
        mass: 0,
        material: this.groundPhysicsMat,
        shape: new CANNON.Box(new CANNON.Vec3(1.8, 0.3, ARENA_HALF_L - 2)),
        position: new CANNON.Vec3(side * (ARENA_HALF_W - 0.9), 0.7, 0),
      });
      rampBody.quaternion.setFromEuler(0, 0, side * 0.62);
      this.world.addBody(rampBody);
    }

    // End walls with Goal openings + Back net wall
    const wingW = (ARENA_HALF_W - GOAL_HALF_W) / 2;
    for (const end of [-1, 1]) {
      for (const side of [-1, 1]) {
        this.world.addBody(
          new CANNON.Body({
            mass: 0,
            material: this.groundPhysicsMat,
            shape: new CANNON.Box(new CANNON.Vec3(wingW, 9, 1)),
            position: new CANNON.Vec3(side * (GOAL_HALF_W + wingW), 8, end * (ARENA_HALF_L + 1)),
          })
        );
      }
      // Crossbar wall above goal
      this.world.addBody(
        new CANNON.Body({
          mass: 0,
          material: this.groundPhysicsMat,
          shape: new CANNON.Box(new CANNON.Vec3(GOAL_HALF_W + 1, 5, 1)),
          position: new CANNON.Vec3(0, 11.2, end * (ARENA_HALF_L + 1)),
        })
      );
      // Back of goal net
      this.world.addBody(
        new CANNON.Body({
          mass: 0,
          material: this.groundPhysicsMat,
          shape: new CANNON.Box(new CANNON.Vec3(GOAL_HALF_W + 1, 5, 1)),
          position: new CANNON.Vec3(0, 4, end * (ARENA_HALF_L + 4.8)),
        })
      );
    }
  }

  private createPitchTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 1024;
    const c = canvas.getContext('2d')!;

    // Striped vibrant cyber-stadium turf
    const stripes = 12;
    const stripeH = canvas.height / stripes;
    for (let i = 0; i < stripes; i++) {
      c.fillStyle = i % 2 === 0 ? '#123a42' : '#0f3038';
      c.fillRect(0, i * stripeH, canvas.width, stripeH);
    }

    // Crisp glowing stadium pitch markings
    c.strokeStyle = 'rgba(0, 240, 255, 0.75)';
    c.lineWidth = 8;
    c.strokeRect(24, 24, canvas.width - 48, canvas.height - 48);

    // Halfway line & center circle
    c.beginPath();
    c.moveTo(24, 512);
    c.lineTo(canvas.width - 24, 512);
    c.stroke();

    c.beginPath();
    c.arc(512, 512, 128, 0, Math.PI * 2);
    c.stroke();

    // Penalty boxes (Orange top, Blue bottom)
    c.strokeStyle = 'rgba(255, 123, 0, 0.85)';
    c.strokeRect(272, 24, 480, 180);
    c.strokeStyle = 'rgba(0, 180, 255, 0.85)';
    c.strokeRect(272, canvas.height - 204, 480, 180);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildStadiumArena(): void {
    const { scene, camera } = this.ctx;
    scene.background = new THREE.Color('#091326');
    scene.fog = new THREE.FogExp2('#091326', 0.0055);

    camera.position.set(0, 14, 24);
    camera.lookAt(0, 2, 0);

    // Bright stadium floodlighting
    scene.add(new THREE.HemisphereLight('#d6f6ff', '#1e2847', 1.35));
    const sun = new THREE.DirectionalLight('#fff8eb', 1.5);
    sun.position.set(18, 34, 16);
    sun.castShadow = true;
    scene.add(sun);

    scene.add(createStarfield(800, 170));

    // Illuminated Stadium Pitch
    const pitchTex = this.createPitchTexture();
    const pitch = new THREE.Mesh(
      new THREE.PlaneGeometry(ARENA_HALF_W * 2, ARENA_HALF_L * 2),
      new THREE.MeshStandardMaterial({
        map: pitchTex,
        roughness: 0.45,
        metalness: 0.2,
      })
    );
    pitch.rotation.x = -Math.PI / 2;
    pitch.receiveShadow = true;
    scene.add(pitch);

    // Sloped Neon Side Ramps + Translucent Stadium Glass Walls
    const rampMat = new THREE.MeshStandardMaterial({
      color: '#193159',
      emissive: '#00f0ff',
      emissiveIntensity: 0.22,
      roughness: 0.35,
      metalness: 0.5,
    });
    const glassMat = new THREE.MeshBasicMaterial({
      color: '#2b5ea8',
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
    });

    for (const side of [-1, 1]) {
      // Visual sloped side ramp
      const ramp = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.28, ARENA_HALF_L * 2 - 4), rampMat);
      ramp.position.set(side * (ARENA_HALF_W - 0.9), 0.7, 0);
      ramp.rotation.z = side * 0.62;
      ramp.receiveShadow = true;
      scene.add(ramp);

      // Glass wall above ramp
      const wall = new THREE.Mesh(new THREE.PlaneGeometry(ARENA_HALF_L * 2, 11), glassMat);
      wall.position.set(side * ARENA_HALF_W, 7.0, 0);
      wall.rotation.y = Math.PI / 2;
      scene.add(wall);

      // Glowing top stadium rail
      const rail = new THREE.Mesh(
        new THREE.BoxGeometry(0.35, 0.35, ARENA_HALF_L * 2),
        new THREE.MeshStandardMaterial({ color: '#00f0ff', emissive: '#00f0ff', emissiveIntensity: 1.5 })
      );
      rail.position.set(side * ARENA_HALF_W, 12.4, 0);
      scene.add(rail);
    }

    // 4 Corner Stadium Floodlight Towers
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const tower = new THREE.Mesh(
          new THREE.CylinderGeometry(0.35, 0.55, 16, 6),
          new THREE.MeshStandardMaterial({ color: '#1b2b4d', metalness: 0.65, roughness: 0.35 })
        );
        tower.position.set(sx * (ARENA_HALF_W + 1.2), 8, sz * (ARENA_HALF_L + 1.2));
        scene.add(tower);

        const lamp = new THREE.Mesh(
          new THREE.BoxGeometry(2.2, 0.8, 1.0),
          new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#dff6ff', emissiveIntensity: 2.0 })
        );
        lamp.position.set(sx * (ARENA_HALF_W + 0.6), 16.2, sz * (ARENA_HALF_L + 0.6));
        lamp.lookAt(0, 0, 0);
        scene.add(lamp);
      }
    }

    // Glowing Team Goals with 3D Mesh Netting
    const goalSpecs: Array<{ z: number; dir: number; color: string }> = [
      { z: ARENA_HALF_L, dir: 1, color: '#00b4ff' },
      { z: -ARENA_HALF_L, dir: -1, color: '#ff7b00' },
    ];
    for (const g of goalSpecs) {
      const mat = new THREE.MeshStandardMaterial({
        color: g.color,
        emissive: g.color,
        emissiveIntensity: 1.7,
      });
      const postL = new THREE.Mesh(new THREE.BoxGeometry(0.45, 6.4, 0.45), mat);
      postL.position.set(-GOAL_HALF_W, 3.2, g.z);
      const postR = new THREE.Mesh(new THREE.BoxGeometry(0.45, 6.4, 0.45), mat);
      postR.position.set(GOAL_HALF_W, 3.2, g.z);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(GOAL_HALF_W * 2 + 0.45, 0.45, 0.45), mat);
      bar.position.set(0, 6.4, g.z);

      // 3D Wireframe Net Cage behind the goal posts
      const net = new THREE.Mesh(
        new THREE.BoxGeometry(GOAL_HALF_W * 2, 6.2, 4.2, 8, 5, 4),
        new THREE.MeshBasicMaterial({
          color: g.color,
          wireframe: true,
          transparent: true,
          opacity: 0.45,
        })
      );
      net.position.set(0, 3.1, g.z + g.dir * 2.1);

      const goalLight = new THREE.PointLight(g.color, 3.5, 22, 1.5);
      goalLight.position.set(0, 4.0, g.z + g.dir * 1.5);
      scene.add(postL, postR, bar, net, goalLight);
    }

    // 6 Regenerating Boost Pads (scaled for the larger stadium)
    const padCoords: Array<[number, number]> = [
      [-20, -26],
      [20, -26],
      [-21.5, 0],
      [21.5, 0],
      [-20, 26],
      [20, 26],
    ];
    const padBaseGeo = new THREE.CylinderGeometry(1.15, 1.3, 0.14, 8);
    const padBaseMat = new THREE.MeshStandardMaterial({ color: '#1b2747', roughness: 0.4 });
    const orbGeo = new THREE.OctahedronGeometry(0.58, 0);

    for (const [px, pz] of padCoords) {
      const base = new THREE.Mesh(padBaseGeo, padBaseMat);
      base.position.set(px, 0.07, pz);
      scene.add(base);

      const orb = new THREE.Mesh(
        orbGeo,
        new THREE.MeshStandardMaterial({
          color: '#ffd700',
          emissive: '#ffaa00',
          emissiveIntensity: 1.7,
          flatShading: true,
        })
      );
      orb.position.set(px, 0.95, pz);
      scene.add(orb);
      this.boostPads.push({ x: px, z: pz, cooldown: 0, orbMesh: orb });
    }
  }

  private buildBall(): void {
    const geo = new THREE.IcosahedronGeometry(BALL_RADIUS, 2);
    const mat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      emissive: '#00f0ff',
      emissiveIntensity: 0.35,
      roughness: 0.22,
      metalness: 0.4,
      flatShading: true,
    });
    this.ballMesh = new THREE.Mesh(geo, mat);
    this.ballMesh.castShadow = true;
    this.ballMesh.position.set(0, BALL_RADIUS + 0.6, 0);
    this.ctx.scene.add(this.ballMesh);

    if (this.world) {
      this.ballBody = new CANNON.Body({
        mass: 1.25,
        material: this.ballPhysicsMat ?? undefined,
        shape: new CANNON.Sphere(BALL_RADIUS),
        position: new CANNON.Vec3(0, BALL_RADIUS + 0.6, 0),
        linearDamping: 0.12,
        angularDamping: 0.15,
      });
      this.world.addBody(this.ballBody);
    }
  }

  private createBuggyMesh(team: TeamId, name: string, accent: string): {
    group: THREE.Group;
    bodyPivot: THREE.Group;
    wheels: THREE.Mesh[];
    flameMesh: THREE.Mesh;
  } {
    const group = new THREE.Group();
    const bodyPivot = new THREE.Group();
    group.add(bodyPivot);
    const teamCol = team === 'blue' ? '#00b4ff' : '#ff7b00';

    // Sleek chassis
    const chassis = new THREE.Mesh(
      new THREE.BoxGeometry(1.8, 0.6, 2.95),
      new THREE.MeshStandardMaterial({
        color: teamCol,
        emissive: teamCol,
        emissiveIntensity: 0.28,
        roughness: 0.28,
        metalness: 0.6,
        flatShading: true,
      })
    );
    chassis.position.y = 0.58;
    chassis.castShadow = true;
    bodyPivot.add(chassis);

    // Cabin + racing stripe
    const cabin = new THREE.Mesh(
      new THREE.BoxGeometry(1.32, 0.48, 1.38),
      new THREE.MeshStandardMaterial({ color: '#141e38', emissive: accent, emissiveIntensity: 0.5 })
    );
    cabin.position.set(0, 1.04, 0.1);
    bodyPivot.add(cabin);

    // Headlights (front = -Z) & Taillights (rear = +Z)
    const headMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    const tailMat = new THREE.MeshBasicMaterial({ color: '#ff2e4c' });
    for (const sx of [-0.58, 0.58]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.16, 0.08), headMat);
      hl.position.set(sx, 0.64, -1.49);
      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.14, 0.08), tailMat);
      tl.position.set(sx, 0.64, 1.49);
      bodyPivot.add(hl, tl);
    }

    // Rear spoiler
    const spoiler = new THREE.Mesh(
      new THREE.BoxGeometry(1.78, 0.12, 0.4),
      new THREE.MeshStandardMaterial({ color: accent, emissive: accent, emissiveIntensity: 1.2 })
    );
    spoiler.position.set(0, 1.24, 1.28);
    bodyPivot.add(spoiler);

    // 4 Individually-Suspended Spinning Wheels ([FL, RL, FR, RR])
    const wheelGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.34, 10);
    wheelGeo.rotateZ(Math.PI / 2);
    const wheelMat = new THREE.MeshStandardMaterial({ color: '#181e2c', roughness: 0.75 });
    const wheels: THREE.Mesh[] = [];
    for (const wx of [-0.98, 0.98]) {
      for (const wz of [-0.95, 0.95]) {
        const w = new THREE.Mesh(wheelGeo, wheelMat);
        w.position.set(wx, 0.42, wz);
        group.add(w);
        wheels.push(w);
      }
    }

    // Rocket Boost Flame Cone at rear (+Z)
    const flameGeo = new THREE.ConeGeometry(0.38, 2.0, 8);
    flameGeo.rotateX(Math.PI / 2);
    flameGeo.translate(0, 0, 1.0);
    const flameMesh = new THREE.Mesh(
      flameGeo,
      new THREE.MeshBasicMaterial({ color: '#ffb800', transparent: true, opacity: 0.92 })
    );
    flameMesh.position.set(0, 0.56, 1.52);
    flameMesh.visible = false;
    bodyPivot.add(flameMesh);

    const tag = createNameplateSprite(name, teamCol, false);
    tag.position.set(0, 2.5, 0);
    group.add(tag);

    return { group, bodyPivot, wheels, flameMesh };
  }

  private spawnCars(): void {
    const players = this.ctx.bridge.getPlayers();
    const roster: Array<{ id: string; name: string; team: TeamId; isBot: boolean; accent: string }> =
      players.map((p, idx) => {
        const role = this.ctx.assignedRoles[p.id];
        const team: TeamId =
          role === 'blue' || role === 'orange' ? role : idx % 2 === 0 ? 'blue' : 'orange';
        return {
          id: p.id,
          name: p.name,
          team,
          isBot: false,
          accent: p.appearance.accentColor,
        };
      });

    const hasBlue = roster.some((r) => r.team === 'blue');
    const hasOrange = roster.some((r) => r.team === 'orange');
    if (!hasOrange) {
      roster.push({ id: '__tb_bot_1__', name: 'Turbo-Bot', team: 'orange', isBot: true, accent: '#ff2e93' });
      if (roster.filter((r) => r.team === 'blue').length >= 2) {
        roster.push({ id: '__tb_bot_2__', name: 'Nitro-Bot', team: 'orange', isBot: true, accent: '#ffb800' });
      }
    } else if (!hasBlue) {
      roster.push({ id: '__tb_bot_1__', name: 'Turbo-Bot', team: 'blue', isBot: true, accent: '#00f0ff' });
    }

    let blueIdx = 0;
    let orangeIdx = 0;

    for (const r of roster) {
      const slot = r.team === 'blue' ? blueIdx++ : orangeIdx++;
      const startX = (slot % 2 === 0 ? -1 : 1) * (slot > 0 ? 4.5 : 0);
      const startZ = r.team === 'blue' ? 14 : -14;
      const startYaw = r.team === 'blue' ? 0 : Math.PI;

      const { group, bodyPivot, wheels, flameMesh } = this.createBuggyMesh(r.team, r.name, r.accent);
      group.position.set(startX, 0.65, startZ);
      group.rotation.y = startYaw;
      this.ctx.scene.add(group);

      let body: CANNON.Body | null = null;
      if (this.world) {
        body = new CANNON.Body({
          mass: 3.2,
          material: this.carPhysicsMat ?? undefined,
          shape: new CANNON.Box(new CANNON.Vec3(0.95, 0.55, 1.48)),
          position: new CANNON.Vec3(startX, 0.65, startZ),
          linearDamping: 0.08, // Low damping + friction=0 -> super snappy arcade driving!
          angularDamping: 0.95,
        });
        body.fixedRotation = true;
        body.updateMassProperties();
        this.world.addBody(body);
      }

      const car: BuggyActor = {
        id: r.id,
        name: r.name,
        team: r.team,
        isBot: r.isBot,
        body,
        group,
        bodyPivot,
        wheels,
        flameMesh,
        pos: new THREE.Vector3(startX, 0.65, startZ),
        prevPos: new THREE.Vector3(startX, 0.65, startZ),
        targetPos: new THREE.Vector3(startX, 0.65, startZ),
        yaw: startYaw,
        targetYaw: startYaw,
        boost: 100,
        boosting: false,
        jumpCooldown: 0,
        airJumpsLeft: 1,
        dashFlipTimer: 0,
        dashFlipAxisX: 0,
        dashFlipAxisZ: 0,
        wheelSuspY: [0, 0, 0, 0],
        wheelSuspVel: [0, 0, 0, 0],
        prevVelY: 0,
        steerVisual: 0,
        lastJumpSeq: 0,
        hasSynced: false,
      };
      this.cars.push(car);
      this.carMap.set(car.id, car);
    }
  }

  private rebuildCars(): void {
    for (const c of this.cars) {
      this.ctx.scene.remove(c.group);
      disposeObject3D(c.group);
      if (c.body && this.world) this.world.removeBody(c.body);
    }
    this.cars = [];
    this.carMap.clear();
    this.spawnCars();
    this.renderHud();
  }

  private resetKickoff(): void {
    if (this.ballBody) {
      this.ballBody.position.set(0, BALL_RADIUS + 1.2, 0);
      this.ballBody.velocity.set(0, 0, 0);
      this.ballBody.angularVelocity.set(0, 0, 0);
    }
    let bIdx = 0;
    let oIdx = 0;
    for (const c of this.cars) {
      const slot = c.team === 'blue' ? bIdx++ : oIdx++;
      const sx = (slot % 2 === 0 ? -1 : 1) * (slot > 0 ? 4.5 : 0);
      const sz = c.team === 'blue' ? 14 : -14;
      c.yaw = c.team === 'blue' ? 0 : Math.PI;
      c.boost = 100;
      if (c.body) {
        c.body.position.set(sx, 0.65, sz);
        c.body.velocity.set(0, 0, 0);
      }
    }
  }

  private readLocalInput(): TbInputPacket {
    const axis = this.ctx.input.getMoveAxis();
    const spaceDown = this.ctx.input.isDown('Space');
    if (spaceDown && !this.prevSpaceDown) this.localJumpSeq += 1;
    this.prevSpaceDown = spaceDown;

    const cDown = this.ctx.input.isDown('KeyC');
    if (cDown && !this.prevCDown) {
      this.ballCamEnabled = !this.ballCamEnabled;
      this.ctx.sound.playUiClick();
    }
    this.prevCDown = cDown;

    const boost =
      this.leftMouseDown ||
      this.ctx.input.isDown('ShiftLeft') ||
      this.ctx.input.isDown('ShiftRight');

    return {
      throttle: -axis.z, // W/Up = +1 forward, S/Down = -1 reverse
      steer: -axis.x, // A/Left = +1 left turn, D/Right = -1 right turn
      jumpSeq: this.localJumpSeq,
      boost,
    };
  }

  private computeBotInput(bot: BuggyActor): TbInputPacket {
    if (!this.ballBody || !bot.body) {
      return { throttle: 0, steer: 0, jumpSeq: bot.lastJumpSeq, boost: false };
    }
    const attackDirZ = bot.team === 'blue' ? -1 : 1;
    const targetX = this.ballBody.position.x;
    const targetZ = this.ballBody.position.z - attackDirZ * 2.2;
    const dx = targetX - bot.body.position.x;
    const dz = targetZ - bot.body.position.z;
    const desiredYaw = Math.atan2(-dx, -dz);

    let diff = desiredYaw - bot.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;

    const dist = Math.hypot(dx, dz);
    return {
      throttle: Math.abs(diff) > 1.9 ? -0.45 : 1,
      steer: THREE.MathUtils.clamp(diff * 2.0, -1, 1),
      jumpSeq: bot.lastJumpSeq,
      boost: dist > 11 && Math.abs(diff) < 0.35 && bot.boost > 35,
    };
  }

  private handlePacket(packet: NetworkPacket): void {
    if (packet.type === PKT_TB_INPUT && this.ctx.bridge.isHost()) {
      const p = packet.payload as TbInputPacket | undefined;
      if (!p) return;
      const prev = this.remoteInputs.get(packet.senderId);
      this.remoteInputs.set(packet.senderId, {
        ...p,
        jumpSeq: prev ? Math.max(prev.jumpSeq, p.jumpSeq) : p.jumpSeq,
      });
    } else if (packet.type === PKT_TB_STATE && !this.ctx.bridge.isHost()) {
      const s = packet.payload as TbStatePacket | undefined;
      if (!s) return;
      for (const cs of s.cars) {
        const c = this.carMap.get(cs.id);
        if (!c) continue;
        c.targetPos.set(cs.px, cs.py, cs.pz);
        c.targetYaw = cs.yaw;
        c.boost = cs.boost;
        c.boosting = cs.boosting;
        if (!c.hasSynced) {
          c.pos.copy(c.targetPos);
          c.yaw = cs.yaw;
          c.hasSynced = true;
        }
      }
      this.ballTargetPos.set(s.ball.px, s.ball.py, s.ball.pz);
      this.ballTargetQuat.set(s.ball.qx, s.ball.qy, s.ball.qz, s.ball.qw);
      s.padReady.forEach((ready, idx) => {
        if (this.boostPads[idx]) this.boostPads[idx].orbMesh.visible = ready;
      });
      const prevWon = this.wonTeam;
      const prevBanner = this.banner;
      this.scoreBlue = s.scoreBlue;
      this.scoreOrange = s.scoreOrange;
      this.timeLeft = s.timeLeft;
      this.wonTeam = s.wonTeam;
      this.banner = s.banner;
      this.goalReplayTimer = s.goalReplayTimer ?? 0;
      this.goalScorerId = s.goalScorerId ?? null;
      if (this.goalReplayTimer > 0 && !this.lastClientReplayTriggered) {
        this.lastClientReplayTriggered = true;
        if (s.goalExplosionPos && s.goalExplosionColor) {
          this.spawnGoalExplosionVisuals(
            new THREE.Vector3(s.goalExplosionPos[0], s.goalExplosionPos[1], s.goalExplosionPos[2]),
            s.goalExplosionColor
          );
        }
      } else if (this.goalReplayTimer <= 0) {
        this.lastClientReplayTriggered = false;
      }
      if (this.wonTeam !== prevWon || this.banner !== prevBanner) this.renderHud();
    } else if (packet.type === PKT_TB_RESTART && !this.ctx.bridge.isHost()) {
      this.scoreBlue = 0;
      this.scoreOrange = 0;
      this.timeLeft = MATCH_DURATION;
      this.wonTeam = null;
      this.renderHud();
    }
  }

  private restartMatch(): void {
    if (!this.ctx.bridge.isHost()) return;
    this.scoreBlue = 0;
    this.scoreOrange = 0;
    this.timeLeft = MATCH_DURATION;
    this.wonTeam = null;
    this.kickoffPause = 0;
    this.resetKickoff();
    this.banner = 'Neues Match — Anpfiff!';
    this.bannerTimer = 2.0;
    this.ctx.bridge.sendPacket(PKT_TB_RESTART, {});
    this.renderHud();
  }

  private stepHostSimulation(dt: number): void {
    if (!this.world || !this.ballBody) return;
    if (this.kickSoundCooldown > 0) this.kickSoundCooldown -= dt;

    const inSlowMoGoal = this.goalReplayTimer > 0;
    if (this.kickoffPause > 0) {
      this.kickoffPause -= dt;
      this.goalReplayTimer = Math.max(0, this.goalReplayTimer - dt);
      if (this.kickoffPause <= 0) {
        this.goalReplayTimer = 0;
        this.goalScorerId = null;
        this.goalExplosionPos = null;
        this.goalExplosionColor = null;
        this.lastTouchedByPlayerId = null;
        this.resetKickoff();
        return;
      }
    }

    const simDt = inSlowMoGoal ? dt * 0.25 : dt;

    if (!this.wonTeam && !inSlowMoGoal) {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      if (this.timeLeft <= 0) {
        this.finishMatch(this.scoreBlue >= this.scoreOrange ? 'blue' : 'orange');
      }
    }

    for (const pad of this.boostPads) {
      if (pad.cooldown > 0) {
        pad.cooldown = Math.max(0, pad.cooldown - simDt);
        pad.orbMesh.visible = pad.cooldown <= 0;
      }
    }

    const localId = this.ctx.bridge.getLocalPlayer().id;
    const localInput = this.readLocalInput();

    const fixedStep = 1 / 60;
    this.physicsAcc += simDt;
    let steps = 0;

    while (this.physicsAcc >= fixedStep && steps < 4) {
      this.physicsAcc -= fixedStep;
      steps++;

      for (const car of this.cars) {
        if (!car.body) continue;
        if (car.jumpCooldown > 0) car.jumpCooldown = Math.max(0, car.jumpCooldown - fixedStep);

        const inp: TbInputPacket =
          car.id === localId
            ? localInput
            : car.isBot
              ? this.computeBotInput(car)
              : this.remoteInputs.get(car.id) ?? {
                  throttle: 0,
                  steer: 0,
                  jumpSeq: car.lastJumpSeq,
                  boost: false,
                };

        if (!this.wonTeam) {
          const vx = car.body.velocity.x;
          const vz = car.body.velocity.z;
          const currentSpd = Math.hypot(vx, vz);

          // Responsive steering: turns smoothly even from standstill, sharper at speed!
          const turnRate = 2.35 + Math.min(1.1, currentSpd * 0.08);
          const steerSign = inp.throttle < -0.1 && currentSpd > 1.5 ? -1 : 1;
          car.yaw += inp.steer * steerSign * turnRate * fixedStep;

          const fwdX = -Math.sin(car.yaw);
          const fwdZ = -Math.cos(car.yaw);
          const rightX = Math.cos(car.yaw);
          const rightZ = -Math.sin(car.yaw);

          const isBoosting = inp.boost && car.boost > 2;
          car.boosting = isBoosting;
          if (isBoosting) {
            car.boost = Math.max(0, car.boost - 34 * fixedStep);
          } else {
            car.boost = Math.min(100, car.boost + 8 * fixedStep);
          }

          // Decompose horizontal velocity into forward & lateral components
          let fwdVel = vx * fwdX + vz * fwdZ;
          let latVel = vx * rightX + vz * rightZ;

          // Snappy arcade acceleration & braking
          if (isBoosting) {
            fwdVel += 52 * fixedStep;
          } else if (inp.throttle > 0.05) {
            fwdVel += 38 * inp.throttle * fixedStep;
          } else if (inp.throttle < -0.05) {
            fwdVel += 32 * inp.throttle * fixedStep;
          } else {
            // Smooth coasting deceleration
            fwdVel *= Math.pow(0.18, fixedStep);
          }

          // Strong lateral grip damping so car turns crisply instead of sliding on ice!
          latVel *= Math.pow(0.015, fixedStep);

          // Clamp max forward/reverse speed
          const maxFwd = isBoosting ? 27 : 18;
          fwdVel = THREE.MathUtils.clamp(fwdVel, -12, maxFwd);

          car.body.velocity.x = fwdX * fwdVel + rightX * latVel;
          car.body.velocity.z = fwdZ * fwdVel + rightZ * latVel;

          // Grounded check resets air double-jump / directional dash
          const isGrounded = car.body.position.y <= 1.18 && Math.abs(car.body.velocity.y) < 3.5;
          if (isGrounded) {
            car.airJumpsLeft = 1;
          }

          // Jump, Double-Jump & 360° Directional Air-Dash (Dodge/Flip!)
          if (inp.jumpSeq > car.lastJumpSeq) {
            car.lastJumpSeq = inp.jumpSeq;
            if (isGrounded && car.jumpCooldown <= 0) {
              car.body.velocity.y = 11.0;
              car.jumpCooldown = 0.16;
              this.ctx.sound.playJump();
            } else if (!isGrounded && car.airJumpsLeft > 0 && car.jumpCooldown <= 0) {
              car.airJumpsLeft = 0;
              car.jumpCooldown = 0.25;
              const hasDir = Math.abs(inp.throttle) > 0.1 || Math.abs(inp.steer) > 0.1;
              if (hasDir) {
                // 360° Directional Air-Dash relative to car facing!
                const rawX = fwdX * inp.throttle + rightX * -inp.steer;
                const rawZ = fwdZ * inp.throttle + rightZ * -inp.steer;
                const dLen = Math.hypot(rawX, rawZ) || 1;
                const dashX = rawX / dLen;
                const dashZ = rawZ / dLen;
                car.body.velocity.x = dashX * 22;
                car.body.velocity.z = dashZ * 22;
                car.body.velocity.y = Math.max(car.body.velocity.y * 0.35, 3.8);
                car.dashFlipTimer = 0.42;
                car.dashFlipAxisX = inp.throttle;
                car.dashFlipAxisZ = inp.steer;
                this.ctx.sound.playDashShockwave();
                this.ctx.spawnParticleBurst(
                  new THREE.Vector3(car.body.position.x, car.body.position.y, car.body.position.z),
                  car.team === 'blue' ? '#00f0ff' : '#ffb800',
                  14,
                  8.5
                );
              } else {
                // Clean vertical Double-Jump
                car.body.velocity.y = 11.4;
                this.ctx.sound.playJump();
                this.ctx.spawnParticleBurst(
                  new THREE.Vector3(car.body.position.x, car.body.position.y - 0.3, car.body.position.z),
                  '#ffffff',
                  10,
                  5.5
                );
              }
            }
          }

          // Pick up Boost Pads
          for (const pad of this.boostPads) {
            if (pad.cooldown > 0) continue;
            if (Math.hypot(car.body.position.x - pad.x, car.body.position.z - pad.z) < 2.4) {
              pad.cooldown = 6.0;
              pad.orbMesh.visible = false;
              car.boost = Math.min(100, car.boost + 50);
              if (car.id === localId) this.ctx.sound.playPowerUp();
            }
          }
        }

        // Kick impulse when car hits ball!
        const bdx = this.ballBody.position.x - car.body.position.x;
        const bdy = this.ballBody.position.y - car.body.position.y;
        const bdz = this.ballBody.position.z - car.body.position.z;
        const dist = Math.hypot(bdx, bdy, bdz);
        if (dist < BALL_RADIUS + 1.5 && dist > 0.01) {
          this.lastTouchedByPlayerId = car.id;
          const kickPower = car.boosting ? 28 : 18;
          this.ballBody.velocity.x += (bdx / dist) * kickPower * 0.45;
          this.ballBody.velocity.y += Math.max(2.6, (bdy / dist) * kickPower * 0.35);
          this.ballBody.velocity.z += (bdz / dist) * kickPower * 0.45;
          if (this.kickSoundCooldown <= 0) {
            this.kickSoundCooldown = 0.16;
            this.ctx.sound.playBallKick(car.boosting ? 1.0 : 0.68);
            this.ctx.addCameraShake(car.boosting ? 0.28 : 0.14, 0.15);
            this.ctx.spawnParticleBurst(
              new THREE.Vector3(this.ballBody.position.x, this.ballBody.position.y, this.ballBody.position.z),
              car.team === 'blue' ? '#00b4ff' : '#ff7b00',
              12,
              6.0
            );
          }
        }
      }

      // Anti-Stacking Separation: prevent cars from ever getting stuck on top of each other!
      for (let i = 0; i < this.cars.length; i++) {
        for (let j = i + 1; j < this.cars.length; j++) {
          const a = this.cars[i].body;
          const b = this.cars[j].body;
          if (!a || !b) continue;
          const dx = b.position.x - a.position.x;
          const dy = b.position.y - a.position.y;
          const dz = b.position.z - a.position.z;
          const hDist = Math.hypot(dx, dz);
          if (hDist < 2.45 && Math.abs(dy) > 0.3 && Math.abs(dy) < 2.2) {
            const nx = hDist > 0.05 ? dx / hDist : 1;
            const nz = hDist > 0.05 ? dz / hDist : 0;
            const sep = 11.5;
            if (dy > 0) {
              // b is on top of a -> slide b off cleanly
              b.velocity.x += nx * sep;
              b.velocity.z += nz * sep;
              b.velocity.y = Math.max(b.velocity.y, 4.5);
              a.velocity.x -= nx * (sep * 0.4);
              a.velocity.z -= nz * (sep * 0.4);
            } else {
              // a is on top of b -> slide a off cleanly
              a.velocity.x -= nx * sep;
              a.velocity.z -= nz * sep;
              a.velocity.y = Math.max(a.velocity.y, 4.5);
              b.velocity.x += nx * (sep * 0.4);
              b.velocity.z += nz * (sep * 0.4);
            }
          }
        }
      }

      this.world.step(fixedStep);
    }

    // Sync visuals
    for (const c of this.cars) {
      if (!c.body) continue;
      c.pos.set(c.body.position.x, c.body.position.y, c.body.position.z);
      c.group.position.copy(c.pos);
      c.group.rotation.y = c.yaw;
    }
    this.ballMesh.position.set(
      this.ballBody.position.x,
      this.ballBody.position.y,
      this.ballBody.position.z
    );
    this.ballMesh.quaternion.set(
      this.ballBody.quaternion.x,
      this.ballBody.quaternion.y,
      this.ballBody.quaternion.z,
      this.ballBody.quaternion.w
    );

    // Goal detection! (skip while already celebrating a goal)
    if (!this.wonTeam && this.goalReplayTimer <= 0) {
      if (this.ballBody.position.z < -ARENA_HALF_L - 1.2 && Math.abs(this.ballBody.position.x) < GOAL_HALF_W) {
        this.scoreGoal('blue');
      } else if (this.ballBody.position.z > ARENA_HALF_L + 1.2 && Math.abs(this.ballBody.position.x) < GOAL_HALF_W) {
        this.scoreGoal('orange');
      }
    }

    // Broadcast authoritative State (25 Hz)
    this.netTimer += dt;
    if (this.netTimer >= NET_SYNC_INTERVAL) {
      this.netTimer = 0;
      const r2 = (n: number) => Math.round(n * 100) / 100;
      const packet: TbStatePacket = {
        cars: this.cars.map((c) => ({
          id: c.id,
          px: r2(c.pos.x),
          py: r2(c.pos.y),
          pz: r2(c.pos.z),
          yaw: r2(c.yaw),
          boost: Math.round(c.boost),
          boosting: c.boosting,
        })),
        ball: {
          px: r2(this.ballBody.position.x),
          py: r2(this.ballBody.position.y),
          pz: r2(this.ballBody.position.z),
          qx: r2(this.ballBody.quaternion.x),
          qy: r2(this.ballBody.quaternion.y),
          qz: r2(this.ballBody.quaternion.z),
          qw: r2(this.ballBody.quaternion.w),
        },
        padReady: this.boostPads.map((p) => p.cooldown <= 0),
        scoreBlue: this.scoreBlue,
        scoreOrange: this.scoreOrange,
        timeLeft: r2(this.timeLeft),
        wonTeam: this.wonTeam,
        banner: this.banner,
        goalReplayTimer: r2(this.goalReplayTimer),
        goalScorerId: this.goalScorerId,
        goalExplosionPos: this.goalExplosionPos,
        goalExplosionColor: this.goalExplosionColor,
      };
      this.ctx.bridge.sendPacket(PKT_TB_STATE, packet);
    }
  }

  private spawnGoalExplosionVisuals(pos: THREE.Vector3, color: string): void {
    this.ctx.addCameraShake(1.15, 0.7);
    this.ctx.spawnParticleBurst(pos, '#ffffff', 28, 14.0);
    this.ctx.spawnParticleBurst(pos, color, 42, 18.0);
    this.ctx.spawnParticleBurst(pos, '#ffd700', 26, 12.0);

    if (this.shockwaveRing) {
      this.ctx.scene.remove(this.shockwaveRing);
      disposeObject3D(this.shockwaveRing);
      this.shockwaveRing = null;
    }
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.6, 0.28, 12, 36),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.95,
      })
    );
    ring.position.copy(pos);
    this.ctx.scene.add(ring);
    this.shockwaveRing = ring;
    this.shockwaveAge = 0;
  }

  private scoreGoal(scoringTeam: TeamId): void {
    if (scoringTeam === 'blue') this.scoreBlue += 1;
    else this.scoreOrange += 1;

    const teamColor = scoringTeam === 'blue' ? '#00b4ff' : '#ff7b00';
    const blastPos = this.ballMesh.position.clone();
    this.goalExplosionPos = [
      Math.round(blastPos.x * 100) / 100,
      Math.round(blastPos.y * 100) / 100,
      Math.round(blastPos.z * 100) / 100,
    ];
    this.goalExplosionColor = teamColor;

    this.ctx.sound.playGoalExplosion();
    this.spawnGoalExplosionVisuals(blastPos, teamColor);

    // Blast nearby cars outward from the goal explosion!
    for (const c of this.cars) {
      if (!c.body) continue;
      const dx = c.body.position.x - blastPos.x;
      const dz = c.body.position.z - blastPos.z;
      const d = Math.max(2, Math.hypot(dx, dz));
      const push = Math.min(26, 220 / d);
      c.body.velocity.x += (dx / d) * push;
      c.body.velocity.y += 7.5;
      c.body.velocity.z += (dz / d) * push;
    }

    const scorer = this.lastTouchedByPlayerId
      ? this.carMap.get(this.lastTouchedByPlayerId) ?? null
      : null;
    this.goalScorerId = scorer?.id ?? null;

    if (this.scoreBlue >= GOALS_TO_WIN || this.scoreOrange >= GOALS_TO_WIN) {
      this.banner = scorer
        ? `🏆 SIEG! TOR VON ${scorer.name.toUpperCase()}!`
        : scoringTeam === 'blue'
          ? '🏆 TEAM BLAU GEWINNT!'
          : '🏆 TEAM ORANGE GEWINNT!';
      this.finishMatch(scoringTeam);
      return;
    }

    this.banner = scorer
      ? `⚽ TOR VON ${scorer.name.toUpperCase()}!`
      : scoringTeam === 'blue'
        ? '⚽ TOR FÜR TEAM BLAU!'
        : '⚽ TOR FÜR TEAM ORANGE!';
    this.bannerTimer = 3.1;
    this.goalReplayTimer = 3.0;
    this.kickoffPause = 3.0;
    this.renderHud();
  }

  private finishMatch(winner: TeamId): void {
    this.wonTeam = winner;
    const scores: Record<string, number> = {};
    const winnerIds: string[] = [];
    for (const c of this.cars) {
      if (c.isBot) continue;
      const isWin = c.team === winner;
      scores[c.id] = isWin ? 1500 : 500;
      if (isWin) winnerIds.push(c.id);
    }
    this.ctx.bridge.reportScore({
      gameId: this.id,
      scores,
      winnerIds,
      completed: true,
      meta: { scoreBlue: this.scoreBlue, scoreOrange: this.scoreOrange },
    });
    this.renderHud();
  }

  private stepClientSimulation(dt: number): void {
    const inp = this.readLocalInput();
    const urgent = inp.jumpSeq !== this.prevSentJumpSeq;
    this.netTimer += dt;
    if (urgent || this.netTimer >= NET_SYNC_INTERVAL) {
      this.netTimer = 0;
      this.prevSentJumpSeq = inp.jumpSeq;
      this.ctx.bridge.sendPacket<TbInputPacket>(PKT_TB_INPUT, inp);
    }

    const t = smoothNetLerp(dt, 0.28);
    for (const c of this.cars) {
      c.pos.lerp(c.targetPos, t);
      c.yaw = this.lerpAngle(c.yaw, c.targetYaw, t);
      c.group.position.copy(c.pos);
      c.group.rotation.y = c.yaw;
    }
    this.ballMesh.position.lerp(this.ballTargetPos, t);
    this.ballMesh.quaternion.slerp(this.ballTargetQuat, t);
  }

  private lerpAngle(a: number, b: number, t: number): number {
    let diff = b - a;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * t;
  }

  public update(dt: number): void {
    if (this.ctx.bridge.isHost()) {
      this.stepHostSimulation(dt);
    } else {
      this.stepClientSimulation(dt);
    }

    for (const pad of this.boostPads) {
      pad.orbMesh.rotation.y += dt * 2.4;
    }

    const localId = this.ctx.bridge.getLocalPlayer().id;
    const localCar = this.carMap.get(localId);
    let localSpeed = 0;

    for (const c of this.cars) {
      const dist = c.pos.distanceTo(c.prevPos);
      const speed = c.body
        ? Math.hypot(c.body.velocity.x, c.body.velocity.z)
        : dist / Math.max(0.001, dt);
      const velY = c.body
        ? c.body.velocity.y
        : (c.pos.y - c.prevPos.y) / Math.max(0.001, dt);
      if (c.id === localId) {
        localSpeed = speed;
      }

      // Compute acceleration squat, cornering body roll & landing compression per wheel!
      const fwdX = -Math.sin(c.yaw);
      const fwdZ = -Math.cos(c.yaw);
      const moveX = c.pos.x - c.prevPos.x;
      const moveZ = c.pos.z - c.prevPos.z;
      const signedFwdSpeed = (moveX * fwdX + moveZ * fwdZ) / Math.max(0.001, dt);
      const isAirborne = c.pos.y > 1.1;

      const landingImpact = !isAirborne && c.prevVelY < -3.5 ? Math.min(0.32, -c.prevVelY * 0.025) : 0;
      c.prevVelY = velY;

      // Steer visual for front wheels & cornering roll
      let desiredSteer = 0;
      if (c.id === localId) {
        if (this.ctx.input.isDown('KeyA') || this.ctx.input.isDown('ArrowLeft')) desiredSteer += 1;
        if (this.ctx.input.isDown('KeyD') || this.ctx.input.isDown('ArrowRight')) desiredSteer -= 1;
      }
      c.steerVisual = THREE.MathUtils.lerp(c.steerVisual, desiredSteer, Math.min(1, dt * 14));

      const squat = c.boosting ? 0.14 : signedFwdSpeed > 6 ? 0.06 : signedFwdSpeed < -4 ? -0.07 : 0;
      const rollLoad = c.steerVisual * Math.min(1, speed / 18) * 0.14;

      // Per-wheel spring-damper simulation ([0:FL, 1:RL, 2:FR, 3:RR])
      const targetComp: [number, number, number, number] = isAirborne
        ? [-0.14, -0.14, -0.14, -0.14]
        : [
            -squat - rollLoad + landingImpact, // FL
            squat - rollLoad + landingImpact,  // RL
            -squat + rollLoad + landingImpact, // FR
            squat + rollLoad + landingImpact,  // RR
          ];

      for (let wi = 0; wi < 4; wi++) {
        const springF = (targetComp[wi] - c.wheelSuspY[wi]) * 140;
        const dampF = -c.wheelSuspVel[wi] * 14;
        c.wheelSuspVel[wi] += (springF + dampF) * Math.min(0.033, dt);
        c.wheelSuspY[wi] = THREE.MathUtils.clamp(
          c.wheelSuspY[wi] + c.wheelSuspVel[wi] * Math.min(0.033, dt),
          -0.22,
          0.26
        );
        if (c.wheels[wi]) {
          c.wheels[wi].rotation.x -= (signedFwdSpeed >= -0.2 ? 1 : -1) * dist * 1.9;
          c.wheels[wi].position.y = 0.42 + c.wheelSuspY[wi] * 0.55;
          // Steer front wheels (indices 0 = FL and 2 = FR)
          if (wi === 0 || wi === 2) {
            c.wheels[wi].rotation.y = c.steerVisual * 0.36;
          }
        }
      }

      // Apply 4-wheel suspension pitch, roll, bounce + 360° air-dash flip to bodyPivot!
      const avgComp = (c.wheelSuspY[0] + c.wheelSuspY[1] + c.wheelSuspY[2] + c.wheelSuspY[3]) * 0.25;
      const frontComp = (c.wheelSuspY[0] + c.wheelSuspY[2]) * 0.5;
      const rearComp = (c.wheelSuspY[1] + c.wheelSuspY[3]) * 0.5;
      const leftComp = (c.wheelSuspY[0] + c.wheelSuspY[1]) * 0.5;
      const rightComp = (c.wheelSuspY[2] + c.wheelSuspY[3]) * 0.5;

      let flipPitch = 0;
      let flipRoll = 0;
      if (c.dashFlipTimer > 0) {
        c.dashFlipTimer = Math.max(0, c.dashFlipTimer - dt);
        const progress = 1 - c.dashFlipTimer / 0.42;
        const spin = progress * Math.PI * 2;
        flipPitch = -c.dashFlipAxisX * spin;
        flipRoll = c.dashFlipAxisZ * spin;
      }

      c.bodyPivot.position.y = -avgComp * 0.65;
      c.bodyPivot.rotation.x = (rearComp - frontComp) * 0.65 + flipPitch;
      c.bodyPivot.rotation.z = (leftComp - rightComp) * 0.75 + flipRoll;

      c.prevPos.copy(c.pos);

      c.flameMesh.visible = c.boosting;
      if (c.boosting) {
        c.flameMesh.scale.set(1, 1, 0.8 + Math.random() * 0.55);
      }
    }

    if (this.shockwaveRing) {
      this.shockwaveAge += dt;
      const scale = 1 + this.shockwaveAge * 18;
      this.shockwaveRing.scale.set(scale, scale, scale);
      const mat = this.shockwaveRing.material as THREE.MeshBasicMaterial;
      mat.opacity = Math.max(0, 0.95 - this.shockwaveAge * 0.7);
      if (this.shockwaveAge > 1.4) {
        this.ctx.scene.remove(this.shockwaveRing);
        disposeObject3D(this.shockwaveRing);
        this.shockwaveRing = null;
      }
    }

    if (this.driftSoundCooldown > 0) this.driftSoundCooldown -= dt;

    if (localCar) {
      if (localCar.boosting && !this.prevLocalBoosting) {
        this.ctx.sound.playBoostBurst();
      }
      this.prevLocalBoosting = localCar.boosting;
      this.ctx.sound.setBoostHum(localCar.boosting && !this.wonTeam);

      // Truly dynamic multi-gear engine sound on BOTH Host & Client!
      const speedRatio = Math.min(1, localSpeed / 24);
      const throttleActive =
        this.ctx.input.isDown('KeyW') ||
        this.ctx.input.isDown('ArrowUp') ||
        this.ctx.input.isDown('KeyS') ||
        this.ctx.input.isDown('ArrowDown');
      this.ctx.sound.setCarEngine(speedRatio, !this.wonTeam, throttleActive, localCar.boosting);

      const steerInput =
        (this.ctx.input.isDown('KeyA') || this.ctx.input.isDown('ArrowLeft') ? 1 : 0) +
        (this.ctx.input.isDown('KeyD') || this.ctx.input.isDown('ArrowRight') ? 1 : 0);
      if (steerInput > 0 && speedRatio > 0.58 && this.driftSoundCooldown <= 0 && !this.wonTeam) {
        this.driftSoundCooldown = 0.42;
        this.ctx.sound.playTireDrift();
      }

      // Dynamic Goal Replay Slow-Motion Zoom directly onto the scorer's car!
      const scorerCar =
        this.goalReplayTimer > 0 && this.goalScorerId
          ? this.carMap.get(this.goalScorerId) ?? null
          : null;

      if (scorerCar && this.goalReplayTimer > 0) {
        const orbitAngle = (3.0 - this.goalReplayTimer) * 1.15 + scorerCar.yaw + 0.5;
        const zoomDist = 6.2;
        const camPos = new THREE.Vector3(
          scorerCar.pos.x + Math.sin(orbitAngle) * zoomDist,
          scorerCar.pos.y + 3.2,
          scorerCar.pos.z + Math.cos(orbitAngle) * zoomDist
        );
        this.ctx.camera.position.lerp(camPos, Math.min(1, dt * 6));
        this.ctx.camera.lookAt(scorerCar.pos.x, scorerCar.pos.y + 1.0, scorerCar.pos.z);
      } else {
        // Chase Cam vs Ball Cam (toggleable with C or Right-Click)
        const fwdX = -Math.sin(localCar.yaw);
        const fwdZ = -Math.cos(localCar.yaw);

        if (this.ballCamEnabled) {
          const toBall = new THREE.Vector3().subVectors(this.ballMesh.position, localCar.pos);
          toBall.y = 0;
          if (toBall.lengthSq() > 0.2) toBall.normalize();
          else toBall.set(fwdX, 0, fwdZ);

          const camPos = new THREE.Vector3(
            localCar.pos.x - toBall.x * 11.4,
            localCar.pos.y + 6.0,
            localCar.pos.z - toBall.z * 11.4
          );
          this.ctx.camera.position.lerp(camPos, Math.min(1, dt * 7));
          const look = new THREE.Vector3()
            .lerpVectors(localCar.pos, this.ballMesh.position, 0.62)
            .add(new THREE.Vector3(0, 1.4, 0));
          this.ctx.camera.lookAt(look);
        } else {
          const camPos = new THREE.Vector3(
            localCar.pos.x - fwdX * 10.8,
            localCar.pos.y + 5.6,
            localCar.pos.z - fwdZ * 10.8
          );
          this.ctx.camera.position.lerp(camPos, Math.min(1, dt * 8));
          this.ctx.camera.lookAt(
            localCar.pos.x + fwdX * 8,
            localCar.pos.y + 1.4,
            localCar.pos.z + fwdZ * 8
          );
        }
      }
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
      const bEl = this.ctx.uiContainer.querySelector('[data-tb-blue]');
      const oEl = this.ctx.uiContainer.querySelector('[data-tb-orange]');
      const tEl = this.ctx.uiContainer.querySelector('[data-tb-time]');
      const boostEl = this.ctx.uiContainer.querySelector('[data-tb-boost]');
      const camEl = this.ctx.uiContainer.querySelector('[data-tb-cam]');
      if (bEl) bEl.textContent = String(this.scoreBlue);
      if (oEl) oEl.textContent = String(this.scoreOrange);
      if (tEl) {
        const mins = Math.floor(this.timeLeft / 60);
        const secs = Math.floor(this.timeLeft % 60).toString().padStart(2, '0');
        tEl.textContent = `${mins}:${secs}`;
      }
      if (boostEl && localCar) boostEl.textContent = `${Math.round(localCar.boost)}%`;
      if (camEl) camEl.textContent = this.ballCamEnabled ? 'BALL-CAM' : 'AUTO-CAM';
    }
  }

  private renderHud(): void {
    const isHost = this.ctx.bridge.isHost();

    this.ctx.uiContainer.innerHTML = `
      <div class="ta-game-hud">
        <div class="ta-gt-stats">
          <div class="ta-stat-box ta-role-box is-pilot">
            <span class="ta-stat-label">Team Blau</span>
            <strong data-tb-blue>${this.scoreBlue}</strong>
          </div>
          <div class="ta-stat-box">
            <span class="ta-stat-label">Zeit</span>
            <strong data-tb-time>2:30</strong>
          </div>
          <div class="ta-stat-box" style="border-color:rgba(255,123,0,0.5)">
            <span class="ta-stat-label">Team Orange</span>
            <strong style="color:#ff944d" data-tb-orange>${this.scoreOrange}</strong>
          </div>
          <div class="ta-stat-box">
            <span class="ta-stat-label">Raketen-Boost</span>
            <strong style="color:#ffd866" data-tb-boost>100%</strong>
          </div>
          <div class="ta-stat-box">
            <span class="ta-stat-label">Kamera [C]</span>
            <strong data-tb-cam>${this.ballCamEnabled ? 'BALL-CAM' : 'AUTO-CAM'}</strong>
          </div>
        </div>

        ${this.banner ? `<div class="ta-gt-banner">${this.banner}</div>` : ''}

        ${
          this.wonTeam
            ? `
          <div class="ta-victory-modal">
            <div class="ta-victory-card">
              <span class="ta-victory-eyebrow">MATCH BEENDET</span>
              <h2>${this.wonTeam === 'blue' ? 'Team Blau gewinnt!' : 'Team Orange gewinnt!'}</h2>
              <div class="ta-victory-metrics">
                <div><span>Blau</span><strong>${this.scoreBlue}</strong></div>
                <div><span>Orange</span><strong>${this.scoreOrange}</strong></div>
                <div><span>Ziel</span><strong>${GOALS_TO_WIN} Tore</strong></div>
              </div>
              <div class="ta-victory-actions">
                ${
                  isHost
                    ? `
                  <button class="ta-btn ta-btn-primary" data-tb-restart>Revanche</button>
                  <button class="ta-btn ta-btn-ghost" data-tb-lobby>Zurück zur Lobby</button>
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
          <div class="ta-key-group"><kbd>W</kbd>/<kbd>S</kbd> Gas & Bremse</div>
          <div class="ta-key-group"><kbd>A</kbd>/<kbd>D</kbd> Lenken</div>
          <div class="ta-key-group"><kbd>Leertaste</kbd> Sprung-Flip</div>
          <div class="ta-key-group"><kbd>Shift</kbd>/<kbd>Linksklick</kbd> Boost</div>
          <div class="ta-key-group"><kbd>C</kbd>/<kbd>Rechtsklick</kbd> Ball-Cam</div>
        </div>
      </div>
    `;

    this.ctx.uiContainer.querySelector('[data-tb-restart]')?.addEventListener('click', () => this.restartMatch());
    this.ctx.uiContainer.querySelector('[data-tb-lobby]')?.addEventListener('click', () => this.ctx.returnToLobby());
  }

  public destroy(): void {
    const dom = this.ctx.renderer.domElement;
    dom.removeEventListener('pointerdown', this.boundPointerDown);
    dom.removeEventListener('contextmenu', this.boundContextMenu);
    window.removeEventListener('pointerup', this.boundPointerUp);
    window.removeEventListener('pointercancel', this.boundPointerUp);
    window.removeEventListener('blur', this.boundBlur);

    this.unsubPacket?.();
    this.unsubSession?.();
    if (this.world) {
      clearPhysicsWorld(this.world);
      this.world = null;
    }
    this.cars = [];
    this.carMap.clear();
    this.boostPads = [];
    this.remoteInputs.clear();
  }
}

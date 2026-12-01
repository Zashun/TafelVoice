import * as THREE from 'three';
import type { IMinigame, MinigameContext } from '../../core/GameManager';
import { smoothNetLerp, type NetworkPacket, type PlayerProfile } from '../../core/HostBridge';
import { animateAvatarRig, buildAvatarRig, type AvatarRig } from '../../core/AvatarBuilder';
import {
  createNameplateSprite,
  createStarfield,
  disposeObject3D,
} from '../../core/ProceduralUtils';

interface PlanetPlayer {
  id: string;
  name: string;
  color: string;
  pos: THREE.Vector3;
  prevPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  up: THREE.Vector3;
  forward: THREE.Vector3;
  aimDir: THREE.Vector3;
  targetQuat: THREE.Quaternion;
  altitude: number;
  radialVel: number;
  jumpCooldown: number;
  lastJumpSeq: number;
  beamHeld: boolean;
  heldMeteorId: number | null;
  chargeTime: number;
  rig: AvatarRig;
  beamMesh: THREE.Mesh;
  beamMat: THREE.MeshBasicMaterial;
  hasSynced: boolean;
}

type MeteorKind = 'small' | 'boss';
type MeteorState = 'incoming' | 'held' | 'thrown';

interface MeteorEntity {
  id: number;
  kind: MeteorKind;
  state: MeteorState;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  targetPos: THREE.Vector3;
  radius: number;
  hp: number;
  maxHp: number;
  holderId: string | null;
  chargeLevel: number;
  mesh: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
}

interface BurstEffect {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  maxAge: number;
}

/**
 * World-space tangent movement vector & 3D crosshair aim direction computed
 * directly from each player's own Third-Person orbital mouse camera!
 */
interface OdInputPacket {
  mx: number;
  my: number;
  mz: number;
  ax: number;
  ay: number;
  az: number;
  jumpSeq: number;
  beamHeld: boolean;
}

interface OdStatePacket {
  players: Array<{
    id: string;
    px: number;
    py: number;
    pz: number;
    qx: number;
    qy: number;
    qz: number;
    qw: number;
    ax: number;
    ay: number;
    az: number;
    beamHeld: boolean;
    heldMeteorId: number | null;
  }>;
  meteors: Array<{
    id: number;
    kind: MeteorKind;
    state: MeteorState;
    px: number;
    py: number;
    pz: number;
    hp: number;
    maxHp: number;
    chargeLevel: number;
  }>;
  planetHp: number;
  wave: number;
  totalWaves: number;
  destroyedCount: number;
  status: 'playing' | 'won' | 'failed';
  score: number;
  banner: string;
}

interface OdWaveRewardPacket {
  wave: number;
  coins: number;
}

const PKT_OD_INPUT = 'OD_INPUT';
const PKT_OD_STATE = 'OD_STATE';
const PKT_OD_WAVE_REWARD = 'OD_WAVE_REWARD';
const PKT_OD_RESTART = 'OD_RESTART';

const PLANET_RADIUS = 7.6;
const WALK_SPEED = 7.8;
const JUMP_VEL = 9.6;
const RADIAL_GRAVITY = -24;
const BEAM_RANGE = 13.5;
const NET_SYNC_INTERVAL = 1 / 25;
const TOTAL_WAVES = 3;

const WAVE_CONFIGS = [
  { smallCount: 8, bossCount: 1, spawnInterval: 2.3, speed: 3.1 },
  { smallCount: 11, bossCount: 2, spawnInterval: 1.9, speed: 3.6 },
  { smallCount: 14, bossCount: 3, spawnInterval: 1.6, speed: 4.1 },
];

export class OrbitDefenseGame implements IMinigame {
  public readonly id = 'orbit-defense';
  public readonly title = 'Orbit Defense';

  private ctx!: MinigameContext;
  private players: PlanetPlayer[] = [];
  private playerMap = new Map<string, PlanetPlayer>();
  private remoteInputs = new Map<string, OdInputPacket>();

  private meteors = new Map<number, MeteorEntity>();
  private nextMeteorId = 1;
  private bursts: BurstEffect[] = [];

  private starfield: THREE.Points | null = null;
  private planetMesh: THREE.Mesh | null = null;
  private atmoMesh: THREE.Mesh | null = null;

  private planetHp = 100;
  private wave = 1;
  private smallToSpawn = 0;
  private bossToSpawn = 0;
  private spawnTimer = 1.2;
  private wavePauseTimer = 0;
  private destroyedCount = 0;
  private elapsed = 0;
  private status: 'playing' | 'won' | 'failed' = 'playing';
  private finalScore = 0;
  private banner = '';
  private bannerTimer = 0;

  // Local controls & Third-Person orbital mouse camera
  private leftMouseDown = false;
  private rightMouseDown = false;
  private pointerLocked = false;
  private prevSpaceDown = false;
  private localJumpSeq = 0;
  private prevSentJumpSeq = 0;
  private prevSentBeam = false;
  private netTimer = 0;
  private hudTimer = 0;

  private camUp = new THREE.Vector3(0, 1, 0);
  private camForward = new THREE.Vector3(0, 0, -1);
  private camRight = new THREE.Vector3(1, 0, 0);
  private camPitch = 0.24; // radians: positive = slightly above looking forward/down
  private camDist = 11.2;
  private localAimDir = new THREE.Vector3(0, 0, -1);

  private unsubPacket: (() => void) | null = null;
  private unsubSession: (() => void) | null = null;

  private boundPointerDown: (e: PointerEvent) => void;
  private boundPointerUp: (e: PointerEvent) => void;
  private boundMouseMove: (e: MouseEvent) => void;
  private boundWheel: (e: WheelEvent) => void;
  private boundContextMenu: (e: MouseEvent) => void;
  private boundPointerLockChange: () => void;
  private boundBlur: () => void;

  // Scratch vectors
  private tmpRight = new THREE.Vector3();
  private tmpMove = new THREE.Vector3();
  private tmpMat = new THREE.Matrix4();
  private tmpDir = new THREE.Vector3();
  private tmpRotQuat = new THREE.Quaternion();
  private upAxis = new THREE.Vector3(0, 1, 0);

  constructor() {
    this.boundPointerDown = this.handlePointerDown.bind(this);
    this.boundPointerUp = this.handlePointerUp.bind(this);
    this.boundMouseMove = this.handleMouseMove.bind(this);
    this.boundWheel = this.handleWheel.bind(this);
    this.boundContextMenu = (e: MouseEvent) => e.preventDefault();
    this.boundPointerLockChange = this.handlePointerLockChange.bind(this);
    this.boundBlur = this.handleBlur.bind(this);
  }

  public init(context: MinigameContext): void {
    this.ctx = context;
    this.players = [];
    this.playerMap.clear();
    this.remoteInputs.clear();
    this.meteors.clear();
    this.bursts = [];
    this.nextMeteorId = 1;

    this.planetHp = 100;
    this.wave = 1;
    this.destroyedCount = 0;
    this.elapsed = 0;
    this.status = 'playing';
    this.finalScore = 0;
    this.banner = 'Welle 1 startet! Klicke ins Bild für Mauskamera & Traktorstrahl.';
    this.bannerTimer = 3.2;
    this.wavePauseTimer = 0;
    this.leftMouseDown = false;
    this.rightMouseDown = false;
    this.pointerLocked = false;
    this.prevSpaceDown = false;
    this.localJumpSeq = 0;
    this.prevSentJumpSeq = 0;
    this.prevSentBeam = false;
    this.netTimer = 0;
    this.hudTimer = 0;

    this.camUp.set(0, 1, 0);
    this.camForward.set(0, 0, -1);
    this.camRight.set(1, 0, 0);
    this.camPitch = 0.22;
    this.camDist = 11.2;

    this.buildPlanetEnvironment();
    this.spawnPlayers();
    this.setupWave(1);
    this.renderHud();

    const dom = this.ctx.renderer.domElement;
    dom.addEventListener('pointerdown', this.boundPointerDown);
    dom.addEventListener('wheel', this.boundWheel, { passive: false });
    dom.addEventListener('contextmenu', this.boundContextMenu);
    window.addEventListener('pointerup', this.boundPointerUp);
    window.addEventListener('pointercancel', this.boundPointerUp);
    window.addEventListener('mousemove', this.boundMouseMove);
    document.addEventListener('pointerlockchange', this.boundPointerLockChange);
    window.addEventListener('blur', this.boundBlur);

    this.unsubPacket = this.ctx.bridge.onPacket((p) => this.handlePacket(p));
    this.unsubSession = this.ctx.bridge.onSessionChange(() => {
      this.rebuildPlayers();
    });
  }

  private handlePointerDown(e: PointerEvent): void {
    const dom = this.ctx.renderer.domElement;
    if (e.button === 0) {
      this.leftMouseDown = true;
      // Request PointerLock on canvas click for smooth 360° mouse camera
      if (!this.pointerLocked && this.status === 'playing' && dom.requestPointerLock) {
        try {
          dom.requestPointerLock();
        } catch {
          // Fallback: right-click drag still works seamlessly
        }
      }
    } else if (e.button === 2) {
      this.rightMouseDown = true;
    }
  }

  private handlePointerUp(e: PointerEvent): void {
    if (e.button === 0 || e.type === 'pointercancel') {
      this.leftMouseDown = false;
    }
    if (e.button === 2 || e.type === 'pointercancel') {
      this.rightMouseDown = false;
    }
  }

  private handleMouseMove(e: MouseEvent): void {
    if (!this.pointerLocked && !this.rightMouseDown) return;
    if (this.status !== 'playing') return;

    const sens = 0.0032;
    // Rotate camera forward vector around the local surface normal (yaw)
    if (e.movementX !== 0) {
      this.tmpRotQuat.setFromAxisAngle(this.camUp, -e.movementX * sens);
      this.camForward.applyQuaternion(this.tmpRotQuat);
      this.camForward.addScaledVector(this.camUp, -this.camForward.dot(this.camUp)).normalize();
    }

    // Adjust camera pitch (look up into space to catch meteors, or down over horizon)
    if (e.movementY !== 0) {
      this.camPitch = THREE.MathUtils.clamp(
        this.camPitch + e.movementY * sens,
        -0.38,
        0.78
      );
    }
  }

  private handleWheel(e: WheelEvent): void {
    e.preventDefault();
    this.camDist = THREE.MathUtils.clamp(this.camDist + e.deltaY * 0.008, 7.2, 17.5);
  }

  private handlePointerLockChange(): void {
    this.pointerLocked = document.pointerLockElement === this.ctx.renderer.domElement;
    const hint = this.ctx.uiContainer.querySelector('[data-od-lock-hint]');
    if (hint) {
      hint.textContent = this.pointerLocked
        ? 'Mauskamera aktiv (ESC zum Freigeben)'
        : 'Klick ins Bild oder Rechtsklick-Ziehen: Kamera drehen';
    }
  }

  private handleBlur(): void {
    this.leftMouseDown = false;
    this.rightMouseDown = false;
  }

  private buildPlanetEnvironment(): void {
    const { scene, camera } = this.ctx;
    scene.background = new THREE.Color('#040714');
    scene.fog = null;

    camera.position.set(0, PLANET_RADIUS + 8, 11);
    camera.lookAt(0, PLANET_RADIUS, 0);

    scene.add(new THREE.HemisphereLight('#a8e8ff', '#281548', 1.1));
    const sun = new THREE.DirectionalLight('#fff4e0', 1.45);
    sun.position.set(22, 26, 18);
    scene.add(sun);

    const rimLight = new THREE.DirectionalLight('#ff2e93', 0.65);
    rimLight.position.set(-20, -18, -16);
    scene.add(rimLight);

    this.starfield = createStarfield(1400, 160);
    scene.add(this.starfield);

    // Main 3D Low-Poly Planet
    this.planetMesh = new THREE.Mesh(
      new THREE.IcosahedronGeometry(PLANET_RADIUS, 3),
      new THREE.MeshStandardMaterial({
        color: '#183059',
        emissive: '#0c1f40',
        emissiveIntensity: 0.45,
        roughness: 0.65,
        metalness: 0.25,
        flatShading: true,
      })
    );
    scene.add(this.planetMesh);

    const wireMesh = new THREE.Mesh(
      new THREE.IcosahedronGeometry(PLANET_RADIUS + 0.04, 2),
      new THREE.MeshBasicMaterial({
        color: '#00f0ff',
        wireframe: true,
        transparent: true,
        opacity: 0.16,
      })
    );
    scene.add(wireMesh);

    this.atmoMesh = new THREE.Mesh(
      new THREE.SphereGeometry(PLANET_RADIUS + 0.65, 24, 18),
      new THREE.MeshBasicMaterial({
        color: '#00f0ff',
        transparent: true,
        opacity: 0.09,
        side: THREE.BackSide,
      })
    );
    scene.add(this.atmoMesh);

    // Surface landmarks distributed evenly around the 360° sphere
    const crystalGeo = new THREE.ConeGeometry(0.45, 1.4, 5);
    const domeGeo = new THREE.SphereGeometry(0.65, 8, 6, 0, Math.PI * 2, 0, Math.PI / 2);
    const upRef = new THREE.Vector3(0, 1, 0);

    for (let i = 0; i < 20; i++) {
      const y = 1 - (i / 19) * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = i * 2.3999632;
      const normal = new THREE.Vector3(Math.cos(theta) * r, y, Math.sin(theta) * r).normalize();

      const isDome = i % 3 === 0;
      const accent = isDome ? '#00ff9d' : i % 2 === 0 ? '#00f0ff' : '#9d5cff';
      const prop = new THREE.Mesh(
        isDome ? domeGeo : crystalGeo,
        new THREE.MeshStandardMaterial({
          color: '#1b2c4f',
          emissive: accent,
          emissiveIntensity: 0.6,
          flatShading: true,
        })
      );
      prop.position.copy(normal).multiplyScalar(PLANET_RADIUS + (isDome ? -0.05 : 0.45));
      prop.quaternion.setFromUnitVectors(upRef, normal);
      scene.add(prop);
    }
  }

  private spawnPlayers(): void {
    const roster = this.ctx.bridge.getPlayers();
    roster.forEach((profile: PlayerProfile, idx: number) => {
      const angle = (idx / Math.max(roster.length, 1)) * Math.PI * 2;
      const up = new THREE.Vector3(
        Math.sin(angle) * 0.22,
        0.97,
        Math.cos(angle) * 0.22
      ).normalize();
      const pos = up.clone().multiplyScalar(PLANET_RADIUS);
      const forward = new THREE.Vector3(0, 0, -1);
      forward.addScaledVector(up, -forward.dot(up)).normalize();

      const rig = buildAvatarRig(profile.appearance, profile.cosmetics, true);
      rig.root.position.copy(pos);

      const nameplate = createNameplateSprite(
        profile.name,
        profile.appearance.accentColor,
        Boolean(profile.isHost),
        profile.avatarUrl
      );
      nameplate.position.set(0, 2.7, 0);
      rig.root.add(nameplate);
      this.ctx.scene.add(rig.root);

      // World-space 3D Tractor Beam cone: apex at y=0 (chest), expanding FORWARD along +Y -> +aimDir!
      const beamGeo = new THREE.ConeGeometry(1.05, BEAM_RANGE, 14, 1, true);
      beamGeo.rotateX(Math.PI);
      beamGeo.translate(0, BEAM_RANGE / 2, 0);
      const beamMat = new THREE.MeshBasicMaterial({
        color: '#00f0ff',
        transparent: true,
        opacity: 0.34,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const beamMesh = new THREE.Mesh(beamGeo, beamMat);
      beamMesh.visible = false;
      this.ctx.scene.add(beamMesh);

      const player: PlanetPlayer = {
        id: profile.id,
        name: profile.name,
        color: profile.appearance.bodyColor,
        pos,
        prevPos: pos.clone(),
        targetPos: pos.clone(),
        up,
        forward,
        aimDir: forward.clone(),
        targetQuat: new THREE.Quaternion(),
        altitude: 0,
        radialVel: 0,
        jumpCooldown: 0,
        lastJumpSeq: 0,
        beamHeld: false,
        heldMeteorId: null,
        chargeTime: 0,
        rig,
        beamMesh,
        beamMat,
        hasSynced: false,
      };
      this.orientAvatarOnSphere(player);
      this.players.push(player);
      this.playerMap.set(player.id, player);
    });
  }

  private rebuildPlayers(): void {
    for (const p of this.players) {
      this.ctx.scene.remove(p.rig.root);
      disposeObject3D(p.rig.root);
      this.ctx.scene.remove(p.beamMesh);
      p.beamMesh.geometry.dispose();
      p.beamMat.dispose();
    }
    this.players = [];
    this.playerMap.clear();
    this.spawnPlayers();
    this.renderHud();
  }

  private setupWave(waveNum: number): void {
    this.wave = waveNum;
    const cfg = WAVE_CONFIGS[Math.min(waveNum - 1, WAVE_CONFIGS.length - 1)];
    this.smallToSpawn = cfg.smallCount;
    this.bossToSpawn = cfg.bossCount;
    this.spawnTimer = 1.0;
  }

  private createMeteorMesh(kind: MeteorKind): {
    mesh: THREE.Mesh;
    material: THREE.MeshStandardMaterial;
    radius: number;
  } {
    const radius = kind === 'boss' ? 1.85 : 0.72;
    const geo =
      kind === 'boss'
        ? new THREE.DodecahedronGeometry(radius, 1)
        : new THREE.OctahedronGeometry(radius, 0);
    const material = new THREE.MeshStandardMaterial({
      color: kind === 'boss' ? '#4a1228' : '#3a4664',
      emissive: kind === 'boss' ? '#ff2e63' : '#ff9944',
      emissiveIntensity: kind === 'boss' ? 0.95 : 0.45,
      roughness: 0.55,
      metalness: 0.35,
      flatShading: true,
    });
    const mesh = new THREE.Mesh(geo, material);
    this.ctx.scene.add(mesh);
    return { mesh, material, radius };
  }

  private spawnMeteorHost(kind: MeteorKind): void {
    const cfg = WAVE_CONFIGS[Math.min(this.wave - 1, WAVE_CONFIGS.length - 1)];
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    const spawnDist = 34 + Math.random() * 8;

    const dir = new THREE.Vector3(
      Math.sin(phi) * Math.cos(theta),
      Math.cos(phi),
      Math.sin(phi) * Math.sin(theta)
    ).normalize();

    const pos = dir.clone().multiplyScalar(spawnDist);
    const speed = kind === 'boss' ? cfg.speed * 0.56 : cfg.speed;
    const vel = dir.clone().multiplyScalar(-speed);

    const { mesh, material, radius } = this.createMeteorMesh(kind);
    mesh.position.copy(pos);

    const hp = kind === 'boss' ? 2 : 1;
    const id = this.nextMeteorId++;
    this.meteors.set(id, {
      id,
      kind,
      state: 'incoming',
      pos,
      vel,
      targetPos: pos.clone(),
      radius,
      hp,
      maxHp: hp,
      holderId: null,
      chargeLevel: 0,
      mesh,
      material,
    });
  }

  private removeMeteor(id: number, withBurstColor?: string): void {
    const m = this.meteors.get(id);
    if (!m) return;
    if (withBurstColor) {
      this.spawnBurst(m.pos, withBurstColor, m.radius * 1.4);
    }
    this.ctx.scene.remove(m.mesh);
    m.mesh.geometry.dispose();
    m.material.dispose();
    this.meteors.delete(id);
  }

  private spawnBurst(pos: THREE.Vector3, color: string, scale: number): void {
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.9,
      wireframe: true,
    });
    const mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(scale, 1), mat);
    mesh.position.copy(pos);
    this.ctx.scene.add(mesh);
    this.bursts.push({ mesh, mat, age: 0, maxAge: 0.45 });
  }

  private orientAvatarOnSphere(player: PlanetPlayer): void {
    const yAxis = player.up;
    const zAxis = player.forward;
    const xAxis = this.tmpRight.crossVectors(yAxis, zAxis).normalize();
    zAxis.crossVectors(xAxis, yAxis).normalize();

    this.tmpMat.makeBasis(xAxis, yAxis, zAxis);
    player.rig.root.quaternion.setFromRotationMatrix(this.tmpMat);
    player.rig.root.position.copy(player.pos);
  }

  private computeLocalCameraVectors(): void {
    const localPlayer = this.playerMap.get(this.ctx.bridge.getLocalPlayer().id);
    if (!localPlayer) return;

    // Parallel-transport camera forward onto the local player's current surface normal
    this.camUp.copy(localPlayer.up);
    this.camForward.addScaledVector(this.camUp, -this.camForward.dot(this.camUp));
    if (this.camForward.lengthSq() < 0.0001) {
      this.camForward.set(0, 0, -1);
      this.camForward.addScaledVector(this.camUp, -this.camForward.dot(this.camUp));
    }
    this.camForward.normalize();
    this.camRight.crossVectors(this.camForward, this.camUp).normalize();

    // 3D Crosshair Aim Direction: exact forward direction of the Third-Person camera
    // (slightly elevated when camPitch is low so it aims naturally into the sky ahead)
    const aimElevation = THREE.MathUtils.clamp(-this.camPitch * 0.7 + 0.12, -0.35, 0.72);
    this.tmpRotQuat.setFromAxisAngle(this.camRight, aimElevation);
    this.localAimDir.copy(this.camForward).applyQuaternion(this.tmpRotQuat).normalize();
  }

  private readLocalInput(): OdInputPacket {
    this.computeLocalCameraVectors();

    const axis = this.ctx.input.getMoveAxis();
    const spaceDown = this.ctx.input.isDown('Space');
    if (spaceDown && !this.prevSpaceDown) {
      this.localJumpSeq += 1;
    }
    this.prevSpaceDown = spaceDown;

    // Movement vector strictly relative to the player's current Third-Person camera!
    this.tmpMove
      .set(0, 0, 0)
      .addScaledVector(this.camForward, -axis.z)
      .addScaledVector(this.camRight, axis.x);
    if (this.tmpMove.lengthSq() > 1) {
      this.tmpMove.normalize();
    }

    return {
      mx: this.tmpMove.x,
      my: this.tmpMove.y,
      mz: this.tmpMove.z,
      ax: this.localAimDir.x,
      ay: this.localAimDir.y,
      az: this.localAimDir.z,
      jumpSeq: this.localJumpSeq,
      beamHeld: this.leftMouseDown,
    };
  }

  private restartMatch(): void {
    if (!this.ctx.bridge.isHost()) return;
    for (const id of Array.from(this.meteors.keys())) {
      this.removeMeteor(id);
    }
    this.planetHp = 100;
    this.destroyedCount = 0;
    this.elapsed = 0;
    this.status = 'playing';
    this.finalScore = 0;
    this.wavePauseTimer = 0;
    this.setupWave(1);
    this.banner = 'Neustart — Welle 1!';
    this.bannerTimer = 2.2;
    this.ctx.bridge.sendPacket(PKT_OD_RESTART, {});
    this.renderHud();
  }

  private handlePacket(packet: NetworkPacket): void {
    if (packet.type === PKT_OD_INPUT && this.ctx.bridge.isHost()) {
      const payload = packet.payload as OdInputPacket | undefined;
      if (!payload) return;
      const prev = this.remoteInputs.get(packet.senderId);
      this.remoteInputs.set(packet.senderId, {
        ...payload,
        jumpSeq: prev ? Math.max(prev.jumpSeq, payload.jumpSeq) : payload.jumpSeq,
      });
    } else if (packet.type === PKT_OD_STATE && !this.ctx.bridge.isHost()) {
      const payload = packet.payload as OdStatePacket | undefined;
      if (!payload) return;

      for (const ps of payload.players) {
        const pl = this.playerMap.get(ps.id);
        if (!pl) continue;
        pl.targetPos.set(ps.px, ps.py, ps.pz);
        pl.targetQuat.set(ps.qx, ps.qy, ps.qz, ps.qw);
        pl.aimDir.set(ps.ax, ps.ay, ps.az).normalize();
        pl.beamHeld = ps.beamHeld;
        pl.heldMeteorId = ps.heldMeteorId;
        if (!pl.hasSynced) {
          pl.pos.copy(pl.targetPos);
          pl.up.copy(pl.pos).normalize();
          pl.rig.root.position.copy(pl.targetPos);
          pl.rig.root.quaternion.copy(pl.targetQuat);
          pl.hasSynced = true;
        }
      }

      const activeIds = new Set<number>();
      for (const ms of payload.meteors) {
        activeIds.add(ms.id);
        let m = this.meteors.get(ms.id);
        if (!m) {
          const created = this.createMeteorMesh(ms.kind);
          created.mesh.position.set(ms.px, ms.py, ms.pz);
          m = {
            id: ms.id,
            kind: ms.kind,
            state: ms.state,
            pos: new THREE.Vector3(ms.px, ms.py, ms.pz),
            vel: new THREE.Vector3(),
            targetPos: new THREE.Vector3(ms.px, ms.py, ms.pz),
            radius: created.radius,
            hp: ms.hp,
            maxHp: ms.maxHp,
            holderId: null,
            chargeLevel: ms.chargeLevel,
            mesh: created.mesh,
            material: created.material,
          };
          this.meteors.set(ms.id, m);
        } else {
          m.targetPos.set(ms.px, ms.py, ms.pz);
          m.state = ms.state;
          m.hp = ms.hp;
          m.chargeLevel = ms.chargeLevel;
        }
      }

      for (const id of Array.from(this.meteors.keys())) {
        if (!activeIds.has(id)) {
          this.removeMeteor(id, '#00f0ff');
        }
      }

      const prevStatus = this.status;
      const prevBanner = this.banner;
      this.planetHp = payload.planetHp;
      this.wave = payload.wave;
      this.destroyedCount = payload.destroyedCount;
      this.status = payload.status;
      this.finalScore = payload.score;
      this.banner = payload.banner;

      if (this.status !== prevStatus || this.banner !== prevBanner) {
        this.renderHud();
      }
    } else if (packet.type === PKT_OD_WAVE_REWARD && !this.ctx.bridge.isHost()) {
      const payload = packet.payload as OdWaveRewardPacket | undefined;
      if (payload && payload.coins > 0) {
        this.ctx.economy.awardCoins(payload.coins, `Welle ${payload.wave} überlebt`);
      }
    } else if (packet.type === PKT_OD_RESTART && !this.ctx.bridge.isHost()) {
      for (const id of Array.from(this.meteors.keys())) {
        this.removeMeteor(id);
      }
      this.planetHp = 100;
      this.wave = 1;
      this.destroyedCount = 0;
      this.status = 'playing';
      this.renderHud();
    }
  }

  private launchHeldMeteor(player: PlanetPlayer): void {
    if (player.heldMeteorId === null) return;
    const meteor = this.meteors.get(player.heldMeteorId);
    player.heldMeteorId = null;
    if (!meteor) return;

    // Launch straight toward crosshair aimDir (with gentle lock-on assist if a Boss is near the crosshair)
    let launchDir = player.aimDir.clone().normalize();
    let bestDot = 0.86;

    for (const target of this.meteors.values()) {
      if (target.id === meteor.id || target.state === 'held') continue;
      this.tmpDir.subVectors(target.pos, meteor.pos);
      const dist = this.tmpDir.length();
      if (dist < 0.5 || dist > 42) continue;
      this.tmpDir.divideScalar(dist);

      const dot = this.tmpDir.dot(player.aimDir);
      const bonus = target.kind === 'boss' ? 0.08 : 0;
      if (dot + bonus > bestDot) {
        bestDot = dot + bonus;
        launchDir = this.tmpDir.clone();
      }
    }

    meteor.state = 'thrown';
    meteor.holderId = null;
    const speed = 26 + meteor.chargeLevel * 12;
    meteor.vel.copy(launchDir).multiplyScalar(speed);
    this.ctx.sound.playPlasmaLaunch();
    this.ctx.addCameraShake(0.24, 0.18);
    this.ctx.spawnParticleBurst(meteor.pos, '#00f0ff', 12, 6.5);
  }

  private stepHostSimulation(dt: number): void {
    if (this.status === 'playing') {
      this.elapsed += dt;
    }

    const localId = this.ctx.bridge.getLocalPlayer().id;
    const localInput = this.readLocalInput();

    // 1. Update Players on the 360° Sphere + Crosshair-Aligned Tractor Beams
    for (const p of this.players) {
      if (p.jumpCooldown > 0) p.jumpCooldown = Math.max(0, p.jumpCooldown - dt);

      const inp: OdInputPacket =
        p.id === localId
          ? localInput
          : this.remoteInputs.get(p.id) ?? {
              mx: 0,
              my: 0,
              mz: 0,
              ax: p.aimDir.x,
              ay: p.aimDir.y,
              az: p.aimDir.z,
              jumpSeq: p.lastJumpSeq,
              beamHeld: false,
            };

      if (this.status === 'playing') {
        const aimLen = Math.hypot(inp.ax, inp.ay, inp.az);
        if (aimLen > 0.01) {
          p.aimDir.set(inp.ax / aimLen, inp.ay / aimLen, inp.az / aimLen);
        }

        // Apply camera-relative tangent movement on the sphere
        this.tmpMove.set(inp.mx, inp.my, inp.mz);
        // Project onto tangent plane of player.up
        this.tmpMove.addScaledVector(p.up, -this.tmpMove.dot(p.up));
        const moveLen = this.tmpMove.length();
        if (moveLen > 0.01) {
          if (moveLen > 1) this.tmpMove.divideScalar(moveLen);
          p.pos.addScaledVector(this.tmpMove, WALK_SPEED * dt);
          p.up.copy(p.pos).normalize();

          // Face movement direction (or aim direction while beaming)
          const faceTarget = inp.beamHeld ? p.aimDir : this.tmpMove;
          p.forward.lerp(faceTarget, Math.min(1, dt * 12));
          p.forward.addScaledVector(p.up, -p.forward.dot(p.up)).normalize();
        } else if (inp.beamHeld) {
          p.forward.lerp(p.aimDir, Math.min(1, dt * 12));
          p.forward.addScaledVector(p.up, -p.forward.dot(p.up)).normalize();
        }

        // Radial Jump
        if (inp.jumpSeq > p.lastJumpSeq) {
          p.lastJumpSeq = inp.jumpSeq;
          if (p.altitude <= 0.05 && p.jumpCooldown <= 0) {
            p.radialVel = JUMP_VEL;
            p.jumpCooldown = 0.45;
            this.ctx.sound.playJump();
            this.ctx.spawnParticleBurst(p.pos, p.color, 10, 4.8);
          }
        }

        p.radialVel += RADIAL_GRAVITY * dt;
        p.altitude += p.radialVel * dt;
        if (p.altitude <= 0) {
          p.altitude = 0;
          p.radialVel = 0;
        }

        p.up.copy(p.pos).normalize();
        p.pos.copy(p.up).multiplyScalar(PLANET_RADIUS + p.altitude);

        // Crosshair Tractor Beam catch / charge / throw
        const wasHolding = p.beamHeld;
        p.beamHeld = inp.beamHeld;

        if (p.beamHeld) {
          if (p.heldMeteorId === null) {
            const chestPos = p.pos.clone().addScaledVector(p.up, 1.35);
            let bestMeteor: MeteorEntity | null = null;
            let bestScore = -Infinity;

            for (const m of this.meteors.values()) {
              if (m.kind !== 'small' || m.state === 'held') continue;
              const d = m.pos.distanceTo(chestPos);
              if (d < BEAM_RANGE) {
                this.tmpDir.subVectors(m.pos, chestPos).normalize();
                const align = this.tmpDir.dot(p.aimDir);
                if (align > 0.72 || d < 3.8) {
                  const score = align * 20 - d * 0.5;
                  if (score > bestScore) {
                    bestScore = score;
                    bestMeteor = m;
                  }
                }
              }
            }
            if (bestMeteor) {
              bestMeteor.state = 'held';
              bestMeteor.holderId = p.id;
              bestMeteor.chargeLevel = 0.2;
              p.heldMeteorId = bestMeteor.id;
              p.chargeTime = 0;
            }
          } else {
            const held = this.meteors.get(p.heldMeteorId);
            if (!held) {
              p.heldMeteorId = null;
            } else {
              p.chargeTime += dt;
              held.chargeLevel = Math.min(1, 0.2 + p.chargeTime / 0.8);
              const holdSpot = p.pos
                .clone()
                .addScaledVector(p.up, 1.5)
                .addScaledVector(p.aimDir, 3.0);
              held.pos.lerp(holdSpot, Math.min(1, dt * 14));
              held.vel.set(0, 0, 0);
            }
          }
        } else if (wasHolding && p.heldMeteorId !== null) {
          this.launchHeldMeteor(p);
        }
      }

      this.orientAvatarOnSphere(p);
    }

    // 2. Wave Spawning
    if (this.status === 'playing') {
      if (this.wavePauseTimer > 0) {
        this.wavePauseTimer -= dt;
        if (this.wavePauseTimer <= 0) {
          this.setupWave(this.wave + 1);
          this.banner = `Welle ${this.wave} startet!`;
          this.bannerTimer = 2.4;
          this.renderHud();
        }
      } else {
        const cfg = WAVE_CONFIGS[Math.min(this.wave - 1, WAVE_CONFIGS.length - 1)];
        this.spawnTimer -= dt;
        if (this.spawnTimer <= 0 && (this.smallToSpawn > 0 || this.bossToSpawn > 0)) {
          this.spawnTimer = cfg.spawnInterval;
          if (this.bossToSpawn > 0 && (this.smallToSpawn <= 2 || Math.random() < 0.26)) {
            this.bossToSpawn -= 1;
            this.spawnMeteorHost('boss');
          } else if (this.smallToSpawn > 0) {
            this.smallToSpawn -= 1;
            this.spawnMeteorHost('small');
          }
        }
      }
    }

    // 3. Meteors, Thrown Impacts & Planet Hits
    const toRemove: Array<{ id: number; color: string }> = [];

    for (const m of this.meteors.values()) {
      if (m.state !== 'held') {
        m.pos.addScaledVector(m.vel, dt);
      }
      m.mesh.position.copy(m.pos);

      if (m.state === 'thrown') {
        if (m.pos.length() > 55) {
          toRemove.push({ id: m.id, color: '#00f0ff' });
          continue;
        }
        for (const other of this.meteors.values()) {
          if (other.id === m.id || other.state === 'held') continue;
          const hitDist = m.radius + other.radius + 0.7;
          if (m.pos.distanceTo(other.pos) < hitDist) {
            const dmg = m.chargeLevel > 0.75 ? 2 : 1;
            other.hp -= dmg;
            toRemove.push({ id: m.id, color: '#00f0ff' });
            if (other.hp <= 0) {
              toRemove.push({ id: other.id, color: '#ff2e63' });
              this.destroyedCount += 1;
              const isBoss = other.kind === 'boss';
              this.ctx.sound.playMeteorExplosion(isBoss);
              this.ctx.addCameraShake(isBoss ? 0.75 : 0.36, isBoss ? 0.45 : 0.25);
              this.ctx.spawnParticleBurst(other.pos, isBoss ? '#ff2e63' : '#ffb800', isBoss ? 28 : 16, 9.0);
            } else {
              this.ctx.sound.playMeteorExplosion(false);
              this.ctx.addCameraShake(0.32, 0.22);
              this.spawnBurst(other.pos, '#ffb800', other.radius);
            }
            break;
          }
        }
      }

      if (m.state === 'incoming' && m.pos.length() <= PLANET_RADIUS + m.radius * 0.6) {
        const dmg = m.kind === 'boss' ? 24 : 9;
        this.planetHp = Math.max(0, this.planetHp - dmg);
        const isBoss = m.kind === 'boss';
        this.ctx.sound.playMeteorExplosion(isBoss);
        this.ctx.addCameraShake(isBoss ? 0.85 : 0.42, 0.38);
        this.ctx.spawnParticleBurst(m.pos, '#ff2e63', isBoss ? 24 : 14, 7.5);
        toRemove.push({ id: m.id, color: '#ff2e63' });
        if (this.planetHp <= 0 && this.status === 'playing') {
          this.triggerDefeat();
        }
      }
    }

    for (const rem of toRemove) {
      this.removeMeteor(rem.id, rem.color);
    }

    // 4. Wave Clear
    if (
      this.status === 'playing' &&
      this.wavePauseTimer <= 0 &&
      this.smallToSpawn === 0 &&
      this.bossToSpawn === 0 &&
      this.meteors.size === 0
    ) {
      if (this.wave < TOTAL_WAVES) {
        const waveCoins = 35;
        this.planetHp = Math.min(100, this.planetHp + 15);
        this.ctx.sound.playStageFanfare();
        this.ctx.sound.playCoinJingle();
        this.ctx.economy.awardCoins(waveCoins, `Welle ${this.wave} überlebt`);
        this.ctx.bridge.sendPacket<OdWaveRewardPacket>(PKT_OD_WAVE_REWARD, {
          wave: this.wave,
          coins: waveCoins,
        });
        this.banner = `★ Welle ${this.wave} überstanden! +${waveCoins} Coins · Schild +15%`;
        this.bannerTimer = 2.8;
        this.wavePauseTimer = 2.6;
        this.renderHud();
      } else {
        this.triggerVictory();
      }
    }

    // 5. Broadcast authoritative State (~45 Hz)
    this.netTimer += dt;
    if (this.netTimer >= NET_SYNC_INTERVAL) {
      this.netTimer = 0;
      const packet: OdStatePacket = {
        players: this.players.map((p) => ({
          id: p.id,
          px: p.pos.x,
          py: p.pos.y,
          pz: p.pos.z,
          qx: p.rig.root.quaternion.x,
          qy: p.rig.root.quaternion.y,
          qz: p.rig.root.quaternion.z,
          qw: p.rig.root.quaternion.w,
          ax: p.aimDir.x,
          ay: p.aimDir.y,
          az: p.aimDir.z,
          beamHeld: p.beamHeld,
          heldMeteorId: p.heldMeteorId,
        })),
        meteors: Array.from(this.meteors.values()).map((m) => ({
          id: m.id,
          kind: m.kind,
          state: m.state,
          px: m.pos.x,
          py: m.pos.y,
          pz: m.pos.z,
          hp: m.hp,
          maxHp: m.maxHp,
          chargeLevel: m.chargeLevel,
        })),
        planetHp: this.planetHp,
        wave: this.wave,
        totalWaves: TOTAL_WAVES,
        destroyedCount: this.destroyedCount,
        status: this.status,
        score: this.finalScore,
        banner: this.banner,
      };
      this.ctx.bridge.sendPacket(PKT_OD_STATE, packet);
    }
  }

  private stepClientSimulation(dt: number): void {
    const input = this.readLocalInput();
    const urgent =
      input.jumpSeq !== this.prevSentJumpSeq || input.beamHeld !== this.prevSentBeam;

    this.netTimer += dt;
    if (urgent || this.netTimer >= NET_SYNC_INTERVAL) {
      this.netTimer = 0;
      this.prevSentJumpSeq = input.jumpSeq;
      this.prevSentBeam = input.beamHeld;
      this.ctx.bridge.sendPacket<OdInputPacket>(PKT_OD_INPUT, input);
    }

    const t = smoothNetLerp(dt, 0.28);
    for (const p of this.players) {
      p.pos.lerp(p.targetPos, t);
      p.up.copy(p.pos).normalize();
      p.rig.root.position.copy(p.pos);
      p.rig.root.quaternion.slerp(p.targetQuat, t);
    }

    for (const m of this.meteors.values()) {
      m.pos.lerp(m.targetPos, t);
      m.mesh.position.copy(m.pos);
    }
  }

  private triggerVictory(): void {
    this.status = 'won';
    this.ctx.sound.playStageFanfare();
    if (this.pointerLocked) document.exitPointerLock?.();
    this.finalScore = Math.round(2000 + this.planetHp * 15 + this.destroyedCount * 80);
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
      meta: { planetHp: this.planetHp, destroyed: this.destroyedCount },
    });
    this.renderHud();
  }

  private triggerDefeat(): void {
    this.status = 'failed';
    if (this.pointerLocked) document.exitPointerLock?.();
    this.finalScore = this.destroyedCount * 50;
    const scores: Record<string, number> = {};
    for (const p of this.ctx.bridge.getPlayers()) {
      scores[p.id] = this.finalScore;
    }
    this.ctx.bridge.reportScore({
      gameId: this.id,
      scores,
      durationMs: Math.round(this.elapsed * 1000),
      completed: false,
      meta: { wave: this.wave, destroyed: this.destroyedCount },
    });
    this.renderHud();
  }

  private updateRadarHud(): void {
    const radarEl = this.ctx.uiContainer.querySelector<HTMLElement>('[data-od-radar-blips]');
    const localPlayer = this.playerMap.get(this.ctx.bridge.getLocalPlayer().id);
    if (!radarEl || !localPlayer) return;

    const blips: string[] = [];
    const radarRadiusPx = 58;

    for (const m of this.meteors.values()) {
      const toMeteor = this.tmpDir.subVectors(m.pos, localPlayer.pos);
      const dist = toMeteor.length();
      const surfDist = Math.max(0, m.pos.length() - PLANET_RADIUS);

      // Project onto local camera tangent plane (x = right, y = forward)
      const relX = toMeteor.dot(this.camRight);
      const relZ = toMeteor.dot(this.camForward);
      const planarLen = Math.hypot(relX, relZ);

      // Map distance onto radar circle (clamped to rim if far or on opposite hemisphere)
      const normDist = Math.min(1, planarLen / 34);
      const px = planarLen > 0.001 ? (relX / planarLen) * normDist * radarRadiusPx : 0;
      const py = planarLen > 0.001 ? -(relZ / planarLen) * normDist * radarRadiusPx : 0;

      const isUrgent = m.kind === 'boss' || surfDist < 12;
      const cls =
        m.state === 'thrown' || m.state === 'held'
          ? 'is-friendly'
          : isUrgent
            ? 'is-danger'
            : 'is-warn';
      const size = m.kind === 'boss' ? 11 : 7;
      const oppSide = m.pos.clone().normalize().dot(localPlayer.up) < -0.15;

      blips.push(
        `<span class="ta-radar-blip ${cls} ${oppSide ? 'is-far-side' : ''}" style="width:${size}px;height:${size}px;transform:translate(${px.toFixed(1)}px,${py.toFixed(1)}px)" title="${Math.round(dist)}m"></span>`
      );
    }

    radarEl.innerHTML = blips.join('');
  }

  public update(dt: number): void {
    if (this.ctx.bridge.isHost()) {
      this.stepHostSimulation(dt);
    } else {
      this.stepClientSimulation(dt);
    }

    // Update avatars & world-space Tractor Beams aligned to aimDir
    const localId = this.ctx.bridge.getLocalPlayer().id;
    let localBeamActive = false;
    let localBeamCharge = 0;

    for (const p of this.players) {
      const speed = p.pos.distanceTo(p.prevPos) / Math.max(dt, 0.001);
      p.prevPos.copy(p.pos);
      animateAvatarRig(p.rig, dt, this.elapsed, 0, speed);

      p.beamMesh.visible = p.beamHeld;
      if (p.beamHeld) {
        const chest = p.pos.clone().addScaledVector(p.up, 1.35);
        p.beamMesh.position.copy(chest);
        p.beamMesh.quaternion.setFromUnitVectors(this.upAxis, p.aimDir);
        p.beamMat.color.set(p.heldMeteorId !== null ? '#ffb800' : '#00f0ff');
        p.beamMat.opacity = 0.28 + Math.sin(this.elapsed * 14) * 0.08;
        if (p.id === localId) {
          localBeamActive = true;
          const held = p.heldMeteorId !== null ? this.meteors.get(p.heldMeteorId) : undefined;
          localBeamCharge = held ? held.chargeLevel : 0.15;
        }
      }
    }
    this.ctx.sound.setTractorHum(this.status === 'playing' && localBeamActive, localBeamCharge);

    for (const m of this.meteors.values()) {
      m.mesh.rotation.x += dt * (m.state === 'thrown' ? 9 : 1.4);
      m.mesh.rotation.y += dt * (m.state === 'held' ? 5 : 1.8);
      if (m.state === 'held' || m.state === 'thrown') {
        m.material.emissive.set(m.chargeLevel > 0.7 ? '#ff2e93' : '#00f0ff');
        m.material.emissiveIntensity = 1.2 + m.chargeLevel * 1.4;
      }
    }

    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i];
      b.age += dt;
      if (b.age >= b.maxAge) {
        this.ctx.scene.remove(b.mesh);
        b.mesh.geometry.dispose();
        b.mat.dispose();
        this.bursts.splice(i, 1);
        continue;
      }
      const k = b.age / b.maxAge;
      b.mesh.scale.setScalar(1 + k * 2.2);
      b.mat.opacity = (1 - k) * 0.9;
    }

    if (this.starfield) {
      this.starfield.rotation.y += dt * 0.008;
    }
    if (this.atmoMesh) {
      const mat = this.atmoMesh.material as THREE.MeshBasicMaterial;
      mat.color.set(this.planetHp > 35 ? '#00f0ff' : '#ff2e63');
    }

    // Third-Person Orbital Mouse Camera behind & above the local player
    const localPlayer = this.playerMap.get(this.ctx.bridge.getLocalPlayer().id);
    if (localPlayer) {
      this.computeLocalCameraVectors();

      const vertDist = 2.6 + Math.sin(this.camPitch) * this.camDist;
      const backDist = Math.cos(this.camPitch) * this.camDist;

      const desiredCamPos = localPlayer.pos
        .clone()
        .addScaledVector(this.camUp, vertDist)
        .addScaledVector(this.camForward, -backDist);

      this.ctx.camera.position.lerp(desiredCamPos, Math.min(1, dt * 14));
      this.ctx.camera.up.lerp(this.camUp, Math.min(1, dt * 12)).normalize();

      const lookPoint = localPlayer.pos
        .clone()
        .addScaledVector(this.camUp, 1.8)
        .addScaledVector(this.localAimDir, 12.0);
      this.ctx.camera.lookAt(lookPoint);
    }

    if (this.bannerTimer > 0 && this.ctx.bridge.isHost()) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) {
        this.banner = '';
        this.renderHud();
      }
    }

    this.hudTimer += dt;
    if (this.hudTimer >= 0.08) {
      this.hudTimer = 0;
      const hpEl = this.ctx.uiContainer.querySelector('[data-od-hp]');
      const waveEl = this.ctx.uiContainer.querySelector('[data-od-wave]');
      const destEl = this.ctx.uiContainer.querySelector('[data-od-destroyed]');
      if (hpEl) hpEl.textContent = `${Math.round(this.planetHp)}%`;
      if (waveEl) waveEl.textContent = `${this.wave} / ${TOTAL_WAVES}`;
      if (destEl) destEl.textContent = String(this.destroyedCount);
      this.updateRadarHud();
    }
  }

  private renderHud(): void {
    const isHost = this.ctx.bridge.isHost();

    this.ctx.uiContainer.innerHTML = `
      <div class="ta-game-hud">
        ${this.status === 'playing' ? '<div class="ta-crosshair" aria-hidden="true"></div>' : ''}

        <div class="ta-gt-stats">
          <div class="ta-stat-box ta-role-box ${this.planetHp > 35 ? 'is-radar' : ''}">
            <span class="ta-stat-label">Planet-Schild</span>
            <strong data-od-hp>${Math.round(this.planetHp)}%</strong>
          </div>
          <div class="ta-stat-box">
            <span class="ta-stat-label">Welle</span>
            <strong data-od-wave>${this.wave} / ${TOTAL_WAVES}</strong>
          </div>
          <div class="ta-stat-box">
            <span class="ta-stat-label">Abgewehrt</span>
            <strong data-od-destroyed>${this.destroyedCount}</strong>
          </div>
        </div>

        <div class="ta-od-radar" title="360°-Meteoriten-Radar (Oben = Blickrichtung)">
          <div class="ta-od-radar-ring"></div>
          <div class="ta-od-radar-cross"></div>
          <div class="ta-od-radar-cone"></div>
          <div class="ta-od-radar-player"></div>
          <div class="ta-od-radar-blips" data-od-radar-blips></div>
          <span class="ta-od-radar-label">RADAR</span>
        </div>

        ${this.banner ? `<div class="ta-gt-banner">${this.banner}</div>` : ''}

        ${
          this.status === 'won' || this.status === 'failed'
            ? `
          <div class="ta-victory-modal">
            <div class="ta-victory-card ${this.status === 'failed' ? 'is-failed' : ''}">
              <span class="ta-victory-eyebrow">
                ${this.status === 'won' ? 'PLANET GERETTET' : 'SCHILD KOLLABIERT'}
              </span>
              <h2>${this.status === 'won' ? 'Alle Wellen abgewehrt!' : 'Planet getroffen!'}</h2>
              <div class="ta-victory-metrics">
                <div><span>Score</span><strong>${this.finalScore}</strong></div>
                <div><span>Schild</span><strong>${Math.round(this.planetHp)}%</strong></div>
                <div><span>Abgewehrt</span><strong>${this.destroyedCount}</strong></div>
              </div>
              <div class="ta-victory-actions">
                ${
                  isHost
                    ? `
                  <button class="ta-btn ta-btn-primary" data-od-restart>Nochmal spielen</button>
                  <button class="ta-btn ta-btn-ghost" data-od-lobby>Zurück zur Lobby</button>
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
          <div class="ta-key-group"><kbd>WASD</kbd> Relativ zur Kamera laufen</div>
          <div class="ta-key-group"><kbd>Leertaste</kbd> Springen</div>
          <div class="ta-key-group"><kbd>Linksklick halten</kbd> Traktorstrahl (Fadenkreuz)</div>
          <div class="ta-dev-tip" data-od-lock-hint>
            ${
              this.pointerLocked
                ? 'Mauskamera aktiv (ESC zum Freigeben)'
                : 'Klick ins Bild oder Rechtsklick-Ziehen: Kamera drehen · Mausrad: Zoom'
            }
          </div>
        </div>
      </div>
    `;

    const restartBtn = this.ctx.uiContainer.querySelector<HTMLButtonElement>('[data-od-restart]');
    restartBtn?.addEventListener('click', () => this.restartMatch());

    const lobbyBtn = this.ctx.uiContainer.querySelector<HTMLButtonElement>('[data-od-lobby]');
    lobbyBtn?.addEventListener('click', () => this.ctx.returnToLobby());
  }

  public destroy(): void {
    if (document.pointerLockElement === this.ctx.renderer.domElement) {
      document.exitPointerLock?.();
    }
    const dom = this.ctx.renderer.domElement;
    dom.removeEventListener('pointerdown', this.boundPointerDown);
    dom.removeEventListener('wheel', this.boundWheel);
    dom.removeEventListener('contextmenu', this.boundContextMenu);
    window.removeEventListener('pointerup', this.boundPointerUp);
    window.removeEventListener('pointercancel', this.boundPointerUp);
    window.removeEventListener('mousemove', this.boundMouseMove);
    document.removeEventListener('pointerlockchange', this.boundPointerLockChange);
    window.removeEventListener('blur', this.boundBlur);

    this.unsubPacket?.();
    this.unsubSession?.();
    this.unsubPacket = null;
    this.unsubSession = null;

    this.ctx.camera.up.set(0, 1, 0);

    for (const id of Array.from(this.meteors.keys())) {
      this.removeMeteor(id);
    }
    for (const b of this.bursts) {
      this.ctx.scene.remove(b.mesh);
      b.mesh.geometry.dispose();
      b.mat.dispose();
    }
    this.bursts = [];
    this.players = [];
    this.playerMap.clear();
    this.remoteInputs.clear();
    this.starfield = null;
    this.planetMesh = null;
    this.atmoMesh = null;
  }
}

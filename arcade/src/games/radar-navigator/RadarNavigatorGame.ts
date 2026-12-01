import * as THREE from 'three';
import type { IMinigame, MinigameContext } from '../../core/GameManager';
import { smoothNetLerp, type NetworkPacket } from '../../core/HostBridge';

interface ObstacleDef {
  id: number;
  x: number;
  z: number;
  radius: number;
  kind: 'mine' | 'asteroid';
}

interface EnergyCellDef {
  id: number;
  x: number;
  z: number;
}

interface SonarTarget {
  mesh: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
  baseColor: THREE.Color;
  x: number;
  z: number;
  litAmount: number;
  kind: 'wall' | 'mine' | 'asteroid' | 'cell' | 'goal';
  cellId?: number;
}

interface ActivePing {
  originX: number;
  originZ: number;
  radius: number;
  maxRadius: number;
  ringMesh: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
}

interface RnStatePacket {
  x: number;
  z: number;
  yaw: number;
  speed: number;
  hull: number;
  elapsed: number;
  collectedCellIds: number[];
  status: 'playing' | 'won' | 'failed';
  score: number;
  hitFlash: number;
}

interface RnPingPacket {
  originX: number;
  originZ: number;
}

interface RnPilotInputPacket {
  moveX: number;
  moveZ: number;
}

const PKT_RN_STATE = 'RN_STATE';
const PKT_RN_PING = 'RN_PING';
const PKT_RN_PILOT_INPUT = 'RN_PILOT_INPUT';
const PKT_RN_RESTART = 'RN_RESTART';

const TUNNEL_LENGTH = 150;
const TUNNEL_HALF_WIDTH = 7.4;
const SHIP_RADIUS = 0.85;
const GOAL_Z = -148;
const NET_SYNC_INTERVAL = 1 / 40; // 40 Hz
const AUTO_PING_INTERVAL = 3.8;
const MANUAL_PING_COOLDOWN = 1.4;
const PING_SPEED = 28;
const PING_MAX_RADIUS = 44;

/**
 * Deterministic winding tunnel centerline X(z) so Host and Clients
 * generate the exact same tunnel geometry without sending mesh data.
 */
function tunnelCenterX(z: number): number {
  return Math.sin(z * 0.045) * 6.5 + Math.cos(z * 0.022) * 3.0 - 3.0;
}

/** Deterministic PRNG (Mulberry32) for identical obstacle placement across peers */
function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class RadarNavigatorGame implements IMinigame {
  public readonly id = 'radar-navigator';
  public readonly title = 'Radar Navigator';

  private ctx!: MinigameContext;
  private isRadarView = false;
  private isLocalPilot = true;
  private pilotPlayerId = '';
  private remotePilotInput = { moveX: 0, moveZ: 0 };
  private pilotInputSendTimer = 0;
  private soloRadarPreview = false;

  // Ship state (Host-authoritative)
  private shipX = 0;
  private shipZ = -2;
  private shipYaw = 0; // 0 = facing -Z
  private shipSpeed = 0;
  private hull = 100;
  private elapsed = 0;
  private status: 'playing' | 'won' | 'failed' = 'playing';
  private finalScore = 0;
  private hitCooldown = 0;
  private hitFlash = 0;

  // Client interpolation targets
  private targetX = 0;
  private targetZ = -2;
  private targetYaw = 0;
  private hasSynced = false;

  // Level data
  private obstacles: ObstacleDef[] = [];
  private cells: EnergyCellDef[] = [];
  private collectedCells = new Set<number>();
  private sonarTargets: SonarTarget[] = [];
  private cellMeshes = new Map<number, THREE.Mesh>();

  // Scene objects
  private shipGroup!: THREE.Group;
  private thrusterLeft!: THREE.Mesh;
  private thrusterRight!: THREE.Mesh;
  private radarArrowMesh!: THREE.Mesh;
  private headlight!: THREE.SpotLight;
  private headlightTarget!: THREE.Object3D;
  private pilotAmbient!: THREE.AmbientLight;
  private radarAmbient!: THREE.AmbientLight;
  private radarGrid!: THREE.GridHelper;
  private goalRing!: THREE.Mesh;
  private activePings: ActivePing[] = [];

  // Timers & input
  private netSyncTimer = 0;
  private hudTimer = 0;
  private autoPingTimer = 0.6;
  private pingCooldown = 0;
  private prevSpaceDown = false;
  private prevRDown = false;

  private unsubPacket: (() => void) | null = null;
  private unsubSession: (() => void) | null = null;

  public init(context: MinigameContext): void {
    this.ctx = context;
    this.soloRadarPreview = false;
    this.remotePilotInput = { moveX: 0, moveZ: 0 };
    this.pilotInputSendTimer = 0;
    this.resolveAssignedRole();

    this.resetMatchState();
    this.generateLevelData();
    this.buildScene();
    this.applyRoleVisibility();
    this.renderHud();

    this.unsubPacket = this.ctx.bridge.onPacket((p) => this.handlePacket(p));
    this.unsubSession = this.ctx.bridge.onSessionChange(() => {
      this.resolveAssignedRole();
      this.applyRoleVisibility();
      this.renderHud();
    });
  }

  private resolveAssignedRole(): void {
    const localId = this.ctx.bridge.getLocalPlayer().id;
    const assigned = this.ctx.assignedRoles;
    const pilotEntry = Object.entries(assigned).find(([, role]) => role === 'pilot');
    this.pilotPlayerId = pilotEntry ? pilotEntry[0] : this.ctx.bridge.getHostId();

    const myRole = assigned[localId];
    if (myRole) {
      this.isLocalPilot = myRole === 'pilot';
    } else {
      this.isLocalPilot = this.ctx.bridge.isHost();
    }
    this.isRadarView = !this.isLocalPilot || this.soloRadarPreview;
  }

  private resetMatchState(): void {
    this.shipX = tunnelCenterX(-2);
    this.shipZ = -2;
    this.shipYaw = 0;
    this.shipSpeed = 0;
    this.targetX = this.shipX;
    this.targetZ = this.shipZ;
    this.targetYaw = 0;
    this.hasSynced = false;
    this.hull = 100;
    this.elapsed = 0;
    this.status = 'playing';
    this.finalScore = 0;
    this.hitCooldown = 0;
    this.hitFlash = 0;
    this.collectedCells.clear();
    this.netSyncTimer = 0;
    this.hudTimer = 0;
    this.autoPingTimer = 0.5;
    this.pingCooldown = 0;
    this.prevSpaceDown = false;
    this.prevRDown = false;
  }

  private generateLevelData(): void {
    this.obstacles = [];
    this.cells = [];
    const rng = createSeededRng(20261201);

    // Place mines & asteroids along z = -12 .. -140
    let obsId = 1;
    for (let z = -12; z >= -140; z -= 5.2) {
      const cx = tunnelCenterX(z);
      const count = z < -55 ? 2 : 1;
      for (let k = 0; k < count; k++) {
        const laneOffset = (rng() * 2 - 1) * (TUNNEL_HALF_WIDTH - 2.1);
        const ox = cx + laneOffset;
        const oz = z + (rng() * 2 - 1) * 1.4;
        const kind: 'mine' | 'asteroid' = rng() > 0.45 ? 'mine' : 'asteroid';
        const radius = kind === 'mine' ? 0.95 : 1.25 + rng() * 0.45;

        // Ensure minimum clearance from previous obstacle at similar Z so tunnel stays navigable
        const tooClose = this.obstacles.some(
          (o) => Math.hypot(o.x - ox, o.z - oz) < o.radius + radius + 2.4
        );
        if (!tooClose) {
          this.obstacles.push({ id: obsId++, x: ox, z: oz, radius, kind });
        }
      }
    }

    // Place 9 Energy Cells along the tunnel
    let cellId = 1;
    for (let z = -18; z >= -134; z -= 14.5) {
      const cx = tunnelCenterX(z);
      const offset = (rng() * 2 - 1) * (TUNNEL_HALF_WIDTH - 2.6);
      const ex = cx + offset;
      // Avoid overlapping directly with an obstacle
      const blocked = this.obstacles.some(
        (o) => Math.hypot(o.x - ex, o.z - z) < o.radius + 1.5
      );
      this.cells.push({
        id: cellId++,
        x: blocked ? cx : ex,
        z,
      });
    }
  }

  private buildScene(): void {
    const { scene } = this.ctx;
    this.sonarTargets = [];
    this.cellMeshes.clear();
    this.activePings = [];

    scene.background = new THREE.Color('#020308');
    scene.fog = new THREE.FogExp2('#020308', 0.13);

    // Separate ambient lights toggled per role
    this.pilotAmbient = new THREE.AmbientLight('#101c30', 0.12);
    scene.add(this.pilotAmbient);

    this.radarAmbient = new THREE.AmbientLight('#0a2e26', 0.45);
    scene.add(this.radarAmbient);

    // Top-down sonar grid (visible only to Radar Operators)
    this.radarGrid = new THREE.GridHelper(220, 55, '#0c4a3e', '#07241e');
    this.radarGrid.position.set(0, -1.8, -75);
    scene.add(this.radarGrid);

    // Tunnel floor & walls (segmented along Z)
    const floorGeo = new THREE.PlaneGeometry(42, TUNNEL_LENGTH + 30);
    const floorMat = new THREE.MeshStandardMaterial({
      color: '#070b14',
      roughness: 0.9,
      metalness: 0.2,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, -2.0, -TUNNEL_LENGTH / 2);
    scene.add(floor);

    const wallGeo = new THREE.BoxGeometry(1.8, 4.2, 4.4);
    for (let z = 4; z >= -TUNNEL_LENGTH - 4; z -= 4.0) {
      const cx = tunnelCenterX(z);
      const nextCx = tunnelCenterX(z - 4.0);
      const segAngle = Math.atan2(nextCx - cx, -4.0);

      for (const side of [-1, 1]) {
        const wx = cx + side * (TUNNEL_HALF_WIDTH + 0.9);
        const wallMat = new THREE.MeshStandardMaterial({
          color: '#1b263b',
          emissive: '#00ff9d',
          emissiveIntensity: 0,
          roughness: 0.75,
          metalness: 0.3,
          flatShading: true,
        });
        const wall = new THREE.Mesh(wallGeo, wallMat);
        wall.position.set(wx, 0, z);
        wall.rotation.y = -segAngle;
        scene.add(wall);

        this.sonarTargets.push({
          mesh: wall,
          material: wallMat,
          baseColor: new THREE.Color('#00ffaa'),
          x: wx,
          z,
          litAmount: 0,
          kind: 'wall',
        });
      }
    }

    // Obstacles (Mines & Asteroids)
    for (const obs of this.obstacles) {
      const geo =
        obs.kind === 'mine'
          ? new THREE.OctahedronGeometry(obs.radius, 0)
          : new THREE.DodecahedronGeometry(obs.radius, 0);

      const mat = new THREE.MeshStandardMaterial({
        color: obs.kind === 'mine' ? '#4a1426' : '#2a3245',
        emissive: obs.kind === 'mine' ? '#ff2e63' : '#ff8c42',
        emissiveIntensity: obs.kind === 'mine' ? 0.25 : 0.02,
        roughness: 0.55,
        metalness: 0.45,
        flatShading: true,
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(obs.x, 0, obs.z);
      mesh.rotation.set(obs.id * 0.7, obs.id * 1.1, obs.id * 0.4);
      scene.add(mesh);

      this.sonarTargets.push({
        mesh,
        material: mat,
        baseColor: new THREE.Color(obs.kind === 'mine' ? '#ff2e63' : '#ff9944'),
        x: obs.x,
        z: obs.z,
        litAmount: 0,
        kind: obs.kind,
      });
    }

    // Collectible Energy Cells
    const cellGeo = new THREE.OctahedronGeometry(0.65, 0);
    for (const cell of this.cells) {
      const mat = new THREE.MeshStandardMaterial({
        color: '#00f0ff',
        emissive: '#00f0ff',
        emissiveIntensity: 0.8,
        roughness: 0.2,
        metalness: 0.4,
        flatShading: true,
      });
      const mesh = new THREE.Mesh(cellGeo, mat);
      mesh.position.set(cell.x, 0, cell.z);
      scene.add(mesh);
      this.cellMeshes.set(cell.id, mesh);

      this.sonarTargets.push({
        mesh,
        material: mat,
        baseColor: new THREE.Color('#00f0ff'),
        x: cell.x,
        z: cell.z,
        litAmount: 0,
        kind: 'cell',
        cellId: cell.id,
      });
    }

    // Goal Portal at z = GOAL_Z
    const goalX = tunnelCenterX(GOAL_Z);
    const goalGeo = new THREE.TorusGeometry(4.2, 0.28, 12, 36);
    const goalMat = new THREE.MeshStandardMaterial({
      color: '#00ff9d',
      emissive: '#00ff9d',
      emissiveIntensity: 1.4,
    });
    this.goalRing = new THREE.Mesh(goalGeo, goalMat);
    this.goalRing.position.set(goalX, 0.5, GOAL_Z);
    scene.add(this.goalRing);

    this.sonarTargets.push({
      mesh: this.goalRing,
      material: goalMat,
      baseColor: new THREE.Color('#00ff9d'),
      x: goalX,
      z: GOAL_Z,
      litAmount: 1,
      kind: 'goal',
    });

    // Player Ship (procedural low-poly submarine/starfighter)
    this.shipGroup = new THREE.Group();
    this.shipGroup.position.set(this.shipX, 0, this.shipZ);

    const hullGeo = new THREE.ConeGeometry(0.62, 2.2, 6);
    const hullMat = new THREE.MeshStandardMaterial({
      color: '#d4e4ff',
      emissive: '#1e3c72',
      emissiveIntensity: 0.35,
      roughness: 0.3,
      metalness: 0.7,
      flatShading: true,
    });
    const hullMesh = new THREE.Mesh(hullGeo, hullMat);
    hullMesh.rotation.x = -Math.PI / 2;
    this.shipGroup.add(hullMesh);

    const wingGeo = new THREE.BoxGeometry(2.1, 0.14, 0.65);
    const wingMat = new THREE.MeshStandardMaterial({
      color: '#2b4570',
      roughness: 0.4,
      metalness: 0.6,
      flatShading: true,
    });
    const wings = new THREE.Mesh(wingGeo, wingMat);
    wings.position.set(0, 0, 0.35);
    this.shipGroup.add(wings);

    const cockpitGeo = new THREE.SphereGeometry(0.32, 10, 8);
    const cockpitMat = new THREE.MeshStandardMaterial({
      color: '#00f0ff',
      emissive: '#00f0ff',
      emissiveIntensity: 1.4,
    });
    const cockpit = new THREE.Mesh(cockpitGeo, cockpitMat);
    cockpit.position.set(0, 0.25, -0.15);
    this.shipGroup.add(cockpit);

    const thrustGeo = new THREE.ConeGeometry(0.2, 0.65, 6);
    const thrustMat = new THREE.MeshBasicMaterial({ color: '#00f0ff' });
    this.thrusterLeft = new THREE.Mesh(thrustGeo, thrustMat);
    this.thrusterLeft.rotation.x = Math.PI / 2;
    this.thrusterLeft.position.set(-0.32, 0, 1.25);
    this.shipGroup.add(this.thrusterLeft);

    this.thrusterRight = new THREE.Mesh(thrustGeo, thrustMat);
    this.thrusterRight.rotation.x = Math.PI / 2;
    this.thrusterRight.position.set(0.32, 0, 1.25);
    this.shipGroup.add(this.thrusterRight);

    // Bright top-down sonar icon above the ship (only visible to Radar Operators)
    const arrowGeo = new THREE.ConeGeometry(1.15, 2.6, 3);
    const arrowMat = new THREE.MeshBasicMaterial({ color: '#00ff9d' });
    this.radarArrowMesh = new THREE.Mesh(arrowGeo, arrowMat);
    this.radarArrowMesh.rotation.x = -Math.PI / 2;
    this.radarArrowMesh.position.y = 2.6;
    this.shipGroup.add(this.radarArrowMesh);

    // Short-range Pilot Headlight (SpotLight pointing forward along -Z)
    this.headlight = new THREE.SpotLight('#d8f8ff', 28, 16.5, 0.52, 0.68, 2.0);
    this.headlight.position.set(0, 0.35, -0.7);
    this.headlightTarget = new THREE.Object3D();
    this.headlightTarget.position.set(0, -0.2, -13);
    this.shipGroup.add(this.headlight);
    this.shipGroup.add(this.headlightTarget);
    this.headlight.target = this.headlightTarget;

    scene.add(this.shipGroup);
  }

  private applyRoleVisibility(): void {
    const { scene } = this.ctx;
    if (this.isRadarView) {
      scene.background = new THREE.Color('#020d0a');
      scene.fog = null;
      this.pilotAmbient.visible = false;
      this.radarAmbient.visible = true;
      this.headlight.visible = false;
      this.radarGrid.visible = true;
      this.radarArrowMesh.visible = true;
    } else {
      scene.background = new THREE.Color('#020308');
      scene.fog = new THREE.FogExp2('#020308', 0.135);
      this.pilotAmbient.visible = true;
      this.radarAmbient.visible = false;
      this.headlight.visible = true;
      this.radarGrid.visible = false;
      this.radarArrowMesh.visible = false;
    }

    // Reset sonar target materials cleanly for the active view
    for (const target of this.sonarTargets) {
      if (!this.isRadarView) {
        if (target.kind === 'wall') {
          target.material.emissiveIntensity = 0;
        } else if (target.kind === 'mine') {
          target.material.emissiveIntensity = 0.28;
        } else if (target.kind === 'asteroid') {
          target.material.emissiveIntensity = 0.02;
        } else if (target.kind === 'cell') {
          target.material.emissiveIntensity = 0.85;
        } else if (target.kind === 'goal') {
          target.material.emissiveIntensity = 1.5;
        }
      }
    }
  }

  private spawnSonarPing(originX: number, originZ: number): void {
    const ringGeo = new THREE.RingGeometry(0.85, 1.15, 48);
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#00ff9d',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
    });
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.rotation.x = -Math.PI / 2;
    ringMesh.position.set(originX, 2.2, originZ);
    ringMesh.visible = this.isRadarView;
    this.ctx.scene.add(ringMesh);

    this.activePings.push({
      originX,
      originZ,
      radius: 1.0,
      maxRadius: PING_MAX_RADIUS,
      ringMesh,
      ringMat,
    });
    if (this.isRadarView) {
      this.ctx.sound.playSonarPing();
    }
  }

  private triggerManualPing(): void {
    if (this.pingCooldown > 0) return;
    this.pingCooldown = MANUAL_PING_COOLDOWN;
    this.spawnSonarPing(this.shipX, this.shipZ);
    this.ctx.bridge.sendPacket<RnPingPacket>(PKT_RN_PING, {
      originX: this.shipX,
      originZ: this.shipZ,
    });
  }

  private restartMatch(): void {
    if (!this.ctx.bridge.isHost()) return;
    this.resetMatchState();
    for (const mesh of this.cellMeshes.values()) {
      mesh.visible = true;
    }
    this.ctx.bridge.sendPacket(PKT_RN_RESTART, {});
    this.renderHud();
  }

  private handlePacket(packet: NetworkPacket): void {
    if (packet.type === PKT_RN_STATE && !this.ctx.bridge.isHost()) {
      const payload = packet.payload as RnStatePacket | undefined;
      if (!payload) return;

      this.targetX = payload.x;
      this.targetZ = payload.z;
      this.targetYaw = payload.yaw;
      this.shipSpeed = payload.speed;
      this.hull = payload.hull;
      this.elapsed = payload.elapsed;
      this.hitFlash = payload.hitFlash;

      if (!this.hasSynced) {
        this.shipX = payload.x;
        this.shipZ = payload.z;
        this.shipYaw = payload.yaw;
        this.hasSynced = true;
      }

      this.collectedCells = new Set(payload.collectedCellIds);
      for (const [id, mesh] of this.cellMeshes.entries()) {
        mesh.visible = !this.collectedCells.has(id);
      }

      const prevStatus = this.status;
      this.status = payload.status;
      this.finalScore = payload.score;
      if (this.status !== prevStatus) {
        this.renderHud();
      }
    } else if (packet.type === PKT_RN_PILOT_INPUT && this.ctx.bridge.isHost()) {
      const payload = packet.payload as RnPilotInputPacket | undefined;
      if (!payload) return;
      if (packet.senderId === this.pilotPlayerId) {
        this.remotePilotInput.moveX = payload.moveX;
        this.remotePilotInput.moveZ = payload.moveZ;
      }
    } else if (packet.type === PKT_RN_PING) {
      const payload = packet.payload as RnPingPacket | undefined;
      if (!payload) return;
      this.spawnSonarPing(payload.originX, payload.originZ);
    } else if (packet.type === PKT_RN_RESTART && !this.ctx.bridge.isHost()) {
      this.resetMatchState();
      for (const mesh of this.cellMeshes.values()) {
        mesh.visible = true;
      }
      this.renderHud();
    }
  }

  private stepHostPilot(dt: number): void {
    if (this.status === 'playing') {
      this.elapsed += dt;
      if (this.hitCooldown > 0) this.hitCooldown = Math.max(0, this.hitCooldown - dt);
      if (this.hitFlash > 0) this.hitFlash = Math.max(0, this.hitFlash - dt * 2.5);

      const axis = this.isLocalPilot
        ? this.ctx.input.getMoveAxis()
        : { x: this.remotePilotInput.moveX, z: this.remotePilotInput.moveZ };
      // axis.z < 0 is W/Up (accelerate forward), axis.z > 0 is S/Down (brake/reverse)
      const accel = -axis.z * 11.5;
      if (axis.z !== 0) {
        this.shipSpeed = THREE.MathUtils.clamp(
          this.shipSpeed + accel * dt,
          -4.5,
          12.5
        );
      } else {
        // Gentle space drag
        this.shipSpeed *= Math.pow(0.35, dt);
        if (Math.abs(this.shipSpeed) < 0.08) this.shipSpeed = 0;
      }

      // Steer left/right
      const turnRate = 1.95;
      this.shipYaw -= axis.x * turnRate * dt;
      this.shipYaw = THREE.MathUtils.clamp(this.shipYaw, -Math.PI * 0.45, Math.PI * 0.45);

      // Move forward along heading (-Z when yaw = 0)
      const fwdX = -Math.sin(this.shipYaw);
      const fwdZ = -Math.cos(this.shipYaw);
      this.shipX += fwdX * this.shipSpeed * dt;
      this.shipZ += fwdZ * this.shipSpeed * dt;
      this.shipZ = Math.min(2, this.shipZ);

      // Tunnel wall collision
      const cx = tunnelCenterX(this.shipZ);
      const maxOffset = TUNNEL_HALF_WIDTH - SHIP_RADIUS;
      if (Math.abs(this.shipX - cx) > maxOffset) {
        const sign = Math.sign(this.shipX - cx);
        this.shipX = cx + sign * maxOffset;
        this.shipSpeed *= 0.4;
        this.applyDamage(14);
      }

      // Obstacle collisions (Mines & Asteroids)
      for (const obs of this.obstacles) {
        const dx = this.shipX - obs.x;
        const dz = this.shipZ - obs.z;
        const dist = Math.hypot(dx, dz);
        const minDist = obs.radius + SHIP_RADIUS;
        if (dist < minDist && dist > 0.001) {
          const push = (minDist - dist) + 0.35;
          this.shipX += (dx / dist) * push;
          this.shipZ += (dz / dist) * push;
          this.shipSpeed = -2.2;
          this.applyDamage(obs.kind === 'mine' ? 26 : 20);
        }
      }

      // Energy Cell pickup
      for (const cell of this.cells) {
        if (this.collectedCells.has(cell.id)) continue;
        const dist = Math.hypot(this.shipX - cell.x, this.shipZ - cell.z);
        if (dist < 1.65) {
          this.collectedCells.add(cell.id);
          const mesh = this.cellMeshes.get(cell.id);
          if (mesh) mesh.visible = false;
          this.hull = Math.min(100, this.hull + 15);
          this.ctx.sound.playCoinJingle();
          this.ctx.spawnParticleBurst(new THREE.Vector3(cell.x, 0, cell.z), '#00f0ff', 14, 5.5);
        }
      }

      // Goal check
      if (this.shipZ <= GOAL_Z + 2.2) {
        this.triggerVictory();
      }
    }

    // Broadcast authoritative ship & level state (~40 Hz)
    this.netSyncTimer += dt;
    if (this.netSyncTimer >= NET_SYNC_INTERVAL) {
      this.netSyncTimer = 0;
      const packet: RnStatePacket = {
        x: this.shipX,
        z: this.shipZ,
        yaw: this.shipYaw,
        speed: this.shipSpeed,
        hull: this.hull,
        elapsed: this.elapsed,
        collectedCellIds: Array.from(this.collectedCells),
        status: this.status,
        score: this.finalScore,
        hitFlash: this.hitFlash,
      };
      this.ctx.bridge.sendPacket(PKT_RN_STATE, packet);
    }
  }

  private applyDamage(amount: number): void {
    if (this.hitCooldown > 0 || this.status !== 'playing') return;
    this.hull = Math.max(0, this.hull - amount);
    this.hitCooldown = 0.85;
    this.hitFlash = 1.0;
    this.ctx.sound.playHullCrash();
    this.ctx.addCameraShake(0.48, 0.32);
    this.ctx.spawnParticleBurst(new THREE.Vector3(this.shipX, 0, this.shipZ), '#ff4d2e', 18, 7.0);

    if (this.hull <= 0) {
      this.status = 'failed';
      this.shipSpeed = 0;
      const scores: Record<string, number> = {};
      for (const p of this.ctx.bridge.getPlayers()) {
        scores[p.id] = this.collectedCells.size * 100;
      }
      this.ctx.bridge.reportScore({
        gameId: this.id,
        scores,
        durationMs: Math.round(this.elapsed * 1000),
        completed: false,
        meta: { hull: 0, cells: this.collectedCells.size },
      });
      this.renderHud();
    }
  }

  private triggerVictory(): void {
    this.status = 'won';
    this.shipSpeed = 0;
    this.ctx.sound.playStageFanfare();
    this.finalScore = Math.max(
      200,
      Math.round(2400 - this.elapsed * 14 + this.hull * 10 + this.collectedCells.size * 200)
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
      meta: { hull: this.hull, cells: this.collectedCells.size },
    });

    this.renderHud();
  }

  private updateSonarPings(dt: number): void {
    if (this.pingCooldown > 0) {
      this.pingCooldown = Math.max(0, this.pingCooldown - dt);
    }

    // Radar Operators can fire a manual sonar scan with Space
    const spaceDown = this.ctx.input.isDown('Space');
    if (this.isRadarView && spaceDown && !this.prevSpaceDown && this.status === 'playing') {
      this.triggerManualPing();
    }
    this.prevSpaceDown = spaceDown;

    // Periodic automatic sonar sweep for Radar Operators
    if (this.isRadarView && this.status === 'playing') {
      this.autoPingTimer -= dt;
      if (this.autoPingTimer <= 0) {
        this.autoPingTimer = AUTO_PING_INTERVAL;
        this.spawnSonarPing(this.shipX, this.shipZ);
      }
    }

    // Expand active ping rings & light up intersected targets
    for (let i = this.activePings.length - 1; i >= 0; i--) {
      const ping = this.activePings[i];
      const prevRadius = ping.radius;
      ping.radius += PING_SPEED * dt;

      ping.ringMesh.visible = this.isRadarView;
      ping.ringMesh.scale.setScalar(ping.radius);
      ping.ringMat.opacity = Math.max(0, 1 - ping.radius / ping.maxRadius) * 0.85;

      if (this.isRadarView) {
        for (const target of this.sonarTargets) {
          const d = Math.hypot(target.x - ping.originX, target.z - ping.originZ);
          if (d >= prevRadius - 1.5 && d <= ping.radius + 1.5) {
            target.litAmount = 1.0;
          }
        }
      }

      if (ping.radius >= ping.maxRadius) {
        this.ctx.scene.remove(ping.ringMesh);
        ping.ringMesh.geometry.dispose();
        ping.ringMat.dispose();
        this.activePings.splice(i, 1);
      }
    }

    // Fade illuminated sonar targets in Radar View
    if (this.isRadarView) {
      for (const target of this.sonarTargets) {
        if (target.kind === 'goal') {
          target.material.emissive.set('#00ff9d');
          target.material.emissiveIntensity = 1.6;
          continue;
        }
        target.litAmount = Math.max(0, target.litAmount - dt * 0.38);
        target.material.emissive.copy(target.baseColor);
        target.material.emissiveIntensity = target.litAmount * 2.1;
      }
    }
  }

  public update(dt: number): void {
    // Allow solo developer to toggle Radar preview with [R] when alone
    const isSolo = this.ctx.bridge.getPlayers().length === 1;
    const rDown = this.ctx.input.isDown('KeyR');
    if (isSolo && rDown && !this.prevRDown) {
      this.soloRadarPreview = !this.soloRadarPreview;
      this.isRadarView = this.soloRadarPreview;
      this.applyRoleVisibility();
      this.renderHud();
    }
    this.prevRDown = rDown;

    if (this.ctx.bridge.isHost()) {
      this.stepHostPilot(dt);
    } else {
      // If a Client won the Pilot role on the Roulette, stream their flight inputs to the Host
      if (this.isLocalPilot && this.status === 'playing') {
        this.pilotInputSendTimer += dt;
        if (this.pilotInputSendTimer >= NET_SYNC_INTERVAL) {
          this.pilotInputSendTimer = 0;
          const axis = this.ctx.input.getMoveAxis();
          this.ctx.bridge.sendPacket<RnPilotInputPacket>(PKT_RN_PILOT_INPUT, {
            moveX: axis.x,
            moveZ: axis.z,
          });
        }
      }
      const t = smoothNetLerp(dt, 0.28);
      this.shipX = THREE.MathUtils.lerp(this.shipX, this.targetX, t);
      this.shipZ = THREE.MathUtils.lerp(this.shipZ, this.targetZ, t);
      this.shipYaw = THREE.MathUtils.lerp(this.shipYaw, this.targetYaw, t);
    }

    // Update ship mesh & thruster glow
    this.shipGroup.position.set(this.shipX, 0, this.shipZ);
    this.shipGroup.rotation.y = this.shipYaw;
    const bankRoll = THREE.MathUtils.clamp(-this.shipYaw * 0.35, -0.35, 0.35);
    this.shipGroup.rotation.z = this.isRadarView ? 0 : bankRoll;

    const thrustScale = 0.6 + Math.max(0, this.shipSpeed / 12) * 1.1;
    this.thrusterLeft.scale.set(1, thrustScale, 1);
    this.thrusterRight.scale.set(1, thrustScale, 1);
    if (this.status === 'playing') {
      this.ctx.sound.setEngineHum(Math.abs(this.shipSpeed) / 12.5);
    }

    // Rotate collectibles & goal ring
    this.goalRing.rotation.z += dt * 1.1;
    for (const mesh of this.cellMeshes.values()) {
      mesh.rotation.y += dt * 2.2;
      mesh.rotation.x += dt * 1.1;
    }

    this.updateSonarPings(dt);

    // Camera framing per role
    if (this.isRadarView) {
      // Top-down tactical sonar camera centered slightly ahead of the ship
      const lookZ = this.shipZ - 10;
      this.ctx.camera.position.set(this.shipX, 46, lookZ + 0.01);
      this.ctx.camera.lookAt(this.shipX, 0, lookZ);
    } else {
      // Dark 3D Pilot chase camera
      const camBack = 5.4;
      const desiredX = this.shipX + Math.sin(this.shipYaw) * camBack;
      const desiredZ = this.shipZ + Math.cos(this.shipYaw) * camBack;
      this.ctx.camera.position.lerp(
        new THREE.Vector3(desiredX, 2.3, desiredZ),
        Math.min(1, dt * 7)
      );
      const lookAheadX = this.shipX - Math.sin(this.shipYaw) * 10;
      const lookAheadZ = this.shipZ - Math.cos(this.shipYaw) * 10;
      this.ctx.camera.lookAt(lookAheadX, 0.1, lookAheadZ);
    }

    // Live HUD update
    this.hudTimer += dt;
    if (this.hudTimer >= 0.12) {
      this.hudTimer = 0;
      this.updateLiveHud();
    }
  }

  private updateLiveHud(): void {
    const progressPct = Math.round(
      THREE.MathUtils.clamp((-this.shipZ / -GOAL_Z) * 100, 0, 100)
    );
    const hullEl = this.ctx.uiContainer.querySelector('[data-rn-hull]');
    const speedEl = this.ctx.uiContainer.querySelector('[data-rn-speed]');
    const progEl = this.ctx.uiContainer.querySelector('[data-rn-progress]');
    const cellsEl = this.ctx.uiContainer.querySelector('[data-rn-cells]');
    const pingEl = this.ctx.uiContainer.querySelector('[data-rn-ping]');
    const flashEl = this.ctx.uiContainer.querySelector<HTMLElement>('[data-rn-flash]');

    if (hullEl) hullEl.textContent = `${Math.round(this.hull)}%`;
    if (speedEl) speedEl.textContent = `${this.shipSpeed.toFixed(1)} m/s`;
    if (progEl) progEl.textContent = `${progressPct}%`;
    if (cellsEl) cellsEl.textContent = `${this.collectedCells.size}/${this.cells.length}`;
    if (pingEl) {
      pingEl.textContent =
        this.pingCooldown > 0 ? `${this.pingCooldown.toFixed(1)}s` : 'BEREIT';
    }
    if (flashEl) {
      flashEl.style.opacity = String(Math.max(0, this.hitFlash * 0.45));
    }
  }

  private renderHud(): void {
    const isHost = this.ctx.bridge.isHost();
    const isSolo = this.ctx.bridge.getPlayers().length === 1;
    const roleTitle = this.isRadarView ? 'RADAR-OPERATOR (SONAR)' : 'PILOT (STEUERUNG)';
    const roleClass = this.isRadarView ? 'is-radar' : 'is-pilot';

    this.ctx.uiContainer.innerHTML = `
      <div class="ta-game-hud">
        <div class="ta-damage-flash" data-rn-flash></div>

        <div class="ta-gt-stats">
          <div class="ta-stat-box ta-role-box ${roleClass}">
            <span class="ta-stat-label">Deine Rolle</span>
            <strong>${roleTitle}</strong>
          </div>
          <div class="ta-stat-box">
            <span class="ta-stat-label">Hülle</span>
            <strong data-rn-hull>${Math.round(this.hull)}%</strong>
          </div>
          <div class="ta-stat-box">
            <span class="ta-stat-label">Schub</span>
            <strong data-rn-speed>${this.shipSpeed.toFixed(1)} m/s</strong>
          </div>
          <div class="ta-stat-box">
            <span class="ta-stat-label">Fortschritt</span>
            <strong data-rn-progress>0%</strong>
          </div>
          <div class="ta-stat-box">
            <span class="ta-stat-label">Energie-Zellen</span>
            <strong data-rn-cells>${this.collectedCells.size}/${this.cells.length}</strong>
          </div>
          ${
            this.isRadarView
              ? `
            <div class="ta-stat-box">
              <span class="ta-stat-label">Sonar-Impuls</span>
              <strong data-rn-ping>BEREIT</strong>
            </div>
          `
              : ''
          }
        </div>

        ${
          this.status === 'won' || this.status === 'failed'
            ? `
          <div class="ta-victory-modal">
            <div class="ta-victory-card ${this.status === 'failed' ? 'is-failed' : ''}">
              <span class="ta-victory-eyebrow">
                ${this.status === 'won' ? 'TUNNEL DURCHQUERT' : 'HÜLLENBRUCH'}
              </span>
              <h2>${this.status === 'won' ? 'Zielportal erreicht!' : 'Schiff zerstört!'}</h2>
              <div class="ta-victory-metrics">
                <div><span>Score</span><strong>${this.finalScore}</strong></div>
                <div><span>Hülle</span><strong>${Math.round(this.hull)}%</strong></div>
                <div><span>Zellen</span><strong>${this.collectedCells.size}/${this.cells.length}</strong></div>
              </div>
              <div class="ta-victory-actions">
                ${
                  isHost
                    ? `
                  <button class="ta-btn ta-btn-primary" data-rn-restart>Nochmal versuchen</button>
                  <button class="ta-btn ta-btn-ghost" data-rn-lobby>Zurück zur Lobby</button>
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
          ${
            this.isRadarView
              ? `
            <div class="ta-key-group"><kbd>Leertaste</kbd> Sonar-Impuls senden</div>
            <div class="ta-dev-tip">Du kannst nicht lenken — dirigiere den Piloten per Voice-Chat!</div>
          `
              : `
            <div class="ta-key-group"><kbd>W</kbd>/<kbd>S</kbd> Schub & Bremsen</div>
            <div class="ta-key-group"><kbd>A</kbd>/<kbd>D</kbd> Lenken</div>
            <div class="ta-dev-tip">Höre auf deine Radar-Operatoren — deine Sicht ist extrem kurz!</div>
          `
          }
          ${
            isSolo
              ? `<div class="ta-key-group"><kbd>R</kbd> Solo-Ansicht wechseln (Pilot / Radar)</div>`
              : ''
          }
        </div>
      </div>
    `;

    const restartBtn = this.ctx.uiContainer.querySelector<HTMLButtonElement>('[data-rn-restart]');
    if (restartBtn) {
      restartBtn.addEventListener('click', () => this.restartMatch());
    }
    const lobbyBtn = this.ctx.uiContainer.querySelector<HTMLButtonElement>('[data-rn-lobby]');
    if (lobbyBtn) {
      lobbyBtn.addEventListener('click', () => this.ctx.returnToLobby());
    }
  }

  public destroy(): void {
    this.unsubPacket?.();
    this.unsubSession?.();
    this.unsubPacket = null;
    this.unsubSession = null;

    for (const ping of this.activePings) {
      this.ctx.scene.remove(ping.ringMesh);
      ping.ringMesh.geometry.dispose();
      ping.ringMat.dispose();
    }
    this.activePings = [];
    this.sonarTargets = [];
    this.cellMeshes.clear();
    this.obstacles = [];
    this.cells = [];
    this.collectedCells.clear();
  }
}

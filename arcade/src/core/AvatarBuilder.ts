import * as THREE from 'three';
import type { AvatarAppearance, EquippedCosmetics } from './HostBridge';
import { getSharedAvatarNormalMap } from './ProceduralUtils';

export interface AvatarRig {
  root: THREE.Group;
  bodyMesh: THREE.Mesh;
  headGroup: THREE.Group;
  capePivot: THREE.Group | null;
  propellerPivot: THREE.Group | null;
  haloMesh: THREE.Mesh | null;
}

/**
 * Builds a procedural low-poly 3D Avatar using the player's free appearance
 * (body color, accent color, eye style) plus any equipped shop cosmetics
 * (capes & hats). The player's own colors are always preserved!
 */
export function buildAvatarRig(
  appearance: AvatarAppearance,
  cosmetics: EquippedCosmetics,
  includeGroundRing = true
): AvatarRig {
  const root = new THREE.Group();
  const bodyCol = new THREE.Color(appearance.bodyColor);
  const accentCol = new THREE.Color(appearance.accentColor);

  // Ground halo ring
  if (includeGroundRing) {
    const ringGeo = new THREE.RingGeometry(0.55, 0.74, 24);
    const ringMat = new THREE.MeshBasicMaterial({
      color: accentCol,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.8,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.05;
    root.add(ring);
  }

  // Torso capsule with procedural micro-panel normal map & metallic sheen
  const avatarNormal = getSharedAvatarNormalMap();
  const bodyGeo = new THREE.CapsuleGeometry(0.42, 0.72, 6, 12);
  const bodyMat = new THREE.MeshStandardMaterial({
    color: bodyCol,
    emissive: bodyCol,
    emissiveIntensity: 0.2,
    roughness: 0.3,
    metalness: 0.52,
    envMapIntensity: 1.35,
    normalMap: avatarNormal,
    normalScale: new THREE.Vector2(0.32, 0.32),
    flatShading: true,
  });
  const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
  bodyMesh.position.y = 0.88;
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  root.add(bodyMesh);

  // Subtle accent belt ring around waist (pops cleanly with Selective Bloom)
  const beltGeo = new THREE.TorusGeometry(0.41, 0.055, 8, 20);
  const beltMat = new THREE.MeshStandardMaterial({
    color: accentCol,
    emissive: accentCol,
    emissiveIntensity: 1.25,
    roughness: 0.18,
    metalness: 0.65,
  });
  const belt = new THREE.Mesh(beltGeo, beltMat);
  belt.rotation.x = Math.PI / 2;
  belt.position.y = 0.72;
  root.add(belt);

  // Head group
  const headGroup = new THREE.Group();
  headGroup.position.y = 1.78;

  const headGeo = new THREE.DodecahedronGeometry(0.39, 0);
  const headMat = new THREE.MeshStandardMaterial({
    color: '#edf4ff',
    roughness: 0.24,
    metalness: 0.45,
    envMapIntensity: 1.35,
    normalMap: avatarNormal,
    normalScale: new THREE.Vector2(0.22, 0.22),
    flatShading: true,
  });
  const headMesh = new THREE.Mesh(headGeo, headMat);
  headMesh.castShadow = true;
  headMesh.receiveShadow = true;
  headGroup.add(headMesh);

  // Eye / Visor Styles
  const eyeMat = new THREE.MeshStandardMaterial({
    color: accentCol,
    emissive: accentCol,
    emissiveIntensity: 1.5,
    roughness: 0.12,
  });

  if (appearance.eyeStyle === 'cyber-visor') {
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.17, 0.24), eyeMat);
    visor.position.set(0, 0.02, 0.28);
    headGroup.add(visor);
  } else if (appearance.eyeStyle === 'round-eyes') {
    const scleraGeo = new THREE.SphereGeometry(0.115, 10, 10);
    const pupilGeo = new THREE.SphereGeometry(0.058, 8, 8);
    const pupilMat = new THREE.MeshBasicMaterial({ color: '#090e1c' });

    for (const side of [-1, 1]) {
      const eye = new THREE.Mesh(scleraGeo, eyeMat);
      eye.position.set(side * 0.15, 0.04, 0.31);
      const pupil = new THREE.Mesh(pupilGeo, pupilMat);
      pupil.position.set(side * 0.15, 0.04, 0.39);
      headGroup.add(eye, pupil);
    }
  } else if (appearance.eyeStyle === 'angry-eyes') {
    const slitGeo = new THREE.BoxGeometry(0.22, 0.095, 0.18);
    for (const side of [-1, 1]) {
      const slit = new THREE.Mesh(slitGeo, eyeMat);
      slit.position.set(side * 0.15, 0.04, 0.31);
      slit.rotation.z = side * -0.34;
      headGroup.add(slit);
    }
  }

  // Head Cosmetic (Hats)
  let propellerPivot: THREE.Group | null = null;
  let haloMesh: THREE.Mesh | null = null;

  if (cosmetics.hatId === 'hat-crown') {
    const crownMat = new THREE.MeshStandardMaterial({
      color: '#ffd700',
      emissive: '#ffaa00',
      emissiveIntensity: 0.75,
      metalness: 0.85,
      roughness: 0.2,
      flatShading: true,
    });
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.28, 0.16, 8), crownMat);
    band.position.y = 0.43;
    headGroup.add(band);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.22, 4), crownMat);
      spike.position.set(Math.cos(a) * 0.26, 0.59, Math.sin(a) * 0.26);
      headGroup.add(spike);
    }
  } else if (cosmetics.hatId === 'hat-propeller') {
    const capMat = new THREE.MeshStandardMaterial({
      color: '#ff5e3a',
      roughness: 0.4,
      flatShading: true,
    });
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(0.36, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2),
      capMat
    );
    dome.position.y = 0.26;
    headGroup.add(dome);

    const brim = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 0.05, 0.28),
      new THREE.MeshStandardMaterial({ color: '#00f0ff', roughness: 0.3 })
    );
    brim.position.set(0, 0.28, 0.34);
    headGroup.add(brim);

    propellerPivot = new THREE.Group();
    propellerPivot.position.y = 0.65;
    const pin = new THREE.Mesh(
      new THREE.CylinderGeometry(0.035, 0.035, 0.12, 6),
      new THREE.MeshStandardMaterial({ color: '#ffd700' })
    );
    pin.position.y = -0.04;
    const bladeMat = new THREE.MeshStandardMaterial({
      color: '#00f0ff',
      emissive: '#00f0ff',
      emissiveIntensity: 0.9,
    });
    const bladeA = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.03, 0.1), bladeMat);
    const bladeB = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.03, 0.56), bladeMat);
    propellerPivot.add(pin, bladeA, bladeB);
    headGroup.add(propellerPivot);
  } else if (cosmetics.hatId === 'hat-antenna') {
    const stemMat = new THREE.MeshStandardMaterial({
      color: '#34476e',
      metalness: 0.7,
      roughness: 0.25,
    });
    const orbMat = new THREE.MeshStandardMaterial({
      color: '#00f0ff',
      emissive: '#00f0ff',
      emissiveIntensity: 1.8,
    });
    for (const side of [-1, 1]) {
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.03, 0.45, 6), stemMat);
      stem.position.set(side * 0.24, 0.5, -0.04);
      stem.rotation.z = side * -0.28;
      const orb = new THREE.Mesh(new THREE.SphereGeometry(0.075, 8, 8), orbMat);
      orb.position.set(side * 0.31, 0.72, -0.04);
      headGroup.add(stem, orb);
    }
  } else if (cosmetics.hatId === 'hat-halo') {
    haloMesh = new THREE.Mesh(
      new THREE.TorusGeometry(0.42, 0.05, 8, 28),
      new THREE.MeshStandardMaterial({
        color: '#ffe066',
        emissive: '#ffcf33',
        emissiveIntensity: 2.0,
      })
    );
    haloMesh.rotation.x = Math.PI / 2;
    haloMesh.position.y = 0.62;
    headGroup.add(haloMesh);
  } else if (cosmetics.hatId === 'hat-headphones') {
    const bandMat = new THREE.MeshStandardMaterial({ color: '#1e273f', metalness: 0.7, roughness: 0.25 });
    const glowMat = new THREE.MeshStandardMaterial({ color: '#00f0ff', emissive: '#00f0ff', emissiveIntensity: 1.5 });
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.045, 8, 20, Math.PI), bandMat);
    band.position.y = 0.08;
    headGroup.add(band);
    for (const side of [-1, 1]) {
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.1, 12), bandMat);
      cup.rotation.z = Math.PI / 2;
      cup.position.set(side * 0.42, 0.04, 0);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.025, 6, 14), glowMat);
      ring.rotation.y = Math.PI / 2;
      ring.position.set(side * 0.47, 0.04, 0);
      headGroup.add(cup, ring);
    }
  } else if (cosmetics.hatId === 'hat-viking') {
    const steelMat = new THREE.MeshStandardMaterial({ color: '#7d8fa8', metalness: 0.85, roughness: 0.25 });
    const hornMat = new THREE.MeshStandardMaterial({ color: '#f5efe6', roughness: 0.45 });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.4, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2), steelMat);
    dome.position.y = 0.22;
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.41, 0.41, 0.08, 12), steelMat);
    band.position.y = 0.24;
    headGroup.add(dome, band);
    for (const side of [-1, 1]) {
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.42, 8), hornMat);
      horn.position.set(side * 0.45, 0.44, 0);
      horn.rotation.z = side * -0.85;
      headGroup.add(horn);
    }
  } else if (cosmetics.hatId === 'hat-devil') {
    const hornMat = new THREE.MeshStandardMaterial({
      color: '#ff1f4b',
      emissive: '#ff1f4b',
      emissiveIntensity: 1.1,
      roughness: 0.25,
    });
    for (const side of [-1, 1]) {
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.44, 8), hornMat);
      horn.position.set(side * 0.26, 0.52, 0.04);
      horn.rotation.z = side * -0.42;
      horn.rotation.x = 0.18;
      headGroup.add(horn);
    }
  } else if (cosmetics.hatId === 'hat-wizard') {
    const wizMat = new THREE.MeshStandardMaterial({ color: '#48249c', roughness: 0.45, flatShading: true });
    const goldMat = new THREE.MeshStandardMaterial({ color: '#ffd700', emissive: '#ffaa00', emissiveIntensity: 0.7 });
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.62, 0.06, 14), wizMat);
    brim.position.y = 0.34;
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.36, 0.1, 12), goldMat);
    band.position.y = 0.41;
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.35, 0.85, 10), wizMat);
    cone.position.set(0, 0.82, -0.04);
    cone.rotation.x = -0.14;
    headGroup.add(brim, band, cone);
  }

  root.add(headGroup);

  // Back Cosmetic (Capes, Wings, Jetpack, Holo-Backpack)
  let capePivot: THREE.Group | null = null;
  if (cosmetics.capeId) {
    capePivot = new THREE.Group();
    capePivot.position.set(0, 1.32, -0.36);

    if (cosmetics.capeId === 'cape-jetpack') {
      const packMat = new THREE.MeshStandardMaterial({ color: '#ff5e3a', metalness: 0.7, roughness: 0.28 });
      const metalMat = new THREE.MeshStandardMaterial({ color: '#27324d', metalness: 0.85, roughness: 0.22 });
      const flameMat = new THREE.MeshBasicMaterial({ color: '#00e5ff' });
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.42, 0.2), metalMat);
      bridge.position.set(0, -0.25, -0.1);
      capePivot.add(bridge);
      for (const side of [-1, 1]) {
        const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.68, 10), packMat);
        tank.position.set(side * 0.24, -0.26, -0.16);
        const nozzle = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.26, 8), flameMat);
        nozzle.rotation.x = Math.PI;
        nozzle.position.set(side * 0.24, -0.7, -0.16);
        capePivot.add(tank, nozzle);
      }
    } else if (cosmetics.capeId === 'cape-holopack') {
      const shellMat = new THREE.MeshStandardMaterial({ color: '#1b2c4e', metalness: 0.7, roughness: 0.28 });
      const holoMat = new THREE.MeshStandardMaterial({ color: '#00ff9d', emissive: '#00ff9d', emissiveIntensity: 1.4 });
      const pack = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.68, 0.28), shellMat);
      pack.position.set(0, -0.32, -0.14);
      const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.17, 0), holoMat);
      core.position.set(0, -0.32, -0.3);
      const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.42, 6), shellMat);
      ant.position.set(0.22, 0.18, -0.14);
      capePivot.add(pack, core, ant);
    } else if (cosmetics.capeId === 'cape-dragon') {
      const wingMat = new THREE.MeshStandardMaterial({
        color: '#990f2b',
        emissive: '#660015',
        emissiveIntensity: 0.4,
        side: THREE.DoubleSide,
        flatShading: true,
      });
      const tipMat = new THREE.MeshStandardMaterial({
        color: '#ff9900',
        emissive: '#ff5500',
        emissiveIntensity: 1.2,
      });
      for (const side of [-1, 1]) {
        const upper = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.52, 0.06), wingMat);
        upper.position.set(side * 0.58, -0.05, -0.12);
        upper.rotation.z = side * 0.38;
        upper.rotation.y = side * -0.32;
        const tip = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.68, 4), tipMat);
        tip.position.set(side * 1.12, 0.22, -0.26);
        tip.rotation.z = side * -0.95;
        capePivot.add(upper, tip);
      }
    } else {
      let mainColor = '#ff2e4c';
      let trimColor = '#ffb800';
      let emissiveInt = 0.2;

      if (cosmetics.capeId === 'cape-cyber') {
        mainColor = '#101d42';
        trimColor = '#00f0ff';
        emissiveInt = 0.65;
      } else if (cosmetics.capeId === 'cape-royal') {
        mainColor = '#6f2dbd';
        trimColor = '#ffd700';
        emissiveInt = 0.3;
      } else if (cosmetics.capeId === 'cape-shadow') {
        mainColor = '#120824';
        trimColor = '#b84dff';
        emissiveInt = 0.75;
      }

      const capeMat = new THREE.MeshStandardMaterial({
        color: mainColor,
        emissive: mainColor,
        emissiveIntensity: emissiveInt,
        roughness: 0.5,
        side: THREE.DoubleSide,
        flatShading: true,
      });
      const capeGeo = new THREE.BoxGeometry(0.76, 1.08, 0.055);
      const capeMesh = new THREE.Mesh(capeGeo, capeMat);
      capeMesh.position.set(0, -0.54, -0.04);
      capeMesh.castShadow = true;
      capePivot.add(capeMesh);

      const trimGeo = new THREE.BoxGeometry(0.78, 0.1, 0.07);
      const trimMat = new THREE.MeshStandardMaterial({
        color: trimColor,
        emissive: trimColor,
        emissiveIntensity: 1.2,
      });
      const trim = new THREE.Mesh(trimGeo, trimMat);
      trim.position.set(0, -1.04, -0.04);
      capePivot.add(trim);
    }

    capePivot.rotation.x = 0.16;
    root.add(capePivot);
  }

  return {
    root,
    bodyMesh,
    headGroup,
    capePivot,
    propellerPivot,
    haloMesh,
  };
}

/**
 * Animates head bobbing, cape flutter (stronger when running), propeller spin, and halo bob.
 */
export function animateAvatarRig(
  rig: AvatarRig,
  dt: number,
  elapsed: number,
  bobPhase: number,
  moveSpeed: number
): void {
  rig.headGroup.position.y = 1.78 + Math.sin(elapsed * 3.5 + bobPhase) * 0.055;

  if (rig.propellerPivot) {
    rig.propellerPivot.rotation.y += dt * (8 + moveSpeed * 1.4);
  }

  if (rig.haloMesh) {
    rig.haloMesh.position.y = 0.62 + Math.sin(elapsed * 4.2 + bobPhase) * 0.05;
  }

  if (rig.capePivot) {
    const runFactor = Math.min(1, moveSpeed / 6.5);
    const baseTilt = 0.14 + runFactor * 0.52;
    const flutter = Math.sin(elapsed * (6 + runFactor * 10) + bobPhase) * (0.04 + runFactor * 0.14);
    rig.capePivot.rotation.x = baseTilt + flutter;
  }
}

interface TrailParticle {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  velY: number;
  age: number;
  maxAge: number;
}

/**
 * Lightweight procedural 3D walking trail particle system for trail cosmetics.
 */
export class TrailParticleSystem {
  private readonly scene: THREE.Scene;
  private readonly geo = new THREE.OctahedronGeometry(0.14, 0);
  private particles: TrailParticle[] = [];
  private rainbowIdx = 0;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  public spawn(trailId: string, pos: THREE.Vector3): void {
    let color = '#00f0ff';
    if (trailId === 'trail-flame') {
      color = Math.random() > 0.4 ? '#ff5500' : '#ffb800';
    } else if (trailId === 'trail-rainbow') {
      const palette = ['#ff2e93', '#00f0ff', '#a6ff00', '#ffb800', '#9d5cff'];
      color = palette[this.rainbowIdx++ % palette.length];
    } else if (trailId === 'trail-ice') {
      color = Math.random() > 0.35 ? '#66e8ff' : '#ffffff';
    } else if (trailId === 'trail-lightning') {
      color = Math.random() > 0.45 ? '#00f0ff' : '#b84dff';
    } else if (trailId === 'trail-shadow') {
      color = Math.random() > 0.4 ? '#2b0f4d' : '#9d5cff';
    } else if (trailId === 'trail-matrix') {
      color = Math.random() > 0.35 ? '#00ff66' : '#39ff14';
    } else if (trailId === 'trail-coins') {
      color = Math.random() > 0.35 ? '#ffd700' : '#fff2a6';
    } else if (trailId === 'sprint-dust') {
      color = '#cfd9ee';
    } else if (trailId === 'trail-sparks') {
      color = Math.random() > 0.35 ? '#00f0ff' : '#c9fbff';
    }

    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.9,
    });
    const mesh = new THREE.Mesh(this.geo, mat);
    mesh.position.set(
      pos.x + (Math.random() - 0.5) * 0.45,
      pos.y + 0.25 + Math.random() * 0.3,
      pos.z + (Math.random() - 0.5) * 0.45
    );
    mesh.rotation.set(Math.random() * 3, Math.random() * 3, 0);
    this.scene.add(mesh);

    this.particles.push({
      mesh,
      mat,
      velY: 0.7 + Math.random() * 0.8,
      age: 0,
      maxAge: 0.55 + Math.random() * 0.25,
    });
  }

  public update(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += dt;
      if (p.age >= p.maxAge) {
        this.scene.remove(p.mesh);
        p.mat.dispose();
        this.particles.splice(i, 1);
        continue;
      }
      const life = 1 - p.age / p.maxAge;
      p.mesh.position.y += p.velY * dt;
      p.mesh.rotation.y += dt * 4;
      p.mesh.scale.setScalar(Math.max(0.01, life));
      p.mat.opacity = life * 0.9;
    }
  }

  public destroy(): void {
    for (const p of this.particles) {
      this.scene.remove(p.mesh);
      p.mat.dispose();
    }
    this.particles = [];
    this.geo.dispose();
  }
}

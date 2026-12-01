import * as THREE from 'three';
import type { HeroClass } from './VaultRpgStore';

// ==================== PROCEDURAL PBR CANVAS TEXTURES ====================

export interface ProceduralTextureSet {
  floorMap: THREE.CanvasTexture;
  floorBump: THREE.CanvasTexture;
  wallMap: THREE.CanvasTexture;
  wallBump: THREE.CanvasTexture;
  metalMap: THREE.CanvasTexture;
}

export function createVaultPbrTextures(): ProceduralTextureSet {
  // 1. Carved Stone Floor with Arcane Runes
  const fc = document.createElement('canvas');
  fc.width = 512;
  fc.height = 512;
  const fctx = fc.getContext('2d')!;
  fctx.fillStyle = '#181c2b';
  fctx.fillRect(0, 0, 512, 512);

  // Subtle stone grain
  for (let i = 0; i < 2400; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const v = 22 + Math.floor(Math.random() * 22);
    fctx.fillStyle = `rgb(${v},${v + 3},${v + 12})`;
    fctx.fillRect(x, y, 2 + Math.random() * 4, 2 + Math.random() * 4);
  }
  // Stone tile seams
  fctx.strokeStyle = '#0c0f19';
  fctx.lineWidth = 6;
  for (let p = 0; p <= 512; p += 128) {
    fctx.beginPath();
    fctx.moveTo(p, 0);
    fctx.lineTo(p, 512);
    fctx.stroke();
    fctx.beginPath();
    fctx.moveTo(0, p);
    fctx.lineTo(512, p);
    fctx.stroke();
  }
  // Faint arcane rune accent in center tile
  fctx.strokeStyle = 'rgba(130, 95, 255, 0.35)';
  fctx.lineWidth = 2;
  fctx.strokeRect(142, 142, 228, 228);
  fctx.beginPath();
  fctx.arc(256, 256, 62, 0, Math.PI * 2);
  fctx.stroke();

  const floorMap = new THREE.CanvasTexture(fc);
  floorMap.wrapS = THREE.RepeatWrapping;
  floorMap.wrapT = THREE.RepeatWrapping;
  floorMap.repeat.set(8, 8);
  floorMap.colorSpace = THREE.SRGBColorSpace;

  // Floor Bump/Roughness Map
  const fbc = document.createElement('canvas');
  fbc.width = 256;
  fbc.height = 256;
  const fbctx = fbc.getContext('2d')!;
  fbctx.fillStyle = '#999999';
  fbctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 1200; i++) {
    const v = 110 + Math.floor(Math.random() * 90);
    fbctx.fillStyle = `rgb(${v},${v},${v})`;
    fbctx.fillRect(Math.random() * 256, Math.random() * 256, 3, 3);
  }
  fbctx.strokeStyle = '#222222';
  fbctx.lineWidth = 4;
  for (let p = 0; p <= 256; p += 64) {
    fbctx.beginPath();
    fbctx.moveTo(p, 0);
    fbctx.lineTo(p, 256);
    fbctx.stroke();
    fbctx.beginPath();
    fbctx.moveTo(0, p);
    fbctx.lineTo(256, p);
    fbctx.stroke();
  }
  const floorBump = new THREE.CanvasTexture(fbc);
  floorBump.wrapS = THREE.RepeatWrapping;
  floorBump.wrapT = THREE.RepeatWrapping;
  floorBump.repeat.set(8, 8);

  // 2. Dungeon Brick Wall Texture
  const wc = document.createElement('canvas');
  wc.width = 512;
  wc.height = 512;
  const wctx = wc.getContext('2d')!;
  wctx.fillStyle = '#1b1e30';
  wctx.fillRect(0, 0, 512, 512);
  const rowH = 64;
  for (let row = 0; row < 8; row++) {
    const offset = (row % 2) * 64;
    for (let col = -1; col < 5; col++) {
      const shade = 26 + ((row * 7 + col * 13) & 15);
      wctx.fillStyle = `rgb(${shade},${shade + 4},${shade + 16})`;
      wctx.fillRect(col * 128 + offset + 4, row * rowH + 4, 120, rowH - 8);
    }
  }
  // Glowing horizontal rune trim
  wctx.fillStyle = 'rgba(0, 220, 255, 0.25)';
  wctx.fillRect(0, 250, 512, 6);
  const wallMap = new THREE.CanvasTexture(wc);
  wallMap.wrapS = THREE.RepeatWrapping;
  wallMap.wrapT = THREE.RepeatWrapping;
  wallMap.repeat.set(6, 2);
  wallMap.colorSpace = THREE.SRGBColorSpace;

  const wallBump = new THREE.CanvasTexture(wc);
  wallBump.wrapS = THREE.RepeatWrapping;
  wallBump.wrapT = THREE.RepeatWrapping;
  wallBump.repeat.set(6, 2);

  // 3. Forged Brushed Metal Texture (Hub-Base & Armor trim)
  const mc = document.createElement('canvas');
  mc.width = 256;
  mc.height = 256;
  const mctx = mc.getContext('2d')!;
  mctx.fillStyle = '#283044';
  mctx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 2) {
    const v = 36 + Math.floor(Math.random() * 24);
    mctx.fillStyle = `rgb(${v},${v + 8},${v + 18})`;
    mctx.fillRect(0, y, 256, 1);
  }
  mctx.strokeStyle = '#161a26';
  mctx.lineWidth = 4;
  mctx.strokeRect(4, 4, 248, 248);
  const metalMap = new THREE.CanvasTexture(mc);
  metalMap.wrapS = THREE.RepeatWrapping;
  metalMap.wrapT = THREE.RepeatWrapping;
  metalMap.colorSpace = THREE.SRGBColorSpace;

  return { floorMap, floorBump, wallMap, wallBump, metalMap };
}

// ==================== DETAILED CLASS WEAPONS & ARMOR RIG ====================

export interface HeroGearVisuals {
  root: THREE.Group;
  weaponPivot: THREE.Group;
  offhandPivot: THREE.Group;
  muzzleFlash: THREE.Mesh | null;
  magMesh: THREE.Mesh | null;
  staffOrb: THREE.Mesh | null;
  auraRing: THREE.Mesh | null;
}

const TIER_ACCENTS = ['#7a8aa8', '#00e5ff', '#a855f7', '#ffb800', '#ff3b7f', '#ffe875'];

export function buildClassGearVisuals(
  heroClass: HeroClass,
  weaponTier: number,
  armorTier: number,
  relicTier: number
): HeroGearVisuals {
  const root = new THREE.Group();
  const wTier = Math.min(5, Math.max(0, weaponTier));
  const aTier = Math.min(5, Math.max(0, armorTier));
  const rTier = Math.min(5, Math.max(0, relicTier));

  const armorAccent = TIER_ACCENTS[aTier];
  const weaponAccent =
    heroClass === 'vanguard'
      ? wTier >= 3
        ? '#ffd700'
        : '#00d4ff'
      : heroClass === 'arcanist'
        ? wTier >= 3
          ? '#ff55cc'
          : '#ff2e93'
        : wTier >= 3
          ? '#5dff8f'
          : '#00ff9d';

  const plateMat = new THREE.MeshStandardMaterial({
    color: aTier >= 3 ? '#2c2540' : '#20293d',
    metalness: 0.72 + aTier * 0.04,
    roughness: Math.max(0.15, 0.42 - aTier * 0.05),
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: armorAccent,
    emissive: armorAccent,
    emissiveIntensity: 0.35 + aTier * 0.25,
    metalness: 0.8,
    roughness: 0.2,
  });

  // Detailed Shoulder Pauldrons (grow larger & more ornate with Armor Tier!)
  const pauldronScale = 1 + aTier * 0.14;
  const pauldronGeo = new THREE.BoxGeometry(0.36 * pauldronScale, 0.26 * pauldronScale, 0.42 * pauldronScale);
  const leftPauldron = new THREE.Mesh(pauldronGeo, plateMat);
  leftPauldron.position.set(-0.62, 1.32, 0);
  leftPauldron.rotation.z = 0.25;
  const rightPauldron = new THREE.Mesh(pauldronGeo, plateMat);
  rightPauldron.position.set(0.62, 1.32, 0);
  rightPauldron.rotation.z = -0.25;
  root.add(leftPauldron, rightPauldron);

  // Chestplate & glowing runic core
  const chest = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.56, 0.52), plateMat);
  chest.position.set(0, 1.08, 0.03);
  root.add(chest);

  const runeCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.14 + aTier * 0.015, 0), trimMat);
  runeCore.position.set(0, 1.12, 0.31);
  root.add(runeCore);

  // High-tier Armor visual bonus: golden shoulder spikes / floating collar runes
  if (aTier >= 2) {
    const trimL = new THREE.Mesh(new THREE.BoxGeometry(0.42 * pauldronScale, 0.07, 0.46 * pauldronScale), trimMat);
    trimL.position.set(-0.62, 1.46, 0);
    trimL.rotation.z = 0.25;
    const trimR = trimL.clone();
    trimR.position.x = 0.62;
    trimR.rotation.z = -0.25;
    root.add(trimL, trimR);
  }
  if (aTier >= 4) {
    const crownHalo = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.035, 8, 24), trimMat);
    crownHalo.rotation.x = Math.PI / 2;
    crownHalo.position.set(0, 2.05, 0);
    root.add(crownHalo);
  }

  // Relic Tier Ground Aura Ring
  let auraRing: THREE.Mesh | null = null;
  if (rTier >= 1) {
    const auraMat = new THREE.MeshBasicMaterial({
      color: TIER_ACCENTS[rTier],
      transparent: true,
      opacity: 0.28 + rTier * 0.08,
      side: THREE.DoubleSide,
    });
    auraRing = new THREE.Mesh(new THREE.RingGeometry(0.85, 1.02 + rTier * 0.04, 28), auraMat);
    auraRing.rotation.x = -Math.PI / 2;
    auraRing.position.y = 0.06;
    root.add(auraRing);
  }

  // Weapon & Offhand Pivots
  const weaponPivot = new THREE.Group();
  const offhandPivot = new THREE.Group();
  let muzzleFlash: THREE.Mesh | null = null;
  let magMesh: THREE.Mesh | null = null;
  let staffOrb: THREE.Mesh | null = null;

  const wGlowMat = new THREE.MeshStandardMaterial({
    color: weaponAccent,
    emissive: weaponAccent,
    emissiveIntensity: 0.85 + wTier * 0.3,
    metalness: 0.5,
    roughness: 0.18,
  });
  const wSteelMat = new THREE.MeshStandardMaterial({
    color: wTier >= 4 ? '#f5d061' : '#8ea2c4',
    metalness: 0.88,
    roughness: 0.16,
  });

  if (heroClass === 'vanguard') {
    // VANGUARD: Giant Glowing Broadsword (Right Hand) + Energy Shield (Left Hand)
    weaponPivot.position.set(0.68, 1.05, 0.25);
    const hilt = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.42, 8), plateMat);
    hilt.position.set(0, -0.1, 0);
    const guard = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.1, 0.14), wSteelMat);
    guard.position.set(0, 0.12, 0);
    const bladeLen = 1.45 + wTier * 0.12;
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.24, bladeLen, 0.06), wSteelMat);
    blade.position.set(0, 0.15 + bladeLen * 0.5, 0);
    const bladeEdge = new THREE.Mesh(new THREE.BoxGeometry(0.3, bladeLen * 0.94, 0.03), wGlowMat);
    bladeEdge.position.set(0, 0.16 + bladeLen * 0.5, 0);
    weaponPivot.add(hilt, guard, blade, bladeEdge);

    if (wTier >= 2) {
      const runeGem = new THREE.Mesh(new THREE.OctahedronGeometry(0.11, 0), wGlowMat);
      runeGem.position.set(0, 0.14, 0.09);
      weaponPivot.add(runeGem);
    }
    weaponPivot.rotation.set(0.35, 0, -0.2);

    // Forearm Energy Shield
    offhandPivot.position.set(-0.68, 1.02, 0.35);
    const shieldFrame = new THREE.Mesh(new THREE.BoxGeometry(0.86, 1.12, 0.1), plateMat);
    const shieldField = new THREE.Mesh(
      new THREE.BoxGeometry(0.74, 0.98, 0.13),
      new THREE.MeshStandardMaterial({
        color: '#00d4ff',
        emissive: '#00aaff',
        emissiveIntensity: 0.75 + wTier * 0.18,
        transparent: true,
        opacity: 0.78,
        roughness: 0.15,
      })
    );
    const shieldBoss = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 0), wSteelMat);
    shieldBoss.position.set(0, 0, 0.09);
    offhandPivot.add(shieldFrame, shieldField, shieldBoss);
    offhandPivot.rotation.y = 0.45;
  } else if (heroClass === 'arcanist') {
    // ARCANIST: Two-Handed Futuristic Arcane Rifle with Magazine & Muzzle Flash
    weaponPivot.position.set(0.36, 1.02, 0.48);
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.24, 0.52), plateMat);
    stock.position.set(0, 0, -0.22);
    const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.24, 0.72), plateMat);
    receiver.position.set(0, 0.03, 0.22);
    const barrelLen = 0.78 + wTier * 0.08;
    const barrelTop = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, barrelLen, 8), wSteelMat);
    barrelTop.rotation.x = Math.PI / 2;
    barrelTop.position.set(0, 0.08, 0.56 + barrelLen * 0.35);
    const coil = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.11, barrelLen * 0.75), wGlowMat);
    coil.position.set(0, 0.06, 0.55 + barrelLen * 0.25);

    // Visible Glowing Magazine (animates down/up during reload!)
    magMesh = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.32, 0.18), wGlowMat);
    magMesh.position.set(0, -0.18, 0.26);

    // Muzzle Flash
    muzzleFlash = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.28, 0),
      new THREE.MeshBasicMaterial({ color: '#ff99ee', transparent: true, opacity: 0.9 })
    );
    muzzleFlash.position.set(0, 0.08, 0.62 + barrelLen * 0.8);
    muzzleFlash.visible = false;

    weaponPivot.add(stock, receiver, barrelTop, coil, magMesh, muzzleFlash);
  } else {
    // TECH-MEDIC: Glowing Nano-Staff / Med-Emitter
    weaponPivot.position.set(0.62, 1.0, 0.32);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.065, 1.95, 8), wSteelMat);
    shaft.position.set(0, 0.2, 0);
    const emitterRing = new THREE.Mesh(new THREE.TorusGeometry(0.24 + wTier * 0.02, 0.045, 8, 16), wGlowMat);
    emitterRing.position.set(0, 1.24, 0);
    staffOrb = new THREE.Mesh(new THREE.OctahedronGeometry(0.17 + wTier * 0.015, 0), wGlowMat);
    staffOrb.position.set(0, 1.24, 0);
    weaponPivot.add(shaft, emitterRing, staffOrb);
    weaponPivot.rotation.x = 0.22;
  }

  root.add(weaponPivot, offhandPivot);

  return {
    root,
    weaponPivot,
    offhandPivot,
    muzzleFlash,
    magMesh,
    staffOrb,
    auraRing,
  };
}

// ==================== DETAILED 3D ENEMY & DUMMY MESHES ====================

export type VaultEnemyKind =
  | 'swarmer'
  | 'guardian'
  | 'archer'
  | 'elite'
  | 'boss-meteor'
  | 'boss-laser'
  | 'boss-vanguard'
  | 'dummy';

export function isBossKind(kind: VaultEnemyKind): boolean {
  return kind === 'boss-meteor' || kind === 'boss-laser' || kind === 'boss-vanguard';
}

export function buildVaultEnemyMesh(kind: VaultEnemyKind): {
  group: THREE.Group;
  coreMat: THREE.MeshStandardMaterial;
  shieldVisual?: THREE.Mesh;
} {
  const group = new THREE.Group();

  if (kind === 'dummy') {
    const woodMat = new THREE.MeshStandardMaterial({ color: '#6b4423', roughness: 0.85 });
    const targetMat = new THREE.MeshStandardMaterial({
      color: '#ff4d4d',
      emissive: '#551111',
      emissiveIntensity: 0.4,
      roughness: 0.5,
    });
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 2.2, 10), woodMat);
    post.position.y = 1.1;
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.38, 1.05, 12), targetMat);
    torso.position.y = 1.35;
    const cross = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.16, 0.16), woodMat);
    cross.position.y = 1.55;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 10), woodMat);
    head.position.y = 2.12;
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.28, 0.05, 6, 16),
      new THREE.MeshBasicMaterial({ color: '#ffffff' })
    );
    ring.position.set(0, 1.38, 0.42);
    group.add(post, torso, cross, head, ring);
    return { group, coreMat: targetMat };
  }

  if (kind === 'swarmer') {
    const coreMat = new THREE.MeshStandardMaterial({
      color: '#ff3b5c',
      emissive: '#ff1f4b',
      emissiveIntensity: 0.85,
      roughness: 0.3,
    });
    const body = new THREE.Mesh(new THREE.OctahedronGeometry(0.45, 0), coreMat);
    body.scale.set(1.1, 0.7, 1.3);
    body.position.y = 0.55;
    const eye = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.12, 0.2), new THREE.MeshBasicMaterial({ color: '#ffe600' }));
    eye.position.set(0, 0.62, 0.38);
    group.add(body, eye);
    return { group, coreMat };
  }

  const isBoss = isBossKind(kind);
  const isElite = kind === 'elite';
  const accent =
    kind === 'boss-meteor'
      ? '#ff5500'
      : kind === 'boss-laser'
        ? '#00f0ff'
        : kind === 'boss-vanguard'
          ? '#ffd700'
          : isElite
            ? '#c044ff'
            : kind === 'archer'
              ? '#ff9900'
              : '#ff4757';
  const darkArmor = new THREE.MeshStandardMaterial({
    color: isBoss ? '#1c0c24' : '#221c33',
    metalness: 0.72,
    roughness: 0.3,
  });
  const coreMat = new THREE.MeshStandardMaterial({
    color: accent,
    emissive: accent,
    emissiveIntensity: isBoss ? 1.35 : 0.75,
    roughness: 0.25,
  });

  const scale = isBoss ? 2.15 : isElite ? 1.38 : 1.0;
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.34, 1.1, 8), darkArmor);
  torso.position.y = 1.0;
  const chestCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 0), coreMat);
  chestCore.position.set(0, 1.08, 0.38);
  const head = new THREE.Mesh(new THREE.DodecahedronGeometry(0.36, 0), darkArmor);
  head.position.y = 1.82;
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.12, 0.24), coreMat);
  visor.position.set(0, 1.84, 0.28);

  // Shoulders
  const shL = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.32, 0.4), darkArmor);
  shL.position.set(-0.62, 1.42, 0);
  const shR = shL.clone();
  shR.position.x = 0.62;

  group.add(torso, chestCore, head, visor, shL, shR);

  let shieldVisual: THREE.Mesh | undefined;

  if (kind === 'boss-meteor') {
    // Vulkan-Koloss: Flaming Molten Crown & Floating Meteor Orbs
    const crown = new THREE.Mesh(new THREE.TorusGeometry(0.52, 0.09, 6, 12), coreMat);
    crown.rotation.x = Math.PI / 2;
    crown.position.y = 2.3;
    const orbL = new THREE.Mesh(new THREE.DodecahedronGeometry(0.38, 0), coreMat);
    orbL.position.set(-1.18, 2.05, 0);
    const orbR = orbL.clone();
    orbR.position.x = 1.18;
    group.add(crown, orbL, orbR);
  } else if (kind === 'boss-laser') {
    // Arkan-Archon: Dual Rotating Arcane Laser Rings & Crystal Halo
    const ring1 = new THREE.Mesh(new THREE.TorusGeometry(1.05, 0.06, 6, 20), coreMat);
    ring1.rotation.x = Math.PI / 3;
    ring1.position.y = 1.4;
    const ring2 = new THREE.Mesh(new THREE.TorusGeometry(1.05, 0.06, 6, 20), coreMat);
    ring2.rotation.x = -Math.PI / 3;
    ring2.position.y = 1.4;
    group.add(ring1, ring2);
  } else if (kind === 'boss-vanguard') {
    // Schild-Souverän: Colossal Golden Shield + Phase Energy Bubble
    const greatShield = new THREE.Mesh(new THREE.BoxGeometry(1.05, 1.5, 0.16), coreMat);
    greatShield.position.set(-0.78, 1.15, 0.45);
    greatShield.rotation.y = 0.3;
    shieldVisual = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1.45, 1),
      new THREE.MeshBasicMaterial({ color: '#ffd700', wireframe: true, transparent: true, opacity: 0.55 })
    );
    shieldVisual.position.y = 1.25;
    shieldVisual.visible = false;
    group.add(greatShield, shieldVisual);
  } else if (isElite) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.85, 0.05, 6, 18), coreMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 1.25;
    group.add(ring);
  } else {
    // Weapon arm
    const spear = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 1.5, 6), coreMat);
    spear.position.set(0.68, 1.1, 0.35);
    spear.rotation.x = 0.5;
    group.add(spear);
  }

  group.scale.setScalar(scale);
  return { group, coreMat, shieldVisual };
}

// ==================== DIABLO / BORDERLANDS 3D FLOOR LOOT PILLARS ====================

export type LootDropKind = 'ironOre' | 'arcaneShards' | 'bossCores' | 'coins';

export function buildLootDropVisual(
  kind: LootDropKind,
  amount: number
): THREE.Group {
  const group = new THREE.Group();
  const cfg: Record<LootDropKind, { color: string; label: string }> = {
    ironOre: { color: '#66d9ff', label: `+${amount} Eisenerz` },
    arcaneShards: { color: '#c044ff', label: `+${amount} Arkansplitter` },
    bossCores: { color: '#ff5500', label: `+${amount} Boss-Kern` },
    coins: { color: '#ffd700', label: `+${amount} Coins` },
  };
  const { color, label } = cfg[kind];

  // Glowing 3D Icon Mesh
  const iconMat = new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: 1.5,
    metalness: 0.5,
    roughness: 0.2,
  });
  const iconGeo =
    kind === 'coins'
      ? new THREE.CylinderGeometry(0.28, 0.28, 0.1, 14)
      : kind === 'bossCores'
        ? new THREE.DodecahedronGeometry(0.32, 0)
        : kind === 'arcaneShards'
          ? new THREE.OctahedronGeometry(0.3, 0)
          : new THREE.BoxGeometry(0.38, 0.38, 0.38);
  const icon = new THREE.Mesh(iconGeo, iconMat);
  icon.position.y = 0.65;
  if (kind === 'coins') icon.rotation.x = Math.PI / 2;
  group.add(icon);

  // Tall Diablo/Borderlands Colored Light Beam Pillar!
  const beamHeight = kind === 'bossCores' ? 7.5 : 4.6;
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.06, 0.28, beamHeight, 10, 1, true),
    new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.32,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  beam.position.y = beamHeight * 0.5;
  group.add(beam);

  // Ground Glow Ring
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.35, 0.58, 18),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.7, side: THREE.DoubleSide })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.05;
  group.add(ring);

  // Floating Label Sprite
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 56;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = 'rgba(8, 10, 22, 0.85)';
  ctx.fillRect(8, 10, 240, 36);
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.strokeRect(8, 10, 240, 36);
  ctx.font = '800 22px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(label, 128, 29);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false })
  );
  sprite.scale.set(2.5, 0.56, 1);
  sprite.position.y = 1.65;
  group.add(sprite);

  return group;
}

// ==================== MEDIC 3D VFX HELPERS ====================

export function buildHexShieldDome(radius: number): {
  group: THREE.Group;
  shellMat: THREE.MeshBasicMaterial;
} {
  const group = new THREE.Group();
  const shellMat = new THREE.MeshBasicMaterial({
    color: '#00e5ff',
    transparent: true,
    opacity: 0.16,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const shell = new THREE.Mesh(
    new THREE.IcosahedronGeometry(radius, 2),
    shellMat
  );
  const wire = new THREE.Mesh(
    new THREE.IcosahedronGeometry(radius * 1.005, 1),
    new THREE.MeshBasicMaterial({
      color: '#5dffef',
      wireframe: true,
      transparent: true,
      opacity: 0.52,
    })
  );
  const baseRing = new THREE.Mesh(
    new THREE.RingGeometry(radius - 0.18, radius + 0.08, 36),
    new THREE.MeshBasicMaterial({
      color: '#00ff9d',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
    })
  );
  baseRing.rotation.x = -Math.PI / 2;
  baseRing.position.y = 0.07;
  group.add(shell, wire, baseRing);
  return { group, shellMat };
}

export function createHealPlusTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.shadowColor = '#00ff88';
  ctx.shadowBlur = 12;
  ctx.fillStyle = '#39ff14';
  ctx.fillRect(24, 10, 16, 44);
  ctx.fillRect(10, 24, 44, 16);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ==================== SOULS / DIABLO-STYLE DELAYED HEALTH BAR ====================

export class SoulsHealthBar {
  public readonly sprite: THREE.Sprite;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx2d: CanvasRenderingContext2D;
  private readonly tex: THREE.CanvasTexture;
  private readonly isHero: boolean;
  private readonly isBoss: boolean;
  private readonly label: string;

  private currentRatio = 1;
  private ghostRatio = 1;
  private ghostHoldTimer = 0;
  private lastDrawnKey = '';

  constructor(label: string, isHero: boolean, isBoss = false) {
    this.label = label;
    this.isHero = isHero;
    this.isBoss = isBoss;

    this.canvas = document.createElement('canvas');
    this.canvas.width = 256;
    this.canvas.height = 56;
    this.ctx2d = this.canvas.getContext('2d')!;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;

    const mat = new THREE.SpriteMaterial({ map: this.tex, transparent: true, depthTest: false });
    this.sprite = new THREE.Sprite(mat);
    this.sprite.scale.set(isBoss ? 5.2 : isHero ? 2.5 : 2.1, isBoss ? 1.1 : 0.52, 1);
    this.sprite.visible = isHero; // Enemies stay hidden until damaged!
    this.redraw(true);
  }

  public sync(hp: number, maxHp: number, dt: number, forceShow = false): void {
    const ratio = Math.max(0, Math.min(1, maxHp > 0 ? hp / maxHp : 0));
    if (ratio < this.currentRatio - 0.001) {
      // Took damage! Hold the pale ghost bar for 0.6s before draining smoothly
      this.ghostHoldTimer = 0.6;
      if (!this.isHero) this.sprite.visible = true;
    } else if (ratio > this.currentRatio + 0.001) {
      // Healed: snap ghost up if needed
      if (this.ghostRatio < ratio) this.ghostRatio = ratio;
    }
    this.currentRatio = ratio;

    if (forceShow) this.sprite.visible = true;

    if (this.ghostRatio > this.currentRatio) {
      if (this.ghostHoldTimer > 0) {
        this.ghostHoldTimer = Math.max(0, this.ghostHoldTimer - dt);
      } else {
        this.ghostRatio = Math.max(this.currentRatio, this.ghostRatio - dt * 0.95);
      }
    } else {
      this.ghostRatio = this.currentRatio;
    }

    if (this.sprite.visible) {
      this.redraw(false);
    }
  }

  private redraw(force: boolean): void {
    const key = `${Math.round(this.currentRatio * 200)}_${Math.round(this.ghostRatio * 200)}`;
    if (!force && key === this.lastDrawnKey) return;
    this.lastDrawnKey = key;

    const c = this.ctx2d;
    const w = this.canvas.width;
    const h = this.canvas.height;
    c.clearRect(0, 0, w, h);

    // Optional label
    c.font = '700 18px Inter, system-ui, sans-serif';
    c.textAlign = 'center';
    c.fillStyle = '#ffffff';
    c.shadowColor = 'rgba(0,0,0,0.85)';
    c.shadowBlur = 4;
    c.fillText(this.label, w / 2, 20);
    c.shadowBlur = 0;

    // Bar frame
    const bx = 14;
    const by = 28;
    const bw = w - 28;
    const bh = 18;
    c.fillStyle = 'rgba(8, 12, 22, 0.88)';
    c.fillRect(bx - 2, by - 2, bw + 4, bh + 4);
    c.strokeStyle = this.isBoss ? '#ffd700' : 'rgba(255,255,255,0.35)';
    c.lineWidth = 2;
    c.strokeRect(bx - 2, by - 2, bw + 4, bh + 4);

    // Delayed white/pale Ghost Damage Bar (Souls/Diablo-Style!)
    if (this.ghostRatio > this.currentRatio) {
      c.fillStyle = 'rgba(255, 244, 215, 0.88)';
      c.fillRect(bx, by, Math.max(0, bw * this.ghostRatio), bh);
    }

    // Main instant HP fill
    const grad = c.createLinearGradient(bx, by, bx + bw, by);
    if (this.isHero) {
      grad.addColorStop(0, '#00e676');
      grad.addColorStop(1, '#39ff14');
    } else if (this.isBoss) {
      grad.addColorStop(0, '#ff1f5a');
      grad.addColorStop(1, '#ff8800');
    } else {
      grad.addColorStop(0, '#e62e4d');
      grad.addColorStop(1, '#ff5252');
    }
    c.fillStyle = grad;
    c.fillRect(bx, by, Math.max(0, bw * this.currentRatio), bh);

    this.tex.needsUpdate = true;
  }

  public dispose(): void {
    this.tex.dispose();
    (this.sprite.material as THREE.SpriteMaterial).dispose();
  }
}

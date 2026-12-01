import * as THREE from 'three';
import type * as CANNON from 'cannon-es';

/**
 * Recursively disposes geometries, materials, and textures on a Three.js Object3D tree.
 */
export function disposeObject3D(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) {
      mesh.geometry.dispose();
    }

    const mat = mesh.material;
    if (mat) {
      if (Array.isArray(mat)) {
        for (const m of mat) {
          disposeMaterial(m);
        }
      } else {
        disposeMaterial(mat);
      }
    }
  });
}

function disposeMaterial(material: THREE.Material): void {
  for (const value of Object.values(material)) {
    if (value && typeof value === 'object' && 'isTexture' in value) {
      const tex = value as THREE.Texture;
      if (!tex.userData?.shared) {
        tex.dispose();
      }
    }
  }
  material.dispose();
}

/**
 * Removes and disposes all children from a Three.js Scene.
 */
export function clearThreeScene(scene: THREE.Scene): void {
  while (scene.children.length > 0) {
    const child = scene.children[0];
    scene.remove(child);
    disposeObject3D(child);
  }
  if (scene.background && 'isTexture' in scene.background) {
    const bgTex = scene.background as THREE.Texture;
    if (!bgTex.userData?.shared) {
      bgTex.dispose();
    }
  }
  if (scene.environment) {
    if (!scene.environment.userData?.shared) {
      scene.environment.dispose();
    }
    scene.environment = null;
  }
  scene.fog = null;
}

// ==================== SHARED PROCEDURAL PBR TEXTURES ====================

let cachedGridNormal: THREE.CanvasTexture | null = null;
let cachedGridRoughness: THREE.CanvasTexture | null = null;
let cachedAvatarNormal: THREE.CanvasTexture | null = null;

/**
 * Generates a shared procedural beveled tech-grid normal map for floors, walls & platforms.
 */
export function getSharedGridNormalMap(): THREE.CanvasTexture {
  if (cachedGridNormal) return cachedGridNormal;

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Flat neutral normal (128, 128, 255)
  ctx.fillStyle = 'rgb(128, 128, 255)';
  ctx.fillRect(0, 0, size, size);

  const step = 64;
  for (let y = 0; y < size; y += step) {
    for (let x = 0; x < size; x += step) {
      // Top bevel (+Y)
      ctx.fillStyle = 'rgb(128, 178, 245)';
      ctx.fillRect(x + 2, y + 2, step - 4, 3);
      // Bottom bevel (-Y)
      ctx.fillStyle = 'rgb(128, 78, 245)';
      ctx.fillRect(x + 2, y + step - 5, step - 4, 3);
      // Left bevel (-X)
      ctx.fillStyle = 'rgb(78, 128, 245)';
      ctx.fillRect(x + 2, y + 2, 3, step - 4);
      // Right bevel (+X)
      ctx.fillStyle = 'rgb(178, 128, 245)';
      ctx.fillRect(x + step - 5, y + 2, 3, step - 4);
      // Subtle center seam cross
      ctx.fillStyle = 'rgb(128, 128, 220)';
      ctx.fillRect(x, y, step, 2);
      ctx.fillRect(x, y, 2, step);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  tex.userData.shared = true;
  cachedGridNormal = tex;
  return tex;
}

/**
 * Generates a shared procedural roughness map (glossy tile interiors, matte grid grooves).
 */
export function getSharedGridRoughnessMap(): THREE.CanvasTexture {
  if (cachedGridRoughness) return cachedGridRoughness;

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Smooth semi-glossy tile interior (~0.32 roughness)
  ctx.fillStyle = 'rgb(82, 82, 82)';
  ctx.fillRect(0, 0, size, size);

  // Subtle brushed sheen variation per tile
  const step = 64;
  for (let y = 0; y < size; y += step) {
    for (let x = 0; x < size; x += step) {
      const shade = ((x + y) / step) % 2 === 0 ? 74 : 92;
      ctx.fillStyle = `rgb(${shade}, ${shade}, ${shade})`;
      ctx.fillRect(x + 3, y + 3, step - 6, step - 6);
    }
  }

  // Matte grid lines (~0.82 roughness)
  ctx.strokeStyle = 'rgb(210, 210, 210)';
  ctx.lineWidth = 4;
  for (let i = 0; i <= size; i += step) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(size, i);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  tex.userData.shared = true;
  cachedGridRoughness = tex;
  return tex;
}

/**
 * Generates a shared subtle micro-panel normal map for player avatars.
 */
export function getSharedAvatarNormalMap(): THREE.CanvasTexture {
  if (cachedAvatarNormal) return cachedAvatarNormal;

  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = 'rgb(128, 128, 255)';
  ctx.fillRect(0, 0, size, size);

  // Subtle horizontal armor bands
  for (let y = 16; y < size; y += 32) {
    ctx.fillStyle = 'rgb(128, 168, 248)';
    ctx.fillRect(0, y, size, 2);
    ctx.fillStyle = 'rgb(128, 88, 248)';
    ctx.fillRect(0, y + 2, size, 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.userData.shared = true;
  cachedAvatarNormal = tex;
  return tex;
}

/**
 * Enhances every loaded scene with crisp rim-lighting, refined soft shadows,
 * environment reflections, and procedural PBR normal/roughness tiling on floors & walls.
 */
export function enhanceSceneVisuals(scene: THREE.Scene): void {
  const gridNormal = getSharedGridNormalMap();
  const gridRoughness = getSharedGridRoughnessMap();

  let hasRimLight = false;
  scene.traverse((obj) => {
    if (obj.userData?.isTafelRimLight) {
      hasRimLight = true;
    }

    // Refine directional light shadow bias for crisp PCFSoftShadowMap
    if (obj instanceof THREE.DirectionalLight && obj.castShadow) {
      obj.shadow.bias = -0.0005;
      obj.shadow.normalBias = 0.025;
    }

    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!(mat instanceof THREE.MeshStandardMaterial)) continue;

      // Boost HDRI reflections on metallic & glossy materials
      mat.envMapIntensity = Math.max(mat.envMapIntensity ?? 1, 1.18);

      // Apply procedural grid normal/roughness maps to non-textured structural surfaces (floors, walls, pads)
      if (!mat.map && !mat.normalMap && !mat.bumpMap && !mat.roughnessMap && mat.emissiveIntensity < 0.45) {
        const geom = obj.geometry;
        if (
          geom instanceof THREE.BoxGeometry ||
          geom instanceof THREE.PlaneGeometry
        ) {
          mat.normalMap = gridNormal;
          mat.normalScale.set(0.28, 0.28);
          mat.roughnessMap = gridRoughness;
          mat.roughness = Math.min(mat.roughness, 0.55);
          mat.metalness = Math.max(mat.metalness, 0.28);
          mat.needsUpdate = true;
        }
      }
    }
  });

  // Add subtle cool cyan/violet rim light for crisp 3D silhouettes across all 8 games
  if (!hasRimLight) {
    const rim = new THREE.DirectionalLight('#7ce8ff', 0.68);
    rim.position.set(-18, 16, -22);
    rim.userData.isTafelRimLight = true;
    scene.add(rim);
  }
}

/**
 * Thoroughly clears a cannon-es World (constraints, bodies, contact materials).
 */
export function clearPhysicsWorld(world: CANNON.World): void {
  while (world.constraints.length > 0) {
    world.removeConstraint(world.constraints[0]);
  }
  while (world.bodies.length > 0) {
    world.removeBody(world.bodies[0]);
  }
  world.contactmaterials.length = 0;
}

/**
 * Creates a crisp procedural floating nameplate sprite (with optional avatar URL).
 */
export function createNameplateSprite(
  name: string,
  accentColor: string,
  isHost = false,
  avatarUrl?: string
): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  const drawLabel = (avatarImg?: HTMLImageElement) => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Pill background
    const padX = 24;
    const padY = 20;
    const w = canvas.width - padX * 2;
    const h = canvas.height - padY * 2;
    const r = h / 2;

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(padX, padY, w, h, r);
    ctx.fillStyle = 'rgba(10, 14, 28, 0.84)';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = accentColor;
    ctx.stroke();
    ctx.restore();

    let textStartX = canvas.width / 2;
    if (avatarImg) {
      const avSize = 62;
      const avX = padX + 16;
      const avY = canvas.height / 2 - avSize / 2;
      ctx.save();
      ctx.beginPath();
      ctx.arc(avX + avSize / 2, avY + avSize / 2, avSize / 2, 0, Math.PI * 2);
      ctx.closePath();
      ctx.clip();
      ctx.drawImage(avatarImg, avX, avY, avSize, avSize);
      ctx.restore();

      ctx.beginPath();
      ctx.arc(avX + avSize / 2, avY + avSize / 2, avSize / 2, 0, Math.PI * 2);
      ctx.lineWidth = 3;
      ctx.strokeStyle = accentColor;
      ctx.stroke();
      textStartX = canvas.width / 2 + 24;
    }

    const label = isHost ? `★ ${name}` : name;
    ctx.font = '700 38px "Segoe UI", system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f4f8ff';
    ctx.fillText(label, textStartX, canvas.height / 2 + 2, w - (avatarImg ? 110 : 40));
  };

  drawLabel();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;

  if (avatarUrl) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      drawLabel(img);
      texture.needsUpdate = true;
    };
    img.src = avatarUrl;
  }

  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthTest: false,
  });

  const sprite = new THREE.Sprite(material);
  sprite.scale.set(2.4, 0.6, 1);
  return sprite;
}

/**
 * Generates a procedural deep-space starfield Points object.
 */
export function createStarfield(count = 900, radius = 140): THREE.Points {
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);

  const palette = [
    new THREE.Color('#ffffff'),
    new THREE.Color('#8ceeff'),
    new THREE.Color('#c8a8ff'),
    new THREE.Color('#ffd6a5'),
  ];

  for (let i = 0; i < count; i++) {
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    const r = radius * (0.65 + Math.random() * 0.35);

    positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = r * Math.cos(phi);
    positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

    const c = palette[Math.floor(Math.random() * palette.length)];
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const material = new THREE.PointsMaterial({
    size: 0.65,
    vertexColors: true,
    transparent: true,
    opacity: 0.85,
    sizeAttenuation: true,
  });

  return new THREE.Points(geometry, material);
}

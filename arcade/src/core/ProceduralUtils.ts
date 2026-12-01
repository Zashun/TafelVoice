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
      (value as THREE.Texture).dispose();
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
    (scene.background as THREE.Texture).dispose();
  }
  if (scene.environment) {
    scene.environment.dispose();
    scene.environment = null;
  }
  scene.fog = null;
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

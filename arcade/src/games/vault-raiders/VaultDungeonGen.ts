import type { VaultEnemyKind } from './VaultVisuals';

export type DifficultyId = 'normal' | 'hard' | 'nightmare' | 'inferno';

export interface DifficultyConfig {
  id: DifficultyId;
  label: string;
  color: string;
  hpMult: number;
  dmgMult: number;
  enemyCountBonus: number;
  lootMult: number;
  coinBonus: number;
  desc: string;
}

export const DIFFICULTIES: Record<DifficultyId, DifficultyConfig> = {
  normal: {
    id: 'normal',
    label: 'Normal',
    color: '#00ff9d',
    hpMult: 1.0,
    dmgMult: 1.0,
    enemyCountBonus: 0,
    lootMult: 1.0,
    coinBonus: 0,
    desc: 'Ausgewogener Einstieg · 1.0× Loot',
  },
  hard: {
    id: 'hard',
    label: 'Schwer',
    color: '#ffb800',
    hpMult: 1.45,
    dmgMult: 1.35,
    enemyCountBonus: 2,
    lootMult: 1.5,
    coinBonus: 35,
    desc: 'Mehr Gegner & härtere Bosse · 1.5× Loot',
  },
  nightmare: {
    id: 'nightmare',
    label: 'Alptraum',
    color: '#ff5e3a',
    hpMult: 2.1,
    dmgMult: 1.8,
    enemyCountBonus: 4,
    lootMult: 2.2,
    coinBonus: 80,
    desc: 'Brutale Elite-Wellen · 2.2× Loot & +80 Coins',
  },
  inferno: {
    id: 'inferno',
    label: 'Inferno',
    color: '#ff1f5a',
    hpMult: 3.0,
    dmgMult: 2.4,
    enemyCountBonus: 6,
    lootMult: 3.2,
    coinBonus: 150,
    desc: 'Maximale Herausforderung · 3.2× Loot & +150 Coins',
  },
};

export type BiomeId =
  | 'lava-forge'
  | 'ice-catacombs'
  | 'cyber-temple'
  | 'toxic-sewers'
  | 'obsidian-citadel';

export interface BiomeTheme {
  id: BiomeId;
  name: string;
  bgColor: string;
  fogColor: string;
  floorTint: string;
  wallTint: string;
  accentColor: string;
  torchColor: string;
  hazardColor: string;
}

export const BIOMES: Record<BiomeId, BiomeTheme> = {
  'lava-forge': {
    id: 'lava-forge',
    name: 'Lava-Schmiede',
    bgColor: '#160705',
    fogColor: '#1a0906',
    floorTint: '#2b1815',
    wallTint: '#361a14',
    accentColor: '#ff6a00',
    torchColor: '#ff4500',
    hazardColor: '#ff3300',
  },
  'ice-catacombs': {
    id: 'ice-catacombs',
    name: 'Eis-Katakomben',
    bgColor: '#061221',
    fogColor: '#07172b',
    floorTint: '#162c42',
    wallTint: '#1a3652',
    accentColor: '#00e5ff',
    torchColor: '#66f0ff',
    hazardColor: '#38bdf8',
  },
  'cyber-temple': {
    id: 'cyber-temple',
    name: 'Cyber-Tempel',
    bgColor: '#09061a',
    fogColor: '#0b0720',
    floorTint: '#1b1838',
    wallTint: '#221b47',
    accentColor: '#b84dff',
    torchColor: '#00f0ff',
    hazardColor: '#ff2e93',
  },
  'toxic-sewers': {
    id: 'toxic-sewers',
    name: 'Gift-Kanalisation',
    bgColor: '#05140c',
    fogColor: '#061a0e',
    floorTint: '#15291e',
    wallTint: '#193324',
    accentColor: '#39ff14',
    torchColor: '#7dff3b',
    hazardColor: '#00ff66',
  },
  'obsidian-citadel': {
    id: 'obsidian-citadel',
    name: 'Obsidian-Zitadelle',
    bgColor: '#120612',
    fogColor: '#160718',
    floorTint: '#24162b',
    wallTint: '#2d1836',
    accentColor: '#ffd700',
    torchColor: '#ff2e55',
    hazardColor: '#ff1f5a',
  },
};

export type RoomShape = 'hall' | 'bridge' | 'crossroads' | 'vault';

export interface DungeonRoomSpec {
  index: number;
  title: string;
  shape: RoomShape;
  isBossRoom: boolean;
  zMin: number;
  zMax: number;
  halfWidth: number;
  pillars: Array<{ x: number; z: number; radius: number }>;
  traps: Array<{ x: number; z: number; radius: number }>;
  sideAlcove?: { x: number; z: number };
  chestPos?: { x: number; z: number };
  spawns: Array<{ kind: VaultEnemyKind; x: number; z: number; hp: number }>;
}

export interface DungeonLayout {
  missionId: string;
  title: string;
  subtitle: string;
  biome: BiomeTheme;
  difficulty: DifficultyConfig;
  isProcedural: boolean;
  depth: number;
  accentColor: string;
  rooms: DungeonRoomSpec[];
  rewardMaterials: { ironOre: number; arcaneShards: number; bossCores: number };
  rewardXp: number;
  rewardCoins: number;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0 || 1337;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

export const STORY_MISSIONS = [
  {
    id: 'story-1',
    storyNum: 1,
    title: 'I · Eis-Katakomben',
    subtitle: 'Boss: Vulkan-Koloss (Meteoriten & Schockwellen)',
    accent: '#00e5ff',
    recommendedLevel: 1,
  },
  {
    id: 'story-2',
    storyNum: 2,
    title: 'II · Lava-Schmiede',
    subtitle: 'Boss: Arkan-Archon (Minion-Beschwörung & rotierende Laser)',
    accent: '#ff6a00',
    recommendedLevel: 2,
  },
  {
    id: 'story-3',
    storyNum: 3,
    title: 'III · Obsidian-Zitadelle',
    subtitle: 'Boss: Schild-Souverän (Schild-Phasen & Ansturm-Attacken)',
    accent: '#ffd700',
    recommendedLevel: 3,
  },
] as const;

function scaleSpawns(
  spawns: Array<{ kind: VaultEnemyKind; x: number; z: number; hp: number }>,
  diff: DifficultyConfig,
  rng: () => number,
  halfWidth: number,
  zMin: number,
  zMax: number,
  addBonusPack: boolean
): Array<{ kind: VaultEnemyKind; x: number; z: number; hp: number }> {
  const scaled = spawns.map((s) => ({
    ...s,
    hp: Math.round(s.hp * diff.hpMult),
  }));
  if (addBonusPack && diff.enemyCountBonus > 0) {
    for (let i = 0; i < diff.enemyCountBonus; i++) {
      const roll = rng();
      const kind: VaultEnemyKind =
        roll < 0.25 ? 'elite' : roll < 0.55 ? 'archer' : roll < 0.8 ? 'guardian' : 'swarmer';
      const baseHp = kind === 'elite' ? 310 : kind === 'archer' ? 140 : kind === 'swarmer' ? 85 : 175;
      scaled.push({
        kind,
        x: (rng() - 0.5) * Math.max(8, (halfWidth - 3) * 2),
        z: zMax - 7 - rng() * Math.max(8, zMax - zMin - 12),
        hp: Math.round(baseHp * diff.hpMult),
      });
    }
  }
  return scaled;
}

export function generateDungeonLayout(
  missionId: string,
  seed = 1337,
  endlessDepth = 1,
  difficultyId: DifficultyId = 'normal'
): DungeonLayout {
  const diff = DIFFICULTIES[difficultyId] ?? DIFFICULTIES.normal;
  const rng = seededRand(seed + endlessDepth * 7919);

  if (missionId === 'story-1') {
    const biome = BIOMES['ice-catacombs'];
    return {
      missionId,
      title: `I · ${biome.name} (${diff.label})`,
      subtitle: 'Story-Dungeon 1',
      biome,
      difficulty: diff,
      isProcedural: false,
      depth: 1,
      accentColor: biome.accentColor,
      rewardMaterials: {
        ironOre: Math.round(12 * diff.lootMult),
        arcaneShards: Math.round(9 * diff.lootMult),
        bossCores: Math.max(1, Math.round(1 * diff.lootMult)),
      },
      rewardXp: Math.round(170 * diff.lootMult),
      rewardCoins: 45 + diff.coinBonus,
      rooms: [
        {
          index: 1,
          title: 'Frost-Vorhalle',
          shape: 'hall',
          isBossRoom: false,
          zMin: -28,
          zMax: 0,
          halfWidth: 15,
          pillars: [
            { x: -6.5, z: -12, radius: 1.35 },
            { x: 6.5, z: -12, radius: 1.35 },
          ],
          traps: [{ x: 0, z: -16, radius: 2.3 }],
          chestPos: { x: 0, z: -24 },
          spawns: scaleSpawns(
            [
              { kind: 'guardian', x: -6, z: -14, hp: 145 },
              { kind: 'guardian', x: 6, z: -14, hp: 145 },
              { kind: 'swarmer', x: -3, z: -18, hp: 80 },
              { kind: 'swarmer', x: 3, z: -18, hp: 80 },
              { kind: 'archer', x: -5, z: -22, hp: 120 },
              { kind: 'archer', x: 5, z: -22, hp: 120 },
            ],
            diff,
            rng,
            15,
            -28,
            0,
            true
          ),
        },
        {
          index: 2,
          title: 'Gletscher-Brücke',
          shape: 'bridge',
          isBossRoom: false,
          zMin: -58,
          zMax: -30,
          halfWidth: 10,
          pillars: [
            { x: -5.5, z: -42, radius: 1.2 },
            { x: 5.5, z: -42, radius: 1.2 },
          ],
          traps: [
            { x: 0, z: -40, radius: 2.4 },
            { x: 0, z: -49, radius: 2.4 },
          ],
          chestPos: { x: 0, z: -54 },
          spawns: scaleSpawns(
            [
              { kind: 'elite', x: 0, z: -41, hp: 290 },
              { kind: 'guardian', x: -5, z: -47, hp: 155 },
              { kind: 'guardian', x: 5, z: -47, hp: 155 },
              { kind: 'archer', x: -4, z: -52, hp: 130 },
              { kind: 'archer', x: 4, z: -52, hp: 130 },
            ],
            diff,
            rng,
            10,
            -58,
            -30,
            true
          ),
        },
        {
          index: 3,
          title: 'Kammer des Vulkan-Kolosses',
          shape: 'vault',
          isBossRoom: true,
          zMin: -92,
          zMax: -60,
          halfWidth: 16,
          pillars: [
            { x: -8, z: -72, radius: 1.45 },
            { x: 8, z: -72, radius: 1.45 },
          ],
          traps: [{ x: 0, z: -70, radius: 2.4 }],
          spawns: scaleSpawns(
            [
              { kind: 'boss-meteor', x: 0, z: -80, hp: 1080 },
              { kind: 'guardian', x: -7, z: -76, hp: 150 },
              { kind: 'archer', x: 7, z: -76, hp: 130 },
            ],
            diff,
            rng,
            16,
            -92,
            -60,
            false
          ),
        },
      ],
    };
  }

  if (missionId === 'story-2') {
    const biome = BIOMES['lava-forge'];
    return {
      missionId,
      title: `II · ${biome.name} (${diff.label})`,
      subtitle: 'Story-Dungeon 2',
      biome,
      difficulty: diff,
      isProcedural: false,
      depth: 2,
      accentColor: biome.accentColor,
      rewardMaterials: {
        ironOre: Math.round(18 * diff.lootMult),
        arcaneShards: Math.round(16 * diff.lootMult),
        bossCores: Math.max(2, Math.round(2 * diff.lootMult)),
      },
      rewardXp: Math.round(260 * diff.lootMult),
      rewardCoins: 70 + diff.coinBonus,
      rooms: [
        {
          index: 1,
          title: 'Schmelz-Kreuzung',
          shape: 'crossroads',
          isBossRoom: false,
          zMin: -28,
          zMax: 0,
          halfWidth: 16,
          pillars: [
            { x: -7, z: -13, radius: 1.4 },
            { x: 7, z: -13, radius: 1.4 },
          ],
          traps: [
            { x: -4, z: -18, radius: 2.5 },
            { x: 4, z: -18, radius: 2.5 },
          ],
          sideAlcove: { x: -12, z: -18 },
          chestPos: { x: -12, z: -18 },
          spawns: scaleSpawns(
            [
              { kind: 'elite', x: 0, z: -15, hp: 340 },
              { kind: 'guardian', x: -6, z: -16, hp: 190 },
              { kind: 'guardian', x: 6, z: -16, hp: 190 },
              { kind: 'swarmer', x: -3, z: -21, hp: 95 },
              { kind: 'swarmer', x: 3, z: -21, hp: 95 },
              { kind: 'archer', x: -6, z: -24, hp: 155 },
              { kind: 'archer', x: 6, z: -24, hp: 155 },
            ],
            diff,
            rng,
            16,
            -28,
            0,
            true
          ),
        },
        {
          index: 2,
          title: 'Magma-Brücke',
          shape: 'bridge',
          isBossRoom: false,
          zMin: -58,
          zMax: -30,
          halfWidth: 11,
          pillars: [
            { x: -6, z: -44, radius: 1.3 },
            { x: 6, z: -44, radius: 1.3 },
          ],
          traps: [
            { x: 0, z: -39, radius: 2.6 },
            { x: 0, z: -49, radius: 2.6 },
          ],
          chestPos: { x: 0, z: -54 },
          spawns: scaleSpawns(
            [
              { kind: 'elite', x: -4, z: -42, hp: 360 },
              { kind: 'elite', x: 4, z: -42, hp: 360 },
              { kind: 'archer', x: -5, z: -50, hp: 165 },
              { kind: 'archer', x: 5, z: -50, hp: 165 },
              { kind: 'swarmer', x: 0, z: -47, hp: 105 },
            ],
            diff,
            rng,
            11,
            -58,
            -30,
            true
          ),
        },
        {
          index: 3,
          title: 'Kern des Arkan-Archons',
          shape: 'vault',
          isBossRoom: true,
          zMin: -92,
          zMax: -60,
          halfWidth: 16,
          pillars: [
            { x: -8, z: -72, radius: 1.45 },
            { x: 8, z: -72, radius: 1.45 },
          ],
          traps: [
            { x: -6, z: -83, radius: 2.5 },
            { x: 6, z: -83, radius: 2.5 },
          ],
          spawns: scaleSpawns(
            [
              { kind: 'boss-laser', x: 0, z: -80, hp: 1520 },
              { kind: 'archer', x: -8, z: -76, hp: 165 },
              { kind: 'archer', x: 8, z: -76, hp: 165 },
            ],
            diff,
            rng,
            16,
            -92,
            -60,
            false
          ),
        },
      ],
    };
  }

  if (missionId === 'story-3') {
    const biome = BIOMES['obsidian-citadel'];
    return {
      missionId,
      title: `III · ${biome.name} (${diff.label})`,
      subtitle: 'Story-Dungeon 3',
      biome,
      difficulty: diff,
      isProcedural: false,
      depth: 3,
      accentColor: biome.accentColor,
      rewardMaterials: {
        ironOre: Math.round(26 * diff.lootMult),
        arcaneShards: Math.round(24 * diff.lootMult),
        bossCores: Math.max(3, Math.round(3 * diff.lootMult)),
      },
      rewardXp: Math.round(390 * diff.lootMult),
      rewardCoins: 100 + diff.coinBonus,
      rooms: [
        {
          index: 1,
          title: 'Zitadellen-Bastion',
          shape: 'hall',
          isBossRoom: false,
          zMin: -28,
          zMax: 0,
          halfWidth: 15,
          pillars: [
            { x: -7, z: -13, radius: 1.4 },
            { x: 7, z: -13, radius: 1.4 },
          ],
          traps: [{ x: 0, z: -16, radius: 2.8 }],
          chestPos: { x: 0, z: -24 },
          spawns: scaleSpawns(
            [
              { kind: 'elite', x: -4, z: -15, hp: 410 },
              { kind: 'elite', x: 4, z: -15, hp: 410 },
              { kind: 'guardian', x: -7, z: -20, hp: 230 },
              { kind: 'guardian', x: 7, z: -20, hp: 230 },
              { kind: 'archer', x: 0, z: -23, hp: 190 },
            ],
            diff,
            rng,
            15,
            -28,
            0,
            true
          ),
        },
        {
          index: 2,
          title: 'Zwischenboss-Arena',
          shape: 'crossroads',
          isBossRoom: true,
          zMin: -58,
          zMax: -30,
          halfWidth: 16,
          pillars: [
            { x: -7, z: -42, radius: 1.35 },
            { x: 7, z: -42, radius: 1.35 },
          ],
          traps: [
            { x: -4, z: -48, radius: 2.5 },
            { x: 4, z: -48, radius: 2.5 },
          ],
          chestPos: { x: 12, z: -45 },
          spawns: scaleSpawns(
            [
              { kind: 'boss-meteor', x: 0, z: -46, hp: 1180 },
              { kind: 'archer', x: -6, z: -52, hp: 195 },
              { kind: 'archer', x: 6, z: -52, hp: 195 },
            ],
            diff,
            rng,
            16,
            -58,
            -30,
            false
          ),
        },
        {
          index: 3,
          title: 'Thron des Schild-Souveräns',
          shape: 'vault',
          isBossRoom: true,
          zMin: -92,
          zMax: -60,
          halfWidth: 16,
          pillars: [
            { x: -8, z: -72, radius: 1.5 },
            { x: 8, z: -72, radius: 1.5 },
          ],
          traps: [
            { x: -5, z: -83, radius: 2.6 },
            { x: 5, z: -83, radius: 2.6 },
          ],
          spawns: scaleSpawns(
            [
              { kind: 'boss-vanguard', x: 0, z: -80, hp: 2050 },
              { kind: 'elite', x: -7, z: -76, hp: 410 },
              { kind: 'archer', x: 7, z: -76, hp: 200 },
            ],
            diff,
            rng,
            16,
            -92,
            -60,
            false
          ),
        },
      ],
    };
  }

  // ==================== PROCEDURAL ENDLESS DUNGEON ====================
  // Random Biome + 4-Room Randomized Layout with MULTIPLE BOSS ROOMS + Side Treasure Alcoves!
  const biomeList = Object.values(BIOMES);
  const biome = biomeList[Math.floor(rng() * biomeList.length)];
  const depthScale = 1 + (endlessDepth - 1) * 0.38;
  const bossPool: VaultEnemyKind[] = ['boss-meteor', 'boss-laser', 'boss-vanguard'];
  const midBossKind = bossPool[Math.floor(rng() * bossPool.length)];
  const finalBossKind = bossPool[(bossPool.indexOf(midBossKind) + 1 + Math.floor(rng() * 2)) % 3];

  const rooms: DungeonRoomSpec[] = [];
  const totalRooms = 4; // Room 1: Combat/Swarm -> Room 2: Mid-Boss -> Room 3: Trap/Treasure Bridge -> Room 4: Final Vault Boss!

  for (let r = 1; r <= totalRooms; r++) {
    const zMax = -(r - 1) * 30;
    const zMin = r === totalRooms ? -r * 30 - 4 : -r * 30 + 2;
    const midZ = (zMin + zMax) * 0.5;

    const isMidBoss = r === 2;
    const isFinalBoss = r === totalRooms;
    const shape: RoomShape = isFinalBoss
      ? 'vault'
      : isMidBoss
        ? 'hall'
        : rng() < 0.45
          ? 'bridge'
          : 'crossroads';
    const halfWidth =
      shape === 'bridge' ? 10 : shape === 'vault' ? 16 : 13 + Math.floor(rng() * 4);

    // Pillars
    const pillars: Array<{ x: number; z: number; radius: number }> = [];
    const pairCount = shape === 'bridge' ? 1 : 1 + Math.floor(rng() * 2);
    for (let p = 0; p < pairCount; p++) {
      const px = Math.min(halfWidth - 3, 5 + rng() * 5);
      const pz = zMax - 8 - p * 9 - rng() * 2;
      pillars.push({ x: -px, z: pz, radius: 1.35 }, { x: px, z: pz, radius: 1.35 });
    }

    // Traps
    const traps: Array<{ x: number; z: number; radius: number }> = [];
    const trapCount = shape === 'bridge' ? 2 : 1 + Math.floor(rng() * 2);
    for (let t = 0; t < trapCount; t++) {
      traps.push({
        x: (rng() - 0.5) * Math.max(6, (halfWidth - 4) * 2),
        z: midZ + (rng() - 0.5) * 10,
        radius: 2.3 + rng() * 0.7,
      });
    }

    // Side Treasure Alcove in crossroads rooms
    const sideAlcove =
      shape === 'crossroads'
        ? { x: (rng() < 0.5 ? -1 : 1) * (halfWidth - 2.5), z: midZ }
        : undefined;

    // Full Enemy Mix + Multiple Bosses!
    const rawSpawns: Array<{ kind: VaultEnemyKind; x: number; z: number; hp: number }> = [];
    if (isFinalBoss) {
      rawSpawns.push({ kind: finalBossKind, x: 0, z: midZ - 4, hp: Math.round(1580 * depthScale) });
      rawSpawns.push({ kind: 'elite', x: -7, z: midZ + 2, hp: Math.round(350 * depthScale) });
      rawSpawns.push({ kind: 'archer', x: 7, z: midZ + 2, hp: Math.round(180 * depthScale) });
    } else if (isMidBoss) {
      rawSpawns.push({ kind: midBossKind, x: 0, z: midZ - 2, hp: Math.round(1050 * depthScale) });
      rawSpawns.push({ kind: 'guardian', x: -6, z: midZ + 3, hp: Math.round(170 * depthScale) });
      rawSpawns.push({ kind: 'archer', x: 6, z: midZ + 3, hp: Math.round(145 * depthScale) });
    } else {
      const packSize = 5 + Math.floor(rng() * 3);
      for (let e = 0; e < packSize; e++) {
        const roll = rng();
        const kind: VaultEnemyKind =
          roll < 0.24
            ? 'elite'
            : roll < 0.52
              ? 'archer'
              : roll < 0.78
                ? 'guardian'
                : 'swarmer';
        const baseHp =
          kind === 'elite' ? 320 : kind === 'archer' ? 150 : kind === 'swarmer' ? 90 : 185;
        rawSpawns.push({
          kind,
          x: (rng() - 0.5) * Math.max(7, (halfWidth - 3.5) * 2),
          z: zMax - 8 - rng() * 15,
          hp: Math.round(baseHp * depthScale),
        });
      }
    }

    rooms.push({
      index: r,
      title: isFinalBoss
        ? `${biome.name} · Endboss-Tresor`
        : isMidBoss
          ? `${biome.name} · Zwischenboss-Kammer`
          : shape === 'bridge'
            ? `${biome.name} · Fallen-Brücke`
            : `${biome.name} · Schatz-Kreuzung`,
      shape,
      isBossRoom: isMidBoss || isFinalBoss,
      zMin,
      zMax,
      halfWidth,
      pillars,
      traps,
      sideAlcove,
      chestPos: isFinalBoss
        ? undefined
        : sideAlcove ?? { x: (rng() - 0.5) * 6, z: zMin + 4.5 },
      spawns: scaleSpawns(
        rawSpawns,
        diff,
        rng,
        halfWidth,
        zMin,
        zMax,
        !isFinalBoss && !isMidBoss
      ),
    });
  }

  return {
    missionId: 'endless',
    title: `Endlos · ${biome.name} (Tiefe ${endlessDepth} · ${diff.label})`,
    subtitle: `Seed #${seed} · 4 Räume · 2 Boss-Kammern`,
    biome,
    difficulty: diff,
    isProcedural: true,
    depth: endlessDepth,
    accentColor: biome.accentColor,
    rooms,
    rewardMaterials: {
      ironOre: Math.round(18 * depthScale * diff.lootMult),
      arcaneShards: Math.round(15 * depthScale * diff.lootMult),
      bossCores: Math.max(2, Math.round((1 + Math.floor(endlessDepth / 2)) * diff.lootMult)),
    },
    rewardXp: Math.round(280 * depthScale * diff.lootMult),
    rewardCoins: Math.round(65 * depthScale) + diff.coinBonus,
  };
}

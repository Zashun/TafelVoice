import type { HostBridge } from '../../core/HostBridge';

export type HeroClass = 'vanguard' | 'arcanist' | 'medic';

export interface VaultRpgMaterials {
  ironOre: number;
  arcaneShards: number;
  bossCores: number;
}

export interface VaultRpgEquipment {
  weaponTier: number; // 0..5 (+0 .. +5)
  armorTier: number;  // 0..5 (+0 .. +5)
  relicTier: number;  // 0..5 (+0 .. +5)
}

export interface VaultRpgProgress {
  level: number;
  xp: number;
  xpToNext: number;
  materials: VaultRpgMaterials;
  equipment: VaultRpgEquipment;
  completedStories: number[]; // [1, 2, 3]
  endlessBestDepth: number;
  preferredClass: HeroClass;
}

export const MAX_GEAR_TIER = 5;

export function getUpgradeCost(slot: keyof VaultRpgEquipment, currentTier: number): VaultRpgMaterials {
  const next = currentTier + 1;
  if (slot === 'weaponTier') {
    return {
      ironOre: next * 4,
      arcaneShards: next * 3,
      bossCores: next >= 3 ? next - 2 : 0,
    };
  }
  if (slot === 'armorTier') {
    return {
      ironOre: next * 5,
      arcaneShards: next * 2,
      bossCores: next >= 3 ? next - 2 : 0,
    };
  }
  return {
    ironOre: next * 2,
    arcaneShards: next * 5,
    bossCores: next >= 2 ? next - 1 : 0,
  };
}

function defaultProgress(): VaultRpgProgress {
  return {
    level: 1,
    xp: 0,
    xpToNext: 120,
    materials: {
      ironOre: 6,
      arcaneShards: 4,
      bossCores: 0,
    },
    equipment: {
      weaponTier: 0,
      armorTier: 0,
      relicTier: 0,
    },
    completedStories: [],
    endlessBestDepth: 0,
    preferredClass: 'vanguard',
  };
}

/**
 * Slot-based permanent RPG progression store for Vault Raiders.
 * Persists to localStorage (per tab slot in standalone mode, per user ID in embedded mode)
 * and emits SYNC_RPG_DATA via HostBridge for future Supabase syncing.
 */
export class VaultRpgStore {
  private readonly bridge: HostBridge;
  private readonly storageKey: string;
  private state: VaultRpgProgress;

  constructor(bridge: HostBridge) {
    this.bridge = bridge;
    this.storageKey = `tafelarcade_vr_rpg_${bridge.getProfileStorageKey()}`;
    this.state = this.load();
  }

  private load(): VaultRpgProgress {
    try {
      const remote = this.bridge.getInitialRpgData();
      let parsed: Partial<VaultRpgProgress> | null = null;

      if (remote && Object.keys(remote).length > 0) {
        const nested =
          typeof remote['vault-raiders'] === 'object' && remote['vault-raiders'] !== null
            ? (remote['vault-raiders'] as Partial<VaultRpgProgress>)
            : (remote as Partial<VaultRpgProgress>);
        parsed = nested;
      } else {
        const raw = window.localStorage.getItem(this.storageKey);
        if (!raw) return defaultProgress();
        parsed = JSON.parse(raw) as Partial<VaultRpgProgress>;
      }
      if (!parsed) return defaultProgress();
      const def = defaultProgress();
      return {
        level: Math.max(1, Number(parsed.level) || 1),
        xp: Math.max(0, Number(parsed.xp) || 0),
        xpToNext: Math.max(80, Number(parsed.xpToNext) || 120),
        materials: {
          ironOre: Math.max(0, Number(parsed.materials?.ironOre) || def.materials.ironOre),
          arcaneShards: Math.max(0, Number(parsed.materials?.arcaneShards) || def.materials.arcaneShards),
          bossCores: Math.max(0, Number(parsed.materials?.bossCores) || 0),
        },
        equipment: {
          weaponTier: Math.min(MAX_GEAR_TIER, Math.max(0, Number(parsed.equipment?.weaponTier) || 0)),
          armorTier: Math.min(MAX_GEAR_TIER, Math.max(0, Number(parsed.equipment?.armorTier) || 0)),
          relicTier: Math.min(MAX_GEAR_TIER, Math.max(0, Number(parsed.equipment?.relicTier) || 0)),
        },
        completedStories: Array.isArray(parsed.completedStories)
          ? parsed.completedStories.filter((n) => typeof n === 'number')
          : [],
        endlessBestDepth: Math.max(0, Number(parsed.endlessBestDepth) || 0),
        preferredClass:
          parsed.preferredClass === 'vanguard' ||
          parsed.preferredClass === 'arcanist' ||
          parsed.preferredClass === 'medic'
            ? parsed.preferredClass
            : 'vanguard',
      };
    } catch {
      return defaultProgress();
    }
  }

  private save(): void {
    try {
      window.localStorage.setItem(this.storageKey, JSON.stringify(this.state));
    } catch {
      // Ignore storage quota errors
    }
    const local = this.bridge.getLocalPlayer();
    this.bridge.syncRpgData({
      gameId: 'vault-raiders',
      playerId: local.id,
      nickname: local.name,
      data: { ...this.state },
    });
  }

  public getProgress(): VaultRpgProgress {
    return {
      ...this.state,
      materials: { ...this.state.materials },
      equipment: { ...this.state.equipment },
      completedStories: [...this.state.completedStories],
    };
  }

  public setPreferredClass(heroClass: HeroClass): void {
    this.state.preferredClass = heroClass;
    this.save();
  }

  public addXp(amount: number): boolean {
    if (amount <= 0) return false;
    let leveledUp = false;
    this.state.xp += Math.round(amount);
    while (this.state.xp >= this.state.xpToNext) {
      this.state.xp -= this.state.xpToNext;
      this.state.level += 1;
      this.state.xpToNext = Math.round(this.state.xpToNext * 1.32 + 50);
      leveledUp = true;
    }
    this.save();
    return leveledUp;
  }

  public addMaterials(delta: Partial<VaultRpgMaterials>): void {
    this.state.materials.ironOre += Math.max(0, Math.round(delta.ironOre ?? 0));
    this.state.materials.arcaneShards += Math.max(0, Math.round(delta.arcaneShards ?? 0));
    this.state.materials.bossCores += Math.max(0, Math.round(delta.bossCores ?? 0));
    this.save();
  }

  public canAffordUpgrade(slot: keyof VaultRpgEquipment): boolean {
    const cur = this.state.equipment[slot];
    if (cur >= MAX_GEAR_TIER) return false;
    const cost = getUpgradeCost(slot, cur);
    return (
      this.state.materials.ironOre >= cost.ironOre &&
      this.state.materials.arcaneShards >= cost.arcaneShards &&
      this.state.materials.bossCores >= cost.bossCores
    );
  }

  public upgradeEquipment(slot: keyof VaultRpgEquipment): boolean {
    if (!this.canAffordUpgrade(slot)) return false;
    const cur = this.state.equipment[slot];
    const cost = getUpgradeCost(slot, cur);
    this.state.materials.ironOre -= cost.ironOre;
    this.state.materials.arcaneShards -= cost.arcaneShards;
    this.state.materials.bossCores -= cost.bossCores;
    this.state.equipment[slot] = cur + 1;
    this.save();
    return true;
  }

  public markMissionCompleted(missionId: string, endlessDepth = 1): void {
    if (missionId === 'story-1' && !this.state.completedStories.includes(1)) {
      this.state.completedStories.push(1);
    } else if (missionId === 'story-2' && !this.state.completedStories.includes(2)) {
      this.state.completedStories.push(2);
    } else if (missionId === 'story-3' && !this.state.completedStories.includes(3)) {
      this.state.completedStories.push(3);
    } else if (missionId === 'endless') {
      this.state.endlessBestDepth = Math.max(this.state.endlessBestDepth, endlessDepth);
    }
    this.save();
  }

  public getStatMultipliers(): { damageMult: number; maxHpBonus: number; cdReduction: number } {
    const { level, equipment } = this.state;
    return {
      damageMult: 1 + (level - 1) * 0.08 + equipment.weaponTier * 0.22,
      maxHpBonus: (level - 1) * 14 + equipment.armorTier * 35,
      cdReduction: Math.min(0.45, equipment.relicTier * 0.08),
    };
  }
}

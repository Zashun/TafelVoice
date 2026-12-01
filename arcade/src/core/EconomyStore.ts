import {
  HostBridge,
  defaultCosmetics,
  type AvatarAppearance,
  type EconomyStateData,
  type EquippedCosmetics,
} from './HostBridge';

export type CosmeticSlot = 'cape' | 'hat' | 'trail' | 'skill';

export interface CosmeticItem {
  id: string;
  slot: CosmeticSlot;
  name: string;
  price: number;
  description: string;
  swatchColor: string;
  secondaryColor?: string;
  badge: string;
}

export const COSMETIC_ITEMS: readonly CosmeticItem[] = [
  // 1. Capes / Rücken-Items (7 Varianten, 280 – 2.400 Coins)
  {
    id: 'cape-hero',
    slot: 'cape',
    name: 'Roter Helden-Umhang',
    price: 280,
    description: 'Klassischer wehender Helden-Umhang, der beim Laufen dynamisch flattert.',
    swatchColor: '#ff2e4c',
    secondaryColor: '#ffb800',
    badge: 'RÜCKEN',
  },
  {
    id: 'cape-cyber',
    slot: 'cape',
    name: 'Cyber-Neon-Cape',
    price: 450,
    description: 'Holografischer Energie-Umhang mit leuchtendem Cyan-Neon-Saum.',
    swatchColor: '#0f1c3d',
    secondaryColor: '#00f0ff',
    badge: 'RÜCKEN',
  },
  {
    id: 'cape-holopack',
    slot: 'cape',
    name: 'Holo-Rucksack',
    price: 650,
    description: 'Futuristischer Tech-Rucksack mit leuchtendem Energie-Kern und Antenne.',
    swatchColor: '#1b2c4e',
    secondaryColor: '#00ff9d',
    badge: 'SELTEN',
  },
  {
    id: 'cape-royal',
    slot: 'cape',
    name: 'Königs-Mantel',
    price: 950,
    description: 'Edler violetter Prunkmantel mit schwerer goldener Borte.',
    swatchColor: '#6f2dbd',
    secondaryColor: '#ffd700',
    badge: 'SELTEN',
  },
  {
    id: 'cape-shadow',
    slot: 'cape',
    name: 'Schatten-Schleier',
    price: 1200,
    description: 'Geheimnisvoller dunkler Energie-Schleier mit pulsierendem Violett-Rand.',
    swatchColor: '#120824',
    secondaryColor: '#b84dff',
    badge: 'EPISCH',
  },
  {
    id: 'cape-jetpack',
    slot: 'cape',
    name: 'Turbo-Jetpack',
    price: 1750,
    description: 'Doppel-Triebwerks-Jetpack mit glühenden blauen Plasma-Düsen am Rücken.',
    swatchColor: '#ff5e3a',
    secondaryColor: '#00e5ff',
    badge: 'LEGENDÄR',
  },
  {
    id: 'cape-dragon',
    slot: 'cape',
    name: 'Drachenflügel',
    price: 2400,
    description: 'Mächtige, schlagende 3D-Drachenflügel mit flammenden Spitzen.',
    swatchColor: '#990f2b',
    secondaryColor: '#ff9900',
    badge: 'LEGENDÄR',
  },

  // 2. Kopfbedeckungen (8 Varianten, 260 – 2.200 Coins)
  {
    id: 'hat-headphones',
    slot: 'hat',
    name: 'Neon-Kopfhörer',
    price: 260,
    description: 'Stylische Studio-Kopfhörer mit leuchtenden RGB-Ohrmuscheln.',
    swatchColor: '#252f4a',
    secondaryColor: '#00f0ff',
    badge: 'KOPF',
  },
  {
    id: 'hat-propeller',
    slot: 'hat',
    name: 'Propeller-Mütze',
    price: 340,
    description: 'Bunte Retro-Mütze mit sich drehendem 3D-Propeller auf der Spitze.',
    swatchColor: '#ff5e3a',
    secondaryColor: '#00f0ff',
    badge: 'KOPF',
  },
  {
    id: 'hat-antenna',
    slot: 'hat',
    name: 'Cyber-Visor-Antenne',
    price: 420,
    description: 'Leuchtende Doppel-Antennen mit pulsierenden Signal-Kugeln.',
    swatchColor: '#00f0ff',
    secondaryColor: '#ff2e93',
    badge: 'KOPF',
  },
  {
    id: 'hat-viking',
    slot: 'hat',
    name: 'Wikinger-Helm',
    price: 750,
    description: 'Geschmiedeter Stahl-Helm mit geschwungenen weißen Hörnern.',
    swatchColor: '#7d8fa8',
    secondaryColor: '#f5efe6',
    badge: 'SELTEN',
  },
  {
    id: 'hat-devil',
    slot: 'hat',
    name: 'Teufelshörner',
    price: 900,
    description: 'Glühend rote Dämonen-Hörner für echte Chaos-Spieler.',
    swatchColor: '#ff1f4b',
    secondaryColor: '#ff6a00',
    badge: 'SELTEN',
  },
  {
    id: 'hat-wizard',
    slot: 'hat',
    name: 'Zauberer-Hut',
    price: 1150,
    description: 'Spitzer Arkan-Hut mit goldener Stern-Krempe und Runenband.',
    swatchColor: '#48249c',
    secondaryColor: '#ffd700',
    badge: 'EPISCH',
  },
  {
    id: 'hat-halo',
    slot: 'hat',
    name: 'Heiligenschein',
    price: 1600,
    description: 'Schwebender gold-leuchtender Neon-Heiligenschein über dem Kopf.',
    swatchColor: '#ffe066',
    secondaryColor: '#ffffff',
    badge: 'LEGENDÄR',
  },
  {
    id: 'hat-crown',
    slot: 'hat',
    name: 'Gold-Krone',
    price: 2200,
    description: 'Majestätische 3D-Goldkrone für unangefochtene TafelArcade-Champions.',
    swatchColor: '#ffd700',
    secondaryColor: '#ff9900',
    badge: 'LEGENDÄR',
  },

  // 3. Lauf-Trails (7 Varianten, 250 – 2.100 Coins)
  {
    id: 'trail-ice',
    slot: 'trail',
    name: 'Eis-Kristalle',
    price: 250,
    description: 'Hinterlässt funkelnde frostblaue Eiskristalle bei jedem Schritt.',
    swatchColor: '#66e8ff',
    secondaryColor: '#e0faff',
    badge: 'TRAIL',
  },
  {
    id: 'trail-flame',
    slot: 'trail',
    name: 'Feuer-Spur',
    price: 450,
    description: 'Zieht lodernde Glut- und Flammenpartikel hinter dir her.',
    swatchColor: '#ff5500',
    secondaryColor: '#ffb800',
    badge: 'TRAIL',
  },
  {
    id: 'trail-lightning',
    slot: 'trail',
    name: 'Neon-Blitze',
    price: 720,
    description: 'Elektrisierende Cyan- & Lila-Funken knistern hinter deinem Avatar.',
    swatchColor: '#00f0ff',
    secondaryColor: '#b84dff',
    badge: 'SELTEN',
  },
  {
    id: 'trail-shadow',
    slot: 'trail',
    name: 'Schatten-Rauch',
    price: 950,
    description: 'Dunkler ätherischer Nebel mit violetten Glut-Funken.',
    swatchColor: '#2a104a',
    secondaryColor: '#9d5cff',
    badge: 'SELTEN',
  },
  {
    id: 'trail-matrix',
    slot: 'trail',
    name: 'Matrix-Code',
    price: 1350,
    description: 'Grün leuchtende digitale Daten-Würfel schweben hinter dir auf.',
    swatchColor: '#00ff66',
    secondaryColor: '#39ff14',
    badge: 'EPISCH',
  },
  {
    id: 'trail-rainbow',
    slot: 'trail',
    name: 'Regenbogen-Partikel',
    price: 1650,
    description: 'Strahlende Prisma-Partikel im vollen Regenbogen-Spektrum.',
    swatchColor: '#ff2e93',
    secondaryColor: '#a6ff00',
    badge: 'LEGENDÄR',
  },
  {
    id: 'trail-coins',
    slot: 'trail',
    name: 'Gold-Münzen-Spur',
    price: 2100,
    description: 'Streut glänzende goldene TafelCoins bei jedem Schritt hinter dir aus!',
    swatchColor: '#ffd700',
    secondaryColor: '#fff2a6',
    badge: 'LEGENDÄR',
  },

  // 4. Kaufbare Lobby-Bewegungs-Upgrades (Lobby-Skills)
  {
    id: 'skill-lobby-jump',
    slot: 'skill',
    name: 'Lobby-Sprung (Leertaste)',
    price: 300,
    description: 'Schaltet dauerhaft das Springen mit [Leertaste] in der 3D-Lobby frei!',
    swatchColor: '#00ff9d',
    secondaryColor: '#00f0ff',
    badge: 'LOBBY-SKILL',
  },
  {
    id: 'skill-lobby-sprint',
    slot: 'skill',
    name: 'Lobby-Sprint (Shift)',
    price: 450,
    description: 'Schaltet dauerhaft schnelles Sprinten mit [Shift] inkl. Staub-/Speed-Partikeln in der Lobby frei!',
    swatchColor: '#ffb800',
    secondaryColor: '#ff5e3a',
    badge: 'LOBBY-SKILL',
  },
];

export function getCosmeticById(id: string | null | undefined): CosmeticItem | undefined {
  if (!id) return undefined;
  return COSMETIC_ITEMS.find((item) => item.id === id);
}

interface StoredSlotProfile extends EconomyStateData {
  nickname: string;
  configured: boolean;
}

const STARTER_COINS = 120;

type ChangeListener = (state: EconomyStateData, toastMessage?: string) => void;

export class EconomyStore {
  private readonly bridge: HostBridge;
  private state: EconomyStateData;
  private configured = false;
  private listeners = new Set<ChangeListener>();
  private unsubInit: (() => void) | null = null;

  constructor(bridge: HostBridge) {
    this.bridge = bridge;
    const loaded = this.loadInitialState();
    this.state = loaded.economy;
    this.configured = loaded.configured;

    // Hydrate local player profile with saved appearance, cosmetics & slot nickname
    this.bridge.updateLocalProfile({
      ...(loaded.nickname ? { name: loaded.nickname } : {}),
      appearance: this.state.appearance,
      cosmetics: this.state.equippedCosmetics,
    });

    // Hydrate from parent app (Supabase) when embedded INIT_SESSION delivers economy data
    this.unsubInit = this.bridge.onEconomyInit((remoteData) => {
      this.state = {
        coins:
          typeof remoteData.coins === 'number'
            ? Math.max(0, Math.floor(remoteData.coins))
            : this.state.coins,
        ownedCosmetics: Array.isArray(remoteData.ownedCosmetics)
          ? Array.from(new Set(remoteData.ownedCosmetics))
          : this.state.ownedCosmetics,
        equippedCosmetics: remoteData.equippedCosmetics
          ? { ...defaultCosmetics(), ...remoteData.equippedCosmetics }
          : this.state.equippedCosmetics,
        appearance: remoteData.appearance
          ? { ...this.state.appearance, ...remoteData.appearance }
          : this.state.appearance,
      };
      if (remoteData.appearance?.bodyColor) {
        this.configured = true;
      }
      this.bridge.updateLocalProfile({
        appearance: this.state.appearance,
        cosmetics: this.state.equippedCosmetics,
      });
      this.emitChange();
    });
  }

  private loadInitialState(): {
    economy: EconomyStateData;
    nickname?: string;
    configured: boolean;
  } {
    const localPlayer = this.bridge.getLocalPlayer();
    const fallbackAppearance: AvatarAppearance = { ...localPlayer.appearance };

    try {
      const raw = window.localStorage.getItem(this.bridge.getProfileStorageKey());
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<StoredSlotProfile>;
        return {
          economy: {
            coins:
              typeof parsed.coins === 'number'
                ? Math.max(0, Math.floor(parsed.coins))
                : STARTER_COINS,
            ownedCosmetics: Array.isArray(parsed.ownedCosmetics)
              ? Array.from(new Set(parsed.ownedCosmetics))
              : [],
            equippedCosmetics: {
              ...defaultCosmetics(),
              ...(parsed.equippedCosmetics ?? {}),
            },
            appearance: {
              ...fallbackAppearance,
              ...(parsed.appearance ?? {}),
            },
          },
          nickname: parsed.nickname,
          configured: Boolean(parsed.configured),
        };
      }
    } catch {
      // fallback
    }

    return {
      economy: {
        coins: STARTER_COINS,
        ownedCosmetics: [],
        equippedCosmetics: defaultCosmetics(),
        appearance: fallbackAppearance,
      },
      configured: false,
    };
  }

  public hasConfiguredCharacter(): boolean {
    return this.configured;
  }

  public markCharacterConfigured(): void {
    this.configured = true;
    this.saveLocal();
  }

  public persistNickname(nickname: string): void {
    this.bridge.updateLocalProfile({ name: nickname });
    this.syncWithHost('nickname_update', 0);
  }

  private saveLocal(): void {
    try {
      const payload: StoredSlotProfile = {
        ...this.state,
        nickname: this.bridge.getLocalPlayer().name,
        configured: this.configured,
      };
      window.localStorage.setItem(
        this.bridge.getProfileStorageKey(),
        JSON.stringify(payload)
      );
    } catch {
      // ignore storage errors
    }
  }

  private syncWithHost(reason: string, deltaCoins = 0): void {
    this.saveLocal();
    const local = this.bridge.getLocalPlayer();
    this.bridge.syncEconomy({
      playerId: local.id,
      nickname: local.name,
      coins: this.state.coins,
      ownedCosmetics: [...this.state.ownedCosmetics],
      equippedCosmetics: { ...this.state.equippedCosmetics },
      appearance: { ...this.state.appearance },
      deltaCoins,
      reason,
    });
  }

  public getState(): EconomyStateData {
    return {
      coins: this.state.coins,
      ownedCosmetics: [...this.state.ownedCosmetics],
      equippedCosmetics: { ...this.state.equippedCosmetics },
      appearance: { ...this.state.appearance },
    };
  }

  public isOwned(cosmeticId: string): boolean {
    return this.state.ownedCosmetics.includes(cosmeticId);
  }

  public hasLobbyJump(): boolean {
    return this.isOwned('skill-lobby-jump');
  }

  public hasLobbySprint(): boolean {
    return this.isOwned('skill-lobby-sprint');
  }

  public saveCharacterCustomization(
    nickname: string | undefined,
    appearance: AvatarAppearance
  ): void {
    this.state.appearance = { ...appearance };
    this.markCharacterConfigured();
    this.bridge.updateLocalProfile({
      ...(nickname ? { name: nickname } : {}),
      appearance: this.state.appearance,
    });
    this.syncWithHost('appearance_update', 0);
    this.emitChange('Charakter gespeichert!');
  }

  public awardCoins(amount: number, reason: string): void {
    const clean = Math.max(0, Math.floor(amount));
    if (clean <= 0) return;
    this.state.coins += clean;
    this.syncWithHost(reason, clean);
    this.emitChange(`+${clean} TafelCoins (${reason})`);
  }

  public buyCosmetic(cosmeticId: string): { ok: boolean; error?: string } {
    const item = COSMETIC_ITEMS.find((c) => c.id === cosmeticId);
    if (!item) return { ok: false, error: 'Item nicht gefunden.' };
    if (this.isOwned(item.id)) {
      this.equipCosmetic(item.slot, item.id);
      return { ok: true };
    }
    if (this.state.coins < item.price) {
      return { ok: false, error: 'Nicht genug TafelCoins!' };
    }

    this.state.coins -= item.price;
    this.state.ownedCosmetics.push(item.id);
    if (item.slot !== 'skill') {
      this.setSlotValue(item.slot, item.id);
      this.bridge.updateLocalProfile({ cosmetics: this.state.equippedCosmetics });
    }
    this.syncWithHost(`purchase:${item.id}`, -item.price);
    this.emitChange(
      item.slot === 'skill'
        ? `${item.name} dauerhaft freigeschaltet!`
        : `${item.name} gekauft & ausgerüstet!`
    );
    return { ok: true };
  }

  public equipCosmetic(slot: CosmeticSlot, cosmeticId: string | null): boolean {
    if (cosmeticId !== null && !this.isOwned(cosmeticId)) {
      return false;
    }
    this.setSlotValue(slot, cosmeticId);
    this.bridge.updateLocalProfile({ cosmetics: this.state.equippedCosmetics });
    this.syncWithHost(`equip:${slot}:${cosmeticId ?? 'none'}`, 0);
    this.emitChange();
    return true;
  }

  private setSlotValue(slot: CosmeticSlot, id: string | null): void {
    const next: EquippedCosmetics = { ...this.state.equippedCosmetics };
    if (slot === 'cape') next.capeId = id;
    else if (slot === 'hat') next.hatId = id;
    else if (slot === 'trail') next.trailId = id;
    this.state.equippedCosmetics = next;
  }

  public onChange(listener: ChangeListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitChange(toast?: string): void {
    const snap = this.getState();
    for (const listener of this.listeners) {
      listener(snap, toast);
    }
  }

  public destroy(): void {
    this.unsubInit?.();
    this.listeners.clear();
  }
}

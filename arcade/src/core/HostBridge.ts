export type EyeStyle = 'cyber-visor' | 'round-eyes' | 'angry-eyes';

export interface AvatarAppearance {
  bodyColor: string;
  accentColor: string;
  eyeStyle: EyeStyle;
}

export interface EquippedCosmetics {
  capeId: string | null;
  hatId: string | null;
  trailId: string | null;
}

export interface PlayerProfile {
  id: string;
  name: string;
  avatarUrl?: string;
  color: string;
  isHost?: boolean;
  appearance: AvatarAppearance;
  cosmetics: EquippedCosmetics;
}

export interface NetworkPacket<T = unknown> {
  type: string;
  senderId: string;
  targetId?: string;
  payload: T;
  timestamp: number;
}

export interface EconomyStateData {
  coins: number;
  ownedCosmetics: string[];
  equippedCosmetics: EquippedCosmetics;
  appearance: AvatarAppearance;
}

export interface EconomySyncPayload extends EconomyStateData {
  playerId: string;
  nickname: string;
  deltaCoins?: number;
  reason?: string;
}

export interface RpgSyncPayload {
  gameId: string;
  playerId: string;
  nickname: string;
  data: Record<string, unknown>;
}

export interface SessionInitPayload {
  localPlayer: Partial<PlayerProfile> & { id: string; name: string };
  players: Array<Partial<PlayerProfile> & { id: string; name: string }>;
  hostId: string;
  roomId?: string;
  economy?: Partial<EconomyStateData>;
  rpgProgress?: Record<string, unknown>;
  rpg_progress?: Record<string, unknown>;
}

export interface GameScorePayload {
  gameId: string;
  scores: Record<string, number>;
  winnerIds?: string[];
  durationMs?: number;
  completed: boolean;
  meta?: Record<string, unknown>;
}

export type HostBridgeMode = 'embedded' | 'standalone';

export interface SessionSnapshot {
  mode: HostBridgeMode;
  localPlayer: PlayerProfile;
  players: PlayerProfile[];
  hostId: string;
  isHost: boolean;
  roomId: string;
}

type SessionListener = (snapshot: SessionSnapshot) => void;
type PacketListener = (packet: NetworkPacket) => void;
type ScoreListener = (score: GameScorePayload) => void;
type EconomyListener = (payload: EconomySyncPayload) => void;
type EconomyInitListener = (data: Partial<EconomyStateData>) => void;

interface PeerEntry {
  profile: PlayerProfile;
  joinedAt: number;
  lastSeen: number;
}

type StandaloneBusMessage =
  | { kind: 'DISCOVER'; senderId: string; profile: PlayerProfile; joinedAt: number }
  | { kind: 'PRESENCE'; senderId: string; profile: PlayerProfile; joinedAt: number }
  | { kind: 'PROFILE_UPDATE'; senderId: string; profile: PlayerProfile }
  | { kind: 'LEAVE'; senderId: string }
  | { kind: 'NET_PACKET'; packet: NetworkPacket };

const STANDALONE_CHANNEL = 'tafel-arcade-dev-v1';
const HEARTBEAT_MS = 2000;
const PEER_TIMEOUT_MS = 25000;
const SESSION_SLOT_KEY = 'tafelarcade_tab_slot_v1';
const ACTIVE_SLOTS_KEY = 'tafelarcade_active_slots_v1';
const SLOT_LEASE_TTL_MS = 7000;
const PKT_EMBEDDED_PROFILE_UPDATE = 'CORE_PROFILE_UPDATE';

const NEON_PALETTE = [
  '#00f0ff',
  '#ff2e93',
  '#a6ff00',
  '#ffb800',
  '#9d5cff',
  '#00ff9d',
  '#ff5e3a',
  '#4da6ff',
];

const CALLSIGNS = [
  'Nova',
  'Vega',
  'Orion',
  'Lyra',
  'Pulsar',
  'Quasar',
  'Zenith',
  'Helios',
  'Komet',
  'Astra',
];

function randomId(prefix: string): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex}`;
}

function hashColor(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return NEON_PALETTE[hash % NEON_PALETTE.length];
}

export function defaultAppearanceForColor(color: string): AvatarAppearance {
  return {
    bodyColor: color,
    accentColor: '#00f0ff',
    eyeStyle: 'cyber-visor',
  };
}

export function defaultCosmetics(): EquippedCosmetics {
  return {
    capeId: null,
    hatId: null,
    trailId: null,
  };
}

/**
 * Frame-rate-independent smooth interpolation factor for WebRTC remote entities.
 * Targets ~0.28 per frame at 60 FPS and clamps to [0.18, 0.35] to eliminate jitter.
 */
export function smoothNetLerp(dt: number, basePer60Hz = 0.28): number {
  const safeDt = Math.max(0.001, Math.min(0.05, dt));
  const raw = 1 - Math.pow(1 - basePer60Hz, safeDt * 60);
  return Math.min(0.35, Math.max(0.18, raw));
}

function normalizeProfile(
  raw: Partial<PlayerProfile> & { id: string; name: string },
  isHost: boolean
): PlayerProfile {
  const fallbackColor = raw.color || hashColor(raw.id);
  const appearance: AvatarAppearance = {
    bodyColor: raw.appearance?.bodyColor || fallbackColor,
    accentColor: raw.appearance?.accentColor || '#00f0ff',
    eyeStyle: raw.appearance?.eyeStyle || 'cyber-visor',
  };
  const cosmetics: EquippedCosmetics = {
    capeId: raw.cosmetics?.capeId ?? null,
    hatId: raw.cosmetics?.hatId ?? null,
    trailId: raw.cosmetics?.trailId ?? null,
  };
  return {
    id: raw.id,
    name: raw.name,
    avatarUrl: raw.avatarUrl,
    color: appearance.bodyColor,
    isHost,
    appearance,
    cosmetics,
  };
}

interface SlotLeaseMap {
  [slotId: string]: { tabId: string; updatedAt: number };
}

function claimTabSlotId(tabId: string): string {
  try {
    const existing = window.sessionStorage.getItem(SESSION_SLOT_KEY);
    const now = Date.now();
    const raw = window.localStorage.getItem(ACTIVE_SLOTS_KEY);
    const leases: SlotLeaseMap = raw ? (JSON.parse(raw) as SlotLeaseMap) : {};

    // Prune stale leases from closed tabs
    for (const key of Object.keys(leases)) {
      if (now - leases[key].updatedAt > SLOT_LEASE_TTL_MS) {
        delete leases[key];
      }
    }

    let chosenSlot = existing;
    if (!chosenSlot || (leases[chosenSlot] && leases[chosenSlot].tabId !== tabId)) {
      let idx = 1;
      while (leases[`slot_${idx}`] && leases[`slot_${idx}`].tabId !== tabId) {
        idx += 1;
      }
      chosenSlot = `slot_${idx}`;
    }

    leases[chosenSlot] = { tabId, updatedAt: now };
    window.sessionStorage.setItem(SESSION_SLOT_KEY, chosenSlot);
    window.localStorage.setItem(ACTIVE_SLOTS_KEY, JSON.stringify(leases));
    return chosenSlot;
  } catch {
    return 'slot_1';
  }
}

function refreshTabSlotLease(slotId: string, tabId: string): void {
  try {
    const raw = window.localStorage.getItem(ACTIVE_SLOTS_KEY);
    const leases: SlotLeaseMap = raw ? (JSON.parse(raw) as SlotLeaseMap) : {};
    leases[slotId] = { tabId, updatedAt: Date.now() };
    window.localStorage.setItem(ACTIVE_SLOTS_KEY, JSON.stringify(leases));
  } catch {
    // ignore
  }
}

function releaseTabSlotLease(slotId: string, tabId: string): void {
  try {
    const raw = window.localStorage.getItem(ACTIVE_SLOTS_KEY);
    if (!raw) return;
    const leases = JSON.parse(raw) as SlotLeaseMap;
    if (leases[slotId]?.tabId === tabId) {
      delete leases[slotId];
      window.localStorage.setItem(ACTIVE_SLOTS_KEY, JSON.stringify(leases));
    }
  } catch {
    // ignore
  }
}

function readSlotSavedNickname(slotId: string): string | null {
  try {
    const raw = window.localStorage.getItem(`tafelarcade_profile_${slotId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { nickname?: string };
    const val = parsed.nickname?.trim();
    return val && val.length > 0 ? val.slice(0, 18) : null;
  } catch {
    return null;
  }
}

function createDummyProfile(slotId: string, tabId: string): PlayerProfile {
  const tag = CALLSIGNS[Math.floor(Math.random() * CALLSIGNS.length)];
  const num = Math.floor(10 + Math.random() * 89);
  const savedName = readSlotSavedNickname(slotId);
  const color = hashColor(slotId);
  return {
    id: tabId,
    name: savedName || `${tag}-${num}`,
    color,
    appearance: defaultAppearanceForColor(color),
    cosmetics: defaultCosmetics(),
  };
}

/**
 * HostBridge abstracts communication between TafelArcade and the host application (TafelVoice).
 * - Mode A (Embedded): Uses window.postMessage ('INIT_SESSION', 'NET_RECEIVE' -> 'NET_SEND', 'GAME_SCORE', 'SYNC_ECONOMY').
 * - Mode B (Standalone): Automatically falls back to BroadcastChannel for local multi-tab coop testing.
 */
export class HostBridge {
  public readonly mode: HostBridgeMode;
  public readonly slotId: string;

  private localPlayer: PlayerProfile;
  private hostId: string;
  private roomId = 'standalone-dev';
  private initialRpgData: Record<string, unknown> | null = null;
  private embeddedInitialized = false;
  private lastStateTimestamps = new Map<string, number>();
  private peers = new Map<string, PeerEntry>();
  private readonly joinedAt = Date.now() + Math.random();

  private channel: BroadcastChannel | null = null;
  private heartbeatTimer: number | null = null;
  private pruneTimer: number | null = null;

  private sessionListeners = new Set<SessionListener>();
  private packetListeners = new Set<PacketListener>();
  private scoreListeners = new Set<ScoreListener>();
  private economyListeners = new Set<EconomyListener>();
  private economyInitListeners = new Set<EconomyInitListener>();

  private boundWindowMessage: (event: MessageEvent) => void;
  private boundBeforeUnload: () => void;

  constructor(forceStandalone = false) {
    const isEmbedded = !forceStandalone && this.detectEmbedded();
    this.mode = isEmbedded ? 'embedded' : 'standalone';

    const tabId = randomId('tab');
    this.slotId = this.mode === 'standalone' ? claimTabSlotId(tabId) : 'embedded';
    this.localPlayer = createDummyProfile(this.slotId, tabId);
    this.hostId = this.localPlayer.id;

    this.peers.set(this.localPlayer.id, {
      profile: { ...this.localPlayer, isHost: true },
      joinedAt: this.joinedAt,
      lastSeen: Date.now(),
    });

    this.boundWindowMessage = this.handleWindowMessage.bind(this);
    this.boundBeforeUnload = this.handleBeforeUnload.bind(this);

    if (this.mode === 'embedded') {
      this.initEmbeddedMode();
    } else {
      this.initStandaloneMode();
    }
  }

  private detectEmbedded(): boolean {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  }

  private initEmbeddedMode(): void {
    window.addEventListener('message', this.boundWindowMessage);
    try {
      window.parent.postMessage({ type: 'TAFEL_ARCADE_READY' }, '*');
    } catch (err) {
      console.warn('[HostBridge] Failed to notify parent window:', err);
    }
  }

  private initStandaloneMode(): void {
    if (typeof BroadcastChannel === 'undefined') {
      console.warn('[HostBridge] BroadcastChannel unavailable; running single-player standalone.');
      return;
    }

    this.channel = new BroadcastChannel(STANDALONE_CHANNEL);
    this.channel.onmessage = (event: MessageEvent<StandaloneBusMessage>) => {
      this.handleStandaloneMessage(event.data);
    };

    window.addEventListener('beforeunload', this.boundBeforeUnload);

    this.postBus({
      kind: 'DISCOVER',
      senderId: this.localPlayer.id,
      profile: this.localPlayer,
      joinedAt: this.joinedAt,
    });

    this.heartbeatTimer = window.setInterval(() => {
      const selfEntry = this.peers.get(this.localPlayer.id);
      if (selfEntry) {
        selfEntry.lastSeen = Date.now();
      }
      refreshTabSlotLease(this.slotId, this.localPlayer.id);
      this.postBus({
        kind: 'PRESENCE',
        senderId: this.localPlayer.id,
        profile: this.localPlayer,
        joinedAt: this.joinedAt,
      });
    }, HEARTBEAT_MS);

    this.pruneTimer = window.setInterval(() => {
      const now = Date.now();
      let changed = false;
      for (const [id, peer] of this.peers.entries()) {
        if (id === this.localPlayer.id) continue;
        if (now - peer.lastSeen > PEER_TIMEOUT_MS) {
          this.peers.delete(id);
          changed = true;
        }
      }
      if (changed) {
        this.recomputeStandaloneHost();
        this.emitSessionChange();
      }
    }, HEARTBEAT_MS);
  }

  private handleWindowMessage(event: MessageEvent): void {
    const data = event.data;
    if (!data || typeof data !== 'object' || typeof data.type !== 'string') return;

    switch (data.type) {
      case 'INIT_SESSION': {
        const payload = data.payload as SessionInitPayload | undefined;
        if (!payload || !payload.localPlayer) return;
        // Never re-initialize an already active embedded session (prevents mid-game resets)
        if (this.embeddedInitialized && this.localPlayer.id === payload.localPlayer.id) {
          return;
        }
        this.embeddedInitialized = true;

        this.hostId = payload.hostId || payload.localPlayer.id;
        this.roomId = payload.roomId || 'tafelvoice-room';
        this.localPlayer = normalizeProfile(
          {
            ...payload.localPlayer,
            appearance: payload.localPlayer.appearance ?? this.localPlayer.appearance,
            cosmetics: payload.localPlayer.cosmetics ?? this.localPlayer.cosmetics,
          },
          payload.localPlayer.id === this.hostId
        );

        this.peers.clear();
        const list = payload.players?.length ? payload.players : [this.localPlayer];
        for (const p of list) {
          const normalized = normalizeProfile(p, p.id === this.hostId);
          this.peers.set(p.id, {
            profile: normalized,
            joinedAt: 0,
            lastSeen: Date.now(),
          });
        }
        this.peers.set(this.localPlayer.id, {
          profile: { ...this.localPlayer },
          joinedAt: 0,
          lastSeen: Date.now(),
        });

        const incomingRpg = payload.rpgProgress ?? payload.rpg_progress;
        if (incomingRpg && typeof incomingRpg === 'object' && Object.keys(incomingRpg).length > 0) {
          this.initialRpgData = incomingRpg;
        }

        if (payload.economy) {
          for (const listener of this.economyInitListeners) {
            listener(payload.economy);
          }
        }
        this.emitSessionChange();
        break;
      }

      case 'PLAYERS_UPDATE': {
        const payload = data.payload as
          | { players?: Array<Partial<PlayerProfile> & { id: string; name: string }>; hostId?: string }
          | undefined;
        if (!payload?.players) return;

        const prevHostId = this.hostId;
        const nextHostId = payload.hostId || this.hostId;

        const prevMap = new Map<string, PlayerProfile>();
        for (const [id, entry] of this.peers.entries()) {
          prevMap.set(id, entry.profile);
        }

        // Check if hostId or roster (IDs / names) actually changed before emitting session change
        let rosterChanged = prevHostId !== nextHostId || prevMap.size !== payload.players.length;
        if (!rosterChanged) {
          for (const p of payload.players) {
            const prev = prevMap.get(p.id);
            if (!prev || prev.name !== p.name) {
              rosterChanged = true;
              break;
            }
          }
        }
        if (!rosterChanged) return;

        this.hostId = nextHostId;
        this.localPlayer.isHost = this.localPlayer.id === this.hostId;
        this.peers.clear();
        for (const p of payload.players) {
          const prev = prevMap.get(p.id);
          const merged = normalizeProfile(
            {
              ...p,
              appearance: p.appearance ?? prev?.appearance,
              cosmetics: p.cosmetics ?? prev?.cosmetics,
            },
            p.id === this.hostId
          );
          this.peers.set(p.id, {
            profile: merged,
            joinedAt: 0,
            lastSeen: Date.now(),
          });
        }
        if (!this.peers.has(this.localPlayer.id)) {
          this.peers.set(this.localPlayer.id, {
            profile: { ...this.localPlayer },
            joinedAt: 0,
            lastSeen: Date.now(),
          });
        }
        this.emitSessionChange();
        break;
      }

      case 'NET_RECEIVE': {
        const packet = data.payload as NetworkPacket | undefined;
        if (!packet || typeof packet.type !== 'string') return;
        if (packet.targetId && packet.targetId !== this.localPlayer.id) return;
        if (packet.senderId === this.localPlayer.id) return;

        // Drop stale/out-of-order high-frequency state packets over WebRTC to prevent snap-back jitter
        if (packet.type.endsWith('_STATE') && typeof packet.timestamp === 'number') {
          const key = `${packet.senderId}:${packet.type}`;
          const lastTs = this.lastStateTimestamps.get(key) ?? 0;
          if (packet.timestamp < lastTs) return;
          this.lastStateTimestamps.set(key, packet.timestamp);
        }

        if (packet.type === PKT_EMBEDDED_PROFILE_UPDATE) {
          const patch = packet.payload as Partial<PlayerProfile> | undefined;
          const peer = this.peers.get(packet.senderId);
          if (peer && patch) {
            peer.profile = normalizeProfile(
              { ...peer.profile, ...patch },
              packet.senderId === this.hostId
            );
            this.emitSessionChange();
          }
          return;
        }

        this.emitPacket(packet);
        break;
      }
    }
  }

  private profilesDiffer(a: PlayerProfile, b: PlayerProfile): boolean {
    return (
      a.name !== b.name ||
      a.color !== b.color ||
      a.appearance.bodyColor !== b.appearance.bodyColor ||
      a.appearance.accentColor !== b.appearance.accentColor ||
      a.appearance.eyeStyle !== b.appearance.eyeStyle ||
      a.cosmetics.capeId !== b.cosmetics.capeId ||
      a.cosmetics.hatId !== b.cosmetics.hatId ||
      a.cosmetics.trailId !== b.cosmetics.trailId
    );
  }

  private handleStandaloneMessage(msg: StandaloneBusMessage): void {
    if (!msg || typeof msg !== 'object') return;

    switch (msg.kind) {
      case 'DISCOVER': {
        if (msg.senderId === this.localPlayer.id) return;
        const isNew = !this.peers.has(msg.senderId);
        this.peers.set(msg.senderId, {
          profile: normalizeProfile(msg.profile, false),
          joinedAt: msg.joinedAt,
          lastSeen: Date.now(),
        });
        this.postBus({
          kind: 'PRESENCE',
          senderId: this.localPlayer.id,
          profile: this.localPlayer,
          joinedAt: this.joinedAt,
        });
        this.recomputeStandaloneHost();
        if (isNew) {
          this.emitSessionChange();
        }
        break;
      }

      case 'PRESENCE': {
        if (msg.senderId === this.localPlayer.id) return;
        const prev = this.peers.get(msg.senderId);
        const normalized = normalizeProfile(msg.profile, false);
        const profileChanged = !prev || this.profilesDiffer(prev.profile, normalized);

        this.peers.set(msg.senderId, {
          profile: normalized,
          joinedAt: msg.joinedAt,
          lastSeen: Date.now(),
        });
        const prevHost = this.hostId;
        this.recomputeStandaloneHost();
        if (profileChanged || prevHost !== this.hostId) {
          this.emitSessionChange();
        }
        break;
      }

      case 'PROFILE_UPDATE': {
        if (msg.senderId === this.localPlayer.id) return;
        const existing = this.peers.get(msg.senderId);
        if (existing) {
          existing.profile = normalizeProfile(msg.profile, msg.senderId === this.hostId);
          existing.lastSeen = Date.now();
          this.emitSessionChange();
        }
        break;
      }

      case 'LEAVE': {
        if (this.peers.delete(msg.senderId)) {
          this.recomputeStandaloneHost();
          this.emitSessionChange();
        }
        break;
      }

      case 'NET_PACKET': {
        const packet = msg.packet;
        if (!packet) return;
        if (packet.senderId === this.localPlayer.id) return;
        const senderPeer = this.peers.get(packet.senderId);
        if (senderPeer) {
          senderPeer.lastSeen = Date.now();
        }
        if (packet.targetId && packet.targetId !== this.localPlayer.id) return;
        this.emitPacket(packet);
        break;
      }
    }
  }

  private recomputeStandaloneHost(): void {
    let winnerId = this.localPlayer.id;
    let lowestJoined = this.joinedAt;

    for (const [id, entry] of this.peers.entries()) {
      if (
        entry.joinedAt < lowestJoined ||
        (entry.joinedAt === lowestJoined && id < winnerId)
      ) {
        lowestJoined = entry.joinedAt;
        winnerId = id;
      }
    }

    this.hostId = winnerId;
    for (const [id, entry] of this.peers.entries()) {
      entry.profile.isHost = id === this.hostId;
    }
    this.localPlayer.isHost = this.localPlayer.id === this.hostId;
  }

  private postBus(message: StandaloneBusMessage): void {
    try {
      this.channel?.postMessage(message);
    } catch {
      // Ignore if channel closed during unload
    }
  }

  private handleBeforeUnload(): void {
    releaseTabSlotLease(this.slotId, this.localPlayer.id);
    this.postBus({ kind: 'LEAVE', senderId: this.localPlayer.id });
  }

  public getInitialRpgData(): Record<string, unknown> | null {
    return this.initialRpgData ? { ...this.initialRpgData } : null;
  }

  public getProfileStorageKey(): string {
    return this.mode === 'standalone'
      ? `tafelarcade_profile_${this.slotId}`
      : `tafelarcade_profile_${this.localPlayer.id}`;
  }

  public updateLocalProfile(
    patch: Partial<Pick<PlayerProfile, 'name' | 'appearance' | 'cosmetics'>>
  ): void {
    const cleanName =
      patch.name !== undefined && this.mode === 'standalone'
        ? patch.name.trim().slice(0, 18)
        : undefined;

    const nextAppearance: AvatarAppearance = patch.appearance
      ? { ...this.localPlayer.appearance, ...patch.appearance }
      : this.localPlayer.appearance;

    const nextCosmetics: EquippedCosmetics = patch.cosmetics
      ? { ...this.localPlayer.cosmetics, ...patch.cosmetics }
      : this.localPlayer.cosmetics;

    this.localPlayer = {
      ...this.localPlayer,
      ...(cleanName ? { name: cleanName } : {}),
      color: nextAppearance.bodyColor,
      appearance: nextAppearance,
      cosmetics: nextCosmetics,
    };

    const selfEntry = this.peers.get(this.localPlayer.id);
    if (selfEntry) {
      selfEntry.profile = { ...this.localPlayer, isHost: this.isHost() };
    }

    if (this.mode === 'standalone') {
      this.postBus({
        kind: 'PROFILE_UPDATE',
        senderId: this.localPlayer.id,
        profile: this.localPlayer,
      });
    } else {
      this.sendPacket(PKT_EMBEDDED_PROFILE_UPDATE, {
        color: this.localPlayer.color,
        appearance: this.localPlayer.appearance,
        cosmetics: this.localPlayer.cosmetics,
      });
    }

    this.emitSessionChange();
  }

  public syncEconomy(payload: EconomySyncPayload): void {
    if (this.mode === 'embedded') {
      try {
        window.parent.postMessage({ type: 'SYNC_ECONOMY', payload }, '*');
      } catch (err) {
        console.warn('[HostBridge] postMessage SYNC_ECONOMY failed:', err);
      }
    } else {
      console.info('[HostBridge:Standalone] SYNC_ECONOMY:', payload);
    }

    for (const listener of this.economyListeners) {
      listener(payload);
    }
  }

  public syncRpgData(payload: RpgSyncPayload): void {
    if (this.mode === 'embedded') {
      try {
        window.parent.postMessage({ type: 'SYNC_RPG_DATA', payload }, '*');
      } catch (err) {
        console.warn('[HostBridge] postMessage SYNC_RPG_DATA failed:', err);
      }
    } else {
      console.info('[HostBridge:Standalone] SYNC_RPG_DATA:', payload);
    }
  }

  public getSnapshot(): SessionSnapshot {
    const players = Array.from(this.peers.values())
      .sort((a, b) => a.joinedAt - b.joinedAt || a.profile.id.localeCompare(b.profile.id))
      .map((entry) => ({
        ...entry.profile,
        appearance: { ...entry.profile.appearance },
        cosmetics: { ...entry.profile.cosmetics },
        isHost: entry.profile.id === this.hostId,
      }));

    return {
      mode: this.mode,
      localPlayer: {
        ...this.localPlayer,
        appearance: { ...this.localPlayer.appearance },
        cosmetics: { ...this.localPlayer.cosmetics },
        isHost: this.localPlayer.id === this.hostId,
      },
      players,
      hostId: this.hostId,
      isHost: this.localPlayer.id === this.hostId,
      roomId: this.roomId,
    };
  }

  public getLocalPlayer(): PlayerProfile {
    return this.getSnapshot().localPlayer;
  }

  public getPlayers(): PlayerProfile[] {
    return this.getSnapshot().players;
  }

  public getHostId(): string {
    return this.hostId;
  }

  public isHost(): boolean {
    return this.localPlayer.id === this.hostId;
  }

  public sendPacket<T = unknown>(type: string, payload: T, targetId?: string): void {
    const packet: NetworkPacket<T> = {
      type,
      senderId: this.localPlayer.id,
      targetId,
      payload,
      timestamp: Date.now(),
    };

    if (this.mode === 'embedded') {
      try {
        window.parent.postMessage({ type: 'NET_SEND', payload: packet }, '*');
      } catch (err) {
        console.warn('[HostBridge] postMessage NET_SEND failed:', err);
      }
    } else {
      this.postBus({ kind: 'NET_PACKET', packet });
    }
  }

  public reportScore(score: GameScorePayload): void {
    if (this.mode === 'embedded') {
      try {
        window.parent.postMessage({ type: 'GAME_SCORE', payload: score }, '*');
      } catch (err) {
        console.warn('[HostBridge] postMessage GAME_SCORE failed:', err);
      }
    } else {
      console.info('[HostBridge:Standalone] GAME_SCORE:', score);
    }

    for (const listener of this.scoreListeners) {
      listener(score);
    }
  }

  public onSessionChange(listener: SessionListener): () => void {
    this.sessionListeners.add(listener);
    return () => {
      this.sessionListeners.delete(listener);
    };
  }

  public onPacket(listener: PacketListener): () => void {
    this.packetListeners.add(listener);
    return () => {
      this.packetListeners.delete(listener);
    };
  }

  public onScoreReported(listener: ScoreListener): () => void {
    this.scoreListeners.add(listener);
    return () => {
      this.scoreListeners.delete(listener);
    };
  }

  public onEconomySync(listener: EconomyListener): () => void {
    this.economyListeners.add(listener);
    return () => {
      this.economyListeners.delete(listener);
    };
  }

  public onEconomyInit(listener: EconomyInitListener): () => void {
    this.economyInitListeners.add(listener);
    return () => {
      this.economyInitListeners.delete(listener);
    };
  }

  private emitSessionChange(): void {
    const snapshot = this.getSnapshot();
    for (const listener of this.sessionListeners) {
      listener(snapshot);
    }
  }

  private emitPacket(packet: NetworkPacket): void {
    for (const listener of this.packetListeners) {
      listener(packet);
    }
  }

  public destroy(): void {
    window.removeEventListener('message', this.boundWindowMessage);
    window.removeEventListener('beforeunload', this.boundBeforeUnload);

    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.pruneTimer !== null) {
      window.clearInterval(this.pruneTimer);
      this.pruneTimer = null;
    }
    if (this.channel) {
      this.postBus({ kind: 'LEAVE', senderId: this.localPlayer.id });
      this.channel.close();
      this.channel = null;
    }

    this.sessionListeners.clear();
    this.packetListeners.clear();
    this.scoreListeners.clear();
    this.economyListeners.clear();
    this.economyInitListeners.clear();
  }
}

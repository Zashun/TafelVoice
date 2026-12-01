import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { HostBridge, type NetworkPacket } from './HostBridge';
import { EconomyStore } from './EconomyStore';
import { SoundManager } from './SoundManager';
import { clearThreeScene, enhanceSceneVisuals } from './ProceduralUtils';
import { RouletteOverlay, type RouletteEntry } from '../ui/RouletteOverlay';
import { CharacterEditorOverlay } from '../ui/CharacterEditorOverlay';

export interface InputState {
  readonly keys: ReadonlySet<string>;
  isDown(code: string): boolean;
  getMoveAxis(): { x: number; z: number };
}

export interface RoleOption {
  id: string;
  label: string;
  description: string;
  maxCount?: number;
  accentColor: string;
}

export interface RoleSelectionConfig {
  mode?: 'single-limited' | 'team-split' | 'class-pick';
  title: string;
  subtitle: string;
  roles: RoleOption[];
  allowAnyOption?: boolean;
  limitedRoleId: string;
  fallbackRoleId: string;
}

export interface MinigameContext {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  bridge: HostBridge;
  economy: EconomyStore;
  sound: SoundManager;
  uiContainer: HTMLElement;
  overlayContainer: HTMLElement;
  input: InputState;
  assignedRoles: Record<string, string>;
  addCameraShake: (intensity: number, duration?: number) => void;
  spawnParticleBurst: (
    pos: THREE.Vector3,
    color: string,
    count?: number,
    speed?: number
  ) => void;
  launchGame: (gameId: string) => void;
  returnToLobby: () => void;
  getCatalog: () => readonly GameCatalogEntry[];
}

export interface IMinigame {
  readonly id: string;
  readonly title: string;
  init(context: MinigameContext): void;
  update(dt: number): void;
  destroy(): void;
}

export interface GameCatalogEntry {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  accentColor: string;
  minPlayers: number;
  maxPlayers: number;
  locked: boolean;
  badge?: string;
  roleConfig?: RoleSelectionConfig;
  factory?: () => IMinigame;
}

interface SwitchScenePacket {
  sceneId: string;
  assignedRoles?: Record<string, string>;
}

interface StartRolePhasePacket {
  gameId: string;
}

interface RoleVotePacket {
  gameId: string;
  choice: string; // roleId or 'any'
}

interface RoleResolvePacket {
  gameId: string;
  winnerId: string;
  assignedRoles: Record<string, string>;
  useRoulette: boolean;
  entries: RouletteEntry[];
  seed: number;
}

interface RoundRewardPacket {
  coins: number;
  reason: string;
}

const PKT_SWITCH_SCENE = 'CORE_SWITCH_SCENE';
const PKT_REQUEST_SYNC = 'CORE_REQUEST_SYNC';
const PKT_ROLE_START = 'CORE_ROLE_START';
const PKT_ROLE_VOTE = 'CORE_ROLE_VOTE';
const PKT_ROLE_RESOLVE = 'CORE_ROLE_RESOLVE';
const PKT_ROUND_REWARD = 'CORE_ROUND_REWARD';

/**
 * GameManager owns the Three.js Renderer, Scene, Camera, animation loop,
 * keyboard input state, Economy HUD, Pre-Game Role Selection, and strict
 * lifecycle transitions between Lobby and Minigames.
 */
export class GameManager {
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly bridge: HostBridge;
  public readonly economy: EconomyStore;
  public readonly sound: SoundManager;

  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly envRenderTarget: THREE.WebGLRenderTarget;

  private readonly canvas: HTMLCanvasElement;
  private readonly uiRoot: HTMLElement;
  private readonly topBarLayer: HTMLElement;
  private readonly gameUiLayer: HTMLElement;
  private readonly overlayLayer: HTMLElement;
  private readonly toastLayer: HTMLElement;

  private readonly catalog: GameCatalogEntry[] = [];
  private lobbyFactory: (() => IMinigame) | null = null;

  private activeGame: IMinigame | null = null;
  private activeSceneId = 'lobby';
  private activeAssignedRoles: Record<string, string> = {};

  // Camera shake & 3D particle burst juice
  private shakeIntensity = 0;
  private shakeTimer = 0;
  private shakeDuration = 0.25;
  private shakeOffset = new THREE.Vector3();
  private burstGeo = new THREE.OctahedronGeometry(0.14, 0);
  private bursts: Array<{
    mesh: THREE.Mesh;
    mat: THREE.MeshBasicMaterial;
    vel: THREE.Vector3;
    age: number;
    maxAge: number;
  }> = [];

  // Pre-game Role Selection state
  private pendingRoleGame: GameCatalogEntry | null = null;
  private roleVotes = new Map<string, string>();
  private roleResolving = false;
  private activeRoulette: RouletteOverlay | null = null;
  private roleCountdownTimer: number | null = null;
  private activeCharEditor: CharacterEditorOverlay | null = null;

  private pressedKeys = new Set<string>();
  private rafId: number | null = null;
  private lastTimestamp = 0;

  private unsubPacket: (() => void) | null = null;
  private unsubSession: (() => void) | null = null;
  private unsubEconomy: (() => void) | null = null;
  private unsubScore: (() => void) | null = null;
  private unsubSound: (() => void) | null = null;

  private boundResize: () => void;
  private boundKeyDown: (e: KeyboardEvent) => void;
  private boundKeyUp: (e: KeyboardEvent) => void;
  private boundBlur: () => void;

  constructor(
    canvas: HTMLCanvasElement,
    uiRoot: HTMLElement,
    bridge: HostBridge,
    economy: EconomyStore,
    sound: SoundManager
  ) {
    this.canvas = canvas;
    this.uiRoot = uiRoot;
    this.bridge = bridge;
    this.economy = economy;
    this.sound = sound;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#070b18');

    this.camera = new THREE.PerspectiveCamera(
      58,
      window.innerWidth / Math.max(window.innerHeight, 1),
      0.1,
      400
    );
    this.camera.position.set(0, 10, 16);

    const initialW = window.innerWidth;
    const initialH = Math.max(window.innerHeight, 1);
    const cappedDpr = Math.min(window.devicePixelRatio || 1, 2);

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(cappedDpr);
    this.renderer.setSize(initialW, initialH);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;

    // Procedural HDRI Environment Map (PMREM + RoomEnvironment) for crisp metallic reflections
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    pmrem.compileEquirectangularShader();
    const roomEnv = new RoomEnvironment();
    this.envRenderTarget = pmrem.fromScene(roomEnv, 0.04);
    this.envRenderTarget.texture.userData.shared = true;
    roomEnv.dispose();
    pmrem.dispose();

    this.scene.environment = this.envRenderTarget.texture;
    this.scene.environmentIntensity = 0.65;

    // Post-Processing Pipeline: RenderPass -> Selective/Threshold UnrealBloomPass -> OutputPass
    this.composer = new EffectComposer(this.renderer);
    this.composer.setPixelRatio(cappedDpr);
    this.composer.setSize(initialW, initialH);

    const renderPass = new RenderPass(this.scene, this.camera);
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(initialW, initialH),
      0.45, // strength
      0.4,  // radius
      0.85  // threshold (selective bloom: only bright neon/lasers/portals/flames glow)
    );
    const outputPass = new OutputPass();

    this.composer.addPass(renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(outputPass);

    // UI layers
    this.topBarLayer = document.createElement('div');
    this.topBarLayer.className = 'ta-topbar-layer';
    this.gameUiLayer = document.createElement('div');
    this.gameUiLayer.className = 'ta-game-ui-layer';
    this.overlayLayer = document.createElement('div');
    this.overlayLayer.className = 'ta-overlay-layer';
    this.toastLayer = document.createElement('div');
    this.toastLayer.className = 'ta-toast-layer';

    this.uiRoot.appendChild(this.topBarLayer);
    this.uiRoot.appendChild(this.gameUiLayer);
    this.uiRoot.appendChild(this.overlayLayer);
    this.uiRoot.appendChild(this.toastLayer);

    this.boundResize = this.handleResize.bind(this);
    this.boundKeyDown = this.handleKeyDown.bind(this);
    this.boundKeyUp = this.handleKeyUp.bind(this);
    this.boundBlur = this.handleBlur.bind(this);

    window.addEventListener('resize', this.boundResize);
    window.addEventListener('keydown', this.boundKeyDown);
    window.addEventListener('keyup', this.boundKeyUp);
    window.addEventListener('blur', this.boundBlur);

    this.unsubPacket = this.bridge.onPacket((packet) => this.handleNetworkPacket(packet));
    this.unsubSession = this.bridge.onSessionChange(() => {
      this.renderTopBar();
      if (this.pendingRoleGame && !this.roleResolving) {
        this.renderRoleSelectionOverlay();
        this.checkRoleVotesComplete();
      }
      if (!this.bridge.isHost() && this.activeSceneId === 'lobby') {
        this.bridge.sendPacket(PKT_REQUEST_SYNC, {}, this.bridge.getHostId());
      }
    });

    this.unsubEconomy = this.economy.onChange((_state, toast) => {
      this.renderTopBar();
      if (toast) {
        this.showToast(toast);
      }
    });

    this.unsubSound = this.sound.onChange(() => {
      this.renderTopBar();
    });

    // Automatically award TafelCoins to all participants when a game reports a round result
    this.unsubScore = this.bridge.onScoreReported((score) => {
      if (!this.bridge.isHost()) return;
      const reward = score.completed ? 75 : 25;
      const reason = score.completed ? 'Runden-Sieg' : 'Teilnahme';
      this.economy.awardCoins(reward, reason);
      this.bridge.sendPacket<RoundRewardPacket>(PKT_ROUND_REWARD, {
        coins: reward,
        reason,
      });
    });

    this.renderTopBar();
  }

  public setLobbyFactory(factory: () => IMinigame): void {
    this.lobbyFactory = factory;
  }

  public registerGame(entry: GameCatalogEntry): void {
    this.catalog.push(entry);
  }

  public getCatalog(): readonly GameCatalogEntry[] {
    return this.catalog;
  }

  public start(): void {
    this.loadSceneInternal('lobby', {});
    this.lastTimestamp = performance.now();
    this.loop(this.lastTimestamp);

    // Open Character Editor on first entry before walking around the Lobby
    if (!this.economy.hasConfiguredCharacter()) {
      this.openCharacterEditor(true);
    }
  }

  public openCharacterEditor(isInitialSetup = false): void {
    if (this.activeCharEditor) return;
    this.pressedKeys.clear();
    this.activeCharEditor = new CharacterEditorOverlay({
      container: this.overlayLayer,
      bridge: this.bridge,
      economy: this.economy,
      isInitialSetup,
      onClose: () => this.closeCharacterEditor(),
    });
  }

  private closeCharacterEditor(): void {
    if (this.activeCharEditor) {
      this.activeCharEditor.destroy();
      this.activeCharEditor = null;
    }
  }

  /**
   * Launches a game. If the game declares a `roleConfig`, automatically runs
   * the synchronized Pre-Game Role Selection (+ Roulette) phase first.
   */
  public launchGame(gameId: string): void {
    if (!this.bridge.isHost()) return;
    const entry = this.catalog.find((g) => g.id === gameId);
    if (!entry || entry.locked || !entry.factory) return;

    if (entry.roleConfig) {
      this.bridge.sendPacket<StartRolePhasePacket>(PKT_ROLE_START, { gameId });
      this.beginRoleSelectionPhase(entry);
      return;
    }

    this.bridge.sendPacket<SwitchScenePacket>(PKT_SWITCH_SCENE, {
      sceneId: gameId,
      assignedRoles: {},
    });
    this.loadSceneInternal(gameId, {});
  }

  public returnToLobby(): void {
    if (!this.bridge.isHost()) return;
    this.clearRoleSelectionPhase();
    if (this.activeSceneId === 'lobby') return;

    this.bridge.sendPacket<SwitchScenePacket>(PKT_SWITCH_SCENE, {
      sceneId: 'lobby',
      assignedRoles: {},
    });
    this.loadSceneInternal('lobby', {});
  }

  private beginRoleSelectionPhase(entry: GameCatalogEntry): void {
    this.clearRoleSelectionPhase();
    this.pendingRoleGame = entry;
    this.roleVotes.clear();
    this.roleResolving = false;
    this.renderRoleSelectionOverlay();
  }

  private clearRoleSelectionPhase(): void {
    this.pendingRoleGame = null;
    this.roleVotes.clear();
    this.roleResolving = false;
    if (this.activeRoulette) {
      this.activeRoulette.destroy();
      this.activeRoulette = null;
    }
    if (this.roleCountdownTimer !== null) {
      window.clearInterval(this.roleCountdownTimer);
      this.roleCountdownTimer = null;
    }
    this.overlayLayer.innerHTML = '';
  }

  private submitLocalRoleVote(choice: string): void {
    if (!this.pendingRoleGame || this.roleResolving) return;
    const localId = this.bridge.getLocalPlayer().id;
    this.roleVotes.set(localId, choice);
    this.bridge.sendPacket<RoleVotePacket>(PKT_ROLE_VOTE, {
      gameId: this.pendingRoleGame.id,
      choice,
    });
    this.renderRoleSelectionOverlay();
    this.checkRoleVotesComplete();
  }

  private checkRoleVotesComplete(): void {
    if (!this.bridge.isHost() || !this.pendingRoleGame || this.roleResolving) return;
    const players = this.bridge.getPlayers();
    const allVoted = players.every((p) => this.roleVotes.has(p.id));
    if (!allVoted) return;

    this.roleResolving = true;
    const config = this.pendingRoleGame.roleConfig!;
    const limitedId = config.limitedRoleId;
    const fallbackId = config.fallbackRoleId;

    if (config.mode === 'team-split') {
      // Team-split mode (e.g. Turbo Ball: Team Blau vs Team Orange or Coop vs KI)
      const assignedRoles: Record<string, string> = {};
      let countA = 0;
      let countB = 0;

      for (const p of players) {
        const choice = this.roleVotes.get(p.id);
        if (choice === limitedId) {
          assignedRoles[p.id] = limitedId;
          countA++;
        } else if (choice === fallbackId) {
          assignedRoles[p.id] = fallbackId;
          countB++;
        }
      }
      for (const p of players) {
        if (assignedRoles[p.id]) continue;
        if (countA <= countB) {
          assignedRoles[p.id] = limitedId;
          countA++;
        } else {
          assignedRoles[p.id] = fallbackId;
          countB++;
        }
      }

      const payload: RoleResolvePacket = {
        gameId: this.pendingRoleGame.id,
        winnerId: '__teams__',
        assignedRoles,
        useRoulette: false,
        entries: [],
        seed: 0,
      };
      this.bridge.sendPacket<RoleResolvePacket>(PKT_ROLE_RESOLVE, payload);
      this.executeRoleResolution(payload);
      return;
    }

    if (config.mode === 'class-pick') {
      // Multi-class RPG selection (e.g. Vault Raiders: Vanguard, Arcanist, Tech-Medic).
      // If multiple players contest the same class, Case Opening Roulette decides who gets it!
      const roleIds = config.roles.map((r) => r.id);
      const assignedRoles: Record<string, string> = {};
      const byChoice = new Map<string, typeof players>();
      for (const p of players) {
        const c = this.roleVotes.get(p.id) ?? 'any';
        const list = byChoice.get(c) ?? [];
        list.push(p);
        byChoice.set(c, list);
      }

      // Check if any specific class has 2+ contenders
      let contestedRoleId: string | null = null;
      let contenders: typeof players = [];
      for (const rId of roleIds) {
        const list = byChoice.get(rId) ?? [];
        if (list.length > 1) {
          contestedRoleId = rId;
          contenders = list;
          break;
        }
      }

      let winnerId = '__classes__';
      let useRoulette = false;
      let entries: RouletteEntry[] = [];
      const seed = Math.floor(Math.random() * 900000) + 100000;

      const takenRoles = new Set<string>();
      if (contestedRoleId && contenders.length > 1) {
        const winner = contenders[Math.floor(Math.random() * contenders.length)];
        winnerId = winner.id;
        assignedRoles[winner.id] = contestedRoleId;
        takenRoles.add(contestedRoleId);
        useRoulette = true;
        const meta = config.roles.find((r) => r.id === contestedRoleId);
        entries = contenders.map((p) => ({
          id: p.id,
          label: p.name,
          sublabel: meta?.label ?? contestedRoleId!,
          accentColor: p.color,
          weight: 1,
        }));
      }

      // Assign uncontested explicit picks
      for (const p of players) {
        if (assignedRoles[p.id]) continue;
        const c = this.roleVotes.get(p.id);
        if (c && c !== 'any' && !takenRoles.has(c)) {
          assignedRoles[p.id] = c;
          takenRoles.add(c);
        }
      }

      // Fill remaining players (any / lost roulette) into free classes, cycling if >3 players
      let fallbackCursor = 0;
      for (const p of players) {
        if (assignedRoles[p.id]) continue;
        const free = roleIds.find((r) => !takenRoles.has(r));
        const pick = free ?? roleIds[fallbackCursor++ % roleIds.length];
        assignedRoles[p.id] = pick;
        takenRoles.add(pick);
      }

      const payload: RoleResolvePacket = {
        gameId: this.pendingRoleGame.id,
        winnerId,
        assignedRoles,
        useRoulette,
        entries,
        seed,
      };
      this.bridge.sendPacket<RoleResolvePacket>(PKT_ROLE_RESOLVE, payload);
      this.executeRoleResolution(payload);
      return;
    }

    // Single-limited role mode (e.g. Radar Navigator: max 1 Pilot decided by Roulette)
    let candidates = players.filter((p) => this.roleVotes.get(p.id) === limitedId);
    if (candidates.length === 0) {
      candidates = players.filter((p) => this.roleVotes.get(p.id) === 'any');
    }
    if (candidates.length === 0) {
      candidates = [...players];
    }

    const winner = candidates[Math.floor(Math.random() * candidates.length)];
    const assignedRoles: Record<string, string> = {};
    for (const p of players) {
      assignedRoles[p.id] = p.id === winner.id ? limitedId : fallbackId;
    }

    const useRoulette = candidates.length > 1;
    const limitedRoleMeta = config.roles.find((r) => r.id === limitedId);
    const entries: RouletteEntry[] = candidates.map((p) => ({
      id: p.id,
      label: p.name,
      sublabel: limitedRoleMeta?.label ?? limitedId,
      accentColor: p.color,
      weight: 1,
    }));
    const seed = Math.floor(Math.random() * 900000) + 100000;

    const payload: RoleResolvePacket = {
      gameId: this.pendingRoleGame.id,
      winnerId: winner.id,
      assignedRoles,
      useRoulette,
      entries,
      seed,
    };

    this.bridge.sendPacket<RoleResolvePacket>(PKT_ROLE_RESOLVE, payload);
    this.executeRoleResolution(payload);
  }

  private executeRoleResolution(payload: RoleResolvePacket): void {
    this.roleResolving = true;
    const entry = this.catalog.find((g) => g.id === payload.gameId);
    if (!entry) return;

    const finishLaunch = () => {
      this.clearRoleSelectionPhase();
      if (this.bridge.isHost()) {
        this.bridge.sendPacket<SwitchScenePacket>(PKT_SWITCH_SCENE, {
          sceneId: payload.gameId,
          assignedRoles: payload.assignedRoles,
        });
      }
      this.loadSceneInternal(payload.gameId, payload.assignedRoles);
    };

    if (payload.useRoulette && payload.entries.length > 1) {
      this.overlayLayer.innerHTML = '';
      this.activeRoulette = new RouletteOverlay({
        container: this.overlayLayer,
        title: `ROLLENVERGABE · ${entry.title.toUpperCase()}`,
        subtitle: 'Wer übernimmt die Rolle als Pilot?',
        entries: payload.entries,
        winnerId: payload.winnerId,
        seed: payload.seed,
        sound: this.sound,
        onLand: () => this.addCameraShake(0.45, 0.3),
        countdownSeconds: 3,
        onComplete: finishLaunch,
      });
    } else {
      // Single candidate -> direct 3-second countdown
      const isTeamSplit = payload.winnerId === '__teams__';
      const isClassPick = payload.winnerId === '__classes__';
      const winnerPlayer = this.bridge
        .getPlayers()
        .find((p) => p.id === payload.winnerId);
      let remaining = 3;
      const renderCd = () => {
        const heading = isTeamSplit
          ? 'Teams aufgestellt!'
          : isClassPick
            ? 'Klassen bereit!'
            : `${this.escapeHtml(winnerPlayer?.name ?? 'Spieler')} ist Pilot!`;
        const subtext = isTeamSplit
          ? 'Alle Spieler sind bereit — Anpfiff in Kürze!'
          : isClassPick
            ? 'Der Tresor-Dungeon öffnet sich gleich!'
            : 'Alle anderen übernehmen die Navigator-Station.';
        this.overlayLayer.innerHTML = `
          <div class="ta-role-backdrop">
            <div class="ta-role-modal ta-role-countdown-box">
              <span class="ta-roulette-eyebrow">${isTeamSplit ? 'TEAMS BEREIT' : isClassPick ? 'KLASSEN GEWÄHLT' : 'ROLLEN FESTGELEGT'}</span>
              <h2>${heading}</h2>
              <p class="ta-role-sub">${subtext}</p>
              <div class="ta-big-countdown">${remaining}</div>
            </div>
          </div>
        `;
      };
      renderCd();
      this.roleCountdownTimer = window.setInterval(() => {
        remaining -= 1;
        if (remaining <= 0) {
          if (this.roleCountdownTimer !== null) {
            window.clearInterval(this.roleCountdownTimer);
            this.roleCountdownTimer = null;
          }
          finishLaunch();
        } else {
          renderCd();
        }
      }, 1000);
    }
  }

  private renderRoleSelectionOverlay(): void {
    if (!this.pendingRoleGame?.roleConfig || this.roleResolving) return;
    const cfg = this.pendingRoleGame.roleConfig;
    const players = this.bridge.getPlayers();
    const localId = this.bridge.getLocalPlayer().id;
    const myChoice = this.roleVotes.get(localId);

    const allOptions: Array<{ id: string; label: string; desc: string; accent: string }> = [
      ...cfg.roles.map((r) => ({
        id: r.id,
        label: r.maxCount ? `${r.label} (max. ${r.maxCount})` : r.label,
        desc: r.description,
        accent: r.accentColor,
      })),
      ...(cfg.allowAnyOption
        ? [
            {
              id: 'any',
              label: 'Egal',
              desc: 'Lass das Team oder das Zufallsrad entscheiden.',
              accent: '#ffb800',
            },
          ]
        : []),
    ];

    const buttonsHtml = allOptions
      .map((opt) => {
        const voters = players.filter((p) => this.roleVotes.get(p.id) === opt.id);
        const chips = voters
          .map(
            (v) =>
              `<span class="ta-mini-voter" style="--v-accent:${v.color}">${this.escapeHtml(v.name)}</span>`
          )
          .join('');
        return `
          <button
            class="ta-role-card ${myChoice === opt.id ? 'is-selected' : ''}"
            style="--role-accent:${opt.accent}"
            data-role-choice="${opt.id}"
          >
            <div class="ta-role-card-title">${this.escapeHtml(opt.label)}</div>
            <div class="ta-role-card-desc">${this.escapeHtml(opt.desc)}</div>
            <div class="ta-role-voters">${chips || '<span class="ta-role-empty">Noch niemand</span>'}</div>
          </button>
        `;
      })
      .join('');

    const votedCount = players.filter((p) => this.roleVotes.has(p.id)).length;

    this.overlayLayer.innerHTML = `
      <div class="ta-role-backdrop">
        <div class="ta-role-modal">
          <span class="ta-roulette-eyebrow">${this.escapeHtml(this.pendingRoleGame.title.toUpperCase())} · VORBEREITUNG</span>
          <h2>${this.escapeHtml(cfg.title)}</h2>
          <p class="ta-role-sub">${this.escapeHtml(cfg.subtitle)}</p>
          <div class="ta-role-grid">${buttonsHtml}</div>
          <div class="ta-role-footer">
            <span>Stimmen: <strong>${votedCount} / ${players.length}</strong></span>
            ${
              this.bridge.isHost()
                ? '<button class="ta-btn ta-btn-ghost" data-role-cancel>Abbrechen</button>'
                : '<span class="ta-client-hint">Warte auf alle Spieler…</span>'
            }
          </div>
        </div>
      </div>
    `;

    this.overlayLayer
      .querySelectorAll<HTMLButtonElement>('[data-role-choice]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          const choice = btn.dataset.roleChoice;
          if (choice) this.submitLocalRoleVote(choice);
        });
      });

    const cancelBtn = this.overlayLayer.querySelector<HTMLButtonElement>('[data-role-cancel]');
    if (cancelBtn) {
      cancelBtn.addEventListener('click', () => this.returnToLobby());
    }
  }

  private handleNetworkPacket(packet: NetworkPacket): void {
    switch (packet.type) {
      case PKT_SWITCH_SCENE: {
        const payload = packet.payload as SwitchScenePacket | undefined;
        if (!payload?.sceneId) return;
        const incomingRoles = payload.assignedRoles ?? {};
        // Ignore redundant scene switches for the scene we are already running
        if (
          payload.sceneId === this.activeSceneId &&
          JSON.stringify(incomingRoles) === JSON.stringify(this.activeAssignedRoles)
        ) {
          return;
        }
        this.clearRoleSelectionPhase();
        this.loadSceneInternal(payload.sceneId, incomingRoles);
        break;
      }

      case PKT_REQUEST_SYNC: {
        if (this.bridge.isHost() && this.activeSceneId !== 'lobby') {
          this.bridge.sendPacket<SwitchScenePacket>(
            PKT_SWITCH_SCENE,
            {
              sceneId: this.activeSceneId,
              assignedRoles: this.activeAssignedRoles,
            },
            packet.senderId
          );
        }
        break;
      }

      case PKT_ROLE_START: {
        const payload = packet.payload as StartRolePhasePacket | undefined;
        if (!payload?.gameId) return;
        const entry = this.catalog.find((g) => g.id === payload.gameId);
        if (entry?.roleConfig) {
          this.beginRoleSelectionPhase(entry);
        }
        break;
      }

      case PKT_ROLE_VOTE: {
        const payload = packet.payload as RoleVotePacket | undefined;
        if (!payload || !this.pendingRoleGame || payload.gameId !== this.pendingRoleGame.id) {
          return;
        }
        this.roleVotes.set(packet.senderId, payload.choice);
        this.renderRoleSelectionOverlay();
        this.checkRoleVotesComplete();
        break;
      }

      case PKT_ROLE_RESOLVE: {
        const payload = packet.payload as RoleResolvePacket | undefined;
        if (!payload) return;
        this.executeRoleResolution(payload);
        break;
      }

      case PKT_ROUND_REWARD: {
        const payload = packet.payload as RoundRewardPacket | undefined;
        if (!payload || payload.coins <= 0) return;
        this.economy.awardCoins(payload.coins, payload.reason);
        break;
      }
    }
  }

  private loadSceneInternal(
    sceneId: string,
    assignedRoles: Record<string, string>
  ): void {
    this.closeCharacterEditor();
    this.unloadActiveGame();

    let nextGame: IMinigame | null = null;
    if (sceneId === 'lobby') {
      if (!this.lobbyFactory) {
        throw new Error('[GameManager] Lobby factory not registered.');
      }
      nextGame = this.lobbyFactory();
    } else {
      const entry = this.catalog.find((g) => g.id === sceneId);
      if (entry && !entry.locked && entry.factory) {
        nextGame = entry.factory();
      } else if (this.lobbyFactory) {
        nextGame = this.lobbyFactory();
        sceneId = 'lobby';
      }
    }

    if (!nextGame) return;

    this.activeSceneId = sceneId;
    this.activeAssignedRoles = { ...assignedRoles };
    this.activeGame = nextGame;
    this.pressedKeys.clear();

    const context: MinigameContext = {
      scene: this.scene,
      camera: this.camera,
      renderer: this.renderer,
      bridge: this.bridge,
      economy: this.economy,
      sound: this.sound,
      uiContainer: this.gameUiLayer,
      overlayContainer: this.overlayLayer,
      input: this.createInputState(),
      assignedRoles: this.activeAssignedRoles,
      addCameraShake: (intensity, duration) => this.addCameraShake(intensity, duration),
      spawnParticleBurst: (pos, color, count, speed) =>
        this.spawnParticleBurst(pos, color, count, speed),
      launchGame: (id) => this.launchGame(id),
      returnToLobby: () => this.returnToLobby(),
      getCatalog: () => this.getCatalog(),
    };

    this.activeGame.init(context);
    this.scene.environment = this.envRenderTarget.texture;
    this.scene.environmentIntensity = 0.65;
    enhanceSceneVisuals(this.scene);
    this.sound.setMusicMood(
      sceneId === 'lobby' ? 'lobby' : sceneId === 'vault-raiders' ? 'rpg' : 'action'
    );
    this.renderTopBar();
  }

  public addCameraShake(intensity: number, duration = 0.28): void {
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
    this.shakeDuration = Math.max(0.08, duration);
    this.shakeTimer = this.shakeDuration;
  }

  public spawnParticleBurst(
    pos: THREE.Vector3,
    color: string,
    count = 14,
    speed = 6.5
  ): void {
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.95,
      });
      const mesh = new THREE.Mesh(this.burstGeo, mat);
      mesh.position.copy(pos);
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const spd = speed * (0.45 + Math.random() * 0.75);
      const vel = new THREE.Vector3(
        Math.sin(phi) * Math.cos(theta) * spd,
        Math.abs(Math.cos(phi)) * spd + 1.5,
        Math.sin(phi) * Math.sin(theta) * spd
      );
      this.scene.add(mesh);
      this.bursts.push({
        mesh,
        mat,
        vel,
        age: 0,
        maxAge: 0.42 + Math.random() * 0.25,
      });
    }
  }

  private unloadActiveGame(): void {
    this.sound.stopAllLoops();
    this.shakeTimer = 0;
    this.shakeIntensity = 0;
    this.bursts = [];
    if (this.activeGame) {
      try {
        this.activeGame.destroy();
      } catch (err) {
        console.error('[GameManager] Error during game.destroy():', err);
      }
      this.activeGame = null;
    }

    clearThreeScene(this.scene);
    this.gameUiLayer.innerHTML = '';
    this.renderer.renderLists.dispose();
  }

  private createInputState(): InputState {
    const keys = this.pressedKeys;
    return {
      keys,
      isDown: (code: string) => keys.has(code),
      getMoveAxis: () => {
        let x = 0;
        let z = 0;
        if (keys.has('KeyA') || keys.has('ArrowLeft')) x -= 1;
        if (keys.has('KeyD') || keys.has('ArrowRight')) x += 1;
        if (keys.has('KeyW') || keys.has('ArrowUp')) z -= 1;
        if (keys.has('KeyS') || keys.has('ArrowDown')) z += 1;
        const len = Math.hypot(x, z);
        if (len > 1) {
          x /= len;
          z /= len;
        }
        return { x, z };
      },
    };
  }

  private showToast(message: string): void {
    const el = document.createElement('div');
    el.className = 'ta-toast';
    el.textContent = message;
    this.toastLayer.appendChild(el);
    window.setTimeout(() => {
      el.classList.add('is-fading');
      window.setTimeout(() => el.remove(), 350);
    }, 2800);
  }

  private renderTopBar(): void {
    const snap = this.bridge.getSnapshot();
    const econ = this.economy.getState();
    const inLobby = this.activeSceneId === 'lobby';
    const modeLabel = snap.mode === 'embedded' ? 'EMBEDDED · TAFELVOICE' : 'STANDALONE · MULTI-TAB';

    // Preserve active input focus if user is currently typing their nickname
    const activeInput = document.activeElement as HTMLInputElement | null;
    const isEditingName = activeInput?.dataset?.action === 'nickname-input';
    if (isEditingName) {
      const coinsEl = this.topBarLayer.querySelector('[data-coins-val]');
      if (coinsEl) coinsEl.textContent = String(econ.coins);
      return;
    }

    const playerChips = snap.players
      .map((p) => {
        const isMe = p.id === snap.localPlayer.id;
        return `
          <span class="ta-player-chip ${isMe ? 'is-me' : ''}" style="--accent:${p.color}">
            <span class="ta-dot"></span>
            <span class="ta-player-name">${this.escapeHtml(p.name)}</span>
            ${p.isHost ? '<span class="ta-host-tag">HOST</span>' : ''}
          </span>
        `;
      })
      .join('');

    const nicknameControl =
      snap.mode === 'standalone'
        ? `
          <label class="ta-nick-pill" title="Eigenen Nickname ändern">
            <span>Name</span>
            <input
              type="text"
              maxlength="18"
              value="${this.escapeHtml(snap.localPlayer.name)}"
              data-action="nickname-input"
              aria-label="Nickname"
            />
          </label>
        `
        : '';

    this.topBarLayer.innerHTML = `
      <header class="ta-topbar">
        <div class="ta-topbar-row1">
          <div class="ta-brand-group">
            <div class="ta-logo">TAFEL<span>ARCADE</span></div>
            <span class="ta-mode-pill ${snap.mode}">${modeLabel}</span>
            ${nicknameControl}
            ${
              inLobby
                ? '<button class="ta-btn ta-btn-ghost ta-btn-compact" data-action="open-char-editor">✦ Charakter anpassen</button>'
                : ''
            }
            <span class="ta-coins-pill" title="TafelCoins Kontostand">
              <span class="ta-coin-icon">◈</span>
              <strong data-coins-val>${econ.coins}</strong>
              <span class="ta-coin-label">Coins</span>
            </span>
            ${!inLobby && this.activeGame ? `<span class="ta-active-pill">${this.escapeHtml(this.activeGame.title)}</span>` : ''}
          </div>
          <div class="ta-topbar-actions">
            <div class="ta-audio-controls" title="Musik-Lautstärke & Stummschalten">
              <button class="ta-audio-mute" data-action="music-mute" aria-label="Musik stummschalten">
                ${this.sound.getSettings().musicMuted || this.sound.getSettings().musicVolume === 0 ? '🔇' : '🎵'}
              </button>
              <input
                type="range"
                min="0"
                max="1"
                step="0.05"
                value="${this.sound.getSettings().musicMuted ? 0 : this.sound.getSettings().musicVolume}"
                data-action="music-volume"
                aria-label="Musik-Lautstärke"
              />
            </div>
            <div class="ta-audio-controls" title="Effekt-Lautstärke & Stummschalten">
              <button class="ta-audio-mute" data-action="audio-mute" aria-label="Effekte stummschalten">
                ${this.sound.getSettings().muted || this.sound.getSettings().volume === 0 ? '🔇' : '🔊'}
              </button>
              <input
                type="range"
                min="0"
                max="1"
                step="0.05"
                value="${this.sound.getSettings().muted ? 0 : this.sound.getSettings().volume}"
                data-action="audio-volume"
                aria-label="Effekt-Lautstärke"
              />
            </div>
            ${
              !inLobby && snap.isHost
                ? '<button class="ta-btn ta-btn-ghost" data-action="return-lobby">← Zurück zur Lobby</button>'
                : ''
            }
            ${
              !inLobby && !snap.isHost
                ? '<span class="ta-client-hint">Host steuert Szenenwechsel</span>'
                : ''
            }
          </div>
        </div>
        <div class="ta-topbar-row2">
          <span class="ta-players-label">Spieler:</span>
          <div class="ta-players-strip">
            ${playerChips}
          </div>
        </div>
      </header>
    `;

    const backBtn = this.topBarLayer.querySelector<HTMLButtonElement>('[data-action="return-lobby"]');
    if (backBtn) {
      backBtn.addEventListener('click', () => this.returnToLobby());
    }

    const editorBtn = this.topBarLayer.querySelector<HTMLButtonElement>('[data-action="open-char-editor"]');
    if (editorBtn) {
      editorBtn.addEventListener('click', () => {
        this.sound.playUiClick();
        this.openCharacterEditor(false);
      });
    }

    const musicMuteBtn = this.topBarLayer.querySelector<HTMLButtonElement>('[data-action="music-mute"]');
    if (musicMuteBtn) {
      musicMuteBtn.addEventListener('click', () => {
        this.sound.toggleMusicMute();
        this.sound.playUiClick();
      });
    }

    const musicVolSlider = this.topBarLayer.querySelector<HTMLInputElement>('[data-action="music-volume"]');
    if (musicVolSlider) {
      musicVolSlider.addEventListener('input', () => {
        this.sound.setMusicVolume(parseFloat(musicVolSlider.value));
      });
    }

    const muteBtn = this.topBarLayer.querySelector<HTMLButtonElement>('[data-action="audio-mute"]');
    if (muteBtn) {
      muteBtn.addEventListener('click', () => {
        this.sound.toggleMute();
        this.sound.playUiClick();
      });
    }

    const volSlider = this.topBarLayer.querySelector<HTMLInputElement>('[data-action="audio-volume"]');
    if (volSlider) {
      volSlider.addEventListener('input', () => {
        this.sound.setVolume(parseFloat(volSlider.value));
      });
    }

    const nickInput = this.topBarLayer.querySelector<HTMLInputElement>('[data-action="nickname-input"]');
    if (nickInput) {
      const commitName = () => {
        const val = nickInput.value.trim();
        if (val && val !== this.bridge.getLocalPlayer().name) {
          this.economy.persistNickname(val);
        }
      };
      nickInput.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          nickInput.blur();
          commitName();
        }
      });
      nickInput.addEventListener('blur', commitName);
    }
  }

  private escapeHtml(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  private loop(timestamp: number): void {
    this.rafId = requestAnimationFrame((ts) => this.loop(ts));
    const rawDt = (timestamp - this.lastTimestamp) / 1000;
    this.lastTimestamp = timestamp;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);

    if (this.activeGame) {
      this.activeGame.update(dt);
    }

    // Update 3D particle bursts
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i];
      b.age += dt;
      if (b.age >= b.maxAge) {
        this.scene.remove(b.mesh);
        b.mat.dispose();
        this.bursts.splice(i, 1);
        continue;
      }
      const life = 1 - b.age / b.maxAge;
      b.vel.y -= 12 * dt;
      b.mesh.position.addScaledVector(b.vel, dt);
      b.mesh.rotation.x += dt * 7;
      b.mesh.rotation.y += dt * 6;
      b.mesh.scale.setScalar(Math.max(0.01, life * 1.15));
      b.mat.opacity = life * 0.95;
    }

    // Apply subtle temporary camera shake around render call so game camera logic stays pristine
    if (this.shakeTimer > 0) {
      this.shakeTimer = Math.max(0, this.shakeTimer - dt);
      const decay = this.shakeTimer / Math.max(this.shakeDuration, 0.01);
      const mag = this.shakeIntensity * decay;
      this.shakeOffset.set(
        (Math.random() - 0.5) * 2 * mag,
        (Math.random() - 0.5) * 2 * mag,
        (Math.random() - 0.5) * 2 * mag
      );
      this.camera.position.add(this.shakeOffset);
      this.composer.render();
      this.camera.position.sub(this.shakeOffset);
      if (this.shakeTimer <= 0) this.shakeIntensity = 0;
    } else {
      this.composer.render();
    }
  }

  private handleResize(): void {
    const w = window.innerWidth;
    const h = Math.max(window.innerHeight, 1);
    const cappedDpr = Math.min(window.devicePixelRatio || 1, 2);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(cappedDpr);
    this.renderer.setSize(w, h);
    this.composer.setPixelRatio(cappedDpr);
    this.composer.setSize(w, h);
    this.bloomPass.setSize(w, h);
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement
    ) {
      return;
    }
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
      e.preventDefault();
    }
    this.pressedKeys.add(e.code);
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.pressedKeys.delete(e.code);
  }

  private handleBlur(): void {
    this.pressedKeys.clear();
  }

  public destroy(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.closeCharacterEditor();
    this.clearRoleSelectionPhase();
    this.unloadActiveGame();
    this.unsubPacket?.();
    this.unsubSession?.();
    this.unsubEconomy?.();
    this.unsubScore?.();
    this.unsubSound?.();
    this.burstGeo.dispose();
    this.composer.dispose();
    this.envRenderTarget.dispose();

    window.removeEventListener('resize', this.boundResize);
    window.removeEventListener('keydown', this.boundKeyDown);
    window.removeEventListener('keyup', this.boundKeyUp);
    window.removeEventListener('blur', this.boundBlur);

    this.renderer.dispose();
  }
}

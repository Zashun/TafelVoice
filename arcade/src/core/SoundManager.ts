import type { HostBridge } from './HostBridge';

const AUDIO_STORAGE_KEY = 'tafelarcade_audio_v1';
const PKT_PLAY_SOUND = 'PLAY_SOUND';

export interface SoundBroadcastEvent {
  name: SyncedSoundName;
  args?: Array<number | boolean | string>;
  vol?: number;
  pitch?: number;
  pos?: [number, number, number];
}

export interface PlaySoundBatchPacket {
  events: SoundBroadcastEvent[];
}

const SYNCED_GAMEPLAY_SOUNDS = [
  'playJump',
  'playAnchorLock',
  'playSubDrop',
  'playSonarPing',
  'playHullCrash',
  'playWoodRumble',
  'playCargoShatter',
  'playStageFanfare',
  'playPlasmaLaunch',
  'playMeteorExplosion',
  'playBoostBurst',
  'playTireDrift',
  'playBallKick',
  'playGoalExplosion',
  'playPuckHit',
  'playPowerUp',
  'playSwarmHit',
  'playSwarmPop',
  'playSwarmBlaster',
  'playSwarmBladeSlice',
  'playSwarmLightning',
  'playSwarmDroneShot',
  'playXpPling',
  'playBossHorn',
  'playBossKillBoom',
  'playDashShockwave',
  'playSwordSwing',
  'playShieldBlock',
  'playRifleShot',
  'playReload',
  'playHealBeam',
  'playForgeUpgrade',
] as const;

export type SyncedSoundName = (typeof SYNCED_GAMEPLAY_SOUNDS)[number];
const SYNCED_SOUND_SET = new Set<string>(SYNCED_GAMEPLAY_SOUNDS);

export type MusicMood = 'lobby' | 'action' | 'rpg';

interface AudioSettings {
  volume: number;
  muted: boolean;
  musicVolume: number;
  musicMuted: boolean;
}

interface ContinuousLoop {
  oscA: OscillatorNode;
  oscB: OscillatorNode;
  filter: BiquadFilterNode;
  gain: GainNode;
}

/**
 * Centralized Web Audio API sound synthesizer for TafelArcade.
 * Produces layered, punchy procedural SFX (sub-bass, filtered noise, pitch envelopes,
 * stereo panning, and modulated continuous loops) with zero external audio assets.
 */
export class SoundManager {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private musicFilter: BiquadFilterNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private volume = 0.7;
  private muted = false;
  private musicVolume = 0.35;
  private musicMuted = false;

  // Procedural adaptive BGM sequencer
  private musicMood: MusicMood = 'lobby';
  private musicTimer: number | null = null;
  private musicStep = 0;
  private boundUnlockAudio: () => void;

  // Continuous modulated loops (auto-stopped on scene switch)
  private tetherLoop: ContinuousLoop | null = null;
  private engineLoop: ContinuousLoop | null = null;
  private tractorLoop: ContinuousLoop | null = null;
  private boostLoop: ContinuousLoop | null = null;
  private carEngineLoop: ContinuousLoop | null = null;

  private listeners = new Set<(settings: AudioSettings) => void>();

  // Global multiplayer sound sync (batched & deduplicated per frame)
  private bridge: HostBridge | null = null;
  private unsubBridgePacket: (() => void) | null = null;
  private isReplayingRemote = false;
  private dispatchDepth = 0;
  private pendingBatch: SoundBroadcastEvent[] = [];
  private pendingKeys = new Set<string>();
  private batchFlushRaf: number | null = null;
  private lastLocalPlayAt = new Map<string, number>();

  constructor(bridge?: HostBridge) {
    this.boundUnlockAudio = () => {
      this.ensureContext();
      this.startMusicSequencer();
    };
    this.loadSettings();
    this.installSyncWrappers();
    if (bridge) {
      this.attachBridge(bridge);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('pointerdown', this.boundUnlockAudio, { passive: true });
      window.addEventListener('keydown', this.boundUnlockAudio, { passive: true });
    }
  }

  public attachBridge(bridge: HostBridge): void {
    this.unsubBridgePacket?.();
    this.bridge = bridge;
    this.unsubBridgePacket = bridge.onPacket((packet) => {
      if (packet.type !== PKT_PLAY_SOUND) return;
      this.handleRemoteSoundPacket(packet.payload);
    });
  }

  private installSyncWrappers(): void {
    const self = this as unknown as Record<string, (...args: unknown[]) => void>;
    for (const name of SYNCED_GAMEPLAY_SOUNDS) {
      const original = self[name]?.bind(this);
      if (!original) continue;
      self[name] = (...args: unknown[]) => {
        const isTopLevel = this.dispatchDepth === 0;
        const nowMs = performance.now();
        if (isTopLevel) {
          this.lastLocalPlayAt.set(name, nowMs);
          if (!this.isReplayingRemote && this.bridge && this.bridge.isHost()) {
            this.queueSoundBroadcast(name, args);
          }
        }
        this.dispatchDepth += 1;
        try {
          original(...args);
        } finally {
          this.dispatchDepth -= 1;
        }
      };
    }
  }

  private queueSoundBroadcast(name: SyncedSoundName, rawArgs: unknown[]): void {
    const cleanArgs: Array<number | boolean | string> = [];
    for (const a of rawArgs) {
      if (typeof a === 'number' && Number.isFinite(a)) {
        cleanArgs.push(Math.round(a * 100) / 100);
      } else if (typeof a === 'boolean' || typeof a === 'string') {
        cleanArgs.push(a);
      }
    }
    const dedupKey = cleanArgs.length > 0 ? `${name}:${cleanArgs.join(',')}` : name;
    if (this.pendingKeys.has(dedupKey)) return;
    this.pendingKeys.add(dedupKey);
    this.pendingBatch.push(cleanArgs.length > 0 ? { name, args: cleanArgs } : { name });

    if (this.batchFlushRaf === null && typeof window !== 'undefined') {
      this.batchFlushRaf = window.requestAnimationFrame(() => {
        this.batchFlushRaf = null;
        this.flushSoundBatch();
      });
    }
  }

  private flushSoundBatch(): void {
    if (!this.bridge || this.pendingBatch.length === 0) {
      this.pendingBatch = [];
      this.pendingKeys.clear();
      return;
    }
    const events = this.pendingBatch.splice(0, 12);
    this.pendingBatch = [];
    this.pendingKeys.clear();
    this.bridge.sendPacket<PlaySoundBatchPacket>(PKT_PLAY_SOUND, { events });
  }

  private handleRemoteSoundPacket(payload: unknown): void {
    if (!payload || typeof payload !== 'object') return;
    const raw = payload as Partial<PlaySoundBatchPacket> & Partial<SoundBroadcastEvent>;
    const list: SoundBroadcastEvent[] = Array.isArray(raw.events)
      ? raw.events
      : raw.name
        ? [raw as SoundBroadcastEvent]
        : [];
    if (list.length === 0) return;

    const self = this as unknown as Record<string, (...args: unknown[]) => void>;
    const nowMs = performance.now();
    const seenInPacket = new Set<string>();

    this.isReplayingRemote = true;
    try {
      for (const ev of list) {
        if (!ev || typeof ev.name !== 'string' || !SYNCED_SOUND_SET.has(ev.name)) continue;
        if (seenInPacket.has(ev.name)) continue;
        seenInPacket.add(ev.name);

        // Skip if this exact sound already played locally within the last 40ms (prevents double-boom)
        const lastAt = this.lastLocalPlayAt.get(ev.name) ?? 0;
        if (nowMs - lastAt < 40) continue;

        const fn = self[ev.name];
        if (typeof fn === 'function') {
          fn(...(Array.isArray(ev.args) ? ev.args : []));
        }
      }
    } finally {
      this.isReplayingRemote = false;
    }
  }

  private loadSettings(): void {
    try {
      const raw = window.localStorage.getItem(AUDIO_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<AudioSettings>;
        if (typeof parsed.volume === 'number') {
          this.volume = Math.min(1, Math.max(0, parsed.volume));
        }
        if (typeof parsed.muted === 'boolean') {
          this.muted = parsed.muted;
        }
        if (typeof parsed.musicVolume === 'number') {
          this.musicVolume = Math.min(1, Math.max(0, parsed.musicVolume));
        }
        if (typeof parsed.musicMuted === 'boolean') {
          this.musicMuted = parsed.musicMuted;
        }
      }
    } catch {
      // ignore storage errors
    }
  }

  private saveSettings(): void {
    try {
      window.localStorage.setItem(
        AUDIO_STORAGE_KEY,
        JSON.stringify({
          volume: this.volume,
          muted: this.muted,
          musicVolume: this.musicVolume,
          musicMuted: this.musicMuted,
        })
      );
    } catch {
      // ignore
    }
  }

  public getSettings(): AudioSettings {
    return {
      volume: this.volume,
      muted: this.muted,
      musicVolume: this.musicVolume,
      musicMuted: this.musicMuted,
    };
  }

  public setVolume(v: number): void {
    this.volume = Math.min(1, Math.max(0, v));
    if (this.volume > 0 && this.muted) {
      this.muted = false;
    }
    this.applyMasterGain();
    this.saveSettings();
    this.emitChange();
  }

  public toggleMute(): void {
    this.muted = !this.muted;
    this.applyMasterGain();
    this.saveSettings();
    this.emitChange();
  }

  public setMusicVolume(v: number): void {
    this.musicVolume = Math.min(1, Math.max(0, v));
    if (this.musicVolume > 0 && this.musicMuted) {
      this.musicMuted = false;
    }
    this.ensureContext();
    this.applyMusicGain();
    this.startMusicSequencer();
    this.saveSettings();
    this.emitChange();
  }

  public toggleMusicMute(): void {
    this.musicMuted = !this.musicMuted;
    this.ensureContext();
    this.applyMusicGain();
    if (!this.musicMuted) {
      this.startMusicSequencer();
    }
    this.saveSettings();
    this.emitChange();
  }

  public setMusicMood(mood: MusicMood): void {
    if (this.musicMood === mood && this.musicTimer !== null) return;
    this.musicMood = mood;
    this.musicStep = 0;
    if (this.ctx) {
      this.startMusicSequencer();
    }
  }

  public onChange(cb: (settings: AudioSettings) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private emitChange(): void {
    const snap = this.getSettings();
    for (const cb of this.listeners) cb(snap);
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      try {
        this.ctx = new AudioCtx();
        this.compressor = this.ctx.createDynamicsCompressor();
        this.compressor.threshold.value = -14;
        this.compressor.knee.value = 18;
        this.compressor.ratio.value = 6;
        this.compressor.attack.value = 0.003;
        this.compressor.release.value = 0.18;

        this.masterGain = this.ctx.createGain();
        this.applyMasterGain();

        this.musicFilter = this.ctx.createBiquadFilter();
        this.musicFilter.type = 'lowpass';
        this.musicFilter.frequency.value = 2800;

        this.musicGain = this.ctx.createGain();
        this.applyMusicGain();

        this.musicFilter.connect(this.musicGain);
        this.musicGain.connect(this.ctx.destination);

        this.compressor.connect(this.masterGain);
        this.masterGain.connect(this.ctx.destination);
        this.noiseBuffer = this.createNoiseBuffer(this.ctx);
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private applyMasterGain(): void {
    if (!this.masterGain || !this.ctx) return;
    const target = this.muted ? 0 : this.volume;
    this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.015);
  }

  private applyMusicGain(): void {
    if (!this.musicGain || !this.ctx) return;
    const target = this.musicMuted ? 0 : this.musicVolume * 0.42;
    this.musicGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.04);
  }

  private startMusicSequencer(): void {
    if (typeof window === 'undefined') return;
    if (this.musicTimer !== null) {
      window.clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
    const bpm = this.musicMood === 'action' ? 124 : this.musicMood === 'rpg' ? 110 : 104;
    const stepMs = Math.round((60 / bpm / 4) * 1000); // 16th-note step
    this.musicTimer = window.setInterval(() => {
      this.tickMusicStep();
    }, stepMs);
  }

  private stopMusicSequencer(): void {
    if (this.musicTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
  }

  private midiToHz(midi: number): number {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  private tickMusicStep(): void {
    if (this.musicMuted || this.musicVolume <= 0.001) return;
    if (!this.ctx || !this.musicFilter || this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    const step = this.musicStep % 64; // 4-bar loop (16 steps per bar)
    const bar = Math.floor(step / 16);
    const inBar = step % 16;
    this.musicStep += 1;

    // Chord progressions (MIDI root notes) & arpeggio intervals per mood
    const isAction = this.musicMood === 'action';
    const isRpg = this.musicMood === 'rpg';

    const roots = isAction
      ? [38, 34, 36, 33] // Dm - Bb - C - A
      : isRpg
        ? [40, 36, 38, 35] // Em - C - D - B
        : [45, 41, 48, 43]; // Am - F - C - G (Chill Synthwave Lobby)

    const root = roots[bar];

    // 1. Warm Bassline (8th notes in action, syncopated pulse in lobby/rpg)
    if (inBar % 2 === 0 && (isAction || inBar % 4 === 0 || inBar === 6 || inBar === 14)) {
      const bassOsc = this.ctx.createOscillator();
      const bassGain = this.ctx.createGain();
      bassOsc.type = isAction ? 'sawtooth' : 'triangle';
      const octaveBump = isAction && inBar % 4 === 2 ? 12 : 0;
      bassOsc.frequency.setValueAtTime(this.midiToHz(root + octaveBump), now);
      bassGain.gain.setValueAtTime(isAction ? 0.22 : 0.24, now);
      bassGain.gain.exponentialRampToValueAtTime(0.001, now + (isAction ? 0.16 : 0.28));
      bassOsc.connect(bassGain);
      bassGain.connect(this.musicFilter);
      bassOsc.start(now);
      bassOsc.stop(now + 0.3);
    }

    // 2. Soft Pad Chord on beat 1 of each bar
    if (inBar === 0) {
      const chordOffsets = isAction ? [12, 15, 19] : isRpg ? [12, 15, 19, 24] : [12, 15, 19, 22];
      for (const off of chordOffsets) {
        const pad = this.ctx.createOscillator();
        const pg = this.ctx.createGain();
        pad.type = 'sine';
        pad.frequency.setValueAtTime(this.midiToHz(root + off), now);
        pg.gain.setValueAtTime(0.001, now);
        pg.gain.linearRampToValueAtTime(0.055, now + 0.25);
        pg.gain.exponentialRampToValueAtTime(0.001, now + 1.85);
        pad.connect(pg);
        pg.connect(this.musicFilter);
        pad.start(now);
        pad.stop(now + 1.9);
      }
    }

    // 3. Melodic Arpeggio Lead
    const arpPattern = isAction
      ? [24, 27, 31, 36, 31, 27, 24, 29]
      : isRpg
        ? [24, 27, 31, 27, 34, 31, 27, 24]
        : [24, 27, 31, 34, 31, 27, 31, 24];
    if (inBar % 2 === 0 && (isAction || inBar !== 10)) {
      const note = root + arpPattern[(inBar / 2) % arpPattern.length];
      const lead = this.ctx.createOscillator();
      const lg = this.ctx.createGain();
      lead.type = isAction ? 'square' : 'triangle';
      lead.frequency.setValueAtTime(this.midiToHz(note), now);
      lg.gain.setValueAtTime(isAction ? 0.065 : 0.085, now);
      lg.gain.exponentialRampToValueAtTime(0.001, now + (isAction ? 0.14 : 0.24));
      lead.connect(lg);
      lg.connect(this.musicFilter);
      lead.start(now);
      lead.stop(now + 0.26);
    }

    // 4. Kick Drum (4-on-the-floor in Action, subtle pulse in Lobby/RPG)
    if (inBar % 4 === 0 && (isAction || inBar === 0 || inBar === 8)) {
      const kick = this.ctx.createOscillator();
      const kg = this.ctx.createGain();
      kick.type = 'sine';
      kick.frequency.setValueAtTime(isAction ? 135 : 105, now);
      kick.frequency.exponentialRampToValueAtTime(38, now + 0.11);
      kg.gain.setValueAtTime(isAction ? 0.34 : 0.18, now);
      kg.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
      kick.connect(kg);
      kg.connect(this.musicFilter);
      kick.start(now);
      kick.stop(now + 0.14);
    }

    // 5. Crisp Closed Hi-Hat on off-beats
    if (this.noiseBuffer && (inBar % 4 === 2 || (isAction && inBar % 2 === 1))) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 6500;
      const hg = this.ctx.createGain();
      hg.gain.setValueAtTime(isAction ? 0.055 : 0.028, now);
      hg.gain.exponentialRampToValueAtTime(0.001, now + 0.035);
      src.connect(hp);
      hp.connect(hg);
      hg.connect(this.musicFilter);
      src.start(now);
      src.stop(now + 0.04);
    }
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = ctx.sampleRate * 1.5;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private getOutputNode(pan = 0): AudioNode | null {
    const ctx = this.ensureContext();
    if (!ctx || !this.compressor) return null;
    if (pan !== 0 && typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, pan));
      panner.connect(this.compressor);
      return panner;
    }
    return this.compressor;
  }

  private triggerNoiseBurst(
    duration: number,
    filterType: BiquadFilterType,
    freqStart: number,
    freqEnd: number,
    gainPeak: number,
    q = 1.2,
    pan = 0,
    delay = 0
  ): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode(pan);
    if (!ctx || !out || !this.noiseBuffer) return;

    const now = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.Q.value = q;
    filter.frequency.setValueAtTime(Math.max(20, freqStart), now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(out);
    src.start(now, Math.random() * 0.4, duration + 0.02);
  }

  // ==================== UI & LOBBY ====================

  public playUiClick(): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode();
    if (!ctx || !out) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(140, now + 0.045);
    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.055);

    this.triggerNoiseBurst(0.025, 'highpass', 2400, 1200, 0.09, 1.0);
  }

  public playRouletteTick(pitchFactor = 1): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode((Math.random() - 0.5) * 0.25);
    if (!ctx || !out) return;
    const now = ctx.currentTime;

    // Punchy mechanical ratchet body
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(420 * pitchFactor, now);
    osc.frequency.exponentialRampToValueAtTime(110, now + 0.04);
    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.05);

    // Crisp transient snap
    this.triggerNoiseBurst(0.028, 'bandpass', 2600 * pitchFactor, 1100, 0.14, 2.2);
  }

  public playRouletteLand(): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode();
    if (!ctx || !out) return;
    const now = ctx.currentTime;

    // Deep sub-bass impact thump
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(115, now);
    sub.frequency.exponentialRampToValueAtTime(34, now + 0.42);
    subGain.gain.setValueAtTime(0.45, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
    sub.connect(subGain);
    subGain.connect(out);
    sub.start(now);
    sub.stop(now + 0.5);

    // Shimmering synth fanfare chord
    const notes = [392.0, 493.88, 587.33, 783.99, 987.77];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = idx < 2 ? 'sawtooth' : 'triangle';
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2200, now + idx * 0.035);
      filter.frequency.exponentialRampToValueAtTime(750, now + idx * 0.035 + 0.65);

      osc.frequency.setValueAtTime(freq, now + idx * 0.035);
      g.gain.setValueAtTime(0.001, now + idx * 0.035);
      g.gain.linearRampToValueAtTime(0.085, now + idx * 0.035 + 0.025);
      g.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.035 + 0.72);

      osc.connect(filter);
      filter.connect(g);
      g.connect(out);
      osc.start(now + idx * 0.035);
      osc.stop(now + idx * 0.035 + 0.75);
    });
  }

  public playCoinJingle(): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode();
    if (!ctx || !out) return;
    const now = ctx.currentTime;

    const chimes = [1318.5, 1760.0, 2637.0];
    chimes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      const t0 = now + idx * 0.055;
      osc.frequency.setValueAtTime(freq, t0);
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.16, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.34);
      osc.connect(g);
      g.connect(out);
      osc.start(t0);
      osc.stop(t0 + 0.36);
    });
  }

  // ==================== GRAVITY TETHER ====================

  public playJump(): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode();
    if (!ctx || !out) return;
    const now = ctx.currentTime;

    // Punchy sub-thump + upward boost
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(145, now);
    osc.frequency.exponentialRampToValueAtTime(58, now + 0.14);
    g.gain.setValueAtTime(0.32, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.18);

    this.triggerNoiseBurst(0.14, 'bandpass', 420, 1400, 0.12, 1.8);
  }

  public playAnchorLock(): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode();
    if (!ctx || !out) return;
    const now = ctx.currentTime;

    // Heavy metallic magnetic clamp
    const sub = ctx.createOscillator();
    const subG = ctx.createGain();
    sub.type = 'triangle';
    sub.frequency.setValueAtTime(130, now);
    sub.frequency.exponentialRampToValueAtTime(48, now + 0.18);
    subG.gain.setValueAtTime(0.36, now);
    subG.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    sub.connect(subG);
    subG.connect(out);
    sub.start(now);
    sub.stop(now + 0.22);

    // Metallic clank overtones
    [540, 810, 1290].forEach((f) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'square';
      o.frequency.setValueAtTime(f, now);
      o.frequency.exponentialRampToValueAtTime(f * 0.72, now + 0.11);
      g.gain.setValueAtTime(0.055, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      o.connect(g);
      g.connect(out);
      o.start(now);
      o.stop(now + 0.13);
    });

    this.triggerNoiseBurst(0.08, 'highpass', 1800, 700, 0.16, 1.5);
  }

  public playSubDrop(): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode();
    if (!ctx || !out) return;
    const now = ctx.currentTime;

    const sub = ctx.createOscillator();
    const g = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(135, now);
    sub.frequency.exponentialRampToValueAtTime(28, now + 0.65);
    g.gain.setValueAtTime(0.42, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.7);
    sub.connect(g);
    g.connect(out);
    sub.start(now);
    sub.stop(now + 0.72);

    this.triggerNoiseBurst(0.45, 'lowpass', 900, 120, 0.18, 1.2);
  }

  public setTetherHum(tension: number): void {
    const clamped = Math.max(0, Math.min(1, tension));
    if (clamped < 0.08) {
      if (this.tetherLoop && this.ctx) {
        this.tetherLoop.gain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.08);
      }
      return;
    }

    const loop = this.ensureLoop('tether', 'sawtooth', 'triangle', 75, 112);
    if (!loop || !this.ctx) return;
    const now = this.ctx.currentTime;
    loop.oscA.frequency.setTargetAtTime(68 + clamped * 110, now, 0.05);
    loop.oscB.frequency.setTargetAtTime(102 + clamped * 165, now, 0.05);
    loop.filter.frequency.setTargetAtTime(220 + clamped * 1600, now, 0.05);
    loop.gain.gain.setTargetAtTime(clamped * 0.13, now, 0.06);
  }

  // ==================== RADAR NAVIGATOR ====================

  public setEngineHum(speedNorm: number): void {
    const clamped = Math.max(0, Math.min(1, speedNorm));
    const loop = this.ensureLoop('engine', 'sine', 'triangle', 52, 104);
    if (!loop || !this.ctx) return;
    const now = this.ctx.currentTime;
    loop.oscA.frequency.setTargetAtTime(48 + clamped * 38, now, 0.08);
    loop.oscB.frequency.setTargetAtTime(96 + clamped * 76, now, 0.08);
    loop.filter.frequency.setTargetAtTime(160 + clamped * 280, now, 0.08);
    loop.gain.gain.setTargetAtTime(0.045 + clamped * 0.065, now, 0.08);
  }

  public playSonarPing(): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode();
    if (!ctx || !out) return;
    const now = ctx.currentTime;

    // Rich submarine sonar ping + 3 decaying reverb echoes
    const taps = [
      { delay: 0, gain: 0.24, pan: 0 },
      { delay: 0.28, gain: 0.1, pan: -0.35 },
      { delay: 0.56, gain: 0.045, pan: 0.35 },
      { delay: 0.85, gain: 0.02, pan: -0.15 },
    ];

    for (const tap of taps) {
      const tapOut = this.getOutputNode(tap.pan);
      if (!tapOut) continue;
      const t0 = now + tap.delay;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1180, t0);
      osc.frequency.exponentialRampToValueAtTime(1150, t0 + 0.55);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(tap.gain, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.65);
      osc.connect(g);
      g.connect(tapOut);
      osc.start(t0);
      osc.stop(t0 + 0.68);
    }
  }

  public playHullCrash(): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode();
    if (!ctx || !out) return;
    const now = ctx.currentTime;

    // Deep sub hull thud
    const sub = ctx.createOscillator();
    const g = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(110, now);
    sub.frequency.exponentialRampToValueAtTime(32, now + 0.35);
    g.gain.setValueAtTime(0.42, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    sub.connect(g);
    g.connect(out);
    sub.start(now);
    sub.stop(now + 0.4);

    // Metallic scrape + crunch
    this.triggerNoiseBurst(0.28, 'bandpass', 1400, 260, 0.28, 2.5);
    this.triggerNoiseBurst(0.18, 'highpass', 2200, 800, 0.14, 1.2, 0.2);
  }

  // ==================== FRAGILE EXPRESS ====================

  public playWoodRumble(intensity = 0.5): void {
    const clamped = Math.max(0.15, Math.min(1, intensity));
    this.triggerNoiseBurst(0.11, 'lowpass', 240, 90, 0.14 * clamped, 1.4);
  }

  public playCargoShatter(): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode();
    if (!ctx || !out) return;
    const now = ctx.currentTime;

    // Heavy low impact
    const sub = ctx.createOscillator();
    const sg = ctx.createGain();
    sub.type = 'triangle';
    sub.frequency.setValueAtTime(125, now);
    sub.frequency.exponentialRampToValueAtTime(38, now + 0.28);
    sg.gain.setValueAtTime(0.32, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    sub.connect(sg);
    sg.connect(out);
    sub.start(now);
    sub.stop(now + 0.34);

    // Ceramic / glass clatter shards
    const shardFreqs = [1650, 2180, 2890, 3420, 1940];
    shardFreqs.forEach((f, idx) => {
      const t0 = now + idx * 0.028;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'triangle';
      o.frequency.setValueAtTime(f, t0);
      o.frequency.exponentialRampToValueAtTime(f * 0.65, t0 + 0.14);
      g.gain.setValueAtTime(0.08, t0);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.16);
      o.connect(g);
      g.connect(out);
      o.start(t0);
      o.stop(t0 + 0.18);
    });

    this.triggerNoiseBurst(0.24, 'highpass', 2800, 900, 0.22, 1.4);
  }

  public playStageFanfare(): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode();
    if (!ctx || !out) return;
    const now = ctx.currentTime;

    const melody = [523.25, 659.25, 783.99, 1046.5];
    melody.forEach((freq, idx) => {
      const t0 = now + idx * 0.09;
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      filter.type = 'lowpass';
      filter.frequency.value = 2400;
      osc.frequency.setValueAtTime(freq, t0);
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.11, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + (idx === 3 ? 0.55 : 0.22));
      osc.connect(filter);
      filter.connect(g);
      g.connect(out);
      osc.start(t0);
      osc.stop(t0 + (idx === 3 ? 0.58 : 0.25));
    });
  }

  // ==================== ORBIT DEFENSE ====================

  public setTractorHum(active: boolean, charge = 0): void {
    if (!active) {
      if (this.tractorLoop && this.ctx) {
        this.tractorLoop.gain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.06);
      }
      return;
    }

    const loop = this.ensureLoop('tractor', 'sawtooth', 'sine', 92, 184);
    if (!loop || !this.ctx) return;
    const now = this.ctx.currentTime;
    const c = Math.max(0, Math.min(1, charge));
    loop.oscA.frequency.setTargetAtTime(88 + c * 95, now, 0.05);
    loop.oscB.frequency.setTargetAtTime(178 + c * 195, now, 0.05);
    loop.filter.frequency.setTargetAtTime(340 + c * 1800, now, 0.05);
    loop.gain.gain.setTargetAtTime(0.1 + c * 0.09, now, 0.05);
  }

  public playPlasmaLaunch(): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode();
    if (!ctx || !out) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.22);
    g.gain.setValueAtTime(0.32, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.25);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2200, now);
    filter.frequency.exponentialRampToValueAtTime(220, now + 0.24);

    osc.connect(filter);
    filter.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.26);

    this.triggerNoiseBurst(0.16, 'bandpass', 2400, 420, 0.22, 1.5);
  }

  public playMeteorExplosion(isBoss = false): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode();
    if (!ctx || !out) return;
    const now = ctx.currentTime;

    const dur = isBoss ? 0.85 : 0.45;
    const sub = ctx.createOscillator();
    const g = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(isBoss ? 105 : 120, now);
    sub.frequency.exponentialRampToValueAtTime(22, now + dur);
    g.gain.setValueAtTime(isBoss ? 0.55 : 0.38, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur + 0.05);
    sub.connect(g);
    g.connect(out);
    sub.start(now);
    sub.stop(now + dur + 0.08);

    this.triggerNoiseBurst(dur, 'lowpass', isBoss ? 1200 : 950, 90, isBoss ? 0.36 : 0.24, 1.0);
  }

  // ==================== TURBO BALL & AIR HOCKEY ====================

  public setBoostHum(active: boolean): void {
    if (!active) {
      if (this.boostLoop && this.ctx) {
        this.boostLoop.gain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.05);
      }
      return;
    }
    const loop = this.ensureLoop('boost', 'sawtooth', 'triangle', 135, 270);
    if (!loop || !this.ctx) return;
    const now = this.ctx.currentTime;
    loop.oscA.frequency.setTargetAtTime(145, now, 0.04);
    loop.oscB.frequency.setTargetAtTime(295, now, 0.04);
    loop.filter.frequency.setTargetAtTime(1400, now, 0.04);
    loop.gain.gain.setTargetAtTime(0.14, now, 0.04);
  }

  public setCarEngine(speedRatio: number, active: boolean, throttleActive = false, boosting = false): void {
    const k = Math.max(0, Math.min(1, speedRatio));
    if (!active) {
      if (this.carEngineLoop && this.ctx) {
        this.carEngineLoop.gain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.08);
      }
      return;
    }
    const loop = this.ensureLoop('carEngine', 'sawtooth', 'triangle', 58, 116);
    if (!loop || !this.ctx) return;
    const now = this.ctx.currentTime;

    // 4-gear simulated RPM curve for truly dynamic engine pitch & rumble
    const scaled = k * 3.6;
    const gear = Math.min(3, Math.floor(scaled));
    const gearFrac = scaled - gear;
    const rpm = Math.min(1.15, 0.22 + gearFrac * 0.68 + gear * 0.09 + (throttleActive ? 0.14 : 0) + (boosting ? 0.22 : 0));

    const baseFreq = 46 + rpm * 128;
    loop.oscA.frequency.setTargetAtTime(baseFreq, now, 0.04);
    loop.oscB.frequency.setTargetAtTime(baseFreq * 1.98, now, 0.04);
    loop.filter.frequency.setTargetAtTime(220 + rpm * 1250 + (boosting ? 450 : 0), now, 0.05);
    loop.gain.gain.setTargetAtTime(0.04 + rpm * 0.095 + (throttleActive ? 0.025 : 0), now, 0.05);
  }

  public playTireDrift(): void {
    this.triggerNoiseBurst(0.18, 'bandpass', 2400, 1750, 0.14, 4.5);
  }

  public playBoostBurst(): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode();
    if (ctx && out) {
      const now = ctx.currentTime;
      const sub = ctx.createOscillator();
      const g = ctx.createGain();
      sub.type = 'sawtooth';
      sub.frequency.setValueAtTime(95, now);
      sub.frequency.exponentialRampToValueAtTime(210, now + 0.14);
      sub.frequency.exponentialRampToValueAtTime(60, now + 0.28);
      g.gain.setValueAtTime(0.22, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      sub.connect(g);
      g.connect(out);
      sub.start(now);
      sub.stop(now + 0.3);
    }
    this.triggerNoiseBurst(0.28, 'bandpass', 2100, 580, 0.3, 1.2);
  }

  public playBallKick(intensity = 0.7): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode();
    if (!ctx || !out) return;
    const now = ctx.currentTime;
    const k = Math.max(0.25, Math.min(1, intensity));

    // Deep punchy stadium kick sub-thump
    const sub = ctx.createOscillator();
    const g = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(190 * (0.88 + k * 0.3), now);
    sub.frequency.exponentialRampToValueAtTime(36, now + 0.22);
    g.gain.setValueAtTime(0.46 * k, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    sub.connect(g);
    g.connect(out);
    sub.start(now);
    sub.stop(now + 0.26);

    // Metallic snap layer
    const snap = ctx.createOscillator();
    const sg = ctx.createGain();
    snap.type = 'triangle';
    snap.frequency.setValueAtTime(420, now);
    snap.frequency.exponentialRampToValueAtTime(110, now + 0.08);
    sg.gain.setValueAtTime(0.22 * k, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    snap.connect(sg);
    sg.connect(out);
    snap.start(now);
    snap.stop(now + 0.1);

    this.triggerNoiseBurst(0.11, 'bandpass', 1100, 280, 0.24 * k, 1.3);
  }

  public playGoalExplosion(): void {
    this.playMeteorExplosion(true);
    this.playStageFanfare();
  }

  public playPuckHit(intensity = 0.7, pan = 0): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode(pan);
    if (!ctx || !out) return;
    const now = ctx.currentTime;
    const k = Math.max(0.2, Math.min(1, intensity));

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(820 + k * 420, now);
    osc.frequency.exponentialRampToValueAtTime(240, now + 0.065);
    g.gain.setValueAtTime(0.26 * k, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.08);

    this.triggerNoiseBurst(0.035, 'highpass', 2600, 1400, 0.14 * k, 1.8, pan);
  }

  public playPowerUp(): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode();
    if (!ctx || !out) return;
    const now = ctx.currentTime;

    [587.33, 880.0, 1174.66, 1760.0].forEach((freq, idx) => {
      const t0 = now + idx * 0.045;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'triangle';
      o.frequency.setValueAtTime(freq, t0);
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.14, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.28);
      o.connect(g);
      g.connect(out);
      o.start(t0);
      o.stop(t0 + 0.3);
    });
  }

  // ==================== NEON SWARM OVERHAUL SFX ====================

  public playSwarmHit(): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode((Math.random() - 0.5) * 0.3);
    if (!ctx || !out) return;
    const now = ctx.currentTime;
    const pitch = 0.86 + Math.random() * 0.28;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(210 * pitch, now);
    osc.frequency.exponentialRampToValueAtTime(62, now + 0.065);
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.08);

    this.triggerNoiseBurst(0.035, 'bandpass', 1800 * pitch, 700, 0.12, 1.8);
  }

  public playSwarmPop(isBig = false): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode((Math.random() - 0.5) * 0.35);
    if (!ctx || !out) return;
    const now = ctx.currentTime;

    const sub = ctx.createOscillator();
    const g = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(isBig ? 135 : 120, now);
    sub.frequency.exponentialRampToValueAtTime(isBig ? 28 : 38, now + (isBig ? 0.32 : 0.16));
    g.gain.setValueAtTime(isBig ? 0.44 : 0.3, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + (isBig ? 0.36 : 0.18));
    sub.connect(g);
    g.connect(out);
    sub.start(now);
    sub.stop(now + (isBig ? 0.38 : 0.2));

    this.triggerNoiseBurst(isBig ? 0.22 : 0.09, 'highpass', 1600, 480, isBig ? 0.22 : 0.14, 1.3);
  }

  public playSwarmBlaster(): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode();
    if (!ctx || !out) return;
    const now = ctx.currentTime;
    const pitch = 0.92 + Math.random() * 0.18;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(860 * pitch, now);
    osc.frequency.exponentialRampToValueAtTime(210 * pitch, now + 0.085);
    g.gain.setValueAtTime(0.14, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  public playSwarmBladeSlice(): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode();
    if (!ctx || !out) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(620, now);
    osc.frequency.exponentialRampToValueAtTime(1420, now + 0.05);
    osc.frequency.exponentialRampToValueAtTime(340, now + 0.11);
    g.gain.setValueAtTime(0.16, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.13);
    this.triggerNoiseBurst(0.07, 'highpass', 2400, 1400, 0.12, 2.0);
  }

  public playSwarmLightning(): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode();
    if (!ctx || !out) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(1650, now);
    osc.frequency.exponentialRampToValueAtTime(180, now + 0.16);
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.19);
    this.triggerNoiseBurst(0.14, 'bandpass', 3600, 900, 0.24, 2.4);
  }

  public playSwarmDroneShot(): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode();
    if (!ctx || !out) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1320, now);
    osc.frequency.exponentialRampToValueAtTime(480, now + 0.065);
    g.gain.setValueAtTime(0.13, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  public playXpPling(streak: number): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode((Math.random() - 0.5) * 0.2);
    if (!ctx || !out) return;
    const now = ctx.currentTime;
    const step = Math.min(18, Math.max(0, streak));
    const freq = 620 * Math.pow(1.055, step);

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 1.18, now + 0.09);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.14, now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.15);
  }

  public playBossHorn(): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode();
    if (!ctx || !out) return;
    const now = ctx.currentTime;

    [55, 55.9, 110.5].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(180, now);
      filter.frequency.exponentialRampToValueAtTime(980, now + 0.35);
      filter.frequency.exponentialRampToValueAtTime(240, now + 1.25);

      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.linearRampToValueAtTime(freq * 0.94, now + 1.25);

      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(idx === 2 ? 0.12 : 0.2, now + 0.12);
      g.gain.exponentialRampToValueAtTime(0.001, now + 1.3);

      osc.connect(filter);
      filter.connect(g);
      g.connect(out);
      osc.start(now);
      osc.stop(now + 1.35);
    });
  }

  public playBossKillBoom(): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode();
    if (!ctx || !out) return;
    const now = ctx.currentTime;

    const sub = ctx.createOscillator();
    const g = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(112, now);
    sub.frequency.exponentialRampToValueAtTime(20, now + 1.05);
    g.gain.setValueAtTime(0.62, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 1.12);
    sub.connect(g);
    g.connect(out);
    sub.start(now);
    sub.stop(now + 1.15);

    this.triggerNoiseBurst(0.95, 'lowpass', 1400, 75, 0.42, 1.0);
  }

  public playDashShockwave(): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode();
    if (!ctx || !out) return;
    const now = ctx.currentTime;

    const sub = ctx.createOscillator();
    const g = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(175, now);
    sub.frequency.exponentialRampToValueAtTime(48, now + 0.16);
    g.gain.setValueAtTime(0.32, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    sub.connect(g);
    g.connect(out);
    sub.start(now);
    sub.stop(now + 0.2);

    this.triggerNoiseBurst(0.18, 'bandpass', 2200, 520, 0.22, 1.5);
  }

  // ==================== VAULT RAIDERS RPG SFX ====================

  public playSwordSwing(): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode();
    if (!ctx || !out) return;
    const now = ctx.currentTime;

    this.triggerNoiseBurst(0.19, 'bandpass', 1800, 340, 0.28, 1.4);

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(320, now);
    osc.frequency.exponentialRampToValueAtTime(95, now + 0.16);
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  public playShieldBlock(): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode();
    if (!ctx || !out) return;
    const now = ctx.currentTime;

    const sub = ctx.createOscillator();
    const g = ctx.createGain();
    sub.type = 'triangle';
    sub.frequency.setValueAtTime(220, now);
    sub.frequency.exponentialRampToValueAtTime(58, now + 0.15);
    g.gain.setValueAtTime(0.32, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
    sub.connect(g);
    g.connect(out);
    sub.start(now);
    sub.stop(now + 0.18);

    const ring = ctx.createOscillator();
    const rg = ctx.createGain();
    ring.type = 'sine';
    ring.frequency.setValueAtTime(980, now);
    ring.frequency.exponentialRampToValueAtTime(640, now + 0.22);
    rg.gain.setValueAtTime(0.16, now);
    rg.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    ring.connect(rg);
    rg.connect(out);
    ring.start(now);
    ring.stop(now + 0.25);
  }

  public playRifleShot(): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode();
    if (!ctx || !out) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(760 + (Math.random() - 0.5) * 90, now);
    osc.frequency.exponentialRampToValueAtTime(140, now + 0.085);
    g.gain.setValueAtTime(0.2, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.1);

    this.triggerNoiseBurst(0.06, 'highpass', 2400, 1100, 0.14, 1.0);
  }

  public playReload(): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode();
    if (!ctx || !out) return;
    const now = ctx.currentTime;

    const notes = [420, 620, 880];
    notes.forEach((f, idx) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'triangle';
      const t = now + idx * 0.09;
      o.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.14, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
      o.connect(g);
      g.connect(out);
      o.start(t);
      o.stop(t + 0.09);
    });
  }

  public playHealBeam(): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode();
    if (!ctx || !out) return;
    const now = ctx.currentTime;

    [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      const t = now + i * 0.045;
      o.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.11, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
      o.connect(g);
      g.connect(out);
      o.start(t);
      o.stop(t + 0.27);
    });
  }

  public playForgeUpgrade(): void {
    const ctx = this.ensureContext();
    const out = this.getOutputNode();
    if (!ctx || !out) return;
    const now = ctx.currentTime;

    // Metallic anvil clang
    const clang = ctx.createOscillator();
    const cg = ctx.createGain();
    clang.type = 'square';
    clang.frequency.setValueAtTime(1180, now);
    clang.frequency.exponentialRampToValueAtTime(740, now + 0.28);
    cg.gain.setValueAtTime(0.22, now);
    cg.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    clang.connect(cg);
    cg.connect(out);
    clang.start(now);
    clang.stop(now + 0.32);

    // Rising arcane shimmer
    [587.3, 880, 1174.6].forEach((f, idx) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'triangle';
      const t = now + 0.1 + idx * 0.07;
      o.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.16, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
      o.connect(g);
      g.connect(out);
      o.start(t);
      o.stop(t + 0.34);
    });
  }

  // ==================== LOOP MANAGEMENT ====================

  private ensureLoop(
    slot: 'tether' | 'engine' | 'tractor' | 'boost' | 'carEngine',
    typeA: OscillatorType,
    typeB: OscillatorType,
    freqA: number,
    freqB: number
  ): ContinuousLoop | null {
    const existing =
      slot === 'tether'
        ? this.tetherLoop
        : slot === 'engine'
          ? this.engineLoop
          : slot === 'tractor'
            ? this.tractorLoop
            : slot === 'boost'
              ? this.boostLoop
              : this.carEngineLoop;
    if (existing) return existing;

    const ctx = this.ensureContext();
    if (!ctx || !this.compressor) return null;

    const oscA = ctx.createOscillator();
    const oscB = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    oscA.type = typeA;
    oscB.type = typeB;
    oscA.frequency.value = freqA;
    oscB.frequency.value = freqB;

    filter.type = 'lowpass';
    filter.frequency.value = 320;
    filter.Q.value = 2.2;

    gain.gain.value = 0.0001;

    oscA.connect(filter);
    oscB.connect(filter);
    filter.connect(gain);
    gain.connect(this.compressor);

    oscA.start();
    oscB.start();

    const created: ContinuousLoop = { oscA, oscB, filter, gain };
    if (slot === 'tether') this.tetherLoop = created;
    else if (slot === 'engine') this.engineLoop = created;
    else if (slot === 'tractor') this.tractorLoop = created;
    else if (slot === 'boost') this.boostLoop = created;
    else this.carEngineLoop = created;
    return created;
  }

  public stopAllLoops(): void {
    const kill = (loop: ContinuousLoop | null) => {
      if (!loop) return;
      try {
        loop.oscA.stop();
        loop.oscB.stop();
        loop.oscA.disconnect();
        loop.oscB.disconnect();
        loop.filter.disconnect();
        loop.gain.disconnect();
      } catch {
        // ignore
      }
    };
    kill(this.tetherLoop);
    kill(this.engineLoop);
    kill(this.tractorLoop);
    kill(this.boostLoop);
    kill(this.carEngineLoop);
    this.tetherLoop = null;
    this.engineLoop = null;
    this.tractorLoop = null;
    this.boostLoop = null;
    this.carEngineLoop = null;
  }

  public destroy(): void {
    this.stopAllLoops();
    this.stopMusicSequencer();
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointerdown', this.boundUnlockAudio);
      window.removeEventListener('keydown', this.boundUnlockAudio);
    }
    if (this.batchFlushRaf !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(this.batchFlushRaf);
      this.batchFlushRaf = null;
    }
    this.pendingBatch = [];
    this.pendingKeys.clear();
    this.unsubBridgePacket?.();
    this.unsubBridgePacket = null;
    this.bridge = null;
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.listeners.clear();
  }
}

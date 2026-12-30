import Peer, { DataConnection, MediaConnection } from "peerjs";
import type { GamePacket } from "../types/games";
import {
  AudioProcessingSettings,
  ControlMessage,
  MediaCallKind,
  ParticipantState,
  RoomStatus,
  RosterEntry,
  ScreenShareConfig,
  SoundboardClip,
  VIDEO_QUALITY_PRESETS,
  VideoQualityPreset,
  WebcamBackgroundSettings,
  createEmptyStats,
} from "../types/rtc";
import {
  AudioLevelMeter,
  VoiceGatePipeline,
  applyWebcamConstraints,
  captureMicrophone,
  captureScreen,
  captureWebcam,
  getSharedAudioContext,
} from "./audioEngine";
import { WebcamBackgroundProcessor } from "./backgroundProcessor";
import { soundManager } from "./soundManager";
import {
  RTC_CONFIG,
  StatsAccumulator,
  applyReceiverLowLatency,
  applySenderParameters,
  collectPeerDiagnostics,
  mungeSdp,
} from "./webrtc";

export interface RoomSnapshot {
  status: RoomStatus;
  participants: ParticipantState[];
  selfPeerId: string | null;
  micWarning: string | null;
}

type SnapshotListener = (snapshot: RoomSnapshot) => void;
type SoundboardListener = (event: {
  senderName: string;
  clipId: string;
  label: string;
  customAudioDataUrl?: string;
}) => void;
type GamePacketListener = (fromPeerId: string, packet: GamePacket) => void;
type ArcadePacketListener = (fromPeerId: string, payload: unknown) => void;

interface RemotePeerRecord {
  peerId: string;
  userId?: string;
  displayName: string;
  isHost: boolean;
  isMuted: boolean;
  isDeafened: boolean;
  hasWebcam: boolean;
  hasScreen: boolean;
  localVolume: number;
  localMuted: boolean;
  isSpeaking: boolean;
  audioLevel: number;
  dataConn: DataConnection | null;
  audioCall: MediaConnection | null;
  incomingWebcamCall: MediaConnection | null;
  outgoingWebcamCall: MediaConnection | null;
  incomingScreenCall: MediaConnection | null;
  outgoingScreenCall: MediaConnection | null;
  audioStream: MediaStream | null;
  webcamStream: MediaStream | null;
  screenStream: MediaStream | null;
  statsAcc: StatsAccumulator;
  fallbackRttMs: number | null;
  stats: ReturnType<typeof createEmptyStats>;
  createdAt: number;
  audioCallStartedAt: number;
  webcamCallStartedAt: number;
  screenCallStartedAt: number;
}

export function slugifyRoomName(raw: string): string {
  const normalized = raw
    .trim()
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return normalized.slice(0, 36) || "lobby";
}

function randomToken(len = 6): string {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  const arr = new Uint8Array(len);
  crypto.getRandomValues(arr);
  for (let i = 0; i < len; i++) {
    out += chars[arr[i] % chars.length];
  }
  return out;
}

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function createSilentAudioStream(): MediaStream {
  const ctx = getSharedAudioContext();
  const dest = ctx.createMediaStreamDestination();
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  gain.gain.value = 0;
  osc.connect(gain);
  gain.connect(dest);
  osc.start();
  return dest.stream;
}

export class TafelRoomManager {
  private listeners = new Set<SnapshotListener>();
  private soundboardListeners = new Set<SoundboardListener>();
  private gamePacketListeners = new Set<GamePacketListener>();
  private arcadePacketListeners = new Set<ArcadePacketListener>();

  private peer: Peer | null = null;
  private beaconPeer: Peer | null = null;
  private beaconTimer: number | null = null;

  private status: RoomStatus = {
    phase: "idle",
    roomName: "",
    roomSlug: "",
    selfPeerId: null,
    isHost: false,
    message: "Bereit zum Verbinden",
  };

  private selfUserId = "";
  private displayName = "Gast";
  private isMuted = false;
  private isDeafened = false;
  private selfSpeaking = false;
  private selfAudioLevel = 0;
  private micWarning: string | null = null;

  private selectedMicId = "default";
  private selectedCamId = "default";
  private audioProcessing: AudioProcessingSettings = {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
  };
  private voiceGateThresholdDb = -60;
  private webcamQuality: VideoQualityPreset = "1080p30";
  private screenConfig: ScreenShareConfig = {
    resolution: "source",
    fps: 60,
    bitrateMbps: 10,
  };
  private webcamBackground: WebcamBackgroundSettings = {
    mode: "off",
    customImageDataUrl: null,
  };
  private portraitFaceTrack = false;

  private rawLocalAudioStream: MediaStream | null = null;
  private voiceGate: VoiceGatePipeline | null = null;
  private localAudioStream: MediaStream | null = null;
  private rawLocalWebcamStream: MediaStream | null = null;
  private bgProcessor: WebcamBackgroundProcessor | null = null;
  private localWebcamStream: MediaStream | null = null;
  private localScreenStream: MediaStream | null = null;
  private localLevelMeter: AudioLevelMeter | null = null;

  private remotes = new Map<string, RemotePeerRecord>();
  private authorizedPeerIds = new Set<string>();
  private roomIdHash = "";
  private roomAuthToken = "";
  private statsInterval: number | null = null;
  private pingInterval: number | null = null;
  private meterInterval: number | null = null;
  private destroyed = false;

  subscribe(listener: SnapshotListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  onSoundboard(listener: SoundboardListener): () => void {
    this.soundboardListeners.add(listener);
    return () => {
      this.soundboardListeners.delete(listener);
    };
  }

  onGamePacket(listener: GamePacketListener): () => void {
    this.gamePacketListeners.add(listener);
    return () => {
      this.gamePacketListeners.delete(listener);
    };
  }

  onArcadePacket(listener: ArcadePacketListener): () => void {
    this.arcadePacketListeners.add(listener);
    return () => {
      this.arcadePacketListeners.delete(listener);
    };
  }

  sendArcadePacket(payload: unknown): void {
    const wrapped = { __tafelArcade: true, payload };
    const pktType =
      payload && typeof payload === "object"
        ? (payload as { type?: unknown }).type
        : undefined;
    const isDroppablePositionTick =
      typeof pktType === "string" &&
      (pktType.endsWith("_STATE") ||
        pktType.endsWith("_INPUT") ||
        pktType === "LOBBY_AVATAR_STATE");

    for (const r of this.remotes.values()) {
      if (r.peerId === this.status.selfPeerId) continue;
      if (!r.dataConn?.open) continue;

      // Prevent WebRTC SCTP buffer buildup & rubberbanding during long sessions
      if (isDroppablePositionTick) {
        const dc = (r.dataConn as unknown as { dataChannel?: RTCDataChannel }).dataChannel;
        if (dc && dc.bufferedAmount > 65536) {
          continue;
        }
      }

      try {
        r.dataConn.send(wrapped);
      } catch {
        // ignore closed race
      }
    }
  }

  sendGamePacket(packet: GamePacket, targetPeerId?: string): void {
    const msg: ControlMessage = { type: "game-packet", packet };
    if (targetPeerId) {
      const target = this.remotes.get(targetPeerId);
      if (target?.dataConn?.open) {
        this.sendControl(target.dataConn, msg);
      }
      return;
    }
    this.broadcastControl(msg);
  }

  triggerSoundboard(clip: SoundboardClip): void {
    const payload = {
      senderName: this.displayName,
      clipId: clip.id,
      label: clip.label,
      customAudioDataUrl: clip.audioDataUrl,
    };
    this.broadcastControl({
      type: "soundboard",
      ...payload,
    });
    this.soundboardListeners.forEach((fn) => fn(payload));
  }

  private emit(): void {
    const snap = this.getSnapshot();
    this.listeners.forEach((fn) => fn(snap));
  }

  getSnapshot(): RoomSnapshot {
    const participants: ParticipantState[] = [];

    if (this.status.selfPeerId) {
      participants.push({
        peerId: this.status.selfPeerId,
        userId: this.selfUserId || undefined,
        displayName: this.displayName,
        isSelf: true,
        isHost: this.status.isHost,
        isMuted: this.isMuted,
        isDeafened: this.isDeafened,
        isSpeaking: !this.isMuted && this.selfSpeaking,
        audioLevel: this.isMuted ? 0 : this.selfAudioLevel,
        localVolume: 100,
        localMuted: false,
        hasWebcam: Boolean(this.localWebcamStream),
        hasScreen: Boolean(this.localScreenStream),
        audioStream: this.localAudioStream,
        webcamStream: this.localWebcamStream,
        screenStream: this.localScreenStream,
        stats: {
          pingMs: 0,
          connectionType: "lan",
          audioBitrateKbps: this.isMuted ? 0 : 256,
          videoBitrateKbps: this.localWebcamStream
            ? Math.round(VIDEO_QUALITY_PRESETS[this.webcamQuality].bitrateBps / 1000)
            : 0,
          packetLossPct: 0,
          opusStereo: true,
        },
      });
    }

    for (const r of this.remotes.values()) {
      participants.push({
        peerId: r.peerId,
        userId: r.userId,
        displayName: r.displayName,
        isSelf: false,
        isHost: r.isHost,
        isMuted: r.isMuted,
        isDeafened: r.isDeafened,
        isSpeaking: !r.isMuted && !r.localMuted && r.isSpeaking,
        audioLevel: r.isMuted || r.localMuted ? 0 : r.audioLevel,
        localVolume: r.localVolume,
        localMuted: r.localMuted,
        hasWebcam: r.hasWebcam || Boolean(r.webcamStream),
        hasScreen: r.hasScreen || Boolean(r.screenStream),
        audioStream: r.audioStream,
        webcamStream: r.webcamStream,
        screenStream: r.screenStream,
        stats: r.stats,
      });
    }

    return {
      status: { ...this.status },
      participants,
      selfPeerId: this.status.selfPeerId,
      micWarning: this.micWarning,
    };
  }

  setRemoteSpeaking(peerId: string, isSpeaking: boolean, audioLevel: number): void {
    const remote = this.remotes.get(peerId);
    if (!remote) return;
    if (
      remote.isSpeaking !== isSpeaking ||
      Math.abs(remote.audioLevel - audioLevel) > 0.08
    ) {
      remote.isSpeaking = isSpeaking;
      remote.audioLevel = audioLevel;
      this.emit();
    }
  }

  setRemoteVolume(peerId: string, volume: number): void {
    const remote = this.remotes.get(peerId);
    if (!remote) return;
    remote.localVolume = Math.max(0, Math.min(200, Math.round(volume)));
    this.emit();
  }

  toggleRemoteLocalMute(peerId: string): void {
    const remote = this.remotes.get(peerId);
    if (!remote) return;
    remote.localMuted = !remote.localMuted;
    this.emit();
  }

  private getHostId(slug: string, hash = this.roomIdHash): string {
    return `tafelvoice-r2-${slug}-${hash}-host`;
  }

  private getSelfRosterEntry(): RosterEntry {
    return {
      peerId: this.status.selfPeerId || "",
      userId: this.selfUserId || undefined,
      displayName: this.displayName,
      isHost: this.status.isHost,
      isMuted: this.isMuted,
      isDeafened: this.isDeafened,
      hasWebcam: Boolean(this.localWebcamStream),
      hasScreen: Boolean(this.localScreenStream),
    };
  }

  private getFullRoster(): RosterEntry[] {
    const list: RosterEntry[] = [];
    if (this.status.selfPeerId) {
      list.push(this.getSelfRosterEntry());
    }
    for (const r of this.remotes.values()) {
      list.push({
        peerId: r.peerId,
        userId: r.userId,
        displayName: r.displayName,
        isHost: r.isHost,
        isMuted: r.isMuted,
        isDeafened: r.isDeafened,
        hasWebcam: r.hasWebcam,
        hasScreen: r.hasScreen,
      });
    }
    return list;
  }

  async joinRoom(
    roomName: string,
    displayName: string,
    password: string,
    options?: {
      userId?: string;
      micId?: string;
      camId?: string;
      audioProcessing?: AudioProcessingSettings;
      voiceGateThresholdDb?: number;
      webcamQuality?: VideoQualityPreset;
      screenConfig?: ScreenShareConfig;
      webcamBackground?: WebcamBackgroundSettings;
      startMuted?: boolean;
    }
  ): Promise<void> {
    this.leaveRoom();
    this.destroyed = false;

    const cleanRoom = roomName.trim() || "Tafelschnulzen";
    const cleanName = displayName.trim() || "Teilnehmer";
    const cleanPassword = password.trim();
    if (!cleanPassword) {
      this.status = {
        phase: "error",
        roomName: cleanRoom,
        roomSlug: slugifyRoomName(cleanRoom),
        selfPeerId: null,
        isHost: false,
        message: "Bitte ein Raum-Passwort eingeben.",
      };
      this.emit();
      return;
    }

    const slug = slugifyRoomName(cleanRoom);
    const fullRoomHash = await sha256Hex(`tafelvoice:room:${slug}:${cleanPassword}`);
    const authToken = await sha256Hex(`tafelvoice:auth:${slug}:${cleanPassword}`);
    if (this.destroyed) return;

    this.roomIdHash = fullRoomHash.slice(0, 16);
    this.roomAuthToken = authToken;
    this.authorizedPeerIds.clear();

    this.selfUserId = options?.userId || "";
    this.displayName = cleanName;
    this.isMuted = Boolean(options?.startMuted);
    this.isDeafened = false;
    if (options?.micId) this.selectedMicId = options.micId;
    if (options?.camId) this.selectedCamId = options.camId;
    if (options?.audioProcessing) this.audioProcessing = { ...options.audioProcessing };
    if (typeof options?.voiceGateThresholdDb === "number") {
      this.voiceGateThresholdDb = options.voiceGateThresholdDb;
    }
    if (options?.webcamQuality) this.webcamQuality = options.webcamQuality;
    if (options?.screenConfig) this.screenConfig = { ...options.screenConfig };
    if (options?.webcamBackground) this.webcamBackground = { ...options.webcamBackground };

    this.status = {
      phase: "connecting",
      roomName: cleanRoom,
      roomSlug: slug,
      selfPeerId: null,
      isHost: false,
      message: "Initialisiere Studio-Audio (48 kHz Stereo)…",
    };
    this.emit();

    await this.initLocalAudio();

    if (this.destroyed) return;

    const hostId = this.getHostId(slug, this.roomIdHash);
    this.status.message = `Suche geschützten Raum „${cleanRoom}“ über PeerJS…`;
    this.emit();

    try {
      const hostResult = await this.tryOpenPeer(hostId);
      if (this.destroyed) {
        hostResult.peer?.destroy();
        return;
      }

      if (hostResult.ok && hostResult.peer) {
        // We claimed the room host ID!
        this.peer = hostResult.peer;
        this.status = {
          phase: "connected",
          roomName: cleanRoom,
          roomSlug: slug,
          selfPeerId: hostId,
          isHost: true,
          message: "Raum erstellt · Passwortschutz aktiv",
        };
        this.attachPeerHandlers(this.peer);
        this.startBackgroundLoops();
        this.emit();
        return;
      }

      if (hostResult.reason === "unavailable-id") {
        // Host already exists — join as regular mesh participant!
        const clientId = `tafelvoice-r2-${slug}-${this.roomIdHash}-u-${randomToken(6)}`;
        this.status.message = `Raum gefunden · Prüfe Passwort für „${cleanRoom}“…`;
        this.emit();

        const clientResult = await this.tryOpenPeer(clientId);
        if (this.destroyed) {
          clientResult.peer?.destroy();
          return;
        }

        if (!clientResult.ok || !clientResult.peer) {
          throw new Error(clientResult.errorMessage || "PeerJS-Signaling nicht erreichbar");
        }

        this.peer = clientResult.peer;
        this.status = {
          phase: "connected",
          roomName: cleanRoom,
          roomSlug: slug,
          selfPeerId: clientId,
          isHost: false,
          message: "Verbunden · Synchronisiere Raum…",
        };
        this.attachPeerHandlers(this.peer);
        this.startBackgroundLoops();
        this.emit();

        this.connectToHostWithRetry(hostId, 0);
        return;
      }

      throw new Error(hostResult.errorMessage || "Verbindung zum PeerJS-Signaling fehlgeschlagen");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Unbekannter Verbindungsfehler";
      this.status = {
        phase: "error",
        roomName: cleanRoom,
        roomSlug: slug,
        selfPeerId: null,
        isHost: false,
        message: msg,
      };
      this.emit();
    }
  }

  private tryOpenPeer(
    id: string
  ): Promise<{ ok: boolean; peer?: Peer; reason?: string; errorMessage?: string }> {
    return new Promise((resolve) => {
      let settled = false;
      const peer = new Peer(id, {
        debug: 1,
        config: RTC_CONFIG,
      });

      const timeout = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        peer.destroy();
        resolve({
          ok: false,
          reason: "timeout",
          errorMessage: "Timeout beim Verbinden mit dem öffentlichen PeerJS-Server.",
        });
      }, 12000);

      peer.once("open", () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeout);
        resolve({ ok: true, peer });
      });

      peer.once("error", (err) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeout);
        const type = (err as { type?: string }).type || "unknown";
        peer.destroy();
        resolve({
          ok: false,
          reason: type,
          errorMessage: err.message || `PeerJS-Fehler (${type})`,
        });
      });
    });
  }

  private connectToHostWithRetry(hostId: string, attempt: number): void {
    if (this.destroyed || !this.peer || this.peer.destroyed) return;

    const conn = this.peer.connect(hostId, {
      reliable: true,
      metadata: { joiner: this.getSelfRosterEntry(), authToken: this.roomAuthToken },
    });

    let opened = false;
    const retryTimeout = window.setTimeout(() => {
      if (opened || this.destroyed) return;
      try {
        conn.close();
      } catch {
        // ignore
      }
      if (attempt < 3) {
        this.connectToHostWithRetry(hostId, attempt + 1);
      } else {
        this.status.message = "Raum-Host antwortet nicht · Warte auf Teilnehmer";
        this.emit();
      }
    }, 6000);

    conn.once("open", () => {
      opened = true;
      window.clearTimeout(retryTimeout);
      const record = this.ensureRemoteRecord({
        peerId: hostId,
        displayName: "Raum-Host",
        isHost: true,
        isMuted: false,
        isDeafened: false,
        hasWebcam: false,
        hasScreen: false,
      });
      this.bindDataConnection(record, conn);
      this.sendControl(conn, {
        type: "join",
        peer: this.getSelfRosterEntry(),
        authToken: this.roomAuthToken,
      });
      this.status.message = "Im Raum verbunden";
      this.emit();
    });

    conn.once("error", () => {
      if (!opened) {
        window.clearTimeout(retryTimeout);
        if (attempt < 3 && !this.destroyed) {
          window.setTimeout(() => this.connectToHostWithRetry(hostId, attempt + 1), 1500);
        }
      }
    });
  }

  private attachPeerHandlers(peer: Peer): void {
    peer.on("connection", (conn) => {
      if (this.destroyed) {
        conn.close();
        return;
      }

      const meta = conn.metadata as { joiner?: RosterEntry; authToken?: string } | undefined;

      // Verify password auth token on incoming connections before admitting peer to mesh
      if (meta?.authToken !== this.roomAuthToken) {
        const rejectConnection = () => {
          this.sendControl(conn, {
            type: "auth-error",
            reason: "Falsches Raum-Passwort",
          });
          window.setTimeout(() => {
            try {
              conn.close();
            } catch {
              // ignore
            }
          }, 120);
        };
        if (conn.open) {
          rejectConnection();
        } else {
          conn.once("open", rejectConnection);
        }
        return;
      }

      this.authorizedPeerIds.add(conn.peer);

      const metaJoiner = meta?.joiner;
      const record = this.ensureRemoteRecord(
        metaJoiner || {
          peerId: conn.peer,
          displayName: "Teilnehmer",
          isHost: conn.peer === this.getHostId(this.status.roomSlug),
          isMuted: false,
          isDeafened: false,
          hasWebcam: false,
          hasScreen: false,
        }
      );

      this.bindDataConnection(record, conn);
    });

    peer.on("call", (call) => {
      if (this.destroyed) {
        call.close();
        return;
      }
      if (this.status.isHost && !this.authorizedPeerIds.has(call.peer)) {
        call.close();
        return;
      }
      this.handleIncomingCall(call);
    });

    peer.on("disconnected", () => {
      if (!this.destroyed && this.peer && !this.peer.destroyed) {
        // Auto-reconnect signaling socket without dropping active WebRTC P2P calls!
        window.setTimeout(() => {
          if (!this.destroyed && this.peer && !this.peer.destroyed && this.peer.disconnected) {
            this.peer.reconnect();
          }
        }, 2000);
      }
    });

    peer.on("error", (err) => {
      const type = (err as { type?: string }).type;
      if (type === "peer-unavailable") {
        // A remote peer already disconnected before we dialed them; ignore gracefully
        return;
      }
      console.warn("[TafelVoice] Peer error:", err);
    });
  }

  private getWebcamMaxBps(): number {
    return VIDEO_QUALITY_PRESETS[this.webcamQuality].bitrateBps;
  }

  private getScreenMaxBps(): number {
    return this.screenConfig.bitrateMbps * 1_000_000;
  }

  private ensureRemoteRecord(entry: RosterEntry): RemotePeerRecord {
    // Evict stale ghost records when the same user rejoins with a new peerId!
    if (entry.userId) {
      const stalePeerIds: string[] = [];
      for (const existing of this.remotes.values()) {
        if (existing.userId === entry.userId && existing.peerId !== entry.peerId) {
          stalePeerIds.push(existing.peerId);
        }
      }
      for (const staleId of stalePeerIds) {
        this.removeRemotePeer(staleId);
        if (this.status.isHost) {
          this.broadcastControl({ type: "peer-left", peerId: staleId });
        }
      }
    }

    let record = this.remotes.get(entry.peerId);
    if (!record) {
      const now = Date.now();
      record = {
        peerId: entry.peerId,
        userId: entry.userId,
        displayName: entry.displayName || "Teilnehmer",
        isHost: entry.isHost,
        isMuted: entry.isMuted,
        isDeafened: entry.isDeafened,
        hasWebcam: entry.hasWebcam,
        hasScreen: entry.hasScreen,
        localVolume: 100,
        localMuted: false,
        isSpeaking: false,
        audioLevel: 0,
        dataConn: null,
        audioCall: null,
        incomingWebcamCall: null,
        outgoingWebcamCall: null,
        incomingScreenCall: null,
        outgoingScreenCall: null,
        audioStream: null,
        webcamStream: null,
        screenStream: null,
        statsAcc: { lastTs: 0, lastAudioBytes: 0, lastVideoBytes: 0 },
        fallbackRttMs: null,
        stats: createEmptyStats(),
        createdAt: now,
        audioCallStartedAt: 0,
        webcamCallStartedAt: 0,
        screenCallStartedAt: 0,
      };
      this.remotes.set(entry.peerId, record);
      if (this.status.phase === "connected") {
        soundManager.playUserJoined();
      }
    } else {
      if (entry.userId && !record.userId) {
        record.userId = entry.userId;
      }
      if (entry.displayName && entry.displayName !== "Teilnehmer" && entry.displayName !== "Raum-Host") {
        record.displayName = entry.displayName;
      }
      record.isHost = entry.isHost || record.isHost;
      record.isMuted = entry.isMuted;
      record.isDeafened = entry.isDeafened;
      record.hasWebcam = entry.hasWebcam;
      record.hasScreen = entry.hasScreen;
    }
    return record;
  }

  private bindDataConnection(record: RemotePeerRecord, conn: DataConnection): void {
    if (record.dataConn && record.dataConn !== conn && record.dataConn.open) {
      // Keep the already-open connection and close the redundant duplicate cleanly
      if (!conn.open) {
        try {
          conn.close();
        } catch {
          // ignore
        }
        return;
      }
      try {
        record.dataConn.close();
      } catch {
        // ignore
      }
    }

    record.dataConn = conn;

    const onOpen = () => {
      // Push our current state so the remote knows our name/mute immediately
      this.sendControl(conn, {
        type: "state-update",
        peerId: this.status.selfPeerId || "",
        displayName: this.displayName,
        isMuted: this.isMuted,
        isDeafened: this.isDeafened,
        hasWebcam: Boolean(this.localWebcamStream),
        hasScreen: Boolean(this.localScreenStream),
      });

      this.ensureAudioCallWith(record);
      this.pushActiveVideoStreamsTo(record);
      this.emit();
    };

    if (conn.open) {
      onOpen();
    } else {
      conn.once("open", onOpen);
    }

    conn.on("data", (raw) => {
      if (
        raw &&
        typeof raw === "object" &&
        (raw as { __tafelArcade?: unknown }).__tafelArcade === true
      ) {
        const payload = (raw as { payload?: unknown }).payload;
        this.arcadePacketListeners.forEach((fn) => fn(record.peerId, payload));
        return;
      }
      this.handleControlMessage(record.peerId, raw as ControlMessage);
    });

    conn.on("close", () => {
      if (record.dataConn === conn) {
        record.dataConn = null;
        this.removeRemotePeer(record.peerId);
      }
    });

    conn.on("error", () => {
      if (record.dataConn === conn && !conn.open) {
        record.dataConn = null;
      }
    });
  }

  private handleControlMessage(fromPeerId: string, msg: ControlMessage): void {
    if (!msg || typeof msg !== "object" || !("type" in msg)) return;

    switch (msg.type) {
      case "auth-error": {
        const reason = msg.reason || "Falsches Raum-Passwort";
        const roomName = this.status.roomName;
        const roomSlug = this.status.roomSlug;
        this.leaveRoom();
        this.status = {
          phase: "error",
          roomName,
          roomSlug,
          selfPeerId: null,
          isHost: false,
          message: reason,
        };
        this.emit();
        break;
      }

      case "join": {
        const existing = this.remotes.get(fromPeerId);
        if (msg.authToken !== this.roomAuthToken) {
          if (existing?.dataConn?.open) {
            this.sendControl(existing.dataConn, {
              type: "auth-error",
              reason: "Falsches Raum-Passwort",
            });
            const connToClose = existing.dataConn;
            window.setTimeout(() => {
              try {
                connToClose.close();
              } catch {
                // ignore
              }
            }, 120);
          }
          this.removeRemotePeer(fromPeerId);
          break;
        }

        this.authorizedPeerIds.add(msg.peer.peerId);
        const record = this.ensureRemoteRecord(msg.peer);
        // Send complete roster back to the joiner
        if (record.dataConn?.open) {
          this.sendControl(record.dataConn, {
            type: "roster",
            peers: this.getFullRoster(),
          });
        }
        // Broadcast new participant to all other mesh members
        for (const other of this.remotes.values()) {
          if (other.peerId !== record.peerId && other.dataConn?.open) {
            this.sendControl(other.dataConn, {
              type: "peer-joined",
              peer: msg.peer,
            });
          }
        }
        this.ensureAudioCallWith(record);
        this.pushActiveVideoStreamsTo(record);
        this.emit();
        break;
      }

      case "roster": {
        for (const entry of msg.peers) {
          if (!entry.peerId || entry.peerId === this.status.selfPeerId) continue;
          const record = this.ensureRemoteRecord(entry);
          this.connectMeshPeer(record);
        }
        this.status.message = `Verbunden (${this.remotes.size + 1} Teilnehmer)`;
        this.emit();
        break;
      }

      case "peer-joined": {
        if (!msg.peer.peerId || msg.peer.peerId === this.status.selfPeerId) return;
        const record = this.ensureRemoteRecord(msg.peer);
        this.connectMeshPeer(record);
        this.emit();
        break;
      }

      case "peer-left": {
        this.removeRemotePeer(msg.peerId);
        break;
      }

      case "state-update": {
        const record = this.remotes.get(fromPeerId);
        if (!record) return;
        record.displayName = msg.displayName || record.displayName;
        record.isMuted = msg.isMuted;
        record.isDeafened = msg.isDeafened;
        record.hasWebcam = msg.hasWebcam;
        record.hasScreen = msg.hasScreen;
        if (!msg.hasWebcam && record.webcamStream) {
          record.webcamStream = null;
          record.incomingWebcamCall?.close();
          record.incomingWebcamCall = null;
        }
        if (!msg.hasScreen && record.screenStream) {
          record.screenStream = null;
          record.incomingScreenCall?.close();
          record.incomingScreenCall = null;
        }
        this.emit();
        break;
      }

      case "stream-stopped": {
        const record = this.remotes.get(fromPeerId);
        if (!record) return;
        if (msg.kind === "webcam") {
          record.hasWebcam = false;
          record.webcamStream = null;
          record.incomingWebcamCall?.close();
          record.incomingWebcamCall = null;
        } else if (msg.kind === "screen") {
          record.hasScreen = false;
          record.screenStream = null;
          record.incomingScreenCall?.close();
          record.incomingScreenCall = null;
        }
        this.emit();
        break;
      }

      case "ping": {
        const record = this.remotes.get(fromPeerId);
        if (record?.dataConn?.open) {
          this.sendControl(record.dataConn, { type: "pong", ts: msg.ts });
        }
        break;
      }

      case "pong": {
        const record = this.remotes.get(fromPeerId);
        if (record) {
          record.fallbackRttMs = Math.max(0, Math.round(performance.now() - msg.ts));
        }
        break;
      }

      case "soundboard": {
        this.soundboardListeners.forEach((fn) =>
          fn({
            senderName: msg.senderName,
            clipId: msg.clipId,
            label: msg.label,
            customAudioDataUrl: msg.customAudioDataUrl,
          })
        );
        break;
      }

      case "game-packet": {
        this.gamePacketListeners.forEach((fn) => fn(fromPeerId, msg.packet));
        break;
      }
    }
  }

  private connectMeshPeer(record: RemotePeerRecord): void {
    if (!this.peer || this.peer.destroyed || !this.status.selfPeerId) return;

    // Deterministic data connection initiator avoids duplicate DataConnections
    if (!record.dataConn && this.status.selfPeerId < record.peerId) {
      const conn = this.peer.connect(record.peerId, {
        reliable: true,
        metadata: { joiner: this.getSelfRosterEntry(), authToken: this.roomAuthToken },
      });
      this.bindDataConnection(record, conn);
    }

    this.ensureAudioCallWith(record);
    this.pushActiveVideoStreamsTo(record);
  }

  private isMediaCallHealthy(
    call: MediaConnection | null,
    startedAt: number,
    requireStream: boolean,
    hasStream: boolean,
    stallTimeoutMs = 7000
  ): boolean {
    if (!call) return false;
    const pc = call.peerConnection;
    const ageMs = startedAt > 0 ? Date.now() - startedAt : 0;
    if (!pc) {
      // Still negotiating before PeerJS exposes peerConnection; fail if stuck too long
      return ageMs < stallTimeoutMs;
    }
    const pcState = pc.connectionState;
    const iceState = pc.iceConnectionState;
    if (
      pcState === "failed" ||
      pcState === "closed" ||
      iceState === "failed" ||
      iceState === "closed"
    ) {
      return false;
    }
    const connected =
      pcState === "connected" || iceState === "connected" || iceState === "completed";
    if (connected) {
      // Connected, but if we expect an incoming stream and still have none after timeout, retry
      if (requireStream && !hasStream && ageMs > stallTimeoutMs) {
        return false;
      }
      return true;
    }
    // Still connecting/checking/new/disconnected — allow up to stallTimeoutMs before retrying
    return ageMs < stallTimeoutMs;
  }

  private ensureAudioCallWith(record: RemotePeerRecord, force = false): void {
    if (!this.peer || this.peer.destroyed || !this.status.selfPeerId) return;

    // Prevent duplicate parallel audio calls while an existing call is healthy or negotiating
    if (record.audioCall) {
      if (
        this.isMediaCallHealthy(
          record.audioCall,
          record.audioCallStartedAt,
          true,
          Boolean(record.audioStream)
        )
      ) {
        return;
      }
      try {
        record.audioCall.close();
      } catch {
        // ignore
      }
      record.audioCall = null;
      record.audioStream = null;
    }

    // Deterministic audio call initiator prevents WebRTC offer glare (unless watchdog forces recovery)
    if (!force && this.status.selfPeerId >= record.peerId) return;

    const stream = this.localAudioStream || createSilentAudioStream();
    const call = this.peer.call(record.peerId, stream, {
      metadata: { kind: "audio" as MediaCallKind },
      sdpTransform: (sdp: string) => mungeSdp(sdp, "audio"),
    });

    if (call) {
      record.audioCallStartedAt = Date.now();
      this.attachMediaCallHandlers(record, call, "audio", "outgoing");
    }
  }

  private pushActiveVideoStreamsTo(record: RemotePeerRecord): void {
    if (!this.peer || this.peer.destroyed) return;

    if (this.localWebcamStream) {
      const camHealthy = this.isMediaCallHealthy(
        record.outgoingWebcamCall,
        record.webcamCallStartedAt,
        false,
        true
      );
      if (!camHealthy) {
        if (record.outgoingWebcamCall) {
          try {
            record.outgoingWebcamCall.close();
          } catch {
            // ignore
          }
          record.outgoingWebcamCall = null;
        }
        const camBps = this.getWebcamMaxBps();
        const call = this.peer.call(record.peerId, this.localWebcamStream, {
          metadata: { kind: "webcam" as MediaCallKind },
          sdpTransform: (sdp: string) => mungeSdp(sdp, "webcam", camBps),
        });
        if (call) {
          record.webcamCallStartedAt = Date.now();
          this.attachMediaCallHandlers(record, call, "webcam", "outgoing");
        }
      }
    }

    if (this.localScreenStream) {
      const scrHealthy = this.isMediaCallHealthy(
        record.outgoingScreenCall,
        record.screenCallStartedAt,
        false,
        true
      );
      if (!scrHealthy) {
        if (record.outgoingScreenCall) {
          try {
            record.outgoingScreenCall.close();
          } catch {
            // ignore
          }
          record.outgoingScreenCall = null;
        }
        const scrBps = this.getScreenMaxBps();
        const call = this.peer.call(record.peerId, this.localScreenStream, {
          metadata: { kind: "screen" as MediaCallKind },
          sdpTransform: (sdp: string) => mungeSdp(sdp, "screen", scrBps),
        });
        if (call) {
          record.screenCallStartedAt = Date.now();
          this.attachMediaCallHandlers(record, call, "screen", "outgoing");
        }
      }
    }
  }

  private handleIncomingCall(call: MediaConnection): void {
    const kind: MediaCallKind =
      ((call.metadata as { kind?: MediaCallKind } | undefined)?.kind as MediaCallKind) ||
      "audio";

    const record = this.ensureRemoteRecord({
      peerId: call.peer,
      displayName: "Teilnehmer",
      isHost: call.peer === this.getHostId(this.status.roomSlug),
      isMuted: false,
      isDeafened: false,
      hasWebcam: kind === "webcam",
      hasScreen: kind === "screen",
    });

    if (kind === "audio") {
      // Prevent parallel/glare audio connections with the same peer ONLY if our outgoing call is healthy!
      // If our outgoing call stalled (>4s without audioStream), accept this incoming recovery call.
      if (
        this.status.selfPeerId &&
        this.status.selfPeerId < call.peer &&
        this.isMediaCallHealthy(
          record.audioCall,
          record.audioCallStartedAt,
          true,
          Boolean(record.audioStream),
          4000
        )
      ) {
        try {
          call.close();
        } catch {
          // ignore
        }
        return;
      }

      const stream = this.localAudioStream || createSilentAudioStream();
      record.audioCallStartedAt = Date.now();
      // Attach handlers BEFORE call.answer() so ultra-fast LAN stream events are never missed!
      this.attachMediaCallHandlers(record, call, "audio", "incoming");
      call.answer(stream, {
        sdpTransform: (sdp: string) => mungeSdp(sdp, "audio"),
      });
    } else {
      // Receive-only answer for remote webcam or screenshare with generous receive ceiling
      // so the answer SDP never artificially throttles 1080p60 (5 Mbps) or 10–12 Mbps screenshares.
      const maxRecvBps = kind === "screen" ? 14_000_000 : 6_000_000;
      this.attachMediaCallHandlers(record, call, kind, "incoming");
      call.answer(undefined, {
        sdpTransform: (sdp: string) => mungeSdp(sdp, kind, maxRecvBps),
      });
    }
  }

  private attachMediaCallHandlers(
    record: RemotePeerRecord,
    call: MediaConnection,
    kind: MediaCallKind,
    direction: "incoming" | "outgoing"
  ): void {
    if (kind === "audio") {
      if (record.audioCall && record.audioCall !== call) {
        try {
          record.audioCall.close();
        } catch {
          // ignore
        }
      }
      record.audioCall = call;
    } else if (kind === "webcam") {
      if (direction === "incoming") {
        record.incomingWebcamCall?.close();
        record.incomingWebcamCall = call;
      } else {
        record.outgoingWebcamCall?.close();
        record.outgoingWebcamCall = call;
      }
    } else if (kind === "screen") {
      if (direction === "incoming") {
        record.incomingScreenCall?.close();
        record.incomingScreenCall = call;
      } else {
        record.outgoingScreenCall?.close();
        record.outgoingScreenCall = call;
      }
    }

    const enforceParams = () => {
      const targetBps =
        kind === "webcam"
          ? this.getWebcamMaxBps()
          : kind === "screen"
            ? this.getScreenMaxBps()
            : undefined;
      applySenderParameters(call.peerConnection, kind, targetBps);
    };

    // Enforce encoder bitrates once peerConnection is available and when connected
    window.setTimeout(enforceParams, 400);
    if (call.peerConnection) {
      call.peerConnection.addEventListener("connectionstatechange", () => {
        if (call.peerConnection?.connectionState === "connected") {
          enforceParams();
        }
      });
      call.peerConnection.addEventListener("iceconnectionstatechange", () => {
        if (
          call.peerConnection?.iceConnectionState === "connected" ||
          call.peerConnection?.iceConnectionState === "completed"
        ) {
          enforceParams();
        }
      });
    }

    call.on("stream", (remoteStream) => {
      if (kind === "audio") {
        // Ignore stale stream events from a superseded/closed duplicate audio call
        if (record.audioCall !== call) return;
        record.audioStream = remoteStream;
      } else if (kind === "webcam") {
        if (direction === "incoming" && record.incomingWebcamCall !== call) return;
        applyReceiverLowLatency(call.peerConnection);
        record.hasWebcam = true;
        record.webcamStream = remoteStream;
      } else if (kind === "screen") {
        if (direction === "incoming" && record.incomingScreenCall !== call) return;
        applyReceiverLowLatency(call.peerConnection);
        record.hasScreen = true;
        record.screenStream = remoteStream;
      }
      this.emit();
    });

    call.on("close", () => {
      if (kind === "audio" && record.audioCall === call) {
        record.audioCall = null;
        record.audioStream = null;
      } else if (kind === "webcam") {
        if (direction === "incoming" && record.incomingWebcamCall === call) {
          record.incomingWebcamCall = null;
          record.webcamStream = null;
          record.hasWebcam = false;
        } else if (direction === "outgoing" && record.outgoingWebcamCall === call) {
          record.outgoingWebcamCall = null;
        }
      } else if (kind === "screen") {
        if (direction === "incoming" && record.incomingScreenCall === call) {
          record.incomingScreenCall = null;
          record.screenStream = null;
          record.hasScreen = false;
        } else if (direction === "outgoing" && record.outgoingScreenCall === call) {
          record.outgoingScreenCall = null;
        }
      }
      this.emit();
    });

    call.on("error", () => {
      // Handled gracefully by close/reconnect
    });
  }

  private removeRemotePeer(peerId: string): void {
    const record = this.remotes.get(peerId);
    if (!record) return;

    const wasHost = record.isHost;

    record.dataConn?.close();
    record.audioCall?.close();
    record.incomingWebcamCall?.close();
    record.outgoingWebcamCall?.close();
    record.incomingScreenCall?.close();
    record.outgoingScreenCall?.close();

    this.remotes.delete(peerId);

    if (wasHost && !this.destroyed) {
      this.attemptHostFailoverBeacon();
    }

    this.emit();
  }

  /**
   * If the room host leaves, the existing full-mesh continues uninterrupted.
   * The remaining peer with the smallest peerId claims the deterministic host ID
   * as a lightweight directory beacon so new joiners can still discover the room!
   */
  private attemptHostFailoverBeacon(): void {
    if (!this.status.selfPeerId || this.status.isHost || this.beaconPeer) return;

    const allIds = [this.status.selfPeerId, ...Array.from(this.remotes.keys())].sort();
    if (allIds[0] !== this.status.selfPeerId) return;

    const hostId = this.getHostId(this.status.roomSlug);
    if (this.beaconTimer) window.clearTimeout(this.beaconTimer);

    this.beaconTimer = window.setTimeout(async () => {
      if (this.destroyed || this.beaconPeer) return;
      const result = await this.tryOpenPeer(hostId);
      if (!result.ok || !result.peer || this.destroyed) {
        result.peer?.destroy();
        return;
      }

      this.beaconPeer = result.peer;
      this.status.isHost = true;
      this.emit();

      this.beaconPeer.on("connection", (conn) => {
        conn.on("data", (raw) => {
          const msg = raw as ControlMessage;
          if (msg?.type === "join") {
            if (msg.authToken !== this.roomAuthToken) {
              this.sendControl(conn, {
                type: "auth-error",
                reason: "Falsches Raum-Passwort",
              });
              window.setTimeout(() => {
                try {
                  conn.close();
                } catch {
                  // ignore
                }
              }, 120);
              return;
            }
            this.authorizedPeerIds.add(msg.peer.peerId);
            // Forward the live mesh roster to the new joiner and notify mesh members!
            this.sendControl(conn, {
              type: "roster",
              peers: this.getFullRoster(),
            });
            for (const other of this.remotes.values()) {
              if (other.dataConn?.open) {
                this.sendControl(other.dataConn, {
                  type: "peer-joined",
                  peer: msg.peer,
                });
              }
            }
            const record = this.ensureRemoteRecord(msg.peer);
            this.connectMeshPeer(record);
            this.emit();
          }
        });
      });
    }, 2200);
  }

  private sendControl(conn: DataConnection, msg: ControlMessage): void {
    if (!conn.open) return;
    try {
      conn.send(msg);
    } catch {
      // ignore closed race
    }
  }

  private broadcastControl(msg: ControlMessage): void {
    for (const r of this.remotes.values()) {
      if (r.dataConn?.open) {
        this.sendControl(r.dataConn, msg);
      }
    }
  }

  private broadcastStateUpdate(): void {
    if (!this.status.selfPeerId) return;
    this.broadcastControl({
      type: "state-update",
      peerId: this.status.selfPeerId,
      displayName: this.displayName,
      isMuted: this.isMuted,
      isDeafened: this.isDeafened,
      hasWebcam: Boolean(this.localWebcamStream),
      hasScreen: Boolean(this.localScreenStream),
    });
  }

  setVoiceGateThreshold(db: number): void {
    this.voiceGateThresholdDb = Math.max(-60, Math.min(0, db));
    this.voiceGate?.setThresholdDb(this.voiceGateThresholdDb);
  }

  private async initLocalAudio(): Promise<void> {
    this.localLevelMeter?.dispose();
    this.localLevelMeter = null;

    this.voiceGate?.dispose();
    this.voiceGate = null;

    if (this.rawLocalAudioStream) {
      this.rawLocalAudioStream.getTracks().forEach((t) => t.stop());
      this.rawLocalAudioStream = null;
    }

    if (this.localAudioStream) {
      this.localAudioStream.getTracks().forEach((t) => t.stop());
      this.localAudioStream = null;
    }

    try {
      const rawStream = await captureMicrophone(this.selectedMicId, this.audioProcessing);
      this.rawLocalAudioStream = rawStream;
      const gate = new VoiceGatePipeline(rawStream, this.voiceGateThresholdDb);
      this.voiceGate = gate;
      const gatedStream = gate.outputStream;
      gatedStream.getAudioTracks().forEach((t) => {
        t.enabled = !this.isMuted;
      });
      this.localAudioStream = gatedStream;
      this.localLevelMeter = new AudioLevelMeter(gatedStream);
      this.micWarning = null;
    } catch (err) {
      this.localAudioStream = createSilentAudioStream();
      this.micWarning =
        err instanceof Error
          ? `Kein Mikrofonzugriff (${err.message}) – Nur-Zuhören-Modus aktiv.`
          : "Kein Mikrofon gefunden – Nur-Zuhören-Modus aktiv.";
    }
  }

  async updateMicrophone(
    deviceId: string,
    processing: AudioProcessingSettings
  ): Promise<void> {
    this.selectedMicId = deviceId;
    this.audioProcessing = { ...processing };

    if (this.status.phase === "idle") return;

    const oldRawStream = this.rawLocalAudioStream;
    const oldGate = this.voiceGate;
    const oldStream = this.localAudioStream;
    this.localLevelMeter?.dispose();
    this.localLevelMeter = null;

    try {
      const newRawStream = await captureMicrophone(deviceId, processing);
      const newGate = new VoiceGatePipeline(newRawStream, this.voiceGateThresholdDb);
      const newStream = newGate.outputStream;
      const newTrack = newStream.getAudioTracks()[0];
      if (newTrack) {
        newTrack.enabled = !this.isMuted;
        // Hot-swap track on every active audio PeerConnection without dropping the call!
        for (const r of this.remotes.values()) {
          const pc = r.audioCall?.peerConnection;
          if (!pc) continue;
          const sender = pc.getSenders().find((s) => s.track?.kind === "audio");
          if (sender) {
            await sender.replaceTrack(newTrack);
            await applySenderParameters(pc, "audio");
          }
        }
      }

      this.rawLocalAudioStream = newRawStream;
      this.voiceGate = newGate;
      this.localAudioStream = newStream;
      this.localLevelMeter = new AudioLevelMeter(newStream);
      this.micWarning = null;
      oldGate?.dispose();
      oldRawStream?.getTracks().forEach((t) => t.stop());
      if (oldStream && oldStream !== oldGate?.outputStream) {
        oldStream.getTracks().forEach((t) => t.stop());
      }
      this.emit();
    } catch (err) {
      this.micWarning =
        err instanceof Error ? `Mikrofonwechsel fehlgeschlagen: ${err.message}` : "Mikrofonfehler";
      this.emit();
    }
  }

  setMuted(muted: boolean, playSound = true): boolean {
    if (this.isMuted === muted) return this.isMuted;
    this.isMuted = muted;
    if (!this.isMuted && this.isDeafened) {
      this.isDeafened = false;
    }
    this.localAudioStream?.getAudioTracks().forEach((t) => {
      t.enabled = !this.isMuted;
    });
    if (playSound) {
      soundManager.playMuteToggle(this.isMuted);
    }
    this.broadcastStateUpdate();
    this.emit();
    return this.isMuted;
  }

  toggleMute(): boolean {
    return this.setMuted(!this.isMuted, true);
  }

  toggleDeafen(): boolean {
    this.isDeafened = !this.isDeafened;
    if (this.isDeafened) {
      this.isMuted = true;
      this.localAudioStream?.getAudioTracks().forEach((t) => {
        t.enabled = false;
      });
    }
    this.broadcastStateUpdate();
    this.emit();
    return this.isDeafened;
  }

  private async hotSwapWebcamTrack(newTrack: MediaStreamTrack | undefined): Promise<void> {
    if (!newTrack) return;
    const camBps = this.getWebcamMaxBps();
    for (const r of this.remotes.values()) {
      const pc = r.outgoingWebcamCall?.peerConnection;
      const sender = pc?.getSenders().find((s) => s.track?.kind === "video");
      if (sender) {
        await sender.replaceTrack(newTrack);
        await applySenderParameters(pc, "webcam", camBps);
      }
    }
  }

  async setPortraitFaceTrack(enabled: boolean): Promise<void> {
    if (this.portraitFaceTrack === enabled) return;
    this.portraitFaceTrack = enabled;
    await this.syncWebcamPipeline();
  }

  private async syncWebcamPipeline(): Promise<void> {
    if (!this.rawLocalWebcamStream) return;

    const needsProcessor = this.webcamBackground.mode !== "off" || this.portraitFaceTrack;
    if (!needsProcessor) {
      if (this.bgProcessor) {
        this.bgProcessor.dispose();
        this.bgProcessor = null;
      }
      this.localWebcamStream = this.rawLocalWebcamStream;
      await this.hotSwapWebcamTrack(this.localWebcamStream.getVideoTracks()[0]);
      this.emit();
      return;
    }

    if (this.bgProcessor) {
      this.bgProcessor.updateSettings(this.webcamBackground);
      this.bgProcessor.setPortraitFaceTrack(this.portraitFaceTrack);
      return;
    }

    const fps = VIDEO_QUALITY_PRESETS[this.webcamQuality].fps;
    this.bgProcessor = new WebcamBackgroundProcessor(
      this.rawLocalWebcamStream,
      this.webcamBackground,
      fps,
      this.portraitFaceTrack
    );
    this.localWebcamStream = this.bgProcessor.outputStream;
    await this.hotSwapWebcamTrack(this.localWebcamStream.getVideoTracks()[0]);
    this.emit();
  }

  async updateWebcamBackground(bg: WebcamBackgroundSettings): Promise<void> {
    this.webcamBackground = { ...bg };
    await this.syncWebcamPipeline();
  }

  /**
   * Applies camera device, resolution (720p/1080p), FPS (30/60) and adaptive bitrate
   * to the active webcam stream.
   */
  async updateWebcamSettings(deviceId: string, preset: VideoQualityPreset): Promise<void> {
    const deviceChanged = deviceId !== this.selectedCamId;
    this.selectedCamId = deviceId;
    this.webcamQuality = preset;

    if (!this.rawLocalWebcamStream) return;

    const existingRawTrack = this.rawLocalWebcamStream.getVideoTracks()[0];
    if (!deviceChanged && existingRawTrack) {
      const applied = await applyWebcamConstraints(existingRawTrack, preset);
      if (applied) {
        const camBps = this.getWebcamMaxBps();
        for (const r of this.remotes.values()) {
          await applySenderParameters(r.outgoingWebcamCall?.peerConnection, "webcam", camBps);
        }
        this.emit();
        return;
      }
    }

    // Re-capture cleanly & hot-swap on all WebRTC video senders
    await this.startWebcam(deviceId, preset, this.webcamBackground);
  }

  async startWebcam(
    deviceId?: string,
    preset?: VideoQualityPreset,
    background?: WebcamBackgroundSettings
  ): Promise<void> {
    if (deviceId) this.selectedCamId = deviceId;
    if (preset) this.webcamQuality = preset;
    if (background) this.webcamBackground = { ...background };

    const rawStream = await captureWebcam(this.selectedCamId, this.webcamQuality);
    const oldRawStream = this.rawLocalWebcamStream;
    const oldProcessor = this.bgProcessor;
    const hadWebcam = Boolean(this.localWebcamStream);

    this.rawLocalWebcamStream = rawStream;

    let finalStream = rawStream;
    if (this.webcamBackground.mode !== "off" || this.portraitFaceTrack) {
      const fps = VIDEO_QUALITY_PRESETS[this.webcamQuality].fps;
      this.bgProcessor = new WebcamBackgroundProcessor(
        rawStream,
        this.webcamBackground,
        fps,
        this.portraitFaceTrack
      );
      finalStream = this.bgProcessor.outputStream;
    } else {
      this.bgProcessor = null;
    }

    const newTrack = finalStream.getVideoTracks()[0];

    if (hadWebcam) {
      this.localWebcamStream = finalStream;
      await this.hotSwapWebcamTrack(newTrack);
      oldProcessor?.dispose();
      oldRawStream?.getTracks().forEach((t) => t.stop());
    } else {
      this.localWebcamStream = finalStream;
      for (const r of this.remotes.values()) {
        this.pushActiveVideoStreamsTo(r);
      }
    }

    const rawTrack = rawStream.getVideoTracks()[0];
    if (rawTrack) {
      rawTrack.addEventListener("ended", () => {
        if (this.rawLocalWebcamStream === rawStream) {
          this.stopWebcam();
        }
      });
    }

    this.broadcastStateUpdate();
    this.emit();
  }

  stopWebcam(): void {
    if (!this.localWebcamStream && !this.rawLocalWebcamStream) return;
    this.bgProcessor?.dispose();
    this.bgProcessor = null;
    this.rawLocalWebcamStream?.getTracks().forEach((t) => t.stop());
    this.rawLocalWebcamStream = null;
    this.localWebcamStream?.getTracks().forEach((t) => t.stop());
    this.localWebcamStream = null;

    for (const r of this.remotes.values()) {
      r.outgoingWebcamCall?.close();
      r.outgoingWebcamCall = null;
    }

    if (this.status.selfPeerId) {
      this.broadcastControl({
        type: "stream-stopped",
        peerId: this.status.selfPeerId,
        kind: "webcam",
      });
    }
    this.broadcastStateUpdate();
    this.emit();
  }

  async startScreenShare(config?: ScreenShareConfig): Promise<void> {
    if (config) this.screenConfig = { ...config };

    const stream = await captureScreen(this.screenConfig);

    if (this.localScreenStream) {
      this.stopScreenShare();
    }

    this.localScreenStream = stream;

    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.addEventListener("ended", () => {
        if (this.localScreenStream === stream) {
          this.stopScreenShare();
        }
      });
    }

    for (const r of this.remotes.values()) {
      this.pushActiveVideoStreamsTo(r);
    }

    this.broadcastStateUpdate();
    this.emit();
  }

  stopScreenShare(): void {
    if (!this.localScreenStream) return;
    this.localScreenStream.getTracks().forEach((t) => t.stop());
    this.localScreenStream = null;

    for (const r of this.remotes.values()) {
      r.outgoingScreenCall?.close();
      r.outgoingScreenCall = null;
    }

    if (this.status.selfPeerId) {
      this.broadcastControl({
        type: "stream-stopped",
        peerId: this.status.selfPeerId,
        kind: "screen",
      });
    }
    this.broadcastStateUpdate();
    this.emit();
  }

  private startBackgroundLoops(): void {
    this.stopBackgroundLoops();

    // 1. Live WebRTC Diagnostics every 1.5s
    this.statsInterval = window.setInterval(async () => {
      if (this.destroyed || this.remotes.size === 0) return;
      let changed = false;

      for (const r of this.remotes.values()) {
        const conns: Array<{ kind: MediaCallKind; pc?: RTCPeerConnection }> = [];
        if (r.audioCall?.peerConnection) {
          conns.push({ kind: "audio", pc: r.audioCall.peerConnection });
        }
        if (r.incomingWebcamCall?.peerConnection) {
          conns.push({ kind: "webcam", pc: r.incomingWebcamCall.peerConnection });
        }
        if (r.incomingScreenCall?.peerConnection) {
          conns.push({ kind: "screen", pc: r.incomingScreenCall.peerConnection });
        }

        if (conns.length === 0) continue;

        r.stats = await collectPeerDiagnostics(conns, r.statsAcc, r.fallbackRttMs);
        changed = true;
      }

      if (changed && !this.destroyed) {
        this.emit();
      }
    }, 1500);

    // 2. DataChannel ping + Media-Call Watchdog & Ghost-Peer Cleanup every 3s
    this.pingInterval = window.setInterval(() => {
      if (this.destroyed) return;
      const ts = performance.now();
      const now = Date.now();
      const staleGhostIds: string[] = [];

      for (const r of this.remotes.values()) {
        if (r.dataConn?.open) {
          this.sendControl(r.dataConn, { type: "ping", ts });

          // Watchdog: recover stalled/dropped audio calls (prevents stuck "Verbindet..." & deaf peers!)
          const audioHealthy = this.isMediaCallHealthy(
            r.audioCall,
            r.audioCallStartedAt,
            true,
            Boolean(r.audioStream),
            7000
          );
          if (!audioHealthy) {
            const isInitiator = Boolean(this.status.selfPeerId && this.status.selfPeerId < r.peerId);
            const peerAgeMs = now - r.createdAt;
            if (isInitiator) {
              this.ensureAudioCallWith(r, false);
            } else if (!r.audioStream && peerAgeMs > 8000) {
              // Fallback: if deterministic initiator's offer never arrived after 8s, dial ourselves!
              this.ensureAudioCallWith(r, true);
            }
          }

          // Watchdog: recover stalled/dropped outgoing webcam or screenshare calls
          if (this.localWebcamStream || this.localScreenStream) {
            this.pushActiveVideoStreamsTo(r);
          }
        } else {
          // Ghost-peer cleanup: if DataConnection never opened or died without firing close (>15s)
          const dataPcState = (
            r.dataConn as unknown as { peerConnection?: RTCPeerConnection } | null
          )?.peerConnection?.connectionState;
          const peerAgeMs = now - r.createdAt;
          if (
            dataPcState === "failed" ||
            dataPcState === "closed" ||
            (!r.audioStream && peerAgeMs > 15000)
          ) {
            staleGhostIds.push(r.peerId);
          }
        }
      }

      for (const ghostId of staleGhostIds) {
        this.removeRemotePeer(ghostId);
        if (this.status.isHost) {
          this.broadcastControl({ type: "peer-left", peerId: ghostId });
        }
      }
    }, 3000);

    // 3. Lightweight local mic VAD meter (~10 Hz)
    this.meterInterval = window.setInterval(() => {
      if (this.destroyed || !this.localLevelMeter) return;
      const lvl = this.isMuted ? 0 : this.localLevelMeter.readLevel();
      const speaking = lvl > 0.055;
      if (
        speaking !== this.selfSpeaking ||
        Math.abs(lvl - this.selfAudioLevel) > 0.08
      ) {
        this.selfSpeaking = speaking;
        this.selfAudioLevel = lvl;
        this.emit();
      }
    }, 100);
  }

  private stopBackgroundLoops(): void {
    if (this.statsInterval !== null) {
      window.clearInterval(this.statsInterval);
      this.statsInterval = null;
    }
    if (this.pingInterval !== null) {
      window.clearInterval(this.pingInterval);
      this.pingInterval = null;
    }
    if (this.meterInterval !== null) {
      window.clearInterval(this.meterInterval);
      this.meterInterval = null;
    }
    if (this.beaconTimer !== null) {
      window.clearTimeout(this.beaconTimer);
      this.beaconTimer = null;
    }
  }

  leaveRoom(): void {
    this.destroyed = true;
    this.stopBackgroundLoops();

    if (this.status.selfPeerId) {
      this.broadcastControl({
        type: "peer-left",
        peerId: this.status.selfPeerId,
      });
    }

    for (const r of this.remotes.values()) {
      r.dataConn?.close();
      r.audioCall?.close();
      r.incomingWebcamCall?.close();
      r.outgoingWebcamCall?.close();
      r.incomingScreenCall?.close();
      r.outgoingScreenCall?.close();
    }
    this.remotes.clear();
    this.authorizedPeerIds.clear();
    this.roomIdHash = "";
    this.roomAuthToken = "";

    this.localLevelMeter?.dispose();
    this.localLevelMeter = null;

    this.voiceGate?.dispose();
    this.voiceGate = null;

    this.rawLocalAudioStream?.getTracks().forEach((t) => t.stop());
    this.rawLocalAudioStream = null;

    this.localAudioStream?.getTracks().forEach((t) => t.stop());
    this.localAudioStream = null;

    this.bgProcessor?.dispose();
    this.bgProcessor = null;

    this.rawLocalWebcamStream?.getTracks().forEach((t) => t.stop());
    this.rawLocalWebcamStream = null;

    this.localWebcamStream?.getTracks().forEach((t) => t.stop());
    this.localWebcamStream = null;

    this.localScreenStream?.getTracks().forEach((t) => t.stop());
    this.localScreenStream = null;

    if (this.beaconPeer) {
      this.beaconPeer.destroy();
      this.beaconPeer = null;
    }

    if (this.peer) {
      this.peer.destroy();
      this.peer = null;
    }

    this.selfSpeaking = false;
    this.selfAudioLevel = 0;
    this.micWarning = null;

    this.status = {
      phase: "idle",
      roomName: "",
      roomSlug: "",
      selfPeerId: null,
      isHost: false,
      message: "Bereit zum Verbinden",
    };
    this.emit();
  }
}

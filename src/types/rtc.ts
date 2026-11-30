export type MediaCallKind = "audio" | "webcam" | "screen";

export type ConnectionType = "lan" | "p2p" | "relay" | "connecting";

export type VideoQualityPreset = "720p30" | "720p60" | "1080p30" | "1080p60";

export interface AudioProcessingSettings {
  echoCancellation: boolean;
  noiseSuppression: boolean;
  autoGainControl: boolean;
}

export interface PeerStats {
  pingMs: number | null;
  connectionType: ConnectionType;
  localIp?: string;
  remoteIp?: string;
  localCandidateType?: string;
  remoteCandidateType?: string;
  audioBitrateKbps: number;
  videoBitrateKbps: number;
  packetLossPct: number;
  opusStereo: boolean;
}

export interface ParticipantState {
  peerId: string;
  displayName: string;
  isSelf: boolean;
  isHost: boolean;
  isMuted: boolean;
  isDeafened: boolean;
  isSpeaking: boolean;
  audioLevel: number;
  localVolume: number; // 0..200
  localMuted: boolean;
  hasWebcam: boolean;
  hasScreen: boolean;
  audioStream: MediaStream | null;
  webcamStream: MediaStream | null;
  screenStream: MediaStream | null;
  stats: PeerStats;
}

export interface RosterEntry {
  peerId: string;
  displayName: string;
  isHost: boolean;
  isMuted: boolean;
  isDeafened: boolean;
  hasWebcam: boolean;
  hasScreen: boolean;
}

export type ControlMessage =
  | {
      type: "join";
      peer: RosterEntry;
      authToken: string;
    }
  | {
      type: "auth-error";
      reason: string;
    }
  | {
      type: "roster";
      peers: RosterEntry[];
    }
  | {
      type: "peer-joined";
      peer: RosterEntry;
    }
  | {
      type: "peer-left";
      peerId: string;
    }
  | {
      type: "state-update";
      peerId: string;
      displayName: string;
      isMuted: boolean;
      isDeafened: boolean;
      hasWebcam: boolean;
      hasScreen: boolean;
    }
  | {
      type: "stream-stopped";
      peerId: string;
      kind: "webcam" | "screen";
    }
  | {
      type: "ping";
      ts: number;
    }
  | {
      type: "pong";
      ts: number;
    };

export interface RoomStatus {
  phase: "idle" | "connecting" | "connected" | "error";
  roomName: string;
  roomSlug: string;
  selfPeerId: string | null;
  isHost: boolean;
  message: string;
}

export interface QualitySpec {
  id: VideoQualityPreset;
  label: string;
  width: number;
  height: number;
  fps: number;
}

export const VIDEO_QUALITY_PRESETS: Record<VideoQualityPreset, QualitySpec> = {
  "720p30": { id: "720p30", label: "720p · 30 FPS", width: 1280, height: 720, fps: 30 },
  "720p60": { id: "720p60", label: "720p · 60 FPS", width: 1280, height: 720, fps: 60 },
  "1080p30": { id: "1080p30", label: "1080p · 30 FPS", width: 1920, height: 1080, fps: 30 },
  "1080p60": { id: "1080p60", label: "1080p · 60 FPS", width: 1920, height: 1080, fps: 60 },
};

export const BITRATE_LIMITS = {
  AUDIO_OPUS_BPS: 256_000,
  WEBCAM_MAX_BPS: 2_000_000,
  SCREEN_MAX_BPS: 6_000_000,
} as const;

export function createEmptyStats(): PeerStats {
  return {
    pingMs: null,
    connectionType: "connecting",
    audioBitrateKbps: 0,
    videoBitrateKbps: 0,
    packetLossPct: 0,
    opusStereo: true,
  };
}

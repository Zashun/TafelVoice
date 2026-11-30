import type { GamePacket } from "./games";

export type MediaCallKind = "audio" | "webcam" | "screen";

export type ConnectionType = "lan" | "p2p" | "relay" | "connecting";

export type VideoQualityPreset = "720p30" | "720p60" | "1080p30" | "1080p60";

export type ScreenShareResolution = "source" | "1440p" | "1080p" | "720p";
export type ScreenShareFps = 30 | 60;
export type ScreenShareBitrateMbps = 2 | 4 | 6 | 8 | 10 | 12;

export interface ScreenShareConfig {
  resolution: ScreenShareResolution;
  fps: ScreenShareFps;
  bitrateMbps: ScreenShareBitrateMbps;
}

export type WebcamBackgroundMode = "off" | "blur" | "image" | "chroma";

export interface WebcamBackgroundSettings {
  mode: WebcamBackgroundMode;
  customImageDataUrl: string | null;
}

export interface SoundSettings {
  masterVolume: number; // 0..100
  ringtoneEnabled: boolean;
  messageSoundEnabled: boolean;
  callSoundsEnabled: boolean;
  hoverSoundsEnabled: boolean;
}

export interface HotkeySettings {
  toggleMuteHotkey: string | null;
  pushToTalkHotkey: string | null;
  pushToTalkEnabled: boolean;
}

export interface SoundboardSettings {
  volume: number; // 0..100
  muted: boolean;
}

export interface SoundboardClip {
  id: string;
  label: string;
  emoji: string;
  builtin: boolean;
  audioDataUrl?: string;
}

export type AppTheme = "modern-dark" | "retro-terminal" | "scifi-hud" | "fantasy-tavern";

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
  userId?: string;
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
  userId?: string;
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
    }
  | {
      type: "soundboard";
      senderName: string;
      clipId: string;
      label: string;
      customAudioDataUrl?: string;
    }
  | {
      type: "game-packet";
      packet: GamePacket;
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
  bitrateBps: number;
  bitrateMbpsLabel: string;
}

export const VIDEO_QUALITY_PRESETS: Record<VideoQualityPreset, QualitySpec> = {
  "720p30": {
    id: "720p30",
    label: "720p · 30 FPS",
    width: 1280,
    height: 720,
    fps: 30,
    bitrateBps: 2_500_000,
    bitrateMbpsLabel: "2,5 Mbit/s",
  },
  "720p60": {
    id: "720p60",
    label: "720p · 60 FPS",
    width: 1280,
    height: 720,
    fps: 60,
    bitrateBps: 3_500_000,
    bitrateMbpsLabel: "3,5 Mbit/s",
  },
  "1080p30": {
    id: "1080p30",
    label: "1080p · 30 FPS",
    width: 1920,
    height: 1080,
    fps: 30,
    bitrateBps: 4_000_000,
    bitrateMbpsLabel: "4,0 Mbit/s",
  },
  "1080p60": {
    id: "1080p60",
    label: "1080p · 60 FPS",
    width: 1920,
    height: 1080,
    fps: 60,
    bitrateBps: 5_000_000,
    bitrateMbpsLabel: "5,0 Mbit/s",
  },
};

export const SCREENSHARE_BITRATE_OPTIONS: ScreenShareBitrateMbps[] = [2, 4, 6, 8, 10, 12];

export function getRecommendedScreenBitrate(
  resolution: ScreenShareResolution,
  fps: ScreenShareFps
): { label: string; recommendedMbps: ScreenShareBitrateMbps } {
  if (resolution === "source") {
    return fps === 60
      ? { label: "Empfohlen für Quelle / 60 FPS: 8–10 Mbit/s", recommendedMbps: 10 }
      : { label: "Empfohlen für Quelle / 30 FPS: 6–8 Mbit/s", recommendedMbps: 6 };
  }
  if (resolution === "1440p") {
    return fps === 60
      ? { label: "Empfohlen für 1440p / 60 FPS: 10–12 Mbit/s", recommendedMbps: 10 }
      : { label: "Empfohlen für 1440p / 30 FPS: 6–8 Mbit/s", recommendedMbps: 8 };
  }
  if (resolution === "1080p") {
    return fps === 60
      ? { label: "Empfohlen für 1080p / 60 FPS: 8 Mbit/s", recommendedMbps: 8 }
      : { label: "Empfohlen für 1080p / 30 FPS: 4–6 Mbit/s", recommendedMbps: 6 };
  }
  return fps === 60
    ? { label: "Empfohlen für 720p / 60 FPS: 4–6 Mbit/s", recommendedMbps: 4 }
    : { label: "Empfohlen für 720p / 30 FPS: 2–4 Mbit/s", recommendedMbps: 4 };
}

export const BITRATE_LIMITS = {
  AUDIO_OPUS_BPS: 256_000,
  WEBCAM_MAX_BPS: 4_000_000,
  SCREEN_MAX_BPS: 8_000_000,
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

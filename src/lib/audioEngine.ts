import { AudioProcessingSettings, VIDEO_QUALITY_PRESETS, VideoQualityPreset } from "../types/rtc";

let sharedAudioContext: AudioContext | null = null;

/**
 * Returns a single shared 48 kHz low-latency AudioContext to minimize memory/CPU usage.
 */
export function getSharedAudioContext(): AudioContext {
  if (!sharedAudioContext || sharedAudioContext.state === "closed") {
    sharedAudioContext = new AudioContext({
      sampleRate: 48000,
      latencyHint: "interactive",
    });
  }
  if (sharedAudioContext.state === "suspended") {
    sharedAudioContext.resume().catch(() => {});
  }
  return sharedAudioContext;
}

/**
 * Captures the local microphone in studio quality (48 kHz stereo where supported).
 * Browser DSP (echoCancellation, noiseSuppression, autoGainControl) is OFF by default
 * for clean XLR / studio interface audio & OBS compatibility.
 */
export async function captureMicrophone(
  deviceId: string | null,
  processing: AudioProcessingSettings
): Promise<MediaStream> {
  const baseAudio: MediaTrackConstraints = {
    echoCancellation: processing.echoCancellation,
    noiseSuppression: processing.noiseSuppression,
    autoGainControl: processing.autoGainControl,
    channelCount: { ideal: 2 },
    sampleRate: { ideal: 48000 },
    sampleSize: { ideal: 16 },
    ...(deviceId && deviceId !== "default" ? { deviceId: { exact: deviceId } } : {}),
  };

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: baseAudio,
      video: false,
    });
    const track = stream.getAudioTracks()[0];
    if (track && "contentHint" in track) {
      // Hint Chromium Opus encoder to preserve full musical/studio frequency spectrum
      track.contentHint = "music";
    }
    return stream;
  } catch {
    // Fallback without exact deviceId or stereo hints if hardware rejects them
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: processing.echoCancellation,
        noiseSuppression: processing.noiseSuppression,
        autoGainControl: processing.autoGainControl,
      },
      video: false,
    });
    return stream;
  }
}

/**
 * Captures local webcam with chosen resolution & FPS (720p30 up to 1080p60).
 */
export async function captureWebcam(
  deviceId: string | null,
  preset: VideoQualityPreset
): Promise<MediaStream> {
  const spec = VIDEO_QUALITY_PRESETS[preset];
  const videoConstraints: MediaTrackConstraints = {
    width: { ideal: spec.width },
    height: { ideal: spec.height },
    frameRate: { ideal: spec.fps, max: spec.fps },
    ...(deviceId && deviceId !== "default" ? { deviceId: { exact: deviceId } } : {}),
  };

  const stream = await navigator.mediaDevices.getUserMedia({
    video: videoConstraints,
    audio: false,
  });

  const track = stream.getVideoTracks()[0];
  if (track && "contentHint" in track) {
    track.contentHint = "motion";
  }

  return stream;
}

/**
 * Captures display/window via getDisplayMedia with selectable 720p/1080p and 30/60 FPS.
 */
export async function captureScreen(preset: VideoQualityPreset): Promise<MediaStream> {
  const spec = VIDEO_QUALITY_PRESETS[preset];

  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: {
      width: { ideal: spec.width, max: spec.width },
      height: { ideal: spec.height, max: spec.height },
      frameRate: { ideal: spec.fps, max: spec.fps },
    },
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      sampleRate: 48000,
      channelCount: 2,
    },
  });

  const videoTrack = stream.getVideoTracks()[0];
  if (videoTrack && "contentHint" in videoTrack) {
    videoTrack.contentHint = spec.fps >= 60 ? "motion" : "detail";
  }

  return stream;
}

/**
 * Lightweight audio level meter (RMS 0..1) for voice activity detection without burning CPU.
 */
export class AudioLevelMeter {
  private source: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private data: Uint8Array<ArrayBuffer> | null = null;

  constructor(stream: MediaStream) {
    try {
      const ctx = getSharedAudioContext();
      this.source = ctx.createMediaStreamSource(stream);
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.6;
      this.source.connect(this.analyser);
      this.data = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));
    } catch {
      this.source = null;
      this.analyser = null;
    }
  }

  readLevel(): number {
    if (!this.analyser || !this.data) return 0;
    this.analyser.getByteTimeDomainData(this.data);
    let sumSq = 0;
    for (let i = 0; i < this.data.length; i++) {
      const norm = (this.data[i] - 128) / 128;
      sumSq += norm * norm;
    }
    const rms = Math.sqrt(sumSq / this.data.length);
    return Math.min(1, rms * 3.2);
  }

  dispose(): void {
    try {
      this.source?.disconnect();
      this.analyser?.disconnect();
    } catch {
      // ignore
    }
    this.source = null;
    this.analyser = null;
    this.data = null;
  }
}

/**
 * Helper to apply setSinkId safely on an HTMLAudioElement.
 */
export async function applyOutputDevice(
  el: HTMLAudioElement | null,
  deviceId: string
): Promise<void> {
  if (!el) return;
  const sinkable = el as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
  if (typeof sinkable.setSinkId !== "function") return;
  try {
    await sinkable.setSinkId(deviceId === "default" ? "" : deviceId);
  } catch {
    // Ignore if device disappeared or browser refuses sink change
  }
}

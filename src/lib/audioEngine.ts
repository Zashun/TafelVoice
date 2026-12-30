import {
  AudioProcessingSettings,
  ScreenShareConfig,
  VIDEO_QUALITY_PRESETS,
  VideoQualityPreset,
} from "../types/rtc";

let sharedAudioContext: AudioContext | null = null;
let audioUnlockRegistered = false;

function registerAudioContextUnlock(): void {
  if (audioUnlockRegistered || typeof window === "undefined") return;
  audioUnlockRegistered = true;
  const resumeCtx = () => {
    if (sharedAudioContext && sharedAudioContext.state === "suspended") {
      sharedAudioContext.resume().catch(() => {});
    }
  };
  window.addEventListener("pointerdown", resumeCtx, { passive: true });
  window.addEventListener("keydown", resumeCtx, { passive: true });
}

/**
 * Returns a single shared 48 kHz low-latency AudioContext to minimize memory/CPU usage.
 */
export function getSharedAudioContext(): AudioContext {
  registerAudioContextUnlock();
  if (!sharedAudioContext || sharedAudioContext.state === "closed") {
    sharedAudioContext = new AudioContext({
      sampleRate: 48000,
      latencyHint: "interactive",
    });
    sharedAudioContext.addEventListener("statechange", () => {
      if (sharedAudioContext && sharedAudioContext.state === "suspended") {
        sharedAudioContext.resume().catch(() => {});
      }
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
 *
 * Always prefers `{ exact: deviceId }` when a saved deviceId is provided,
 * and only falls back to the system default if that device was unplugged.
 */
export async function captureMicrophone(
  deviceId: string | null,
  processing: AudioProcessingSettings
): Promise<MediaStream> {
  const hasSpecificDevice = Boolean(deviceId && deviceId !== "default");

  const studioConstraints: MediaTrackConstraints = {
    echoCancellation: processing.echoCancellation,
    noiseSuppression: processing.noiseSuppression,
    autoGainControl: processing.autoGainControl,
    channelCount: { ideal: 2 },
    sampleRate: { ideal: 48000 },
    sampleSize: { ideal: 16 },
    ...(hasSpecificDevice ? { deviceId: { exact: deviceId! } } : {}),
  };

  const applyHint = (stream: MediaStream) => {
    const track = stream.getAudioTracks()[0];
    if (track && "contentHint" in track) {
      track.contentHint = "music";
    }
    return stream;
  };

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: studioConstraints,
      video: false,
    });
    return applyHint(stream);
  } catch {
    // Second attempt: keep exact deviceId but drop stereo/sampleRate hints (for mono USB mics)
    if (hasSpecificDevice) {
      try {
        const exactStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: processing.echoCancellation,
            noiseSuppression: processing.noiseSuppression,
            autoGainControl: processing.autoGainControl,
            deviceId: { exact: deviceId! },
          },
          video: false,
        });
        return applyHint(exactStream);
      } catch {
        // Device was likely unplugged — fall through to system default
      }
    }

    const fallbackStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: processing.echoCancellation,
        noiseSuppression: processing.noiseSuppression,
        autoGainControl: processing.autoGainControl,
      },
      video: false,
    });
    return applyHint(fallbackStream);
  }
}

/**
 * Captures local webcam with chosen resolution & FPS (720p30 up to 1080p60).
 * Uses `{ exact: deviceId }` when a saved device is selected, with fallback if unplugged.
 */
export async function captureWebcam(
  deviceId: string | null,
  preset: VideoQualityPreset
): Promise<MediaStream> {
  const spec = VIDEO_QUALITY_PRESETS[preset];
  const hasSpecificDevice = Boolean(deviceId && deviceId !== "default");

  const applyHint = (stream: MediaStream) => {
    const track = stream.getVideoTracks()[0];
    if (track && "contentHint" in track) {
      track.contentHint = "motion";
    }
    return stream;
  };

  const videoConstraints: MediaTrackConstraints = {
    width: { ideal: spec.width },
    height: { ideal: spec.height },
    frameRate: { ideal: spec.fps, max: spec.fps },
    ...(hasSpecificDevice ? { deviceId: { exact: deviceId! } } : {}),
  };

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: videoConstraints,
      audio: false,
    });
    return applyHint(stream);
  } catch {
    if (hasSpecificDevice) {
      try {
        // Keep exact camera without strict fps/resolution caps
        const exactStream = await navigator.mediaDevices.getUserMedia({
          video: { deviceId: { exact: deviceId! } },
          audio: false,
        });
        return applyHint(exactStream);
      } catch {
        // Camera unplugged — fall back to default webcam
      }
    }

    const fallbackStream = await navigator.mediaDevices.getUserMedia({
      video: {
        width: { ideal: spec.width },
        height: { ideal: spec.height },
        frameRate: { ideal: spec.fps, max: spec.fps },
      },
      audio: false,
    });
    return applyHint(fallbackStream);
  }
}

export interface VideoTrackInfo {
  width: number;
  height: number;
  fps: number;
}

/**
 * Reads the actually active width, height and frameRate from a live video stream.
 */
export function getTrackVideoInfo(stream: MediaStream | null): VideoTrackInfo | null {
  if (!stream) return null;
  const track = stream.getVideoTracks()[0];
  if (!track) return null;
  const settings = track.getSettings();
  const width = Math.round(settings.width || 0);
  const height = Math.round(settings.height || 0);
  const fps = Math.round(settings.frameRate || 0);
  if (!width && !height && !fps) return null;
  return { width, height, fps };
}

/**
 * Attempts to apply resolution & FPS constraints in-place on an active webcam track.
 * Returns true if the track accepted the constraints and matches the target closely.
 */
export async function applyWebcamConstraints(
  track: MediaStreamTrack,
  preset: VideoQualityPreset
): Promise<boolean> {
  const spec = VIDEO_QUALITY_PRESETS[preset];
  try {
    await track.applyConstraints({
      width: { ideal: spec.width },
      height: { ideal: spec.height },
      frameRate: { ideal: spec.fps, max: spec.fps },
    });
    const actual = track.getSettings();
    const widthOk = !actual.width || Math.abs(actual.width - spec.width) <= 320;
    const heightOk = !actual.height || Math.abs(actual.height - spec.height) <= 180;
    const fpsOk = !actual.frameRate || Math.abs(actual.frameRate - spec.fps) <= 12;
    return widthOk && heightOk && fpsOk;
  } catch {
    return false;
  }
}

/**
 * Captures display/window via getDisplayMedia with native Source or 720p/1080p/1440p and 30/60 FPS.
 */
export async function captureScreen(config: ScreenShareConfig): Promise<MediaStream> {
  const videoConstraints: MediaTrackConstraints = {
    frameRate: { ideal: config.fps, max: config.fps },
  };

  if (config.resolution === "1440p") {
    videoConstraints.width = { ideal: 2560, max: 2560 };
    videoConstraints.height = { ideal: 1440, max: 1440 };
  } else if (config.resolution === "1080p") {
    videoConstraints.width = { ideal: 1920, max: 1920 };
    videoConstraints.height = { ideal: 1080, max: 1080 };
  } else if (config.resolution === "720p") {
    videoConstraints.width = { ideal: 1280, max: 1280 };
    videoConstraints.height = { ideal: 720, max: 720 };
  }
  // For "source", leave width/height unconstrained so native resolution is captured!

  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: videoConstraints,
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
    videoTrack.contentHint = config.fps >= 60 ? "motion" : "detail";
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
 * Manual Voicegate (Noise Gate) built with Web Audio API:
 * MediaStreamSource -> AnalyserNode -> GainNode -> MediaStreamDestination
 *
 * - Threshold in dB (-60 dB to 0 dB; at -60 dB the gate stays open)
 * - Hold time (~150 ms) so word endings are never clipped
 * - Smooth fast attack (5 ms) and gentle release (25 ms)
 */
export class VoiceGatePipeline {
  private ctx: AudioContext;
  private source: MediaStreamAudioSourceNode;
  private monoSum: GainNode;
  private analyser: AnalyserNode;
  private gainNode: GainNode;
  private destination: MediaStreamAudioDestinationNode;
  private timeData: Float32Array<ArrayBuffer>;
  private timerId: number | null = null;

  private thresholdDb: number;
  private readonly holdMs = 150;
  private lastAboveThresholdTs = 0;
  private gateOpen = true;
  private currentDb = -60;
  private currentRms = 0;

  public readonly outputStream: MediaStream;

  constructor(rawStream: MediaStream, initialThresholdDb = -60) {
    this.ctx = getSharedAudioContext();
    this.thresholdDb = Math.max(-60, Math.min(0, initialThresholdDb));

    this.source = this.ctx.createMediaStreamSource(rawStream);

    // Sum microphone input to mono first so 1-sided XLR/USB interfaces (L-only or R-only)
    // always produce centered dual-mono (L = R) for both LAN and Internet P2P peers.
    this.monoSum = this.ctx.createGain();
    this.monoSum.channelCount = 1;
    this.monoSum.channelCountMode = "explicit";
    this.monoSum.channelInterpretation = "speakers";

    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 512;
    this.analyser.smoothingTimeConstant = 0.25;

    this.gainNode = this.ctx.createGain();
    this.gainNode.channelCount = 2;
    this.gainNode.channelCountMode = "explicit";
    this.gainNode.channelInterpretation = "speakers";
    this.gainNode.gain.value = this.thresholdDb <= -60 ? 1 : 0;
    this.gateOpen = this.thresholdDb <= -60;

    this.destination = this.ctx.createMediaStreamDestination();
    this.destination.channelCount = 2;
    this.destination.channelCountMode = "explicit";
    this.destination.channelInterpretation = "speakers";

    // Wire pipeline: Source -> MonoSum (1ch) -> Analyser -> Gain (2ch Dual-Mono) -> Destination
    this.source.connect(this.monoSum);
    this.monoSum.connect(this.analyser);
    this.analyser.connect(this.gainNode);
    this.gainNode.connect(this.destination);

    this.outputStream = this.destination.stream;
    const outTrack = this.outputStream.getAudioTracks()[0];
    if (outTrack && "contentHint" in outTrack) {
      outTrack.contentHint = "music";
    }

    this.timeData = new Float32Array(new ArrayBuffer(this.analyser.fftSize * 4));
    this.startLoop();
  }

  private startLoop(): void {
    // 50 Hz (~20 ms tick) for responsive gate opening & accurate 150 ms hold
    this.timerId = window.setInterval(() => {
      this.analyser.getFloatTimeDomainData(this.timeData);
      let sumSq = 0;
      for (let i = 0; i < this.timeData.length; i++) {
        const s = this.timeData[i];
        sumSq += s * s;
      }
      const rms = Math.sqrt(sumSq / this.timeData.length);
      this.currentRms = rms;
      const db = rms > 1e-6 ? 20 * Math.log10(rms) : -100;
      this.currentDb = Math.max(-60, Math.min(0, db));

      const now = performance.now();
      const audioNow = this.ctx.currentTime;

      if (this.thresholdDb <= -60) {
        // Gate disabled / fully open
        if (!this.gateOpen) {
          this.gateOpen = true;
          this.gainNode.gain.setTargetAtTime(1, audioNow, 0.005);
        }
        return;
      }

      if (db >= this.thresholdDb) {
        this.lastAboveThresholdTs = now;
        if (!this.gateOpen) {
          this.gateOpen = true;
          this.gainNode.gain.setTargetAtTime(1, audioNow, 0.005);
        }
      } else if (this.gateOpen && now - this.lastAboveThresholdTs >= this.holdMs) {
        this.gateOpen = false;
        this.gainNode.gain.setTargetAtTime(0, audioNow, 0.025);
      }
    }, 20);
  }

  setThresholdDb(db: number): void {
    this.thresholdDb = Math.max(-60, Math.min(0, db));
    if (this.thresholdDb <= -60) {
      this.gateOpen = true;
      this.gainNode.gain.setTargetAtTime(1, this.ctx.currentTime, 0.005);
    }
  }

  getLevelDb(): number {
    return this.currentDb;
  }

  getNormalizedLevel(): number {
    return Math.min(1, this.currentRms * 3.2);
  }

  isGateOpen(): boolean {
    return this.gateOpen;
  }

  dispose(): void {
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    try {
      this.source.disconnect();
      this.monoSum.disconnect();
      this.analyser.disconnect();
      this.gainNode.disconnect();
    } catch {
      // ignore
    }
    this.outputStream.getTracks().forEach((t) => t.stop());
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
    // Saved output device may have been unplugged — fall back to system default!
    if (deviceId && deviceId !== "default") {
      try {
        await sinkable.setSinkId("");
      } catch {
        // ignore
      }
    }
  }
}

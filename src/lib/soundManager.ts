import { SoundSettings } from "../types/rtc";
import { applyOutputDevice, getSharedAudioContext } from "./audioEngine";

class SoundManager {
  private settings: SoundSettings = {
    masterVolume: 70,
    ringtoneEnabled: true,
    messageSoundEnabled: true,
    callSoundsEnabled: true,
    hoverSoundsEnabled: true,
  };

  private outputDeviceId = "default";
  private isDnd = false;
  private lastHoverTs = 0;
  private ringInterval: number | null = null;
  private sinkAudioEl: HTMLAudioElement | null = null;
  private sinkDestination: MediaStreamAudioDestinationNode | null = null;
  private useSinkRouting = false;

  configure(settings: SoundSettings, outputDeviceId: string, isDnd = false): void {
    this.settings = { ...settings };
    this.isDnd = isDnd;
    if (isDnd) {
      this.stopRing();
    }
    if (this.outputDeviceId !== outputDeviceId) {
      this.outputDeviceId = outputDeviceId;
      this.updateOutputSink(outputDeviceId).catch(() => {});
    }
  }

  private async updateOutputSink(deviceId: string): Promise<void> {
    if (typeof document === "undefined") return;

    if (!deviceId || deviceId === "default") {
      this.useSinkRouting = false;
      if (this.sinkAudioEl) {
        await applyOutputDevice(this.sinkAudioEl, "default");
      }
      return;
    }

    try {
      const ctx = getSharedAudioContext();
      if (!this.sinkDestination) {
        this.sinkDestination = ctx.createMediaStreamDestination();
      }
      if (!this.sinkAudioEl) {
        const el = document.createElement("audio");
        el.autoplay = true;
        el.style.display = "none";
        el.srcObject = this.sinkDestination.stream;
        document.body.appendChild(el);
        this.sinkAudioEl = el;
      }
      const sinkable = this.sinkAudioEl as HTMLAudioElement & {
        setSinkId?: (id: string) => Promise<void>;
      };
      if (typeof sinkable.setSinkId === "function") {
        await applyOutputDevice(this.sinkAudioEl, deviceId);
        await this.sinkAudioEl.play().catch(() => {});
        this.useSinkRouting = true;
      } else {
        this.useSinkRouting = false;
      }
    } catch {
      this.useSinkRouting = false;
    }
  }

  private getTargetNode(ctx: AudioContext): AudioNode {
    if (this.useSinkRouting && this.sinkDestination && this.sinkAudioEl) {
      if (this.sinkAudioEl.paused) {
        this.sinkAudioEl.play().catch(() => {});
      }
      return this.sinkDestination;
    }
    return ctx.destination;
  }

  private getVolumeScale(): number {
    return Math.max(0, Math.min(1, this.settings.masterVolume / 100));
  }

  private playTone(
    freq: number,
    durationSec: number,
    baseGain = 0.09,
    delaySec = 0,
    type: OscillatorType = "sine",
    endFreq?: number
  ): void {
    const volScale = this.getVolumeScale();
    if (volScale <= 0.001) return;

    try {
      const ctx = getSharedAudioContext();
      const target = this.getTargetNode(ctx);
      const now = ctx.currentTime + delaySec;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq && endFreq !== freq) {
        osc.frequency.exponentialRampToValueAtTime(endFreq, now + durationSec);
      }

      const peak = Math.max(0.0005, baseGain * volScale * 1.4);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(peak, now + Math.min(0.018, durationSec * 0.25));
      gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

      osc.connect(gain);
      gain.connect(target);
      osc.start(now);
      osc.stop(now + durationSec + 0.02);
    } catch {
      // Ignore autoplay/audio context errors
    }
  }

  startIncomingRing(): void {
    this.stopRing();
    if (!this.settings.ringtoneEnabled || this.isDnd) return;

    const pattern = () => {
      if (!this.settings.ringtoneEnabled) {
        this.stopRing();
        return;
      }
      this.playTone(587.33, 0.17, 0.1, 0, "sine"); // D5
      this.playTone(783.99, 0.2, 0.1, 0.18, "sine"); // G5
      this.playTone(880.0, 0.25, 0.09, 0.38, "sine"); // A5
      this.playTone(1174.66, 0.28, 0.06, 0.56, "triangle"); // D6 soft sparkle
    };

    pattern();
    this.ringInterval = window.setInterval(pattern, 2200);
  }

  startOutgoingRing(): void {
    this.stopRing();
    if (!this.settings.ringtoneEnabled) return;

    const pattern = () => {
      if (!this.settings.ringtoneEnabled) {
        this.stopRing();
        return;
      }
      this.playTone(425, 0.45, 0.055, 0, "sine");
      this.playTone(450, 0.45, 0.04, 0, "sine");
    };

    pattern();
    this.ringInterval = window.setInterval(pattern, 2800);
  }

  stopRing(): void {
    if (this.ringInterval !== null) {
      window.clearInterval(this.ringInterval);
      this.ringInterval = null;
    }
  }

  playMessageReceived(): void {
    if (!this.settings.messageSoundEnabled || this.isDnd) return;
    this.playTone(880, 0.075, 0.075, 0, "sine");
    this.playTone(1174.66, 0.12, 0.08, 0.07, "sine");
  }

  playCallJoin(): void {
    if (!this.settings.callSoundsEnabled) return;
    // Friendly upward two-tone (Discord-like)
    this.playTone(523.25, 0.13, 0.09, 0, "sine"); // C5
    this.playTone(783.99, 0.19, 0.095, 0.11, "sine"); // G5
  }

  playUserJoined(): void {
    if (!this.settings.callSoundsEnabled) return;
    this.playTone(587.33, 0.11, 0.075, 0, "sine"); // D5
    this.playTone(880.0, 0.16, 0.08, 0.095, "sine"); // A5
  }

  playCallLeave(): void {
    if (!this.settings.callSoundsEnabled) return;
    // Short downward two-tone
    this.playTone(659.25, 0.12, 0.08, 0, "sine"); // E5
    this.playTone(440.0, 0.19, 0.08, 0.11, "sine"); // A4
  }

  playMuteToggle(isMuted: boolean): void {
    if (!this.settings.callSoundsEnabled) return;
    if (isMuted) {
      // Subtle downward click/beep
      this.playTone(440, 0.075, 0.065, 0, "triangle", 310);
    } else {
      // Subtle upward click/beep
      this.playTone(480, 0.075, 0.065, 0, "triangle", 680);
    }
  }

  playTestSound(): void {
    this.playTone(587.33, 0.12, 0.09, 0, "sine");
    this.playTone(880.0, 0.16, 0.09, 0.1, "sine");
  }

  /**
   * Ultra-short (~15 ms), very soft tactile UI hover tick with 65 ms rate-limit cooldown.
   */
  playHoverTick(): void {
    if (!this.settings.hoverSoundsEnabled) return;
    const now = performance.now();
    if (now - this.lastHoverTs < 65) return;
    this.lastHoverTs = now;
    this.playTone(940, 0.016, 0.022, 0, "sine", 1180);
  }

  /**
   * Synthesized minigame sound effects routed through the chosen output sink.
   */
  playGameEvent(
    kind: "goal" | "win" | "hit" | "miss" | "drop" | "tick" | "correct" | "bounce"
  ): void {
    if (!this.settings.callSoundsEnabled) return;
    switch (kind) {
      case "goal":
        this.playTone(523.25, 0.14, 0.12, 0, "triangle");
        this.playTone(659.25, 0.14, 0.12, 0.1, "triangle");
        this.playTone(783.99, 0.25, 0.13, 0.2, "triangle");
        break;
      case "win":
        this.playTone(523.25, 0.13, 0.11, 0, "triangle");
        this.playTone(659.25, 0.13, 0.11, 0.11, "triangle");
        this.playTone(783.99, 0.13, 0.11, 0.22, "triangle");
        this.playTone(1046.5, 0.35, 0.13, 0.34, "triangle");
        break;
      case "hit":
        this.playTone(190, 0.18, 0.13, 0, "sawtooth", 70);
        break;
      case "miss":
        this.playTone(300, 0.12, 0.06, 0, "sine", 180);
        break;
      case "drop":
        this.playTone(360, 0.08, 0.08, 0, "triangle", 220);
        break;
      case "bounce":
        this.playTone(620, 0.04, 0.05, 0, "sine", 420);
        break;
      case "tick":
        this.playTone(880, 0.04, 0.05, 0, "sine");
        break;
      case "correct":
        this.playTone(659.25, 0.1, 0.1, 0, "sine");
        this.playTone(987.77, 0.18, 0.11, 0.09, "sine");
        break;
    }
  }
}

export const soundManager = new SoundManager();

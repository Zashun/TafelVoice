import { getSharedAudioContext } from "./audioEngine";

let ringInterval: number | null = null;

function playTone(freq: number, durationSec: number, gainPeak = 0.09, delaySec = 0): void {
  try {
    const ctx = getSharedAudioContext();
    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  } catch {
    // Ignore autoplay/audio context errors
  }
}

export function startIncomingRing(): void {
  stopRing();
  const pattern = () => {
    playTone(587.33, 0.18, 0.1, 0); // D5
    playTone(783.99, 0.22, 0.1, 0.2); // G5
    playTone(880.0, 0.26, 0.08, 0.44); // A5
  };
  pattern();
  ringInterval = window.setInterval(pattern, 2200);
}

export function startOutgoingRing(): void {
  stopRing();
  const pattern = () => {
    playTone(440, 0.45, 0.055, 0);
    playTone(480, 0.45, 0.045, 0);
  };
  pattern();
  ringInterval = window.setInterval(pattern, 2800);
}

export function stopRing(): void {
  if (ringInterval !== null) {
    window.clearInterval(ringInterval);
    ringInterval = null;
  }
}

export function playCallChime(kind: "join" | "leave"): void {
  if (kind === "join") {
    playTone(523.25, 0.14, 0.08, 0);
    playTone(659.25, 0.18, 0.08, 0.12);
  } else {
    playTone(523.25, 0.14, 0.07, 0);
    playTone(392.0, 0.2, 0.07, 0.12);
  }
}

import { SoundboardClip, SoundboardSettings } from "../types/rtc";
import { applyOutputDevice, getSharedAudioContext } from "./audioEngine";

const CUSTOM_CLIPS_STORAGE_KEY = "tafelvoice:soundboard:clips:v1";
const MAX_CLIP_BYTES = 1.5 * 1024 * 1024; // 1.5 MB per custom clip

export const BUILTIN_SOUNDBOARD_CLIPS: SoundboardClip[] = [
  { id: "badumtss", label: "Ba-Dum-Tss", emoji: "🥁", builtin: true },
  { id: "airhorn", label: "Airhorn", emoji: "📯", builtin: true },
  { id: "fanfare", label: "Sieg / Fanfare", emoji: "🏆", builtin: true },
  { id: "sadtrombone", label: "Sad Trombone", emoji: "😢", builtin: true },
  { id: "alarm", label: "Alarm", emoji: "🚨", builtin: true },
  { id: "levelup", label: "Level Up", emoji: "✨", builtin: true },
];

export function loadCustomSoundboardClips(): SoundboardClip[] {
  try {
    const raw = localStorage.getItem(CUSTOM_CLIPS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SoundboardClip[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCustomSoundboardClips(clips: SoundboardClip[]): void {
  try {
    localStorage.setItem(CUSTOM_CLIPS_STORAGE_KEY, JSON.stringify(clips));
  } catch {
    // ignore quota errors
  }
}

export async function readAudioFileAsClip(file: File): Promise<SoundboardClip> {
  if (file.size > MAX_CLIP_BYTES) {
    throw new Error("Audio-Clip darf maximal 1,5 MB groß sein.");
  }
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Datei konnte nicht gelesen werden."));
    reader.readAsDataURL(file);
  });

  const cleanLabel = file.name.replace(/\.[^.]+$/, "").slice(0, 22) || "Clip";
  return {
    id: `custom-${Date.now().toString(36)}`,
    label: cleanLabel,
    emoji: "🎵",
    builtin: false,
    audioDataUrl: dataUrl,
  };
}

function playSynthNote(
  ctx: AudioContext,
  freq: number,
  startOffset: number,
  duration: number,
  gainVal: number,
  type: OscillatorType = "sine",
  endFreq?: number
): void {
  const now = ctx.currentTime + startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  if (endFreq) {
    osc.frequency.exponentialRampToValueAtTime(endFreq, now + duration);
  }
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.001, gainVal), now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.03);
}

function playNoiseBurst(ctx: AudioContext, startOffset: number, duration: number, gainVal: number): void {
  const bufferSize = Math.floor(ctx.sampleRate * duration);
  const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < bufferSize; i++) {
    data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.35));
  }
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = "highpass";
  filter.frequency.value = 3500;
  const gain = ctx.createGain();
  gain.gain.value = gainVal;
  src.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  src.start(ctx.currentTime + startOffset);
}

export async function playSoundboardClip(
  clipId: string,
  customAudioDataUrl: string | undefined,
  settings: SoundboardSettings,
  outputDeviceId: string
): Promise<void> {
  if (settings.muted || settings.volume <= 0) return;
  const vol = Math.max(0, Math.min(1, settings.volume / 100));

  if (customAudioDataUrl) {
    try {
      const audio = new Audio(customAudioDataUrl);
      audio.volume = vol;
      await applyOutputDevice(audio, outputDeviceId);
      await audio.play();
    } catch {
      // ignore playback error
    }
    return;
  }

  try {
    const ctx = getSharedAudioContext();
    const g = 0.22 * vol;

    switch (clipId) {
      case "badumtss":
        playSynthNote(ctx, 130, 0, 0.14, g * 1.1, "triangle", 75);
        playSynthNote(ctx, 190, 0.16, 0.12, g, "triangle", 110);
        playNoiseBurst(ctx, 0.3, 0.45, g * 0.85);
        break;
      case "airhorn":
        for (const t of [0, 0.18, 0.36]) {
          playSynthNote(ctx, 415, t, t === 0.36 ? 0.55 : 0.14, g * 0.7, "sawtooth");
          playSynthNote(ctx, 422, t, t === 0.36 ? 0.55 : 0.14, g * 0.7, "sawtooth");
          playSynthNote(ctx, 622, t, t === 0.36 ? 0.55 : 0.14, g * 0.45, "sawtooth");
        }
        break;
      case "fanfare":
        playSynthNote(ctx, 523.25, 0, 0.14, g, "triangle");
        playSynthNote(ctx, 659.25, 0.13, 0.14, g, "triangle");
        playSynthNote(ctx, 783.99, 0.26, 0.14, g, "triangle");
        playSynthNote(ctx, 1046.5, 0.4, 0.42, g * 1.1, "triangle");
        break;
      case "sadtrombone":
        playSynthNote(ctx, 311.13, 0, 0.28, g, "sawtooth");
        playSynthNote(ctx, 293.66, 0.3, 0.28, g, "sawtooth");
        playSynthNote(ctx, 277.18, 0.6, 0.28, g, "sawtooth");
        playSynthNote(ctx, 261.63, 0.9, 0.55, g, "sawtooth", 238);
        break;
      case "alarm":
        playSynthNote(ctx, 720, 0, 0.22, g * 0.8, "square", 980);
        playSynthNote(ctx, 980, 0.23, 0.22, g * 0.8, "square", 720);
        playSynthNote(ctx, 720, 0.46, 0.22, g * 0.8, "square", 980);
        break;
      case "levelup":
      default:
        playSynthNote(ctx, 440, 0, 0.1, g, "sine");
        playSynthNote(ctx, 554.37, 0.09, 0.1, g, "sine");
        playSynthNote(ctx, 659.25, 0.18, 0.1, g, "sine");
        playSynthNote(ctx, 880, 0.27, 0.3, g * 1.1, "sine");
        break;
    }
  } catch {
    // ignore audio context errors
  }
}

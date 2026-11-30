import { useEffect, useState } from "react";
import { Gauge, Monitor, Sparkles, X } from "lucide-react";
import {
  SCREENSHARE_BITRATE_OPTIONS,
  ScreenShareBitrateMbps,
  ScreenShareConfig,
  ScreenShareFps,
  ScreenShareResolution,
  getRecommendedScreenBitrate,
} from "../types/rtc";

interface ScreenshareSetupModalProps {
  open: boolean;
  initialConfig: ScreenShareConfig;
  onClose: () => void;
  onStart: (config: ScreenShareConfig) => void;
}

const RESOLUTIONS: Array<{ id: ScreenShareResolution; label: string; desc: string }> = [
  { id: "source", label: "Quelle (Nativ)", desc: "Original-Auflösung" },
  { id: "1440p", label: "1440p", desc: "2560 × 1440" },
  { id: "1080p", label: "1080p", desc: "1920 × 1080" },
  { id: "720p", label: "720p", desc: "1280 × 720" },
];

export function ScreenshareSetupModal({
  open,
  initialConfig,
  onClose,
  onStart,
}: ScreenshareSetupModalProps) {
  const [resolution, setResolution] = useState<ScreenShareResolution>(initialConfig.resolution);
  const [fps, setFps] = useState<ScreenShareFps>(initialConfig.fps);
  const [bitrateMbps, setBitrateMbps] = useState<ScreenShareBitrateMbps>(
    initialConfig.bitrateMbps
  );

  useEffect(() => {
    if (open) {
      setResolution(initialConfig.resolution);
      setFps(initialConfig.fps);
      setBitrateMbps(initialConfig.bitrateMbps);
    }
  }, [open, initialConfig]);

  if (!open) return null;

  const rec = getRecommendedScreenBitrate(resolution, fps);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-white/10 bg-[#13161f] p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/[0.07] pb-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-rose-500/15 text-rose-400">
              <Monitor className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">Bildschirm teilen – Setup</h2>
              <p className="text-[11px] text-zinc-400">
                Wähle Auflösung, Framerate & maximale Stream-Bitrate
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          {/* Resolution */}
          <div>
            <span className="mb-1.5 block text-xs font-medium text-zinc-300">Auflösung</span>
            <div className="grid grid-cols-2 gap-2">
              {RESOLUTIONS.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => {
                    setResolution(r.id);
                    const nextRec = getRecommendedScreenBitrate(r.id, fps);
                    setBitrateMbps(nextRec.recommendedMbps);
                  }}
                  className={`rounded-xl border px-3 py-2 text-left transition-colors ${
                    resolution === r.id
                      ? "border-rose-500/60 bg-rose-500/20 text-white"
                      : "border-white/[0.08] bg-[#0d0f14] text-zinc-300 hover:bg-white/[0.05]"
                  }`}
                >
                  <div className="text-xs font-semibold">{r.label}</div>
                  <div className="text-[10px] text-zinc-400">{r.desc}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Framerate */}
          <div>
            <span className="mb-1.5 block text-xs font-medium text-zinc-300">Framerate</span>
            <div className="grid grid-cols-2 gap-2">
              {([60, 30] as ScreenShareFps[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => {
                    setFps(f);
                    const nextRec = getRecommendedScreenBitrate(resolution, f);
                    setBitrateMbps(nextRec.recommendedMbps);
                  }}
                  className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                    fps === f
                      ? "border-indigo-500/60 bg-indigo-500/20 text-white"
                      : "border-white/[0.08] bg-[#0d0f14] text-zinc-300 hover:bg-white/[0.05]"
                  }`}
                >
                  {f} FPS {f === 60 ? "(Standard · Flüssig)" : "(Detail / Sparsam)"}
                </button>
              ))}
            </div>
          </div>

          {/* Bitrate Dropdown + Dynamic Recommendation */}
          <div className="rounded-xl border border-white/[0.07] bg-[#0d0f14]/80 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="screenshare-bitrate-select"
                className="flex items-center gap-1.5 text-xs font-medium text-zinc-200"
              >
                <Gauge className="h-3.5 w-3.5 text-amber-400" />
                <span>Max. Bitrate</span>
              </label>
              <select
                id="screenshare-bitrate-select"
                value={bitrateMbps}
                onChange={(e) =>
                  setBitrateMbps(Number(e.target.value) as ScreenShareBitrateMbps)
                }
                className="rounded-lg border border-white/10 bg-[#151924] px-2.5 py-1.5 font-mono text-xs font-semibold text-white focus:border-indigo-500 focus:outline-none"
              >
                {SCREENSHARE_BITRATE_OPTIONS.map((mbps) => (
                  <option key={mbps} value={mbps}>
                    {mbps} Mbit/s
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-1.5 text-[11px] text-emerald-300">
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <span>{rec.label}</span>
            </div>
          </div>
        </div>

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-white/10 px-4 py-2 text-xs font-medium text-zinc-300 hover:bg-white/10"
          >
            Abbrechen
          </button>
          <button
            type="button"
            onClick={() => onStart({ resolution, fps, bitrateMbps })}
            className="inline-flex items-center gap-1.5 rounded-xl bg-rose-500 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-400 transition-colors"
          >
            <Monitor className="h-3.5 w-3.5" />
            <span>Bildschirm auswählen</span>
          </button>
        </div>
      </div>
    </div>
  );
}

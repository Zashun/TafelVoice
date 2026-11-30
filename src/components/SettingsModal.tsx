import { Headphones, Mic, Monitor, RefreshCw, Sliders, Video, X } from "lucide-react";
import {
  AudioProcessingSettings,
  VIDEO_QUALITY_PRESETS,
  VideoQualityPreset,
} from "../types/rtc";

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  audioInputs: MediaDeviceInfo[];
  audioOutputs: MediaDeviceInfo[];
  videoInputs: MediaDeviceInfo[];
  selectedMicId: string;
  selectedOutputId: string;
  selectedCamId: string;
  audioProcessing: AudioProcessingSettings;
  webcamQuality: VideoQualityPreset;
  screenQuality: VideoQualityPreset;
  appVersion: string;
  checkingUpdate: boolean;
  updateCheckNote: string | null;
  onSelectMic: (id: string) => void;
  onSelectOutput: (id: string) => void;
  onSelectCam: (id: string) => void;
  onChangeAudioProcessing: (next: AudioProcessingSettings) => void;
  onChangeWebcamQuality: (preset: VideoQualityPreset) => void;
  onChangeScreenQuality: (preset: VideoQualityPreset) => void;
  onCheckForUpdates: () => void;
}

export function SettingsModal({
  open,
  onClose,
  audioInputs,
  audioOutputs,
  videoInputs,
  selectedMicId,
  selectedOutputId,
  selectedCamId,
  audioProcessing,
  webcamQuality,
  screenQuality,
  appVersion,
  checkingUpdate,
  updateCheckNote,
  onSelectMic,
  onSelectOutput,
  onSelectCam,
  onChangeAudioProcessing,
  onChangeWebcamQuality,
  onChangeScreenQuality,
  onCheckForUpdates,
}: SettingsModalProps) {
  if (!open) return null;

  const presets = Object.values(VIDEO_QUALITY_PRESETS);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl max-h-[88vh] overflow-y-auto rounded-2xl border border-white/10 bg-[#13161f] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/[0.07] pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400">
              <Sliders className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">Audio- & Video-Einstellungen</h2>
              <p className="text-xs text-zinc-400">
                Studio-Opus 256 kbit/s CBR Stereo (48 kHz) · LAN-Priorisierung aktiv
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 space-y-5">
          {/* Devices */}
          <div className="space-y-3">
            <label className="block">
              <span className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-zinc-300">
                <Mic className="h-3.5 w-3.5 text-indigo-400" />
                Mikrofon (Eingabegerät)
              </span>
              <select
                value={selectedMicId}
                onChange={(e) => onSelectMic(e.target.value)}
                className="w-full rounded-xl border border-white/10 bg-[#0d0f14] px-3 py-2 text-sm text-zinc-100 focus:border-indigo-500 focus:outline-none"
              >
                <option value="default">Standard-Mikrofon</option>
                {audioInputs.map((d, idx) => (
                  <option key={d.deviceId || idx} value={d.deviceId}>
                    {d.label || `Mikrofon ${idx + 1}`}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-zinc-300">
                <Headphones className="h-3.5 w-3.5 text-emerald-400" />
                Kopfhörer / Ausgabe (setSinkId)
              </span>
              <select
                value={selectedOutputId}
                onChange={(e) => onSelectOutput(e.target.value)}
                className="w-full rounded-xl border border-white/10 bg-[#0d0f14] px-3 py-2 text-sm text-zinc-100 focus:border-indigo-500 focus:outline-none"
              >
                <option value="default">Standard-Ausgabegerät</option>
                {audioOutputs.map((d, idx) => (
                  <option key={d.deviceId || idx} value={d.deviceId}>
                    {d.label || `Ausgabe ${idx + 1}`}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-zinc-300">
                <Video className="h-3.5 w-3.5 text-violet-400" />
                Webcam
              </span>
              <select
                value={selectedCamId}
                onChange={(e) => onSelectCam(e.target.value)}
                className="w-full rounded-xl border border-white/10 bg-[#0d0f14] px-3 py-2 text-sm text-zinc-100 focus:border-indigo-500 focus:outline-none"
              >
                <option value="default">Standard-Webcam</option>
                {videoInputs.map((d, idx) => (
                  <option key={d.deviceId || idx} value={d.deviceId}>
                    {d.label || `Kamera ${idx + 1}`}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Studio Audio DSP Toggles */}
          <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                  Browser-Audiofilter (Studio / OBS)
                </h3>
                <p className="mt-0.5 text-[11px] text-zinc-400">
                  Standardmäßig alle deaktiviert, damit XLR- & Studio-Mikrofone unverfälscht
                  übertragen werden.
                </p>
              </div>
            </div>

            <div className="mt-3 space-y-2.5">
              {(
                [
                  {
                    key: "echoCancellation",
                    label: "Echo-Unterdrückung (Echo Cancellation)",
                    desc: "Nur bei offenen Lautsprechern ohne Kopfhörer einschalten",
                  },
                  {
                    key: "noiseSuppression",
                    label: "Rauschunterdrückung (Noise Suppression)",
                    desc: "Deaktiviert lassen für unverfälschten Studio-Klang / OBS-Filter",
                  },
                  {
                    key: "autoGainControl",
                    label: "Automatische Pegelregelung (Auto Gain Control)",
                    desc: "Deaktiviert lassen für konstante XLR-/Interface-Dynamik",
                  },
                ] as const
              ).map((item) => {
                const checked = audioProcessing[item.key];
                return (
                  <div
                    key={item.key}
                    className="flex items-center justify-between gap-3 rounded-lg bg-[#0d0f14]/80 px-3 py-2"
                  >
                    <div>
                      <div className="text-xs font-medium text-zinc-200">{item.label}</div>
                      <div className="text-[11px] text-zinc-500">{item.desc}</div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={checked}
                      onClick={() =>
                        onChangeAudioProcessing({
                          ...audioProcessing,
                          [item.key]: !checked,
                        })
                      }
                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                        checked ? "bg-indigo-500" : "bg-zinc-700"
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                          checked ? "translate-x-4.5" : "translate-x-1"
                        }`}
                      />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Video & Screenshare Quality */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3.5">
              <div className="mb-2 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-200">
                  <Video className="h-3.5 w-3.5 text-indigo-400" />
                  Webcam-Qualität
                </span>
                <span className="font-mono text-[10px] text-zinc-400">max 2 Mbit/s</span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {presets.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onChangeWebcamQuality(p.id)}
                    className={`rounded-lg px-2 py-1.5 text-xs font-medium transition-colors ${
                      webcamQuality === p.id
                        ? "bg-indigo-500 text-white"
                        : "bg-[#0d0f14] text-zinc-400 hover:bg-white/10 hover:text-zinc-200"
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3.5">
              <div className="mb-2 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-200">
                  <Monitor className="h-3.5 w-3.5 text-rose-400" />
                  Screenshare-Qualität
                </span>
                <span className="font-mono text-[10px] text-zinc-400">max 6 Mbit/s</span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {presets.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onChangeScreenQuality(p.id)}
                    className={`rounded-lg px-2 py-1.5 text-xs font-medium transition-colors ${
                      screenQuality === p.id
                        ? "bg-rose-500 text-white"
                        : "bg-[#0d0f14] text-zinc-400 hover:bg-white/10 hover:text-zinc-200"
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.07] pt-4">
          <div className="flex items-center gap-2.5">
            <span className="font-mono text-xs text-zinc-400">
              TafelVoice v{appVersion}
              {updateCheckNote ? ` · ${updateCheckNote}` : ""}
            </span>
            <button
              type="button"
              disabled={checkingUpdate}
              onClick={onCheckForUpdates}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-white/10 disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checkingUpdate ? "animate-spin" : ""}`} />
              <span>{checkingUpdate ? "Prüfe…" : "Nach Updates suchen"}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-indigo-500 px-5 py-2 text-sm font-medium text-white hover:bg-indigo-400 transition-colors"
          >
            Fertig
          </button>
        </div>
      </div>
    </div>
  );
}

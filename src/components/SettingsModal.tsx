import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Camera,
  Headphones,
  Mic,
  Monitor,
  RefreshCw,
  Sliders,
  Square,
  Video,
  Volume2,
  X,
} from "lucide-react";
import {
  VoiceGatePipeline,
  VideoTrackInfo,
  applyOutputDevice,
  applyWebcamConstraints,
  captureMicrophone,
  captureWebcam,
  getTrackVideoInfo,
} from "../lib/audioEngine";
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
  voiceGateThresholdDb: number;
  webcamQuality: VideoQualityPreset;
  screenQuality: VideoQualityPreset;
  activeWebcamStream: MediaStream | null;
  appVersion: string;
  checkingUpdate: boolean;
  updateCheckNote: string | null;
  onSelectMic: (id: string) => void;
  onSelectOutput: (id: string) => void;
  onSelectCam: (id: string) => void;
  onChangeAudioProcessing: (next: AudioProcessingSettings) => void;
  onChangeVoiceGateThreshold: (db: number) => void;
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
  voiceGateThresholdDb,
  webcamQuality,
  screenQuality,
  activeWebcamStream,
  appVersion,
  checkingUpdate,
  updateCheckNote,
  onSelectMic,
  onSelectOutput,
  onSelectCam,
  onChangeAudioProcessing,
  onChangeVoiceGateThreshold,
  onChangeWebcamQuality,
  onChangeScreenQuality,
  onCheckForUpdates,
}: SettingsModalProps) {
  // Mic test loopback state
  const [micTestActive, setMicTestActive] = useState(false);
  const [micTestError, setMicTestError] = useState<string | null>(null);
  const [liveDb, setLiveDb] = useState(-60);
  const [gateOpen, setGateOpen] = useState(true);
  const testAudioElRef = useRef<HTMLAudioElement | null>(null);
  const testRawStreamRef = useRef<MediaStream | null>(null);
  const testGateRef = useRef<VoiceGatePipeline | null>(null);
  const meterTimerRef = useRef<number | null>(null);

  // Local webcam preview state (when not already in a call with webcam)
  const [previewEnabled, setPreviewEnabled] = useState(false);
  const [previewStream, setPreviewStream] = useState<MediaStream | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [videoInfo, setVideoInfo] = useState<VideoTrackInfo | null>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const previewStreamRef = useRef<MediaStream | null>(null);
  const previewCamIdRef = useRef<string>(selectedCamId);

  const stopMicTest = useCallback(() => {
    if (meterTimerRef.current !== null) {
      window.clearInterval(meterTimerRef.current);
      meterTimerRef.current = null;
    }
    testGateRef.current?.dispose();
    testGateRef.current = null;
    testRawStreamRef.current?.getTracks().forEach((t) => t.stop());
    testRawStreamRef.current = null;
    if (testAudioElRef.current) {
      testAudioElRef.current.srcObject = null;
    }
    setMicTestActive(false);
    setLiveDb(-60);
    setGateOpen(true);
  }, []);

  const stopLocalPreview = useCallback(() => {
    if (previewStreamRef.current) {
      previewStreamRef.current.getTracks().forEach((t) => t.stop());
      previewStreamRef.current = null;
    }
    setPreviewStream(null);
    setPreviewEnabled(false);
    setPreviewError(null);
  }, []);

  // Automatically stop mic test & local preview whenever Settings closes
  useEffect(() => {
    if (!open) {
      stopMicTest();
      stopLocalPreview();
    }
  }, [open, stopMicTest, stopLocalPreview]);

  useEffect(() => {
    return () => {
      stopMicTest();
      stopLocalPreview();
    };
  }, [stopMicTest, stopLocalPreview]);

  // Start / restart mic test when active or mic/DSP changes
  useEffect(() => {
    if (!open || !micTestActive) return;

    let cancelled = false;
    setMicTestError(null);

    (async () => {
      try {
        // Tear down previous loop before re-capturing
        if (meterTimerRef.current !== null) {
          window.clearInterval(meterTimerRef.current);
          meterTimerRef.current = null;
        }
        testGateRef.current?.dispose();
        testGateRef.current = null;
        testRawStreamRef.current?.getTracks().forEach((t) => t.stop());
        testRawStreamRef.current = null;

        const raw = await captureMicrophone(selectedMicId, audioProcessing);
        if (cancelled) {
          raw.getTracks().forEach((t) => t.stop());
          return;
        }

        const gate = new VoiceGatePipeline(raw, voiceGateThresholdDb);
        testRawStreamRef.current = raw;
        testGateRef.current = gate;

        const audioEl = testAudioElRef.current;
        if (audioEl) {
          audioEl.srcObject = gate.outputStream;
          audioEl.volume = 1;
          audioEl.muted = false;
          await applyOutputDevice(audioEl, selectedOutputId);
          await audioEl.play().catch(() => {});
        }

        meterTimerRef.current = window.setInterval(() => {
          if (!testGateRef.current) return;
          setLiveDb(Math.round(testGateRef.current.getLevelDb()));
          setGateOpen(testGateRef.current.isGateOpen());
        }, 40);
      } catch (err) {
        if (!cancelled) {
          setMicTestError(
            err instanceof Error ? `Mikrofon-Test fehlgeschlagen: ${err.message}` : "Mikrofonfehler"
          );
          stopMicTest();
        }
      }
    })();

    return () => {
      cancelled = true;
    };
    // Intentionally omit voiceGateThresholdDb & selectedOutputId so slider/output changes don't restart capture
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, micTestActive, selectedMicId, audioProcessing]);

  // Update VoiceGate threshold live during mic test
  useEffect(() => {
    testGateRef.current?.setThresholdDb(voiceGateThresholdDb);
  }, [voiceGateThresholdDb]);

  // Update output device live during mic test
  useEffect(() => {
    if (micTestActive && testAudioElRef.current) {
      applyOutputDevice(testAudioElRef.current, selectedOutputId);
    }
  }, [micTestActive, selectedOutputId]);

  // Manage local webcam preview when NOT already sharing webcam in a call
  useEffect(() => {
    if (!open || activeWebcamStream || !previewEnabled) {
      if (previewStreamRef.current) {
        previewStreamRef.current.getTracks().forEach((t) => t.stop());
        previewStreamRef.current = null;
        setPreviewStream(null);
      }
      return;
    }

    let cancelled = false;
    setPreviewError(null);

    (async () => {
      const existing = previewStreamRef.current;
      const existingTrack = existing?.getVideoTracks()[0];
      const sameCam = previewCamIdRef.current === selectedCamId;

      if (existing && existingTrack && sameCam && existingTrack.readyState === "live") {
        const ok = await applyWebcamConstraints(existingTrack, webcamQuality);
        if (ok && !cancelled) {
          setVideoInfo(getTrackVideoInfo(existing));
          return;
        }
      }

      // Cleanly rebuild preview stream for new camera or resolution/FPS
      if (previewStreamRef.current) {
        previewStreamRef.current.getTracks().forEach((t) => t.stop());
        previewStreamRef.current = null;
      }

      try {
        const stream = await captureWebcam(selectedCamId, webcamQuality);
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        previewCamIdRef.current = selectedCamId;
        previewStreamRef.current = stream;
        setPreviewStream(stream);
        setVideoInfo(getTrackVideoInfo(stream));
      } catch (err) {
        if (!cancelled) {
          setPreviewError(
            err instanceof Error ? `Webcam-Vorschau fehlgeschlagen: ${err.message}` : "Webcam-Fehler"
          );
          setPreviewEnabled(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, activeWebcamStream, previewEnabled, selectedCamId, webcamQuality]);

  // Bind whichever webcam stream is active (live call cam or settings preview) to <video>
  const displayedWebcamStream = activeWebcamStream || previewStream;

  useEffect(() => {
    const el = previewVideoRef.current;
    if (!el) return;
    if (displayedWebcamStream) {
      el.srcObject = displayedWebcamStream;
      el.play().catch(() => {});
      const updateInfo = () => setVideoInfo(getTrackVideoInfo(displayedWebcamStream));
      updateInfo();
      const timer = window.setInterval(updateInfo, 800);
      return () => window.clearInterval(timer);
    } else {
      el.srcObject = null;
      setVideoInfo(null);
    }
  }, [displayedWebcamStream, webcamQuality, selectedCamId]);

  // Deduplicate devices and ensure saved deviceId never visually resets to "default"
  const filteredAudioInputs = useMemo(
    () => audioInputs.filter((d) => d.deviceId && d.deviceId !== "default"),
    [audioInputs]
  );
  const filteredAudioOutputs = useMemo(
    () => audioOutputs.filter((d) => d.deviceId && d.deviceId !== "default"),
    [audioOutputs]
  );
  const filteredVideoInputs = useMemo(
    () => videoInputs.filter((d) => d.deviceId && d.deviceId !== "default"),
    [videoInputs]
  );

  const micSavedMissing =
    selectedMicId !== "default" &&
    !filteredAudioInputs.some((d) => d.deviceId === selectedMicId);
  const outputSavedMissing =
    selectedOutputId !== "default" &&
    !filteredAudioOutputs.some((d) => d.deviceId === selectedOutputId);
  const camSavedMissing =
    selectedCamId !== "default" &&
    !filteredVideoInputs.some((d) => d.deviceId === selectedCamId);

  if (!open) return null;

  const presets = Object.values(VIDEO_QUALITY_PRESETS);
  const levelPct = Math.max(0, Math.min(100, ((liveDb + 60) / 60) * 100));
  const thresholdPct = Math.max(0, Math.min(100, ((voiceGateThresholdDb + 60) / 60) * 100));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      {/* Hidden loopback audio element for Mic-Test */}
      <audio ref={testAudioElRef} autoPlay playsInline className="hidden" />

      <div
        className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-white/10 bg-[#13161f] p-6 shadow-2xl"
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
                {micSavedMissing && (
                  <option value={selectedMicId}>Gespeichertes Mikrofon (nicht verbunden)</option>
                )}
                {filteredAudioInputs.map((d, idx) => (
                  <option key={d.deviceId} value={d.deviceId}>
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
                {outputSavedMissing && (
                  <option value={selectedOutputId}>
                    Gespeichertes Ausgabegerät (nicht verbunden)
                  </option>
                )}
                {filteredAudioOutputs.map((d, idx) => (
                  <option key={d.deviceId} value={d.deviceId}>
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
                {camSavedMissing && (
                  <option value={selectedCamId}>Gespeicherte Webcam (nicht verbunden)</option>
                )}
                {filteredVideoInputs.map((d, idx) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Kamera ${idx + 1}`}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Mic Test & Manual Voicegate (Noise Gate) */}
          <div className="rounded-xl border border-indigo-500/20 bg-indigo-500/[0.04] p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-indigo-200">
                  Mikrofon-Test & Voicegate (Noise Gate)
                </h3>
                <p className="mt-0.5 text-[11px] text-zinc-400">
                  Höre dein Mikrofon über das gewählte Ausgabegerät ab und stelle die
                  Auslöseschwelle (inkl. 150 ms Hold-Time) ein.
                </p>
              </div>

              <button
                type="button"
                onClick={() => (micTestActive ? stopMicTest() : setMicTestActive(true))}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
                  micTestActive
                    ? "bg-rose-500/20 border border-rose-500/40 text-rose-200 hover:bg-rose-500/30"
                    : "bg-indigo-500 text-white hover:bg-indigo-400"
                }`}
              >
                {micTestActive ? (
                  <>
                    <Square className="h-3.5 w-3.5 fill-current" />
                    <span>Test stoppen</span>
                  </>
                ) : (
                  <>
                    <Volume2 className="h-3.5 w-3.5" />
                    <span>Mikrofon testen</span>
                  </>
                )}
              </button>
            </div>

            {micTestError && (
              <p className="text-xs text-rose-400">{micTestError}</p>
            )}

            {/* Live dB Level Bar + Visual Threshold Marker */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-zinc-400">
                  Live-Pegel:{" "}
                  <span className="font-mono font-semibold text-zinc-100">
                    {micTestActive ? `${liveDb} dB` : "– dB"}
                  </span>
                </span>
                <span
                  className={`font-mono text-[11px] font-medium ${
                    !micTestActive
                      ? "text-zinc-500"
                      : gateOpen
                        ? "text-emerald-400"
                        : "text-amber-400"
                  }`}
                >
                  {!micTestActive
                    ? "Test pausiert"
                    : gateOpen
                      ? "Gate offen (Übertragung aktiv)"
                      : "Gate geschlossen (Stille)"}
                </span>
              </div>

              <div className="relative h-4 w-full overflow-hidden rounded-lg border border-white/10 bg-[#0d0f14]">
                {/* Filled live level bar */}
                <div
                  className={`h-full transition-[width] duration-75 ${
                    gateOpen
                      ? "bg-gradient-to-r from-emerald-500 via-emerald-400 to-amber-400"
                      : "bg-zinc-600/70"
                  }`}
                  style={{ width: `${micTestActive ? levelPct : 0}%` }}
                />

                {/* Visual Threshold Line */}
                <div
                  className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.9)]"
                  style={{ left: `${thresholdPct}%` }}
                  title={`Voicegate-Schwelle: ${voiceGateThresholdDb} dB`}
                />
              </div>

              <div className="flex justify-between font-mono text-[10px] text-zinc-500">
                <span>-60 dB</span>
                <span>-40 dB</span>
                <span>-20 dB</span>
                <span>0 dB</span>
              </div>
            </div>

            {/* Threshold Slider */}
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-zinc-200">Voicegate-Schwellenwert</span>
                <span className="font-mono text-xs font-semibold text-indigo-300">
                  {voiceGateThresholdDb <= -60
                    ? "Aus (-60 dB)"
                    : `${voiceGateThresholdDb} dB`}
                </span>
              </div>
              <input
                type="range"
                min={-60}
                max={0}
                step={1}
                value={voiceGateThresholdDb}
                onChange={(e) => onChangeVoiceGateThreshold(Number(e.target.value))}
                className="tv-slider w-full"
                aria-label="Voicegate Schwellenwert in dB"
              />
            </div>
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

          {/* Video & Screenshare Quality + Live Webcam Preview */}
          <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-300">
                <Camera className="h-3.5 w-3.5 text-violet-400" />
                <span>Kamera-Vorschau & Qualität</span>
              </div>
              {!activeWebcamStream && (
                <button
                  type="button"
                  onClick={() => setPreviewEnabled((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                    previewEnabled
                      ? "bg-rose-500/20 text-rose-300 hover:bg-rose-500/30"
                      : "bg-white/[0.07] text-zinc-200 hover:bg-white/15"
                  }`}
                >
                  <Video className="h-3.5 w-3.5" />
                  <span>{previewEnabled ? "Vorschau stoppen" : "Vorschau starten"}</span>
                </button>
              )}
            </div>

            {previewError && <p className="text-xs text-rose-400">{previewError}</p>}

            <div className="overflow-hidden rounded-xl border border-white/10 bg-[#0d0f14]">
              {displayedWebcamStream ? (
                <video
                  ref={previewVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className="aspect-video w-full object-cover scale-x-[-1]"
                />
              ) : (
                <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 text-xs text-zinc-500">
                  <Video className="h-6 w-6 text-zinc-600" />
                  <span>Klicke auf „Vorschau starten“, um Kamera, Auflösung & FPS zu testen</span>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between text-[11px] text-zinc-400">
              <span>
                {activeWebcamStream
                  ? "Live-Stream aus aktivem Call"
                  : previewEnabled
                    ? "Lokale Kamera-Vorschau aktiv"
                    : "Vorschau inaktiv"}
              </span>
              <span className="font-mono text-zinc-200">
                {videoInfo
                  ? `Aktiv: ${videoInfo.width}×${videoInfo.height} · ${videoInfo.fps} FPS`
                  : `Ziel: ${VIDEO_QUALITY_PRESETS[webcamQuality].label}`}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 pt-1">
              <div className="rounded-xl border border-white/[0.07] bg-[#0d0f14]/60 p-3">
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

              <div className="rounded-xl border border-white/[0.07] bg-[#0d0f14]/60 p-3">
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

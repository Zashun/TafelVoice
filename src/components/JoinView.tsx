import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Eye,
  EyeOff,
  Headphones,
  Lock,
  Mic,
  MicOff,
  Radio,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Sparkles,
  Video,
  VideoOff,
  Wifi,
} from "lucide-react";

interface JoinViewProps {
  roomName: string;
  password: string;
  rememberPassword: boolean;
  displayName: string;
  startMuted: boolean;
  isConnecting: boolean;
  statusMessage: string;
  hasError: boolean;
  audioInputs: MediaDeviceInfo[];
  audioOutputs: MediaDeviceInfo[];
  videoInputs: MediaDeviceInfo[];
  selectedMicId: string;
  selectedOutputId: string;
  selectedCamId: string;
  micLevel: number;
  micPermissionStatus: "pending" | "granted" | "denied";
  camPermissionStatus: "pending" | "granted" | "denied" | "unavailable";
  camPreviewEnabled: boolean;
  camPreviewStream: MediaStream | null;
  dspDisabled: boolean;
  appVersion: string;
  checkingUpdate: boolean;
  updateCheckNote: string | null;
  onRoomNameChange: (val: string) => void;
  onPasswordChange: (val: string) => void;
  onRememberPasswordChange: (val: boolean) => void;
  onDisplayNameChange: (val: string) => void;
  onStartMutedChange: (val: boolean) => void;
  onSelectMic: (id: string) => void;
  onSelectOutput: (id: string) => void;
  onSelectCam: (id: string) => void;
  onToggleCamPreview: () => void;
  onCheckForUpdates: () => void;
  onJoin: () => void;
  onOpenSettings: () => void;
}

const METER_SEGMENTS = 24;

export function JoinView({
  roomName,
  password,
  rememberPassword,
  displayName,
  startMuted,
  isConnecting,
  statusMessage,
  hasError,
  audioInputs,
  audioOutputs,
  videoInputs,
  selectedMicId,
  selectedOutputId,
  selectedCamId,
  micLevel,
  micPermissionStatus,
  camPermissionStatus,
  camPreviewEnabled,
  camPreviewStream,
  dspDisabled,
  appVersion,
  checkingUpdate,
  updateCheckNote,
  onRoomNameChange,
  onPasswordChange,
  onRememberPasswordChange,
  onDisplayNameChange,
  onStartMutedChange,
  onSelectMic,
  onSelectOutput,
  onSelectCam,
  onToggleCamPreview,
  onCheckForUpdates,
  onJoin,
  onOpenSettings,
}: JoinViewProps) {
  const [showPassword, setShowPassword] = useState(false);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const el = previewVideoRef.current;
    if (!el) return;
    if (camPreviewEnabled && camPreviewStream) {
      el.srcObject = camPreviewStream;
      el.play().catch(() => {});
    } else {
      el.srcObject = null;
    }
  }, [camPreviewEnabled, camPreviewStream]);

  const canJoin =
    !isConnecting &&
    roomName.trim().length > 0 &&
    password.trim().length > 0 &&
    displayName.trim().length > 0;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (canJoin) {
      onJoin();
    }
  };

  const activeSegments = Math.round(Math.min(1, micLevel) * METER_SEGMENTS);
  const hasCameraDevice = videoInputs.length > 0 && camPermissionStatus !== "unavailable";

  return (
    <div className="relative flex h-full w-full items-center justify-center overflow-y-auto bg-[#0d0f14] p-5">
      {/* Subtle background glow */}
      <div className="pointer-events-none absolute -top-40 left-1/2 h-[420px] w-[760px] -translate-x-1/2 rounded-full bg-indigo-600/12 blur-[120px]" />

      <div className="relative grid w-full max-w-4xl grid-cols-1 gap-5 rounded-3xl border border-white/[0.08] bg-[#13161f]/95 p-6 shadow-2xl md:grid-cols-12">
        {/* Left Column: Room & Password Form */}
        <div className="flex flex-col justify-between md:col-span-6 md:border-r md:border-white/[0.07] md:pr-6">
          <div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 shadow-lg shadow-indigo-500/25">
                  <Radio className="h-5 w-5 text-white" />
                </div>
                <div>
                  <h1 className="text-xl font-bold tracking-tight text-white">TafelVoice</h1>
                  <p className="text-xs text-zinc-400">Serverless P2P Voice, Cam & Screen</p>
                </div>
              </div>

              <button
                type="button"
                onClick={onOpenSettings}
                title="Erweiterte Audio- & Video-Einstellungen"
                className="rounded-xl border border-white/10 bg-white/[0.04] p-2.5 text-zinc-300 hover:bg-white/10 hover:text-white transition-colors"
              >
                <Sliders className="h-4 w-4" />
              </button>
            </div>

            {/* Spec badges */}
            <div className="mt-4 flex flex-wrap gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                <Wifi className="h-3 w-3" />
                LAN Direkt
              </span>
              <span className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/20 bg-indigo-500/10 px-2 py-0.5 text-[11px] font-medium text-indigo-300">
                <Sparkles className="h-3 w-3" />
                Opus 256k Stereo
              </span>
              <span className="inline-flex items-center gap-1 rounded-lg border border-white/[0.07] bg-white/[0.04] px-2 py-0.5 text-[11px] font-medium text-zinc-300">
                <ShieldCheck className="h-3 w-3 text-zinc-400" />
                SHA-256 geschützt
              </span>
            </div>

            <form onSubmit={handleSubmit} className="mt-5 space-y-3.5">
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-zinc-300">Raumname</span>
                <input
                  type="text"
                  value={roomName}
                  onChange={(e) => onRoomNameChange(e.target.value)}
                  placeholder="z. B. Tafelschnulzen"
                  maxLength={40}
                  required
                  className="w-full rounded-xl border border-white/10 bg-[#0d0f14] px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:border-indigo-500 focus:outline-none"
                />
              </label>

              <div>
                <label className="block">
                  <span className="mb-1 flex items-center gap-1.5 text-xs font-medium text-zinc-300">
                    <Lock className="h-3 w-3 text-indigo-400" />
                    Raum-Passwort <span className="text-rose-400">*</span>
                  </span>
                  <div className="relative">
                    <input
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={(e) => onPasswordChange(e.target.value)}
                      placeholder="Geheimes Raum-Passwort"
                      maxLength={64}
                      required
                      autoComplete="off"
                      className="w-full rounded-xl border border-white/10 bg-[#0d0f14] py-2.5 pl-3.5 pr-10 text-sm text-white placeholder:text-zinc-600 focus:border-indigo-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      title={showPassword ? "Passwort verbergen" : "Passwort anzeigen"}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-200 transition-colors"
                    >
                      {showPassword ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </label>

                <label className="mt-1.5 inline-flex cursor-pointer items-center gap-2 select-none">
                  <input
                    type="checkbox"
                    checked={rememberPassword}
                    onChange={(e) => onRememberPasswordChange(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-white/20 bg-[#0d0f14] accent-indigo-500"
                  />
                  <span className="text-[11px] text-zinc-400">
                    Passwort lokal merken (optional)
                  </span>
                </label>
              </div>

              <label className="block">
                <span className="mb-1 block text-xs font-medium text-zinc-300">Anzeigename</span>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => onDisplayNameChange(e.target.value)}
                  placeholder="Dein Name im Call"
                  maxLength={32}
                  required
                  className="w-full rounded-xl border border-white/10 bg-[#0d0f14] px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:border-indigo-500 focus:outline-none"
                />
              </label>

              {/* Join muted/unmuted selector */}
              <div className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-[#0d0f14]/80 px-3.5 py-2">
                <div className="flex items-center gap-2 text-xs">
                  {startMuted ? (
                    <MicOff className="h-4 w-4 text-rose-400" />
                  ) : (
                    <Mic className="h-4 w-4 text-emerald-400" />
                  )}
                  <span className="text-zinc-200">
                    {startMuted ? "Stummgeschaltet beitreten" : "Mit aktivem Mikrofon beitreten"}
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={!startMuted}
                  onClick={() => onStartMutedChange(!startMuted)}
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                    startMuted ? "bg-rose-500/70" : "bg-emerald-500"
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                      startMuted ? "translate-x-1" : "translate-x-4.5"
                    }`}
                  />
                </button>
              </div>

              {hasError && (
                <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium text-rose-300">
                  {statusMessage}
                </div>
              )}

              <button
                type="submit"
                disabled={!canJoin}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-500 px-4 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-500/25 hover:bg-indigo-400 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {isConnecting ? (
                  <span>{statusMessage || "Verbinde…"}</span>
                ) : (
                  <>
                    <span>Raum beitreten</span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </form>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-3">
            <span className="font-mono text-[11px] text-zinc-500">
              v{appVersion}
              {updateCheckNote ? ` · ${updateCheckNote}` : ""}
            </span>
            <button
              type="button"
              disabled={checkingUpdate}
              onClick={onCheckForUpdates}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[11px] font-medium text-zinc-300 hover:bg-white/10 hover:text-white disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`h-3 w-3 ${checkingUpdate ? "animate-spin" : ""}`} />
              <span>{checkingUpdate ? "Prüfe…" : "Nach Updates suchen"}</span>
            </button>
          </div>
        </div>

        {/* Right Column: Pre-Join Device Check & Preview */}
        <div className="flex flex-col justify-between gap-4 md:col-span-6">
          <div className="space-y-3.5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-white">Geräte-Check vor Beitritt</h2>
                <p className="text-[11px] text-zinc-400">
                  {dspDisabled
                    ? "Studio-Modus · Echo/Noise/AGC deaktiviert"
                    : "Browser-Audiofilter aktiv"}
                </p>
              </div>
              <span
                className={`rounded-md px-2 py-0.5 text-[10px] font-medium ${
                  micPermissionStatus === "granted"
                    ? "border border-emerald-500/25 bg-emerald-500/10 text-emerald-300"
                    : micPermissionStatus === "denied"
                      ? "border border-rose-500/25 bg-rose-500/10 text-rose-300"
                      : "border border-white/10 bg-white/5 text-zinc-400"
                }`}
              >
                {micPermissionStatus === "granted"
                  ? "Mikrofon bereit"
                  : micPermissionStatus === "denied"
                    ? "Kein Mikro-Zugriff"
                    : "Prüfe Geräte…"}
              </span>
            </div>

            {/* Live Microphone Level Visualizer */}
            <div className="rounded-xl border border-white/[0.07] bg-[#0d0f14] p-3">
              <div className="mb-2 flex items-center justify-between text-[11px]">
                <span className="flex items-center gap-1.5 font-medium text-zinc-300">
                  <Mic className="h-3.5 w-3.5 text-indigo-400" />
                  Mikrofon-Pegel (Live)
                </span>
                <span className="font-mono text-zinc-500">
                  {micPermissionStatus !== "granted"
                    ? "Inaktiv"
                    : startMuted
                      ? "Startet stumm"
                      : `${Math.round(micLevel * 100)} %`}
                </span>
              </div>

              <div className="flex h-3 items-center gap-1" aria-label="Mikrofon-Pegelbalken">
                {Array.from({ length: METER_SEGMENTS }).map((_, idx) => {
                  const lit = idx < activeSegments && micPermissionStatus === "granted";
                  const colorClass = !lit
                    ? "bg-white/[0.06]"
                    : idx >= METER_SEGMENTS - 4
                      ? "bg-rose-400"
                      : idx >= METER_SEGMENTS - 9
                        ? "bg-amber-400"
                        : "bg-emerald-400";
                  return (
                    <div
                      key={idx}
                      className={`h-full flex-1 rounded-sm transition-colors duration-75 ${colorClass} ${
                        startMuted && lit ? "opacity-45" : ""
                      }`}
                    />
                  );
                })}
              </div>
            </div>

            {/* Device Dropdowns */}
            <div className="space-y-2.5">
              <label className="block">
                <span className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-zinc-300">
                  <Mic className="h-3.5 w-3.5 text-indigo-400" />
                  Mikrofon
                </span>
                <select
                  value={selectedMicId}
                  onChange={(e) => onSelectMic(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-[#0d0f14] px-3 py-2 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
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
                <span className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-zinc-300">
                  <Headphones className="h-3.5 w-3.5 text-emerald-400" />
                  Ausgabegerät (Kopfhörer)
                </span>
                <select
                  value={selectedOutputId}
                  onChange={(e) => onSelectOutput(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-[#0d0f14] px-3 py-2 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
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
                <span className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-zinc-300">
                  <Video className="h-3.5 w-3.5 text-violet-400" />
                  Webcam
                </span>
                <select
                  value={selectedCamId}
                  onChange={(e) => onSelectCam(e.target.value)}
                  disabled={!hasCameraDevice}
                  className="w-full rounded-xl border border-white/10 bg-[#0d0f14] px-3 py-2 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
                >
                  <option value="default">
                    {hasCameraDevice ? "Standard-Webcam" : "Keine Webcam verfügbar"}
                  </option>
                  {videoInputs.map((d, idx) => (
                    <option key={d.deviceId || idx} value={d.deviceId}>
                      {d.label || `Kamera ${idx + 1}`}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          {/* Optional Compact Webcam Preview */}
          <div className="rounded-xl border border-white/[0.07] bg-[#0d0f14] p-3">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-300">
                <Video className="h-3.5 w-3.5 text-violet-400" />
                Webcam-Vorschau
              </span>
              <button
                type="button"
                disabled={!hasCameraDevice && !camPreviewEnabled}
                onClick={onToggleCamPreview}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                  camPreviewEnabled
                    ? "bg-indigo-500 text-white hover:bg-indigo-400"
                    : "bg-white/[0.06] text-zinc-300 hover:bg-white/10"
                }`}
              >
                {camPreviewEnabled ? (
                  <>
                    <VideoOff className="h-3 w-3" />
                    Vorschau aus
                  </>
                ) : (
                  <>
                    <Video className="h-3 w-3" />
                    Testen
                  </>
                )}
              </button>
            </div>

            {camPreviewEnabled && camPreviewStream ? (
              <div className="mt-2.5 aspect-video w-full overflow-hidden rounded-lg border border-white/10 bg-black">
                <video
                  ref={previewVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className="h-full w-full scale-x-[-1] object-cover"
                />
              </div>
            ) : (
              <div className="mt-2 flex items-center justify-between rounded-lg bg-white/[0.02] px-3 py-2 text-[11px] text-zinc-500">
                <span>
                  {camPermissionStatus === "denied"
                    ? "Kamerazugriff abgelehnt (Audio funktioniert weiterhin)."
                    : !hasCameraDevice
                      ? "Keine Webcam erkannt (Audio funktioniert weiterhin)."
                      : "Vorschau ist deaktiviert – klicke auf „Testen“ zum Check."}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

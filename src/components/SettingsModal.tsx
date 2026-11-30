import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bell,
  Camera,
  Check,
  Copy,
  Download,
  Headphones,
  Image as ImageIcon,
  Info,
  Keyboard,
  Loader2,
  Mic,
  Palette,
  Radio,
  RefreshCw,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  Upload,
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
import { WebcamBackgroundProcessor } from "../lib/backgroundProcessor";
import { formatKeyboardEventToAccelerator } from "../lib/hotkeyManager";
import { uploadAvatarBlob } from "../lib/imageUpload";
import { ObsServerInfo } from "../lib/obsBridge";
import { updateOwnAvatar } from "../lib/socialApi";
import { soundManager } from "../lib/soundManager";
import {
  AppTheme,
  AudioProcessingSettings,
  HotkeySettings,
  SoundSettings,
  VIDEO_QUALITY_PRESETS,
  VideoQualityPreset,
  WebcamBackgroundMode,
  WebcamBackgroundSettings,
} from "../types/rtc";
import { Profile, formatHandle } from "../types/social";
import { Avatar } from "./Avatar";
import { ImageCropModal } from "./ImageCropModal";

type SettingsTab = "audio" | "video" | "appearance" | "obs" | "updates";

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  profile: Profile;
  obsParticipants: Profile[];
  obsServerInfo: ObsServerInfo;
  audioInputs: MediaDeviceInfo[];
  audioOutputs: MediaDeviceInfo[];
  videoInputs: MediaDeviceInfo[];
  selectedMicId: string;
  selectedOutputId: string;
  selectedCamId: string;
  audioProcessing: AudioProcessingSettings;
  voiceGateThresholdDb: number;
  soundSettings: SoundSettings;
  hotkeySettings: HotkeySettings;
  hotkeyError: string | null;
  webcamQuality: VideoQualityPreset;
  webcamBackground: WebcamBackgroundSettings;
  theme: AppTheme;
  activeWebcamStream: MediaStream | null;
  appVersion: string;
  hasUpdateAvailable: boolean;
  availableUpdateVersion: string | null;
  checkingUpdate: boolean;
  updateCheckNote: string | null;
  onSelectMic: (id: string) => void;
  onSelectOutput: (id: string) => void;
  onSelectCam: (id: string) => void;
  onChangeAudioProcessing: (next: AudioProcessingSettings) => void;
  onChangeVoiceGateThreshold: (db: number) => void;
  onChangeSoundSettings: (next: SoundSettings) => void;
  onChangeHotkeySettings: (next: HotkeySettings) => void;
  onChangeWebcamQuality: (preset: VideoQualityPreset) => void;
  onChangeWebcamBackground: (next: WebcamBackgroundSettings) => void;
  onChangeTheme: (theme: AppTheme) => void;
  onProfileUpdated: (updated: Profile) => void;
  onCheckForUpdates: () => void;
  onOpenUpdateModal: () => void;
}

const THEME_OPTIONS: Array<{
  id: AppTheme;
  name: string;
  desc: string;
  swatches: [string, string, string];
}> = [
  {
    id: "modern-dark",
    name: "Modern Dark",
    desc: "Standard, cleanes dunkles UI mit Indigo-Akzenten",
    swatches: ["#0d0f14", "#13161f", "#6366f1"],
  },
  {
    id: "retro-terminal",
    name: "Retro Terminal / Win95",
    desc: "Kantige Rahmen, Monospace-Look & grüne Terminal-Akzente",
    swatches: ["#09110d", "#101f17", "#10b981"],
  },
  {
    id: "scifi-hud",
    name: "Sci-Fi Hologramm",
    desc: "Raumschiff-HUD mit Cyan-Leuchtrahmen & abgeschrägten Ecken",
    swatches: ["#040914", "#08172e", "#06b6d4"],
  },
  {
    id: "fantasy-tavern",
    name: "Fantasy Taverne",
    desc: "Warmes Dunkelbraun, Gold-Akzente & Pergament-Flair",
    swatches: ["#17110c", "#261b13", "#d97706"],
  },
];

export function SettingsModal({
  open,
  onClose,
  profile,
  obsParticipants,
  obsServerInfo,
  audioInputs,
  audioOutputs,
  videoInputs,
  selectedMicId,
  selectedOutputId,
  selectedCamId,
  audioProcessing,
  voiceGateThresholdDb,
  soundSettings,
  hotkeySettings,
  hotkeyError,
  webcamQuality,
  webcamBackground,
  theme,
  activeWebcamStream,
  appVersion,
  hasUpdateAvailable,
  availableUpdateVersion,
  checkingUpdate,
  updateCheckNote,
  onSelectMic,
  onSelectOutput,
  onSelectCam,
  onChangeAudioProcessing,
  onChangeVoiceGateThreshold,
  onChangeSoundSettings,
  onChangeHotkeySettings,
  onChangeWebcamQuality,
  onChangeWebcamBackground,
  onChangeTheme,
  onProfileUpdated,
  onCheckForUpdates,
  onOpenUpdateModal,
}: SettingsModalProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>("audio");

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
  const rawPreviewStreamRef = useRef<MediaStream | null>(null);
  const previewBgProcessorRef = useRef<WebcamBackgroundProcessor | null>(null);
  const previewCamIdRef = useRef<string>(selectedCamId);

  // Avatar upload + cropper state
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [cropAvatarFile, setCropAvatarFile] = useState<File | null>(null);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const bgImageInputRef = useRef<HTMLInputElement | null>(null);

  // Hotkey recorder state
  const [recordingHotkey, setRecordingHotkey] = useState<"mute" | "ptt" | null>(null);

  useEffect(() => {
    if (!recordingHotkey) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        setRecordingHotkey(null);
        return;
      }
      const acc = formatKeyboardEventToAccelerator(e);
      if (!acc) return;
      if (recordingHotkey === "mute") {
        onChangeHotkeySettings({ ...hotkeySettings, toggleMuteHotkey: acc });
      } else {
        onChangeHotkeySettings({
          ...hotkeySettings,
          pushToTalkHotkey: acc,
          pushToTalkEnabled: true,
        });
      }
      setRecordingHotkey(null);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [recordingHotkey, hotkeySettings, onChangeHotkeySettings]);

  // OBS copy feedback
  const [copiedObsKey, setCopiedObsKey] = useState<string | null>(null);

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
    previewBgProcessorRef.current?.dispose();
    previewBgProcessorRef.current = null;
    if (rawPreviewStreamRef.current) {
      rawPreviewStreamRef.current.getTracks().forEach((t) => t.stop());
      rawPreviewStreamRef.current = null;
    }
    setPreviewStream(null);
    setPreviewEnabled(false);
    setPreviewError(null);
  }, []);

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

  // Mic test effect
  useEffect(() => {
    if (!open || !micTestActive) return;

    let cancelled = false;
    setMicTestError(null);

    (async () => {
      try {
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, micTestActive, selectedMicId, audioProcessing]);

  useEffect(() => {
    testGateRef.current?.setThresholdDb(voiceGateThresholdDb);
  }, [voiceGateThresholdDb]);

  useEffect(() => {
    if (micTestActive && testAudioElRef.current) {
      applyOutputDevice(testAudioElRef.current, selectedOutputId);
    }
  }, [micTestActive, selectedOutputId]);

  // Local webcam preview + background processor
  useEffect(() => {
    if (!open || activeWebcamStream || !previewEnabled) {
      previewBgProcessorRef.current?.dispose();
      previewBgProcessorRef.current = null;
      if (rawPreviewStreamRef.current) {
        rawPreviewStreamRef.current.getTracks().forEach((t) => t.stop());
        rawPreviewStreamRef.current = null;
        setPreviewStream(null);
      }
      return;
    }

    let cancelled = false;
    setPreviewError(null);

    (async () => {
      const existingRaw = rawPreviewStreamRef.current;
      const existingTrack = existingRaw?.getVideoTracks()[0];
      const sameCam = previewCamIdRef.current === selectedCamId;

      if (existingRaw && existingTrack && sameCam && existingTrack.readyState === "live") {
        const ok = await applyWebcamConstraints(existingTrack, webcamQuality);
        if (ok && !cancelled) {
          setVideoInfo(getTrackVideoInfo(existingRaw));
          return;
        }
      }

      previewBgProcessorRef.current?.dispose();
      previewBgProcessorRef.current = null;
      if (rawPreviewStreamRef.current) {
        rawPreviewStreamRef.current.getTracks().forEach((t) => t.stop());
        rawPreviewStreamRef.current = null;
      }

      try {
        const raw = await captureWebcam(selectedCamId, webcamQuality);
        if (cancelled) {
          raw.getTracks().forEach((t) => t.stop());
          return;
        }
        previewCamIdRef.current = selectedCamId;
        rawPreviewStreamRef.current = raw;

        if (webcamBackground.mode !== "off") {
          const proc = new WebcamBackgroundProcessor(
            raw,
            webcamBackground,
            VIDEO_QUALITY_PRESETS[webcamQuality].fps
          );
          previewBgProcessorRef.current = proc;
          setPreviewStream(proc.outputStream);
        } else {
          setPreviewStream(raw);
        }
        setVideoInfo(getTrackVideoInfo(raw));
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, activeWebcamStream, previewEnabled, selectedCamId, webcamQuality]);

  // Live update background mode on local preview without re-capturing camera
  useEffect(() => {
    if (!open || activeWebcamStream || !previewEnabled || !rawPreviewStreamRef.current) return;
    if (webcamBackground.mode === "off") {
      previewBgProcessorRef.current?.dispose();
      previewBgProcessorRef.current = null;
      setPreviewStream(rawPreviewStreamRef.current);
    } else if (previewBgProcessorRef.current) {
      previewBgProcessorRef.current.updateSettings(webcamBackground);
    } else {
      const proc = new WebcamBackgroundProcessor(
        rawPreviewStreamRef.current,
        webcamBackground,
        VIDEO_QUALITY_PRESETS[webcamQuality].fps
      );
      previewBgProcessorRef.current = proc;
      setPreviewStream(proc.outputStream);
    }
  }, [open, activeWebcamStream, previewEnabled, webcamBackground, webcamQuality]);

  const displayedWebcamStream = activeWebcamStream || previewStream;

  useEffect(() => {
    const el = previewVideoRef.current;
    if (!el) return;
    if (displayedWebcamStream) {
      el.srcObject = displayedWebcamStream;
      el.play().catch(() => {});
      const updateInfo = () =>
        setVideoInfo(getTrackVideoInfo(rawPreviewStreamRef.current || displayedWebcamStream));
      updateInfo();
      const timer = window.setInterval(updateInfo, 800);
      return () => window.clearInterval(timer);
    } else {
      el.srcObject = null;
      setVideoInfo(null);
    }
  }, [displayedWebcamStream, webcamQuality, selectedCamId, activeTab]);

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
    selectedMicId !== "default" && !filteredAudioInputs.some((d) => d.deviceId === selectedMicId);
  const outputSavedMissing =
    selectedOutputId !== "default" &&
    !filteredAudioOutputs.some((d) => d.deviceId === selectedOutputId);
  const camSavedMissing =
    selectedCamId !== "default" && !filteredVideoInputs.some((d) => d.deviceId === selectedCamId);

  const handleAvatarUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAvatarError(null);
    setCropAvatarFile(file);
    e.target.value = "";
  };

  const handleAvatarCropConfirm = async (blob: Blob, contentType: string, ext: string) => {
    setCropAvatarFile(null);
    setAvatarError(null);
    setUploadingAvatar(true);
    try {
      const url = await uploadAvatarBlob("users", profile.id, blob, contentType, ext);
      const updated = await updateOwnAvatar(profile.id, url);
      onProfileUpdated(updated);
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : "Profilbild-Upload fehlgeschlagen.");
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleAvatarRemove = async () => {
    setAvatarError(null);
    setUploadingAvatar(true);
    try {
      const updated = await updateOwnAvatar(profile.id, null);
      onProfileUpdated(updated);
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : "Entfernen fehlgeschlagen.");
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleBgImageSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        onChangeWebcamBackground({
          mode: "image",
          customImageDataUrl: reader.result,
        });
      }
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const copyObsUrl = (key: string, url: string) => {
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopiedObsKey(key);
    window.setTimeout(() => setCopiedObsKey((prev) => (prev === key ? null : prev)), 1800);
  };

  if (!open) return null;

  const presets = Object.values(VIDEO_QUALITY_PRESETS);
  const currentWebcamSpec = VIDEO_QUALITY_PRESETS[webcamQuality];
  const levelPct = Math.max(0, Math.min(100, ((liveDb + 60) / 60) * 100));
  const thresholdPct = Math.max(0, Math.min(100, ((voiceGateThresholdDb + 60) / 60) * 100));

  const tabs: Array<{ id: SettingsTab; label: string; icon: React.ReactNode; badge?: boolean }> = [
    { id: "audio", label: "Audio & Sounds", icon: <Volume2 className="h-4 w-4" /> },
    { id: "video", label: "Video & Hintergrund", icon: <Camera className="h-4 w-4" /> },
    { id: "appearance", label: "Profil & Themes", icon: <Palette className="h-4 w-4" /> },
    { id: "obs", label: "OBS Studio", icon: <Radio className="h-4 w-4" /> },
    {
      id: "updates",
      label: "Info / Updates",
      icon: <Info className="h-4 w-4" />,
      badge: hasUpdateAvailable,
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <audio ref={testAudioElRef} autoPlay playsInline className="hidden" />

      <div
        className="flex w-full max-w-4xl max-h-[90vh] flex-col md:flex-row overflow-hidden rounded-2xl border border-white/10 bg-[#13161f] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Left Tab Navigation */}
        <nav className="flex md:w-56 shrink-0 flex-row md:flex-col gap-1 overflow-x-auto md:overflow-y-auto border-b md:border-b-0 md:border-r border-white/[0.07] bg-[#0d0f14]/80 p-3">
          <div className="hidden md:flex items-center gap-2 px-2.5 pb-3 mb-1 border-b border-white/[0.07]">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400">
              <Sliders className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-semibold text-white">Einstellungen</div>
              <div className="font-mono text-[10px] text-zinc-500">v{appVersion}</div>
            </div>
          </div>

          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onMouseEnter={() => soundManager.playHoverTick()}
              onClick={() => setActiveTab(tab.id)}
              className={`relative flex shrink-0 items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium tv-hover-lift ${
                activeTab === tab.id
                  ? "bg-indigo-500/20 text-white border border-indigo-500/35"
                  : "text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100 border border-transparent hover:border-white/10"
              }`}
            >
              <span className={activeTab === tab.id ? "text-indigo-400" : "text-zinc-500"}>
                {tab.icon}
              </span>
              <span className="whitespace-nowrap">{tab.label}</span>
              {tab.badge && (
                <span className="ml-auto h-2.5 w-2.5 rounded-full bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.85)]" />
              )}
            </button>
          ))}
        </nav>

        {/* Right Tab Content */}
        <div className="flex flex-1 flex-col min-h-0 min-w-0">
          <div className="flex items-center justify-between border-b border-white/[0.07] px-6 py-4">
            <div>
              <h2 className="text-base font-semibold text-white">
                {tabs.find((t) => t.id === activeTab)?.label}
              </h2>
              <p className="text-xs text-zinc-400">
                Studio-Opus 256 kbit/s CBR Stereo (48 kHz) · LAN-Priorisierung aktiv
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white transition-colors"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-6 space-y-5">
            {/* TAB 1: AUDIO & SOUNDS */}
            {activeTab === "audio" && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                </div>

                {/* UI & Notification Sound Effects */}
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-4 space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-200">
                        <Bell className="h-3.5 w-3.5 text-amber-400" />
                        Benachrichtigungs- & UI-Sounds
                      </h3>
                      <p className="mt-0.5 text-[11px] text-zinc-400">
                        Wird direkt über dein gewähltes Ausgabegerät abgespielt.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => soundManager.playTestSound()}
                      className="rounded-lg border border-white/10 bg-white/[0.05] px-2.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-white/10"
                    >
                      Testton
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-zinc-200">
                        Benachrichtigungs- & UI-Lautstärke
                      </span>
                      <span className="font-mono text-xs font-semibold text-indigo-300">
                        {soundSettings.masterVolume} %
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={soundSettings.masterVolume}
                      onChange={(e) =>
                        onChangeSoundSettings({
                          ...soundSettings,
                          masterVolume: Number(e.target.value),
                        })
                      }
                      className="tv-slider w-full"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {(
                      [
                        { key: "ringtoneEnabled", label: "Klingelton", desc: "Ein-/Ausgehende Calls" },
                        { key: "messageSoundEnabled", label: "Nachrichten", desc: "Neue DMs & Gruppen" },
                        { key: "callSoundsEnabled", label: "Call-Sounds", desc: "Join, Leave & Mute" },
                        { key: "hoverSoundsEnabled", label: "UI-Hover-Sounds", desc: "Dezenter Klick beim Hovern" },
                      ] as const
                    ).map((item) => {
                      const checked = soundSettings[item.key];
                      return (
                        <div
                          key={item.key}
                          className="flex items-center justify-between gap-2 rounded-lg bg-[#0d0f14]/80 px-3 py-2"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-zinc-200">{item.label}</div>
                            <div className="truncate text-[10px] text-zinc-500">{item.desc}</div>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={checked}
                            onClick={() =>
                              onChangeSoundSettings({
                                ...soundSettings,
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

                {/* Mic Test & Manual Voicegate */}
                <div className="rounded-xl border border-indigo-500/20 bg-indigo-500/[0.04] p-4 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-indigo-200">
                        Mikrofon-Test & Voicegate (Noise Gate)
                      </h3>
                      <p className="mt-0.5 text-[11px] text-zinc-400">
                        Höre dein Mikrofon ab und stelle die Auslöseschwelle (150 ms Hold) ein.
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

                  {micTestError && <p className="text-xs text-rose-400">{micTestError}</p>}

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
                            ? "Gate offen"
                            : "Gate geschlossen"}
                      </span>
                    </div>

                    <div className="relative h-4 w-full overflow-hidden rounded-lg border border-white/10 bg-[#0d0f14]">
                      <div
                        className={`h-full transition-[width] duration-75 ${
                          gateOpen
                            ? "bg-gradient-to-r from-emerald-500 via-emerald-400 to-amber-400"
                            : "bg-zinc-600/70"
                        }`}
                        style={{ width: `${micTestActive ? levelPct : 0}%` }}
                      />
                      <div
                        className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.9)]"
                        style={{ left: `${thresholdPct}%` }}
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5 pt-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-zinc-200">Voicegate-Schwellenwert</span>
                      <span className="font-mono text-xs font-semibold text-indigo-300">
                        {voiceGateThresholdDb <= -60 ? "Aus (-60 dB)" : `${voiceGateThresholdDb} dB`}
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
                    />
                  </div>
                </div>

                {/* Global Hotkeys (In-Game Toggle Mute & Push-to-Talk) */}
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-4 space-y-3">
                  <div>
                    <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-200">
                      <Keyboard className="h-3.5 w-3.5 text-indigo-400" />
                      Globale Hotkeys (auch im Vollbildspiel)
                    </h3>
                    <p className="mt-0.5 text-[11px] text-zinc-400">
                      Klicke auf „Aufnehmen“ und drücke eine Taste oder Kombination (z. B. F9 oder
                      Ctrl+Shift+M). Mit Esc abbrechen.
                    </p>
                  </div>

                  {hotkeyError && <p className="text-xs text-rose-400">{hotkeyError}</p>}

                  <div className="space-y-2">
                    {/* Toggle Mute Hotkey */}
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#0d0f14]/80 px-3 py-2.5">
                      <div>
                        <div className="text-xs font-medium text-zinc-200">
                          Mikrofon stummschalten (Toggle Mute)
                        </div>
                        <div className="text-[11px] text-zinc-500">
                          Schaltet dein Mikrofon global stumm/laut inkl. Audio-Feedback
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setRecordingHotkey((cur) => (cur === "mute" ? null : "mute"))
                          }
                          className={`rounded-lg border px-3 py-1.5 font-mono text-xs font-semibold transition-colors ${
                            recordingHotkey === "mute"
                              ? "border-amber-400 bg-amber-500/20 text-amber-200 animate-pulse"
                              : "border-white/10 bg-[#151924] text-zinc-200 hover:bg-white/10"
                          }`}
                        >
                          {recordingHotkey === "mute"
                            ? "Taste drücken…"
                            : hotkeySettings.toggleMuteHotkey || "Nicht belegt"}
                        </button>
                        {hotkeySettings.toggleMuteHotkey && (
                          <button
                            type="button"
                            onClick={() =>
                              onChangeHotkeySettings({
                                ...hotkeySettings,
                                toggleMuteHotkey: null,
                              })
                            }
                            title="Belegung löschen"
                            className="rounded-lg p-1.5 text-zinc-500 hover:bg-rose-500/15 hover:text-rose-400"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Push-to-Talk Hotkey */}
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#0d0f14]/80 px-3 py-2.5">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-medium text-zinc-200">
                            Push-to-Talk (Taste gedrückt halten)
                          </span>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={hotkeySettings.pushToTalkEnabled}
                            onClick={() =>
                              onChangeHotkeySettings({
                                ...hotkeySettings,
                                pushToTalkEnabled: !hotkeySettings.pushToTalkEnabled,
                              })
                            }
                            className={`relative inline-flex h-4.5 w-8 shrink-0 items-center rounded-full transition-colors ${
                              hotkeySettings.pushToTalkEnabled ? "bg-indigo-500" : "bg-zinc-700"
                            }`}
                          >
                            <span
                              className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${
                                hotkeySettings.pushToTalkEnabled ? "translate-x-4" : "translate-x-0.5"
                              }`}
                            />
                          </button>
                        </div>
                        <div className="text-[11px] text-zinc-500">
                          Aktiviert dein Mikrofon nur solange die Taste gehalten wird
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setRecordingHotkey((cur) => (cur === "ptt" ? null : "ptt"))
                          }
                          className={`rounded-lg border px-3 py-1.5 font-mono text-xs font-semibold transition-colors ${
                            recordingHotkey === "ptt"
                              ? "border-amber-400 bg-amber-500/20 text-amber-200 animate-pulse"
                              : "border-white/10 bg-[#151924] text-zinc-200 hover:bg-white/10"
                          }`}
                        >
                          {recordingHotkey === "ptt"
                            ? "Taste drücken…"
                            : hotkeySettings.pushToTalkHotkey || "Nicht belegt"}
                        </button>
                        {hotkeySettings.pushToTalkHotkey && (
                          <button
                            type="button"
                            onClick={() =>
                              onChangeHotkeySettings({
                                ...hotkeySettings,
                                pushToTalkHotkey: null,
                                pushToTalkEnabled: false,
                              })
                            }
                            title="Belegung löschen"
                            className="rounded-lg p-1.5 text-zinc-500 hover:bg-rose-500/15 hover:text-rose-400"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Browser Audio DSP */}
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-4 space-y-2.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                    Browser-Audiofilter (Studio / OBS)
                  </h3>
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
                        desc: "Deaktiviert lassen für unverfälschten Studio-Klang",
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
              </>
            )}

            {/* TAB 2: VIDEO & HINTERGRUND */}
            {activeTab === "video" && (
              <>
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

                {/* Live Preview */}
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-300">
                      <Camera className="h-3.5 w-3.5 text-violet-400" />
                      <span>Kamera-Vorschau & Adaptive Bitrate</span>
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
                        <span>Klicke auf „Vorschau starten“, um Kamera & Hintergrund zu testen</span>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
                    <span>
                      {videoInfo
                        ? `Aktiv: ${videoInfo.width}×${videoInfo.height} · ${videoInfo.fps} FPS`
                        : `Ziel: ${currentWebcamSpec.label}`}
                    </span>
                    <span className="rounded-md bg-indigo-500/15 border border-indigo-500/25 px-2 py-0.5 font-mono font-semibold text-indigo-300">
                      Adaptive Bitrate: {currentWebcamSpec.bitrateMbpsLabel}
                    </span>
                  </div>

                  {/* Webcam Quality Presets */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                    {presets.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => onChangeWebcamQuality(p.id)}
                        className={`rounded-xl border px-2.5 py-2 text-left transition-colors ${
                          webcamQuality === p.id
                            ? "border-indigo-500/60 bg-indigo-500/20 text-white"
                            : "border-white/[0.07] bg-[#0d0f14] text-zinc-400 hover:bg-white/10 hover:text-zinc-200"
                        }`}
                      >
                        <div className="text-xs font-semibold">{p.label}</div>
                        <div className="font-mono text-[10px] text-indigo-300">
                          {p.bitrateMbpsLabel}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Webcam Background Segmentation */}
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-4 space-y-3">
                  <div>
                    <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-200">
                      <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
                      Webcam-Hintergrund (100 % lokal via MediaPipe)
                    </h3>
                    <p className="mt-0.5 text-[11px] text-zinc-400">
                      Echtzeit-Personensegmentierung ohne Cloud. Im Greenscreen-Modus wird der
                      Hintergrund in OBS automatisch transparent freigestellt.
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        { id: "off", label: "Aus (Original)", desc: "Keine Segmentierung" },
                        { id: "blur", label: "Weichzeichnen (Blur)", desc: "Sanfter Hintergrund-Blur" },
                        { id: "image", label: "Eigenes Bild", desc: "Lokales Hintergrundbild" },
                        {
                          id: "chroma",
                          label: "Greenscreen / OBS Alpha",
                          desc: "#00FF00 Chroma-Key & OBS",
                        },
                      ] as Array<{ id: WebcamBackgroundMode; label: string; desc: string }>
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() =>
                          onChangeWebcamBackground({
                            ...webcamBackground,
                            mode: m.id,
                          })
                        }
                        className={`rounded-xl border px-3 py-2.5 text-left transition-colors ${
                          webcamBackground.mode === m.id
                            ? "border-emerald-500/50 bg-emerald-500/15 text-white"
                            : "border-white/[0.08] bg-[#0d0f14] text-zinc-300 hover:bg-white/[0.05]"
                        }`}
                      >
                        <div className="text-xs font-semibold">{m.label}</div>
                        <div className="text-[10px] text-zinc-400">{m.desc}</div>
                      </button>
                    ))}
                  </div>

                  {webcamBackground.mode === "image" && (
                    <div className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#0d0f14] p-3">
                      <div className="flex items-center gap-3 min-w-0">
                        {webcamBackground.customImageDataUrl ? (
                          <img
                            src={webcamBackground.customImageDataUrl}
                            alt="Hintergrund"
                            className="h-10 w-16 rounded-lg object-cover border border-white/10"
                          />
                        ) : (
                          <div className="flex h-10 w-16 items-center justify-center rounded-lg bg-white/[0.05] text-zinc-500">
                            <ImageIcon className="h-4 w-4" />
                          </div>
                        )}
                        <div className="text-xs text-zinc-300 truncate">
                          {webcamBackground.customImageDataUrl
                            ? "Eigenes Hintergrundbild aktiv"
                            : "Noch kein Bild gewählt"}
                        </div>
                      </div>
                      <input
                        ref={bgImageInputRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={handleBgImageSelect}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => bgImageInputRef.current?.click()}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-400"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        <span>Bild wählen</span>
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}

            {/* TAB 3: PROFIL & ERSCHEINUNGSBILD */}
            {activeTab === "appearance" && (
              <>
                {/* Profile Picture Upload */}
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-4 space-y-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                    Dein Profilbild
                  </h3>
                  <div className="flex flex-wrap items-center gap-4">
                    <Avatar
                      name={profile.username}
                      color={profile.avatar_color}
                      imageUrl={profile.avatar_url}
                      sizeClass="h-16 w-16"
                      textClass="text-lg"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-semibold text-white">
                        {formatHandle(profile)}
                      </div>
                      <p className="mt-0.5 text-[11px] text-zinc-400">
                        JPG, PNG oder WebP – wird clientseitig auf max. 256×256 px skaliert &
                        komprimiert.
                      </p>
                      <div className="mt-2.5 flex flex-wrap items-center gap-2">
                        <input
                          ref={avatarInputRef}
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          onChange={handleAvatarUpload}
                          className="hidden"
                        />
                        <button
                          type="button"
                          disabled={uploadingAvatar}
                          onClick={() => avatarInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-500 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-50"
                        >
                          {uploadingAvatar ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Upload className="h-3.5 w-3.5" />
                          )}
                          <span>{uploadingAvatar ? "Lädt hoch…" : "Profilbild hochladen"}</span>
                        </button>
                        {profile.avatar_url && (
                          <button
                            type="button"
                            disabled={uploadingAvatar}
                            onClick={handleAvatarRemove}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/15 px-3 py-2 text-xs font-medium text-rose-300 hover:bg-rose-500/25"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Entfernen</span>
                          </button>
                        )}
                      </div>
                      {avatarError && <p className="mt-2 text-xs text-rose-400">{avatarError}</p>}
                    </div>
                  </div>
                </div>

                {/* Theme Switcher */}
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-4 space-y-3">
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                      Erscheinungsbild & App-Themes
                    </h3>
                    <p className="mt-0.5 text-[11px] text-zinc-400">
                      Schaltet live per CSS-Variablen um und wird lokal gespeichert.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {THEME_OPTIONS.map((opt) => {
                      const active = theme === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => onChangeTheme(opt.id)}
                          className={`rounded-xl border p-3.5 text-left transition-all ${
                            active
                              ? "border-indigo-500 bg-indigo-500/15 shadow-lg"
                              : "border-white/[0.08] bg-[#0d0f14] hover:border-white/20"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-white">{opt.name}</span>
                            <div className="flex items-center gap-1">
                              {opt.swatches.map((hex) => (
                                <span
                                  key={hex}
                                  className="h-3.5 w-3.5 rounded-full border border-white/20"
                                  style={{ backgroundColor: hex }}
                                />
                              ))}
                            </div>
                          </div>
                          <p className="mt-1.5 text-[11px] leading-snug text-zinc-400">
                            {opt.desc}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            {/* TAB 4: OBS STUDIO INTEGRATION */}
            {activeTab === "obs" && (
              <>
                <div className="rounded-xl border border-indigo-500/25 bg-indigo-500/[0.06] p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-indigo-200">
                      OBS Studio Integration (Einzelne Audio- & Video-Quellen)
                    </h3>
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold ${
                        obsServerInfo.running
                          ? "bg-emerald-500/20 text-emerald-300"
                          : "bg-amber-500/20 text-amber-300"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          obsServerInfo.running ? "bg-emerald-400" : "bg-amber-400"
                        }`}
                      />
                      {obsServerInfo.running
                        ? `${obsServerInfo.baseUrl} · Aktiv`
                        : "Nur in Desktop-App aktiv"}
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-zinc-300">
                    In OBS als <strong>Browser-Quelle</strong> einfügen →{" "}
                    <strong>„Audio über OBS steuern“</strong> anhaken.
                    <br />
                    So erhält jeder Teilnehmer seine eigene getrennte Tonspur im OBS-Mixer (inkl.
                    transparentem Webcam-Hintergrund).
                  </p>
                </div>

                <div className="space-y-2">
                  {obsParticipants.map((user) => {
                    const peerUrl = `${obsServerInfo.baseUrl}/obs/peer/${user.id}`;
                    const audioUrl = `${obsServerInfo.baseUrl}/obs/audio/${user.id}`;
                    const peerKey = `peer:${user.id}`;
                    const audioKey = `audio:${user.id}`;

                    return (
                      <div
                        key={user.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-[#0d0f14]/80 px-3.5 py-2.5"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Avatar
                            name={user.username}
                            color={user.avatar_color}
                            imageUrl={user.avatar_url}
                            sizeClass="h-8 w-8"
                            textClass="text-xs"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-semibold text-white">
                                {user.username}
                              </span>
                              <span className="font-mono text-[10px] text-zinc-500">
                                #{user.tag}
                              </span>
                              {user.id === profile.id && (
                                <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-indigo-300">
                                  Du
                                </span>
                              )}
                            </div>
                            <div className="truncate font-mono text-[10px] text-zinc-500">
                              ID: {user.id.slice(0, 12)}…
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => copyObsUrl(peerKey, peerUrl)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/35 bg-indigo-500/15 px-2.5 py-1.5 text-[11px] font-medium text-indigo-200 hover:bg-indigo-500/25 transition-colors"
                          >
                            {copiedObsKey === peerKey ? (
                              <Check className="h-3.5 w-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            <span>
                              {copiedObsKey === peerKey ? "Kopiert!" : "OBS Audio+Cam Link"}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => copyObsUrl(audioKey, audioUrl)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.05] px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 hover:bg-white/10 transition-colors"
                          >
                            {copiedObsKey === audioKey ? (
                              <Check className="h-3.5 w-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            <span>
                              {copiedObsKey === audioKey ? "Kopiert!" : "OBS Nur-Audio Link"}
                            </span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            {/* TAB 5: INFO / UPDATES */}
            {activeTab === "updates" && (
              <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-5 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-white">
                      TafelVoice Desktop v{appVersion}
                    </div>
                    <p className="mt-0.5 text-xs text-zinc-400">
                      {updateCheckNote || "Automatische Update-Prüfung beim Start & alle 30 Minuten aktiv."}
                    </p>
                  </div>
                  {hasUpdateAvailable && (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/20 border border-rose-500/40 px-3 py-1 text-xs font-semibold text-rose-300">
                      <span className="h-2 w-2 rounded-full bg-rose-500" />
                      Update v{availableUpdateVersion} bereit
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    disabled={checkingUpdate}
                    onClick={onCheckForUpdates}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.05] px-4 py-2 text-xs font-medium text-zinc-200 hover:bg-white/10 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${checkingUpdate ? "animate-spin" : ""}`} />
                    <span>{checkingUpdate ? "Prüfe…" : "Nach Updates suchen"}</span>
                  </button>

                  {hasUpdateAvailable && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenUpdateModal();
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-500 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-400"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Jetzt aktualisieren (v{availableUpdateVersion})</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-end border-t border-white/[0.07] px-6 py-3.5">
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

      <ImageCropModal
        file={cropAvatarFile}
        shape="circle"
        title="Profilbild zuschneiden"
        onCancel={() => setCropAvatarFile(null)}
        onConfirm={handleAvatarCropConfirm}
      />
    </div>
  );
}

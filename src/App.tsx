import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, Update } from "@tauri-apps/plugin-updater";
import {
  AlertTriangle,
  Check,
  Copy,
  HeadphoneOff,
  Headphones,
  Lock,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  PhoneOff,
  Radio,
  Sliders,
  Users,
  Video,
  VideoOff,
  Wifi,
} from "lucide-react";
import { JoinView } from "./components/JoinView";
import { ParticipantAudioElement } from "./components/ParticipantAudioElement";
import { ParticipantRow } from "./components/ParticipantRow";
import { SettingsModal } from "./components/SettingsModal";
import { UpdateBanner } from "./components/UpdateBanner";
import { StageTile, VideoTile } from "./components/VideoTile";
import { AudioLevelMeter, captureMicrophone, captureWebcam } from "./lib/audioEngine";
import { RoomSnapshot, TafelRoomManager } from "./lib/roomManager";
import {
  AudioProcessingSettings,
  VIDEO_QUALITY_PRESETS,
  VideoQualityPreset,
} from "./types/rtc";

const STORAGE_KEY = "tafelvoice:prefs:v1";

interface SavedPrefs {
  roomName: string;
  displayName: string;
  rememberPassword: boolean;
  savedPassword?: string;
  startMuted: boolean;
  micId: string;
  outputId: string;
  camId: string;
  audioProcessing: AudioProcessingSettings;
  webcamQuality: VideoQualityPreset;
  screenQuality: VideoQualityPreset;
}

function loadPrefs(): SavedPrefs {
  const defaults: SavedPrefs = {
    roomName: "Tafelschnulzen",
    displayName: "",
    rememberPassword: false,
    startMuted: false,
    micId: "default",
    outputId: "default",
    camId: "default",
    audioProcessing: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
    webcamQuality: "1080p30",
    screenQuality: "1080p60",
  };

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<SavedPrefs>;
    const rememberPassword = Boolean(parsed.rememberPassword);
    return {
      ...defaults,
      ...parsed,
      rememberPassword,
      savedPassword: rememberPassword ? parsed.savedPassword : undefined,
      audioProcessing: {
        ...defaults.audioProcessing,
        ...(parsed.audioProcessing || {}),
      },
    };
  } catch {
    return defaults;
  }
}

export function App() {
  const managerRef = useRef<TafelRoomManager | null>(null);
  if (!managerRef.current) {
    managerRef.current = new TafelRoomManager();
  }
  const manager = managerRef.current;

  const [prefs, setPrefs] = useState<SavedPrefs>(loadPrefs);
  const [password, setPassword] = useState<string>(() =>
    prefs.rememberPassword && prefs.savedPassword ? prefs.savedPassword : ""
  );
  const [snapshot, setSnapshot] = useState<RoomSnapshot>(() => manager.getSnapshot());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [focusedTileId, setFocusedTileId] = useState<string | null>(null);
  const [copiedRoom, setCopiedRoom] = useState(false);
  const [mediaNotice, setMediaNotice] = useState<string | null>(null);

  const [audioInputs, setAudioInputs] = useState<MediaDeviceInfo[]>([]);
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceInfo[]>([]);
  const [videoInputs, setVideoInputs] = useState<MediaDeviceInfo[]>([]);

  // Lobby pre-join device check state
  const [micPermissionStatus, setMicPermissionStatus] = useState<
    "pending" | "granted" | "denied"
  >("pending");
  const [camPermissionStatus, setCamPermissionStatus] = useState<
    "pending" | "granted" | "denied" | "unavailable"
  >("pending");
  const [lobbyMicLevel, setLobbyMicLevel] = useState(0);
  const [camPreviewEnabled, setCamPreviewEnabled] = useState(false);
  const [camPreviewStream, setCamPreviewStream] = useState<MediaStream | null>(null);

  const lobbyMicStreamRef = useRef<MediaStream | null>(null);
  const lobbyCamStreamRef = useRef<MediaStream | null>(null);

  // Auto-updater state
  const [appVersion, setAppVersion] = useState("1.0.0");
  const [availableUpdate, setAvailableUpdate] = useState<Update | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateCheckNote, setUpdateCheckNote] = useState<string | null>(null);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateProgressPct, setUpdateProgressPct] = useState<number | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);

  const isTauriRuntime =
    typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

  const checkForUpdates = useCallback(
    async (silent = false) => {
      if (!isTauriRuntime) {
        if (!silent) {
          setUpdateCheckNote("Nur in der Desktop-App verfügbar");
        }
        return;
      }

      setCheckingUpdate(true);
      if (!silent) {
        setUpdateCheckNote(null);
        setUpdateError(null);
      }

      try {
        const update = await check();
        if (update) {
          setAvailableUpdate(update);
          setUpdateDismissed(false);
          setUpdateCheckNote(`Update v${update.version} verfügbar`);
        } else if (!silent) {
          setUpdateCheckNote("Aktuellste Version installiert");
        }
      } catch {
        if (!silent) {
          setUpdateCheckNote("Update-Prüfung fehlgeschlagen");
        }
      } finally {
        setCheckingUpdate(false);
      }
    },
    [isTauriRuntime]
  );

  const handleInstallUpdate = useCallback(async () => {
    if (!availableUpdate || installingUpdate) return;
    setInstallingUpdate(true);
    setUpdateError(null);
    setUpdateProgressPct(0);

    let totalBytes = 0;
    let downloadedBytes = 0;

    try {
      await availableUpdate.downloadAndInstall((event) => {
        if (event.event === "Started") {
          totalBytes = event.data.contentLength || 0;
          downloadedBytes = 0;
          setUpdateProgressPct(totalBytes > 0 ? 0 : null);
        } else if (event.event === "Progress") {
          downloadedBytes += event.data.chunkLength;
          if (totalBytes > 0) {
            setUpdateProgressPct(Math.min(100, Math.round((downloadedBytes / totalBytes) * 100)));
          }
        } else if (event.event === "Finished") {
          setUpdateProgressPct(100);
        }
      });

      await relaunch();
    } catch (err) {
      setUpdateError(
        err instanceof Error ? err.message : "Update konnte nicht installiert werden."
      );
      setInstallingUpdate(false);
    }
  }, [availableUpdate, installingUpdate]);

  // Load app version & run silent automatic update check on startup
  useEffect(() => {
    if (!isTauriRuntime) return;
    getVersion()
      .then((v) => setAppVersion(v))
      .catch(() => {});
    checkForUpdates(true);
  }, [isTauriRuntime, checkForUpdates]);

  // Persist preferences (never store password unless rememberPassword is explicitly enabled)
  useEffect(() => {
    try {
      const toStore: SavedPrefs = {
        ...prefs,
        savedPassword: prefs.rememberPassword ? password : undefined,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(toStore));
    } catch {
      // ignore quota issues
    }
  }, [prefs, password]);

  // Subscribe to RoomManager snapshots
  useEffect(() => {
    const unsubscribe = manager.subscribe(setSnapshot);
    return () => {
      unsubscribe();
      manager.leaveRoom();
    };
  }, [manager]);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const mics = list.filter((d) => d.kind === "audioinput");
      const outs = list.filter((d) => d.kind === "audiooutput");
      const cams = list.filter((d) => d.kind === "videoinput");
      setAudioInputs(mics);
      setAudioOutputs(outs);
      setVideoInputs(cams);
      if (cams.length === 0) {
        setCamPermissionStatus((prev) => (prev === "pending" ? "unavailable" : prev));
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    refreshDevices();
    navigator.mediaDevices?.addEventListener?.("devicechange", refreshDevices);
    return () => {
      navigator.mediaDevices?.removeEventListener?.("devicechange", refreshDevices);
    };
  }, [refreshDevices]);

  // Proactively request camera permission once on startup so real webcam labels are populated
  // (gracefully handles missing webcam or denied permission without affecting audio)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        if (!cancelled) setCamPermissionStatus("unavailable");
        return;
      }
      try {
        const tempCam = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: false,
        });
        tempCam.getTracks().forEach((t) => t.stop());
        if (!cancelled) {
          setCamPermissionStatus("granted");
          refreshDevices();
        }
      } catch (err) {
        if (cancelled) return;
        const name = err instanceof Error ? err.name : "";
        if (name === "NotFoundError" || name === "DevicesNotFoundError") {
          setCamPermissionStatus("unavailable");
        } else {
          setCamPermissionStatus("denied");
        }
        refreshDevices();
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [refreshDevices]);

  const isInLobby = snapshot.status.phase === "idle" || snapshot.status.phase === "error";

  // Proactive microphone capture + live level visualizer in Lobby (with Studio DSP settings)
  useEffect(() => {
    if (!isInLobby) {
      if (lobbyMicStreamRef.current) {
        lobbyMicStreamRef.current.getTracks().forEach((t) => t.stop());
        lobbyMicStreamRef.current = null;
      }
      setLobbyMicLevel(0);
      return;
    }

    let cancelled = false;
    let meter: AudioLevelMeter | null = null;
    let timer: number | null = null;

    (async () => {
      try {
        const stream = await captureMicrophone(prefs.micId, prefs.audioProcessing);
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        lobbyMicStreamRef.current = stream;
        setMicPermissionStatus("granted");
        refreshDevices();

        meter = new AudioLevelMeter(stream);
        timer = window.setInterval(() => {
          if (cancelled || !meter) return;
          setLobbyMicLevel(meter.readLevel());
        }, 50);
      } catch {
        if (!cancelled) {
          setMicPermissionStatus("denied");
          setLobbyMicLevel(0);
          refreshDevices();
        }
      }
    })();

    return () => {
      cancelled = true;
      if (timer !== null) window.clearInterval(timer);
      meter?.dispose();
      if (lobbyMicStreamRef.current) {
        lobbyMicStreamRef.current.getTracks().forEach((t) => t.stop());
        lobbyMicStreamRef.current = null;
      }
      setLobbyMicLevel(0);
    };
  }, [isInLobby, prefs.micId, prefs.audioProcessing, refreshDevices]);

  // Optional Lobby webcam preview lifecycle
  useEffect(() => {
    if (!isInLobby || !camPreviewEnabled) {
      if (lobbyCamStreamRef.current) {
        lobbyCamStreamRef.current.getTracks().forEach((t) => t.stop());
        lobbyCamStreamRef.current = null;
      }
      setCamPreviewStream(null);
      return;
    }

    let cancelled = false;

    (async () => {
      try {
        const stream = await captureWebcam(prefs.camId, prefs.webcamQuality);
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        lobbyCamStreamRef.current = stream;
        setCamPreviewStream(stream);
        setCamPermissionStatus("granted");
        refreshDevices();
      } catch {
        if (!cancelled) {
          setCamPreviewEnabled(false);
          setCamPreviewStream(null);
          setCamPermissionStatus((prev) => (prev === "unavailable" ? "unavailable" : "denied"));
        }
      }
    })();

    return () => {
      cancelled = true;
      if (lobbyCamStreamRef.current) {
        lobbyCamStreamRef.current.getTracks().forEach((t) => t.stop());
        lobbyCamStreamRef.current = null;
      }
      setCamPreviewStream(null);
    };
  }, [isInLobby, camPreviewEnabled, prefs.camId, prefs.webcamQuality, refreshDevices]);

  // Update window title & re-enumerate devices when connected
  useEffect(() => {
    if (snapshot.status.phase === "connected") {
      refreshDevices();
      document.title = `TafelVoice · ${snapshot.status.roomName}`;
    } else {
      document.title = "TafelVoice";
    }
  }, [snapshot.status.phase, snapshot.status.roomName, refreshDevices]);

  // Escape key exits Focus view
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (settingsOpen) {
          setSettingsOpen(false);
        } else if (focusedTileId) {
          setFocusedTileId(null);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [settingsOpen, focusedTileId]);

  const selfParticipant = useMemo(
    () => snapshot.participants.find((p) => p.isSelf) || null,
    [snapshot.participants]
  );

  const remoteParticipants = useMemo(
    () => snapshot.participants.filter((p) => !p.isSelf),
    [snapshot.participants]
  );

  // Build stage tiles (Screen tiles first, then Webcam tiles, then Voice-only tiles)
  const stageTiles = useMemo<StageTile[]>(() => {
    const screens: StageTile[] = [];
    const camsAndVoice: StageTile[] = [];

    for (const p of snapshot.participants) {
      if (p.screenStream) {
        screens.push({
          id: `${p.peerId}:screen`,
          kind: "screen",
          participant: p,
          stream: p.screenStream,
        });
      }
      if (p.webcamStream) {
        camsAndVoice.push({
          id: `${p.peerId}:webcam`,
          kind: "webcam",
          participant: p,
          stream: p.webcamStream,
        });
      } else {
        camsAndVoice.push({
          id: `${p.peerId}:voice`,
          kind: "voice",
          participant: p,
          stream: null,
        });
      }
    }

    return [...screens, ...camsAndVoice];
  }, [snapshot.participants]);

  // Clear focus if the focused tile disappeared
  useEffect(() => {
    if (focusedTileId && !stageTiles.some((t) => t.id === focusedTileId)) {
      setFocusedTileId(null);
    }
  }, [focusedTileId, stageTiles]);

  const focusedTile = useMemo(
    () => (focusedTileId ? stageTiles.find((t) => t.id === focusedTileId) || null : null),
    [focusedTileId, stageTiles]
  );

  const handleJoin = async () => {
    setMediaNotice(null);
    // Release lobby preview streams cleanly before opening call media streams
    if (lobbyMicStreamRef.current) {
      lobbyMicStreamRef.current.getTracks().forEach((t) => t.stop());
      lobbyMicStreamRef.current = null;
    }
    if (lobbyCamStreamRef.current) {
      lobbyCamStreamRef.current.getTracks().forEach((t) => t.stop());
      lobbyCamStreamRef.current = null;
    }
    setCamPreviewEnabled(false);
    setCamPreviewStream(null);

    await manager.joinRoom(prefs.roomName, prefs.displayName, password, {
      micId: prefs.micId,
      camId: prefs.camId,
      audioProcessing: prefs.audioProcessing,
      webcamQuality: prefs.webcamQuality,
      screenQuality: prefs.screenQuality,
      startMuted: prefs.startMuted,
    });
  };

  const handleLeave = () => {
    setFocusedTileId(null);
    setMediaNotice(null);
    manager.leaveRoom();
  };

  const handleSelectMic = (id: string) => {
    setPrefs((prev) => ({ ...prev, micId: id }));
    manager.updateMicrophone(id, prefs.audioProcessing);
  };

  const handleChangeAudioProcessing = (next: AudioProcessingSettings) => {
    setPrefs((prev) => ({ ...prev, audioProcessing: next }));
    manager.updateMicrophone(prefs.micId, next);
  };

  const handleSelectCam = (id: string) => {
    setPrefs((prev) => ({ ...prev, camId: id }));
    if (selfParticipant?.webcamStream) {
      manager.startWebcam(id, prefs.webcamQuality).catch((err) => {
        setMediaNotice(
          err instanceof Error
            ? `Webcam-Fehler: ${err.message}`
            : "Webcam konnte nicht gewechselt werden."
        );
      });
    }
  };

  const handleChangeWebcamQuality = (preset: VideoQualityPreset) => {
    setPrefs((prev) => ({ ...prev, webcamQuality: preset }));
    if (selfParticipant?.webcamStream) {
      manager.startWebcam(prefs.camId, preset).catch(() => {});
    }
  };

  const handleChangeScreenQuality = (preset: VideoQualityPreset) => {
    setPrefs((prev) => ({ ...prev, screenQuality: preset }));
  };

  const handleToggleWebcam = async () => {
    setMediaNotice(null);
    if (selfParticipant?.webcamStream) {
      manager.stopWebcam();
      return;
    }
    try {
      await manager.startWebcam(prefs.camId, prefs.webcamQuality);
      refreshDevices();
    } catch (err) {
      setMediaNotice(
        err instanceof Error
          ? `Webcam nicht verfügbar: ${err.message}`
          : "Webcam konnte nicht gestartet werden."
      );
    }
  };

  const handleToggleScreen = async () => {
    setMediaNotice(null);
    if (selfParticipant?.screenStream) {
      manager.stopScreenShare();
      return;
    }
    try {
      await manager.startScreenShare(prefs.screenQuality);
    } catch (err) {
      // Ignore user cancelling the Windows screen picker dialog
      const msg = err instanceof Error ? err.message : "";
      if (!msg.toLowerCase().includes("cancel") && !msg.toLowerCase().includes("denied")) {
        setMediaNotice(`Screensharing fehlgeschlagen: ${msg || "Unbekannter Fehler"}`);
      }
    }
  };

  const handleCopyRoom = () => {
    navigator.clipboard?.writeText(snapshot.status.roomName).catch(() => {});
    setCopiedRoom(true);
    window.setTimeout(() => setCopiedRoom(false), 1800);
  };

  const handleToggleFocus = (tileId: string) => {
    setFocusedTileId((prev) => (prev === tileId ? null : tileId));
  };

  const handleRemoteSpeaking = useCallback(
    (peerId: string, isSpeaking: boolean, level: number) => {
      manager.setRemoteSpeaking(peerId, isSpeaking, level);
    },
    [manager]
  );

  const isConnected = snapshot.status.phase === "connected";
  const dspDisabled =
    !prefs.audioProcessing.echoCancellation &&
    !prefs.audioProcessing.noiseSuppression &&
    !prefs.audioProcessing.autoGainControl;
  const allRemotesOnLan =
    remoteParticipants.length > 0 &&
    remoteParticipants.every((p) => p.stats.connectionType === "lan");

  const gridColsClass =
    stageTiles.length <= 1
      ? "grid-cols-1"
      : stageTiles.length === 2
        ? "grid-cols-1 md:grid-cols-2"
        : stageTiles.length <= 4
          ? "grid-cols-2"
          : "grid-cols-2 xl:grid-cols-3";

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#0d0f14] text-zinc-100">
      {availableUpdate && !updateDismissed && (
        <UpdateBanner
          version={availableUpdate.version}
          installing={installingUpdate}
          progressPct={updateProgressPct}
          errorMessage={updateError}
          onInstall={handleInstallUpdate}
          onDismiss={() => setUpdateDismissed(true)}
        />
      )}

      {/* Dedicated per-participant <audio> elements (Voice + optional Screen Audio) */}
      {remoteParticipants.map((p) => (
        <div key={`audio-host-${p.peerId}`} className="hidden">
          <ParticipantAudioElement
            peerId={p.peerId}
            stream={p.audioStream}
            volume={p.localVolume}
            muted={Boolean(selfParticipant?.isDeafened) || p.localMuted}
            outputDeviceId={prefs.outputId}
            label="voice"
            onSpeakingChange={handleRemoteSpeaking}
          />
          {p.screenStream && p.screenStream.getAudioTracks().length > 0 && (
            <ParticipantAudioElement
              peerId={p.peerId}
              stream={p.screenStream}
              volume={p.localVolume}
              muted={Boolean(selfParticipant?.isDeafened) || p.localMuted}
              outputDeviceId={prefs.outputId}
              label="screen"
            />
          )}
        </div>
      ))}

      {!isConnected ? (
        <JoinView
          roomName={prefs.roomName}
          password={password}
          rememberPassword={prefs.rememberPassword}
          displayName={prefs.displayName}
          startMuted={prefs.startMuted}
          isConnecting={snapshot.status.phase === "connecting"}
          statusMessage={snapshot.status.message}
          hasError={snapshot.status.phase === "error"}
          audioInputs={audioInputs}
          audioOutputs={audioOutputs}
          videoInputs={videoInputs}
          selectedMicId={prefs.micId}
          selectedOutputId={prefs.outputId}
          selectedCamId={prefs.camId}
          micLevel={lobbyMicLevel}
          micPermissionStatus={micPermissionStatus}
          camPermissionStatus={camPermissionStatus}
          camPreviewEnabled={camPreviewEnabled}
          camPreviewStream={camPreviewStream}
          dspDisabled={dspDisabled}
          appVersion={appVersion}
          checkingUpdate={checkingUpdate}
          updateCheckNote={updateCheckNote}
          onRoomNameChange={(roomName) => setPrefs((p) => ({ ...p, roomName }))}
          onPasswordChange={setPassword}
          onRememberPasswordChange={(rememberPassword) =>
            setPrefs((p) => ({ ...p, rememberPassword }))
          }
          onDisplayNameChange={(displayName) => setPrefs((p) => ({ ...p, displayName }))}
          onStartMutedChange={(startMuted) => setPrefs((p) => ({ ...p, startMuted }))}
          onSelectMic={handleSelectMic}
          onSelectOutput={(outputId) => setPrefs((p) => ({ ...p, outputId }))}
          onSelectCam={handleSelectCam}
          onToggleCamPreview={() => setCamPreviewEnabled((prev) => !prev)}
          onCheckForUpdates={() => checkForUpdates(false)}
          onJoin={handleJoin}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      ) : (
        <>
          {/* Header bar */}
          <header className="flex h-14 shrink-0 items-center justify-between border-b border-white/[0.07] bg-[#11141c] px-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600">
                <Radio className="h-4 w-4 text-white" />
              </div>

              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Lock className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <h1 className="truncate text-sm font-semibold text-white">
                    {snapshot.status.roomName}
                  </h1>
                  <button
                    type="button"
                    onClick={handleCopyRoom}
                    title="Raumnamen kopieren"
                    className="inline-flex items-center gap-1 rounded-md bg-white/[0.05] px-1.5 py-0.5 text-[11px] text-zinc-400 hover:bg-white/10 hover:text-zinc-200 transition-colors"
                  >
                    {copiedRoom ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-400" />
                        <span className="text-emerald-400">Kopiert</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        <span>Teilen</span>
                      </>
                    )}
                  </button>
                </div>
                <p className="truncate text-[11px] text-zinc-500">
                  {snapshot.status.isHost ? "Raum-Host · " : ""}
                  {snapshot.status.message}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {allRemotesOnLan && (
                <span className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
                  <Wifi className="h-3.5 w-3.5" />
                  LAN Direkt · 0 kbit/s Internet-Upload
                </span>
              )}

              <span className="hidden md:inline-flex items-center rounded-lg border border-indigo-500/20 bg-indigo-500/10 px-2.5 py-1 font-mono text-[11px] text-indigo-300">
                Opus 256k Stereo
              </span>

              <span className="inline-flex items-center gap-1.5 rounded-lg bg-white/[0.05] px-2.5 py-1 text-xs font-medium text-zinc-300">
                <Users className="h-3.5 w-3.5 text-zinc-400" />
                {snapshot.participants.length}
              </span>
            </div>
          </header>

          {/* Optional warning bar */}
          {(snapshot.micWarning || mediaNotice) && (
            <div className="flex items-center justify-between gap-2 border-b border-amber-500/20 bg-amber-500/10 px-4 py-1.5 text-xs text-amber-200">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span>{mediaNotice || snapshot.micWarning}</span>
              </div>
              {mediaNotice && (
                <button
                  type="button"
                  onClick={() => setMediaNotice(null)}
                  className="text-amber-300 hover:text-white"
                >
                  Schließen
                </button>
              )}
            </div>
          )}

          {/* Main Workspace: Sidebar + Stage */}
          <div className="flex flex-1 min-h-0 overflow-hidden">
            {/* Left Sidebar: Participants + Volume + Live Diagnostics */}
            <aside className="flex w-76 shrink-0 flex-col border-r border-white/[0.07] bg-[#10131a]">
              <div className="flex items-center justify-between border-b border-white/[0.05] px-3.5 py-2.5">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  Teilnehmer & Diagnose
                </span>
                <span className="text-[10px] text-zinc-500">0–200 % Audio</span>
              </div>

              <div className="flex-1 space-y-2 overflow-y-auto p-3">
                {snapshot.participants.map((p) => (
                  <ParticipantRow
                    key={p.peerId}
                    participant={p}
                    onVolumeChange={(id, vol) => manager.setRemoteVolume(id, vol)}
                    onToggleLocalMute={(id) => manager.toggleRemoteLocalMute(id)}
                  />
                ))}

                {remoteParticipants.length === 0 && (
                  <div className="rounded-xl border border-dashed border-white/10 p-4 text-center text-xs text-zinc-500">
                    Noch allein im Raum. Teile den Raumnamen{" "}
                    <span className="font-semibold text-zinc-300">
                      „{snapshot.status.roomName}“
                    </span>{" "}
                    und das Raum-Passwort, um andere direkt per P2P / LAN einzuladen.
                  </div>
                )}
              </div>
            </aside>

            {/* Right Main Stage */}
            <main className="flex flex-1 flex-col min-w-0 bg-[#0d0f14] p-4 overflow-hidden">
              {focusedTile ? (
                <div className="flex flex-1 flex-col gap-3 min-h-0">
                  <div className="flex-1 min-h-0">
                    <VideoTile
                      tile={focusedTile}
                      isFocused
                      onToggleFocus={handleToggleFocus}
                    />
                  </div>

                  {stageTiles.length > 1 && (
                    <div className="flex shrink-0 items-center gap-2.5 overflow-x-auto pb-1">
                      {stageTiles
                        .filter((t) => t.id !== focusedTile.id)
                        .map((t) => (
                          <VideoTile
                            key={t.id}
                            tile={t}
                            isFocused={false}
                            compact
                            onToggleFocus={handleToggleFocus}
                          />
                        ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className={`grid flex-1 gap-3 min-h-0 ${gridColsClass}`}>
                  {stageTiles.map((tile) => (
                    <VideoTile
                      key={tile.id}
                      tile={tile}
                      isFocused={false}
                      onToggleFocus={handleToggleFocus}
                    />
                  ))}
                </div>
              )}
            </main>
          </div>

          {/* Bottom Control Bar */}
          <footer className="flex h-16 shrink-0 items-center justify-between border-t border-white/[0.07] bg-[#11141c] px-5">
            {/* Left: Quick Audio DSP indicator */}
            <div className="hidden lg:flex items-center gap-2 text-[11px] text-zinc-400">
              <span
                className={`h-2 w-2 rounded-full ${
                  dspDisabled ? "bg-emerald-400" : "bg-amber-400"
                }`}
              />
              <span>{dspDisabled ? "Raw Studio-Mic (DSP Aus)" : "Browser-DSP aktiv"}</span>
            </div>

            {/* Center: Core Call Controls */}
            <div className="mx-auto flex items-center gap-2.5">
              {/* Mute */}
              <button
                type="button"
                onClick={() => manager.toggleMute()}
                title={selfParticipant?.isMuted ? "Mikrofon einschalten" : "Mikrofon stummschalten"}
                className={`flex h-11 items-center gap-2 rounded-xl px-4 text-xs font-medium transition-colors ${
                  selfParticipant?.isMuted
                    ? "bg-rose-500/20 text-rose-300 border border-rose-500/40 hover:bg-rose-500/30"
                    : "bg-white/[0.06] text-zinc-100 border border-white/[0.08] hover:bg-white/10"
                }`}
              >
                {selfParticipant?.isMuted ? (
                  <MicOff className="h-4.5 w-4.5" />
                ) : (
                  <Mic className="h-4.5 w-4.5" />
                )}
                <span className="hidden sm:inline">
                  {selfParticipant?.isMuted ? "Stumm" : "Mikro"}
                </span>
              </button>

              {/* Deafen */}
              <button
                type="button"
                onClick={() => manager.toggleDeafen()}
                title={
                  selfParticipant?.isDeafened
                    ? "Ton wieder einschalten"
                    : "Taub schalten (Deafen)"
                }
                className={`flex h-11 items-center gap-2 rounded-xl px-4 text-xs font-medium transition-colors ${
                  selfParticipant?.isDeafened
                    ? "bg-amber-500/20 text-amber-300 border border-amber-500/40 hover:bg-amber-500/30"
                    : "bg-white/[0.06] text-zinc-100 border border-white/[0.08] hover:bg-white/10"
                }`}
              >
                {selfParticipant?.isDeafened ? (
                  <HeadphoneOff className="h-4.5 w-4.5" />
                ) : (
                  <Headphones className="h-4.5 w-4.5" />
                )}
                <span className="hidden sm:inline">
                  {selfParticipant?.isDeafened ? "Taub" : "Audio"}
                </span>
              </button>

              <div className="mx-0.5 h-6 w-px bg-white/10" />

              {/* Webcam */}
              <button
                type="button"
                onClick={handleToggleWebcam}
                title={`Webcam (${VIDEO_QUALITY_PRESETS[prefs.webcamQuality].label}, max 2 Mbit/s)`}
                className={`flex h-11 items-center gap-2 rounded-xl px-4 text-xs font-medium transition-colors ${
                  selfParticipant?.webcamStream
                    ? "bg-indigo-500 text-white shadow-md shadow-indigo-500/25 hover:bg-indigo-400"
                    : "bg-white/[0.06] text-zinc-100 border border-white/[0.08] hover:bg-white/10"
                }`}
              >
                {selfParticipant?.webcamStream ? (
                  <Video className="h-4.5 w-4.5" />
                ) : (
                  <VideoOff className="h-4.5 w-4.5" />
                )}
                <span className="hidden sm:inline">Webcam</span>
              </button>

              {/* Screenshare + inline quality picker */}
              <div className="flex items-center">
                <button
                  type="button"
                  onClick={handleToggleScreen}
                  title={`Bildschirm teilen (${VIDEO_QUALITY_PRESETS[prefs.screenQuality].label}, max 6 Mbit/s)`}
                  className={`flex h-11 items-center gap-2 rounded-l-xl px-4 text-xs font-medium transition-colors ${
                    selfParticipant?.screenStream
                      ? "bg-rose-500 text-white shadow-md shadow-rose-500/25 hover:bg-rose-400"
                      : "bg-white/[0.06] text-zinc-100 border border-white/[0.08] hover:bg-white/10"
                  }`}
                >
                  {selfParticipant?.screenStream ? (
                    <MonitorOff className="h-4.5 w-4.5" />
                  ) : (
                    <Monitor className="h-4.5 w-4.5" />
                  )}
                  <span className="hidden sm:inline">
                    {selfParticipant?.screenStream ? "Stoppen" : "Screen"}
                  </span>
                </button>
                <select
                  value={prefs.screenQuality}
                  onChange={(e) =>
                    handleChangeScreenQuality(e.target.value as VideoQualityPreset)
                  }
                  disabled={Boolean(selfParticipant?.screenStream)}
                  title="Screenshare-Auflösung & FPS (max 6 Mbit/s)"
                  className="h-11 rounded-r-xl border border-l-0 border-white/[0.08] bg-[#181c26] px-2 text-[11px] font-mono text-zinc-300 focus:outline-none disabled:opacity-50"
                >
                  {Object.values(VIDEO_QUALITY_PRESETS).map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.id}
                    </option>
                  ))}
                </select>
              </div>

              {/* Settings */}
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                title="Einstellungen & Geräte"
                className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.06] text-zinc-200 hover:bg-white/10 transition-colors"
              >
                <Sliders className="h-4.5 w-4.5" />
              </button>

              {/* Disconnect */}
              <button
                type="button"
                onClick={handleLeave}
                title="Raum verlassen"
                className="flex h-11 items-center gap-2 rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-500 transition-colors"
              >
                <PhoneOff className="h-4.5 w-4.5" />
                <span className="hidden md:inline">Trennen</span>
              </button>
            </div>

            {/* Right spacer for balanced dock */}
            <div className="hidden lg:block w-36 text-right font-mono text-[11px] text-zinc-500">
              v{appVersion} · Tauri v2
            </div>
          </footer>
        </>
      )}

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        audioInputs={audioInputs}
        audioOutputs={audioOutputs}
        videoInputs={videoInputs}
        selectedMicId={prefs.micId}
        selectedOutputId={prefs.outputId}
        selectedCamId={prefs.camId}
        audioProcessing={prefs.audioProcessing}
        webcamQuality={prefs.webcamQuality}
        screenQuality={prefs.screenQuality}
        appVersion={appVersion}
        checkingUpdate={checkingUpdate}
        updateCheckNote={updateCheckNote}
        onSelectMic={handleSelectMic}
        onSelectOutput={(outputId) => setPrefs((p) => ({ ...p, outputId }))}
        onSelectCam={handleSelectCam}
        onChangeAudioProcessing={handleChangeAudioProcessing}
        onChangeWebcamQuality={handleChangeWebcamQuality}
        onChangeScreenQuality={handleChangeScreenQuality}
        onCheckForUpdates={() => checkForUpdates(false)}
      />
    </div>
  );
}

export default App;

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cloud,
  Crown,
  Gamepad2,
  GripHorizontal,
  Loader2,
  MicOff,
  Minimize2,
  Sparkles,
  Users,
  Video,
  X,
} from "lucide-react";
import {
  ArcadeEconomySyncInput,
  ArcadeProfileRow,
  loadOrCreateArcadeProfile,
  saveArcadeEconomy,
  saveArcadeRpgProgress,
} from "../lib/arcadeSync";
import { RoomSnapshot, TafelRoomManager } from "../lib/roomManager";
import { ParticipantState } from "../types/rtc";

interface TafelArcadePanelProps {
  manager: TafelRoomManager;
  snapshot: RoomSnapshot;
  myUserId: string;
  minimized: boolean;
  onToggleMinimize: () => void;
  onClose: () => void;
}

function cleanDisplayName(raw: string): string {
  const base = raw.split("#")[0]?.trim();
  return base && base.length > 0 ? base : raw.trim() || "Spieler";
}

function PipWebcamTile({ participant }: { participant: ParticipantState }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !participant.webcamStream) return;
    if (el.srcObject !== participant.webcamStream) {
      el.srcObject = participant.webcamStream;
    }
    el.play().catch(() => {});
  }, [participant.webcamStream]);

  return (
    <div
      className={`relative aspect-video overflow-hidden rounded-lg bg-[#090c14] border transition-colors ${
        participant.isSpeaking
          ? "border-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.45)]"
          : "border-white/10"
      }`}
    >
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        className={`h-full w-full object-cover ${participant.isSelf ? "-scale-x-100" : ""}`}
      />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between gap-1 bg-gradient-to-t from-black/80 via-black/40 to-transparent px-2 py-1">
        <span className="truncate text-[10px] font-semibold text-white drop-shadow">
          {cleanDisplayName(participant.displayName)}
          {participant.isSelf ? " (Du)" : ""}
        </span>
        {participant.isMuted && <MicOff className="h-3 w-3 shrink-0 text-rose-400" />}
      </div>
    </div>
  );
}

export function TafelArcadePanel({
  manager,
  snapshot,
  myUserId,
  minimized,
  onToggleMinimize,
  onClose,
}: TafelArcadePanelProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const stageAreaRef = useRef<HTMLDivElement | null>(null);
  const iframeReadyRef = useRef(false);
  const sessionInitializedRef = useRef(false);
  const lastSentRosterSigRef = useRef<string>("");
  const profileRef = useRef<ArcadeProfileRow | null>(null);
  const selfPeerIdRef = useRef<string | null>(snapshot.selfPeerId);
  selfPeerIdRef.current = snapshot.selfPeerId;

  const [profileLoaded, setProfileLoaded] = useState(false);
  const [syncState, setSyncState] = useState<"loading" | "synced" | "saving">("loading");
  const [coinsDisplay, setCoinsDisplay] = useState<number | null>(null);

  // Floating Webcam PiP state (draggable & minimizable)
  const [pipCollapsed, setPipCollapsed] = useState(false);
  const [pipOffset, setPipOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDraggingPip, setIsDraggingPip] = useState(false);
  const dragOriginRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  // Deterministic roster & single-host election (sorted alphabetically by participant ID)
  const arcadeRoster = useMemo(() => {
    const participants = snapshot.participants;
    const seenUsers = new Set<string>();
    let usePeerIds = false;

    for (const p of participants) {
      if (!p.userId || seenUsers.has(p.userId)) {
        usePeerIds = true;
        break;
      }
      seenUsers.add(p.userId);
    }

    const idOf = (p: ParticipantState) => (usePeerIds ? p.peerId : p.userId || p.peerId);
    const selfParticipant = participants.find((p) => p.isSelf) || null;
    const localId = selfParticipant
      ? idOf(selfParticipant)
      : myUserId || snapshot.selfPeerId || "local";
    const localName = selfParticipant ? cleanDisplayName(selfParticipant.displayName) : "Spieler";

    const unsortedPlayers =
      participants.length > 0
        ? participants.map((p) => ({
            id: idOf(p),
            name: cleanDisplayName(p.displayName),
          }))
        : [{ id: localId, name: localName }];

    // Deterministic sort guarantees every peer elects the EXACT same single hostId
    const sortedPlayers = [...unsortedPlayers].sort((a, b) => a.id.localeCompare(b.id));
    const hostId = sortedPlayers[0]?.id ?? localId;

    const players = sortedPlayers.map((p) => ({
      id: p.id,
      name: p.name,
      isHost: p.id === hostId,
    }));

    const signature = `${hostId}|${players.map((p) => `${p.id}:${p.name}`).join(",")}`;

    return {
      localId,
      localName,
      hostId,
      isLocalHost: localId === hostId,
      players,
      signature,
      roomId: snapshot.status.roomSlug || snapshot.status.roomName || "tafelvoice-room",
    };
  }, [
    snapshot.participants,
    snapshot.selfPeerId,
    snapshot.status.roomName,
    snapshot.status.roomSlug,
    myUserId,
  ]);

  const rosterRef = useRef(arcadeRoster);
  rosterRef.current = arcadeRoster;

  // Active webcam streams in the call (remote + local) for PiP overlay
  const activeWebcamParticipants = useMemo(
    () => snapshot.participants.filter((p) => Boolean(p.webcamStream)),
    [snapshot.participants]
  );

  const postToIframe = useCallback((type: string, payload?: unknown) => {
    const target = iframeRef.current?.contentWindow;
    if (!target) return;
    try {
      target.postMessage(payload === undefined ? { type } : { type, payload }, "*");
    } catch (err) {
      console.warn("[TafelArcade] postMessage to iframe failed:", err);
    }
  }, []);

  // Strictly sends INIT_SESSION exactly ONCE per iframe mount (never resets mid-game)
  const sendInitSessionOnce = useCallback(() => {
    if (sessionInitializedRef.current) return;
    const profile = profileRef.current;
    if (!profile || !iframeReadyRef.current) return;

    const roster = rosterRef.current;
    const appearanceObj = profile.appearance || {};
    const { equippedCosmetics, bodyColor, accentColor, eyeStyle } = appearanceObj;

    const cleanAppearance =
      bodyColor || accentColor || eyeStyle
        ? {
            ...(bodyColor ? { bodyColor } : {}),
            ...(accentColor ? { accentColor } : {}),
            ...(eyeStyle ? { eyeStyle } : {}),
          }
        : undefined;

    sessionInitializedRef.current = true;
    lastSentRosterSigRef.current = roster.signature;

    postToIframe("INIT_SESSION", {
      localPlayer: {
        id: roster.localId,
        name: roster.localName,
        ...(cleanAppearance ? { appearance: cleanAppearance } : {}),
        ...(equippedCosmetics ? { cosmetics: equippedCosmetics } : {}),
      },
      players: roster.players,
      hostId: roster.hostId,
      roomId: roster.roomId,
      economy: {
        coins: profile.coins,
        ownedCosmetics: profile.unlocked_cosmetics,
        ...(equippedCosmetics ? { equippedCosmetics } : {}),
        ...(cleanAppearance ? { appearance: cleanAppearance } : {}),
      },
      rpgProgress: profile.rpg_progress,
      rpg_progress: profile.rpg_progress,
    });
  }, [postToIframe]);

  // 1. Load (or create with 100 starter coins) the user's Supabase arcade_profiles row
  useEffect(() => {
    let cancelled = false;
    setSyncState("loading");

    loadOrCreateArcadeProfile(myUserId).then((profile) => {
      if (cancelled) return;
      profileRef.current = profile;
      setCoinsDisplay(profile.coins);
      setProfileLoaded(true);
      setSyncState("synced");
      sendInitSessionOnce();
    });

    return () => {
      cancelled = true;
    };
  }, [myUserId, sendInitSessionOnce]);

  // 2. Bridge window.postMessage <-> iframe (TAFEL_ARCADE_READY, NET_SEND, SYNC_ECONOMY, SYNC_RPG_DATA)
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      const data = event.data;
      if (!data || typeof data !== "object" || typeof data.type !== "string") return;

      switch (data.type) {
        case "TAFEL_ARCADE_READY": {
          iframeReadyRef.current = true;
          sendInitSessionOnce();
          break;
        }

        case "NET_SEND": {
          if (data.payload !== undefined) {
            manager.sendArcadePacket(data.payload);
          }
          break;
        }

        case "SYNC_ECONOMY": {
          const payload = data.payload as ArcadeEconomySyncInput | undefined;
          if (!payload || typeof payload !== "object") break;

          if (typeof payload.coins === "number") {
            setCoinsDisplay(Math.max(0, Math.floor(payload.coins)));
          }

          if (profileRef.current) {
            profileRef.current = {
              ...profileRef.current,
              coins: Math.max(0, Math.floor(Number(payload.coins) || 0)),
              unlocked_cosmetics: Array.isArray(payload.ownedCosmetics)
                ? [...payload.ownedCosmetics]
                : profileRef.current.unlocked_cosmetics,
              appearance: {
                ...(payload.appearance ?? {}),
                ...(payload.equippedCosmetics
                  ? { equippedCosmetics: payload.equippedCosmetics }
                  : {}),
              },
            };
          }

          setSyncState("saving");
          void saveArcadeEconomy(myUserId, payload).finally(() => {
            setSyncState("synced");
          });
          break;
        }

        case "SYNC_RPG_DATA": {
          const rawPayload = data.payload as
            | { gameId?: string; data?: Record<string, unknown> }
            | Record<string, unknown>
            | undefined;
          if (!rawPayload || typeof rawPayload !== "object") break;

          const rpgData =
            "data" in rawPayload &&
            rawPayload.data &&
            typeof rawPayload.data === "object"
              ? (rawPayload.data as Record<string, unknown>)
              : (rawPayload as Record<string, unknown>);

          if (profileRef.current) {
            profileRef.current = {
              ...profileRef.current,
              rpg_progress: rpgData,
            };
          }

          setSyncState("saving");
          void saveArcadeRpgProgress(myUserId, rpgData).finally(() => {
            setSyncState("synced");
          });
          break;
        }
      }
    };

    window.addEventListener("message", handleMessage);
    return () => {
      window.removeEventListener("message", handleMessage);
    };
  }, [manager, myUserId, sendInitSessionOnce]);

  // 3. Forward incoming WebRTC DataChannel arcade packets into the iframe as NET_RECEIVE (zero self-echo)
  useEffect(() => {
    return manager.onArcadePacket((fromPeerId, payload) => {
      if (fromPeerId === selfPeerIdRef.current) return;
      if (
        payload &&
        typeof payload === "object" &&
        (payload as { senderId?: unknown }).senderId === rosterRef.current.localId
      ) {
        return;
      }
      postToIframe("NET_RECEIVE", payload);
    });
  }, [manager, postToIframe]);

  // 4. Push PLAYERS_UPDATE ONLY when the actual roster signature (IDs / names / hostId) changes
  useEffect(() => {
    if (!sessionInitializedRef.current || !profileLoaded) return;
    if (arcadeRoster.signature === lastSentRosterSigRef.current) return;

    lastSentRosterSigRef.current = arcadeRoster.signature;
    postToIframe("PLAYERS_UPDATE", {
      players: arcadeRoster.players,
      hostId: arcadeRoster.hostId,
    });
  }, [arcadeRoster.signature, arcadeRoster.players, arcadeRoster.hostId, profileLoaded, postToIframe]);

  const handleIframeLoad = () => {
    iframeReadyRef.current = true;
    sendInitSessionOnce();
  };

  // Drag handlers for floating Webcam PiP window
  const handlePipPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDraggingPip(true);
    dragOriginRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: pipOffset.x,
      origY: pipOffset.y,
    };
  };

  const handlePipPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const origin = dragOriginRef.current;
    if (!origin) return;
    const dx = e.clientX - origin.startX;
    const dy = e.clientY - origin.startY;
    const bounds = stageAreaRef.current?.getBoundingClientRect();
    const maxNegX = bounds ? -(bounds.width - 140) : -600;
    const maxNegY = bounds ? -(bounds.height - 90) : -400;
    setPipOffset({
      x: Math.min(24, Math.max(maxNegX, origin.origX + dx)),
      y: Math.min(24, Math.max(maxNegY, origin.origY + dy)),
    });
  };

  const handlePipPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragOriginRef.current) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      dragOriginRef.current = null;
      setIsDraggingPip(false);
    }
  };

  return (
    <div
      className={
        minimized
          ? "hidden"
          : "relative flex flex-1 flex-col min-w-0 min-h-0 bg-[#070912]"
      }
    >
      {/* Arcade Top Control Bar */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-cyan-500/20 bg-gradient-to-r from-[#0d1222] via-[#11162b] to-[#0d1222] px-3.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-cyan-500/25 to-fuchsia-500/25 border border-cyan-400/35 text-cyan-300">
            <Gamepad2 className="h-4 w-4" />
          </div>
          <div className="flex items-center gap-2 min-w-0">
            <span className="truncate text-xs font-bold tracking-wide text-white">
              TafelArcade 3D
            </span>
            <span className="hidden sm:inline-flex items-center gap-1 rounded-md border border-cyan-400/25 bg-cyan-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-300">
              <Users className="h-3 w-3" />
              {arcadeRoster.players.length} im Call
            </span>
            {arcadeRoster.isLocalHost && (
              <span className="hidden md:inline-flex items-center gap-1 rounded-md border border-amber-400/30 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                <Crown className="h-3 w-3" />
                Host
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {coinsDisplay !== null && (
            <span className="hidden lg:inline-flex items-center gap-1 rounded-md border border-amber-400/25 bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-300">
              <Sparkles className="h-3 w-3" />
              {coinsDisplay} Coins
            </span>
          )}

          <span
            title="Supabase Cloud-Sync für Coins, Cosmetics & RPG-Fortschritt"
            className="hidden md:inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] text-zinc-300"
          >
            {syncState === "loading" || syncState === "saving" ? (
              <>
                <Loader2 className="h-3 w-3 animate-spin text-cyan-400" />
                <span>{syncState === "loading" ? "Lade Profil…" : "Speichere…"}</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                <span>Synced</span>
              </>
            )}
          </span>

          <button
            type="button"
            onClick={onToggleMinimize}
            title="Arcade minimieren (Session bleibt im Hintergrund aktiv)"
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.06] px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-white/15 hover:text-white transition-colors"
          >
            <Minimize2 className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Minimieren</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            title="TafelArcade schließen"
            className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/15 px-2.5 py-1 text-xs font-medium text-rose-200 hover:bg-rose-500/30 hover:text-white transition-colors"
          >
            <X className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Schließen</span>
          </button>
        </div>
      </div>

      {/* Embedded 3D TafelArcade Hub + Floating Webcam Picture-in-Picture */}
      <div ref={stageAreaRef} className="relative flex-1 min-h-0 w-full bg-[#050814]">
        {!profileLoaded && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-[#050814]/85 backdrop-blur-sm">
            <div className="flex items-center gap-2.5 rounded-2xl border border-cyan-500/25 bg-[#0e1426] px-4 py-3 text-xs font-medium text-cyan-200 shadow-xl">
              <Cloud className="h-4 w-4 animate-pulse text-cyan-400" />
              <span>Synchronisiere TafelArcade-Profil…</span>
            </div>
          </div>
        )}

        <iframe
          ref={iframeRef}
          src="./arcade/index.html"
          title="TafelArcade 3D Minigames"
          onLoad={handleIframeLoad}
          allow="pointer-lock; fullscreen; autoplay"
          className={`h-full w-full border-0 bg-[#050814] ${
            isDraggingPip ? "pointer-events-none" : ""
          }`}
        />

        {/* Floating Draggable Webcam PiP Overlay */}
        {activeWebcamParticipants.length > 0 && (
          <div
            style={{ transform: `translate3d(${pipOffset.x}px, ${pipOffset.y}px, 0)` }}
            className={`absolute bottom-3.5 right-3.5 z-30 select-none overflow-hidden rounded-2xl border border-white/15 bg-[#0d111d]/92 shadow-2xl shadow-black/70 backdrop-blur-md transition-shadow ${
              pipCollapsed
                ? "w-auto"
                : activeWebcamParticipants.length === 1
                  ? "w-56"
                  : "w-72"
            }`}
          >
            {/* Drag Handle & Collapse Header */}
            <div
              onPointerDown={handlePipPointerDown}
              onPointerMove={handlePipPointerMove}
              onPointerUp={handlePipPointerUp}
              onPointerCancel={handlePipPointerUp}
              className="flex cursor-grab active:cursor-grabbing items-center justify-between gap-2 border-b border-white/[0.08] bg-white/[0.04] px-2.5 py-1.5"
            >
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-200">
                <GripHorizontal className="h-3.5 w-3.5 text-zinc-400" />
                <Video className="h-3.5 w-3.5 text-cyan-400" />
                <span>Cams ({activeWebcamParticipants.length})</span>
              </div>
              <button
                type="button"
                onClick={() => setPipCollapsed((v) => !v)}
                title={pipCollapsed ? "Webcams einblenden" : "Webcams einklappen"}
                className="rounded-md p-0.5 text-zinc-400 hover:bg-white/10 hover:text-white transition-colors"
              >
                {pipCollapsed ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
            </div>

            {!pipCollapsed && (
              <div
                className={`grid gap-1.5 p-1.5 ${
                  activeWebcamParticipants.length === 1 ? "grid-cols-1" : "grid-cols-2"
                }`}
              >
                {activeWebcamParticipants.slice(0, 4).map((p) => (
                  <PipWebcamTile key={p.peerId} participant={p} />
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

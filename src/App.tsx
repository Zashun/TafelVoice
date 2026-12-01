import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, Update } from "@tauri-apps/plugin-updater";
import { RealtimeChannel, Session } from "@supabase/supabase-js";
import {
  Check,
  Copy,
  Hash,
  HeadphoneOff,
  Headphones,
  Loader2,
  LogOut,
  Maximize2,
  Mic,
  MicOff,
  Palette,
  Pencil,
  Phone,
  PhoneOff,
  Plus,
  Radio,
  Sliders,
  UserPlus,
  Users,
  Video,
  Volume2,
  X,
} from "lucide-react";
import { AuthView } from "./components/AuthView";
import { Avatar } from "./components/Avatar";
import { CallOverlayModal } from "./components/CallOverlayModal";
import { CallPipOverlay } from "./components/CallPipOverlay";
import { ChannelModal } from "./components/ChannelModal";
import { ChatPanel, buildGroupInviteMessage } from "./components/ChatPanel";
import { FriendsDashboard } from "./components/FriendsDashboard";
import { GroupMembersSidebar } from "./components/GroupMembersSidebar";
import { GroupModal } from "./components/GroupModal";
import { GroupSettingsModal } from "./components/GroupSettingsModal";
import { InviteFriendsModal } from "./components/InviteFriendsModal";
import { ParticipantAudioElement } from "./components/ParticipantAudioElement";
import { ScreenshareSetupModal } from "./components/ScreenshareSetupModal";
import { SettingsModal } from "./components/SettingsModal";
import { UpdateModal } from "./components/UpdateModal";
import { WhatsNewModal } from "./components/WhatsNewModal";
import { CURRENT_APP_VERSION, getChangelogForVersion } from "./data/changelog";
import { CamLayoutMode, VoiceStageView } from "./components/VoiceStageView";
import { clearGlobalHotkeys, syncGlobalHotkeys } from "./lib/hotkeyManager";
import { ObsBridge, ObsServerInfo } from "./lib/obsBridge";
import { P2PFileTransferItem, P2PFileTransferManager } from "./lib/p2pFileTransfer";
import { RoomSnapshot, TafelRoomManager } from "./lib/roomManager";
import {
  loadCustomSoundboardClips,
  playSoundboardClip,
  saveCustomSoundboardClips,
} from "./lib/soundboard";
import { soundManager } from "./lib/soundManager";
import {
  acceptFriendRequest,
  createGroup,
  createGroupChannel,
  deleteFriendship,
  deleteGroupChannel,
  ensureOwnProfile,
  fetchDmMessages,
  fetchFriends,
  fetchGroupChannels,
  fetchGroupMembers,
  fetchGroupMessages,
  fetchMyGroups,
  joinGroupByInvite,
  leaveGroup,
  regenerateGroupInviteCode,
  removeGroupMember,
  sendDmMessage,
  sendFriendRequestByTag,
  sendGroupMessage,
  toggleMessageReaction,
  togglePinMessage,
  updateGroupChannel,
  updateGroupMemberRole,
} from "./lib/socialApi";
import { supabase } from "./lib/supabase";
import {
  AppTheme,
  AudioProcessingSettings,
  HotkeySettings,
  ScreenShareConfig,
  SoundSettings,
  SoundboardClip,
  SoundboardSettings,
  VideoQualityPreset,
  WebcamBackgroundSettings,
} from "./types/rtc";
import {
  ActiveCallMeta,
  CallSignalPayload,
  ChatMessage,
  FriendItem,
  Group,
  GroupChannel,
  GroupChannelType,
  GroupMember,
  GroupUpgradePayload,
  ManualStatus,
  PresenceStatus,
  Profile,
  UserPresence,
  formatHandle,
} from "./types/social";

const STORAGE_KEY = "tafelvoice:prefs:v2";

interface SavedPrefs {
  micId: string;
  outputId: string;
  camId: string;
  audioProcessing: AudioProcessingSettings;
  voiceGateThresholdDb: number;
  soundSettings: SoundSettings;
  hotkeySettings: HotkeySettings;
  soundboardSettings: SoundboardSettings;
  webcamQuality: VideoQualityPreset;
  screenConfig: ScreenShareConfig;
  webcamBackground: WebcamBackgroundSettings;
  camLayoutMode: CamLayoutMode;
  theme: AppTheme;
  manualStatus: ManualStatus;
  customStatusText: string;
}

function loadPrefs(): SavedPrefs {
  const defaults: SavedPrefs = {
    micId: "default",
    outputId: "default",
    camId: "default",
    audioProcessing: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
    voiceGateThresholdDb: -60,
    soundSettings: {
      masterVolume: 70,
      ringtoneEnabled: true,
      messageSoundEnabled: true,
      callSoundsEnabled: true,
      hoverSoundsEnabled: true,
    },
    hotkeySettings: {
      toggleMuteHotkey: null,
      pushToTalkHotkey: null,
      pushToTalkEnabled: false,
    },
    soundboardSettings: {
      volume: 75,
      muted: false,
    },
    webcamQuality: "1080p30",
    screenConfig: {
      resolution: "source",
      fps: 60,
      bitrateMbps: 10,
    },
    webcamBackground: {
      mode: "off",
      customImageDataUrl: null,
    },
    camLayoutMode: "landscape",
    theme: "modern-dark",
    manualStatus: "online",
    customStatusText: "",
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<SavedPrefs>;
    return {
      ...defaults,
      ...parsed,
      audioProcessing: {
        ...defaults.audioProcessing,
        ...(parsed.audioProcessing || {}),
      },
      soundSettings: {
        ...defaults.soundSettings,
        ...(parsed.soundSettings || {}),
      },
      hotkeySettings: {
        ...defaults.hotkeySettings,
        ...(parsed.hotkeySettings || {}),
      },
      soundboardSettings: {
        ...defaults.soundboardSettings,
        ...(parsed.soundboardSettings || {}),
      },
      screenConfig: {
        ...defaults.screenConfig,
        ...(parsed.screenConfig || {}),
      },
      webcamBackground: {
        ...defaults.webcamBackground,
        ...(parsed.webcamBackground || {}),
      },
    };
  } catch {
    return defaults;
  }
}

function randomSecret(len = 18): string {
  const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const arr = new Uint8Array(len);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => chars[b % chars.length]).join("");
}

export function App() {
  const managerRef = useRef<TafelRoomManager | null>(null);
  if (!managerRef.current) {
    managerRef.current = new TafelRoomManager();
  }
  const manager = managerRef.current;

  const fileTransferRef = useRef<P2PFileTransferManager | null>(null);
  if (!fileTransferRef.current) {
    fileTransferRef.current = new P2PFileTransferManager();
  }
  const fileTransfer = fileTransferRef.current;

  // Auth & Profile
  const [authReady, setAuthReady] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  // Preferences & Devices
  const [prefs, setPrefs] = useState<SavedPrefs>(loadPrefs);
  const [audioInputs, setAudioInputs] = useState<MediaDeviceInfo[]>([]);
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceInfo[]>([]);
  const [videoInputs, setVideoInputs] = useState<MediaDeviceInfo[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Social data
  const [friends, setFriends] = useState<FriendItem[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [groupMembers, setGroupMembers] = useState<GroupMember[]>([]);
  const [groupChannels, setGroupChannels] = useState<GroupChannel[]>([]);
  const [activeTextChannelId, setActiveTextChannelId] = useState<string | null>(null);
  const [presenceMap, setPresenceMap] = useState<Map<string, UserPresence>>(new Map());
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<Group | null>(null);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [channelModalState, setChannelModalState] = useState<{
    open: boolean;
    mode: "create" | "edit";
    type: GroupChannelType;
    channel: GroupChannel | null;
  }>({ open: false, mode: "create", type: "text", channel: null });
  const [screenshareModalOpen, setScreenshareModalOpen] = useState(false);
  const [statusMenuOpen, setStatusMenuOpen] = useState(false);
  const [copiedHandle, setCopiedHandle] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);

  // P2P File Transfers, Soundboard & Hotkeys
  const [transfers, setTransfers] = useState<P2PFileTransferItem[]>([]);
  const [customSoundboardClips, setCustomSoundboardClips] = useState<SoundboardClip[]>(
    loadCustomSoundboardClips
  );
  const [hotkeyError, setHotkeyError] = useState<string | null>(null);

  // Unread message badges
  const [unreadDmCounts, setUnreadDmCounts] = useState<Record<string, number>>({});
  const [unreadGroupCounts, setUnreadGroupCounts] = useState<Record<string, number>>({});

  // OBS local server info
  const [obsServerInfo, setObsServerInfo] = useState<ObsServerInfo>({
    running: false,
    port: 47821,
    baseUrl: "http://127.0.0.1:47821",
  });

  // Navigation state
  const [activeNav, setActiveNav] = useState<"dm" | string>("dm"); // "dm" or group.id
  const [selectedDmFriendId, setSelectedDmFriendId] = useState<string | null>(null);
  const [mainView, setMainView] = useState<"friends" | "chat" | "voice">("friends");

  const activeNavRef = useRef(activeNav);
  activeNavRef.current = activeNav;
  const selectedDmFriendIdRef = useRef(selectedDmFriendId);
  selectedDmFriendIdRef.current = selectedDmFriendId;
  const mainViewRef = useRef(mainView);
  mainViewRef.current = mainView;

  // Unified Chat Messages (shared between Main Chat & In-Call Chat Drawer, keyed by "dm:<id>" or "group:<id>")
  const [messagesByChatKey, setMessagesByChatKey] = useState<Record<string, ChatMessage[]>>({});
  const [loadingChatKey, setLoadingChatKey] = useState<string | null>(null);
  const [addingFriendToCall, setAddingFriendToCall] = useState(false);

  // WebRTC & Call Signaling state
  const [snapshot, setSnapshot] = useState<RoomSnapshot>(() => manager.getSnapshot());
  const [activeCall, setActiveCall] = useState<ActiveCallMeta | null>(null);
  const [focusedTileId, setFocusedTileId] = useState<string | null>(null);
  const [mediaNotice, setMediaNotice] = useState<string | null>(null);
  const [callToast, setCallToast] = useState<string | null>(null);

  const [incomingCall, setIncomingCall] = useState<CallSignalPayload | null>(null);
  const [outgoingCall, setOutgoingCall] = useState<{
    target: Profile;
    payload: CallSignalPayload;
    withVideo?: boolean;
  } | null>(null);

  const presenceChannelRef = useRef<RealtimeChannel | null>(null);
  const outgoingCallRef = useRef(outgoingCall);
  outgoingCallRef.current = outgoingCall;
  const incomingCallRef = useRef(incomingCall);
  incomingCallRef.current = incomingCall;
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  // Auto-updater state
  const [appVersion, setAppVersion] = useState(CURRENT_APP_VERSION);
  const [versionResolved, setVersionResolved] = useState(false);
  const [showWhatsNew, setShowWhatsNew] = useState(false);
  const [availableUpdate, setAvailableUpdate] = useState<Update | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateCheckNote, setUpdateCheckNote] = useState<string | null>(null);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateProgressPct, setUpdateProgressPct] = useState<number | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);

  const isTauriRuntime =
    typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

  // Apply active CSS theme live
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", prefs.theme);
  }, [prefs.theme]);

  // Sync optional 9:16 Portrait Face-Tracking with RoomManager
  useEffect(() => {
    manager.setPortraitFaceTrack(prefs.camLayoutMode === "portrait").catch(() => {});
  }, [prefs.camLayoutMode, manager]);

  // Configure SoundManager (master volume, toggles, output sink, DND suppression)
  useEffect(() => {
    soundManager.configure(
      prefs.soundSettings,
      prefs.outputId,
      prefs.manualStatus === "dnd"
    );
  }, [prefs.soundSettings, prefs.outputId, prefs.manualStatus]);

  // Listen for System Tray "Mikrofon stummschalten" event
  useEffect(() => {
    if (!isTauriRuntime) return;
    let unlisten: (() => void) | null = null;
    listen("tray-toggle-mute", () => {
      manager.toggleMute();
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      unlisten?.();
    };
  }, [isTauriRuntime, manager]);

  // Sync Global OS Hotkeys (Toggle Mute & Push-to-Talk in games)
  useEffect(() => {
    if (!isTauriRuntime) return;
    let cancelled = false;
    syncGlobalHotkeys(prefs.hotkeySettings, {
      onToggleMute: () => {
        manager.toggleMute();
      },
      onPushToTalkChange: (pressed) => {
        manager.setMuted(!pressed, true);
      },
    }).then((err) => {
      if (!cancelled) setHotkeyError(err);
    });
    return () => {
      cancelled = true;
      clearGlobalHotkeys();
    };
  }, [isTauriRuntime, prefs.hotkeySettings, manager]);

  // Subscribe to P2P File Transfers & Soundboard events
  useEffect(() => {
    const unsubFiles = fileTransfer.subscribe(setTransfers);
    const unsubSb = manager.onSoundboard((ev) => {
      playSoundboardClip(
        ev.clipId,
        ev.customAudioDataUrl,
        prefsRef.current.soundboardSettings,
        prefsRef.current.outputId
      ).catch(() => {});
      setCallToast(`🔊 ${ev.senderName} spielt: ${ev.label}`);
      window.setTimeout(() => setCallToast(null), 2600);
    });
    return () => {
      unsubFiles();
      unsubSb();
      fileTransfer.stop();
    };
  }, [fileTransfer, manager]);

  // Start P2P File Transfer Peer when signed in
  useEffect(() => {
    if (profile?.id) {
      fileTransfer.start(profile.id);
    } else {
      fileTransfer.stop();
    }
  }, [profile?.id, fileTransfer]);

  // Start local OBS WebRTC bridge when running in Tauri desktop app
  useEffect(() => {
    if (!isTauriRuntime) return;
    let bridge: ObsBridge | null = null;
    let cancelled = false;
    invoke<ObsServerInfo>("get_obs_server_info")
      .then((info) => {
        if (cancelled) return;
        setObsServerInfo(info);
        if (info.running) {
          bridge = new ObsBridge(info.baseUrl, manager);
          bridge.start();
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      bridge?.stop();
    };
  }, [isTauriRuntime, manager]);

  // Persist local audio/video prefs
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // ignore
    }
  }, [prefs]);

  // Subscribe to RoomManager snapshots
  useEffect(() => {
    const unsubscribe = manager.subscribe(setSnapshot);
    return () => {
      unsubscribe();
      soundManager.stopRing();
      manager.leaveRoom();
    };
  }, [manager]);

  // Enumerate devices + proactive permission unlock on startup
  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      setAudioInputs(list.filter((d) => d.kind === "audioinput"));
      setAudioOutputs(list.filter((d) => d.kind === "audiooutput"));
      setVideoInputs(list.filter((d) => d.kind === "videoinput"));
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    refreshDevices();
    navigator.mediaDevices?.addEventListener?.("devicechange", refreshDevices);
    // Proactively unlock microphone label once on startup without blocking audio if no webcam
    (async () => {
      try {
        const tmp = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        tmp.getTracks().forEach((t) => t.stop());
      } catch {
        // ignore
      }
      refreshDevices();
    })();
    return () => {
      navigator.mediaDevices?.removeEventListener?.("devicechange", refreshDevices);
    };
  }, [refreshDevices]);

  useEffect(() => {
    if (settingsOpen) {
      refreshDevices();
    }
  }, [settingsOpen, refreshDevices]);

  // Updater check
  const checkForUpdates = useCallback(
    async (silent = false) => {
      if (!isTauriRuntime) {
        if (!silent) setUpdateCheckNote("Nur in der Desktop-App verfügbar");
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
        if (!silent) setUpdateCheckNote("Update-Prüfung fehlgeschlagen");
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

  useEffect(() => {
    if (!isTauriRuntime) {
      setVersionResolved(true);
      return;
    }
    getVersion()
      .then((v) => setAppVersion(v))
      .catch(() => {})
      .finally(() => setVersionResolved(true));
    checkForUpdates(true);
    const interval = window.setInterval(() => {
      checkForUpdates(true);
    }, 30 * 60 * 1000);
    return () => window.clearInterval(interval);
  }, [isTauriRuntime, checkForUpdates]);

  // Show "What's New" modal once after installing a new app version
  useEffect(() => {
    if (!versionResolved || !appVersion) return;
    try {
      const lastSeen = window.localStorage.getItem("tafelvoice:lastSeenVersion");
      if (lastSeen !== appVersion) {
        setShowWhatsNew(true);
      }
    } catch {
      // ignore storage errors
    }
  }, [versionResolved, appVersion]);

  const handleDismissWhatsNew = useCallback(() => {
    setShowWhatsNew(false);
    try {
      window.localStorage.setItem("tafelvoice:lastSeenVersion", appVersion);
    } catch {
      // ignore storage errors
    }
  }, [appVersion]);

  // Supabase Auth Session bootstrap
  useEffect(() => {
    let mounted = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      setSession(data.session);
      setAuthReady(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      if (!nextSession) {
        setProfile(null);
        setFriends([]);
        setGroups([]);
        setActiveCall(null);
        manager.leaveRoom();
        soundManager.stopRing();
      }
    });
    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, [manager]);

  // Load Own Profile + Friends + Groups when signed in
  const reloadSocialData = useCallback(async (userId: string) => {
    try {
      const [fList, gList] = await Promise.all([fetchFriends(userId), fetchMyGroups()]);
      setFriends(fList);
      setGroups(gList);
    } catch (err) {
      console.warn("[TafelVoice] Social reload error:", err);
    }
  }, []);

  useEffect(() => {
    if (!session?.user) return;
    let cancelled = false;
    setProfileError(null);

    ensureOwnProfile(session.user)
      .then((prof) => {
        if (cancelled) return;
        setProfile(prof);
        reloadSocialData(prof.id);
      })
      .catch((err) => {
        if (cancelled) return;
        setProfileError(
          err instanceof Error
            ? `Profil konnte nicht geladen werden (${err.message}). Bitte prüfe, ob supabase/schema.sql in Supabase ausgeführt wurde.`
            : "Profil-Fehler"
        );
      });

    return () => {
      cancelled = true;
    };
  }, [session, reloadSocialData]);

  // Load Chat Messages for active DM or Group
  const activeGroup = useMemo(
    () => (activeNav === "dm" ? null : groups.find((g) => g.id === activeNav) || null),
    [activeNav, groups]
  );

  const reloadActiveGroupDetails = useCallback(async (grp: Group | null) => {
    if (!grp) {
      setGroupMembers([]);
      setGroupChannels([]);
      setActiveTextChannelId(null);
      return;
    }
    try {
      const [mList, cList] = await Promise.all([
        fetchGroupMembers(grp.id),
        fetchGroupChannels(grp),
      ]);
      setGroupMembers(mList);
      setGroupChannels(cList);
      const firstText = cList.find((c) => c.type === "text") || null;
      setActiveTextChannelId((prev) =>
        prev && cList.some((c) => c.id === prev && c.type === "text")
          ? prev
          : firstText?.id || null
      );
    } catch {
      setGroupMembers([]);
    }
  }, []);

  // Load Group Members & Channels whenever a group is selected
  useEffect(() => {
    if (!profile) return;
    reloadActiveGroupDetails(activeGroup);
  }, [activeGroup, profile, reloadActiveGroupDetails]);

  const textChannels = useMemo(
    () => groupChannels.filter((c) => c.type === "text"),
    [groupChannels]
  );
  const voiceChannels = useMemo(
    () => groupChannels.filter((c) => c.type === "voice"),
    [groupChannels]
  );
  const activeTextChannel = useMemo(
    () => textChannels.find((c) => c.id === activeTextChannelId) || textChannels[0] || null,
    [textChannels, activeTextChannelId]
  );

  const selectedDmFriend = useMemo(() => {
    if (!selectedDmFriendId) return null;
    return friends.find((f) => f.profile.id === selectedDmFriendId)?.profile || null;
  }, [selectedDmFriendId, friends]);

  const mainChatKey = useMemo(() => {
    if (activeNav !== "dm" && activeGroup) {
      return activeTextChannel
        ? `group:${activeGroup.id}:${activeTextChannel.id}`
        : `group:${activeGroup.id}`;
    }
    if (activeNav === "dm" && selectedDmFriend) return `dm:${selectedDmFriend.id}`;
    return null;
  }, [activeNav, activeGroup, activeTextChannel, selectedDmFriend]);

  const callChatKey = useMemo(() => {
    if (!activeCall) return null;
    if (activeCall.kind === "group" && activeCall.groupId) {
      if (activeGroup?.id === activeCall.groupId && activeTextChannel) {
        return `group:${activeCall.groupId}:${activeTextChannel.id}`;
      }
      return `group:${activeCall.groupId}`;
    }
    if (activeCall.kind === "dm" && activeCall.friendProfile) return `dm:${activeCall.friendProfile.id}`;
    return null;
  }, [activeCall, activeGroup?.id, activeTextChannel]);

  const loadChatMessages = useCallback(
    async (chatKey: string, silent = false) => {
      if (!profile || !chatKey) return;
      if (!silent) setLoadingChatKey(chatKey);
      try {
        let list: ChatMessage[] = [];
        if (chatKey.startsWith("group:")) {
          const parts = chatKey.split(":");
          const groupId = parts[1];
          const channelId = parts[2] || null;
          const isDefaultText =
            !channelId ||
            channelId.startsWith("default-") ||
            textChannels[0]?.id === channelId;
          list = await fetchGroupMessages(groupId, channelId, isDefaultText);
        } else if (chatKey.startsWith("dm:")) {
          const friendId = chatKey.slice("dm:".length);
          list = await fetchDmMessages(profile.id, friendId);
        }
        setMessagesByChatKey((prev) => ({ ...prev, [chatKey]: list }));
      } catch (err) {
        console.warn("[TafelVoice] Failed to load chat messages:", err);
      } finally {
        if (!silent) {
          setLoadingChatKey((cur) => (cur === chatKey ? null : cur));
        }
      }
    },
    [profile, textChannels]
  );

  const reloadOpenChats = useCallback(async () => {
    const keys = Array.from(new Set([mainChatKey, callChatKey].filter(Boolean) as string[]));
    await Promise.all(keys.map((k) => loadChatMessages(k, true)));
  }, [mainChatKey, callChatKey, loadChatMessages]);

  const reloadOpenChatsRef = useRef(reloadOpenChats);
  reloadOpenChatsRef.current = reloadOpenChats;

  useEffect(() => {
    if (mainChatKey) {
      loadChatMessages(mainChatKey, Boolean(messagesByChatKey[mainChatKey]));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mainChatKey, profile?.id]);

  useEffect(() => {
    if (callChatKey && callChatKey !== mainChatKey) {
      loadChatMessages(callChatKey, Boolean(messagesByChatKey[callChatKey]));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [callChatKey, mainChatKey, profile?.id]);

  const sendMessageForKey = useCallback(
    async (chatKey: string | null, text: string, replyToId?: string | null) => {
      if (!profile || !chatKey) return;
      let msg: ChatMessage;
      if (chatKey.startsWith("group:")) {
        const parts = chatKey.split(":");
        const groupId = parts[1];
        const channelId = parts[2] || null;
        msg = await sendGroupMessage(profile.id, groupId, text, replyToId, channelId);
      } else if (chatKey.startsWith("dm:")) {
        msg = await sendDmMessage(profile.id, chatKey.slice("dm:".length), text, replyToId);
      } else {
        return;
      }
      setMessagesByChatKey((prev) => {
        const list = prev[chatKey] || [];
        if (list.some((m) => m.id === msg.id)) return prev;
        return { ...prev, [chatKey]: [...list, msg] };
      });
    },
    [profile]
  );

  // Helper to send a one-shot call broadcast signal to another user's personal call channel
  const sendCallBroadcast = useCallback(
    async (
      targetUserId: string,
      event:
        | "call-invite"
        | "call-accepted"
        | "call-declined"
        | "call-cancelled"
        | "group-call-upgrade",
      payload: Record<string, unknown>
    ) => {
      const ch = supabase.channel(`tafelvoice:calls:${targetUserId}`);
      await new Promise<void>((resolve) => {
        const timeout = window.setTimeout(resolve, 2500);
        ch.subscribe((status) => {
          if (status === "SUBSCRIBED") {
            window.clearTimeout(timeout);
            resolve();
          }
        });
      });
      await ch.send({
        type: "broadcast",
        event,
        payload,
      });
      window.setTimeout(() => {
        supabase.removeChannel(ch);
      }, 400);
    },
    []
  );

  // Join a WebRTC voice/video room (DM call or permanent Group Voice Channel)
  const enterVoiceRoom = useCallback(
    async (
      meta: ActiveCallMeta,
      options?: { startWithWebcam?: boolean; startMuted?: boolean }
    ) => {
      if (!profile) return;
      const currentPrefs = prefsRef.current;
      setMediaNotice(null);
      setFocusedTileId(null);
      setActiveCall(meta);
      setMainView("voice");
      soundManager.playCallJoin();
      await manager.joinRoom(meta.roomName, formatHandle(profile), meta.roomSecret, {
        userId: profile.id,
        micId: currentPrefs.micId,
        camId: currentPrefs.camId,
        audioProcessing: currentPrefs.audioProcessing,
        voiceGateThresholdDb: currentPrefs.voiceGateThresholdDb,
        webcamQuality: currentPrefs.webcamQuality,
        screenConfig: currentPrefs.screenConfig,
        webcamBackground: currentPrefs.webcamBackground,
        startMuted: Boolean(options?.startMuted),
      });
      if (options?.startWithWebcam) {
        try {
          await manager.startWebcam(
            currentPrefs.camId,
            currentPrefs.webcamQuality,
            currentPrefs.webcamBackground
          );
          refreshDevices();
        } catch (err) {
          setMediaNotice(
            err instanceof Error ? `Webcam nicht verfügbar: ${err.message}` : "Webcam-Fehler"
          );
        }
      }
    },
    [profile, manager, refreshDevices]
  );

  const handleLeaveCall = useCallback(() => {
    soundManager.playCallLeave();
    setFocusedTileId(null);
    setMediaNotice(null);
    setActiveCall(null);
    manager.leaveRoom();
    if (activeNav === "dm") {
      setMainView(selectedDmFriendId ? "chat" : "friends");
    } else {
      setMainView("chat");
    }
  }, [manager, activeNav, selectedDmFriendId]);

  // Global Supabase Realtime: Presence + Personal Call Broadcast + Postgres Changes
  useEffect(() => {
    if (!profile) return;

    // 1. Global Presence channel
    const presenceChannel = supabase.channel("tafelvoice:presence", {
      config: { presence: { key: profile.id } },
    });
    presenceChannelRef.current = presenceChannel;

    presenceChannel
      .on("presence", { event: "sync" }, () => {
        const state = presenceChannel.presenceState<UserPresence>();
        const next = new Map<string, UserPresence>();
        for (const [key, entries] of Object.entries(state)) {
          const latest = entries[entries.length - 1];
          if (latest) {
            next.set(key, latest);
          }
        }
        setPresenceMap(next);
      })
      .subscribe(async (status) => {
        if (status === "SUBSCRIBED") {
          await presenceChannel.track({
            userId: profile.id,
            username: profile.username,
            tag: profile.tag,
            avatarColor: profile.avatar_color,
            avatarUrl: profile.avatar_url || null,
            status: activeCall ? "in-call" : prefsRef.current.manualStatus,
            manualStatus: prefsRef.current.manualStatus,
            statusText: prefsRef.current.customStatusText.trim() || null,
            activeVoiceChannelId: activeCall?.channelId || null,
            activeVoiceChannelLabel: activeCall?.title || null,
          } satisfies UserPresence);
        }
      });

    // 2. Personal Call Broadcast channel
    const callChannel = supabase.channel(`tafelvoice:calls:${profile.id}`);
    callChannel
      .on("broadcast", { event: "call-invite" }, ({ payload }) => {
        const invite = payload as CallSignalPayload;
        if (!invite || invite.toUserId !== profile.id) return;
        setIncomingCall(invite);
        soundManager.startIncomingRing();
      })
      .on("broadcast", { event: "call-accepted" }, ({ payload }) => {
        const { callId } = payload as { callId?: string };
        const currentOut = outgoingCallRef.current;
        if (currentOut && currentOut.payload.callId === callId) {
          soundManager.stopRing();
          setOutgoingCall(null);
          enterVoiceRoom(
            {
              kind: "dm",
              channelId: `dm:${currentOut.target.id}`,
              title: `Anruf mit ${formatHandle(currentOut.target)}`,
              subtitle: "1-zu-1 Direktverbindung (P2P / LAN)",
              roomName: currentOut.payload.roomName,
              roomSecret: currentOut.payload.roomSecret,
              friendProfile: currentOut.target,
            },
            { startWithWebcam: Boolean(currentOut.withVideo) }
          );
        }
      })
      .on("broadcast", { event: "group-call-upgrade" }, async ({ payload }) => {
        const upg = payload as GroupUpgradePayload;
        if (!upg || !upg.groupId || !upg.inviteCode) return;
        try {
          await joinGroupByInvite(upg.inviteCode);
          await reloadSocialData(profile.id);
        } catch {
          // Might already be a member; continue joining the upgraded voice room
        }
        const selfNow = snapshotRef.current.participants.find((p) => p.isSelf);
        const keepWebcam = Boolean(selfNow?.webcamStream);
        const keepMuted = Boolean(selfNow?.isMuted);

        setActiveNav(upg.groupId);
        setCallToast(
          `${upg.fromUsername} hat den Call zur Gruppe „${upg.groupName}“ erweitert.`
        );
        window.setTimeout(() => setCallToast(null), 5000);

        await enterVoiceRoom(
          {
            kind: "group",
            channelId: `group:${upg.groupId}`,
            title: `${upg.groupName} · ${upg.voiceChannelName}`,
            subtitle: "Permanenter Gruppen-Sprachkanal (Full-Mesh P2P)",
            roomName: upg.roomName,
            roomSecret: upg.roomSecret,
            groupId: upg.groupId,
          },
          { startWithWebcam: keepWebcam, startMuted: keepMuted }
        );
      })
      .on("broadcast", { event: "call-declined" }, ({ payload }) => {
        const { callId } = payload as { callId?: string };
        const currentOut = outgoingCallRef.current;
        if (currentOut && currentOut.payload.callId === callId) {
          soundManager.stopRing();
          setOutgoingCall(null);
          setCallToast(`${formatHandle(currentOut.target)} hat den Anruf abgelehnt.`);
          window.setTimeout(() => setCallToast(null), 4000);
        }
      })
      .on("broadcast", { event: "call-cancelled" }, ({ payload }) => {
        const { callId } = payload as { callId?: string };
        if (incomingCallRef.current?.callId === callId) {
          soundManager.stopRing();
          setIncomingCall(null);
        }
      })
      .subscribe();

    // 3. Postgres Changes for live Messages, Friendships & Group Members
    const dbChannel = supabase
      .channel(`tafelvoice:db:${profile.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "friendships" },
        () => {
          reloadSocialData(profile.id);
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "group_members" },
        () => {
          reloadSocialData(profile.id);
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "groups" },
        () => {
          reloadSocialData(profile.id);
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "group_channels" },
        () => {
          reloadSocialData(profile.id);
        }
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages" },
        (payload) => {
          reloadOpenChatsRef.current();
          const row = payload.new as {
            sender_id?: string;
            recipient_id?: string | null;
            group_id?: string | null;
          };
          if (!row || !row.sender_id || row.sender_id === profile.id) return;

          const winFocused = typeof document !== "undefined" ? document.hasFocus() : true;

          if (row.recipient_id === profile.id && !row.group_id) {
            const viewingThisDm =
              activeNavRef.current === "dm" &&
              mainViewRef.current === "chat" &&
              selectedDmFriendIdRef.current === row.sender_id;
            if (!viewingThisDm) {
              setUnreadDmCounts((prev) => ({
                ...prev,
                [row.sender_id!]: (prev[row.sender_id!] || 0) + 1,
              }));
            }
            if (!viewingThisDm || !winFocused) {
              soundManager.playMessageReceived();
            }
          } else if (row.group_id) {
            const viewingThisGroup =
              activeNavRef.current === row.group_id && mainViewRef.current === "chat";
            if (!viewingThisGroup) {
              setUnreadGroupCounts((prev) => ({
                ...prev,
                [row.group_id!]: (prev[row.group_id!] || 0) + 1,
              }));
            }
            if (!viewingThisGroup || !winFocused) {
              soundManager.playMessageReceived();
            }
          }
        }
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "messages" },
        () => {
          reloadOpenChatsRef.current();
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "message_reactions" },
        () => {
          reloadOpenChatsRef.current();
        }
      )
      .subscribe();

    return () => {
      presenceChannelRef.current = null;
      supabase.removeChannel(presenceChannel);
      supabase.removeChannel(callChannel);
      supabase.removeChannel(dbChannel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id]);

  // Clear unread counts when opening a DM or Group chat
  useEffect(() => {
    if (activeNav === "dm" && mainView === "chat" && selectedDmFriendId) {
      setUnreadDmCounts((prev) => {
        if (!prev[selectedDmFriendId]) return prev;
        const next = { ...prev };
        delete next[selectedDmFriendId];
        return next;
      });
    } else if (activeNav !== "dm" && mainView === "chat") {
      setUnreadGroupCounts((prev) => {
        if (!prev[activeNav]) return prev;
        const next = { ...prev };
        delete next[activeNav];
        return next;
      });
    }
  }, [activeNav, mainView, selectedDmFriendId]);

  // Re-track Presence whenever activeCall, manualStatus, or customStatusText changes
  useEffect(() => {
    if (!profile || !presenceChannelRef.current) return;
    presenceChannelRef.current
      .track({
        userId: profile.id,
        username: profile.username,
        tag: profile.tag,
        avatarColor: profile.avatar_color,
        avatarUrl: profile.avatar_url || null,
        status: activeCall ? "in-call" : prefs.manualStatus,
        manualStatus: prefs.manualStatus,
        statusText: prefs.customStatusText.trim() || null,
        activeVoiceChannelId: activeCall?.channelId || null,
        activeVoiceChannelLabel: activeCall?.title || null,
      } satisfies UserPresence)
      .catch(() => {});
  }, [profile, activeCall, prefs.manualStatus, prefs.customStatusText]);

  // Initiate 1-on-1 Ringing Call (Audio or Video) to an online friend
  const handleCallFriend = useCallback(
    async (friend: Profile, withVideo = false) => {
      if (!profile) return;
      const callId = randomSecret(12);
      const pair = [profile.id, friend.id].sort().join("-");
      const payload: CallSignalPayload = {
        callId,
        roomName: `dm-${pair.slice(0, 16)}-${callId.slice(0, 6)}`,
        roomSecret: randomSecret(24),
        fromUserId: profile.id,
        fromUsername: profile.username,
        fromTag: profile.tag,
        fromAvatarColor: profile.avatar_color,
        fromAvatarUrl: profile.avatar_url || null,
        toUserId: friend.id,
        withVideo,
      };
      setOutgoingCall({ target: friend, payload, withVideo });
      soundManager.startOutgoingRing();
      await sendCallBroadcast(friend.id, "call-invite", payload as unknown as Record<string, unknown>);
    },
    [profile, sendCallBroadcast]
  );

  const handleAcceptIncomingCall = useCallback(
    async (withVideo: boolean) => {
      const invite = incomingCall;
      if (!invite || !profile) return;
      soundManager.stopRing();
      setIncomingCall(null);
      await sendCallBroadcast(invite.fromUserId, "call-accepted", { callId: invite.callId });

      if (invite.groupId && invite.groupInviteCode) {
        try {
          await joinGroupByInvite(invite.groupInviteCode);
          await reloadSocialData(profile.id);
        } catch {
          // ignore if already a member
        }
        setActiveNav(invite.groupId);
        await enterVoiceRoom(
          {
            kind: "group",
            channelId: `group:${invite.groupId}`,
            title: `${invite.groupName || "Gruppe"} · ${invite.groupVoiceChannelName || "Gruppen-Call"}`,
            subtitle: "Permanenter Gruppen-Sprachkanal (Full-Mesh P2P)",
            roomName: invite.roomName,
            roomSecret: invite.roomSecret,
            groupId: invite.groupId,
          },
          { startWithWebcam: withVideo }
        );
        return;
      }

      const callerProfile: Profile = {
        id: invite.fromUserId,
        username: invite.fromUsername,
        tag: invite.fromTag,
        avatar_color: invite.fromAvatarColor,
      };
      await enterVoiceRoom(
        {
          kind: "dm",
          channelId: `dm:${invite.fromUserId}`,
          title: `Anruf mit ${invite.fromUsername}#${invite.fromTag}`,
          subtitle: "1-zu-1 Direktverbindung (P2P / LAN)",
          roomName: invite.roomName,
          roomSecret: invite.roomSecret,
          friendProfile: callerProfile,
        },
        { startWithWebcam: withVideo }
      );
    },
    [incomingCall, profile, sendCallBroadcast, reloadSocialData, enterVoiceRoom]
  );

  // Add another online friend into an active 1-on-1 call -> Auto-create Group & seamlessly expand
  const handleAddFriendToCall = useCallback(
    async (invitedFriend: Profile) => {
      if (!profile || !activeCall || activeCall.kind !== "dm" || addingFriendToCall) return;
      setAddingFriendToCall(true);
      try {
        const partner = activeCall.friendProfile;
        const rawGroupName = partner
          ? `${profile.username}, ${partner.username} & ${invitedFriend.username}`
          : `${profile.username} & ${invitedFriend.username}`;
        const groupName = rawGroupName.slice(0, 38).trim();
        const voiceChannelName = "Gruppen-Call";

        const newGroup = await createGroup(profile.id, groupName, voiceChannelName);
        const roomName = `grp-${newGroup.id.slice(0, 18)}`;
        const roomSecret = `${newGroup.id}:${newGroup.invite_code}`;

        const selfNow = snapshotRef.current.participants.find((p) => p.isSelf);
        const keepWebcam = Boolean(selfNow?.webcamStream);
        const keepMuted = Boolean(selfNow?.isMuted);

        // 1. Upgrade the current 1-on-1 partner into the new group voice room
        if (partner) {
          const upgradePayload: GroupUpgradePayload = {
            groupId: newGroup.id,
            inviteCode: newGroup.invite_code,
            groupName: newGroup.name,
            voiceChannelName: newGroup.voice_channel_name,
            roomName,
            roomSecret,
            fromUsername: profile.username,
          };
          await sendCallBroadcast(
            partner.id,
            "group-call-upgrade",
            upgradePayload as unknown as Record<string, unknown>
          );
        }

        // 2. Ring the newly invited friend with group join credentials
        const invitePayload: CallSignalPayload = {
          callId: randomSecret(12),
          roomName,
          roomSecret,
          fromUserId: profile.id,
          fromUsername: profile.username,
          fromTag: profile.tag,
          fromAvatarColor: profile.avatar_color,
          toUserId: invitedFriend.id,
          withVideo: keepWebcam,
          groupId: newGroup.id,
          groupInviteCode: newGroup.invite_code,
          groupName: newGroup.name,
          groupVoiceChannelName: newGroup.voice_channel_name,
        };
        await sendCallBroadcast(
          invitedFriend.id,
          "call-invite",
          invitePayload as unknown as Record<string, unknown>
        );

        // 3. Reload groups & seamlessly transition our own call to the new group channel
        await reloadSocialData(profile.id);
        setActiveNav(newGroup.id);
        setCallToast(
          `${invitedFriend.username} wird angerufen · Gruppe „${newGroup.name}“ erstellt.`
        );
        window.setTimeout(() => setCallToast(null), 5000);

        await enterVoiceRoom(
          {
            kind: "group",
            channelId: `group:${newGroup.id}`,
            title: `${newGroup.name} · ${newGroup.voice_channel_name}`,
            subtitle: "Permanenter Gruppen-Sprachkanal (Full-Mesh P2P)",
            roomName,
            roomSecret,
            groupId: newGroup.id,
          },
          { startWithWebcam: keepWebcam, startMuted: keepMuted }
        );
      } catch (err) {
        setMediaNotice(
          err instanceof Error
            ? `Freund konnte nicht hinzugefügt werden: ${err.message}`
            : "Fehler beim Erstellen der Gruppe"
        );
      } finally {
        setAddingFriendToCall(false);
      }
    },
    [profile, activeCall, addingFriendToCall, sendCallBroadcast, reloadSocialData, enterVoiceRoom]
  );

  const handleDeclineIncomingCall = useCallback(async () => {
    const invite = incomingCall;
    if (!invite) return;
    soundManager.stopRing();
    setIncomingCall(null);
    await sendCallBroadcast(invite.fromUserId, "call-declined", { callId: invite.callId });
  }, [incomingCall, sendCallBroadcast]);

  const handleCancelOutgoingCall = useCallback(async () => {
    const out = outgoingCall;
    if (!out) return;
    soundManager.stopRing();
    setOutgoingCall(null);
    await sendCallBroadcast(out.target.id, "call-cancelled", { callId: out.payload.callId });
  }, [outgoingCall, sendCallBroadcast]);

  // Join permanent Group Voice Channel (supports multiple voice channels & user limits)
  const handleJoinGroupVoice = useCallback(
    async (group: Group, channel?: GroupChannel | null) => {
      const targetChannel = channel || voiceChannels[0] || null;
      const isDefaultFallback = !targetChannel || targetChannel.id.startsWith("default-");
      const channelId = isDefaultFallback
        ? `group:${group.id}`
        : `group:${group.id}:${targetChannel.id}`;

      if (activeCall?.channelId === channelId) {
        setMainView("voice");
        return;
      }

      if (targetChannel && targetChannel.user_limit > 0) {
        const currentOccupants = Array.from(presenceMap.values()).filter(
          (p) => p.activeVoiceChannelId === channelId && p.userId !== profile?.id
        ).length;
        if (currentOccupants >= targetChannel.user_limit) {
          setCallToast(
            `Sprachkanal „${targetChannel.name}“ ist voll (${targetChannel.user_limit}/${targetChannel.user_limit}).`
          );
          window.setTimeout(() => setCallToast(null), 4000);
          return;
        }
      }

      const vcName = targetChannel?.name || group.voice_channel_name || "Lobby / Zocken";
      const roomName = isDefaultFallback
        ? `grp-${group.id.slice(0, 18)}`
        : `grp-${targetChannel.id.slice(0, 18)}`;

      await enterVoiceRoom({
        kind: "group",
        channelId,
        title: `${group.name} · ${vcName}`,
        subtitle: `Gruppen-Sprachkanal (${targetChannel?.bitrate_kbps || 256} kbit/s · Full-Mesh P2P)`,
        roomName,
        roomSecret: `${group.id}:${group.invite_code}`,
        groupId: group.id,
      });
    },
    [activeCall, enterVoiceRoom, voiceChannels, presenceMap, profile?.id]
  );

  // Media controls
  const selfParticipant = useMemo(
    () => snapshot.participants.find((p) => p.isSelf) || null,
    [snapshot.participants]
  );
  const remoteParticipants = useMemo(
    () => snapshot.participants.filter((p) => !p.isSelf),
    [snapshot.participants]
  );

  const handleSelectMic = (id: string) => {
    setPrefs((prev) => ({ ...prev, micId: id }));
    manager.updateMicrophone(id, prefsRef.current.audioProcessing);
  };

  const handleChangeAudioProcessing = (next: AudioProcessingSettings) => {
    setPrefs((prev) => ({ ...prev, audioProcessing: next }));
    manager.updateMicrophone(prefsRef.current.micId, next);
  };

  const handleChangeVoiceGateThreshold = (voiceGateThresholdDb: number) => {
    setPrefs((prev) => ({ ...prev, voiceGateThresholdDb }));
    manager.setVoiceGateThreshold(voiceGateThresholdDb);
  };

  const handleSelectCam = (id: string) => {
    setPrefs((prev) => ({ ...prev, camId: id }));
    if (selfParticipant?.webcamStream) {
      manager.updateWebcamSettings(id, prefsRef.current.webcamQuality).catch(() => {});
    }
  };

  const handleToggleWebcam = async () => {
    setMediaNotice(null);
    if (selfParticipant?.webcamStream) {
      manager.stopWebcam();
      return;
    }
    try {
      await manager.startWebcam(prefs.camId, prefs.webcamQuality, prefs.webcamBackground);
      refreshDevices();
    } catch (err) {
      setMediaNotice(
        err instanceof Error ? `Webcam nicht verfügbar: ${err.message}` : "Webcam-Fehler"
      );
    }
  };

  const handleToggleScreen = () => {
    setMediaNotice(null);
    if (selfParticipant?.screenStream) {
      manager.stopScreenShare();
      return;
    }
    setScreenshareModalOpen(true);
  };

  const handleStartScreenShare = async (config: ScreenShareConfig) => {
    setScreenshareModalOpen(false);
    setPrefs((prev) => ({ ...prev, screenConfig: config }));
    setMediaNotice(null);
    try {
      await manager.startScreenShare(config);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (!msg.toLowerCase().includes("cancel") && !msg.toLowerCase().includes("denied")) {
        setMediaNotice(`Screensharing fehlgeschlagen: ${msg}`);
      }
    }
  };

  const handleRemoteSpeaking = useCallback(
    (peerId: string, isSpeaking: boolean, level: number) => {
      manager.setRemoteSpeaking(peerId, isSpeaking, level);
    },
    [manager]
  );

  const getStatus = (userId: string): PresenceStatus => {
    const p = presenceMap.get(userId);
    return p ? p.status : "offline";
  };

  const handleToggleReaction = useCallback(
    async (messageId: string, emoji: string, alreadyReacted: boolean) => {
      if (!profile) return;
      await toggleMessageReaction(messageId, profile.id, emoji, alreadyReacted);
      await reloadOpenChatsRef.current();
    },
    [profile]
  );

  const handleTogglePin = useCallback(async (messageId: string, nextPinned: boolean) => {
    await togglePinMessage(messageId, nextPinned);
    await reloadOpenChatsRef.current();
  }, []);

  const handleJoinByInviteCode = useCallback(
    async (code: string) => {
      if (!profile) return;
      const g = await joinGroupByInvite(code);
      await reloadSocialData(profile.id);
      setActiveNav(g.id);
      setMainView("chat");
      setCallToast(`Du bist der Gruppe „${g.name}“ beigetreten!`);
      window.setTimeout(() => setCallToast(null), 3500);
    },
    [profile, reloadSocialData]
  );

  const handleSendFileForKey = useCallback(
    async (chatKey: string | null, file: File) => {
      if (!profile || !chatKey) return;
      if (chatKey.startsWith("group:")) {
        const groupId = chatKey.split(":")[1];
        const members =
          activeNav === groupId && groupMembers.length > 0
            ? groupMembers
            : await fetchGroupMembers(groupId);
        const onlineMemberIds = members
          .filter((m) => m.user_id !== profile.id && getStatus(m.user_id) !== "offline")
          .map((m) => m.user_id);
        await fileTransfer.sendFileToUsers({
          file,
          chatKey,
          isGroup: true,
          groupId,
          sender: profile,
          targetUserIds: onlineMemberIds,
        });
      } else if (chatKey.startsWith("dm:")) {
        const friendId = chatKey.slice("dm:".length);
        const targetIds = getStatus(friendId) !== "offline" ? [friendId] : [];
        await fileTransfer.sendFileToUsers({
          file,
          chatKey,
          isGroup: false,
          sender: profile,
          targetUserIds: targetIds,
        });
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [profile, activeNav, groupMembers, presenceMap, fileTransfer]
  );

  const mainChatMessages = useMemo(
    () => (mainChatKey ? messagesByChatKey[mainChatKey] || [] : []),
    [mainChatKey, messagesByChatKey]
  );

  const callChatMessagesUnified = useMemo(
    () => (callChatKey ? messagesByChatKey[callChatKey] || [] : []),
    [callChatKey, messagesByChatKey]
  );

  const activeChatTransfers = useMemo(() => {
    if (!mainChatKey) return [];
    return transfers.filter((t) => t.chatKey === mainChatKey);
  }, [transfers, mainChatKey]);

  const callChatTransfers = useMemo(() => {
    if (!callChatKey) return [];
    return transfers.filter((t) => t.chatKey === callChatKey);
  }, [transfers, callChatKey]);

  const getVoiceOccupants = (channelId: string, alsoMatchGroupId?: string): UserPresence[] => {
    return Array.from(presenceMap.values()).filter(
      (p) =>
        p.activeVoiceChannelId === channelId ||
        (alsoMatchGroupId ? p.activeVoiceChannelId === `group:${alsoMatchGroupId}` : false)
    );
  };

  const getGroupTotalVoiceOccupants = (groupId: string): number => {
    return Array.from(presenceMap.values()).filter(
      (p) =>
        p.activeVoiceChannelId === `group:${groupId}` ||
        p.activeVoiceChannelId?.startsWith(`group:${groupId}:`)
    ).length;
  };

  const acceptedFriends = useMemo(
    () =>
      friends
        .filter((f) => f.status === "accepted")
        .sort((a, b) => {
          const rank = (s: PresenceStatus) => (s === "in-call" ? 0 : s === "online" ? 1 : 2);
          return rank(getStatus(a.profile.id)) - rank(getStatus(b.profile.id));
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [friends, presenceMap]
  );

  const onlineInvitableFriends = useMemo(() => {
    const partnerId = activeCall?.kind === "dm" ? activeCall.friendProfile?.id : null;
    return acceptedFriends
      .filter((f) => getStatus(f.profile.id) !== "offline" && f.profile.id !== partnerId)
      .map((f) => f.profile);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [acceptedFriends, presenceMap, activeCall]);

  const incomingRequestCount = useMemo(
    () => friends.filter((f) => f.status === "pending" && f.direction === "incoming").length,
    [friends]
  );

  const totalUnreadDmCount = useMemo(
    () => Object.values(unreadDmCounts).reduce((sum, n) => sum + n, 0),
    [unreadDmCounts]
  );

  const obsParticipants = useMemo(() => {
    const map = new Map<string, Profile>();
    if (profile) map.set(profile.id, profile);
    for (const f of acceptedFriends) {
      map.set(f.profile.id, f.profile);
    }
    for (const m of groupMembers) {
      map.set(m.profile.id, m.profile);
    }
    return Array.from(map.values());
  }, [profile, acceptedFriends, groupMembers]);

  const dspDisabled =
    !prefs.audioProcessing.echoCancellation &&
    !prefs.audioProcessing.noiseSuppression &&
    !prefs.audioProcessing.autoGainControl;

  // Loading auth screen
  if (!authReady) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[#0d0f14] text-zinc-400">
        <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
      </div>
    );
  }

  // Not signed in -> Login / Register View
  if (!session) {
    return (
      <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#0d0f14] text-zinc-100">
        {availableUpdate && !updateDismissed && (
          <UpdateModal
            currentVersion={appVersion}
            newVersion={availableUpdate.version}
            releaseNotes={availableUpdate.body}
            installing={installingUpdate}
            progressPct={updateProgressPct}
            errorMessage={updateError}
            onInstall={handleInstallUpdate}
            onRemindLater={() => setUpdateDismissed(true)}
          />
        )}
        <AuthView
          appVersion={appVersion}
          checkingUpdate={checkingUpdate}
          updateCheckNote={updateCheckNote}
          onCheckForUpdates={() => checkForUpdates(false)}
        />
      </div>
    );
  }

  // Signed in, waiting for profile or schema error
  if (!profile) {
    return (
      <div className="flex h-screen w-screen flex-col items-center justify-center gap-4 bg-[#0d0f14] p-6 text-center text-zinc-200">
        {profileError ? (
          <div className="max-w-md rounded-2xl border border-rose-500/30 bg-rose-500/10 p-5 text-xs text-rose-200">
            <p className="font-semibold text-rose-100">Datenbank-Einrichtung erforderlich</p>
            <p className="mt-2 leading-relaxed">{profileError}</p>
            <button
              type="button"
              onClick={() => supabase.auth.signOut()}
              className="mt-4 rounded-xl bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white/20"
            >
              Abmelden
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2 text-sm text-zinc-400">
            <Loader2 className="h-5 w-5 animate-spin text-indigo-400" />
            <span>Lade dein Profil…</span>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#0d0f14] text-zinc-100">
      {/* Persistent per-participant <audio> elements stay mounted across Chat & Voice tabs */}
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

      {availableUpdate && !updateDismissed && (
        <UpdateModal
          currentVersion={appVersion}
          newVersion={availableUpdate.version}
          releaseNotes={availableUpdate.body}
          installing={installingUpdate}
          progressPct={updateProgressPct}
          errorMessage={updateError}
          onInstall={handleInstallUpdate}
          onRemindLater={() => setUpdateDismissed(true)}
        />
      )}

      {showWhatsNew && !(availableUpdate && !updateDismissed) && (
        <WhatsNewModal
          release={getChangelogForVersion(appVersion)}
          onClose={handleDismissWhatsNew}
        />
      )}

      {callToast && (
        <div className="flex items-center justify-between border-b border-amber-500/25 bg-amber-500/10 px-4 py-1.5 text-xs text-amber-200">
          <span>{callToast}</span>
          <button
            type="button"
            onClick={() => setCallToast(null)}
            className="text-amber-300 hover:text-white"
          >
            OK
          </button>
        </div>
      )}

      {/* 3-Column Discord Layout */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Column 1: Server / Group Rail */}
        <nav className="flex w-[68px] shrink-0 flex-col items-center gap-2.5 border-r border-white/[0.06] bg-[#0a0c10] py-3">
          {/* Home: Direct Messages & Friends */}
          <button
            type="button"
            onMouseEnter={() => soundManager.playHoverTick()}
            onClick={() => {
              setActiveNav("dm");
              setMainView(selectedDmFriendId ? "chat" : "friends");
            }}
            title="Direktnachrichten & Freunde"
            className={`relative flex h-12 w-12 items-center justify-center rounded-2xl tv-hover-lift ${
              activeNav === "dm"
                ? "bg-indigo-500 text-white shadow-lg shadow-indigo-500/30"
                : "bg-[#161923] text-zinc-300 hover:rounded-xl hover:bg-indigo-500/80 hover:text-white"
            }`}
          >
            <Radio className="h-5 w-5" />
            {incomingRequestCount + totalUnreadDmCount > 0 && (
              <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white shadow">
                {incomingRequestCount + totalUnreadDmCount}
              </span>
            )}
          </button>

          <div className="h-px w-8 bg-white/10" />

          {/* Groups */}
          <div className="flex flex-1 flex-col items-center gap-2 overflow-y-auto">
            {groups.map((g) => {
              const voiceCount = getGroupTotalVoiceOccupants(g.id);
              const isSelected = activeNav === g.id;
              const groupUnread = unreadGroupCounts[g.id] || 0;
              return (
                <button
                  key={g.id}
                  type="button"
                  onMouseEnter={() => soundManager.playHoverTick()}
                  onClick={() => {
                    setActiveNav(g.id);
                    setMainView(
                      activeCall?.groupId === g.id ? "voice" : "chat"
                    );
                  }}
                  title={`${g.name}${voiceCount > 0 ? ` (${voiceCount} im Voice)` : ""}`}
                  className={`relative flex h-12 w-12 items-center justify-center rounded-2xl text-sm font-bold tv-hover-lift ${
                    isSelected
                      ? "ring-2 ring-white/80 shadow-lg"
                      : "hover:rounded-xl opacity-90 hover:opacity-100 hover:ring-2 hover:ring-indigo-400/60"
                  }`}
                  style={{
                    backgroundColor: g.avatar_url
                      ? undefined
                      : isSelected
                        ? g.accent_color || "#6366f1"
                        : "#161923",
                  }}
                >
                  <Avatar
                    name={g.name}
                    color={isSelected ? g.accent_color || "#6366f1" : g.accent_color || "#27272a"}
                    imageUrl={g.avatar_url}
                    sizeClass="h-12 w-12"
                    textClass="text-sm"
                    roundedClass="rounded-2xl"
                  />
                  {groupUnread > 0 && (
                    <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white shadow">
                      {groupUnread}
                    </span>
                  )}
                  {voiceCount > 0 && (
                    <span className="absolute -right-0.5 -bottom-0.5 flex h-4 min-w-4 items-center justify-center rounded-full border-2 border-[#0a0c10] bg-emerald-400 px-0.5 text-[9px] font-bold text-black">
                      {voiceCount}
                    </span>
                  )}
                </button>
              );
            })}

            {/* Add / Join Group */}
            <button
              type="button"
              onClick={() => setGroupModalOpen(true)}
              title="Gruppe erstellen oder beitreten"
              className="flex h-12 w-12 items-center justify-center rounded-2xl border border-dashed border-white/15 bg-white/[0.02] text-emerald-400 hover:border-emerald-400/60 hover:bg-emerald-500/15 transition-all"
            >
              <Plus className="h-5 w-5" />
            </button>
          </div>
        </nav>

        {/* Column 2: Channel / Friends Sidebar + Bottom Profile Dock */}
        <aside className="flex w-64 shrink-0 flex-col border-r border-white/[0.07] bg-[#10131b]">
          {activeNav === "dm" ? (
            <>
              <div className="flex h-14 shrink-0 items-center justify-between border-b border-white/[0.06] px-3.5">
                <span className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                  Direktnachrichten
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedDmFriendId(null);
                    setMainView("friends");
                  }}
                  className={`rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
                    mainView === "friends"
                      ? "bg-indigo-500/20 text-indigo-300"
                      : "bg-white/[0.05] text-zinc-300 hover:bg-white/10"
                  }`}
                >
                  Freunde
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-2.5 space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedDmFriendId(null);
                    setMainView("friends");
                  }}
                  className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-xs font-medium transition-colors ${
                    mainView === "friends"
                      ? "bg-white/[0.09] text-white"
                      : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200"
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Users className="h-4 w-4 text-indigo-400" />
                    Freundesliste
                  </span>
                  {incomingRequestCount > 0 && (
                    <span className="rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
                      {incomingRequestCount}
                    </span>
                  )}
                </button>

                <div className="px-2 pt-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                  Freunde ({acceptedFriends.length})
                </div>

                {acceptedFriends.map((item) => {
                  const status = getStatus(item.profile.id);
                  const presence = presenceMap.get(item.profile.id);
                  const isSelected =
                    mainView === "chat" && selectedDmFriendId === item.profile.id;
                  const unread = unreadDmCounts[item.profile.id] || 0;
                  return (
                    <div
                      key={item.friendshipId}
                      onMouseEnter={() => soundManager.playHoverTick()}
                      className={`group flex items-center justify-between gap-2 rounded-xl border px-2 py-1.5 tv-hover-lift ${
                        isSelected
                          ? "border-indigo-500/35 bg-white/[0.09] text-white"
                          : "border-transparent text-zinc-300 hover:border-white/10 hover:bg-white/[0.06]"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedDmFriendId(item.profile.id);
                          setMainView("chat");
                        }}
                        className="flex flex-1 items-center gap-2.5 min-w-0 text-left"
                      >
                        <div className="relative shrink-0">
                          <Avatar
                            name={item.profile.username}
                            color={item.profile.avatar_color}
                            imageUrl={item.profile.avatar_url}
                            sizeClass="h-8 w-8"
                            textClass="text-[11px]"
                          />
                          <span
                            className={`absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#10131b] ${
                              status === "in-call"
                                ? "bg-indigo-400"
                                : status === "online"
                                  ? "bg-emerald-400"
                                  : status === "away"
                                    ? "bg-amber-400"
                                    : status === "dnd"
                                      ? "bg-rose-500"
                                      : "bg-zinc-600"
                            }`}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-xs font-medium">
                              {item.profile.username}
                            </span>
                            {unread > 0 && (
                              <span className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white">
                                {unread}
                              </span>
                            )}
                          </div>
                          <div className="truncate text-[10px] text-zinc-500">
                            {status === "in-call"
                              ? "Im Call"
                              : presence?.statusText
                                ? presence.statusText
                                : status === "online"
                                  ? "Online"
                                  : status === "away"
                                    ? "Abwesend"
                                    : status === "dnd"
                                      ? "Bitte nicht stören"
                                      : "Offline"}
                          </div>
                        </div>
                      </button>

                      {status !== "offline" && (
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleCallFriend(item.profile, false)}
                            title={`${formatHandle(item.profile)} anrufen (Audio)`}
                            className="rounded-lg p-1.5 text-emerald-400 opacity-75 hover:bg-emerald-500/20 hover:opacity-100 transition-colors"
                          >
                            <Phone className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCallFriend(item.profile, true)}
                            title={`${formatHandle(item.profile)} per Video anrufen`}
                            className="rounded-lg p-1.5 text-indigo-400 opacity-75 hover:bg-indigo-500/20 hover:opacity-100 transition-colors"
                          >
                            <Video className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          ) : activeGroup ? (
            <>
              {/* Group Header */}
              <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-white/[0.06] px-3">
                <div className="flex items-center gap-2 min-w-0">
                  <Avatar
                    name={activeGroup.name}
                    color={activeGroup.accent_color || "#6366f1"}
                    imageUrl={activeGroup.avatar_url}
                    sizeClass="h-8 w-8"
                    textClass="text-xs"
                    roundedClass="rounded-xl"
                  />
                  <div className="min-w-0">
                    <div className="truncate text-sm font-bold text-white">{activeGroup.name}</div>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(activeGroup.invite_code).catch(() => {});
                        setCopiedInvite(true);
                        window.setTimeout(() => setCopiedInvite(false), 1800);
                      }}
                      className="inline-flex items-center gap-1 font-mono text-[10px] text-zinc-400 hover:text-indigo-300"
                      title="Einladungscode kopieren"
                    >
                      {copiedInvite ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-400" />
                          <span className="text-emerald-400">Code kopiert</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          <span>{activeGroup.invite_code}</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    onMouseEnter={() => soundManager.playHoverTick()}
                    onClick={() => setInviteModalOpen(true)}
                    title="Freunde einladen"
                    className="rounded-lg p-1.5 text-emerald-400 hover:bg-emerald-500/15 hover:text-emerald-300 transition-colors"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                  </button>
                  {activeGroup.owner_id === profile.id && (
                    <button
                      type="button"
                      onMouseEnter={() => soundManager.playHoverTick()}
                      onClick={() => setEditingGroup(activeGroup)}
                      title="Gruppe personalisieren (Bild, Banner, Beschreibung, Farbe)"
                      className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white transition-colors"
                    >
                      <Palette className="h-3.5 w-3.5" />
                    </button>
                  )}
                  {activeGroup.owner_id !== profile.id && (
                    <button
                      type="button"
                      onClick={async () => {
                        await leaveGroup(activeGroup.id, profile.id);
                        setActiveNav("dm");
                        setMainView("friends");
                        reloadSocialData(profile.id);
                      }}
                      title="Gruppe verlassen"
                      className="rounded-lg p-1.5 text-zinc-500 hover:bg-rose-500/15 hover:text-rose-400 transition-colors"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Optional Group Banner Image */}
              {activeGroup.banner_url && (
                <div className="relative h-24 shrink-0 overflow-hidden border-b border-white/[0.06]">
                  <img
                    src={activeGroup.banner_url}
                    alt={`${activeGroup.name} Banner`}
                    className="h-full w-full object-cover"
                  />
                  <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#10131b] via-transparent to-transparent" />
                </div>
              )}

              <div className="flex-1 overflow-y-auto p-2.5 space-y-4">
                {/* Text Channels */}
                <div>
                  <div className="flex items-center justify-between px-2 pb-1">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                      Textkanäle
                    </span>
                    {activeGroup.owner_id === profile.id && (
                      <button
                        type="button"
                        onClick={() =>
                          setChannelModalState({
                            open: true,
                            mode: "create",
                            type: "text",
                            channel: null,
                          })
                        }
                        title="Neuen Textkanal anlegen"
                        className="rounded p-0.5 text-zinc-400 hover:bg-white/10 hover:text-white"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="space-y-0.5">
                    {textChannels.map((ch) => {
                      const isSelected =
                        mainView === "chat" && activeTextChannel?.id === ch.id;
                      const isFirstText = textChannels[0]?.id === ch.id;
                      return (
                        <div
                          key={ch.id}
                          onMouseEnter={() => soundManager.playHoverTick()}
                          className={`group flex items-center justify-between gap-1 rounded-xl border px-2 py-1.5 tv-hover-lift ${
                            isSelected
                              ? "border-indigo-500/30 bg-white/[0.09] text-white"
                              : "border-transparent text-zinc-400 hover:border-white/10 hover:bg-white/[0.05] hover:text-zinc-100"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setActiveTextChannelId(ch.id);
                              setMainView("chat");
                            }}
                            className="flex flex-1 items-center gap-2 min-w-0 text-left text-xs font-medium"
                          >
                            {ch.icon ? (
                              <span className="text-sm shrink-0">{ch.icon}</span>
                            ) : (
                              <Hash className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                            )}
                            <span className="truncate">{ch.name}</span>
                          </button>

                          <div className="flex items-center gap-1 shrink-0">
                            {isFirstText && (unreadGroupCounts[activeGroup.id] || 0) > 0 && (
                              <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white">
                                {unreadGroupCounts[activeGroup.id]}
                              </span>
                            )}
                            {activeGroup.owner_id === profile.id &&
                              !ch.id.startsWith("default-") && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setChannelModalState({
                                      open: true,
                                      mode: "edit",
                                      type: "text",
                                      channel: ch,
                                    })
                                  }
                                  title="Kanal bearbeiten"
                                  className="rounded p-1 text-zinc-500 opacity-0 group-hover:opacity-100 hover:bg-white/10 hover:text-white"
                                >
                                  <Pencil className="h-3 w-3" />
                                </button>
                              )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Multiple Voice Channels + Live Occupants */}
                <div>
                  <div className="flex items-center justify-between px-2 pb-1">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                      Sprachkanäle
                    </span>
                    {activeGroup.owner_id === profile.id && (
                      <button
                        type="button"
                        onClick={() =>
                          setChannelModalState({
                            open: true,
                            mode: "create",
                            type: "voice",
                            channel: null,
                          })
                        }
                        title="Neuen Sprachkanal anlegen"
                        className="rounded p-0.5 text-zinc-400 hover:bg-white/10 hover:text-white"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    {voiceChannels.map((vc, idx) => {
                      const vcChannelId = vc.id.startsWith("default-")
                        ? `group:${activeGroup.id}`
                        : `group:${activeGroup.id}:${vc.id}`;
                      const isInThisVc = activeCall?.channelId === vcChannelId;
                      const occupants = getVoiceOccupants(
                        vcChannelId,
                        idx === 0 ? activeGroup.id : undefined
                      );

                      return (
                        <div key={vc.id}>
                          <div
                            onMouseEnter={() => soundManager.playHoverTick()}
                            className={`group flex items-center justify-between gap-1 rounded-xl border px-2 py-1.5 tv-hover-lift ${
                              isInThisVc
                                ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/35"
                                : "border-transparent text-zinc-300 hover:border-emerald-500/25 hover:bg-white/[0.06] hover:text-white"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => handleJoinGroupVoice(activeGroup, vc)}
                              className="flex flex-1 items-center gap-2 min-w-0 text-left text-xs font-medium"
                            >
                              {vc.icon ? (
                                <span className="text-sm shrink-0">{vc.icon}</span>
                              ) : (
                                <Volume2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                              )}
                              <span className="truncate">{vc.name}</span>
                            </button>

                            <div className="flex items-center gap-1 shrink-0">
                              <span className="font-mono text-[10px] text-zinc-500">
                                {vc.user_limit > 0
                                  ? `${occupants.length}/${vc.user_limit}`
                                  : `${vc.bitrate_kbps || 256}k`}
                              </span>
                              {activeGroup.owner_id === profile.id &&
                                !vc.id.startsWith("default-") && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setChannelModalState({
                                        open: true,
                                        mode: "edit",
                                        type: "voice",
                                        channel: vc,
                                      })
                                    }
                                    title="Sprachkanal bearbeiten"
                                    className="rounded p-1 text-zinc-500 opacity-0 group-hover:opacity-100 hover:bg-white/10 hover:text-white"
                                  >
                                    <Pencil className="h-3 w-3" />
                                  </button>
                                )}
                            </div>
                          </div>

                          {/* Live Occupants under this Voice Channel */}
                          {occupants.length > 0 && (
                            <div className="mt-1 space-y-0.5 pl-4">
                              {occupants.map((occ) => (
                                <div
                                  key={occ.userId}
                                  className="flex items-center gap-2 rounded-lg px-2 py-1 text-xs text-zinc-200"
                                >
                                  <Avatar
                                    name={occ.username}
                                    color={occ.avatarColor}
                                    imageUrl={occ.avatarUrl}
                                    sizeClass="h-5 w-5"
                                    textClass="text-[9px]"
                                  />
                                  <span className="truncate">{occ.username}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </>
          ) : null}

          {/* Prominent Interactive Active Voice Status Banner (above Profile Bar) */}
          {activeCall && (
            <div className="border-t border-emerald-500/25 bg-emerald-500/[0.08] p-2.5">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onMouseEnter={() => soundManager.playHoverTick()}
                  onClick={() => setMainView("voice")}
                  title="Klicken um direkt zurück in die große Call-Ansicht zu wechseln"
                  className="group flex flex-1 flex-col gap-1 rounded-xl border border-emerald-500/35 bg-emerald-500/12 px-2.5 py-2 text-left transition-all duration-150 hover:scale-[1.018] hover:border-emerald-400/75 hover:bg-emerald-500/22 hover:shadow-[0_0_18px_rgba(16,185,129,0.24)] min-w-0"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="flex items-center gap-1.5 text-[11px] font-bold text-emerald-300">
                      <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
                      <span>Sprache verbunden</span>
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-md bg-emerald-400/20 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-200 group-hover:bg-emerald-400 group-hover:text-black transition-colors">
                      <Maximize2 className="h-2.5 w-2.5" />
                      <span>Zurück zum Call</span>
                    </span>
                  </div>
                  <div className="truncate text-[10px] text-zinc-300">{activeCall.title}</div>
                </button>
                <button
                  type="button"
                  onMouseEnter={() => soundManager.playHoverTick()}
                  onClick={handleLeaveCall}
                  title="Verbindung trennen"
                  className="flex h-12 w-9 shrink-0 items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/15 text-rose-300 hover:bg-rose-500 hover:text-white transition-all duration-150"
                >
                  <PhoneOff className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}

          {/* Enlarged Discord-Style Bottom-Left User Profile Dock + Manual Status Popover */}
          <div className="relative shrink-0 border-t border-white/[0.08] bg-[#0b0d13] px-3 py-3 space-y-2.5">
            {statusMenuOpen && (
              <div className="absolute bottom-full left-2 right-2 mb-2 z-50 rounded-2xl border border-white/10 bg-[#151924] p-3.5 shadow-2xl space-y-3">
                <div className="flex items-center justify-between border-b border-white/[0.07] pb-2">
                  <span className="text-xs font-semibold text-white">Status & Aktivität</span>
                  <button
                    type="button"
                    onClick={() => setStatusMenuOpen(false)}
                    className="rounded p-0.5 text-zinc-400 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="space-y-1">
                  {(
                    [
                      { id: "online", label: "Online", dot: "bg-emerald-400" },
                      { id: "away", label: "Abwesend", dot: "bg-amber-400" },
                      {
                        id: "dnd",
                        label: "Bitte nicht stören",
                        sub: "Stummt Klingel- & Nachrichtentöne",
                        dot: "bg-rose-500",
                      },
                    ] as Array<{ id: ManualStatus; label: string; sub?: string; dot: string }>
                  ).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setPrefs((p) => ({ ...p, manualStatus: st.id }))}
                      className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left transition-colors ${
                        prefs.manualStatus === st.id
                          ? "bg-indigo-500/20 text-white"
                          : "text-zinc-300 hover:bg-white/[0.05]"
                      }`}
                    >
                      <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${st.dot}`} />
                      <div className="min-w-0">
                        <div className="text-xs font-medium">{st.label}</div>
                        {st.sub && <div className="text-[10px] text-zinc-400">{st.sub}</div>}
                      </div>
                    </button>
                  ))}
                </div>

                <div className="space-y-1">
                  <label className="block text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                    Spielt gerade / Status-Text
                  </label>
                  <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-[#0d0f14] px-2.5 py-1.5">
                    <input
                      type="text"
                      value={prefs.customStatusText}
                      onChange={(e) =>
                        setPrefs((p) => ({ ...p, customStatusText: e.target.value }))
                      }
                      placeholder="z. B. Zockt Enshrouded…"
                      maxLength={60}
                      className="flex-1 min-w-0 bg-transparent text-xs text-white placeholder:text-zinc-600 focus:outline-none"
                    />
                    {prefs.customStatusText && (
                      <button
                        type="button"
                        onClick={() => setPrefs((p) => ({ ...p, customStatusText: "" }))}
                        className="text-zinc-500 hover:text-white"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(formatHandle(profile)).catch(() => {});
                    setCopiedHandle(true);
                    window.setTimeout(() => setCopiedHandle(false), 1800);
                  }}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] py-1.5 text-xs font-medium text-zinc-200 hover:bg-white/10"
                >
                  {copiedHandle ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      <span className="text-emerald-400">Name#Tag kopiert!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>{formatHandle(profile)} kopieren</span>
                    </>
                  )}
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setStatusMenuOpen((v) => !v)}
              title="Klicken für Status, Aktivität & Name#Tag"
              className="flex w-full items-center gap-3 rounded-xl bg-white/[0.03] px-2.5 py-2 text-left hover:bg-white/[0.07] transition-colors"
            >
              <div
                className={`relative shrink-0 rounded-full transition-all duration-150 ${
                  selfParticipant?.isSpeaking && !selfParticipant?.isMuted
                    ? "ring-2 ring-emerald-400 shadow-[0_0_14px_rgba(52,211,153,0.85)] scale-[1.03]"
                    : ""
                }`}
              >
                <Avatar
                  name={profile.username}
                  color={profile.avatar_color}
                  imageUrl={profile.avatar_url}
                  sizeClass="h-11 w-11 shadow-md"
                  textClass="text-base"
                />
                <span
                  className={`absolute -right-0.5 -bottom-0.5 h-3.5 w-3.5 rounded-full border-2 border-[#0b0d13] ${
                    activeCall
                      ? "bg-indigo-400"
                      : prefs.manualStatus === "online"
                        ? "bg-emerald-400"
                        : prefs.manualStatus === "away"
                          ? "bg-amber-400"
                          : "bg-rose-500"
                  }`}
                />
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[15px] font-bold leading-tight text-white">
                  {profile.username}
                </div>
                <div className="mt-0.5 truncate text-xs text-zinc-400">
                  {prefs.customStatusText.trim() ? (
                    <span className="text-indigo-300">{prefs.customStatusText.trim()}</span>
                  ) : (
                    <span className="font-mono font-semibold text-indigo-300">
                      #{profile.tag}
                    </span>
                  )}
                </div>
              </div>
            </button>

            <div className="grid grid-cols-4 gap-1">
              <button
                type="button"
                onClick={() => manager.toggleMute()}
                title={selfParticipant?.isMuted ? "Mikrofon einschalten" : "Mikrofon stummschalten"}
                className={`flex items-center justify-center rounded-lg py-1.5 transition-colors ${
                  selfParticipant?.isMuted
                    ? "text-rose-400 bg-rose-500/15"
                    : "bg-white/[0.04] text-zinc-300 hover:bg-white/10 hover:text-white"
                }`}
              >
                {selfParticipant?.isMuted ? (
                  <MicOff className="h-4 w-4" />
                ) : (
                  <Mic className="h-4 w-4" />
                )}
              </button>

              <button
                type="button"
                onClick={() => manager.toggleDeafen()}
                title={selfParticipant?.isDeafened ? "Ton einschalten" : "Taub schalten"}
                className={`flex items-center justify-center rounded-lg py-1.5 transition-colors ${
                  selfParticipant?.isDeafened
                    ? "text-amber-400 bg-amber-500/15"
                    : "bg-white/[0.04] text-zinc-300 hover:bg-white/10 hover:text-white"
                }`}
              >
                {selfParticipant?.isDeafened ? (
                  <HeadphoneOff className="h-4 w-4" />
                ) : (
                  <Headphones className="h-4 w-4" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                title="Einstellungen & Updates"
                className="relative flex items-center justify-center rounded-lg bg-white/[0.04] py-1.5 text-zinc-300 hover:bg-white/10 hover:text-white transition-colors"
              >
                <Sliders className="h-4 w-4" />
                {availableUpdate && (
                  <span className="absolute right-2 top-1 h-2.5 w-2.5 rounded-full bg-rose-500 ring-2 ring-[#0b0d13]" />
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  handleLeaveCall();
                  supabase.auth.signOut();
                }}
                title="Abmelden"
                className="flex items-center justify-center rounded-lg bg-white/[0.04] py-1.5 text-zinc-400 hover:bg-rose-500/15 hover:text-rose-400 transition-colors"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          </div>
        </aside>

        {/* Column 3: Main Content Area (Voice Stage / Chat / Friends) with smooth transition */}
        <main
          key={`${mainView}:${activeNav}:${selectedDmFriendId || ""}`}
          className="flex flex-1 flex-col min-w-0 min-h-0 overflow-hidden tv-view-transition"
        >
          {mainView === "voice" && activeCall ? (
            <VoiceStageView
              manager={manager}
              callMeta={activeCall}
              snapshot={snapshot}
              focusedTileId={focusedTileId}
              mediaNotice={mediaNotice}
              dspDisabled={dspDisabled}
              webcamQuality={prefs.webcamQuality}
              screenConfig={prefs.screenConfig}
              camLayoutMode={prefs.camLayoutMode}
              onChangeCamLayoutMode={(camLayoutMode) =>
                setPrefs((p) => ({ ...p, camLayoutMode }))
              }
              hasUpdateAvailable={Boolean(availableUpdate)}
              soundboardSettings={prefs.soundboardSettings}
              customSoundboardClips={customSoundboardClips}
              onTriggerSoundboard={(clip) => manager.triggerSoundboard(clip)}
              onChangeSoundboardSettings={(soundboardSettings) =>
                setPrefs((p) => ({ ...p, soundboardSettings }))
              }
              onAddCustomSoundboardClip={(clip) => {
                setCustomSoundboardClips((prev) => {
                  const next = [...prev, clip];
                  saveCustomSoundboardClips(next);
                  return next;
                });
              }}
              onRemoveCustomSoundboardClip={(clipId) => {
                setCustomSoundboardClips((prev) => {
                  const next = prev.filter((c) => c.id !== clipId);
                  saveCustomSoundboardClips(next);
                  return next;
                });
              }}
              onlineInvitableFriends={onlineInvitableFriends}
              addingFriendToCall={addingFriendToCall}
              chatMessages={callChatMessagesUnified}
              chatTransfers={callChatTransfers}
              chatLoading={Boolean(callChatKey && loadingChatKey === callChatKey)}
              myUserId={profile.id}
              onSendChatMessage={(text, replyToId) =>
                sendMessageForKey(callChatKey, text, replyToId)
              }
              onToggleReaction={handleToggleReaction}
              onSendChatFile={(file) => handleSendFileForKey(callChatKey, file)}
              onAddFriendToCall={handleAddFriendToCall}
              onDismissNotice={() => setMediaNotice(null)}
              onToggleFocus={(id) =>
                setFocusedTileId((prev) => (prev === id ? null : id))
              }
              onVolumeChange={(id, vol) => manager.setRemoteVolume(id, vol)}
              onToggleLocalMute={(id) => manager.toggleRemoteLocalMute(id)}
              onToggleMute={() => manager.toggleMute()}
              onToggleDeafen={() => manager.toggleDeafen()}
              onToggleWebcam={handleToggleWebcam}
              onToggleScreen={handleToggleScreen}
              onOpenSettings={() => setSettingsOpen(true)}
              onLeaveCall={handleLeaveCall}
            />
          ) : activeNav !== "dm" && activeGroup ? (
            <div className="flex flex-1 min-h-0 min-w-0 overflow-hidden">
              <ChatPanel
                mode="group"
                title={activeTextChannel?.name || "allgemein"}
                channelIcon={activeTextChannel?.icon}
                subtitle={`${activeGroup.name} · Invite-Code: ${activeGroup.invite_code}`}
                groupDescription={activeGroup.description}
                groupAccentColor={activeGroup.accent_color}
                messages={mainChatMessages}
                transfers={activeChatTransfers}
                loading={Boolean(mainChatKey && loadingChatKey === mainChatKey)}
                myUserId={profile.id}
                onSendMessage={(text, replyToId) =>
                  sendMessageForKey(mainChatKey, text, replyToId)
                }
                onToggleReaction={handleToggleReaction}
                onTogglePin={handleTogglePin}
                onJoinInviteCode={handleJoinByInviteCode}
                onOpenInviteFriends={() => setInviteModalOpen(true)}
                onSendFile={(file) => handleSendFileForKey(mainChatKey, file)}
                onJoinGroupVoice={() => handleJoinGroupVoice(activeGroup, voiceChannels[0])}
                isInThisVoice={activeCall?.groupId === activeGroup.id}
              />
              <GroupMembersSidebar
                members={groupMembers}
                presenceMap={presenceMap}
                isOwner={activeGroup.owner_id === profile.id}
                myUserId={profile.id}
                onUpdateRole={async (userId, roleTitle, roleColor) => {
                  await updateGroupMemberRole(activeGroup.id, userId, roleTitle, roleColor);
                  await reloadActiveGroupDetails(activeGroup);
                }}
                onRemoveMember={async (userId) => {
                  await removeGroupMember(activeGroup.id, userId);
                  await reloadActiveGroupDetails(activeGroup);
                }}
              />
            </div>
          ) : mainView === "chat" && selectedDmFriend ? (
            <ChatPanel
              mode="dm"
              title={selectedDmFriend.username}
              subtitle={`#${selectedDmFriend.tag} · ${
                presenceMap.get(selectedDmFriend.id)?.statusText ||
                (getStatus(selectedDmFriend.id) === "in-call"
                  ? "Im Call"
                  : getStatus(selectedDmFriend.id) === "online"
                    ? "Online"
                    : getStatus(selectedDmFriend.id) === "away"
                      ? "Abwesend"
                      : getStatus(selectedDmFriend.id) === "dnd"
                        ? "Bitte nicht stören"
                        : "Offline")
              }`}
              messages={mainChatMessages}
              transfers={activeChatTransfers}
              loading={Boolean(mainChatKey && loadingChatKey === mainChatKey)}
              myUserId={profile.id}
              dmFriend={selectedDmFriend}
              dmFriendStatus={getStatus(selectedDmFriend.id)}
              onSendMessage={(text, replyToId) =>
                sendMessageForKey(mainChatKey, text, replyToId)
              }
              onToggleReaction={handleToggleReaction}
              onTogglePin={handleTogglePin}
              onJoinInviteCode={handleJoinByInviteCode}
              onSendFile={(file) => handleSendFileForKey(mainChatKey, file)}
              onCallFriend={handleCallFriend}
            />
          ) : (
            <FriendsDashboard
              friends={friends}
              presenceMap={presenceMap}
              onAddFriend={async (handle) => {
                await sendFriendRequestByTag(profile.id, handle);
                await reloadSocialData(profile.id);
              }}
              onAcceptRequest={async (id) => {
                await acceptFriendRequest(id);
                await reloadSocialData(profile.id);
              }}
              onDeleteFriendship={async (id) => {
                await deleteFriendship(id);
                await reloadSocialData(profile.id);
              }}
              onOpenDm={(friend) => {
                setSelectedDmFriendId(friend.id);
                setMainView("chat");
              }}
              onCallFriend={handleCallFriend}
            />
          )}
        </main>
      </div>

      {/* Floating Picture-in-Picture (PiP) Mini-Cams when browsing Chat/Friends during an active Call */}
      {activeCall && mainView !== "voice" && (
        <CallPipOverlay
          callMeta={activeCall}
          snapshot={snapshot}
          onReturnToCall={() => setMainView("voice")}
          onToggleMute={() => manager.toggleMute()}
          onLeaveCall={handleLeaveCall}
        />
      )}

      {/* Ringing Call Modal (Incoming & Outgoing) */}
      <CallOverlayModal
        incomingCall={incomingCall}
        outgoingCall={
          outgoingCall
            ? {
                target: outgoingCall.target,
                callId: outgoingCall.payload.callId,
                withVideo: outgoingCall.withVideo,
              }
            : null
        }
        onAccept={handleAcceptIncomingCall}
        onDecline={handleDeclineIncomingCall}
        onCancelOutgoing={handleCancelOutgoingCall}
      />

      {/* Create / Join Group Modal */}
      <GroupModal
        open={groupModalOpen}
        onClose={() => setGroupModalOpen(false)}
        onCreateGroup={async (name, voiceName) => {
          const g = await createGroup(profile.id, name, voiceName);
          await reloadSocialData(profile.id);
          setActiveNav(g.id);
          setMainView("chat");
        }}
        onJoinGroup={async (code) => {
          const g = await joinGroupByInvite(code);
          await reloadSocialData(profile.id);
          setActiveNav(g.id);
          setMainView("chat");
        }}
      />

      {/* Group Customization Modal (Owner only) */}
      <GroupSettingsModal
        key={editingGroup?.id || "none"}
        group={editingGroup}
        onClose={() => setEditingGroup(null)}
        onUpdated={(updated) => {
          setGroups((prev) => prev.map((g) => (g.id === updated.id ? updated : g)));
        }}
      />

      {/* Create / Edit Group Channel Modal */}
      <ChannelModal
        open={channelModalState.open}
        mode={channelModalState.mode}
        channelType={channelModalState.type}
        initialChannel={channelModalState.channel}
        canDelete={
          channelModalState.type === "text"
            ? textChannels.length > 1
            : voiceChannels.length > 1
        }
        onClose={() => setChannelModalState((s) => ({ ...s, open: false }))}
        onSave={async (payload) => {
          if (!activeGroup) return;
          if (channelModalState.mode === "edit" && channelModalState.channel) {
            await updateGroupChannel(channelModalState.channel.id, {
              name: payload.name,
              icon: payload.icon,
              bitrate_kbps: payload.bitrate_kbps,
              user_limit: payload.user_limit,
            });
          } else {
            const created = await createGroupChannel(activeGroup.id, {
              ...payload,
              position:
                payload.type === "text" ? textChannels.length : voiceChannels.length,
            });
            if (created.type === "text") {
              setActiveTextChannelId(created.id);
              setMainView("chat");
            }
          }
          await reloadActiveGroupDetails(activeGroup);
        }}
        onDelete={async (channelId) => {
          if (!activeGroup) return;
          await deleteGroupChannel(channelId);
          await reloadActiveGroupDetails(activeGroup);
        }}
      />

      {/* Invite Friends Modal (Direct DM Invite Card + 6-char Code + Regenerate) */}
      <InviteFriendsModal
        open={inviteModalOpen}
        group={activeGroup}
        isOwner={Boolean(activeGroup && activeGroup.owner_id === profile.id)}
        friends={friends}
        members={groupMembers}
        onClose={() => setInviteModalOpen(false)}
        onInviteFriend={async (friend) => {
          if (!activeGroup) return;
          const inviteText = buildGroupInviteMessage(activeGroup.invite_code, activeGroup.name);
          await sendDmMessage(profile.id, friend.id, inviteText);
          setCallToast(`Einladung an ${friend.username} gesendet!`);
          window.setTimeout(() => setCallToast(null), 3000);
        }}
        onRegenerateCode={async () => {
          if (!activeGroup) return;
          const newCode = await regenerateGroupInviteCode(activeGroup.id);
          setGroups((prev) =>
            prev.map((g) => (g.id === activeGroup.id ? { ...g, invite_code: newCode } : g))
          );
        }}
      />

      {/* Screenshare Setup Modal (Source/Resolution, 60 FPS, Bitrate Dropdown) */}
      <ScreenshareSetupModal
        open={screenshareModalOpen}
        initialConfig={prefs.screenConfig}
        onClose={() => setScreenshareModalOpen(false)}
        onStart={handleStartScreenShare}
      />

      {/* Settings Modal (Audio/Sounds, Video/Background, Profile/Themes, OBS, Updates) */}
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        profile={profile}
        obsParticipants={obsParticipants}
        obsServerInfo={obsServerInfo}
        audioInputs={audioInputs}
        audioOutputs={audioOutputs}
        videoInputs={videoInputs}
        selectedMicId={prefs.micId}
        selectedOutputId={prefs.outputId}
        selectedCamId={prefs.camId}
        audioProcessing={prefs.audioProcessing}
        voiceGateThresholdDb={prefs.voiceGateThresholdDb}
        soundSettings={prefs.soundSettings}
        hotkeySettings={prefs.hotkeySettings}
        hotkeyError={hotkeyError}
        webcamQuality={prefs.webcamQuality}
        webcamBackground={prefs.webcamBackground}
        theme={prefs.theme}
        activeWebcamStream={selfParticipant?.webcamStream || null}
        appVersion={appVersion}
        hasUpdateAvailable={Boolean(availableUpdate)}
        availableUpdateVersion={availableUpdate?.version || null}
        checkingUpdate={checkingUpdate}
        updateCheckNote={updateCheckNote}
        onSelectMic={handleSelectMic}
        onSelectOutput={(outputId) => setPrefs((p) => ({ ...p, outputId }))}
        onSelectCam={handleSelectCam}
        onChangeAudioProcessing={handleChangeAudioProcessing}
        onChangeVoiceGateThreshold={handleChangeVoiceGateThreshold}
        onChangeSoundSettings={(soundSettings) =>
          setPrefs((p) => ({ ...p, soundSettings }))
        }
        onChangeHotkeySettings={(hotkeySettings) =>
          setPrefs((p) => ({ ...p, hotkeySettings }))
        }
        onChangeWebcamQuality={(webcamQuality) => {
          setPrefs((p) => ({ ...p, webcamQuality }));
          if (selfParticipant?.webcamStream) {
            manager.updateWebcamSettings(prefsRef.current.camId, webcamQuality).catch(() => {});
          }
        }}
        onChangeWebcamBackground={(webcamBackground) => {
          setPrefs((p) => ({ ...p, webcamBackground }));
          manager.updateWebcamBackground(webcamBackground).catch(() => {});
        }}
        onChangeTheme={(theme) => setPrefs((p) => ({ ...p, theme }))}
        onProfileUpdated={(updated) => setProfile(updated)}
        onCheckForUpdates={() => checkForUpdates(false)}
        onOpenUpdateModal={() => setUpdateDismissed(false)}
      />
    </div>
  );
}

export default App;

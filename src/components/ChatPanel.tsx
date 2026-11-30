import { useEffect, useMemo, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  AlertCircle,
  ExternalLink,
  File as FileIcon,
  FolderOpen,
  Hash,
  Paperclip,
  Phone,
  Pin,
  Play,
  Plus,
  Reply,
  Send,
  Smile,
  UploadCloud,
  UserPlus,
  Users,
  Video,
  Volume2,
  X,
} from "lucide-react";
import {
  P2PFileTransferItem,
  formatFileSize,
  isImageTransferFile,
  loadLocalImageAsBlobUrl,
  openTransferInFolder,
} from "../lib/p2pFileTransfer";
import { ChatMessage, PresenceStatus, Profile, formatHandle } from "../types/social";
import { Avatar } from "./Avatar";
import { EmojiPickerPopover, replaceEmojiShortcuts } from "./EmojiPickerPopover";

const QUICK_EMOJIS = ["👍", "😂", "❤️", "🔥"] as const;

interface ChatPanelProps {
  mode: "dm" | "group";
  title: string;
  subtitle?: string;
  channelIcon?: string | null;
  compact?: boolean;
  groupDescription?: string | null;
  groupAccentColor?: string | null;
  messages: ChatMessage[];
  transfers: P2PFileTransferItem[];
  loading: boolean;
  myUserId: string;
  dmFriend?: Profile;
  dmFriendStatus?: PresenceStatus;
  onSendMessage: (content: string, replyToId?: string | null) => Promise<void>;
  onToggleReaction: (messageId: string, emoji: string, alreadyReacted: boolean) => Promise<void>;
  onTogglePin?: (messageId: string, nextPinned: boolean) => Promise<void>;
  onJoinInviteCode?: (code: string) => Promise<void>;
  onOpenInviteFriends?: () => void;
  onSendFile: (file: File) => Promise<void>;
  onCallFriend?: (friend: Profile, withVideo?: boolean) => void;
  onJoinGroupVoice?: () => void;
  isInThisVoice?: boolean;
}

export function buildGroupInviteMessage(inviteCode: string, groupName: string): string {
  return `[TAFEL_INVITE:${inviteCode}:${groupName.replace(/\]/g, "")}]`;
}

function parseGroupInviteMessage(rawText: unknown): { code: string; groupName: string } | null {
  const text = typeof rawText === "string" ? rawText.trim() : "";
  const m = text.match(/^\[TAFEL_INVITE:([A-Z0-9]{4,16}):(.+)\]$/i);
  if (!m) return null;
  return { code: m[1].toUpperCase(), groupName: m[2].trim() };
}

function formatTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

function extractYouTubeIds(rawText: unknown): Array<{ url: string; videoId: string }> {
  const text = typeof rawText === "string" ? rawText : "";
  if (!text) return [];
  const regex =
    /(https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?[^\s]*v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})[^\s]*)/gi;
  const found: Array<{ url: string; videoId: string }> = [];
  const seen = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    const videoId = m[2];
    if (videoId && !seen.has(videoId)) {
      seen.add(videoId);
      found.push({ url: m[1], videoId });
    }
  }
  return found;
}

function extractImageUrls(rawText: unknown): string[] {
  const text = typeof rawText === "string" ? rawText : "";
  if (!text) return [];
  const urlRegex = /(https?:\/\/[^\s]+)/gi;
  const matches = text.match(urlRegex) || [];
  const results: string[] = [];
  const seen = new Set<string>();
  for (const raw of matches) {
    const clean = raw.replace(/[),.!?]+$/, "");
    if (seen.has(clean)) continue;
    const withoutQuery = clean.split("?")[0].split("#")[0].toLowerCase();
    const isDirectImgExt = /\.(gif|png|jpe?g|webp|bmp|avif)$/i.test(withoutQuery);
    const isKnownGifHost =
      /^https?:\/\/(media\d*\.giphy\.com|i\.giphy\.com|media\.tenor\.com|c\.tenor\.com|i\.imgur\.com)\//i.test(
        clean
      );
    if (isDirectImgExt || isKnownGifHost) {
      seen.add(clean);
      results.push(clean);
    }
  }
  return results;
}

function TransferInlineImage({
  transfer,
  compact,
  onOpenLightbox,
}: {
  transfer: P2PFileTransferItem;
  compact: boolean;
  onOpenLightbox: (url: string, name: string) => void;
}) {
  const [src, setSrc] = useState<string | null>(transfer.previewUrl || null);
  const triedFallbackRef = useRef(false);

  useEffect(() => {
    setSrc(transfer.previewUrl || null);
    triedFallbackRef.current = false;
  }, [transfer.previewUrl, transfer.id]);

  useEffect(() => {
    if (!src && transfer.localFullPath && !triedFallbackRef.current) {
      triedFallbackRef.current = true;
      loadLocalImageAsBlobUrl(transfer.localFullPath, transfer.fileName, transfer.mimeType).then(
        (blobUrl) => {
          if (blobUrl) setSrc(blobUrl);
        }
      );
    }
  }, [src, transfer.localFullPath, transfer.fileName, transfer.mimeType]);

  if (!src) return null;

  return (
    <button
      type="button"
      onClick={() => onOpenLightbox(src, transfer.fileName)}
      className="block overflow-hidden rounded-xl border border-white/10 bg-[#13161f] hover:border-indigo-400/70 hover:shadow-lg transition-all duration-150"
    >
      <img
        src={src}
        alt={transfer.fileName}
        onError={() => {
          if (!triedFallbackRef.current && transfer.localFullPath) {
            triedFallbackRef.current = true;
            loadLocalImageAsBlobUrl(
              transfer.localFullPath,
              transfer.fileName,
              transfer.mimeType
            ).then((blobUrl) => {
              if (blobUrl) setSrc(blobUrl);
            });
          }
        }}
        className={
          compact
            ? "max-h-48 max-w-full object-contain"
            : "max-h-80 max-w-md object-contain"
        }
      />
    </button>
  );
}

function openExternalLink(url: string): void {
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    openUrl(url).catch(() => window.open(url, "_blank", "noopener,noreferrer"));
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

function renderMessageText(rawText: unknown): React.ReactNode {
  const text = typeof rawText === "string" ? rawText : "";
  if (!text) return null;
  const urlRegex = /(https?:\/\/[^\s]+)/gi;
  const parts = text.split(urlRegex);
  return parts.map((part, idx) => {
    if (/^https?:\/\//i.test(part)) {
      return (
        <button
          key={idx}
          type="button"
          onClick={() => openExternalLink(part)}
          className="inline text-indigo-400 underline decoration-indigo-400/50 hover:text-indigo-300 break-all text-left"
        >
          {part}
        </button>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

type TimelineEntry =
  | { kind: "message"; ts: number; data: ChatMessage }
  | { kind: "transfer"; ts: number; data: P2PFileTransferItem };

export function ChatPanel({
  mode,
  title,
  subtitle,
  channelIcon,
  compact = false,
  groupDescription,
  groupAccentColor,
  messages,
  transfers,
  loading,
  myUserId,
  dmFriend,
  dmFriendStatus,
  onSendMessage,
  onToggleReaction,
  onTogglePin,
  onJoinInviteCode,
  onOpenInviteFriends,
  onSendFile,
  onCallFriend,
  onJoinGroupVoice,
  isInThisVoice = false,
}: ChatPanelProps) {
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [fileNotice, setFileNotice] = useState<string | null>(null);
  const [lightboxImage, setLightboxImage] = useState<{ url: string; name: string } | null>(null);
  const [inputEmojiOpen, setInputEmojiOpen] = useState(false);
  const [reactionPickerMsgId, setReactionPickerMsgId] = useState<string | null>(null);
  const [pinsOpen, setPinsOpen] = useState(false);
  const [joiningInviteCode, setJoiningInviteCode] = useState<string | null>(null);

  const pinnedMessages = useMemo(
    () => messages.filter((m) => Boolean(m.is_pinned)),
    [messages]
  );

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textInputRef = useRef<HTMLInputElement | null>(null);
  const dragCounterRef = useRef(0);

  const messageById = useMemo(() => {
    const map = new Map<string, ChatMessage>();
    for (const m of messages) map.set(m.id, m);
    return map;
  }, [messages]);

  const timeline = useMemo<TimelineEntry[]>(() => {
    const entries: TimelineEntry[] = [];
    for (const m of messages) {
      entries.push({ kind: "message", ts: Date.parse(m.created_at) || 0, data: m });
    }
    for (const t of transfers) {
      entries.push({ kind: "transfer", ts: Date.parse(t.createdAt) || 0, data: t });
    }
    entries.sort((a, b) => a.ts - b.ts);
    return entries;
  }, [messages, transfers]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [timeline.length, title]);

  useEffect(() => {
    setReplyingTo(null);
    setFileNotice(null);
    setInputEmojiOpen(false);
    setReactionPickerMsgId(null);
  }, [title]);

  const triggerFileUpload = async (file: File) => {
    setFileNotice(null);
    try {
      await onSendFile(file);
    } catch (err) {
      setFileNotice(err instanceof Error ? err.message : "Datei konnte nicht gesendet werden.");
      window.setTimeout(() => setFileNotice(null), 5000);
    }
  };

  const insertEmojiAtCursor = (emoji: string) => {
    const input = textInputRef.current;
    if (!input) {
      setDraft((prev) => prev + emoji);
      return;
    }
    const start = input.selectionStart ?? draft.length;
    const end = input.selectionEnd ?? draft.length;
    const next = draft.slice(0, start) + emoji + draft.slice(end);
    setDraft(next);
    window.requestAnimationFrame(() => {
      input.focus();
      const pos = start + emoji.length;
      input.setSelectionRange(pos, pos);
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = draft.trim();
    if (!raw || sending) return;
    const text = replaceEmojiShortcuts(raw);
    setSending(true);
    setDraft("");
    setInputEmojiOpen(false);
    const replyId = replyingTo?.id || null;
    setReplyingTo(null);
    try {
      await onSendMessage(text, replyId);
    } catch {
      setDraft(raw);
    } finally {
      setSending(false);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.kind === "file") {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          const namedFile =
            file.name && file.name !== "image.png"
              ? file
              : new File([file], `screenshot-${Date.now()}.png`, { type: file.type || "image/png" });
          triggerFileUpload(namedFile);
          return;
        }
      }
    }
  };

  const handleDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    if (e.dataTransfer?.types?.includes("Files")) {
      setDragActive(true);
    }
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = "copy";
    }
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setDragActive(false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = 0;
    setDragActive(false);
    const files = Array.from(e.dataTransfer?.files || []);
    for (const f of files) {
      triggerFileUpload(f);
    }
  };

  return (
    <div
      className={`relative flex flex-1 flex-col min-h-0 ${compact ? "bg-transparent" : "bg-[#0d0f14]"}`}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onClick={() => {
        if (inputEmojiOpen) setInputEmojiOpen(false);
        if (reactionPickerMsgId) setReactionPickerMsgId(null);
      }}
    >
      {/* Drag & Drop Overlay */}
      {dragActive && (
        <div className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center gap-2 border-2 border-dashed border-indigo-400 bg-indigo-950/80 backdrop-blur-xs p-4 text-center">
          <UploadCloud className="h-9 w-9 text-indigo-300" />
          <div className="text-xs sm:text-sm font-semibold text-white">
            Datei hier ablegen zum P2P-Senden (bis 500 MB)
          </div>
          <div className="text-[11px] text-indigo-200/80">
            0 % Server-Storage · Direktverbindung zu Online-Teilnehmern
          </div>
        </div>
      )}

      {/* Full Chat Header (omitted in compact In-Call Drawer mode) */}
      {!compact && (
        <header className="relative flex h-14 shrink-0 items-center justify-between border-b border-white/[0.07] bg-[#11141c] px-5">
          <div className="flex items-center gap-2.5 min-w-0">
            {mode === "group" ? (
              channelIcon ? (
                <span className="text-lg shrink-0">{channelIcon}</span>
              ) : (
                <Hash
                  className="h-5 w-5 shrink-0"
                  style={{ color: groupAccentColor || "#a1a1aa" }}
                />
              )
            ) : dmFriend ? (
              <div className="relative">
                <Avatar
                  name={dmFriend.username}
                  color={dmFriend.avatar_color}
                  imageUrl={dmFriend.avatar_url}
                  sizeClass="h-8 w-8"
                  textClass="text-xs"
                />
                <span
                  className={`absolute -right-0.5 -bottom-0.5 h-3 w-3 rounded-full border-2 border-[#11141c] ${
                    dmFriendStatus === "in-call"
                      ? "bg-indigo-400"
                      : dmFriendStatus === "online"
                        ? "bg-emerald-400"
                        : dmFriendStatus === "away"
                          ? "bg-amber-400"
                          : dmFriendStatus === "dnd"
                            ? "bg-rose-500"
                            : "bg-zinc-600"
                  }`}
                />
              </div>
            ) : null}

            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold text-white">{title}</h2>
              {subtitle && <p className="truncate text-[11px] text-zinc-400">{subtitle}</p>}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Pinned Messages Button + Popover */}
            <div className="relative" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => setPinsOpen((v) => !v)}
                title="Angepinnte Nachrichten anzeigen"
                className={`relative inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  pinsOpen || pinnedMessages.length > 0
                    ? "border-amber-500/35 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25"
                    : "border-white/10 bg-white/[0.05] text-zinc-300 hover:bg-white/10"
                }`}
              >
                <Pin className="h-3.5 w-3.5" />
                {pinnedMessages.length > 0 && (
                  <span className="font-mono text-[11px] font-bold">{pinnedMessages.length}</span>
                )}
              </button>

              {pinsOpen && (
                <div className="absolute right-0 top-11 z-50 w-80 rounded-2xl border border-white/10 bg-[#151924] p-3.5 shadow-2xl">
                  <div className="flex items-center justify-between border-b border-white/[0.07] pb-2">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-white">
                      <Pin className="h-3.5 w-3.5 text-amber-400" />
                      Angepinnte Nachrichten ({pinnedMessages.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => setPinsOpen(false)}
                      className="rounded p-0.5 text-zinc-400 hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="mt-2.5 max-h-64 space-y-2 overflow-y-auto">
                    {pinnedMessages.length === 0 ? (
                      <div className="py-6 text-center text-xs text-zinc-500">
                        Noch keine Nachrichten angepinnt.
                      </div>
                    ) : (
                      pinnedMessages.map((pm) => (
                        <div
                          key={`pin-${pm.id}`}
                          className="rounded-xl border border-white/[0.07] bg-[#0d0f14] p-2.5 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-zinc-100">
                              {pm.sender?.username || "Teilnehmer"}
                            </span>
                            {onTogglePin && (
                              <button
                                type="button"
                                onClick={() => onTogglePin(pm.id, false)}
                                className="text-[10px] text-rose-400 hover:text-rose-300"
                              >
                                Lösen
                              </button>
                            )}
                          </div>
                          <p className="mt-1 whitespace-pre-wrap break-words text-zinc-300">
                            {pm.content}
                          </p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {mode === "group" && onOpenInviteFriends && (
              <button
                type="button"
                onClick={onOpenInviteFriends}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 transition-colors"
              >
                <UserPlus className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Freunde einladen</span>
              </button>
            )}

            {mode === "dm" && dmFriend && onCallFriend && (
              <>
                <button
                  type="button"
                  onClick={() => onCallFriend(dmFriend, false)}
                  disabled={dmFriendStatus === "offline"}
                  title={
                    dmFriendStatus === "offline"
                      ? "Freund ist offline"
                      : `${formatHandle(dmFriend)} anrufen (Audio)`
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  <Phone className="h-3.5 w-3.5" />
                  <span>Anrufen</span>
                </button>
                <button
                  type="button"
                  onClick={() => onCallFriend(dmFriend, true)}
                  disabled={dmFriendStatus === "offline"}
                  title={
                    dmFriendStatus === "offline"
                      ? "Freund ist offline"
                      : `${formatHandle(dmFriend)} per Video anrufen`
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-500/15 border border-indigo-500/30 px-3 py-1.5 text-xs font-semibold text-indigo-300 hover:bg-indigo-500/25 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  <Video className="h-3.5 w-3.5" />
                  <span>Video</span>
                </button>
              </>
            )}

            {mode === "group" && onJoinGroupVoice && (
              <button
                type="button"
                onClick={onJoinGroupVoice}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${
                  isInThisVoice
                    ? "bg-emerald-500/20 border border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/30"
                    : "bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 hover:bg-indigo-500/25"
                }`}
              >
                <Volume2 className="h-3.5 w-3.5" />
                <span>{isInThisVoice ? "Zum Sprachkanal" : "Voice beitreten"}</span>
              </button>
            )}
          </div>
        </header>
      )}

      {/* Group Description / Welcome Banner */}
      {!compact && mode === "group" && groupDescription && (
        <div
          className="shrink-0 border-b border-white/[0.06] px-5 py-2 text-xs text-zinc-200"
          style={{
            backgroundColor: groupAccentColor ? `${groupAccentColor}18` : "rgba(99,102,241,0.08)",
            borderLeft: `3px solid ${groupAccentColor || "#6366f1"}`,
          }}
        >
          {groupDescription}
        </div>
      )}

      {/* P2P File Notice (e.g. recipient offline) */}
      {fileNotice && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="h-4 w-4 shrink-0 text-amber-400" />
            <span className="truncate">{fileNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setFileNotice(null)}
            className="text-amber-300 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Message & P2P Transfer Timeline */}
      <div className={`flex-1 overflow-y-auto space-y-3 ${compact ? "px-3 py-3" : "px-5 py-4"}`}>
        {loading && timeline.length === 0 ? (
          <div className="py-8 text-center text-xs text-zinc-500">Lade Nachrichten…</div>
        ) : timeline.length === 0 ? (
          <div className="py-10 text-center">
            <p className="text-xs sm:text-sm font-medium text-zinc-300">Noch keine Nachrichten</p>
            <p className="mt-1 text-[11px] text-zinc-500">
              Schreibe eine Nachricht oder ziehe eine Datei zum P2P-Senden hierher.
            </p>
          </div>
        ) : (
          timeline.map((entry) => {
            if (entry.kind === "transfer") {
              const t = entry.data;
              const isImage =
                isImageTransferFile(t.fileName, t.mimeType) &&
                Boolean(t.previewUrl || t.localFullPath);
              return (
                <div key={`tx-${t.id}`} className="flex items-start gap-2.5">
                  <Avatar
                    name={t.senderName}
                    color={t.senderColor}
                    imageUrl={t.senderAvatarUrl}
                    sizeClass={compact ? "h-7 w-7 mt-0.5" : "h-9 w-9 mt-0.5"}
                    textClass={compact ? "text-[10px]" : "text-xs"}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-xs font-semibold text-zinc-100">{t.senderName}</span>
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-300">
                        P2P
                      </span>
                      <span className="text-[10px] text-zinc-500">{formatTime(t.createdAt)}</span>
                    </div>

                    {isImage && t.status === "completed" ? (
                      <div className="mt-1.5 space-y-1">
                        <TransferInlineImage
                          transfer={t}
                          compact={compact}
                          onOpenLightbox={(url, name) => setLightboxImage({ url, name })}
                        />
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-zinc-400">
                          <span className="truncate max-w-[180px]">{t.fileName}</span>
                          <span>· {formatFileSize(t.fileSize)}</span>
                          {t.localFullPath && (
                            <button
                              type="button"
                              onClick={() => openTransferInFolder(t.localFullPath)}
                              className="inline-flex items-center gap-1 text-indigo-400 hover:text-indigo-300"
                            >
                              <FolderOpen className="h-3 w-3" />
                              <span>Im Ordner öffnen</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="mt-1.5 max-w-sm rounded-xl border border-white/10 bg-[#13161f] p-2.5">
                        <div className="flex items-center gap-2.5">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-500/15 text-indigo-400">
                            <FileIcon className="h-4 w-4" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-xs font-semibold text-white">
                              {t.fileName}
                            </div>
                            <div className="text-[10px] text-zinc-400">
                              {formatFileSize(t.fileSize)} ·{" "}
                              {t.status === "transferring"
                                ? `${t.direction === "sent" ? "Sendet" : "Empfängt"} (${t.progressPct} %)`
                                : t.status === "completed"
                                  ? "Lokal gespeichert"
                                  : t.errorMessage || "Fehler"}
                            </div>
                          </div>
                          {t.status === "completed" && t.localFullPath && (
                            <button
                              type="button"
                              onClick={() => openTransferInFolder(t.localFullPath)}
                              title="Im Ordner öffnen"
                              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/10 bg-white/[0.06] px-2 py-1 text-[10px] font-medium text-zinc-200 hover:bg-white/15"
                            >
                              <FolderOpen className="h-3 w-3" />
                              <span>Ordner</span>
                            </button>
                          )}
                        </div>

                        {t.status === "transferring" && (
                          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                            <div
                              className="h-full bg-indigo-500 transition-all duration-150"
                              style={{ width: `${t.progressPct}%` }}
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            }

            const m = entry.data;
            const isOwn = m.sender_id === myUserId;
            const senderName = m.sender ? m.sender.username : isOwn ? "Du" : "Teilnehmer";
            const senderColor = m.sender?.avatar_color || "#6366f1";
            const repliedMsg = m.reply_to_id ? messageById.get(m.reply_to_id) : null;
            const ytLinks = extractYouTubeIds(m.content);
            const imageLinks = extractImageUrls(m.content);

            const reactionGroups = new Map<string, { count: number; mine: boolean }>();
            for (const r of m.reactions || []) {
              const cur = reactionGroups.get(r.emoji) || { count: 0, mine: false };
              cur.count += 1;
              if (r.user_id === myUserId) cur.mine = true;
              reactionGroups.set(r.emoji, cur);
            }

            return (
              <div
                key={m.id}
                className="group relative flex items-start gap-2.5 rounded-xl px-2 py-1 -mx-2 hover:bg-white/[0.025] transition-colors"
              >
                {/* Hover Action Bar (Quick Emojis + Full Picker + Reply) */}
                <div
                  className={`absolute right-1 -top-3 z-20 flex items-center gap-0.5 rounded-xl border border-white/10 bg-[#151924] p-1 shadow-lg transition-opacity ${
                    reactionPickerMsgId === m.id
                      ? "opacity-100 pointer-events-auto"
                      : "pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100"
                  }`}
                  onClick={(e) => e.stopPropagation()}
                >
                  {QUICK_EMOJIS.map((emoji) => {
                    const already = reactionGroups.get(emoji)?.mine || false;
                    return (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => onToggleReaction(m.id, emoji, already)}
                        title={`Mit ${emoji} reagieren`}
                        className={`flex h-6 w-6 items-center justify-center rounded-lg text-xs hover:bg-white/10 ${
                          already ? "bg-indigo-500/25" : ""
                        }`}
                      >
                        {emoji}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() =>
                      setReactionPickerMsgId((cur) => (cur === m.id ? null : m.id))
                    }
                    title="Weitere Emojis"
                    className="flex h-6 w-6 items-center justify-center rounded-lg text-zinc-300 hover:bg-white/10 hover:text-white"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                  <div className="mx-0.5 h-4 w-px bg-white/10" />
                  <button
                    type="button"
                    onClick={() => setReplyingTo(m)}
                    title="Antworten"
                    className="flex h-6 items-center gap-1 rounded-lg px-1.5 text-[11px] font-medium text-zinc-300 hover:bg-white/10 hover:text-white"
                  >
                    <Reply className="h-3.5 w-3.5" />
                  </button>
                  {onTogglePin && (
                    <button
                      type="button"
                      onClick={() => onTogglePin(m.id, !m.is_pinned)}
                      title={m.is_pinned ? "Nachricht lösen" : "Nachricht anpinnen"}
                      className={`flex h-6 w-6 items-center justify-center rounded-lg hover:bg-white/10 ${
                        m.is_pinned ? "text-amber-400" : "text-zinc-300 hover:text-white"
                      }`}
                    >
                      <Pin className="h-3.5 w-3.5" />
                    </button>
                  )}

                  {reactionPickerMsgId === m.id && (
                    <EmojiPickerPopover
                      align="right"
                      position="bottom"
                      onClose={() => setReactionPickerMsgId(null)}
                      onSelect={(emoji) => {
                        const already = reactionGroups.get(emoji)?.mine || false;
                        setReactionPickerMsgId(null);
                        onToggleReaction(m.id, emoji, already);
                      }}
                    />
                  )}
                </div>

                <Avatar
                  name={senderName}
                  color={senderColor}
                  imageUrl={m.sender?.avatar_url}
                  sizeClass={compact ? "h-7 w-7 mt-0.5" : "h-9 w-9 mt-0.5"}
                  textClass={compact ? "text-[10px]" : "text-xs"}
                />
                <div className="min-w-0 flex-1">
                  {repliedMsg && (
                    <div className="mb-1 flex items-center gap-1.5 border-l-2 border-indigo-400/70 pl-2 text-[11px] text-zinc-400">
                      <Reply className="h-3 w-3 shrink-0 text-indigo-400" />
                      <span className="font-semibold text-zinc-300">
                        {repliedMsg.sender?.username || "Nachricht"}:
                      </span>
                      <span className="truncate">{repliedMsg.content}</span>
                    </div>
                  )}

                  <div className="flex items-baseline gap-1.5">
                    <span className="truncate text-xs font-semibold text-zinc-100">
                      {senderName}
                    </span>
                    {!compact && m.sender?.tag && (
                      <span className="font-mono text-[10px] text-zinc-500">#{m.sender.tag}</span>
                    )}
                    <span className="text-[10px] text-zinc-500">{formatTime(m.created_at)}</span>
                    {m.is_pinned && (
                      <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.2 text-[9px] font-semibold text-amber-300">
                        <Pin className="h-2.5 w-2.5" />
                        Angepinnt
                      </span>
                    )}
                  </div>

                  {(() => {
                    const inviteCard = parseGroupInviteMessage(m.content);
                    if (inviteCard) {
                      return (
                        <div className="mt-1.5 max-w-xs rounded-2xl border border-indigo-500/35 bg-indigo-500/[0.08] p-3.5 space-y-2.5">
                          <div className="flex items-center gap-2.5">
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-500/20 text-indigo-300">
                              <Users className="h-5 w-5" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-[10px] font-semibold uppercase tracking-wider text-indigo-300">
                                Gruppen-Einladung
                              </div>
                              <div className="truncate text-sm font-bold text-white">
                                {inviteCard.groupName}
                              </div>
                            </div>
                          </div>
                          {onJoinInviteCode && (
                            <button
                              type="button"
                              disabled={joiningInviteCode === inviteCard.code}
                              onClick={async () => {
                                setJoiningInviteCode(inviteCard.code);
                                try {
                                  await onJoinInviteCode(inviteCard.code);
                                } finally {
                                  setJoiningInviteCode(null);
                                }
                              }}
                              className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-400 disabled:opacity-50 transition-colors"
                            >
                              <UserPlus className="h-3.5 w-3.5" />
                              <span>
                                {joiningInviteCode === inviteCard.code
                                  ? "Trete bei…"
                                  : "Gruppe beitreten"}
                              </span>
                            </button>
                          )}
                        </div>
                      );
                    }

                    return (
                      <p
                        className={`mt-0.5 whitespace-pre-wrap break-words leading-relaxed text-zinc-200 ${
                          compact ? "text-xs" : "text-sm"
                        }`}
                      >
                        {renderMessageText(m.content)}
                      </p>
                    );
                  })()}

                  {/* Direct Image / GIF / Meme URL Previews */}
                  {imageLinks.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {imageLinks.map((imgUrl) => (
                        <button
                          key={imgUrl}
                          type="button"
                          onClick={() => setLightboxImage({ url: imgUrl, name: imgUrl })}
                          className="block overflow-hidden rounded-xl border border-white/10 bg-[#13161f] hover:border-indigo-400/70 hover:shadow-lg transition-all duration-150"
                        >
                          <img
                            src={imgUrl}
                            alt="Bild-Vorschau"
                            loading="lazy"
                            onError={(e) => {
                              (e.currentTarget.parentElement as HTMLElement).style.display = "none";
                            }}
                            className={
                              compact
                                ? "max-h-48 max-w-full object-contain"
                                : "max-h-80 max-w-md object-contain"
                            }
                          />
                        </button>
                      ))}
                    </div>
                  )}

                  {/* YouTube Link Previews */}
                  {ytLinks.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {ytLinks.map((yt) => (
                        <button
                          key={yt.videoId}
                          type="button"
                          onClick={() => openExternalLink(yt.url)}
                          className={`group/yt flex flex-col overflow-hidden rounded-xl border border-white/10 bg-[#13161f] text-left hover:border-rose-500/50 transition-colors ${
                            compact ? "w-full max-w-[230px]" : "w-72"
                          }`}
                        >
                          <div className="relative aspect-video w-full bg-black">
                            <img
                              src={`https://i.ytimg.com/vi/${yt.videoId}/hqdefault.jpg`}
                              alt="YouTube Vorschau"
                              onError={(e) => {
                                (e.currentTarget as HTMLImageElement).style.display = "none";
                              }}
                              className="h-full w-full object-cover opacity-90 group-hover/yt:opacity-100 transition-opacity"
                            />
                            <div className="absolute inset-0 flex items-center justify-center">
                              <div className="flex h-9 w-9 items-center justify-center rounded-full bg-rose-600/90 text-white shadow-lg">
                                <Play className="h-4 w-4 fill-current ml-0.5" />
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px]">
                            <span className="truncate font-medium text-zinc-200">
                              YouTube-Video öffnen
                            </span>
                            <ExternalLink className="h-3 w-3 shrink-0 text-zinc-400" />
                          </div>
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Reaction Pills */}
                  {reactionGroups.size > 0 && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-1">
                      {Array.from(reactionGroups.entries()).map(([emoji, info]) => (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => onToggleReaction(m.id, emoji, info.mine)}
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs transition-colors ${
                            info.mine
                              ? "border-indigo-500/60 bg-indigo-500/20 text-indigo-100"
                              : "border-white/10 bg-white/[0.04] text-zinc-300 hover:bg-white/10"
                          }`}
                        >
                          <span>{emoji}</span>
                          <span className="font-mono text-[10px]">{info.count}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Message Input + Reply Banner + File Picker + Emoji Picker */}
      <form
        onSubmit={handleSubmit}
        className={`relative shrink-0 border-t border-white/[0.07] space-y-2 ${
          compact ? "p-2.5" : "bg-[#11141c] p-3.5"
        }`}
      >
        {replyingTo && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-1.5 text-xs">
            <div className="flex items-center gap-1.5 min-w-0">
              <Reply className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
              <span className="font-semibold text-indigo-200 shrink-0">
                {replyingTo.sender?.username || "Antwort"}:
              </span>
              <span className="truncate text-zinc-300">{replyingTo.content}</span>
            </div>
            <button
              type="button"
              onClick={() => setReplyingTo(null)}
              className="rounded p-0.5 text-zinc-400 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <div
          className={`relative flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#0d0f14] focus-within:border-indigo-500 ${
            compact ? "px-2 py-1.5" : "px-3 py-2"
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) triggerFileUpload(f);
              e.target.value = "";
            }}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="Datei per P2P senden (bis 500 MB) · Oder Strg+V / Drag & Drop"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/10 hover:text-white transition-colors"
          >
            <Paperclip className="h-4 w-4" />
          </button>

          <input
            ref={textInputRef}
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onPaste={handlePaste}
            placeholder={
              compact
                ? "Nachricht / Strg+V…"
                : `Nachricht an ${mode === "group" ? `#${title}` : title} senden (oder Strg+V)…`
            }
            maxLength={2000}
            className={`flex-1 min-w-0 bg-transparent text-white placeholder:text-zinc-500 focus:outline-none ${
              compact ? "text-xs" : "text-sm"
            }`}
          />

          <div className="relative" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setInputEmojiOpen((v) => !v)}
              title="Emoji einfügen"
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors ${
                inputEmojiOpen
                  ? "bg-indigo-500/25 text-indigo-300"
                  : "text-zinc-400 hover:bg-white/10 hover:text-white"
              }`}
            >
              <Smile className="h-4 w-4" />
            </button>

            {inputEmojiOpen && (
              <EmojiPickerPopover
                align="right"
                position="top"
                onClose={() => setInputEmojiOpen(false)}
                onSelect={(emoji) => {
                  insertEmojiAtCursor(emoji);
                  setInputEmojiOpen(false);
                }}
              />
            )}
          </div>

          <button
            type="submit"
            disabled={!draft.trim() || sending}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-500 text-white hover:bg-indigo-400 disabled:opacity-40 transition-colors"
          >
            <Send className="h-3.5 w-3.5" />
          </button>
        </div>
      </form>

      {/* Image Lightbox Modal */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/85 backdrop-blur-sm p-6"
          onClick={() => setLightboxImage(null)}
        >
          <div className="relative max-h-[90vh] max-w-[90vw]" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setLightboxImage(null)}
              className="absolute -right-3 -top-3 flex h-8 w-8 items-center justify-center rounded-full bg-zinc-900 border border-white/15 text-white hover:bg-rose-500"
            >
              <X className="h-4 w-4" />
            </button>
            <img
              src={lightboxImage.url}
              alt={lightboxImage.name}
              className="max-h-[85vh] max-w-[85vw] rounded-2xl border border-white/15 object-contain shadow-2xl"
            />
            <div className="mt-2 text-center text-xs text-zinc-300">{lightboxImage.name}</div>
          </div>
        </div>
      )}
    </div>
  );
}

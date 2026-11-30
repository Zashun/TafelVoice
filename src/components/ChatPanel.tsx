import { useEffect, useRef, useState } from "react";
import { Hash, Phone, Send, Video, Volume2 } from "lucide-react";
import { ChatMessage, Profile, PresenceStatus, formatHandle } from "../types/social";
import { Avatar } from "./Avatar";

interface ChatPanelProps {
  mode: "dm" | "group";
  title: string;
  subtitle?: string;
  groupDescription?: string | null;
  groupAccentColor?: string | null;
  messages: ChatMessage[];
  loading: boolean;
  myUserId: string;
  dmFriend?: Profile;
  dmFriendStatus?: PresenceStatus;
  onSendMessage: (content: string) => Promise<void>;
  onCallFriend?: (friend: Profile, withVideo?: boolean) => void;
  onJoinGroupVoice?: () => void;
  isInThisVoice?: boolean;
}

function formatTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

export function ChatPanel({
  mode,
  title,
  subtitle,
  groupDescription,
  groupAccentColor,
  messages,
  loading,
  myUserId,
  dmFriend,
  dmFriendStatus,
  onSendMessage,
  onCallFriend,
  onJoinGroupVoice,
  isInThisVoice = false,
}: ChatPanelProps) {
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, title]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setDraft("");
    try {
      await onSendMessage(text);
    } catch {
      setDraft(text);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex flex-1 flex-col min-h-0 bg-[#0d0f14]">
      {/* Chat Header */}
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-white/[0.07] bg-[#11141c] px-5">
        <div className="flex items-center gap-2.5 min-w-0">
          {mode === "group" ? (
            <Hash
              className="h-5 w-5 shrink-0"
              style={{ color: groupAccentColor || "#a1a1aa" }}
            />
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

      {/* Group Description / Welcome Banner */}
      {mode === "group" && groupDescription && (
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

      {/* Message List */}
      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
        {loading ? (
          <div className="py-8 text-center text-xs text-zinc-500">Lade Nachrichten…</div>
        ) : messages.length === 0 ? (
          <div className="py-12 text-center">
            <p className="text-sm font-medium text-zinc-300">Noch keine Nachrichten</p>
            <p className="mt-1 text-xs text-zinc-500">
              Schreibe die erste Nachricht in {mode === "group" ? `#${title}` : title}.
            </p>
          </div>
        ) : (
          messages.map((m) => {
            const isOwn = m.sender_id === myUserId;
            const senderName = m.sender ? m.sender.username : isOwn ? "Du" : "Teilnehmer";
            const senderColor = m.sender?.avatar_color || "#6366f1";

            return (
              <div key={m.id} className="group flex items-start gap-3">
                <Avatar
                  name={senderName}
                  color={senderColor}
                  imageUrl={m.sender?.avatar_url}
                  sizeClass="h-9 w-9 mt-0.5"
                  textClass="text-xs"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <span className="text-xs font-semibold text-zinc-100">{senderName}</span>
                    {m.sender?.tag && (
                      <span className="font-mono text-[10px] text-zinc-500">#{m.sender.tag}</span>
                    )}
                    <span className="text-[10px] text-zinc-500">{formatTime(m.created_at)}</span>
                  </div>
                  <p className="mt-0.5 whitespace-pre-wrap break-words text-sm leading-relaxed text-zinc-200">
                    {m.content}
                  </p>
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Message Input */}
      <form
        onSubmit={handleSubmit}
        className="shrink-0 border-t border-white/[0.07] bg-[#11141c] p-3.5"
      >
        <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-[#0d0f14] px-3 py-2 focus-within:border-indigo-500">
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={`Nachricht an ${mode === "group" ? `#${title}` : title} senden…`}
            maxLength={2000}
            className="flex-1 bg-transparent text-sm text-white placeholder:text-zinc-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!draft.trim() || sending}
            className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-500 text-white hover:bg-indigo-400 disabled:opacity-40 transition-colors"
          >
            <Send className="h-3.5 w-3.5" />
          </button>
        </div>
      </form>
    </div>
  );
}

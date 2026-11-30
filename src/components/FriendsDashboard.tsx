import { useState } from "react";
import {
  Check,
  Loader2,
  MessageSquare,
  Phone,
  Trash2,
  UserPlus,
  Users,
  Video,
  X,
} from "lucide-react";
import {
  FriendItem,
  PresenceStatus,
  Profile,
  UserPresence,
  formatHandle,
} from "../types/social";
import { Avatar } from "./Avatar";

interface FriendsDashboardProps {
  friends: FriendItem[];
  presenceMap: Map<string, UserPresence>;
  onAddFriend: (handle: string) => Promise<void>;
  onAcceptRequest: (friendshipId: string) => Promise<void>;
  onDeleteFriendship: (friendshipId: string) => Promise<void>;
  onOpenDm: (friend: Profile) => void;
  onCallFriend: (friend: Profile, withVideo?: boolean) => void;
}

export function FriendsDashboard({
  friends,
  presenceMap,
  onAddFriend,
  onAcceptRequest,
  onDeleteFriendship,
  onOpenDm,
  onCallFriend,
}: FriendsDashboardProps) {
  const [filter, setFilter] = useState<"online" | "all" | "pending">("online");
  const [handleInput, setHandleInput] = useState("");
  const [adding, setAdding] = useState(false);
  const [addMessage, setAddMessage] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const accepted = friends.filter((f) => f.status === "accepted");
  const pending = friends.filter((f) => f.status === "pending");
  const incomingCount = pending.filter((f) => f.direction === "incoming").length;

  const getStatus = (userId: string): PresenceStatus => {
    const p = presenceMap.get(userId);
    if (!p) return "offline";
    return p.status;
  };

  const onlineAccepted = accepted.filter((f) => getStatus(f.profile.id) !== "offline");

  const visibleList =
    filter === "online" ? onlineAccepted : filter === "all" ? accepted : pending;

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!handleInput.trim() || adding) return;
    setAdding(true);
    setAddMessage(null);
    try {
      await onAddFriend(handleInput.trim());
      setAddMessage({
        kind: "ok",
        text: `Freundschaftsanfrage an ${handleInput.trim()} gesendet!`,
      });
      setHandleInput("");
    } catch (err) {
      setAddMessage({
        kind: "err",
        text: err instanceof Error ? err.message : "Anfrage fehlgeschlagen.",
      });
    } finally {
      setAdding(false);
    }
  };

  return (
    <div className="flex flex-1 flex-col min-h-0 bg-[#0d0f14]">
      {/* Header */}
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-white/[0.07] bg-[#11141c] px-5">
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Users className="h-4.5 w-4.5 text-indigo-400" />
            <span>Freunde</span>
          </div>

          <div className="h-5 w-px bg-white/10" />

          <div className="flex items-center gap-1.5">
            {(
              [
                { id: "online", label: `Online (${onlineAccepted.length})` },
                { id: "all", label: `Alle (${accepted.length})` },
                { id: "pending", label: `Ausstehend (${pending.length})`, badge: incomingCount },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                  filter === tab.id
                    ? "bg-indigo-500/20 text-indigo-200"
                    : "text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-200"
                }`}
              >
                <span>{tab.label}</span>
                {"badge" in tab && tab.badge > 0 && (
                  <span className="rounded-full bg-rose-500 px-1.5 py-0.2 text-[10px] font-bold text-white">
                    {tab.badge}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto p-5 space-y-5">
        {/* Add Friend by Name#Tag */}
        <form
          onSubmit={handleAddSubmit}
          className="rounded-2xl border border-white/[0.07] bg-[#13161f] p-4"
        >
          <div className="flex items-center gap-2 text-xs font-semibold text-white">
            <UserPlus className="h-4 w-4 text-indigo-400" />
            <span>Freund per Name#Tag hinzufügen</span>
          </div>
          <p className="mt-0.5 text-[11px] text-zinc-400">
            Gib den vollständigen Namen inklusive 4-stelligem Tag ein (z. B.{" "}
            <span className="font-mono text-zinc-300">Basti#4821</span>).
          </p>

          <div className="mt-3 flex gap-2">
            <input
              type="text"
              value={handleInput}
              onChange={(e) => setHandleInput(e.target.value)}
              placeholder="Name#1234"
              className="flex-1 rounded-xl border border-white/10 bg-[#0d0f14] px-3.5 py-2 text-sm text-white placeholder:text-zinc-600 focus:border-indigo-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!handleInput.trim() || adding}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-500 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-50 transition-colors"
            >
              {adding ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <span>Senden</span>}
            </button>
          </div>

          {addMessage && (
            <p
              className={`mt-2 text-xs ${
                addMessage.kind === "ok" ? "text-emerald-400" : "text-rose-400"
              }`}
            >
              {addMessage.text}
            </p>
          )}
        </form>

        {/* Friends / Requests List */}
        <div className="space-y-2">
          {visibleList.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/10 py-12 text-center text-xs text-zinc-500">
              {filter === "online"
                ? "Gerade ist kein Freund online."
                : filter === "pending"
                  ? "Keine offenen Freundschaftsanfragen."
                  : "Noch keine Freunde hinzugefügt. Füge jemanden oben über Name#Tag hinzu!"}
            </div>
          ) : (
            visibleList.map((item) => {
              const status = getStatus(item.profile.id);
              const presence = presenceMap.get(item.profile.id);
              const isOnline = status !== "offline";

              return (
                <div
                  key={item.friendshipId}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-white/[0.06] bg-[#13161f]/80 px-4 py-3 hover:border-white/15 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="relative">
                      <Avatar
                        name={item.profile.username}
                        color={item.profile.avatar_color}
                        imageUrl={item.profile.avatar_url}
                        sizeClass="h-10 w-10"
                        textClass="text-xs"
                      />
                      <span
                        className={`absolute -right-0.5 -bottom-0.5 h-3.5 w-3.5 rounded-full border-2 border-[#13161f] ${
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

                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-sm font-semibold text-white">
                          {item.profile.username}
                        </span>
                        <span className="font-mono text-xs text-zinc-500">
                          #{item.profile.tag}
                        </span>
                      </div>
                      <div className="truncate text-[11px] text-zinc-400">
                        {item.status === "pending"
                          ? item.direction === "incoming"
                            ? "Eingehende Freundschaftsanfrage"
                            : "Ausgehende Anfrage (wartet…)"
                          : status === "in-call"
                            ? `Im Call${presence?.activeVoiceChannelLabel ? ` · ${presence.activeVoiceChannelLabel}` : ""}`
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
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {item.status === "pending" ? (
                      <>
                        {item.direction === "incoming" && (
                          <button
                            type="button"
                            onClick={() => onAcceptRequest(item.friendshipId)}
                            title="Annehmen"
                            className="inline-flex items-center gap-1 rounded-xl bg-emerald-500/20 border border-emerald-500/35 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/30 transition-colors"
                          >
                            <Check className="h-3.5 w-3.5" />
                            <span>Annehmen</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onDeleteFriendship(item.friendshipId)}
                          title="Ablehnen / Abbrechen"
                          className="rounded-xl bg-rose-500/15 border border-rose-500/30 p-2 text-rose-300 hover:bg-rose-500/25 transition-colors"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => onOpenDm(item.profile)}
                          title="Nachricht schreiben"
                          className="rounded-xl border border-white/10 bg-white/[0.05] p-2 text-zinc-200 hover:bg-white/10 transition-colors"
                        >
                          <MessageSquare className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          disabled={!isOnline}
                          onClick={() => onCallFriend(item.profile, false)}
                          title={
                            isOnline
                              ? `${formatHandle(item.profile)} anrufen (Audio)`
                              : "Freund ist offline"
                          }
                          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 px-3 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
                        >
                          <Phone className="h-3.5 w-3.5" />
                          <span>Anrufen</span>
                        </button>
                        <button
                          type="button"
                          disabled={!isOnline}
                          onClick={() => onCallFriend(item.profile, true)}
                          title={
                            isOnline
                              ? `${formatHandle(item.profile)} per Video anrufen`
                              : "Freund ist offline"
                          }
                          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-500/15 border border-indigo-500/30 px-3 py-2 text-xs font-semibold text-indigo-300 hover:bg-indigo-500/25 disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
                        >
                          <Video className="h-3.5 w-3.5" />
                          <span>Video</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteFriendship(item.friendshipId)}
                          title="Freund entfernen"
                          className="rounded-xl p-2 text-zinc-500 hover:bg-rose-500/15 hover:text-rose-400 transition-colors"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

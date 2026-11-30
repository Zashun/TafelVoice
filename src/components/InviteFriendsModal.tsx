import { useMemo, useState } from "react";
import { Check, Copy, Loader2, RefreshCw, Search, Send, UserPlus, X } from "lucide-react";
import { FriendItem, Group, GroupMember, Profile } from "../types/social";
import { Avatar } from "./Avatar";

interface InviteFriendsModalProps {
  open: boolean;
  group: Group | null;
  isOwner: boolean;
  friends: FriendItem[];
  members: GroupMember[];
  onClose: () => void;
  onInviteFriend: (friend: Profile) => Promise<void>;
  onRegenerateCode: () => Promise<void>;
}

export function InviteFriendsModal({
  open,
  group,
  isOwner,
  friends,
  members,
  onClose,
  onInviteFriend,
  onRegenerateCode,
}: InviteFriendsModalProps) {
  const [query, setQuery] = useState("");
  const [invitedIds, setInvitedIds] = useState<Set<string>>(new Set());
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [regenerating, setRegenerating] = useState(false);

  const memberIdSet = useMemo(() => new Set(members.map((m) => m.user_id)), [members]);

  const acceptedFriends = useMemo(() => {
    const q = query.trim().toLowerCase();
    return friends
      .filter((f) => f.status === "accepted")
      .filter(
        (f) =>
          !q ||
          f.profile.username.toLowerCase().includes(q) ||
          f.profile.tag.includes(q)
      );
  }, [friends, query]);

  if (!open || !group) return null;

  const handleCopyCode = () => {
    navigator.clipboard?.writeText(group.invite_code).catch(() => {});
    setCopiedCode(true);
    window.setTimeout(() => setCopiedCode(false), 1800);
  };

  const handleRegenerate = async () => {
    if (regenerating) return;
    setRegenerating(true);
    try {
      await onRegenerateCode();
    } finally {
      setRegenerating(false);
    }
  };

  const handleInvite = async (friend: Profile) => {
    if (sendingId) return;
    setSendingId(friend.id);
    try {
      await onInviteFriend(friend);
      setInvitedIds((prev) => new Set(prev).add(friend.id));
    } finally {
      setSendingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-white/10 bg-[#13161f] p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/[0.07] pb-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              <UserPlus className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">
                Freunde in „{group.name}“ einladen
              </h2>
              <p className="text-[11px] text-zinc-400">
                Sende eine Direkt-Einladungskarte per DM oder teile den Invite-Code
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Search Friends */}
        <div className="mt-4 flex items-center gap-2 rounded-xl border border-white/10 bg-[#0d0f14] px-3 py-2 focus-within:border-indigo-500">
          <Search className="h-4 w-4 shrink-0 text-zinc-500" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Freunde suchen…"
            className="flex-1 bg-transparent text-xs text-white placeholder:text-zinc-500 focus:outline-none"
          />
        </div>

        {/* Friends List */}
        <div className="mt-3 max-h-60 space-y-1.5 overflow-y-auto pr-1">
          {acceptedFriends.length === 0 ? (
            <div className="rounded-xl bg-white/[0.03] py-8 text-center text-xs text-zinc-500">
              Keine passenden Freunde gefunden.
            </div>
          ) : (
            acceptedFriends.map((item) => {
              const isAlreadyMember = memberIdSet.has(item.profile.id);
              const isSent = invitedIds.has(item.profile.id);
              const isBusy = sendingId === item.profile.id;

              return (
                <div
                  key={item.friendshipId}
                  className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-[#0d0f14]/80 px-3 py-2"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Avatar
                      name={item.profile.username}
                      color={item.profile.avatar_color}
                      imageUrl={item.profile.avatar_url}
                      sizeClass="h-8 w-8"
                      textClass="text-xs"
                    />
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-white">
                        {item.profile.username}
                      </div>
                      <div className="font-mono text-[10px] text-zinc-500">
                        #{item.profile.tag}
                      </div>
                    </div>
                  </div>

                  {isAlreadyMember ? (
                    <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
                      <Check className="h-3 w-3" />
                      Bereits Mitglied
                    </span>
                  ) : isSent ? (
                    <span className="inline-flex items-center gap-1 rounded-lg bg-indigo-500/20 px-2.5 py-1 text-[11px] font-medium text-indigo-200">
                      <Check className="h-3 w-3" />
                      Gesendet
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleInvite(item.profile)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-50 transition-colors"
                    >
                      {isBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Send className="h-3 w-3" />
                      )}
                      <span>Einladen</span>
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Invite Code Box */}
        <div className="mt-4 rounded-xl border border-white/[0.08] bg-[#0d0f14] p-3 space-y-2">
          <div className="flex items-center justify-between text-[11px] text-zinc-400">
            <span>Gruppen-Einladungscode</span>
            {isOwner && (
              <button
                type="button"
                disabled={regenerating}
                onClick={handleRegenerate}
                className="inline-flex items-center gap-1 text-indigo-400 hover:text-indigo-300 disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${regenerating ? "animate-spin" : ""}`} />
                <span>Neu generieren</span>
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <div className="flex-1 rounded-lg border border-white/10 bg-[#151924] px-3 py-2 font-mono text-sm font-bold tracking-widest text-white text-center">
              {group.invite_code}
            </div>
            <button
              type="button"
              onClick={handleCopyCode}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-400 transition-colors"
            >
              {copiedCode ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  <span>Kopiert!</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Kopieren</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

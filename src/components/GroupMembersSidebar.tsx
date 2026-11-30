import { useMemo, useState } from "react";
import { Crown, Shield, Trash2, Users, X } from "lucide-react";
import { GroupMember, PresenceStatus, UserPresence } from "../types/social";
import { Avatar } from "./Avatar";

const ROLE_PRESETS = [
  { title: "Admin", color: "#ef4444" },
  { title: "Mod", color: "#10b981" },
  { title: "VIP", color: "#f59e0b" },
  { title: "Streamer", color: "#8b5cf6" },
];

interface GroupMembersSidebarProps {
  members: GroupMember[];
  presenceMap: Map<string, UserPresence>;
  isOwner: boolean;
  myUserId: string;
  onUpdateRole: (userId: string, roleTitle: string | null, roleColor: string | null) => Promise<void>;
  onRemoveMember: (userId: string) => Promise<void>;
}

export function GroupMembersSidebar({
  members,
  presenceMap,
  isOwner,
  myUserId,
  onUpdateRole,
  onRemoveMember,
}: GroupMembersSidebarProps) {
  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const [roleTitleDraft, setRoleTitleDraft] = useState("");
  const [roleColorDraft, setRoleColorDraft] = useState("#6366f1");
  const [saving, setSaving] = useState(false);

  const getStatus = (uid: string): PresenceStatus => {
    const p = presenceMap.get(uid);
    return p ? p.status : "offline";
  };

  const { onlineMembers, offlineMembers } = useMemo(() => {
    const online: GroupMember[] = [];
    const offline: GroupMember[] = [];
    for (const m of members) {
      if (getStatus(m.user_id) !== "offline") {
        online.push(m);
      } else {
        offline.push(m);
      }
    }
    const sortFn = (a: GroupMember, b: GroupMember) => {
      if (a.role === "owner" && b.role !== "owner") return -1;
      if (b.role === "owner" && a.role !== "owner") return 1;
      return a.profile.username.localeCompare(b.profile.username);
    };
    online.sort(sortFn);
    offline.sort(sortFn);
    return { onlineMembers: online, offlineMembers: offline };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [members, presenceMap]);

  const openEditor = (m: GroupMember) => {
    if (editingMemberId === m.user_id) {
      setEditingMemberId(null);
      return;
    }
    setEditingMemberId(m.user_id);
    setRoleTitleDraft(m.role_title || "");
    setRoleColorDraft(m.role_color || "#6366f1");
  };

  const handleSaveRole = async (userId: string) => {
    setSaving(true);
    try {
      await onUpdateRole(userId, roleTitleDraft.trim() || null, roleColorDraft);
      setEditingMemberId(null);
    } finally {
      setSaving(false);
    }
  };

  const renderMemberRow = (m: GroupMember, isOffline: boolean) => {
    const status = getStatus(m.user_id);
    const presence = presenceMap.get(m.user_id);
    const isEditing = editingMemberId === m.user_id;

    return (
      <div key={m.user_id} className="space-y-1.5">
        <div
          className={`group flex items-center justify-between gap-2 rounded-xl px-2 py-1.5 transition-colors hover:bg-white/[0.05] ${
            isOffline ? "opacity-55 hover:opacity-85" : ""
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="relative shrink-0">
              <Avatar
                name={m.profile.username}
                color={m.profile.avatar_color}
                imageUrl={m.profile.avatar_url}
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

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1">
                <span className="truncate text-xs font-medium text-zinc-100">
                  {m.profile.username}
                </span>
                {m.role === "owner" && (
                  <span title="Gruppen-Ersteller">
                    <Crown className="h-3 w-3 shrink-0 text-amber-400" />
                  </span>
                )}
                {m.role_title && (
                  <span
                    className="rounded px-1.5 py-0.2 text-[9px] font-bold uppercase tracking-wide"
                    style={{
                      backgroundColor: `${m.role_color || "#6366f1"}28`,
                      color: m.role_color || "#a5b4fc",
                      border: `1px solid ${m.role_color || "#6366f1"}55`,
                    }}
                  >
                    {m.role_title}
                  </span>
                )}
              </div>
              {presence?.statusText && !isOffline && (
                <div className="truncate text-[10px] text-zinc-400">{presence.statusText}</div>
              )}
            </div>
          </div>

          {isOwner && (
            <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
              <button
                type="button"
                onClick={() => openEditor(m)}
                title="Rollen-Badge zuweisen"
                className="rounded-lg p-1 text-zinc-400 hover:bg-indigo-500/20 hover:text-indigo-300"
              >
                <Shield className="h-3.5 w-3.5" />
              </button>
              {m.user_id !== myUserId && m.role !== "owner" && (
                <button
                  type="button"
                  onClick={() => onRemoveMember(m.user_id)}
                  title="Aus Gruppe entfernen"
                  className="rounded-lg p-1 text-zinc-400 hover:bg-rose-500/20 hover:text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Inline Role Badge Editor for Group Owner */}
        {isOwner && isEditing && (
          <div className="rounded-xl border border-indigo-500/35 bg-[#0d0f14] p-2.5 space-y-2">
            <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-indigo-300">
              <span>Rollen-Badge</span>
              <button
                type="button"
                onClick={() => setEditingMemberId(null)}
                className="text-zinc-400 hover:text-white"
              >
                <X className="h-3 w-3" />
              </button>
            </div>

            <div className="flex flex-wrap gap-1">
              {ROLE_PRESETS.map((p) => (
                <button
                  key={p.title}
                  type="button"
                  onClick={() => {
                    setRoleTitleDraft(p.title);
                    setRoleColorDraft(p.color);
                  }}
                  className="rounded-md px-1.5 py-0.5 text-[10px] font-semibold transition-opacity hover:opacity-100 opacity-85"
                  style={{
                    backgroundColor: `${p.color}28`,
                    color: p.color,
                    border: `1px solid ${p.color}55`,
                  }}
                >
                  {p.title}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={roleTitleDraft}
                onChange={(e) => setRoleTitleDraft(e.target.value)}
                placeholder="Titel (leer = entfernen)"
                maxLength={18}
                className="flex-1 min-w-0 rounded-lg border border-white/10 bg-[#151924] px-2 py-1 text-xs text-white focus:border-indigo-500 focus:outline-none"
              />
              <input
                type="color"
                value={roleColorDraft}
                onChange={(e) => setRoleColorDraft(e.target.value)}
                className="h-7 w-7 cursor-pointer rounded border border-white/10 bg-transparent"
              />
            </div>

            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSaveRole(m.user_id)}
                className="rounded-lg bg-indigo-500 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-400 disabled:opacity-50"
              >
                Speichern
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <aside className="hidden lg:flex w-60 shrink-0 flex-col border-l border-white/[0.07] bg-[#10131b]">
      <div className="flex h-14 shrink-0 items-center gap-2 border-b border-white/[0.06] px-4">
        <Users className="h-4 w-4 text-zinc-400" />
        <span className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
          Mitglieder ({members.length})
        </span>
      </div>

      <div className="flex-1 overflow-y-auto p-2.5 space-y-4">
        {onlineMembers.length > 0 && (
          <div>
            <div className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-400/90">
              Online — {onlineMembers.length}
            </div>
            <div className="space-y-0.5">
              {onlineMembers.map((m) => renderMemberRow(m, false))}
            </div>
          </div>
        )}

        {offlineMembers.length > 0 && (
          <div>
            <div className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Offline — {offlineMembers.length}
            </div>
            <div className="space-y-0.5">
              {offlineMembers.map((m) => renderMemberRow(m, true))}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}

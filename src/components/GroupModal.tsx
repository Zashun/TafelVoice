import { useState } from "react";
import { Loader2, Plus, Ticket, Users, X } from "lucide-react";

interface GroupModalProps {
  open: boolean;
  onClose: () => void;
  onCreateGroup: (name: string, voiceChannelName: string) => Promise<void>;
  onJoinGroup: (inviteCode: string) => Promise<void>;
}

export function GroupModal({ open, onClose, onCreateGroup, onJoinGroup }: GroupModalProps) {
  const [tab, setTab] = useState<"create" | "join">("create");
  const [groupName, setGroupName] = useState("");
  const [voiceName, setVoiceName] = useState("Lobby / Zocken");
  const [inviteCode, setInviteCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (tab === "create") {
        await onCreateGroup(groupName, voiceName);
        setGroupName("");
      } else {
        await onJoinGroup(inviteCode);
        setInviteCode("");
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Aktion fehlgeschlagen.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-white/10 bg-[#13161f] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/[0.07] pb-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400">
              <Users className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">Gruppen & Server</h2>
              <p className="text-xs text-zinc-400">Erstelle eine Gruppe oder tritt per Code bei</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 rounded-xl border border-white/[0.07] bg-[#0d0f14] p-1">
          <button
            type="button"
            onClick={() => {
              setTab("create");
              setError(null);
            }}
            className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors ${
              tab === "create"
                ? "bg-indigo-500 text-white"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Plus className="h-3.5 w-3.5" />
            Erstellen
          </button>
          <button
            type="button"
            onClick={() => {
              setTab("join");
              setError(null);
            }}
            className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors ${
              tab === "join"
                ? "bg-indigo-500 text-white"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Ticket className="h-3.5 w-3.5" />
            Beitreten
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          {tab === "create" ? (
            <>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-zinc-300">Gruppenname</span>
                <input
                  type="text"
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  placeholder="z. B. Tafelschnulzen"
                  maxLength={40}
                  required
                  className="w-full rounded-xl border border-white/10 bg-[#0d0f14] px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:border-indigo-500 focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-xs font-medium text-zinc-300">
                  Name des Sprachkanals
                </span>
                <input
                  type="text"
                  value={voiceName}
                  onChange={(e) => setVoiceName(e.target.value)}
                  placeholder="Lobby / Zocken"
                  maxLength={32}
                  required
                  className="w-full rounded-xl border border-white/10 bg-[#0d0f14] px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:border-indigo-500 focus:outline-none"
                />
              </label>
            </>
          ) : (
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-zinc-300">
                Einladungscode (Invite-Code)
              </span>
              <input
                type="text"
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                placeholder="z. B. A1B2C3D4"
                maxLength={16}
                required
                className="w-full rounded-xl border border-white/10 bg-[#0d0f14] px-3.5 py-2.5 font-mono text-sm uppercase tracking-wider text-white placeholder:text-zinc-600 focus:border-indigo-500 focus:outline-none"
              />
            </label>
          )}

          {error && (
            <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-400 disabled:opacity-60 transition-colors"
          >
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : tab === "create" ? (
              <span>Gruppe erstellen</span>
            ) : (
              <span>Gruppe beitreten</span>
            )}
          </button>
        </form>
      </div>
    </div>
  );
}

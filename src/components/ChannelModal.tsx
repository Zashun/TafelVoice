import { useEffect, useState } from "react";
import { Hash, Loader2, Trash2, Volume2, X } from "lucide-react";
import { GroupChannel, GroupChannelType } from "../types/social";

const TEXT_ICON_PRESETS = ["💬", "📢", "🎮", "📸", "📝", "🎲", "🔥", "📌"];
const VOICE_ICON_PRESETS = ["🔊", "🎮", "🎙️", "🎵", "⚔️", "☕", "🌙", "🏆"];
const BITRATE_OPTIONS = [64, 128, 256, 384];

interface ChannelModalProps {
  open: boolean;
  mode: "create" | "edit";
  channelType: GroupChannelType;
  initialChannel?: GroupChannel | null;
  canDelete?: boolean;
  onClose: () => void;
  onSave: (payload: {
    name: string;
    type: GroupChannelType;
    icon: string;
    bitrate_kbps: number;
    user_limit: number;
  }) => Promise<void>;
  onDelete?: (channelId: string) => Promise<void>;
}

export function ChannelModal({
  open,
  mode,
  channelType,
  initialChannel,
  canDelete = false,
  onClose,
  onSave,
  onDelete,
}: ChannelModalProps) {
  const effectiveType: GroupChannelType = initialChannel?.type || channelType;
  const [name, setName] = useState("");
  const [icon, setIcon] = useState(effectiveType === "voice" ? "🔊" : "💬");
  const [bitrateKbps, setBitrateKbps] = useState(256);
  const [userLimit, setUserLimit] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (mode === "edit" && initialChannel) {
      setName(initialChannel.name);
      setIcon(initialChannel.icon || (initialChannel.type === "voice" ? "🔊" : "💬"));
      setBitrateKbps(initialChannel.bitrate_kbps || 256);
      setUserLimit(initialChannel.user_limit || 0);
    } else {
      setName("");
      setIcon(channelType === "voice" ? "🔊" : "💬");
      setBitrateKbps(256);
      setUserLimit(0);
    }
  }, [open, mode, initialChannel, channelType]);

  if (!open) return null;

  const iconPresets = effectiveType === "voice" ? VOICE_ICON_PRESETS : TEXT_ICON_PRESETS;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSave({
        name: name.trim(),
        type: effectiveType,
        icon: icon.trim() || (effectiveType === "voice" ? "🔊" : "💬"),
        bitrate_kbps: bitrateKbps,
        user_limit: userLimit,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Kanal konnte nicht gespeichert werden.");
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!initialChannel || !onDelete || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onDelete(initialChannel.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Kanal konnte nicht gelöscht werden.");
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
        className="w-full max-w-md rounded-2xl border border-white/10 bg-[#13161f] p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/[0.07] pb-3.5">
          <div className="flex items-center gap-2.5">
            <div
              className={`flex h-9 w-9 items-center justify-center rounded-xl ${
                effectiveType === "voice"
                  ? "bg-emerald-500/15 text-emerald-400"
                  : "bg-indigo-500/15 text-indigo-400"
              }`}
            >
              {effectiveType === "voice" ? (
                <Volume2 className="h-4.5 w-4.5" />
              ) : (
                <Hash className="h-4.5 w-4.5" />
              )}
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">
                {mode === "edit"
                  ? "Kanal bearbeiten"
                  : effectiveType === "voice"
                    ? "Neuen Sprachkanal erstellen"
                    : "Neuen Textkanal erstellen"}
              </h2>
              <p className="text-[11px] text-zinc-400">
                Name, Emoji-Icon{effectiveType === "voice" ? ", Bitrate & User-Limit" : ""} festlegen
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

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-zinc-300">Kanalname</span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={effectiveType === "voice" ? "z. B. Raid / Bossfight" : "z. B. screenshots"}
              maxLength={40}
              required
              autoFocus
              className="w-full rounded-xl border border-white/10 bg-[#0d0f14] px-3 py-2 text-sm text-white placeholder:text-zinc-600 focus:border-indigo-500 focus:outline-none"
            />
          </label>

          <div>
            <span className="mb-1.5 block text-xs font-medium text-zinc-300">Emoji-Icon</span>
            <div className="flex flex-wrap items-center gap-1.5">
              {iconPresets.map((em) => (
                <button
                  key={em}
                  type="button"
                  onClick={() => setIcon(em)}
                  className={`flex h-9 w-9 items-center justify-center rounded-xl border text-base transition-colors ${
                    icon === em
                      ? "border-indigo-500 bg-indigo-500/20"
                      : "border-white/10 bg-[#0d0f14] hover:bg-white/10"
                  }`}
                >
                  {em}
                </button>
              ))}
              <input
                type="text"
                value={icon}
                onChange={(e) => setIcon(e.target.value.slice(0, 4))}
                maxLength={4}
                className="h-9 w-12 rounded-xl border border-white/10 bg-[#0d0f14] text-center text-base text-white focus:border-indigo-500 focus:outline-none"
                title="Eigenes Emoji eingeben"
              />
            </div>
          </div>

          {effectiveType === "voice" && (
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-zinc-300">
                  Audio-Bitrate
                </span>
                <select
                  value={bitrateKbps}
                  onChange={(e) => setBitrateKbps(Number(e.target.value))}
                  className="w-full rounded-xl border border-white/10 bg-[#0d0f14] px-3 py-2 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
                >
                  {BITRATE_OPTIONS.map((kbps) => (
                    <option key={kbps} value={kbps}>
                      {kbps} kbit/s {kbps === 256 ? "(Studio)" : ""}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="mb-1 block text-xs font-medium text-zinc-300">
                  User-Limit (0 = unbegrenzt)
                </span>
                <input
                  type="number"
                  min={0}
                  max={50}
                  value={userLimit}
                  onChange={(e) => setUserLimit(Math.max(0, Math.min(50, Number(e.target.value) || 0)))}
                  className="w-full rounded-xl border border-white/10 bg-[#0d0f14] px-3 py-2 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
                />
              </label>
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-1">
            {mode === "edit" && canDelete && onDelete ? (
              <button
                type="button"
                disabled={busy}
                onClick={handleDelete}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/15 px-3 py-2 text-xs font-semibold text-rose-300 hover:bg-rose-500/25 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Löschen</span>
              </button>
            ) : (
              <div />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-white/10 px-4 py-2 text-xs font-medium text-zinc-300 hover:bg-white/10"
              >
                Abbrechen
              </button>
              <button
                type="submit"
                disabled={busy || !name.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-500 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-50"
              >
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{mode === "edit" ? "Speichern" : "Erstellen"}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

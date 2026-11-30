import { useRef, useState } from "react";
import { Image as ImageIcon, Loader2, Palette, Trash2, Upload, X } from "lucide-react";
import { uploadAvatarBlob, uploadGroupBannerImage } from "../lib/imageUpload";
import { updateGroupCustomization } from "../lib/socialApi";
import { Group } from "../types/social";
import { Avatar } from "./Avatar";
import { ImageCropModal } from "./ImageCropModal";

const ACCENT_PRESETS = [
  "#6366f1",
  "#8b5cf6",
  "#ec4899",
  "#10b981",
  "#06b6d4",
  "#f59e0b",
  "#ef4444",
  "#84cc16",
];

interface GroupSettingsModalProps {
  group: Group | null;
  onClose: () => void;
  onUpdated: (updated: Group) => void;
}

export function GroupSettingsModal({ group, onClose, onUpdated }: GroupSettingsModalProps) {
  const [name, setName] = useState(group?.name || "");
  const [voiceName, setVoiceName] = useState(group?.voice_channel_name || "Lobby / Zocken");
  const [description, setDescription] = useState(group?.description || "");
  const [accentColor, setAccentColor] = useState(group?.accent_color || "#6366f1");
  const [avatarUrl, setAvatarUrl] = useState<string | null>(group?.avatar_url || null);
  const [bannerUrl, setBannerUrl] = useState<string | null>(group?.banner_url || null);
  const [uploading, setUploading] = useState(false);
  const [uploadingBanner, setUploadingBanner] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bannerInputRef = useRef<HTMLInputElement | null>(null);

  if (!group) return null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setCropFile(file);
    e.target.value = "";
  };

  const handleCroppedUpload = async (blob: Blob, contentType: string, ext: string) => {
    setCropFile(null);
    setError(null);
    setUploading(true);
    try {
      const url = await uploadAvatarBlob("groups", group.id, blob, contentType, ext);
      setAvatarUrl(url);
      // Immediately persist avatar_url so rail & header update live
      const updated = await updateGroupCustomization(group.id, { avatar_url: url });
      onUpdated(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload fehlgeschlagen.");
    } finally {
      setUploading(false);
    }
  };

  const handleBannerChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    setError(null);
    setUploadingBanner(true);
    try {
      const url = await uploadGroupBannerImage(group.id, file);
      setBannerUrl(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Banner-Upload fehlgeschlagen.");
    } finally {
      setUploadingBanner(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const updated = await updateGroupCustomization(group.id, {
        name: name.trim() || group.name,
        voice_channel_name: voiceName.trim() || group.voice_channel_name,
        description: description.trim() || null,
        accent_color: accentColor,
        avatar_url: avatarUrl,
        banner_url: bannerUrl,
      });
      onUpdated(updated);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Speichern fehlgeschlagen.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-white/10 bg-[#13161f] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/[0.07] pb-3.5">
          <div className="flex items-center gap-2.5">
            <div
              className="flex h-9 w-9 items-center justify-center rounded-xl text-white"
              style={{ backgroundColor: `${accentColor}33`, color: accentColor }}
            >
              <Palette className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">Gruppe personalisieren</h2>
              <p className="text-xs text-zinc-400">Bild, Beschreibung & Akzentfarbe anpassen</p>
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

        <form onSubmit={handleSave} className="mt-4 space-y-4">
          {/* Group Avatar */}
          <div className="flex items-center gap-4 rounded-xl border border-white/[0.07] bg-[#0d0f14]/80 p-3">
            <Avatar
              name={name || group.name}
              color={accentColor}
              imageUrl={avatarUrl}
              sizeClass="h-14 w-14"
              textClass="text-base"
              roundedClass="rounded-2xl"
            />
            <div className="flex-1 min-w-0">
              <div className="text-xs font-medium text-zinc-200">Gruppenbild</div>
              <p className="text-[11px] text-zinc-500">JPG, PNG oder WebP (wird auf 256×256 px skaliert)</p>
              <div className="mt-2 flex items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white/[0.08] px-2.5 py-1.5 text-xs font-medium text-zinc-100 hover:bg-white/15 disabled:opacity-50"
                >
                  {uploading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Upload className="h-3.5 w-3.5" />
                  )}
                  <span>{uploading ? "Lädt hoch…" : "Bild hochladen"}</span>
                </button>
                {avatarUrl && (
                  <button
                    type="button"
                    onClick={() => setAvatarUrl(null)}
                    className="inline-flex items-center gap-1 rounded-lg bg-rose-500/15 px-2 py-1.5 text-xs text-rose-300 hover:bg-rose-500/25"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Entfernen</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Group Banner Image */}
          <div className="rounded-xl border border-white/[0.07] bg-[#0d0f14]/80 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-200">
                <ImageIcon className="h-3.5 w-3.5 text-indigo-400" />
                Gruppen-Bannerbild (optional)
              </span>
              <div className="flex items-center gap-1.5">
                <input
                  ref={bannerInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleBannerChange}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={uploadingBanner}
                  onClick={() => bannerInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-lg bg-white/[0.08] px-2.5 py-1 text-[11px] font-medium text-zinc-100 hover:bg-white/15 disabled:opacity-50"
                >
                  {uploadingBanner ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Upload className="h-3 w-3" />
                  )}
                  <span>{uploadingBanner ? "Lädt…" : "Banner wählen"}</span>
                </button>
                {bannerUrl && (
                  <button
                    type="button"
                    onClick={() => setBannerUrl(null)}
                    className="rounded-lg bg-rose-500/15 p-1 text-rose-300 hover:bg-rose-500/25"
                    title="Banner entfernen"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
            {bannerUrl ? (
              <div className="overflow-hidden rounded-lg border border-white/10">
                <img src={bannerUrl} alt="Gruppen-Banner" className="h-24 w-full object-cover" />
              </div>
            ) : (
              <div className="flex h-14 items-center justify-center rounded-lg border border-dashed border-white/10 text-[11px] text-zinc-500">
                Wird oben über den Kanälen deiner Gruppe angezeigt (800×240 px)
              </div>
            )}
          </div>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-zinc-300">Gruppenname</span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={40}
              required
              className="w-full rounded-xl border border-white/10 bg-[#0d0f14] px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
            />
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-zinc-300">
              Gruppenbeschreibung / Willkommensnachricht
            </span>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Willkommen! Regeln, Termine oder kurze Beschreibung…"
              maxLength={240}
              rows={2}
              className="w-full resize-none rounded-xl border border-white/10 bg-[#0d0f14] px-3 py-2 text-sm text-white placeholder:text-zinc-600 focus:border-indigo-500 focus:outline-none"
            />
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-zinc-300">Sprachkanal-Name</span>
            <input
              type="text"
              value={voiceName}
              onChange={(e) => setVoiceName(e.target.value)}
              maxLength={32}
              required
              className="w-full rounded-xl border border-white/10 bg-[#0d0f14] px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
            />
          </label>

          <div>
            <span className="mb-1.5 block text-xs font-medium text-zinc-300">Akzentfarbe</span>
            <div className="flex flex-wrap items-center gap-2">
              {ACCENT_PRESETS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setAccentColor(hex)}
                  className={`h-7 w-7 rounded-lg transition-transform ${
                    accentColor === hex ? "scale-110 ring-2 ring-white ring-offset-2 ring-offset-[#13161f]" : "opacity-80 hover:opacity-100"
                  }`}
                  style={{ backgroundColor: hex }}
                  title={hex}
                />
              ))}
              <input
                type="color"
                value={accentColor}
                onChange={(e) => setAccentColor(e.target.value)}
                className="h-7 w-9 cursor-pointer rounded border border-white/10 bg-transparent"
                title="Eigene Farbe wählen"
              />
            </div>
          </div>

          {error && (
            <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-white/10 px-4 py-2 text-xs font-medium text-zinc-300 hover:bg-white/10"
            >
              Abbrechen
            </button>
            <button
              type="submit"
              disabled={saving || uploading}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-500 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-50"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>Speichern</span>
            </button>
          </div>
        </form>
      </div>

      <ImageCropModal
        file={cropFile}
        shape="rounded-square"
        title="Gruppenbild zuschneiden"
        onCancel={() => setCropFile(null)}
        onConfirm={handleCroppedUpload}
      />
    </div>
  );
}

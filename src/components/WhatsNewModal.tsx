import { Check, Gamepad2, Palette, Sparkles, Wrench, X } from "lucide-react";
import { ChangelogCategory, ChangelogRelease } from "../data/changelog";

interface WhatsNewModalProps {
  release: ChangelogRelease;
  onClose: () => void;
}

function renderCategoryBadge(category: ChangelogCategory) {
  switch (category) {
    case "arcade":
      return (
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-cyan-400/35 bg-gradient-to-br from-cyan-500/20 to-fuchsia-500/20 text-cyan-300">
          <Gamepad2 className="h-4.5 w-4.5" />
        </div>
      );
    case "feature":
      return (
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-400/35 bg-amber-500/15 text-amber-300">
          <Sparkles className="h-4.5 w-4.5" />
        </div>
      );
    case "design":
      return (
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-indigo-400/35 bg-indigo-500/15 text-indigo-300">
          <Palette className="h-4.5 w-4.5" />
        </div>
      );
    default:
      return (
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-400/35 bg-emerald-500/15 text-emerald-300">
          <Wrench className="h-4.5 w-4.5" />
        </div>
      );
  }
}

export function WhatsNewModal({ release, onClose }: WhatsNewModalProps) {
  return (
    <div className="fixed inset-0 z-[65] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="relative w-full max-w-lg overflow-hidden rounded-2xl border border-cyan-500/30 bg-[#121622] shadow-2xl shadow-cyan-950/40">
        {/* Top Accent Banner */}
        <div className="relative border-b border-white/[0.07] bg-gradient-to-r from-cyan-500/15 via-indigo-500/15 to-fuchsia-500/15 px-6 py-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3.5 min-w-0">
              <img
                src="/logo.png"
                alt="TafelVoice"
                className="h-12 w-12 shrink-0 rounded-2xl border border-white/15 object-cover shadow-lg"
              />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-md border border-cyan-400/35 bg-cyan-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-cyan-200">
                    v{release.version}
                  </span>
                  <span className="text-[11px] font-medium text-zinc-400">
                    Was ist neu in TafelVoice
                  </span>
                </div>
                <h2 className="mt-1 truncate text-lg font-bold text-white">
                  {release.headline}
                </h2>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              title="Schließen"
              className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white transition-colors"
            >
              <X className="h-4.5 w-4.5" />
            </button>
          </div>

          <p className="mt-3 text-xs leading-relaxed text-zinc-300">{release.subtitle}</p>
        </div>

        {/* Highlights List */}
        <div className="max-h-[55vh] space-y-3 overflow-y-auto px-6 py-5">
          {release.items.map((item) => (
            <div
              key={item.title}
              className="rounded-xl border border-white/[0.07] bg-[#0c0f18] p-3.5"
            >
              <div className="flex items-start gap-3">
                {renderCategoryBadge(item.category)}
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm font-semibold text-white">{item.title}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                    {item.description}
                  </p>
                  {item.tags && item.tags.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {item.tags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded-md border border-cyan-500/20 bg-cyan-500/10 px-2 py-0.5 text-[10px] font-medium text-cyan-200"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Footer CTA */}
        <div className="flex items-center justify-between gap-3 border-t border-white/[0.07] bg-[#0e111a] px-6 py-4">
          <span className="text-[11px] text-zinc-500">
            Update erfolgreich installiert · v{release.version}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-cyan-500 to-indigo-500 px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-cyan-500/20 hover:from-cyan-400 hover:to-indigo-400 transition-all"
          >
            <Check className="h-3.5 w-3.5" />
            <span>Verstanden, los geht&apos;s!</span>
          </button>
        </div>
      </div>
    </div>
  );
}

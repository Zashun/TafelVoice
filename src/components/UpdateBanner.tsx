import { Download, Loader2, Sparkles, X } from "lucide-react";

interface UpdateBannerProps {
  version: string;
  installing: boolean;
  progressPct: number | null;
  errorMessage: string | null;
  onInstall: () => void;
  onDismiss: () => void;
}

export function UpdateBanner({
  version,
  installing,
  progressPct,
  errorMessage,
  onInstall,
  onDismiss,
}: UpdateBannerProps) {
  return (
    <div className="z-40 flex flex-wrap items-center justify-between gap-3 border-b border-indigo-500/30 bg-indigo-500/15 px-4 py-2 text-xs text-indigo-100 backdrop-blur-sm">
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-indigo-500/30 text-indigo-200">
          <Sparkles className="h-3.5 w-3.5" />
        </div>
        <div className="min-w-0">
          <span className="font-semibold text-white">Update v{version} verfügbar</span>
          {errorMessage ? (
            <span className="ml-2 text-rose-300">· {errorMessage}</span>
          ) : installing ? (
            <span className="ml-2 text-indigo-200">
              ·{" "}
              {progressPct !== null
                ? `Wird heruntergeladen (${progressPct} %)…`
                : "Wird installiert & neu gestartet…"}
            </span>
          ) : (
            <span className="ml-2 hidden sm:inline text-indigo-200/80">
              – Jetzt installieren & neu starten
            </span>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2">
        {installing && progressPct !== null && (
          <div className="h-1.5 w-28 overflow-hidden rounded-full bg-black/30">
            <div
              className="h-full bg-indigo-400 transition-all duration-150"
              style={{ width: `${Math.min(100, Math.max(0, progressPct))}%` }}
            />
          </div>
        )}

        <button
          type="button"
          disabled={installing}
          onClick={onInstall}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white shadow hover:bg-indigo-400 disabled:opacity-60 transition-colors"
        >
          {installing ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Installiert…</span>
            </>
          ) : (
            <>
              <Download className="h-3.5 w-3.5" />
              <span>Jetzt installieren & neu starten</span>
            </>
          )}
        </button>

        {!installing && (
          <button
            type="button"
            onClick={onDismiss}
            title="Später erinnern"
            className="rounded-lg p-1 text-indigo-200/80 hover:bg-white/10 hover:text-white transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  );
}

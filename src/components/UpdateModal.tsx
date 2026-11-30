import { ArrowRight, Download, Loader2, Sparkles, X } from "lucide-react";

interface UpdateModalProps {
  currentVersion: string;
  newVersion: string;
  releaseNotes?: string | null;
  installing: boolean;
  progressPct: number | null;
  errorMessage: string | null;
  onInstall: () => void;
  onRemindLater: () => void;
}

export function UpdateModal({
  currentVersion,
  newVersion,
  releaseNotes,
  installing,
  progressPct,
  errorMessage,
  onInstall,
  onRemindLater,
}: UpdateModalProps) {
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-2xl border border-indigo-500/35 bg-[#13161f] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-indigo-500/20 text-indigo-300">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">Neues Update verfügbar!</h2>
              <div className="mt-0.5 flex items-center gap-1.5 font-mono text-xs">
                <span className="text-zinc-400">v{currentVersion}</span>
                <ArrowRight className="h-3.5 w-3.5 text-indigo-400" />
                <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 font-semibold text-indigo-200">
                  v{newVersion}
                </span>
              </div>
            </div>
          </div>

          {!installing && (
            <button
              type="button"
              onClick={onRemindLater}
              title="Später erinnern"
              className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white transition-colors"
            >
              <X className="h-4.5 w-4.5" />
            </button>
          )}
        </div>

        {releaseNotes && releaseNotes.trim().length > 0 ? (
          <div className="mt-4 max-h-48 overflow-y-auto rounded-xl border border-white/[0.08] bg-[#0d0f14] p-3.5 text-xs leading-relaxed text-zinc-300 whitespace-pre-wrap">
            {releaseNotes.trim()}
          </div>
        ) : (
          <p className="mt-4 text-xs leading-relaxed text-zinc-400">
            Eine neue Version von TafelVoice steht bereit. Aktualisiere jetzt, um alle neuen
            Features und Verbesserungen zu nutzen.
          </p>
        )}

        {errorMessage && (
          <div className="mt-3 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {errorMessage}
          </div>
        )}

        {installing && (
          <div className="mt-4 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-indigo-200">
              <span>
                {progressPct !== null
                  ? "Update wird heruntergeladen…"
                  : "Wird installiert & neu gestartet…"}
              </span>
              {progressPct !== null && (
                <span className="font-mono font-semibold">{progressPct} %</span>
              )}
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full bg-indigo-500 transition-all duration-150"
                style={{ width: `${progressPct !== null ? Math.min(100, Math.max(0, progressPct)) : 100}%` }}
              />
            </div>
          </div>
        )}

        <div className="mt-5 flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          {!installing && (
            <button
              type="button"
              onClick={onRemindLater}
              className="rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2.5 text-xs font-medium text-zinc-300 hover:bg-white/10 hover:text-white transition-colors"
            >
              Später erinnern
            </button>
          )}

          <button
            type="button"
            disabled={installing}
            onClick={onInstall}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-500 px-4 py-2.5 text-xs font-semibold text-white shadow-lg shadow-indigo-500/25 hover:bg-indigo-400 disabled:opacity-60 transition-colors"
          >
            {installing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Aktualisiert…</span>
              </>
            ) : (
              <>
                <Download className="h-4 w-4" />
                <span>Jetzt aktualisieren & neu starten</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

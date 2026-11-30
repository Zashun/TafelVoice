import { useState } from "react";
import {
  ArrowRight,
  Eye,
  EyeOff,
  Loader2,
  Mail,
  Radio,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  User,
  Wifi,
} from "lucide-react";
import { supabase } from "../lib/supabase";

interface AuthViewProps {
  appVersion: string;
  checkingUpdate: boolean;
  updateCheckNote: string | null;
  onCheckForUpdates: () => void;
}

export function AuthView({
  appVersion,
  checkingUpdate,
  updateCheckNote,
  onCheckForUpdates,
}: AuthViewProps) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);
    setLoading(true);

    try {
      if (mode === "register") {
        const cleanUsername = username.trim().replace(/[#\s]+/g, "");
        if (cleanUsername.length < 2) {
          throw new Error("Bitte einen Benutzernamen mit mindestens 2 Zeichen eingeben.");
        }
        if (password.length < 6) {
          throw new Error("Das Passwort muss mindestens 6 Zeichen lang sein.");
        }

        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: {
              username: cleanUsername,
            },
          },
        });

        if (error) throw new Error(error.message);

        if (!data.session) {
          setInfoMsg(
            "Konto erstellt! Falls E-Mail-Bestätigung in Supabase aktiv ist, bestätige bitte kurz den Link in deinem Postfach und melde dich danach an."
          );
          setMode("login");
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (error) throw new Error(error.message);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Anmeldung fehlgeschlagen.";
      if (msg.toLowerCase().includes("invalid login credentials")) {
        setErrorMsg("E-Mail oder Passwort ist falsch.");
      } else if (msg.toLowerCase().includes("email not confirmed")) {
        setErrorMsg("Bitte bestätige zuerst deine E-Mail-Adresse (oder deaktiviere Email Confirmation in Supabase).");
      } else {
        setErrorMsg(msg);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative flex h-full w-full items-center justify-center overflow-y-auto bg-[#0d0f14] p-6">
      <div className="pointer-events-none absolute -top-40 left-1/2 h-[420px] w-[620px] -translate-x-1/2 rounded-full bg-indigo-600/14 blur-[120px]" />

      <div className="relative w-full max-w-md rounded-3xl border border-white/[0.08] bg-[#13161f]/95 p-7 shadow-2xl">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 shadow-lg shadow-indigo-500/25">
            <Radio className="h-5 w-5 text-white" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-white">TafelVoice</h1>
            <p className="text-xs text-zinc-400">Discord-Ersatz · 256k Opus · LAN Direkt</p>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-1.5">
          <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
            <Wifi className="h-3 w-3" />
            LAN Direkt
          </span>
          <span className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/20 bg-indigo-500/10 px-2 py-0.5 text-[11px] font-medium text-indigo-300">
            <Sparkles className="h-3 w-3" />
            Opus 256k Stereo
          </span>
          <span className="inline-flex items-center gap-1 rounded-lg border border-white/[0.07] bg-white/[0.04] px-2 py-0.5 text-[11px] font-medium text-zinc-300">
            <ShieldCheck className="h-3 w-3 text-zinc-400" />
            P2P + Supabase
          </span>
        </div>

        {/* Mode Tabs */}
        <div className="mt-5 grid grid-cols-2 rounded-xl border border-white/[0.07] bg-[#0d0f14] p-1">
          <button
            type="button"
            onClick={() => {
              setMode("login");
              setErrorMsg(null);
            }}
            className={`rounded-lg py-2 text-xs font-semibold transition-colors ${
              mode === "login"
                ? "bg-indigo-500 text-white shadow"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            Anmelden
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("register");
              setErrorMsg(null);
            }}
            className={`rounded-lg py-2 text-xs font-semibold transition-colors ${
              mode === "register"
                ? "bg-indigo-500 text-white shadow"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            Konto erstellen
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-3.5">
          {mode === "register" && (
            <label className="block">
              <span className="mb-1 flex items-center gap-1.5 text-xs font-medium text-zinc-300">
                <User className="h-3.5 w-3.5 text-indigo-400" />
                Wunsch-Username
              </span>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="z. B. Basti (bekommt automatisch #Tag)"
                maxLength={24}
                required
                className="w-full rounded-xl border border-white/10 bg-[#0d0f14] px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:border-indigo-500 focus:outline-none"
              />
            </label>
          )}

          <label className="block">
            <span className="mb-1 flex items-center gap-1.5 text-xs font-medium text-zinc-300">
              <Mail className="h-3.5 w-3.5 text-indigo-400" />
              E-Mail
            </span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@beispiel.de"
              required
              autoComplete="email"
              className="w-full rounded-xl border border-white/10 bg-[#0d0f14] px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:border-indigo-500 focus:outline-none"
            />
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-zinc-300">Passwort</span>
            <div className="relative">
              <input
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === "register" ? "Mindestens 6 Zeichen" : "Dein Passwort"}
                required
                minLength={6}
                autoComplete={mode === "register" ? "new-password" : "current-password"}
                className="w-full rounded-xl border border-white/10 bg-[#0d0f14] py-2.5 pl-3.5 pr-10 text-sm text-white placeholder:text-zinc-600 focus:border-indigo-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-200"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </label>

          {errorMsg && (
            <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
              {errorMsg}
            </div>
          )}

          {infoMsg && (
            <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-300">
              {infoMsg}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-500 px-4 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-500/25 hover:bg-indigo-400 disabled:opacity-60 transition-colors"
          >
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>{mode === "register" ? "Erstelle Konto…" : "Melde an…"}</span>
              </>
            ) : (
              <>
                <span>{mode === "register" ? "Registrieren & starten" : "Anmelden"}</span>
                <ArrowRight className="h-4 w-4" />
              </>
            )}
          </button>
        </form>

        <div className="mt-5 flex items-center justify-between border-t border-white/[0.06] pt-3">
          <span className="font-mono text-[11px] text-zinc-500">
            v{appVersion}
            {updateCheckNote ? ` · ${updateCheckNote}` : ""}
          </span>
          <button
            type="button"
            disabled={checkingUpdate}
            onClick={onCheckForUpdates}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[11px] font-medium text-zinc-300 hover:bg-white/10 hover:text-white disabled:opacity-50 transition-colors"
          >
            <RefreshCw className={`h-3 w-3 ${checkingUpdate ? "animate-spin" : ""}`} />
            <span>{checkingUpdate ? "Prüfe…" : "Nach Updates suchen"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

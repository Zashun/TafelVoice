import { useMemo, useState } from "react";
import { Clock, Search, X } from "lucide-react";

const RECENT_EMOJIS_KEY = "tafelvoice:recent-emojis:v1";

interface EmojiEntry {
  emoji: string;
  tags: string;
}

const EMOJI_CATEGORIES: Array<{ id: string; label: string; icon: string; items: EmojiEntry[] }> = [
  {
    id: "smileys",
    label: "Smileys",
    icon: "😊",
    items: [
      { emoji: "😀", tags: "grinsen lachen happy smile" },
      { emoji: "😄", tags: "lachen froh happy grin" },
      { emoji: "😁", tags: "grinsen zähne happy" },
      { emoji: "😂", tags: "lol lachen tränen funny" },
      { emoji: "🤣", tags: "rofl lachen lol" },
      { emoji: "😊", tags: "lächeln lieb smile" },
      { emoji: "😉", tags: "zwinkern wink" },
      { emoji: "😍", tags: "verliebt herzen love" },
      { emoji: "🥰", tags: "lieb herzen cute" },
      { emoji: "😎", tags: "cool sonnenbrille" },
      { emoji: "🤔", tags: "denken hmm think" },
      { emoji: "😮", tags: "wow überrascht oh" },
      { emoji: "😢", tags: "traurig weinen sad" },
      { emoji: "😭", tags: "heulen weinen cry" },
      { emoji: "😤", tags: "wütend dampf angry" },
      { emoji: "😡", tags: "sauer wut mad" },
      { emoji: "🤯", tags: "mindblown krass kopf" },
      { emoji: "🥳", tags: "party feiern geburtstag" },
      { emoji: "😴", tags: "müde schlafen sleep" },
      { emoji: "🤡", tags: "clown lustig" },
      { emoji: "💀", tags: "tot skull rip" },
      { emoji: "👻", tags: "geist ghost buh" },
      { emoji: "😛", tags: "zunge frech" },
      { emoji: "🫡", tags: "salutieren respekt o7" },
    ],
  },
  {
    id: "gestures",
    label: "Gesten",
    icon: "👍",
    items: [
      { emoji: "👍", tags: "daumen hoch ok gut like" },
      { emoji: "👎", tags: "daumen runter schlecht" },
      { emoji: "👏", tags: "applaus klatschen bravo" },
      { emoji: "🙌", tags: "hände hoch yay" },
      { emoji: "🤝", tags: "handschlag deal abgemacht" },
      { emoji: "🙏", tags: "bitte danke beten" },
      { emoji: "✌️", tags: "peace sieg victory" },
      { emoji: "🤞", tags: "daumen drücken glück" },
      { emoji: "👌", tags: "ok perfekt top" },
      { emoji: "💪", tags: "stark muskel kraft" },
      { emoji: "👋", tags: "winken hallo tschüss" },
      { emoji: "🫶", tags: "herz hände liebe" },
      { emoji: "👀", tags: "augen schauen gucken" },
      { emoji: "🧠", tags: "gehirn schlau big brain" },
    ],
  },
  {
    id: "gaming",
    label: "Gaming",
    icon: "🎮",
    items: [
      { emoji: "🎮", tags: "gaming controller zocken" },
      { emoji: "🕹️", tags: "joystick arcade" },
      { emoji: "🏆", tags: "pokal sieg win gg" },
      { emoji: "🥇", tags: "gold erster platz" },
      { emoji: "🎯", tags: "ziel treffer headshot" },
      { emoji: "⚔️", tags: "schwerter kampf pvp" },
      { emoji: "🛡️", tags: "schild tank schutz" },
      { emoji: "🏹", tags: "bogen pfeil ranger" },
      { emoji: "🧙", tags: "magier zauberer rpg" },
      { emoji: "🐉", tags: "drache boss fantasy" },
      { emoji: "🎲", tags: "würfel glück rng" },
      { emoji: "🎧", tags: "kopfhörer headset audio" },
      { emoji: "🎙️", tags: "mikrofon stream voice" },
      { emoji: "📺", tags: "stream obs tv" },
      { emoji: "🚀", tags: "rakete los start hype" },
      { emoji: "💣", tags: "bombe boom" },
    ],
  },
  {
    id: "hearts",
    label: "Herzen",
    icon: "❤️",
    items: [
      { emoji: "❤️", tags: "herz liebe rot love" },
      { emoji: "🧡", tags: "herz orange" },
      { emoji: "💛", tags: "herz gelb" },
      { emoji: "💚", tags: "herz grün" },
      { emoji: "💙", tags: "herz blau" },
      { emoji: "💜", tags: "herz lila" },
      { emoji: "🖤", tags: "herz schwarz" },
      { emoji: "💖", tags: "herz glitzer" },
      { emoji: "💔", tags: "gebrochenes herz" },
      { emoji: "💯", tags: "100 prozent echt" },
    ],
  },
  {
    id: "symbols",
    label: "Symbole",
    icon: "🔥",
    items: [
      { emoji: "🔥", tags: "feuer lit heiß fire" },
      { emoji: "✨", tags: "funkeln magie neu" },
      { emoji: "⭐", tags: "stern star" },
      { emoji: "⚡", tags: "blitz schnell" },
      { emoji: "🎉", tags: "konfetti party" },
      { emoji: "🍺", tags: "bier prost taverne" },
      { emoji: "☕", tags: "kaffee wach" },
      { emoji: "🍕", tags: "pizza essen" },
      { emoji: "✅", tags: "haken fertig ok" },
      { emoji: "❌", tags: "kreuz nein fehler" },
      { emoji: "⚠️", tags: "warnung achtung" },
      { emoji: "❓", tags: "fragezeichen" },
      { emoji: "❗", tags: "ausrufezeichen" },
      { emoji: "🔊", tags: "laut sound musik" },
    ],
  },
];

function loadRecentEmojis(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_EMOJIS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string").slice(0, 16) : [];
  } catch {
    return [];
  }
}

export function recordRecentEmoji(emoji: string): void {
  try {
    const prev = loadRecentEmojis().filter((e) => e !== emoji);
    localStorage.setItem(RECENT_EMOJIS_KEY, JSON.stringify([emoji, ...prev].slice(0, 16)));
  } catch {
    // ignore
  }
}

export function replaceEmojiShortcuts(text: string): string {
  return text
    .replace(/(^|\s):-?\)(?=\s|$)/g, "$1😊")
    .replace(/(^|\s):-?D(?=\s|$)/g, "$1😄")
    .replace(/(^|\s):-?\((?=\s|$)/g, "$1😢")
    .replace(/(^|\s);-?\)(?=\s|$)/g, "$1😉")
    .replace(/(^|\s):-?P(?=\s|$)/gi, "$1😛")
    .replace(/(^|\s)<3(?=\s|$)/g, "$1❤️");
}

interface EmojiPickerPopoverProps {
  onSelect: (emoji: string) => void;
  onClose: () => void;
  align?: "left" | "right";
  position?: "top" | "bottom";
}

export function EmojiPickerPopover({
  onSelect,
  onClose,
  align = "right",
  position = "top",
}: EmojiPickerPopoverProps) {
  const [activeCat, setActiveCat] = useState<string>("smileys");
  const [query, setQuery] = useState("");
  const recent = useMemo(() => loadRecentEmojis(), []);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q) {
      return EMOJI_CATEGORIES.flatMap((c) => c.items).filter(
        (item) => item.tags.includes(q) || item.emoji.includes(q)
      );
    }
    if (activeCat === "recent") {
      return recent.map((emoji) => ({ emoji, tags: "" }));
    }
    return EMOJI_CATEGORIES.find((c) => c.id === activeCat)?.items || [];
  }, [query, activeCat, recent]);

  const posClass = position === "top" ? "bottom-full mb-2" : "top-full mt-2";
  const alignClass = align === "left" ? "left-0" : "right-0";

  return (
    <div
      className={`absolute ${posClass} ${alignClass} z-50 w-72 rounded-2xl border border-white/10 bg-[#151924] p-2.5 shadow-2xl`}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Search + Close */}
      <div className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#0d0f14] px-2.5 py-1.5">
        <Search className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Emoji suchen…"
          autoFocus
          className="flex-1 min-w-0 bg-transparent text-xs text-white placeholder:text-zinc-500 focus:outline-none"
        />
        <button
          type="button"
          onClick={onClose}
          className="rounded p-0.5 text-zinc-400 hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Category tabs */}
      {!query.trim() && (
        <div className="mt-2 flex items-center gap-1 border-b border-white/[0.07] pb-1.5">
          {recent.length > 0 && (
            <button
              type="button"
              onClick={() => setActiveCat("recent")}
              title="Zuletzt verwendet"
              className={`flex h-7 w-7 items-center justify-center rounded-lg text-xs transition-colors ${
                activeCat === "recent"
                  ? "bg-indigo-500/25 text-indigo-200"
                  : "text-zinc-400 hover:bg-white/[0.06]"
              }`}
            >
              <Clock className="h-3.5 w-3.5" />
            </button>
          )}
          {EMOJI_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setActiveCat(cat.id)}
              title={cat.label}
              className={`flex h-7 w-7 items-center justify-center rounded-lg text-sm transition-colors ${
                activeCat === cat.id
                  ? "bg-indigo-500/25"
                  : "opacity-75 hover:bg-white/[0.06] hover:opacity-100"
              }`}
            >
              {cat.icon}
            </button>
          ))}
        </div>
      )}

      {/* Emoji Grid */}
      <div className="mt-2 grid max-h-44 grid-cols-7 gap-1 overflow-y-auto pr-0.5">
        {filteredItems.length === 0 ? (
          <div className="col-span-7 py-6 text-center text-[11px] text-zinc-500">
            Kein Emoji gefunden
          </div>
        ) : (
          filteredItems.map((item, idx) => (
            <button
              key={`${item.emoji}-${idx}`}
              type="button"
              onClick={() => {
                recordRecentEmoji(item.emoji);
                onSelect(item.emoji);
              }}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-base hover:bg-white/10 transition-colors"
            >
              {item.emoji}
            </button>
          ))
        )}
      </div>
    </div>
  );
}

import { register, unregisterAll } from "@tauri-apps/plugin-global-shortcut";
import { HotkeySettings } from "../types/rtc";

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/**
 * Converts a browser KeyboardEvent into a Tauri global-shortcut accelerator string
 * (e.g. "Ctrl+Shift+M", "F9", "Alt+T").
 */
export function formatKeyboardEventToAccelerator(e: KeyboardEvent): string | null {
  const ignoredKeys = new Set(["Control", "Shift", "Alt", "Meta", "OS"]);
  if (ignoredKeys.has(e.key)) return null;

  const mods: string[] = [];
  if (e.ctrlKey) mods.push("Ctrl");
  if (e.altKey) mods.push("Alt");
  if (e.shiftKey) mods.push("Shift");
  if (e.metaKey) mods.push("Super");

  let key = e.key;
  if (key === " ") key = "Space";
  else if (key.length === 1) key = key.toUpperCase();
  else if (key.startsWith("Arrow")) key = key.replace("Arrow", "");

  return [...mods, key].join("+");
}

/**
 * Syncs global OS-level hotkeys (works even when a fullscreen game has focus).
 */
export async function syncGlobalHotkeys(
  settings: HotkeySettings,
  callbacks: {
    onToggleMute: () => void;
    onPushToTalkChange: (pressed: boolean) => void;
  }
): Promise<string | null> {
  if (!isTauriRuntime()) return null;

  try {
    await unregisterAll();
  } catch {
    // ignore
  }

  const errors: string[] = [];

  if (settings.toggleMuteHotkey) {
    try {
      await register(settings.toggleMuteHotkey, (event) => {
        if (event.state === "Pressed") {
          callbacks.onToggleMute();
        }
      });
    } catch (err) {
      errors.push(
        `Toggle-Mute (${settings.toggleMuteHotkey}): ${err instanceof Error ? err.message : "Fehler"}`
      );
    }
  }

  if (
    settings.pushToTalkEnabled &&
    settings.pushToTalkHotkey &&
    settings.pushToTalkHotkey !== settings.toggleMuteHotkey
  ) {
    try {
      await register(settings.pushToTalkHotkey, (event) => {
        if (event.state === "Pressed") {
          callbacks.onPushToTalkChange(true);
        } else if (event.state === "Released") {
          callbacks.onPushToTalkChange(false);
        }
      });
    } catch (err) {
      errors.push(
        `Push-to-Talk (${settings.pushToTalkHotkey}): ${err instanceof Error ? err.message : "Fehler"}`
      );
    }
  }

  return errors.length > 0 ? errors.join(" · ") : null;
}

export async function clearGlobalHotkeys(): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await unregisterAll();
  } catch {
    // ignore
  }
}

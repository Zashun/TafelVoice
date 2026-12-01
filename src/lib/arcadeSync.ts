import { supabase } from "./supabase";

export type ArcadeEyeStyle = "cyber-visor" | "round-eyes" | "angry-eyes";

export interface ArcadeEquippedCosmetics {
  capeId: string | null;
  hatId: string | null;
  trailId: string | null;
}

export interface ArcadeAppearance {
  bodyColor?: string;
  accentColor?: string;
  eyeStyle?: ArcadeEyeStyle;
  equippedCosmetics?: ArcadeEquippedCosmetics;
}

export interface ArcadeProfileRow {
  user_id: string;
  coins: number;
  appearance: ArcadeAppearance;
  unlocked_cosmetics: string[];
  rpg_progress: Record<string, unknown>;
}

export interface ArcadeEconomySyncInput {
  coins: number;
  ownedCosmetics?: string[];
  equippedCosmetics?: ArcadeEquippedCosmetics;
  appearance?: {
    bodyColor?: string;
    accentColor?: string;
    eyeStyle?: ArcadeEyeStyle;
  };
}

const DEFAULT_STARTER_COINS = 100;

function normalizeProfileRow(
  userId: string,
  raw?: Partial<ArcadeProfileRow> | null
): ArcadeProfileRow {
  const appearance =
    raw?.appearance && typeof raw.appearance === "object" && !Array.isArray(raw.appearance)
      ? (raw.appearance as ArcadeAppearance)
      : {};

  const unlocked = Array.isArray(raw?.unlocked_cosmetics)
    ? Array.from(
        new Set(raw.unlocked_cosmetics.filter((id): id is string => typeof id === "string"))
      )
    : [];

  const rpgProgress =
    raw?.rpg_progress &&
    typeof raw.rpg_progress === "object" &&
    !Array.isArray(raw.rpg_progress)
      ? (raw.rpg_progress as Record<string, unknown>)
      : {};

  return {
    user_id: raw?.user_id || userId,
    coins:
      typeof raw?.coins === "number" && Number.isFinite(raw.coins)
        ? Math.max(0, Math.floor(raw.coins))
        : DEFAULT_STARTER_COINS,
    appearance,
    unlocked_cosmetics: unlocked,
    rpg_progress: rpgProgress,
  };
}

/**
 * Loads the logged-in user's row from `arcade_profiles` or creates a fresh profile
 * with 100 starter coins if none exists yet.
 */
export async function loadOrCreateArcadeProfile(userId: string): Promise<ArcadeProfileRow> {
  if (!userId) {
    return normalizeProfileRow("guest");
  }

  try {
    const { data: existing, error: fetchError } = await supabase
      .from("arcade_profiles")
      .select("user_id, coins, appearance, unlocked_cosmetics, rpg_progress")
      .eq("user_id", userId)
      .maybeSingle();

    if (existing && !fetchError) {
      return normalizeProfileRow(userId, existing as Partial<ArcadeProfileRow>);
    }

    const defaultRow: ArcadeProfileRow = {
      user_id: userId,
      coins: DEFAULT_STARTER_COINS,
      appearance: {},
      unlocked_cosmetics: [],
      rpg_progress: {},
    };

    const { data: inserted, error: insertError } = await supabase
      .from("arcade_profiles")
      .insert(defaultRow)
      .select("user_id, coins, appearance, unlocked_cosmetics, rpg_progress")
      .single();

    if (inserted && !insertError) {
      return normalizeProfileRow(userId, inserted as Partial<ArcadeProfileRow>);
    }

    // Handle concurrent insert race condition by re-reading once
    const { data: retry } = await supabase
      .from("arcade_profiles")
      .select("user_id, coins, appearance, unlocked_cosmetics, rpg_progress")
      .eq("user_id", userId)
      .maybeSingle();

    if (retry) {
      return normalizeProfileRow(userId, retry as Partial<ArcadeProfileRow>);
    }

    if (insertError) {
      console.warn("[ArcadeSync] Could not create arcade_profiles row:", insertError.message);
    }
    return defaultRow;
  } catch (err) {
    console.warn("[ArcadeSync] Failed to load arcade profile:", err);
    return normalizeProfileRow(userId);
  }
}

/**
 * Persists updated coins, appearance (+ equipped cosmetics) and unlocked cosmetics
 * to `arcade_profiles` for the current user.
 */
export async function saveArcadeEconomy(
  userId: string,
  payload: ArcadeEconomySyncInput
): Promise<boolean> {
  if (!userId) return false;

  const coins = Math.max(0, Math.floor(Number(payload.coins) || 0));
  const unlockedCosmetics = Array.isArray(payload.ownedCosmetics)
    ? Array.from(
        new Set(payload.ownedCosmetics.filter((id): id is string => typeof id === "string"))
      )
    : [];

  const appearance: ArcadeAppearance = {
    ...(payload.appearance ?? {}),
    ...(payload.equippedCosmetics ? { equippedCosmetics: payload.equippedCosmetics } : {}),
  };

  try {
    const { data, error } = await supabase
      .from("arcade_profiles")
      .update({
        coins,
        appearance,
        unlocked_cosmetics: unlockedCosmetics,
      })
      .eq("user_id", userId)
      .select("user_id");

    if (error) {
      console.warn("[ArcadeSync] Economy update failed:", error.message);
      return false;
    }

    if (!data || data.length === 0) {
      const { error: upsertErr } = await supabase.from("arcade_profiles").upsert(
        {
          user_id: userId,
          coins,
          appearance,
          unlocked_cosmetics: unlockedCosmetics,
          rpg_progress: {},
        },
        { onConflict: "user_id" }
      );
      if (upsertErr) {
        console.warn("[ArcadeSync] Economy upsert fallback failed:", upsertErr.message);
        return false;
      }
    }

    return true;
  } catch (err) {
    console.warn("[ArcadeSync] Unexpected error saving economy:", err);
    return false;
  }
}

/**
 * Persists Vault Raiders / RPG progression data to `arcade_profiles.rpg_progress`.
 */
export async function saveArcadeRpgProgress(
  userId: string,
  rpgProgress: Record<string, unknown>
): Promise<boolean> {
  if (!userId || !rpgProgress || typeof rpgProgress !== "object") return false;

  try {
    const { data, error } = await supabase
      .from("arcade_profiles")
      .update({
        rpg_progress: rpgProgress,
      })
      .eq("user_id", userId)
      .select("user_id");

    if (error) {
      console.warn("[ArcadeSync] RPG progress update failed:", error.message);
      return false;
    }

    if (!data || data.length === 0) {
      const { error: upsertErr } = await supabase.from("arcade_profiles").upsert(
        {
          user_id: userId,
          coins: DEFAULT_STARTER_COINS,
          appearance: {},
          unlocked_cosmetics: [],
          rpg_progress: rpgProgress,
        },
        { onConflict: "user_id" }
      );
      if (upsertErr) {
        console.warn("[ArcadeSync] RPG progress upsert fallback failed:", upsertErr.message);
        return false;
      }
    }

    return true;
  } catch (err) {
    console.warn("[ArcadeSync] Unexpected error saving RPG progress:", err);
    return false;
  }
}

import { createClient } from "@supabase/supabase-js";

const DEFAULT_SUPABASE_URL = "https://rdebezwaqrfcocdocnit.supabase.co";
const DEFAULT_SUPABASE_ANON_KEY = "sb_publishable_bKt921Ba4Zwefnq5vRsm5w_ztO00k68";

function normalizeSupabaseUrl(raw: string): string {
  return raw.trim().replace(/\/rest\/v1\/?$/i, "").replace(/\/+$/, "");
}

export const SUPABASE_URL = normalizeSupabaseUrl(
  import.meta.env.VITE_SUPABASE_URL || DEFAULT_SUPABASE_URL
);

export const SUPABASE_ANON_KEY = (
  import.meta.env.VITE_SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON_KEY
).trim();

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
    storageKey: "tafelvoice:supabase:auth",
  },
  realtime: {
    params: {
      eventsPerSecond: 10,
    },
  },
});

import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm";
import { CONFIG, isConfigured } from "./config.js";
export const supabase = isConfigured()
  ? createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } })
  : null;
export async function checkBackend() {
  if (!supabase) return { configured: false, reachable: false, error: "Add your project URL and anon key in js/config.js." };
  try {
    const { error } = await supabase.auth.getSession();
    return { configured: true, reachable: !error, error: error?.message };
  } catch (e) { return { configured: true, reachable: false, error: e.message }; }
}

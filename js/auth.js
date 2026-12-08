import { supabase } from "./supabase-client.js";
export const auth = { session: null, recovery: false };
const back = () => location.origin + location.pathname;
export async function initAuth(onChange) {
  if (!supabase) return;
  const { data } = await supabase.auth.getSession();
  auth.session = data.session;
  supabase.auth.onAuthStateChange((evt, s) => {
    auth.session = s;
    if (evt === "PASSWORD_RECOVERY") { auth.recovery = true; location.hash = "#/reset"; }
    onChange(evt);
  });
}
const need = () => { if (!supabase) throw new Error("Supabase is not configured. Add your keys in js/config.js."); return supabase; };
const ok = ({ data, error }) => { if (error) throw error; return data; };
export const signIn = async (email, password) => ok(await need().auth.signInWithPassword({ email, password }));
export const signUp = async (email, password) => ok(await need().auth.signUp({ email, password, options: { emailRedirectTo: back() } }));
export const signOut = async () => ok(await need().auth.signOut());
export const resetPassword = async (email) => ok(await need().auth.resetPasswordForEmail(email, { redirectTo: back() }));
export const updatePassword = async (password) => ok(await need().auth.updateUser({ password }));

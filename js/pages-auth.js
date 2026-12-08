import * as A from "./auth.js";
import { supabase } from "./supabase-client.js";
import { isConfigured } from "./config.js";
import { toast, esc } from "./ui.js";

const field = (id, label, type, extra = "") => `<label for="${id}">${label}</label><input id="${id}" name="${id}" type="${type}" required ${extra}>`;
function card(view, { title, intro, fields, submit, links, onSubmit }) {
  const warn = isConfigured() ? "" : `<p class="err" role="alert">Supabase is not configured. Add your keys in js/config.js.</p>`;
  view.innerHTML = `<section class="authcard panel"><h1>${title}</h1><p>${intro}</p>${warn}<form>${fields}<p class="err" role="alert" id="msg"></p><button class="btn primary" type="submit">${submit}</button></form><p class="links">${links}</p></section>`;
  const f = view.querySelector("form"), msg = view.querySelector("#msg");
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = f.querySelector("button"); btn.disabled = true; msg.textContent = "";
    try { await onSubmit(Object.fromEntries(new FormData(f))); } catch (err) { msg.textContent = err.message; }
    btn.disabled = false;
  });
}
const email = field("email", "Email", "email", 'autocomplete="email"');
const pw = (id = "password", label = "Password", ac = "current-password") => field(id, label, "password", `minlength="8" autocomplete="${ac}"`);

export const loginPage = (v) => card(v, {
  title: "Sign in", intro: "Pick up where you left off.", fields: email + pw(), submit: "Sign in",
  links: '<a href="#/forgot">Forgot password?</a><a href="#/signup">Create account</a>',
  onSubmit: async ({ email, password }) => { await A.signIn(email, password); },
});
export const signupPage = (v) => card(v, {
  title: "Create account", intro: "Use at least 8 characters for your password.", fields: email + pw("password", "Password", "new-password"), submit: "Create account",
  links: '<a href="#/login">Already have an account?</a>',
  onSubmit: async ({ email, password }) => {
    const d = await A.signUp(email, password);
    if (!d.session) { toast("Check your email to confirm your account, then sign in.", "success", 7000); location.hash = "#/login"; }
  },
});
export const forgotPage = (v) => card(v, {
  title: "Reset password", intro: "We will email you a link to choose a new password.", fields: email, submit: "Send reset link",
  links: '<a href="#/login">Back to sign in</a>',
  onSubmit: async ({ email }) => { await A.resetPassword(email); toast("If that email has an account, a reset link is on its way.", "success", 7000); },
});
export const resetPage = (v) => card(v, {
  title: "Choose a new password", intro: "Open this page from the link in your reset email.", fields: pw("password", "New password", "new-password"), submit: "Save password",
  links: '<a href="#/login">Back to sign in</a>',
  onSubmit: async ({ password }) => { await A.updatePassword(password); A.auth.recovery = false; toast("Password updated", "success"); location.hash = "#/"; },
});

export async function settingsPage(view) {
  const uid = A.auth.session.user.id;
  const { data: p, error } = await supabase.from("profiles").select("display_name").eq("id", uid).maybeSingle();
  if (error) throw error;
  view.innerHTML = `<h1>Settings</h1>
  <section class="panel"><h2>Profile</h2><form id="pf"><p>Signed in as ${esc(A.auth.session.user.email)}</p>
  <label for="dn">Display name</label><input id="dn" name="dn" maxlength="60" value="${esc(p?.display_name ?? "")}">
  <p class="err" role="alert" id="m1"></p><button class="btn primary" type="submit">Save profile</button></form></section>
  <section class="panel"><h2>Password</h2><form id="pw">${pw("password", "New password", "new-password")}<p class="err" role="alert" id="m2"></p><button class="btn primary" type="submit">Change password</button></form></section>`;
  const bind = (id, mid, fn, done) => view.querySelector(id).addEventListener("submit", async (e) => {
    e.preventDefault(); const m = view.querySelector(mid); m.textContent = "";
    try { await fn(Object.fromEntries(new FormData(e.target))); toast(done, "success"); e.target.reset?.(); } catch (err) { m.textContent = err.message; }
  });
  bind("#pf", "#m1", async ({ dn }) => { const { error } = await supabase.from("profiles").update({ display_name: dn.trim() || null, updated_at: new Date().toISOString() }).eq("id", uid); if (error) throw error; }, "Profile saved");
  bind("#pw", "#m2", ({ password }) => A.updatePassword(password), "Password updated");
}

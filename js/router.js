import { auth } from "./auth.js";
import { esc } from "./ui.js";
const routes = new Map();
// mode: "private" needs a session, "guest" is for signed-out users, "open" is always reachable
export const route = (path, render, mode = "private") => routes.set(path, { render, mode });
export async function navigate() {
  const [rawPath, rawQuery = ""] = location.hash.replace(/^#/, "").split("?");
  let path = rawPath;
  if (!path.startsWith("/")) path = "/"; // ignores auth-token hashes
  const r = routes.get(path), authed = !!auth.session;
  document.querySelector(".shell").dataset.auth = authed ? "in" : "out";
  document.querySelector(".shell").dataset.focus = path === "/attempt" ? "true" : "false";
  if (r?.mode === "private" && !authed) { location.hash = "#/login"; return; }
  if (r?.mode === "guest" && authed) { location.hash = "#/"; return; }
  document.querySelectorAll(".nav a").forEach((a) => a.getAttribute("href") === `#${path}` ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  const view = document.getElementById("view");
  view.innerHTML = "";
  if (!r) { view.innerHTML = `<h1>Page not found</h1><p>Nothing lives at <code>${esc(path)}</code>. <a href="#/">Go to the dashboard</a>.</p>`; return; }
  try { await r.render(view, new URLSearchParams(rawQuery)); } catch (e) { view.innerHTML = `<h1>Something went wrong</h1><p>${esc(e.message)}</p>`; }
  view.focus();
}
export const startRouter = () => { addEventListener("hashchange", navigate); navigate(); };

export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export function toast(message, type = "info", ms = 4000) {
  const host = document.getElementById("toasts");
  const el = document.createElement("div");
  el.className = `toast ${type}`; el.textContent = message;
  host.append(el); setTimeout(() => el.remove(), ms);
}
export function confirmDialog({ title, body, confirmLabel = "Delete", danger = true }) {
  return new Promise((resolve) => {
    const d = document.createElement("dialog");
    d.setAttribute("aria-labelledby", "dlg-t");
    d.innerHTML = `<h2 id="dlg-t">${esc(title)}</h2><p>${esc(body)}</p><div class="actions"><button class="btn" value="no">Cancel</button><button class="btn ${danger ? "danger" : "primary"}" value="yes">${esc(confirmLabel)}</button></div>`;
    d.addEventListener("click", (e) => { const v = e.target.closest("button")?.value; if (v) d.close(v); });
    d.addEventListener("close", () => { resolve(d.returnValue === "yes"); d.remove(); });
    document.body.append(d); d.showModal();
  });
}
export const loading = (label = "Loading") => `<p role="status"><span class="spinner" aria-hidden="true"></span> ${esc(label)}…</p>`;

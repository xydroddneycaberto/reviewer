// Pure helpers (no browser or CDN dependencies) so they can be unit-tested.
export const MAX_BYTES = 20 * 1024 * 1024;
export const TYPES = { pdf: "application/pdf", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation", txt: "text/plain", csv: "text/csv", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };
export const ext = (n) => (n.includes(".") ? n.split(".").pop() : "").toLowerCase();
export function validateFile(f) {
  const e = ext(f.name);
  if (!TYPES[e]) return `.${e || "?"} files are not supported. Use PDF, DOCX, PPTX, TXT, CSV, PNG, JPG or WEBP.`;
  if (f.size === 0) return "This file is empty.";
  if (f.size > MAX_BYTES) return "Files must be 20 MB or smaller.";
  return null;
}
export const safeName = (n) => n.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w.\-]+/g, "_").slice(-100) || "file";
export function chunkText(text, ref, max = 3000) {
  const paras = text.replace(/\r/g, "").split("\n").map((s) => s.trim()).filter(Boolean);
  const out = []; let cur = "";
  for (const p of paras) {
    if (cur && cur.length + p.length + 1 > max) { out.push(cur); cur = ""; }
    cur += (cur ? "\n" : "") + p;
    while (cur.length > max) { out.push(cur.slice(0, max)); cur = cur.slice(max); }
  }
  if (cur) out.push(cur);
  return out.map((content, i) => ({ ref: out.length > 1 ? `${ref} (part ${i + 1})` : ref, content }));
}
export function parseCSV(t) {
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && t[i + 1] === "\n") i++; row.push(cell); cell = ""; rows.push(row); row = []; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}
export function csvSections(text) {
  const rows = parseCSV(text); if (!rows.length) return [];
  const [h, ...body] = rows;
  if (!body.length) return [{ ref: "Header", content: h.join(", ") }];
  const out = [];
  for (let i = 0; i < body.length; i += 50) {
    const part = body.slice(i, i + 50);
    out.push({ ref: `Rows ${i + 1}–${i + part.length}`, content: part.map((r) => h.map((k, j) => `${k}: ${r[j] ?? ""}`).join("; ")).join("\n") });
  }
  return out;
}
export const slideNum = (n) => +(n.match(/slide(\d+)\.xml$/)?.[1] ?? 0);
export const slideText = (xml) => xml.split("</a:p>").map((p) => [...p.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => m[1]).join("")).filter(Boolean).join("\n")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

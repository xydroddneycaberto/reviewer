// Regression guard: every named import resolves to a real export, and every nav link has a registered route.
import fs from "node:fs"; import path from "node:path"; import url from "node:url";
const root = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), ".."), jsDir = path.join(root, "js");
let ok = 0, bad = 0; const t = (n, c) => { c ? ok++ : (bad++, console.log("FAIL", n)); };
const exportsOf = (src) => { const s = new Set(); for (const m of src.matchAll(/export\s+(?:async\s+)?(?:const|let|function|class)\s+(\w+)/g)) s.add(m[1]); for (const m of src.matchAll(/export\s*\{([^}]*)\}/g)) m[1].split(",").forEach((x) => s.add(x.trim().split(/\s+as\s+/).pop())); return s; };
const files = fs.readdirSync(jsDir).filter((f) => f.endsWith(".js")), src = Object.fromEntries(files.map((f) => [f, fs.readFileSync(path.join(jsDir, f), "utf8")]));
for (const f of files) for (const m of src[f].matchAll(/import\s*\{([^}]*)\}\s*from\s*"(\.\/[^"]+)"/g)) {
  const target = m[2].replace("./", ""); t(`${f} imports missing file ${target}`, !!src[target]); if (!src[target]) continue;
  const ex = exportsOf(src[target]);
  for (const name of m[1].split(",").map((x) => x.trim().split(/\s+as\s+/)[0]).filter(Boolean)) t(`${f} imports ${name}, which ${target} does not export`, ex.has(name));
}
const routes = new Set([...src["main.js"].matchAll(/route\("([^"]+)"/g)].map((m) => m[1]));
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
for (const m of html.matchAll(/href="#(\/[^"?]*)"/g)) t(`index.html links to #${m[1]} but no route is registered`, routes.has(m[1]));
for (const f of files) for (const m of src[f].matchAll(/href="#(\/[a-z-]+(?:\/[a-z-]+)?)(?:\?[^"]*)?"/g)) t(`${f} links to #${m[1]} but no route is registered`, routes.has(m[1]));
t("config.js holds placeholders only", /YOUR-PROJECT-REF/.test(src["config.js"]) && /YOUR-ANON-KEY/.test(src["config.js"]));
console.log(`${ok} passed, ${bad} failed`);

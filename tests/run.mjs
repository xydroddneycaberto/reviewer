// Runs every *.test.* file in this folder and prints a summary. Usage: node tests/run.mjs   (Node 22.6 or newer)
import { spawnSync } from "node:child_process"; import fs from "node:fs"; import path from "node:path"; import url from "node:url";
const dir = path.dirname(url.fileURLToPath(import.meta.url));
let pass = 0, fail = 0, broken = 0;
for (const f of fs.readdirSync(dir).filter((x) => /\.test\.m[jt]s$/.test(x)).sort()) {
  const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", path.join(dir, f)], { encoding: "utf8" });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`, m = out.match(/(\d+) passed, (\d+) failed/);
  if (!m) { broken++; console.log(`BROKEN  ${f}\n${out.trim().split("\n").slice(-6).join("\n")}`); continue; }
  pass += +m[1]; fail += +m[2];
  console.log(`${+m[2] ? "FAILED " : "ok     "} ${f}  (${m[1]} passed, ${m[2]} failed)`);
  out.split("\n").filter((l) => l.startsWith("FAIL")).forEach((l) => console.log(`        ${l}`));
}
console.log(`\n${pass} passed, ${fail} failed${broken ? `, ${broken} test file(s) could not run` : ""}`);
process.exit(fail || broken ? 1 : 0);

// Static security audit of the migrations: RLS everywhere, read-only server-owned tables, locked-down functions, no secrets in the frontend.
import fs from "node:fs"; import path from "node:path"; import url from "node:url";
const root = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
let ok = 0, bad = 0; const t = (n, c) => { c ? ok++ : (bad++, console.log("FAIL", n)); };
const dir = path.join(root, "supabase/migrations"), files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
const sql = files.map((f) => fs.readFileSync(path.join(dir, f), "utf8")).join("\n").replace(/--.*$/gm, "");
const stmts = sql.split(/;\s*\n/).map((s) => s.trim());
const loopTables = new Set([...sql.matchAll(/array\[((?:'\w+',?\s*)+)\]/g)].flatMap((m) => [...m[1].matchAll(/'(\w+)'/g)].map((x) => x[1])));
const tables = [...new Set([...sql.matchAll(/create table (?:if not exists )?public\.(\w+)/g)].map((m) => m[1]))];
t("found the expected tables", tables.length >= 17);
for (const tb of tables) {
  t(`RLS enabled on ${tb}`, loopTables.has(tb) || new RegExp(`alter table public\\.${tb} enable row level security`).test(sql));
  t(`at least one policy on ${tb}`, loopTables.has(tb) || new RegExp(`create policy "[^"]+" on public\\.${tb}\\b`).test(sql));
}
const policies = [...sql.matchAll(/create policy "([^"]+)" on ([\w.]+) for (\w+)([\s\S]*?)(?=;\s*\n|$)/g)].map((m) => ({ name: m[1], table: m[2], cmd: m[3], body: m[4] }));
for (const tb of ["assessment_attempts", "attempt_questions", "attempt_answers", "results", "ai_usage_logs", "flashcard_reviews"])
  t(`${tb} is read-only for the browser`, policies.filter((p) => p.table === `public.${tb}`).every((p) => p.cmd === "select") && !loopTables.has(tb));
for (const p of policies.filter((x) => x.cmd === "all")) t(`"for all" policy on ${p.table} has a WITH CHECK`, /with check/i.test(p.body));
t("question_options policy checks parent ownership", policies.some((p) => p.table === "public.question_options" && /exists \(select 1 from public\.questions/.test(p.body)));
t("assessment_questions policy checks both parents", policies.some((p) => p.table === "public.assessment_questions" && /public\.assessments/.test(p.body) && /public\.questions/.test(p.body)));
t("extracted_content policy checks material ownership", policies.some((p) => p.table === "public.extracted_content" && /public\.study_materials/.test(p.body)));
const fns = sql.split("create or replace function public.").slice(1).map((c) => ({ name: c.match(/^(\w+)/)[1], head: c.slice(0, c.indexOf("$$")) }));
t("found the expected functions", new Set(fns.map((f) => f.name)).size >= 14);
for (const f of fns) t(`${f.name} pins search_path`, /set search_path/i.test(f.head));
const revokes = stmts.filter((s) => /^revoke all on function/i.test(s)), grants = stmts.filter((s) => /^grant execute on function/i.test(s));
const names = (list) => new Set(list.flatMap((s) => [...s.matchAll(/public\.(\w+)\(/g)].map((m) => m[1])));
for (const n of new Set(fns.map((f) => f.name))) {
  if (n === "handle_new_user") continue;
  if (n.startsWith("_")) {
    const rv = revokes.filter((s) => new RegExp(`public\\.${n}\\(`).test(s));
    t(`internal ${n} is revoked from browser roles`, rv.length > 0 && rv.every((s) => /authenticated/.test(s)));
  } else {
    t(`API ${n} is revoked from anon`, revokes.some((s) => new RegExp(`public\\.${n}\\(`).test(s) && /anon/.test(s)));
    t(`API ${n} is granted to authenticated only`, grants.some((s) => new RegExp(`public\\.${n}\\(`).test(s) && /to authenticated$/i.test(s)));
  }
}
t("no grant to anon", !grants.some((s) => /to\s+(anon|public)\b/i.test(s)));
for (const v of [...sql.matchAll(/create view public\.(\w+)([\s\S]*?)\bas\b/g)]) t(`view ${v[1]} uses security_invoker`, /security_invoker\s*=\s*on/.test(v[2]));
t("storage policies are folder-scoped (4)", (sql.match(/storage\.foldername\(name\)\)\[1\] = auth\.uid\(\)::text/g) ?? []).length >= 4);
t("materials bucket is private", /'materials','materials',false/.test(sql));
for (const f of fs.readdirSync(path.join(root, "js")).filter((x) => x.endsWith(".js")).concat(["../index.html"])) {
  const code = fs.readFileSync(path.join(root, f.endsWith(".html") ? f.replace("../", "") : `js/${f}`), "utf8").split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  t(`no secrets in ${f}`, !/service_role|GEMINI_API_KEY|sb_secret_|eyJ[A-Za-z0-9_-]{20,}/.test(code));
}
const fnSrc = fs.readFileSync(path.join(root, "supabase/functions/generate-quiz/index.ts"), "utf8");
t("edge function requires a signed-in user", /auth\.getUser\(\)/.test(fnSrc) && /status|401/.test(fnSrc));
t("edge function only allows Flash models", /flash/.test(fnSrc) && /!\/pro\//.test(fnSrc));
t("edge function reads the key from secrets", /Deno\.env\.get\("GEMINI_API_KEY"\)/.test(fnSrc));
console.log(`${ok} passed, ${bad} failed`);

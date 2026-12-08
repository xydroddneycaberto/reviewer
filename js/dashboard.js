import { supabase } from "./supabase-client.js";
import { loading, esc } from "./ui.js";
import { renderPerformance } from "./results.js";

const count = async (table, filter) => {
  let q = supabase.from(table).select("id", { count: "exact", head: true });
  if (filter) q = filter(q);
  const { count: c, error } = await q; if (error) throw error; return c ?? 0;
};
export async function dashboardPage(view) {
  view.innerHTML = `<h1>Dashboard</h1>${loading("Loading your stats")}`;
  await supabase.rpc("finalize_my_expired"); // submits any timed attempt that expired while the tab was closed
  const [materials, subjects, topics, questions, quizzes, exams, attempts, scored, recent] = await Promise.all([
    count("study_materials"), count("subjects"), count("topics"), count("questions"),
    count("assessments", (q) => q.eq("kind", "quiz").eq("is_system", false)), count("assessments", (q) => q.eq("kind", "exam").eq("is_system", false)),
    count("assessment_attempts", (q) => q.not("submitted_at", "is", null)),
    supabase.from("assessment_attempts").select("score_percent").not("submitted_at", "is", null).not("score_percent", "is", null).limit(500),
    supabase.from("assessment_attempts").select("score_percent,submitted_at,assessments(title)").not("submitted_at", "is", null).order("submitted_at", { ascending: false }).limit(5),
  ]);
  if (scored.error) throw scored.error; if (recent.error) throw recent.error;
  const scores = scored.data.map((r) => Number(r.score_percent));
  const avg = scores.length ? `${(scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1)}%` : "–";
  const stat = (n, l) => `<div class="stat"><b>${n}</b><span>${l}</span></div>`;
  const rows = recent.data.map((r) => `<tr><td>${esc(r.assessments?.title ?? "Deleted assessment")}</td><td>${Number(r.score_percent ?? 0).toFixed(1)}%</td><td>${new Date(r.submitted_at).toLocaleString()}</td></tr>`).join("");
  const off = (t, ph) => `<span class="btn" aria-disabled="true" title="Available in ${ph}">${t}</span>`;
  view.innerHTML = `<h1>Dashboard</h1>
  <div class="stats">${stat(materials, "Materials")}${stat(subjects, "Subjects")}${stat(topics, "Topics")}${stat(questions, "Questions")}${stat(quizzes, "Quizzes")}${stat(exams, "Exams")}${stat(attempts, "Attempts")}${stat(avg, "Average score")}</div>
  <section class="panel"><h2>Start studying</h2><div class="shortcuts"><a class="btn primary" href="#/materials">Upload material</a><a class="btn" href="#/generate">Generate questions</a><a class="btn" href="#/assessments">Start assessment</a></div></section>
  <section class="panel"><h2>Recent activity</h2>${rows ? `<table><thead><tr><th>Assessment</th><th>Score</th><th>Submitted</th></tr></thead><tbody>${rows}</tbody></table>` : `<p class="empty">No attempts yet. Finished assessments will show up here.</p>`}</section>
  <section class="panel"><h2>Performance trends and weak topics</h2><div id="perf"></div></section>`;
  await renderPerformance(view.querySelector("#perf"));
}

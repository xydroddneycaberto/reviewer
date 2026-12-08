import { supabase } from "./supabase-client.js";
import { esc, loading } from "./ui.js";
import { trendStats, improvement, groupAccuracy, frequentlyMissed, weakAreas, lineChartSvg, correctText, answerText, statusOf, pct } from "./analytics-utils.js";
import { TYPE_LABELS, hash } from "./question-utils.js";
import { toast } from "./ui.js";

const must = ({ data, error }) => { if (error) throw error; return data; };
const when = (iso) => new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
const dur = (s) => `${Math.floor(s / 60)} min ${s % 60} s`;
const bar = (p) => `<div class="bar" aria-hidden="true"><span style="width:${p}%"></span></div><span>${p}%</span>`;
const chartPoints = (rs) => rs.slice().reverse().slice(-30).map((r) => ({ label: `${r.assessments?.title ?? "Assessment"}, ${when(r.submitted_at)}`, value: Number(r.score_percent) }));
const loadResults = async (limit = 200) => must(await supabase.from("results").select("*, assessments(title)").order("submitted_at", { ascending: false }).limit(limit));
const loadNames = async () => { const [s, t] = await Promise.all([supabase.from("subjects").select("id,name").then(must), supabase.from("topics").select("id,name,subject_id").then(must)]); return { subjects: s, topics: t, sname: (id) => s.find((x) => x.id === id)?.name ?? "No subject", tname: (id) => t.find((x) => x.id === id)?.name ?? "" }; };
const labelOf = (n) => (p) => (p.topic_id ? `${n.sname(p.subject_id)} / ${n.tname(p.topic_id)}` : n.sname(p.subject_id));

export async function renderPerformance(el) {
  el.innerHTML = loading("Loading performance");
  const [rs, progress, n] = await Promise.all([loadResults(30), supabase.from("study_progress").select("*").then(must), loadNames()]);
  if (!rs.length) { el.innerHTML = `<p class="empty">No graded attempts yet. Finish an assessment and your trends and weak topics will appear here.</p>`; return; }
  const weak = weakAreas(progress, labelOf(n)).slice(0, 5), imp = improvement(rs.slice().reverse().map((r) => Number(r.score_percent)));
  el.innerHTML = `${lineChartSvg(chartPoints(rs).slice(-10), { title: "Your last scores" })}${imp !== null ? `<p>${imp >= 0 ? "Up" : "Down"} ${Math.abs(imp)} points compared with your earlier attempts.</p>` : ""}
    <h3>Weak topics</h3>${weak.length ? `<ul>${weak.map((w) => `<li>${esc(w.label)}: ${w.accuracy}% correct over ${w.total} questions</li>`).join("")}</ul>` : `<p class="empty">None yet. A topic shows here after 5 or more questions with under 70% correct.</p>`}<p><a href="#/analytics">See full analytics</a></p>`;
}

export async function resultsPage(view) {
  view.innerHTML = `<h1>Results</h1>${loading("Loading your results")}`;
  const all = await loadResults(), titles = [...new Map(all.map((r) => [r.assessment_id, r.assessments?.title ?? "Deleted assessment"])).entries()];
  const draw = (f) => {
    const rs = f ? all.filter((r) => r.assessment_id === f) : all;
    view.querySelector("#out").innerHTML = !all.length ? `<p class="empty">No results yet. <a href="#/assessments">Take an assessment</a> and it will appear here.</p>` : `<h2>Score history</h2>${lineChartSvg(chartPoints(rs))}
      <div class="tablewrap"><table><thead><tr><th>Assessment</th><th>Date</th><th>Score</th><th>Result</th><th>Correct</th><th>Incorrect</th><th>Unanswered</th><th>Time</th><th></th></tr></thead><tbody>${rs.map((r) => `<tr><td>${esc(r.assessments?.title ?? "Deleted assessment")}</td><td>${when(r.submitted_at)}</td><td>${Number(r.score_percent).toFixed(1)}%</td><td>${r.passed ? "Passed" : "Not passed"}${r.auto_submitted ? " (timed out)" : ""}</td><td>${r.correct_count}</td><td>${r.incorrect_count}</td><td>${r.unanswered_count}</td><td>${dur(r.time_spent_seconds)}</td><td><a class="btn" href="#/review?id=${r.attempt_id}">Review</a></td></tr>`).join("")}</tbody></table></div>`;
  };
  view.innerHTML = `<h1>Results</h1><section class="panel">${all.length ? `<label for="fa">Assessment</label><select id="fa"><option value="">All assessments</option>${titles.map(([id, t]) => `<option value="${id}">${esc(t)}</option>`).join("")}</select>` : ""}<div id="out"></div></section>`;
  view.querySelector("#fa")?.addEventListener("input", (e) => draw(e.target.value)); draw("");
}

export async function reviewPage(view, params) {
  const id = params.get("id"); view.innerHTML = `<h1>Review</h1>${loading("Loading your answers")}`;
  const [res, rows] = await Promise.all([supabase.from("results").select("*, assessments(title)").eq("attempt_id", id).maybeSingle().then(must), supabase.from("attempt_questions").select("position,snapshot,attempt_answers(answer,is_correct,marked)").eq("attempt_id", id).order("position").then(must)]);
  if (!res || !rows.length) { view.innerHTML = `<h1>Review</h1><p>This attempt was not found, or it has not been submitted yet. <a href="#/results">Back to results</a></p>`; return; }
  const items = rows.map((r) => { const aa = Array.isArray(r.attempt_answers) ? r.attempt_answers[0] : r.attempt_answers; return { i: r.position + 1, s: r.snapshot, a: aa?.answer ?? null, marked: !!aa?.marked, st: statusOf(aa?.answer, aa?.is_correct) }; });
  const LABEL = { correct: "Correct", incorrect: "Incorrect", unanswered: "Unanswered" };
  const draw = (f) => {
    view.querySelector("#qs").innerHTML = items.filter((x) => !f || x.st === f).map((x) => `<article class="panel rv ${x.st}"><p><b>${x.i}.</b> ${esc(x.s.prompt)} <small class="empty">${TYPE_LABELS[x.s.type]}, ${esc(x.s.difficulty)}</small></p>
      <p><b>${LABEL[x.st]}.</b>${x.marked ? " Marked for review." : ""}</p><p>Your answer: ${esc(answerText(x.s, x.a))}</p>${x.st === "correct" ? "" : `<p>Correct answer: ${esc(correctText(x.s))}</p>`}
      ${x.s.explanation ? `<p class="empty">${esc(x.s.explanation)}</p>` : ""}${x.s.source_ref ? `<p class="empty">Source: ${esc(x.s.source_ref)}</p>` : ""}${x.st === "correct" ? "" : `<button class="btn" data-fc="${x.i - 1}">Save as flashcard</button>`}</article>`).join("") || `<p class="empty">Nothing in this view.</p>`;
  };
  const c = (s) => items.filter((x) => x.st === s).length;
  view.innerHTML = `<h1>${esc(res.assessments?.title ?? "Review")}</h1><section class="panel"><p class="score">${Number(res.score_percent).toFixed(1)}%</p><p><b>${res.passed ? "Passed" : "Not passed"}</b>, ${when(res.submitted_at)}, ${dur(res.time_spent_seconds)}${res.auto_submitted ? ", submitted automatically when time ran out" : ""}</p>
    <div class="types" role="group" aria-label="Filter answers"><button class="btn primary" data-f="">All (${items.length})</button><button class="btn" data-f="incorrect">Incorrect (${c("incorrect")})</button><button class="btn" data-f="unanswered">Unanswered (${c("unanswered")})</button><button class="btn" data-f="correct">Correct (${c("correct")})</button></div></section><div id="qs"></div><p><a class="btn" href="#/results">Back to results</a></p>`;
  view.querySelector(".types").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; view.querySelectorAll(".types .btn").forEach((x) => x.classList.toggle("primary", x === b)); draw(b.dataset.f); });
  view.querySelector("#qs").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-fc]"); if (!b) return; const s = items[+b.dataset.fc].s; b.disabled = true;
    try {
      const { error } = await supabase.from("flashcards").insert({ front: s.prompt.slice(0, 600), back: `${correctText(s)}${s.explanation ? `\n\n${s.explanation}` : ""}`.slice(0, 1500), front_hash: await hash(s.prompt), subject_id: s.subject_id || null, topic_id: s.topic_id || null, source: "question", source_ref: s.source_ref || null });
      if (error) { if (error.code === "23505") { toast("That question is already a flashcard.", "info"); return; } throw error; } toast("Saved as a flashcard", "success"); b.textContent = "Saved";
    } catch (err) { toast(err.message, "error"); b.disabled = false; }
  });
  draw("");
}

export async function analyticsPage(view) {
  view.innerHTML = `<h1>Analytics</h1>${loading("Crunching your results")}`;
  const [rs, progress, qrows, n] = await Promise.all([loadResults(), supabase.from("study_progress").select("*").then(must),
    supabase.from("attempt_question_results").select("question_id,prompt,type,difficulty,answered,is_correct,submitted_at").order("submitted_at", { ascending: false }).limit(5000).then(must), loadNames()]);
  if (!rs.length) { view.innerHTML = `<h1>Analytics</h1><p class="empty">No graded attempts yet. <a href="#/assessments">Take an assessment</a> to see your performance here.</p>`; return; }
  const st = trendStats(rs), imp = improvement(rs.slice().reverse().map((r) => Number(r.score_percent)));
  const rowsOf = (list, name) => `<table><thead><tr><th>${name}</th><th>Questions</th><th>Correct</th><th>Accuracy</th></tr></thead><tbody>${list.map((g) => `<tr><td>${esc(g.label)}</td><td>${g.total}</td><td>${g.correct}</td><td class="barcell">${bar(g.accuracy)}</td></tr>`).join("")}</tbody></table>`;
  const bySubject = [...progress.reduce((m, p) => { const g = m.get(p.subject_id) ?? { total: 0, correct: 0 }; g.total += p.questions_total; g.correct += p.correct_count; return m.set(p.subject_id, g); }, new Map())].map(([id, g]) => ({ label: n.sname(id), ...g, accuracy: pct(g.correct, g.total) })).sort((a, b) => a.accuracy - b.accuracy);
  const byTopic = progress.filter((p) => p.topic_id).map((p) => ({ label: labelOf(n)(p), total: p.questions_total, correct: p.correct_count, accuracy: pct(p.correct_count, p.questions_total), last: p.last_studied_at })).sort((a, b) => a.accuracy - b.accuracy);
  const diff = ["easy", "medium", "hard"].map((d) => { const g = groupAccuracy(qrows.filter((r) => r.difficulty === d), () => d)[0]; return g ? { label: d[0].toUpperCase() + d.slice(1), ...g } : null; }).filter(Boolean);
  const types = groupAccuracy(qrows, (r) => r.type).map((g) => ({ label: TYPE_LABELS[g.key] ?? g.key, ...g })).sort((a, b) => a.accuracy - b.accuracy);
  const weak = weakAreas(progress, labelOf(n)), missed = frequentlyMissed(qrows).slice(0, 10);
  view.innerHTML = `<h1>Analytics</h1><div class="stats"><div class="stat"><b>${st.attempts}</b><span>Attempts</span></div><div class="stat"><b>${st.average}%</b><span>Average score</span></div><div class="stat"><b>${st.best}%</b><span>Best score</span></div><div class="stat"><b>${st.passRate}%</b><span>Pass rate</span></div>
    <div class="stat"><b>${imp === null ? "–" : `${imp >= 0 ? "+" : ""}${imp}`}</b><span>Change in points</span></div></div>
    <section class="panel"><h2>Score history</h2>${lineChartSvg(chartPoints(rs))}${imp !== null ? `<p>Your latest scores are ${Math.abs(imp)} points ${imp >= 0 ? "higher" : "lower"} than the ones before them.</p>` : `<p class="empty">Improvement shows after two attempts.</p>`}</section>
    <section class="panel"><h2>Weak areas</h2>${weak.length ? `<ul>${weak.map((w) => `<li><b>${esc(w.label)}</b>: ${w.accuracy}% correct over ${w.total} questions</li>`).join("")}</ul>` : `<p class="empty">No weak areas flagged. A subject or topic appears after 5 or more questions with under 70% correct.</p>`}</section>
    <section class="panel"><h2>By subject</h2><div class="tablewrap">${rowsOf(bySubject, "Subject")}</div>${byTopic.length ? `<h2>By topic</h2><div class="tablewrap">${rowsOf(byTopic, "Topic")}</div>` : ""}</section>
    <section class="panel"><h2>By difficulty</h2><div class="tablewrap">${rowsOf(diff, "Difficulty")}</div><h2>By question type</h2><div class="tablewrap">${rowsOf(types, "Type")}</div></section>
    <section class="panel"><h2>Frequently missed questions</h2>${missed.length ? `<ol>${missed.map((m) => `<li>${esc(m.prompt.length > 140 ? m.prompt.slice(0, 140) + "…" : m.prompt)} <span class="empty">Missed ${m.misses} of ${m.appearances} times</span></li>`).join("")}</ol>` : `<p class="empty">Nothing yet. A question shows here once you have missed it twice.</p>`}</section>
    <p class="empty">Based on your ${qrows.length} most recent graded questions. Unanswered questions count as incorrect.</p>`;
}

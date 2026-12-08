import { supabase } from "./supabase-client.js";
import { esc, loading, toast } from "./ui.js";
import { rpc } from "./exam.js";
import { mistakeSummary, mistakeProgress, groupBySubjectTopic } from "./analytics-utils.js";
import { TYPE_LABELS } from "./question-utils.js";

const must = ({ data, error }) => { if (error) throw error; return data; };

export async function mistakesPage(view) {
  view.innerHTML = `<h1>Mistake review</h1>${loading("Collecting your mistakes")}`;
  const [rows, subjects, topics, open] = await Promise.all([
    supabase.from("attempt_question_results").select("question_id,prompt,type,difficulty,subject_id,topic_id,is_correct,submitted_at").order("submitted_at", { ascending: false }).limit(5000).then(must),
    supabase.from("subjects").select("id,name").then(must), supabase.from("topics").select("id,name,subject_id").then(must),
    supabase.from("assessment_attempts").select("id, assessments!inner(is_system)").eq("status", "in_progress").eq("assessments.is_system", true).limit(1).then(must)]);
  const all = mistakeSummary(rows), sname = (id) => subjects.find((s) => s.id === id)?.name ?? "No subject", tname = (id) => topics.find((t) => t.id === id)?.name ?? "No topic";
  if (!all.length && !open.length) { view.innerHTML = `<h1>Mistake review</h1><p class="empty">No mistakes yet. Questions you get wrong or leave blank in a graded assessment collect here so you can retry them. <a href="#/assessments">Take an assessment</a>.</p>`; return; }
  const sel = (arr, id, label) => `<option value="">${label}</option>${arr.map((x) => `<option value="${x.id}" ${x.id === id ? "selected" : ""}>${esc(x.name)}</option>`).join("")}`;
  view.innerHTML = `<h1>Mistake review</h1><section class="panel"><div id="sum"></div>${open.length ? `<p><a class="btn primary" href="#/attempt?id=${open[0].id}">Resume your retry in progress</a></p>` : ""}
    <div class="row2 filters"><div><label for="fs">Subject</label><select id="fs">${sel(subjects, "", "All subjects")}</select></div><div><label for="ft">Topic</label><select id="ft">${sel(topics, "", "All topics")}</select></div>
    <div><label for="fx">Show</label><select id="fx"><option value="open">Open mistakes</option><option value="resolved">Resolved</option><option value="">Both</option></select></div></div>
    <div class="acts"><button class="btn primary" id="retry"></button><span id="rm" class="err" role="alert"></span></div></section><div id="list"></div>`;
  const $ = (s) => view.querySelector(s);
  const filtered = () => all.filter((m) => (!$("#fs").value || m.subject_id === $("#fs").value) && (!$("#ft").value || m.topic_id === $("#ft").value) && (!$("#fx").value || m.status === $("#fx").value));
  const draw = () => {
    const list = filtered(), p = mistakeProgress(all), retryN = Math.min(20, list.filter((m) => m.status === "open" && m.retryable).length);
    $("#sum").innerHTML = `<p><b>${p.open}</b> open, <b>${p.resolved}</b> resolved of ${p.total} mistakes. You have fixed ${p.resolvedPercent}% of them.</p>`;
    const b = $("#retry"); b.textContent = retryN ? `Retry ${retryN} open mistake${retryN === 1 ? "" : "s"}` : "No open mistakes to retry here"; b.disabled = !retryN;
    const groups = groupBySubjectTopic(list, sname, tname);
    $("#list").innerHTML = groups.map((g) => `<section class="panel"><h2>${esc(g.subject)}</h2>${g.topics.map((t) => `<h3>${esc(t.topic)}</h3><ul>${t.items.map((m) => `<li>${esc(m.prompt.length > 160 ? m.prompt.slice(0, 160) + "…" : m.prompt)} <small class="empty">${TYPE_LABELS[m.type] ?? m.type}. Missed ${m.misses} of ${m.appearances} times. <b>${m.status === "open" ? "Open" : "Resolved"}</b>${m.retryable ? "" : ". Question deleted, cannot retry"}</small></li>`).join("")}</ul>`).join("")}</section>`).join("") || `<p class="empty">Nothing in this view.</p>`;
  };
  $("#fs").addEventListener("input", () => { const s = $("#fs").value; $("#ft").innerHTML = sel(topics.filter((t) => !s || t.subject_id === s), "", "All topics"); draw(); });
  ["#ft", "#fx"].forEach((s) => $(s).addEventListener("input", draw));
  $("#retry").addEventListener("click", async (e) => {
    e.target.disabled = true; $("#rm").textContent = "";
    try { const id = await rpc("start_mistake_review", { p_subject: $("#fs").value || null, p_topic: $("#ft").value || null, p_limit: 20 }); location.hash = `#/attempt?id=${id}`; }
    catch (err) { $("#rm").textContent = err.message; e.target.disabled = false; }
  });
  draw();
}

import { supabase } from "./supabase-client.js";
import { getOrCreate } from "./materials.js";
import { TYPE_LABELS } from "./question-utils.js";
import { DIFFS, validateSettings, matchPool, sampleQuestions, moveItem, summarize } from "./assessment-utils.js";
import { toast, confirmDialog, esc, loading } from "./ui.js";

const must = ({ data, error }) => { if (error) throw error; return data; };
const QSEL = "*, question_options(position,text,is_correct,match_text)";
const trunc = (s, n = 90) => (s.length > n ? s.slice(0, n) + "…" : s);

function qHtml(q, i, show) {
  const o = (q.question_options ?? []).slice().sort((a, b) => a.position - b.position);
  let body = "";
  if (q.type === "multiple_choice") body = `<ol type="A">${o.map((x) => `<li>${esc(x.text)}${show && x.is_correct ? " <b>(correct)</b>" : ""}</li>`).join("")}</ol>`;
  else if (q.type === "true_false") body = `<p>True or False${show ? ` <b>(${esc(q.answer_text ?? "")})</b>` : ""}</p>`;
  else if (q.type === "matching") body = `<ul>${o.map((x) => `<li>${esc(x.text)}${show ? ` matches <b>${esc(x.match_text ?? "")}</b>` : ""}</li>`).join("")}</ul>${show ? "" : `<p class="empty">Match each item to its pair.</p>`}`;
  else body = show ? `<p><b>Answer:</b> ${esc(q.answer_text ?? "")}</p>` : `<p class="empty">Type your answer.</p>`;
  return `<div class="pv"><p><b>${i + 1}.</b> ${esc(q.prompt)} <small class="empty">${TYPE_LABELS[q.type]}</small></p>${body}${show && q.explanation ? `<p class="empty">${esc(q.explanation)}</p>` : ""}</div>`;
}
// Resolves true when the person presses the confirm button, false otherwise.
function showPreview({ a, questions, note, confirmLabel }) {
  return new Promise((resolve) => {
    const d = document.createElement("dialog"); d.style.width = "min(44rem,95vw)";
    const draw = (show) => {
      d.innerHTML = `<h2>${esc(a.title)}</h2><p class="empty">${a.kind === "exam" ? "Exam" : "Quiz"}, ${a.mode} mode. ${esc(summarize(a))}${a.shuffle_questions ? ". Question order is shuffled each attempt" : ""}${a.shuffle_choices ? ". Choices are shuffled each attempt" : ""}.</p>${a.description ? `<p>${esc(a.description)}</p>` : ""}
      ${note ? `<p>${esc(note)}</p>` : ""}<label class="chk"><input type="checkbox" id="sa" ${show ? "checked" : ""}> Show answers</label><div style="max-height:50vh;overflow:auto">${questions.map((q, i) => qHtml(q, i, show)).join("") || "<p class='empty'>No questions.</p>"}</div>
      <div class="actions"><button class="btn" value="no">${confirmLabel ? "Back to editing" : "Close"}</button>${confirmLabel ? `<button class="btn primary" value="yes">${esc(confirmLabel)}</button>` : ""}</div>`;
    };
    draw(false);
    d.addEventListener("change", (e) => { if (e.target.id === "sa") draw(e.target.checked); });
    d.addEventListener("click", (e) => { const v = e.target.closest("button")?.value; if (v) d.close(v); });
    d.addEventListener("close", () => { resolve(d.returnValue === "yes"); d.remove(); });
    document.body.append(d); d.showModal();
  });
}
async function questionsFor(a) {
  if (a.source === "selected") return must(await supabase.from("assessment_questions").select(`position, questions(${QSEL})`).eq("assessment_id", a.id).order("position")).map((x) => x.questions).filter(Boolean);
  const all = must(await supabase.from("questions").select(QSEL).limit(1000));
  return sampleQuestions(matchPool(all, a.pool_filter), a.pool_count);
}

export async function assessmentsPage(view) {
  view.innerHTML = `<h1>Assessments</h1>${loading("Loading your assessments")}`;
  const load = async () => {
    const rows = must(await supabase.from("assessments").select("*, assessment_questions(count), assessment_attempts(count)").eq("is_system", false).order("created_at", { ascending: false }));
    view.innerHTML = `<h1>Assessments</h1><section class="panel"><div class="acts" style="margin-bottom:.75rem"><a class="btn primary" href="#/assessments/new">New assessment</a></div>${!rows.length ? `<p class="empty">No assessments yet. Build a quiz or exam from your question bank.</p>` :
      `<div class="tablewrap"><table><thead><tr><th>Title</th><th>Type</th><th>Mode</th><th>Questions</th><th>Settings</th><th>Attempts</th><th>Actions</th></tr></thead><tbody>${rows.map((a) => `<tr><td>${esc(a.title)}</td><td>${a.kind === "exam" ? "Exam" : "Quiz"}</td><td>${a.mode}</td><td>${a.source === "pool" ? `${a.pool_count} random` : a.assessment_questions[0]?.count ?? 0}</td><td>${esc(summarize(a))}</td><td>${a.assessment_attempts[0]?.count ?? 0}</td>
      <td class="acts" data-id="${a.id}"><a class="btn primary" href="#/take?id=${a.id}">Start</a><button class="btn" data-a="prev">Preview</button><a class="btn" href="#/assessments/edit?id=${a.id}">Edit</a><button class="btn danger" data-a="del">Delete</button></td></tr>`).join("")}</tbody></table></div>`}</section>`;
    view.querySelector("tbody")?.addEventListener("click", async (e) => {
      const b = e.target.closest("button[data-a]"); if (!b) return;
      const a = rows.find((x) => x.id === b.closest("td").dataset.id);
      try {
        if (b.dataset.a === "prev") { const qs = await questionsFor(a); await showPreview({ a, questions: qs, note: a.source === "pool" ? `Sample draw. Each attempt draws ${a.pool_count} questions fresh from your bank.` : "" }); }
        if (b.dataset.a === "del") {
          const n = a.assessment_attempts[0]?.count ?? 0;
          if (await confirmDialog({ title: "Delete this assessment?", body: n ? `Its ${n} attempt${n === 1 ? "" : "s"} and results will be deleted too. Your questions are kept.` : "Your questions are kept." })) { must(await supabase.from("assessments").delete().eq("id", a.id)); toast("Assessment deleted", "success"); await load(); }
        }
      } catch (err) { toast(err.message, "error"); }
    });
  };
  await load();
}

export async function builderPage(view, params) {
  const id = params?.get("id");
  view.innerHTML = `<h1>${id ? "Edit" : "New"} assessment</h1>${loading("Loading")}`;
  const [bank, subjects, topics] = await Promise.all([supabase.from("questions").select(QSEL).order("created_at", { ascending: false }).limit(1000).then(must), supabase.from("subjects").select("id,name").order("name").then(must), supabase.from("topics").select("id,name,subject_id").order("name").then(must)]);
  let a = null, chosen = [];
  if (id) {
    a = must(await supabase.from("assessments").select("*").eq("id", id).maybeSingle()); if (!a) throw new Error("Assessment not found.");
    chosen = must(await supabase.from("assessment_questions").select("question_id").eq("assessment_id", id).order("position")).map((x) => x.question_id);
  }
  const nm = (arr, i) => arr.find((x) => x.id === i)?.name ?? "";
  const pf = a?.pool_filter ?? {};
  const opts = (arr, sel, all = "All") => `<option value="">${all}</option>${arr.map((x) => `<option value="${x.id}" ${x.id === sel ? "selected" : ""}>${esc(x.name)}</option>`).join("")}`;
  const R = (name, v, label, on) => `<label class="chk"><input type="radio" name="${name}" value="${v}" ${on ? "checked" : ""}> ${label}</label>`;
  view.innerHTML = `<h1>${id ? "Edit" : "New"} assessment</h1><form id="bf">
  <section class="panel"><h2>Basics</h2><label for="ti">Title</label><input id="ti" maxlength="120" required value="${esc(a?.title ?? "")}"><label for="de">Description (optional)</label><textarea id="de" rows="2">${esc(a?.description ?? "")}</textarea>
    <fieldset><legend>Type</legend><div class="types">${R("kind", "quiz", "Quiz", (a?.kind ?? "quiz") === "quiz")}${R("kind", "exam", "Exam", a?.kind === "exam")}</div></fieldset>
    <div class="row2"><div><label for="su">Subject (optional)</label><input id="su" list="bsl" maxlength="80" value="${esc(nm(subjects, a?.subject_id))}"><datalist id="bsl">${subjects.map((s) => `<option value="${esc(s.name)}">`).join("")}</datalist></div>
    <div><label for="to">Topic (optional)</label><input id="to" list="btl" maxlength="80" value="${esc(nm(topics, a?.topic_id))}"><datalist id="btl">${topics.map((s) => `<option value="${esc(s.name)}">`).join("")}</datalist></div></div></section>
  <section class="panel"><h2>Questions</h2><fieldset><legend>Where do the questions come from?</legend><div class="types">${R("source", "selected", "Pick questions", (a?.source ?? "selected") === "selected")}${R("source", "pool", "Random pool from filters", a?.source === "pool")}</div></fieldset>
    <div id="selbox"><div class="row2 filters"><div><label for="pq">Search</label><input id="pq" type="search"></div><div><label for="ps">Subject</label><select id="ps">${opts(subjects, "")}</select></div><div><label for="pt">Topic</label><select id="pt">${opts(topics, "")}</select></div>
      <div><label for="pd">Difficulty</label><select id="pd"><option value="">All</option>${DIFFS.map((d) => `<option>${d}</option>`).join("")}</select></div><div><label for="py">Type</label><select id="py"><option value="">All</option>${Object.entries(TYPE_LABELS).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select></div></div>
      <div class="acts"><button type="button" class="btn" data-a="addall">Add all shown</button><span id="pinfo" role="status"></span></div><div id="plist" style="max-height:16rem;overflow:auto;margin:.5rem 0"></div><h3 id="ch">Chosen questions</h3><ol id="chosen"></ol></div>
    <div id="poolbox" hidden><div class="row2"><div><label for="ps2">Subject</label><select id="ps2">${opts(subjects, pf.subject_id)}</select></div><div><label for="pt2">Topic</label><select id="pt2">${opts(topics.filter((t) => !pf.subject_id || t.subject_id === pf.subject_id), pf.topic_id)}</select></div></div>
      <fieldset><legend>Difficulty (none selected means any)</legend><div class="types">${DIFFS.map((d) => `<label class="chk"><input type="checkbox" name="pd2" value="${d}" ${pf.difficulties?.includes(d) ? "checked" : ""}> ${d}</label>`).join("")}</div></fieldset>
      <fieldset><legend>Types (none selected means any)</legend><div class="types">${Object.entries(TYPE_LABELS).map(([k, l]) => `<label class="chk"><input type="checkbox" name="py2" value="${k}" ${pf.types?.includes(k) ? "checked" : ""}> ${l}</label>`).join("")}</div></fieldset>
      <label for="pc">Questions per attempt</label><input id="pc" type="number" min="1" max="200" value="${a?.pool_count ?? 10}"><p id="poolinfo" role="status"></p></div></section>
  <section class="panel"><h2>Settings</h2><fieldset><legend>Mode</legend><div class="types">${R("mode", "practice", "Practice (instant feedback)", (a?.mode ?? "practice") === "practice")}${R("mode", "exam", "Examination (results at the end)", a?.mode === "exam")}</div></fieldset>
    <div class="row2"><div><label class="chk"><input type="checkbox" id="tlon" ${a?.time_limit_minutes ? "checked" : ""}> Time limit</label><input id="tl" type="number" min="1" max="600" value="${a?.time_limit_minutes ?? 30}" aria-label="Minutes"> <small class="empty">minutes</small></div>
    <div><label for="pp">Passing score (%)</label><input id="pp" type="number" min="1" max="100" value="${Number(a?.passing_percent ?? 60)}"></div>
    <div><label class="chk"><input type="checkbox" id="mxon" ${a?.max_attempts ? "checked" : ""}> Limit attempts</label><input id="mx" type="number" min="1" max="50" value="${a?.max_attempts ?? 3}" aria-label="Maximum attempts"></div></div>
    <div class="types"><label class="chk"><input type="checkbox" id="sq" ${a?.shuffle_questions ? "checked" : ""}> Shuffle question order</label><label class="chk"><input type="checkbox" id="sc" ${a?.shuffle_choices ? "checked" : ""}> Shuffle answer choices</label></div></section>
  <p class="err" role="alert" id="bm"></p><button class="btn primary" type="submit">Preview and save</button> <a class="btn" href="#/assessments">Cancel</a></form>`;
  const $ = (s) => view.querySelector(s), $$ = (s) => [...view.querySelectorAll(s)];
  const val = (n) => $(`input[name=${n}]:checked`)?.value;
  const syncSource = () => { const p = val("source") === "pool"; $("#poolbox").hidden = !p; $("#selbox").hidden = p; };
  const poolFilter = () => ({ subject_id: $("#ps2").value || undefined, topic_id: $("#pt2").value || undefined, difficulties: $$("input[name=pd2]:checked").map((x) => x.value), types: $$("input[name=py2]:checked").map((x) => x.value) });
  const poolInfo = () => { const n = matchPool(bank, poolFilter()).length; $("#poolinfo").textContent = `${n} question${n === 1 ? "" : "s"} match these filters.`; };
  const drawChosen = () => {
    $("#ch").textContent = `Chosen questions (${chosen.length})`;
    $("#chosen").innerHTML = chosen.map((qid, i) => { const q = bank.find((b) => b.id === qid); return `<li>${q ? esc(trunc(q.prompt)) : "<i>A question outside your 1,000 newest (kept)</i>"} <span class="acts" style="display:inline-flex"><button type="button" class="btn" data-a="up" data-i="${i}" aria-label="Move up" ${i ? "" : "disabled"}>Up</button><button type="button" class="btn" data-a="down" data-i="${i}" aria-label="Move down" ${i < chosen.length - 1 ? "" : "disabled"}>Down</button><button type="button" class="btn danger" data-a="rm" data-i="${i}">Remove</button></span></li>`; }).join("") || `<li class="empty">None yet. Tick questions above.</li>`;
  };
  const shown = () => { const q = $("#pq").value.trim().toLowerCase(), s = $("#ps").value, t = $("#pt").value, d = $("#pd").value, y = $("#py").value;
    return bank.filter((r) => (!q || r.prompt.toLowerCase().includes(q)) && (!s || r.subject_id === s) && (!t || r.topic_id === t) && (!d || r.difficulty === d) && (!y || r.type === y)); };
  const drawPicker = () => {
    const all = shown(), list = all.slice(0, 50);
    $("#pinfo").textContent = `${all.length} match${all.length > 50 ? " (showing the first 50, narrow the filters to see more)" : ""}`;
    $("#plist").innerHTML = list.map((r) => `<label class="chk" style="margin:.25rem 0"><input type="checkbox" data-q="${r.id}" ${chosen.includes(r.id) ? "checked" : ""}> ${esc(trunc(r.prompt))} <small class="empty">${TYPE_LABELS[r.type]}, ${r.difficulty}</small></label>`).join("") || `<p class="empty">${bank.length ? "No questions match." : "Your question bank is empty. Add questions first."}</p>`;
  };
  syncSource(); drawChosen(); drawPicker(); poolInfo();
  $$("input[name=source]").forEach((x) => x.addEventListener("change", syncSource));
  ["#pq", "#ps", "#pt", "#pd", "#py"].forEach((s) => $(s).addEventListener("input", drawPicker));
  $("#ps").addEventListener("change", () => { $("#pt").innerHTML = opts(topics.filter((t) => !$("#ps").value || t.subject_id === $("#ps").value), "", "All"); drawPicker(); });
  $("#ps2").addEventListener("change", () => { $("#pt2").innerHTML = opts(topics.filter((t) => !$("#ps2").value || t.subject_id === $("#ps2").value), "", "All"); poolInfo(); });
  $("#poolbox").addEventListener("input", poolInfo);
  $("#selbox").addEventListener("change", (e) => { const q = e.target.dataset.q; if (!q) return; chosen = e.target.checked ? [...chosen, q] : chosen.filter((x) => x !== q); drawChosen(); });
  $("#selbox").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return; const i = +b.dataset.i;
    if (b.dataset.a === "addall") chosen = [...chosen, ...shown().map((r) => r.id).filter((x) => !chosen.includes(x))].slice(0, 200);
    if (b.dataset.a === "up") chosen = moveItem(chosen, i, -1); if (b.dataset.a === "down") chosen = moveItem(chosen, i, 1);
    if (b.dataset.a === "rm") chosen = chosen.filter((_, k) => k !== i);
    drawChosen(); drawPicker();
  });
  $("#bf").addEventListener("submit", async (e) => {
    e.preventDefault(); const em = $("#bm"); em.textContent = "";
    const intOrNaN = (v) => (v.trim() === "" ? NaN : Number(v));
    const s = { title: $("#ti").value.trim(), description: $("#de").value.trim(), kind: val("kind"), mode: val("mode"), source: val("source"), selected: chosen, pool_filter: poolFilter(), pool_count: intOrNaN($("#pc").value),
      time_limit_minutes: $("#tlon").checked ? intOrNaN($("#tl").value) : null, passing_percent: Number($("#pp").value), shuffle_questions: $("#sq").checked, shuffle_choices: $("#sc").checked, max_attempts: $("#mxon").checked ? intOrNaN($("#mx").value) : null };
    const subj = $("#su").value.trim(), top = $("#to").value.trim();
    const bad = validateSettings(s, matchPool(bank, s.pool_filter).length) || (top && !subj ? "Choose a subject for this topic." : null);
    if (bad) { em.textContent = bad; return; }
    const qs = s.source === "selected" ? s.selected.map((i) => bank.find((b) => b.id === i)).filter(Boolean) : sampleQuestions(matchPool(bank, s.pool_filter), s.pool_count);
    const ok = await showPreview({ a: { ...s, kind: s.kind, passing_percent: s.passing_percent }, questions: qs, confirmLabel: "Save assessment", note: s.source === "pool" ? `Sample draw of ${s.pool_count} from ${matchPool(bank, s.pool_filter).length} matching questions. Each attempt draws a fresh set.` : "" });
    if (!ok) return;
    const btn = $("button[type=submit]"); btn.disabled = true;
    try {
      const subject_id = subj ? await getOrCreate("subjects", subj) : null, topic_id = top ? await getOrCreate("topics", top, { subject_id }) : null;
      const row = { title: s.title, description: s.description || null, kind: s.kind, subject_id, topic_id, mode: s.mode, source: s.source, pool_filter: s.source === "pool" ? s.pool_filter : {}, pool_count: s.source === "pool" ? s.pool_count : null,
        time_limit_minutes: s.time_limit_minutes, passing_percent: s.passing_percent, shuffle_questions: s.shuffle_questions, shuffle_choices: s.shuffle_choices, max_attempts: s.max_attempts, updated_at: new Date().toISOString() };
      let aid = id;
      if (id) must(await supabase.from("assessments").update(row).eq("id", id)); else aid = must(await supabase.from("assessments").insert(row).select("id").single()).id;
      if (s.source === "selected") {
        must(await supabase.from("assessment_questions").upsert(s.selected.map((question_id, position) => ({ assessment_id: aid, question_id, position })), { onConflict: "assessment_id,question_id" }));
        must(await supabase.from("assessment_questions").delete().eq("assessment_id", aid).not("question_id", "in", `(${s.selected.join(",")})`));
      } else must(await supabase.from("assessment_questions").delete().eq("assessment_id", aid));
      toast("Assessment saved", "success"); location.hash = "#/assessments";
    } catch (err) { em.textContent = err.message; btn.disabled = false; }
  });
}

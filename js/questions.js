import { supabase } from "./supabase-client.js";
import { getOrCreate } from "./materials.js";
import { TYPE_LABELS, hash, problem, blankQuestion, findNearDuplicate } from "./question-utils.js";
import { toast, confirmDialog, esc, loading } from "./ui.js";

const must = ({ data, error }) => { if (error) throw error; return data; };
const PAGE = 25;
const toState = (r, subjName, topName) => {
  const o = (r.question_options ?? []).slice().sort((a, b) => a.position - b.position);
  const s = { id: r.id, type: r.type, difficulty: r.difficulty, prompt: r.prompt, explanation: r.explanation ?? "", source_ref: r.source_ref ?? "", answer: r.answer_text ?? "", subject: subjName, topic: topName };
  if (r.type === "multiple_choice") { s.choices = o.map((x) => x.text); s.correct = o.findIndex((x) => x.is_correct); }
  if (r.type === "matching") s.pairs = o.map((x) => ({ left: x.text, right: x.match_text ?? "" }));
  return s;
};
async function persist(st) {
  const subject_id = st.subject.trim() ? await getOrCreate("subjects", st.subject) : null;
  const topic_id = st.topic.trim() ? await getOrCreate("topics", st.topic, { subject_id }) : null;
  const row = { subject_id, topic_id, type: st.type, difficulty: st.difficulty, prompt: st.prompt.trim(), explanation: st.explanation.trim(), source_ref: st.source_ref.trim() || null, prompt_hash: await hash(st.prompt), answer_text: st.type === "multiple_choice" || st.type === "matching" ? null : st.answer.trim() };
  const dup = (error) => { if (error?.code === "23505") throw new Error("An identical question already exists in your bank."); if (error) throw error; };
  const opts = (qid) => st.type === "multiple_choice" ? st.choices.map((t, k) => ({ question_id: qid, position: k, text: t.trim(), is_correct: k === st.correct }))
    : st.type === "matching" ? st.pairs.map((p, k) => ({ question_id: qid, position: k, text: p.left.trim(), match_text: p.right.trim(), is_correct: true })) : [];
  if (!st.id) {
    const { data, error } = await supabase.from("questions").insert({ ...row, origin: "manual" }).select("id").single(); dup(error);
    const o = opts(data.id);
    if (o.length) { const { error: oe } = await supabase.from("question_options").insert(o); if (oe) { await supabase.from("questions").delete().eq("id", data.id); throw oe; } }
    return;
  }
  // Edit: add the new options first, and only remove the old ones once the question row has updated.
  const old = must(await supabase.from("question_options").select("id").eq("question_id", st.id)).map((x) => x.id);
  const o = opts(st.id); let added = [];
  if (o.length) added = must(await supabase.from("question_options").insert(o).select("id")).map((x) => x.id);
  const { error } = await supabase.from("questions").update(row).eq("id", st.id);
  if (error) { if (added.length) await supabase.from("question_options").delete().in("id", added); dup(error); }
  if (old.length) must(await supabase.from("question_options").delete().in("id", old));
}

function editorHtml(st, isNew, subjects, topics) {
  const I = (f, v, c = "") => `data-f="${f}" ${c ? `data-c="${c}"` : ""} value="${esc(v)}"`;
  let body = "";
  if (st.type === "multiple_choice") body = `<fieldset><legend>Choices (select the correct one)</legend>${st.choices.map((x, k) => `<div class="choice"><input type="radio" name="cr" data-f="correct" value="${k}" ${st.correct === k ? "checked" : ""} aria-label="Correct choice ${k + 1}"><input ${I("choice", x, k)} aria-label="Choice ${k + 1}"></div>`).join("")}
    <div class="acts"><button type="button" class="btn" data-a="addc" ${st.choices.length >= 5 ? "disabled" : ""}>Add choice</button><button type="button" class="btn" data-a="remc" ${st.choices.length <= 3 ? "disabled" : ""}>Remove last</button></div></fieldset>`;
  else if (st.type === "true_false") body = `<label for="ans">Answer</label><select id="ans" data-f="answer"><option ${st.answer === "True" ? "selected" : ""}>True</option><option ${st.answer === "False" ? "selected" : ""}>False</option></select>`;
  else if (st.type === "matching") body = `<fieldset><legend>Pairs (left matches right)</legend>${st.pairs.map((p, k) => `<div class="choice"><input ${I("left", p.left, k)} aria-label="Left ${k + 1}"><input ${I("right", p.right, k)} aria-label="Right ${k + 1}"></div>`).join("")}
    <div class="acts"><button type="button" class="btn" data-a="addp" ${st.pairs.length >= 6 ? "disabled" : ""}>Add pair</button><button type="button" class="btn" data-a="remp" ${st.pairs.length <= 3 ? "disabled" : ""}>Remove last</button></div></fieldset>`;
  else body = `<label for="ans">Answer</label><input id="ans" ${I("answer", st.answer)}>`;
  return `<h2>${isNew ? "New question" : "Edit question"}</h2><form id="qf"><div class="row2">
    <div><label for="ty">Type</label><select id="ty" data-f="type" ${isNew ? "" : "disabled"}>${Object.entries(TYPE_LABELS).map(([k, l]) => `<option value="${k}" ${st.type === k ? "selected" : ""}>${l}</option>`).join("")}</select></div>
    <div><label for="df">Difficulty</label><select id="df" data-f="difficulty">${["easy", "medium", "hard"].map((d) => `<option ${st.difficulty === d ? "selected" : ""}>${d}</option>`).join("")}</select></div>
    <div><label for="su">Subject</label><input id="su" list="qsl" ${I("subject", st.subject)} maxlength="80"><datalist id="qsl">${subjects.map((s) => `<option value="${esc(s.name)}">`).join("")}</datalist></div>
    <div><label for="to">Topic</label><input id="to" list="qtl" ${I("topic", st.topic)} maxlength="80"><datalist id="qtl">${topics.map((s) => `<option value="${esc(s.name)}">`).join("")}</datalist></div></div>
    <label for="pr">Question${st.type === "fill_blank" ? " (use ____ for the blank)" : ""}</label><textarea id="pr" rows="3" data-f="prompt">${esc(st.prompt)}</textarea>${body}
    <label for="ex">Explanation</label><textarea id="ex" rows="2" data-f="explanation">${esc(st.explanation)}</textarea>
    <label for="sr">Source reference (optional)</label><input id="sr" ${I("source_ref", st.source_ref)}>
    <p class="err" role="alert" id="em"></p><div class="actions"><button type="button" class="btn" data-a="cancel">Cancel</button><button type="submit" class="btn primary">Save question</button></div></form>`;
}
function openEditor({ st, isNew, subjects, topics, all, onSaved }) {
  const d = document.createElement("dialog"); d.style.width = "min(42rem,95vw)";
  const draw = () => { d.innerHTML = editorHtml(st, isNew, subjects, topics); };
  draw(); document.body.append(d); d.showModal();
  d.addEventListener("close", () => d.remove());
  d.addEventListener("input", (e) => {
    const t = e.target, f = t.dataset.f; if (!f || f === "type") return;
    if (f === "choice") st.choices[+t.dataset.c] = t.value; else if (f === "correct") st.correct = +t.value;
    else if (f === "left" || f === "right") st.pairs[+t.dataset.c][f] = t.value; else st[f] = t.value;
  });
  d.addEventListener("change", (e) => {
    if (e.target.dataset.f !== "type") return;
    const keep = { prompt: st.prompt, explanation: st.explanation, source_ref: st.source_ref, difficulty: st.difficulty, subject: st.subject, topic: st.topic };
    Object.keys(st).forEach((k) => delete st[k]); Object.assign(st, blankQuestion(e.target.value), keep); draw();
  });
  d.addEventListener("click", (e) => {
    const a = e.target.closest("button")?.dataset.a; if (!a) return;
    if (a === "cancel") d.close();
    if (a === "addc") st.choices.push(""); if (a === "remc") { st.choices.pop(); if (st.correct >= st.choices.length) st.correct = -1; }
    if (a === "addp") st.pairs.push({ left: "", right: "" }); if (a === "remp") st.pairs.pop();
    if (["addc", "remc", "addp", "remp"].includes(a)) draw();
  });
  d.addEventListener("submit", async (e) => {
    e.preventDefault(); const em = d.querySelector("#em"); em.textContent = "";
    const p = problem(st); if (p) { em.textContent = `This question ${p}.`; return; }
    if (st.topic.trim() && !st.subject.trim()) { em.textContent = "Choose a subject for this topic."; return; }
    const near = findNearDuplicate(st.prompt, all, st.id);
    if (near?.score === 1) { em.textContent = "An identical question already exists in your bank."; return; }
    if (near && !(await confirmDialog({ title: "A similar question exists", body: `"${near.q.prompt.slice(0, 140)}" looks very similar. Save this one anyway?`, confirmLabel: "Save anyway", danger: false }))) return;
    const btn = d.querySelector("[type=submit]"); btn.disabled = true;
    try { await persist(st); d.close(); toast(isNew ? "Question added" : "Question updated", "success"); await onSaved(); } catch (err) { em.textContent = err.message; btn.disabled = false; }
  });
}
function previewDialog(r, src, used, subjName, topName) {
  const o = (r.question_options ?? []).slice().sort((a, b) => a.position - b.position);
  const ans = r.type === "multiple_choice" ? `<ol type="A">${o.map((x) => `<li>${esc(x.text)}${x.is_correct ? " <b>(correct)</b>" : ""}</li>`).join("")}</ol>`
    : r.type === "matching" ? `<ul>${o.map((x) => `<li>${esc(x.text)} matches ${esc(x.match_text ?? "")}</li>`).join("")}</ul>` : `<p><b>Answer:</b> ${esc(r.answer_text ?? "")}</p>`;
  const d = document.createElement("dialog"); d.style.width = "min(40rem,95vw)";
  d.innerHTML = `<h2>${esc(TYPE_LABELS[r.type])} · ${esc(r.difficulty)}</h2><p>${esc(r.prompt)}</p>${ans}<p><b>Explanation:</b> ${esc(r.explanation ?? "None")}</p>
    <p class="empty">Subject: ${esc(subjName || "None")}${topName ? ` / ${esc(topName)}` : ""} · Source: ${esc(src)}${r.source_ref ? `, ${esc(r.source_ref)}` : ""} · Used in ${used} assessment${used === 1 ? "" : "s"}</p><div class="actions"><button class="btn">Close</button></div>`;
  d.addEventListener("click", (e) => { if (e.target.closest("button")) d.close(); }); d.addEventListener("close", () => d.remove());
  document.body.append(d); d.showModal();
}

export async function questionsPage(view) {
  view.innerHTML = `<h1>Question bank</h1>${loading("Loading your questions")}`;
  let qs = [], subjects = [], topics = [], mats = [], sets = [], usage = new Map(), page = 0;
  const load = async () => {
    [qs, subjects, topics, mats, sets] = await Promise.all([
      supabase.from("questions").select("*, question_options(position,text,is_correct,match_text)").order("created_at", { ascending: false }).limit(1000).then(must),
      supabase.from("subjects").select("id,name").order("name").then(must), supabase.from("topics").select("id,name,subject_id").order("name").then(must),
      supabase.from("study_materials").select("id,title").order("title").then(must),
      supabase.from("question_sets").select("id,name").order("created_at", { ascending: false }).then(must)]);
    const aq = must(await supabase.from("assessment_questions").select("question_id").limit(5000));
    usage = new Map(); aq.forEach((r) => usage.set(r.question_id, (usage.get(r.question_id) ?? 0) + 1));
    fill(); draw();
  };
  view.innerHTML = `<h1>Question bank</h1><section class="panel"><div class="acts" style="justify-content:space-between;margin-bottom:.75rem"><span id="cnt" role="status"></span><button class="btn primary" id="new">New question</button></div>
    <div class="row2 filters"><div><label for="q">Search</label><input id="q" type="search" placeholder="Question, explanation or source"></div>
    <div><label for="fs">Subject</label><select id="fs"></select></div><div><label for="ft">Topic</label><select id="ft"></select></div>
    <div><label for="fd">Difficulty</label><select id="fd"><option value="">All</option><option>easy</option><option>medium</option><option>hard</option></select></div>
    <div><label for="fy">Type</label><select id="fy"><option value="">All</option>${Object.entries(TYPE_LABELS).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select></div>
    <div><label for="fm">Source</label><select id="fm"></select></div><div><label for="fq">Question set</label><select id="fq"></select></div></div><div id="list" class="tablewrap"></div><div class="acts" id="pg"></div></section>`;
  const $ = (s) => view.querySelector(s);
  const name = (arr, id) => arr.find((x) => x.id === id)?.name ?? "";
  const fill = () => {
    const keep = [$("#fs").value, $("#ft").value, $("#fm").value], kq = $("#fq").value;
    $("#fs").innerHTML = `<option value="">All</option>${subjects.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join("")}`; $("#fs").value = keep[0];
    const ts = topics.filter((t) => !$("#fs").value || t.subject_id === $("#fs").value);
    $("#ft").innerHTML = `<option value="">All</option>${ts.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join("")}`; $("#ft").value = ts.some((t) => t.id === keep[1]) ? keep[1] : "";
    $("#fm").innerHTML = `<option value="">All</option><option value="manual">Written by hand</option>${mats.map((m) => `<option value="${m.id}">${esc(m.title)}</option>`).join("")}`; $("#fm").value = keep[2];
    $("#fq").innerHTML = `<option value="">All</option>${sets.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join("")}`; $("#fq").value = kq;
  };
  const filtered = () => { const q = $("#q").value.trim().toLowerCase(), [fs, ft, fd, fy, fm, fq] = ["#fs", "#ft", "#fd", "#fy", "#fm", "#fq"].map((s) => $(s).value);
    return qs.filter((r) => (!q || `${r.prompt} ${r.explanation ?? ""} ${r.source_ref ?? ""}`.toLowerCase().includes(q)) && (!fs || r.subject_id === fs) && (!ft || r.topic_id === ft) && (!fd || r.difficulty === fd) && (!fy || r.type === fy) && (!fm || (fm === "manual" ? !r.material_id : r.material_id === fm)) && (!fq || r.question_set_id === fq)); };
  const srcOf = (r) => (r.material_id ? name(mats.map((m) => ({ id: m.id, name: m.title })), r.material_id) || "Deleted material" : "Written by hand");
  function draw() {
    const all = filtered(), pages = Math.max(1, Math.ceil(all.length / PAGE)); page = Math.min(page, pages - 1);
    const rows = all.slice(page * PAGE, page * PAGE + PAGE);
    $("#cnt").textContent = `${all.length} of ${qs.length} questions`;
    $("#list").innerHTML = !qs.length ? `<p class="empty">No questions yet. Add one by hand or <a href="#/generate">generate some from a material</a>.</p>` : !rows.length ? `<p class="empty">No questions match these filters.</p>` :
      `<table><thead><tr><th>Question</th><th>Type</th><th>Level</th><th>Subject / topic</th><th>Source</th><th>Used</th><th>Actions</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${esc(r.prompt.length > 110 ? r.prompt.slice(0, 110) + "…" : r.prompt)}</td><td>${TYPE_LABELS[r.type]}</td><td>${r.difficulty}</td><td>${esc(name(subjects, r.subject_id))}${r.topic_id ? ` / ${esc(name(topics, r.topic_id))}` : ""}</td><td>${esc(srcOf(r))}</td><td>${usage.get(r.id) ?? 0}</td>
      <td class="acts" data-id="${r.id}"><button class="btn" data-a="prev">Preview</button><button class="btn" data-a="edit">Edit</button><button class="btn danger" data-a="del">Delete</button></td></tr>`).join("")}</tbody></table>`;
    $("#pg").innerHTML = pages > 1 ? `<button class="btn" data-p="-1" ${page ? "" : "disabled"}>Previous</button><span>Page ${page + 1} of ${pages}</span><button class="btn" data-p="1" ${page < pages - 1 ? "" : "disabled"}>Next</button>` : "";
  }
  ["#q", "#fd", "#fy", "#fm", "#ft", "#fq"].forEach((s) => $(s).addEventListener("input", () => { page = 0; draw(); }));
  $("#fs").addEventListener("input", () => { page = 0; fill(); draw(); });
  $("#pg").addEventListener("click", (e) => { const b = e.target.closest("[data-p]"); if (b) { page += +b.dataset.p; draw(); } });
  $("#new").addEventListener("click", () => openEditor({ st: blankQuestion(), isNew: true, subjects, topics, all: qs, onSaved: load }));
  $("#list").addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-a]"); if (!b) return;
    const r = qs.find((x) => x.id === b.closest("td").dataset.id), sn = name(subjects, r.subject_id), tn = name(topics, r.topic_id);
    try {
      if (b.dataset.a === "prev") previewDialog(r, srcOf(r), usage.get(r.id) ?? 0, sn, tn);
      if (b.dataset.a === "edit") openEditor({ st: toState(r, sn, tn), isNew: false, subjects, topics, all: qs, onSaved: load });
      if (b.dataset.a === "del") {
        const n = usage.get(r.id) ?? 0;
        if (await confirmDialog({ title: "Delete this question?", body: n ? `It is used in ${n} assessment${n === 1 ? "" : "s"} and will be removed from ${n === 1 ? "it" : "them"}. Past results are kept.` : "This cannot be undone." })) { must(await supabase.from("questions").delete().eq("id", r.id)); toast("Question deleted", "success"); await load(); }
      }
    } catch (err) { toast(err.message, "error"); }
  });
  await load();
}

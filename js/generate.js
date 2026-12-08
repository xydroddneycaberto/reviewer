import { supabase } from "./supabase-client.js";
import { toast, esc, loading } from "./ui.js";
import { TYPE_LABELS, hash, problem } from "./question-utils.js";

const must = ({ data, error }) => { if (error) throw error; return data; };

// Keep generated questions and the active request alive while the SPA changes tabs.
let sharedCards = [];
let sharedContext = null;
let generationPending = false;
let generationError = "";
let generationProgress = "";
let activeRefresh = null;

export async function invoke(body) {
  const { data, error } = await supabase.functions.invoke("generate-quiz", { body });
  if (error) {
    let msg = error.message;
    try {
      const j = await error.context.json();
      msg = j.message || msg;
      if (j.diagnostics) {
        const d = j.diagnostics;
        const reasons = Object.entries(d.reasons || {}).map(([name, count]) => `${name}: ${count}`).join(", ");
        msg += ` [Diagnostics: returned ${d.returned ?? 0}, rejected ${d.rejected ?? 0}${d.parse_failed ? ", response parsing failed" : ""}${reasons ? `; ${reasons}` : ""}]`;
      }
    } catch {}
    throw new Error(msg);
  }
  return data;
}
const toCard = (q) => ({ ...q, correct: q.type === "multiple_choice" ? q.choices.indexOf(q.answer) : -1, approved: false });
function cardHtml(c, i) {
  const f = (label, field, v, tag = "input") => `<label>${label}</label>${tag === "textarea" ? `<textarea rows="2" data-i="${i}" data-f="${field}">${esc(v)}</textarea>` : `<input data-i="${i}" data-f="${field}" value="${esc(v)}">`}`;
  let body = "";
  if (c.type === "multiple_choice") body = `<fieldset><legend>Choices (select the correct one)</legend>${c.choices.map((x, k) => `<div class="choice"><input type="radio" name="r${i}" data-i="${i}" data-f="correct" value="${k}" ${c.correct === k ? "checked" : ""} aria-label="Correct choice ${k + 1}"><input data-i="${i}" data-f="choice" data-c="${k}" value="${esc(x)}" aria-label="Choice ${k + 1}"></div>`).join("")}</fieldset>`;
  else if (c.type === "true_false") body = `<label>Answer</label><select data-i="${i}" data-f="answer"><option ${c.answer === "True" ? "selected" : ""}>True</option><option ${c.answer === "False" ? "selected" : ""}>False</option></select>`;
  else if (c.type === "matching") body = `<fieldset><legend>Pairs</legend>${c.pairs.map((p, k) => `<div class="choice"><input data-i="${i}" data-f="left" data-c="${k}" value="${esc(p.left)}" aria-label="Left ${k + 1}"><input data-i="${i}" data-f="right" data-c="${k}" value="${esc(p.right)}" aria-label="Right ${k + 1}"></div>`).join("")}</fieldset>`;
  else body = f("Answer", "answer", c.answer);
  return `<article class="panel qcard" data-card="${i}"><p><b>${i + 1}. ${TYPE_LABELS[c.type]}</b> · ${esc(c.difficulty)}${c.err ? ` · <span class="err">${esc(c.err)}</span>` : ""}</p>${f("Question", "prompt", c.prompt, "textarea")}${body}${f("Explanation", "explanation", c.explanation, "textarea")}${f("Source", "source_ref", c.source_ref)}
  <div class="acts" style="margin-top:.75rem"><button class="btn ${c.approved ? "primary" : ""}" data-a="approve" data-i="${i}" aria-pressed="${c.approved}">${c.approved ? "Approved" : "Approve"}</button><button class="btn" data-a="regen" data-i="${i}">Regenerate</button><button class="btn danger" data-a="remove" data-i="${i}">Remove</button></div></article>`;
}

export async function generatePage(view) {
  view.innerHTML = `<h1>Generate questions</h1>${loading("Loading your materials")}`;
  const mats = must(await supabase.from("study_materials").select("id,title,subject_id,topic_id").eq("extract_status", "done").order("created_at", { ascending: false }));
  if (!mats.length) { view.innerHTML = `<h1>Generate questions</h1><p class="empty">You need a material with extracted text first. <a href="#/materials">Upload one</a>.</p>`; return; }
  let cards = sharedCards, ctx = sharedContext;
  view.innerHTML = `<h1>Generate questions</h1>
  <section class="panel"><form id="gf"><div class="row2">
    <div><label for="mat">Material</label><select id="mat">${mats.map((m) => `<option value="${m.id}">${esc(m.title)}</option>`).join("")}</select></div>
    <div><label for="cnt">Number of questions (1-100)</label><div class="row2"><select id="preset" aria-label="Exam size preset"><option value="">Custom</option><option value="20">20 questions</option><option value="50">50 questions</option><option value="100">100 questions</option></select><input id="cnt" type="number" min="1" max="100" value="20" aria-label="Custom question count"></div></div>
    <div><label for="dif">Difficulty</label><select id="dif"><option value="easy">Easy</option><option value="medium" selected>Medium</option><option value="hard">Hard</option><option value="mixed">Mixed</option></select></div></div>
    <div class="row2"><div><label for="from">From section</label><select id="from"></select></div><div><label for="to">To section</label><select id="to"></select></div></div>
    <fieldset><legend>Question types</legend><div class="types">${Object.entries(TYPE_LABELS).map(([k, l]) => `<label class="chk"><input type="checkbox" name="t" value="${k}" ${k === "multiple_choice" ? "checked" : ""}> ${l}</label>`).join("")}</div></fieldset>
    <p class="err" role="alert" id="gm"></p><button class="btn primary" id="go" type="submit">Generate</button> <span id="gs" role="status"></span></form>
    <p class="empty">AI questions are drawn from your material only and nothing is saved until you approve it. Each request counts toward your daily AI limit and the selected provider's limits.</p></section>
  <section id="rev"></section>`;
  const $ = (s) => view.querySelector(s);
  let secs = [];
  const loadSecs = async () => {
    secs = must(await supabase.from("extracted_content").select("id,position,section_ref").eq("material_id", $("#mat").value).order("position").limit(2000));
    const opts = secs.map((s, i) => `<option value="${i}">${esc(s.section_ref)}</option>`).join("");
    $("#from").innerHTML = opts; $("#to").innerHTML = opts; $("#to").value = String(secs.length - 1);
  };
  $("#mat").addEventListener("change", loadSecs); await loadSecs();
  $("#preset").addEventListener("change", () => { if ($("#preset").value) $("#cnt").value = $("#preset").value; });
  $("#cnt").addEventListener("input", () => { if ($("#preset").value !== $("#cnt").value) $("#preset").value = ""; });
  const range = () => { const a = +$("#from").value, b = +$("#to").value; return a === 0 && b === secs.length - 1 ? undefined : secs.slice(Math.min(a, b), Math.max(a, b) + 1).map((s) => s.id); };
  const draw = () => {
    const n = cards.filter((c) => c.approved).length;
    $("#rev").innerHTML = !cards.length ? "" : `<h2>Review (${cards.length})</h2>${cards.map(cardHtml).join("")}<div class="panel"><button class="btn primary" id="save" ${n ? "" : "disabled"}>Save ${n} approved</button> <span class="empty">Unapproved questions are not saved.</span></div>`;
  };
  if (activeRefresh) window.removeEventListener("reviewer:quiz-updated", activeRefresh);
  activeRefresh = () => {
    if (!view.isConnected) return;
    cards = sharedCards; ctx = sharedContext;
    $("#go").disabled = generationPending;
    $("#gs").textContent = generationPending ? generationProgress || "Preparing exam…" : "";
    if (generationError) { $("#gm").textContent = generationError; generationError = ""; }
    draw();
  };
  window.addEventListener("reviewer:quiz-updated", activeRefresh);
  draw();
  $("#go").disabled = generationPending;
  $("#gs").textContent = generationPending ? generationProgress || "Preparing exam…" : "";
  $("#gf").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (generationPending) return;
    const types = [...view.querySelectorAll("input[name=t]:checked")].map((x) => x.value), m = $("#gm"); m.textContent = "";
    if (!types.length) { m.textContent = "Choose at least one question type."; return; }
    const count = Number($("#cnt").value); if (!(count >= 1 && count <= 100)) { m.textContent = "Enter a number from 1 to 100."; return; }
    ctx = { material_id: $("#mat").value, types, difficulty: $("#dif").value, section_ids: range() };
    sharedContext = ctx; generationPending = true; generationError = "";
    $("#go").disabled = true;
    try {
      const selected = range();
      const selectedSecs = selected ? secs.filter((x) => selected.includes(x.id)) : secs;
      const batchCount = Math.ceil(count / 20);
      const groups = selectedSecs.length < batchCount
        ? Array.from({ length: batchCount }, () => selectedSecs)
        : Array.from({ length: batchCount }, (_, i) => selectedSecs.slice(
            Math.floor(i * selectedSecs.length / batchCount),
            Math.floor((i + 1) * selectedSecs.length / batchCount)
          ));
      const seen = new Set(sharedCards.map((c) => String(c.prompt || "").toLowerCase().replace(/[^\p{L}\p{N} ]/gu, " ").replace(/\s+/g, " ").trim()));
      let totalAdded = 0, lastUsage = null, truncated = false;
      for (let i = 0; i < batchCount; i++) {
        const target = Math.min(20, count - i * 20);
        generationProgress = `Generating batch ${i + 1}/${batchCount} · ${Math.min(count, i * 20)}/${count} questions ready`;
        window.dispatchEvent(new Event("reviewer:quiz-updated"));
        if (i > 0) await new Promise((resolve) => setTimeout(resolve, 5200));
        const batchCtx = { ...ctx, section_ids: groups[i].length ? groups[i].map((x) => x.id) : ctx.section_ids };
        const d = await invoke({ ...batchCtx, count: target, variation: i + 1 });
        lastUsage = d.meta.usage; truncated ||= d.meta.truncated;
        const fresh = d.questions.map(toCard).filter((c) => {
          const k = String(c.prompt || "").toLowerCase().replace(/[^\p{L}\p{N} ]/gu, " ").replace(/\s+/g, " ").trim();
          if (!k || seen.has(k)) return false;
          seen.add(k); return true;
        });
        sharedCards.push(...fresh); cards = sharedCards; totalAdded += fresh.length;
        generationProgress = `Generating batch ${i + 1}/${batchCount} · ${Math.min(count, (i + 1) * 20)}/${count} questions requested, ${totalAdded} unique ready`;
        window.dispatchEvent(new Event("reviewer:quiz-updated"));
      }
      const short = Math.max(0, count - totalAdded);
      toast(`${totalAdded} of ${count} questions ready for review${short ? `. ${short} questions could not be generated; you can generate another set for the remaining topics.` : ""}${truncated ? ". Some long sections were clipped by the AI input limit." : ""}. ${lastUsage ? `${lastUsage.used}/${lastUsage.limit} AI requests used today.` : ""}`, short ? "error" : "success", 9000);
    } catch (err) { generationError = err.message || "Question generation failed."; }
    finally { generationPending = false; generationProgress = ""; window.dispatchEvent(new Event("reviewer:quiz-updated")); }
  });
  const rev = $("#rev");
  rev.addEventListener("input", (e) => {
    const t = e.target, c = cards[+t.dataset.i], f = t.dataset.f; if (!c || !f) return;
    if (f === "choice") { const k = +t.dataset.c; c.choices[k] = t.value; }
    else if (f === "correct") c.correct = +t.value;
    else if (f === "left" || f === "right") c.pairs[+t.dataset.c][f] = t.value;
    else c[f] = t.value;
    c.approved = false; c.err = null;
    const b = rev.querySelector(`[data-a=approve][data-i="${t.dataset.i}"]`); b.textContent = "Approve"; b.classList.remove("primary"); b.setAttribute("aria-pressed", "false");
    const s = rev.querySelector("#save"); if (s) { const n = cards.filter((x) => x.approved).length; s.textContent = `Save ${n} approved`; s.disabled = !n; }
  });
  rev.addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.id === "save") return save(b);
    const i = +b.dataset.i, c = cards[i]; if (!c) return;
    if (b.dataset.a === "remove") { cards.splice(i, 1); draw(); }
    if (b.dataset.a === "approve") { const p = problem(c); if (p) { toast(`Question ${i + 1} ${p}.`, "error"); return; } c.approved = !c.approved; draw(); }
    if (b.dataset.a === "regen") {
      b.disabled = true; b.textContent = "Regenerating…";
      try { const d = await invoke({ ...ctx, types: [c.type], count: 1 }); cards[i] = toCard(d.questions[0]); toast(`Replaced question ${i + 1}. ${d.meta.usage.used}/${d.meta.usage.limit} AI requests used today.`, "success"); } catch (err) { toast(err.message, "error"); }
      draw();
    }
  });
  async function save(btn) {
    const mat = mats.find((m) => m.id === ctx.material_id), todo = cards.filter((c) => c.approved);
    for (const c of todo) { const p = problem(c); if (p) { toast(`A question ${p}.`, "error"); return; } }
    btn.disabled = true; let saved = 0, dup = 0, failed = 0, setId;
    try { setId = must(await supabase.from("question_sets").insert({ name: `${mat.title}, ${new Date().toLocaleDateString()}`.slice(0, 160), material_id: mat.id }).select("id").single()).id; } catch (err) { toast(err.message, "error"); btn.disabled = false; return; }
    for (const c of todo) {
      try {
        const row = { question_set_id: setId, subject_id: mat.subject_id, topic_id: mat.topic_id, material_id: mat.id, type: c.type, difficulty: c.difficulty, prompt: c.prompt.trim(), explanation: c.explanation.trim(), source_ref: c.source_ref.trim() || null, origin: "ai", prompt_hash: await hash(c.prompt),
          answer_text: c.type === "multiple_choice" || c.type === "matching" ? null : c.answer.trim() };
        const { data, error } = await supabase.from("questions").insert(row).select("id").single();
        if (error) { if (error.code === "23505") { dup++; c.err = "Already in your question bank"; continue; } throw error; }
        const opts = c.type === "multiple_choice" ? c.choices.map((t, k) => ({ question_id: data.id, position: k, text: t.trim(), is_correct: k === c.correct }))
          : c.type === "matching" ? c.pairs.map((p, k) => ({ question_id: data.id, position: k, text: p.left.trim(), match_text: p.right.trim(), is_correct: true })) : [];
        if (opts.length) { const { error: oe } = await supabase.from("question_options").insert(opts); if (oe) { await supabase.from("questions").delete().eq("id", data.id); throw oe; } }
        c.saved = true; saved++;
      } catch (err) { failed++; c.err = `Save failed: ${err.message}`; }
    }
    if (!saved) await supabase.from("question_sets").delete().eq("id", setId);
    sharedCards = cards.filter((c) => !c.saved); cards = sharedCards; draw();
    toast(`Saved ${saved}${dup ? `, ${dup} already existed` : ""}${failed ? `, ${failed} failed` : ""}.`, failed ? "error" : "success", 6000);
  }
}

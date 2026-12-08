import { supabase } from "./supabase-client.js";
import { getOrCreate } from "./materials.js";
import { invoke } from "./generate.js";
import { hash } from "./question-utils.js";
import { rpc } from "./exam.js";
import { navigate } from "./router.js";
import { validateCard, studyOrder, deckStats, RATINGS, RATING_LABELS } from "./flashcard-utils.js";
import { toast, confirmDialog, esc, loading } from "./ui.js";

const must = ({ data, error }) => { if (error) throw error; return data; };
const trunc = (s, n = 70) => (s.length > n ? s.slice(0, n) + "…" : s);
const dupMsg = "A flashcard with this front already exists.";
const dialog = (html, onClick) => { const d = document.createElement("dialog"); d.style.width = "min(40rem,95vw)"; d.innerHTML = html; d.addEventListener("close", () => d.remove()); if (onClick) d.addEventListener("click", onClick); document.body.append(d); d.showModal(); return d; };

export async function flashcardsPage(view) {
  view.innerHTML = `<h1>Flashcards</h1>${loading("Loading your flashcards")}`;
  let cards = [], subjects = [], topics = [], mats = [], week = 0;
  const load = async () => {
    [cards, subjects, topics, mats] = await Promise.all([supabase.from("flashcards").select("*").order("created_at", { ascending: false }).limit(2000).then(must), supabase.from("subjects").select("id,name").order("name").then(must),
      supabase.from("topics").select("id,name,subject_id").order("name").then(must), supabase.from("study_materials").select("id,title,subject_id,topic_id").eq("extract_status", "done").order("title").then(must)]);
    week = (await supabase.from("flashcard_reviews").select("id", { count: "exact", head: true }).gte("reviewed_at", new Date(Date.now() - 7 * 864e5).toISOString())).count ?? 0;
    fill(); draw();
  };
  view.innerHTML = `<h1>Flashcards</h1><section class="panel"><div id="stats"></div><div class="acts"><button class="btn primary" id="study">Study these cards</button><button class="btn" id="new">New card</button><button class="btn" id="gen">Generate from a material</button></div></section>
    <section class="panel"><div class="row2 filters"><div><label for="q">Search</label><input id="q" type="search"></div><div><label for="fs">Subject</label><select id="fs"></select></div><div><label for="ft">Topic</label><select id="ft"></select></div>
    <div><label for="fr">Rating</label><select id="fr"><option value="">All</option>${Object.entries(RATING_LABELS).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select></div></div><div id="list" class="tablewrap"></div></section>`;
  const $ = (s) => view.querySelector(s), name = (a, id) => a.find((x) => x.id === id)?.name ?? "";
  const opts = (arr, sel, all) => `<option value="">${all}</option>${arr.map((x) => `<option value="${x.id}" ${x.id === sel ? "selected" : ""}>${esc(x.name)}</option>`).join("")}`;
  const fill = () => { const [s, t] = [$("#fs").value, $("#ft").value]; $("#fs").innerHTML = opts(subjects, s, "All"); const ts = topics.filter((x) => !$("#fs").value || x.subject_id === $("#fs").value); $("#ft").innerHTML = opts(ts, ts.some((x) => x.id === t) ? t : "", "All"); };
  const filtered = () => { const q = $("#q").value.trim().toLowerCase(), s = $("#fs").value, t = $("#ft").value, r = $("#fr").value;
    return cards.filter((c) => (!q || `${c.front} ${c.back}`.toLowerCase().includes(q)) && (!s || c.subject_id === s) && (!t || c.topic_id === t) && (!r || c.rating === r)); };
  function draw() {
    const d = deckStats(cards), list = filtered();
    $("#stats").innerHTML = `<p><b>${d.total}</b> cards: ${d.new} new, ${d.needs_review} need review, ${d.difficult} difficult, ${d.easy} easy. You reviewed ${week} card${week === 1 ? "" : "s"} in the last 7 days.</p>`;
    $("#study").disabled = !list.length; $("#study").textContent = `Study ${list.length} card${list.length === 1 ? "" : "s"}`;
    $("#list").innerHTML = !cards.length ? `<p class="empty">No flashcards yet. Create one, generate some from a material, or save a missed question from a result review.</p>` : !list.length ? `<p class="empty">No cards match these filters.</p>` :
      `<table><thead><tr><th>Front</th><th>Back</th><th>Subject / topic</th><th>Rating</th><th>Reviews</th><th>Actions</th></tr></thead><tbody>${list.slice(0, 200).map((c) => `<tr><td>${esc(trunc(c.front))}</td><td>${esc(trunc(c.back))}</td><td>${esc(name(subjects, c.subject_id))}${c.topic_id ? ` / ${esc(name(topics, c.topic_id))}` : ""}</td><td>${RATING_LABELS[c.rating]}</td><td>${c.review_count}</td><td class="acts" data-id="${c.id}"><button class="btn" data-a="edit">Edit</button><button class="btn danger" data-a="del">Delete</button></td></tr>`).join("")}</tbody></table>${list.length > 200 ? `<p class="empty">Showing the first 200. Narrow the filters to see more.</p>` : ""}`;
  }
  ["#q", "#ft", "#fr"].forEach((s) => $(s).addEventListener("input", draw)); $("#fs").addEventListener("input", () => { fill(); draw(); });

  function editor(card) {
    const st = { front: card?.front ?? "", back: card?.back ?? "", subject: card ? name(subjects, card.subject_id) : "", topic: card ? name(topics, card.topic_id) : "" };
    const d = dialog(`<h2>${card ? "Edit" : "New"} flashcard</h2><form id="cf"><label for="cfr">Front</label><textarea id="cfr" rows="3" data-f="front">${esc(st.front)}</textarea><label for="cbk">Back</label><textarea id="cbk" rows="4" data-f="back">${esc(st.back)}</textarea>
      <div class="row2"><div><label for="csu">Subject (optional)</label><input id="csu" list="fsl" data-f="subject" value="${esc(st.subject)}"><datalist id="fsl">${subjects.map((s) => `<option value="${esc(s.name)}">`).join("")}</datalist></div><div><label for="cto">Topic (optional)</label><input id="cto" list="ftl" data-f="topic" value="${esc(st.topic)}"><datalist id="ftl">${topics.map((s) => `<option value="${esc(s.name)}">`).join("")}</datalist></div></div>
      <p class="err" role="alert" id="em"></p><div class="actions"><button type="button" class="btn" data-a="x">Cancel</button><button class="btn primary" type="submit">Save card</button></div></form>`, (e) => { if (e.target.closest("[data-a=x]")) d.close(); });
    d.addEventListener("input", (e) => { if (e.target.dataset.f) st[e.target.dataset.f] = e.target.value; });
    d.addEventListener("submit", async (e) => {
      e.preventDefault(); const em = d.querySelector("#em"); em.textContent = ""; const bad = validateCard(st);
      if (bad) { em.textContent = `This card ${bad}.`; return; } if (st.topic.trim() && !st.subject.trim()) { em.textContent = "Choose a subject for this topic."; return; }
      try {
        const subject_id = st.subject.trim() ? await getOrCreate("subjects", st.subject) : null, topic_id = st.topic.trim() ? await getOrCreate("topics", st.topic, { subject_id }) : null;
        const row = { front: st.front.trim(), back: st.back.trim(), front_hash: await hash(st.front), subject_id, topic_id, updated_at: new Date().toISOString() };
        const { error } = card ? await supabase.from("flashcards").update(row).eq("id", card.id) : await supabase.from("flashcards").insert({ ...row, source: "manual" });
        if (error) { if (error.code === "23505") throw new Error(dupMsg); throw error; }
        d.close(); toast("Card saved", "success"); await load();
      } catch (err) { em.textContent = err.message; }
    });
  }
  $("#new").addEventListener("click", () => editor(null));
  $("#list").addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-a]"); if (!b) return; const c = cards.find((x) => x.id === b.closest("td").dataset.id);
    if (b.dataset.a === "edit") editor(c);
    if (b.dataset.a === "del" && await confirmDialog({ title: "Delete this flashcard?", body: "Its review history is deleted too." })) { try { must(await supabase.from("flashcards").delete().eq("id", c.id)); toast("Card deleted", "success"); await load(); } catch (err) { toast(err.message, "error"); } }
  });

  $("#gen").addEventListener("click", () => {
    if (!mats.length) { toast("Upload a material with extracted text first.", "error"); return; }
    let gen = [];
    const d = dialog(`<h2>Generate flashcards</h2><div id="gb"><label for="gm">Material</label><select id="gm">${mats.map((m) => `<option value="${m.id}">${esc(m.title)}</option>`).join("")}</select><label for="gc">How many (1-20)</label><input id="gc" type="number" min="1" max="20" value="8">
      <p class="empty">Cards come from your material only, and nothing is saved until you approve it. This uses one AI request from your daily limit.</p><p class="err" role="alert" id="em"></p><div class="actions"><button class="btn" data-a="x">Cancel</button><button class="btn primary" data-a="go">Generate</button></div></div>`, async (e) => {
      const a = e.target.closest("button")?.dataset.a; if (!a) return;
      if (a === "x") d.close();
      if (a === "go") {
        const em = d.querySelector("#em"), count = Number(d.querySelector("#gc").value); em.textContent = "";
        if (!(count >= 1 && count <= 20)) { em.textContent = "Enter a number from 1 to 20."; return; }
        e.target.disabled = true; e.target.textContent = "Generating…";
        try { const r = await invoke({ material_id: d.querySelector("#gm").value, count, output: "flashcards" }); gen = r.cards.map((c) => ({ ...c, approved: false, material_id: d.querySelector("#gm").value })); reviewStep(); }
        catch (err) { em.textContent = err.message; e.target.disabled = false; e.target.textContent = "Generate"; }
      }
      if (a === "ap") { const g = gen[+e.target.dataset.i]; const bad = validateCard(g); if (bad) { toast(`This card ${bad}.`, "error"); return; } g.approved = !g.approved; reviewStep(); }
      if (a === "rm") { gen.splice(+e.target.dataset.i, 1); reviewStep(); }
      if (a === "save") await saveGen(e.target);
    });
    d.addEventListener("input", (e) => { const t = e.target, g = gen[+t.dataset.i]; if (g && t.dataset.f) { g[t.dataset.f] = t.value; g.approved = false; const b = d.querySelector(`[data-a=ap][data-i="${t.dataset.i}"]`); if (b) { b.textContent = "Approve"; b.classList.remove("primary"); } const s = d.querySelector("[data-a=save]"); if (s) { const n = gen.filter((x) => x.approved).length; s.textContent = `Save ${n} approved`; s.disabled = !n; } } });
    function reviewStep() {
      const n = gen.filter((x) => x.approved).length;
      d.querySelector("#gb").innerHTML = `<h3>Review (${gen.length})</h3><div style="max-height:55vh;overflow:auto">${gen.map((g, i) => `<div class="panel"><label>Front</label><textarea rows="2" data-i="${i}" data-f="front">${esc(g.front)}</textarea><label>Back</label><textarea rows="3" data-i="${i}" data-f="back">${esc(g.back)}</textarea>
        <p class="empty">Source: ${esc(g.source_ref)}</p><div class="acts"><button class="btn ${g.approved ? "primary" : ""}" data-a="ap" data-i="${i}">${g.approved ? "Approved" : "Approve"}</button><button class="btn danger" data-a="rm" data-i="${i}">Remove</button></div></div>`).join("")}</div>
        <div class="actions"><button class="btn" data-a="x">Close</button><button class="btn primary" data-a="save" ${n ? "" : "disabled"}>Save ${n} approved</button></div>`;
    }
    async function saveGen(btn) {
      btn.disabled = true; let saved = 0, dup = 0, failed = 0;
      for (const g of gen.filter((x) => x.approved)) {
        const m = mats.find((x) => x.id === g.material_id);
        try { const { error } = await supabase.from("flashcards").insert({ front: g.front.trim(), back: g.back.trim(), front_hash: await hash(g.front), subject_id: m?.subject_id ?? null, topic_id: m?.topic_id ?? null, material_id: g.material_id, source: "ai", source_ref: g.source_ref });
          if (error) { if (error.code === "23505") { dup++; continue; } throw error; } saved++; g.saved = true; } catch { failed++; }
      }
      gen = gen.filter((g) => !g.saved); toast(`Saved ${saved}${dup ? `, ${dup} already existed` : ""}${failed ? `, ${failed} failed` : ""}.`, failed ? "error" : "success", 6000); await load();
      if (gen.length) reviewStep(); else d.close();
    }
  });

  $("#study").addEventListener("click", () => study(studyOrder(filtered())));
  function study(queue) {
    let i = 0, flipped = false; const tally = { easy: 0, difficult: 0, needs_review: 0 };
    const cleanup = () => { document.removeEventListener("keydown", keys); view.onclick = null; };
    const render = () => {
      if (i >= queue.length) { view.innerHTML = `<section class="panel"><h1>Session complete</h1><p>You reviewed ${queue.length} card${queue.length === 1 ? "" : "s"}: ${tally.easy} easy, ${tally.difficult} difficult, ${tally.needs_review} needing review.</p><div class="acts"><button class="btn primary" data-a="done">Back to flashcards</button></div></section>`; return; }
      const c = queue[i];
      view.innerHTML = `<section class="panel"><div class="acts" style="justify-content:space-between"><span>Card ${i + 1} of ${queue.length}</span><button class="btn" data-a="done">End session</button></div>
        <button class="fc" data-a="flip" aria-expanded="${flipped}" aria-label="${flipped ? "Showing the back. Press to flip to the front." : "Showing the front. Press to flip to the back."}"><small class="empty">${flipped ? "Back" : "Front"}</small><span class="fctext">${esc(flipped ? c.back : c.front)}</span></button>
        <p class="empty">Press Space to flip${flipped ? ", then 1 for easy, 2 for difficult, 3 for needs review" : ""}.</p>
        ${flipped ? `<div class="acts" role="group" aria-label="How well did you know it?"><button class="btn" data-a="rate" data-r="easy">1 Easy</button><button class="btn" data-a="rate" data-r="difficult">2 Difficult</button><button class="btn" data-a="rate" data-r="needs_review">3 Needs review</button></div>` : ""}</section>`;
      view.querySelector(".fc")?.focus();
    };
    const rate = async (r) => {
      const c = queue[i];
      try { await rpc("review_flashcard", { p_card: c.id, p_rating: r }); tally[r]++; c.rating = r; c.review_count++; i++; flipped = false; render(); } catch (err) { toast(err.message, "error"); }
    };
    const act = (a, r) => { if (a === "flip" && i < queue.length) { flipped = !flipped; render(); } if (a === "rate" && flipped) rate(r); if (a === "done") { cleanup(); navigate(); } };
    const keys = (e) => { if (i >= queue.length || e.target.closest?.("input,textarea,select")) return; if (e.key === " " || e.key === "Enter") { if (e.target.closest?.("button:not(.fc)")) return; e.preventDefault(); act("flip"); } if (flipped && "123".includes(e.key) && e.key) act("rate", RATINGS[+e.key - 1]); if (e.key === "Escape") act("done"); };
    view.onclick = (e) => { const b = e.target.closest("[data-a]"); if (b) act(b.dataset.a, b.dataset.r); };
    document.addEventListener("keydown", keys); addEventListener("hashchange", cleanup, { once: true });
    render();
  }
  await load();
}

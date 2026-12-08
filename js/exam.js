import { supabase } from "./supabase-client.js";
import { toast, confirmDialog, esc, loading } from "./ui.js";
import { summarize } from "./assessment-utils.js";
import { SaveQueue, fmtClock, clockOffset, remainingSeconds, buildAnswer, isAnswered, tally, errorMessage, FATAL, IGNORABLE } from "./exam-utils.js";

export const rpc = async (fn, args) => { const { data, error } = await supabase.rpc(fn, args); if (error) throw Object.assign(new Error(errorMessage(error.message)), { code: error.message }); return data; };
const must = ({ data, error }) => { if (error) throw error; return data; };

export async function takePage(view, params) {
  const id = params.get("id"); view.innerHTML = loading("Loading");
  const a = must(await supabase.from("assessments").select("*").eq("id", id).maybeSingle()); if (!a) throw new Error("Assessment not found.");
  const atts = must(await supabase.from("assessment_attempts").select("id,status,deadline_at,started_at").eq("assessment_id", id).order("started_at", { ascending: false }));
  const count = a.source === "pool" ? a.pool_count : (await supabase.from("assessment_questions").select("id", { count: "exact", head: true }).eq("assessment_id", id)).count ?? 0;
  const open = atts.find((x) => x.status === "in_progress" && (!x.deadline_at || Date.parse(x.deadline_at) > Date.now()));
  const left = a.max_attempts ? a.max_attempts - atts.length : null, blocked = !open && left !== null && left <= 0;
  view.innerHTML = `<section class="panel"><h1>${esc(a.title)}</h1>${a.description ? `<p>${esc(a.description)}</p>` : ""}<ul class="status"><li>${count} question${count === 1 ? "" : "s"}${a.source === "pool" ? " drawn at random" : ""}</li><li>${esc(summarize(a))}</li>
    <li>${a.mode === "practice" ? "Practice mode: check each answer as you go." : "Examination mode: results are shown after you submit."}</li><li>${a.max_attempts ? `${atts.length} of ${a.max_attempts} attempts used` : `${atts.length} attempt${atts.length === 1 ? "" : "s"} so far`}</li></ul>
    ${a.time_limit_minutes ? `<p>The timer runs on the server, so leaving the page does not pause it.</p>` : ""}<p class="err" role="alert" id="tm">${blocked ? "You have used all attempts for this assessment." : ""}</p>
    <div class="acts"><button class="btn primary" id="go" ${blocked ? "disabled" : ""}>${open ? "Resume attempt" : "Start"}</button><a class="btn" href="#/assessments">Back</a></div></section>`;
  view.querySelector("#go").addEventListener("click", async (e) => {
    e.target.disabled = true;
    try { const att = await rpc("start_attempt", { p_assessment_id: id }); location.hash = `#/attempt?id=${att}`; } catch (err) { view.querySelector("#tm").textContent = err.message; e.target.disabled = false; }
  });
}

function resultView(view, data) {
  document.querySelector(".shell").dataset.focus = "false";
  const t = data.attempt, mins = Math.floor((t.time_spent_seconds ?? 0) / 60), secs = (t.time_spent_seconds ?? 0) % 60;
  view.innerHTML = `<section class="panel result"><h1>${esc(data.title ?? "Results")}</h1><p class="score" aria-label="Score">${Number(t.score_percent ?? 0).toFixed(1)}%</p>
    <p><b>${t.passed ? "Passed" : "Not passed"}</b> (passing score ${Number(t.passing_percent ?? 0)}%)</p>
    <ul class="status"><li>${t.correct_count} correct</li><li>${t.incorrect_count} incorrect</li><li>${t.unanswered_count} unanswered</li><li>Time spent: ${mins} min ${secs} s</li></ul>
    ${t.auto_submitted ? "<p>Time ran out, so your answers were submitted automatically.</p>" : ""}<div class="acts"><a class="btn primary" href="#/review?id=${t.id}">Review answers</a><a class="btn" href="#/assessments">Back to assessments</a><a class="btn" href="#/">Dashboard</a></div></section>`;
}

export async function attemptPage(view, params) {
  const id = params.get("id"); view.innerHTML = loading("Loading your attempt");
  const data = await rpc("get_attempt", { p_attempt: id });
  if (data.attempt.status === "submitted") return resultView(view, data);
  const shell = document.querySelector(".shell"); shell.dataset.focus = "true";
  const qs = data.questions, practice = data.attempt.mode === "practice", deadline = data.attempt.deadline_at, offset = clockOffset(data.server_now);
  let idx = 0, ended = false, timer = null;
  const byId = new Map(qs.map((q) => [q.id, q]));
  const queue = new SaveQueue(async (aq, p) => {
    try { const r = await rpc("save_answer", { p_attempt: id, p_aq: aq, p_answer: p.answer ?? null, p_marked: p.marked ?? null }); if (r?.ok === false) throw Object.assign(new Error(errorMessage(r.error)), { code: r.error }); }
    catch (e) { if (IGNORABLE.has(e.code)) return; if (FATAL.has(e.code)) e.fatal = true; throw e; }
  }, { onState: (s, e) => {
    const el = view.querySelector("#sv"); if (!el) return;
    el.textContent = { dirty: "Unsaved changes", saving: "Saving…", saved: "All answers saved", error: "Not saved yet. Retrying…" }[s] ?? "";
    if (s === "fatal") { el.textContent = e.message; if (e.code === "time_expired" || e.code === "attempt_closed") finish(true); }
  } });
  view.innerHTML = `<div class="exam"><header class="examhead"><strong>${esc(data.title)}</strong><span id="prog"></span><span id="sv" role="status"></span><span id="clock" class="clock" ${deadline ? "" : "hidden"} aria-label="Time remaining"></span><button class="btn primary" data-a="submit">Submit</button></header>
    <div class="sr" id="live" aria-live="polite"></div><div class="examgrid"><section id="stage" class="panel"></section><nav id="qnav" class="qnav panel" aria-label="Questions"></nav></div></div>`;
  const $ = (s) => view.querySelector(s);
  const paintProgress = () => { const t = tally(qs); $("#prog").textContent = `Question ${idx + 1} of ${t.total}. ${t.answered} answered${t.marked ? `, ${t.marked} marked` : ""}`; };
  const paintNav = () => { $("#qnav").innerHTML = qs.map((q, i) => `<button class="qn ${isAnswered(q.answer) ? "answered" : ""} ${i === idx ? "current" : ""}" data-a="goto" data-i="${i}" ${i === idx ? 'aria-current="step"' : ""} aria-label="Question ${i + 1}, ${isAnswered(q.answer) ? "answered" : "not answered"}${q.marked ? ", marked for review" : ""}">${i + 1}${q.marked ? '<span class="mk" aria-hidden="true">M</span>' : ""}</button>`).join(""); };
  function renderQ() {
    const q = qs[idx], lock = !!q.feedback, a = q.answer ?? {}; let body = "";
    if (q.type === "multiple_choice") body = `<fieldset><legend>Choose one answer</legend>${q.options.map((o, k) => `<label class="opt"><input type="radio" name="a" value="${esc(o.id)}" ${a.choice === o.id ? "checked" : ""} ${lock ? "disabled" : ""}> <span>${String.fromCharCode(65 + k)}. ${esc(o.text)}</span></label>`).join("")}</fieldset>`;
    else if (q.type === "true_false") body = `<fieldset><legend>True or false</legend>${["True", "False"].map((v) => `<label class="opt"><input type="radio" name="a" value="${v}" ${a.value === v ? "checked" : ""} ${lock ? "disabled" : ""}> <span>${v}</span></label>`).join("")}</fieldset>`;
    else if (q.type === "matching") body = `<fieldset><legend>Match each item</legend>${q.options.map((o, k) => `<div class="match"><label for="m${k}">${esc(o.text)}</label><select id="m${k}" data-left="${esc(o.id)}" ${lock ? "disabled" : ""}><option value="">Choose…</option>${q.rights.map((r) => `<option ${a.pairs?.[o.id] === r ? "selected" : ""}>${esc(r)}</option>`).join("")}</select></div>`).join("")}</fieldset>`;
    else if (q.type === "short_answer") body = `<label for="txt">Your answer</label><textarea id="txt" rows="4" ${lock ? "disabled" : ""}>${esc(a.text ?? "")}</textarea>`;
    else body = `<label for="txt">Your answer</label><input id="txt" autocomplete="off" value="${esc(a.text ?? "")}" ${lock ? "disabled" : ""}>`;
    const fb = q.feedback ? `<div class="fb ${q.feedback.is_correct ? "good" : "bad"}" role="status"><b>${q.feedback.is_correct ? "Correct" : "Incorrect"}.</b> Answer: ${esc(q.feedback.correct_answer)}${q.feedback.explanation ? `<br>${esc(q.feedback.explanation)}` : ""}</div>` : "";
    $("#stage").innerHTML = `<p class="qtext"><span class="empty">${idx + 1}.</span> ${esc(q.prompt)}</p>${body}${fb}
      <div class="acts" style="margin-top:1rem"><button class="btn" data-a="prev" ${idx ? "" : "disabled"}>Previous</button><button class="btn" data-a="next" ${idx < qs.length - 1 ? "" : "disabled"}>Next</button>
      <button class="btn" data-a="mark" aria-pressed="${q.marked}">${q.marked ? "Unmark review" : "Mark for review"}</button>${practice && !lock ? `<button class="btn primary" data-a="check">Check answer</button>` : ""}</div>`;
    paintProgress(); paintNav();
  }
  const answerChanged = () => {
    const q = qs[idx]; let raw;
    if (q.type === "multiple_choice" || q.type === "true_false") raw = $("#stage input[name=a]:checked")?.value;
    else if (q.type === "matching") raw = Object.fromEntries([...view.querySelectorAll("#stage select[data-left]")].map((s) => [s.dataset.left, s.value]));
    else raw = $("#txt").value;
    q.answer = buildAnswer(q.type, raw); queue.set(q.id, { answer: q.answer }); paintProgress(); paintNav();
  };
  $("#stage").addEventListener("input", (e) => { if (e.target.closest("#stage") && !e.target.disabled) answerChanged(); });
  async function finish(auto) {
    if (ended) return; ended = true; clearInterval(timer);
    if (!auto) await queue.flush();
    try {
      const r = await rpc("submit_attempt", { p_attempt: id }); window.onbeforeunload = null; resultView(view, { title: data.title, attempt: r.attempt });
      if (auto) toast("Time is up. Your answers were submitted.", "info", 8000);
    } catch (err) { ended = false; toast(`Could not submit: ${err.message}. Check your connection and try again.`, "error", 8000); if (deadline) timer = setInterval(tick, 1000); }
  }
  view.addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-a]"); if (!b || ended) return; const a = b.dataset.a, q = qs[idx];
    if (a === "goto") { idx = +b.dataset.i; renderQ(); }
    if (a === "prev" && idx > 0) { idx--; renderQ(); } if (a === "next" && idx < qs.length - 1) { idx++; renderQ(); }
    if (a === "mark") { q.marked = !q.marked; queue.set(q.id, { marked: q.marked }); renderQ(); }
    if (a === "check") { try { b.disabled = true; await queue.flush(); q.feedback = await rpc("check_answer", { p_attempt: id, p_aq: q.id }); renderQ(); } catch (err) { toast(err.message, "error"); b.disabled = false; } }
    if (a === "submit") {
      await queue.flush(); const t = tally(qs), un = t.total - t.answered;
      if (await confirmDialog({ title: "Submit your answers?", body: `${un} unanswered${t.marked ? `, ${t.marked} marked for review` : ""}. You cannot change answers after submitting.`, confirmLabel: "Submit", danger: false })) await finish(false);
    }
  });
  const tick = () => {
    const rem = remainingSeconds(deadline, offset); if (rem === null) return;
    $("#clock").textContent = fmtClock(rem);
    if (rem === 300) $("#live").textContent = "5 minutes remaining"; if (rem === 60) $("#live").textContent = "1 minute remaining";
    if (rem <= 0) finish(true);
  };
  if (deadline) { timer = setInterval(tick, 1000); tick(); }
  window.onbeforeunload = () => (queue.dirty ? true : undefined);
  const online = () => queue.flush(); addEventListener("online", online);
  addEventListener("hashchange", () => { clearInterval(timer); queue.flush(); window.onbeforeunload = null; removeEventListener("online", online); }, { once: true });
  renderQ();
}

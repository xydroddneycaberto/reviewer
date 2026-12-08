import { supabase } from "./supabase-client.js";
import { auth } from "./auth.js";
import { validateFile, safeName, ext, TYPES } from "./text-utils.js";
import { extractSections } from "./extract.js";
import { toast, confirmDialog, esc, loading } from "./ui.js";

const BUCKET = "materials";
const fmt = (b) => (b < 1048576 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1048576).toFixed(1)} MB`);
const must = ({ data, error }) => { if (error) throw error; return data; };
export async function getOrCreate(table, name, extra = {}) {
  name = name.trim(); if (!name) return null;
  let q = supabase.from(table).select("id").eq("name", name);
  for (const [k, v] of Object.entries(extra)) q = q.eq(k, v);
  const found = must(await q.maybeSingle()); if (found) return found.id;
  return must(await supabase.from(table).insert({ name, ...extra }).select("id").single()).id;
}
async function ingest(file, meta, say, replace) {
  const uid = auth.session.user.id, e = ext(file.name);
  const path = `${uid}/${crypto.randomUUID()}/${safeName(file.name)}`;
  let subject_id = replace?.subject_id ?? null, topic_id = replace?.topic_id ?? null;
  if (meta) {
    if (meta.topic && !meta.subject) throw new Error("Choose a subject for this topic.");
    subject_id = await getOrCreate("subjects", meta.subject);
    topic_id = meta.topic ? await getOrCreate("topics", meta.topic, { subject_id }) : null;
  }
  say("Uploading");
  const up = await supabase.storage.from(BUCKET).upload(path, file, { contentType: TYPES[e] });
  if (up.error) throw up.error;
  const fields = { original_name: file.name, file_path: path, mime_type: TYPES[e], size_bytes: file.size, extract_status: "pending", extract_error: null, section_count: 0, subject_id, topic_id };
  let id;
  try {
    if (replace) {
      id = replace.id; must(await supabase.from("study_materials").update(fields).eq("id", id));
      must(await supabase.from("extracted_content").delete().eq("material_id", id));
      await supabase.storage.from(BUCKET).remove([replace.file_path]);
    } else id = must(await supabase.from("study_materials").insert({ ...fields, title: file.name.replace(/\.[^.]+$/, "") }).select("id").single()).id;
  } catch (err) { await supabase.storage.from(BUCKET).remove([path]); throw err; }
  let status = "done", error = null, count = 0;
  try {
    say("Extracting text");
    const sections = await extractSections(file, say);
    if (!sections.length) throw new Error("No readable text found. For scans, try a clearer file or upload page images.");
    say("Saving text");
    for (let i = 0; i < sections.length; i += 100) {
      must(await supabase.from("extracted_content").insert(sections.slice(i, i + 100).map((s, j) => ({ material_id: id, position: i + j, section_ref: s.ref, content: s.content }))));
    }
    count = sections.length;
  } catch (err) { status = "failed"; error = err.message; }
  must(await supabase.from("study_materials").update({ extract_status: status, extract_error: error, section_count: count }).eq("id", id));
  return { status, error };
}
async function openSigned(m, download) {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(m.file_path, 120, download ? { download: m.original_name } : undefined);
  if (error) throw error;
  const a = document.createElement("a"); a.href = data.signedUrl; a.target = "_blank"; a.rel = "noopener"; a.click();
}
async function previewDialog(m) {
  const rows = must(await supabase.from("extracted_content").select("section_ref,content").eq("material_id", m.id).order("position").limit(6));
  const d = document.createElement("dialog"); d.style.maxWidth = "40rem";
  d.innerHTML = `<h2>${esc(m.title)}</h2>${m.extract_status === "failed" ? `<p class="err">${esc(m.extract_error ?? "Extraction failed")}</p>` : ""}${rows.map((r) => `<h3>${esc(r.section_ref)}</h3><p>${esc(r.content.slice(0, 800))}${r.content.length > 800 ? "…" : ""}</p>`).join("") || "<p class='empty'>No extracted text.</p>"}<div class="actions"><button class="btn" value="x">Close</button></div>`;
  d.addEventListener("click", (e) => { if (e.target.closest("button")) d.close(); }); d.addEventListener("close", () => d.remove());
  document.body.append(d); d.showModal();
}

export async function materialsPage(view) {
  view.innerHTML = `<h1>Study materials</h1>${loading("Loading your library")}`;
  let subjects = must(await supabase.from("subjects").select("id,name").order("name"));
  let topics = must(await supabase.from("topics").select("id,name,subject_id").order("name"));
  let items = [];
  const subName = (id) => subjects.find((s) => s.id === id)?.name ?? "";
  const topName = (id) => topics.find((t) => t.id === id)?.name ?? "";
  view.innerHTML = `<h1>Study materials</h1>
  <section class="panel"><h2>Upload</h2>
    <label class="drop" id="drop" for="pick"><span>Drop files here or <u>choose files</u></span><small>PDF, DOCX, PPTX, TXT, CSV, PNG, JPG, WEBP · up to 20 MB each</small></label>
    <input id="pick" type="file" multiple hidden accept=".pdf,.docx,.pptx,.txt,.csv,.png,.jpg,.jpeg,.webp">
    <div class="row2"><div><label for="subj">Subject</label><input id="subj" list="sl" maxlength="80" autocomplete="off"><datalist id="sl"></datalist></div>
    <div><label for="top">Topic (optional)</label><input id="top" list="tl" maxlength="80" autocomplete="off"><datalist id="tl"></datalist></div></div>
    <ul class="status" id="prog" aria-live="polite"></ul></section>
  <section class="panel"><h2>Library</h2>
    <div class="row2 filters"><div><label for="q">Search</label><input id="q" type="search" placeholder="Title or file name"></div>
    <div><label for="fs">Subject</label><select id="fs"></select></div>
    <div><label for="fx">Text extraction</label><select id="fx"><option value="">All</option><option value="done">Ready</option><option value="failed">Failed</option><option value="pending">Pending</option></select></div>
    <div><label for="so">Sort by</label><select id="so"><option value="new">Newest</option><option value="old">Oldest</option><option value="name">Title</option><option value="size">Size</option></select></div></div>
    <div id="lib" class="tablewrap"></div></section>`;
  const $ = (s) => view.querySelector(s);
  const fillLists = () => {
    $("#sl").innerHTML = subjects.map((s) => `<option value="${esc(s.name)}">`).join("");
    $("#tl").innerHTML = topics.map((t) => `<option value="${esc(t.name)}">`).join("");
    const cur = $("#fs").value;
    $("#fs").innerHTML = `<option value="">All</option>` + subjects.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join(""); $("#fs").value = cur;
  };
  const draw = () => {
    const q = $("#q").value.trim().toLowerCase(), fs = $("#fs").value, fx = $("#fx").value, so = $("#so").value;
    const list = items.filter((m) => (!q || (m.title + m.original_name).toLowerCase().includes(q)) && (!fs || m.subject_id === fs) && (!fx || m.extract_status === fx))
      .sort((a, b) => so === "name" ? a.title.localeCompare(b.title) : so === "size" ? b.size_bytes - a.size_bytes : so === "old" ? a.created_at.localeCompare(b.created_at) : b.created_at.localeCompare(a.created_at));
    $("#lib").innerHTML = !items.length ? `<p class="empty">No materials yet. Upload a file above to build your library.</p>` : !list.length ? `<p class="empty">Nothing matches these filters.</p>` :
      `<table><thead><tr><th>Title</th><th>Subject / topic</th><th>Size</th><th>Text</th><th>Actions</th></tr></thead><tbody>${list.map((m) => `<tr><td>${esc(m.title)}<br><small class="empty">${esc(m.original_name)}</small></td><td>${esc(subName(m.subject_id))}${m.topic_id ? ` / ${esc(topName(m.topic_id))}` : ""}</td><td>${fmt(m.size_bytes)}</td>
      <td>${m.extract_status === "done" ? `Ready (${m.section_count})` : m.extract_status === "failed" ? `<span class="err" title="${esc(m.extract_error ?? "")}">Failed</span>` : "Pending"}</td>
      <td class="acts" data-id="${m.id}"><button class="btn" data-a="prev">Preview</button><button class="btn" data-a="dl">Download</button><button class="btn" data-a="ren">Rename</button><button class="btn" data-a="rep">Replace</button><button class="btn danger" data-a="del">Delete</button></td></tr>`).join("")}</tbody></table>`;
  };
  const load = async () => {
    items = must(await supabase.from("study_materials").select("*").order("created_at", { ascending: false }));
    subjects = must(await supabase.from("subjects").select("id,name").order("name")); topics = must(await supabase.from("topics").select("id,name,subject_id").order("name"));
    fillLists(); draw();
  };
  const run = async (files, replace) => {
    const meta = replace ? null : { subject: $("#subj").value, topic: $("#top").value };
    for (const f of files) {
      const li = document.createElement("li"); li.innerHTML = `<span class="dot"></span><span></span>`; $("#prog").prepend(li);
      const say = (t) => { li.lastChild.textContent = `${f.name}: ${t}`; };
      const bad = validateFile(f);
      if (bad) { li.firstChild.className = "dot err"; say(bad); continue; }
      try {
        const r = await ingest(f, meta, say, replace);
        li.firstChild.className = `dot ${r.status === "done" ? "ok" : "err"}`;
        say(r.status === "done" ? "Ready" : `Saved, but text extraction failed. ${r.error}`);
      } catch (err) { li.firstChild.className = "dot err"; say(`Upload failed. ${err.message}`); }
    }
    await load();
  };
  const pick = $("#pick"), drop = $("#drop");
  pick.addEventListener("change", () => { run([...pick.files]); pick.value = ""; });
  ["dragenter", "dragover"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", (e) => run([...e.dataTransfer.files]));
  ["#q", "#fs", "#fx", "#so"].forEach((s) => $(s).addEventListener("input", draw));
  $("#lib").addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-a]"); if (!b) return;
    const m = items.find((x) => x.id === b.closest("td").dataset.id);
    try {
      if (b.dataset.a === "prev") await previewDialog(m);
      if (b.dataset.a === "dl") await openSigned(m, true);
      if (b.dataset.a === "ren") { const t = prompt("New title", m.title)?.trim(); if (t && t !== m.title) { must(await supabase.from("study_materials").update({ title: t }).eq("id", m.id)); toast("Renamed", "success"); await load(); } }
      if (b.dataset.a === "rep") { const i = document.createElement("input"); i.type = "file"; i.accept = pick.accept; i.onchange = () => i.files[0] && run([i.files[0]], m); i.click(); }
      if (b.dataset.a === "del" && await confirmDialog({ title: "Delete this material?", body: `"${m.title}" and its extracted text will be removed. Questions you already saved are kept.` })) {
        await supabase.storage.from(BUCKET).remove([m.file_path]); must(await supabase.from("study_materials").delete().eq("id", m.id)); toast("Deleted", "success"); await load();
      }
    } catch (err) { toast(err.message, "error"); }
  });
  await load();
}

// Pure analytics and review helpers (no browser or CDN imports) so they can be unit-tested.
export const WEAK_MIN_QUESTIONS = 5, WEAK_BELOW_PERCENT = 70, MISSED_MIN = 2;
export const pct = (c, t) => (t > 0 ? Math.round((c * 1000) / t) / 10 : 0);
export function trendStats(results) {
  const n = results.length; if (!n) return { attempts: 0, average: null, best: null, passRate: null };
  const s = results.map((r) => Number(r.score_percent));
  return { attempts: n, average: Math.round((s.reduce((a, b) => a + b, 0) / n) * 10) / 10, best: Math.max(...s), passRate: Math.round((results.filter((r) => r.passed).length * 1000) / n) / 10 };
}
// scores in chronological order. Compares the latest k attempts with the k before them (k up to 5).
export function improvement(scores) {
  const n = scores.length; if (n < 2) return null;
  const k = Math.min(5, Math.floor(n / 2)), mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  return Math.round((mean(scores.slice(n - k)) - mean(scores.slice(n - 2 * k, n - k))) * 10) / 10;
}
export function groupAccuracy(rows, keyFn) {
  const m = new Map();
  for (const r of rows) { const k = keyFn(r); if (k == null) continue; const g = m.get(k) ?? { key: k, total: 0, correct: 0, answered: 0 }; g.total++; g.correct += r.is_correct ? 1 : 0; g.answered += r.answered ? 1 : 0; m.set(k, g); }
  return [...m.values()].map((g) => ({ ...g, accuracy: pct(g.correct, g.total) }));
}
export function frequentlyMissed(rows, minMisses = MISSED_MIN) {
  const m = new Map();
  for (const r of rows) { const k = r.question_id ?? r.prompt; const g = m.get(k) ?? { key: k, prompt: r.prompt, misses: 0, appearances: 0 }; g.appearances++; if (!r.is_correct) g.misses++; m.set(k, g); }
  return [...m.values()].filter((g) => g.misses >= minMisses).sort((a, b) => b.misses - a.misses || b.misses / b.appearances - a.misses / a.appearances);
}
// progress rows come from the study_progress view. Topic rows are used when a topic exists, otherwise the subject.
export function weakAreas(progress, nameOf, { minQuestions = WEAK_MIN_QUESTIONS, below = WEAK_BELOW_PERCENT } = {}) {
  return progress.filter((p) => p.questions_total >= minQuestions).map((p) => ({ label: nameOf(p), total: p.questions_total, correct: p.correct_count, accuracy: pct(p.correct_count, p.questions_total) }))
    .filter((w) => w.accuracy < below).sort((a, b) => a.accuracy - b.accuracy || b.total - a.total);
}
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// points: [{label, value 0-100}] in chronological order. Returns an accessible SVG string.
export function lineChartSvg(points, { w = 600, h = 220, title = "Score history" } = {}) {
  if (!points.length) return "";
  const L = 36, R = 12, T = 12, B = 24, x = (i) => (points.length === 1 ? (L + w - R) / 2 : L + (i * (w - L - R)) / (points.length - 1)), y = (v) => T + ((100 - Math.max(0, Math.min(100, v))) * (h - T - B)) / 100;
  const grid = [0, 50, 100].map((g) => `<line x1="${L}" x2="${w - R}" y1="${y(g)}" y2="${y(g)}" style="stroke:var(--line)"/><text x="${L - 6}" y="${y(g) + 4}" text-anchor="end" font-size="11" style="fill:var(--muted)">${g}</text>`).join("");
  const line = points.length > 1 ? `<polyline fill="none" style="stroke:var(--accent);stroke-width:2.5" points="${points.map((p, i) => `${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ")}"/>` : "";
  const dots = points.map((p, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(p.value).toFixed(1)}" r="4" style="fill:var(--accent)"><title>${esc(p.label)}: ${Number(p.value).toFixed(1)}%</title></circle>`).join("");
  return `<svg viewBox="0 0 ${w} ${h}" role="img" aria-labelledby="ct cd" style="width:100%;height:auto"><title id="ct">${esc(title)}</title><desc id="cd">${points.length} scores from ${Number(points[0].value).toFixed(0)}% to ${Number(points.at(-1).value).toFixed(0)}%.</desc>${grid}${line}${dots}</svg>`;
}
export const isBlankAnswer = (a) => !a || typeof a !== "object" || (!a.choice && !a.value && !(typeof a.text === "string" && a.text.trim()) && !(a.pairs && Object.values(a.pairs).some((v) => String(v).trim())));
export function correctText(s) {
  if (s.type === "multiple_choice") return (s.options ?? []).find((o) => o.is_correct)?.text ?? "";
  if (s.type === "matching") return (s.options ?? []).map((o) => `${o.text} matches ${o.match_text ?? ""}`).join("; ");
  return s.answer_text ?? "";
}
export function answerText(s, a) {
  if (isBlankAnswer(a)) return "No answer";
  if (s.type === "multiple_choice") return (s.options ?? []).find((o) => o.id === a.choice)?.text ?? "Unknown choice";
  if (s.type === "true_false") return a.value;
  if (s.type === "matching") return (s.options ?? []).map((o) => `${o.text} matches ${a.pairs?.[o.id] || "(blank)"}`).join("; ");
  return a.text;
}
export const statusOf = (a, isCorrect) => (isBlankAnswer(a) ? "unanswered" : isCorrect ? "correct" : "incorrect");

// ---------- Mistake review ----------
// rows come from attempt_question_results (any order). A question is a mistake if it was ever answered wrongly or left blank.
// It is "open" while its most recent graded outcome is wrong, and "resolved" once a later attempt gets it right.
export function mistakeSummary(rows) {
  const m = new Map();
  for (const r of rows) {
    const k = r.question_id ?? r.prompt;
    const g = m.get(k) ?? { key: k, question_id: r.question_id, prompt: r.prompt, subject_id: r.subject_id, topic_id: r.topic_id, difficulty: r.difficulty, type: r.type, appearances: 0, misses: 0, lastAt: "", lastCorrect: false };
    g.appearances++; if (!r.is_correct) g.misses++;
    if (r.submitted_at >= g.lastAt) { g.lastAt = r.submitted_at; g.lastCorrect = !!r.is_correct; }
    m.set(k, g);
  }
  return [...m.values()].filter((g) => g.misses > 0).map((g) => ({ ...g, status: g.lastCorrect ? "resolved" : "open", retryable: g.question_id != null }))
    .sort((a, b) => (a.status === b.status ? b.misses - a.misses : a.status === "open" ? -1 : 1));
}
export function mistakeProgress(list) {
  const open = list.filter((x) => x.status === "open").length;
  return { open, resolved: list.length - open, total: list.length, resolvedPercent: pct(list.length - open, list.length) };
}
export function groupBySubjectTopic(list, sname, tname) {
  const subs = new Map();
  for (const it of list) {
    const s = sname(it.subject_id), t = it.topic_id ? tname(it.topic_id) : "No topic";
    const sg = subs.get(s) ?? new Map(); const tg = sg.get(t) ?? []; tg.push(it); sg.set(t, tg); subs.set(s, sg);
  }
  return [...subs.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([subject, tm]) => ({ subject, topics: [...tm.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([topic, items]) => ({ topic, items })) }));
}

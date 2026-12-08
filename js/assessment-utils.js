// Pure builder logic (no browser or CDN imports) so it can be unit-tested.
export const DIFFS = ["easy", "medium", "hard"];
export function matchPool(qs, f = {}) {
  return qs.filter((q) => (!f.subject_id || q.subject_id === f.subject_id) && (!f.topic_id || q.topic_id === f.topic_id)
    && (!f.difficulties?.length || f.difficulties.includes(q.difficulty)) && (!f.types?.length || f.types.includes(q.type)));
}
export function sampleQuestions(list, n, rng = Math.random) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a.slice(0, n);
}
export function moveItem(arr, i, d) {
  const j = i + d; if (j < 0 || j >= arr.length) return arr;
  const c = arr.slice(); [c[i], c[j]] = [c[j], c[i]]; return c;
}
const isInt = (v) => Number.isInteger(v);
export function validateSettings(s, matchCount = 0) {
  if (!s.title || s.title.length > 120) return "Give the assessment a title of up to 120 characters.";
  if (!["quiz", "exam"].includes(s.kind)) return "Choose quiz or exam.";
  if (!["practice", "exam"].includes(s.mode)) return "Choose practice or exam mode.";
  if (s.source === "selected") {
    if (!s.selected?.length) return "Pick at least one question.";
    if (s.selected.length > 200) return "Use at most 200 questions.";
    if (new Set(s.selected).size !== s.selected.length) return "A question appears twice.";
  } else if (s.source === "pool") {
    if (!isInt(s.pool_count) || s.pool_count < 1 || s.pool_count > 200) return "Choose 1 to 200 questions for the pool.";
    if (matchCount < s.pool_count) return `Only ${matchCount} question${matchCount === 1 ? "" : "s"} match these filters, but you asked for ${s.pool_count}.`;
  } else return "Choose where the questions come from.";
  if (s.time_limit_minutes !== null && (!isInt(s.time_limit_minutes) || s.time_limit_minutes < 1 || s.time_limit_minutes > 600)) return "Time limit must be 1 to 600 minutes.";
  if (!(s.passing_percent >= 1 && s.passing_percent <= 100)) return "Passing score must be between 1 and 100.";
  if (s.max_attempts !== null && (!isInt(s.max_attempts) || s.max_attempts < 1 || s.max_attempts > 50)) return "Attempts must be 1 to 50.";
  return null;
}
export function summarize(a) {
  const p = [a.time_limit_minutes ? `${a.time_limit_minutes} min` : "untimed", `pass at ${Number(a.passing_percent)}%`];
  if (a.shuffle_questions || a.shuffle_choices) p.push("shuffled");
  p.push(a.max_attempts ? `${a.max_attempts} attempt${a.max_attempts === 1 ? "" : "s"}` : "unlimited attempts");
  return p.join(", ");
}

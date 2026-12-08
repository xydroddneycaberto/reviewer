// Pure question helpers shared by the generator and the question bank (no browser-only imports).
export const TYPE_LABELS = { multiple_choice: "Multiple choice", true_false: "True or false", identification: "Identification", fill_blank: "Fill in the blanks", matching: "Matching", short_answer: "Short answer" };
export const normPrompt = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{N} ]/gu, " ").replace(/\s+/g, " ").trim();
export const hash = async (s) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normPrompt(s))))].map((b) => b.toString(16).padStart(2, "0")).join("");
export function problem(c) {
  if (c.prompt.trim().length < 3) return "needs a question";
  if (!c.explanation.trim()) return "needs an explanation";
  if (c.type === "multiple_choice") {
    const ch = c.choices.map((x) => x.trim());
    if (ch.length < 3 || ch.length > 5) return "needs 3 to 5 choices";
    if (ch.some((x) => !x) || new Set(ch.map(normPrompt)).size !== ch.length) return "needs distinct, non-empty choices";
    if (c.correct < 0 || c.correct >= ch.length) return "needs a correct choice";
  } else if (c.type === "matching") {
    if (c.pairs.length < 3 || c.pairs.length > 6) return "needs 3 to 6 pairs";
    if (c.pairs.some((p) => !p.left.trim() || !p.right.trim())) return "has an empty pair";
  } else if (!c.answer.trim()) return "needs an answer";
  if (c.type === "fill_blank" && !c.prompt.includes("____")) return "needs ____ where the answer goes";
  return null;
}
export function blankQuestion(type = "multiple_choice") {
  const q = { type, difficulty: "medium", prompt: "", explanation: "", source_ref: "", answer: type === "true_false" ? "True" : "", subject: "", topic: "" };
  if (type === "multiple_choice") { q.choices = ["", "", "", ""]; q.correct = -1; }
  if (type === "matching") q.pairs = [0, 1, 2].map(() => ({ left: "", right: "" }));
  return q;
}
// Similarity ignores apostrophes and simple plurals so "cell's" and "cells" count as the same word.
const words = (s) => new Set(normPrompt(String(s).replace(/['’]/g, "")).split(" ").filter((w) => w.length > 1).map((w) => (w.length > 3 ? w.replace(/s$/, "") : w)));
export function similarity(a, b) {
  const x = words(a), y = words(b); if (!x.size || !y.size) return 0;
  let n = 0; for (const w of x) if (y.has(w)) n++;
  return n / (x.size + y.size - n);
}
// Returns { q, score } for the most similar existing question at or above the threshold (1 means identical after normalizing).
export function findNearDuplicate(prompt, list, excludeId = null, threshold = 0.8) {
  const me = normPrompt(prompt); let best = null;
  for (const q of list) {
    if (q.id === excludeId) continue;
    const score = normPrompt(q.prompt) === me ? 1 : similarity(prompt, q.prompt);
    if (score >= threshold && (!best || score > best.score)) best = { q, score };
  }
  return best;
}

// Pure flashcard helpers (no browser or CDN imports).
import { normPrompt } from "./question-utils.js";
export const RATINGS = ["easy", "difficult", "needs_review"];
export const RATING_LABELS = { new: "New", easy: "Easy", difficult: "Difficult", needs_review: "Needs review" };
export function validateCard(c) {
  const f = c.front.trim(), b = c.back.trim();
  if (f.length < 2 || f.length > 600) return "needs a front of 2 to 600 characters";
  if (!b || b.length > 1500) return "needs a back of up to 1,500 characters";
  if (normPrompt(f) === normPrompt(b)) return "needs a back that differs from the front";
  return null;
}
const PRIORITY = { needs_review: 0, new: 1, difficult: 2, easy: 3 };
// Study order: needs review first, then new, difficult, easy. Shuffled within each group, capped per session.
export function studyOrder(cards, rng = Math.random, limit = 50) {
  const groups = [[], [], [], []];
  cards.forEach((c) => groups[PRIORITY[c.rating] ?? 1].push(c));
  const shuf = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  return groups.flatMap(shuf).slice(0, limit);
}
export function deckStats(cards) { const s = { total: cards.length, new: 0, easy: 0, difficult: 0, needs_review: 0 }; cards.forEach((c) => { s[c.rating] = (s[c.rating] ?? 0) + 1; }); return s; }

// Pure validation for model output. Nothing from the model is trusted until it passes here.
export const TYPES = ["multiple_choice", "true_false", "identification", "fill_blank", "matching", "short_answer"];
export const DIFFS = ["easy", "medium", "hard"];
export const norm = (s: string) => String(s).toLowerCase().replace(/[^\p{L}\p{N} ]/gu, " ").replace(/\s+/g, " ").trim();
const s = (v: any) => (typeof v === "string" ? v.trim() : "");

export function validateQuestion(q: any, ctx: { types: string[]; refs: Set<string>; sourceText: string }): string | null {
  if (!q || typeof q !== "object") return "not an object";
  if (!ctx.types.includes(q.type)) return "type not requested";
  const prompt = s(q.prompt);
  const rawRef = s(q.source_ref).replace(/^\[|\]$/g, "").trim();
  const ref = ctx.refs.has(rawRef) ? rawRef : (ctx.refs.size === 1 ? [...ctx.refs][0] : rawRef);
  let answer = s(q.answer);
  if (prompt.length < 10 || prompt.length > 600) return "prompt length";
  if (s(q.explanation).length < 10) return "missing explanation";
  if (!ctx.refs.has(ref)) return "unknown source reference";
  switch (q.type) {
    case "multiple_choice": {
      const c = Array.isArray(q.choices) ? q.choices.map(s) : [];
      if (c.length < 3 || c.length > 5 || c.some((x: string) => !x) || new Set(c.map(norm)).size !== c.length) return "bad choices";
      const letter = answer.match(/^\s*([A-E])(?:[.)]?)\s*$/i);
      if (letter) answer = c[letter[1].toUpperCase().charCodeAt(0) - 65] ?? answer;
      const matched = c.find((choice: string) => norm(choice) === norm(answer));
      if (!matched) return "answer not in choices";
      answer = matched;
      break;
    }
    case "true_false":
      if (/^true$/i.test(answer)) answer = "True";
      else if (/^false$/i.test(answer)) answer = "False";
      else return "bad true/false answer";
      break;
    case "identification": case "fill_blank": case "short_answer":
      if (!answer || answer.length > 200) return "bad answer";
      if (q.type === "fill_blank" && !/_{3,}/.test(prompt)) return "missing blank";
      if (q.type !== "short_answer" && !norm(ctx.sourceText).includes(norm(answer))) return "answer not found in material";
      break;
    case "matching": {
      const p = Array.isArray(q.pairs) ? q.pairs.map((x: any) => ({ left: s(x?.left), right: s(x?.right) })) : [];
      if (p.length < 3 || p.length > 6 || p.some((x: any) => !x.left || !x.right)) return "bad pairs";
      if (new Set(p.map((x: any) => norm(x.left))).size !== p.length || new Set(p.map((x: any) => norm(x.right))).size !== p.length) return "duplicate pairs";
      break;
    }
  }
  return null;
}
export function cleanQuestion(q: any, fallbackDifficulty: string, refs?: Set<string>) {
  const d = s(q.difficulty).toLowerCase();
  let answer = s(q.answer);
  if (q.type === "multiple_choice" && Array.isArray(q.choices)) {
    const letter = answer.match(/^\\s*([A-E])(?:[.)]?)\\s*$/i);
    if (letter) answer = s(q.choices[letter[1].toUpperCase().charCodeAt(0) - 65]) || answer;
    answer = q.choices.map(s).find((choice: string) => norm(choice) === norm(answer)) ?? answer;
  }
  if (q.type === "true_false") answer = /^true$/i.test(answer) ? "True" : /^false$/i.test(answer) ? "False" : answer;
  const rawRef = s(q.source_ref).replace(/^\\[|\\]$/g, "").trim();
  const sourceRef = refs?.has(rawRef) ? rawRef : (refs?.size === 1 ? [...refs][0] : rawRef);
  const out: any = { type: q.type, prompt: s(q.prompt), explanation: s(q.explanation), source_ref: sourceRef, difficulty: DIFFS.includes(d) ? d : fallbackDifficulty, answer };
  if (q.type === "multiple_choice") out.choices = q.choices.map(s);
  if (q.type === "matching") out.pairs = q.pairs.map((x: any) => ({ left: s(x.left), right: s(x.right) }));
  return out;
}
export function parseModelJson(text: string): any[] | null {
  const t = text.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "").trim();
  try {
    const j = JSON.parse(t);
    if (Array.isArray(j)) return j;
    if (Array.isArray(j?.questions)) return j.questions;
  } catch { /* fall through */ }
  return null;
}
// Keeps the first of any questions whose normalized prompts match.
export function dedupe(qs: any[], seen = new Set<string>(), key: (q: any) => string = (q) => q.prompt): any[] {
  return qs.filter((q) => { const k = norm(key(q)); if (seen.has(k)) return false; seen.add(k); return true; });
}
export function validateCard(c: any, ctx: { refs: Set<string> }): string | null {
  if (!c || typeof c !== "object") return "not an object";
  const f = s(c.front), b = s(c.back);
  if (f.length < 5 || f.length > 300) return "front length";
  if (b.length < 2 || b.length > 800) return "back length";
  if (norm(f) === norm(b)) return "front equals back";
  if (!ctx.refs.has(s(c.source_ref))) return "unknown source reference";
  return null;
}
export const cleanCard = (c: any) => ({ front: s(c.front), back: s(c.back), source_ref: s(c.source_ref) });

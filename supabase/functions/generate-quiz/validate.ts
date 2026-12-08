// Tolerant normalization for common free-model formatting variations.
export const TYPES = ["multiple_choice", "true_false", "identification", "fill_blank", "matching", "short_answer"];
export const DIFFS = ["easy", "medium", "hard"];
export const norm = (v: string) => String(v ?? "").toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N} ]/gu, " ").replace(/\s+/g, " ").trim();
const s = (v: any) => (typeof v === "string" || typeof v === "number" ? String(v).trim() : "");
const canonicalType = (v: any) => {
  const t = norm(s(v)).replace(/ /g, "_");
  const aliases: Record<string, string> = {
    mcq: "multiple_choice", multiple_choice_question: "multiple_choice", multiple_choice: "multiple_choice",
    true_false_question: "true_false", true_or_false: "true_false", true_false: "true_false",
    fill_in_the_blank: "fill_blank", fill_in_the_blanks: "fill_blank", fill_in_blank: "fill_blank",
    identification_question: "identification", matching_type: "matching", matching_type_question: "matching",
    short_answer_question: "short_answer",
  };
  return aliases[t] ?? t;
};
const cleanRef = (v: any) => s(v).replace(/^\[\s*/, "").replace(/\s*\]$/, "").trim();

export function normalizeQuestion(q: any) {
  if (!q || typeof q !== "object" || Array.isArray(q)) return q;
  const type = canonicalType(q.type ?? q.question_type ?? q.kind);
  const choices = q.choices ?? q.options ?? q.distractors;
  let answer = q.answer ?? q.correct_answer ?? q.correctAnswer ?? q.key ?? "";
  if (typeof answer === "object" && answer !== null) answer = answer.text ?? answer.value ?? answer.option ?? "";
  const pairs = q.pairs ?? q.matching_pairs ?? q.matches;
  return {
    ...q, type,
    prompt: q.prompt ?? q.question ?? q.text ?? q.statement ?? "",
    answer,
    explanation: q.explanation ?? q.rationale ?? q.solution ?? "",
    source_ref: cleanRef(q.source_ref ?? q.source ?? q.reference ?? q.section_ref ?? ""),
    choices: Array.isArray(choices) ? choices.map((x: any) => typeof x === "object" && x !== null ? s(x.text ?? x.value ?? x.option) : s(x)) : choices,
    pairs: Array.isArray(pairs) ? pairs.map((x: any) => ({
      left: s(x?.left ?? x?.term ?? x?.item ?? x?.[0]),
      right: s(x?.right ?? x?.match ?? x?.definition ?? x?.[1]),
    })) : pairs,
  };
}
function answerAppears(answer: string, material: string) {
  const a = norm(answer), m = norm(material);
  if (!a || !m) return false;
  if (m.includes(a)) return true;
  const words = a.split(" ").filter(w => w.length > 2);
  if (words.length < 2) return false;
  const found = words.filter(w => m.includes(w)).length;
  return found / words.length >= 0.85;
}

export function validateQuestion(raw: any, ctx: { types: string[]; refs: Set<string>; sourceText: string }): string | null {
  const q = normalizeQuestion(raw);
  if (!q || typeof q !== "object") return "not an object";
  if (!ctx.types.includes(q.type)) return "type not requested";
  const prompt = s(q.prompt), answer = s(q.answer);
  if (prompt.length < 10 || prompt.length > 1000) return "prompt length";
  if (s(q.explanation).length > 1000) return "explanation too long";
  if (ctx.refs.size && q.source_ref && !ctx.refs.has(cleanRef(q.source_ref))) return "unknown source reference";
  if (ctx.refs.size > 1 && !q.source_ref) return "missing source reference";
  switch (q.type) {
    case "multiple_choice": {
      const c = Array.isArray(q.choices) ? q.choices.map(s) : [];
      if (c.length < 3 || c.length > 6 || c.some((x: string) => !x) || new Set(c.map(norm)).size !== c.length) return "bad choices";
      const letter = answer.match(/^\s*([A-F])(?:[.)]?)\s*$/i);
      const resolved = letter ? c[letter[1].toUpperCase().charCodeAt(0) - 65] ?? answer : answer;
      if (!c.some((choice: string) => norm(choice) === norm(resolved))) return "answer not in choices";
      break;
    }
    case "true_false":
      if (!/^(true|false)$/i.test(answer)) return "bad true/false answer";
      break;
    case "identification": case "fill_blank": case "short_answer":
      if (!answer || answer.length > 300) return "bad answer";
      if (q.type === "fill_blank" && !/_{3,}/.test(prompt)) return "missing blank";
      if (q.type !== "short_answer" && !answerAppears(answer, ctx.sourceText)) return "answer not found in material";
      break;
    case "matching": {
      const p = Array.isArray(q.pairs) ? q.pairs : [];
      if (p.length < 3 || p.length > 8 || p.some((x: any) => !s(x.left) || !s(x.right))) return "bad pairs";
      if (new Set(p.map((x: any) => norm(x.left))).size !== p.length || new Set(p.map((x: any) => norm(x.right))).size !== p.length) return "duplicate pairs";
      break;
    }
  }
  return null;
}
export function cleanQuestion(raw: any, fallbackDifficulty: string, refs?: Set<string>) {
  const q = normalizeQuestion(raw);
  const d = s(q.difficulty).toLowerCase();
  let answer = s(q.answer);
  if (q.type === "multiple_choice" && Array.isArray(q.choices)) {
    const letter = answer.match(/^\s*([A-F])(?:[.)]?)\s*$/i);
    if (letter) answer = s(q.choices[letter[1].toUpperCase().charCodeAt(0) - 65]) || answer;
    answer = q.choices.map(s).find((choice: string) => norm(choice) === norm(answer)) ?? answer;
  }
  if (q.type === "true_false") answer = /^true$/i.test(answer) ? "True" : "False";
  const rawRef = cleanRef(q.source_ref);
  const sourceRef = refs?.has(rawRef) ? rawRef : (refs?.size === 1 ? [...refs][0] : rawRef);
  const explanation = s(q.explanation) || `The correct answer is ${answer}.`;
  const out: any = { type: q.type, prompt: s(q.prompt), explanation, source_ref: sourceRef, difficulty: DIFFS.includes(d) ? d : fallbackDifficulty, answer };
  if (q.type === "multiple_choice") out.choices = q.choices.map(s);
  if (q.type === "matching") { out.pairs = q.pairs; out.answer = "see pairs"; }
  return out;
}
export function parseModelJson(text: string): any[] | null {
  if (typeof text !== "string" || !text.trim()) return null;
  const cleaned = text.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "").trim();
  const candidates = [cleaned];
  const firstArray = cleaned.indexOf("[");
  const lastArray = cleaned.lastIndexOf("]");
  if (firstArray >= 0 && lastArray > firstArray) candidates.push(cleaned.slice(firstArray, lastArray + 1));
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (Array.isArray(parsed)) return parsed;
      for (const key of ["questions", "items", "results", "data"]) if (Array.isArray(parsed?.[key])) return parsed[key];
    } catch { /* try next candidate */ }
  }
  return null;
}
export function dedupe(qs: any[], seen = new Set<string>(), key: (q: any) => string = (q) => q.prompt): any[] {
  return qs.filter((q) => { const k = norm(key(q)); if (seen.has(k)) return false; seen.add(k); return true; });
}
export function validateCard(c: any, ctx: { refs: Set<string> }): string | null {
  if (!c || typeof c !== "object") return "not an object";
  const f = s(c.front ?? c.question ?? c.term), b = s(c.back ?? c.answer ?? c.definition);
  if (f.length < 3 || f.length > 500) return "front length";
  if (b.length < 2 || b.length > 1200) return "back length";
  if (norm(f) === norm(b)) return "front equals back";
  const ref = cleanRef(c.source_ref ?? c.source ?? c.reference ?? "");
  if (ctx.refs.size > 1 && !ctx.refs.has(ref)) return "unknown source reference";
  return null;
}
export const cleanCard = (c: any) => ({ front: s(c.front ?? c.question ?? c.term), back: s(c.back ?? c.answer ?? c.definition), source_ref: cleanRef(c.source_ref ?? c.source ?? c.reference ?? "") });

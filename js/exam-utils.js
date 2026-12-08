// Pure exam helpers (no browser or CDN imports) so the timer, answer building and autosave queue can be unit-tested.
export const fmtClock = (sec) => { sec = Math.max(0, Math.floor(sec)); const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60; return `${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${String(s).padStart(2, "0")}`; };
export const clockOffset = (serverNowIso, clientNowMs = Date.now()) => Date.parse(serverNowIso) - clientNowMs;
export const remainingSeconds = (deadlineIso, offsetMs, nowMs = Date.now()) => (deadlineIso == null ? null : Math.max(0, Math.ceil((Date.parse(deadlineIso) - (nowMs + offsetMs)) / 1000)));
export function buildAnswer(type, raw) {
  if (type === "multiple_choice") return raw ? { choice: String(raw) } : {};
  if (type === "true_false") return raw === "True" || raw === "False" ? { value: raw } : {};
  if (type === "matching") { const pairs = Object.fromEntries(Object.entries(raw ?? {}).filter(([, v]) => String(v).trim() !== "")); return Object.keys(pairs).length ? { pairs } : {}; }
  return String(raw ?? "").trim() ? { text: String(raw) } : {};
}
export function isAnswered(a) {
  if (!a || typeof a !== "object") return false;
  if (a.choice || a.value) return true;
  if (typeof a.text === "string") return a.text.trim() !== "";
  if (a.pairs) return Object.values(a.pairs).some((v) => String(v).trim() !== "");
  return false;
}
export const tally = (qs) => ({ total: qs.length, answered: qs.filter((q) => isAnswered(q.answer)).length, marked: qs.filter((q) => q.marked).length });
const MESSAGES = { attempt_limit_reached: "You have used all attempts for this assessment.", not_enough_questions: "Your question bank no longer has enough matching questions for this pool.", assessment_empty: "This assessment has no questions.", assessment_not_found: "That assessment no longer exists.", attempt_not_found: "That attempt was not found.", attempt_closed: "This attempt has already been submitted.", time_expired: "Time is up. Your answers were submitted.", not_authenticated: "Your session ended. Sign in again.", already_checked: "That question was already checked.", no_answer: "Answer the question before checking it.", not_practice: "Checking answers is only available in practice mode.", no_mistakes: "No open mistakes to retry in this selection.", card_not_found: "That flashcard no longer exists.", bad_rating: "Choose easy, difficult or needs review." };
export const errorMessage = (m) => MESSAGES[m] ?? m ?? "Something went wrong.";
export const FATAL = new Set(["attempt_closed", "attempt_not_found", "not_authenticated", "time_expired", "bad_question"]);
export const IGNORABLE = new Set(["already_checked", "bad_answer"]);
// Debounced, ordered, retrying autosave. The latest value per key wins; failures retry until they succeed or the server says the attempt is over.
export class SaveQueue {
  constructor(saveFn, { delay = 500, retryMs = 3000, onState = () => {} } = {}) {
    Object.assign(this, { saveFn, delay, retryMs, onState }); this.pending = new Map(); this.timer = null; this.retryTimer = null; this.chain = Promise.resolve(); this.dead = false;
  }
  set(key, partial) {
    if (this.dead) return;
    this.pending.set(key, { ...(this.pending.get(key) ?? {}), ...partial }); this.onState("dirty");
    clearTimeout(this.timer); this.timer = setTimeout(() => this.flush(), this.delay);
  }
  flush() { clearTimeout(this.timer); clearTimeout(this.retryTimer); this.chain = this.chain.then(() => this._run()); return this.chain; }
  async _run() {
    if (this.dead) return false;
    if (!this.pending.size) return true;
    this.onState("saving");
    for (const [key, payload] of [...this.pending]) {
      try { await this.saveFn(key, payload); if (this.pending.get(key) === payload) this.pending.delete(key); }
      catch (e) {
        if (e?.fatal) { this.dead = true; this.pending.clear(); this.onState("fatal", e); return false; }
        this.onState("error", e); this.retryTimer = setTimeout(() => this.flush(), this.retryMs); return false;
      }
    }
    if (this.pending.size) return this._run();
    this.onState("saved"); return true;
  }
  get dirty() { return this.pending.size > 0; }
}

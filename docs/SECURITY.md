# Security review (Phase 10)

Checked by reading every migration, the Edge Function and all frontend code, plus `node tests/run.mjs` (sql-audit and imports tests keep these checks from regressing).

## How data is protected
- Every table has row-level security tied to `auth.uid()`. The audit test fails if a table is added without it.
- The browser cannot write attempts, answers, results, AI usage logs or flashcard review logs. These tables only have read policies. Grading, deadlines, shuffling, attempt limits and scoring run in database functions.
- Correct answers are not readable for an attempt until it is submitted (practice mode reveals one answer only after you check that question).
- Internal functions are revoked from every browser role. Public functions are revoked from `anon`, granted to `authenticated`, and pin `search_path`.
- Views use `security_invoker`, so they obey the same policies.
- Storage is a private bucket with per-user folders. Downloads use 2-minute signed links.
- The Gemini key lives only in Edge Function secrets. The function requires a signed-in user, limits requests per 24 hours, only reads the caller's own material, only uses Flash-class models, and validates every question before returning it.
- User text is HTML-escaped wherever it is rendered. No secrets exist in the frontend (checked by test).

## Fixed in this phase (migration 0010)
- Child rows could point at another user's parent (a question option on someone else's question, for example). Policies now require the parent to belong to the same user, and the attempt snapshot also filters options by owner.
- Display names are now length-limited in the database, not just the form.
- Expired timed attempts are now submitted when the dashboard opens, not only when someone touches them.

## Accepted risks and honest limits
- You can read your own question bank, including answers, while an exam is open, because you own it. This is a personal study tool, so exam integrity against yourself is not a goal.
- Short-answer grading is a lenient keyword match. Identification and fill-in-the-blank need a normalized exact match.
- Material sent to Gemini on the free tier goes to Google. Keep sensitive documents out.
- Sign-ups stay open until you turn them off (DEPLOY.md step 1.5). Do this right after creating your account.
- The Content-Security-Policy is report-only until you verify it (DEPLOY.md). Password rules and sign-in rate limits are Supabase's defaults unless you change them.
- None of the SQL has been run against a live database by me. Run the test plan.

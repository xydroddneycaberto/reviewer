# Setup (Phase 1)
1. Create a free Supabase project. Copy Project URL and anon key into `js/config.js`.
2. SQL Editor: run `supabase/migrations/0001_profiles.sql`.
3. Auth > Providers: keep Email on. Disable public sign-ups after creating your own account (single user).
4. Auth > URL Configuration: add your Cloudflare Pages URL and `http://localhost:8788`.
5. Later phases: Storage bucket `materials` (Phase 3); secret `GEMINI_API_KEY` and function `generate-quiz` (Phase 4).
6. Run locally: `npx serve .` or any static server. Deploy: push to GitHub, connect Cloudflare Pages, build command empty, output directory `/`.

# Phase 2
- Run `supabase/migrations/0002_core_tables.sql` after 0001.
- Auth > URL Configuration: Site URL and redirect URLs must include your deployed URL (password-reset and confirmation links return there).
- Keep "Confirm email" on if you want it; sign-up shows a check-your-email message.

# Phase 3
- Run `supabase/migrations/0003_materials.sql` (creates the private `materials` bucket, 20 MB limit, and per-user folder policies). Check Storage shows the bucket as private.
- Libraries load on demand from jsDelivr: PDF.js 4.4.168, Mammoth 1.8.0, JSZip 3.10.1, Tesseract.js 5.1.1. OCR runs in the browser (English, first 30 text-less PDF pages).

# Phase 4 (AI generation)
1. Run `supabase/migrations/0004_ai_questions.sql`.
2. Create a Gemini key in Google AI Studio on a project with **no billing account**, so paid usage is impossible. Free-tier quotas change; check yours at aistudio.google.com/rate-limit. Study text you generate from is sent to Google, so keep sensitive material out.
3. Deploy (Supabase CLI): `supabase functions deploy generate-quiz`, then `supabase secrets set GEMINI_API_KEY=your-key`. SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided to functions automatically.
4. Optional secrets: `GEMINI_MODELS` (comma list, Flash models only; default `gemini-3.6-flash,gemini-3.5-flash-lite,gemini-3.1-flash-lite`), `AI_DAILY_LIMIT` (default 25 requests per 24 hours), `ALLOWED_ORIGIN` (set to your Cloudflare Pages URL).
5. If a model is retired, update `GEMINI_MODELS` with `supabase secrets set`; no code change needed.

# Phase 5
- Run `supabase/migrations/0005_question_bank.sql`. The question bank loads up to your 1,000 newest questions and filters them in the browser.
- Exact duplicates are blocked by the database. Very similar questions trigger a confirmation before saving.

# Phase 6
- Run `supabase/migrations/0006_assessments.sql`.
- Settings are stored on the assessment. Shuffling, time limits, attempt limits and pool draws are enforced when an attempt starts (Phase 7), on the server, not in the browser.

# Phase 7
- Run `supabase/migrations/0007_attempts.sql`. It adds attempt tables and five RPC functions (`start_attempt`, `get_attempt`, `save_answer`, `check_answer`, `submit_attempt`). The browser has no insert or update access to attempts, answers or scores.
- Attempts survive refreshes and reconnects: the server holds the answers and the deadline. Expired attempts are auto-submitted the next time anything touches them (open it, save to it, or start the assessment again).
- Short-answer questions are graded leniently by keywords (70% of the model answer's key words must appear). Identification and fill-in-the-blank need a normalized exact match.

# Phase 8
- Run `supabase/migrations/0008_results_analytics.sql` after 0007. It replaces `_finalize` so each submission also writes a `results` row, backfills existing submitted attempts, and adds the `attempt_question_results` and `study_progress` views (they respect RLS).
- Weak areas: a subject or topic with 5 or more questions and under 70% correct. Frequently missed: missed 2 or more times. Improvement compares your latest scores with the ones before them (up to 5 each).
- Analytics read your 5,000 most recent graded questions and 200 most recent results.

# Phase 9
- Run `supabase/migrations/0009_review_tools.sql`.
- Redeploy the Edge Function (`supabase functions deploy generate-quiz`): it now also generates flashcards (`output: "flashcards"`), still one request against your daily limit.
- Mistakes: a question is open while its latest graded outcome is wrong or blank, and resolved after a later correct answer. Retries are ordinary graded attempts on a hidden "Mistake review" assessment, so they appear in results and analytics.

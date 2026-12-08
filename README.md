# Reviewer

A personal, free-tier study platform: upload materials, generate and manage questions (AI-assisted), build and take quizzes and exams, review results and mistakes, and study flashcards.

Stack: vanilla JavaScript, Supabase (Postgres, Auth, Storage, Edge Functions), Gemini free tier, Cloudflare Pages.

- `index.html`, `css/`, `js/`: the app (no build step)
- `supabase/migrations/`: ten ordered migrations; `supabase/schema_all.sql` is all of them in one paste
- `supabase/functions/generate-quiz/`: the AI Edge Function
- `tests/`: `node tests/run.mjs` (helper logic, route guards, security audit)
- `docs/DEPLOY.md`, `docs/TEST_PLAN.md`, `docs/SECURITY.md`, `docs/SETUP.md` (per-phase notes)

# Deploying Reviewer (free tier only)

Order matters: database first, then the AI function, then the website.

## 1. Supabase project
1. Create a free project at supabase.com. Note the **Project URL** and the **anon public key** (Settings > API). Never use or share the service-role key.
2. SQL Editor: paste and run `supabase/schema_all.sql` (all ten migrations in order). If it reports an error, send me the message; the editor runs the script as one batch, so fix the line and run it again from the top on a fresh project.
3. Storage: confirm a bucket named `materials` exists and is **private**.
4. Authentication > Providers: Email on, **Confirm email** on. Authentication > URL Configuration: set the Site URL to your Cloudflare URL (step 5) and add it plus `http://localhost:3000` as redirect URLs. You can come back to this after step 5.
5. Create your account in the app, then turn off **Allow new users to sign up** (Authentication > Sign In / Providers). This is what makes it a single-user app.
6. Raise the minimum password length to 10 or more there as well. The app only enforces 8 in the browser.

## 2. AI function (Gemini free tier)
1. Create a key in Google AI Studio on a Google project with **no billing account**, so paid usage is impossible.
2. Install the Supabase CLI, then in the repo folder: `supabase login`, `supabase link --project-ref YOUR_REF`, `supabase functions deploy generate-quiz`.
3. `supabase secrets set GEMINI_API_KEY=your-key ALLOWED_ORIGIN=https://YOUR-SITE.pages.dev AI_DAILY_LIMIT=25`
4. Leave JWT verification on (the default). Optional: `GEMINI_MODELS` is a comma list of Flash models (default `gemini-3.6-flash,gemini-3.5-flash-lite,gemini-3.1-flash-lite`). If Google retires one, change the list and no code changes.
5. Check your real quota at aistudio.google.com. Free-tier numbers change and are not guaranteed.

## 3. Frontend config
Edit `js/config.js`: put in the Project URL and the anon key. These two are public by design. Commit and push to GitHub.

## 4. Cloudflare Pages
1. Workers & Pages > Create > Pages > Connect to Git > pick the `reviewer` repo.
2. Framework preset: None. Build command: leave empty. Build output directory: `/`.
3. Deploy. Copy the `*.pages.dev` URL into Supabase (Site URL and redirects) and into `ALLOWED_ORIGIN` (step 2.3).

## 5. After the first deploy
- Open the site, sign in, and open the browser console. `_headers` ships a Content-Security-Policy in **report-only** mode. If you use every feature (upload a PDF, run OCR, generate questions, take an exam) and the console shows no violations you care about, rename the header from `Content-Security-Policy-Report-Only` to `Content-Security-Policy` to enforce it. PDF.js may log an `unsafe-eval` notice and falls back safely.
- Free-tier limits and inactivity rules change. Before relying on this, check the current Supabase and Cloudflare pricing pages for database size, storage size, and whether idle projects pause.

## Local run
`npx serve .` (or any static server), then open the printed address. Put that address in Supabase's redirect URLs.

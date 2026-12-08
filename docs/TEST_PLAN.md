# Test plan (run top to bottom; stop at the first failure and send me the exact message)

## A. Automated (2 minutes)
`node tests/run.mjs` (Node 22.6 or newer). Expect `0 failed`. It covers the helper logic, route guards, import/route consistency and the SQL/security audit.

## B. Database
1. Run `supabase/schema_all.sql` on a fresh project. Expect no error.
2. Table Editor shows 17 tables. Storage has a private `materials` bucket.
3. Database > Functions lists `start_attempt`, `get_attempt`, `save_answer`, `check_answer`, `submit_attempt`, `review_flashcard`, `start_mistake_review`, `finalize_my_expired`.

## C. Walkthrough (one pass through every feature)
1. **Auth:** sign up, confirm email, sign in, refresh (stay signed in), sign out, forgot password, reset. Settings: change display name and password.
2. **Materials:** upload one each of PDF, DOCX, PPTX, TXT, CSV, PNG, and a scanned PDF. All should reach Ready. Preview text, download, rename, replace, delete. Try an .exe (rejected) and a 25 MB file (rejected).
3. **AI questions:** deploy the function, generate 5 multiple-choice from a PDF. Edit one, regenerate one, approve three, save. Generate the same again: duplicates are reported.
4. **Question bank:** add one of each type by hand, edit, preview, filter by subject, topic, difficulty, type, source and set, try an exact duplicate (blocked) and a near-duplicate (asks).
5. **Builder:** make one assessment from picked questions and one from a pool, with a 2-minute limit and 2 attempts. Preview before saving.
6. **Exam:** start, answer each type, mark one for review, refresh mid-exam (must resume with answers), turn off Wi-Fi, answer, turn it on (must show "All answers saved"), submit with some unanswered. Check the score by hand.
7. **Timer:** start the timed one, leave it open past 2 minutes. It must auto-submit. Close the tab instead, wait past the limit, open the dashboard: the attempt must show as submitted.
8. **Practice mode:** check an answer: feedback appears and the question locks.
9. **Results and analytics:** history, review each answer (explanation, source), filters, charts, weak areas (needs 5+ questions under 70%), frequently missed (missed twice).
10. **Mistakes:** open the mistake list, retry, answer correctly, confirm those move to Resolved.
11. **Flashcards:** create by hand, generate with AI, save a missed question as a card, study with the keyboard (Space, 1, 2, 3), check the 7-day count.
12. Attempt limit: after 2 attempts, Start must be blocked.

## D. Security spot checks
1. Create a second account (temporarily allow sign-ups). It must see none of the first account's data on any page.
2. During an open exam, in the browser console (replace the two values; the key name is `sb-<project-ref>-auth-token`):
   `const s=JSON.parse(localStorage.getItem("sb-REF-auth-token")); fetch("https://REF.supabase.co/rest/v1/attempt_questions?select=snapshot",{headers:{apikey:"ANON",Authorization:"Bearer "+s.access_token}}).then(r=>r.json()).then(console.log)` — must return `[]`.
3. Same pattern with `PATCH` on `/rest/v1/assessment_attempts` setting `score_percent` to 100: must be rejected or change nothing.
4. Call the function without signing in: expect 401. Use `AI_DAILY_LIMIT=2` temporarily: the third request must be refused.
5. Set a wrong `GEMINI_API_KEY`: the app must show a clear error, and manual question creation must still work.

## E. Accessibility
Keyboard only through sign-in, upload, a full exam and flashcard study. Browser zoom 200%. Phone width. Dark mode. Reduced-motion setting on. A screen reader should announce question labels, the save status, and the 5-minute and 1-minute warnings.

## F. Performance
Lighthouse on the sign-in page and dashboard (the app has no build step and loads PDF, OCR and Word libraries only when needed). Upload a 15 MB PDF and watch memory. OCR a 10-page scan.

## G. Failure injection
Offline during an exam (C6), expired session mid-exam (sign out in another tab, then answer: you should see "Your session ended"), Gemini quota exhausted (message mentions free-tier quota).

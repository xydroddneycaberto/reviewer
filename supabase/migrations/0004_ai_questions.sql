-- Phase 4: question storage extras, answer options, and AI usage logs.
alter table public.questions
  add column if not exists material_id uuid references public.study_materials(id) on delete set null,
  add column if not exists answer_text text,
  add column if not exists prompt_hash text,
  add column if not exists origin text not null default 'manual' check (origin in ('manual','ai'));
create unique index if not exists questions_user_prompt_hash on public.questions(user_id, prompt_hash) where prompt_hash is not null;
create table public.question_options (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  question_id uuid not null references public.questions(id) on delete cascade,
  position int not null, text text not null, is_correct boolean not null default false, match_text text
);
create index on public.question_options(question_id, position);
create index on public.question_options(user_id);
alter table public.question_options enable row level security;
create policy "owner all" on public.question_options for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create table public.ai_usage_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  material_id uuid references public.study_materials(id) on delete set null,
  model text, status text not null default 'started' check (status in ('started','ok','error')),
  error text, requested int, returned int, input_chars int, created_at timestamptz not null default now()
);
create index on public.ai_usage_logs(user_id, created_at desc);
alter table public.ai_usage_logs enable row level security;
-- Read-only for the owner. Only the Edge Function (service role) writes, so limits cannot be bypassed from the browser.
create policy "owner read" on public.ai_usage_logs for select using (user_id = auth.uid());

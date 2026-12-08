-- Phase 2: tables the dashboard counts. Later phases extend them. Everything is owner-scoped by RLS.
create table public.subjects (id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade, name text not null, created_at timestamptz not null default now(), unique (user_id, name));
create table public.topics (id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade, subject_id uuid not null references public.subjects(id) on delete cascade, name text not null, created_at timestamptz not null default now(), unique (subject_id, name));
create table public.study_materials (id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade, subject_id uuid references public.subjects(id) on delete set null, topic_id uuid references public.topics(id) on delete set null, title text not null, file_path text, mime_type text, size_bytes bigint, created_at timestamptz not null default now());
create table public.questions (id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade, subject_id uuid references public.subjects(id) on delete set null, topic_id uuid references public.topics(id) on delete set null, type text not null check (type in ('multiple_choice','true_false','identification','fill_blank','matching','short_answer')), difficulty text not null default 'medium' check (difficulty in ('easy','medium','hard')), prompt text not null, explanation text, source_ref text, created_at timestamptz not null default now());
create table public.assessments (id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade, title text not null, kind text not null check (kind in ('quiz','exam')), created_at timestamptz not null default now());
create table public.assessment_attempts (id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade, assessment_id uuid not null references public.assessments(id) on delete cascade, started_at timestamptz not null default now(), submitted_at timestamptz, score_percent numeric(5,2) check (score_percent between 0 and 100));
create index on public.subjects(user_id); create index on public.topics(user_id); create index on public.study_materials(user_id);
create index on public.questions(user_id); create index on public.assessments(user_id); create index on public.assessment_attempts(user_id, submitted_at desc);
do $$ declare t text; begin
  foreach t in array array['subjects','topics','study_materials','questions','assessments'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "owner all" on public.%I for all using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
  end loop;
end $$;
-- Attempts are read-only for the browser: scores are written only by trusted server code (Phases 7-8).
alter table public.assessment_attempts enable row level security;
create policy "owner read" on public.assessment_attempts for select using (user_id = auth.uid());

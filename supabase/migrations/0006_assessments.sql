-- Phase 6: assessment settings. Questions are linked through assessment_questions (selected) or drawn from pool_filter at attempt time (pool).
alter table public.assessments
  add column description text,
  add column subject_id uuid references public.subjects(id) on delete set null,
  add column topic_id uuid references public.topics(id) on delete set null,
  add column mode text not null default 'practice' check (mode in ('practice','exam')),
  add column source text not null default 'selected' check (source in ('selected','pool')),
  add column pool_filter jsonb not null default '{}'::jsonb,
  add column pool_count int check (pool_count between 1 and 200),
  add column time_limit_minutes int check (time_limit_minutes between 1 and 600),
  add column passing_percent numeric(5,2) not null default 60 check (passing_percent between 1 and 100),
  add column shuffle_questions boolean not null default false,
  add column shuffle_choices boolean not null default false,
  add column max_attempts int check (max_attempts between 1 and 50),
  add column updated_at timestamptz not null default now(),
  add constraint assessments_title_len check (char_length(title) between 1 and 120),
  add constraint assessments_pool_needs_count check (source <> 'pool' or pool_count is not null);
create index if not exists assessments_subject on public.assessments(subject_id);

-- Phase 5: link table so the bank can show usage (Phase 6 fills it), plus indexes for filtering.
create table public.assessment_questions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  assessment_id uuid not null references public.assessments(id) on delete cascade,
  question_id uuid not null references public.questions(id) on delete cascade,
  position int not null default 0,
  unique (assessment_id, question_id)
);
create index on public.assessment_questions(question_id);
create index on public.assessment_questions(user_id);
alter table public.assessment_questions enable row level security;
create policy "owner all" on public.assessment_questions for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create index if not exists questions_user_created on public.questions(user_id, created_at desc);
create index if not exists questions_subject on public.questions(subject_id);
create index if not exists questions_topic on public.questions(topic_id);
create index if not exists questions_material on public.questions(material_id);

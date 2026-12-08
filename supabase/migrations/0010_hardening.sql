-- Phase 10: hardening found during the security review.

-- 1. Child rows must point at parents the same user owns. Before this, a user could attach rows to another user's question,
--    and the attempt snapshot would have picked them up. (Single-user today, but the schema is built to be extended.)
drop policy if exists "owner all" on public.question_options;
create policy "owner all" on public.question_options for all using (user_id = auth.uid())
  with check (user_id = auth.uid() and exists (select 1 from public.questions q where q.id = question_id and q.user_id = auth.uid()));

drop policy if exists "owner all" on public.assessment_questions;
create policy "owner all" on public.assessment_questions for all using (user_id = auth.uid())
  with check (user_id = auth.uid()
    and exists (select 1 from public.assessments a where a.id = assessment_id and a.user_id = auth.uid())
    and exists (select 1 from public.questions q where q.id = question_id and q.user_id = auth.uid()));

drop policy if exists "owner all" on public.extracted_content;
create policy "owner all" on public.extracted_content for all using (user_id = auth.uid())
  with check (user_id = auth.uid() and exists (select 1 from public.study_materials m where m.id = material_id and m.user_id = auth.uid()));

-- 2. Defense in depth: the attempt snapshot only reads options that belong to the question's owner.
create or replace function public._snap(p_qid uuid) returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object('type', q.type, 'prompt', q.prompt, 'explanation', q.explanation, 'source_ref', q.source_ref, 'difficulty', q.difficulty,
    'answer_text', q.answer_text, 'subject_id', q.subject_id, 'topic_id', q.topic_id,
    'options', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'text', o.text, 'is_correct', o.is_correct, 'match_text', o.match_text) order by o.position)
                         from public.question_options o where o.question_id = q.id and o.user_id = q.user_id), '[]'::jsonb))
  from public.questions q where q.id = p_qid
$$;

-- 3. Input limit the browser form already enforces, now enforced by the database too.
alter table public.profiles add constraint profiles_display_name_len check (display_name is null or char_length(display_name) <= 60);

-- 4. Submits any of the caller's expired, unfinished attempts. The dashboard calls this so abandoned timed attempts never linger.
create or replace function public.finalize_my_expired() returns int language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); r record; n int := 0;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  for r in select id from public.assessment_attempts where user_id = uid and status = 'in_progress' and deadline_at is not null and now() > deadline_at loop
    perform public._finalize(r.id, true); n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.finalize_my_expired() from public, anon;
grant execute on function public.finalize_my_expired() to authenticated;

-- 5. question_sets from the original spec: each approved AI batch is saved as a named set, and the bank can filter by it.
create table public.question_sets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 160),
  material_id uuid references public.study_materials(id) on delete set null,
  created_at timestamptz not null default now()
);
create index on public.question_sets(user_id);
alter table public.question_sets enable row level security;
create policy "owner all" on public.question_sets for all using (user_id = auth.uid()) with check (user_id = auth.uid());
alter table public.questions add column question_set_id uuid references public.question_sets(id) on delete set null;
create index on public.questions(question_set_id);

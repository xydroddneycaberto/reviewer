-- Phase 8: results table, per-question outcome view and study progress view. Everything is derived from server-graded attempts.
create table public.results (
  attempt_id uuid primary key references public.assessment_attempts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  assessment_id uuid not null references public.assessments(id) on delete cascade,
  score_percent numeric(5,2) not null, passed boolean not null,
  correct_count int not null, incorrect_count int not null, unanswered_count int not null, total_questions int not null,
  time_spent_seconds int not null, auto_submitted boolean not null default false, submitted_at timestamptz not null
);
create index on public.results(user_id, submitted_at desc);
create index on public.results(assessment_id);
alter table public.results enable row level security;
create policy "owner read" on public.results for select using (user_id = auth.uid());   -- read-only for the browser; only _finalize writes
insert into public.results select id, user_id, assessment_id, score_percent, passed, correct_count, incorrect_count, unanswered_count, total_questions, time_spent_seconds, auto_submitted, submitted_at
  from public.assessment_attempts where status = 'submitted' and total_questions is not null on conflict do nothing;

-- Same grading function as Phase 7, now also writing the results row.
create or replace function public._finalize(p_attempt uuid, p_auto boolean) returns void language plpgsql security definer set search_path = public as $$
declare att public.assessment_attempts%rowtype; total int; answered int; correct int; pct numeric; spent int;
begin
  select * into att from public.assessment_attempts where id = p_attempt for update;
  if not found or att.status <> 'in_progress' then return; end if;
  update public.attempt_answers aa set is_correct = public._grade(aq.snapshot, aa.answer)
    from public.attempt_questions aq where aq.id = aa.attempt_question_id and aa.attempt_id = p_attempt;
  select count(*) into total from public.attempt_questions where attempt_id = p_attempt;
  select count(*) filter (where answer is not null and answer <> '{}'::jsonb),
         count(*) filter (where is_correct and answer is not null and answer <> '{}'::jsonb)
    into answered, correct from public.attempt_answers where attempt_id = p_attempt;
  pct := round(correct * 100.0 / greatest(total, 1), 2);
  spent := greatest(0, extract(epoch from (least(now(), coalesce(att.deadline_at, now())) - att.started_at))::int);
  update public.assessment_attempts set status = 'submitted', submitted_at = now(), auto_submitted = p_auto, total_questions = total,
    correct_count = correct, incorrect_count = answered - correct, unanswered_count = total - answered, score_percent = pct,
    passed = pct >= coalesce(att.passing_percent, 60), time_spent_seconds = spent where id = p_attempt;
  insert into public.results (attempt_id, user_id, assessment_id, score_percent, passed, correct_count, incorrect_count, unanswered_count, total_questions, time_spent_seconds, auto_submitted, submitted_at)
    select id, user_id, assessment_id, score_percent, passed, correct_count, incorrect_count, unanswered_count, total_questions, time_spent_seconds, auto_submitted, submitted_at
    from public.assessment_attempts where id = p_attempt on conflict (attempt_id) do nothing;
end $$;

-- One row per question per submitted attempt, with the subject, topic and difficulty frozen at attempt time. security_invoker keeps RLS in force.
create view public.attempt_question_results with (security_invoker = on) as
select aq.id as attempt_question_id, aq.attempt_id, aq.user_id, aq.question_id, aq.position, a.assessment_id, a.submitted_at,
  (aq.snapshot->>'subject_id')::uuid as subject_id, (aq.snapshot->>'topic_id')::uuid as topic_id,
  aq.snapshot->>'difficulty' as difficulty, aq.snapshot->>'type' as type, aq.snapshot->>'prompt' as prompt,
  (aa.answer is not null and aa.answer <> '{}'::jsonb) as answered, coalesce(aa.is_correct, false) as is_correct
from public.attempt_questions aq
join public.assessment_attempts a on a.id = aq.attempt_id and a.status = 'submitted'
left join public.attempt_answers aa on aa.attempt_question_id = aq.id;

create view public.study_progress with (security_invoker = on) as
select user_id, subject_id, topic_id, count(*)::int as questions_total, (count(*) filter (where answered))::int as answered_count,
  (count(*) filter (where is_correct))::int as correct_count, max(submitted_at) as last_studied_at
from public.attempt_question_results group by user_id, subject_id, topic_id;

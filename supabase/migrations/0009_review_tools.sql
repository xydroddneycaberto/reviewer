-- Phase 9: flashcards, review log, hidden "Mistake review" assessments, and the retry function.
alter table public.assessments add column if not exists is_system boolean not null default false;

create table public.flashcards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  subject_id uuid references public.subjects(id) on delete set null,
  topic_id uuid references public.topics(id) on delete set null,
  material_id uuid references public.study_materials(id) on delete set null,
  front text not null check (char_length(front) between 2 and 600),
  back text not null check (char_length(back) between 1 and 1500),
  front_hash text,
  source text not null default 'manual' check (source in ('manual','ai','question')),
  source_ref text,
  rating text not null default 'new' check (rating in ('new','easy','difficult','needs_review')),
  review_count int not null default 0,
  last_reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index flashcards_user_front on public.flashcards(user_id, front_hash) where front_hash is not null;
create index on public.flashcards(user_id, created_at desc);
create index on public.flashcards(subject_id); create index on public.flashcards(topic_id);
alter table public.flashcards enable row level security;
create policy "owner all" on public.flashcards for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create table public.flashcard_reviews (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  flashcard_id uuid not null references public.flashcards(id) on delete cascade,
  rating text not null check (rating in ('easy','difficult','needs_review')),
  reviewed_at timestamptz not null default now()
);
create index on public.flashcard_reviews(user_id, reviewed_at desc);
create index on public.flashcard_reviews(flashcard_id);
alter table public.flashcard_reviews enable row level security;
create policy "owner read" on public.flashcard_reviews for select using (user_id = auth.uid());  -- written only by review_flashcard()

create or replace function public.review_flashcard(p_card uuid, p_rating text) returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  if p_rating not in ('easy', 'difficult', 'needs_review') then raise exception 'bad_rating'; end if;
  update public.flashcards set rating = p_rating, review_count = review_count + 1, last_reviewed_at = now() where id = p_card and user_id = uid;
  if not found then raise exception 'card_not_found'; end if;
  insert into public.flashcard_reviews (user_id, flashcard_id, rating) values (uid, p_card, p_rating);
  return jsonb_build_object('ok', true);
end $$;

-- Builds (or reuses) a hidden practice assessment from the questions whose latest graded outcome was wrong, then starts or resumes an attempt.
-- Retries are ordinary graded attempts, so they feed results, analytics and the "resolved" status automatically.
create or replace function public.start_mistake_review(p_subject uuid default null, p_topic uuid default null, p_limit int default 20) returns uuid language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); sys uuid; ids uuid[]; lim int := greatest(1, least(coalesce(p_limit, 20), 50));
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  select id into sys from public.assessments where user_id = uid and is_system and title = 'Mistake review' limit 1;
  if sys is null then
    insert into public.assessments (user_id, title, kind, mode, source, is_system, shuffle_questions, shuffle_choices, passing_percent)
    values (uid, 'Mistake review', 'quiz', 'practice', 'selected', true, true, true, 70) returning id into sys;
  end if;
  if exists (select 1 from public.assessment_attempts where assessment_id = sys and user_id = uid and status = 'in_progress') then
    return public.start_attempt(sys);   -- resume the open retry
  end if;
  select array_agg(s.qid) into ids from (
    select l.question_id as qid from (
      select distinct on (r.question_id) r.question_id, r.is_correct from public.attempt_question_results r
      where r.user_id = uid and r.question_id is not null order by r.question_id, r.submitted_at desc, r.position) l
    join public.questions q on q.id = l.question_id and q.user_id = uid
    where not l.is_correct and (p_subject is null or q.subject_id = p_subject) and (p_topic is null or q.topic_id = p_topic)
    order by random() limit lim) s;
  if ids is null then raise exception 'no_mistakes'; end if;
  delete from public.assessment_questions where assessment_id = sys;
  insert into public.assessment_questions (user_id, assessment_id, question_id, position) select uid, sys, x, (o - 1)::int from unnest(ids) with ordinality t(x, o);
  return public.start_attempt(sys);
end $$;

revoke all on function public.review_flashcard(uuid, text), public.start_mistake_review(uuid, uuid, int) from public, anon;
grant execute on function public.review_flashcard(uuid, text), public.start_mistake_review(uuid, uuid, int) to authenticated;

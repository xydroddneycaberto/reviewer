-- Reviewer: complete schema (migrations 0001 to 0010 in order). Run once in the Supabase SQL editor on a fresh project.

-- ===== 0001_profiles.sql =====
-- Phase 1: profiles + RLS. Remaining tables arrive with the phase that uses them.
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
create policy "own profile read" on public.profiles for select using (auth.uid() = id);
create policy "own profile update" on public.profiles for update using (auth.uid() = id) with check (auth.uid() = id);
create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin insert into public.profiles(id) values (new.id) on conflict do nothing; return new; end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- ===== 0002_core_tables.sql =====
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

-- ===== 0003_materials.sql =====
-- Phase 3: material metadata, extracted text, and the private Storage bucket.
alter table public.study_materials
  add column if not exists original_name text,
  add column if not exists extract_status text not null default 'pending' check (extract_status in ('pending','done','failed')),
  add column if not exists extract_error text,
  add column if not exists section_count int not null default 0;
create table public.extracted_content (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  material_id uuid not null references public.study_materials(id) on delete cascade,
  position int not null, section_ref text not null, content text not null
);
create index on public.extracted_content(material_id, position);
create index on public.extracted_content(user_id);
alter table public.extracted_content enable row level security;
create policy "owner all" on public.extracted_content for all using (user_id = auth.uid()) with check (user_id = auth.uid());
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('materials','materials',false,20971520,
  array['application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.presentationml.presentation','text/plain','text/csv','image/png','image/jpeg','image/webp'])
on conflict (id) do update set file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
-- Files live under <user id>/..., so each user can only touch their own folder.
create policy "materials own read" on storage.objects for select using (bucket_id = 'materials' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "materials own insert" on storage.objects for insert with check (bucket_id = 'materials' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "materials own update" on storage.objects for update using (bucket_id = 'materials' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "materials own delete" on storage.objects for delete using (bucket_id = 'materials' and (storage.foldername(name))[1] = auth.uid()::text);

-- ===== 0004_ai_questions.sql =====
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

-- ===== 0005_question_bank.sql =====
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

-- ===== 0006_assessments.sql =====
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

-- ===== 0007_attempts.sql =====
-- Phase 7: server-trusted attempts. The browser can only call the five RPC functions at the bottom.
-- It cannot insert or update attempts, answers or scores, and it cannot read correct answers until an attempt is submitted.
alter table public.assessment_attempts
  add column if not exists status text not null default 'in_progress' check (status in ('in_progress','submitted')),
  add column if not exists deadline_at timestamptz,
  add column if not exists mode text,
  add column if not exists passing_percent numeric(5,2),
  add column if not exists auto_submitted boolean not null default false,
  add column if not exists total_questions int,
  add column if not exists correct_count int,
  add column if not exists incorrect_count int,
  add column if not exists unanswered_count int,
  add column if not exists passed boolean,
  add column if not exists time_spent_seconds int;
update public.assessment_attempts set status = 'submitted' where submitted_at is not null;
create unique index if not exists one_open_attempt on public.assessment_attempts(assessment_id, user_id) where status = 'in_progress';

create table public.attempt_questions (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references public.assessment_attempts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  question_id uuid references public.questions(id) on delete set null,
  position int not null,
  snapshot jsonb not null,       -- full question with answers, frozen at start so later edits or deletes never change an attempt
  option_order jsonb,            -- shuffled option ids for multiple choice and the right-hand side of matching
  unique (attempt_id, position)
);
create index on public.attempt_questions(attempt_id);
alter table public.attempt_questions enable row level security;
create policy "owner read after submit" on public.attempt_questions for select
  using (user_id = auth.uid() and exists (select 1 from public.assessment_attempts a where a.id = attempt_id and a.status = 'submitted'));

create table public.attempt_answers (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references public.assessment_attempts(id) on delete cascade,
  attempt_question_id uuid not null unique references public.attempt_questions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  answer jsonb, marked boolean not null default false, checked boolean not null default false,
  is_correct boolean,            -- stays null until the server grades it (practice check or submission)
  answered_at timestamptz not null default now()
);
create index on public.attempt_answers(attempt_id);
alter table public.attempt_answers enable row level security;
create policy "owner read" on public.attempt_answers for select using (user_id = auth.uid());

-- ---------- internal helpers (not callable from the browser) ----------
create or replace function public._norm(t text) returns text language sql immutable set search_path = public as $$
  select btrim(regexp_replace(regexp_replace(lower(coalesce(t, '')), '[^[:alnum:][:space:]]', ' ', 'g'), '\s+', ' ', 'g'))
$$;

create or replace function public._answer_display(s jsonb) returns text language sql immutable set search_path = public as $$
  select case s->>'type'
    when 'multiple_choice' then coalesce((select o->>'text' from jsonb_array_elements(s->'options') o where (o->>'is_correct')::boolean limit 1), '')
    when 'matching' then coalesce((select string_agg((o->>'text') || ' matches ' || coalesce(o->>'match_text', ''), '; ') from jsonb_array_elements(s->'options') o), '')
    else coalesce(s->>'answer_text', '') end
$$;

create or replace function public._grade(q jsonb, a jsonb) returns boolean language plpgsql stable set search_path = public as $$
declare t text := q->>'type'; need text[]; hit int; opt jsonb; allok boolean;
begin
  if a is null or a = '{}'::jsonb then return false; end if;
  if t = 'multiple_choice' then
    return exists (select 1 from jsonb_array_elements(q->'options') o where o->>'id' = a->>'choice' and (o->>'is_correct')::boolean);
  elsif t = 'true_false' then
    return lower(coalesce(a->>'value', '')) = lower(coalesce(q->>'answer_text', '#'));
  elsif t in ('identification', 'fill_blank') then
    return public._norm(a->>'text') <> '' and public._norm(a->>'text') = public._norm(q->>'answer_text');
  elsif t = 'short_answer' then
    -- lenient keyword check: at least 70% of the model answer's key words (3+ letters) must appear in the response
    select array_agg(distinct w) into need from unnest(string_to_array(public._norm(q->>'answer_text'), ' ')) w where length(w) >= 3;
    if need is null then return public._norm(a->>'text') <> '' and public._norm(a->>'text') = public._norm(q->>'answer_text'); end if;
    select count(*) into hit from unnest(need) w where position(w in public._norm(a->>'text')) > 0;
    return hit::numeric / array_length(need, 1) >= 0.7;
  elsif t = 'matching' then
    if jsonb_array_length(q->'options') = 0 then return false; end if;
    allok := true;
    for opt in select * from jsonb_array_elements(q->'options') loop
      if public._norm(opt->>'match_text') = '' or public._norm(a->'pairs'->>(opt->>'id')) is distinct from public._norm(opt->>'match_text') then allok := false; end if;
    end loop;
    return allok;
  end if;
  return false;
end $$;

create or replace function public._snap(p_qid uuid) returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object('type', q.type, 'prompt', q.prompt, 'explanation', q.explanation, 'source_ref', q.source_ref, 'difficulty', q.difficulty,
    'answer_text', q.answer_text, 'subject_id', q.subject_id, 'topic_id', q.topic_id,
    'options', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'text', o.text, 'is_correct', o.is_correct, 'match_text', o.match_text) order by o.position)
                         from public.question_options o where o.question_id = q.id), '[]'::jsonb))
  from public.questions q where q.id = p_qid
$$;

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
end $$;

create or replace function public._question_view(p_aq uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare aq public.attempt_questions%rowtype; aa public.attempt_answers%rowtype; s jsonb; t text; opts jsonb := '[]'::jsonb; rights jsonb := '[]'::jsonb; fb jsonb := null; v_mode text;
begin
  select * into aq from public.attempt_questions where id = p_aq;
  select * into aa from public.attempt_answers where attempt_question_id = p_aq;
  select a.mode into v_mode from public.assessment_attempts a where a.id = aq.attempt_id;
  s := aq.snapshot; t := s->>'type';
  if t = 'multiple_choice' then
    select coalesce(jsonb_agg(jsonb_build_object('id', z.id, 'text', z.txt) order by z.pos), '[]'::jsonb) into opts
    from (select o->>'id' as id, o->>'text' as txt,
            coalesce((select x.ord from jsonb_array_elements_text(aq.option_order) with ordinality x(v, ord) where x.v = o->>'id'), 999) as pos
          from jsonb_array_elements(s->'options') o) z;
  elsif t = 'matching' then
    select coalesce(jsonb_agg(jsonb_build_object('id', o->>'id', 'text', o->>'text') order by ord), '[]'::jsonb) into opts
      from jsonb_array_elements(s->'options') with ordinality t(o, ord);
    select coalesce(jsonb_agg(z.txt order by z.pos), '[]'::jsonb) into rights
    from (select o->>'match_text' as txt,
            coalesce((select x.ord from jsonb_array_elements_text(aq.option_order) with ordinality x(v, ord) where x.v = o->>'id'), 999) as pos
          from jsonb_array_elements(s->'options') o) z;
  end if;
  if v_mode = 'practice' and aa.checked then
    fb := jsonb_build_object('is_correct', aa.is_correct, 'correct_answer', public._answer_display(s), 'explanation', s->>'explanation');
  end if;
  return jsonb_build_object('id', aq.id, 'position', aq.position, 'type', t, 'prompt', s->>'prompt', 'difficulty', s->>'difficulty',
    'options', opts, 'rights', rights, 'answer', aa.answer, 'marked', coalesce(aa.marked, false), 'feedback', fb);
end $$;

-- ---------- public API ----------
create or replace function public.start_attempt(p_assessment_id uuid) returns uuid language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); a public.assessments%rowtype; att uuid; old public.assessment_attempts%rowtype; used int; n int;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  select * into a from public.assessments where id = p_assessment_id and user_id = uid;
  if not found then raise exception 'assessment_not_found'; end if;
  select * into old from public.assessment_attempts where assessment_id = a.id and user_id = uid and status = 'in_progress';
  if found then
    if old.deadline_at is not null and now() > old.deadline_at then perform public._finalize(old.id, true);
    else return old.id; end if;
  end if;
  if a.max_attempts is not null then
    select count(*) into used from public.assessment_attempts where assessment_id = a.id and user_id = uid;
    if used >= a.max_attempts then raise exception 'attempt_limit_reached'; end if;
  end if;
  insert into public.assessment_attempts (user_id, assessment_id, status, deadline_at, mode, passing_percent)
    values (uid, a.id, 'in_progress', case when a.time_limit_minutes is not null then now() + make_interval(mins => a.time_limit_minutes) end, a.mode, a.passing_percent)
    returning id into att;
  if a.source = 'selected' then
    insert into public.attempt_questions (attempt_id, user_id, question_id, position, snapshot)
    select att, uid, src.qid, (row_number() over (order by case when a.shuffle_questions then random() end, src.pos) - 1)::int, public._snap(src.qid)
    from (select q.id as qid, aq.position as pos from public.assessment_questions aq join public.questions q on q.id = aq.question_id
          where aq.assessment_id = a.id and q.user_id = uid) src;
  else
    insert into public.attempt_questions (attempt_id, user_id, question_id, position, snapshot)
    select att, uid, src.qid, (row_number() over (order by case when a.shuffle_questions then random() end, src.created_at) - 1)::int, public._snap(src.qid)
    from (select q.id as qid, q.created_at from public.questions q
          where q.user_id = uid
            and (nullif(a.pool_filter->>'subject_id', '') is null or q.subject_id = (a.pool_filter->>'subject_id')::uuid)
            and (nullif(a.pool_filter->>'topic_id', '') is null or q.topic_id = (a.pool_filter->>'topic_id')::uuid)
            and (coalesce(jsonb_array_length(a.pool_filter->'difficulties'), 0) = 0 or (a.pool_filter->'difficulties') ? q.difficulty)
            and (coalesce(jsonb_array_length(a.pool_filter->'types'), 0) = 0 or (a.pool_filter->'types') ? q.type)
          order by random() limit a.pool_count) src;
  end if;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'assessment_empty'; end if;
  if a.source = 'pool' and n < a.pool_count then raise exception 'not_enough_questions'; end if;
  update public.attempt_questions aq set option_order = (
    select jsonb_agg(o->>'id' order by case when aq.snapshot->>'type' = 'matching' or a.shuffle_choices then random() end, ord)
    from jsonb_array_elements(aq.snapshot->'options') with ordinality x(o, ord))
  where aq.attempt_id = att and aq.snapshot->>'type' in ('multiple_choice', 'matching');
  return att;
end $$;

create or replace function public.get_attempt(p_attempt uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); att public.assessment_attempts%rowtype; v_title text; qs jsonb := '[]'::jsonb;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  select * into att from public.assessment_attempts where id = p_attempt and user_id = uid;
  if not found then raise exception 'attempt_not_found'; end if;
  if att.status = 'in_progress' and att.deadline_at is not null and now() > att.deadline_at then
    perform public._finalize(p_attempt, true);
    select * into att from public.assessment_attempts where id = p_attempt;
  end if;
  select a.title into v_title from public.assessments a where a.id = att.assessment_id;
  if att.status = 'in_progress' then
    select coalesce(jsonb_agg(public._question_view(q.id) order by q.position), '[]'::jsonb) into qs from public.attempt_questions q where q.attempt_id = p_attempt;
  end if;
  return jsonb_build_object('server_now', now(), 'title', v_title, 'attempt', to_jsonb(att), 'questions', qs);
end $$;

create or replace function public.save_answer(p_attempt uuid, p_aq uuid, p_answer jsonb default null, p_marked boolean default null) returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); att public.assessment_attempts%rowtype; chk boolean;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  select * into att from public.assessment_attempts where id = p_attempt and user_id = uid for update;
  if not found then raise exception 'attempt_not_found'; end if;
  if att.status <> 'in_progress' then raise exception 'attempt_closed'; end if;
  if att.deadline_at is not null and now() > att.deadline_at + interval '5 seconds' then
    perform public._finalize(p_attempt, true);
    return jsonb_build_object('ok', false, 'error', 'time_expired');   -- returned, not raised, so the auto-submit is kept
  end if;
  if not exists (select 1 from public.attempt_questions where id = p_aq and attempt_id = p_attempt) then raise exception 'bad_question'; end if;
  if p_answer is not null and (jsonb_typeof(p_answer) <> 'object' or octet_length(p_answer::text) > 4000) then raise exception 'bad_answer'; end if;
  select checked into chk from public.attempt_answers where attempt_question_id = p_aq;
  if coalesce(chk, false) and p_answer is not null then raise exception 'already_checked'; end if;
  insert into public.attempt_answers (attempt_id, attempt_question_id, user_id, answer, marked)
    values (p_attempt, p_aq, uid, p_answer, coalesce(p_marked, false))
  on conflict (attempt_question_id) do update
    set answer = case when p_answer is null then public.attempt_answers.answer else excluded.answer end,
        marked = coalesce(p_marked, public.attempt_answers.marked), answered_at = now();
  return jsonb_build_object('ok', true, 'server_now', now());
end $$;

create or replace function public.check_answer(p_attempt uuid, p_aq uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); att public.assessment_attempts%rowtype; aq public.attempt_questions%rowtype; aa public.attempt_answers%rowtype; ok boolean;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  select * into att from public.assessment_attempts where id = p_attempt and user_id = uid for update;
  if not found then raise exception 'attempt_not_found'; end if;
  if att.status <> 'in_progress' then raise exception 'attempt_closed'; end if;
  if att.deadline_at is not null and now() > att.deadline_at + interval '5 seconds' then
    perform public._finalize(p_attempt, true);
    return jsonb_build_object('ok', false, 'error', 'time_expired');
  end if;
  if att.mode <> 'practice' then raise exception 'not_practice'; end if;
  select * into aq from public.attempt_questions where id = p_aq and attempt_id = p_attempt;
  if not found then raise exception 'bad_question'; end if;
  select * into aa from public.attempt_answers where attempt_question_id = p_aq;
  if aa.id is null or aa.answer is null or aa.answer = '{}'::jsonb then raise exception 'no_answer'; end if;
  ok := public._grade(aq.snapshot, aa.answer);
  update public.attempt_answers set checked = true, is_correct = ok where id = aa.id;
  return jsonb_build_object('ok', true, 'is_correct', ok, 'correct_answer', public._answer_display(aq.snapshot), 'explanation', aq.snapshot->>'explanation');
end $$;

create or replace function public.submit_attempt(p_attempt uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); att public.assessment_attempts%rowtype;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  select * into att from public.assessment_attempts where id = p_attempt and user_id = uid;
  if not found then raise exception 'attempt_not_found'; end if;
  if att.status = 'in_progress' then
    perform public._finalize(p_attempt, att.deadline_at is not null and now() > att.deadline_at);
    select * into att from public.assessment_attempts where id = p_attempt;
  end if;
  return jsonb_build_object('attempt', to_jsonb(att));
end $$;

-- ---------- privileges ----------
revoke all on function public._norm(text), public._answer_display(jsonb), public._grade(jsonb, jsonb), public._snap(uuid),
  public._finalize(uuid, boolean), public._question_view(uuid) from public, anon, authenticated;
revoke all on function public.start_attempt(uuid), public.get_attempt(uuid), public.save_answer(uuid, uuid, jsonb, boolean),
  public.check_answer(uuid, uuid), public.submit_attempt(uuid) from public, anon;
grant execute on function public.start_attempt(uuid), public.get_attempt(uuid), public.save_answer(uuid, uuid, jsonb, boolean),
  public.check_answer(uuid, uuid), public.submit_attempt(uuid) to authenticated;

-- ===== 0008_results_analytics.sql =====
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

-- ===== 0009_review_tools.sql =====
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

-- ===== 0010_hardening.sql =====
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

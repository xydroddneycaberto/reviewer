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

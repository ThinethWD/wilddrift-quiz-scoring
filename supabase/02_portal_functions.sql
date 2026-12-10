-- Run once after the five foundation tables have been created.
begin;

alter table public.quiz_events add column if not exists version integer not null default 1;
alter table public.quiz_events add column if not exists display_token uuid not null default gen_random_uuid();
create unique index if not exists quiz_events_display_token_idx on public.quiz_events(display_token);
alter table public.quiz_adjustments add column if not exists sequence bigint generated always as identity;

create table if not exists public.quiz_audit (
  id bigint generated always as identity primary key,
  event_id uuid not null references public.quiz_events(id) on delete cascade,
  actor_id uuid not null references auth.users(id),
  action text not null,
  payload jsonb not null,
  previous_data jsonb,
  created_at timestamptz not null default now()
);
alter table public.quiz_audit enable row level security;
drop policy if exists "Owners read audit" on public.quiz_audit;
create policy "Owners read audit" on public.quiz_audit for select to authenticated
using (exists (select 1 from public.quiz_events e where e.id = event_id and e.owner_id = auth.uid()));

-- Mutations use one locked transaction and a checked event version.
-- This prevents a stale browser tab from overwriting a newer change.
create or replace function public.change_quiz(
  p_event uuid, p_version integer, p_action text, p_payload jsonb
) returns integer language plpgsql security definer set search_path = '' as $$
declare
  e public.quiz_events;
  item jsonb;
  team uuid;
  number integer;
  old_data jsonb;
  new_version integer;
begin
  select * into e from public.quiz_events where id = p_event for update;
  if not found or e.owner_id is distinct from auth.uid() then
    raise exception 'Quiz access denied.';
  end if;
  if e.version <> p_version then
    raise exception 'This quiz changed in another tab. Refresh and retry.';
  end if;

  if p_action = 'team' then
    team := coalesce(nullif(p_payload->>'id', '')::uuid, gen_random_uuid());
    if exists (select 1 from public.quiz_teams where id = team and event_id <> p_event) then
      raise exception 'Invalid team.';
    end if;
    select to_jsonb(t) into old_data from public.quiz_teams t where t.id = team and t.event_id = p_event;
    insert into public.quiz_teams(id, event_id, name, company_name, participant_names, kahoot_aliases)
    values (team, p_event, trim(p_payload->>'name'), p_payload->>'company_name',
      array(select jsonb_array_elements_text(coalesce(p_payload->'participants', '[]'::jsonb))),
      array(select jsonb_array_elements_text(coalesce(p_payload->'aliases', '[]'::jsonb))))
    on conflict(id) do update set name = excluded.name, company_name = excluded.company_name,
      participant_names = excluded.participant_names, kahoot_aliases = excluded.kahoot_aliases;
    if exists (
      select 1 from public.quiz_teams a join public.quiz_teams b
        on a.event_id = b.event_id and a.id < b.id
      where a.event_id = p_event and
        (array_prepend(a.name, a.kahoot_aliases) && array_prepend(b.name, b.kahoot_aliases))
    ) then raise exception 'A team name or alias already belongs to another team.'; end if;
    if old_data is null then
      update public.quiz_rounds set status = 'needs_review' where event_id = p_event;
    end if;

  elsif p_action = 'round' then
    number := (p_payload->>'round_number')::integer;
    if number is null or number < 1 or number > e.round_count then raise exception 'Invalid round.'; end if;
    if jsonb_array_length(p_payload->'raw_report'->'questions') is distinct from e.questions_per_round then
      raise exception 'The question count does not match this quiz.';
    end if;
    select to_jsonb(r) into old_data from public.quiz_rounds r where r.event_id = p_event and r.round_number = number;
    if old_data is not null and old_data->>'source_sha256' is distinct from p_payload->>'source_sha256'
       and coalesce((p_payload->>'replace')::boolean, false) = false then
      raise exception 'Confirm replacement of the existing round.';
    end if;
    insert into public.quiz_rounds(event_id, round_number, name, status, source_filename, source_sha256,
      raw_report, resolution_data, imported_at)
    values (p_event, number, p_payload->>'name', 'ready', p_payload->>'source_filename', p_payload->>'source_sha256',
      p_payload->'raw_report', p_payload->'resolution_data', now())
    on conflict(event_id, round_number) do update set name = excluded.name, status = 'ready',
      source_filename = excluded.source_filename, source_sha256 = excluded.source_sha256,
      raw_report = excluded.raw_report, resolution_data = excluded.resolution_data,
      imported_at = now(), version = public.quiz_rounds.version + 1;

  elsif p_action = 'adjustment' then
    number := nullif(p_payload->>'round_number', '')::integer;
    if number is not null and not exists (
      select 1 from public.quiz_rounds where event_id = p_event and round_number = number and status = 'ready'
    ) then raise exception 'Review and save this round first.'; end if;
    if p_payload->>'kind' = 'question_override' and
      ((p_payload->>'question_number')::integer > e.questions_per_round) then
      raise exception 'Invalid question.';
    end if;
    insert into public.quiz_adjustments(event_id, team_id, round_number, question_number, kind, points, reason)
    values(p_event, nullif(p_payload->>'team_id', '')::uuid, number,
      nullif(p_payload->>'question_number', '')::integer, p_payload->>'kind',
      (p_payload->>'points')::integer, trim(p_payload->>'reason'));

  elsif p_action = 'undo' then
    select to_jsonb(a) into old_data from public.quiz_adjustments a
      where a.event_id = p_event and a.id = (p_payload->>'id')::uuid and active;
    if old_data is null then raise exception 'This adjustment has already been undone.'; end if;
    update public.quiz_adjustments set active = false where event_id = p_event and id = (p_payload->>'id')::uuid;

  elsif p_action = 'publish' then
    if not exists (select 1 from public.quiz_rounds where event_id = p_event and status = 'ready')
       or exists (select 1 from public.quiz_rounds where event_id = p_event and status <> 'ready') then
      raise exception 'Review all uploaded rounds before publishing.';
    end if;
    if jsonb_typeof(p_payload->'standings') is distinct from 'array' then raise exception 'Invalid standings.'; end if;
    if (select count(*) from jsonb_array_elements(p_payload->'standings')) <>
       (select count(*) from public.quiz_teams where event_id = p_event) then raise exception 'Team count mismatch.'; end if;
    if exists (
      select 1 from public.quiz_teams t where t.event_id = p_event and
      (select count(*) from jsonb_array_elements(p_payload->'standings') s where s->>'teamId' = t.id::text) <> 1
    ) then raise exception 'Team list mismatch.'; end if;
    insert into public.quiz_publications(event_id, standings) values(p_event, p_payload->'standings');
  else
    raise exception 'Unknown quiz action.';
  end if;
  insert into public.quiz_audit(event_id, actor_id, action, payload, previous_data)
    values(p_event, auth.uid(), p_action, p_payload, old_data);
  update public.quiz_events set version = version + 1 where id = p_event returning version into new_version;
  return new_version;
end;
$$;

create or replace function public.read_quiz(p_event uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'event', to_jsonb(e),
    'teams', coalesce((select jsonb_agg(t order by t.created_at, t.id) from public.quiz_teams t where t.event_id = e.id), '[]'::jsonb),
    'rounds', coalesce((select jsonb_agg(r order by r.round_number) from public.quiz_rounds r where r.event_id = e.id), '[]'::jsonb),
    'adjustments', coalesce((select jsonb_agg(a order by a.sequence) from public.quiz_adjustments a where a.event_id = e.id), '[]'::jsonb),
    'publication', (select to_jsonb(p) from public.quiz_publications p where p.event_id = e.id order by p.published_at desc, p.id desc limit 1)
  ) from public.quiz_events e where e.id = p_event;
$$;

-- Only explicitly published fields are returned to the display link.
create or replace function public.get_quiz_display(p_token uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('name', e.name, 'round_count', e.round_count,
    'published_at', p.published_at,
    'standings', (select jsonb_agg(jsonb_build_object(
      'rank', s->'rank', 'name', s->'name', 'scores', s->'scores', 'bonus', s->'bonus', 'total', s->'total'
    ) order by ord) from jsonb_array_elements(p.standings) with ordinality as rows(s, ord)))
  from public.quiz_events e
  join lateral (select * from public.quiz_publications where event_id = e.id order by published_at desc, id desc limit 1) p on true
  where e.display_token = p_token;
$$;

revoke all on function public.change_quiz(uuid, integer, text, jsonb) from public;
revoke all on function public.read_quiz(uuid) from public;
revoke all on function public.get_quiz_display(uuid) from public;
grant execute on function public.change_quiz(uuid, integer, text, jsonb) to authenticated;
grant execute on function public.read_quiz(uuid) to authenticated;
grant execute on function public.get_quiz_display(uuid) to anon, authenticated;
grant usage on schema public to anon, authenticated;

revoke all on public.quiz_events, public.quiz_teams, public.quiz_rounds,
  public.quiz_adjustments, public.quiz_publications, public.quiz_audit from anon;
revoke insert, update, delete on public.quiz_teams, public.quiz_rounds,
  public.quiz_adjustments, public.quiz_publications, public.quiz_audit from authenticated;
revoke update, delete on public.quiz_events from authenticated;
grant select on public.quiz_events, public.quiz_teams, public.quiz_rounds,
  public.quiz_adjustments, public.quiz_publications, public.quiz_audit to authenticated;
grant insert on public.quiz_events to authenticated;

commit;

-- For a fresh project only. Skip this file if the five quiz tables already exist.
begin;
create table public.quiz_events (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null default auth.uid() references auth.users(id),
 name text not null check(length(trim(name))>0), round_count integer not null default 5 check(round_count>0),
 questions_per_round integer not null default 8 check(questions_per_round>0), created_at timestamptz not null default now()
);
create index quiz_events_owner_idx on public.quiz_events(owner_id);
create table public.quiz_teams (
 id uuid primary key default gen_random_uuid(), event_id uuid not null references public.quiz_events(id) on delete cascade,
 name text not null check(length(trim(name))>0), company_name text, participant_names text[] not null default '{}',
 kahoot_aliases text[] not null default '{}', created_at timestamptz not null default now(), unique(event_id,name), unique(event_id,id)
);
create table public.quiz_rounds (
 id uuid primary key default gen_random_uuid(), event_id uuid not null references public.quiz_events(id) on delete cascade,
 round_number integer not null check(round_number>0), name text, status text not null default 'pending' check(status in ('pending','needs_review','ready')),
 source_filename text, source_sha256 text, raw_report jsonb not null default '{}'::jsonb,
 resolution_data jsonb not null default '{}'::jsonb, version integer not null default 1 check(version>0), imported_at timestamptz,
 unique(event_id,round_number),unique(event_id,source_sha256)
);
create table public.quiz_adjustments (
 id uuid primary key default gen_random_uuid(), event_id uuid not null references public.quiz_events(id) on delete cascade,
 team_id uuid, round_number integer, question_number integer, kind text not null check(kind in ('question_override','bonus','penalty')),
 points integer not null, reason text not null check(length(trim(reason))>0), active boolean not null default true, created_at timestamptz not null default now(),
 foreign key(event_id,team_id) references public.quiz_teams(event_id,id),
 foreign key(event_id,round_number) references public.quiz_rounds(event_id,round_number),
 check((kind='question_override' and round_number is not null and question_number is not null and question_number>0 and points>=0)
 or (kind='bonus' and question_number is null and points>0) or (kind='penalty' and question_number is null and points<0))
);
create table public.quiz_publications (
 id uuid primary key default gen_random_uuid(), event_id uuid not null references public.quiz_events(id) on delete cascade,
 standings jsonb not null check(jsonb_typeof(standings)='array'), published_at timestamptz not null default now()
);
create index quiz_adjustments_event_idx on public.quiz_adjustments(event_id);
create index quiz_publications_event_idx on public.quiz_publications(event_id,published_at desc);
alter table public.quiz_events enable row level security;
alter table public.quiz_teams enable row level security;
alter table public.quiz_rounds enable row level security;
alter table public.quiz_adjustments enable row level security;
alter table public.quiz_publications enable row level security;
create policy "Owners manage their quiz events" on public.quiz_events for all to authenticated
using(owner_id=(select auth.uid())) with check(owner_id=(select auth.uid()));
do $$ declare table_name text; begin
 foreach table_name in array array['quiz_teams','quiz_rounds','quiz_adjustments','quiz_publications'] loop
 execute format('create policy "Owners manage related quiz data" on public.%I for all to authenticated using(exists(select 1 from public.quiz_events e where e.id=event_id and e.owner_id=(select auth.uid()))) with check(exists(select 1 from public.quiz_events e where e.id=event_id and e.owner_id=(select auth.uid())))',table_name);
 end loop;
end $$;
grant usage on schema public to authenticated;
grant select,insert,update,delete on public.quiz_events,public.quiz_teams,public.quiz_rounds,public.quiz_adjustments,public.quiz_publications to authenticated;
commit;

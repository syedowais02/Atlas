-- Run in your Supabase project's SQL editor. The backend owns one atomic snapshot.
begin;
create table if not exists public.speaker_atlas_snapshot (
  id integer primary key check (id = 1),
  version uuid not null,
  checkpoint jsonb not null,
  directory jsonb not null
);
alter table public.speaker_atlas_snapshot enable row level security;
revoke all on public.speaker_atlas_snapshot from public, anon, authenticated;
grant select, insert, update on public.speaker_atlas_snapshot to service_role;
commit;

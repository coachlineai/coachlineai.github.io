create table public.creator_live_calls (
  creator_id uuid primary key references public.creator_elevenlabs_voices(creator_id) on delete cascade,
  display_name text not null,
  approved_at timestamptz not null,
  approval_source text not null,
  enabled boolean not null default false,
  agent_id text unique,
  claim uuid,
  claimed_at timestamptz,
  setup_ticket uuid unique,
  ticket_until timestamptz
);
alter table public.creator_live_calls enable row level security;
revoke all on public.creator_live_calls from public, anon, authenticated;
grant select, insert, update, delete on public.creator_live_calls to service_role;

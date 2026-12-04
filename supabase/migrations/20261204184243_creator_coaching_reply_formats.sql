create table public.creator_reply_preferences (
  creator_id uuid primary key references auth.users(id) on delete cascade,
  reply_mode text not null default 'mixed' check (reply_mode in ('mixed','voice_only'))
);
alter table public.creator_reply_preferences enable row level security;
revoke all on public.creator_reply_preferences from public, anon, authenticated;
grant select, insert, update, delete on public.creator_reply_preferences to service_role;

alter table public.coach_preview_sessions add column last_preview_format text
  check (last_preview_format in ('text','voice'));

-- One decision per eligible mixed-mode turn. Phone retries and resumed jobs reuse their decision.
create table public.coach_reply_slots (
  client_id uuid not null references public.coach_client_intake(client_key) on delete cascade,
  event_key text not null,
  position bigint generated always as identity,
  as_voice boolean not null,
  primary key (client_id,event_key)
);
create index coach_reply_latest_slot on public.coach_reply_slots(client_id,position desc);
alter table public.coach_reply_slots enable row level security;
revoke all on public.coach_reply_slots from public,anon,authenticated;
grant select,insert,delete on public.coach_reply_slots to service_role;
grant usage on sequence public.coach_reply_slots_position_seq to service_role;

create function public.reserve_client_reply_voice(client uuid,owner_id uuid,event_key text)
returns text language plpgsql security invoker set search_path='' as $$
declare
  voice text;
  mode text;
  chosen boolean;
begin
  if event_key is null or length(event_key) not between 1 and 250 then return null; end if;
  perform 1 from public.coach_client_intake c where c.client_key=client and c.creator_id=owner_id for update;
  if not found then return null; end if;
  voice:=public.client_elevenlabs_voice(client,owner_id);
  if voice is null then return null; end if;
  select p.reply_mode into mode from public.creator_reply_preferences p where p.creator_id=owner_id;
  if mode='voice_only' then return voice; end if;
  select s.as_voice into chosen from public.coach_reply_slots s where s.client_id=client and s.event_key=$3;
  if not found then
    select not s.as_voice into chosen from public.coach_reply_slots s where s.client_id=client order by s.position desc limit 1;
    chosen:=coalesce(chosen,true);
    insert into public.coach_reply_slots(client_id,event_key,as_voice) values(client,$3,chosen);
  end if;
  return case when chosen then voice end;
end $$;
revoke all on function public.reserve_client_reply_voice(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.reserve_client_reply_voice(uuid,uuid,text) to service_role;

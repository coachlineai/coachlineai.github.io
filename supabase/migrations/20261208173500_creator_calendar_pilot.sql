-- An isolated pilot; never writes coaching jobs or dispatches invites.
create table private.creator_calendar_tokens(
  owner_id uuid primary key references auth.users(id) on delete cascade,
  connection_id uuid not null,
  sealed_refresh text not null,
  saved_at timestamptz not null default now()
);
create table private.creator_calendar_oauth(
  owner_id uuid primary key references auth.users(id) on delete cascade,
  state_hash text not null check(state_hash ~ '^[0-9a-f]{64}$'),
  verifier text not null check(char_length(verifier) between 43 and 128),
  expires_at timestamptz not null default now()+interval '10 minutes'
);
create table private.creator_calendar_pilot_events(
  owner_id uuid not null references auth.users(id) on delete cascade,
  draft_id uuid not null,
  connection_id uuid not null,
  draft jsonb not null,
  google_id text not null check(google_id ~ '^cl[0-9a-f]{48}$'),
  state text not null default 'draft' check(state in ('draft','booked','link_pending','cancelled')),
  meet_url text,
  lease_id uuid,
  leased_at timestamptz,
  created_at timestamptz not null default now(),
  primary key(owner_id,draft_id)
);
alter table private.creator_calendar_tokens enable row level security;
alter table private.creator_calendar_oauth enable row level security;
alter table private.creator_calendar_pilot_events enable row level security;
revoke all on private.creator_calendar_tokens,private.creator_calendar_oauth,private.creator_calendar_pilot_events from public,anon,authenticated;

create function public.creator_calendar_pilot_store(p_owner uuid,p_action text,p_payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  tok private.creator_calendar_tokens;
  flow private.creator_calendar_oauth;
  ev private.creator_calendar_pilot_events;
  eid uuid;
begin
  if not exists(select 1 from public.page_members m join public.creator_pages p on p.id=m.page_id where m.user_id=p_owner)
  then return null; end if;
  if p_action in ('create_draft','claim_draft','disconnect','connect') then
    perform pg_advisory_xact_lock(hashtextextended(p_owner::text,194));
  end if;
  if p_action in ('claim_draft','disconnect','connect') and exists(
    select 1 from private.creator_calendar_pilot_events e where e.owner_id=p_owner
      and e.lease_id is not null and e.leased_at>now()-interval '90 seconds'
  ) then return null; end if;
  if p_action='start' then
    insert into private.creator_calendar_oauth(owner_id,state_hash,verifier)
      values(p_owner,p_payload->>'state_hash',p_payload->>'verifier')
      on conflict(owner_id) do update set state_hash=excluded.state_hash,verifier=excluded.verifier,expires_at=excluded.expires_at;
    return jsonb_build_object('ok',true);
  elsif p_action='consume' then
    delete from private.creator_calendar_oauth where owner_id=p_owner and state_hash=p_payload->>'state_hash'
      and expires_at>now() returning * into flow;
    if not found then return null; end if;
    return jsonb_build_object('verifier',flow.verifier);
  elsif p_action='connect' then
    insert into private.creator_calendar_tokens(owner_id,connection_id,sealed_refresh)
      values(p_owner,(p_payload->>'connection_id')::uuid,p_payload->>'sealed')
      on conflict(owner_id) do update set connection_id=excluded.connection_id,sealed_refresh=excluded.sealed_refresh,saved_at=now();
    return jsonb_build_object('ok',true);
  elsif p_action='disconnect' then
    delete from private.creator_calendar_oauth where owner_id=p_owner;
    delete from private.creator_calendar_tokens where owner_id=p_owner returning * into tok;
    return jsonb_build_object('sealed',tok.sealed_refresh,'connection_id',tok.connection_id);
  end if;
  select * into tok from private.creator_calendar_tokens where owner_id=p_owner;
  if p_action='read_connection' then
    return jsonb_build_object('sealed',tok.sealed_refresh,'connection_id',tok.connection_id);
  end if;
  if tok.owner_id is null then return null; end if;

  eid:=(p_payload->>'id')::uuid;
  if p_action='create_draft' then
    if (select count(*) from private.creator_calendar_pilot_events where owner_id=p_owner and created_at>now()-interval '1 hour')>=10 then return null; end if;
    insert into private.creator_calendar_pilot_events(owner_id,draft_id,connection_id,draft,google_id)
      values(p_owner,eid,tok.connection_id,p_payload->'draft',p_payload->>'google_id');
  elsif p_action='claim_draft' then
    update private.creator_calendar_pilot_events set lease_id=(p_payload->>'lease')::uuid,leased_at=now()
      where owner_id=p_owner and draft_id=eid and connection_id=tok.connection_id
      and (lease_id is null or leased_at<now()-interval '90 seconds');
    if not found then return null; end if;
  elsif p_action='release_draft' then
    update private.creator_calendar_pilot_events set lease_id=null,leased_at=null
      where owner_id=p_owner and draft_id=eid and connection_id=tok.connection_id and lease_id=(p_payload->>'lease')::uuid;
    return jsonb_build_object('ok',true);
  elsif p_action='mark_booking' then
    update private.creator_calendar_pilot_events set state=case when p_payload->>'meet_url' is null then 'link_pending' else 'booked' end,meet_url=p_payload->>'meet_url'
      where owner_id=p_owner and draft_id=eid and connection_id=tok.connection_id and state<>'cancelled' and lease_id=(p_payload->>'lease')::uuid;
    if not found then return null; end if;
  elsif p_action='cancel' then
    update private.creator_calendar_pilot_events set state='cancelled',meet_url=null
      where owner_id=p_owner and draft_id=eid and connection_id=tok.connection_id and lease_id=(p_payload->>'lease')::uuid;
    if not found then return null; end if;
  elsif p_action<>'read_draft' then return null;
  end if;

  select * into ev from private.creator_calendar_pilot_events where owner_id=p_owner and draft_id=eid and connection_id=tok.connection_id;
  if not found then return null; end if;
  return jsonb_build_object('id',eid,'draft',ev.draft,'state',ev.state,'google_id',ev.google_id,'meet_url',ev.meet_url,
    'expired',ev.state='draft' and ev.created_at<now()-interval '30 minutes');
end $$;
revoke all on function public.creator_calendar_pilot_store(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.creator_calendar_pilot_store(uuid,text,jsonb) to service_role;

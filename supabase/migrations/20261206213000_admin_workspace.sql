-- The admin role is assigned only by an Auth administrator.
drop trigger provision_creator on auth.users;
create trigger provision_creator after insert or update of email_confirmed_at, email on auth.users
for each row when (coalesce(new.raw_app_meta_data->>'coachline_role','') <> 'admin')
execute function private.provision_creator();

create table private.admin_bugs (
  fingerprint text primary key,
  title text not null,
  details text not null,
  source text not null,
  severity text not null check (severity in ('Normal','High')),
  occurrences integer not null default 1 check (occurrences > 0),
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  status text not null default 'Open' check (status in ('Open','Investigating','Resolved')),
  read_at timestamptz
);
alter table private.admin_bugs enable row level security;
revoke all on private.admin_bugs from public, anon, authenticated;

create function private.require_workspace_admin() returns void
language plpgsql stable security definer set search_path='' as $$
begin
  if not exists (select from auth.users where id=auth.uid() and raw_app_meta_data->>'coachline_role'='admin') then
    raise exception 'Administrator access required' using errcode='42501';
  end if;
end $$;

create function private.sync_admin_messaging_bugs() returns void
language sql security definer set search_path='' as $$
  insert into private.admin_bugs(fingerprint,title,details,source,severity,occurrences,first_seen,last_seen)
  select 'turn:'||t.creator_id||':'||t.state,
    case t.state when 'generation_failed' then 'AI reply generation failed'
      when 'voice_failed' then 'Voice reply generation failed'
      when 'delivery_unconfirmed' then 'Message delivery unconfirmed' else 'Coach reply failed' end,
    coalesce(p.full_name,'Creator')||' · Recorded by the coaching message handler.',
    'Messaging','High',count(*)::integer,min(t.received_at),max(t.received_at)
  from public.coach_phone_turns t left join public.profiles p on p.id=t.creator_id
  where t.state in ('generation_failed','voice_failed','delivery_unconfirmed','send_failed')
  group by t.creator_id,p.full_name,t.state
  on conflict (fingerprint) do update set last_seen=excluded.last_seen,occurrences=excluded.occurrences,
    read_at=null,status=case when private.admin_bugs.status='Resolved' then 'Open' else private.admin_bugs.status end
  where excluded.last_seen>private.admin_bugs.last_seen;
$$;

create function private.admin_workspace() returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  perform private.require_workspace_admin();
  perform private.sync_admin_messaging_bugs();
  with creators as (
    select distinct p.id,p.full_name,u.last_sign_in_at from private.creator_contact_requests r
    join public.profiles p on p.id=r.creator_id join auth.users u on u.id=p.id
    where r.status='verified'
  ), registrations as (
    select creator_id,phone,min(consent_at) registered from private.client_contact_requests
    where consent_at is not null group by creator_id,phone
    union all select creator_id,phone,completed_at from public.coach_client_intake where completed_at is not null
  ), memberships as (
    select creator_id,phone,min(registered) joined from registrations group by creator_id,phone
  ), events as (
    select a.client_id,a.created_at from public.client_activity a
    where a.kind in ('client','pilot_client','burn','progress','workout_done','checkin_note','meal_log','burn_file','client_status')
  ), clients as (
    select m.phone, c.full_name creator, c.id creator_id, i.first_name name,right(m.phone,4) digits,m.joined,
      case when i.completed_at is null then 'Onboarding' when exists(select from public.coaching_orders o
        where o.creator_id=m.creator_id and o.client_phone=m.phone and o.state='active' and (o.plan='once' or o.paid_through>now()))
        then 'Live access' when exists(select from private.pilot_checkouts b where b.client_id=i.client_key)
        then 'Sandbox' else 'Awaiting checkout' end stage,
      greatest((select max(created_at) from events where client_id=i.client_key),
               (select max(received_at) from public.coach_phone_turns t where t.creator_id=m.creator_id and t.client_phone=m.phone)) activity
    from memberships m join creators c on c.id=m.creator_id
    left join public.coach_client_intake i on i.creator_id=m.creator_id and i.phone=m.phone
  )
  select jsonb_build_object(
    'clients',(select count(distinct phone) from clients),
    'activeClients',(select count(distinct phone) from clients where activity>=now()-interval '7 days'),
    'activeCreators',(select count(*) from creators where last_sign_in_at>=now()-interval '7 days'),
    'roster',coalesce((select jsonb_agg(to_jsonb(c)-'phone'-'creator_id' order by joined desc) from clients c),'[]'),
    'creators',coalesce((select jsonb_agg(jsonb_build_object('name',c.full_name,'lastLogin',c.last_sign_in_at,'clients',
        (select count(*) from clients r where r.creator_id=c.id)) order by c.full_name) from creators c),'[]'),
    'bugs',coalesce((select jsonb_agg(to_jsonb(b) order by b.last_seen desc) from private.admin_bugs b),'[]'),
    'updated',now()) into result;
  return result;
end $$;

create function private.admin_triage(bug text,action text) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform private.require_workspace_admin();
  if action='read_all' then update private.admin_bugs set read_at=now() where read_at is null;
  elsif action in ('read','Open','Investigating','Resolved') then
    update private.admin_bugs set read_at=coalesce(read_at,now()),status=case when action='read' then status else action end where fingerprint=bug;
    if not found then raise exception 'Bug no longer available'; end if;
  else raise exception 'Unknown action'; end if;
end $$;

create function public.admin_workspace() returns jsonb language sql security invoker set search_path='' as $$ select private.admin_workspace() $$;
create function public.admin_triage(bug text,action text) returns void language sql security invoker set search_path='' as $$ select private.admin_triage(bug,action) $$;
revoke all on function private.require_workspace_admin(),private.sync_admin_messaging_bugs(),private.admin_workspace(),private.admin_triage(text,text),public.admin_workspace(),public.admin_triage(text,text) from public,anon,authenticated;
grant execute on function private.admin_workspace(),private.admin_triage(text,text),public.admin_workspace(),public.admin_triage(text,text) to authenticated;

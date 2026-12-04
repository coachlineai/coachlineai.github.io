-- Only the authenticated call transport can start sessions and issue checkout invitations.
create table public.member_call_sessions (
 id uuid primary key default gen_random_uuid(), conversation_id text not null unique,
 client_id uuid not null references public.coach_client_intake(client_key) on delete cascade,
 creator_id uuid not null references public.creator_live_calls(creator_id) on delete cascade,
 started_at timestamptz not null default now(), deadline timestamptz not null,
 ended_at timestamptz
);
create table public.member_call_orders (
 ticket uuid primary key default gen_random_uuid(),
 call_id uuid not null references public.member_call_sessions(id) on delete cascade,
 offered_for timestamptz not null, stripe_session text unique,
 paid_at timestamptz, applied_at timestamptz,
 unique(call_id, offered_for)
);
alter table public.member_call_sessions enable row level security;
alter table public.member_call_orders enable row level security;
revoke all on public.member_call_sessions,public.member_call_orders from public,anon,authenticated;
grant select,insert,update on public.member_call_sessions,public.member_call_orders to service_role;

create function public.credit_member_call(order_ticket uuid, stripe_id text) returns text
language plpgsql security invoker set search_path='' as $$
declare o public.member_call_orders; c public.member_call_sessions;
begin
 select * into strict o from public.member_call_orders where ticket=order_ticket for update;
 if o.stripe_session is distinct from stripe_id then raise exception 'Mismatched checkout'; end if;
 select * into strict c from public.member_call_sessions where id=o.call_id for update;
 if o.paid_at is null then
   update public.member_call_orders set paid_at=now() where ticket=o.ticket;
   if c.ended_at is null and c.deadline>clock_timestamp() then
     update public.member_call_sessions set deadline=deadline+interval '3 minutes' where id=c.id;
     update public.member_call_orders set applied_at=now() where ticket=o.ticket;
     return 'extended';
   end if;
   return 'banked';
 end if;
 return case when o.applied_at is null then 'banked' else 'extended' end;
end $$;
revoke all on function public.credit_member_call(uuid,text) from public,anon,authenticated;
grant execute on function public.credit_member_call(uuid,text) to service_role;

create function public.call_registration(owner_id uuid, sender text) returns text
language sql stable security definer set search_path='' as $$
 select case when exists(select 1 from private.client_contact_requests where creator_id=owner_id and phone=sender and consent_at is not null and bound_at is not null) then 'bound'
 when exists(select 1 from private.client_contact_requests where creator_id=owner_id and phone=sender and consent_at is not null) then 'registered' else 'unknown' end
$$;
revoke all on function public.call_registration(uuid,text) from public,anon,authenticated;
grant execute on function public.call_registration(uuid,text) to service_role;

create function public.start_member_call(cid text, owner_id uuid, member_id uuid) returns public.member_call_sessions
language plpgsql security invoker set search_path='' as $$
declare c public.member_call_sessions; extras int;
begin
 perform 1 from public.coach_client_intake i join public.creator_live_calls v on v.creator_id=i.creator_id
 where i.client_key=member_id and i.creator_id=owner_id and i.completed_at is not null
 and i.coaching_processing_consent_at is not null and not i.coaching_paused
 and i.birth_date <= (current_date-interval '18 years')::date and v.enabled and v.agent_id is not null
 and public.coach_has_paid_access(owner_id,i.phone) for update of i;
 if not found then raise exception 'Membership unavailable'; end if;
 select * into c from public.member_call_sessions where conversation_id=cid;
 if found then
   if c.creator_id<>owner_id or c.client_id<>member_id then raise exception 'Call mismatch'; end if;
   return c;
 end if;
 if exists(select 1 from public.member_call_sessions where client_id=member_id and ended_at is null and deadline>now()) then raise exception 'Call already active'; end if;
 with unused as (update public.member_call_orders o set applied_at=now() from public.member_call_sessions old
   where old.id=o.call_id and old.client_id=member_id and o.paid_at is not null and o.applied_at is null returning 1)
 select count(*) into extras from unused;
 insert into public.member_call_sessions(conversation_id,creator_id,client_id,deadline)
 values(cid,owner_id,member_id,now()+interval '3 minutes'*(1+extras)) returning * into c;
 return c;
end $$;
revoke all on function public.start_member_call(text,uuid,uuid) from public,anon,authenticated;
grant execute on function public.start_member_call(text,uuid,uuid) to service_role;

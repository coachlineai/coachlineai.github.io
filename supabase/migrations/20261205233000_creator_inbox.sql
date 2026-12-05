alter table public.coach_client_intake add column creator_takeover boolean not null default false;

create table private.creator_sends (
  request_id uuid primary key, owner_id uuid not null references auth.users(id) on delete cascade,
  client uuid, message text not null, created_at timestamptz not null default now()
);
revoke all on private.creator_sends from public,anon,authenticated;

create function private.creator_send_eligible(c public.coach_client_intake) returns boolean
language sql stable set search_path='' as $$
select c.completed_at is not null and c.coaching_processing_consent_at is not null and not c.coaching_paused
  and c.birth_date <= current_date - interval '18 years'
  and public.pilot_client_ready(c.creator_id,c.phone)
  and exists(select from public.coaching_orders o where o.creator_id=c.creator_id and o.client_phone=c.phone
    and o.session_id like 'cs\_live\_%' escape '\' and o.state='active' and (o.plan='once' or o.paid_through>now()))
$$;

create function public.creator_inbox(client uuid default null, page_offset int default 0) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if client is null then
  select coalesce(jsonb_agg(to_jsonb(r)),'[]') into result from (
   select c.client_key id,coalesce(nullif(c.first_name,''),'Client') as name,right(c.phone,4) digits,c.creator_takeover manual,
    greatest(c.completed_at,c.issued_at,(select max(a.created_at) from public.client_activity a where a.client_id=c.client_key),
      (select max(t.received_at) from public.coach_phone_turns t where t.creator_id=c.creator_id and t.client_phone=c.phone)) latest
   from public.coach_client_intake c where c.creator_id=auth.uid() order by latest desc nulls last,c.client_key
   limit 50 offset greatest(page_offset,0)) r;
 else
  select jsonb_build_object('manual',c.creator_takeover,'eligible',private.creator_send_eligible(c),'name',coalesce(c.first_name,'Client'),'messages',(
   select coalesce(jsonb_agg(to_jsonb(m) order by m.at,m.sort),'[]') from (
    select * from (
     select a.created_at at,a.kind role,a.body,a.id::text sort from public.client_activity a
      where a.client_id=client and (a.event_key like 'job:%' or a.event_key like 'manual-in:%')
      union all
     select t.received_at, v.role,v.body,t.handle||v.suffix from public.coach_phone_turns t cross join lateral
       (values ('client',t.question,'1'),('coach',case when t.state='accepted' then t.answer end,'2')) v(role,body,suffix)
       where t.creator_id=c.creator_id and t.client_phone=c.phone and nullif(v.body,'') is not null
    ) h order by at desc,sort desc limit 50 offset greatest(page_offset,0)) m))
  into result from public.coach_client_intake c where c.client_key=client and c.creator_id=auth.uid();
 end if;
 return result;
end $$;

create function public.creator_notifications(page_offset int default 0) returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(n)),'[]') from (
  select a.created_at at,c.first_name name,a.kind,a.body,c.client_key client from public.client_activity a
    join public.coach_client_intake c on c.client_key=a.client_id where c.creator_id=auth.uid()
  union all select c.completed_at,c.first_name,'joined','Completed onboarding',c.client_key from public.coach_client_intake c
    where c.creator_id=auth.uid() and c.completed_at is not null
  union all select o.created_at,c.first_name,'payment','Coaching payment · $'||to_char(o.amount_cents/100.0,'FM999990.00'),c.client_key
    from public.coaching_orders o join public.coach_client_intake c on c.creator_id=o.creator_id and c.phone=o.client_phone
    where o.creator_id=auth.uid() and o.state='active' and o.session_id like 'cs\_live\_%' escape '\'
  order by at desc,client,kind limit 50 offset greatest(page_offset,0)) n
$$;

create function public.creator_set_takeover(client uuid, manual boolean) returns void language plpgsql security definer set search_path='' as $$
begin
 update public.coach_client_intake set creator_takeover=manual where client_key=client and creator_id=auth.uid();
 if not found then raise exception 'Conversation unavailable'; end if;
end $$;

create function public.creator_send_count() returns integer language sql stable security definer set search_path='' as $$
 select count(*)::int from public.coach_client_intake c where c.creator_id=auth.uid() and not c.creator_takeover and private.creator_send_eligible(c)
$$;

create function public.creator_queue_message(request uuid, message text, client uuid default null) returns int
language plpgsql security definer set search_path='' as $$
declare queued int; msg text:=trim(message); jobname text:='creator:'||request; previous private.creator_sends;
begin
 if auth.uid() is null or request is null or length(coalesce(msg,'')) not between 1 and 1500 then raise exception 'Enter a message'; end if;
 insert into private.creator_sends(request_id,owner_id,client,message) values(request,auth.uid(),client,msg) on conflict do nothing;
 if not found then
  select * into strict previous from private.creator_sends where request_id=request and owner_id=auth.uid();
  if previous.message<>msg or previous.client is distinct from client then raise exception 'Request already used'; end if;
  return (select count(*)::int from public.coaching_jobs where job_key=jobname);
 end if;
 insert into public.coaching_jobs(client_id,job_key,kind,input,messages)
 select c.client_key,jobname,'creator_message',jsonb_build_object('manual',client is not null),
 jsonb_build_array(jsonb_build_object('kind',case when client is null then 'coach' else 'creator' end,'body',msg))
 from public.coach_client_intake c where c.creator_id=auth.uid() and private.creator_send_eligible(c)
 and ((client is null and not c.creator_takeover) or (client=c.client_key and c.creator_takeover));
 get diagnostics queued=row_count;
 if queued=0 then raise exception 'No eligible recipients'; end if;
 return queued;
end $$;

create function public.creator_send_history() returns jsonb language sql stable security definer set search_path='' as $$
select coalesce(jsonb_agg(to_jsonb(s)),'[]') from (
 select b.message,b.created_at,b.client,count(j.id) total,count(*) filter(where j.state='done' and j.cursor_index>0) sent,
 count(*) filter(where j.state='review') review,count(*) filter(where j.state='skipped') skipped
 from private.creator_sends b left join public.coaching_jobs j on j.job_key='creator:'||b.request_id
 where b.owner_id=auth.uid() group by b.request_id order by b.created_at desc limit 30) s
$$;
revoke all on function public.creator_inbox(uuid,int),public.creator_notifications(int),public.creator_set_takeover(uuid,boolean),public.creator_queue_message(uuid,text,uuid),public.creator_send_count(),public.creator_send_history() from public,anon;
grant execute on function public.creator_inbox(uuid,int),public.creator_notifications(int),public.creator_set_takeover(uuid,boolean),public.creator_queue_message(uuid,text,uuid),public.creator_send_count(),public.creator_send_history() to authenticated;

create function public.creator_delivery_allowed(client uuid, manual boolean) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.coach_client_intake c where c.client_key=client and c.creator_takeover=manual and private.creator_send_eligible(c))
$$;
revoke all on function public.creator_delivery_allowed(uuid,boolean) from public,anon,authenticated;
grant execute on function public.creator_delivery_allowed(uuid,boolean) to service_role;

-- The provider callback stays on the purchased line. Page ownership determines the coach.
create table private.creator_directory_line (
  singleton boolean primary key default true check (singleton),
  phone_line text not null unique
);
insert into private.creator_directory_line(phone_line)
select (select s.phone_line from public.coach_preview_sessions s join private.page_coaching_owners o using(creator_id)
  join public.published_pages p using(page_id) where p.slug='matthias');
create table private.creator_conversations (
  phone text not null, line text not null, page_id uuid references public.creator_pages(id) on delete set null,
  paused boolean not null default false, primary key(phone,line)
);
create table private.creator_route_events (
  phone text not null, line text not null, handle text not null, decision jsonb not null,
  created_at timestamptz not null default now(), menu_claim timestamptz, menu_sent boolean not null default false,
  primary key(phone,line,handle)
);
revoke all on private.creator_directory_line,private.creator_conversations,private.creator_route_events from public,anon,authenticated;
create extension if not exists fuzzystrmatch with schema extensions;

create or replace function private.page_ai_line(page uuid) returns text language sql stable security definer set search_path='' as $$
 select l.phone_line from private.page_coaching_owners o cross join private.creator_directory_line l where o.page_id=page
$$;
create view private.creator_directory as
 select p.page_id,p.slug,o.creator_id,l.phone_line,
   coalesce(nullif(trim(regexp_replace(p.content->>'name','[[:space:]]+',' ','g')),''),p.slug) as name
 from public.published_pages p join private.page_coaching_owners o using(page_id) cross join private.creator_directory_line l;
revoke all on private.creator_directory from public,anon,authenticated;

create function public.page_message_entry(page_slug text) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('line',d.phone_line,'greeting',private.page_hello(d.name,d.slug) ||
  case when exists(select from private.creator_directory other where other.page_id<>d.page_id and
   lower(split_part(other.name,' ',1))=lower(split_part(d.name,' ',1))) then ' (@'||d.slug||')' else '' end)
 from private.creator_directory d where d.slug=page_slug
$$;
revoke all on function public.page_message_entry(text) from public;
grant execute on function public.page_message_entry(text) to anon,authenticated,service_role;

-- Compare only short name replies. An adjacent swap plus one missing letter handles “mahtis”.
create function private.creator_name_near(answer text, name text) returns boolean
language sql immutable set search_path='' as $$
 select case when length(answer) between 4 and 80 and length(name) between 4 and 80 then
   extensions.levenshtein_less_equal(answer,name,1)<=1 or
   (length(answer)>=5 and left(answer,1)=left(name,1) and exists (
     select from generate_series(1,length(answer)-1) i where
     extensions.levenshtein_less_equal(left(answer,i-1)||substr(answer,i+1,1)||substr(answer,i,1)||substr(answer,i+2),name,1)<=1
   )) else false end
$$;
revoke all on function private.creator_name_near(text,text) from public,anon,authenticated;


CREATE OR REPLACE FUNCTION private.assign_client_dedicated_line()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare dedicated text;
begin
 select private.page_ai_line(new.page_id) into dedicated;
 if dedicated is null then return new; end if;
 if new.assigned_line is distinct from dedicated then new.bound_at:=null; end if;
 new.assigned_line:=dedicated;
 new.status:=case when new.bound_at is null then 'pending' else 'verified' end;
 new.next_attempt:='infinity'; new.ticket:=null; new.provider_error:=null;
 if new.bound_at is not null then
   update private.creator_contact_requests set status='verified' where creator_id=new.creator_id and phone=new.phone and assigned_line=dedicated and status='pending';
 end if;
 return new;
end $function$;

CREATE OR REPLACE FUNCTION public.client_registration_greeting(browser_ref uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 with chosen as (
   select r.phone,r.assigned_line,r.page_id,
     coalesce(p.slug,d.slug) as slug,p.page_id is null as is_draft,
     private.page_hello(case when p.page_id is null then d.draft->>'name' else p.content->>'name' end,coalesce(p.slug,d.slug)) as hello
   from private.client_registration_visits v
   join private.client_contact_requests r using(request_id)
   join public.creator_pages d on d.id=r.page_id
   left join public.published_pages p on p.page_id=r.page_id
   where v.ref=browser_ref and r.status in ('pending','verified') and r.assigned_line is not null
     and (p.page_id is not null or (auth.uid()=r.creator_id and
       exists(select from private.page_coaching_owners o where o.page_id=d.id and o.creator_id=r.creator_id) and
       exists(select from private.creator_contact_requests o where o.creator_id=r.creator_id and o.phone=r.phone)))
 )
 select coalesce(public.page_message_entry(c.slug)->>'greeting',case when c.is_draft then c.hello||' (@'||c.slug||')' end,c.hello || case when not exists(
   select from public.coach_preview_sessions s where s.phone_line=c.assigned_line
     and not exists(select from private.shared_messaging_gateway g where g.phone_line=c.assigned_line)
 )
   and (c.is_draft or exists(
     select from private.client_contact_requests r join public.published_pages p using(page_id)
     where r.phone=c.phone and r.assigned_line=c.assigned_line and r.page_id<>c.page_id and r.status in ('pending','verified')
       and lower(rtrim(private.page_hello(p.content->>'name',p.slug),'!?'))=lower(rtrim(c.hello,'!?'))
   )) then ' (@'||c.slug||')' else '' end
  ) from chosen c
$function$;

CREATE OR REPLACE FUNCTION public.accept_direct_coaching_invite(ticket uuid, page_slug text, consent boolean, old_enough boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare i private.direct_coaching_invites; intake public.coach_client_intake;
begin
  if consent is not true or old_enough is not true then raise exception 'Confirm your age and messaging choices'; end if;
  select * into strict i from private.direct_coaching_invites where token=ticket;
  perform pg_advisory_xact_lock(hashtextextended(i.phone,0));
  select d.* into strict i from private.direct_coaching_invites d
    join public.published_pages p using(page_id)
    join private.page_coaching_owners o on o.page_id=p.page_id and o.creator_id=d.creator_id

    where d.token=ticket and p.slug=page_slug and d.expires_at>now()
      and d.phone_line=private.page_ai_line(d.page_id)
      and not exists(select from private.creator_conversations c where c.phone=d.phone and c.line=d.phone_line
                     and (c.paused or c.page_id is distinct from d.page_id))
    for update of d;
  if exists(select from public.coach_client_intake where creator_id=i.creator_id and phone=i.phone and coaching_paused) then
    raise exception 'Messaging paused';
  end if;
  update private.client_contact_requests set bound_at=null where phone=i.phone and assigned_line=i.phone_line and page_id<>i.page_id and bound_at is not null;
  insert into private.client_contact_requests(creator_id,page_id,phone,bound_at,assigned_line)
    values(i.creator_id,i.page_id,i.phone,now(),i.phone_line)
    on conflict(page_id,phone) do update set bound_at=now(),assigned_line=excluded.assigned_line
    where private.client_contact_requests.creator_id=excluded.creator_id;
  if not found then raise exception 'Page owner changed'; end if;
  delete from private.launch_waitlist where creator_id=i.creator_id and phone=i.phone;
  insert into public.coach_client_intake as c (creator_id,phone) values(i.creator_id,i.phone)
    on conflict(creator_id,phone) do update set
      invite=case when c.issued_at<=now()-interval '48 hours' then gen_random_uuid() else c.invite end,
      issued_at=case when c.issued_at<=now()-interval '48 hours' then now() else c.issued_at end
    returning * into intake;
  return intake.invite;
end $function$;

CREATE OR REPLACE FUNCTION public.chat_provider_route(owner_id uuid, client uuid)
 RETURNS TABLE(phone text, line text, since timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select c.phone,s.phone_line,r.bound_at from public.coach_client_intake c
  join public.coach_preview_sessions s on s.creator_id=c.creator_id
  join private.client_contact_requests r on r.creator_id=c.creator_id and r.phone=c.phone
  where c.creator_id=owner_id and c.client_key=client and r.bound_at is not null and r.consent_at is not null
    and r.assigned_line=s.phone_line and not exists(select from private.shared_messaging_gateway g where g.phone_line=s.phone_line)
    and not exists(select from public.coach_preview_sessions other where other.phone_line=s.phone_line and other.creator_id<>owner_id)
    and not exists(select from private.client_contact_requests other where other.assigned_line=s.phone_line and other.phone=c.phone and other.creator_id<>owner_id and other.bound_at>=r.bound_at)
    and not exists(select from private.direct_coaching_invites i where i.phone=c.phone and i.phone_line=s.phone_line and i.creator_id<>owner_id)
    and not exists(select from private.client_contact_requests other where other.phone=c.phone and other.assigned_line=s.phone_line and other.creator_id<>owner_id)
    and not exists(select from private.creator_conversations v where v.phone=c.phone and v.line=s.phone_line and (v.page_id is distinct from r.page_id or v.paused))
  order by r.bound_at desc limit 1
$function$;
create function private.choose_creator(sender text,destination text,greeting text) returns jsonb
language plpgsql set search_path='' as $$
declare
  msg text:=lower(trim(regexp_replace(coalesce(greeting,''),'[[:space:]]+',' ','g')));
  convo private.creator_conversations; page uuid; owner uuid; slug text; name_reply text; options text;
  named boolean; can_choose boolean; matches uuid[]; token uuid;
begin
  select * into convo from private.creator_conversations c where c.phone=sender and c.line=destination;
  if msg in ('stop','stopall','unsubscribe','cancel','end','quit','start','help') then
    if msg='help' then return '{"action":"silent"}'; end if;
    insert into private.creator_conversations as c(phone,line,page_id,paused)
    values(sender,destination,coalesce(convo.page_id,(select r.page_id from private.client_contact_requests r
      where r.phone=sender and r.assigned_line=destination and r.bound_at is not null order by r.bound_at desc limit 1)),msg<>'start')
    on conflict(phone,line) do update set paused=excluded.paused returning * into convo;
    update public.coach_client_intake i set coaching_paused=convo.paused where i.phone=sender and exists (
      select from private.page_coaching_owners o where o.creator_id=i.creator_id and o.page_id=convo.page_id);
    return '{"action":"silent"}';
  end if;
  if convo.paused then return '{"action":"silent"}'; end if;
  -- Import an existing conversation the first time its sender uses the shared router.
  if convo.phone is null then
    select r.page_id into page from private.client_contact_requests r join private.creator_directory d using(page_id,creator_id)
     where r.phone=sender and r.assigned_line=destination and r.bound_at is not null order by r.bound_at desc limit 1;
    if page is null then
      select array_agg(r.page_id) into matches from private.client_contact_requests r join private.creator_directory d using(page_id,creator_id)
       where r.phone=sender and r.assigned_line=destination and r.status in ('pending','verified');
      if cardinality(matches)=1 then page:=matches[1]; end if;
    end if;
  else page:=convo.page_id; end if;
  msg:=rtrim(msg,'!.? ');
  named:=msg ~ '^(whassup|whats up,|what[''’]s up,|ready @)[[:space:]]*[^[:space:]]';
  can_choose:=page is null or named;
  if can_choose then
    name_reply:=regexp_replace(msg,'^(whassup[[:space:]]+|what[''’]?s up,[[:space:]]*|ready[[:space:]]+)','');
    if name_reply ~ '[(]@[a-z0-9-]+[)]$' then name_reply:=substring(name_reply from '[(](@[a-z0-9-]+)[)]$'); end if;
    select array_agg(d.page_id) into matches from private.creator_directory d
     where name_reply in (lower(d.name),lower(split_part(d.name,' ',1)),d.slug,'@'||d.slug);
    if matches is null and name_reply ~ '^[[:alpha:]]{4,80}$' and name_reply not in ('hello','ready','coach','heyy') then
      select array_agg(d.page_id) into matches from private.creator_directory d
       where private.creator_name_near(name_reply,lower(split_part(d.name,' ',1)));
    end if;
    page:=case when cardinality(matches)=1 then matches[1] end;
    if page is null and named and name_reply like '@%' then
      -- Private draft tests require both the owner's registered phone and the exact slug.
      select r.page_id into page from private.client_contact_requests r join public.creator_pages p on p.id=r.page_id
        join private.page_coaching_owners o using(page_id,creator_id)
        join private.creator_contact_requests a on a.creator_id=r.creator_id and a.phone=r.phone
        where r.phone=sender and r.assigned_line=destination and '@'||p.slug=name_reply
          and not exists(select from public.published_pages pub where pub.page_id=r.page_id);
    end if;
  end if;
  select o.creator_id,p.slug into owner,slug from private.page_coaching_owners o join public.creator_pages p on p.id=o.page_id
   where o.page_id=page and (exists(select from private.creator_directory d where d.page_id=page)
    or exists(select from private.creator_contact_requests a join private.client_contact_requests r using(creator_id,phone)
      where a.creator_id=o.creator_id and r.page_id=page and r.phone=sender and r.assigned_line=destination));
  if owner is null then page:=null; end if;
  insert into private.creator_conversations as c(phone,line,page_id) values(sender,destination,page)
   on conflict(phone,line) do update set page_id=excluded.page_id where c.page_id is distinct from excluded.page_id;
  if page is null then
    update private.client_contact_requests r set bound_at=null where r.phone=sender and r.assigned_line=destination and r.bound_at is not null;
    select string_agg('• '||s.name||case when s.duplicates>1 then ' (@'||s.slug||')' else '' end,E'\n' order by lower(s.name),s.slug)
      into options from (select d.*,count(*) over(partition by lower(d.name)) duplicates from private.creator_directory d) s;
    return jsonb_build_object('action','menu','text',case when options is null then 'There are no influencers available on this number yet.'
      else 'What influencer would you like to speak to?'||E'\n'||options end);
  end if;
  update private.client_contact_requests r set bound_at=null where r.phone=sender and r.assigned_line=destination and r.page_id<>page and r.bound_at is not null;
  if exists(select from private.client_contact_requests r where r.phone=sender and r.page_id=page and r.creator_id=owner and r.assigned_line=destination and r.status in ('pending','verified')) then
    update private.client_contact_requests r set bound_at=now() where r.phone=sender and r.page_id=page and r.bound_at is null;
    return jsonb_build_object('action','coach','owner',owner);
  end if;
  insert into public.coach_preview_sessions(creator_id) values(owner) on conflict do nothing;
  insert into public.coach_client_intake(creator_id,phone) values(owner,sender) on conflict do nothing;
  if exists(select from public.coach_client_intake i where i.creator_id=owner and i.phone=sender and i.coaching_paused) then return '{"action":"silent"}'; end if;
  insert into private.direct_coaching_invites as i(creator_id,phone,page_id,phone_line)
    values(owner,sender,page,destination) on conflict(creator_id,phone) do update set
    token=case when i.page_id<>excluded.page_id or i.phone_line<>excluded.phone_line or i.expires_at<=now() then gen_random_uuid() else i.token end,
    page_id=excluded.page_id,phone_line=excluded.phone_line,expires_at=now()+interval '48 hours' returning i.token into token;
  return jsonb_build_object('action','invite','owner',owner,'slug',slug,'token',token);
end $$;
revoke all on function private.choose_creator(text,text,text) from public,anon,authenticated;

create function public.route_creator_message(sender text,destination text,greeting text,inbound_handle text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare e private.creator_route_events;
begin
  if not exists(select from private.creator_directory_line where phone_line=destination) then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended(sender,0));
  select * into e from private.creator_route_events where phone=sender and line=destination and handle=inbound_handle;
  if not found then
    delete from private.creator_route_events where phone=sender and line=destination and created_at<now()-interval '7 days';
    insert into private.creator_route_events(phone,line,handle,decision) values(sender,destination,inbound_handle,private.choose_creator(sender,destination,greeting)) returning * into e;
  elsif exists(select from private.creator_conversations c left join private.page_coaching_owners o using(page_id)
    where c.phone=sender and c.line=destination and (c.paused or o.creator_id is distinct from (e.decision->>'owner')::uuid)) then
    return '{"action":"silent"}';
  end if;
  if e.decision->>'action'='menu' then
    if e.menu_sent then return '{"action":"silent"}'; end if;
    if e.menu_claim>now()-interval '90 seconds' then return '{"action":"busy"}'; end if;
    update private.creator_route_events set menu_claim=now() where phone=sender and line=destination and handle=inbound_handle;
  end if;
  return e.decision;
end $$;
create function public.finish_creator_menu(sender text,destination text,inbound_handle text,accepted boolean) returns void
language sql security definer set search_path='' as $$
 update private.creator_route_events set menu_claim=null,menu_sent=menu_sent or accepted where phone=sender and line=destination and handle=inbound_handle
$$;
revoke all on function public.route_creator_message(text,text,text,text),public.finish_creator_menu(text,text,text,boolean) from public,anon,authenticated;
grant execute on function public.route_creator_message(text,text,text,text),public.finish_creator_menu(text,text,text,boolean) to service_role;
update public.published_pages p set content=content where p.content->>'phone' is distinct from private.page_ai_line(p.page_id);

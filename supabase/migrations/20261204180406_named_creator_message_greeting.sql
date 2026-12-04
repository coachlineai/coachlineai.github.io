-- Use the name the client sees on My Page. Use the page slug if the name is blank.
create function private.page_hello(display_name text, page_slug text) returns text
language sql immutable set search_path='' as $$
 select 'Whassup ' || coalesce(substring(display_name from '[^[:space:]]+'), page_slug)
$$;
revoke all on function private.page_hello(text,text) from public,anon,authenticated;

create or replace function public.client_registration_greeting(browser_ref uuid) returns text
language sql stable security definer set search_path='' as $$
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
 select c.hello || case when not exists(
   select from public.coach_preview_sessions s where s.phone_line=c.assigned_line
     and not exists(select from private.shared_messaging_gateway g where g.phone_line=c.assigned_line)
 )
   and (c.is_draft or exists(
     select from private.client_contact_requests r join public.published_pages p using(page_id)
     where r.phone=c.phone and r.assigned_line=c.assigned_line and r.page_id<>c.page_id and r.status in ('pending','verified')
       and lower(rtrim(private.page_hello(p.content->>'name',p.slug),'!?'))=lower(rtrim(c.hello,'!?'))
   )) then ' (@'||c.slug||')' else '' end
 from chosen c
$$;

create or replace function public.client_message_owner(sender text,destination text,greeting text) returns uuid
language plpgsql security definer set search_path='' as $$
declare target uuid; n int; ambiguous constant uuid := '00000000-0000-0000-0000-000000000000';
begin
 perform pg_advisory_xact_lock(hashtextextended(sender,0));

 -- On a dedicated line, the verified sender and destination identify the creator.
 select s.creator_id into target from public.coach_preview_sessions s
 where s.phone_line=destination and not exists(select from private.shared_messaging_gateway g where g.phone_line=destination);
 if found then
   if not exists(select from private.client_contact_requests r where r.creator_id=target and r.phone=sender and r.assigned_line=destination) then return null; end if;
   if lower(trim(greeting)) not in ('stop','stopall','unsubscribe','cancel','end','quit','start','help') then
     update private.client_contact_requests set bound_at=now() where creator_id=target and phone=sender and assigned_line=destination and bound_at is null;
   end if;
   return target;
 end if;
 -- A draft is routable only for its owner's registered phone and explicit QR greeting.
 select r.creator_id into target from private.client_contact_requests r
 join public.creator_pages p on p.id=r.page_id
 join private.creator_contact_requests owner_contact on owner_contact.creator_id=r.creator_id and owner_contact.phone=r.phone
 join private.page_coaching_owners owner_page on owner_page.page_id=p.id and owner_page.creator_id=r.creator_id
 where r.phone=sender and r.assigned_line=destination and r.status in ('pending','verified')
 and (lower(trim(greeting))='ready @'||p.slug or
      lower(rtrim(trim(greeting),'!?'))=lower(private.page_hello(p.draft->>'name',p.slug)||' (@'||p.slug||')'))
 and not exists(select from public.published_pages pub where pub.page_id=p.id);
 if found then
   update private.client_contact_requests set bound_at=case when creator_id=target then now() else null end where phone=sender and assigned_line=destination;
   return target;
 end if;
 select count(*),(array_agg(r.creator_id))[1] into n,target from private.client_contact_requests r join public.published_pages p using(page_id)
 where r.phone=sender and r.assigned_line=destination and r.status in ('pending','verified')
 and (lower(trim(greeting)) in ('ready','ready @'||p.slug)
      or lower(rtrim(trim(greeting),'!?')) in (
        lower(rtrim(private.page_hello(p.content->>'name',p.slug),'!?')),
        lower(private.page_hello(p.content->>'name',p.slug)||' (@'||p.slug||')'))
      or lower(trim(translate(greeting,'’',''''))) in (lower('what''s up, '||split_part(trim(p.content->>'name'),' ',1)||'?'),lower('what''s up, '||trim(p.content->>'name')||'?'),lower('what''s up, '||trim(p.content->>'name')||' (@'||p.slug||')?')));
 if n=1 then
 update private.client_contact_requests set bound_at=case when creator_id=target then now() else null end where phone=sender and assigned_line=destination;
 return target; end if;
 if n>1 then return ambiguous; end if;
 if not exists(select from private.client_contact_requests where phone=sender and assigned_line=destination) then return null; end if;
 if lower(trim(greeting)) like 'ready @%' or lower(trim(greeting)) like 'what% up, %'
    or lower(trim(greeting)) like 'whassup %' then return ambiguous; end if;
 select creator_id into target from private.client_contact_requests where phone=sender and assigned_line=destination and bound_at is not null limit 1;
 return coalesce(target,ambiguous);
end $$;

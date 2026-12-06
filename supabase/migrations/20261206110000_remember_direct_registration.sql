-- Give a browser that completed the SMS-first consent flow the same
-- messaging-only lookup reference as a browser that registered on My Page.
create function public.accept_direct_coaching_invite_with_visit(
  ticket uuid, page_slug text, consent boolean, old_enough boolean, browser_ref uuid
) returns uuid language plpgsql security definer set search_path='' as $$
declare intake_ticket uuid;
begin
  intake_ticket := public.accept_direct_coaching_invite(ticket,page_slug,consent,old_enough);
  insert into private.client_registration_visits(ref,request_id)
    select browser_ref,r.request_id from private.direct_coaching_invites i
    join private.client_contact_requests r using(creator_id,page_id,phone)
    where i.token=ticket;
  return intake_ticket;
end $$;
revoke all on function public.accept_direct_coaching_invite_with_visit(uuid,text,boolean,boolean,uuid) from public;
grant execute on function public.accept_direct_coaching_invite_with_visit(uuid,text,boolean,boolean,uuid) to anon,authenticated;

create function public.published_dedicated_message_line(page_slug text) returns text
language sql stable security definer set search_path='' as $$
  select s.phone_line from public.published_pages p
  join private.page_coaching_owners o using(page_id)
  join public.coach_preview_sessions s using(creator_id)
  where p.slug=page_slug and s.phone_line=p.content->>'phone'
    and not exists(select from private.shared_messaging_gateway g where g.phone_line=s.phone_line);
$$;
revoke all on function public.published_dedicated_message_line(text) from public;
grant execute on function public.published_dedicated_message_line(text) to anon,authenticated;

create or replace function public.client_message_owner(sender text,destination text,greeting text) returns uuid
language plpgsql security definer set search_path='' as $$
declare target uuid; n int; ambiguous constant uuid := '00000000-0000-0000-0000-000000000000';
begin
 perform pg_advisory_xact_lock(hashtextextended(sender,0));

 -- On a dedicated line, the verified sender and destination identify the creator.
 select s.creator_id into target from public.coach_preview_sessions s
 where s.phone_line=destination and not exists(select from private.shared_messaging_gateway g where g.phone_line=destination);
 if found then
   -- A verified, enrolled client can move from a previous assigned line to this coach's dedicated line.
   if public.pilot_client_ready(target,sender) and public.coach_has_paid_access(target,sender)
      and exists(select from public.coach_client_intake c where c.creator_id=target and c.phone=sender
        and c.completed_at is not null and c.birth_date is not null) then return target; end if;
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

create function public.request_creator_self_test(page_slug text,mobile text,consent boolean,old_enough boolean,browser_ref uuid)
returns void language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); page uuid;
begin
 if not private.active_session() or consent is distinct from true or old_enough is distinct from true or browser_ref is null then raise exception 'Confirm your account and messaging choices'; end if;
 select p.id into strict page from public.creator_pages p join private.page_coaching_owners o on o.page_id=p.id
 where p.slug=page_slug and o.creator_id=me;
 if not exists(select from private.creator_contact_requests c where c.creator_id=me and c.phone=mobile and c.consent_at is not null) then raise exception 'Use your signup mobile number'; end if;
 perform pg_advisory_xact_lock(7026140);
 if not exists(select from private.client_contact_requests where phone=mobile) and (select count(distinct phone) from private.client_contact_requests)>=8 then raise exception 'The eight pilot spots are reserved'; end if;
 insert into private.client_contact_requests(creator_id,page_id,phone) values(me,page,mobile) on conflict(page_id,phone) do nothing;
 insert into private.client_registration_visits(ref,request_id) select browser_ref,r.request_id from private.client_contact_requests r where r.creator_id=me and r.page_id=page and r.phone=mobile on conflict do nothing;
end $$;
revoke all on function public.request_creator_self_test(text,text,boolean,boolean,uuid) from public,anon;
grant execute on function public.request_creator_self_test(text,text,boolean,boolean,uuid) to authenticated;

create or replace function public.client_message_owner(sender text,destination text,greeting text) returns uuid language plpgsql security definer set search_path='' as $$
declare target uuid; n int; ambiguous constant uuid := '00000000-0000-0000-0000-000000000000';
begin
 perform pg_advisory_xact_lock(hashtextextended(sender,0));
 -- A draft is routable only for its owner's registered phone and explicit QR greeting.
 select r.creator_id into target from private.client_contact_requests r
 join public.creator_pages p on p.id=r.page_id
 join private.creator_contact_requests owner_contact on owner_contact.creator_id=r.creator_id and owner_contact.phone=r.phone
 join private.page_coaching_owners owner_page on owner_page.page_id=p.id and owner_page.creator_id=r.creator_id
 where r.phone=sender and r.assigned_line=destination and r.status in ('pending','verified')
 and lower(trim(greeting))='ready @'||p.slug and not exists(select from public.published_pages pub where pub.page_id=p.id);
 if found then
   update private.client_contact_requests set bound_at=case when creator_id=target then now() else null end where phone=sender and assigned_line=destination;
   return target;
 end if;
 select count(*),(array_agg(r.creator_id))[1] into n,target from private.client_contact_requests r join public.published_pages p using(page_id)
 where r.phone=sender and r.assigned_line=destination and r.status in ('pending','verified')
 and (lower(trim(greeting)) in ('ready','ready @'||p.slug) or lower(trim(translate(greeting,'’',''''))) in (lower('what''s up, '||split_part(trim(p.content->>'name'),' ',1)||'?'),lower('what''s up, '||trim(p.content->>'name')||'?'),lower('what''s up, '||trim(p.content->>'name')||' (@'||p.slug||')?')));
 if n=1 then
 update private.client_contact_requests set bound_at=case when creator_id=target then now() else null end where phone=sender and assigned_line=destination;
 return target; end if;
 if n>1 then return ambiguous; end if;
 if not exists(select from private.client_contact_requests where phone=sender and assigned_line=destination) then return null; end if;
 if lower(trim(greeting)) like 'ready @%' or lower(trim(greeting)) like 'what% up, %' then return ambiguous; end if;
 select creator_id into target from private.client_contact_requests where phone=sender and assigned_line=destination and bound_at is not null limit 1;
 return coalesce(target,ambiguous);
end $$;


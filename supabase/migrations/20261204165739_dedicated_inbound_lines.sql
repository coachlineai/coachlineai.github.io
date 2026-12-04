-- The recipient's actual inbound message verifies a dedicated-line membership.
create or replace function private.assign_client_dedicated_line() returns trigger
language plpgsql security definer set search_path='' as $$
declare dedicated text;
begin
 select s.phone_line into dedicated from public.coach_preview_sessions s
 where s.creator_id=new.creator_id and s.phone_line is not null and not exists
 (select from private.shared_messaging_gateway g where g.phone_line=s.phone_line);
 if dedicated is null then return new; end if;
 if new.assigned_line is distinct from dedicated then new.bound_at:=null; end if;
 new.assigned_line:=dedicated;
 new.status:=case when new.bound_at is null then 'pending' else 'verified' end;
 new.next_attempt:='infinity'; new.ticket:=null; new.provider_error:=null;
 if new.bound_at is not null then
   update private.creator_contact_requests set status='verified' where creator_id=new.creator_id and phone=new.phone and assigned_line=dedicated and status='pending';
 end if;
 return new;
end $$;
revoke all on function private.assign_client_dedicated_line() from public,anon,authenticated;
create trigger assign_client_dedicated_line before insert or update of assigned_line,status,bound_at,ticket,next_attempt on private.client_contact_requests for each row execute function private.assign_client_dedicated_line();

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

create function public.creator_dedicated_connection(work_ticket uuid)
returns table(phone_line text, webhook_secret uuid) language sql stable security definer set search_path='' as $$
 select s.phone_line,s.webhook_secret from private.creator_contact_requests r join public.coach_preview_sessions s using(creator_id)
 where r.ticket=work_ticket and r.next_attempt > now() and s.phone_line is not null and not exists
 (select from private.shared_messaging_gateway g where g.phone_line=s.phone_line);
$$;
create function public.finish_dedicated_connection(work_ticket uuid, issue text) returns void language sql security definer set search_path='' as $$
 update private.creator_contact_requests r set ticket=null, provider_error=issue,
 assigned_line=case when issue is null then s.phone_line else r.assigned_line end,
 status=case when issue is not null then r.status when exists (select from private.client_contact_requests c where c.creator_id=r.creator_id and c.phone=r.phone and c.assigned_line=s.phone_line and c.bound_at is not null) then 'verified' else 'pending' end,
 next_attempt=case when issue is null then 'infinity'::timestamptz else now()+interval '5 minutes' end
 from public.coach_preview_sessions s where r.creator_id=s.creator_id and r.ticket=work_ticket;
$$;
revoke all on function public.creator_dedicated_connection(uuid),public.finish_dedicated_connection(uuid,text) from public,anon,authenticated;
grant execute on function public.creator_dedicated_connection(uuid),public.finish_dedicated_connection(uuid,text) to service_role;

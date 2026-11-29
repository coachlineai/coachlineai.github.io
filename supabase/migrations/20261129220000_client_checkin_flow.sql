create or replace function public.client_message_owner(sender text,destination text,greeting text) returns uuid language plpgsql security definer set search_path='' as $$
declare target uuid; n int; ambiguous constant uuid := '00000000-0000-0000-0000-000000000000';
begin
 perform pg_advisory_xact_lock(hashtextextended(sender,0));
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

create or replace function public.client_registration_greeting(browser_ref uuid) returns text
language sql stable security definer set search_path='' as $$
 select case when exists(select from private.client_contact_requests other join public.published_pages pub on pub.page_id=other.page_id
   where other.phone=r.phone and other.page_id<>r.page_id) then 'ready @'||p.slug else 'ready' end
 from private.client_registration_visits v join private.client_contact_requests r using(request_id)
 join public.published_pages p using(page_id) where v.ref=browser_ref
$$;

create function public.onboarding_reply_line(ticket uuid) returns text
language sql stable security definer set search_path='' as $$
 select public.pilot_contact_line(c.creator_id,c.phone) from public.coach_client_intake c
 where c.invite=ticket and c.completed_at is not null and not c.coaching_paused
 and c.issued_at>=now()-interval '48 hours'
$$;
revoke all on function public.onboarding_reply_line(uuid) from public;
grant execute on function public.onboarding_reply_line(uuid) to anon,authenticated;

create or replace function public.coach_photo_set(client uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 with eligible as (
   select c.client_key,case when c.photo_saved_at is null then 'starting' else
    to_char(date_trunc('week', (now() at time zone coalesce(c.routine_zone,'UTC')) + interval '3 days')-interval '3 days','YYYY-MM-DD') end as set_key
   from public.coach_client_intake c where c.client_key=client and c.completed_at is not null and not c.coaching_paused
   and c.photo_consent_at is not null and c.photo_consent_version='progress-photos-v2'
   and c.birth_date<=current_date-interval '18 years' and ((c.coaching_processing_consent_at is not null and private.starter_introduced(client))
       or (c.photo_saved_at is null and exists(select from public.client_activity a
         where a.client_id=client and a.event_key='onboarding-photo-guide' and a.kind='coach')))
 )
 select jsonb_build_object('key',e.set_key,'missing',array(select v from unnest(array['front','back','side']) v
   where not exists(select from public.client_activity a where a.client_id=client and a.photo_set=e.set_key and a.photo_view=v)))
 from eligible e;
$$;

create function public.leave_checkin_feedback(photo_id bigint, note text, request_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare photo public.client_activity;
begin
 if not private.active_session() or request_id is null or nullif(trim(note),'') is null or length(note)>1000 then
   raise exception 'A signed-in trainer and a short feedback note are required';
 end if;
 select a.* into strict photo from public.client_activity a join public.coach_client_intake c on c.client_key=a.client_id
 where a.id=photo_id and a.kind='progress' and a.photo_view is not null and c.creator_id=auth.uid()
 and c.photo_consent_at is not null and not c.coaching_paused;
 insert into public.client_activity(client_id,event_key,kind,body,workout_date)
 values(photo.client_id,'trainer-note:'||photo.id||':'||request_id,'review',
    'Trainer feedback ('||photo.photo_set||', '||photo.photo_view||'): '||trim(note),photo.workout_date)
 on conflict(client_id,event_key) do nothing;
end $$;
revoke all on function public.leave_checkin_feedback(bigint,text,uuid) from public,anon;
grant execute on function public.leave_checkin_feedback(bigint,text,uuid) to authenticated;

create function public.set_initial_routine(ticket uuid, zone text, reminders boolean) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if zone is null or length(zone)>80 or not exists(select from pg_catalog.pg_timezone_names z where z.name=zone) then return false; end if;
 update public.coach_client_intake c set routine_zone=zone,routine_reminders=reminders
 where c.invite=ticket and c.completed_at is not null and c.issued_at>=now()-interval '48 hours'
 and c.routine_zone is null and not c.coaching_paused and reminders is not null;
 return found;
end $$;
revoke all on function public.set_initial_routine(uuid,text,boolean) from public;
grant execute on function public.set_initial_routine(uuid,text,boolean) to anon,authenticated;

create or replace function private.queue_routine_reminders() returns void language sql security definer set search_path='' as $$
 insert into public.coaching_jobs(client_id,job_key,kind,input)
 select c.client_key, 'routine:'||dt::date||':'||slot||case when follow_up then ':followup' else '' end,'reply',
 jsonb_build_object('routine',slot,'day',dt::date,'followup',follow_up,'expires',now()+interval '45 minutes')
 from public.coach_client_intake c
 cross join lateral (select now() at time zone c.routine_zone as dt) t
 join (values (8,'Breakfast'),(12,'Lunch'),(15,'Snack'),(18,'Dinner'),(20,'Workout')) slots(hour,slot)
 on extract(hour from dt) in (hour,hour+1)
 cross join lateral (select extract(hour from dt)=hour+1 as follow_up) f
 where c.routine_reminders and c.coaching_processing_consent_at is not null and not c.coaching_paused
 and c.completed_at is not null and c.photo_saved_at is not null and extract(minute from dt)<15
 and public.coach_has_paid_access(c.creator_id,c.phone)
 on conflict(client_id,job_key) do nothing
$$;

grant execute on function public.intake_photo_notice(uuid) to service_role;

-- A pre-enrollment gallery link only reads this client's starting set.
create table private.start_gallery_access(
 client uuid primary key references public.coach_client_intake(client_key) on delete cascade,
 digest bytea not null unique, expires_at timestamptz not null
);
alter table private.start_gallery_access enable row level security;
revoke all on private.start_gallery_access from public,anon,authenticated;

create function public.issue_start_gallery(client uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare ticket uuid:=gen_random_uuid();
begin
 if not exists(select from public.coach_client_intake c where c.client_key=client and c.completed_at is not null and c.photo_saved_at is not null
 and not c.coaching_paused and c.birth_date<=current_date-interval '18 years' and c.photo_consent_at is not null and c.photo_consent_version='progress-photos-v2') then return null; end if;
 insert into private.start_gallery_access values(client,sha256(convert_to(ticket::text,'UTF8')),now()+interval '48 hours')
 on conflict on constraint start_gallery_access_pkey do update set digest=excluded.digest,expires_at=excluded.expires_at;
 return ticket;
end $$;
revoke all on function public.issue_start_gallery(uuid) from public,anon,authenticated;
grant execute on function public.issue_start_gallery(uuid) to service_role;

create function private.start_gallery_client(ticket uuid) returns uuid language sql stable security definer set search_path='' as $$
 select g.client from private.start_gallery_access g join public.coach_client_intake c on c.client_key=g.client
 where g.digest=sha256(convert_to(ticket::text,'UTF8')) and g.expires_at>now() and not c.coaching_paused and c.birth_date<=current_date-interval '18 years'
 and c.photo_consent_at is not null and c.photo_consent_version='progress-photos-v2'
$$;
revoke all on function private.start_gallery_client(uuid) from public,anon,authenticated;

create function public.start_gallery_entries(ticket uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('events',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'kind',a.kind,'body',a.body,'at',a.created_at,'day',a.workout_date,'photoSet',a.photo_set,'photoView',a.photo_view) order by a.id)
 from public.client_activity a where a.client_id=c and ((a.kind='progress' and a.photo_set='starting' and a.photo_view is not null) or
 (a.kind='review' and a.event_key like 'trainer-note:%' and a.body like 'Trainer feedback (starting,%'))),'[]'::jsonb))
 from private.start_gallery_client(ticket) c where c is not null
$$;
revoke all on function public.start_gallery_entries(uuid) from public;
grant execute on function public.start_gallery_entries(uuid) to anon,authenticated;
create function public.start_gallery_image(ticket uuid,event_id bigint) returns text language sql stable security definer set search_path='' as $$
 select a.asset from public.client_activity a where a.id=event_id and a.client_id=private.start_gallery_client(ticket)
 and a.kind='progress' and a.photo_set='starting' and a.photo_view is not null
$$;
revoke all on function public.start_gallery_image(uuid,bigint) from public,anon,authenticated;
grant execute on function public.start_gallery_image(uuid,bigint) to service_role;

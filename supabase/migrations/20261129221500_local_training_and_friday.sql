create or replace function private.queue_routine_reminders() returns void language sql security definer set search_path='' as $$
 insert into public.coaching_jobs(client_id,job_key,kind,input)
 select c.client_key, 'routine:'||dt::date||':'||slot||case when follow_up then ':followup' else '' end,'reply',
 jsonb_build_object('routine',slot,'day',dt::date,'followup',follow_up,'expires',now()+interval '45 minutes')
 from public.coach_client_intake c
 cross join lateral (select now() at time zone c.routine_zone as dt) t
 join (values (8,'Breakfast'),(9,'Training plan'),(12,'Lunch'),(15,'Snack'),(18,'Dinner'),(20,'Workout')) slots(hour,slot)
 on extract(hour from dt) in (hour,hour+1)
 cross join lateral (select extract(hour from dt)=hour+1 as follow_up) f
 where (slot<>'Training plan' or not follow_up) and c.routine_reminders and c.coaching_processing_consent_at is not null and not c.coaching_paused
 and c.completed_at is not null and c.photo_saved_at is not null and extract(minute from dt)<15
 and public.coach_has_paid_access(c.creator_id,c.phone)
 on conflict(client_id,job_key) do nothing
$$;


create or replace function public.coaching_enqueue_due() returns void language plpgsql set search_path='' as $$
begin
 insert into public.coaching_jobs(client_id,job_key,kind)
 select c.client_key,'starter','starter' from public.coach_client_intake c
 where c.completed_at is not null and not c.coaching_paused and public.coach_has_paid_access(c.creator_id,c.phone)
 and (c.photo_saved_at is not null or c.photo_skipped_at is not null or c.birth_date>current_date-interval '18 years') on conflict do nothing;
 update public.coaching_jobs j set state='expired',lease=null from public.coach_client_intake c
 where j.client_id=c.client_key and j.kind='friday' and j.state='queued'
 and j.job_key<>'friday:'||(now() at time zone coalesce(c.routine_zone,'America/New_York'))::date;
 insert into public.coaching_jobs(client_id,job_key,kind)
 select c.client_key,'friday:'||local_now::date,'friday' from public.coach_client_intake c
 cross join lateral (select coalesce(c.routine_zone,'America/New_York') as zone) tz
 cross join lateral (select now() at time zone tz.zone as local_now) clock
 where extract(isodow from local_now)=5 and local_now::time>=time '10:00'
 and not c.coaching_paused and c.completed_at is not null and (c.completed_at at time zone tz.zone)::date<local_now::date
 and exists(select 1 from public.coaching_jobs s where s.client_id=c.client_key and s.kind='starter' and s.state='done')
 and public.coach_has_paid_access(c.creator_id,c.phone) on conflict do nothing;
end $$;

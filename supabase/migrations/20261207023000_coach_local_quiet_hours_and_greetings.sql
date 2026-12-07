CREATE OR REPLACE FUNCTION private.queue_routine_reminders()
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
 insert into public.coaching_jobs(client_id,job_key,kind,input)
 select c.client_key, 'routine:'||dt::date||':'||slot||case when follow_up then ':followup' else '' end,'reply',
 jsonb_build_object('routine',slot,'day',dt::date,'followup',follow_up,'expires',least(now()+interval '45 minutes',case when slot='Breakfast' then (dt::date+time '12:00') at time zone c.routine_zone else 'infinity'::timestamptz end))
 from public.coach_client_intake c
 cross join lateral (select now() at time zone c.routine_zone as dt) t
 join (values (8,'Breakfast'),(9,'Training plan'),(12,'Lunch'),(15,'Snack'),(18,'Dinner'),(20,'Workout')) slots(hour,slot)
 on extract(hour from dt) in (hour,hour+1)
 cross join lateral (select extract(hour from dt)>hour as follow_up) f
 where (slot<>'Training plan' or (not follow_up and coalesce(c.daily_preferences->>'localTrainingHour','')='')) and c.routine_reminders and c.coaching_processing_consent_at is not null and not c.coaching_paused
 and c.completed_at is not null  and extract(minute from dt)<15
 and public.daily_coaching_access(c.creator_id,c.phone) and public.pilot_client_ready(c.creator_id,c.phone)
 on conflict(client_id,job_key) do nothing;

 insert into public.coaching_jobs(client_id,job_key,kind,input)
 select c.client_key,'greeting:'||dt::date||':'||boundary,'reply',
 jsonb_build_object('boundary',boundary,'day',dt::date,'message',
 case when boundary='morning' then (array['Good morning! Rise and grind. Let’s goooo!','Morning, champ! Let’s get to work!','Good morning! New day, fresh start.'])[1+(dt::date-date '2000-01-01')%3]
 else (array['Good night, champ. Rest up!','Good night! Recharge those batteries.','That’s a wrap. Sleep well!'])[1+(dt::date-date '2000-01-01')%3] end)
 from public.coach_client_intake c cross join lateral (select now() at time zone c.routine_zone as dt) t
 join (values (8,'morning'),(21,'night')) g(h,boundary) on extract(hour from dt)=h
 where extract(minute from dt)<15 and c.routine_reminders and c.coaching_processing_consent_at is not null
 and not c.coaching_paused and c.completed_at is not null and not c.creator_takeover
 and public.daily_coaching_access(c.creator_id,c.phone) and public.pilot_client_ready(c.creator_id,c.phone)
 on conflict(client_id,job_key) do nothing
$function$

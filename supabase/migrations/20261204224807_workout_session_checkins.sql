alter table public.client_activity add column workout_session text, add column exercise_sets jsonb;
create index client_workout_session_day on public.client_activity(client_id,workout_date,id desc) where workout_session is not null;

-- Serialize reports for a member so retries and separate photo/text messages share the same session.
create function public.record_workout_checkin(member uuid, message_key text, training_day date, entry_kind text,
  summary text, exercises jsonb default '[]', image_path text default null, separate_session boolean default false, session_hint text default null)
returns text language plpgsql security invoker set search_path = '' as $$
declare c public.coach_client_intake; tag text; localday date;
begin
 select * into strict c from public.coach_client_intake where client_key=member for update;
 localday := (now() at time zone coalesce(c.routine_zone,'UTC'))::date;
 if c.completed_at is null or c.coaching_processing_consent_at is null or c.coaching_paused
    or not public.coach_has_paid_access(c.creator_id,c.phone) or c.birth_date is null or c.birth_date>(current_date-interval '18 years')::date
    or training_day is null or training_day not between localday-90 and localday then raise exception 'Workout unavailable'; end if;
 if entry_kind is null or entry_kind not in ('workout_done','workout_details','workout_schedule','workout_snap','burn_file')
    or message_key is null or length(message_key) not between 1 and 600 or summary is null or length(summary)>1500
    or jsonb_typeof(exercises) is distinct from 'array' or jsonb_array_length(exercises)>20 then raise exception 'Invalid workout report'; end if;
 if entry_kind in ('workout_snap','burn_file') and (image_path is null or c.photo_consent_at is null
    or c.photo_consent_version is distinct from 'progress-photos-v2' or image_path !~ ('^'||c.creator_id||'/'||member||'/(snap|burn)/[0-9a-f]{64}$')) then raise exception 'Invalid workout image'; end if;
 select workout_session into tag from public.client_activity where client_id=member and event_key=message_key;
 if found then return coalesce(tag,training_day::text); end if;
 if session_hint is not null then
   select workout_session into strict tag from public.client_activity where client_id=member and workout_date=training_day and workout_session=session_hint limit 1;
 elsif separate_session then tag:=training_day||':'||gen_random_uuid();
 else
   select workout_session into tag from public.client_activity where client_id=member and workout_date=training_day and workout_session is not null order by id desc limit 1;
 end if;
 tag:=coalesce(tag,training_day::text);
 insert into public.client_activity(client_id,event_key,kind,body,workout_date,workout_session,exercise_sets,asset)
 values(member,message_key,entry_kind,summary,training_day,tag,exercises,image_path);
 return tag;
end $$;
revoke all on function public.record_workout_checkin(uuid,text,date,text,text,jsonb,text,boolean,text) from public,anon,authenticated;
grant execute on function public.record_workout_checkin(uuid,text,date,text,text,jsonb,text,boolean,text) to service_role;
CREATE OR REPLACE FUNCTION public.read_client_progress(ticket uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select jsonb_build_object('name',c.first_name,'goal',c.coaching_goal,'phone',coalesce(public.pilot_contact_line(c.creator_id,c.phone),s.phone_line),'reminders',c.routine_reminders,'zone',c.routine_zone,'baseline',c.photo_saved_at is not null,
 'adult',c.birth_date <= (current_date-interval '18 years')::date,
 'baselineAt',case when c.photo_saved_at is not null then (c.photo_saved_at at time zone coalesce(c.routine_zone,'UTC'))::date end,
 'startDay',(c.completed_at at time zone coalesce(c.routine_zone,'UTC'))::date,
 'weights',case when c.birth_date <= current_date-interval '18 years' then coalesce((select jsonb_agg(jsonb_build_object('day',w.day,'kg',w.kg) order by w.day)
   from (select distinct on (day) day,kg from private.client_weigh_ins where client_id=c.client_key order by day,id desc) w),'[]'::jsonb) end,
 'profile',case when c.birth_date <= (c.completed_at-interval '18 years')::date then jsonb_build_object(
 'targetKg',c.target_weight_kg,'age',extract(year from age(c.completed_at::date,c.birth_date)), 'sex',c.sex,'heightCm',c.height_cm,'weightKg',c.weight_kg,'workouts',c.workouts,
 'losing',c.coaching_goal='Lose weight','pace',coalesce(c.weekly_pace_lb,0)) end,
 'events',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'kind',a.kind,'body',a.body,'at',a.created_at,'day',a.workout_date,
 'session',a.workout_session,'exercises',a.exercise_sets,'photoSet',a.photo_set,'photoView',a.photo_view,'kcal',a.kcal,'macros',a.meal_nutrients) order by a.created_at,a.id) from public.client_activity a
 where a.client_id=c.client_key
 and (a.kind not in ('workout_snap','burn_file') or (c.photo_consent_at is not null and c.photo_consent_version='progress-photos-v2'))
 and (a.kind not in ('meal','workout','workout_schedule') or c.photo_saved_at is not null or c.birth_date>current_date-interval '18 years')
 and (a.kind not in ('burn','meal_log') or c.birth_date <= (current_date-interval '18 years')::date) and a.kind in ('meal','workout','meal_log','burn','workout_done','checkin_note','review','friday','progress','client_status','meal_done','workout_schedule','workout_snap','workout_details','burn_file')), '[]'::jsonb))
 from public.coach_client_intake c join public.coach_preview_sessions s using(creator_id) where c.client_key=private.progress_client(ticket)
$function$
;
CREATE OR REPLACE FUNCTION public.client_dashboard_image(ticket uuid, event_id bigint DEFAULT NULL::bigint)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select case when event_id is null and c.photo_saved_at is not null then c.creator_id||'/'||c.client_key||'/before'
 else (select asset from public.client_activity where client_id=c.client_key and id=event_id and (kind='progress' or (kind in ('workout_snap','burn_file') and c.photo_consent_at is not null and c.photo_consent_version='progress-photos-v2'))) end
 from public.coach_client_intake c where c.client_key=private.progress_client(ticket) and c.birth_date<=current_date-interval '18 years'
$function$
;

create or replace function public.check_client_task(ticket uuid, day date, task text)
returns boolean language plpgsql security definer set search_path='' as $$
declare client uuid:=private.progress_client(ticket); localday date; reminders boolean; photos boolean; session_tag text;
begin
 select (now() at time zone coalesce(routine_zone,'UTC'))::date,routine_reminders,
   photo_consent_at is not null and photo_consent_version='progress-photos-v2'
 into localday,reminders,photos from public.coach_client_intake where client_key=client;
 if client is null or day is null or day not between localday-90 and localday or task is null or task not in ('Breakfast','Lunch','Snack','Dinner','Workout') then return false; end if;
 if task='Workout' then
   select workout_session into session_tag from public.client_activity where client_id=client and workout_date=day and workout_session is not null order by id desc limit 1;
   session_tag:=coalesce(session_tag,day::text);
   if exists(select from public.client_activity where client_id=client and workout_date=day and kind in ('workout_done','burn') and coalesce(workout_session,day::text)=session_tag) then return true; end if;
 end if;
 insert into public.client_activity(client_id,event_key,kind,body,workout_date,workout_session)
 values(client,'task:'||coalesce(session_tag,day::text)||':'||task,case when task='Workout' then 'workout_done' else 'meal_done' end,task,day,session_tag)
 on conflict(client_id,event_key) do nothing;
 if found and task='Workout' and day=localday and reminders then
   insert into public.coaching_jobs(client_id,job_key,kind,input) values(client,'workout-reply:dashboard:'||session_tag,'reply',
     jsonb_build_object('message','Saw you finished your workout. For strength work, text the exercise and the reps you did in each set.'||
      case when photos then ' Send a workout snap and, if you use a tracker, a screenshot of the workout’s active calories.' else '' end))
   on conflict(client_id,job_key) do nothing;
 end if;
 return true;
end $$;

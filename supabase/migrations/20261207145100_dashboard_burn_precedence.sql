-- Share calorie precedence across client and creator views: tracker > machine readings > generic exercise estimate.
CREATE OR REPLACE FUNCTION public.creator_daily_energy()
 RETURNS TABLE(client_id uuid, eaten bigint, burned bigint, estimated boolean, breakfast_missing boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select c.client_key,sum(a.kcal) filter(where a.kind='meal_log'),sum(a.kcal) filter(where a.kind in ('burn','burn_estimate')),bool_or(a.kind='burn_estimate' and a.event_key not like 'machine-burn:%'),
 coalesce(bool_or(a.event_key like 'missing-breakfast:%'),false) and not coalesce(bool_or(a.kind='meal_log' and a.meal_nutrients->>'slot'='Breakfast'),false)
 from public.coach_client_intake c left join public.client_activity a on a.client_id=c.client_key and (a.kind<>'burn_estimate' or not exists(
   select from public.client_activity actual
   where actual.client_id=a.client_id and actual.workout_date=a.workout_date
   and actual.workout_session is not distinct from a.workout_session
   and (actual.kind='burn' or (
     a.event_key like 'estimated-burn:%'
     and actual.kind='burn_estimate' and actual.event_key like 'machine-burn:%'
   ))
 ))
 and coalesce(a.workout_date,(a.created_at at time zone coalesce(c.routine_zone,'UTC'))::date)=(now() at time zone coalesce(c.routine_zone,'UTC'))::date
 where c.creator_id=auth.uid() and c.completed_at is not null and c.coaching_processing_consent_at is not null group by c.client_key
$function$;

CREATE OR REPLACE FUNCTION public.read_client_progress(ticket uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select jsonb_build_object('name',c.first_name,'goal',c.coaching_goal,'phone',coalesce(public.pilot_contact_line(c.creator_id,c.phone),s.phone_line),'trainingTime',c.daily_preferences->>'trainingTime','reminders',c.routine_reminders,'zone',c.routine_zone,'baseline',c.photo_saved_at is not null,
 'adult',c.birth_date <= (current_date-interval '18 years')::date,
 'baselineAt',case when c.photo_saved_at is not null then (c.photo_saved_at at time zone coalesce(c.routine_zone,'UTC'))::date end,
 'startDay',(c.completed_at at time zone coalesce(c.routine_zone,'UTC'))::date,
 'weights',case when c.birth_date <= current_date-interval '18 years' then coalesce((select jsonb_agg(jsonb_build_object('day',w.day,'kg',w.kg) order by w.day)
   from (select distinct on (day) day,kg from private.client_weigh_ins where client_id=c.client_key order by day,id desc) w),'[]'::jsonb) end,
 'profile',case when c.birth_date <= (c.completed_at-interval '18 years')::date then jsonb_build_object(
 'targetKg',c.target_weight_kg,'age',extract(year from age(c.completed_at::date,c.birth_date)), 'sex',c.sex,'heightCm',c.height_cm,'weightKg',c.weight_kg,'workouts',c.workouts,
 'losing',c.coaching_goal='Lose weight','pace',coalesce(c.weekly_pace_lb,0)) end,
 'events',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'kind',a.kind,'body',a.body,'at',a.created_at,'day',a.workout_date,
 'session',a.workout_session,'exercises',a.exercise_sets,'photoSet',a.photo_set,'photoView',a.photo_view,'kcal',a.kcal,'macros',a.meal_nutrients,
 'machineCalories',a.kind='burn_estimate' and a.event_key like 'machine-burn:%') order by a.created_at,a.id) from public.client_activity a
 where a.client_id=c.client_key and (a.kind<>'burn_estimate' or not exists(
   select from public.client_activity actual
   where actual.client_id=a.client_id and actual.workout_date=a.workout_date
   and actual.workout_session is not distinct from a.workout_session
   and (actual.kind='burn' or (
     a.event_key like 'estimated-burn:%'
     and actual.kind='burn_estimate' and actual.event_key like 'machine-burn:%'
   ))
 ))
 and (a.kind not in ('workout_snap','burn_file') or (c.photo_consent_at is not null and c.photo_consent_version='progress-photos-v2'))

 and (a.kind not in ('burn','burn_estimate','meal_log') or c.birth_date <= (current_date-interval '18 years')::date) and a.kind in ('meal','workout','meal_log','burn','burn_estimate','workout_done','checkin_note','review','friday','progress','client_status','meal_done','workout_schedule','workout_snap','workout_details','burn_file')), '[]'::jsonb))
 from public.coach_client_intake c join public.coach_preview_sessions s using(creator_id) where c.client_key=private.progress_client(ticket)
$function$;

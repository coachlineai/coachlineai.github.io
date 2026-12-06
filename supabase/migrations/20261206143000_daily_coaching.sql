create function public.daily_coaching_access(owner_id uuid,sender text) returns boolean
language sql stable security definer set search_path='' as $$
 select public.pilot_client_ready(owner_id,sender) and exists(select from public.coaching_orders o
 where o.creator_id=owner_id and o.client_phone=sender and o.state='active' and left(o.session_id,8)='cs_live_'
 and (o.plan='once' or o.paid_through>now()))
$$;
revoke all on function public.daily_coaching_access(uuid,text) from public,anon,authenticated;
grant execute on function public.daily_coaching_access(uuid,text) to service_role;

alter table public.coach_client_intake add column daily_step text not null default 'photo',
 add column daily_preferences jsonb not null default '{}';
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
 'session',a.workout_session,'exercises',a.exercise_sets,'photoSet',a.photo_set,'photoView',a.photo_view,'kcal',a.kcal,'macros',a.meal_nutrients) order by a.created_at,a.id) from public.client_activity a
 where a.client_id=c.client_key and (a.kind<>'burn_estimate' or not exists(select from public.client_activity actual where actual.client_id=a.client_id and actual.kind='burn' and actual.workout_date=a.workout_date and actual.workout_session is not distinct from a.workout_session))
 and (a.kind not in ('workout_snap','burn_file') or (c.photo_consent_at is not null and c.photo_consent_version='progress-photos-v2'))

 and (a.kind not in ('burn','burn_estimate','meal_log') or c.birth_date <= (current_date-interval '18 years')::date) and a.kind in ('meal','workout','meal_log','burn','burn_estimate','workout_done','checkin_note','review','friday','progress','client_status','meal_done','workout_schedule','workout_snap','workout_details','burn_file')), '[]'::jsonb))
 from public.coach_client_intake c join public.coach_preview_sessions s using(creator_id) where c.client_key=private.progress_client(ticket)
$function$
;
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
 on extract(hour from dt) in (hour,case when slot='Breakfast' then 11 else hour+1 end)
 cross join lateral (select extract(hour from dt)>hour as follow_up) f
 where (slot<>'Training plan' or (not follow_up and coalesce(c.daily_preferences->>'localTrainingHour','')='')) and c.routine_reminders and c.coaching_processing_consent_at is not null and not c.coaching_paused
 and c.completed_at is not null  and extract(minute from dt)<15
 and public.daily_coaching_access(c.creator_id,c.phone) and public.pilot_client_ready(c.creator_id,c.phone)
 on conflict(client_id,job_key) do nothing
$function$
;

update public.coach_client_intake c set daily_step=case when exists(select from public.client_activity a where a.client_id=c.client_key and a.kind='workout') then 'active' else 'meal_review' end
 where exists(select from public.client_activity a where a.client_id=c.client_key and a.kind='meal');
update public.coach_client_intake set daily_step='allergies' where daily_step='photo' and (photo_saved_at is not null or photo_skipped_at is not null);

create function public.advance_daily_coaching(member uuid, expected text, next_step text, message_key text, preferences jsonb, payload jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare c public.coach_client_intake%rowtype;
begin
 select * into c from public.coach_client_intake where client_key=member for update;
 if c.completed_at is null or c.coaching_processing_consent_at is null or c.coaching_paused or c.creator_takeover or c.birth_date is null or c.birth_date>current_date-interval '18 years'
 or not public.daily_coaching_access(c.creator_id,c.phone) or not public.pilot_client_ready(c.creator_id,c.phone) then return false; end if;
 if exists(select from public.coaching_jobs where client_id=member and job_key='daily:'||message_key) then return true; end if;
 if c.daily_step<>expected then return false; end if;
 insert into public.coaching_jobs(client_id,job_key,kind,input) values(member,'daily:'||message_key,'reply',payload);
 update public.coach_client_intake set daily_preferences=daily_preferences||preferences,daily_step=next_step,
 photo_skipped_at=case when payload->>'skipPhoto'='true' then coalesce(photo_skipped_at,now()) else photo_skipped_at end where client_key=member;
 return true;
end $$;
revoke all on function public.advance_daily_coaching(uuid,text,text,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.advance_daily_coaching(uuid,text,text,text,jsonb,jsonb) to service_role;

drop trigger release_plans_after_baseline on public.coach_client_intake;
create function private.photo_choice_to_meal() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.daily_step='photo' and (new.photo_saved_at is not null or new.photo_skipped_at is not null) then
 perform public.advance_daily_coaching(new.client_key,'photo','allergies','photo-choice','{}','{"allergyPrompt":true}');
 end if;
 return new;
end $$;
create trigger daily_after_photo after update of photo_saved_at,photo_skipped_at on public.coach_client_intake for each row
when (old.photo_saved_at is distinct from new.photo_saved_at or old.photo_skipped_at is distinct from new.photo_skipped_at)
execute function private.photo_choice_to_meal();
drop trigger photo_after_starter_introduction on public.coaching_jobs;
drop trigger missing_baseline_after_dashboard_reply on public.coach_phone_turns;

create function public.creator_daily_energy() returns table(client_id uuid,eaten bigint,burned bigint,estimated boolean,breakfast_missing boolean)
language sql stable security definer set search_path='' as $$
 select c.client_key,sum(a.kcal) filter(where a.kind='meal_log'),sum(a.kcal) filter(where a.kind in ('burn','burn_estimate')),bool_or(a.kind='burn_estimate'),
 coalesce(bool_or(a.event_key like 'missing-breakfast:%'),false) and not coalesce(bool_or(a.kind='meal_log' and a.meal_nutrients->>'slot'='Breakfast'),false)
 from public.coach_client_intake c left join public.client_activity a on a.client_id=c.client_key and (a.kind<>'burn_estimate' or not exists(select from public.client_activity actual where actual.client_id=a.client_id and actual.kind='burn' and actual.workout_date=a.workout_date and actual.workout_session is not distinct from a.workout_session))
 and coalesce(a.workout_date,(a.created_at at time zone coalesce(c.routine_zone,'UTC'))::date)=(now() at time zone coalesce(c.routine_zone,'UTC'))::date
 where c.creator_id=auth.uid() and c.completed_at is not null and c.coaching_processing_consent_at is not null group by c.client_key
$$;
revoke all on function public.creator_daily_energy() from public,anon;
grant execute on function public.creator_daily_energy() to authenticated;

create table private.exercise_timers(client_id uuid primary key references public.coach_client_intake(client_key) on delete cascade,
 handle text not null, exercise text not null, due_at timestamptz not null);
create function private.daily_coach_tick() returns void language plpgsql security definer set search_path='' as $$
begin
 insert into public.coaching_jobs(client_id,job_key,kind,input)
 select c.client_key,'training-time:'||d.dt::date,'reply',jsonb_build_object('routine','Training plan','day',d.dt::date,'expires',now()+interval '15 minutes')
 from public.coach_client_intake c cross join lateral(select now() at time zone c.routine_zone dt)d
 where c.daily_step='active' and c.routine_reminders and not c.coaching_paused and c.coaching_processing_consent_at is not null and not c.creator_takeover
 and c.daily_preferences->>'localTrainingHour'=to_char(d.dt,'HH24:MI') and public.pilot_client_ready(c.creator_id,c.phone) and public.daily_coaching_access(c.creator_id,c.phone)
 on conflict(client_id,job_key) do nothing;
 with due as (delete from private.exercise_timers where due_at<=now() returning *)
 insert into public.coaching_jobs(client_id,job_key,kind,input)
 select d.client_id,'set-check:'||d.handle,'reply',jsonb_build_object('message','How did that set of '||d.exercise||' feel? When you finish, send your reps and a workout snap if you can.','setDeadline',d.due_at+interval '5 minutes')
 from due d join public.coach_client_intake c on c.client_key=d.client_id where c.routine_reminders and c.daily_step='active' and not c.coaching_paused and not c.creator_takeover and d.due_at>now()-interval '5 minutes' on conflict do nothing;
 insert into public.client_activity(client_id,event_key,kind,body,workout_date)
 select c.client_key,'missing-breakfast:'||d.dt::date,'client_status','Breakfast photo unlogged at noon',d.dt::date
 from public.coach_client_intake c cross join lateral(select now() at time zone c.routine_zone as dt)d
 cross join lateral(select a.body from public.client_activity a where a.client_id=c.client_key and a.kind='meal' and a.created_at <= (d.dt::date+time '11:00') at time zone c.routine_zone order by a.id desc limit 1)p
 where public.pilot_client_ready(c.creator_id,c.phone) and extract(hour from d.dt)=12 and c.routine_reminders and c.coaching_processing_consent_at is not null and not c.coaching_paused and public.daily_coaching_access(c.creator_id,c.phone)
 and exists(select from regexp_split_to_table(p.body,E'\n') line where line like trim(to_char(d.dt,'Day'))||':%' and line like '%Breakfast:%')
 and not exists(select from public.client_activity a where a.client_id=c.client_key and a.workout_date=d.dt::date and a.kind='meal_log' and a.meal_nutrients->>'slot'='Breakfast')
 on conflict(client_id,event_key) do nothing;
end $$;
revoke all on function private.daily_coach_tick() from public,anon,authenticated;
select cron.schedule('daily-coach-local-checks','* * * * *','select private.daily_coach_tick()');
create function public.exercise_check_timer(member uuid, msg text, movement text, minutes int) returns void language plpgsql security definer set search_path='' as $$
begin
 update public.coaching_jobs set state='skipped' where client_id=member and job_key like 'set-check:%' and state='queued';
 if movement is null then delete from private.exercise_timers where client_id=member; return; end if;
 insert into private.exercise_timers values(member,msg,left(movement,100),now()+make_interval(mins=>least(30,greatest(2,minutes))))
 on conflict(client_id) do update set handle=excluded.handle,exercise=excluded.exercise,due_at=excluded.due_at where private.exercise_timers.handle<>excluded.handle;
end $$;
revoke all on function public.exercise_check_timer(uuid,text,text,int) from public,anon,authenticated;
grant execute on function public.exercise_check_timer(uuid,text,text,int) to service_role;
create function private.daily_plan_delivered() returns trigger language plpgsql security definer set search_path='' as $$
begin
 update public.coach_client_intake set daily_step=case when new.input->>'planPart'='meal' then 'meal_review' else 'active' end
 where client_key=new.client_id and daily_step=(new.input->>'planPart')||'_pending';
 return new;
end $$;
create trigger daily_plan_delivered after update of state on public.coaching_jobs for each row
when(new.state='done' and old.state is distinct from new.state and new.input->>'planPart' in ('meal','workout'))
execute function private.daily_plan_delivered();

CREATE OR REPLACE FUNCTION public.complete_adult_intake(ticket uuid, client_name text, client_sex text, weekly text, dob date, referral text, calorie_apps boolean, fitness_apps boolean, height numeric, weight numeric, has_trainer boolean, goal text, target_kg numeric, weekly_lb numeric, barrier text, styles text[], session_length text, allergies text[], other_food text, motivation text, accept_version text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin

 if (accept_version is null or accept_version not in ('progress-photos-v1','progress-photos-v2','skip-photos')) or dob is null or dob>current_date-interval '18 years' then return false; end if;
 if not exists(select from public.coach_client_intake where invite=ticket and issued_at>=now()-interval '48 hours' and not coaching_paused for update) then return false; end if;
 if not public.finish_coach_intake(ticket,client_name,client_sex,weekly,dob,referral,calorie_apps,fitness_apps,height,weight,has_trainer,goal,target_kg,weekly_lb,barrier,styles,session_length,allergies,other_food,motivation) then return false; end if;
 if accept_version='skip-photos' then
   update public.coach_client_intake set photo_skipped_at=now(),daily_step='allergies',photo_consent_at=null,photo_consent_version=null where invite=ticket;
   return found;
 end if;
 return public.accept_intake_photos(ticket,accept_version);
end $function$;

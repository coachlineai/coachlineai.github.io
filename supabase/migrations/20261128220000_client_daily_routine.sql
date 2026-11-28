alter table public.coach_client_intake add column routine_zone text, add column routine_reminders boolean not null default false;

create function public.set_client_routine_zone(ticket uuid, zone text, onboarding boolean default false)
returns boolean language plpgsql security definer set search_path='' as $$
declare client uuid;
begin
 if zone is null or length(zone)>80 or not exists(select from pg_catalog.pg_timezone_names where name=zone) then return false; end if;
 if onboarding then
   select client_key into client from public.coach_client_intake where invite=ticket and issued_at>=now()-interval '48 hours' and completed_at is not null and routine_zone is null;
 else client:=private.progress_client(ticket);
 end if;
 update public.coach_client_intake set routine_zone=zone where client_key=client;
 return found;
end $$;

create function public.check_client_task(ticket uuid, day date, task text)
returns boolean language plpgsql security definer set search_path='' as $$
declare client uuid:=private.progress_client(ticket); localday date;
begin
 select (now() at time zone coalesce(routine_zone,'UTC'))::date into localday from public.coach_client_intake where client_key=client;
 if client is null or day is null or day not between localday-90 and localday or task is null or task not in ('Breakfast','Lunch','Snack','Dinner','Workout') then return false; end if;
 insert into public.client_activity(client_id,event_key,kind,body,workout_date) values(client,'task:'||day||':'||task,case when task='Workout' then 'workout_done' else 'meal_done' end,task,day) on conflict(client_id,event_key) do nothing;
 return true;
end $$;
revoke all on function public.set_client_routine_zone(uuid,text,boolean),public.check_client_task(uuid,date,text) from public;
grant execute on function public.set_client_routine_zone(uuid,text,boolean),public.check_client_task(uuid,date,text) to anon,authenticated;

create or replace function public.read_client_progress(ticket uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('name',c.first_name,'goal',c.coaching_goal,'phone',coalesce(public.pilot_contact_line(c.creator_id,c.phone),s.phone_line),'reminders',c.routine_reminders,'zone',c.routine_zone,'baseline',c.photo_saved_at is not null,
 'adult',c.birth_date <= (current_date-interval '18 years')::date,
 'profile',case when c.birth_date <= (c.completed_at-interval '18 years')::date then jsonb_build_object(
 'age',extract(year from age(c.completed_at::date,c.birth_date)), 'sex',c.sex,'heightCm',c.height_cm,'weightKg',c.weight_kg,'workouts',c.workouts,
 'losing',c.coaching_goal='Lose weight','pace',coalesce(c.weekly_pace_lb,0)) end,
 'events',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'kind',a.kind,'body',a.body,'at',a.created_at,'day',a.workout_date,
 'kcal',a.kcal,'macros',a.meal_nutrients) order by a.created_at,a.id) from public.client_activity a
 where a.client_id=c.client_key and (a.kind not in ('burn','meal_log') or c.birth_date <= (current_date-interval '18 years')::date) and a.kind in ('meal','workout','meal_log','burn','workout_done','checkin_note','review','friday','progress','client_status','meal_done','workout_schedule')), '[]'::jsonb))
 from public.coach_client_intake c join public.coach_preview_sessions s using(creator_id) where c.client_key=private.progress_client(ticket)
$$;

-- Swap the two dated sessions so making one up never stacks two workouts.
create function public.swap_client_workouts(ticket uuid, original date, destination date)
returns boolean language plpgsql security definer set search_path='' as $$
declare client uuid:=private.progress_client(ticket); localday date; source_body text; dest_body text; zone text;
begin
 if client is null then return false; end if;
 select coalesce(routine_zone,'UTC') into zone from public.coach_client_intake where client_key=client for update;
 localday:=(now() at time zone zone)::date;
 if original is null or destination is null or original not between localday-7 and localday or destination not between localday+1 and localday+14 then return false; end if;
 if exists(select from public.client_activity where client_id=client and event_key='swap:'||original||':'||destination||':from') then return true; end if;
 if exists(select from public.client_activity where client_id=client and kind='workout_done' and coalesce(workout_date,(created_at at time zone zone)::date)=original) then return false; end if;
 select string_agg(case when d=original then descr end,''), string_agg(case when d=destination then descr end,'') into source_body,dest_body from (
 select d,coalesce((select body from public.client_activity where client_id=client and kind='workout_schedule' and workout_date=d order by id desc limit 1),
 (select trim(substr(line,strpos(line,':')+1)) from regexp_split_to_table((select body from public.client_activity where client_id=client and kind='workout' and (created_at at time zone zone)::date<=d order by created_at desc,id desc limit 1),E'\n') line where lower(trim(split_part(line,':',1)))=lower(to_char(d,'FMDay')) limit 1)) descr from unnest(array[original,destination]) d) t;
 if nullif(source_body,'') is null or nullif(dest_body,'') is null then return false; end if;
 insert into public.client_activity(client_id,event_key,kind,body,workout_date) values
 (client,'swap:'||original||':'||destination||':from','workout_schedule',dest_body,original),
 (client,'swap:'||original||':'||destination||':to','workout_schedule',source_body,destination);
 return true;
end $$;
revoke all on function public.swap_client_workouts(uuid,date,date) from public;
grant execute on function public.swap_client_workouts(uuid,date,date) to anon,authenticated;

create function public.set_routine_reminders(ticket uuid, enabled boolean)
returns boolean language sql security definer set search_path='' as $$
 with changed as (update public.coach_client_intake set routine_reminders=enabled where client_key=private.progress_client(ticket) and enabled is not null and (not enabled or routine_zone is not null) returning 1)
 select exists(select from changed)
$$;
revoke all on function public.set_routine_reminders(uuid,boolean) from public;
grant execute on function public.set_routine_reminders(uuid,boolean) to anon,authenticated;

create function private.queue_routine_reminders() returns void language sql security definer set search_path='' as $$
 insert into public.coaching_jobs(client_id,job_key,kind,input)
 select c.client_key,'routine:'||dt::date||':'||slot,'reply',jsonb_build_object('routine',slot,'day',dt::date,'expires',now()+interval '45 minutes')
 from public.coach_client_intake c
 cross join lateral (select now() at time zone c.routine_zone as dt) t
 cross join lateral (select case extract(hour from dt) when 8 then 'Breakfast' when 12 then 'Lunch' when 15 then 'Snack' when 18 then 'Dinner' when 20 then 'Workout' end as slot) s
 where c.routine_reminders and c.coaching_processing_consent_at is not null and not c.coaching_paused and c.completed_at is not null and slot is not null
 and extract(minute from dt)<15 and public.coach_has_paid_access(c.creator_id,c.phone)
 on conflict(client_id,job_key) do nothing
$$;
revoke all on function private.queue_routine_reminders() from public,anon,authenticated;
select cron.schedule('coachline-daily-routine','*/5 * * * *','select private.queue_routine_reminders()');

create function public.log_client_routine_meal(ticket uuid, entry uuid, meal text, day date, calories integer, protein numeric, carbs numeric, fat numeric, slot text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if slot is not null and slot not in ('Breakfast','Lunch','Snack','Dinner') then return false; end if;
 if not public.log_client_meal(ticket,entry,meal,day,calories,protein,carbs,fat) then return false; end if;
 if slot is not null then
  update public.client_activity set meal_nutrients=meal_nutrients||jsonb_build_object('slot',slot)
   where client_id=private.progress_client(ticket) and event_key='meal-log:'||entry and not (meal_nutrients?'slot');
 end if;
 return true;
end $$;
revoke all on function public.log_client_routine_meal(uuid,uuid,text,date,integer,numeric,numeric,numeric,text) from public;
grant execute on function public.log_client_routine_meal(uuid,uuid,text,date,integer,numeric,numeric,numeric,text) to anon,authenticated;

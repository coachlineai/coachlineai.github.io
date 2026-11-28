create table private.client_weigh_ins (
  id bigint generated always as identity primary key,
  client_id uuid not null references public.coach_client_intake(client_key) on delete cascade,
  source_key text not null,
  day date not null,
  kg numeric(6,3) not null check (kg between 10 and 650),
  unique (client_id, source_key)
);
alter table private.client_weigh_ins enable row level security;
revoke all on private.client_weigh_ins from public, anon, authenticated;
create index client_weigh_ins_days on private.client_weigh_ins(client_id, day, id desc);

create function private.save_weigh_in(client uuid, source_key text, day date, kg numeric)
returns boolean language plpgsql security definer set search_path='' as $$
declare today_local date; start_day date;
begin
  select (now() at time zone coalesce(c.routine_zone,'UTC'))::date,
         (c.completed_at at time zone coalesce(c.routine_zone,'UTC'))::date
    into today_local,start_day from public.coach_client_intake c
    where c.client_key=client and c.completed_at is not null and c.birth_date<=current_date-interval '18 years'
      and not c.coaching_paused and c.coaching_processing_consent_at is not null;
  if today_local is null or kg is null or kg not between 10 and 650 or day is null
     or day not between start_day and today_local or source_key is null then return false; end if;
  insert into private.client_weigh_ins(client_id,source_key,day,kg)
    values(client,source_key,day,kg) on conflict on constraint client_weigh_ins_client_id_source_key_key do nothing;
  return true;
end $$;
revoke all on function private.save_weigh_in(uuid,text,date,numeric) from public,anon,authenticated;

create function public.log_client_weight(ticket uuid, entry uuid, day date, kg numeric)
returns boolean language sql security definer set search_path='' as $$
  select private.save_weigh_in(private.progress_client(ticket),'web:'||entry,day,kg)
$$;
revoke all on function public.log_client_weight(uuid,uuid,date,numeric) from public;
grant execute on function public.log_client_weight(uuid,uuid,date,numeric) to anon,authenticated;

create function public.log_message_weight(client uuid, handle text, kg numeric)
returns boolean language sql security definer set search_path='' as $$
  select private.save_weigh_in(client,'sms:'||handle,(now() at time zone coalesce(c.routine_zone,'UTC'))::date,kg)
    from public.coach_client_intake c where c.client_key=client
$$;
revoke all on function public.log_message_weight(uuid,text,numeric) from public,anon,authenticated;
grant execute on function public.log_message_weight(uuid,text,numeric) to service_role;

create or replace function public.read_client_progress(ticket uuid) returns jsonb language sql stable security definer set search_path='' as $$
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
 'kcal',a.kcal,'macros',a.meal_nutrients) order by a.created_at,a.id) from public.client_activity a
 where a.client_id=c.client_key and (a.kind not in ('burn','meal_log') or c.birth_date <= (current_date-interval '18 years')::date) and a.kind in ('meal','workout','meal_log','burn','workout_done','checkin_note','review','friday','progress','client_status','meal_done','workout_schedule')), '[]'::jsonb))
 from public.coach_client_intake c join public.coach_preview_sessions s using(creator_id) where c.client_key=private.progress_client(ticket)
$$;

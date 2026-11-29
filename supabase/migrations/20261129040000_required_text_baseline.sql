-- Resolve the invitation from this enrollment, including the shared pilot line.
create function public.client_baseline_step(client uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'introduced', private.starter_introduced(c.client_key),
    'trainer', t.name,
    'prompt', format('Before we start your meal and workout plans, please send your starting photo here. Tap +, choose a fully clothed photo, and caption it BEFORE. Your AI coach and %s can use it to review your Friday check-ins.', coalesce(t.name,'your trainer')))
  from public.coach_client_intake c
  left join lateral (
    select nullif(trim(p.content->>'name'),'') as name
    from private.client_contact_requests r join public.published_pages p using(page_id)
    where r.creator_id=c.creator_id and r.phone=c.phone
    order by r.bound_at desc nulls last,r.consent_at desc,r.request_id limit 1
  ) t on true
  where c.client_key=client and c.completed_at is not null and c.photo_saved_at is null
    and c.birth_date<=current_date-interval '18 years' and not c.coaching_paused
    and c.coaching_processing_consent_at is not null;
$$;
revoke all on function public.client_baseline_step(uuid) from public,anon,authenticated;
grant execute on function public.client_baseline_step(uuid) to service_role;

-- Only the messaging worker issues the initial request after delivering the introduction.
create or replace function private.queue_starting_photo(client uuid) returns void
language plpgsql security definer set search_path='' as $$
declare step jsonb:=public.client_baseline_step(client);
begin
  if (step->>'introduced')::boolean is not true then return; end if;
  update public.coach_client_intake c set photo_requested_at=now()
  where c.client_key=client and c.photo_requested_at is null and c.photo_saved_at is null
    and public.coach_has_paid_access(c.creator_id,c.phone);
  if found then
    insert into public.coaching_jobs(client_id,job_key,kind,input)
    values(client,'dashboard-baseline-invite','reply',jsonb_build_object('message',step->>'prompt'))
    on conflict(client_id,job_key) do nothing;
  end if;
end $$;

-- Legacy checkout and dashboard callers cannot send a second invite or skip the requirement.
create or replace function public.claim_before_photo_request(owner_id uuid,sender text)
returns boolean language sql set search_path='' as $$ select false $$;
create or replace function public.client_photo_invite(ticket uuid,choice text default 'status')
returns text language sql stable security definer set search_path='' as $$
  select case when c.photo_saved_at is not null then 'saved' else 'pending' end
  from public.coach_client_intake c where choice='status' and c.client_key=private.progress_client(ticket)
  and c.birth_date<=current_date-interval '18 years';
$$;

create function private.release_plans_after_baseline() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.coaching_processing_consent_at is not null and new.completed_at is not null
     and new.birth_date<=current_date-interval '18 years' and private.starter_introduced(new.client_key) then
    insert into public.coaching_jobs(client_id,job_key,kind,input)
    values(new.client_key,'after-baseline','starter','{}')
    on conflict(client_id,job_key) do nothing;
  end if;
  return new;
end $$;
revoke all on function private.release_plans_after_baseline() from public,anon,authenticated;
create trigger release_plans_after_baseline after update of photo_saved_at on public.coach_client_intake
for each row when (old.photo_saved_at is null and new.photo_saved_at is not null)
execute function private.release_plans_after_baseline();

-- Keep previously generated plan details pending for returning adult clients too.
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
 where a.client_id=c.client_key
 and (a.kind not in ('meal','workout','workout_schedule') or c.photo_saved_at is not null or c.birth_date>current_date-interval '18 years')
 and (a.kind not in ('burn','meal_log') or c.birth_date <= (current_date-interval '18 years')::date) and a.kind in ('meal','workout','meal_log','burn','workout_done','checkin_note','review','friday','progress','client_status','meal_done','workout_schedule')), '[]'::jsonb))
 from public.coach_client_intake c join public.coach_preview_sessions s using(creator_id) where c.client_key=private.progress_client(ticket)
$$;

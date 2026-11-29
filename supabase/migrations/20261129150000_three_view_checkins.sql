create or replace function public.accept_intake_photos(ticket uuid,accept_version text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if (accept_version is null or accept_version not in ('progress-photos-v1','progress-photos-v2')) then return false; end if;
 update public.coach_client_intake set photo_consent_version=accept_version,photo_consent_at=case when photo_consent_version=accept_version then coalesce(photo_consent_at,now()) else now() end
 where invite=ticket and completed_at is not null and issued_at>=now()-interval '48 hours'
 and not coaching_paused and birth_date<=current_date-interval '18 years';
 return found;
end $$;
create or replace function public.complete_adult_intake(ticket uuid, client_name text, client_sex text, weekly text, dob date,
 referral text, calorie_apps boolean, fitness_apps boolean, height numeric, weight numeric,
 has_trainer boolean, goal text, target_kg numeric, weekly_lb numeric, barrier text,
 styles text[], session_length text, allergies text[], other_food text, motivation text, accept_version text) returns boolean language plpgsql security definer set search_path='' as $$
begin

 if (accept_version is null or accept_version not in ('progress-photos-v1','progress-photos-v2')) or dob is null or dob>current_date-interval '18 years' then return false; end if;
 if not exists(select from public.coach_client_intake where invite=ticket and issued_at>=now()-interval '48 hours' and not coaching_paused for update) then return false; end if;
 if not public.finish_coach_intake(ticket,client_name,client_sex,weekly,dob,referral,calorie_apps,fitness_apps,height,weight,has_trainer,goal,target_kg,weekly_lb,barrier,styles,session_length,allergies,other_food,motivation) then return false; end if;
 return public.accept_intake_photos(ticket,accept_version);
end $$;

alter table public.client_activity
  add column photo_set text, add column photo_view text check (photo_view in ('front','back','side')),
  add column photo_facing text check (photo_facing in ('left','right')),
  add column photo_hash text;
create unique index photo_view_per_set on public.client_activity(client_id,photo_set,photo_view) where photo_view is not null;
create unique index photo_file_per_client on public.client_activity(client_id,photo_hash) where photo_hash is not null;

create function public.coach_photo_set(client uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 with eligible as (
   select c.client_key,case when c.photo_saved_at is null then 'starting' else
    to_char(date_trunc('week', (now() at time zone coalesce(c.routine_zone,'UTC')) + interval '3 days')-interval '3 days','YYYY-MM-DD') end as set_key
   from public.coach_client_intake c where c.client_key=client and c.completed_at is not null and not c.coaching_paused
   and c.coaching_processing_consent_at is not null and c.photo_consent_at is not null and c.photo_consent_version='progress-photos-v2'
   and c.birth_date<=current_date-interval '18 years' and private.starter_introduced(client)
 )
 select jsonb_build_object('key',e.set_key,'missing',array(select v from unnest(array['front','back','side']) v
   where not exists(select from public.client_activity a where a.client_id=client and a.photo_set=e.set_key and a.photo_view=v)))
 from eligible e;
$$;
revoke all on function public.coach_photo_set(uuid) from public,anon,authenticated;
grant execute on function public.coach_photo_set(uuid) to service_role;

create function public.save_coach_photo_view(client uuid,set_key text,view_name text,facing text,hash text,object_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c public.coach_client_intake; step jsonb; path text; left_count integer;
begin
 select * into strict c from public.coach_client_intake where client_key=client for update;
 step:=public.coach_photo_set(client);
 if step is null or set_key is distinct from step->>'key' then return jsonb_build_object('result','changed'); end if;
 if view_name is null or view_name not in ('front','back','side') or hash is null or hash !~ '^[a-f0-9]{64}$' then raise exception 'Invalid view'; end if;
 if not ((step->'missing') ? view_name) then return jsonb_build_object('result','duplicate','missing',step->'missing'); end if;
 if exists(select from public.client_activity a where a.client_id=client and a.photo_hash=hash) then return jsonb_build_object('result','repeat','missing',step->'missing'); end if;
 path:=c.creator_id||'/'||client||'/views/'||object_id;
 if not exists(select from storage.objects where bucket_id='client-progress' and name=path) then raise exception 'Photo unavailable'; end if;
 insert into public.client_activity(client_id,event_key,kind,body,asset,photo_set,photo_view,photo_facing,photo_hash,workout_date)
 values(client,'photo:'||set_key||':'||view_name,'progress',concat(case when set_key='starting' then 'Starting photos' else 'Friday check-in' end,' · ',initcap(view_name)),
 path,set_key,view_name,case when view_name='side' then facing end,hash,(now() at time zone coalesce(c.routine_zone,'UTC'))::date);
 step:=public.coach_photo_set(client);
 left_count:=jsonb_array_length(step->'missing');
 if left_count=0 then
   if set_key='starting' then
     update public.coach_client_intake set photo_saved_at=now(),photo_skipped_at=null where client_key=client;
   else
     insert into public.coaching_jobs(client_id,job_key,kind,input) values(client,'photo-review:'||set_key,'revise',jsonb_build_object('photoSet',set_key)) on conflict(client_id,job_key) do nothing;
   end if;
 end if;
 return jsonb_build_object('result','saved','missing',step->'missing');
end $$;
revoke all on function public.save_coach_photo_view(uuid,text,text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.save_coach_photo_view(uuid,text,text,text,text,uuid) to service_role;

create or replace function public.client_baseline_step(client uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'introduced', private.starter_introduced(c.client_key),
    'trainer', t.name,
    'prompt', format('Your illustrated photo guide: https://coachlineai.github.io/photo-guide/ — when you’re ready, send one photo at a time with FRONT, BACK or SIDE in the caption. Your AI coach and %s use these for Friday check-ins. You can also skip the guide and ask me a question.', coalesce(t.name,'your trainer')))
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
 'photoSet',a.photo_set,'photoView',a.photo_view,'kcal',a.kcal,'macros',a.meal_nutrients) order by a.created_at,a.id) from public.client_activity a
 where a.client_id=c.client_key
 and (a.kind not in ('meal','workout','workout_schedule') or c.photo_saved_at is not null or c.birth_date>current_date-interval '18 years')
 and (a.kind not in ('burn','meal_log') or c.birth_date <= (current_date-interval '18 years')::date) and a.kind in ('meal','workout','meal_log','burn','workout_done','checkin_note','review','friday','progress','client_status','meal_done','workout_schedule')), '[]'::jsonb))
 from public.coach_client_intake c join public.coach_preview_sessions s using(creator_id) where c.client_key=private.progress_client(ticket)
$$;

create function public.creator_start_photo(client uuid) returns text language sql stable security definer set search_path='' as $$
 select coalesce((select a.asset from public.client_activity a where a.client_id=client and photo_set='starting' and photo_view='front'),
 c.creator_id||'/'||client||'/before') from public.coach_client_intake c
 where c.client_key=client and c.creator_id=(select auth.uid()) and c.photo_saved_at is not null and c.photo_consent_at is not null;
$$;
revoke all on function public.creator_start_photo(uuid) from public,anon;
grant execute on function public.creator_start_photo(uuid) to authenticated;

create function private.accepted_coach_view(object_name text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.client_activity a join public.coach_client_intake c on c.client_key=a.client_id
 where a.asset=object_name and a.photo_view is not null and c.creator_id=(select auth.uid())
 and c.photo_consent_at is not null and c.photo_consent_version='progress-photos-v2')
$$;
revoke all on function private.accepted_coach_view(text) from public,anon;
grant execute on function private.accepted_coach_view(text) to authenticated;
alter policy "Creator reads own client progress photos" on storage.objects using
 (bucket_id='client-progress' and (storage.foldername(name))[1]=(select auth.uid())::text
  and case split_part(name,'/',3) when 'burn' then true when 'views' then private.accepted_coach_view(name)
  else private.enrolled_photo_allowed(name) end);

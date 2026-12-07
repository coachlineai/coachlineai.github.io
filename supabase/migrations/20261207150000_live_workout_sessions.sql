create table private.workout_pilot_members(client_id uuid primary key references public.coach_client_intake(client_key) on delete cascade);
alter table private.workout_pilot_members enable row level security;
revoke all on private.workout_pilot_members from public,anon,authenticated;
create function public.workout_pilot_enabled(member uuid) returns boolean language sql stable security definer set search_path='' as $$
select exists(select from private.workout_pilot_members where client_id=member)
$$;
revoke all on function public.workout_pilot_enabled(uuid) from public,anon,authenticated;
grant execute on function public.workout_pilot_enabled(uuid) to service_role;
create table private.live_workouts(
 client_id uuid primary key references public.coach_client_intake(client_key) on delete cascade,
 day date not null, session_id uuid not null, revision bigint not null, items text[] not null,
 finished int[] not null default '{}', active boolean not null, due_at timestamptz not null
);
alter table private.live_workouts enable row level security;
create function public.workout_snapshot(member uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select to_jsonb(s)||jsonb_build_object('reminders',c.routine_reminders) from private.live_workouts s join public.coach_client_intake c on c.client_key=s.client_id
 where public.workout_pilot_enabled(member) and s.client_id=member and not c.coaching_paused and not c.creator_takeover and c.coaching_processing_consent_at is not null
 and not exists(select from private.creator_conversations v join private.creator_directory_line l on l.phone_line=v.line
 left join private.page_coaching_owners o on o.page_id=v.page_id
 where v.phone=c.phone and (v.paused or o.creator_id is distinct from c.creator_id))
 and s.day=(now() at time zone coalesce(c.routine_zone,'UTC'))::date
$$;
create function public.apply_workout_turn(member uuid,handle text,expected bigint,action text,lineup text[],checked int[],reply text)
returns boolean language plpgsql security definer set search_path='' as $$
declare c public.coach_client_intake; s private.live_workouts; d date; list text; token text:='live-turn:'||handle; job jsonb;
begin
 select * into strict c from public.coach_client_intake where client_key=member for update;
 if not public.workout_pilot_enabled(member) or c.coaching_paused or c.creator_takeover or c.coaching_processing_consent_at is null or c.daily_step is distinct from 'active' then return false; end if;
 if exists(select from public.coaching_jobs where client_id=member and job_key=token) then return true; end if;
 d:=(now() at time zone coalesce(c.routine_zone,'UTC'))::date;
 select * into s from private.live_workouts where client_id=member and day=d;
 if coalesce(s.revision,0)<>expected then raise exception 'Workout changed, retry turn'; end if;
 if action='start' then
   if coalesce(s.active,false) or coalesce(cardinality(lineup),0) not between 1 and 20 or exists(select from unnest(lineup) x where x is null or length(trim(x)) not between 1 and 180) then return false; end if;
   s.session_id:=gen_random_uuid(); s.items:=lineup; s.finished:='{}'; s.active:=true;
 elsif s.active is not true or action not in ('progress','finish','stop') then return false;
 end if;
 if exists(select from unnest(checked) i where i is null or i<1 or i>cardinality(s.items)) then return false; end if;
 s.finished:=array(select distinct i from unnest(s.finished||coalesce(checked,'{}')) i order by i);
 s.active:=action not in ('finish','stop') and cardinality(s.finished)<cardinality(s.items);
 s.revision:=expected+1;
 select string_agg((case when i=any(s.finished) then '✅ ' else '⌛️ ' end)||s.items[i],chr(10) order by i) into list from generate_subscripts(s.items,1) i;
 insert into private.live_workouts values(member,d,s.session_id,s.revision,s.items,s.finished,s.active,now()+interval '15 minutes')
 on conflict(client_id) do update set (day,session_id,revision,items,finished,active,due_at)=(excluded.day,excluded.session_id,excluded.revision,excluded.items,excluded.finished,excluded.active,excluded.due_at);
 insert into public.client_activity(client_id,event_key,kind,body,workout_date,workout_session)
 values(member,token,'workout_schedule',list,d,s.session_id::text);
 if not s.active and action<>'stop' then
 insert into public.client_activity(client_id,event_key,kind,body,workout_date,workout_session)
 values(member,token||':finish','workout_done','Client reported the session complete.',d,s.session_id::text);
 end if;
 job:=jsonb_build_object('sessionId',s.session_id,'revision',s.revision,'message',reply,'list',list,'mealHandoff',not s.active and action<>'stop');
 delete from private.exercise_timers where client_id=member;
 insert into public.coaching_jobs(client_id,job_key,kind,input) values(member,token,'reply',job);
 return true;
end $$;
create function private.tick_live_workouts() returns void language sql security definer set search_path='' as $$
 with due as (update private.live_workouts s set due_at=now()+interval '15 minutes' from public.coach_client_intake c
 where public.workout_pilot_enabled(s.client_id) and c.client_key=s.client_id and s.active and s.due_at<=now() and c.routine_reminders and not c.coaching_paused and not c.creator_takeover and c.coaching_processing_consent_at is not null
 and (now() at time zone coalesce(c.routine_zone,'UTC'))::date=s.day and extract(hour from now() at time zone coalesce(c.routine_zone,'UTC')) between 8 and 20
 returning s.*)
 insert into public.coaching_jobs(client_id,job_key,kind,input)
 select client_id,'live-check:'||session_id||':'||extract(epoch from due_at)::bigint,'reply',
 jsonb_build_object('sessionId',session_id,'revision',revision,'liveCheck',true,'expires',due_at)
 from due on conflict(client_id,job_key) do nothing
$$;
create function private.workout_photo_touch() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.kind in ('workout_snap','burn_file') then
   update private.live_workouts set due_at=now()+interval '15 minutes'
   where client_id=new.client_id and active and day=new.workout_date and session_id::text=new.workout_session;
 end if;
 return new;
end $$;
revoke all on function private.workout_photo_touch() from public,anon,authenticated;
create trigger live_workout_photo after insert on public.client_activity for each row when(new.kind in ('workout_snap','burn_file')) execute function private.workout_photo_touch();
create function public.creator_working_out() returns bigint language sql stable security definer set search_path='' as $$
 select count(*) from private.live_workouts s join public.coach_client_intake c on c.client_key=s.client_id
 where c.creator_id=auth.uid() and s.active and not c.coaching_paused and c.coaching_processing_consent_at is not null
 and s.day=(now() at time zone coalesce(c.routine_zone,'UTC'))::date
$$;
revoke all on function private.tick_live_workouts(),public.workout_snapshot(uuid),public.apply_workout_turn(uuid,text,bigint,text,text[],int[],text),public.creator_working_out() from public,anon,authenticated;
grant execute on function public.workout_snapshot(uuid),public.apply_workout_turn(uuid,text,bigint,text,text[],int[],text) to service_role;
grant execute on function public.creator_working_out() to authenticated;
select cron.schedule('coachline-live-workout-check','* * * * *','select private.tick_live_workouts()');

create function public.change_workout_goal(member uuid,handle text,goal text) returns boolean language plpgsql security definer set search_path='' as $$
declare key text:='goal-change:'||handle;
begin
 perform 1 from public.coach_client_intake where client_key=member and daily_step='active' and not coaching_paused and not creator_takeover and coaching_processing_consent_at is not null for update;
 if not found or not public.workout_pilot_enabled(member) or goal not in ('Gain weight','Lose weight','Maintain') then return false; end if;
 if exists(select from public.coaching_jobs where client_id=member and job_key=key) then return true; end if;
 update public.coach_client_intake set coaching_goal=goal,target_weight_kg=null,weekly_pace_lb=null where client_key=member and coaching_goal is distinct from goal;
 insert into public.coaching_jobs(client_id,job_key,kind,input) values(member,key,'reply',jsonb_build_object('message','Your coaching goal is now '||lower(goal)||'.'));
 return true;
end $$;
revoke all on function public.change_workout_goal(uuid,text,text) from public,anon,authenticated;
grant execute on function public.change_workout_goal(uuid,text,text) to service_role;

create function public.finish_live_workout(ticket uuid,session uuid) returns boolean language plpgsql security definer set search_path='' as $$
declare member uuid:=private.progress_client(ticket); s private.live_workouts;
begin
 if member is null then return false; end if;
 perform 1 from public.coach_client_intake where client_key=member for update;
 select * into s from private.live_workouts where client_id=member and session_id=session;
 if not found or public.workout_snapshot(member) is null then return false; end if;
 if not s.active then return exists(select from public.client_activity where client_id=member and workout_session=session::text and kind='workout_done'); end if;
 return public.apply_workout_turn(member,'dashboard:'||session,s.revision,'finish','{}','{}','Workout complete. Let’s check the rest of today’s meals.');
end $$;
revoke all on function public.finish_live_workout(uuid,uuid) from public;
grant execute on function public.finish_live_workout(uuid,uuid) to anon,authenticated;

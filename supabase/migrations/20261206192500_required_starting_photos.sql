CREATE OR REPLACE FUNCTION public.complete_adult_intake(ticket uuid, client_name text, client_sex text, weekly text, dob date, referral text, calorie_apps boolean, fitness_apps boolean, height numeric, weight numeric, has_trainer boolean, goal text, target_kg numeric, weekly_lb numeric, barrier text, styles text[], session_length text, allergies text[], other_food text, motivation text, accept_version text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin

 if (accept_version is null or accept_version <> 'progress-photos-v2') or dob is null or dob>current_date-interval '18 years' then return false; end if;
 if not exists(select from public.coach_client_intake where invite=ticket and issued_at>=now()-interval '48 hours' and not coaching_paused for update) then return false; end if;
 if not public.finish_coach_intake(ticket,client_name,client_sex,weekly,dob,referral,calorie_apps,fitness_apps,height,weight,has_trainer,goal,target_kg,weekly_lb,barrier,styles,session_length,allergies,other_food,motivation) then return false; end if;
 return public.accept_intake_photos(ticket,accept_version);
end $function$;

CREATE OR REPLACE FUNCTION public.advance_daily_coaching(member uuid, expected text, next_step text, message_key text, preferences jsonb, payload jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c public.coach_client_intake%rowtype;
begin
 select * into c from public.coach_client_intake where client_key=member for update;
 if c.completed_at is null or c.coaching_processing_consent_at is null or c.coaching_paused or c.creator_takeover or c.birth_date is null or c.birth_date>current_date-interval '18 years'
 or not public.daily_coaching_access(c.creator_id,c.phone) or not public.pilot_client_ready(c.creator_id,c.phone) then return false; end if;
 if exists(select from public.coaching_jobs where client_id=member and job_key='daily:'||message_key) then return true; end if;
 if c.daily_step<>expected then return false; end if;
 if payload ? 'priorGymRevision' and coalesce(c.daily_preferences#>>'{gymLookup,revision}','')<>(payload->>'priorGymRevision') then return false; end if;
 if c.photo_saved_at is null and (payload ? 'skipPhoto' or (expected='photo' and next_step<>'photo') or payload ? 'planPart') then return false; end if;
 insert into public.coaching_jobs(client_id,job_key,kind,input) values(member,'daily:'||message_key,'reply',payload);
 update public.coach_client_intake set daily_preferences=daily_preferences||preferences,daily_step=next_step where client_key=member;
 return true;
end $function$;

CREATE OR REPLACE FUNCTION private.photo_choice_to_meal()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if new.daily_step='photo' and new.photo_saved_at is not null then
 perform public.advance_daily_coaching(new.client_key,'photo','allergies','photo-choice','{}','{"allergyPrompt":true}');
 end if;
 if old.photo_saved_at is null and new.photo_saved_at is not null then
   update public.coaching_jobs set next_at=now() where client_id=new.client_key and state='queued'
     and (input ? 'planPart' or kind='revise' or input ? 'dailyList');
 end if;
 return new;
end $function$;

CREATE OR REPLACE FUNCTION public.client_baseline_step(client uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'introduced', private.starter_introduced(c.client_key),
    'trainer', t.name,
    'prompt', format('Your illustrated photo guide: https://coachlineai.github.io/photo-guide/ — when you’re ready, send one photo at a time with FRONT, BACK or SIDE in the caption. Your AI coach and %s use these for Friday check-ins. You can keep asking questions while completing the required starting set.', coalesce(t.name,'your trainer')))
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
$function$;

create or replace function public.required_starting_views(client uuid)
returns text[] language sql stable security definer set search_path='' as $$
 select case when exists(select from public.coach_client_intake c where c.client_key=client and c.completed_at is not null
    and c.photo_saved_at is null and c.photo_consent_at is null and c.photo_skipped_at is not null
    and c.coaching_processing_consent_at is not null and not c.coaching_paused and not c.creator_takeover
    and c.birth_date<=current_date-interval '18 years') then array['permission']::text[]
 else array(select v from unnest(array['front','back','side']) v
  where exists(select from public.coach_client_intake c where c.client_key=client and c.completed_at is not null
    and c.photo_saved_at is null and c.photo_consent_version='progress-photos-v2' and c.photo_consent_at is not null
    and c.coaching_processing_consent_at is not null and not c.coaching_paused and not c.creator_takeover
    and c.birth_date<=current_date-interval '18 years')
  and not exists(select from public.client_activity a where a.client_id=client and a.photo_set='starting' and a.photo_view=v)) end;
$$;
revoke all on function public.required_starting_views(uuid) from public,anon,authenticated;
grant execute on function public.required_starting_views(uuid) to service_role;

-- A plan waiting for a starting set must not block new questions from the client.
CREATE OR REPLACE FUNCTION public.claim_coaching_job()
 RETURNS SETOF public.coaching_jobs
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  with chosen as (
    select j.id from public.coaching_jobs j
    join public.coach_client_intake c on c.client_key=j.client_id
    where j.state in ('queued','working') and j.next_at<=now()
      and (c.photo_saved_at is not null or not (j.input ? 'planPart' or j.kind='revise' or j.input ? 'dailyList'))
      and not c.coaching_paused and c.coaching_processing_consent_at is not null
      and public.coach_has_paid_access(c.creator_id,c.phone)
      and not exists (
        select from public.coaching_jobs other
        where other.client_id=j.client_id and other.id<>j.id and (
          other.state in ('working','sending') and (other.id<j.id or j.state='queued')
          or j.state='queued' and other.id<j.id and other.state='queued'
            and (c.photo_saved_at is not null or not (other.input ? 'planPart' or other.kind='revise' or other.input ? 'dailyList')) and not (
            j.job_key like 'voice:%' and other.job_key='dashboard-baseline-invite'
            and other.attempts>0 and other.next_at>now()
          )
        )
      )
    order by j.id limit 1 for update of j,c skip locked
  )
  update public.coaching_jobs j set state='working',lease=gen_random_uuid(),
    attempts=attempts+1,next_at=now()+interval '5 minutes'
  from chosen where j.id=chosen.id returning j.*;
$function$;

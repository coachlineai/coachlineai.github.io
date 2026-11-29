alter table public.coach_client_intake add column photo_consent_at timestamptz, add column photo_consent_version text;

create or replace function public.check_coach_intake_age(ticket uuid, dob date)
returns text language plpgsql security definer set search_path='' as $$
declare
  client public.coach_client_intake;
  cutoff date := (current_date - interval '18 years')::date;
begin
  select * into client from public.coach_client_intake
    where invite=ticket and issued_at>=now()-interval '48 hours' for update;
  if not found or dob is null or dob not between date '1900-01-01' and current_date then
    return 'invalid';
  end if;
  if dob>cutoff then
    update public.coach_client_intake set eligible_on=(dob+interval '18 years')::date
      where invite=ticket and birth_date is null;
    return 'underage';
  end if;
  if client.birth_date>cutoff then return 'underage'; end if;
  -- A date entered on the picker is provisional until the profile is submitted.
  if client.birth_date is null and client.eligible_on is not null then
    update public.coach_client_intake set eligible_on=null where invite=ticket;
  end if;
  return 'eligible';
end $$;

create function public.intake_photo_notice(ticket uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('trainer',coalesce((
   select nullif(trim(p.content->>'name'),'') from private.client_contact_requests r
   join public.published_pages p using(page_id)
   where r.creator_id=c.creator_id and r.phone=c.phone
   order by r.bound_at desc nulls last,r.consent_at desc,r.request_id limit 1),'your assigned fitness trainer'),
   'complete',c.completed_at is not null)
 from public.coach_client_intake c where c.invite=ticket and c.issued_at>=now()-interval '48 hours'
 and not c.coaching_paused and (c.birth_date is null or c.birth_date<=current_date-interval '18 years');
$$;
revoke all on function public.intake_photo_notice(uuid) from public;
grant execute on function public.intake_photo_notice(uuid) to anon,authenticated;

-- An existing client's original, completed questionnaire stays intact.
create function public.accept_intake_photos(ticket uuid,accept_version text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if accept_version is distinct from 'progress-photos-v1' then return false; end if;
 update public.coach_client_intake set photo_consent_version=accept_version,photo_consent_at=coalesce(photo_consent_at,now())
 where invite=ticket and completed_at is not null and issued_at>=now()-interval '48 hours'
 and not coaching_paused and birth_date<=current_date-interval '18 years';
 return found;
end $$;
revoke all on function public.accept_intake_photos(uuid,text) from public;
grant execute on function public.accept_intake_photos(uuid,text) to anon,authenticated;

create function public.photo_review_ticket(client uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid;
begin
 update public.coach_client_intake set
   invite=case when invite is null or issued_at<now()-interval '48 hours' then gen_random_uuid() else invite end,
   issued_at=case when invite is null or issued_at<now()-interval '48 hours' then now() else issued_at end
 where client_key=client and completed_at is not null and not coaching_paused
   and birth_date<=current_date-interval '18 years' returning invite into result;
 return result;
end $$;
revoke all on function public.photo_review_ticket(uuid) from public,anon,authenticated;
grant execute on function public.photo_review_ticket(uuid) to service_role;
revoke execute on function public.finish_coach_intake(uuid,text,text,text,date,text,boolean,boolean,numeric,numeric) from public,anon,authenticated;
revoke execute on function public.finish_coach_intake(uuid,text,text,text,date,text,boolean,boolean,numeric,numeric,boolean,text,numeric,numeric,text) from public,anon,authenticated;
revoke execute on function public.finish_coach_intake(uuid,text,text,text,date,text,boolean,boolean,numeric,numeric,boolean,text,numeric,numeric,text,text[],text,text[],text,text) from public,anon,authenticated;

create function public.complete_adult_intake(ticket uuid, client_name text, client_sex text, weekly text, dob date,
 referral text, calorie_apps boolean, fitness_apps boolean, height numeric, weight numeric,
 has_trainer boolean, goal text, target_kg numeric, weekly_lb numeric, barrier text,
 styles text[], session_length text, allergies text[], other_food text, motivation text, accept_version text) returns boolean language plpgsql security definer set search_path='' as $$
begin

 if accept_version is distinct from 'progress-photos-v1' or dob is null or dob>current_date-interval '18 years' then return false; end if;
 if not exists(select from public.coach_client_intake where invite=ticket and issued_at>=now()-interval '48 hours' and not coaching_paused for update) then return false; end if;
 if not public.finish_coach_intake(ticket,client_name,client_sex,weekly,dob,referral,calorie_apps,fitness_apps,height,weight,has_trainer,goal,target_kg,weekly_lb,barrier,styles,session_length,allergies,other_food,motivation) then return false; end if;
 return public.accept_intake_photos(ticket,accept_version);
end $$;
revoke all on function public.complete_adult_intake(uuid,text,text,text,date,text,boolean,boolean,numeric,numeric,boolean,text,numeric,numeric,text,text[],text,text[],text,text,text) from public;
grant execute on function public.complete_adult_intake(uuid,text,text,text,date,text,boolean,boolean,numeric,numeric,boolean,text,numeric,numeric,text,text[],text,text[],text,text,text) to anon,authenticated;

create or replace function public.confirm_test_checkout(client uuid,session_ref text,selected text,cents int) returns void language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(7026140);
 if exists(select from private.pilot_checkouts where client_id=client) then return; end if;
 if not exists(select from public.coach_client_intake c join private.client_contact_requests r on r.creator_id=c.creator_id and r.phone=c.phone where c.client_key=client and c.completed_at is not null and c.birth_date<=current_date-interval '18 years' and c.photo_consent_at is not null and not c.coaching_paused and r.status='verified' and r.bound_at is not null) then raise exception 'Finish messaging verification first'; end if;
 insert into private.pilot_checkouts(client_id,stripe_session,plan,amount) values(client,session_ref,selected,cents) on conflict(client_id) do nothing;
 perform public.record_coaching_consent(client,'sandbox-'||session_ref,true);
 insert into public.coaching_jobs(client_id,job_key,kind,input) values(client,'starter','starter','{}') on conflict do nothing;
end $$;

-- The trainer's own session is checked even if the storage object name is guessed.
create function private.enrolled_photo_allowed(object_name text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from public.coach_client_intake c where c.creator_id=(select auth.uid())
   and c.creator_id::text=split_part(object_name,'/',1) and c.client_key::text=split_part(object_name,'/',2)
   and c.birth_date<=current_date-interval '18 years' and c.photo_consent_at is not null)
$$;
revoke all on function private.enrolled_photo_allowed(text) from public,anon;
grant execute on function private.enrolled_photo_allowed(text) to authenticated;
alter policy "Creator reads own client progress photos" on storage.objects using
 (bucket_id='client-progress' and (storage.foldername(name))[1]=(select auth.uid())::text
  and (split_part(name,'/',3)='burn' or private.enrolled_photo_allowed(name)));

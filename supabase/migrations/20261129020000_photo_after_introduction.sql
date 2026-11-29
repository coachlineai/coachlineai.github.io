create function private.starter_introduced(client uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select from public.coaching_jobs where client_id=client and kind='starter' and state='done');
$$;
revoke all on function private.starter_introduced(uuid) from public,anon,authenticated;
grant execute on function private.starter_introduced(uuid) to service_role;

create function private.starting_photo_copy() returns text language sql immutable set search_path='' as $$
  select 'Would you like to add a starting photo for your Friday check-ins? In this chat, tap +, then Photos. Pick a fully clothed photo, type BEFORE in the caption, and send. You and your trainer can see it in your private gallery. Reply SKIP if you prefer.'::text;
$$;
revoke all on function private.starting_photo_copy() from public,anon,authenticated;

create or replace function public.claim_before_photo_request(owner_id uuid, sender text)
returns boolean language sql set search_path='' as $$
 with claimed as (update public.coach_client_intake set photo_claimed_at=now()
 where creator_id=owner_id and phone=sender and completed_at is not null
 and birth_date<=current_date-interval '18 years' and photo_requested_at is null
 and photo_saved_at is null and photo_skipped_at is null
 and (photo_claimed_at is null or photo_claimed_at<now()-interval '5 minutes')
 and coaching_processing_consent_at is not null and not coaching_paused
 and private.starter_introduced(client_key)
 and public.coach_has_paid_access(owner_id,sender) returning 1)
 select exists(select 1 from claimed);
$$;
revoke all on function public.claim_before_photo_request(uuid,text) from public,anon,authenticated;
grant execute on function public.claim_before_photo_request(uuid,text) to service_role;

-- A private dashboard holder can request one baseline invitation for their own line.
create or replace function public.client_photo_invite(ticket uuid, choice text default 'status')
returns text language plpgsql security definer set search_path='' as $$
declare client uuid:=private.progress_client(ticket); intake public.coach_client_intake%rowtype;
begin
  if client is null or choice is null or choice not in ('status','request','skip') then return null; end if;
  select * into intake from public.coach_client_intake where client_key=client for update;
  if intake.birth_date is null or intake.birth_date > current_date-interval '18 years' then return null; end if;
  if intake.photo_saved_at is not null then return 'saved'; end if;
  if intake.photo_skipped_at is not null then return 'skipped'; end if;
  if choice='skip' then
    update public.coach_client_intake set photo_skipped_at=now() where client_key=client;
    return 'skipped';
  end if;
  if not private.starter_introduced(client) then return null; end if;
  if choice='request' then
    insert into public.coaching_jobs(client_id,job_key,kind,input)
      values(client,'dashboard-baseline-invite','reply',jsonb_build_object('message',
        private.starting_photo_copy()))
      on conflict(client_id,job_key) do nothing;
    update public.coach_client_intake set photo_requested_at=coalesce(photo_requested_at,now()) where client_key=client;
  end if;
  if exists(select from public.coaching_jobs where client_id=client and job_key='dashboard-baseline-invite') then return 'requested'; end if;
  if intake.photo_requested_at is not null then return 'asked'; end if;
  return 'new';
end $$;
revoke all on function public.client_photo_invite(uuid,text) from public;
grant execute on function public.client_photo_invite(uuid,text) to anon,authenticated;

create function private.queue_starting_photo(client uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  update public.coach_client_intake c set photo_requested_at=now()
   where c.client_key=client and c.completed_at is not null and c.birth_date<=current_date-interval '18 years'
     and c.coaching_processing_consent_at is not null and not c.coaching_paused
     and c.photo_requested_at is null and c.photo_saved_at is null and c.photo_skipped_at is null
     and (c.photo_claimed_at is null or c.photo_claimed_at<now()-interval '5 minutes')
     and public.coach_has_paid_access(c.creator_id,c.phone);
  if found then
    insert into public.coaching_jobs(client_id,job_key,kind,input)
    values(client,'dashboard-baseline-invite','reply',jsonb_build_object('message',private.starting_photo_copy()))
    on conflict(client_id,job_key) do nothing;
  end if;
end $$;
revoke all on function private.queue_starting_photo(uuid) from public,anon,authenticated;

create function private.after_starter_introduction() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform private.queue_starting_photo(new.client_id);
  return new;
end $$;
revoke all on function private.after_starter_introduction() from public,anon,authenticated;
create trigger photo_after_starter_introduction after update of state on public.coaching_jobs
for each row when (new.kind='starter' and old.state is distinct from new.state and new.state='done')
execute function private.after_starter_introduction();

create or replace function private.ask_for_missing_baseline() returns trigger
language plpgsql security definer set search_path='' as $$
declare client uuid;
begin
  select c.client_key into client from public.coach_client_intake c
    where c.creator_id=new.creator_id and c.phone=new.client_phone;
  if private.starter_introduced(client) then perform private.queue_starting_photo(client); end if;
  return new;
end $$;

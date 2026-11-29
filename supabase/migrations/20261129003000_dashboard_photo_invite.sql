-- A private dashboard holder can request one baseline invitation for their own line.
create function public.client_photo_invite(ticket uuid, choice text default 'status')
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
  if choice='request' then
    insert into public.coaching_jobs(client_id,job_key,kind,input)
      values(client,'dashboard-baseline-invite','reply',jsonb_build_object('message',
        'Would you like to take a starting photo for your Friday check-ins? Send a fully clothed photo with BEFORE in the caption. You and your trainer can see it in your private gallery. You can also reply SKIP.'))
      on conflict(client_id,job_key) do nothing;
    update public.coach_client_intake set photo_requested_at=coalesce(photo_requested_at,now()) where client_key=client;
  end if;
  if exists(select from public.coaching_jobs where client_id=client and job_key='dashboard-baseline-invite') then return 'requested'; end if;
  if intake.photo_requested_at is not null then return 'asked'; end if;
  return 'new';
end $$;
revoke all on function public.client_photo_invite(uuid,text) from public;
grant execute on function public.client_photo_invite(uuid,text) to anon,authenticated;

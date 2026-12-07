-- Per coaching profile, not per webhook process. A failed/unconfirmed send still consumes the claim.
create table private.coach_wait_notice_state (
  client_id uuid primary key references public.coach_client_intake(client_key) on delete cascade,
  claimed_at timestamptz not null,
  recent_keys text[] not null
);
revoke all on private.coach_wait_notice_state from public, anon, authenticated;
create function public.claim_mathias_wait_notice(member uuid, notice_key text)
returns boolean language sql security definer set search_path='' as $$
  with approved as (
    select c.client_key, now() as ts, md5(notice_key) as digest
    from public.coach_client_intake c
    where c.client_key=member and not c.coaching_paused and not c.creator_takeover
      and c.coaching_processing_consent_at is not null
      and public.mathias_photo_pilot_enabled(c.creator_id)
      and length(notice_key) between 1 and 220
  ), claimed as (
    insert into private.coach_wait_notice_state as old (client_id,claimed_at,recent_keys)
    select client_key,ts,array[digest] from approved
    on conflict(client_id) do update
      set claimed_at=excluded.claimed_at,
          recent_keys=(excluded.recent_keys||old.recent_keys)[1:16]
      where old.claimed_at<=excluded.claimed_at-interval '90 seconds'
        and not excluded.recent_keys[1]=any(old.recent_keys)
    returning 1
  )
  select exists(select 1 from claimed)
$$;
revoke all on function public.claim_mathias_wait_notice(uuid,text) from public, anon, authenticated;
grant execute on function public.claim_mathias_wait_notice(uuid,text) to service_role;

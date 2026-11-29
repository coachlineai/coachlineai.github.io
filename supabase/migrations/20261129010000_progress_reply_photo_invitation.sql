-- Follow up on the client's own dashboard request when their original plan missed the invitation.
create function private.ask_for_missing_baseline() returns trigger
language plpgsql security definer set search_path='' as $$
declare client uuid;
begin
  update public.coach_client_intake c set photo_requested_at=now()
   where c.creator_id=new.creator_id and c.phone=new.client_phone and c.completed_at is not null
     and c.birth_date<=current_date-interval '18 years' and c.coaching_processing_consent_at is not null
     and not c.coaching_paused and c.photo_requested_at is null and c.photo_saved_at is null and c.photo_skipped_at is null
     and (c.photo_claimed_at is null or c.photo_claimed_at<now()-interval '5 minutes')
     and public.coach_has_paid_access(c.creator_id,c.phone)
   returning c.client_key into client;
  if client is not null then
    insert into public.coaching_jobs(client_id,job_key,kind,input)
    values(client,'dashboard-baseline-invite','reply',jsonb_build_object('message',
      'Would you like to add a starting photo before your next Friday check-in? Send a fully clothed photo with BEFORE in the caption. You and your trainer can see it in your private gallery. Reply SKIP if you prefer.'))
    on conflict(client_id,job_key) do nothing;
  end if;
  return new;
end $$;
revoke all on function private.ask_for_missing_baseline() from public,anon,authenticated;
create trigger missing_baseline_after_dashboard_reply after update of state on public.coach_phone_turns
for each row when (old.state is distinct from new.state and new.state='accepted' and new.answer='Shared a private dashboard link.')
execute function private.ask_for_missing_baseline();

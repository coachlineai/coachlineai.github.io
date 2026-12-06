-- Start the existing introduction and photo flow as soon as live access is granted.
create function private.start_live_coaching() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into public.coaching_jobs(client_id, job_key, kind)
    select c.client_key,'starter','starter' from public.coach_client_intake c
    where c.creator_id=new.creator_id and c.phone=new.client_phone
      and c.completed_at is not null and c.coaching_processing_consent_at is not null
      and c.birth_date <= (current_date - interval '18 years')::date and not c.coaching_paused
      and public.coach_has_paid_access(c.creator_id,c.phone)
    on conflict(client_id,job_key) do nothing;
  return new;
end $$;
revoke all on function private.start_live_coaching() from public,anon,authenticated;
create trigger start_live_coaching after insert or update of state,client_phone on public.coaching_orders
for each row when (new.state='active') execute function private.start_live_coaching();

-- Recover opted-in clients whose order was activated before this trigger existed.
insert into public.coaching_jobs(client_id,job_key,kind)
select c.client_key,'starter','starter' from public.coach_client_intake c
where c.completed_at is not null and c.coaching_processing_consent_at is not null and not c.coaching_paused
  and c.birth_date <= (current_date - interval '18 years')::date
  and exists(select from public.coaching_orders o where o.creator_id=c.creator_id and o.client_phone=c.phone
    and o.state='active' and (o.plan='once' or o.paid_through>now()))
on conflict(client_id,job_key) do nothing;

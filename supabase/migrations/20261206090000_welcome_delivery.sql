-- Keep provider retries from replaying a welcome after its separate link fails.
create table private.coach_welcome_parts (
  creator_id uuid not null references public.profiles(id) on delete cascade,
  handle text not null,
  part text not null check (part in ('welcome','link')),
  claimed_at timestamptz not null default now(),
  delivered boolean not null default false,
  primary key (creator_id,handle,part)
);
create function public.claim_welcome_part(owner_id uuid, inbound_handle text, message_part text)
returns text language plpgsql security definer set search_path='' as $$
begin
  insert into private.coach_welcome_parts as p (creator_id,handle,part)
    values(owner_id,inbound_handle,message_part)
    on conflict(creator_id,handle,part) do update set claimed_at=now()
      where not p.delivered and p.claimed_at < now()-interval '90 seconds';
  if found then return 'send'; end if;
  if exists(select from private.coach_welcome_parts where creator_id=owner_id and handle=inbound_handle and part=message_part and delivered)
    then return 'delivered'; end if;
  return 'busy';
end $$;
create function public.finish_welcome_part(owner_id uuid,inbound_handle text,message_part text,accepted boolean)
returns void language sql security definer set search_path='' as $$
  update private.coach_welcome_parts set delivered=accepted,claimed_at=case when accepted then now() else '-infinity'::timestamptz end
    where creator_id=owner_id and handle=inbound_handle and part=message_part and not delivered;
$$;
revoke all on function public.claim_welcome_part(uuid,text,text),public.finish_welcome_part(uuid,text,text,boolean) from public,anon,authenticated;
grant execute on function public.claim_welcome_part(uuid,text,text),public.finish_welcome_part(uuid,text,text,boolean) to service_role;

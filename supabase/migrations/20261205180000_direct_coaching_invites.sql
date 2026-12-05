-- Proof of an inbound text is separate from permission to receive coaching messages.
create table private.direct_coaching_invites (
  creator_id uuid not null references public.profiles(id) on delete cascade,
  phone text not null,
  page_id uuid not null references public.creator_pages(id) on delete cascade,
  phone_line text not null,
  token uuid not null unique default gen_random_uuid(),
  expires_at timestamptz not null default (now() + interval '48 hours'),
  primary key (creator_id, phone)
);
revoke all on private.direct_coaching_invites from public, anon, authenticated;

create function public.direct_coaching_invite(owner_id uuid, sender text, destination text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare page public.published_pages; invite private.direct_coaching_invites;
begin
  if sender is null or sender !~ '^[+][1-9][0-9]{7,14}$' or sender=destination then return null; end if;
  select p.* into page from public.published_pages p
    join private.page_coaching_owners o using(page_id)
    join public.coach_preview_sessions s on s.creator_id=o.creator_id
    where o.creator_id=owner_id and s.phone_line=destination
      and not exists(select from private.shared_messaging_gateway where phone_line=destination)
    order by p.page_id limit 1;
  if not found then return null; end if;
  -- The existing STOP/START handler updates this row even before consent.
  insert into public.coach_client_intake(creator_id,phone) values(owner_id,sender) on conflict do nothing;
  if exists(select from public.coach_client_intake where creator_id=owner_id and phone=sender and coaching_paused) then
    return jsonb_build_object('paused',true);
  end if;
  insert into private.direct_coaching_invites as i (creator_id,phone,page_id,phone_line)
    values(owner_id,sender,page.page_id,destination)
    on conflict (creator_id,phone) do update set page_id=excluded.page_id,phone_line=excluded.phone_line,
      token=case when i.expires_at<=now() or i.phone_line<>excluded.phone_line or i.page_id<>excluded.page_id then gen_random_uuid() else i.token end,
      expires_at=now()+interval '48 hours'
    returning * into invite;
  return jsonb_build_object('slug',page.slug,'token',invite.token);
end $$;
revoke all on function public.direct_coaching_invite(uuid,text,text) from public,anon,authenticated;
grant execute on function public.direct_coaching_invite(uuid,text,text) to service_role;

create function public.accept_direct_coaching_invite(ticket uuid, page_slug text, consent boolean, old_enough boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare i private.direct_coaching_invites; intake public.coach_client_intake;
begin
  if consent is not true or old_enough is not true then raise exception 'Confirm your age and messaging choices'; end if;
  select d.* into strict i from private.direct_coaching_invites d
    join public.published_pages p using(page_id)
    join private.page_coaching_owners o on o.page_id=p.page_id and o.creator_id=d.creator_id
    join public.coach_preview_sessions s on s.creator_id=o.creator_id and s.phone_line=d.phone_line
    where d.token=ticket and p.slug=page_slug and d.expires_at>now()
      and not exists(select from private.shared_messaging_gateway where phone_line=d.phone_line)
    for update of d;
  if exists(select from public.coach_client_intake where creator_id=i.creator_id and phone=i.phone and coaching_paused) then
    raise exception 'Messaging paused';
  end if;
  insert into private.client_contact_requests(creator_id,page_id,phone,bound_at,assigned_line)
    values(i.creator_id,i.page_id,i.phone,now(),i.phone_line)
    on conflict(page_id,phone) do update set bound_at=now(),assigned_line=excluded.assigned_line
    where private.client_contact_requests.creator_id=excluded.creator_id;
  if not found then raise exception 'Page owner changed'; end if;
  delete from private.launch_waitlist where creator_id=i.creator_id and phone=i.phone;
  insert into public.coach_client_intake as c (creator_id,phone) values(i.creator_id,i.phone)
    on conflict(creator_id,phone) do update set
      invite=case when c.issued_at<=now()-interval '48 hours' then gen_random_uuid() else c.invite end,
      issued_at=case when c.issued_at<=now()-interval '48 hours' then now() else c.issued_at end
    returning * into intake;
  return intake.invite;
end $$;
revoke all on function public.accept_direct_coaching_invite(uuid,text,boolean,boolean) from public;
grant execute on function public.accept_direct_coaching_invite(uuid,text,boolean,boolean) to anon,authenticated;

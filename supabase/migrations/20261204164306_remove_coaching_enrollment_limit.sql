-- Older clients still call the availability and waitlist RPCs from cached pages.
create or replace function public.launch_is_full(page_slug text)
returns boolean language sql stable security definer set search_path = '' as $$
  select false
  from public.published_pages p
  join private.page_coaching_owners o using (page_id)
  where p.slug = page_slug;
$$;

create or replace function public.join_launch_waitlist(
  page_slug text, mobile text, consent boolean, old_enough boolean
) returns text language plpgsql security definer set search_path = '' as $$
begin
  if consent is not true or old_enough is not true or mobile is null or mobile !~ '^[+][1-9][0-9]{7,14}$' then
    raise exception 'Check number and consent';
  end if;
  if not exists (
    select from public.published_pages p
    join private.page_coaching_owners o using (page_id)
    where p.slug = page_slug
  ) then
    raise exception 'This page is not accepting clients yet';
  end if;
  return 'register';
end;
$$;

create or replace function public.request_client_messaging(
  page_slug text, mobile text, consent boolean, old_enough boolean, browser_ref uuid
) returns void language plpgsql security definer set search_path = '' as $$
declare
  page public.published_pages;
  owner_id uuid;
begin
  if browser_ref is null or mobile is null or consent is not true or old_enough is not true
    or mobile !~ '^[+][1-9][0-9]{7,14}$' then
    raise exception 'Check your number and choices';
  end if;

  select * into strict page from public.published_pages where slug = page_slug;
  select coalesce(
    (select creator_id from private.page_coaching_owners where page_id = page.page_id),
    (select user_id from public.page_members where page_id = page.page_id order by user_id limit 1)
  ) into owner_id;
  if owner_id is null then
    raise exception 'This page is not accepting clients yet';
  end if;

  insert into private.client_contact_requests (creator_id, page_id, phone)
  values (owner_id, page.page_id, mobile)
  on conflict (page_id, phone) do nothing;

  insert into private.client_registration_visits (ref, request_id)
  select browser_ref, r.request_id from private.client_contact_requests r
  where r.page_id = page.page_id and r.phone = mobile
  on conflict do nothing;

  delete from private.launch_waitlist w where w.creator_id = owner_id and w.phone = mobile;
end;
$$;

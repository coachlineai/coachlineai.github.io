create table private.launch_waitlist(
 creator_id uuid not null references auth.users on delete cascade,
 phone text not null check(phone ~ '^[+][1-9][0-9]{7,14}$'),
 joined_at timestamptz not null default now(),
 primary key(creator_id,phone));
alter table private.launch_waitlist enable row level security;
revoke all on private.launch_waitlist from public,anon,authenticated;
create function private.launch_signups(owner_id uuid) returns int language sql stable set search_path='' as $$
 select count(distinct r.phone)::int from private.client_contact_requests r where r.creator_id=owner_id
 and not exists(select from private.creator_contact_requests cr where cr.creator_id=owner_id and cr.phone=r.phone);
$$;
revoke all on function private.launch_signups(uuid) from public,anon,authenticated;
create function public.launch_is_full(page_slug text) returns boolean language sql stable security definer set search_path='' as $$
 select private.launch_signups(o.creator_id)>=8 from public.published_pages p join private.page_coaching_owners o using(page_id) where p.slug=page_slug;
$$;
grant execute on function public.launch_is_full(text) to anon,authenticated;
create function public.creator_launch_counts() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('signups',private.launch_signups(auth.uid()),'waiting',(select count(*) from private.launch_waitlist where creator_id=auth.uid()));
$$;
revoke all on function public.creator_launch_counts() from public,anon;
grant execute on function public.creator_launch_counts() to authenticated;
create function public.join_launch_waitlist(page_slug text,mobile text,consent boolean,old_enough boolean) returns text language plpgsql security definer set search_path='' as $$
declare owner_id uuid;
begin
 if consent is not true or old_enough is not true or mobile is null or mobile !~ '^[+][1-9][0-9]{7,14}$' then raise exception 'Check number and consent'; end if;
 select o.creator_id into strict owner_id from public.published_pages p join private.page_coaching_owners o using(page_id) where p.slug=page_slug;
 perform pg_advisory_xact_lock(7026140);
 if private.launch_signups(owner_id)<8 or exists(select from private.creator_contact_requests where creator_id=owner_id and phone=mobile) or exists(select from private.client_contact_requests r where r.creator_id=owner_id and r.phone=mobile) then return 'register'; end if;
 insert into private.launch_waitlist(creator_id,phone) values(owner_id,mobile) on conflict do nothing;
 return 'waiting';
end $$;
grant execute on function public.join_launch_waitlist(text,text,boolean,boolean) to anon,authenticated;
create or replace function public.request_client_messaging(page_slug text,mobile text,consent boolean,old_enough boolean,browser_ref uuid) returns void
language plpgsql security definer set search_path='' as $$
declare page public.published_pages; owner_id uuid;
begin
 if browser_ref is null or mobile is null or not (consent is true and old_enough is true and mobile ~ '^[+][1-9][0-9]{7,14}$') then raise exception 'Check your number and choices'; end if;
 select * into strict page from public.published_pages where slug=page_slug;
 select coalesce((select creator_id from private.page_coaching_owners where page_id=page.page_id),
 (select user_id from public.page_members where page_id=page.page_id order by user_id limit 1)) into owner_id;
 if owner_id is null then raise exception 'This page is not accepting clients yet'; end if;
 perform pg_advisory_xact_lock(7026140);
 if not exists(select from private.client_contact_requests r where r.creator_id=owner_id and r.phone=mobile)
 and not exists(select from private.creator_contact_requests cr where cr.creator_id=owner_id and cr.phone=mobile)
 and private.launch_signups(owner_id)>=8 then raise exception 'The eight pilot spots are reserved'; end if;
 delete from private.launch_waitlist w where w.creator_id=owner_id and w.phone=mobile;
 insert into private.client_contact_requests(creator_id,page_id,phone) values(owner_id,page.page_id,mobile) on conflict(page_id,phone) do nothing;
 insert into private.client_registration_visits(ref,request_id)
 select browser_ref,request_id from private.client_contact_requests where page_id=page.page_id and phone=mobile on conflict do nothing;
end $$;
create or replace function public.request_creator_self_test(page_slug text,mobile text,consent boolean,old_enough boolean,browser_ref uuid)
returns void language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); page uuid;
begin
 if not private.active_session() or consent is distinct from true or old_enough is distinct from true or browser_ref is null then raise exception 'Confirm your account and messaging choices'; end if;
 select p.id into strict page from public.creator_pages p join private.page_coaching_owners o on o.page_id=p.id
 where p.slug=page_slug and o.creator_id=me;
 if not exists(select from private.creator_contact_requests c where c.creator_id=me and c.phone=mobile and c.consent_at is not null) then raise exception 'Use your signup mobile number'; end if;
 perform pg_advisory_xact_lock(7026140);
 insert into private.client_contact_requests(creator_id,page_id,phone) values(me,page,mobile) on conflict(page_id,phone) do nothing;
 insert into private.client_registration_visits(ref,request_id) select browser_ref,r.request_id from private.client_contact_requests r where r.creator_id=me and r.page_id=page and r.phone=mobile on conflict do nothing;
end $$;

create function public.launch_self_test(owner_id uuid,sender text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from private.creator_contact_requests where creator_id=owner_id and phone=sender and consent_at is not null);
$$;
revoke all on function public.launch_self_test(uuid,text) from public,anon,authenticated;
grant execute on function public.launch_self_test(uuid,text) to service_role;
create function public.creator_signup_slug() returns text language sql stable security definer set search_path='' as $$
 select p.slug from public.published_pages p join private.page_coaching_owners o using(page_id) where o.creator_id=auth.uid() order by p.slug limit 1;
$$;
revoke all on function public.creator_signup_slug() from public,anon;
grant execute on function public.creator_signup_slug() to authenticated;

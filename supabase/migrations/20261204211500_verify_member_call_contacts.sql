alter table private.client_contact_requests
  add column call_name text,
  add column call_email_tag text;
alter table public.coaching_orders add column call_email_tag text;

-- Called only by the authenticated phone transport after it verifies this caller's phone.
-- Contact details alone never grant membership or access to a plan.
create function public.member_call_contact(owner_id uuid, sender text, spoken_name text, email_tag text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  contact private.client_contact_requests;
  known_name text;
  billing_tags text[];
begin
  if email_tag is not null and email_tag !~ '^[0-9a-f]{64}$' then return 'ask_email'; end if;
  select * into contact from private.client_contact_requests
    where creator_id = owner_id and phone = sender and consent_at is not null and bound_at is not null
    order by bound_at desc, request_id limit 1 for update;
  if not found then return 'unavailable'; end if;

  select nullif(btrim(first_name), '') into known_name from public.coach_client_intake
    where creator_id = owner_id and phone = sender;
  known_name := coalesce(known_name, contact.call_name, left(nullif(btrim(spoken_name), ''), 100));
  if known_name is null then return 'ask_name'; end if;
  if contact.call_name is null and nullif(btrim(spoken_name), '') is not null then
    update private.client_contact_requests set call_name = known_name where request_id = contact.request_id;
  end if;

  select array_agg(distinct o.call_email_tag) into billing_tags from public.coaching_orders o
    where o.creator_id = owner_id and o.client_phone = sender and o.state = 'active' and o.call_email_tag is not null;
  if billing_tags is not null then
    if email_tag is null or email_tag = any(billing_tags) then return 'ready'; end if;
    return 'email_mismatch';
  end if;
  if contact.call_email_tag is not null then
    if email_tag is null or email_tag = contact.call_email_tag then return 'ready'; end if;
    return 'email_mismatch';
  end if;
  if email_tag is null then return 'ask_email'; end if;
  update private.client_contact_requests set call_email_tag = email_tag where request_id = contact.request_id;
  return 'ready';
end $$;
revoke all on function public.member_call_contact(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.member_call_contact(uuid,text,text,text) to service_role;

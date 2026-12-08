-- Capture an independent preference only. No provider, delivery job or marketing audience is enabled.
create table private.creator_offer_preferences (
  client_id uuid primary key references public.coach_client_intake(client_key) on delete cascade,
  enabled boolean not null default false,
  dismissed boolean not null default false
);
create table private.creator_offer_preference_events (
  id bigint generated always as identity primary key,
  client_id uuid not null references public.coach_client_intake(client_key) on delete cascade,
  creator_id uuid not null references auth.users(id) on delete cascade,
  version text not null,
  disclosure text not null,
  source text not null check (source in ('dashboard','onboarding')),
  enabled boolean not null,
  saved_at timestamptz not null default clock_timestamp()
);
alter table private.creator_offer_preferences enable row level security;
alter table private.creator_offer_preference_events enable row level security;
revoke all on private.creator_offer_preferences, private.creator_offer_preference_events from public, anon, authenticated;

create function public.client_creator_offer_preference(ticket uuid,p_source text,p_action text,p_disclosure text default null)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare c public.coach_client_intake; saved private.creator_offer_preferences; trainer text; disclosure text;
begin
  if ticket is null or p_source is null or p_action is null then return null; end if;
  if p_source='dashboard' then
    select * into c from public.coach_client_intake where client_key=private.progress_client(ticket);
  elsif p_source='onboarding' and p_action='enable' then
    select * into c from public.coach_client_intake where invite=ticket and completed_at is not null and issued_at>=now()-interval '48 hours';
  else return null;
  end if;
  if c.client_key is null or c.birth_date is null or c.birth_date>current_date-interval '18 years' or not coalesce(private.creator_manual_verified(c),false) then return null; end if;
  if p_source='dashboard' and p_action not in ('read','enable','disable','dismiss') then return null; end if;
  if p_source='dashboard' and p_action in ('read','enable','dismiss') and not exists (
    select from public.coaching_orders o where o.creator_id=c.creator_id and o.client_phone=c.phone
    and o.session_id like 'cs\_live\_%' escape '\' and o.state='active' and (o.plan='once' or o.paid_through>now())
  ) then return null; end if;

  select nullif(trim(p.content->>'name'),'') into trainer
    from private.client_contact_requests r join public.published_pages p using(page_id)
    where r.creator_id=c.creator_id and r.phone=c.phone and r.status='verified' and r.bound_at is not null
    order by r.bound_at desc nulls last,r.consent_at desc,r.request_id limit 1;
  if trainer is null or char_length(trainer)>100 then return null; end if;
  disclosure:='Text me occasional offers from '||trainer||' through Coachline. Optional. Message and data rates may apply. Reply STOP to opt out.';
  if p_action='read' then
    select * into saved from private.creator_offer_preferences where client_id=c.client_key;
  else
    if p_action='enable' and p_disclosure is distinct from disclosure then return null; end if;
    insert into private.creator_offer_preferences(client_id) values(c.client_key) on conflict do nothing;
    select * into saved from private.creator_offer_preferences where client_id=c.client_key for update;
    if p_action='dismiss' or (p_action='disable' and not saved.enabled) then
      update private.creator_offer_preferences set dismissed=true where client_id=c.client_key returning * into saved;
    elsif (p_action='enable') is distinct from saved.enabled then
      update private.creator_offer_preferences set enabled=(p_action='enable'),dismissed=true where client_id=c.client_key returning * into saved;
      insert into private.creator_offer_preference_events(client_id,creator_id,version,disclosure,source,enabled)
        values(c.client_key,c.creator_id,'creator-offers-v1',disclosure,p_source,saved.enabled);
    end if;
  end if;
  return jsonb_build_object('creator',trainer,'disclosure',disclosure,'enabled',coalesce(saved.enabled,false),'dismissed',coalesce(saved.dismissed,false));
end $$;
revoke all on function public.client_creator_offer_preference(uuid,text,text,text) from public;
grant execute on function public.client_creator_offer_preference(uuid,text,text,text) to anon,authenticated;

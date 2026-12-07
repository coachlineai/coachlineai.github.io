-- Keep only the last local day for each greeting, without storing message content.
create table private.client_greeting_days (
  client_id uuid not null references public.coach_client_intake(client_key) on delete cascade,
  period text not null check (period in ('morning','afternoon','evening','night')),
  local_day date not null,
  primary key (client_id, period)
);
alter table private.client_greeting_days enable row level security;
revoke all on private.client_greeting_days from public, anon, authenticated;

create function public.record_client_greeting(member uuid, greeting_period text, received timestamptz)
returns void language sql security definer set search_path = '' as $$
  insert into private.client_greeting_days(client_id, period, local_day)
  select c.client_key, greeting_period,
    local_time::date - case when greeting_period='night' and local_time::time < time '08:00' then 1 else 0 end
  from public.coach_client_intake c
  cross join lateral (select received at time zone c.routine_zone as local_time) t
  where c.client_key=member and local_time is not null and c.coaching_processing_consent_at is not null
  on conflict (client_id, period) do update set local_day=excluded.local_day
    where client_greeting_days.local_day < excluded.local_day
$$;
create function public.client_greetings_on(member uuid, day date)
returns text[] language sql stable security definer set search_path = '' as $$
  select array(select g.period from private.client_greeting_days g where g.client_id=member and g.local_day=day)
$$;
revoke all on function public.record_client_greeting(uuid,text,timestamptz), public.client_greetings_on(uuid,date) from public, anon, authenticated;
grant execute on function public.record_client_greeting(uuid,text,timestamptz), public.client_greetings_on(uuid,date) to service_role;

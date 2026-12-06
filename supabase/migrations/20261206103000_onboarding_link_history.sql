alter table private.coach_welcome_parts
  add column client_key uuid references public.coach_client_intake(client_key) on delete cascade,
  add column link_stage text check (link_stage in ('age','onboarding'));

-- Older My Page greetings already recorded the client on their setup receipt.
update private.coach_welcome_parts p set client_key=r.greeting_client,link_stage='onboarding'
from public.coach_setup_replies r where p.creator_id=r.creator_id and p.handle=r.handle
  and p.part='link' and p.delivered and r.greeting_stage='onboarding' and r.greeting_client is not null;

create index coach_welcome_link_client on private.coach_welcome_parts(client_key,link_stage)
  where delivered and part='link';

create function public.onboarding_link_seen(owner_id uuid,sender text,stage_name text)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from private.coach_welcome_parts p join public.coach_client_intake c using(client_key)
   where c.creator_id=owner_id and c.phone=sender and p.creator_id=owner_id and p.link_stage=stage_name and p.part='link' and p.delivered)
$$;

create function public.finish_onboarding_link(owner_id uuid,sender text,inbound_handle text,stage_name text)
returns void language plpgsql security definer set search_path='' as $$
begin
 update private.coach_welcome_parts p set delivered=true,claimed_at=now(),client_key=c.client_key,link_stage=stage_name
 from public.coach_client_intake c where c.creator_id=owner_id and c.phone=sender
   and p.creator_id=owner_id and p.handle=inbound_handle and p.part='link';
 if not found then raise exception 'Missing onboarding link receipt'; end if;
end $$;
revoke all on function public.onboarding_link_seen(uuid,text,text),public.finish_onboarding_link(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.onboarding_link_seen(uuid,text,text),public.finish_onboarding_link(uuid,text,text,text) to service_role;

alter table private.coach_welcome_parts drop constraint coach_welcome_parts_link_stage_check;
alter table private.coach_welcome_parts add check(link_stage in ('age','onboarding','review','payment'));

create table private.setup_reply_slots (
  client_key uuid not null references public.coach_client_intake(client_key) on delete cascade,
  stage text not null check(stage in ('age','onboarding','review','payment')),
  handle text not null,
  slot smallint not null check(slot between 1 and 4),
  primary key(client_key,stage,handle),
  unique(client_key,stage,slot)
);

insert into private.setup_reply_slots(client_key,stage,handle,slot)
select client_key,link_stage,handle,n from (
  select p.*,row_number() over(partition by client_key,link_stage order by claimed_at,handle) n
  from private.coach_welcome_parts p where part='link' and delivered and client_key is not null
) prior where n<=4;

create function public.reserve_setup_reply(owner_id uuid,sender text,stage_name text,inbound_handle text)
returns boolean language plpgsql security definer set search_path='' as $$
declare client uuid; used int;
begin
  select c.client_key into strict client from public.coach_client_intake c where c.creator_id=owner_id and c.phone=sender for update;
  if exists(select from private.setup_reply_slots where client_key=client and stage=stage_name and handle=inbound_handle) then return true; end if;
  select count(*) into used from private.setup_reply_slots where client_key=client and stage=stage_name;
  if used>=4 then return false; end if;
  insert into private.setup_reply_slots values(client,stage_name,inbound_handle,used+1);
  return true;
end $$;
revoke all on function public.reserve_setup_reply(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.reserve_setup_reply(uuid,text,text,text) to service_role;

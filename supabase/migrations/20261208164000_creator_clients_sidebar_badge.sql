-- Opening the Clients list acknowledges the sidebar only, not individual client activity.
create table private.creator_clients_sidebar_read (
  creator_id uuid primary key references auth.users(id) on delete cascade,
  through_id bigint not null default 0 check (through_id >= 0)
);
alter table private.creator_clients_sidebar_read enable row level security;
revoke all on table private.creator_clients_sidebar_read from public, anon, authenticated;

create function public.creator_clients_sidebar_badge(through_id text default null)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare owner_id uuid := (select auth.uid()); cap bigint; cursor_id bigint; badge_count bigint; latest bigint;
begin
  if owner_id is null or not private.active_session() then raise exception 'Authentication required' using errcode='42501'; end if;
  if through_id is not null then
    if through_id !~ '^[0-9]{1,19}$' or through_id::numeric > 9223372036854775807 then
      raise exception 'Invalid activity cursor' using errcode='22023';
    end if;
    select max(a.id) into cap from public.client_activity a
    join public.coach_client_intake c on c.client_key=a.client_id
    where c.creator_id=owner_id and c.completed_at is not null and a.id<=through_id::bigint;
    if cap is not null then
      insert into private.creator_clients_sidebar_read as prev(creator_id,through_id) values(owner_id,cap)
      on conflict(creator_id) do update set through_id=greatest(prev.through_id,excluded.through_id);
    end if;
  end if;
  select r.through_id into cursor_id from private.creator_clients_sidebar_read r where r.creator_id=owner_id;
  select count(distinct a.client_id),max(a.id) into badge_count,latest
  from public.client_activity a join public.coach_client_intake c on c.client_key=a.client_id
  where c.creator_id=owner_id and c.completed_at is not null and not a.seen and a.id>coalesce(cursor_id,0);
  return jsonb_build_object('unread',badge_count,'through_id',coalesce(latest,cursor_id,0)::text);
end $$;
revoke all on function public.creator_clients_sidebar_badge(text) from public,anon;
grant execute on function public.creator_clients_sidebar_badge(text) to authenticated;

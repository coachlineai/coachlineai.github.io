-- The roster can read private intake records only for the signed-in creator.
alter function public.creator_client_roster_with_nutrition() set schema private;
create function public.creator_client_roster_with_nutrition()
returns table(id uuid,name text,digits text,joined_at timestamptz,mission text,goal text,
 payment text,plan text,amount integer,photo text,nutrition_profile jsonb)
language sql stable security invoker set search_path='' as $$
 select * from private.creator_client_roster_with_nutrition();
$$;
revoke all on function public.creator_client_roster_with_nutrition() from public,anon;
grant execute on function public.creator_client_roster_with_nutrition() to authenticated;

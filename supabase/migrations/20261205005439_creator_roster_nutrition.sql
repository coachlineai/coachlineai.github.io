-- Preserve the existing roster contract for older dashboard builds.
create function public.creator_client_roster_with_nutrition()
returns table(id uuid,name text,digits text,joined_at timestamptz,mission text,goal text,
 payment text,plan text,amount integer,photo text,nutrition_profile jsonb)
language sql stable security definer set search_path='' as $$
 select r.*,case when i.birth_date<=(i.completed_at-interval '18 years')::date
   and i.coaching_processing_consent_at is not null and not i.coaching_paused then
   jsonb_build_object('age',extract(year from age(i.completed_at::date,i.birth_date)),
     'weightKg',i.weight_kg,'heightCm',i.height_cm,'sex',i.sex,'workouts',i.workouts,
     'goal',i.coaching_goal,'pace',coalesce(i.weekly_pace_lb,0),'losing',i.coaching_goal='Lose weight') end
 from public.creator_client_roster() r join public.coach_client_intake i on i.client_key=r.id
 where i.creator_id=(select auth.uid()) and i.completed_at is not null;
$$;
revoke all on function public.creator_client_roster_with_nutrition() from public,anon;
grant execute on function public.creator_client_roster_with_nutrition() to authenticated;

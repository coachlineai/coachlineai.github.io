-- Only new weigh-ins on Mathias's program can queue an optional goal celebration.
create function private.mathias_weight_milestone() returns trigger
language plpgsql security definer set search_path='' as $$
declare member public.coach_client_intake; latest numeric; latest_id bigint; key text; qualified boolean;
begin
 select i.* into member from public.coach_client_intake i
 where i.client_key=new.client_id and exists (
   select 1 from public.published_pages p join public.page_members m using(page_id)
   where p.slug='matthias' and m.user_id=i.creator_id)
 for update;
 if not found or member.target_weight_kg is null or member.weight_kg is null or
    member.completed_at is null or member.coaching_processing_consent_at is null or member.coaching_paused
    or member.birth_date is null or member.birth_date>(current_date-interval '18 years')::date
    or member.routine_reminders is not true or not public.coach_has_paid_access(member.creator_id,member.phone)
    or member.coaching_goal is null or member.coaching_goal not in ('Lose weight','Gain weight') then return new; end if;
 select w.id,w.kg into latest_id,latest from private.client_weigh_ins w where w.client_id=new.client_id order by w.day desc,w.id desc limit 1;
 if latest_id<>new.id then return new; end if;
 qualified:=case member.coaching_goal
   when 'Lose weight' then member.weight_kg>member.target_weight_kg and latest<=round(member.target_weight_kg::numeric,3)
   when 'Gain weight' then member.weight_kg<member.target_weight_kg and latest>=round(member.target_weight_kg::numeric,3) else false end;
 key:='weight-goal:'||member.coaching_goal||':'||trim_scale(member.target_weight_kg::numeric);
 if qualified then
   insert into public.coaching_jobs as job(client_id,job_key,kind,input)
   values(new.client_id,key,'reply',jsonb_build_object('goalMilestone',true,'qualified',true,'goal',member.coaching_goal,'targetKg',member.target_weight_kg))
   on conflict(client_id,job_key) do update set input=excluded.input,
     state=case when job.state='done' then 'queued' else job.state end,
     next_at=case when job.state='done' then now() else job.next_at end,
     attempts=case when job.state='done' then 0 else job.attempts end
   where job.cursor_index=0 and job.state in ('queued','working','done') and job.input->>'qualified'='false';
 else
   update public.coaching_jobs set input=input||'{"qualified":false}'::jsonb
   where client_id=new.client_id and job_key=key and cursor_index=0 and state in ('queued','working');
 end if;
 return new;
end $$;
revoke all on function private.mathias_weight_milestone() from public,anon,authenticated;
create trigger mathias_weight_milestone after insert on private.client_weigh_ins
for each row execute function private.mathias_weight_milestone();

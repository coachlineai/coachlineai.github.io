create or replace function private.daily_plan_delivered() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 update public.coach_client_intake set daily_step=(new.input->>'planPart')||'_review'
 where client_key=new.client_id and daily_step=(new.input->>'planPart')||'_pending';
 return new;
end $$;

-- Open review as soon as the written list is accepted by the messaging provider.
-- A delayed directions or dashboard link must not hold up a client's reply.
drop trigger daily_plan_delivered on public.coaching_jobs;
create trigger daily_plan_delivered after update of cursor_index on public.coaching_jobs
for each row when (new.cursor_index=old.cursor_index+1 and
 new.input->>'planPart' in ('meal','workout') and
 (new.messages->old.cursor_index)->>'kind'=new.input->>'planPart')
execute function private.daily_plan_delivered();

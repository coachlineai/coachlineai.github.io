create or replace function public.claim_coaching_job()
returns setof public.coaching_jobs language sql set search_path='' as $$
  with chosen as (
    select j.id from public.coaching_jobs j
    join public.coach_client_intake c on c.client_key=j.client_id
    where j.state in ('queued','working') and j.next_at<=now()
      and not c.coaching_paused and c.coaching_processing_consent_at is not null
      and public.coach_has_paid_access(c.creator_id,c.phone)
      and not exists (
        select from public.coaching_jobs other
        where other.client_id=j.client_id and other.id<>j.id and (
          other.state in ('working','sending') and (other.id<j.id or j.state='queued')
          or j.state='queued' and other.id<j.id and other.state='queued' and not (
            j.job_key like 'voice:%' and other.job_key='dashboard-baseline-invite'
            and other.attempts>0 and other.next_at>now()
          )
        )
      )
    order by j.id limit 1 for update of j,c skip locked
  )
  update public.coaching_jobs j set state='working',lease=gen_random_uuid(),
    attempts=attempts+1,next_at=now()+interval '5 minutes'
  from chosen where j.id=chosen.id returning j.*;
$$;

create trigger wake_new_voice_retry after insert on public.coaching_jobs
for each row when (new.state='queued' and new.job_key like 'voice:%')
execute function private.wake_starter_worker();

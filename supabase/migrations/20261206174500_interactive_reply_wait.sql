alter table public.coaching_jobs add column wait_notice_claimed_at timestamptz;
-- The existing SKIP trigger already dispatches that particular reply.
create trigger wake_interactive_coaching_reply after insert on public.coaching_jobs
for each row when (new.state='queued' and new.input ? 'replyReceivedAt'
  and not (new.job_key like 'daily:%' and new.input @> '{"skipPhoto":true,"allergyPrompt":true}'::jsonb))
execute function private.wake_starter_worker();

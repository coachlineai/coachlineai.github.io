-- The SKIP reply is interactive. Wake the existing leased worker on commit;
-- the minute scheduler remains available for retries or a busy worker.
create trigger wake_photo_skip_reply after insert on public.coaching_jobs
for each row when (new.kind = 'reply' and new.state = 'queued'
  and new.job_key like 'daily:%'
  and new.input @> '{"skipPhoto":true,"allergyPrompt":true}'::jsonb)
execute function private.wake_starter_worker();
